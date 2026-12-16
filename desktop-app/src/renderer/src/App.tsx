import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AccountState, ApprovalRequest, AppStatus, ChatItem, FeedItem, Lang, LogEntry, SettingsView, TasksState, TaskSummary } from '../../shared/types'
import { dictionaries, type Dict } from './i18n'
import SettingsPanel from './Settings'
import Guide, { guideSeen } from './Guide'

const api = window.companion

type Feed = FeedItem

export default function App() {
  const [settings, setSettings] = useState<SettingsView | null>(null)
  const [status, setStatus] = useState<AppStatus>({ mcp: 'stopped', toolCount: 0 })
  const [feed, setFeed] = useState<Feed[]>([])
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [tab, setTab] = useState<'chat' | 'tasks' | 'settings'>('chat')
  const [tasks, setTasks] = useState<TasksState>({ currentId: null, tasks: [] })
  const [guideOpen, setGuideOpen] = useState(() => !guideSeen())
  const [account, setAccount] = useState<AccountState | null>(null)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const [patternFile, setPatternFile] = useState<string | null>(null)
  // The file open before the last drop: the base style to compare with.
  const [baseFile, setBaseFile] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)

  const lang: Lang = settings?.language || 'vi'
  const t: Dict = dictionaries[lang]

  useEffect(() => {
    void api.getSettings().then(setSettings)
    void api.getStatus().then(setStatus)
    void api.listTasks().then(setTasks)
    void api.getAccount().then(setAccount)
    const offs = [
      api.onAccount(setAccount),
      api.onTasks(setTasks),
      api.onStatus(setStatus),
      api.onLog((e) => setLogs((l) => [...l.slice(-499), e])),
      api.onChat((m) => setFeed((f) => [...f, { type: 'chat', item: m }])),
      api.onApproval((req) => setFeed((f) => [...f, { type: 'approval', req, state: 'pending' }]))
    ]
    return () => offs.forEach((off) => off())
  }, [])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [feed, busy])

  // Save what the panel shows into the open task (main process writes the file).
  const taskId = tasks.currentId
  useEffect(() => {
    if (!taskId) return
    const timer = setTimeout(() => void api.saveTaskFeed(taskId, feed, patternFile), 300)
    return () => clearTimeout(timer)
  }, [taskId, feed, patternFile])

  const addLocal = (role: ChatItem['role'], text: string) =>
    setFeed((f) => [...f, { type: 'chat', item: { id: `l${Date.now()}${Math.random()}`, role, text } }])

  const sendText = useCallback(async (raw: string) => {
    const text = raw.trim()
    if (!text || busy) return
    setInput('')
    addLocal('user', text)
    setBusy(true)
    const res = await api.sendChat(text, patternFile || undefined)
    setBusy(false)
    if (!res.ok) {
      const msg =
        res.error === 'NO_API_KEY' ? t.noApiKey : res.error === 'NO_MODEL' ? t.noModel : res.error === 'NO_ACCOUNT_ID' ? t.noAccountId : res.error === 'EXTERNAL_PROVIDER' ? t.externalProvider : res.error === 'CANCELLED' ? t.cancelled : res.error === 'NOT_SIGNED_IN' ? t.loginTitle : res.error || 'Error'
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

  const newChat = () => {
    void api.resetChat()
    setFeed([])
    setPatternFile(null)
    setBaseFile(null)
    setTab('chat')
  }

  const openTask = async (id: string) => {
    if (busy) return addLocal('error', t.taskBusy)
    const res = await api.openTask(id)
    if (!res.ok || !res.task) return
    setTasks((s) => ({ ...s, currentId: id }))
    setFeed(res.task.feed)
    setPatternFile(res.task.patternFile || null)
    setBaseFile(null)
    setTab('chat')
  }

  const deleteTask = async (task: TaskSummary) => {
    if (!window.confirm(t.taskDeleteConfirm(task.title))) return
    const res = await api.deleteTask(task.id)
    if (!res.ok) return addLocal('error', t.taskBusy)
    if (task.id === tasks.currentId) {
      setFeed([])
      setPatternFile(null)
      setBaseFile(null)
    }
  }

  const toggleLang = async () => {
    const next: Lang = lang === 'vi' ? 'en' : 'vi'
    setSettings(await api.saveSettings({ language: next }))
  }

  const logout = async () => {
    if (!window.confirm(t.logoutConfirm)) return
    await api.logout()
    newChat()
  }

  // Nothing but the login screen until signed in (developer mode may skip it).
  const locked = account !== null && !account.signedIn && !account.devBypass
  if (account === null) return <div className="app" />
  if (locked) {
    return (
      <div className="app">
        <header className="top">
          <div className="brand">
            <span className="logo">◆</span>
            <span>{t.appTitle}</span>
          </div>
          <div className="top-actions">
            <button className="chip" onClick={toggleLang} title={t.language}>
              {lang === 'vi' ? 'VI' : 'EN'}
            </button>
          </div>
        </header>
        <LoginScreen t={t} devMode={account.devMode} />
      </div>
    )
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
      {guideOpen && (
        <Guide
          t={t}
          onClose={() => setGuideOpen(false)}
          onOpenSettings={() => {
            setGuideOpen(false)
            setTab('settings')
          }}
        />
      )}
      <header className="top">
        <div className="brand">
          <span className="logo">◆</span>
          <span>{t.appTitle}</span>
        </div>
        <div className="top-actions">
          <button className="chip" onClick={() => setGuideOpen(true)} title={t.guideHelp} aria-label={t.guideHelp}>
            ?
          </button>
          <button className="chip" onClick={toggleLang} title={t.language}>
            {lang === 'vi' ? 'VI' : 'EN'}
          </button>
          <button className={`chip ${tab === 'chat' ? 'on' : ''}`} onClick={() => setTab('chat')}>
            {t.tabChat}
          </button>
          <button className={`chip ${tab === 'tasks' ? 'on' : ''}`} onClick={() => setTab('tasks')}>
            {t.tabTasks} ({tasks.tasks.length})
          </button>
          <button className={`chip ${tab === 'settings' ? 'on' : ''}`} onClick={() => setTab('settings')}>
            {t.tabSettings}
          </button>
        </div>
      </header>

      <StatusBar status={status} t={t} />
      <AccountBar account={account} t={t} lang={lang} onLogout={() => void logout()} />

      {tab === 'settings' && settings ? (
        <SettingsPanel t={t} settings={settings} onSaved={setSettings} showLlm={account.devBypass} />
      ) : tab === 'tasks' ? (
        <TaskList
          state={tasks}
          t={t}
          lang={lang}
          busy={busy}
          onNew={newChat}
          onOpen={(id) => void openTask(id)}
          onRename={(id, title) => void api.renameTask(id, title)}
          onDelete={(task) => void deleteTask(task)}
        />
      ) : (
        <>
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
              <button className="ghost" onClick={newChat} disabled={busy}>
                {t.newChat}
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

function LoginScreen({ t, devMode }: { t: Dict; devMode: boolean }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [otherAccount, setOtherAccount] = useState<string | null>(null)

  const submit = async (force = false) => {
    if (!email.trim() || !password || busy) return
    setBusy(true)
    setError(null)
    const res = await api.login(email, password, force)
    setBusy(false)
    if (res.ok) return
    if (res.code === 'machine_in_use' && !force) {
      setOtherAccount(res.signedInAs || '?')
      return
    }
    setOtherAccount(null)
    setError(res.message)
  }

  return (
    <main className="login">
      <form
        className="login-card"
        onSubmit={(e) => {
          e.preventDefault()
          void submit(false)
        }}
      >
        <h2>{t.loginTitle}</h2>
        <p className="muted">{t.loginIntro}</p>
        <label className="field">
          <span>{t.loginEmail}</span>
          <input type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>{t.loginPassword}</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <div className="error-line" role="alert">{error}</div>}
        {otherAccount ? (
          <div className="login-force">
            <p>{t.loginForcePrompt(otherAccount)}</p>
            <div className="approval-actions">
              <button type="button" className="ghost" onClick={() => setOtherAccount(null)}>
                {t.taskCancel}
              </button>
              <button type="button" className="primary" disabled={busy} onClick={() => void submit(true)}>
                {t.loginForceButton}
              </button>
            </div>
          </div>
        ) : (
          <button type="submit" className="primary" disabled={busy || !email.trim() || !password}>
            {busy ? t.loginBusy : t.loginButton}
          </button>
        )}
        <p className="muted small-text">{t.loginNoAccount}</p>
        {devMode && (
          <button type="button" className="ghost small" onClick={() => void api.skipLogin()}>
            {t.loginSkipDev}
          </button>
        )}
      </form>
    </main>
  )
}

function AccountBar({ account, t, lang, onLogout }: { account: AccountState; t: Dict; lang: Lang; onLogout: () => void }) {
  if (account.devBypass) {
    return (
      <section className="account dev">
        <span className="muted">{t.accountDevBypass}</span>
      </section>
    )
  }
  const sub = account.subscription
  const date = (iso: string) => new Date(iso).toLocaleDateString(lang === 'vi' ? 'vi-VN' : 'en-GB')
  const problem =
    sub && !sub.active
      ? sub.reason === 'locked'
        ? t.accountLocked
        : sub.reason === 'unverified'
          ? t.accountUnverified
          : t.accountExpired
      : null
  const warn = Boolean(problem) || Boolean(sub?.expiringSoon) || (sub ? sub.remaining <= 0 : false)
  return (
    <section className={`account ${warn ? 'warn' : ''}`}>
      <div className="account-row">
        <strong title={account.email}>{account.fullName || account.email}</strong>
        <button className="ghost small" onClick={onLogout}>
          {t.logout}
        </button>
      </div>
      {sub && (
        <div className="account-row muted">
          <span>
            {t.accountPlan}: {sub.plan?.name || '—'}
            {sub.plan?.isTrial ? ` (${t.accountTrial})` : ''}
            {sub.paidUntil && sub.active ? ` · ${t.accountUntil(date(sub.paidUntil), sub.daysLeft)}` : ''}
          </span>
          <span>{t.accountQuota(sub.remaining, sub.quota)}</span>
        </div>
      )}
      {problem && <div className="error-line">{problem}</div>}
      {account.offline && <div className="muted small-text">{t.accountOffline}</div>}
    </section>
  )
}

function TaskList({
  state,
  t,
  lang,
  busy,
  onNew,
  onOpen,
  onRename,
  onDelete
}: {
  state: TasksState
  t: Dict
  lang: Lang
  busy: boolean
  onNew: () => void
  onOpen: (id: string) => void
  onRename: (id: string, title: string) => void
  onDelete: (task: TaskSummary) => void
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const when = (iso: string) =>
    new Date(iso).toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' })
  const save = (id: string) => {
    if (draft.trim()) onRename(id, draft)
    setEditing(null)
  }
  return (
    <main className="feed tasks">
      <div className="tasks-head">
        <strong>{t.tasksTitle}</strong>
        <button className="primary small" onClick={onNew} disabled={busy}>
          + {t.newChat}
        </button>
      </div>
      {state.tasks.length === 0 && <p className="empty">{t.tasksEmpty}</p>}
      {state.tasks.map((task) => (
        <div key={task.id} className={`task ${task.id === state.currentId ? 'current' : ''}`}>
          {editing === task.id ? (
            <input
              autoFocus
              value={draft}
              maxLength={120}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') save(task.id)
                if (e.key === 'Escape') setEditing(null)
              }}
            />
          ) : (
            <button className="task-title" onClick={() => onOpen(task.id)} disabled={busy} title={task.title}>
              {task.title}
            </button>
          )}
          <div className="task-meta muted">
            {when(task.updatedAt)}
            {task.id === state.currentId && <> · {t.taskCurrent}</>}
            {task.patternFile && <> · {task.patternFile.split(/[\\/]/).pop()}</>}
          </div>
          <div className="task-actions">
            {editing === task.id ? (
              <>
                <button className="ghost small" onClick={() => save(task.id)}>
                  {t.taskSave}
                </button>
                <button className="ghost small" onClick={() => setEditing(null)}>
                  {t.taskCancel}
                </button>
              </>
            ) : (
              <>
                <button
                  className="ghost small"
                  onClick={() => {
                    setDraft(task.title)
                    setEditing(task.id)
                  }}
                >
                  {t.taskRename}
                </button>
                <button className="ghost small" onClick={() => onDelete(task)} disabled={busy && task.id === state.currentId}>
                  {t.taskDelete}
                </button>
              </>
            )}
          </div>
        </div>
      ))}
    </main>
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
  if (item.role === 'tool' && item.text === 'context-reset') return <div className="tool-line">ℹ {t.contextReset}</div>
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
