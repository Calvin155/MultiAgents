import { Router } from 'express'
import {
  checkOwnPassword, createUser, currentUser, endSession, logIn, needsSetup, requireOwner, requireUser, setPassword,
  startSession, type User, UserError,
} from './auth.ts'
import { db } from './db.ts'
import { deleteRecord, listRecords, saveRecord } from './records.ts'

/** Login, people and saved data. Everything after requireUser needs a login. */
export const accounts = Router()

accounts.get('/health', (_req, res) => void res.json({ ok: true }))

accounts.get('/me', (req, res) => void res.json({ user: currentUser(req), setup: needsSetup() }))

accounts.post('/setup', async (req, res) => {
  const user = await createUser(req.body?.username, req.body?.password, 'owner')
  startSession(req, res, user)
  res.status(201).json({ user })
})

accounts.post('/login', async (req, res) => {
  const user = await logIn(req.body?.username, req.body?.password, req.ip ?? '')
  startSession(req, res, user)
  res.json({ user })
})

accounts.post('/logout', (req, res) => {
  endSession(req, res)
  res.json({ ok: true })
})

accounts.use(requireUser)
const me = (res: { locals: Record<string, unknown> }) => res.locals.user as User

accounts.post('/password', async (req, res) => {
  await checkOwnPassword(me(res), req.body?.current, req.ip ?? '')
  await setPassword(me(res).id, req.body?.password)
  startSession(req, res, me(res))
  res.json({ ok: true })
})

accounts.get('/records', (_req, res) => void res.json(listRecords(me(res).id)))
accounts.post('/records', (req, res) => void res.status(201).json(saveRecord(me(res).id, req.body ?? {})))
accounts.delete('/records/:id', (req, res) => {
  if (!deleteRecord(me(res).id, Number(req.params.id))) throw new UserError(404, 'That was already deleted.')
  res.json({ ok: true })
})

accounts.get('/people', requireOwner, (_req, res) => {
  res.json(db.prepare('SELECT id, username, role FROM users ORDER BY id').all())
})
accounts.post('/people', requireOwner, async (req, res) => {
  res.status(201).json(await createUser(req.body?.username, req.body?.password, 'member'))
})
accounts.delete('/people/:id', requireOwner, (req, res) => {
  const { changes } = db.prepare("DELETE FROM users WHERE id = ? AND role = 'member'").run(Number(req.params.id))
  if (!changes) throw new UserError(404, 'That person was already removed.')
  res.json({ ok: true })
})
