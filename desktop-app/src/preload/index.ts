import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { ApprovalRequest, AppStatus, ChatItem, LogEntry, Settings, SettingsView } from '../shared/types'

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
  sendChat: (text: string, patternFile?: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('chat:send', text, patternFile),
  /** Full path of a file dropped on the window (File.path no longer exists in Electron). */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  cancelChat: (): Promise<void> => ipcRenderer.invoke('chat:cancel'),
  resetChat: (): Promise<void> => ipcRenderer.invoke('chat:reset'),
  respondApproval: (id: string, approved: boolean): Promise<void> => ipcRenderer.invoke('approval:respond', id, approved),
  onStatus: (cb: (s: AppStatus) => void) => on<AppStatus>('status', cb),
  onLog: (cb: (e: LogEntry) => void) => on<LogEntry>('log', cb),
  onChat: (cb: (m: ChatItem) => void) => on<ChatItem>('chat', cb),
  onApproval: (cb: (r: ApprovalRequest) => void) => on<ApprovalRequest>('approval', cb)
}

export type CompanionApi = typeof api

contextBridge.exposeInMainWorld('companion', api)
