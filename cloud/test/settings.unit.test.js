'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { encryptSecret, decryptSecret, maskSecret } = require('../src/lib/crypto')
const { createSettings } = require('../src/services/settings')
const { createAi } = require('../src/services/ai')

function mockDb() {
  const store = new Map()
  const users = new Map()
  const usage = []
  return {
    store,
    users,
    usage,
    async query(sql, params = []) {
      const s = sql.trim()
      if (/^SELECT k, v, encrypted, updated_at FROM app_settings/i.test(s)) {
        return [[...store.values()]]
      }
      if (/^INSERT INTO app_settings/i.test(s)) {
        const [k, v, encrypted, updated_by] = params
        store.set(k, { k, v, encrypted, updated_by, updated_at: new Date().toISOString() })
        return [{ affectedRows: 1 }]
      }
      if (/^DELETE FROM app_settings/i.test(s)) {
        store.delete(params[0])
        return [{ affectedRows: 1 }]
      }
      if (/^UPDATE users SET ai_base_url = NULL, ai_model = NULL, ai_api_key_enc = NULL WHERE id = \?/i.test(s)) {
        const u = users.get(params[0]) || { id: params[0] }
        Object.assign(u, { ai_base_url: null, ai_model: null, ai_api_key_enc: null })
        users.set(u.id, u)
        return [{ affectedRows: 1 }]
      }
      if (/^UPDATE users SET ai_base_url = \?, ai_model = \?, ai_api_key_enc = NULL WHERE id = \?/i.test(s)) {
        const u = users.get(params[2]) || { id: params[2] }
        Object.assign(u, { ai_base_url: params[0], ai_model: params[1], ai_api_key_enc: null })
        users.set(u.id, u)
        return [{ affectedRows: 1 }]
      }
      if (/^UPDATE users SET ai_base_url = \?, ai_model = \?, ai_api_key_enc = \? WHERE id = \?/i.test(s)) {
        const u = users.get(params[3]) || { id: params[3] }
        Object.assign(u, { ai_base_url: params[0], ai_model: params[1], ai_api_key_enc: params[2] })
        users.set(u.id, u)
        return [{ affectedRows: 1 }]
      }
      if (/^UPDATE users SET ai_base_url = \?, ai_model = \? WHERE id = \?/i.test(s)) {
        const u = users.get(params[2]) || { id: params[2] }
        Object.assign(u, { ai_base_url: params[0], ai_model: params[1] })
        users.set(u.id, u)
        return [{ affectedRows: 1 }]
      }
      if (/^SELECT 1 FROM ai_usage/i.test(s)) {
        return [[]]
      }
      if (/^INSERT INTO ai_usage/i.test(s)) {
        usage.push({
          user_id: params[0],
          turn_id: params[1],
          model: params[2],
          prompt_tokens: params[3],
          completion_tokens: params[4],
          ok: params[5]
        })
        return [{ affectedRows: 1 }]
      }
      throw new Error(`Unexpected SQL in mockDb: ${s}`)
    }
  }
}

function baseConfig(overrides = {}) {
  return {
    env: 'production',
    settingsMasterKey: 'super-secret-master-key-32-chars!!',
    bankInfo: 'ENV BANK',
    supportContact: 'ENV ZALO',
    ai: {
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: 'env-primary-key-1234',
      model: 'gemini-3.5-flash',
      fallbackBaseUrl: '',
      fallbackApiKey: '',
      fallbackModel: '',
      timeoutMs: 10_000,
      retries: 1,
      retryBaseMs: 1,
      priceInputPerMillionUsd: 0.1,
      priceOutputPerMillionUsd: 0.4
    },
    ...overrides
  }
}

test('crypto: AES-256-GCM round-trip, tamper check, masking', () => {
  const secret = 'master-secret-key-at-least-16-chars'
  const c1 = encryptSecret('AIzaSySecretKey9876', secret)
  const c2 = encryptSecret('AIzaSySecretKey9876', secret)
  assert.notEqual(c1, c2) // random IV
  assert.ok(c1.startsWith('v1:'))
  assert.ok(!c1.includes('AIzaSySecretKey9876'))
  assert.equal(decryptSecret(c1, secret), 'AIzaSySecretKey9876')
  assert.throws(() => decryptSecret(c1, 'wrong-secret-key-at-least-16-chars'))
  assert.throws(() => decryptSecret(c1.slice(0, -2) + 'AA', secret))
  assert.throws(() => encryptSecret('x', 'short'))
  assert.equal(maskSecret(''), '')
  assert.equal(maskSecret('12345678'), '••••')
  assert.equal(maskSecret('AIzaSySecretKey9876'), 'AIza…9876')
})

test('settings: env defaults, encrypted DB overrides, keep/clear key, validation', async () => {
  const db = mockDb()
  const settings = createSettings({ db, config: baseConfig() })

  const initial = await settings.getEffective()
  assert.equal(initial.ai.model, 'gemini-3.5-flash')
  assert.equal(initial.ai.apiKey, 'env-primary-key-1234')
  assert.equal(initial.meta.primaryKeySource, 'env')
  assert.equal(initial.ai.fallback.configured, false)
  assert.equal(initial.bankInfo, 'ENV BANK')

  // Save new primary + fallback with encrypted keys
  const saved = await settings.save(
    {
      ai_base_url: 'https://api.openai.com/v1/',
      ai_model: 'gpt-4o-mini',
      ai_api_key: 'sk-live-primary-5555',
      ai_price_in: '0.15',
      ai_price_out: '0.6',
      ai_fallback_base_url: '',
      ai_fallback_model: 'gpt-4o-backup',
      ai_fallback_api_key: 'sk-live-fallback-7777',
      bank_info: 'VCB 9999',
      support_contact: 'Zalo 0912345678'
    },
    1
  )
  assert.equal(saved.ai.baseUrl, 'https://api.openai.com/v1')
  assert.equal(saved.ai.model, 'gpt-4o-mini')
  assert.equal(saved.ai.apiKey, 'sk-live-primary-5555')
  assert.equal(saved.meta.primaryKeySource, 'db')
  assert.equal(saved.meta.primaryKeyMask, 'sk-l…5555')
  assert.equal(saved.ai.fallback.configured, true)
  assert.equal(saved.ai.fallback.baseUrl, 'https://api.openai.com/v1') // inherits primary when blank
  assert.equal(saved.ai.fallback.model, 'gpt-4o-backup')
  assert.equal(saved.ai.fallback.apiKey, 'sk-live-fallback-7777')
  assert.equal(saved.bankInfo, 'VCB 9999')

  // Stored DB value must be encrypted, never plaintext
  const rawPrimary = db.store.get('ai_api_key')
  assert.equal(rawPrimary.encrypted, 1)
  assert.ok(!rawPrimary.v.includes('sk-live-primary-5555'))

  // Saving with empty password keeps existing encrypted key
  const kept = await settings.save(
    {
      ai_base_url: 'https://api.openai.com/v1',
      ai_model: 'gpt-4.1-mini',
      ai_api_key: '',
      ai_price_in: '0.2',
      ai_price_out: '0.8',
      ai_fallback_base_url: '',
      ai_fallback_model: 'gpt-4o-backup',
      ai_fallback_api_key: '',
      bank_info: 'VCB 9999',
      support_contact: 'Zalo 0912345678'
    },
    1
  )
  assert.equal(kept.ai.model, 'gpt-4.1-mini')
  assert.equal(kept.ai.apiKey, 'sk-live-primary-5555')
  assert.equal(kept.ai.fallback.apiKey, 'sk-live-fallback-7777')

  // Clearing DB key reverts primary to .env
  const cleared = await settings.save(
    {
      ai_base_url: 'https://api.openai.com/v1',
      ai_model: 'gpt-4.1-mini',
      clear_ai_api_key: '1',
      ai_price_in: '0.2',
      ai_price_out: '0.8',
      ai_fallback_base_url: '',
      ai_fallback_model: '',
      clear_ai_fallback_api_key: '1',
      bank_info: 'VCB 9999',
      support_contact: 'Zalo 0912345678'
    },
    1
  )
  assert.equal(cleared.ai.apiKey, 'env-primary-key-1234')
  assert.equal(cleared.meta.primaryKeySource, 'env')
  assert.equal(cleared.ai.fallback.configured, false)

  // Non-HTTPS URL rejected in production
  await assert.rejects(
    () => settings.save({ ai_base_url: 'http://evil.example/v1', ai_model: 'm' }, 1),
    /https:\/\//
  )
})

test('settings: refuses saving API key without SETTINGS_MASTER_KEY', async () => {
  const db = mockDb()
  const settings = createSettings({ db, config: baseConfig({ settingsMasterKey: '' }) })
  assert.equal((await settings.getEffective()).meta.canEncrypt, false)
  // Plain fields still work
  const ok = await settings.save({ ai_base_url: 'https://api.openai.com/v1', ai_model: 'm1', bank_info: 'B' }, 1)
  assert.equal(ok.ai.model, 'm1')
  // Secret key fails clearly
  await assert.rejects(
    () => settings.save({ ai_base_url: 'https://api.openai.com/v1', ai_model: 'm1', ai_api_key: 'sk-123' }, 1),
    /SETTINGS_MASTER_KEY/
  )
})

test('ai: live settings override, automatic failover to fallback, and testConnection', async () => {
  const db = mockDb()
  const config = baseConfig()
  const settings = createSettings({ db, config })
  await settings.save(
    {
      ai_base_url: 'https://primary.example/v1',
      ai_model: 'primary-model',
      ai_api_key: 'key-primary-11111111',
      ai_fallback_base_url: 'https://backup.example/v1',
      ai_fallback_model: 'backup-model',
      ai_fallback_api_key: 'key-backup-22222222'
    },
    1
  )

  const calls = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push({ url, auth: init.headers.authorization, model: body.model })
    if (url.startsWith('https://primary.example')) {
      return new Response(JSON.stringify({ error: { message: 'overloaded' } }), { status: 503 })
    }
    return new Response(
      JSON.stringify({
        id: 'ok-1',
        choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 12, completion_tokens: 3 }
      }),
      { status: 200 }
    )
  }

  const accounts = {
    async subscription() {
      return { active: true, reason: null, quota: 100, remaining: 50 }
    }
  }
  const ai = createAi({ db, config, accounts, settings, fetchImpl, sleep: async () => {} })

  // Primary fails (1 + 1 retry = 2 calls) -> automatically switches to backup (1 call)
  const resp = await ai.chat({ id: 7 }, { messages: [{ role: 'user', content: 'hi' }] }, 'turn-1')
  assert.equal(resp.choices[0].message.content, 'OK')
  assert.equal(calls.length, 3)
  assert.equal(calls[0].url, 'https://primary.example/v1/chat/completions')
  assert.equal(calls[0].auth, 'Bearer key-primary-11111111')
  assert.equal(calls[2].url, 'https://backup.example/v1/chat/completions')
  assert.equal(calls[2].auth, 'Bearer key-backup-22222222')
  assert.equal(calls[2].model, 'backup-model')
  // Usage records the actual model that succeeded
  assert.equal(db.usage.at(-1).model, 'backup-model')
  assert.equal(db.usage.at(-1).ok, 1)

  // testConnection on primary reports failure cleanly
  const t1 = await ai.testConnection({ target: 'primary' })
  assert.equal(t1.ok, false)
  assert.match(t1.error, /quá tải/)

  // testConnection on fallback reports success with reply & latency
  const t2 = await ai.testConnection({ target: 'fallback' })
  assert.equal(t2.ok, true)
  assert.equal(t2.model, 'backup-model')
  assert.equal(t2.reply, 'OK')

  // testConnection accepts unsaved draft values before saving
  const t3 = await ai.testConnection({
    target: 'primary',
    baseUrl: 'https://backup.example/v1',
    model: 'draft-model',
    apiKey: 'draft-key-99999999'
  })
  assert.equal(t3.ok, true)
  assert.equal(t3.model, 'draft-model')
  assert.equal(calls.at(-1).auth, 'Bearer draft-key-99999999')
})

test('per-account AI: custom model/key routing, strict key isolation, and reset to default', async () => {
  const db = mockDb()
  const config = baseConfig()
  const settings = createSettings({ db, config })
  await settings.save(
    {
      ai_base_url: 'https://global.example/v1',
      ai_model: 'global-flash',
      ai_api_key: 'global-key-11111111',
      ai_fallback_base_url: 'https://fallback.example/v1',
      ai_fallback_model: 'global-backup',
      ai_fallback_api_key: 'fallback-key-22222222'
    },
    1
  )

  // Assign custom OpenAI model + dedicated API key to user 42
  db.users.set(42, { id: 42, ai_base_url: null, ai_model: null, ai_api_key_enc: null })
  await settings.saveUserAi(42, {
    ai_base_url: 'https://vip-openai.example/v1/',
    ai_model: 'gpt-vip-pro',
    ai_api_key: 'sk-vip-account-4242'
  })
  const vipUser = db.users.get(42)
  assert.ok(vipUser.ai_api_key_enc && !vipUser.ai_api_key_enc.includes('sk-vip-account-4242'))

  const resolved = await settings.resolveUserAi(vipUser)
  assert.equal(resolved.hasCustom, true)
  assert.equal(resolved.hasCustomKey, true)
  assert.equal(resolved.baseUrl, 'https://vip-openai.example/v1')
  assert.equal(resolved.model, 'gpt-vip-pro')
  assert.equal(resolved.apiKey, 'sk-vip-account-4242')
  assert.equal(resolved.keySource, 'user')
  assert.equal(resolved.customKeyMask, 'sk-v…4242')

  const calls = []
  let failVip = false
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push({ url, auth: init.headers.authorization, model: body.model })
    if (failVip && url.startsWith('https://vip-openai.example')) {
      return new Response(JSON.stringify({ error: { message: 'vip quota exceeded' } }), { status: 429 })
    }
    return new Response(
      JSON.stringify({
        id: 'ok-vip',
        choices: [{ index: 0, message: { role: 'assistant', content: 'VIP OK' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 20, completion_tokens: 5 }
      }),
      { status: 200 }
    )
  }
  const accounts = {
    async subscription() {
      return { active: true, reason: null, quota: 100, remaining: 90 }
    }
  }
  const ai = createAi({ db, config, accounts, settings, fetchImpl, sleep: async () => {} })

  // VIP user calls their own endpoint, model, and API key
  const resp = await ai.chat(vipUser, { messages: [{ role: 'user', content: 'hello' }] }, 't-vip-1')
  assert.equal(resp.choices[0].message.content, 'VIP OK')
  assert.equal(calls.at(-1).url, 'https://vip-openai.example/v1/chat/completions')
  assert.equal(calls.at(-1).auth, 'Bearer sk-vip-account-4242')
  assert.equal(calls.at(-1).model, 'gpt-vip-pro')
  assert.equal(db.usage.at(-1).model, 'gpt-vip-pro')

  // Strict key isolation: if VIP's dedicated key fails, do NOT bill shared fallback key
  failVip = true
  calls.length = 0
  await assert.rejects(() => ai.chat(vipUser, { messages: [{ role: 'user', content: 'hello' }] }, 't-vip-2'), /quá tải/)
  assert.ok(calls.every((c) => c.url.startsWith('https://vip-openai.example')))

  // testConnection with user uses user's saved key
  failVip = false
  const tUser = await ai.testConnection({ target: 'user', user: vipUser })
  assert.equal(tUser.ok, true)
  assert.equal(tUser.model, 'gpt-vip-pro')
  assert.equal(tUser.reply, 'VIP OK')

  // Reset user back to global default
  await settings.saveUserAi(42, { reset_user_ai: '1' })
  const back = await settings.resolveUserAi(db.users.get(42))
  assert.equal(back.hasCustom, false)
  assert.equal(back.model, 'global-flash')
  assert.equal(back.apiKey, 'global-key-11111111')
})
