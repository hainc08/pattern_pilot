import { app, BrowserWindow, ipcMain, nativeTheme, screen, shell, systemPreferences } from 'electron'
import { release } from 'node:os'
import { join, resolve } from 'node:path'
import type { UiInfo, ApprovalRequest, AppStatus, ChatItem, EnvStatus, FeedItem, LogEntry, Settings, TaskData, TasksState } from '../shared/types'
import { ChatSession } from './agent'
import { McpConnection } from './mcp'
import { getApiKey, loadSettings, saveSettings, settingsView } from './settings'
import { TaskStore } from './tasks'
import { CloudClient } from './cloud'

// In development keep Electron's profile inside the project folder.
if (!app.isPackaged) {
  app.setPath('userData', resolve(app.getAppPath(), '..', 'runtime', 'electron-user-data'))
}

let win: BrowserWindow | null = null
const mcp = new McpConnection()
let status: AppStatus = { mcp: 'stopped', toolCount: 0 }
let logSeq = 0
const pendingApprovals = new Map<string, (ok: boolean) => void>()
// Design tasks are saved on this machine only; created when the first message is sent.
let tasks: TaskStore | null = null
const cloud = new CloudClient()
cloud.onChange = (s) => send('account', s)
let currentTask: TaskData | null = null

function send(channel: string, payload: unknown): void {
  win?.webContents.send(channel, payload)
}

function log(level: LogEntry['level'], source: LogEntry['source'], message: string, detail?: string): void {
  const entry: LogEntry = { id: ++logSeq, time: new Date().toISOString(), level, source, message, detail }
  send('log', entry)
}

function setStatus(patch: Partial<AppStatus>): void {
  status = { ...status, ...patch }
  send('status', status)
}

let chatSeq = 0
function chat(item: Omit<ChatItem, 'id'>): void {
  send('chat', { id: `m${++chatSeq}`, ...item })
}

const session = new ChatSession(mcp, {
  log: (level, source, message, detail) => log(level, source, message, detail),
  assistant: (text) => chat({ role: 'assistant', text }),
  toolNote: (tool, text) => chat({ role: 'tool', tool, text }),
  requestApproval: (req: ApprovalRequest) =>
    new Promise<boolean>((resolveApproval) => {
      pendingApprovals.set(req.id, resolveApproval)
      send('approval', req)
    }),
  contextReset: () => chat({ role: 'tool', tool: 'app', text: 'context-reset' })
})

function taskStore(): TaskStore {
  if (!tasks) tasks = new TaskStore(join(app.getPath('userData'), 'tasks'))
  return tasks
}

function tasksState(): TasksState {
  return { currentId: currentTask?.id ?? null, tasks: taskStore().list() }
}

function saveCurrentTask(touch: boolean): void {
  if (!currentTask) return
  const st = session.state()
  currentTask.provider = st.provider
  currentTask.agentHistory = st.history
  if (touch) currentTask.updatedAt = new Date().toISOString()
  try {
    taskStore().save(currentTask)
  } catch (e) {
    log('error', 'app', 'Could not save the task', (e as Error).message)
  }
}

function stopPending(): void {
  for (const [, done] of pendingApprovals) done(false)
  pendingApprovals.clear()
}

async function refreshEnv(): Promise<AppStatus> {
  if (!mcp.connected) return status
  try {
    const env = (await mcp.call('check_optitex_environment', {})) as unknown as EnvStatus
    setStatus({ env, checkedAt: new Date().toISOString() })
  } catch (e) {
    log('error', 'mcp', 'Health check failed', (e as Error).message)
  }
  return status
}

async function connectMcp(): Promise<AppStatus> {
  const s = loadSettings()
  setStatus({ mcp: 'connecting', mcpError: undefined, toolCount: 0, env: undefined })
  log('info', 'mcp', `Starting MCP server: ${s.pythonPath} -m ocp_mcp`, s.serverDir)
  try {
    await mcp.connect(s)
    setStatus({ mcp: 'connected', toolCount: mcp.tools.length })
    log('info', 'mcp', `Connected, ${mcp.tools.length} tools`, mcp.tools.map((t) => t.name).join(', '))
    await refreshEnv()
  } catch (e) {
    const msg = (e as Error).message
    setStatus({ mcp: 'error', mcpError: msg })
    log('error', 'mcp', 'Could not start the MCP server', msg)
  }
  return status
}

mcp.onStderr = (line) => log('warn', 'mcp', line)
mcp.onClose = () => {
  if (status.mcp === 'connected') {
    setStatus({ mcp: 'error', mcpError: 'MCP server stopped' })
    log('error', 'mcp', 'MCP server stopped')
  }
}

// Windows 11 look: Mica behind a custom title bar that keeps the system's own
// minimise / maximise / close buttons (titleBarOverlay).
const TITLE_BAR_HEIGHT = 40
// Mica needs Windows 11 (build 22000+); PATTERNPILOT_MICA=0 turns it off.
const useMica =
  process.platform === 'win32' && Number(release().split('.')[2] || 0) >= 22000 && process.env.PATTERNPILOT_MICA !== '0'

function uiInfo(): UiInfo {
  let accent: string | null = null
  try {
    if (process.platform === 'win32') accent = '#' + systemPreferences.getAccentColor().slice(0, 6)
  } catch {
    accent = null
  }
  return { mica: useMica, dark: nativeTheme.shouldUseDarkColors, accent, theme: nativeTheme.themeSource }
}

function overlayColors(): Electron.TitleBarOverlayOptions {
  const dark = nativeTheme.shouldUseDarkColors
  return {
    color: useMica ? '#00000000' : dark ? '#202020' : '#f3f3f3',
    symbolColor: dark ? '#ffffff' : '#1a1a1a',
    height: TITLE_BAR_HEIGHT
  }
}

function applyTheme(): void {
  if (!win) return
  if (!useMica) win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#202020' : '#f3f3f3')
  try {
    win.setTitleBarOverlay(overlayColors())
  } catch {
    /* not supported on this platform */
  }
  send('ui', uiInfo())
}

nativeTheme.on('updated', applyTheme)
if (process.platform === 'win32') {
  systemPreferences.on('accent-color-changed', () => send('ui', uiInfo()))
}

function createWindow(): void {
  // Compact side panel docked on the right edge of the primary screen.
  const area = screen.getPrimaryDisplay().workArea
  const width = 460
  win = new BrowserWindow({
    x: area.x + area.width - width,
    y: area.y,
    width,
    height: area.height,
    minWidth: 380,
    minHeight: 560,
    title: 'PatternPilot',
    backgroundColor: useMica ? '#00000000' : nativeTheme.shouldUseDarkColors ? '#202020' : '#f3f3f3',
    ...(useMica ? { backgroundMaterial: 'mica' as const } : {}),
    titleBarStyle: 'hidden',
    titleBarOverlay: overlayColors(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    const allowed = /^https:\/\//.test(url) || (!app.isPackaged && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url))
    if (allowed) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.on('closed', () => {
    win = null
  })
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  win.webContents.once('did-finish-load', () => {
    send('status', status)
    void cloud.refreshAccount()
    if (status.mcp === 'stopped') void connectMcp()
  })
}

ipcMain.handle('settings:get', () => settingsView())
ipcMain.handle('settings:save', async (_e, patch: Partial<Settings>, apiKey?: string) => {
  const before = loadSettings()
  const view = saveSettings(patch, apiKey)
  const restartKeys: (keyof Settings)[] = ['pythonPath', 'serverDir', 'optitexAppDir', 'optitexSbcDir', 'runner', 'shellArgs']
  if (restartKeys.some((k) => before[k] !== view[k])) void connectMcp()
  return view
})
ipcMain.handle('status:get', () => status)
ipcMain.handle('status:refresh', () => refreshEnv())
ipcMain.handle('mcp:reconnect', () => connectMcp())
ipcMain.handle('chat:reset', () => {
  stopPending()
  session.reset()
  currentTask = null
  send('tasks', tasksState())
})
ipcMain.handle('tasks:list', () => tasksState())
ipcMain.handle('account:get', () => cloud.state())
ipcMain.handle('ui:get', () => uiInfo())
ipcMain.handle('ui:setTheme', (_e, theme: string) => {
  nativeTheme.themeSource = theme === 'light' || theme === 'dark' ? theme : 'system'
  applyTheme()
  return uiInfo()
})
ipcMain.handle('account:refresh', () => cloud.refreshAccount())
ipcMain.handle('account:login', (_e, email: string, password: string, force?: boolean) =>
  cloud.login(String(email || ''), String(password || ''), force === true)
)
ipcMain.handle('account:logout', async () => {
  stopPending()
  session.cancel()
  await cloud.logout()
})
ipcMain.handle('account:skip', () => cloud.skipLogin())
ipcMain.handle('tasks:open', (_e, id: string) => {
  if (session.busy) return { ok: false, error: 'BUSY' }
  const t = taskStore().get(String(id))
  if (!t) return { ok: false, error: 'NOT_FOUND' }
  stopPending()
  // Approvals left open when the app closed can no longer run.
  t.feed = t.feed.map((f) => (f.type === 'approval' && f.state === 'pending' ? { ...f, state: 'rejected' } : f))
  session.load(t.provider, t.agentHistory)
  currentTask = t
  send('tasks', tasksState())
  return { ok: true, task: t }
})
ipcMain.handle('tasks:rename', (_e, id: string, title: string) => {
  const t = taskStore().rename(String(id), String(title || ''))
  if (t && currentTask?.id === t.id) currentTask.title = t.title
  send('tasks', tasksState())
})
ipcMain.handle('tasks:delete', (_e, id: string) => {
  if (currentTask?.id === id) {
    if (session.busy) return { ok: false, error: 'BUSY' }
    stopPending()
    session.reset()
    currentTask = null
  }
  taskStore().delete(String(id))
  send('tasks', tasksState())
  return { ok: true }
})
/** The renderer owns what the panel shows (messages, card states); saved into the open task. */
ipcMain.handle('tasks:saveFeed', (_e, id: string, feed: FeedItem[], patternFile?: string | null) => {
  if (!currentTask || currentTask.id !== id || !Array.isArray(feed)) return
  currentTask.feed = feed
  currentTask.patternFile = patternFile || undefined
  saveCurrentTask(false)
})
ipcMain.handle('chat:cancel', () => {
  stopPending()
  session.cancel()
})
ipcMain.handle('chat:send', async (_e, text: string, patternFile?: string) => {
  const s = loadSettings()
  const file = typeof patternFile === 'string' && /\.(pds|dsn)$/i.test(patternFile) ? patternFile : undefined
  if (!currentTask) {
    currentTask = taskStore().create(String(text || ''), file)
    saveCurrentTask(true)
    send('tasks', tasksState())
  }
  const taskId = currentTask.id
  const viaCloud = cloud.useCloud
  try {
    if (viaCloud && !cloud.state().signedIn) throw new Error('NOT_SIGNED_IN')
    await session.send(
      s,
      viaCloud ? undefined : getApiKey(s.llmProvider),
      String(text || '').slice(0, 20_000),
      file,
      viaCloud
        ? {
            baseUrl: cloud.baseUrl,
            authHeaders: async (force) => ({
              authorization: `Bearer ${await cloud.accessToken(force)}`,
              'x-machine-id': cloud.machineId()
            })
          }
        : undefined
    )
    void refreshEnv()
    return { ok: true, taskId }
  } catch (e) {
    const msg = (e as Error).name === 'AbortError' ? 'CANCELLED' : (e as Error).message
    log('error', 'llm', 'Chat failed', msg)
    return { ok: false, error: msg, taskId }
  } finally {
    // Saved after every turn, also when it failed or was stopped.
    if (currentTask?.id === taskId) {
      saveCurrentTask(true)
      send('tasks', tasksState())
    }
    // AI uses left and the plan state change with every turn.
    if (viaCloud) void cloud.refreshAccount()
  }
})
ipcMain.handle('approval:respond', (_e, id: string, approved: boolean) => {
  const done = pendingApprovals.get(id)
  pendingApprovals.delete(id)
  done?.(Boolean(approved))
})

app.whenReady().then(createWindow)
app.on('window-all-closed', () => {
  void mcp.close().finally(() => app.quit())
})
