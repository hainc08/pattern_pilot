'use strict'
const u = require('../lib/util')
const { AppError } = require('./accounts')

// Machine binding and app sessions.
//  - Each account is bound to at most one machine (devices.active_user_id is UNIQUE).
//  - Each machine has at most one signed-in account (api_sessions.active_machine is UNIQUE).
//  - Access tokens are short-lived; refresh tokens rotate on every use, and a reused
//    refresh token (a copied session) revokes the whole session.
function createDevices({ db, config, accounts }) {
  const rules = config.rules

  function machineHash(machineId) {
    const id = String(machineId || '').trim()
    if (id.length < 8 || id.length > 200) throw new AppError('bad_machine', 'Mã máy không hợp lệ.', 400)
    return u.sha256(`patternpilot-machine:${id}`)
  }

  async function activeDevice(userId) {
    const [r] = await db.query('SELECT * FROM devices WHERE active_user_id = ?', [userId])
    return r[0] || null
  }

  async function revokeWhere(where, params, reason) {
    await db.query(
      `UPDATE api_sessions SET revoked_at = ?, revoke_reason = ?, active_machine = NULL WHERE revoked_at IS NULL AND ${where}`,
      [new Date(), reason, ...params]
    )
  }

  async function issueTokens(sessionId) {
    const access = u.randomToken()
    const refresh = u.randomToken()
    const now = new Date()
    const accessExpires = u.addMinutes(now, rules.accessTokenMinutes)
    await db.query('UPDATE api_sessions SET access_hash = ?, access_expires_at = ?, refresh_expires_at = ?, last_used_at = ? WHERE id = ?', [
      u.sha256(access),
      accessExpires,
      u.addDays(now, rules.refreshTokenDays),
      now,
      sessionId
    ])
    await db.query('INSERT INTO refresh_tokens (token_hash, session_id) VALUES (?, ?)', [u.sha256(refresh), sessionId])
    return { accessToken: access, refreshToken: refresh, accessExpiresAt: accessExpires.toISOString() }
  }

  async function login({ email, password, machineId, machineName = '', force = false }) {
    const mh = machineHash(machineId)
    const user = await accounts.checkPassword(email, password)

    // 1. One machine per account.
    let device = await activeDevice(user.id)
    if (device && device.machine_hash !== mh) {
      throw new AppError(
        'bound_elsewhere',
        `Tài khoản này đang dùng trên máy "${device.machine_name || 'khác'}". Mỗi tài khoản chỉ dùng trên 1 máy. Vào trang Tài khoản trên web, bấm "Gỡ máy" rồi đăng nhập lại.`,
        409
      )
    }

    // 2. One signed-in account per machine.
    const [live] = await db.query(
      'SELECT s.id, s.user_id, us.email FROM api_sessions s JOIN users us ON us.id = s.user_id WHERE s.active_machine = ?',
      [mh]
    )
    const other = live.find((s) => s.user_id !== user.id)
    if (other && !force) {
      const err = new AppError(
        'machine_in_use',
        `Máy này đang đăng nhập tài khoản ${u.maskEmail(other.email)}. Mỗi máy chỉ đăng nhập 1 tài khoản tại một thời điểm: hãy đăng xuất tài khoản đó trước.`,
        409
      )
      err.extra = { signedInAs: u.maskEmail(other.email) }
      throw err
    }

    // 3. One free trial per machine.
    const plan = await accounts.getPlan(user.plan_code)
    if (plan && plan.is_trial) {
      const [t] = await db.query('SELECT user_id FROM trial_machines WHERE machine_hash = ?', [mh])
      if (t[0] && t[0].user_id !== user.id) {
        throw new AppError('trial_used_on_machine', 'Máy này đã dùng thử bằng một tài khoản khác. Vui lòng mua gói để tiếp tục.', 403)
      }
      if (!t[0]) await db.query('INSERT IGNORE INTO trial_machines (machine_hash, user_id) VALUES (?, ?)', [mh, user.id])
    }

    if (!device) {
      try {
        const [res] = await db.query('INSERT INTO devices (user_id, active_user_id, machine_hash, machine_name) VALUES (?,?,?,?)', [
          user.id,
          user.id,
          mh,
          String(machineName).slice(0, 120)
        ])
        device = { id: res.insertId }
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') throw new AppError('bound_elsewhere', 'Tài khoản vừa được gắn với một máy khác.', 409)
        throw e
      }
    } else if (machineName) {
      await db.query('UPDATE devices SET machine_name = ? WHERE id = ?', [String(machineName).slice(0, 120), device.id])
    }

    // Signing in again on the same machine replaces the old session; `force` signs the other account out.
    await revokeWhere('active_machine = ?', [mh], 'replaced')
    const [res] = await db.query(
      'INSERT INTO api_sessions (user_id, device_id, machine_hash, active_machine, access_hash, access_expires_at, refresh_expires_at) VALUES (?,?,?,?,?,?,?)',
      [user.id, device.id, mh, mh, u.sha256(u.randomToken()), new Date(), new Date()]
    )
    const tokens = await issueTokens(res.insertId)
    return { ...tokens, user: await accounts.getUser(user.id) }
  }

  async function authenticate(accessToken, machineId) {
    if (!accessToken) throw new AppError('no_token', 'Chưa đăng nhập.', 401)
    const [r] = await db.query('SELECT * FROM api_sessions WHERE access_hash = ?', [u.sha256(accessToken)])
    const s = r[0]
    if (!s || s.revoked_at) throw new AppError('session_ended', 'Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.', 401)
    if (new Date(s.access_expires_at) <= new Date()) throw new AppError('token_expired', 'Phiên đã hết hạn, cần làm mới.', 401)
    let mh
    try {
      mh = machineHash(machineId)
    } catch {
      throw new AppError('machine_mismatch', 'Thiếu mã máy.', 401)
    }
    if (mh !== s.machine_hash) {
      await revokeWhere('id = ?', [s.id], 'machine_mismatch')
      throw new AppError('machine_mismatch', 'Phiên này thuộc về máy khác. Vui lòng đăng nhập lại.', 401)
    }
    const user = await accounts.getUser(s.user_id)
    if (!user || user.status === 'locked') throw new AppError('locked', 'Tài khoản đang bị khóa. Vui lòng liên hệ hỗ trợ.', 403)
    await db.query('UPDATE api_sessions SET last_used_at = ? WHERE id = ?', [new Date(), s.id])
    return { session: s, user }
  }

  async function refresh(refreshToken, machineId) {
    const [r] = await db.query('SELECT * FROM refresh_tokens WHERE token_hash = ?', [u.sha256(refreshToken || '')])
    const rt = r[0]
    if (!rt) throw new AppError('session_ended', 'Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.', 401)
    const [sr] = await db.query('SELECT * FROM api_sessions WHERE id = ?', [rt.session_id])
    const s = sr[0]
    if (rt.used_at) {
      // A refresh token is good for one use. Seeing it twice means the session was copied.
      await revokeWhere('id = ?', [s.id], 'refresh_reuse')
      throw new AppError('session_ended', 'Phiên đăng nhập đã bị dùng ở nơi khác và đã bị hủy. Vui lòng đăng nhập lại.', 401)
    }
    if (!s || s.revoked_at || new Date(s.refresh_expires_at) <= new Date()) {
      throw new AppError('session_ended', 'Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.', 401)
    }
    let mh = null
    try {
      mh = machineHash(machineId)
    } catch {}
    if (mh !== s.machine_hash) {
      await revokeWhere('id = ?', [s.id], 'machine_mismatch')
      throw new AppError('machine_mismatch', 'Phiên này thuộc về máy khác. Vui lòng đăng nhập lại.', 401)
    }
    const [upd] = await db.query('UPDATE refresh_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL', [new Date(), rt.token_hash])
    if (upd.affectedRows !== 1) {
      await revokeWhere('id = ?', [s.id], 'refresh_reuse')
      throw new AppError('session_ended', 'Phiên đăng nhập đã bị dùng ở nơi khác và đã bị hủy. Vui lòng đăng nhập lại.', 401)
    }
    return issueTokens(s.id)
  }

  async function logout(sessionId) {
    await revokeWhere('id = ?', [sessionId], 'logout')
  }

  async function selfUnbindBlockedUntil(userId) {
    const since = u.addDays(new Date(), -rules.selfUnbindDays)
    const [r] = await db.query(
      "SELECT MAX(unbound_at) AS last FROM devices WHERE user_id = ? AND unbound_by = 'self' AND unbound_at > ?",
      [userId, since]
    )
    return r[0].last ? u.addDays(new Date(r[0].last), rules.selfUnbindDays) : null
  }

  async function unbind(userId, by) {
    const device = await activeDevice(userId)
    if (!device) throw new AppError('no_device', 'Tài khoản chưa gắn với máy nào.', 400)
    if (by === 'self') {
      const until = await selfUnbindBlockedUntil(userId)
      if (until) {
        throw new AppError(
          'unbind_limit',
          `Mỗi ${rules.selfUnbindDays} ngày chỉ tự gỡ máy được 1 lần. Lần tiếp theo: ${u.fmtDate(until)}. Cần gấp thì liên hệ hỗ trợ.`,
          429
        )
      }
    }
    await db.query('UPDATE devices SET active_user_id = NULL, unbound_at = ?, unbound_by = ? WHERE id = ?', [new Date(), by, device.id])
    await revokeWhere('device_id = ?', [device.id], 'unbound')
    return device
  }

  async function revokeAll(userId, reason) {
    await revokeWhere('user_id = ?', [userId], reason)
  }

  async function liveSession(userId) {
    const [r] = await db.query('SELECT * FROM api_sessions WHERE user_id = ? AND active_machine IS NOT NULL ORDER BY id DESC LIMIT 1', [userId])
    return r[0] || null
  }

  return { machineHash, activeDevice, login, authenticate, refresh, logout, unbind, selfUnbindBlockedUntil, revokeAll, liveSession }
}

module.exports = { createDevices }
