// Design tasks saved on this PC: one JSON file per task in <userData>/tasks.
// The renderer's feed is stored as shown; the AI history is stored as the
// provider's own message list so a reopened task can continue the chat.
import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FeedEntry, TaskSummary, TaskView } from '../shared/types'

export interface TaskRecord extends TaskView {
  version: 1
  /** the provider's message list (Anthropic or OpenAI format, see llm.ts) */
  history: unknown[]
}

const ID_RE = /^[0-9a-f-]{36}$/
export const TITLE_MAX = 60

export function tasksDir(): string {
  return join(app.getPath('userData'), 'tasks')
}

function fileOf(id: string): string {
  if (!ID_RE.test(id)) throw new Error(`bad task id: ${id}`)
  return join(tasksDir(), `${id}.json`)
}

export function newTaskId(): string {
  return randomUUID()
}

export function titleFrom(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > TITLE_MAX ? one.slice(0, TITLE_MAX - 1).trimEnd() + '…' : one || 'Task'
}

export function readTask(id: string): TaskRecord | null {
  try {
    const rec = JSON.parse(readFileSync(fileOf(id), 'utf-8')) as TaskRecord
    return rec && rec.id === id ? rec : null
  } catch {
    return null
  }
}

/** Write via a temp file + rename so a crash never leaves a half-written task. */
export function writeTask(rec: TaskRecord): void {
  mkdirSync(tasksDir(), { recursive: true })
  const target = fileOf(rec.id)
  const tmp = `${target}.tmp`
  writeFileSync(tmp, JSON.stringify(rec), 'utf-8')
  renameSync(tmp, target)
}

export function listTasks(): TaskSummary[] {
  const dir = tasksDir()
  if (!existsSync(dir)) return []
  const out: TaskSummary[] = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    const rec = readTask(name.slice(0, -5))
    if (!rec) continue
    const { id, title, createdAt, updatedAt, provider, patternFile } = rec
    out.push({ id, title, createdAt, updatedAt, provider, patternFile })
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function renameTask(id: string, title: string): TaskSummary | null {
  const rec = readTask(id)
  const clean = titleFrom(title)
  if (!rec || !clean) return null
  rec.title = clean
  writeTask(rec)
  return rec
}

export function deleteTask(id: string): void {
  rmSync(fileOf(id), { force: true })
}

/** Approvals that were still waiting when the task was saved can no longer be answered. */
export function closePending(feed: FeedEntry[]): FeedEntry[] {
  return feed.map((f) => (f.type === 'approval' && f.state === 'pending' ? { ...f, state: 'rejected' } : f))
}
