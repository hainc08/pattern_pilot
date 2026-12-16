// Design task history: one JSON file per task in <userData>/tasks/. Local only.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TaskData, TaskSummary } from '../shared/types'

const ID_RE = /^[0-9a-f-]{36}$/

/** Title from the first user message: one line, at most 60 characters. */
export function titleFrom(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 60 ? line.slice(0, 59).trimEnd() + '…' : line || 'Task'
}

export class TaskStore {
  constructor(private dir: string) {}

  private file(id: string): string {
    if (!ID_RE.test(id)) throw new Error(`bad task id: ${id}`)
    return join(this.dir, `${id}.json`)
  }

  create(title: string, patternFile?: string): TaskData {
    const now = new Date().toISOString()
    return { id: randomUUID(), title: titleFrom(title), createdAt: now, updatedAt: now, patternFile, provider: null, feed: [], agentHistory: [] }
  }

  /** Write to a temp file, then rename, so a crash never leaves half a task file. */
  save(task: TaskData): void {
    mkdirSync(this.dir, { recursive: true })
    const target = this.file(task.id)
    const tmp = `${target}.tmp`
    writeFileSync(tmp, JSON.stringify(task), 'utf-8')
    renameSync(tmp, target)
  }

  get(id: string): TaskData | null {
    const f = this.file(id)
    if (!existsSync(f)) return null
    try {
      const t = JSON.parse(readFileSync(f, 'utf-8')) as TaskData
      return { ...t, feed: Array.isArray(t.feed) ? t.feed : [], agentHistory: Array.isArray(t.agentHistory) ? t.agentHistory : [] }
    } catch {
      return null
    }
  }

  /** Newest first. Unreadable files are skipped. */
  list(): TaskSummary[] {
    if (!existsSync(this.dir)) return []
    const out: TaskSummary[] = []
    for (const name of readdirSync(this.dir)) {
      if (!name.endsWith('.json')) continue
      const t = this.get(name.slice(0, -5))
      if (t) out.push({ id: t.id, title: t.title, createdAt: t.createdAt, updatedAt: t.updatedAt, patternFile: t.patternFile })
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  rename(id: string, title: string): TaskData | null {
    const t = this.get(id)
    const clean = title.replace(/\s+/g, ' ').trim().slice(0, 120)
    if (!t || !clean) return t
    t.title = clean
    this.save(t)
    return t
  }

  delete(id: string): void {
    rmSync(this.file(id), { force: true })
  }
}
