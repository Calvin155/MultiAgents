import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from 'react'
import { type Agent, type ResearchItem, type ResearchList, type ResearchReport, send } from './api.ts'
import { Reply } from './Chat.tsx'
import { spokenText, stopSpeaking } from './speech.ts'
import { SpeakButton } from './Voice.tsx'

const day = (time: number) => new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const isActive = (item: ResearchItem) => item.status === 'queued' || item.status === 'running'

export function Research({ agent, reportId }: { agent: Agent; reportId?: string }) {
  return (
    <main className="shelf research" style={{ '--agent': agent.color } as CSSProperties}>
      {reportId ? <Report key={reportId} id={reportId} agent={agent} /> : <Topics agent={agent} />}
    </main>
  )
}

function Topics({ agent }: { agent: Agent }) {
  const [list, setList] = useState<ResearchList | null>(null)
  const [error, setError] = useState('')
  const active = list?.jobs.some(isActive) ?? false

  async function run(action?: () => Promise<unknown>) {
    try {
      await action?.()
      setList(await send<ResearchList>('GET', '/api/research'))
      setError('')
    } catch (err) {
      setError((err as Error).message)
    }
  }
  useEffect(() => void run(), [])
  useEffect(() => {
    if (!active) return
    const timer = setInterval(run, 4000)
    return () => clearInterval(timer)
  }, [active])

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    run(async () => {
      await send('POST', '/api/research', { topic: data.get('topic'), follow: data.get('follow') === 'on' })
      form.reset()
    })
  }

  return (
    <>
      <header className="shelf-top">
        <h1>{agent.name}</h1>
        <a className="key" href="#/">Eject</a>
      </header>
      <form className="form" onSubmit={start}>
        <label>
          What should I look into?
          <textarea name="topic" rows={3} required minLength={4} maxLength={400} placeholder="Is a heat pump worth it for an older house?" />
        </label>
        <label className="check">
          <input type="checkbox" name="follow" />
          Follow this topic with a new report every week
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="key key-main" type="submit">Start research</button>
      </form>
      <p>A report takes a few minutes, or longer when the free models are busy. You can close the app while it works.</p>

      <section>
        <h2>Reports</h2>
        {list?.jobs.length === 0 && <p>No reports yet.</p>}
        <ul className="rows" aria-live="polite">
          {list?.jobs.map((job) => (
            <li key={job.id}>
              <div>
                {job.status === 'done' ? <a href={`#/${agent.id}/${job.id}`}>{job.topic}</a> : job.topic}
                <small className={job.status === 'running' ? 'waiting' : undefined}>{job.status === 'done' ? day(job.created_at) : job.stage}</small>
              </div>
              {isActive(job) ? (
                <button type="button" className="link" aria-label={`Stop ${job.topic}`} onClick={() => run(() => send('POST', `/api/research/${job.id}/stop`, {}))}>
                  Stop
                </button>
              ) : (
                <button
                  type="button"
                  className="link"
                  aria-label={`Delete ${job.topic}`}
                  onClick={() => confirm('Delete this report?') && run(() => send('DELETE', `/api/research/${job.id}`))}
                >
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {list && list.follows.length > 0 && (
        <section>
          <h2>Topics you follow</h2>
          <ul className="rows">
            {list.follows.map((follow) => (
              <li key={follow.id}>
                <div>
                  {follow.topic}
                  <small>Next report {day(follow.next_at)}</small>
                </div>
                <button type="button" className="link" aria-label={`Stop following ${follow.topic}`} onClick={() => run(() => send('DELETE', `/api/research/follows/${follow.id}`))}>
                  Stop following
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

function Report({ id, agent }: { id: string; agent: Agent }) {
  const [report, setReport] = useState<ResearchReport | null>(null)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    send<ResearchReport>('GET', `/api/research/${encodeURIComponent(id)}`).then(setReport, (err) => setError(err.message))
    return stopSpeaking
  }, [id])

  return (
    <>
      <header className="shelf-top">
        <a className="key" href={`#/${agent.id}`}>All reports</a>
        {report?.report && <a className="key key-main" href={`#/${agent.id}/${id}/ask`}>Ask about this</a>}
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {report && (
        <article className="paper" ref={box}>
          <h2>{report.topic}</h2>
          <p className="paper-date">{day(report.created_at)}</p>
          {report.report ? (
            <>
              <SpeakButton id={`report-${id}`} getText={() => spokenText(box.current!.querySelector('.from-agent')!)} />
              <Reply text={report.report} />
            </>
          ) : (
            <p>{report.stage}</p>
          )}
        </article>
      )}
    </>
  )
}
