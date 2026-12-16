import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { app } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isBundledServer } from '../shared/providers'
import type { Settings } from '../shared/types'

export interface McpTool {
  name: string
  description?: string
  inputSchema: Record<string, unknown>
}

/** MCP client that spawns the Python Optitex server over stdio. */
export class McpConnection {
  private client: Client | null = null

  tools: McpTool[] = []
  onStderr?: (line: string) => void
  onClose?: () => void

  get connected(): boolean {
    return this.client !== null
  }

  async connect(s: Settings): Promise<void> {
    await this.close()
    // Installed app: the server is a bundled ocp-mcp.exe (no Python needed on the PC).
    const bundled = isBundledServer(s.pythonPath)
    if (bundled && !existsSync(s.pythonPath)) throw new Error(`MCP server not found: ${s.pythonPath}`)
    if (!bundled && !existsSync(s.serverDir)) throw new Error(`mcp-server folder not found: ${s.serverDir}`)
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (typeof v === 'string') env[k] = v
    Object.assign(env, {
      PYTHONIOENCODING: 'utf-8',
      PYTHONUNBUFFERED: '1',
      OPTITEX_APP_DIR: s.optitexAppDir,
      OPTITEX_SBC_DIR: s.optitexSbcDir,
      OPTITEX_RUNNER: s.runner,
      OPTITEX_SHELL_ARGS: s.shellArgs
    })
    if (app.isPackaged) {
      // Scripts, logs and results go to the user's profile, never into the install folder.
      const work = join(app.getPath('userData'), 'work')
      mkdirSync(work, { recursive: true })
      env.OCP_WORK_DIR = work
    }
    const transport = new StdioClientTransport({
      command: s.pythonPath,
      args: bundled ? [] : ['-m', 'ocp_mcp'],
      cwd: bundled ? dirname(s.pythonPath) : s.serverDir,
      env,
      stderr: 'pipe'
    })
    transport.stderr?.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf-8').split(/\r?\n/)) if (line.trim()) this.onStderr?.(line)
    })
    const client = new Client({ name: 'optitex-ai-companion', version: '0.1.0' })
    transport.onclose = () => {
      this.client = null
      this.onClose?.()
    }
    await client.connect(transport)
    this.client = client

    const listed = await client.listTools()
    this.tools = listed.tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema as Record<string, unknown>
    }))
  }

  /** Calls a tool and returns its JSON result (the server returns JSON text). */
  async call(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.client) throw new Error('MCP server is not connected')
    const res = await this.client.callTool({ name, arguments: args }, undefined, { timeout: 3_700_000 })
    const content = (res.content as { type: string; text?: string }[] | undefined) || []
    const text = content.filter((c) => c.type === 'text').map((c) => c.text || '').join('\n')
    try {
      return JSON.parse(text) as Record<string, unknown>
    } catch {
      if (res.structuredContent && typeof res.structuredContent === 'object') {
        return res.structuredContent as Record<string, unknown>
      }
      return { ok: !res.isError, text }
    }
  }

  async close(): Promise<void> {
    const c = this.client
    this.client = null

    if (c) await c.close().catch(() => undefined)
  }
}
