import { type CSSProperties, type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { type Agent, fetchLessons, type Lesson, type Message, streamChat } from './api.ts'
import { Sprite } from './Sprite.tsx'

function loadHistory(key: string): Message[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]')
  } catch {
    return []
  }
}

/** Lessons arrive as raw HTML, which is only worth showing once it is a finished page. */
const isHtml = (text: string) => /^\s*(```(html)?\s*)?</i.test(text)

export function Chat({ agent }: { agent: Agent }) {
  const storageKey = `chat:${agent.id}`
  const [messages, setMessages] = useState<Message[]>(() => loadHistory(storageKey))
  const [draft, setDraft] = useState('')
  const [reply, setReply] = useState<string | null>(null)
  const [model, setModel] = useState('')
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  const screen = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const [lessons, setLessons] = useState<Lesson[]>([])
  const busy = reply !== null
  const teaches = agent.output === 'lesson'
  const empty = messages.length === 0

  useEffect(() => {
    if (teaches && empty) fetchLessons().then(setLessons, () => setLessons([]))
  }, [teaches, empty])

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(messages))
    } catch {
      // Storage full or blocked: the chat still works, it just won't be remembered.
    }
  }, [storageKey, messages])

  useEffect(() => () => request.current?.abort(), [])

  // Follow the reply, unless the reader has scrolled up.
  useEffect(() => {
    if (pinned.current) screen.current?.scrollTo({ top: screen.current.scrollHeight })
  }, [messages, reply, error])

  // Shrink to the space above the on-screen keyboard, which iPhones otherwise draw over the page.
  useEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const fit = () => {
      if (view.scale > 1.01) return // zoomed in, not a keyboard
      document.documentElement.style.setProperty('--visible-height', `${view.height}px`)
      window.scrollTo(0, 0)
      if (pinned.current) screen.current?.scrollTo({ top: screen.current.scrollHeight })
    }
    fit()
    view.addEventListener('resize', fit)
    return () => {
      view.removeEventListener('resize', fit)
      document.documentElement.style.removeProperty('--visible-height')
    }
  }, [])

  async function ask(history: Message[]) {
    const abort = new AbortController()
    request.current = abort
    pinned.current = true
    setMessages(history)
    setError('')
    setReply('')
    let text = ''
    let lesson: Lesson | undefined
    try {
      await streamChat(agent.id, history, abort.signal, {
        model: setModel,
        restart: () => {
          text = ''
          setReply('')
        },
        lesson: (saved) => {
          lesson = saved
        },
        text: (part) => {
          text += part
          setReply(text)
        },
      })
      if (!text) setError('The model sent back an empty reply.')
    } catch (err) {
      if (!abort.signal.aborted) setError(err instanceof Error ? err.message : 'Something went wrong.')
    }
    if (text) setMessages([...history, { role: 'assistant', content: text, lesson }])
    setReply(null)
  }

  function send(content: string) {
    if (!content.trim() || busy) return
    setDraft('')
    ask([...messages, { role: 'user', content: content.trim() }])
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    send(draft)
  }

  function onKeyDown(event: KeyboardEvent) {
    // Phone keyboards have no Shift+Enter, so there Enter makes a new line and Send sends.
    if (matchMedia('(pointer: coarse)').matches) return
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      send(draft)
    }
  }

  function clear() {
    if (!confirm(`Clear your chat with ${agent.name}?`)) return
    setMessages([])
    setError('')
  }

  const canRetry = messages.at(-1)?.role === 'user'

  return (
    <main className="console" style={{ '--agent': agent.color } as CSSProperties}>
      <header className="console-top">
        <a className="key" href="#/">Eject</a>
        <h1>{agent.name}</h1>
        <button className="key" type="button" onClick={clear} disabled={busy || messages.length === 0}>
          Clear
        </button>
      </header>

      <div
        className="screen"
        ref={screen}
        tabIndex={0}
        role="log"
        aria-label={`Chat with ${agent.name}`}
        aria-busy={busy}
        onScroll={({ currentTarget: el }) => {
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}
      >
        {empty && (
          <div className="intro">
            <Sprite seed={agent.id} />
            <p>{agent.tagline}</p>
            <ul>
              {agent.starters.map((starter) => (
                <li key={starter}>
                  <button type="button" onClick={() => send(starter)}>{starter}</button>
                </li>
              ))}
            </ul>
            {lessons.length > 0 && (
              <>
                <h2>Saved lessons</h2>
                <ul>
                  {lessons.map((lesson) => (
                    <li key={lesson.url}>
                      <a href={lesson.url} target="_blank" rel="noreferrer">{lesson.title}</a>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        {messages.map((message, i) =>
          message.role === 'user' ? (
            <p key={i} className="from-user">{message.content}</p>
          ) : message.lesson ? (
            <LessonCard key={i} lesson={message.lesson} />
          ) : teaches && isHtml(message.content) ? (
            <p key={i} className="from-agent">This lesson wasn't finished, so it wasn't saved.</p>
          ) : (
            <Reply key={i} text={message.content} />
          ),
        )}
        {busy &&
          (!reply ? (
            <p className="waiting">Thinking</p>
          ) : teaches && isHtml(reply) ? (
            <p className="waiting">Writing your lesson, {reply.split(/\s+/).length} words so far</p>
          ) : (
            <Reply text={reply} />
          ))}
        {error && <p className="error" role="alert">{error}</p>}
        {!busy && canRetry && (
          <button type="button" className="retry" onClick={() => ask(messages)}>Try again</button>
        )}
      </div>

      <form className="controls" onSubmit={onSubmit}>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          placeholder={`Message ${agent.name}`}
          aria-label={`Message ${agent.name}`}
        />
        {busy ? (
          <button className="key key-main" type="button" onClick={() => request.current?.abort()}>Stop</button>
        ) : (
          <button className="key key-main" type="submit" disabled={!draft.trim()}>Send</button>
        )}
      </form>
      <p className="model">{model && `Answered by ${model}`}</p>
    </main>
  )
}

function LessonCard({ lesson }: { lesson: Lesson }) {
  return (
    <div className="lesson">
      <p>{lesson.title}</p>
      <a className="key key-main" href={lesson.url} target="_blank" rel="noreferrer">Open lesson</a>
      <a className="key" href={lesson.url} download>Download</a>
    </div>
  )
}

function Reply({ text }: { text: string }) {
  return (
    <div className="from-agent">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
          // Never load remote images that a model puts in its reply.
          img: ({ alt }) => <span>[image: {alt}]</span>,
        }}
      >
        {text}
      </Markdown>
    </div>
  )
}
