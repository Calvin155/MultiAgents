import { type FormEvent, useEffect, useState } from 'react'
import { type Kind, type SavedRecord, send, type User } from './api.ts'

const KINDS: { kind: Kind; heading: string; empty: string; hint: string }[] = [
  { kind: 'preference', heading: 'Preferences', empty: 'Nothing saved. Tell Chef, Coach or Sidekick what you like, or add it here.', hint: 'Allergic to peanuts' },
  { kind: 'meal', heading: 'Meals', empty: 'No meals yet. Tell Chef what you cooked, or add it here.', hint: 'Egg fried rice' },
  { kind: 'workout', heading: 'Workouts', empty: 'No workouts yet. Tell Coach what you did, or add it here.', hint: '5 km run' },
]

/** Runs a request and keeps track of its error message. */
function useAction() {
  const [error, setError] = useState('')
  async function run(action: () => Promise<void>) {
    setError('')
    try {
      await action()
    } catch (err) {
      setError((err as Error).message)
    }
  }
  return { error, run }
}

export function Account({ user, onLogout }: { user: User; onLogout: () => void }) {
  const { error, run } = useAction()
  return (
    <main className="shelf account">
      <header className="shelf-top">
        <h1>{user.username}</h1>
        <nav className="shelf-buttons">
          <a className="key" href="#/">Back to agents</a>
          <button className="key" type="button" onClick={() => run(async () => { await send('POST', '/api/logout', {}); onLogout() })}>
            Log out
          </button>
        </nav>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      <Records />
      <Password />
      {user.role === 'owner' && <People />}
    </main>
  )
}

function Records() {
  const [records, setRecords] = useState<SavedRecord[]>([])
  const [kind, setKind] = useState<Kind>('preference')
  const { error, run } = useAction()
  const load = async () => setRecords(await send<SavedRecord[]>('GET', '/api/records'))
  useEffect(() => void run(load), [])

  const view = KINDS.find((k) => k.kind === kind)!
  const shown = records.filter((r) => r.kind === kind)

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    run(async () => {
      await send('POST', '/api/records', { kind, ...Object.fromEntries(new FormData(form)) })
      form.reset()
      await load()
    })
  }

  return (
    <section>
      <h2>What the agents know about you</h2>
      <p>Only you can see this list. The agents that use it send it to the AI model along with your messages.</p>
      <div className="tabs">
        {KINDS.map((k) => (
          <button key={k.kind} type="button" className="key" aria-pressed={k.kind === kind} onClick={() => setKind(k.kind)}>
            {k.heading}
          </button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {shown.length === 0 && <p>{view.empty}</p>}
      <ul className="rows">
        {shown.map((r) => (
          <li key={r.id}>
            <div>
              {r.title}
              <small>{[kind !== 'preference' && r.date, r.details].filter(Boolean).join(', ')}</small>
            </div>
            <button
              type="button"
              className="link"
              aria-label={`Delete ${r.title}`}
              onClick={() => run(async () => { await send('DELETE', `/api/records/${r.id}`); await load() })}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
      <form className="form" key={kind} onSubmit={add}>
        <label>
          Add {kind === 'preference' ? 'a preference' : `a ${kind}`}
          <input name="title" required maxLength={200} placeholder={view.hint} />
        </label>
        <label>
          Details, optional
          <input name="details" maxLength={1000} />
        </label>
        {kind !== 'preference' && (
          <label>
            Date, today if left empty
            <input name="date" type="date" />
          </label>
        )}
        <button className="key" type="submit">Add</button>
      </form>
    </section>
  )
}

function Password() {
  const { error, run } = useAction()
  const [done, setDone] = useState(false)

  function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setDone(false)
    run(async () => {
      await send('POST', '/api/password', Object.fromEntries(new FormData(form)))
      form.reset()
      setDone(true)
    })
  }

  return (
    <section>
      <h2>Change password</h2>
      <form className="form" onSubmit={change}>
        <label>
          Current password
          <input name="current" type="password" autoComplete="current-password" required />
        </label>
        <label>
          New password, at least 8 characters
          <input name="password" type="password" autoComplete="new-password" required minLength={8} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        {done && <p role="status">Password changed. Your other devices have been logged out.</p>}
        <button className="key" type="submit">Change password</button>
      </form>
    </section>
  )
}

function People() {
  const [people, setPeople] = useState<User[]>([])
  const { error, run } = useAction()
  const load = async () => setPeople(await send<User[]>('GET', '/api/people'))
  useEffect(() => void run(load), [])

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    run(async () => {
      await send('POST', '/api/people', Object.fromEntries(new FormData(form)))
      form.reset()
      await load()
    })
  }

  function remove(person: User) {
    if (!confirm(`Remove ${person.username}? This also deletes everything saved about them.`)) return
    run(async () => {
      await send('DELETE', `/api/people/${person.id}`)
      await load()
    })
  }

  return (
    <section>
      <h2>People</h2>
      <ul className="rows">
        {people.map((p) => (
          <li key={p.id}>
            <div>{p.username}{p.role === 'owner' && <small>Owner</small>}</div>
            {p.role !== 'owner' && (
              <button type="button" className="link" aria-label={`Remove ${p.username}`} onClick={() => remove(p)}>Remove</button>
            )}
          </li>
        ))}
      </ul>
      <form className="form" onSubmit={add}>
        <label>
          New person's username
          <input name="username" autoComplete="off" autoCapitalize="none" required maxLength={30} />
        </label>
        <label>
          Their first password, which they can change
          <input name="password" type="password" autoComplete="new-password" required minLength={8} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="key" type="submit">Add person</button>
      </form>
    </section>
  )
}
