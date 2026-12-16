'use strict'
const { loadConfig } = require('./config')
const { createPool, migrate } = require('./db')
const { createApp } = require('./app')

async function main() {
  const config = loadConfig()
  const db = createPool(config.db)
  const applied = await migrate(db)
  if (applied.length) console.log('[db] applied migrations:', applied.join(', '))
  if (config.adminEmails.length) {
    await db.query("UPDATE users SET role = 'admin' WHERE email IN (?)", [config.adminEmails])
  }
  const { app } = createApp({ config, db })
  app.listen(config.port, () => console.log(`[${config.appName}] listening on port ${config.port} (${config.appUrl})`))
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
