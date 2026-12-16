// AI providers offered in Settings.
// 'chat' providers run inside this app; 'external' ones are other apps that
// load the MCP server themselves, so this app only shows how to set them up.

import type { LlmProvider, Settings } from './types'

export interface ProviderMeta {
  id: LlmProvider
  mode: 'chat' | 'external'
  /** wire protocol used by the in-app chat */
  api?: 'anthropic' | 'openai'
  /** default endpoint; {account} is replaced with the Cloudflare account id */
  baseUrl?: string
  /** environment variable read when no key is saved */
  envKey?: string
  /** model used when the Model field is empty; checked against official docs 2026-12-16 */
  defaultModel: string
  /** placeholder shown in the Model field */
  modelHint: string
  /** other suggestions offered in the Model field */
  models: string[]
}

export const PROVIDERS: ProviderMeta[] = [
  { id: 'anthropic', mode: 'chat', api: 'anthropic', envKey: 'ANTHROPIC_API_KEY', defaultModel: 'claude-opus-5-5', modelHint: 'claude-opus-5-5', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2'] },
  { id: 'claude-desktop', mode: 'external', defaultModel: '', modelHint: '', models: [] },
  { id: 'openai', mode: 'chat', api: 'openai', baseUrl: 'https://api.openai.com/v1', envKey: 'OPENAI_API_KEY', defaultModel: 'gpt-6.2-sol', modelHint: 'gpt-6.2-sol', models: ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6.1-terra'] },
  { id: 'chatgpt-app', mode: 'external', defaultModel: '', modelHint: '', models: [] },
  {
    id: 'gemini',
    mode: 'chat',
    api: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    envKey: 'GEMINI_API_KEY',
    defaultModel: 'gemini-3.8-flash',
    modelHint: 'gemini-3.8-flash',
    models: ['gemini-3.8-flash', 'gemini-4-carbon', 'gemini-3.5-flash-lite']
  },
  {
    id: 'cloudflare',
    mode: 'chat',
    api: 'openai',
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1',
    envKey: 'CLOUDFLARE_API_TOKEN',
    // glm-4.7-flash works on the Workers Free plan (tested 2026-12-16); glm-5.3 needs a paid plan.
    defaultModel: '@cf/zai-org/glm-4.7-flash',
    modelHint: '@cf/zai-org/glm-4.7-flash',
    models: ['@cf/zai-org/glm-4.7-flash', '@cf/zai-org/glm-5.3']
  }
]

/** PatternPilot Cloud: the server holds the AI key and picks the model. Not listed in Settings. */
export const CLOUD_PROVIDER: ProviderMeta = { id: 'patternpilot', mode: 'chat', api: 'openai', defaultModel: 'patternpilot', modelHint: '', models: [] }

export function providerMeta(id: LlmProvider): ProviderMeta {
  if (id === 'patternpilot') return CLOUD_PROVIDER
  return PROVIDERS.find((p) => p.id === id) || PROVIDERS[0]
}

/** Endpoint the in-app chat calls: the Settings override, else the provider default. */
export function resolveBaseUrl(s: Settings): string {
  const meta = providerMeta(s.llmProvider)
  const custom = s.baseUrl.trim()
  if (custom) return custom
  if (!meta.baseUrl) return ''
  if (meta.baseUrl.includes('{account}')) {
    const account = s.cloudflareAccountId.trim()
    if (!account) throw new Error('NO_ACCOUNT_ID')
    return meta.baseUrl.replace('{account}', encodeURIComponent(account))
  }
  return meta.baseUrl
}

/** True when pythonPath is the packaged MCP server (ocp-mcp.exe), which needs no "-m ocp_mcp". */
export function isBundledServer(pythonPath: string): boolean {
  return /(^|[\\/])ocp-mcp(\.exe)?$/i.test(pythonPath.trim())
}
