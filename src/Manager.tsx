import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from 'react'
import { type Agent, isActive, type Roster, send, type Task, type TaskResult, type User } from './api.ts'
import { appendToChat, LessonCard, SpokenReply } from './Chat.tsx'
import { Header } from './Header.tsx'
import { stopSpeaking } from './speech.ts'
import { Sprite } from './Sprite.tsx'

const STATUS = { queued: 'Waiting', running: 'Working', done: 'Finished', failed: 'Failed', stopped: 'Stopped' }
const POLL_MS = 3000

const colour = (agent?: Agent) => ({ '--agent': agent?.color ?? '#f2b632' }) as CSSProperties
const when = (time: number) => new Date(time).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** Loads again every few seconds while there is something to watch, and when the app is reopened. */
function useRefresh(load: () => unknown, active: boolean) {
  const latest = useRef(load)
  latest.current = load
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) latest.current()
    }
    document.addEventListener('visibilitychange', refresh)
    const timer = active ? setInterval(refresh, POLL_MS) : undefined
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      clearInterval(timer)
    }
  }, [active])
}

export function Manager({ roster, user }: { roster: Roster; user: User }) {
  const [tasks, setTasks] = useState<Task[] | null>(null)
  const [draft, setDraft] = useState('')
  const [agentId, setAgentId] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [showAll, setShowAll] = useState(false)

  async function run(action?: () => Promise<unknown>) {
    try {
      await action?.()
      setTasks(await send<Task[]>('GET', '/api/tasks'))
      setError('')
    } catch (err) {
      setError((err as Error).message)
    }
  }
  useEffect(() => void run(), [])
  useRefresh(run, tasks?.some(isActive) ?? false)

  async function start(prompt: string, agent: string, then?: () => void) {
    setSending(true)
    await run(async () => {
      await send('POST', '/api/tasks', { prompt, agent })
      then?.()
    })
    setSending(false)
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (draft.trim() && !sending) start(draft, agentId, () => setDraft(''))
  }

  // One prompt from every agent first, then the rest.
  const ideas = [0, 1, 2, 3].flatMap((i) => roster.agents.filter((a) => a.ideas[i]).map((agent) => ({ agent, text: agent.ideas[i] })))
  const firstIdeas = roster.agents.filter((a) => a.ideas.length > 0).length
  const working = tasks?.filter((t) => t.status === 'running').length ?? 0

  return (
    <main className="shelf manager">
      <Header page="manager" user={user} />
      {!roster.ready && (
        <p className="notice">
          Agents can't reply yet. Add your OpenRouter key to the <code>.env</code> file and restart the app.
        </p>
      )}
      <div className="manager-grid">
        <form className="form" onSubmit={onSubmit} style={colour(roster.agents.find((a) => a.id === agentId))}>
          <label>
            What do you need done?
            <textarea
              value={draft}
              rows={4}
              maxLength={4000}
              placeholder="Plan dinners for the week and check if Saturday is dry enough for a barbecue"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onSubmit(e)
              }}
            />
          </label>
          <label>
            Who should do it?
            <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              <option value="">Let the Manager decide</option>
              {roster.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="key key-main" type="submit" disabled={sending || !draft.trim()}>Start task</button>
        </form>

        <section className="tasks">
          <div className="section-top">
            <h2>Tasks{working > 0 && <small> {working} working now</small>}</h2>
            {tasks?.some((t) => !isActive(t)) && (
              <button type="button" className="link" onClick={() => confirm('Delete every task that is no longer running?') && run(() => send('POST', '/api/tasks/clear', {}))}>
                Clear finished
              </button>
            )}
          </div>
          {tasks?.length === 0 && <p>No tasks yet. Type a request or tap a prompt. Tasks keep running when you close the app.</p>}
          <ul>
            {tasks?.map((task) => {
              const agent = roster.agents.find((a) => a.id === task.agent)
              return (
                <li key={task.id} className="task" style={colour(agent)}>
                  <a href={`#task/${task.id}`}>
                    <Sprite seed={task.agent || 'manager'} />
                    <span className="task-text">
                      <span className="task-who">{agent?.name ?? (task.agent || 'Manager')}</span>
                      <span className="task-prompt">{task.prompt}</span>
                      <span className={task.status === 'running' ? 'task-status waiting' : 'task-status'} data-status={task.status}>
                        <b>{STATUS[task.status]}</b>
                        {(isActive(task) || task.status === 'failed') && `: ${task.stage}`}
                      </span>
                    </span>
                  </a>
                  {isActive(task) ? (
                    <button type="button" className="link" aria-label={`Stop: ${task.prompt}`} onClick={() => run(() => send('POST', `/api/tasks/${task.id}/stop`, {}))}>
                      Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="link"
                      aria-label={`Delete: ${task.prompt}`}
                      onClick={() => confirm('Delete this task and its result?') && run(() => send('DELETE', `/api/tasks/${task.id}`))}
                    >
                      Delete
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>

        {ideas.length > 0 && (
          <section className="ideas">
            <h2>Ready-made prompts</h2>
            <p>Tap one to start it.</p>
            <ul>
              {(showAll ? ideas : ideas.slice(0, firstIdeas)).map(({ agent, text }) => (
                <li key={agent.id + text} style={colour(agent)}>
                  <button type="button" disabled={sending} onClick={() => start(text, agent.id)}>
                    <Sprite seed={agent.id} />
                    <span>{text}<small>{agent.name}</small></span>
                  </button>
                </li>
              ))}
            </ul>
            {ideas.length > firstIdeas && (
              <button type="button" className="link" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : 'Show more prompts'}</button>
            )}
          </section>
        )}
      </div>
    </main>
  )
}

export function TaskPage({ id, roster, user }: { id: string; roster: Roster; user: User }) {
  const [task, setTask] = useState<TaskResult | null>(null)
  const [error, setError] = useState('')

  async function run(action?: () => Promise<unknown>) {
    try {
      await action?.()
      setTask(await send<TaskResult>('GET', `/api/tasks/${encodeURIComponent(id)}`))
      setError('')
    } catch (err) {
      setError((err as Error).message)
    }
  }
  useEffect(() => {
    run()
    return stopSpeaking
  }, [])
  const active = task !== null && isActive(task)
  useRefresh(run, active)

  const agent = roster.agents.find((a) => a.id === task?.agent)

  async function tryAgain() {
    try {
      await send('POST', '/api/tasks', { prompt: task!.prompt, agent: agent?.id ?? '' })
      location.hash = '#/'
    } catch (err) {
      setError((err as Error).message)
    }
  }

  function carryOn() {
    const { prompt, result, lesson, notices } = task!
    if (appendToChat(user, agent!, [{ role: 'user', content: prompt }, { role: 'assistant', content: result, lesson, notices }])) {
      location.hash = `#/${encodeURIComponent(agent!.id)}`
    } else setError("This browser's storage is full, so the chat could not be opened.")
  }

  return (
    <main className="shelf research" style={colour(agent)}>
      <header className="shelf-top">
        <a className="key" href="#/">All tasks</a>
        <nav className="shelf-buttons">
          {active && <button type="button" className="key" onClick={() => run(() => send('POST', `/api/tasks/${id}/stop`, {}))}>Stop</button>}
          {(task?.status === 'failed' || task?.status === 'stopped') && <button type="button" className="key key-main" onClick={tryAgain}>Try again</button>}
          {task?.status === 'done' && agent && task.result && <button type="button" className="key key-main" onClick={carryOn}>Carry on in chat</button>}
          {task?.status === 'done' && task.research && <a className="key key-main" href={`#/${task.agent}/${task.research}`}>Read the report</a>}
        </nav>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {task && (
        <article className="paper">
          <h2 className="task-title">{task.prompt}</h2>
          <p className="paper-date">{agent?.name ?? 'Manager'}, {when(task.created_at)}</p>
          {task.status === 'done' ? (
            <div className="task-result">
              {task.stage && !task.research && <p className="error">{task.stage}</p>}
              {task.research && <p>The report is ready.</p>}
              {task.lesson ? (
                <LessonCard id={`task-${id}`} lesson={task.lesson} html={task.result} />
              ) : (
                task.result && <SpokenReply id={`task-${id}`} text={task.result} notices={task.notices} />
              )}
            </div>
          ) : (
            <p className={task.status === 'running' ? 'waiting' : undefined}>
              {task.stage === 'Stopped' ? 'Stopped before it finished.' : task.stage}
            </p>
          )}
        </article>
      )}
    </main>
  )
}
