// PatternPilot Cloud client: sign-in bound to this machine, token refresh, account
// state, and the auth headers for the AI proxy. API: cloud/README.md "API cho app".
//  - Tokens are stored encrypted with Windows DPAPI (safeStorage), never sent to the renderer.
//  - Refresh tokens rotate on every use and a reused one ends the session, so refresh is
//    single-flight and the new pair is written to disk before it is used.
import { app, safeStorage } from 'electron'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { AccountState, CloudSubscription, LoginResult } from '../shared/types'

export const DEFAULT_CLOUD_URL = 'https://patternpilot.manabihub.me/api/v1'

export class CloudError extends Error {
  constructor(public code: string, message: string, public status = 0, public extra: Record<string, unknown> = {}) {
    super(message)
  }
}

interface Stored {
  email: string
  access: string // encrypted, base64
  refresh: string // encrypted, base64
  accessExpiresAt: string
  me?: MePayload
}

interface MePayload {
  user?: { email?: string; fullName?: string; company?: string }
  subscription?: CloudSubscription
  device?: { name: string; boundAt: string } | null
  links?: { account?: string; renew?: string }
}

const enc = (s: string) => safeStorage.encryptString(s).toString('base64')
const dec = (s: string) => safeStorage.decryptString(Buffer.from(s, 'base64'))

/** Windows MachineGuid (stable per Windows install); a saved random id if it cannot be read. */
function readMachineGuid(): string | null {
  try {
    const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], {
      encoding: 'utf-8',
      windowsHide: true,
      timeout: 5000
    })
    const m = /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{20,})/.exec(out)
    return m ? m[1].toLowerCase() : null
  } catch {
    return null
  }
}

export class CloudClient {
  readonly devMode = process.env.PATTERNPILOT_DEV === '1'
  readonly baseUrl = (process.env.PATTERNPILOT_CLOUD_URL || DEFAULT_CLOUD_URL).replace(/\/+$/, '')
  devBypass = false
  onChange?: (s: AccountState) => void
  private refreshing: Promise<void> | null = null
  private offline = false
  private machine: string | null = null

  private dir(): string {
    return app.getPath('userData')
  }

  private file(): string {
    return join(this.dir(), 'account.json')
  }

  machineId(): string {
    if (this.machine) return this.machine
    let id = readMachineGuid()
    if (!id) {
      const f = join(this.dir(), 'machine-id')
      id = existsSync(f) ? readFileSync(f, 'utf-8').trim() : ''
      if (id.length < 8) {
        id = randomUUID()
        mkdirSync(this.dir(), { recursive: true })
        writeFileSync(f, id, 'utf-8')
      }
    }
    this.machine = id
    return id
  }

  private read(): Stored | null {
    try {
      return JSON.parse(readFileSync(this.file(), 'utf-8')) as Stored
    } catch {
      return null
    }
  }

  private write(s: Stored | null): void {
    const f = this.file()
    if (!s) {
      rmSync(f, { force: true })
      return
    }
    mkdirSync(this.dir(), { recursive: true })
    writeFileSync(`${f}.tmp`, JSON.stringify(s), 'utf-8')
    renameSync(`${f}.tmp`, f)
  }

  state(): AccountState {
    const s = this.read()
    const me = s?.me
    return {
      signedIn: Boolean(s),
      email: me?.user?.email || s?.email,
      fullName: me?.user?.fullName,
      company: me?.user?.company,
      subscription: me?.subscription,
      device: me?.device,
      links: me?.links,
      offline: this.offline,
      devMode: this.devMode,
      devBypass: this.devMode && this.devBypass,
      cloudUrl: this.baseUrl
    }
  }

  /** Is AI to go through PatternPilot Cloud (signed in and not in a dev bypass)? */
  get useCloud(): boolean {
    return !(this.devMode && this.devBypass)
  }

  private emit(): void {
    this.onChange?.(this.state())
  }

  private async request(method: string, path: string, body?: unknown, token?: string): Promise<any> {
    let res: Response
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          'x-machine-id': this.machineId(),
          ...(token ? { authorization: `Bearer ${token}` } : {})
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000)
      })
    } catch (e) {
      throw new CloudError('offline', `Không kết nối được máy chủ PatternPilot (${(e as Error).message}). Kiểm tra mạng rồi thử lại.`)
    }
    const text = await res.text()
    let data: any = null
    try {
      data = JSON.parse(text)
    } catch {
      /* not JSON */
    }
    if (!res.ok) {
      const err = data?.error || {}
      const { code, message, ...extra } = err
      throw new CloudError(code || `http_${res.status}`, message || `Máy chủ báo lỗi ${res.status}.`, res.status, extra)
    }
    return data
  }

  private save(email: string, data: any, me?: MePayload): void {
    const prev = this.read()
    this.write({
      email,
      access: enc(String(data.access_token)),
      refresh: enc(String(data.refresh_token)),
      accessExpiresAt: String(data.access_expires_at || new Date(Date.now() + 50 * 60_000).toISOString()),
      me: me || prev?.me
    })
  }

  async login(email: string, password: string, force = false): Promise<LoginResult> {
    if (!safeStorage.isEncryptionAvailable()) {
      return { ok: false, code: 'no_dpapi', message: 'Windows không cho mã hoá dữ liệu đăng nhập (DPAPI) trên máy này.' }
    }
    try {
      const data = await this.request('POST', '/auth/login', {
        email: email.trim(),
        password,
        machine_id: this.machineId(),
        machine_name: hostname(),
        ...(force ? { force: true } : {})
      })
      this.save(email.trim(), data, { user: data.user, subscription: data.subscription, device: data.device, links: data.links })
      this.offline = false
      this.devBypass = false
      this.emit()
      return { ok: true, account: this.state() }
    } catch (e) {
      const err = e as CloudError
      return {
        ok: false,
        code: err.code || 'error',
        message: err.message,
        signedInAs: typeof err.extra?.signedInAs === 'string' ? err.extra.signedInAs : undefined
      }
    }
  }

  /** Ends the session on the server (best effort) and forgets it here. */
  async logout(): Promise<void> {
    const s = this.read()
    if (s) {
      try {
        await this.request('POST', '/auth/logout', {}, dec(s.access))
      } catch {
        /* expired or offline: the local sign-out still happens */
      }
    }
    this.write(null)
    this.offline = false
    this.emit()
  }

  skipLogin(): void {
    if (!this.devMode) return
    this.devBypass = true
    this.emit()
  }

  private signedOut(): void {
    this.write(null)
    this.emit()
  }

  private async refreshNow(): Promise<void> {
    const s = this.read()
    if (!s) throw new CloudError('no_token', 'Chưa đăng nhập.')
    try {
      const data = await this.request('POST', '/auth/refresh', { refresh_token: dec(s.refresh), machine_id: this.machineId() })
      this.save(s.email, data)
    } catch (e) {
      const err = e as CloudError
      if (err.status === 401 || err.status === 403) this.signedOut()
      throw err
    }
  }

  /** A valid access token, refreshed when it ends within 2 minutes (one refresh at a time). */
  async accessToken(forceRefresh = false): Promise<string> {
    let s = this.read()
    if (!s) throw new CloudError('no_token', 'Chưa đăng nhập PatternPilot.')
    if (forceRefresh || new Date(s.accessExpiresAt).getTime() - Date.now() < 120_000) {
      if (!this.refreshing) this.refreshing = this.refreshNow().finally(() => (this.refreshing = null))
      await this.refreshing
      s = this.read()
      if (!s) throw new CloudError('session_ended', 'Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.')
    }
    return dec(s.access)
  }

  /** Reload plan, expiry and AI quota from the server. */
  async refreshAccount(): Promise<AccountState> {
    const s = this.read()
    if (!s) return this.state()
    try {
      let me: MePayload
      try {
        me = await this.request('GET', '/me', undefined, await this.accessToken())
      } catch (e) {
        if ((e as CloudError).code !== 'token_expired') throw e
        me = await this.request('GET', '/me', undefined, await this.accessToken(true))
      }
      const cur = this.read()
      if (cur) this.write({ ...cur, me })
      this.offline = false
    } catch (e) {
      const err = e as CloudError
      if (err.code === 'offline') this.offline = true
      else if (err.status === 401) this.signedOut()
    }
    this.emit()
    return this.state()
  }
}
