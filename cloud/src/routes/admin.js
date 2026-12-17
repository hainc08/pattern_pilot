'use strict'
const express = require('express')
const { AppError } = require('../services/accounts')
const u = require('../lib/util')

const FILTERS = {
  all: { label: 'Tất cả', where: '1=1' },
  active: { label: 'Đang dùng', where: `us.paid_until > NOW() AND us.status = 'active' AND p.is_trial = 0` },
  trial: { label: 'Dùng thử', where: 'us.paid_until > NOW() AND p.is_trial = 1' },
  expiring: { label: 'Sắp hết hạn (7 ngày)', where: 'us.paid_until > NOW() AND us.paid_until <= DATE_ADD(NOW(), INTERVAL 7 DAY)' },
  expired: { label: 'Đã hết hạn', where: 'us.email_verified_at IS NOT NULL AND (us.paid_until IS NULL OR us.paid_until <= NOW())' },
  unverified: { label: 'Chưa xác minh email', where: 'us.email_verified_at IS NULL' },
  locked: { label: 'Bị khóa', where: `us.status = 'locked'` }
}

function createAdminRouter({ config, accounts, devices, settings, ai: aiService, kit, db }) {
  const r = express.Router()
  r.use(kit.requireAdmin)
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
  const calcCost = (aiCfg, inTok, outTok) =>
    (Number(inTok) * aiCfg.priceInputPerMillionUsd + Number(outTok) * aiCfg.priceOutputPerMillionUsd) / 1e6
  r.use((req, res, next) => {
    res.locals.admin = true
    next()
  })

  r.get(
    '/',
    wrap(async (req, res) => {
      const monthStart = u.vnMonthStart()
      const [[counts]] = await db.query(
        `SELECT
           COUNT(*) AS total,
           SUM(us.paid_until > NOW() AND p.is_trial = 0 AND us.status = 'active') AS paying,
           SUM(us.paid_until > NOW() AND p.is_trial = 1) AS trial,
           SUM(us.paid_until > NOW() AND us.paid_until <= DATE_ADD(NOW(), INTERVAL 7 DAY)) AS expiring,
           SUM(us.created_at >= ?) AS new_this_month
         FROM users us JOIN plans p ON p.code = us.plan_code`,
        [monthStart]
      )
      const [[ai]] = await db.query(
        `SELECT COUNT(DISTINCT user_id, COALESCE(turn_id, CONCAT('#', id))) AS turns, COUNT(*) AS calls,
                COALESCE(SUM(prompt_tokens),0) AS pin, COALESCE(SUM(completion_tokens),0) AS pout, SUM(ok = 0) AS failed
           FROM ai_usage WHERE created_at >= ?`,
        [monthStart]
      )
      const [[money]] = await db.query('SELECT COALESCE(SUM(amount_vnd),0) AS total, COUNT(*) AS n FROM payments WHERE created_at >= ?', [monthStart])
      const [expiring] = await db.query(
        `SELECT us.id, us.email, us.company, us.paid_until, p.name AS plan_name FROM users us JOIN plans p ON p.code = us.plan_code
          WHERE us.paid_until > NOW() AND us.paid_until <= DATE_ADD(NOW(), INTERVAL 7 DAY) ORDER BY us.paid_until LIMIT 20`
      )
      const [recent] = await db.query(
        'SELECT id, email, company, created_at, email_verified_at FROM users ORDER BY id DESC LIMIT 8'
      )
      const effective = await settings.getEffective()
      res.render('admin/dashboard', {
        title: 'Tổng quan',
        counts,
        ai: { ...ai, costUsd: calcCost(effective.ai, ai.pin, ai.pout) },
        money,
        expiring,
        recent,
        aiModel: effective.ai.model,
        aiConfigured: !!effective.ai.apiKey,
        aiFallbackModel: effective.ai.fallback.configured ? effective.ai.fallback.model : null
      })
    })
  )

  r.get(
    '/khach-hang',
    wrap(async (req, res) => {
      const filter = FILTERS[req.query.loc] ? req.query.loc : 'all'
      const q = String(req.query.q || '').trim()
      const params = []
      let where = FILTERS[filter].where
      if (q) {
        where += ' AND (us.email LIKE ? OR us.full_name LIKE ? OR us.company LIKE ? OR us.phone LIKE ?)'
        const like = `%${q.replace(/[%_]/g, '\\$&')}%`
        params.push(like, like, like, like)
      }
      const [rows] = await db.query(
        `SELECT us.*, p.name AS plan_name, p.is_trial,
                (SELECT machine_name FROM devices d WHERE d.active_user_id = us.id) AS device_name
           FROM users us JOIN plans p ON p.code = us.plan_code
          WHERE ${where} ORDER BY us.id DESC LIMIT 500`,
        params
      )
      const effective = await settings.getEffective()
      res.render('admin/users', { title: 'Khách hàng', rows, filter, filters: FILTERS, q, defaultAiModel: effective.ai.model })
    })
  )

  // Accounts are handed out by the admin: customers do not need the public sign-up page.
  r.get(
    '/khach-hang/moi',
    wrap(async (req, res) => {
      const effective = await settings.getEffective()
      res.render('admin/new-user', {
        title: 'Tạo tài khoản',
        form: { months: '1' },
        error: null,
        plans: await accounts.listPlans({ includeInactive: true }),
        trialDays: config.rules.trialDays,
        effective
      })
    })
  )
  r.post(
    '/khach-hang/moi',
    wrap(async (req, res) => {
      const b = req.body
      const plans = await accounts.listPlans({ includeInactive: true })
      const effective = await settings.getEffective()
      const show = (error) => res.status(400).render('admin/new-user', { title: 'Tạo tài khoản', form: b, error, plans, trialDays: config.rules.trialDays, effective })
      const email = u.normalizeEmail(b.email)
      if (!u.isEmail(email)) return show('Email không hợp lệ.')
      if (await accounts.getUserByEmail(email)) return show('Email này đã có tài khoản.')
      const plan = plans.find((p) => p.code === b.plan_code)
      if (!plan) return show('Chọn gói.')
      const generated = !String(b.password || '').trim()
      const password = generated ? u.randomPassword() : String(b.password)
      const pwErr = u.passwordProblem(password)
      if (pwErr) return show(pwErr)
      let aiFields
      try {
        aiFields = settings.prepareUserAiFields(b)
      } catch (e) {
        if (e instanceof AppError) return show(e.message)
        throw e
      }
      const [ins] = await db.query(
        `INSERT INTO users (email, password_hash, full_name, company, phone, email_verified_at, plan_code, paid_until, trial_used, ai_base_url, ai_model, ai_api_key_enc)
         VALUES (?,?,?,?,?,?,?,?,1,?,?,?)`,
        [
          email,
          await u.hashPassword(password),
          String(b.full_name || '').slice(0, 120),
          String(b.company || '').slice(0, 160),
          String(b.phone || '').slice(0, 40),
          new Date(),
          'trial',
          u.addDays(new Date(), config.rules.trialDays),
          aiFields.baseUrl,
          aiFields.model,
          aiFields.encKey
        ]
      )
      if (!plan.is_trial) {
        try {
          await accounts.extend(ins.insertId, {
            planCode: plan.code,
            months: b.months,
            days: b.days,
            amountVnd: String(b.amount_vnd || '0').replace(/[^\d]/g, ''),
            note: b.note,
            createdBy: req.user.id
          })
        } catch (e) {
          await db.query('DELETE FROM users WHERE id = ?', [ins.insertId])
          if (e instanceof AppError) return show(e.message)
          throw e
        }
      }
      const user = await accounts.getUser(ins.insertId)
      res.render('admin/credentials', { title: 'Đã tạo tài khoản', user, password, sub: await accounts.subscription(user), reset: false })
    })
  )

  async function loadUser(req, res, next) {
    const user = await accounts.getUser(Number(req.params.id))
    if (!user) return res.status(404).render('message', { title: 'Không tìm thấy khách hàng', text: '' })
    req.target = user
    next()
  }

  async function renderUserPage(res, user, { aiForm = null, aiTestResult = null } = {}) {
    const [payments] = await db.query(
      'SELECT pa.*, p.name AS plan_name, a.email AS by_email FROM payments pa JOIN plans p ON p.code = pa.plan_code LEFT JOIN users a ON a.id = pa.created_by WHERE pa.user_id = ? ORDER BY pa.id DESC',
      [user.id]
    )
    const [deviceHistory] = await db.query('SELECT * FROM devices WHERE user_id = ? ORDER BY id DESC LIMIT 20', [user.id])
    const [usage] = await db.query(
      `SELECT DATE(DATE_ADD(created_at, INTERVAL 7 HOUR)) AS day,
              COUNT(DISTINCT COALESCE(turn_id, CONCAT('#', id))) AS turns,
              SUM(prompt_tokens) AS pin, SUM(completion_tokens) AS pout, SUM(ok = 0) AS failed
         FROM ai_usage WHERE user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        GROUP BY day ORDER BY day DESC`,
      [user.id]
    )
    const effective = await settings.getEffective()
    const userAi = await settings.resolveUserAi(user)
    res.render('admin/user', {
      title: user.email,
      user,
      sub: await accounts.subscription(user),
      device: await devices.activeDevice(user.id),
      live: await devices.liveSession(user.id),
      deviceHistory,
      payments,
      usage: usage.map((d) => ({ ...d, costUsd: calcCost(effective.ai, d.pin, d.pout) })),
      plans: (await accounts.listPlans({ includeInactive: true })).filter((p) => !p.is_trial),
      userAi,
      aiForm: aiForm || { ai_base_url: userAi.rawBaseUrl, ai_model: userAi.rawModel },
      aiTestResult
    })
  }

  r.get(
    '/khach-hang/:id',
    wrap(loadUser),
    wrap(async (req, res) => renderUserPage(res, req.target))
  )

  r.post(
    '/khach-hang/:id/ai',
    ...action(async (req, user) => {
      await settings.saveUserAi(user.id, req.body || {})
      return req.body?.reset_user_ai ? 'Đã chuyển tài khoản về dùng AI mặc định hệ thống.' : 'Đã lưu cấu hình AI cho tài khoản.'
    })
  )

  r.post(
    '/khach-hang/:id/ai-test',
    wrap(loadUser),
    wrap(async (req, res) => {
      const b = req.body || {}
      const aiTestResult = await aiService.testConnection({
        target: 'user',
        user: req.target,
        baseUrl: b.ai_base_url,
        model: b.ai_model,
        apiKey: b.ai_api_key
      })
      return renderUserPage(res, req.target, {
        aiForm: { ai_base_url: String(b.ai_base_url ?? ''), ai_model: String(b.ai_model ?? '') },
        aiTestResult
      })
    })
  )

  // Every action on a customer goes back to their page with a message.
  function action(fn) {
    return [
      wrap(loadUser),
      wrap(async (req, res) => {
        try {
          const msg = await fn(req, req.target)
          kit.flash(res, 'ok', msg)
        } catch (e) {
          if (!(e instanceof AppError)) throw e
          kit.flash(res, 'error', e.message)
        }
        res.redirect(`/admin/khach-hang/${req.target.id}`)
      })
    ]
  }

  r.post(
    '/khach-hang/:id/gia-han',
    ...action(async (req, user) => {
      const b = req.body
      const until = await accounts.extend(user.id, {
        planCode: b.plan_code,
        months: b.months,
        days: b.days,
        amountVnd: String(b.amount_vnd || '0').replace(/[^\d]/g, ''),
        note: b.note,
        createdBy: req.user.id
      })
      return `Đã gia hạn tới ${u.fmtDate(until)}.`
    })
  )
  r.post(
    '/khach-hang/:id/tang-luot',
    ...action(async (req, user) => {
      const n = Number.parseInt(req.body.amount, 10)
      if (!Number.isFinite(n) || n === 0 || Math.abs(n) > 100000) throw new AppError('bad_amount', 'Số lượt không hợp lệ.')
      const month = u.vnMonthKey()
      const current = user.bonus_month === month ? user.bonus_quota : 0
      await db.query('UPDATE users SET bonus_quota = ?, bonus_month = ? WHERE id = ?', [Math.max(0, current + n), month, user.id])
      return `Lượt tặng thêm tháng này: ${Math.max(0, current + n)}.`
    })
  )
  r.post(
    '/khach-hang/:id/go-may',
    ...action(async (req, user) => {
      await devices.unbind(user.id, 'admin')
      return 'Đã gỡ máy. Khách có thể đăng nhập trên máy mới.'
    })
  )
  r.post(
    '/khach-hang/:id/dang-xuat-app',
    ...action(async (req, user) => {
      await devices.revokeAll(user.id, 'admin')
      return 'Đã đăng xuất app của khách trên mọi máy.'
    })
  )
  r.post(
    '/khach-hang/:id/khoa',
    ...action(async (req, user) => {
      if (user.id === req.user.id) throw new AppError('self', 'Không tự khóa tài khoản của mình được.')
      await db.query("UPDATE users SET status = 'locked' WHERE id = ?", [user.id])
      await devices.revokeAll(user.id, 'locked')
      await db.query('DELETE FROM web_sessions WHERE user_id = ?', [user.id])
      return 'Đã khóa tài khoản.'
    })
  )
  r.post(
    '/khach-hang/:id/mo-khoa',
    ...action(async (req, user) => {
      await db.query("UPDATE users SET status = 'active' WHERE id = ?", [user.id])
      return 'Đã mở khóa tài khoản.'
    })
  )
  r.post(
    '/khach-hang/:id/xac-minh',
    ...action(async (req, user) => {
      if (user.email_verified_at) return 'Email đã được xác minh từ trước.'
      await db.query('UPDATE users SET email_verified_at = ? WHERE id = ?', [new Date(), user.id])
      if (!user.trial_used) {
        await db.query("UPDATE users SET plan_code = 'trial', paid_until = ?, trial_used = 1 WHERE id = ?", [
          u.addDays(new Date(), config.rules.trialDays),
          user.id
        ])
      }
      return 'Đã xác minh email cho khách.'
    })
  )
  r.post(
    '/khach-hang/:id/ghi-chu',
    ...action(async (req, user) => {
      await db.query('UPDATE users SET admin_note = ?, full_name = ?, company = ?, phone = ? WHERE id = ?', [
        String(req.body.admin_note || '').slice(0, 5000),
        String(req.body.full_name || '').slice(0, 120),
        String(req.body.company || '').slice(0, 160),
        String(req.body.phone || '').slice(0, 40),
        user.id
      ])
      return 'Đã lưu.'
    })
  )
  r.post(
    '/khach-hang/:id/dat-mat-khau',
    wrap(loadUser),
    wrap(async (req, res) => {
      const user = req.target
      const generated = !String(req.body.password || '').trim()
      const password = generated ? u.randomPassword() : String(req.body.password)
      const pwErr = u.passwordProblem(password)
      if (pwErr) {
        kit.flash(res, 'error', pwErr)
        return res.redirect(`/admin/khach-hang/${user.id}`)
      }
      await accounts.setPassword(user.id, password)
      res.render('admin/credentials', { title: 'Đã đặt mật khẩu mới', user, password, sub: await accounts.subscription(user), reset: true })
    })
  )
  r.post(
    '/khach-hang/:id/quyen',
    ...action(async (req, user) => {
      const role = req.body.role === 'admin' ? 'admin' : 'user'
      if (user.id === req.user.id && role !== 'admin') throw new AppError('self', 'Không tự bỏ quyền quản trị của mình được.')
      await db.query('UPDATE users SET role = ? WHERE id = ?', [role, user.id])
      return role === 'admin' ? 'Đã cấp quyền quản trị.' : 'Đã bỏ quyền quản trị.'
    })
  )

  r.get(
    '/thanh-toan',
    wrap(async (req, res) => {
      const [rows] = await db.query(
        `SELECT pa.*, us.email, us.company, p.name AS plan_name, a.email AS by_email
           FROM payments pa JOIN users us ON us.id = pa.user_id JOIN plans p ON p.code = pa.plan_code
           LEFT JOIN users a ON a.id = pa.created_by
          ORDER BY pa.id DESC LIMIT 300`
      )
      const [months] = await db.query(
        `SELECT DATE_FORMAT(DATE_ADD(created_at, INTERVAL 7 HOUR), '%Y-%m') AS m, SUM(amount_vnd) AS total, COUNT(*) AS n
           FROM payments GROUP BY m ORDER BY m DESC LIMIT 12`
      )
      res.render('admin/payments', { title: 'Thanh toán', rows, months })
    })
  )

  r.get(
    '/goi',
    wrap(async (req, res) => {
      res.render('admin/plans', { title: 'Gói dịch vụ', plans: await accounts.listPlans({ includeInactive: true }) })
    })
  )
  r.post(
    '/goi/:code',
    wrap(async (req, res) => {
      const plan = await accounts.getPlan(req.params.code)
      if (!plan) return res.redirect('/admin/goi')
      const b = req.body
      const quota = Number.parseInt(b.monthly_quota, 10)
      const price = Number.parseInt(String(b.price_vnd || '0').replace(/[^\d]/g, ''), 10) || 0
      if (!String(b.name || '').trim() || !Number.isFinite(quota) || quota < 0) {
        kit.flash(res, 'error', 'Tên gói và số lượt phải hợp lệ.')
        return res.redirect('/admin/goi')
      }
      await db.query('UPDATE plans SET name = ?, monthly_quota = ?, price_vnd = ?, active = ? WHERE code = ?', [
        String(b.name).trim().slice(0, 100),
        quota,
        price,
        plan.is_trial ? 1 : b.active ? 1 : 0,
        plan.code
      ])
      kit.flash(res, 'ok', `Đã lưu gói ${String(b.name).trim()}.`)
      res.redirect('/admin/goi')
    })
  )
  r.post(
    '/goi',
    wrap(async (req, res) => {
      const code = String(req.body.code || '').trim().toLowerCase()
      if (!/^[a-z0-9_-]{2,32}$/.test(code) || (await accounts.getPlan(code))) {
        kit.flash(res, 'error', 'Mã gói chỉ gồm chữ thường, số, gạch ngang, 2–32 ký tự, và chưa được dùng.')
        return res.redirect('/admin/goi')
      }
      await db.query('INSERT INTO plans (code, name, monthly_quota, price_vnd, sort_order) VALUES (?,?,?,?,?)', [
        code,
        String(req.body.name || code).slice(0, 100),
        Number.parseInt(req.body.monthly_quota, 10) || 0,
        Number.parseInt(String(req.body.price_vnd || '0').replace(/[^\d]/g, ''), 10) || 0,
        99
      ])
      kit.flash(res, 'ok', 'Đã thêm gói.')
      res.redirect('/admin/goi')
    })
  )

  r.get(
    '/su-dung',
    wrap(async (req, res) => {
      const monthStart = u.vnMonthStart()
      const [days] = await db.query(
        `SELECT DATE(DATE_ADD(created_at, INTERVAL 7 HOUR)) AS day,
                COUNT(DISTINCT user_id, COALESCE(turn_id, CONCAT('#', id))) AS turns, COUNT(*) AS calls,
                SUM(prompt_tokens) AS pin, SUM(completion_tokens) AS pout, SUM(ok = 0) AS failed
           FROM ai_usage WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) GROUP BY day ORDER BY day DESC`
      )
      const [top] = await db.query(
        `SELECT us.id, MAX(us.email) AS email, MAX(us.company) AS company, MAX(p.name) AS plan_name,
                COUNT(DISTINCT COALESCE(a.turn_id, CONCAT('#', a.id))) AS turns,
                SUM(a.prompt_tokens) AS pin, SUM(a.completion_tokens) AS pout
           FROM ai_usage a JOIN users us ON us.id = a.user_id JOIN plans p ON p.code = us.plan_code
          WHERE a.created_at >= ? AND a.ok = 1 GROUP BY us.id ORDER BY SUM(a.prompt_tokens) + SUM(a.completion_tokens) DESC LIMIT 50`,
        [monthStart]
      )
      const effective = await settings.getEffective()
      res.render('admin/usage', {
        title: 'Mức dùng AI',
        days: days.map((d) => ({ ...d, costUsd: calcCost(effective.ai, d.pin, d.pout) })),
        top: top.map((t) => ({ ...t, costUsd: calcCost(effective.ai, t.pin, t.pout) })),
        priced: effective.ai.priceInputPerMillionUsd > 0 || effective.ai.priceOutputPerMillionUsd > 0
      })
    })
  )

  function settingsFormFrom(effective, body) {
    if (body) {
      return {
        ai_base_url: String(body.ai_base_url ?? ''),
        ai_model: String(body.ai_model ?? ''),
        ai_price_in: String(body.ai_price_in ?? '0'),
        ai_price_out: String(body.ai_price_out ?? '0'),
        ai_fallback_base_url: String(body.ai_fallback_base_url ?? ''),
        ai_fallback_model: String(body.ai_fallback_model ?? ''),
        bank_info: String(body.bank_info ?? ''),
        support_contact: String(body.support_contact ?? '')
      }
    }
    return {
      ai_base_url: effective.ai.baseUrl,
      ai_model: effective.ai.model,
      ai_price_in: String(effective.ai.priceInputPerMillionUsd),
      ai_price_out: String(effective.ai.priceOutputPerMillionUsd),
      ai_fallback_base_url: effective.ai.fallback.rawBaseUrl,
      ai_fallback_model: effective.ai.fallback.model,
      bank_info: effective.bankInfo,
      support_contact: effective.supportContact
    }
  }

  r.get(
    '/cai-dat',
    wrap(async (req, res) => {
      const effective = await settings.getEffective()
      res.render('admin/settings', {
        title: 'Cài đặt',
        effective,
        form: settingsFormFrom(effective),
        error: null,
        testResult: null
      })
    })
  )

  r.post(
    '/cai-dat',
    wrap(async (req, res) => {
      try {
        await settings.save(req.body, req.user.id)
        kit.flash(res, 'ok', 'Đã lưu cài đặt AI và hệ thống.')
        return res.redirect('/admin/cai-dat')
      } catch (e) {
        if (!(e instanceof AppError)) throw e
        const effective = await settings.getEffective()
        return res.status(400).render('admin/settings', {
          title: 'Cài đặt',
          effective,
          form: settingsFormFrom(effective, req.body),
          error: e.message,
          testResult: null
        })
      }
    })
  )

  async function handleTest(target, req, res) {
    const b = req.body || {}
    const effective = await settings.getEffective()
    const testResult = await aiService.testConnection({
      target,
      baseUrl: target === 'fallback' ? b.ai_fallback_base_url || b.ai_base_url : b.ai_base_url,
      model: target === 'fallback' ? b.ai_fallback_model : b.ai_model,
      apiKey: target === 'fallback' ? b.ai_fallback_api_key : b.ai_api_key
    })
    return res.render('admin/settings', {
      title: 'Cài đặt',
      effective,
      form: settingsFormFrom(effective, b),
      error: null,
      testResult
    })
  }

  r.post('/cai-dat/test-primary', wrap((req, res) => handleTest('primary', req, res)))
  r.post('/cai-dat/test-fallback', wrap((req, res) => handleTest('fallback', req, res)))

  return r
}

module.exports = { createAdminRouter }
