import { type FormEvent, useEffect, useState } from 'react'
import { type Kind, type Profile, type SavedRecord, send, type User } from './api.ts'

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
      {error && <p className="error" role="alert">{error}</p>}
      <AboutYou />
      <Records />
      <Password />
      {user.role === 'owner' && <People />}
      <section>
        <button className="key" type="button" onClick={() => run(async () => { await send('POST', '/api/logout', {}); onLogout() })}>
          Log out
        </button>
      </section>
    </main>
  )
}

function AboutYou() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [draft, setDraft] = useState('')
  const [done, setDone] = useState('')
  const [looking, setLooking] = useState(false)
  const { error, run } = useAction()

  function show(next: Profile) {
    setProfile(next)
    setDraft(next.about)
  }
  useEffect(() => void run(async () => show(await send<Profile>('GET', '/api/profile'))), [])

  const saveDraft = async () => show(await send<Profile>('POST', '/api/profile', { about: draft }))
  const act = (action: () => Promise<void>) => {
    setDone('')
    run(action)
  }

  function answer(id: number, accept: boolean) {
    act(async () => {
      // Keep any edits that were not saved yet, since the reply brings back the stored profile.
      if (draft !== profile?.about) await saveDraft()
      show(await send<Profile>('POST', `/api/profile/suggestions/${id}`, { accept }))
    })
  }

  async function look() {
    setLooking(true)
    setDone('')
    await run(async () => {
      const { added, ...next } = await send<Profile & { added: number }>('POST', '/api/profile/check', {})
      setProfile(next)
      setDone(added > 0 ? 'Found something. See the suggestions above.' : 'Nothing new this time.')
    })
    setLooking(false)
  }

  return (
    <section>
      <h2>About you</h2>
      <p>
        Every agent reads this and fits its answers to you. It is stored on this app's own server. It goes to the AI model with your
        messages, and some agents search the web, so leave out anything private, such as your full name, address, health or money
        details.
      </p>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault()
          act(async () => {
            await saveDraft()
            setDone('Saved. Your agents will use this from now on.')
          })
        }}
      >
        <label>
          Your interests, tastes, work and how you like answers
          <textarea
            rows={7}
            maxLength={2000}
            disabled={!profile}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              setDone('')
            }}
            placeholder="I live in Ireland. I like history, hiking and local food. Keep answers short."
          />
        </label>
        <button className="key" type="submit" disabled={!profile}>Save</button>
      </form>

      {profile && profile.suggestions.length > 0 && (
        <>
          <h3>Suggested updates</h3>
          <ul className="rows suggestions">
            {profile.suggestions.map((s) => (
              <li key={s.id}>
                <div>
                  {s.text}
                  {s.replaces && <small>Replaces: {s.replaces}</small>}
                  <small>You said: "{s.quote}"</small>
                </div>
                <span>
                  <button type="button" className="key" aria-label={`Add: ${s.text}`} onClick={() => answer(s.id, true)}>Add</button>
                  <button type="button" className="link" aria-label={`Dismiss: ${s.text}`} onClick={() => answer(s.id, false)}>Dismiss</button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="form">
        <label className="check">
          <input
            type="checkbox"
            disabled={!profile}
            checked={profile?.learn ?? false}
            onChange={(e) => {
              const on = e.target.checked
              act(async () => setProfile(await send<Profile>('POST', '/api/profile/learn', { on })))
            }}
          />
          Learn from what I type
        </label>
        <p>
          About once a day, an AI model reads your new messages and suggests updates. Nothing is added until you say so, and your
          messages are deleted after each check.
        </p>
        {profile?.learn && (
          <button type="button" className="key" disabled={looking || profile.unread === 0} onClick={look}>
            {looking ? 'Looking' : profile.unread === 0 ? 'No new messages to check' : `Check ${profile.unread} new ${profile.unread === 1 ? 'message' : 'messages'} now`}
          </button>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {done && <p role="status">{done}</p>}
      </div>
    </section>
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
      <h2>Saved details</h2>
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
