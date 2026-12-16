import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ApprovalRequest, AppStatus, ChatItem, FeedEntry, Lang, LogEntry, SettingsView, TaskSummary } from '../../shared/types'
import { dictionaries, type Dict } from './i18n'
import SettingsPanel from './Settings'

const api = window.companion

type Feed = FeedEntry

export default function App() {
  const [settings, setSettings] = useState<SettingsView | null>(null)
  const [status, setStatus] = useState<AppStatus>({ mcp: 'stopped', toolCount: 0 })
  const [feed, setFeed] = useState<Feed[]>([])
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [tab, setTab] = useState<'chat' | 'settings'>('chat')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const [patternFile, setPatternFile] = useState<string | null>(null)
  // The file open before the last drop: the base style to compare with.
  const [baseFile, setBaseFile] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  // Design tasks saved on this PC
  const [taskId, setTaskId] = useState<string | null>(null)
  const [tasks, setTasks] = useState<TaskSummary[]>([])
  const [tasksOpen, setTasksOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const endRef = useRef<HTMLDivElement>(null)

  const lang: Lang = settings?.language || 'vi'
  const t: Dict = dictionaries[lang]

  useEffect(() => {
    void api.getSettings().then(setSettings)
    void api.getStatus().then(setStatus)
    const offs = [
      api.onStatus(setStatus),
      api.onLog((e) => setLogs((l) => [...l.slice(-499), e])),
      api.onChat((m) => setFeed((f) => [...f, { type: 'chat', item: m }])),
      api.onApproval((req) => setFeed((f) => [...f, { type: 'approval', req, state: 'pending' }]))
    ]
    void api.listTasks().then(setTasks)
    return () => offs.forEach((off) => off())
  }, [])

  // Save the task whenever its chat settles (after each turn, approval, or file change).
  useEffect(() => {
    if (!taskId || busy || feed.length === 0) return
    const timer = setTimeout(() => {
      void api.saveTask(taskId, { feed, patternFile, baseFile }).then((ok) => {
        if (ok) void api.listTasks().then(setTasks)
      })
    }, 300)
    return () => clearTimeout(timer)
  }, [taskId, busy, feed, patternFile, baseFile])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [feed, busy])

  const addLocal = (role: ChatItem['role'], text: string) =>
    setFeed((f) => [...f, { type: 'chat', item: { id: `l${Date.now()}${Math.random()}`, role, text } }])

  const sendText = useCallback(async (raw: string) => {
    const text = raw.trim()
    if (!text || busy) return
    setInput('')
    addLocal('user', text)
    setBusy(true)
    const res = await api.sendChat(text, patternFile || undefined)
    if (res.taskId) setTaskId(res.taskId)
    setBusy(false)
    if (!res.ok) {
      const msg =
        res.error === 'NO_API_KEY' ? t.noApiKey : res.error === 'NO_MODEL' ? t.noModel : res.error === 'NO_ACCOUNT_ID' ? t.noAccountId : res.error === 'EXTERNAL_PROVIDER' ? t.externalProvider : res.error === 'CANCELLED' ? t.cancelled : res.error || 'Error'
      addLocal('error', msg)
    }
  }, [busy, t, patternFile])

  const sendMessage = () => sendText(input)

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files[0]
    if (!file) return
    const path = api.pathForFile(file)
    if (!/\.(pds|dsn)$/i.test(path)) {
      addLocal('error', t.patternBadType)
      return
    }
    if (patternFile && patternFile !== path) setBaseFile(patternFile)
    setPatternFile(path)
  }

  const respond = (id: string, approved: boolean) => {
    void api.respondApproval(id, approved)
    setFeed((f) =>
      f.map((x) => (x.type === 'approval' && x.req.id === id ? { ...x, state: approved ? 'approved' : 'rejected' } : x))
    )
  }

  const newTask = () => {
    void api.resetChat()
    setFeed([])
    setTaskId(null)
    setNotice(null)
    setTasksOpen(false)
  }

  const openTask = async (id: string) => {
    if (busy) return
    const v = await api.openTask(id)
    if (!v) {
      setTasks(await api.listTasks())
      return
    }
    setFeed(v.feed)
    setPatternFile(v.patternFile)
    setBaseFile(v.baseFile)
    setTaskId(v.id)
    setTasksOpen(false)
    // The saved AI context only fits the provider/model it was made with.
    const nowProvider = settings ? `${settings.llmProvider}:` : ''
    const sameProvider = !v.provider || !settings || (v.provider.startsWith(nowProvider) && (!settings.model || v.provider === nowProvider + settings.model))
    setNotice(sameProvider ? null : t.taskOtherProvider(v.provider || ''))
  }

  const renameTask = async (id: string, title: string) => {
    await api.renameTask(id, title)
    setTasks(await api.listTasks())
  }

  const deleteTask = async (id: string) => {
    const list = await api.deleteTask(id)
    setTasks(list)
    if (id === taskId) {
      setFeed([])
      setTaskId(null)
      setNotice(null)
    }
  }

  const toggleLang = async () => {
    const next: Lang = lang === 'vi' ? 'en' : 'vi'
    setSettings(await api.saveSettings({ language: next }))
  }

  return (
    <div
      className={`app ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        if (!dragging) setDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={onDrop}
    >
      {dragging && <div className="drop-overlay">{t.dropHint}</div>}
      <header className="top">
        <div className="brand">
          <span className="logo">◆</span>
          <span>{t.appTitle}</span>
        </div>
        <div className="top-actions">
          <button className="chip" onClick={toggleLang} title={t.language}>
            {lang === 'vi' ? 'VI' : 'EN'}
          </button>
          <button className={`chip ${tab === 'chat' ? 'on' : ''}`} onClick={() => setTab('chat')}>
            {t.tabChat}
          </button>
          <button className={`chip ${tab === 'settings' ? 'on' : ''}`} onClick={() => setTab('settings')}>
            {t.tabSettings}
          </button>
        </div>
      </header>

      <StatusBar status={status} t={t} />

      {tab === 'settings' && settings ? (
        <SettingsPanel t={t} settings={settings} onSaved={setSettings} />
      ) : (
        <>
          <TaskBar
            t={t}
            lang={lang}
            tasks={tasks}
            currentId={taskId}
            open={tasksOpen}
            busy={busy}
            onToggle={() => {
              if (!tasksOpen) void api.listTasks().then(setTasks)
              setTasksOpen(!tasksOpen)
            }}
            onNew={newTask}
            onOpen={(id) => void openTask(id)}
            onRename={(id, title) => void renameTask(id, title)}
            onDelete={(id) => void deleteTask(id)}
          />
          <PatternBar
            file={patternFile}
            base={baseFile}
            t={t}
            disabled={busy || status.mcp !== 'connected'}
            onRemove={() => {
              setPatternFile(null)
              setBaseFile(null)
            }}
            onQuick={(prompt) => void sendText(prompt)}
          />
          <main className="feed">
            {notice && <p className="notice">{notice}</p>}
            {feed.length === 0 && <p className="empty">{t.emptyChat}</p>}
            {feed.map((f) =>
              f.type === 'chat' ? (
                <ChatBubble key={f.item.id} item={f.item} t={t} />
              ) : (
                <ApprovalCard key={f.req.id} req={f.req} state={f.state} t={t} onRespond={respond} />
              )
            )}
            {busy && <div className="bubble thinking">{t.thinking}</div>}
            <div ref={endRef} />
          </main>

          <div className="composer">
            <textarea
              value={input}
              placeholder={t.placeholder}
              rows={3}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void sendMessage()
                }
              }}
            />
            <div className="composer-actions">
              <button className="ghost" onClick={newTask} disabled={busy}>
                + {t.newTask}
              </button>
              {busy ? (
                <button className="danger" onClick={() => void api.cancelChat()}>
                  {t.stop}
                </button>
              ) : (
                <button className="primary" onClick={() => void sendMessage()} disabled={!input.trim() || status.mcp !== 'connected'}>
                  {t.send}
                </button>
              )}
            </div>
          </div>
        </>
      )}

      <LogPanel open={logOpen} onToggle={() => setLogOpen(!logOpen)} logs={logs} onClear={() => setLogs([])} t={t} />
    </div>
  )
}

function TaskBar({
  t,
  lang,
  tasks,
  currentId,
  open,
  busy,
  onToggle,
  onNew,
  onOpen,
  onRename,
  onDelete
}: {
  t: Dict
  lang: Lang
  tasks: TaskSummary[]
  currentId: string | null
  open: boolean
  busy: boolean
  onToggle: () => void
  onNew: () => void
  onOpen: (id: string) => void
  onRename: (id: string, title: string) => void
  onDelete: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const current = tasks.find((x) => x.id === currentId)
  const q = query.trim().toLowerCase()
  const shown = q ? tasks.filter((x) => x.title.toLowerCase().includes(q)) : tasks
  const when = (iso: string) =>
    new Date(iso).toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  const nameOf = (p: string) => p.split(/[\\/]/).pop() || p
  const commitRename = (id: string) => {
    if (draft.trim()) onRename(id, draft)
    setEditing(null)
  }
  return (
    <section className="tasks">
      <div className="tasks-head">
        <button className={`chip ${open ? 'on' : ''}`} onClick={onToggle} title={t.tasksTitle}>
          ☰ {t.tasks} ({tasks.length})
        </button>
        <span className="task-current" title={current?.title}>
          {current ? current.title : t.taskUnsaved}
        </span>
        <button className="chip" onClick={onNew} disabled={busy}>
          + {t.newTask}
        </button>
      </div>
      {open && (
        <div className="task-list">
          <input className="task-search" value={query} placeholder={t.taskSearch} onChange={(e) => setQuery(e.target.value)} />
          {shown.length === 0 && <div className="muted task-empty">{tasks.length === 0 ? t.tasksEmpty : t.taskNoMatch}</div>}
          {busy && shown.length > 0 && <div className="muted task-empty">{t.taskBusy}</div>}
          {shown.map((x) => (
            <div key={x.id} className={`task-item ${x.id === currentId ? 'on' : ''}`}>
              {editing === x.id ? (
                <input
                  className="task-rename"
                  autoFocus
                  value={draft}
                  maxLength={120}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename(x.id)
                    if (e.key === 'Escape') setEditing(null)
                  }}
                  onBlur={() => commitRename(x.id)}
                />
              ) : (
                <button className="task-open" disabled={busy} onClick={() => onOpen(x.id)} title={x.title}>
                  <span className="task-name">{x.title}</span>
                  <span className="muted task-meta">
                    {when(x.updatedAt)}
                    {x.patternFile ? ` · ${nameOf(x.patternFile)}` : ''}
                  </span>
                </button>
              )}
              {confirmDelete === x.id ? (
                <span className="task-actions">
                  <button className="danger small" onClick={() => { setConfirmDelete(null); onDelete(x.id) }}>
                    {t.taskDeleteConfirm}
                  </button>
                  <button className="ghost small" onClick={() => setConfirmDelete(null)}>
                    {t.taskCancel}
                  </button>
                </span>
              ) : (
                <span className="task-actions">
                  <button className="ghost small" title={t.taskRename} disabled={busy} onClick={() => { setDraft(x.title); setEditing(x.id) }}>
                    ✎
                  </button>
                  <button className="ghost small" title={t.taskDelete} disabled={busy} onClick={() => setConfirmDelete(x.id)}>
                    🗑
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function StatusBar({ status, t }: { status: AppStatus; t: Dict }) {
  const env = status.env
  const mcpLabel = { connected: t.mcpConnected, connecting: t.mcpConnecting, error: t.mcpError, stopped: t.mcpStopped }[status.mcp]
  const optitexOk = Boolean(env?.binaries?.['PDS.exe'] && env?.binaries?.['Mark.exe'])
  const windows = env?.windows || []
  return (
    <section className="status">
      <div className="status-row">
        <Pill ok={status.mcp === 'connected'} warn={status.mcp === 'connecting'} label={t.mcp} value={mcpLabel} title={status.mcpError} />
        <Pill ok={optitexOk} label={t.optitex} value={env ? (optitexOk ? t.detected : t.notDetected) : '—'} />
      </div>
      <div className="status-row">
        <Stat label={t.pdsCommands} value={env?.schemas?.PDS?.loaded ? env.schemas.PDS.command_count : '—'} err={env?.schemas?.PDS?.error} />
        <Stat label={t.markerCommands} value={env?.schemas?.Marker?.loaded ? env.schemas.Marker.command_count : '—'} err={env?.schemas?.Marker?.error} />
        <div className="status-buttons">
          <button className="ghost small" onClick={() => void api.refreshStatus()} disabled={status.mcp !== 'connected'}>
            {t.refresh}
          </button>
          <button className="ghost small" onClick={() => void api.reconnect()}>
            {t.reconnect}
          </button>
        </div>
      </div>
      <div className="windows">
        <span className="muted">{t.windows}:</span>{' '}
        {windows.length === 0 ? (
          <span className="muted">{t.noWindows}</span>
        ) : (
          windows.map((w) => (
            <span key={w.handle} className={`win ${w.foreground ? 'fg' : ''}`} title={w.title}>
              {w.app}: {w.title}
            </span>
          ))
        )}
      </div>
      {status.mcp === 'error' && status.mcpError && <div className="error-line">{status.mcpError}</div>}
    </section>
  )
}

function PatternBar({
  file,
  base,
  t,
  disabled,
  onRemove,
  onQuick
}: {
  file: string | null
  base: string | null
  t: Dict
  disabled: boolean
  onRemove: () => void
  onQuick: (prompt: string) => void
}) {
  if (!file) return <section className="pattern empty-pattern">{t.patternNone}</section>
  const nameOf = (p: string) => p.split(/[\\/]/).pop() || p
  const name = nameOf(file)
  return (
    <section className="pattern">
      <div className="pattern-head">
        <span className="muted">{t.patternOpen}:</span>
        <strong title={file}>{name}</strong>
        <button className="ghost small" onClick={onRemove}>
          {t.patternRemove}
        </button>
      </div>
      {base && (
        <div className="muted" title={base}>
          {t.patternBase}: {nameOf(base)}
        </div>
      )}
      <div className="quick">
        <button className="chip" disabled={disabled} onClick={() => onQuick(t.quickReadPrompt)}>
          {t.quickRead}
        </button>
        <button className="chip" disabled={disabled} onClick={() => onQuick(t.quickScalePrompt)}>
          {t.quickScale}
        </button>
        <button className="chip" disabled={disabled} onClick={() => onQuick(t.quickLongerPrompt)}>
          {t.quickLonger}
        </button>
        <button className="chip" disabled={disabled} onClick={() => onQuick(t.quickWiderPrompt)}>
          {t.quickWider}
        </button>
        {base && (
          <button className="chip" disabled={disabled} onClick={() => onQuick(t.quickComparePrompt(base, file))}>
            {t.quickCompare(nameOf(base))}
          </button>
        )}
        {/* Flower motif quick action: on hold, the user will decide later. */}
      </div>
    </section>
  )
}

function Pill({ ok, warn, label, value, title }: { ok: boolean; warn?: boolean; label: string; value: string; title?: string }) {
  return (
    <div className="pill" title={title}>
      <span className={`dot ${ok ? 'ok' : warn ? 'warn' : 'bad'}`} />
      <span className="muted">{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

function Stat({ label, value, err }: { label: string; value: number | string; err?: string | null }) {
  return (
    <div className="stat" title={err || undefined}>
      <strong>{value}</strong>
      <span className="muted">{label}</span>
    </div>
  )
}

function ChatBubble({ item, t }: { item: ChatItem; t: Dict }) {
  if (item.role === 'tool') {
    const label =
      item.text === 'ok' ? t.toolOk : item.text === 'error' ? t.toolError : item.text.startsWith('approval') ? t.toolWaiting : item.text
    return (
      <div className={`tool-line ${item.text === 'error' ? 'bad' : ''}`}>
        ⚙ {item.tool} · {label}
      </div>
    )
  }
  return <div className={`bubble ${item.role}`}>{item.text}</div>
}

function ApprovalCard({
  req,
  state,
  t,
  onRespond
}: {
  req: ApprovalRequest
  state: 'pending' | 'approved' | 'rejected'
  t: Dict
  onRespond: (id: string, ok: boolean) => void
}) {
  const cmd = useMemo(() => (req.commandLine || []).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' '), [req.commandLine])
  return (
    <div className={`approval ${state}`}>
      <div className="approval-head">
        <span className="badge">!</span>
        <strong>
          {req.kind === 'pattern' ? t.approvalTitlePattern : req.kind === 'batch' ? t.approvalTitleBatch : t.approvalTitleLive}
        </strong>
      </div>
      {req.kind === 'pattern' && <PatternPlan req={req} t={t} />}
      {req.app && (
        <div className="kv">
          <span className="muted">{t.approvalApp}</span> {req.app}
        </div>
      )}
      {req.description && <p>{req.description}</p>}
      {req.scriptText && req.kind !== 'pattern' && (
        <>
          <div className="muted label">{t.approvalScript}</div>
          <pre>{req.scriptText}</pre>
        </>
      )}
      {cmd && (
        <>
          <div className="muted label">{t.approvalCommand}</div>
          <pre className="cmd">{cmd}</pre>
        </>
      )}
      {req.warnings && req.warnings.length > 0 && (
        <div className="warnings">
          <div className="muted label">{t.approvalWarnings}</div>
          <ul>
            {req.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {state === 'pending' ? (
        <div className="approval-actions">
          <button className="ghost" onClick={() => onRespond(req.id, false)}>
            {t.reject}
          </button>
          <button className="primary" onClick={() => onRespond(req.id, true)}>
            {t.approve}
          </button>
        </div>
      ) : (
        <div className={`approval-result ${state}`}>{state === 'approved' ? t.approved : t.rejected}</div>
      )}
    </div>
  )
}

function PatternPlan({ req, t }: { req: ApprovalRequest; t: Dict }) {
  // An <img> never runs scripts, so the server's SVG is shown safely as a data URL.
  const src = req.previewSvg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(req.previewSvg)}` : null
  return (
    <>
      <ol className="plan-steps">
        {req.steps && req.steps.length > 0
          ? req.steps.map((s, i) => <li key={i}>{t.planStep(s)}</li>)
          : (req.summary || []).map((s, i) => <li key={i}>{s}</li>)}
      </ol>
      {req.output && (
        <div className="kv">
          <span className="muted">{t.approvalOutput}:</span> <code>{req.output}</code>
        </div>
      )}
      {src && (
        <div className="preview">
          <div className="muted label">{t.approvalPreview}</div>
          <img src={src} alt={t.approvalPreview} />
        </div>
      )}
      {req.scriptText && (
        <details>
          <summary className="muted">{t.approvalDetails}</summary>
          <pre>{req.scriptText}</pre>
        </details>
      )}
    </>
  )
}

function LogPanel({
  open,
  onToggle,
  logs,
  onClear,
  t
}: {
  open: boolean
  onToggle: () => void
  logs: LogEntry[]
  onClear: () => void
  t: Dict
}) {
  const errors = logs.filter((l) => l.level === 'error').length
  return (
    <section className={`logs ${open ? 'open' : ''}`}>
      <div className="logs-head" onClick={onToggle}>
        <span>{open ? '▾' : '▸'} {t.logs} ({logs.length}{errors ? `, ${errors} ⚠` : ''})</span>
        {open && (
          <button
            className="ghost small"
            onClick={(e) => {
              e.stopPropagation()
              onClear()
            }}
          >
            {t.clear}
          </button>
        )}
      </div>
      {open && (
        <div className="logs-body">
          {logs.map((l) => (
            <details key={l.id} className={`log ${l.level}`}>
              <summary>
                <span className="time">{l.time.slice(11, 19)}</span> <span className="src">{l.source}</span> {l.message}
              </summary>
              {l.detail && <pre>{l.detail}</pre>}
            </details>
          ))}
        </div>
      )}
    </section>
  )
}
