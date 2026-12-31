import { useEffect, useState, useSyncExternalStore } from 'react'
import { Account } from './Account.tsx'
import { fetchRoster, LOGGED_OUT, type Roster, send, type User } from './api.ts'
import { Chat } from './Chat.tsx'
import { Login } from './Login.tsx'
import { Manager, TaskPage } from './Manager.tsx'
import { Research } from './Research.tsx'
import { Saved, SavedPage } from './Saved.tsx'
import { Shelf } from './Shelf.tsx'
import { TopBar } from './TopBar.tsx'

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
      <>
        <TopBar page="account" user={user} />
        <Account
          user={user}
          onLogout={() => {
            location.hash = '#/'
            setSession({ user: null, setup: false })
          }}
        />
      </>
    )
  }
  if (hash === '#agents') return <><TopBar page="agents" user={user} /><Shelf roster={roster} /></>
  if (hash === '#saved') return <><TopBar page="saved" user={user} /><Saved roster={roster} /></>
  if (hash.startsWith('#saved/')) return <SavedPage key={hash} id={hash.slice(7)} roster={roster} />
  if (hash.startsWith('#task/')) return <TaskPage key={hash} id={hash.slice(6)} roster={roster} user={user} />
  // #/agent, or for research #/agent/report and #/agent/report/ask
  const [, agentId, reportId, action] = hash.split('/')
  const agent = roster.agents.find((a) => encodeURIComponent(a.id) === agentId)
  if (!agent) return <><TopBar page="manager" user={user} /><Manager roster={roster} /></>
  if (agent.output !== 'research') return <Chat key={agent.id} agent={agent} user={user} />
  if (reportId && action === 'ask') return <Chat key={hash} agent={agent} user={user} reportId={reportId} />
  return <Research agent={agent} reportId={reportId} />
}
