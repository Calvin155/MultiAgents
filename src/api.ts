export interface Agent {
  id: string
  name: string
  tagline: string
  color: string
  starters: string[]
  ideas: string[]
  output: 'chat' | 'lesson' | 'research'
}

export interface Lesson {
  title: string
  url: string
}

export interface Roster {
  ready: boolean
  /** How many tasks can run at the same time */
  slots: number
  problems: string[]
  agents: Agent[]
}

export interface Message {
  role: 'user' | 'assistant'
  content: string
  lesson?: Lesson
  /** Things the agent saved or deleted while answering */
  notices?: string[]
}

export interface User {
  id: number
  username: string
  role: 'owner' | 'member'
}

export type Status = 'queued' | 'running' | 'done' | 'failed' | 'stopped'

export const isActive = ({ status }: { status: Status }) => status === 'queued' || status === 'running'

export interface Task {
  id: number
  /** Empty while the Manager is choosing */
  agent: string
  prompt: string
  status: Status
  stage: string
  /** The report this task started, for the Researcher */
  research: number | null
  created_at: number
}

export interface TaskResult extends Task {
  result: string
  lesson?: Lesson
  notices?: string[]
}

export interface Profile {
  about: string
  /** Whether the app may suggest updates from what they type */
  learn: boolean
  /** Messages it has not looked at yet */
  unread: number
  suggestions: { id: number; text: string; replaces: string; quote: string }[]
}

export interface SavedItem {
  id: number
  agent: string
  question: string
  /** The start of the answer */
  preview: string
  created_at: number
}

export type SavedAnswer = Omit<SavedItem, 'preview'> & { answer: string }

export interface ResearchItem {
  id: number
  topic: string
  status: Status
  stage: string
  created_at: number
}

export interface ResearchReport extends ResearchItem {
  report: string
}

export interface ResearchList {
  jobs: ResearchItem[]
  follows: { id: number; topic: string; next_at: number }[]
}

export type Kind = 'preference' | 'meal' | 'workout'

export interface SavedRecord {
  id: number
  kind: Kind
  date: string
  title: string
  details: string
}

type StreamEvent =
  | { type: 'model'; model: string }
  | { type: 'text'; text: string }
  | { type: 'lesson'; lesson: Lesson }
  | { type: 'restart' }
  | { type: 'notice'; text: string }
  | { type: 'error'; error: string }

/** Sent to the window when the server says the login has ended. */
export const LOGGED_OUT = 'logged-out'

async function failure(res: Response): Promise<Error> {
  const body = await res.json().catch(() => null)
  if (res.status === 401 && !res.url.endsWith('/api/login')) window.dispatchEvent(new Event(LOGGED_OUT))
  return new Error(body?.error ?? 'The server is not responding.')
}

export async function send<T>(method: 'GET' | 'POST' | 'DELETE', url: string, body?: object): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  }).catch(() => {
    throw new Error("Can't reach the server. Check your connection.")
  })
  if (!res.ok) throw await failure(res)
  return res.json()
}

export const fetchRoster = () => send<Roster>('GET', '/api/agents')

export const fetchLessons = () => send<Lesson[]>('GET', '/api/lessons')

export async function streamChat(
  agentId: string,
  messages: Message[],
  report: string | undefined,
  signal: AbortSignal,
  on: { text: (text: string) => void; model: (model: string) => void; lesson: (lesson: Lesson) => void; restart: () => void; notice: (text: string) => void },
) {
  const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}/chat`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: messages.map(({ role, content }) => ({ role, content })), report }),
  })
  if (!res.ok || !res.body) throw await failure(res)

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
      if (event.type === 'notice') on.notice(event.text)
      if (event.type === 'lesson') on.lesson(event.lesson)
    }
  }
}
