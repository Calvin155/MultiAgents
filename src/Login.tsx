import { type FormEvent, useState } from 'react'
import { send, type User } from './api.ts'

export function Login({ setup, onDone }: { setup: boolean; onDone: (user: User) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const { user } = await send<{ user: User }>('POST', setup ? '/api/setup' : '/api/login', Object.fromEntries(form))
      onDone(user)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <main className="shelf login">
      <h1>{setup ? 'Create the owner account' : 'Log in'}</h1>
      {setup && <p>You're the first one here. The owner can add accounts for other people at home.</p>}
      <form className="form" onSubmit={submit}>
        <label>
          Username
          <input name="username" autoComplete="username" autoCapitalize="none" required maxLength={30} />
        </label>
        <label>
          Password{setup && ', at least 8 characters'}
          <input name="password" type="password" autoComplete={setup ? 'new-password' : 'current-password'} required minLength={setup ? 8 : undefined} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="key key-main" type="submit" disabled={busy}>{setup ? 'Create account' : 'Log in'}</button>
      </form>
    </main>
  )
}
