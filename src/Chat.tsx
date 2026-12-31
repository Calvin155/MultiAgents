import { type CSSProperties, type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { type Agent, fetchLessons, type Lesson, type Message, send as post, streamChat, type User } from './api.ts'
import { loadSettings, speak, spokenText, stopSpeaking, unlockSpeech } from './speech.ts'
import { Sprite } from './Sprite.tsx'
import { SpeakButton, VoiceSettings } from './Voice.tsx'

/** Each person has their own chats. Ones from before there were logins go to the owner. */
function loadHistory(key: string, oldKey: string | null): Message[] {
  try {
    const old = oldKey && localStorage.getItem(oldKey)
    if (oldKey && old && !localStorage.getItem(key)) {
      localStorage.setItem(key, old)
      localStorage.removeItem(oldKey)
    }
    return JSON.parse(localStorage.getItem(key) ?? '[]')
  } catch {
    return []
  }
}

const chatKey = (user: User, agent: Agent) => `chat:${user.id}:${agent.id}`
const oldChatKey = (user: User, agent: Agent) => (user.role === 'owner' ? `chat:${agent.id}` : null)

/** Adds a finished task to the end of a chat, once. Returns false if the browser cannot store it. */
export function appendToChat(user: User, agent: Agent, added: Message[]) {
  const history = loadHistory(chatKey(user, agent), oldChatKey(user, agent))
  if (history.at(-1)?.content === added.at(-1)?.content) return true
  try {
    localStorage.setItem(chatKey(user, agent), JSON.stringify([...history, ...added]))
    return true
  } catch {
    return false
  }
}

/** Lessons arrive as raw HTML, which is only worth showing once it is a finished page. */
const isHtml = (text: string) => /^\s*(```(html)?\s*)?</i.test(text)

/** With a reportId, the chat is about that one research report. */
export function Chat({ agent, user, reportId }: { agent: Agent; user: User; reportId?: string }) {
  const storageKey = chatKey(user, agent) + (reportId ? `:${reportId}` : '')
  const [messages, setMessages] = useState<Message[]>(() => loadHistory(storageKey, reportId ? null : oldChatKey(user, agent)))
  const [draft, setDraft] = useState('')
  const [reply, setReply] = useState<string | null>(null)
  const [model, setModel] = useState('')
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  const screen = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const lastTop = useRef(0)
  const readNext = useRef(false)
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

  // Speech carries on after leaving the page unless it is told to stop.
  useEffect(() => {
    window.addEventListener('pagehide', stopSpeaking)
    return () => {
      window.removeEventListener('pagehide', stopSpeaking)
      stopSpeaking()
    }
  }, [])

  // Read a new reply once it is on the page, if that is switched on.
  useEffect(() => {
    if (!readNext.current) return
    readNext.current = false
    const last = messages.at(-1)
    if (last?.role !== 'assistant' || !loadSettings().auto) return
    const id = String(messages.length - 1)
    if (last.lesson) return speak(id, `Your lesson is ready: ${last.lesson.title}`)
    const reply = [...(screen.current?.querySelectorAll('.from-agent') ?? [])].at(-1)
    if (reply) speak(id, spokenText(reply))
  }, [messages])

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
    stopSpeaking()
    unlockSpeech()
    setMessages(history)
    setError('')
    setReply('')
    let text = ''
    let lesson: Lesson | undefined
    const notices = new Set<string>()
    try {
      await streamChat(agent.id, history, reportId, abort.signal, {
        model: setModel,
        restart: () => {
          text = ''
          setReply('')
        },
        notice: (notice) => notices.add(notice),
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
    readNext.current = !abort.signal.aborted
    if (text) setMessages([...history, { role: 'assistant', content: text, lesson, notices: [...notices] }])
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
    stopSpeaking()
    setMessages([])
    setError('')
  }

  const canRetry = messages.at(-1)?.role === 'user'

  return (
    <main className="console" style={{ '--agent': agent.color } as CSSProperties}>
      <header className="console-top">
        <a className="key" href={reportId ? `#/${agent.id}/${reportId}` : '#agents'}>{reportId ? 'Report' : 'Eject'}</a>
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
          // New text can arrive before this runs, so being far from the end is not enough to mean "scrolled up".
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 60) pinned.current = true
          else if (el.scrollTop < lastTop.current) pinned.current = false
          lastTop.current = el.scrollTop
        }}
      >
        {empty && (
          <div className="intro">
            <Sprite seed={agent.id} />
            <p>{reportId ? 'Ask anything about this report.' : agent.tagline}</p>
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
            <LessonCard key={i} id={String(i)} lesson={message.lesson} html={message.content} />
          ) : teaches && isHtml(message.content) ? (
            <p key={i} className="from-agent">This lesson wasn't finished, so it wasn't saved.</p>
          ) : (
            <SpokenReply key={i} id={String(i)} text={message.content} notices={message.notices} save={{ agent: agent.id, question: messages[i - 1]?.content ?? '' }} />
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
      <footer className="console-foot">
        <p className="model">{model && `Answered by ${model}`}</p>
        <VoiceSettings />
      </footer>
    </main>
  )
}

interface SaveInfo {
  agent: string
  question: string
}

/** Keeps an answer on the server, so it can be opened from any device. */
function SaveButton({ agent, question, answer }: SaveInfo & { answer: string }) {
  const [state, setState] = useState<'ready' | 'saving' | 'saved'>('ready')
  const [error, setError] = useState('')
  async function save() {
    setState('saving')
    setError('')
    try {
      await post('POST', '/api/saved', { agent, question, answer })
      setState('saved')
    } catch (err) {
      setError((err as Error).message)
      setState('ready')
    }
  }
  return (
    <>
      {state === 'saved' ? (
        <span role="status">Saved. <a className="speak" href="#saved">See all</a></span>
      ) : (
        <button type="button" className="speak" disabled={state === 'saving'} onClick={save}>Save answer</button>
      )}
      {error && <span className="save-error" role="alert">{error}</span>}
    </>
  )
}

export function SpokenReply({ id, text, notices = [], save }: { id: string; text: string; notices?: string[]; save?: SaveInfo }) {
  const box = useRef<HTMLDivElement>(null)
  return (
    <div className="turn" ref={box}>
      <Reply text={text} />
      {notices.map((notice) => (
        <p key={notice} className="saved">{notice}{/^(Saved|Deleted) /.test(notice) && <>. <a href="#account">See all</a></>}</p>
      ))}
      <div className="reply-actions">
        <SpeakButton
          id={id}
          getText={() => {
            const reply = box.current?.querySelector('.from-agent')
            return reply ? spokenText(reply) : ''
          }}
        />
        {save && <SaveButton key={text} {...save} answer={text} />}
      </div>
    </div>
  )
}

/** DOMParser only reads the page, so nothing in the lesson can run here. */
const lessonText = (html: string) => spokenText(new DOMParser().parseFromString(html, 'text/html').body)

export function LessonCard({ id, lesson, html }: { id: string; lesson: Lesson; html: string }) {
  return (
    <div className="lesson">
      <p>{lesson.title}</p>
      <a className="key key-main" href={lesson.url} target="_blank" rel="noreferrer">Open lesson</a>
      <a className="key" href={lesson.url} download>Download</a>
      <SpeakButton id={id} getText={() => lessonText(html)} />
    </div>
  )
}

export function Reply({ text }: { text: string }) {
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
