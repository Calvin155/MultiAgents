import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Feed } from './news.ts'
import { type Kind, KINDS } from './records.ts'
import { type Tool, TOOLS } from './tools.ts'

export interface Agent {
  id: string
  name: string
  tagline: string
  color: string
  starters: string[]
  /** One-off requests offered on the Manager page */
  ideas: string[]
  /** Optional free model to try before the ones in .env */
  model?: string
  /** RSS feeds whose latest headlines are given to the agent */
  feeds: Feed[]
  /** Things the agent can do, by their name in tools.ts */
  tools: Tool[]
  /** Kinds of saved information this agent can see and add to */
  memory: Kind[]
  /** "lesson" saves HTML replies as pages in the lessons folder */
  output: 'chat' | 'lesson' | 'research'
  /** Can search and read the web */
  web: boolean
  prompt: string
}

const AGENTS_DIR = path.join(import.meta.dirname, '..', 'agents')

async function loadAgent(id: string): Promise<Agent> {
  const dir = path.join(AGENTS_DIR, id)
  const config = JSON.parse(await readFile(path.join(dir, 'agent.json'), 'utf8'))
  const prompt = (await readFile(path.join(dir, 'prompt.md'), 'utf8')).trim()
  if (!prompt) throw new Error('prompt.md is empty')
  const names: string[] = Array.isArray(config.tools) ? config.tools : []
  const memory = Array.isArray(config.memory) ? KINDS.filter((kind) => config.memory.includes(kind)) : []
  const web = names.includes('web')
  // A web page could trick an agent into putting personal details in a search, so no agent gets both.
  if (web && memory.length > 0) throw new Error('an agent cannot have both "web" and "memory"')
  const tools = names.filter((name) => name !== 'web').map((name) => {
    if (!Object.hasOwn(TOOLS, name)) throw new Error(`there is no tool called "${name}"`)
    return TOOLS[name]
  })
  return {
    id,
    name: String(config.name ?? id),
    tagline: String(config.tagline ?? ''),
    color: /^#[0-9a-f]{6}$/i.test(config.color) ? config.color : '#d9b8f0',
    starters: Array.isArray(config.starters) ? config.starters.map(String) : [],
    ideas: Array.isArray(config.ideas) ? config.ideas.map(String) : [],
    model: typeof config.model === 'string' ? config.model : undefined,
    feeds: Array.isArray(config.feeds) ? config.feeds : [],
    tools,
    memory,
    web,
    output: config.output === 'lesson' || config.output === 'research' ? config.output : 'chat',
    prompt,
  }
}

/** Read from disk every time, so a new agent folder shows up on page refresh. */
export async function loadAgents() {
  const agents: Agent[] = []
  const problems: string[] = []
  const entries = await readdir(AGENTS_DIR, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    try {
      agents.push(await loadAgent(entry.name))
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      console.warn(`Skipped agents/${entry.name}: ${reason}`)
      problems.push(entry.name)
    }
  }
  agents.sort((a, b) => a.name.localeCompare(b.name))
  return { agents, problems }
}
