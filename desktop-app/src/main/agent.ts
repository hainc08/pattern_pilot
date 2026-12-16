// Chat session: runs the LLM tool loop, routes tool calls to MCP, and makes
// every mutating Optitex action wait for the user's approval card.
import { randomUUID } from 'node:crypto'
import type { ApprovalRequest, Settings } from '../shared/types'
import { runAnthropic, runOpenAI, type ToolOutcome } from './llm'
import type { McpConnection } from './mcp'
import { LlmHttpError } from './llm'
import { providerMeta, resolveBaseUrl } from '../shared/providers'

export interface AgentUi {
  log: (level: 'info' | 'warn' | 'error', source: 'llm' | 'tool' | 'app', message: string, detail?: string) => void
  assistant: (text: string) => void
  toolNote: (tool: string, text: string) => void
  requestApproval: (req: ApprovalRequest) => Promise<boolean>
  /** A saved task made with another model: its LLM context could not be reused. */
  contextReset?: () => void
}

/** Pattern tools start Optitex (and write a new file) when dry_run=false. */
const PATTERN_TOOLS = new Set(['read_pattern_info', 'make_pattern_variant', 'compare_patterns', 'resize_pattern'])

/** Is this call one that changes Optitex files or the screen? */
export function needsApproval(name: string, args: Record<string, unknown>): boolean {
  if (PATTERN_TOOLS.has(name)) return args.dry_run === false || args.dry_run === 'false'
  if (name === 'run_optitex_batch') return args.dry_run === false || args.dry_run === 'false'
  if (name === 'optitex_live_action') return args.confirm === true || args.confirm === 'true'
  if (name === 'optitex_live_window') {
    return String(args.action || '').toLowerCase() === 'focus' && (args.confirm === true || args.confirm === 'true')
  }
  return false
}

function short(v: unknown, n = 400): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return s.length > n ? s.slice(0, n) + '…' : s
}

export class ChatSession {
  private history: any[] = []
  private provider: string | null = null
  private abort: AbortController | null = null

  constructor(private mcp: McpConnection, private ui: AgentUi) {}

  reset(): void {
    this.abort?.abort()
    this.history = []
    this.provider = null
  }

  /** The LLM context of the current task, to save it. */
  state(): { provider: string | null; history: unknown[] } {
    return { provider: this.provider, history: [...this.history] }
  }

  /** Continue a saved task with its own LLM context. */
  load(provider: string | null, history: unknown[]): void {
    this.abort?.abort()
    this.provider = provider
    this.history = Array.isArray(history) ? [...history] : []
  }

  cancel(): void {
    this.abort?.abort()
  }

  get busy(): boolean {
    return this.abort !== null
  }

  /** Build the approval card from a safe preview call (dry run / no confirm). */
  private async preview(name: string, args: Record<string, unknown>): Promise<ApprovalRequest> {
    const id = randomUUID()
    if (PATTERN_TOOLS.has(name)) {
      const dry = await this.mcp.call(name, { ...args, dry_run: true })
      if (dry.ok === false) throw new Error(String(dry.error || 'preview failed'))
      return {
        id,
        kind: 'pattern',
        tool: name,
        title: name,
        app: 'PDS',
        summary: (dry.summary as string[]) || [],
        steps: (dry.steps as ApprovalRequest['steps']) || [],
        output: dry.output ? String(dry.output) : undefined,
        previewSvg: typeof dry.preview_svg === 'string' ? dry.preview_svg : undefined,
        scriptText: String(dry.script_text || ''),
        args
      }
    }
    if (name === 'run_optitex_batch') {
      const dry = await this.mcp.call(name, { ...args, dry_run: true })
      if (dry.ok === false) throw new Error(String(dry.error || 'preview failed'))
      return {
        id,
        kind: 'batch',
        tool: name,
        title: 'run_optitex_batch',
        app: String(dry.app || ''),
        scriptText: String(dry.script_text || ''),
        commandLine: (dry.command_line as string[]) || [],
        warnings: (dry.warnings as string[]) || [],
        args
      }
    }
    const previewArgs = { ...args, confirm: false }
    const res = await this.mcp.call(name, previewArgs)
    if (res.ok === false) throw new Error(String(res.error || 'preview failed'))
    const plan = (res.plan || {}) as Record<string, unknown>
    return {
      id,
      kind: 'live',
      tool: name,
      title: String(plan.action || args.action || name),
      app: String(plan.app || ''),
      description: String(plan.description || ''),
      args
    }
  }

  private async executeTool(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    this.ui.log('info', 'tool', `→ ${name}`, short(args, 2000))
    try {
      if (!this.mcp.tools.some((t) => t.name === name)) {
        return { content: JSON.stringify({ ok: false, error: `unknown tool ${name}` }), isError: true }
      }
      if (needsApproval(name, args)) {
        let req: ApprovalRequest
        try {
          req = await this.preview(name, args)
        } catch (e) {
          const msg = (e as Error).message
          this.ui.log('warn', 'tool', `${name} preview failed`, msg)
          return { content: JSON.stringify({ ok: false, error: msg }), isError: true }
        }
        this.ui.toolNote(name, req.kind === 'batch' ? 'approval-batch' : 'approval-live')
        const approved = await this.ui.requestApproval(req)
        if (!approved) {
          this.ui.log('warn', 'app', `User rejected ${name}`)
          return { content: JSON.stringify({ ok: false, rejected_by_user: true, error: 'The user rejected this action.' }), isError: true }
        }
        this.ui.log('info', 'app', `User approved ${name}`)
      }
      const res = await this.mcp.call(name, args)
      const ok = res.ok !== false
      this.ui.log(ok ? 'info' : 'warn', 'tool', `← ${name} ${ok ? 'ok' : 'error'}`, short(res, 4000))
      this.ui.toolNote(name, ok ? 'ok' : 'error')
      return { content: JSON.stringify(res), isError: !ok }
    } catch (e) {
      const msg = (e as Error).message
      this.ui.log('error', 'tool', `${name} failed`, msg)
      return { content: JSON.stringify({ ok: false, error: msg }), isError: true }
    }
  }

  /**
   * cloud: send the turn through PatternPilot Cloud (OpenAI-compatible proxy; the server
   * picks the model and holds the AI key). authHeaders gives the bearer token + machine id.
   */
  async send(
    settings: Settings,
    apiKey: string | undefined,
    text: string,
    patternFile?: string,
    cloud?: { baseUrl: string; authHeaders: (forceRefresh: boolean) => Promise<Record<string, string>> }
  ): Promise<void> {
    if (this.abort) throw new Error('A request is already running')
    if (!this.mcp.connected) throw new Error('MCP server is not connected')
    if (cloud) {
      // The provider name keys the saved history; the model is chosen by the server.
      settings = { ...settings, llmProvider: 'patternpilot', model: 'patternpilot', baseUrl: cloud.baseUrl }
    }
    const meta = providerMeta(settings.llmProvider)
    if (meta.mode === 'external') throw new Error('EXTERNAL_PROVIDER')
    if (!cloud && !apiKey && meta.id !== 'openai') throw new Error('NO_API_KEY')
    if (!settings.model.trim() && meta.defaultModel) settings = { ...settings, model: meta.defaultModel }
    // resolveBaseUrl throws NO_ACCOUNT_ID when Cloudflare has no account id.
    const effective: Settings = { ...settings, baseUrl: resolveBaseUrl(settings) }
    if (!settings.model.trim()) throw new Error('NO_MODEL')
    if (this.provider !== `${settings.llmProvider}:${settings.model}`) {
      if (this.history.length > 0) this.ui.contextReset?.()
      this.history = []
      this.provider = `${settings.llmProvider}:${settings.model}`
    }
    if (patternFile) text = `${text}\n\n[Pattern file open in the app: ${patternFile}]`
    const mark = this.history.length
    this.abort = new AbortController()
    const hooks = {
      executeTool: (n: string, a: Record<string, unknown>) => this.executeTool(n, a),
      onText: (t: string) => this.ui.assistant(t),
      onLog: (m: string, d?: string) => this.ui.log('info', 'llm', m, d),
      signal: this.abort.signal,
      authHeaders: undefined as undefined | ((f: boolean) => Promise<Record<string, string>>)
    }
    if (cloud) {
      // One X-Turn-Id per user message: the server counts one AI use for all its tool steps.
      const turnId = randomUUID()
      hooks.authHeaders = async (force: boolean) => ({ ...(await cloud.authHeaders(force)), 'x-turn-id': turnId })
    }
    this.ui.log('info', 'llm', `${settings.llmProvider} / ${settings.model}`)
    try {
      if (meta.api === 'anthropic') {
        await runAnthropic(effective, apiKey || '', this.history, text, this.mcp.tools, hooks)
      } else {
        await runOpenAI(effective, apiKey || '', this.history, text, this.mcp.tools, hooks)
      }
    } catch (e) {
      // Drop the unfinished turn so the next request starts from a valid history.
      this.history.length = mark
      // PatternPilot Cloud messages are already written for the user (Vietnamese).
      if (cloud && e instanceof LlmHttpError) throw new Error(e.userMessage)
      throw e
    } finally {
      this.abort = null
    }
  }
}
