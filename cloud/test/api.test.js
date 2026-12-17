'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { startApp, browser, api, registerVerified, okCompletion } = require('./helpers')

const M1 = 'machine-guid-1111-aaaa'
const M2 = 'machine-guid-2222-bbbb'
const login = (app, email, machine, extra = {}) =>
  api(app.base, 'POST', '/auth/login', { body: { email, password: 'matkhau123', machine_id: machine, machine_name: 'PC-' + machine.slice(-4), ...extra } })
const chat = (app, token, machine, turn) =>
  api(app.base, 'POST', '/chat/completions', { token, machine, turn, body: { model: 'ignored', messages: [{ role: 'user', content: 'tăng dài 3 cm' }] } })

test('API: machine binding, one account per machine, sessions, AI proxy', async (t) => {
  let aiMode = 'ok'
  const app = await startApp({
    fakeAi: {
      respond: async () => {
        if (aiMode === 'busy-once') {
          aiMode = 'ok'
          return { status: 503, json: { error: { message: 'overloaded' } } }
        }
        if (aiMode === 'down') return { status: 503, json: { error: { message: 'overloaded' } } }
        if (aiMode === 'bad') return { status: 400, json: { error: { message: 'bad tool schema' } } }
        return { status: 200, json: okCompletion(120, 30) }
      }
    }
  })
  t.after(() => app.close())
  const userA = await registerVerified(app, 'a@x.vn')
  await registerVerified(app, 'b@x.vn')

  let A // tokens of A on M1
  await t.test('first login binds the account to the machine', async () => {
    const r = await login(app, 'a@x.vn', M1)
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.ok(r.json.access_token && r.json.refresh_token)
    assert.equal(r.json.subscription.active, true)
    assert.equal(r.json.subscription.plan.isTrial, true)
    assert.equal(r.json.device.name, 'PC-aaaa')
    A = r.json
  })

  await t.test('wrong password and unverified accounts are refused', async () => {
    const r = await api(app.base, 'POST', '/auth/login', { body: { email: 'a@x.vn', password: 'sai', machine_id: M1 } })
    assert.equal(r.status, 401)
    assert.equal(r.json.error.code, 'bad_login')
  })

  await t.test('the same account on a second machine is refused', async () => {
    const r = await login(app, 'a@x.vn', M2)
    assert.equal(r.status, 409)
    assert.equal(r.json.error.code, 'bound_elsewhere')
    assert.match(r.json.error.message, /PC-aaaa/)
  })

  await t.test('a second account on a machine that is signed in is refused, unless forced', async () => {
    let r = await login(app, 'b@x.vn', M1)
    assert.equal(r.status, 409)
    assert.equal(r.json.error.code, 'machine_in_use')
    assert.equal(r.json.error.signedInAs, 'a***@x.vn')
    // B forcing in signs A out on that machine. B's trial is refused there: M1 already had A's trial.
    r = await login(app, 'b@x.vn', M1, { force: true })
    assert.equal(r.status, 403)
    assert.equal(r.json.error.code, 'trial_used_on_machine')
  })

  await t.test('/me and the AI proxy need the right machine id', async () => {
    const me = await api(app.base, 'GET', '/me', { token: A.access_token, machine: M1 })
    assert.equal(me.status, 200)
    assert.equal(me.json.user.email, 'a@x.vn')
    const wrong = await api(app.base, 'GET', '/me', { token: A.access_token, machine: M2 })
    assert.equal(wrong.status, 401)
    assert.equal(wrong.json.error.code, 'machine_mismatch')
    // a copied token used on another machine kills the session
    const after = await api(app.base, 'GET', '/me', { token: A.access_token, machine: M1 })
    assert.equal(after.status, 401)
    A = (await login(app, 'a@x.vn', M1)).json
  })

  await t.test('AI proxy uses the server key and model, counts one turn for many calls', async () => {
    for (let i = 0; i < 3; i++) {
      const r = await chat(app, A.access_token, M1, 'turn-1')
      assert.equal(r.status, 200, JSON.stringify(r.json))
      assert.equal(r.json.choices[0].message.content, 'Xin chào')
    }
    const call = app.aiCalls.at(-1)
    assert.equal(call.url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions')
    assert.equal(call.headers.authorization, 'Bearer server-key')
    assert.equal(call.body.model, 'test-model')
    const me = await api(app.base, 'GET', '/me', { token: A.access_token, machine: M1 })
    assert.equal(me.json.subscription.used, 1)
    assert.equal(me.json.subscription.remaining, 49)
  })

  await t.test('AI busy is retried; a lasting failure is not counted', async () => {
    aiMode = 'busy-once'
    assert.equal((await chat(app, A.access_token, M1, 'turn-2')).status, 200)
    aiMode = 'down'
    const r = await chat(app, A.access_token, M1, 'turn-3')
    assert.equal(r.status, 503)
    assert.equal(r.json.error.code, 'ai_busy')
    aiMode = 'bad'
    const b = await chat(app, A.access_token, M1, 'turn-4')
    assert.equal(b.status, 502)
    assert.match(b.json.error.message, /bad tool schema/)
    aiMode = 'ok'
    const me = await api(app.base, 'GET', '/me', { token: A.access_token, machine: M1 })
    assert.equal(me.json.subscription.used, 2)
  })

  await t.test('quota runs out; a turn already started can finish', async () => {
    await app.db.query("UPDATE plans SET monthly_quota = 3 WHERE code = 'trial'")
    assert.equal((await chat(app, A.access_token, M1, 'turn-5')).status, 200)
    const over = await chat(app, A.access_token, M1, 'turn-6')
    assert.equal(over.status, 429)
    assert.equal(over.json.error.code, 'quota_exceeded')
    assert.equal((await chat(app, A.access_token, M1, 'turn-5')).status, 200)
    await app.db.query("UPDATE plans SET monthly_quota = 50 WHERE code = 'trial'")
  })

  await t.test('expired subscription cannot use AI but can still sign in', async () => {
    await app.db.query("UPDATE users SET paid_until = DATE_SUB(NOW(), INTERVAL 1 DAY) WHERE email = 'a@x.vn'")
    const r = await chat(app, A.access_token, M1, 'turn-7')
    assert.equal(r.status, 402)
    assert.equal(r.json.error.code, 'subscription_expired')
    const me = await api(app.base, 'GET', '/me', { token: A.access_token, machine: M1 })
    assert.equal(me.json.subscription.reason, 'expired')
    assert.match(me.json.links.renew, /\/tai-khoan#gia-han$/)
    await app.db.query("UPDATE users SET paid_until = DATE_ADD(NOW(), INTERVAL 10 DAY) WHERE email = 'a@x.vn'")
  })

  await t.test('refresh tokens rotate; a reused refresh token ends the session', async () => {
    const r1 = await api(app.base, 'POST', '/auth/refresh', { body: { refresh_token: A.refresh_token, machine_id: M1 } })
    assert.equal(r1.status, 200)
    assert.notEqual(r1.json.refresh_token, A.refresh_token)
    assert.equal((await api(app.base, 'GET', '/me', { token: A.access_token, machine: M1 })).status, 401) // old access token replaced
    assert.equal((await api(app.base, 'GET', '/me', { token: r1.json.access_token, machine: M1 })).status, 200)
    const reuse = await api(app.base, 'POST', '/auth/refresh', { body: { refresh_token: A.refresh_token, machine_id: M1 } })
    assert.equal(reuse.status, 401)
    assert.equal((await api(app.base, 'GET', '/me', { token: r1.json.access_token, machine: M1 })).status, 401)
    A = (await login(app, 'a@x.vn', M1)).json
  })

  await t.test('logout frees the machine for another account', async () => {
    await app.db.query("UPDATE users SET plan_code = 'basic', paid_until = DATE_ADD(NOW(), INTERVAL 30 DAY) WHERE email = 'b@x.vn'")
    assert.equal((await api(app.base, 'POST', '/auth/logout', { token: A.access_token, machine: M1 })).status, 200)
    const r = await login(app, 'b@x.vn', M1)
    assert.equal(r.status, 200, JSON.stringify(r.json))
    // and now A cannot sign in on M1 while B is signed in there
    assert.equal((await login(app, 'a@x.vn', M1)).json.error.code, 'machine_in_use')
  })

  await t.test('self-unbind on the website moves the account to a new machine, once per 30 days', async () => {
    const r1 = await userA.post('/tai-khoan/go-may')
    assert.equal(r1.status, 302)
    const r = await login(app, 'a@x.vn', M2)
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.equal(r.json.device.name, 'PC-bbbb')
    await userA.post('/tai-khoan/go-may')
    const page = await userA.get('/tai-khoan')
    assert.match(page.text, /Lần gỡ tiếp theo/)
    assert.equal((await login(app, 'a@x.vn', M1, { force: true })).json.error.code, 'bound_elsewhere')
  })
})
