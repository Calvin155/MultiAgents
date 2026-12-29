import { randomBytes } from 'node:crypto'
import { setPassword } from './auth.ts'
import { db } from './db.ts'

// For when someone is locked out: node server/reset-password.ts <username>
const user = db.prepare('SELECT id, username FROM users WHERE username = ?').get(process.argv[2] ?? '') as
  | { id: number; username: string }
  | undefined
if (!user) {
  const names = db.prepare('SELECT username FROM users').all().map((u) => u.username)
  console.error(`Give a username. People with accounts: ${names.join(', ') || 'none yet'}`)
  process.exit(1)
}
const password = randomBytes(9).toString('base64url')
await setPassword(user.id, password)
console.log(`New password for ${user.username}: ${password}\nLog in with it, then change it on your account page.`)
