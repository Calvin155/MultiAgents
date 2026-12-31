import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from 'react'
import { type Agent, isActive, type Profile, type Roster, send, type Task, type TaskResult, type User } from './api.ts'
import { appendToChat, LessonCard, SpokenReply } from './Chat.tsx'
import { stopSpeaking } from './speech.ts'
import { Sprite } from './Sprite.tsx'
import { MANAGER_NAME } from './TopBar.tsx'

const STATUS = { queued: 'Waiting', running: 'Working', done: 'Finished', failed: 'Failed', stopped: 'Stopped' }
const POLL_MS = 3000

export const colour = (agent?: Agent) => ({ '--agent': agent?.color ?? '#f2b632' }) as CSSProperties
export const when = (time: number) => new Date(time).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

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

export function Manager({ roster }: { roster: Roster }) {
  const [tasks, setTasks] = useState<Task[] | null>(null)
  const [draft, setDraft] = useState('')
  const [agentId, setAgentId] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [noticed, setNoticed] = useState(0)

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
  useEffect(() => {
    // Only a hint, so if it fails there is nothing to tell the person.
    send<Profile>('GET', '/api/profile').then((p) => setNoticed(p.suggestions.length), () => {})
  }, [])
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

  const byId = (id: string) => roster.agents.find((a) => a.id === id)
  const chosen = byId(agentId)

  // One prompt from every agent first, then the rest. Choosing an agent shows only theirs.
  const ideas = [0, 1, 2, 3].flatMap((i) =>
    roster.agents.filter((a) => a.ideas[i] && (!chosen || a === chosen)).map((agent) => ({ agent, text: agent.ideas[i] })),
  )
  const few = chosen ? ideas.length : roster.agents.filter((a) => a.ideas.length > 0).length

  const all = tasks ?? []
  const working = all.filter((t) => t.status === 'running').reverse()
  const waiting = all.filter((t) => t.status === 'queued').reverse()
  const log = [...waiting, ...all.filter((t) => !isActive(t))]
  const empty = Math.max(0, roster.slots - working.length)

  const stop = (task: Task) => run(() => send('POST', `/api/tasks/${task.id}/stop`, {}))

  return (
    <main className="shelf manager">
      {!roster.ready && (
        <p className="notice">
          Agents can't reply yet. Add your OpenRouter key to the <code>.env</code> file and restart the app.
        </p>
      )}
      {noticed > 0 && (
        <p className="notice">
          {MANAGER_NAME} has {noticed === 1 ? 'a suggestion' : `${noticed} suggestions`} for your profile. <a href="#account">Take a look</a>
        </p>
      )}

      <form className="deck" onSubmit={onSubmit} style={colour(chosen)}>
        <label className="deck-prompt">
          <span>What do you need done?</span>
          <textarea
            value={draft}
            rows={3}
            maxLength={4000}
            placeholder="Plan dinners for the week and check if Saturday is dry enough for a barbecue"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onSubmit(e)
            }}
          />
        </label>

        {/* Keys on a wide screen, the phone's own picker on a narrow one */}
        <fieldset className="lines">
          <legend>Who should do it?</legend>
          {[undefined, ...roster.agents].map((agent) => (
            <label key={agent?.id ?? ''} style={colour(agent)}>
              <input type="radio" name="agent" checked={agentId === (agent?.id ?? '')} onChange={() => setAgentId(agent?.id ?? '')} />
              <Sprite seed={agent?.id ?? 'manager'} />
              <span>{agent?.name ?? `${MANAGER_NAME} decides`}</span>
            </label>
          ))}
        </fieldset>
        <label className="lines-small">
          Who should do it?
          <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">{MANAGER_NAME} decides</option>
            {roster.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>

        {error && <p className="error" role="alert">{error}</p>}
        <div className="deck-foot">
          <p>{chosen?.tagline ?? `${MANAGER_NAME} picks the best agent, and splits up mixed requests.`}</p>
          <kbd>Ctrl + Enter</kbd>
          <button className="key key-main" type="submit" disabled={sending || !draft.trim()}>Start task</button>
        </div>
      </form>

      <section>
        <div className="section-top">
          <h2>Working now</h2>
          <p className="readout">
            {working.length} of {Math.max(roster.slots, working.length)} in use{waiting.length > 0 && `, ${waiting.length} waiting`}
          </p>
        </div>
        <ul className="slots">
          {working.map((task) => (
            <li key={task.id} className="slot" style={colour(byId(task.agent))}>
              <a className="slot-cart" href={`#task/${task.id}`}>
                <Sprite seed={task.agent || 'manager'} />
                <span className="slot-name">{byId(task.agent)?.name ?? (task.agent || MANAGER_NAME)}</span>
                <span className="slot-prompt">{task.prompt}</span>
              </a>
              <div className="slot-lcd">
                <p>{task.stage}</p>
                <button type="button" className="link" aria-label={`Stop: ${task.prompt}`} onClick={() => stop(task)}>Stop</button>
                <i className="sweep" aria-hidden="true" />
              </div>
            </li>
          ))}
          {Array.from({ length: empty }, (_, i) => (
            <li key={`empty-${i}`} className="slot slot-empty">
              <i aria-hidden="true" />
              <p>Slot {working.length + i + 1} free</p>
            </li>
          ))}
        </ul>
      </section>

      <div className="manager-lower">
        <section>
          <div className="section-top">
            <h2>Task log</h2>
            {all.some((t) => !isActive(t)) && (
              <button type="button" className="link" onClick={() => confirm('Delete every task that is no longer running?') && run(() => send('POST', '/api/tasks/clear', {}))}>
                Clear finished
              </button>
            )}
          </div>
          {tasks && log.length === 0 && (
            <p>{working.length > 0 ? 'Results land here when they finish.' : 'Nothing here yet. Type a request or start a ready-made prompt.'} You can close the app while tasks run.</p>
          )}
          {log.length > 0 && (
            <ul className="log">
              {log.map((task) => (
                <li key={task.id} style={colour(byId(task.agent))} data-status={task.status}>
                  <a href={`#task/${task.id}`}>
                    <Sprite seed={task.agent || 'manager'} />
                    <span className="log-text">
                      <span className="log-prompt">{task.prompt}</span>
                      <span className="log-meta">
                        <b>{STATUS[task.status]}</b> {byId(task.agent)?.name ?? (task.agent || MANAGER_NAME)}, {when(task.created_at)}
                      </span>
                      {(task.status === 'failed' || (task.status === 'queued' && task.stage !== 'Waiting to start')) && <span className="log-meta">{task.stage}</span>}
                    </span>
                  </a>
                  {isActive(task) ? (
                    <button type="button" className="link" aria-label={`Stop: ${task.prompt}`} onClick={() => stop(task)}>Stop</button>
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
              ))}
            </ul>
          )}
        </section>

        <section>
          <div className="section-top">
            <h2>Ready-made prompts</h2>
            {ideas.length > few && (
              <button type="button" className="link" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : 'Show more'}</button>
            )}
          </div>
          {ideas.length === 0 ? (
            <p>{chosen ? `${chosen.name} has none. Type a request instead.` : 'None yet.'}</p>
          ) : (
            <ul className="ideas">
              {(showAll ? ideas : ideas.slice(0, few)).map(({ agent, text }) => (
                <li key={agent.id + text} style={colour(agent)}>
                  <button type="button" disabled={sending} title={`Start this with ${agent.name}`} onClick={() => start(text, agent.id)}>
                    <Sprite seed={agent.id} />
                    <span>{text}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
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
          <p className="paper-date">{agent?.name ?? MANAGER_NAME}, {when(task.created_at)}</p>
          {task.status === 'done' ? (
            <div className="task-result">
              {task.stage && !task.research && <p className="error">{task.stage}</p>}
              {task.research && <p>The report is ready.</p>}
              {task.lesson ? (
                <LessonCard id={`task-${id}`} lesson={task.lesson} html={task.result} />
              ) : (
                task.result && <SpokenReply id={`task-${id}`} text={task.result} notices={task.notices} save={agent && { agent: agent.id, question: task.prompt }} />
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
