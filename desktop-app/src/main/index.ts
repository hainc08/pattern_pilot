import { app, BrowserWindow, ipcMain, screen, shell } from 'electron'
import { join, resolve } from 'node:path'
import type { ApprovalRequest, AppStatus, ChatItem, EnvStatus, LogEntry, Settings } from '../shared/types'
import { ChatSession } from './agent'
import { McpConnection } from './mcp'
import { getApiKey, loadSettings, saveSettings, settingsView } from './settings'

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
    title: 'Optitex AI Companion',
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
  for (const [, done] of pendingApprovals) done(false)
  pendingApprovals.clear()
})
ipcMain.handle('chat:cancel', () => {
  for (const [, done] of pendingApprovals) done(false)
  pendingApprovals.clear()
  session.cancel()
})
ipcMain.handle('chat:send', async (_e, text: string, patternFile?: string) => {
  const s = loadSettings()
  const file = typeof patternFile === 'string' && /\.(pds|dsn)$/i.test(patternFile) ? patternFile : undefined
  try {
    await session.send(s, getApiKey(s.llmProvider), String(text || '').slice(0, 20_000), file)
    void refreshEnv()
    return { ok: true }
  } catch (e) {
    const msg = (e as Error).name === 'AbortError' ? 'CANCELLED' : (e as Error).message
    log('error', 'llm', 'Chat failed', msg)
    return { ok: false, error: msg }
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
