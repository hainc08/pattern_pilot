'use strict'
const { AppError } = require('../lib/errors')
const { encryptSecret, decryptSecret, maskSecret } = require('../lib/crypto')

const CACHE_TTL_MS = 10_000

const PLAIN_KEYS = new Set([
  'ai_base_url',
  'ai_model',
  'ai_price_in',
  'ai_price_out',
  'ai_fallback_base_url',
  'ai_fallback_model',
  'bank_info',
  'support_contact'
])
const SECRET_KEYS = new Set(['ai_api_key', 'ai_fallback_api_key'])

function normalizeBaseUrl(raw, { allowEmpty = false, allowLocalHttp = false } = {}) {
  const s = String(raw || '').trim().replace(/\/+$/, '')
  if (!s) {
    if (allowEmpty) return ''
    throw new AppError('bad_url', 'Base URL không được để trống.')
  }
  let parsed
  try {
    parsed = new URL(s)
  } catch {
    throw new AppError('bad_url', `Base URL không hợp lệ: ${s}`)
  }
  const isHttps = parsed.protocol === 'https:'
  const isLocalHttp = allowLocalHttp && parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
  if (!isHttps && !isLocalHttp) {
    throw new AppError('bad_url', 'Base URL phải bắt đầu bằng https://')
  }
  return s
}

function parseNonNegativeNum(raw, label) {
  const s = String(raw ?? '').trim().replace(',', '.')
  if (!s) return 0
  const n = Number(s)
  if (!Number.isFinite(n) || n < 0 || n > 10000) {
    throw new AppError('bad_price', `${label} phải là số không âm hợp lệ.`)
  }
  return n
}

function createSettings({ db, config, now = () => Date.now() }) {
  const masterKey = String(config.settingsMasterKey || '').trim()
  const canEncrypt = masterKey.length >= 16
  const allowLocalHttp = config.env !== 'production'
  let cache = null // { expiresAt, rows, updatedAt }

  function invalidate() {
    cache = null
  }

  async function readRows() {
    if (cache && cache.expiresAt > now()) return cache
    let rows = []
    try {
      const [r] = await db.query('SELECT k, v, encrypted, updated_at FROM app_settings')
      rows = r || []
    } catch (e) {
      // Allow booting/tests cleanly if table does not exist yet
      if (e && e.code === 'ER_NO_SUCH_TABLE') rows = []
      else throw e
    }
    const map = new Map()
    let updatedAt = null
    for (const row of rows) {
      map.set(row.k, row)
      if (row.updated_at && (!updatedAt || new Date(row.updated_at) > new Date(updatedAt))) {
        updatedAt = row.updated_at
      }
    }
    cache = { expiresAt: now() + CACHE_TTL_MS, map, updatedAt }
    return cache
  }

  function decodeKey(row, envFallback) {
    if (row && row.v) {
      if (row.encrypted) {
        if (!canEncrypt) return { value: envFallback || '', source: envFallback ? 'env' : 'none', decryptError: true }
        try {
          return { value: decryptSecret(row.v, masterKey), source: 'db', decryptError: false }
        } catch {
          return { value: envFallback || '', source: envFallback ? 'env' : 'none', decryptError: true }
        }
      }
      return { value: String(row.v), source: 'db', decryptError: false }
    }
    if (envFallback) return { value: envFallback, source: 'env', decryptError: false }
    return { value: '', source: 'none', decryptError: false }
  }

  async function getEffective() {
    const { map, updatedAt } = await readRows()
    const str = (k, def) => (map.has(k) ? String(map.get(k).v) : def)
    const num = (k, def) => {
      if (!map.has(k)) return def
      const n = Number(map.get(k).v)
      return Number.isFinite(n) ? n : def
    }

    const primaryKey = decodeKey(map.get('ai_api_key'), config.ai.apiKey)
    const fallbackKey = decodeKey(map.get('ai_fallback_api_key'), config.ai.fallbackApiKey || '')

    const baseUrl = str('ai_base_url', config.ai.baseUrl).replace(/\/+$/, '')
    const model = str('ai_model', config.ai.model).trim()
    const fbBaseRaw = str('ai_fallback_base_url', config.ai.fallbackBaseUrl || '').replace(/\/+$/, '')
    const fbModel = str('ai_fallback_model', config.ai.fallbackModel || '').trim()
    const fbBaseUrl = fbBaseRaw || (fbModel || fallbackKey.value ? baseUrl : '')

    return {
      ai: {
        baseUrl,
        model,
        apiKey: primaryKey.value,
        priceInputPerMillionUsd: num('ai_price_in', config.ai.priceInputPerMillionUsd),
        priceOutputPerMillionUsd: num('ai_price_out', config.ai.priceOutputPerMillionUsd),
        timeoutMs: config.ai.timeoutMs,
        retries: config.ai.retries,
        retryBaseMs: config.ai.retryBaseMs,
        fallback: {
          baseUrl: fbBaseUrl,
          rawBaseUrl: fbBaseRaw,
          model: fbModel,
          apiKey: fallbackKey.value,
          configured: Boolean(fbBaseUrl && fbModel && fallbackKey.value)
        }
      },
      bankInfo: str('bank_info', config.bankInfo),
      supportContact: str('support_contact', config.supportContact),
      meta: {
        canEncrypt,
        primaryKeySource: primaryKey.source,
        primaryKeyMask: maskSecret(primaryKey.value),
        primaryKeyDecryptError: primaryKey.decryptError,
        fallbackKeySource: fallbackKey.source,
        fallbackKeyMask: maskSecret(fallbackKey.value),
        fallbackKeyDecryptError: fallbackKey.decryptError,
        updatedAt
      }
    }
  }

  async function upsert(k, v, encrypted, userId) {
    await db.query(
      `INSERT INTO app_settings (k, v, encrypted, updated_by)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE v = VALUES(v), encrypted = VALUES(encrypted), updated_by = VALUES(updated_by)`,
      [k, v, encrypted ? 1 : 0, userId || null]
    )
  }

  async function remove(k) {
    await db.query('DELETE FROM app_settings WHERE k = ?', [k])
  }

  async function save(input, userId) {
    const baseUrl = normalizeBaseUrl(input.ai_base_url, { allowEmpty: false, allowLocalHttp })
    const model = String(input.ai_model || '').trim().slice(0, 120)
    if (!model) throw new AppError('bad_model', 'Tên model AI chính không được để trống.')
    const priceIn = parseNonNegativeNum(input.ai_price_in, 'Giá input token')
    const priceOut = parseNonNegativeNum(input.ai_price_out, 'Giá output token')

    const fbBaseUrl = normalizeBaseUrl(input.ai_fallback_base_url, { allowEmpty: true, allowLocalHttp })
    const fbModel = String(input.ai_fallback_model || '').trim().slice(0, 120)

    const newPrimaryKey = String(input.ai_api_key || '').trim()
    const clearPrimaryKey = Boolean(input.clear_ai_api_key)
    const newFallbackKey = String(input.ai_fallback_api_key || '').trim()
    const clearFallbackKey = Boolean(input.clear_ai_fallback_api_key)

    if ((newPrimaryKey || newFallbackKey) && !canEncrypt) {
      throw new AppError(
        'no_master_key',
        'Máy chủ chưa cấu hình SETTINGS_MASTER_KEY (tối thiểu 16 ký tự) trong biến môi trường nên chưa thể lưu khóa API vào cơ sở dữ liệu.'
      )
    }

    const bankInfo = String(input.bank_info || '').replace(/\r\n/g, '\n').trim().slice(0, 2000)
    const supportContact = String(input.support_contact || '').trim().slice(0, 200)

    const plainPairs = [
      ['ai_base_url', baseUrl],
      ['ai_model', model],
      ['ai_price_in', String(priceIn)],
      ['ai_price_out', String(priceOut)],
      ['ai_fallback_base_url', fbBaseUrl],
      ['ai_fallback_model', fbModel],
      ['bank_info', bankInfo],
      ['support_contact', supportContact]
    ]
    for (const [k, v] of plainPairs) {
      if (!PLAIN_KEYS.has(k)) continue
      await upsert(k, v, false, userId)
    }

    if (clearPrimaryKey) await remove('ai_api_key')
    else if (newPrimaryKey && SECRET_KEYS.has('ai_api_key')) {
      await upsert('ai_api_key', encryptSecret(newPrimaryKey, masterKey), true, userId)
    }

    if (clearFallbackKey) await remove('ai_fallback_api_key')
    else if (newFallbackKey && SECRET_KEYS.has('ai_fallback_api_key')) {
      await upsert('ai_fallback_api_key', encryptSecret(newFallbackKey, masterKey), true, userId)
    }

    invalidate()
    return getEffective()
  }

  async function resolveUserAi(user) {
    const effective = await getEffective()
    const g = effective.ai
    const rawBaseUrl = String(user?.ai_base_url || '').trim().replace(/\/+$/, '')
    const rawModel = String(user?.ai_model || '').trim()
    const hasCustomKey = Boolean(user?.ai_api_key_enc)
    let customKey = ''
    let decryptError = false
    if (hasCustomKey) {
      if (!canEncrypt) {
        decryptError = true
      } else {
        try {
          customKey = decryptSecret(user.ai_api_key_enc, masterKey)
        } catch {
          decryptError = true
        }
      }
    }
    const baseUrl = rawBaseUrl || g.baseUrl
    const model = rawModel || g.model
    const apiKey = hasCustomKey ? customKey : g.apiKey
    const keySource = hasCustomKey ? 'user' : effective.meta.primaryKeySource
    return {
      baseUrl,
      model,
      apiKey,
      hasCustom: Boolean(rawBaseUrl || rawModel || hasCustomKey),
      hasCustomKey,
      rawBaseUrl,
      rawModel,
      keySource,
      keyMask: maskSecret(apiKey),
      customKeyMask: maskSecret(customKey),
      decryptError,
      timeoutMs: g.timeoutMs,
      retries: g.retries,
      retryBaseMs: g.retryBaseMs,
      fallback: g.fallback,
      global: g,
      canEncrypt
    }
  }

  function prepareUserAiFields(input) {
    const baseUrl = normalizeBaseUrl(input.ai_base_url, { allowEmpty: true, allowLocalHttp }) || null
    const model = String(input.ai_model || '').trim().slice(0, 120) || null
    const newKey = String(input.ai_api_key || '').trim()
    const clearKey = Boolean(input.clear_ai_api_key)
    if (newKey && !canEncrypt) {
      throw new AppError(
        'no_master_key',
        'Máy chủ chưa cấu hình SETTINGS_MASTER_KEY (tối thiểu 16 ký tự) trong biến môi trường nên chưa thể lưu khóa API riêng cho tài khoản.'
      )
    }
    const encKey = newKey ? encryptSecret(newKey, masterKey) : null
    return { baseUrl, model, encKey, hasNewKey: Boolean(newKey), clearKey }
  }

  async function saveUserAi(userId, input) {
    if (input.reset_user_ai) {
      await db.query('UPDATE users SET ai_base_url = NULL, ai_model = NULL, ai_api_key_enc = NULL WHERE id = ?', [userId])
      return
    }
    const f = prepareUserAiFields(input)
    if (f.clearKey) {
      await db.query('UPDATE users SET ai_base_url = ?, ai_model = ?, ai_api_key_enc = NULL WHERE id = ?', [f.baseUrl, f.model, userId])
    } else if (f.hasNewKey) {
      await db.query('UPDATE users SET ai_base_url = ?, ai_model = ?, ai_api_key_enc = ? WHERE id = ?', [f.baseUrl, f.model, f.encKey, userId])
    } else {
      await db.query('UPDATE users SET ai_base_url = ?, ai_model = ? WHERE id = ?', [f.baseUrl, f.model, userId])
    }
  }

  return { getEffective, save, invalidate, normalizeBaseUrl, resolveUserAi, prepareUserAiFields, saveUserAi }
}

module.exports = { createSettings, normalizeBaseUrl }
