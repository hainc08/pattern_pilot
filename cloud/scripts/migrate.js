'use strict'
const { loadConfig } = require('../src/config')
const { createPool, migrate } = require('../src/db')

;(async () => {
  const db = createPool(loadConfig().db)
  const applied = await migrate(db)
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.')
  await db.end()
})().catch((e) => {
  console.error(e.message)
  process.exit(1)
})
