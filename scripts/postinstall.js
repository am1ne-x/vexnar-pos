/**
 * Post-install script for Vexnar
 * Runs after npm install to set up the project
 * @see package.json:16
 */

const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

console.log('[Postinstall] Setting up Vexnar...')

// 1. Create necessary directories
const dirs = [
  'backups',
  'logs',
  'resources',
  'out/main',
  'out/preload',
  'out/renderer',
]

for (const dir of dirs) {
  const fullPath = path.join(__dirname, '..', dir)
  if (!fs.existsSync(fullPath)) {
    fs.mkdirSync(fullPath, { recursive: true })
    console.log(`[Postinstall] Created directory: ${dir}`)
  }
}

// 2. Check for .env.production and create from example if missing
const envExamplePath = path.join(__dirname, '..', '.env.production.example')
const envProdPath = path.join(__dirname, '..', '.env.production')

if (!fs.existsSync(envProdPath) && fs.existsSync(envExamplePath)) {
  fs.copyFileSync(envExamplePath, envProdPath)
  console.log('[Postinstall] Created .env.production from example')
  console.log('[Postinstall] ⚠️  IMPORTANT: Edit .env.production with your actual values!')
} else if (fs.existsSync(envProdPath)) {
  console.log('[Postinstall] .env.production already exists')
} else {
  console.warn('[Postinstall] Warning: .env.production.example not found')
}

// 3. Check for settings.json and create default if missing
const settingsPath = path.join(__dirname, '..', 'settings.json')
if (!fs.existsSync(settingsPath)) {
  const defaultSettings = {
    dbHost: '127.0.0.1',
    dbPort: 3306,
    dbName: 'cosmetic_store',
    dbUser: 'cosmetic_user',
    dbPassword: '', // Will be encrypted on first save via UI
  }
  fs.writeFileSync(settingsPath, JSON.stringify(defaultSettings, null, 2), { encoding: 'utf-8', mode: 0o600 })
  console.log('[Postinstall] Created default settings.json')
  try { fs.chmodSync(settingsPath, 0o600) } catch {}
}

// 4. Verify native dependencies can be rebuilt (for electron-rebuild if needed)
try {
  // Check if we're in an Electron environment
  const electronVersion = require('electron/package.json').version
  console.log(`[Postinstall] Electron version: ${electronVersion}`)
} catch {
  console.log('[Postinstall] Electron not found in node_modules (expected in dev)')
}

// 5. Print next steps
console.log('\n[Postinstall] ✅ Setup complete!')
console.log('\nNext steps:')
console.log('  1. Edit .env.production with your database credentials')
console.log('  2. Run: npm run migrate    (create database tables)')
console.log('  3. Run: npm run seed       (optional: add demo data)')
console.log('  4. Run: npm run dev        (start development)')
console.log('  5. Run: npm run build      (build for production)')
console.log('  6. Run: npm run dist       (create Windows installer)')
console.log('\nFor MySQL setup, see: scripts/setup-mysql.ps1')
console.log('For deployment guide, see: docs/deployment.md')
console.log('For network setup, see: docs/network-setup.md')