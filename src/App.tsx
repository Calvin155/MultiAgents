import { useEffect, useState, useSyncExternalStore } from 'react'
import { Account } from './Account.tsx'
import { fetchRoster, LOGGED_OUT, type Roster, send, type User } from './api.ts'
import { Chat } from './Chat.tsx'
import { Login } from './Login.tsx'
import { Shelf } from './Shelf.tsx'

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

interface Session {
  user: User | null
  setup: boolean
}

export function App() {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  const [session, setSession] = useState<Session | null>(null)
  const [roster, setRoster] = useState<Roster | null>(null)
  const [failed, setFailed] = useState(false)

  async function load() {
    setFailed(false)
    try {
      const next = await send<Session>('GET', '/api/me')
      if (next.user) setRoster(await fetchRoster())
      setSession(next)
    } catch {
      setFailed(true)
    }
  }
  useEffect(() => void load(), [])

  // Any request can find that the login has ended, such as after a password change.
  useEffect(() => {
    const logOut = () => setSession({ user: null, setup: false })
    window.addEventListener(LOGGED_OUT, logOut)
    return () => window.removeEventListener(LOGGED_OUT, logOut)
  }, [])

  if (failed) {
    return (
      <main className="shelf">
        <h1>No signal</h1>
        <p>The app can't reach its server. Check that it's running, then try again.</p>
        <button className="key" type="button" onClick={load}>Try again</button>
      </main>
    )
  }
  if (!session) return null
  if (!session.user) return <Login setup={session.setup} onDone={load} />
  if (!roster) return null

  const { user } = session
  if (hash === '#account') {
    return (
      <Account
        user={user}
        onLogout={() => {
          location.hash = '#/'
          setSession({ user: null, setup: false })
        }}
      />
    )
  }
  const agent = roster.agents.find((a) => `#/${encodeURIComponent(a.id)}` === hash)
  return agent ? <Chat key={agent.id} agent={agent} user={user} /> : <Shelf roster={roster} user={user} />
}
