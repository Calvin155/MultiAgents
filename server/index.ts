import './log.ts'
import { existsSync } from 'node:fs'
import path from 'node:path'
import express, { type NextFunction, type Request, type Response } from 'express'
import { accounts } from './accounts.ts'
import { loadAgents } from './agents.ts'
import { requireUser, type User, UserError } from './auth.ts'
import { profile, remember, startLearning } from './learning.ts'
import { LESSON_HEADERS, LESSONS_DIR, listLessons } from './lessons.ts'
import type { ChatMessage } from './openrouter.ts'
import { research, startResearch } from './research.ts'
import { runAgent } from './run.ts'
import { saved } from './saved.ts'
import { AT_ONCE, startTasks, tasks } from './tasks.ts'

const PORT = Number(process.env.PORT || 3001)
const HOST = process.env.HOST || '127.0.0.1'
const DIST = path.join(import.meta.dirname, '..', 'dist')
const MAX_HISTORY = 30

const app = express()
app.use(express.json({ limit: '1mb' }))
// Must come first: it also makes everything under /api need a login.
app.use('/api', accounts)
app.use('/api/research', research)
app.use('/api/tasks', tasks)
app.use('/api/saved', saved)
app.use('/api/profile', profile)

app.get('/api/agents', async (_req, res) => {
  const { agents, problems } = await loadAgents()
  res.json({
    ready: Boolean(process.env.OPENROUTER_API_KEY),
    slots: AT_ONCE,
    problems,
    agents: agents.map(({ id, name, tagline, color, starters, ideas, output }) => ({ id, name, tagline, color, starters, ideas, output })),
  })
})

app.get('/api/lessons', async (_req, res) => {
  res.json(await listLessons())
})
app.use('/lessons', requireUser, express.static(LESSONS_DIR, { setHeaders: (res) => res.setHeaders(new Map(Object.entries(LESSON_HEADERS))) }))

function parseMessages(value: unknown): ChatMessage[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const valid = value.every(
    (m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string',
  )
  if (!valid) return null
  return value.slice(-MAX_HISTORY).map(({ role, content }) => ({ role, content }))
}

/** Streams the reply as one JSON object per line. */
app.post('/api/agents/:id/chat', async (req, res) => {
  const messages = parseMessages(req.body?.messages)
  if (!messages) return void res.status(400).json({ error: 'No valid messages were sent.' })

  const { agents } = await loadAgents()
  const agent = agents.find((a) => a.id === req.params.id)
  if (!agent) return void res.status(404).json({ error: 'That agent no longer exists.' })
  if (!process.env.OPENROUTER_API_KEY) {
    return void res.status(503).json({ error: 'No API key yet. Add OPENROUTER_API_KEY to .env and restart.' })
  }

  // Stop paying attention to the model as soon as the browser goes away.
  const abort = new AbortController()
  res.on('close', () => abort.abort())

  const send = (event: object) => {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
    }
    res.write(`${JSON.stringify(event)}\n`)
  }

  try {
    const user = res.locals.user as User
    const last = messages.at(-1)!
    if (last.role === 'user') remember(user.id, last.content, agents)
    for await (const event of runAgent({ agent, user, messages, reportId: req.body?.report, signal: abort.signal })) send(event)
    res.end()
  } catch (err) {
    if (abort.signal.aborted) return
    console.error(err)
    const error = err instanceof Error ? err.message : 'Something went wrong.'
    if (res.headersSent) {
      send({ type: 'error', error })
      res.end()
    } else res.status(err instanceof UserError ? err.status : 502).json({ error })
  }
})

if (existsSync(DIST)) app.use(express.static(DIST))

app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err)
  if (err instanceof UserError) return void res.status(err.status).json({ error: err.message })
  // Express marks bad input, such as broken JSON, with its own 4xx status.
  const status = (err as { status?: number })?.status ?? 500
  if (status >= 500) console.error(err)
  res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server.' : 'That request was not valid.' })
})

app.listen(PORT, HOST, (err) => {
  if (err) throw err
  startResearch()
  startTasks()
  startLearning()
  console.log(`Server on http://${HOST}:${PORT}`)
  if (!process.env.OPENROUTER_API_KEY) console.warn('OPENROUTER_API_KEY is empty: agents will load but cannot reply.')
})
