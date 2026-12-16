'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { startApp, browser, registerVerified } = require('./helpers')

test('website: register, verify, account page, password reset, CSRF', async (t) => {
  const app = await startApp()
  t.after(() => app.close())

  await t.test('home and register pages render', async () => {
    const b = browser(app.base)
    const home = await b.get('/')
    assert.equal(home.status, 200)
    assert.match(home.text, /Đăng ký dùng thử 14 ngày/)
    assert.equal((await b.get('/dang-ky')).status, 200)
  })

  await t.test('register needs matching passwords and terms', async () => {
    const b = browser(app.base)
    let r = await b.post('/dang-ky', { email: 'a@x.vn', password: 'matkhau123', password2: 'khac12345', agree: '1' })
    assert.equal(r.status, 400)
    assert.match(r.text, /không khớp/)
    r = await b.post('/dang-ky', { email: 'a@x.vn', password: 'matkhau123', password2: 'matkhau123' })
    assert.match(r.text, /điều khoản/)
    r = await b.post('/dang-ky', { email: 'a@x.vn', password: 'ngan', password2: 'ngan', agree: '1' })
    assert.match(r.text, /ít nhất 8/)
  })

  await t.test('POST without CSRF token is refused', async () => {
    const b = browser(app.base)
    const r = await b.post('/dang-ky', { email: 'c@x.vn', password: 'matkhau123', password2: 'matkhau123', agree: '1' }, { csrf: false })
    assert.equal(r.status, 403)
  })

  await t.test('cannot sign in before verifying; verifying starts the 14-day trial', async () => {
    const b = browser(app.base)
    await b.post('/dang-ky', { email: 'khach@x.vn', password: 'matkhau123', password2: 'matkhau123', agree: '1' })
    const login = await b.post('/dang-nhap', { email: 'khach@x.vn', password: 'matkhau123' })
    assert.equal(login.status, 400)
    assert.match(login.text, /chưa được xác minh/)
    const dup = await browser(app.base).post('/dang-ky', { email: 'KHACH@x.vn', password: 'matkhau123', password2: 'matkhau123', agree: '1' })
    assert.match(dup.text, /đã được đăng ký/)

    const link = /\/xac-minh\?token=\S+/.exec(app.mailer.sent.at(-1).text)[0]
    const v = await b.get(link)
    assert.equal(v.status, 302)
    assert.equal(v.location, '/tai-khoan')
    const acc = await b.get('/tai-khoan')
    assert.equal(acc.status, 200)
    assert.match(acc.text, /Dùng thử/)
    assert.match(acc.text, /còn 14 ngày/)
    assert.match(acc.text, /0 \/ 50 lượt/)
    // the link works once
    assert.equal((await browser(app.base).get(link)).status, 400)
  })

  await t.test('account page needs sign-in; open redirects are ignored', async () => {
    const b = browser(app.base)
    const r = await b.get('/tai-khoan')
    assert.equal(r.status, 302)
    assert.match(r.location, /^\/dang-nhap\?next=/)
    const l = await b.post('/dang-nhap', { email: 'khach@x.vn', password: 'matkhau123', next: '//evil.example' })
    assert.equal(l.location, '/tai-khoan')
  })

  await t.test('password reset by email', async () => {
    const b = browser(app.base)
    await b.post('/quen-mat-khau', { email: 'khach@x.vn' })
    const link = /\/dat-lai-mat-khau\?token=(\S+)/.exec(app.mailer.sent.at(-1).text)
    const r = await b.post('/dat-lai-mat-khau', { token: decodeURIComponent(link[1]), password: 'matkhaumoi1', password2: 'matkhaumoi1' })
    assert.equal(r.status, 302)
    assert.equal((await b.post('/dang-nhap', { email: 'khach@x.vn', password: 'matkhau123' })).status, 400)
    assert.equal((await b.post('/dang-nhap', { email: 'khach@x.vn', password: 'matkhaumoi1' })).status, 302)
    // unknown email gives the same answer
    const u = await b.post('/quen-mat-khau', { email: 'khongco@x.vn' })
    assert.equal(u.status, 200)
  })

  await t.test('non-admins do not see the admin screens', async () => {
    const b = await registerVerified(app, 'thuong@x.vn')
    assert.equal((await b.get('/admin')).status, 404)
  })
})
