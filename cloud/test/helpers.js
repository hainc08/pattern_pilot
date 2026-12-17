'use strict'
const mysql = require('mysql2/promise')
const { loadConfig } = require('../src/config')
const { createPool, migrate } = require('../src/db')
const { createApp } = require('../src/app')
const { createMailer } = require('../src/lib/mailer')

// Tests need a MySQL/MariaDB the test user may drop and create: TEST_DB_URL=mysql://user:pass@host:port/dbname
const DB_URL = process.env.TEST_DB_URL || 'mysql://pp:pp@127.0.0.1:3306/pp_test'

async function freshDb() {
  const url = new URL(DB_URL)
  const name = url.pathname.slice(1)
  const admin = await mysql.createConnection({ host: url.hostname, port: Number(url.port || 3306), user: url.username, password: url.password })
  await admin.query(`DROP DATABASE IF EXISTS \`${name}\``)
  await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4`)
  await admin.end()
  return { host: url.hostname, port: Number(url.port || 3306), user: url.username, password: url.password, database: name }
}

// fakeAi.respond(body) -> { status, json }
async function startApp({ overrides = {}, fakeAi } = {}) {
  const dbCfg = await freshDb()
  const config = loadConfig({
    appUrl: 'http://test.local',
    db: dbCfg,
    mail: { transport: 'silent' },
    adminEmails: ['admin@test.vn'],
    settingsMasterKey: 'test-master-secret-for-aes-256-gcm!',
    ai: { apiKey: 'server-key', model: 'test-model', retries: 2, retryBaseMs: 1 },
    ...overrides
  })
  const db = createPool(config.db)
  await migrate(db)
  const mailer = createMailer({ transport: 'silent' })
  const aiCalls = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    aiCalls.push({ url, headers: init.headers, body })
    const r = fakeAi ? await fakeAi.respond(body, aiCalls.length) : { status: 200, json: okCompletion() }
    return new Response(typeof r.json === 'string' ? r.json : JSON.stringify(r.json), { status: r.status })
  }
  const { app } = createApp({ config, db, mailer, fetchImpl, sleep: async () => {} })
  const server = await new Promise((res) => {
    const s = app.listen(0, () => res(s))
  })
  const base = `http://127.0.0.1:${server.address().port}`
  return {
    base,
    db,
    config,
    mailer,
    aiCalls,
    async close() {
      await new Promise((r) => server.close(r))
      await db.end()
    }
  }
}

function okCompletion(promptTokens = 100, completionTokens = 20) {
  return {
    id: 'cmpl-1',
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: 'Xin chào' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens }
  }
}

// Minimal browser: keeps cookies, reads the CSRF token from the cookie, does not follow redirects.
function browser(base) {
  const jar = new Map()
  function store(res) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';')
      const i = pair.indexOf('=')
      const k = pair.slice(0, i)
      const v = pair.slice(i + 1)
      if (/expires=Thu, 01 Jan 1970/i.test(c) || v === '') jar.delete(k)
      else jar.set(k, decodeURIComponent(v))
    }
  }
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ')
  return {
    jar,
    async get(path) {
      const res = await fetch(base + path, { headers: { cookie: cookieHeader() }, redirect: 'manual' })
      store(res)
      return { status: res.status, location: res.headers.get('location'), text: await res.text() }
    },
    async post(path, form = {}, { csrf = true } = {}) {
      if (csrf && !jar.get('pp_csrf')) await this.get('/')
      const body = new URLSearchParams({ ...(csrf ? { _csrf: jar.get('pp_csrf') } : {}), ...form })
      const res = await fetch(base + path, {
        method: 'POST',
        headers: { cookie: cookieHeader(), 'content-type': 'application/x-www-form-urlencoded' },
        body,
        redirect: 'manual'
      })
      store(res)
      return { status: res.status, location: res.headers.get('location'), text: await res.text() }
    }
  }
}

async function api(base, method, path, { body, token, machine, turn } = {}) {
  const headers = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  if (machine) headers['x-machine-id'] = machine
  if (turn) headers['x-turn-id'] = turn
  const res = await fetch(base + '/api/v1' + path, { method, headers, body: body ? JSON.stringify(body) : undefined })
  let json = null
  try {
    json = await res.json()
  } catch {}
  return { status: res.status, json }
}

// Registers through the website and clicks the verification link from the mail.
async function registerVerified(t, email, password = 'matkhau123') {
  const b = browser(t.base)
  const r = await b.post('/dang-ky', { email, password, password2: password, full_name: 'Khách', company: 'Xưởng A', agree: '1' })
  if (r.status !== 200) throw new Error(`register failed ${r.status}`)
  const mail = t.mailer.sent.filter((m) => m.to === email).pop()
  const link = /https?:\/\/\S+\/xac-minh\?token=\S+/.exec(mail.text)[0]
  const v = await b.get(new URL(link).pathname + new URL(link).search)
  if (v.status !== 302) throw new Error(`verify failed ${v.status}`)
  return b
}

module.exports = { startApp, browser, api, registerVerified, okCompletion }
