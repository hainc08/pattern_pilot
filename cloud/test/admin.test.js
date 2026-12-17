'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { startApp, api, registerVerified } = require('./helpers')

test('admin screens: extend, bonus, unbind, lock, plans, pages render', async (t) => {
  const app = await startApp()
  t.after(() => app.close())
  const admin = await registerVerified(app, 'admin@test.vn') // listed in ADMIN_EMAILS
  await registerVerified(app, 'khach@x.vn')
  const [[k]] = await app.db.query("SELECT id FROM users WHERE email = 'khach@x.vn'")
  const M = 'machine-guid-9999-zzzz'
  const appLogin = () => api(app.base, 'POST', '/auth/login', { body: { email: 'khach@x.vn', password: 'matkhau123', machine_id: M, machine_name: 'PC-XUONG' } })

  await t.test('every admin page renders', async () => {
    for (const p of ['/admin', '/admin/khach-hang', '/admin/khach-hang?loc=trial&q=khach', `/admin/khach-hang/${k.id}`, '/admin/thanh-toan', '/admin/goi', '/admin/su-dung', '/admin/cai-dat']) {
      const r = await admin.get(p)
      assert.equal(r.status, 200, `${p}: ${r.text.slice(0, 300)}`)
    }
    const list = await admin.get('/admin/khach-hang?loc=trial')
    assert.match(list.text, /khach@x\.vn/)
  })

  await t.test('extending from trial starts the paid time today; a second extension adds on', async () => {
    let r = await admin.post(`/admin/khach-hang/${k.id}/gia-han`, { plan_code: 'basic', months: '1', days: '0', amount_vnd: '500.000', note: 'CK VCB' })
    assert.equal(r.status, 302)
    let [[u]] = await app.db.query('SELECT plan_code, paid_until FROM users WHERE id = ?', [k.id])
    assert.equal(u.plan_code, 'basic')
    const days1 = (new Date(u.paid_until) - Date.now()) / 86400000
    assert.ok(days1 > 29.9 && days1 <= 30, String(days1))
    await admin.post(`/admin/khach-hang/${k.id}/gia-han`, { plan_code: 'basic', months: '3', days: '5' })
    ;[[u]] = await app.db.query('SELECT paid_until FROM users WHERE id = ?', [k.id])
    const days2 = (new Date(u.paid_until) - Date.now()) / 86400000
    assert.ok(days2 > 124.9 && days2 <= 125, String(days2))
    const [pays] = await app.db.query('SELECT amount_vnd FROM payments WHERE user_id = ? ORDER BY id', [k.id])
    assert.deepEqual(pays.map((p) => p.amount_vnd), [500000, 0])
    const page = await admin.get('/admin/thanh-toan')
    assert.match(page.text, /500\.000 đ/)
  })

  await t.test('bonus quota adds to this month', async () => {
    await admin.post(`/admin/khach-hang/${k.id}/tang-luot`, { amount: '100' })
    const login = await appLogin()
    assert.equal(login.json.subscription.quota, 600)
  })

  await t.test('admin unbind lets the customer move machines without the 30-day limit', async () => {
    await admin.post(`/admin/khach-hang/${k.id}/go-may`)
    const r = await api(app.base, 'POST', '/auth/login', { body: { email: 'khach@x.vn', password: 'matkhau123', machine_id: 'another-machine-0001' } })
    assert.equal(r.status, 200, JSON.stringify(r.json))
  })

  await t.test('locking signs the customer out everywhere and blocks sign-in', async () => {
    const before = await api(app.base, 'POST', '/auth/login', { body: { email: 'khach@x.vn', password: 'matkhau123', machine_id: 'another-machine-0001' } })
    await admin.post(`/admin/khach-hang/${k.id}/khoa`)
    const me = await api(app.base, 'GET', '/me', { token: before.json.access_token, machine: 'another-machine-0001' })
    assert.equal(me.status, 401)
    const again = await api(app.base, 'POST', '/auth/login', { body: { email: 'khach@x.vn', password: 'matkhau123', machine_id: 'another-machine-0001' } })
    assert.equal(again.status, 403)
    assert.equal(again.json.error.code, 'locked')
    await admin.post(`/admin/khach-hang/${k.id}/mo-khoa`)
  })

  await t.test('plans can be renamed and priced; prices show on the customer page', async () => {
    const r = await admin.post('/admin/goi/basic', { name: 'Cơ bản', monthly_quota: '600', price_vnd: '450.000', active: '1' })
    assert.equal(r.status, 302)
    const [[p]] = await app.db.query("SELECT * FROM plans WHERE code = 'basic'")
    assert.equal(p.price_vnd, 450000)
    assert.equal(p.monthly_quota, 600)
    await admin.post('/admin/goi', { code: 'team', name: 'Nhóm', monthly_quota: '5000', price_vnd: '1500000' })
    const [[t2]] = await app.db.query("SELECT * FROM plans WHERE code = 'team'")
    assert.equal(t2.name, 'Nhóm')
  })

  await t.test('admin actions are POST-only with CSRF', async () => {
    const r = await admin.post(`/admin/khach-hang/${k.id}/khoa`, {}, { csrf: false })
    assert.equal(r.status, 403)
  })

  await t.test('admin creates a ready-to-use account and can set a new password', async () => {
    assert.equal((await admin.get('/admin/khach-hang/moi')).status, 200)
    const r = await admin.post('/admin/khach-hang/moi', { email: 'Xuong2@x.vn', full_name: 'Chủ xưởng', company: 'Xưởng 2', plan_code: 'basic', months: '3', amount_vnd: '1.350.000', note: 'CK' })
    assert.equal(r.status, 200, r.text.slice(0, 300))
    const pw = /Mật khẩu: (\S+)/.exec(r.text)[1]
    assert.equal(pw.length, 10)
    const login = await api(app.base, 'POST', '/auth/login', { body: { email: 'xuong2@x.vn', password: pw, machine_id: 'machine-new-0002' } })
    assert.equal(login.status, 200, JSON.stringify(login.json))
    assert.equal(login.json.subscription.plan.name, 'Cơ bản')
    assert.ok(login.json.subscription.daysLeft >= 89 && login.json.subscription.daysLeft <= 90)
    const dup = await admin.post('/admin/khach-hang/moi', { email: 'xuong2@x.vn', plan_code: 'basic', months: '1' })
    assert.equal(dup.status, 400)
    assert.match(dup.text, /đã có tài khoản/)
    const [[x]] = await app.db.query("SELECT id FROM users WHERE email = 'xuong2@x.vn'")
    const reset = await admin.post(`/admin/khach-hang/${x.id}/dat-mat-khau`, { password: 'moi12345678' })
    assert.equal(reset.status, 200)
    const me = await api(app.base, 'GET', '/me', { token: login.json.access_token, machine: 'machine-new-0002' })
    assert.equal(me.status, 401)
    const again = await api(app.base, 'POST', '/auth/login', { body: { email: 'xuong2@x.vn', password: 'moi12345678', machine_id: 'machine-new-0002' } })
    assert.equal(again.status, 200)
  })

  await t.test('admin settings updates AI model, encrypted key, bank info and tests connection', async () => {
    const save = await admin.post('/admin/cai-dat', {
      ai_base_url: 'https://api.openai.com/v1',
      ai_model: 'gpt-custom-1',
      ai_api_key: 'sk-live-secret-9999',
      ai_price_in: '0.5',
      ai_price_out: '1.5',
      ai_fallback_base_url: 'https://generativelanguage.googleapis.com/v1beta/openai',
      ai_fallback_model: 'gemini-backup',
      ai_fallback_api_key: 'AIzaBackupKey8888',
      bank_info: 'VCB 0123456789',
      support_contact: 'Zalo 0900111222'
    })
    assert.equal(save.status, 302)
    const [[row]] = await app.db.query("SELECT v, encrypted FROM app_settings WHERE k = 'ai_api_key'")
    assert.equal(row.encrypted, 1)
    assert.ok(!row.v.includes('sk-live-secret-9999'))
    const page = await admin.get('/admin/cai-dat')
    assert.equal(page.status, 200)
    assert.match(page.text, /gpt-custom-1/)
    assert.match(page.text, /sk-l…9999/)
    assert.doesNotMatch(page.text, /sk-live-secret-9999/)
    const testRes = await admin.post('/admin/cai-dat/test-primary', { ai_base_url: 'https://api.openai.com/v1', ai_model: 'gpt-custom-1' })
    assert.equal(testRes.status, 200)
    assert.match(testRes.text, /Thành công/)

    // Per-account AI assignment and test
    const uAi = await admin.post(`/admin/khach-hang/${k.id}/ai`, {
      ai_base_url: 'https://api.openai.com/v1',
      ai_model: 'gpt-vip-account',
      ai_api_key: 'sk-account-only-7777'
    })
    assert.equal(uAi.status, 302)
    const [[uRow]] = await app.db.query('SELECT ai_base_url, ai_model, ai_api_key_enc FROM users WHERE id = ?', [k.id])
    assert.equal(uRow.ai_model, 'gpt-vip-account')
    assert.ok(uRow.ai_api_key_enc && !uRow.ai_api_key_enc.includes('sk-account-only-7777'))
    const uPage = await admin.get(`/admin/khach-hang/${k.id}`)
    assert.match(uPage.text, /gpt-vip-account/)
    assert.match(uPage.text, /sk-a…7777/)
    assert.doesNotMatch(uPage.text, /sk-account-only-7777/)
  })
})
