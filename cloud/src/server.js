'use strict'
const { loadConfig } = require('./config')
const { createPool, migrate } = require('./db')
const { createApp } = require('./app')
const u = require('./lib/util')

// First admin account: set ADMIN_INIT_EMAIL and ADMIN_INIT_PASSWORD in the hosting panel.
// The account is created once (verified, admin). Later starts leave it alone.
async function bootstrapAdmin(db) {
  const email = u.normalizeEmail(process.env.ADMIN_INIT_EMAIL)
  const password = process.env.ADMIN_INIT_PASSWORD || ''
  if (!email || !password) return
  if (!u.isEmail(email) || u.passwordProblem(password)) {
    console.error('[admin] ADMIN_INIT_EMAIL / ADMIN_INIT_PASSWORD is not valid (password needs 8+ characters)')
    return
  }
  const [r] = await db.query('SELECT id FROM users WHERE email = ?', [email])
  if (r[0]) return
  await db.query(
    "INSERT INTO users (email, password_hash, role, email_verified_at, trial_used) VALUES (?, ?, 'admin', NOW(), 1)",
    [email, await u.hashPassword(password)]
  )
  console.log(`[admin] created admin account ${email}`)
}

async function main() {
  const config = loadConfig()
  const db = createPool(config.db)
  const applied = await migrate(db)
  if (applied.length) console.log('[db] applied migrations:', applied.join(', '))
  if (config.adminEmails.length) {
    await db.query("UPDATE users SET role = 'admin' WHERE email IN (?)", [config.adminEmails])
  }
  await bootstrapAdmin(db)
  const { app } = createApp({ config, db })
  app.listen(config.port, () => console.log(`[${config.appName}] listening on port ${config.port} (${config.appUrl})`))
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
