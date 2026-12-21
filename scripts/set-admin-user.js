#!/usr/bin/env node
// Links the admin area to one user account (users.is_admin = 1), replacing any previous one.
// Usage: node scripts/set-admin-user.js you@example.com
// Uses DATABASE_URL or DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME from the environment or .env.local.

const mysql = require('mysql2/promise')
const { loadEnvConfig } = require('@next/env')

async function main() {
  const email = process.argv[2]?.trim()
  if (!email) throw new Error('Usage: node scripts/set-admin-user.js you@example.com')

  loadEnvConfig(process.cwd(), true, { info() {}, error: console.error })
  const url = process.env.DATABASE_URL
  const conn = await mysql.createConnection(url && !url.includes('placeholder') ? url : {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '3306'),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'vivk',
  })

  try {
    await conn.beginTransaction()
    const [rows] = await conn.execute('SELECT id FROM users WHERE email = ?', [email])
    if (rows.length !== 1) throw new Error('No user with that email. Register the account first.')
    await conn.execute('UPDATE users SET is_admin = NULL WHERE is_admin IS NOT NULL')
    await conn.execute('UPDATE users SET is_admin = 1 WHERE id = ?', [rows[0].id])
    await conn.commit()
    console.log(`Admin area is now linked to user ${rows[0].id}`)
  } catch (error) {
    await conn.rollback()
    throw error
  } finally {
    await conn.end()
  }
}

main().catch(error => {
  console.error(error.code === 'ER_BAD_FIELD_ERROR' ? 'Run sql/005_admin_area.sql first.' : error.message)
  process.exit(1)
})
