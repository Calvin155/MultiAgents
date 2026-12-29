import type { Tool } from './tools.ts'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

type ModelMessage =
  | ChatMessage
  | { role: 'assistant'; content: string; tool_calls: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

const BASE_URL = process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1'

const isFree = (model: string) => model === 'openrouter/free' || model.endsWith(':free')

/** Models to try in order. Paid models are dropped so a typo can never cost money. */
export function freeModels(preferred?: string): string[] {
  const configured = (process.env.MODELS || 'openrouter/free').split(',')
  const wanted = [preferred ?? '', ...configured].map((m) => m.trim()).filter(Boolean)
  return [...new Set(wanted)].filter((model) => {
    if (!isFree(model)) console.warn(`Ignoring "${model}": not a free model`)
    return isFree(model)
  })
}

/** A dropped connection is often a blip, so each model gets a second go before moving on. */
const TRIES_PER_MODEL = 2
/** Give up on a model that has gone completely quiet for this long. */
const STALL_MS = Number(process.env.STALL_SECONDS || 60) * 1000

export type ChatEvent =
  | { type: 'model'; model: string }
  | { type: 'text'; text: string }
  | { type: 'cutoff' }
  /** Something a tool did that the person should see */
  | { type: 'notice'; text: string }
  /** The answer so far was lost: discard it, a new attempt follows. */
  | { type: 'restart' }

/** The model turned the request down, so asking it again right away is pointless. */
class Refused extends Error {}
/** Worth a second go, because openrouter/free picks a different model each time. */
class EmptyReply extends Error {}
/** The account's free requests for today are gone, so no free model will work until the reset. */
export class DailyLimit extends Error {
  resetAt: number
  constructor(resetAt: number) {
    const time = new Date(resetAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    super(`Today's free AI requests are used up. They reset at ${time}.`)
    this.resetAt = resetAt
  }
}

/** Refused requests can count towards the daily limit, so leave a busy model alone for a while. */
const BUSY_MS = 10 * 60_000
const busyUntil = new Map<string, number>()

function availableModels(models: string[]): string[] {
  const free = models.filter((model) => (busyUntil.get(model) ?? 0) < Date.now())
  return free.length > 0 ? free : models
}

function readDailyLimit(body: string): DailyLimit | null {
  if (!body.includes('free-models-per-day')) return null
  const reset = Number(/"X-RateLimit-Reset"\s*:\s*"?(\d{13})/i.exec(body)?.[1])
  // Without a time from OpenRouter, assume midnight UTC.
  return new DailyLimit(reset > Date.now() ? reset : new Date().setUTCHours(24, 0, 0, 0))
}

/** The API key is wrong, so no model will work. */
export class BadKey extends Error {}

/** Streams an answer, starting again if a model refuses, stalls or drops the connection. */
export async function* chat(
  models: string[],
  messages: ChatMessage[],
  tools: Tool[],
  signal: AbortSignal,
): AsyncGenerator<ChatEvent> {
  let failure: unknown = new Error('No free models are configured. Check MODELS in .env.')
  let partial = false
  for (const model of availableModels(models)) {
    for (let attempt = 1; attempt <= TRIES_PER_MODEL; attempt++) {
      if (partial) yield { type: 'restart' }
      partial = false
      try {
        for await (const event of answer(model, messages, tools, signal)) {
          if (event.type === 'text') partial = true
          if (event.type === 'restart') partial = false
          yield event
        }
        if (partial) return
        throw new EmptyReply('The model sent back an empty reply. Try again.')
      } catch (err) {
        if (signal.aborted || err instanceof BadKey || err instanceof DailyLimit) throw err
        console.warn(`${model}, attempt ${attempt}: ${err instanceof Error ? err.message : err}`)
        failure = err
        if (err instanceof Refused) break
      }
    }
  }
  if (failure instanceof Refused || failure instanceof EmptyReply) throw failure
  throw new Error('The connection to the free models keeps dropping. Try again in a little while.', { cause: failure })
}

/** How many times an agent may use its tools before it has to answer. */
const TOOL_ROUNDS = 5

/** One full answer from one model, running any tools it asks for along the way. */
async function* answer(
  model: string,
  messages: ChatMessage[],
  tools: Tool[],
  signal: AbortSignal,
): AsyncGenerator<ChatEvent> {
  const history: ModelMessage[] = [...messages]
  for (let round = 0; ; round++) {
    const calls: ToolCall[] = []
    let text = ''
    for await (const event of streamOnce(model, history, tools, round < TOOL_ROUNDS, signal)) {
      if (event.type === 'tools') calls.push(...event.calls)
      else {
        if (event.type === 'text') text += event.text
        yield event
      }
    }
    if (calls.length === 0 || round >= TOOL_ROUNDS) return
    // Drop any "let me check" chatter, so only the real answer is left.
    if (text) yield { type: 'restart' }
    history.push({ role: 'assistant', content: text, tool_calls: calls })
    const results = await Promise.all(calls.map((call) => runTool(call, tools, signal)))
    for (const [i, result] of results.entries()) {
      history.push({ role: 'tool', tool_call_id: calls[i].id, content: result.text })
      if (result.notice) yield { type: 'notice', text: result.notice }
    }
  }
}

/** Problems go back to the model as text, so it can explain them or try again. */
async function runTool(call: ToolCall, tools: Tool[], signal: AbortSignal): Promise<{ text: string; notice?: string }> {
  const tool = tools.find((t) => t.name === call.function.name)
  if (!tool) return { text: `There is no tool called ${call.function.name}.` }
  try {
    const result = await tool.run(JSON.parse(call.function.arguments || '{}') ?? {}, signal)
    return typeof result === 'string' ? { text: result } : result
  } catch (err) {
    if (signal.aborted) throw err
    const reason = err instanceof Error ? err.message : String(err)
    console.warn(`${tool.name} failed: ${reason}`)
    return { text: `This did not work: ${reason}. Fix the request and try once more, or tell the person it did not work.` }
  }
}

/** One request to one model. */
async function* streamOnce(
  model: string,
  messages: ModelMessage[],
  tools: Tool[],
  allowTools: boolean,
  signal: AbortSignal,
): AsyncGenerator<ChatEvent | { type: 'tools'; calls: ToolCall[] }> {
  const stall = new AbortController()
  const giveUp = () => stall.abort(new Refused(`The model went quiet for ${STALL_MS / 1000} seconds.`))
  let timer = setTimeout(giveUp, STALL_MS)
  try {
    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.any([signal, stall.signal]),
      headers: {
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        ...(tools.length > 0 && {
          tools: tools.map(({ name, description, parameters }) => ({
            type: 'function',
            function: { name, description, parameters },
          })),
          tool_choice: allowTools ? 'auto' : 'none',
        }),
      }),
    })
    if (!res.ok || !res.body) {
      const body = await res.text()
      console.warn(`${model} returned ${res.status}: ${body.slice(0, 300)}`)
      if (res.status === 429) {
        const limit = readDailyLimit(body)
        if (limit) throw limit
        // openrouter/free is many models, so one of them being busy says little about the next try.
        if (model !== 'openrouter/free') busyUntil.set(model, Date.now() + BUSY_MS)
      }
      if (res.status === 401) throw new BadKey('OpenRouter rejected the API key. Check OPENROUTER_API_KEY in .env.')
      throw new Refused(
        res.status === 429
          ? 'The free models are busy or your free limit is used up. Try again in a little while.'
          : `OpenRouter returned an error (${res.status}). The server log has the details.`,
      )
    }

    const decoder = new TextDecoder()
    let buffer = ''
    let answeredBy = ''
    let finished = false
    const calls: ToolCall[] = []
    read: for await (const bytes of res.body) {
      buffer += decoder.decode(bytes, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') {
          finished = true
          break read
        }
        // Only real data counts as progress, not OpenRouter's keep-alive comments.
        clearTimeout(timer)
        timer = setTimeout(giveUp, STALL_MS)

        const chunk = JSON.parse(data)
        if (chunk.error) throw new Error(chunk.error.message ?? 'unknown error')
        if (chunk.model && chunk.model !== answeredBy) {
          answeredBy = chunk.model
          yield { type: 'model', model: answeredBy }
        }
        const choice = chunk.choices?.[0]
        if (choice?.delta?.content) yield { type: 'text', text: choice.delta.content }
        // Tool requests arrive in pieces, matched up by index.
        for (const part of choice?.delta?.tool_calls ?? []) {
          const call = (calls[part.index ?? 0] ??= { id: '', type: 'function', function: { name: '', arguments: '' } })
          call.id ||= part.id ?? ''
          call.function.name ||= part.function?.name ?? ''
          call.function.arguments += part.function?.arguments ?? ''
        }
        if (choice?.finish_reason === 'length') yield { type: 'cutoff' }
        if (choice?.finish_reason) finished = true
      }
    }
    if (!finished) throw new Error('The connection closed before the answer was finished.')
    if (calls.length > 0) yield { type: 'tools', calls: calls.filter(Boolean) }
  } finally {
    clearTimeout(timer)
  }
}
