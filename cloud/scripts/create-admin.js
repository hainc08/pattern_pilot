'use strict'
// Usage: npm run create-admin -- <email> <password>
// Creates (or promotes) an admin account. The email is marked verified.
const { loadConfig } = require('../src/config')
const { createPool, migrate } = require('../src/db')
const u = require('../src/lib/util')

;(async () => {
  const [email, password] = process.argv.slice(2)
  if (!email || !password) throw new Error('Usage: npm run create-admin -- <email> <password>')
  const pwErr = u.passwordProblem(password)
  if (pwErr) throw new Error(pwErr)
  const db = createPool(loadConfig().db)
  await migrate(db)
  const e = u.normalizeEmail(email)
  const hash = await u.hashPassword(password)
  const [r] = await db.query('SELECT id FROM users WHERE email = ?', [e])
  if (r[0]) {
    await db.query("UPDATE users SET role = 'admin', password_hash = ?, email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = ?", [hash, r[0].id])
    console.log(`Updated ${e}: admin, new password set.`)
  } else {
    await db.query("INSERT INTO users (email, password_hash, role, email_verified_at, trial_used) VALUES (?, ?, 'admin', NOW(), 1)", [e, hash])
    console.log(`Created admin ${e}.`)
  }
  await db.end()
})().catch((e) => {
  console.error(e.message)
  process.exit(1)
})
