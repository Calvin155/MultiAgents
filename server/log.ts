import { format } from 'node:util'

/** Keeps recent problems in memory, so Pi Helper can look at them. Imported first, to catch everything. */
const KEEP = 60
const entries: { at: string; text: string }[] = []

for (const level of ['warn', 'error'] as const) {
  const print = console[level].bind(console)
  console[level] = (...args: unknown[]) => {
    print(...args)
    const key = process.env.OPENROUTER_API_KEY
    const text = format(...args)
    entries.push({ at: new Date().toLocaleString('en-GB'), text: (key ? text.replaceAll(key, '<key>') : text).slice(0, 400) })
    if (entries.length > KEEP) entries.shift()
  }
}

/** Recent problems, newest first, with repeats counted instead of listed. */
export function recentProblems(max = 12): string[] {
  const seen = new Map<string, { at: string; count: number }>()
  for (const { at, text } of entries.toReversed()) {
    const known = seen.get(text)
    if (known) known.count++
    else seen.set(text, { at, count: 1 })
  }
  return [...seen].slice(0, max).map(([text, { at, count }]) => `${at}${count > 1 ? ` (${count} times)` : ''}: ${text}`)
}
