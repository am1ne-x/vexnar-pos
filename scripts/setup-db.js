/**
 * Database Setup Script for Vexnar
 * Creates database, runs migrations, and seeds data
 * Can be run standalone or via npm run db:setup
 * 
 * Usage:
 *   node scripts/setup-db.js           # Full setup (create DB, migrate, seed)
 *   node scripts/setup-db.js --migrate # Only run migrations
 *   node scripts/setup-db.js --seed    # Only run seeds
 *   node scripts/setup-db.js --create  # Only create database
 */

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env.production') })

const { execSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const mysql = require('mysql2/promise')

const args = process.argv.slice(2)
const onlyMigrate = args.includes('--migrate')
const onlySeed = args.includes('--seed')
const onlyCreate = args.includes('--create')
const force = args.includes('--force')
const showHelp = args.includes('--help') || args.includes('-h')

if (showHelp) {
  console.log(`
Database Setup Script for Vexnar

Usage:
  node scripts/setup-db.js [options]

Options:
  --create    Only create database (no migrations/seeds)
  --migrate   Only run migrations
  --seed      Only run seeds
  --force     Skip confirmations
  --help, -h  Show this help

Environment Variables (from .env.production):
  DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD
  MYSQL_ROOT_PASSWORD (for database creation)
`)
  process.exit(0)
}

// Configuration from environment
const config = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: parseInt(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'cosmetic_user',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'cosmetic_store',
  rootPassword: process.env.MYSQL_ROOT_PASSWORD || '',
}

async function confirm(message) {
  if (force) return true
  const readline = require('readline').createInterface({
    input: process.stdin,
    output: process.stdout,
  })
  return new Promise((resolve) => {
    readline.question(`${message} (y/n): `, (answer) => {
      readline.close()
      resolve(answer.toLowerCase() === 'y')
    })
  })
}

async function createDatabase() {
  console.log('[SetupDB] Creating database...')
  
  // Connect as root to create database
  const rootConfig = {
    host: config.host,
    port: config.port,
    user: 'root',
    password: config.rootPassword,
  }

  let connection
  try {
    connection = await mysql.createConnection(rootConfig)
    await connection.query(`CREATE DATABASE IF NOT EXISTS \`${config.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
    console.log(`[SetupDB] Database '${config.database}' created/verified`)
    
    // Create user if not exists
    await connection.query(`CREATE USER IF NOT EXISTS '${config.user}'@'%' IDENTIFIED BY '${config.password}'`)
    await connection.query(`CREATE USER IF NOT EXISTS '${config.user}'@'localhost' IDENTIFIED BY '${config.password}'`)
    await connection.query(`GRANT ALL PRIVILEGES ON \`${config.database}\`.* TO '${config.user}'@'%'`)
    await connection.query(`GRANT ALL PRIVILEGES ON \`${config.database}\`.* TO '${config.user}'@'localhost'`)
    await connection.query('FLUSH PRIVILEGES')
    console.log(`[SetupDB] User '${config.user}' created/verified with privileges`)
  } catch (err) {
    console.error('[SetupDB] Failed to create database:', err.message)
    throw err
  } finally {
    if (connection) await connection.end()
  }
}

async function runMigrations() {
  console.log('[SetupDB] Running migrations...')
  try {
    execSync('npm run migrate', { stdio: 'inherit', cwd: path.join(__dirname, '..') })
    console.log('[SetupDB] Migrations completed')
  } catch (err) {
    console.error('[SetupDB] Migrations failed')
    throw err
  }
}

async function runSeeds() {
  console.log('[SetupDB] Running seeds...')
  try {
    execSync('npm run seed', { stdio: 'inherit', cwd: path.join(__dirname, '..') })
    console.log('[SetupDB] Seeds completed')
  } catch (err) {
    console.error('[SetupDB] Seeds failed')
    throw err
  }
}

async function testConnection() {
  console.log('[SetupDB] Testing connection...')
  try {
    const connection = await mysql.createConnection({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
    })
    await connection.query('SELECT 1 AS test')
    await connection.end()
    console.log('[SetupDB] Connection test successful')
    return true
  } catch (err) {
    console.error('[SetupDB] Connection test failed:', err.message)
    return false
  }
}

async function main() {
  console.log('[SetupDB] Vexnar - إعداد قاعدة البيانات')
  console.log('[SetupDB] ================================')
  console.log(`[SetupDB] Host: ${config.host}:${config.port}`)
  console.log(`[SetupDB] Database: ${config.database}`)
  console.log(`[SetupDB] User: ${config.user}`)
  console.log('')

  if (!onlyMigrate && !onlySeed) {
    // Create database (needs root password)
    if (!config.rootPassword) {
      console.warn('[SetupDB] Warning: MYSQL_ROOT_PASSWORD not set. Skipping database creation.')
      console.warn('[SetupDB] Set MYSQL_ROOT_PASSWORD in .env.production to enable auto-creation.')
    } else {
      await createDatabase()
    }
  }

  if (onlyCreate) {
    console.log('[SetupDB] Database creation only - done')
    return
  }

  // Test connection before migrations
  const connected = await testConnection()
  if (!connected) {
    console.error('[SetupDB] Cannot connect to database. Check credentials and MySQL status.')
    process.exit(1)
  }

  if (!onlySeed) {
    await runMigrations()
  }

  if (!onlyMigrate) {
    await runSeeds()
  }

  console.log('\n[SetupDB] ✅ Database setup completed successfully!')
}

main().catch((err) => {
  console.error('[SetupDB] Fatal error:', err.message)
  process.exit(1)
})