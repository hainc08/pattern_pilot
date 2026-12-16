// Types shared by the main process, preload and renderer.

export type Lang = 'vi' | 'en'
export type LlmProvider = 'anthropic' | 'claude-desktop' | 'openai' | 'chatgpt-app' | 'gemini' | 'cloudflare' | 'patternpilot'
export type BatchRunner = 'auto' | 'shell'

export interface Settings {
  language: Lang
  pythonPath: string
  serverDir: string
  optitexAppDir: string
  optitexSbcDir: string
  runner: BatchRunner
  shellArgs: string
  llmProvider: LlmProvider
  model: string
  baseUrl: string
  cloudflareAccountId: string
}

export interface SettingsView extends Settings {
  /** true when a key is saved locally (the key itself never reaches the UI) */
  hasStoredKey: boolean
  /** true when the provider's API key environment variable is set */
  hasEnvKey: boolean
  defaults: Settings
}

export interface SchemaStatus {
  loaded: boolean
  command_count: number
  argument_count: number
  path: string
  error: string | null
}

export interface OptitexWindow {
  handle: number
  title: string
  pid: number
  app: 'PDS' | 'Marker'
  process: string
  minimized: boolean
  foreground: boolean
}

export interface EnvStatus {
  ok: boolean
  ready: boolean
  binaries: Record<string, boolean>
  converters: Record<string, boolean>
  schemas: { PDS: SchemaStatus; Marker: SchemaStatus }
  windows: OptitexWindow[]
  batch_runner: { mode: string; executable: string }
  live_error: string | null
}

export interface AppStatus {
  mcp: 'connecting' | 'connected' | 'error' | 'stopped'
  mcpError?: string
  toolCount: number
  env?: EnvStatus
  checkedAt?: string
}

export type LogLevel = 'info' | 'warn' | 'error'

export interface LogEntry {
  id: number
  time: string
  level: LogLevel
  source: 'mcp' | 'llm' | 'tool' | 'app'
  message: string
  detail?: string
}

/** One step of a pattern plan, as the MCP server describes it. */
export interface PlanStep {
  do: 'open' | 'read' | 'read_dxf' | 'size' | 'scale' | 'motif' | 'resize' | 'save'
  file?: string
  folder?: string
  size?: string
  percent?: number
  shape?: string
  piece?: string
  width_cm?: number
  height_cm?: number
  /** resize: change per axis, in cm or %, and the piece size (width, height in cm) before/after */
  length_delta_cm?: number
  width_delta_cm?: number
  length_percent?: number
  width_percent?: number
  before?: [number, number]
  after?: [number, number]
}

export interface ApprovalRequest {
  id: string
  kind: 'batch' | 'live' | 'pattern'
  tool: string
  title: string
  description?: string
  /** pattern: plain-language steps, the new file, and an SVG preview of the motif */
  summary?: string[]
  steps?: PlanStep[]
  output?: string
  previewSvg?: string
  app?: string
  scriptText?: string
  commandLine?: string[]
  warnings?: string[]
  args: Record<string, unknown>
}

export type ChatRole = 'user' | 'assistant' | 'tool' | 'error'

export interface ChatItem {
  id: string
  role: ChatRole
  text: string
  tool?: string
}

/** What the chat panel shows: a message or an approval card. Saved as-is in a task. */
export type FeedItem =
  | { type: 'chat'; item: ChatItem }
  | { type: 'approval'; req: ApprovalRequest; state: 'pending' | 'approved' | 'rejected' }

/** One design task in the history list (the task file without its content). */
export interface TaskSummary {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  patternFile?: string
}

/** A saved design task: <userData>/tasks/<id>.json, local only, never holds API keys. */
export interface TaskData extends TaskSummary {
  /** "provider:model" the agent history was made with */
  provider: string | null
  feed: FeedItem[]
  /** the LLM conversation in that provider's own format, used to continue the task */
  agentHistory: unknown[]
}

/** Sent to the renderer whenever the list or the open task changes. */
export interface TasksState {
  currentId: string | null
  tasks: TaskSummary[]
}

/** PatternPilot Cloud subscription, as GET /api/v1/me returns it. */
export interface CloudSubscription {
  active: boolean
  reason: 'expired' | 'unverified' | 'locked' | null
  plan: { code: string; name: string; isTrial: boolean } | null
  paidUntil: string | null
  daysLeft: number
  expiringSoon: boolean
  quota: number
  used: number
  remaining: number
}

/** What the app knows about the signed-in PatternPilot account (never the tokens). */
export interface AccountState {
  signedIn: boolean
  email?: string
  fullName?: string
  company?: string
  subscription?: CloudSubscription
  device?: { name: string; boundAt: string } | null
  links?: { account?: string; renew?: string }
  /** last /me failed for a network reason: the panel shows the last known state */
  offline?: boolean
  /** PATTERNPILOT_DEV=1: own API keys allowed, login can be skipped */
  devMode: boolean
  /** dev mode and the user chose to skip the login */
  devBypass: boolean
  cloudUrl: string
}

export type LoginResult =
  | { ok: true; account: AccountState }
  | { ok: false; code: string; message: string; signedInAs?: string }

/** Window look the renderer follows: Mica, light/dark, Windows accent colour. */
export interface UiInfo {
  mica: boolean
  dark: boolean
  accent: string | null
  theme: 'system' | 'light' | 'dark'
}
