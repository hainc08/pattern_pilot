'use strict'
const u = require('../lib/util')

class AppError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

function createAccounts({ db, config, mailer }) {
  const rules = config.rules

  async function getPlan(code) {
    const [r] = await db.query('SELECT * FROM plans WHERE code = ?', [code])
    return r[0] || null
  }
  async function listPlans({ includeInactive = false } = {}) {
    const [r] = await db.query(
      `SELECT * FROM plans ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY sort_order, code`
    )
    return r
  }
  async function getUser(id) {
    const [r] = await db.query('SELECT * FROM users WHERE id = ?', [id])
    return r[0] || null
  }
  async function getUserByEmail(email) {
    const [r] = await db.query('SELECT * FROM users WHERE email = ?', [u.normalizeEmail(email)])
    return r[0] || null
  }

  async function register({ email, password, fullName = '', company = '', phone = '' }) {
    email = u.normalizeEmail(email)
    if (!u.isEmail(email)) throw new AppError('bad_email', 'Email không hợp lệ.')
    const pwErr = u.passwordProblem(password)
    if (pwErr) throw new AppError('bad_password', pwErr)
    if (await getUserByEmail(email)) throw new AppError('email_taken', 'Email này đã được đăng ký. Anh/chị hãy đăng nhập hoặc dùng "Quên mật khẩu".')
    const role = config.adminEmails.includes(email) ? 'admin' : 'user'
    const hash = await u.hashPassword(password)
    const [res] = await db.query(
      'INSERT INTO users (email, password_hash, full_name, company, phone, role) VALUES (?,?,?,?,?,?)',
      [email, hash, String(fullName).slice(0, 120), String(company).slice(0, 160), String(phone).slice(0, 40), role]
    )
    const user = await getUser(res.insertId)
    await sendVerifyEmail(user)
    return user
  }

  async function createEmailToken(userId, purpose, hours) {
    const token = u.randomToken()
    await db.query('INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at) VALUES (?,?,?,?)', [
      userId,
      purpose,
      u.sha256(token),
      u.addMinutes(new Date(), hours * 60)
    ])
    return token
  }
  async function useEmailToken(token, purpose) {
    const [r] = await db.query(
      'SELECT * FROM email_tokens WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?',
      [u.sha256(token), purpose, new Date()]
    )
    const row = r[0]
    if (!row) return null
    const [upd] = await db.query('UPDATE email_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL', [new Date(), row.id])
    return upd.affectedRows === 1 ? row.user_id : null
  }

  async function sendVerifyEmail(user) {
    const token = await createEmailToken(user.id, 'verify', 48)
    const link = `${config.appUrl}/xac-minh?token=${encodeURIComponent(token)}`
    await mailer.send({
      to: user.email,
      subject: `${config.appName}: xác minh email`,
      text: `Chào ${user.full_name || 'anh/chị'},\n\nBấm vào liên kết sau để xác minh email và kích hoạt ${rules.trialDays} ngày dùng thử:\n${link}\n\nLiên kết có hiệu lực 48 giờ. Nếu anh/chị không đăng ký ${config.appName}, hãy bỏ qua email này.`
    })
  }

  async function verifyEmail(token) {
    const userId = await useEmailToken(token, 'verify')
    if (!userId) throw new AppError('bad_token', 'Liên kết xác minh không đúng hoặc đã hết hạn.')
    const user = await getUser(userId)
    if (!user.email_verified_at) {
      await db.query('UPDATE users SET email_verified_at = ? WHERE id = ?', [new Date(), userId])
      if (!user.trial_used) {
        await db.query("UPDATE users SET plan_code = 'trial', paid_until = ?, trial_used = 1 WHERE id = ?", [
          u.addDays(new Date(), rules.trialDays),
          userId
        ])
      }
    }
    return getUser(userId)
  }

  async function checkPassword(email, password) {
    const user = await getUserByEmail(email)
    if (!user || !(await u.verifyPassword(String(password || ''), user.password_hash))) {
      throw new AppError('bad_login', 'Email hoặc mật khẩu không đúng.', 401)
    }
    if (user.status === 'locked') throw new AppError('locked', 'Tài khoản đang bị khóa. Vui lòng liên hệ hỗ trợ.', 403)
    if (!user.email_verified_at) throw new AppError('unverified', 'Email chưa được xác minh. Anh/chị kiểm tra hộp thư (cả mục Spam).', 403)
    return user
  }

  async function requestPasswordReset(email) {
    const user = await getUserByEmail(email)
    if (!user) return // do not reveal whether the email exists
    const token = await createEmailToken(user.id, 'reset', 2)
    const link = `${config.appUrl}/dat-lai-mat-khau?token=${encodeURIComponent(token)}`
    await mailer.send({
      to: user.email,
      subject: `${config.appName}: đặt lại mật khẩu`,
      text: `Bấm vào liên kết sau để đặt mật khẩu mới (hiệu lực 2 giờ):\n${link}\n\nNếu anh/chị không yêu cầu, hãy bỏ qua email này.`
    })
  }

  async function resetPassword(token, password) {
    const pwErr = u.passwordProblem(password)
    if (pwErr) throw new AppError('bad_password', pwErr)
    const userId = await useEmailToken(token, 'reset')
    if (!userId) throw new AppError('bad_token', 'Liên kết đặt lại mật khẩu không đúng hoặc đã hết hạn.')
    await setPassword(userId, password)
    return getUser(userId)
  }

  async function setPassword(userId, password) {
    const pwErr = u.passwordProblem(password)
    if (pwErr) throw new AppError('bad_password', pwErr)
    await db.query('UPDATE users SET password_hash = ? WHERE id = ?', [await u.hashPassword(password), userId])
    // A new password signs out every web and app session.
    await db.query('DELETE FROM web_sessions WHERE user_id = ?', [userId])
    await db.query(
      "UPDATE api_sessions SET revoked_at = ?, revoke_reason = 'password', active_machine = NULL WHERE user_id = ? AND revoked_at IS NULL",
      [new Date(), userId]
    )
  }

  async function usedThisPeriod(user, plan) {
    const since = plan && plan.is_trial ? new Date(0) : u.vnMonthStart()
    const [r] = await db.query(
      "SELECT COUNT(DISTINCT COALESCE(turn_id, CONCAT('#', id))) AS n FROM ai_usage WHERE user_id = ? AND ok = 1 AND created_at >= ?",
      [user.id, since]
    )
    return Number(r[0].n)
  }

  // Everything the app and the account page show about a subscription.
  async function subscription(user) {
    const plan = await getPlan(user.plan_code)
    const now = new Date()
    const paidUntil = user.paid_until ? new Date(user.paid_until) : null
    const used = await usedThisPeriod(user, plan)
    const bonus = user.bonus_month === u.vnMonthKey(now) ? user.bonus_quota : 0
    const quota = (plan ? plan.monthly_quota : 0) + bonus
    let reason = null
    if (user.status === 'locked') reason = 'locked'
    else if (!user.email_verified_at) reason = 'unverified'
    else if (!paidUntil || paidUntil <= now) reason = 'expired'
    const daysLeft = paidUntil ? Math.max(0, Math.ceil((paidUntil - now) / u.DAY)) : 0
    return {
      active: reason === null,
      reason,
      plan: plan ? { code: plan.code, name: plan.name, isTrial: !!plan.is_trial } : null,
      paidUntil: paidUntil ? paidUntil.toISOString() : null,
      daysLeft,
      expiringSoon: reason === null && daysLeft <= rules.expiryWarningDays,
      quota,
      used,
      remaining: Math.max(0, quota - used)
    }
  }

  // Adds paid time. Time already paid for is kept: the new days start from the later of now and paid_until.
  async function extend(userId, { planCode, months = 0, days = 0, amountVnd = 0, note = '', method = 'manual', createdBy = null }) {
    months = Number(months) || 0
    days = Number(days) || 0
    const totalDays = months * 30 + days
    if (totalDays <= 0 || totalDays > 3660) throw new AppError('bad_days', 'Số ngày gia hạn không hợp lệ.')
    const plan = await getPlan(planCode)
    if (!plan || plan.is_trial) throw new AppError('bad_plan', 'Gói không hợp lệ.')
    const user = await getUser(userId)
    if (!user) throw new AppError('not_found', 'Không tìm thấy tài khoản.', 404)
    const now = new Date()
    const base = user.paid_until && new Date(user.paid_until) > now && !(await getPlan(user.plan_code))?.is_trial
      ? new Date(user.paid_until)
      : now
    const until = u.addDays(base, totalDays)
    await db.query('UPDATE users SET plan_code = ?, paid_until = ? WHERE id = ?', [plan.code, until, userId])
    await db.query(
      'INSERT INTO payments (user_id, plan_code, months, days, amount_vnd, method, note, created_by, paid_until_after) VALUES (?,?,?,?,?,?,?,?,?)',
      [userId, plan.code, months, days, Number(amountVnd) || 0, method, String(note).slice(0, 255), createdBy, until]
    )
    return until
  }

  return {
    AppError,
    getPlan,
    listPlans,
    getUser,
    getUserByEmail,
    register,
    sendVerifyEmail,
    verifyEmail,
    checkPassword,
    requestPasswordReset,
    resetPassword,
    setPassword,
    subscription,
    usedThisPeriod,
    extend
  }
}

module.exports = { createAccounts, AppError }
