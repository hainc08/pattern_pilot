'use strict'
const crypto = require('crypto')
const bcrypt = require('bcryptjs')

const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url')
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex')

// Easy to read out over the phone: no 0/O, 1/l/I.
function randomPassword(len = 10) {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.randomBytes(len)
  return Array.from(bytes, (b) => chars[b % chars.length]).join('')
}

const hashPassword = (pw) => bcrypt.hash(pw, 10)
const verifyPassword = (pw, hash) => bcrypt.compare(pw, hash)

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
function normalizeEmail(e) {
  return String(e || '').trim().toLowerCase()
}
function isEmail(e) {
  return EMAIL_RE.test(e) && e.length <= 190
}
function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Mật khẩu cần ít nhất 8 ký tự.'
  if (pw.length > 200) return 'Mật khẩu quá dài.'
  return null
}

const DAY = 86400000
const addDays = (d, n) => new Date(d.getTime() + n * DAY)
const addMinutes = (d, n) => new Date(d.getTime() + n * 60000)

// Vietnam is UTC+7 all year. Quotas reset at 00:00 on the 1st, Vietnam time.
const VN_OFFSET = 7 * 3600000
function vnMonthStart(now = new Date()) {
  const vn = new Date(now.getTime() + VN_OFFSET)
  return new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), 1) - VN_OFFSET)
}
function vnMonthKey(now = new Date()) {
  const vn = new Date(now.getTime() + VN_OFFSET)
  return `${vn.getUTCFullYear()}-${String(vn.getUTCMonth() + 1).padStart(2, '0')}`
}
function fmtDate(d) {
  if (!d) return '—'
  const vn = new Date(new Date(d).getTime() + VN_OFFSET)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(vn.getUTCDate())}/${p(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()}`
}
function fmtDateTime(d) {
  if (!d) return '—'
  const vn = new Date(new Date(d).getTime() + VN_OFFSET)
  const p = (n) => String(n).padStart(2, '0')
  return `${fmtDate(d)} ${p(vn.getUTCHours())}:${p(vn.getUTCMinutes())}`
}
function fmtVnd(n) {
  return `${Number(n || 0).toLocaleString('vi-VN')} đ`
}
function maskEmail(e) {
  const [u, d] = String(e).split('@')
  if (!d) return e
  return `${u.slice(0, 2)}***@${d}`
}

module.exports = {
  randomToken,
  sha256,
  hashPassword,
  randomPassword,
  verifyPassword,
  normalizeEmail,
  isEmail,
  passwordProblem,
  addDays,
  addMinutes,
  vnMonthStart,
  vnMonthKey,
  fmtDate,
  fmtDateTime,
  fmtVnd,
  maskEmail,
  DAY
}
