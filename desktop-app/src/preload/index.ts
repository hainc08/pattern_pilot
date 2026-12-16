import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { UiInfo, AccountState, ApprovalRequest, AppStatus, ChatItem, FeedItem, LoginResult, LogEntry, Settings, SettingsView, TaskData, TasksState } from '../shared/types'

function on<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api = {
  getSettings: (): Promise<SettingsView> => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch: Partial<Settings>, apiKey?: string): Promise<SettingsView> =>
    ipcRenderer.invoke('settings:save', patch, apiKey),
  getStatus: (): Promise<AppStatus> => ipcRenderer.invoke('status:get'),
  refreshStatus: (): Promise<AppStatus> => ipcRenderer.invoke('status:refresh'),
  reconnect: (): Promise<AppStatus> => ipcRenderer.invoke('mcp:reconnect'),
  sendChat: (text: string, patternFile?: string): Promise<{ ok: boolean; error?: string; taskId?: string }> =>
    ipcRenderer.invoke('chat:send', text, patternFile),
  /** Full path of a file dropped on the window (File.path no longer exists in Electron). */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  cancelChat: (): Promise<void> => ipcRenderer.invoke('chat:cancel'),
  resetChat: (): Promise<void> => ipcRenderer.invoke('chat:reset'),
  respondApproval: (id: string, approved: boolean): Promise<void> => ipcRenderer.invoke('approval:respond', id, approved),
  listTasks: (): Promise<TasksState> => ipcRenderer.invoke('tasks:list'),
  openTask: (id: string): Promise<{ ok: boolean; error?: string; task?: TaskData }> => ipcRenderer.invoke('tasks:open', id),
  renameTask: (id: string, title: string): Promise<void> => ipcRenderer.invoke('tasks:rename', id, title),
  deleteTask: (id: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('tasks:delete', id),
  saveTaskFeed: (id: string, feed: FeedItem[], patternFile?: string | null): Promise<void> =>
    ipcRenderer.invoke('tasks:saveFeed', id, feed, patternFile),
  onTasks: (cb: (s: TasksState) => void) => on<TasksState>('tasks', cb),
  getAccount: (): Promise<AccountState> => ipcRenderer.invoke('account:get'),
  refreshAccount: (): Promise<AccountState> => ipcRenderer.invoke('account:refresh'),
  login: (email: string, password: string, force?: boolean): Promise<LoginResult> =>
    ipcRenderer.invoke('account:login', email, password, force),
  logout: (): Promise<void> => ipcRenderer.invoke('account:logout'),
  skipLogin: (): Promise<void> => ipcRenderer.invoke('account:skip'),
  onAccount: (cb: (s: AccountState) => void) => on<AccountState>('account', cb),
  getUi: (): Promise<UiInfo> => ipcRenderer.invoke('ui:get'),
  setTheme: (theme: UiInfo['theme']): Promise<UiInfo> => ipcRenderer.invoke('ui:setTheme', theme),
  onUi: (cb: (s: UiInfo) => void) => on<UiInfo>('ui', cb),
  onStatus: (cb: (s: AppStatus) => void) => on<AppStatus>('status', cb),
  onLog: (cb: (e: LogEntry) => void) => on<LogEntry>('log', cb),
  onChat: (cb: (m: ChatItem) => void) => on<ChatItem>('chat', cb),
  onApproval: (cb: (r: ApprovalRequest) => void) => on<ApprovalRequest>('approval', cb)
}

export type CompanionApi = typeof api

contextBridge.exposeInMainWorld('companion', api)
