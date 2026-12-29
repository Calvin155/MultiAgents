import './log.ts'
import { existsSync } from 'node:fs'
import path from 'node:path'
import express, { type NextFunction, type Request, type Response } from 'express'
import { accounts } from './accounts.ts'
import { type Agent, loadAgents } from './agents.ts'
import { requireUser, type User, UserError } from './auth.ts'
import { LESSON_HEADERS, LESSONS_DIR, listLessons, saveLesson } from './lessons.ts'
import { newsBriefing } from './news.ts'
import { chat, type ChatMessage, freeModels } from './openrouter.ts'
import { memoryText, memoryTools } from './records.ts'
import { finishedReport, research, startResearch } from './research.ts'
import { TOOLS } from './tools.ts'
import { webTools } from './web.ts'

const PORT = Number(process.env.PORT || 3001)
const HOST = process.env.HOST || '127.0.0.1'
const DIST = path.join(import.meta.dirname, '..', 'dist')
const MAX_HISTORY = 30

const app = express()
app.use(express.json({ limit: '1mb' }))
// Must come first: it also makes everything under /api need a login.
app.use('/api', accounts)
app.use('/api/research', research)

app.get('/api/agents', async (_req, res) => {
  const { agents, problems } = await loadAgents()
  res.json({
    ready: Boolean(process.env.OPENROUTER_API_KEY),
    problems,
    agents: agents.map(({ id, name, tagline, color, starters, output }) => ({ id, name, tagline, color, starters, output })),
  })
})

app.get('/api/lessons', async (_req, res) => {
  res.json(await listLessons())
})
app.use('/lessons', requireUser, express.static(LESSONS_DIR, { setHeaders: (res) => res.setHeaders(new Map(Object.entries(LESSON_HEADERS))) }))

async function instructions(agent: Agent, user: User, reportId: unknown): Promise<string> {
  const parts = [agent.prompt, `The date and time now is ${new Date().toString()}.`]
  if (agent.feeds.length > 0) parts.push(await newsBriefing(agent.feeds))
  if (agent.tools.includes(TOOLS.weather) && process.env.HOME_TOWN) {
    parts.push(`The household's home town is ${process.env.HOME_TOWN}.`)
  }
  if (agent.output === 'research') {
    const found = finishedReport(user.id, Number(reportId))
    if (!found) throw new UserError(404, 'That report no longer exists.')
    parts.push(`# The report\nTopic: ${found.topic}\n\n${found.report}`)
  }
  if (agent.memory.length > 0) parts.push(memoryText(user.id, user.username, agent.memory))
  return parts.join('\n\n')
}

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

  const user = res.locals.user as User
  const send = (event: object) => res.write(`${JSON.stringify(event)}\n`)

  try {
    const system = await instructions(agent, user, req.body?.report)
    const tools = [...agent.tools]
    if (agent.memory.length > 0) tools.push(...memoryTools(user.id, agent.memory))
    if (agent.web) {
      const said = messages.filter((m) => m.role === 'user').map((m) => m.content)
      tools.push(...webTools([system, ...said].join('\n')))
    }
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    let reply = ''
    let cutOff = false
    const history: ChatMessage[] = [{ role: 'system', content: system }, ...messages]
    for await (const event of chat(freeModels(agent.model), history, tools, abort.signal)) {
      if (event.type === 'cutoff') {
        cutOff = true
        continue
      }
      if (event.type === 'text') reply += event.text
      if (event.type === 'restart') {
        reply = ''
        cutOff = false
      }
      send(event)
    }
    if (agent.output === 'lesson') {
      const lesson = await saveLesson(reply)
      if (lesson) send({ type: 'lesson', lesson })
    }
    if (cutOff) send({ type: 'error', error: "This reply hit the model's length limit, so the end is missing." })
    res.end()
  } catch (err) {
    if (abort.signal.aborted) return
    console.error(err)
    const error = err instanceof Error ? err.message : 'Something went wrong.'
    if (res.headersSent) {
      send({ type: 'error', error })
      res.end()
    } else {
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.status(502).json({ error })
    }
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
  console.log(`Server on http://${HOST}:${PORT}`)
  if (!process.env.OPENROUTER_API_KEY) console.warn('OPENROUTER_API_KEY is empty: agents will load but cannot reply.')
})
