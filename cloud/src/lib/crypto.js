'use strict'
const crypto = require('crypto')

const PREFIX = 'v1:'

function deriveKey(secret) {
  if (!secret || String(secret).trim().length < 16) {
    throw new Error('SETTINGS_MASTER_KEY must be at least 16 characters')
  }
  return crypto.createHash('sha256').update(String(secret), 'utf8').digest()
}

function encryptSecret(plaintext, secret) {
  const key = deriveKey(secret)
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`
}

function decryptSecret(payload, secret) {
  const raw = String(payload || '')
  if (!raw.startsWith(PREFIX)) throw new Error('Unsupported encrypted payload format')
  const parts = raw.slice(PREFIX.length).split(':')
  if (parts.length !== 3) throw new Error('Malformed encrypted payload')
  const [ivB64, tagB64, dataB64] = parts
  const key = deriveKey(secret)
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'))
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
  const out = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()])
  return out.toString('utf8')
}

function maskSecret(secret) {
  const s = String(secret || '').trim()
  if (!s) return ''
  if (s.length <= 8) return '••••'
  return `${s.slice(0, 4)}…${s.slice(-4)}`
}

module.exports = { encryptSecret, decryptSecret, maskSecret }
