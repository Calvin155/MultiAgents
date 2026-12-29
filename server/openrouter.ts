export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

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
  /** The answer so far was lost: discard it, a new attempt follows. */
  | { type: 'restart' }

/** The model turned the request down, so asking it again right away is pointless. */
class Refused extends Error {}
/** The API key is wrong, so no model will work. */
class BadKey extends Error {}

/** Streams an answer, starting again if a model refuses, stalls or drops the connection. */
export async function* chat(models: string[], messages: ChatMessage[], signal: AbortSignal): AsyncGenerator<ChatEvent> {
  let failure: unknown = new Error('No free models are configured. Check MODELS in .env.')
  let partial = false
  for (const model of models) {
    for (let attempt = 1; attempt <= TRIES_PER_MODEL; attempt++) {
      if (partial) yield { type: 'restart' }
      partial = false
      try {
        for await (const event of streamOnce(model, messages, signal)) {
          if (event.type === 'text') partial = true
          yield event
        }
        if (partial) return
        throw new Refused('The model sent back an empty reply.')
      } catch (err) {
        if (signal.aborted || err instanceof BadKey) throw err
        console.warn(`${model}, attempt ${attempt}: ${err instanceof Error ? err.message : err}`)
        failure = err
        if (err instanceof Refused) break
      }
    }
  }
  if (failure instanceof Refused) throw failure
  throw new Error('The connection to the free models keeps dropping. Try again in a little while.', { cause: failure })
}

async function* streamOnce(model: string, messages: ChatMessage[], signal: AbortSignal): AsyncGenerator<ChatEvent> {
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
      body: JSON.stringify({ model, messages, stream: true }),
    })
    if (!res.ok || !res.body) {
      console.warn(`${model} returned ${res.status}: ${(await res.text()).slice(0, 300)}`)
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
    for await (const bytes of res.body) {
      buffer += decoder.decode(bytes, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') return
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
        if (choice?.finish_reason === 'length') yield { type: 'cutoff' }
        if (choice?.finish_reason) finished = true
      }
    }
    if (!finished) throw new Error('The connection closed before the answer was finished.')
  } finally {
    clearTimeout(timer)
  }
}
