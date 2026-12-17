'use strict'
const express = require('express')
const { AppError } = require('../services/accounts')
const { createLimiter } = require('../lib/ratelimit')
const { safeNext } = require('./webkit')

function createWebRouter({ config, accounts, devices, kit, db }) {
  const r = express.Router()
  const formLimiter = createLimiter({ max: 10, windowMs: 15 * 60000 })
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
  const limited = (req, key) => !formLimiter.hit(`${req.ip}|${key}|${String(req.body.email || '').toLowerCase()}`)

  r.get('/', (req, res) => res.render('home', { title: config.appName, trialDays: config.rules.trialDays }))

  // ---------- Register / verify
  r.get('/dang-ky', (req, res) => {
    if (req.user) return res.redirect('/tai-khoan')
    res.render('register', { title: 'Đăng ký', form: {}, error: null, trialDays: config.rules.trialDays })
  })
  r.post(
    '/dang-ky',
    wrap(async (req, res) => {
      const b = req.body
      const form = { email: b.email, full_name: b.full_name, company: b.company, phone: b.phone }
      const show = (error) => res.status(400).render('register', { title: 'Đăng ký', form, error, trialDays: config.rules.trialDays })
      if (limited(req, 'register')) return show('Thao tác quá nhiều lần, vui lòng đợi 15 phút.')
      if (b.password !== b.password2) return show('Hai lần nhập mật khẩu không khớp.')
      if (!b.agree) return show('Anh/chị cần đồng ý với điều khoản sử dụng.')
      try {
        const user = await accounts.register({ email: b.email, password: b.password, fullName: b.full_name, company: b.company, phone: b.phone })
        res.render('message', {
          title: 'Kiểm tra hộp thư',
          text: `Chúng tôi đã gửi liên kết xác minh tới ${user.email}. Bấm vào liên kết trong email để kích hoạt tài khoản và ${config.rules.trialDays} ngày dùng thử. Không thấy email thì xem cả mục Spam.`,
          resend: true
        })
      } catch (e) {
        if (e instanceof AppError) return show(e.message)
        throw e
      }
    })
  )

  r.get(
    '/xac-minh',
    wrap(async (req, res) => {
      try {
        const user = await accounts.verifyEmail(String(req.query.token || ''))
        await kit.signIn(res, user.id)
        kit.flash(res, 'ok', 'Email đã được xác minh. Tài khoản đã sẵn sàng.')
        res.redirect('/tai-khoan')
      } catch (e) {
        if (!(e instanceof AppError)) throw e
        res.status(400).render('message', { title: 'Không xác minh được', text: e.message, resend: true })
      }
    })
  )

  r.get('/gui-lai-xac-minh', (req, res) => res.render('resend', { title: 'Gửi lại email xác minh' }))
  r.post(
    '/gui-lai-xac-minh',
    wrap(async (req, res) => {
      if (!limited(req, 'resend')) {
        const user = await accounts.getUserByEmail(req.body.email)
        if (user && !user.email_verified_at) await accounts.sendVerifyEmail(user)
      }
      res.render('message', { title: 'Đã gửi', text: 'Nếu email này đã đăng ký và chưa xác minh, một liên kết mới vừa được gửi tới hộp thư.' })
    })
  )

  // ---------- Sign in / out
  r.get('/dang-nhap', (req, res) => {
    if (req.user) return res.redirect(safeNext(req.query.next) || '/tai-khoan')
    res.render('login', { title: 'Đăng nhập', email: '', error: null, next: safeNext(req.query.next) || '' })
  })
  r.post(
    '/dang-nhap',
    wrap(async (req, res) => {
      const next = safeNext(req.body.next)
      const show = (error) => res.status(400).render('login', { title: 'Đăng nhập', email: req.body.email || '', error, next: next || '' })
      if (limited(req, 'login')) return show('Thử đăng nhập quá nhiều lần. Vui lòng đợi 15 phút.')
      try {
        const user = await accounts.checkPassword(req.body.email, req.body.password)
        await kit.signIn(res, user.id)
        res.redirect(next || (user.role === 'admin' ? '/admin' : '/tai-khoan'))
      } catch (e) {
        if (e instanceof AppError) return show(e.message)
        throw e
      }
    })
  )
  r.post(
    '/dang-xuat',
    wrap(async (req, res) => {
      await kit.signOut(req, res)
      res.redirect('/')
    })
  )

  // ---------- Password reset
  r.get('/quen-mat-khau', (req, res) => res.render('forgot', { title: 'Quên mật khẩu' }))
  r.post(
    '/quen-mat-khau',
    wrap(async (req, res) => {
      if (!limited(req, 'forgot')) await accounts.requestPasswordReset(req.body.email)
      res.render('message', { title: 'Kiểm tra hộp thư', text: 'Nếu email này đã đăng ký, chúng tôi vừa gửi liên kết đặt lại mật khẩu (hiệu lực 2 giờ).' })
    })
  )
  r.get('/dat-lai-mat-khau', (req, res) => res.render('reset', { title: 'Đặt mật khẩu mới', token: String(req.query.token || ''), error: null }))
  r.post(
    '/dat-lai-mat-khau',
    wrap(async (req, res) => {
      const token = String(req.body.token || '')
      const show = (error) => res.status(400).render('reset', { title: 'Đặt mật khẩu mới', token, error })
      if (req.body.password !== req.body.password2) return show('Hai lần nhập mật khẩu không khớp.')
      try {
        await accounts.resetPassword(token, req.body.password)
        kit.flash(res, 'ok', 'Đã đổi mật khẩu. Anh/chị đăng nhập lại bằng mật khẩu mới (kể cả trong app).')
        res.redirect('/dang-nhap')
      } catch (e) {
        if (e instanceof AppError) return show(e.message)
        throw e
      }
    })
  )

  // ---------- Account
  r.get(
    '/tai-khoan',
    kit.requireUser,
    wrap(async (req, res) => {
      const user = req.user
      const [payments] = await db.query('SELECT pa.*, p.name AS plan_name FROM payments pa JOIN plans p ON p.code = pa.plan_code WHERE pa.user_id = ? ORDER BY pa.id DESC LIMIT 20', [user.id])
      res.render('account', {
        title: 'Tài khoản',
        sub: await accounts.subscription(user),
        device: await devices.activeDevice(user.id),
        live: await devices.liveSession(user.id),
        unbindBlockedUntil: await devices.selfUnbindBlockedUntil(user.id),
        plans: (await accounts.listPlans()).filter((p) => !p.is_trial),
        payments,
        bankInfo: config.bankInfo,
        supportContact: config.supportContact,
        selfUnbindDays: config.rules.selfUnbindDays
      })
    })
  )
  r.post(
    '/tai-khoan/go-may',
    kit.requireUser,
    wrap(async (req, res) => {
      try {
        await devices.unbind(req.user.id, 'self')
        kit.flash(res, 'ok', 'Đã gỡ máy. Anh/chị có thể đăng nhập app trên máy mới.')
      } catch (e) {
        if (!(e instanceof AppError)) throw e
        kit.flash(res, 'error', e.message)
      }
      res.redirect('/tai-khoan#may')
    })
  )
  r.post(
    '/tai-khoan/thong-tin',
    kit.requireUser,
    wrap(async (req, res) => {
      const b = req.body
      await db.query('UPDATE users SET full_name = ?, company = ?, phone = ? WHERE id = ?', [
        String(b.full_name || '').slice(0, 120),
        String(b.company || '').slice(0, 160),
        String(b.phone || '').slice(0, 40),
        req.user.id
      ])
      kit.flash(res, 'ok', 'Đã lưu thông tin.')
      res.redirect('/tai-khoan#thong-tin')
    })
  )
  r.post(
    '/tai-khoan/doi-mat-khau',
    kit.requireUser,
    wrap(async (req, res) => {
      const b = req.body
      try {
        await accounts.checkPassword(req.user.email, b.current)
        if (b.password !== b.password2) throw new AppError('mismatch', 'Hai lần nhập mật khẩu mới không khớp.')
        await accounts.setPassword(req.user.id, b.password)
        await kit.signIn(res, req.user.id)
        kit.flash(res, 'ok', 'Đã đổi mật khẩu. App trên máy sẽ cần đăng nhập lại.')
      } catch (e) {
        if (!(e instanceof AppError)) throw e
        kit.flash(res, 'error', e.code === 'bad_login' ? 'Mật khẩu hiện tại không đúng.' : e.message)
      }
      res.redirect('/tai-khoan#mat-khau')
    })
  )

  r.get('/dieu-khoan', (req, res) => res.render('terms', { title: 'Điều khoản sử dụng' }))

  return r
}

module.exports = { createWebRouter }
