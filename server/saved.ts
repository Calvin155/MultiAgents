import { Router } from 'express'
import { type User, UserError } from './auth.ts'
import { db } from './db.ts'

/** Answers a person chose to keep. Mounted behind the login. */
export const saved = Router()
const me = (res: { locals: Record<string, unknown> }) => (res.locals.user as User).id

const MAX_ANSWER = 100_000

saved.get('/', (_req, res) => {
  res.json(
    db
      .prepare('SELECT id, agent_id AS agent, question, SUBSTR(answer, 1, 300) AS preview, created_at FROM saved WHERE user_id = ? ORDER BY id DESC')
      .all(me(res)),
  )
})

saved.get('/:id', (req, res) => {
  const found = db
    .prepare('SELECT id, agent_id AS agent, question, answer, created_at FROM saved WHERE user_id = ? AND id = ?')
    .get(me(res), Number(req.params.id))
  if (!found) throw new UserError(404, 'That answer was deleted.')
  res.json(found)
})

/** Saving the same answer twice keeps one copy. */
saved.post('/', (req, res) => {
  const { agent, question, answer } = req.body ?? {}
  if (typeof agent !== 'string' || !agent || typeof question !== 'string' || typeof answer !== 'string' || !answer.trim()) {
    throw new UserError(400, 'There is nothing to save.')
  }
  if (answer.length > MAX_ANSWER) throw new UserError(400, 'That answer is too long to save.')
  const same = db.prepare('SELECT id FROM saved WHERE user_id = ? AND agent_id = ? AND answer = ?').get(me(res), agent, answer)
  if (same) return void res.json(same)
  const { lastInsertRowid } = db
    .prepare('INSERT INTO saved (user_id, agent_id, question, answer, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(me(res), agent.slice(0, 100), question.slice(0, 4000), answer, Date.now())
  res.status(201).json({ id: Number(lastInsertRowid) })
})

saved.delete('/:id', (req, res) => {
  const { changes } = db.prepare('DELETE FROM saved WHERE user_id = ? AND id = ?').run(me(res), Number(req.params.id))
  if (!changes) throw new UserError(404, 'That was already deleted.')
  res.json({ ok: true })
})
