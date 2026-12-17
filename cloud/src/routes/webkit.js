'use strict'
// Shared pieces for the server-rendered pages: cookie session, CSRF, flash messages.
const u = require('../lib/util')

function createWebKit({ db, config, accounts }) {
  const secure = config.appUrl.startsWith('https://')
  const cookieBase = { httpOnly: true, sameSite: 'lax', secure, path: '/' }

  async function signIn(res, userId) {
    const token = u.randomToken()
    const expires = u.addDays(new Date(), config.rules.webSessionDays)
    await db.query('INSERT INTO web_sessions (token_hash, user_id, csrf, expires_at) VALUES (?,?,?,?)', [
      u.sha256(token),
      userId,
      u.randomToken(),
      expires
    ])
    res.cookie('pp_sid', token, { ...cookieBase, expires })
  }

  async function signOut(req, res) {
    const t = req.cookies.pp_sid
    if (t) await db.query('DELETE FROM web_sessions WHERE token_hash = ?', [u.sha256(t)])
    res.clearCookie('pp_sid', cookieBase)
  }

  // Loads req.user, sets the CSRF cookie, exposes helpers to the views.
  async function middleware(req, res, next) {
    try {
      req.user = null
      const t = req.cookies.pp_sid
      if (t) {
        const [r] = await db.query('SELECT user_id FROM web_sessions WHERE token_hash = ? AND expires_at > ?', [u.sha256(t), new Date()])
        if (r[0]) {
          const user = await accounts.getUser(r[0].user_id)
          if (user && user.status !== 'locked') req.user = user
        }
      }
      let csrf = req.cookies.pp_csrf
      if (!csrf || csrf.length < 20) {
        csrf = u.randomToken()
        res.cookie('pp_csrf', csrf, cookieBase)
      }
      req.csrfToken = csrf
      let flash = null
      if (req.cookies.pp_flash) {
        try {
          flash = JSON.parse(Buffer.from(req.cookies.pp_flash, 'base64url').toString('utf8'))
        } catch {}
        res.clearCookie('pp_flash', cookieBase)
      }
      res.locals.flash = flash
      res.locals.me = req.user
      res.locals.csrf = csrf
      res.locals.appName = config.appName
      res.locals.u = u
      res.locals.path = req.path
      next()
    } catch (e) {
      next(e)
    }
  }

  function checkCsrf(req, res, next) {
    if (req.method !== 'POST') return next()
    const sent = (req.body && req.body._csrf) || req.get('x-csrf-token')
    if (!sent || sent !== req.csrfToken) {
      return res.status(403).render('message', {
        title: 'Phiên làm việc đã cũ',
        text: 'Trang này đã mở quá lâu hoặc không hợp lệ. Anh/chị tải lại trang rồi thử lại.'
      })
    }
    next()
  }

  function flash(res, type, text) {
    res.cookie('pp_flash', Buffer.from(JSON.stringify({ type, text })).toString('base64url'), { ...cookieBase, maxAge: 60000 })
  }

  function requireUser(req, res, next) {
    if (!req.user) return res.redirect(`/dang-nhap?next=${encodeURIComponent(req.originalUrl)}`)
    next()
  }

  function requireAdmin(req, res, next) {
    if (!req.user) return res.redirect(`/dang-nhap?next=${encodeURIComponent(req.originalUrl)}`)
    if (req.user.role !== 'admin') return res.status(404).render('message', { title: 'Không tìm thấy trang', text: '' })
    next()
  }

  return { signIn, signOut, middleware, checkCsrf, flash, requireUser, requireAdmin }
}

// Only same-site relative paths are allowed after sign-in.
function safeNext(n) {
  return typeof n === 'string' && /^\/(?!\/)[^\s\\]*$/.test(n) ? n : null
}

module.exports = { createWebKit, safeNext }
