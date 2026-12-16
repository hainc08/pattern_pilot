import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { LlmProvider, Settings, SettingsView } from '../shared/types'
import { providerMeta } from '../shared/providers'

// API keys are never hardcoded. Order: key saved in local user settings
// (encrypted with Windows DPAPI via safeStorage), else the environment.

interface Stored extends Partial<Settings> {
  apiKeys?: Partial<Record<LlmProvider, string>> // base64 of encrypted bytes
}

function settingsFile(): string {
  return join(app.getPath('userData'), 'settings.json')
}

export function defaultServerDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'mcp-server')
    : resolve(app.getAppPath(), '..', 'mcp-server')
}

/** The MCP server built with PyInstaller and shipped inside the installer. */
export function bundledServerExe(): string | null {
  if (!app.isPackaged) return null
  const exe = join(process.resourcesPath, 'mcp-server', 'ocp-mcp.exe')
  return existsSync(exe) ? exe : null
}

export function defaults(): Settings {
  const serverDir = defaultServerDir()
  const venvPython = join(serverDir, '.venv', 'Scripts', 'python.exe')
  const bundled = bundledServerExe()
  return {
    language: 'vi',
    pythonPath: bundled || (existsSync(venvPython) ? venvPython : 'python'),
    serverDir,
    optitexAppDir: process.env.OPTITEX_APP_DIR || 'C:\\Program Files\\Optitex\\Optitex 25\\App',
    optitexSbcDir: process.env.OPTITEX_SBC_DIR || 'C:\\Users\\Public\\Optitex\\Optitex 25\\ScriptBuilder',
    runner: 'auto',
    shellArgs: '{script}',
    llmProvider: 'anthropic',
    model: 'claude-opus-5-5',
    baseUrl: '',
    cloudflareAccountId: process.env.CLOUDFLARE_ACCOUNT_ID || ''
  }
}

function readStored(): Stored {
  try {
    return JSON.parse(readFileSync(settingsFile(), 'utf-8')) as Stored
  } catch {
    return {}
  }
}

function writeStored(s: Stored): void {
  const file = settingsFile()
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(s, null, 2), 'utf-8')
}

export function loadSettings(): Settings {
  const d = defaults()
  const s = readStored()
  const out = { ...d }
  for (const k of Object.keys(d) as (keyof Settings)[]) {
    const v = s[k]
    if (typeof v === 'string' && v.trim() !== '') (out as Record<string, string>)[k] = v
  }
  // An empty Model means the provider's default, not Claude's.
  if (!(typeof s.model === 'string' && s.model.trim())) out.model = providerMeta(out.llmProvider).defaultModel
  return out
}

export function settingsView(): SettingsView {
  const s = loadSettings()
  const stored = readStored()
  return {
    ...s,
    hasStoredKey: Boolean(stored.apiKeys?.[s.llmProvider]),
    hasEnvKey: Boolean(envKeyValue(s.llmProvider)),
    defaults: defaults()
  }
}

/** apiKey: undefined = keep, '' = remove the saved key, other = save it. */
export function saveSettings(patch: Partial<Settings>, apiKey?: string): SettingsView {
  const stored = readStored()
  const next: Stored = { ...stored, ...patch }
  const provider = patch.llmProvider || loadSettings().llmProvider
  if (apiKey !== undefined) {
    next.apiKeys = { ...(stored.apiKeys || {}) }
    if (apiKey === '') {
      delete next.apiKeys[provider]
    } else {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Windows encryption (DPAPI) is not available; set the key as an environment variable instead.')
      }
      next.apiKeys[provider] = safeStorage.encryptString(apiKey.trim()).toString('base64')
    }
  }
  writeStored(next)
  return settingsView()
}

function envKeyValue(provider: LlmProvider): string | undefined {
  const name = providerMeta(provider).envKey
  return name ? process.env[name] || undefined : undefined
}

export function getApiKey(provider: LlmProvider): string | undefined {
  const enc = readStored().apiKeys?.[provider]
  if (enc) {
    try {
      return safeStorage.decryptString(Buffer.from(enc, 'base64'))
    } catch {
      /* fall through to env */
    }
  }
  return envKeyValue(provider)
}
