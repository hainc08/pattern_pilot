'use strict'
const { AppError } = require('./accounts')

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
// The app never holds the key. The model is always the one set on the server.
function createAi({ db, config, accounts, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const ai = config.ai

  async function turnAlreadyCounted(userId, turnId) {
    if (!turnId) return false
    const [r] = await db.query('SELECT 1 FROM ai_usage WHERE user_id = ? AND turn_id = ? AND ok = 1 LIMIT 1', [userId, turnId])
    return r.length > 0
  }

  async function record(userId, turnId, usage, ok) {
    await db.query('INSERT INTO ai_usage (user_id, turn_id, model, prompt_tokens, completion_tokens, ok) VALUES (?,?,?,?,?,?)', [
      userId,
      turnId || null,
      ai.model,
      Number(usage?.prompt_tokens) || 0,
      Number(usage?.completion_tokens) || 0,
      ok ? 1 : 0
    ])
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
    if (!ai.apiKey) throw new AppError('ai_not_configured', 'Máy chủ chưa cấu hình khóa AI.', 503)

    const payload = { model: ai.model }
    for (const k of ALLOWED_KEYS) if (body[k] !== undefined) payload[k] = body[k]

    let lastErr = null
    for (let attempt = 0; attempt <= ai.retries; attempt++) {
      if (attempt > 0) await sleep(ai.retryBaseMs * 2 ** (attempt - 1))
      let res
      try {
        res = await fetchImpl(`${ai.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${ai.apiKey}` },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(ai.timeoutMs)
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
      if (res.ok && data) {
        await record(user.id, turnId, data.usage, true)
        return data
      }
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
    await record(user.id, turnId, null, false)
    throw lastErr
  }

  return { chat }
}

module.exports = { createAi }
