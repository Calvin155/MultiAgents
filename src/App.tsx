import { useEffect, useState, useSyncExternalStore } from 'react'
import { fetchRoster, type Roster } from './api.ts'
import { Chat } from './Chat.tsx'
import { Shelf } from './Shelf.tsx'

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

export function App() {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  const [roster, setRoster] = useState<Roster | null>(null)
  const [failed, setFailed] = useState(false)

  function load() {
    setFailed(false)
    fetchRoster().then(setRoster, () => setFailed(true))
  }
  useEffect(load, [])

  if (failed) {
    return (
      <main className="shelf">
        <h1>No signal</h1>
        <p>The app can't reach its server. Check that it's running, then try again.</p>
        <button className="key" type="button" onClick={load}>Try again</button>
      </main>
    )
  }
  if (!roster) return null

  const agent = roster.agents.find((a) => `#/${encodeURIComponent(a.id)}` === hash)
  return agent ? <Chat key={agent.id} agent={agent} /> : <Shelf roster={roster} />
}
