// LLM backends with a tool-calling loop. Plain fetch, no vendor SDKs.
//  - Anthropic Claude Messages API
//  - Any OpenAI-compatible /chat/completions endpoint
import type { Settings } from '../shared/types'
import type { McpTool } from './mcp'

export interface ToolOutcome {
  content: string
  isError: boolean
}

export interface AgentHooks {
  executeTool: (name: string, args: Record<string, unknown>) => Promise<ToolOutcome>
  onText: (text: string) => void
  onLog: (message: string, detail?: string) => void
  signal: AbortSignal
  /** PatternPilot Cloud: auth headers for each request; forceRefresh after token_expired */
  authHeaders?: (forceRefresh: boolean) => Promise<Record<string, string>>
}

/** An HTTP error from the model endpoint; userMessage is the server's own text. */
export class LlmHttpError extends Error {
  constructor(public status: number, public code: string, public userMessage: string) {
    super(`LLM HTTP ${status}: ${userMessage}`)
  }
}

const MAX_STEPS = 12
const MAX_TOOL_RESULT_CHARS = 30_000

export const SYSTEM_PROMPT = `You are PatternPilot, the AI companion for Optitex 25 (PDS pattern design and Marker nesting), running in a side panel next to Optitex on the user's Windows PC.
Reply in the same language as the user (Vietnamese by default, English when the user writes English). Be concise and practical.

Rules:
- Optitex is automated through official batch commands. Before you build a script, find the commands with search_optitex_commands and read their exact syntax with get_command_schema. Never invent commands, arguments or values.
- Build scripts with build_batch_script and fix every validation error it reports.
- run_optitex_batch is a dry run unless dry_run=false. When the user wants the script executed, call it with dry_run=false: the app then shows the user an approval card with the script, and runs it only if they approve.
- Live UI: list windows with optitex_live_window. Actions with optitex_live_action need confirm=true; the app asks the user to approve first. Prefer batch commands over live UI input.
- If a tool result says the user rejected an action, do not retry it; ask what they want instead.
- File paths must be absolute Windows paths.

Pattern files (the user drops a PDS file into the app; its path comes as "[Pattern file open in the app: ...]"):
- To read its pieces and sizes, call read_pattern_info with dry_run=false (the user approves, then Optitex exports it and the tool returns each piece with width and height in cm). Summarise the pieces in a short table.
- To make a new version, call make_pattern_variant with dry_run=false: scale_percent for "+5%" style changes, size only when the user names an existing size (never guess a size), motif ('flower', 'star', 'heart', 'circle') with motif_piece and motif_width_cm / motif_height_cm for a decoration. motif_piece must be an exact piece name from read_pattern_info: read the pieces first, then pick the one the user means (e.g. "túi sau" = the back pocket piece). If unsure which piece, ask.
- To compare two patterns (e.g. a base style and a new style made from it), call compare_patterns with dry_run=false. Present the result as a table: pieces kept the same, pieces changed with their width/height/perimeter differences in cm, pieces added or removed (a split piece shows as removed + added).
- Length / width changes ("tăng dài 3 cm", "giảm rộng thân trước 1 cm", "tăng dài 5%"): call resize_pattern with dry_run=false. "dài" / "chiều dài" = length, "rộng" / "chiều rộng" / "bề ngang" = width; "tăng" (longer, wider) is positive, "giảm" (shorter, narrower) is negative. Use length_cm / width_cm for cm and length_percent / width_percent for %.
  - Call read_pattern_info first if you have not read this file's pieces yet (cm changes need the piece sizes).
  - If the user gives a number without "cm" or "%", ask which one. If it is not clear whether they mean every piece or one piece, ask; for one piece, pass its exact name from read_pattern_info in pieces (e.g. "thân trước" = the front piece). Never guess a piece.
  - Each piece is scaled evenly along that direction. Requests about the hem (gấu), side seam (sườn), crotch (đũng), waistband (cạp) or thigh (đùi) are not supported yet: say so plainly and do not turn them into a whole-piece resize.
  - After the run, list each piece with expected size, measured size and the difference in cm from "verify". If verify.ok is false, say clearly that the result is off and by how much.
- The source file is never changed; the new file goes to the results folder. Tell the user the new file path when done.
- If a result has a "hint", explain it to the user in plain words (it usually means Optitex is not activated on this PC).`

function clip(text: string): string {
  return text.length > MAX_TOOL_RESULT_CHARS
    ? text.slice(0, MAX_TOOL_RESULT_CHARS) + `\n...[${text.length - MAX_TOOL_RESULT_CHARS} characters cut]`
    : text
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal
  })
  const text = await res.text()
  let data: any
  try {
    data = JSON.parse(text)
  } catch {
    data = { raw: text }
  }
  if (!res.ok) {
    const err = Array.isArray(data) ? data[0]?.error : data?.error
    // A proxy in front of the server (nginx) answers 502/503/504 with an HTML page: show a
    // plain message instead of the page's markup.
    const html = typeof data?.raw === 'string' && /^\s*</.test(data.raw)
    const gateway =
      res.status === 504
        ? 'Máy chủ AI trả lời quá lâu nên bị ngắt (504 Gateway Timeout). Thử lại, hoặc chia yêu cầu nhỏ hơn.'
        : `Máy chủ AI tạm thời không trả lời (${res.status}). Thử lại sau ít phút.`
    const msg = err?.message || data?.message || (html ? gateway : text.slice(0, 500))
    throw new LlmHttpError(res.status, String(err?.code || err?.status || ''), msg)
  }
  return data
}

// ---------------------------------------------------------------- Anthropic

// Models that take the server-side refusal fallback parameter.
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'])

export async function runAnthropic(
  s: Settings,
  apiKey: string,
  history: any[],
  userText: string,
  tools: McpTool[],
  hooks: AgentHooks
): Promise<void> {
  const base = (s.baseUrl || 'https://api.anthropic.com').replace(/\/+$/, '')
  const url = base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`
  const headers: Record<string, string> = { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
  const useFallback = FALLBACK_MODELS.has(s.model) && !s.baseUrl
  if (useFallback) headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'
  const toolDefs = tools.map((t) => ({ name: t.name, description: t.description || '', input_schema: t.inputSchema }))

  history.push({ role: 'user', content: userText })
  for (let step = 0; step < MAX_STEPS; step++) {
    const body: Record<string, unknown> = {
      model: s.model,
      max_tokens: 16000,
      system: SYSTEM_PROMPT,
      tools: toolDefs,
      messages: history
    }
    if (useFallback) body.fallbacks = 'default'
    const resp = await postJson(url, headers, body, hooks.signal)
    // Keep the full content (thinking / fallback blocks included) for the next turn.
    history.push({ role: 'assistant', content: resp.content })
    const blocks: any[] = resp.content || []
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim()
    if (text) hooks.onText(text)

    if (resp.stop_reason === 'refusal') {
      hooks.onText(`[refusal${resp.stop_details?.category ? `: ${resp.stop_details.category}` : ''}]`)
      return
    }
    if (resp.stop_reason !== 'tool_use') {
      if (resp.stop_reason === 'max_tokens') hooks.onLog('Reply stopped at max_tokens')
      return
    }
    const results: any[] = []
    for (const b of blocks.filter((x) => x.type === 'tool_use')) {
      const out = await hooks.executeTool(b.name, (b.input || {}) as Record<string, unknown>)
      results.push({ type: 'tool_result', tool_use_id: b.id, content: clip(out.content), is_error: out.isError })
    }
    history.push({ role: 'user', content: results })
  }
  hooks.onText('[stopped: too many tool steps]')
}

// ---------------------------------------------------------- OpenAI-compatible

export async function runOpenAI(
  s: Settings,
  apiKey: string,
  history: any[],
  userText: string,
  tools: McpTool[],
  hooks: AgentHooks
): Promise<void> {
  const base = (s.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const url = `${base}/chat/completions`
  const headers: Record<string, string> = apiKey ? { authorization: `Bearer ${apiKey}` } : {}
  const toolDefs = tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description || '', parameters: t.inputSchema }
  }))
  if (history.length === 0) history.push({ role: 'system', content: SYSTEM_PROMPT })
  history.push({ role: 'user', content: userText })

  const call = async (): Promise<any> => {
    const body = { model: s.model, messages: history, tools: toolDefs }
    if (!hooks.authHeaders) return postJson(url, headers, body, hooks.signal)
    try {
      return await postJson(url, { ...headers, ...(await hooks.authHeaders(false)) }, body, hooks.signal)
    } catch (e) {
      if (!(e instanceof LlmHttpError && e.status === 401 && e.code === 'token_expired')) throw e
      return postJson(url, { ...headers, ...(await hooks.authHeaders(true)) }, body, hooks.signal)
    }
  }

  for (let step = 0; step < MAX_STEPS; step++) {
    const resp = await call()
    const msg = resp.choices?.[0]?.message
    if (!msg) throw new Error('LLM returned no message')
    history.push(msg)
    if (typeof msg.content === 'string' && msg.content.trim()) hooks.onText(msg.content.trim())
    const calls: any[] = msg.tool_calls || []
    if (calls.length === 0) return
    for (const c of calls) {
      let args: Record<string, unknown> = {}
      let bad: string | null = null
      try {
        args = c.function?.arguments ? JSON.parse(c.function.arguments) : {}
      } catch (e) {
        bad = `Invalid JSON arguments: ${(e as Error).message}`
      }
      const out = bad ? { content: bad, isError: true } : await hooks.executeTool(c.function?.name, args)
      history.push({ role: 'tool', tool_call_id: c.id, content: clip(out.content) })
    }
  }
  hooks.onText('[stopped: too many tool steps]')
}
