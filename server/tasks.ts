import { Router } from 'express'
import { type Agent, loadAgents } from './agents.ts'
import { type User, UserError } from './auth.ts'
import { db } from './db.ts'
import type { Lesson } from './lessons.ts'
import { DailyLimit } from './openrouter.ts'
import { remember } from './learning.ts'
import { askJson, withPatience } from './patience.ts'
import { enqueue as enqueueResearch, stopResearch } from './research.ts'
import { runAgent } from './run.ts'

/** The Manager: takes requests, picks agents for them and runs several at once in the background. */

interface Task {
  id: number
  user_id: number
  /** Empty until the Manager has chosen */
  agent_id: string
  prompt: string
}

export const AT_ONCE = Math.max(1, Number(process.env.TASKS_AT_ONCE) || 3)
const TASK_LIMIT_MS = 20 * 60_000
const MAX_WAITING = 10
const MAX_SPLIT = 4

// ---------- Choosing agents ----------

export interface Assignment {
  agent: string
  prompt: string
}

/** Turns the model's answer into safe assignments, falling back to a general agent. */
export function readAssignments(answer: unknown, request: string, agents: Pick<Agent, 'id'>[]): Assignment[] {
  const chosen = (Array.isArray(answer) ? answer : [])
    .map((t) => ({ agent: String(t?.agent ?? '').trim().toLowerCase(), prompt: String(t?.prompt ?? '').trim().slice(0, 4000) }))
    .filter((t) => agents.some((a) => a.id === t.agent))
    .slice(0, MAX_SPLIT)
  // With one agent, pass on exactly what the person wrote, so nothing gets lost in rewording.
  if (chosen.length === 1) return [{ agent: chosen[0].agent, prompt: request }]
  if (chosen.length > 1 && chosen.every((t) => t.prompt)) return chosen
  return [{ agent: agents.find((a) => a.id === 'sidekick')?.id ?? agents[0].id, prompt: request }]
}

async function assign(request: string, agents: Agent[], signal: AbortSignal, onWait: (minutes: number) => void) {
  const answer = await askJson(
    'You are the manager of a team of AI agents. You only decide who does what. You never do the work. Reply with JSON only.',
    `Your team:
${agents.map((a) => `- ${a.id}: ${a.name}. ${a.tagline}`).join('\n')}

The request, between the lines:
---
${request}
---

Choose who should handle it.
- Nearly always give the whole request to the one best agent.
- Split it only when it has clearly separate parts that suit different agents, with at most ${MAX_SPLIT} parts. Write each part so it makes sense by itself, keeping every detail the person gave.
- Use researcher only when they ask for research, a report, or a thorough comparison with sources. It is slow.
- If nobody fits well, use sidekick.
Reply as {"tasks": [{"agent": "id from the list", "prompt": "..."}]}`,
    signal,
    onWait,
  )
  return readAssignments(answer.tasks, request, agents)
}

// ---------- Running ----------

const running = new Map<number, AbortController>()
const STOPPED = Symbol('stopped')
/** Set when the daily limit is reached, so waiting tasks do not keep failing. */
let pausedUntil = 0

const setStage = (id: number, stage: string) =>
  db.prepare("UPDATE tasks SET stage = ? WHERE id = ? AND status = 'running'").run(stage, id)

function finish(id: number, status: 'done' | 'failed' | 'stopped' | 'queued', stage: string, result = '', extras: object = {}) {
  db.prepare('UPDATE tasks SET status = ?, stage = ?, result = ?, extras = ? WHERE id = ?').run(status, stage, result, JSON.stringify(extras), id)
}

function insert(userId: number, agentId: string, prompt: string) {
  const { lastInsertRowid } = db
    .prepare('INSERT INTO tasks (user_id, agent_id, prompt, created_at) VALUES (?, ?, ?, ?)')
    .run(userId, agentId, prompt, Date.now())
  return Number(lastInsertRowid)
}

async function work(task: Task, signal: AbortSignal) {
  const { agents } = await loadAgents()
  let current = ''
  const stage = (text: string) => setStage(task.id, (current = text))
  const onWait = (minutes: number) => setStage(task.id, `${current} (free models are busy, trying again in ${minutes} min)`)

  if (!task.agent_id) {
    if (agents.length === 0) throw new UserError(404, 'There are no agents to give this to.')
    stage('Choosing an agent')
    const [first, ...others] = await assign(task.prompt, agents, signal, onWait)
    // All or nothing, so a restart halfway cannot start the same part twice.
    db.exec('BEGIN')
    try {
      db.prepare('UPDATE tasks SET agent_id = ?, prompt = ? WHERE id = ?').run(first.agent, first.prompt, task.id)
      for (const other of others) insert(task.user_id, other.agent, other.prompt)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    task.agent_id = first.agent
    task.prompt = first.prompt
    startWaiting()
  }

  const agent = agents.find((a) => a.id === task.agent_id)
  if (!agent) throw new UserError(404, 'That agent no longer exists.')
  if (agent.output === 'research') {
    // Research has its own queue. From here the task just shows how the report is going.
    const researchId = enqueueResearch(task.user_id, task.prompt.replace(/\s+/g, ' ').slice(0, 400), null)
    db.prepare("UPDATE tasks SET research_id = ?, status = 'stopped', stage = 'The report was deleted' WHERE id = ?").run(researchId, task.id)
    return
  }

  const user = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(task.user_id) as unknown as User
  stage('Thinking it through')
  await withPatience(
    async () => {
      let result = ''
      let problem = ''
      let lesson: Lesson | undefined
      const notices = new Set<string>()
      for await (const event of runAgent({ agent, user, messages: [{ role: 'user', content: task.prompt }], background: true, signal })) {
        if (event.type === 'text') {
          if (!result) stage('Writing the answer')
          result += event.text
        } else if (event.type === 'restart') {
          result = ''
          stage('Thinking it through')
        } else if (event.type === 'notice') {
          notices.add(event.text)
          stage(event.text)
        } else if (event.type === 'lesson') lesson = event.lesson
        else if (event.type === 'error') problem = event.error
      }
      signal.throwIfAborted()
      finish(task.id, 'done', problem, result, { lesson, notices: [...notices] })
    },
    signal,
    onWait,
  )
}

async function run(task: Task) {
  const abort = new AbortController()
  running.set(task.id, abort)
  db.prepare("UPDATE tasks SET status = 'running', stage = 'Starting', attempts = attempts + 1 WHERE id = ?").run(task.id)
  const timer = setTimeout(() => abort.abort(new UserError(408, 'This took too long, so it was stopped.')), TASK_LIMIT_MS)
  try {
    await work(task, abort.signal)
  } catch (err) {
    if (abort.signal.reason === STOPPED) finish(task.id, 'stopped', 'Stopped')
    else if (err instanceof DailyLimit) {
      pausedUntil = err.resetAt + 60_000
      finish(task.id, 'queued', `${err.message} This will start by itself after that.`)
      // Waiting for the reset is not a failed attempt.
      db.prepare('UPDATE tasks SET attempts = 0 WHERE id = ?').run(task.id)
    } else {
      const reason = abort.signal.aborted ? abort.signal.reason : err
      const message = reason instanceof Error ? reason.message : 'Something went wrong.'
      console.warn(`Task ${task.id} failed: ${message}`)
      finish(task.id, 'failed', message)
    }
  } finally {
    clearTimeout(timer)
    running.delete(task.id)
  }
  startWaiting()
}

function startWaiting() {
  if (Date.now() < pausedUntil || !process.env.OPENROUTER_API_KEY) return
  const free = AT_ONCE - running.size
  if (free <= 0) return
  const next = db
    .prepare("SELECT id, user_id, agent_id, prompt FROM tasks WHERE status = 'queued' ORDER BY id LIMIT ?")
    .all(free) as unknown as Task[]
  // run() marks the task as running before its first pause, so it cannot be picked twice.
  for (const task of next) void run(task)
}

export function startTasks() {
  db.exec(`UPDATE tasks SET status = 'failed', stage = 'The app restarted too many times during this.' WHERE status = 'running' AND attempts >= 3;
           UPDATE tasks SET status = 'queued', stage = 'Waiting to start again after a restart' WHERE status = 'running';`)
  startWaiting()
  setInterval(startWaiting, 60_000).unref()
}

// ---------- API, mounted behind the login ----------

export const tasks = Router()
const me = (res: { locals: Record<string, unknown> }) => (res.locals.user as User).id

/** A research task takes its progress from the report it started. */
const VIEW = `SELECT t.id, t.agent_id AS agent, t.prompt, t.result, t.extras, t.research_id AS research, t.created_at,
  COALESCE(r.status, t.status) AS status, COALESCE(r.stage, t.stage) AS stage
  FROM tasks t LEFT JOIN research r ON r.id = t.research_id WHERE t.user_id = ?`

type Row = Record<string, unknown> & { extras: string; result: string }

tasks.get('/', (_req, res) => {
  const rows = db.prepare(`${VIEW} ORDER BY t.id DESC LIMIT 100`).all(me(res)) as unknown as Row[]
  res.json(rows.map(({ result, extras, ...task }) => task))
})

tasks.get('/:id', (req, res) => {
  const row = db.prepare(`${VIEW} AND t.id = ?`).get(me(res), Number(req.params.id)) as unknown as Row | undefined
  if (!row) throw new UserError(404, 'That task no longer exists.')
  const { extras, ...task } = row
  res.json({ ...task, ...JSON.parse(extras) })
})

tasks.post('/', async (req, res) => {
  const prompt = String(req.body?.prompt ?? '').trim()
  if (prompt.length < 2) throw new UserError(400, 'Say what you need done.')
  if (prompt.length > 4000) throw new UserError(400, 'Keep the request under 4,000 characters.')
  const agentId = String(req.body?.agent ?? '')
  const { agents } = await loadAgents()
  if (agentId && !agents.some((a) => a.id === agentId)) throw new UserError(404, 'That agent no longer exists.')
  const { waiting } = db
    .prepare("SELECT COUNT(*) AS waiting FROM tasks WHERE user_id = ? AND status IN ('queued', 'running')")
    .get(me(res)) as { waiting: number }
  if (waiting >= MAX_WAITING) throw new UserError(429, `You already have ${MAX_WAITING} tasks on the go. Let some finish first.`)
  const id = insert(me(res), agentId, prompt)
  remember(me(res), prompt, agents)
  // Worth one try even when paused, in case credit has been added.
  pausedUntil = 0
  startWaiting()
  res.status(201).json({ id })
})

tasks.post('/clear', (_req, res) => {
  const { changes } = db
    .prepare(
      `DELETE FROM tasks WHERE user_id = ? AND id IN (
         SELECT t.id FROM tasks t LEFT JOIN research r ON r.id = t.research_id
         WHERE COALESCE(r.status, t.status) IN ('done', 'failed', 'stopped'))`,
    )
    .run(me(res))
  res.json({ cleared: Number(changes) })
})

function stop(userId: number, id: number) {
  const task = db.prepare('SELECT research_id FROM tasks WHERE id = ? AND user_id = ?').get(id, userId) as
    | { research_id: number | null }
    | undefined
  if (!task) throw new UserError(404, 'That was already deleted.')
  if (task.research_id) stopResearch(task.research_id)
  else if (running.has(id)) running.get(id)?.abort(STOPPED)
  else db.prepare("UPDATE tasks SET status = 'stopped', stage = 'Stopped' WHERE id = ? AND status = 'queued'").run(id)
}

tasks.post('/:id/stop', (req, res) => {
  stop(me(res), Number(req.params.id))
  res.json({ ok: true })
})

tasks.delete('/:id', (req, res) => {
  stop(me(res), Number(req.params.id))
  db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(Number(req.params.id), me(res))
  res.json({ ok: true })
})
