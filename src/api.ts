export interface Agent {
  id: string
  name: string
  tagline: string
  color: string
  starters: string[]
  output: 'chat' | 'lesson'
}

export interface Lesson {
  title: string
  url: string
}

export interface Roster {
  ready: boolean
  problems: string[]
  agents: Agent[]
}

export interface Message {
  role: 'user' | 'assistant'
  content: string
  lesson?: Lesson
}

type StreamEvent =
  | { type: 'model'; model: string }
  | { type: 'text'; text: string }
  | { type: 'lesson'; lesson: Lesson }
  | { type: 'restart' }
  | { type: 'error'; error: string }

export async function fetchRoster(): Promise<Roster> {
  const res = await fetch('/api/agents')
  if (!res.ok) throw new Error('The server is not responding.')
  return res.json()
}

export async function fetchLessons(): Promise<Lesson[]> {
  const res = await fetch('/api/lessons')
  return res.ok ? res.json() : []
}

export async function streamChat(
  agentId: string,
  messages: Message[],
  signal: AbortSignal,
  on: { text: (text: string) => void; model: (model: string) => void; lesson: (lesson: Lesson) => void; restart: () => void },
) {
  const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}/chat`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: messages.map(({ role, content }) => ({ role, content })) }),
  })
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => null)
    throw new Error(body?.error ?? 'The server is not responding.')
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) return
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const event: StreamEvent = JSON.parse(line)
      if (event.type === 'error') throw new Error(event.error)
      if (event.type === 'model') on.model(event.model)
      if (event.type === 'text') on.text(event.text)
      if (event.type === 'restart') on.restart()
      if (event.type === 'lesson') on.lesson(event.lesson)
    }
  }
}
