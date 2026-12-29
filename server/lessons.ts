import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

export interface Lesson {
  title: string
  url: string
}

export const LESSONS_DIR = path.join(import.meta.dirname, '..', 'lessons')

/** Lessons are written by a model, so they may show content but never run code or load anything. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'"
export const LESSON_HEADERS = {
  'Content-Security-Policy': `${POLICY}; sandbox allow-popups`,
  'Cache-Control': 'no-cache',
}

const STYLE = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; background: #cbc7bb; color: #2c2b30; font: 18px/1.65 Verdana, 'DejaVu Sans', sans-serif; }
main { max-width: 820px; margin: 0 auto; padding: 48px 40px 64px; background: #f4f2ea; min-height: 100vh; }
h1, h2, h3 { font-family: 'Courier New', Courier, monospace; line-height: 1.25; }
h1 { margin: 0 0 16px; font-size: 38px; }
h2 { margin: 48px 0 16px; padding: 8px 14px; font-size: 24px; background: #5fd0b5; border: 3px solid #2c2b30; }
h3 { margin: 28px 0 8px; font-size: 20px; }
.lead { font-size: 21px; }
.key, .example { margin: 20px 0; padding: 14px 18px; border: 3px solid #2c2b30; }
.key { background: #f7d983; }
.example { background: #fff; }
.key > :first-child, .example > :first-child { margin-top: 0; }
.key > :last-child, .example > :last-child { margin-bottom: 0; }
code, pre { font: 16px/1.5 'Courier New', Courier, monospace; }
pre { padding: 14px 18px; overflow-x: auto; color: #e6ebdf; background: #14171c; }
table { display: block; overflow-x: auto; border-collapse: collapse; }
th, td { padding: 8px 12px; text-align: left; border: 2px solid #2c2b30; }
th { background: #dcd8cb; }
svg { display: block; max-width: 100%; height: auto; margin: 20px auto; }
details { margin: 10px 0; padding: 12px 16px; background: #fff; border: 3px solid #2c2b30; }
summary { cursor: pointer; font-weight: bold; }
@media (max-width: 600px) { main { padding: 28px 18px 48px; } h1 { font-size: 29px; } h2 { font-size: 20px; } }
@media print { body, main { background: none; } main { padding: 0; } }
`

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' }
const decode = (s: string) => s.replace(/&(lt|gt|quot|#39|amp);/g, (e) => ENTITIES[e])
const encode = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Saves the reply as a page if it contains a lesson. Ordinary chat replies return null. */
export async function saveLesson(reply: string): Promise<Lesson | null> {
  const heading = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(reply)
  if (!heading) return null
  const title = decode(heading[1].replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim() || 'Lesson'
  const content = reply
    .slice(heading.index, reply.lastIndexOf('>') + 1)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?(html|head|body|main)\b[^>]*>/gi, '')

  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-|-$/g, '') || 'lesson'
  const file = `${slug}-${Date.now()}.html`
  await mkdir(LESSONS_DIR, { recursive: true })
  await writeFile(
    path.join(LESSONS_DIR, file),
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<title>${encode(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${content}
</main>
</body>
</html>
`,
    { flag: 'wx' },
  )
  return { title, url: `/lessons/${file}` }
}

/** Saved lessons, newest first. */
export async function listLessons(): Promise<Lesson[]> {
  const files = (await readdir(LESSONS_DIR).catch(() => [])).filter((f) => f.endsWith('.html'))
  const savedAt = (file: string) => Number(/-(\d+)\.html$/.exec(file)?.[1] ?? 0)
  files.sort((a, b) => savedAt(b) - savedAt(a))
  return Promise.all(
    files.map(async (file) => {
      const html = await readFile(path.join(LESSONS_DIR, file), 'utf8')
      return { title: decode(/<title>(.*?)<\/title>/.exec(html)?.[1] ?? file), url: `/lessons/${encodeURIComponent(file)}` }
    }),
  )
}
