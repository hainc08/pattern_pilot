'use strict'
// All settings come from environment variables (.env on Hostinger). See .env.example.
require('dotenv').config()

function int(name, def) {
  const v = process.env[name]
  if (v === undefined || v === '') return def
  const n = Number.parseInt(v, 10)
  if (Number.isNaN(n)) throw new Error(`${name} must be a whole number`)
  return n
}
function num(name, def) {
  const v = process.env[name]
  if (v === undefined || v === '') return def
  const n = Number(v)
  if (Number.isNaN(n)) throw new Error(`${name} must be a number`)
  return n
}
function str(name, def = '') {
  const v = process.env[name]
  return v === undefined ? def : v
}

function loadConfig(overrides = {}) {
  const cfg = {
    env: str('NODE_ENV', 'development'),
    port: int('PORT', 3000),
    appUrl: str('APP_URL', 'http://localhost:3000').replace(/\/+$/, ''),
    appName: str('APP_NAME', 'PatternPilot'),
    db: {
      host: str('DB_HOST', '127.0.0.1'),
      port: int('DB_PORT', 3306),
      user: str('DB_USER', 'root'),
      password: str('DB_PASSWORD', ''),
      database: str('DB_NAME', 'patternpilot')
    },
    mail: {
      transport: str('MAIL_TRANSPORT', 'console'), // smtp | console
      host: str('SMTP_HOST', 'smtp.hostinger.com'),
      port: int('SMTP_PORT', 465),
      secure: str('SMTP_SECURE', 'true') !== 'false',
      user: str('SMTP_USER', ''),
      password: str('SMTP_PASSWORD', ''),
      from: str('MAIL_FROM', 'PatternPilot <no-reply@manabihub.me>')
    },
    ai: {
      baseUrl: str('AI_BASE_URL', 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/+$/, ''),
      apiKey: str('AI_API_KEY', ''),
      model: str('AI_MODEL', 'gemini-3.5-flash'),
      fallbackBaseUrl: str('AI_FALLBACK_BASE_URL', '').replace(/\/+$/, ''),
      fallbackApiKey: str('AI_FALLBACK_API_KEY', ''),
      fallbackModel: str('AI_FALLBACK_MODEL', ''),
      timeoutMs: int('AI_TIMEOUT_MS', 90000),
      retries: int('AI_RETRIES', 2),
      retryBaseMs: int('AI_RETRY_BASE_MS', 1500),
      priceInputPerMillionUsd: num('AI_PRICE_INPUT_PER_M_USD', 0),
      priceOutputPerMillionUsd: num('AI_PRICE_OUTPUT_PER_M_USD', 0)
    },
    settingsMasterKey: str('SETTINGS_MASTER_KEY', ''),
    rules: {
      trialDays: int('TRIAL_DAYS', 14),
      selfUnbindDays: int('SELF_UNBIND_DAYS', 30),
      accessTokenMinutes: int('ACCESS_TOKEN_MINUTES', 60),
      refreshTokenDays: int('REFRESH_TOKEN_DAYS', 30),
      webSessionDays: int('WEB_SESSION_DAYS', 14),
      expiryWarningDays: int('EXPIRY_WARNING_DAYS', 7)
    },
    bankInfo: str('BANK_INFO', '').replace(/\\n/g, '\n'),
    supportContact: str('SUPPORT_CONTACT', ''),
    adminEmails: str('ADMIN_EMAILS', '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  }
  return deepMerge(cfg, overrides)
}

function deepMerge(a, b) {
  for (const [k, v] of Object.entries(b || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object') deepMerge(a[k], v)
    else a[k] = v
  }
  return a
}

module.exports = { loadConfig }
