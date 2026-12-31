import type { Agent } from './agents.ts'
import { type User, UserError } from './auth.ts'
import { type Lesson, saveLesson } from './lessons.ts'
import { newsBriefing } from './news.ts'
import { chat, type ChatEvent, type ChatMessage, freeModels } from './openrouter.ts'
import { profileText } from './profile.ts'
import { memoryText, memoryTools } from './records.ts'
import { finishedReport } from './research.ts'
import { TOOLS } from './tools.ts'
import { webTools } from './web.ts'

export interface Run {
  agent: Agent
  user: User
  messages: ChatMessage[]
  /** The research report being discussed, if any */
  reportId?: unknown
  /** Nobody is there to answer questions */
  background?: boolean
  signal: AbortSignal
}

export type RunEvent =
  | Exclude<ChatEvent, { type: 'cutoff' }>
  | { type: 'lesson'; lesson: Lesson }
  /** The reply is usable, but something is wrong with it */
  | { type: 'error'; error: string }

async function instructions({ agent, user, reportId, background }: Run): Promise<string> {
  const parts = [agent.prompt, `The date and time now is ${new Date().toString()}.`]
  const profile = profileText(user.id)
  if (profile) parts.push(profile)
  if (background) {
    parts.push(
      'This is a one-off background task. The person reads the result later and cannot answer questions now. If something is missing, make a sensible assumption, say what you assumed, and give a complete result.',
    )
  }
  if (agent.feeds.length > 0) parts.push(await newsBriefing(agent.feeds))
  if (agent.tools.includes(TOOLS.weather) && process.env.HOME_TOWN) {
    parts.push(`The household's home town is ${process.env.HOME_TOWN}.`)
  }
  if (agent.output === 'research') {
    const found = finishedReport(user.id, Number(reportId))
    if (!found) throw new UserError(404, 'That report no longer exists.')
    parts.push(`# The report\nTopic: ${found.topic}\n\n${found.report}`)
  }
  if (agent.memory.length > 0) parts.push(memoryText(user.id, user.username, agent.memory))
  return parts.join('\n\n')
}

/** One reply from one agent. Used by both live chats and background tasks. */
export async function* runAgent(run: Run): AsyncGenerator<RunEvent> {
  const { agent, user, messages, signal } = run
  const system = await instructions(run)
  const tools = [...agent.tools]
  if (agent.memory.length > 0) tools.push(...memoryTools(user.id, agent.memory))
  if (agent.web) {
    const said = messages.filter((m) => m.role === 'user').map((m) => m.content)
    tools.push(...webTools([system, ...said].join('\n')))
  }

  let reply = ''
  let cutOff = false
  for await (const event of chat(freeModels(agent.model), [{ role: 'system', content: system }, ...messages], tools, signal)) {
    if (event.type === 'cutoff') {
      cutOff = true
      continue
    }
    if (event.type === 'text') reply += event.text
    if (event.type === 'restart') {
      reply = ''
      cutOff = false
    }
    yield event
  }
  if (agent.output === 'lesson') {
    const lesson = await saveLesson(reply)
    if (lesson) yield { type: 'lesson', lesson }
  }
  if (cutOff) yield { type: 'error', error: "This reply hit the model's length limit, so the end is missing." }
}
