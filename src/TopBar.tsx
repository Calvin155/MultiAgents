import { useEffect, useRef, useState } from 'react'
import type { User } from './api.ts'
import { Sprite } from './Sprite.tsx'
import { currentTheme, saveTheme } from './theme.ts'

/** Change this to rename the Manager everywhere in the app. */
export const MANAGER_NAME = 'Otto'

export type Page = 'manager' | 'agents' | 'saved' | 'account'

/** The menu and page title. Wide screens show the menu along the top, phones behind a menu button. */
export function TopBar({ page, user }: { page: Page; user: User }) {
  const [theme, setTheme] = useState(currentTheme)
  const drawer = useRef<HTMLDialogElement>(null)
  const other = theme === 'dark' ? 'light' : 'dark'
  const title = { manager: MANAGER_NAME, agents: 'Pick an agent', saved: 'Saved', account: user.username }[page]

  // Turning a phone sideways can bring the full menu back, so don't leave the drawer open over it.
  useEffect(() => {
    const wide = matchMedia('(min-width: 601px)')
    const close = () => drawer.current?.close()
    wide.addEventListener('change', close)
    return () => wide.removeEventListener('change', close)
  }, [])

  const link = (to: Page, href: string, text: string) => (
    <a className="key" href={href} aria-current={page === to ? 'page' : undefined} onClick={() => drawer.current?.close()}>{text}</a>
  )
  const items = (
    <>
      {link('manager', '#/', 'Manager')}
      {link('agents', '#agents', 'Agents')}
      {link('saved', '#saved', 'Saved')}
      {link('account', '#account', user.username)}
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
    </>
  )

  return (
    <header className="topbar">
      <nav className="menu" aria-label="Main">{items}</nav>
      <button className="key burger" type="button" aria-label="Open menu" aria-haspopup="dialog" onClick={() => drawer.current?.showModal()}>
        <i aria-hidden="true" />
      </button>
      <div className="page-title">
        {page === 'manager' && <Sprite seed="manager" />}
        <div>
          <h1>{title}</h1>
          {page === 'manager' && <p>Agent manager</p>}
        </div>
      </div>
      {/* The dialog has no padding, so a tap on the dialog itself is a tap outside the menu */}
      <dialog className="drawer" ref={drawer} aria-label="Menu" onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <nav aria-label="Main">
          <button className="key drawer-close" type="button" onClick={() => drawer.current?.close()}>Close</button>
          {items}
        </nav>
      </dialog>
    </header>
  )
}
