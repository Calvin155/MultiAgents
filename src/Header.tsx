import { useState } from 'react'
import type { User } from './api.ts'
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

/** The top of the two main pages, with the switch between them. */
export function Header({ page, user }: { page: 'manager' | 'agents'; user: User }) {
  return (
    <header className="shelf-top">
      <h1>{page === 'manager' ? 'The Manager' : 'Pick an agent'}</h1>
      <nav className="shelf-buttons tabs">
        <a className="key" href="#/" aria-current={page === 'manager' ? 'page' : undefined}>Manager</a>
        <a className="key" href="#agents" aria-current={page === 'agents' ? 'page' : undefined}>Agents</a>
        <a className="key" href="#account">{user.username}</a>
        <ThemeButton />
      </nav>
    </header>
  )
}
