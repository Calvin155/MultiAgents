import { useEffect, useState } from 'react'
import { type Roster, type SavedAnswer, type SavedItem, send } from './api.ts'
import { SpokenReply } from './Chat.tsx'
import { colour, when } from './Manager.tsx'
import { stopSpeaking } from './speech.ts'

/** The start of an answer without its markdown symbols. */
const plain = (text: string) =>
  text.replace(/\[([^\]]*)\]\([^)]*\)?/g, '$1').replace(/[#*_`>|~]|-{3,}/g, '').replace(/\s+/g, ' ').trim().slice(0, 140)

export function Saved({ roster }: { roster: Roster }) {
  const [items, setItems] = useState<SavedItem[] | null>(null)
  const [error, setError] = useState('')

  async function run(action?: () => Promise<unknown>) {
    try {
      await action?.()
      setItems(await send<SavedItem[]>('GET', '/api/saved'))
      setError('')
    } catch (err) {
      setError((err as Error).message)
    }
  }
  useEffect(() => void run(), [])

  return (
    <main className="shelf research">
      {error && <p className="error" role="alert">{error}</p>}
      {items?.length === 0 && <p>Nothing saved yet. Tap "Save answer" under any reply to keep it here.</p>}
      <ul className="rows">
        {items?.map((item) => (
          <li key={item.id}>
            <div>
              <a href={`#saved/${item.id}`}>{item.question.slice(0, 200) || plain(item.preview)}</a>
              <small>{roster.agents.find((a) => a.id === item.agent)?.name ?? item.agent}, {when(item.created_at)}</small>
              <small>{plain(item.preview)}</small>
            </div>
            <button
              type="button"
              className="link"
              aria-label={`Delete: ${item.question}`}
              onClick={() => confirm('Delete this saved answer?') && run(() => send('DELETE', `/api/saved/${item.id}`))}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </main>
  )
}

export function SavedPage({ id, roster }: { id: string; roster: Roster }) {
  const [item, setItem] = useState<SavedAnswer | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    send<SavedAnswer>('GET', `/api/saved/${encodeURIComponent(id)}`).then(setItem, (err: Error) => setError(err.message))
    return stopSpeaking
  }, [id])
  const agent = roster.agents.find((a) => a.id === item?.agent)

  return (
    <main className="shelf research" style={colour(agent)}>
      <header className="shelf-top">
        <a className="key" href="#saved">All saved</a>
        {agent && <a className="key" href={`#/${encodeURIComponent(agent.id)}`}>Open {agent.name}</a>}
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {item && (
        <article className="paper">
          <h2 className="task-title">{item.question || 'Saved answer'}</h2>
          <p className="paper-date">{agent?.name ?? item.agent}, {when(item.created_at)}</p>
          <div className="task-result">
            <SpokenReply id={`saved-${id}`} text={item.answer} />
          </div>
        </article>
      )}
    </main>
  )
}
