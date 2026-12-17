'use strict'
const { AppError } = require('../lib/errors')
const { normalizeBaseUrl } = require('./settings')

const RETRY_STATUS = new Set([429, 500, 502, 503, 504])
const ALLOWED_KEYS = [
  'messages',
  'tools',
  'tool_choice',
  'temperature',
  'top_p',
  'max_tokens',
  'max_completion_tokens',
  'response_format',
  'stop',
  'reasoning_effort'
]

// Forwards an OpenAI-style chat completion to the AI provider with the server's key.
// The app never holds the key. Model & keys come from live settings (DB overrides -> .env),
// with automatic failover to the fallback provider if configured.
function createAi({ db, config, accounts, settings, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  async function currentAi() {
    if (settings) return (await settings.getEffective()).ai
    return {
      ...config.ai,
      fallback: {
        baseUrl: config.ai.fallbackBaseUrl || (config.ai.fallbackModel || config.ai.fallbackApiKey ? config.ai.baseUrl : ''),
        model: config.ai.fallbackModel || '',
        apiKey: config.ai.fallbackApiKey || '',
        configured: Boolean((config.ai.fallbackBaseUrl || config.ai.baseUrl) && config.ai.fallbackModel && config.ai.fallbackApiKey)
      }
    }
  }

  async function turnAlreadyCounted(userId, turnId) {
    if (!turnId) return false
    const [r] = await db.query('SELECT 1 FROM ai_usage WHERE user_id = ? AND turn_id = ? AND ok = 1 LIMIT 1', [userId, turnId])
    return r.length > 0
  }

  async function record(userId, turnId, model, usage, ok) {
    await db.query('INSERT INTO ai_usage (user_id, turn_id, model, prompt_tokens, completion_tokens, ok) VALUES (?,?,?,?,?,?)', [
      userId,
      turnId || null,
      model,
      Number(usage?.prompt_tokens) || 0,
      Number(usage?.completion_tokens) || 0,
      ok ? 1 : 0
    ])
  }

  async function callTarget(target, body, { retries, retryBaseMs, timeoutMs }) {
    const payload = { model: target.model }
    for (const k of ALLOWED_KEYS) if (body[k] !== undefined) payload[k] = body[k]

    let lastErr = null
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await sleep(retryBaseMs * 2 ** (attempt - 1))
      let res
      try {
        res = await fetchImpl(`${target.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${target.apiKey}` },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs)
        })
      } catch (e) {
        lastErr = new AppError('ai_unreachable', `Không gọi được dịch vụ AI: ${e.message}`, 502)
        continue
      }
      const text = await res.text()
      let data
      try {
        data = JSON.parse(text)
      } catch {
        data = null
      }
      if (res.ok && data) return { ok: true, data, model: target.model }
      const upstreamMsg = (Array.isArray(data) ? data[0] : data)?.error?.message || text.slice(0, 300)
      lastErr = new AppError(
        res.status === 429 || res.status === 503 ? 'ai_busy' : 'ai_error',
        res.status === 429 || res.status === 503
          ? 'Dịch vụ AI đang quá tải, vui lòng thử lại sau ít phút.'
          : `Dịch vụ AI báo lỗi (${res.status}): ${upstreamMsg}`,
        res.status === 429 || res.status === 503 ? 503 : 502
      )
      if (!RETRY_STATUS.has(res.status)) break
    }
    return { ok: false, error: lastErr, model: target.model }
  }

  async function chat(user, body, turnId) {
    if (turnId !== undefined && turnId !== null) {
      turnId = String(turnId).slice(0, 64)
      if (!/^[A-Za-z0-9_.:-]+$/.test(turnId)) throw new AppError('bad_turn', 'X-Turn-Id không hợp lệ.', 400)
    }
    const sub = await accounts.subscription(user)
    if (!sub.active) {
      const msg = {
        expired: 'Gói PatternPilot đã hết hạn. Vào trang Tài khoản để gia hạn.',
        unverified: 'Email chưa được xác minh.',
        locked: 'Tài khoản đang bị khóa.'
      }[sub.reason]
      throw new AppError(`subscription_${sub.reason}`, msg, 402)
    }
    if (sub.remaining <= 0 && !(await turnAlreadyCounted(user.id, turnId))) {
      throw new AppError('quota_exceeded', `Đã dùng hết ${sub.quota} lượt AI của gói trong tháng này.`, 429)
    }
    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      throw new AppError('bad_request', 'Thiếu messages.', 400)
    }

    const ai = settings ? await settings.resolveUserAi(user) : await currentAi()
    if (ai.decryptError) {
      throw new AppError('ai_key_error', 'Khóa AI riêng của tài khoản không giải mã được. Vui lòng liên hệ quản trị.', 503)
    }
    const targets = []
    if (ai.baseUrl && ai.model && ai.apiKey) {
      targets.push({ name: 'primary', baseUrl: ai.baseUrl, model: ai.model, apiKey: ai.apiKey, retries: ai.retries })
    }
    // When an account has its own dedicated API key, keep strict key isolation (do not bill the shared fallback key).
    if (!ai.hasCustomKey && ai.fallback && ai.fallback.configured) {
      targets.push({
        name: 'fallback',
        baseUrl: ai.fallback.baseUrl,
        model: ai.fallback.model,
        apiKey: ai.fallback.apiKey,
        retries: Math.min(1, ai.retries)
      })
    }
    if (targets.length === 0) {
      throw new AppError('ai_not_configured', 'Máy chủ chưa cấu hình khóa AI cho tài khoản này.', 503)
    }

    let lastErr = null
    let lastModel = targets[0].model
    for (const target of targets) {
      const out = await callTarget(target, body, {
        retries: target.retries,
        retryBaseMs: ai.retryBaseMs,
        timeoutMs: ai.timeoutMs
      })
      if (out.ok) {
        await record(user.id, turnId, out.model, out.data.usage, true)
        return out.data
      }
      lastErr = out.error
      lastModel = out.model
      if (target.name === 'primary' && targets.length > 1) {
        console.warn(`[ai] primary (${target.model}) failed (${lastErr?.code}); switching to fallback (${targets[1].model})`)
      }
    }
    await record(user.id, turnId, lastModel, null, false)
    throw lastErr
  }

  async function testConnection({ target = 'primary', user = null, baseUrl, model, apiKey } = {}) {
    const ai = user && settings ? await settings.resolveUserAi(user) : await currentAi()
    const allowLocalHttp = config.env !== 'production'
    const isFb = !user && target === 'fallback'
    const effBaseRaw = String(baseUrl || '').trim() || (isFb ? ai.fallback.baseUrl || ai.baseUrl : ai.baseUrl)
    const effModel = String(model || '').trim() || (isFb ? ai.fallback.model : ai.model)
    const effKey = String(apiKey || '').trim() || (isFb ? ai.fallback.apiKey : ai.apiKey)

    let cleanUrl
    try {
      cleanUrl = normalizeBaseUrl(effBaseRaw, { allowEmpty: false, allowLocalHttp })
    } catch (e) {
      return { ok: false, target, model: effModel, baseUrl: effBaseRaw, latencyMs: 0, error: e.message }
    }
    if (!effModel) return { ok: false, target, model: '', baseUrl: cleanUrl, latencyMs: 0, error: 'Chưa nhập tên model.' }
    if (!effKey) return { ok: false, target, model: effModel, baseUrl: cleanUrl, latencyMs: 0, error: 'Chưa có khóa API để kiểm tra.' }

    const started = Date.now()
    const out = await callTarget(
      { baseUrl: cleanUrl, model: effModel, apiKey: effKey },
      { messages: [{ role: 'user', content: 'Trả lời đúng 1 từ: OK' }], max_tokens: 16 },
      { retries: 0, retryBaseMs: 0, timeoutMs: Math.min(20_000, ai.timeoutMs) }
    )
    const latencyMs = Date.now() - started
    if (!out.ok) {
      return { ok: false, target, model: effModel, baseUrl: cleanUrl, latencyMs, error: out.error.message }
    }
    const reply = String(out.data?.choices?.[0]?.message?.content || '').trim().slice(0, 120)
    return { ok: true, target, model: effModel, baseUrl: cleanUrl, latencyMs, reply: reply || '(không có nội dung)' }
  }

  return { chat, testConnection }
}

module.exports = { createAi }
