import { UserError } from './auth.ts'
import { BadKey, chat, DailyLimit, freeModels } from './openrouter.ts'

/** For background work, which can afford to wait when every free model is busy. */
const BUSY_WAITS_MS = (process.env.BUSY_WAITS_SECONDS || '60,180,420').split(',').map((s) => Number(s) * 1000)

export type OnWait = (minutes: number) => void

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}

/** Problems that waiting a few minutes will not fix */
const isLasting = (err: unknown) => err instanceof DailyLimit || err instanceof BadKey || err instanceof UserError

/** Tries again after longer and longer waits. */
export async function withPatience<T>(work: () => Promise<T>, signal: AbortSignal, onWait: OnWait): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await work()
    } catch (err) {
      if (signal.aborted || isLasting(err) || tries >= BUSY_WAITS_MS.length) throw err
      onWait(Math.max(1, Math.round(BUSY_WAITS_MS[tries] / 60_000)))
      await sleep(BUSY_WAITS_MS[tries], signal)
    }
  }
}

export function ask(system: string, prompt: string, signal: AbortSignal, onWait: OnWait): Promise<string> {
  return withPatience(
    async () => {
      let text = ''
      const messages = [{ role: 'system' as const, content: system }, { role: 'user' as const, content: prompt }]
      for await (const event of chat(freeModels(), messages, [], signal)) {
        if (event.type === 'text') text += event.text
        if (event.type === 'restart') text = ''
      }
      return text
    },
    signal,
    onWait,
  )
}

/** Small models often wrap JSON in chatter, so take the outermost object and allow a second go. */
export async function askJson(...args: Parameters<typeof ask>): Promise<Record<string, unknown>> {
  for (let attempt = 1; ; attempt++) {
    const text = await ask(...args)
    try {
      return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
    } catch {
      if (attempt === 2) return {}
    }
  }
}
