import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { db } from './db.ts'

export interface User {
  id: number
  username: string
  role: 'owner' | 'member'
}

/** A problem the person can fix, with the HTTP status to send. */
export class UserError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const COOKIE = 'session'
const SESSION_MS = 90 * 24 * 60 * 60_000

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, 32, { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}`
}

async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':').map((part) => Buffer.from(part, 'hex'))
  return timingSafeEqual(await derive(password, salt), hash)
}

/** Compared against when the username is unknown, so both cases take the same time. */
const NOBODY = await hashPassword(randomBytes(16).toString('hex'))

function validPassword(password: unknown): string {
  if (typeof password !== 'string' || password.length < 8) throw new UserError(400, 'Use a password of at least 8 characters.')
  if (password.length > 200) throw new UserError(400, 'That password is too long.')
  return password
}

export const needsSetup = () => db.prepare('SELECT 1 FROM users LIMIT 1').get() === undefined

export async function createUser(username: unknown, password: unknown, role: User['role']): Promise<User> {
  const name = String(username ?? '').trim()
  if (!/^[\p{L}\p{N}_.-]{2,30}$/u.test(name)) {
    throw new UserError(400, 'Use 2 to 30 letters or numbers for the username, with no spaces.')
  }
  const hash = await hashPassword(validPassword(password))
  // Checked after the slow hashing, so two setups at once cannot both become owner.
  if (role === 'owner' && !needsSetup()) throw new UserError(409, 'This app already has an owner. Log in instead.')
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(name)) throw new UserError(409, 'That username is taken.')
  const { lastInsertRowid } = db
    .prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
    .run(name, hash, role)
  return { id: Number(lastInsertRowid), username: name, role }
}

const MAX_FAILURES = 10
const LOCK_MS = 15 * 60_000
const failures = new Map<string, { count: number; until: number }>()

export async function logIn(username: unknown, password: unknown, ip: string): Promise<User> {
  const name = String(username ?? '').trim().slice(0, 30)
  const key = `${ip} ${name.toLowerCase()}`
  const now = Date.now()
  for (const [k, f] of failures) if (f.until < now) failures.delete(k)
  const failed = failures.get(key) ?? { count: 0, until: now + LOCK_MS }
  if (failed.count >= MAX_FAILURES) throw new UserError(429, 'Too many wrong passwords. Try again in 15 minutes.')
  // Counted before the slow check, so many guesses at once cannot slip through.
  failures.set(key, { count: failed.count + 1, until: now + LOCK_MS })

  const row = db.prepare('SELECT id, username, role, password_hash FROM users WHERE username = ?').get(name) as
    | (User & { password_hash: string })
    | undefined
  const correct = await checkPassword(String(password ?? '').slice(0, 200), row?.password_hash ?? NOBODY)
  if (!row || !correct) throw new UserError(401, 'That username or password is wrong.')
  failures.delete(key)
  return { id: row.id, username: row.username, role: row.role }
}

/** Changing a password needs the old one, with the same limit on guesses as logging in. */
export async function checkOwnPassword(user: User, password: unknown, ip: string) {
  await logIn(user.username, password, ip).catch((err) => {
    // 401 would look like an expired login, so say what is really wrong.
    throw err instanceof UserError && err.status === 401 ? new UserError(400, 'Your current password is wrong.') : err
  })
}

export async function setPassword(userId: number, password: unknown) {
  const hash = await hashPassword(validPassword(password))
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, userId)
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
}

/** Only a hash is stored, so a copy of the database cannot be used to log in. */
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

export function startSession(req: Request, res: Response, user: User) {
  const token = randomBytes(32).toString('base64url')
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now())
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    hashToken(token),
    user.id,
    Date.now() + SESSION_MS,
  )
  // Tailscale handles https and passes requests on as http, with this header to say so.
  const secure = req.headers['x-forwarded-proto'] === 'https'
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, maxAge: SESSION_MS })
}

const readToken = (req: Request) => new RegExp(`(?:^|; )${COOKIE}=([\\w-]+)`).exec(req.headers.cookie ?? '')?.[1]

export function currentUser(req: Request): User | null {
  const token = readToken(req)
  if (!token) return null
  const user = db
    .prepare(
      `SELECT users.id, username, role FROM sessions JOIN users ON users.id = user_id
       WHERE token_hash = ? AND expires_at > ?`,
    )
    .get(hashToken(token), Date.now())
  return (user as User | undefined) ?? null
}

export function endSession(req: Request, res: Response) {
  const token = readToken(req)
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token))
  res.clearCookie(COOKIE)
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  const user = currentUser(req)
  if (!user) return void res.status(401).json({ error: 'Log in first.' })
  res.locals.user = user
  next()
}

export function requireOwner(_req: Request, res: Response, next: NextFunction) {
  if (res.locals.user?.role !== 'owner') return void res.status(403).json({ error: 'Only the owner can do that.' })
  next()
}
