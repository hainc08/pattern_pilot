'use strict'
const fs = require('fs')
const path = require('path')
const mysql = require('mysql2/promise')

function createPool(dbCfg) {
  return mysql.createPool({
    ...dbCfg,
    waitForConnections: true,
    connectionLimit: 5,
    charset: 'utf8mb4',
    timezone: 'Z',
    dateStrings: false,
    supportBigNumbers: true
  })
}

// Runs every .sql file in src/migrations once, in name order.
async function migrate(pool) {
  await pool.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(100) PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB'
  )
  const dir = path.join(__dirname, 'migrations')
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
  const [rows] = await pool.query('SELECT name FROM schema_migrations')
  const done = new Set(rows.map((r) => r.name))
  const applied = []
  for (const f of files) {
    if (done.has(f)) continue
    const sql = fs.readFileSync(path.join(dir, f), 'utf8')
    const statements = sql
      .split(/;\s*(?:\r?\n|$)/)
      .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
      .filter(Boolean)
    for (const st of statements) await pool.query(st)
    await pool.query('INSERT INTO schema_migrations (name) VALUES (?)', [f])
    applied.push(f)
  }
  return applied
}

module.exports = { createPool, migrate }
