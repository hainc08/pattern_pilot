import { app, BrowserWindow, ipcMain, screen, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import type { ApprovalRequest, AppStatus, ChatItem, EnvStatus, FeedEntry, LogEntry, Settings, TaskView } from '../shared/types'
import { ChatSession } from './agent'
import { McpConnection } from './mcp'
import { getApiKey, loadSettings, saveSettings, settingsView } from './settings'
import { closePending, deleteTask, listTasks, newTaskId, readTask, renameTask, titleFrom, writeTask } from './tasks'

// In development keep Electron's profile inside the project folder.
if (!app.isPackaged) {
  app.setPath('userData', resolve(app.getAppPath(), '..', 'runtime', 'electron-user-data'))
}

let win: BrowserWindow | null = null
const mcp = new McpConnection()
let status: AppStatus = { mcp: 'stopped', toolCount: 0 }
let logSeq = 0
const pendingApprovals = new Map<string, (ok: boolean) => void>()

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

// Ids stay unique across app restarts, since saved tasks keep them.
function chat(item: Omit<ChatItem, 'id'>): void {
  send('chat', { id: randomUUID(), ...item })
}

// The task the chat belongs to. null = a new task that has no message yet (nothing saved).
let currentTask: { id: string; title: string; createdAt: string } | null = null

function dropPendingApprovals(): void {
  for (const [, done] of pendingApprovals) done(false)
  pendingApprovals.clear()
}

const session = new ChatSession(mcp, {
  log: (level, source, message, detail) => log(level, source, message, detail),
  assistant: (text) => chat({ role: 'assistant', text }),
  toolNote: (tool, text) => chat({ role: 'tool', tool, text }),
  requestApproval: (req: ApprovalRequest) =>
    new Promise<boolean>((resolveApproval) => {
      pendingApprovals.set(req.id, resolveApproval)
      send('approval', req)
    })
})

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

function createWindow(): void {
  // Compact side panel docked on the right edge of the primary screen.
  const area = screen.getPrimaryDisplay().workArea
  const width = 440
  win = new BrowserWindow({
    x: area.x + area.width - width,
    y: area.y,
    width,
    height: area.height,
    minWidth: 360,
    minHeight: 520,
    title: 'PatternPilot',
    backgroundColor: '#f6f7f9',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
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
  session.reset()
  dropPendingApprovals()
  currentTask = null
})
ipcMain.handle('chat:cancel', () => {
  dropPendingApprovals()
  session.cancel()
})
ipcMain.handle('chat:send', async (_e, text: string, patternFile?: string) => {
  const s = loadSettings()
  if (!currentTask) currentTask = { id: newTaskId(), title: titleFrom(String(text || '')), createdAt: new Date().toISOString() }
  const file = typeof patternFile === 'string' && /\.(pds|dsn)$/i.test(patternFile) ? patternFile : undefined
  try {
    await session.send(s, getApiKey(s.llmProvider), String(text || '').slice(0, 20_000), file)
    void refreshEnv()
    return { ok: true, taskId: currentTask?.id }
  } catch (e) {
    const msg = (e as Error).name === 'AbortError' ? 'CANCELLED' : (e as Error).message
    log('error', 'llm', 'Chat failed', msg)
    return { ok: false, error: msg, taskId: currentTask?.id }
  }
})
ipcMain.handle('approval:respond', (_e, id: string, approved: boolean) => {
  const done = pendingApprovals.get(id)
  pendingApprovals.delete(id)
  done?.(Boolean(approved))
})

// --- Design tasks (saved on this PC) -------------------------------------
ipcMain.handle('tasks:list', () => listTasks())
ipcMain.handle('tasks:current', () => currentTask?.id ?? null)
/** The renderer saves what it shows; the AI context is added from the session. */
ipcMain.handle('tasks:save', (_e, id: string, view: { feed: FeedEntry[]; patternFile: string | null; baseFile: string | null }) => {
  if (!currentTask || currentTask.id !== id) return false
  const prev = readTask(id)
  const { provider, history } = session.snapshot()
  try {
    writeTask({
      version: 1,
      id,
      title: prev?.title || currentTask.title,
      createdAt: prev?.createdAt || currentTask.createdAt,
      updatedAt: new Date().toISOString(),
      provider,
      history,
      feed: Array.isArray(view?.feed) ? view.feed : [],
      patternFile: view?.patternFile ?? null,
      baseFile: view?.baseFile ?? null
    })
    return true
  } catch (e) {
    log('error', 'app', 'Could not save the task', (e as Error).message)
    return false
  }
})
ipcMain.handle('tasks:open', (_e, id: string): TaskView | null => {
  if (session.busy) return null
  const rec = readTask(id)
  if (!rec) return null
  dropPendingApprovals()
  session.restore(rec.provider, rec.history)
  currentTask = { id: rec.id, title: rec.title, createdAt: rec.createdAt }
  const { history: _h, version: _v, ...view } = rec
  return { ...view, feed: closePending(rec.feed || []) }
})
ipcMain.handle('tasks:rename', (_e, id: string, title: string) => {
  const t = renameTask(id, String(title || ''))
  if (t && currentTask?.id === id) currentTask.title = t.title
  return t
})
ipcMain.handle('tasks:delete', (_e, id: string) => {
  deleteTask(id)
  if (currentTask?.id === id) {
    session.reset()
    dropPendingApprovals()
    currentTask = null
  }
  return listTasks()
})

app.whenReady().then(createWindow)
app.on('window-all-closed', () => {
  void mcp.close().finally(() => app.quit())
})
