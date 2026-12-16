'use strict'
const express = require('express')
const { AppError } = require('../services/accounts')
const { createLimiter } = require('../lib/ratelimit')

function createApiRouter({ config, accounts, devices, ai }) {
  const r = express.Router()
  r.use(express.json({ limit: '8mb' }))
  const loginLimiter = createLimiter({ max: 10, windowMs: 15 * 60000 })

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

  const auth = wrap(async (req, res, next) => {
    const m = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '')
    const { session, user } = await devices.authenticate(m && m[1], req.get('x-machine-id'))
    req.session = session
    req.user = user
    next()
  })

  async function mePayload(user) {
    const device = await devices.activeDevice(user.id)
    return {
      user: { email: user.email, fullName: user.full_name, company: user.company },
      subscription: await accounts.subscription(user),
      device: device ? { name: device.machine_name, boundAt: new Date(device.bound_at).toISOString() } : null,
      links: { account: `${config.appUrl}/tai-khoan`, renew: `${config.appUrl}/tai-khoan#gia-han`, register: `${config.appUrl}/dang-ky` }
    }
  }

  r.get('/health', (req, res) => res.json({ ok: true, name: config.appName }))

  r.post(
    '/auth/login',
    wrap(async (req, res) => {
      const b = req.body || {}
      if (!loginLimiter.hit(`${req.ip}|${String(b.email || '').toLowerCase()}`)) {
        throw new AppError('too_many', 'Thử đăng nhập quá nhiều lần. Vui lòng đợi 15 phút.', 429)
      }
      const out = await devices.login({
        email: b.email,
        password: b.password,
        machineId: b.machine_id,
        machineName: b.machine_name,
        force: b.force === true
      })
      res.json({
        access_token: out.accessToken,
        refresh_token: out.refreshToken,
        access_expires_at: out.accessExpiresAt,
        ...(await mePayload(out.user))
      })
    })
  )

  r.post(
    '/auth/refresh',
    wrap(async (req, res) => {
      const b = req.body || {}
      const out = await devices.refresh(b.refresh_token, b.machine_id || req.get('x-machine-id'))
      res.json({ access_token: out.accessToken, refresh_token: out.refreshToken, access_expires_at: out.accessExpiresAt })
    })
  )

  r.post(
    '/auth/logout',
    auth,
    wrap(async (req, res) => {
      await devices.logout(req.session.id)
      res.json({ ok: true })
    })
  )

  r.get(
    '/me',
    auth,
    wrap(async (req, res) => res.json(await mePayload(req.user)))
  )

  r.post(
    '/chat/completions',
    auth,
    wrap(async (req, res) => {
      res.json(await ai.chat(req.user, req.body, req.get('x-turn-id')))
    })
  )

  r.use((req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Không có API này.' } }))

  // Errors use the OpenAI shape {error:{code,message}} so the app's existing client can read them.
  // eslint-disable-next-line no-unused-vars
  r.use((err, req, res, next) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.extra || {}) } })
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'bad_json', message: 'JSON không hợp lệ.' } })
    if (err.type === 'entity.too.large') return res.status(413).json({ error: { code: 'too_large', message: 'Yêu cầu quá lớn.' } })
    console.error('[api]', err)
    res.status(500).json({ error: { code: 'server_error', message: 'Lỗi máy chủ.' } })
  })
  return r
}

module.exports = { createApiRouter }
