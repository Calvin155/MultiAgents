import { type CSSProperties, useState } from 'react'
import type { Roster, User } from './api.ts'
import { Sprite } from './Sprite.tsx'
import { currentTheme, saveTheme } from './theme.ts'

function ThemeButton() {
  const [theme, setTheme] = useState(currentTheme)
  const other = theme === 'dark' ? 'light' : 'dark'
  return (
    <button
      className="key"
      type="button"
      onClick={() => {
        saveTheme(other)
        setTheme(other)
      }}
    >
      {other === 'dark' ? 'Dark mode' : 'Light mode'}
    </button>
  )
}

export function Shelf({ roster, user }: { roster: Roster; user: User }) {
  return (
    <main className="shelf">
      <header className="shelf-top">
        <h1>Pick an agent</h1>
        <nav className="shelf-buttons">
          <a className="key" href="#account">{user.username}</a>
          <ThemeButton />
        </nav>
      </header>
      {!roster.ready && (
        <p className="notice">
          Agents can't reply yet. Add your OpenRouter key to the <code>.env</code> file and restart the app.
        </p>
      )}
      {roster.problems.length > 0 && (
        <p className="notice">
          Couldn't load: {roster.problems.join(', ')}. Each agent folder needs a valid <code>agent.json</code> and a{' '}
          <code>prompt.md</code>.
        </p>
      )}
      {roster.agents.length === 0 && <p>No agents yet. Add a folder to <code>agents</code> and refresh.</p>}
      <ul className="carts">
        {roster.agents.map((agent) => (
          <li key={agent.id}>
            <a className="cart" href={`#/${encodeURIComponent(agent.id)}`} style={{ '--agent': agent.color } as CSSProperties}>
              <span className="cart-label">
                <Sprite seed={agent.id} />
                <span className="cart-name">{agent.name}</span>
                <span className="cart-tagline">{agent.tagline}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  )
}
