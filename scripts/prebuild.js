/**
 * Pre-build script for electron-builder
 * Runs before packaging to prepare the build
 * @see electron-builder.yml:70
 */

const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

console.log('[Prebuild] Starting pre-build tasks...')

// 0. Compile the Windows printer agent (tools/printer-agent) into resources/
//    تُشحن داخل الحزمة حتى يعمل تجهيز الطابعات بلا PowerShell.
function buildPrinterAgent() {
  if (process.platform !== 'win32') return
  const root = path.join(__dirname, '..')
  const source = path.join(root, 'tools', 'printer-agent', 'PrinterAgent.cs')
  const output = path.join(root, 'resources', 'printer-agent.exe')
  if (!fs.existsSync(source)) return

  if (fs.existsSync(output)) {
    const srcTime = fs.statSync(source).mtimeMs
    const outTime = fs.statSync(output).mtimeMs
    if (outTime >= srcTime) {
      console.log('[Prebuild] printer-agent.exe is up to date')
      return
    }
  }

  const windir = process.env.WINDIR || 'C:\\Windows'
  const candidates = [
    path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ]
  const csc = candidates.find((p) => fs.existsSync(p))
  if (!csc) {
    console.warn('[Prebuild] Warning: csc.exe not found; printer agent will not be shipped')
    return
  }

  try {
    execFileSync(
      csc,
      [
        '/nologo',
        '/codepage:65001',
        '/target:exe',
        '/platform:anycpu',
        '/optimize+',
        `/out:${output}`,
        '/reference:System.dll',
        '/reference:System.Core.dll',
        '/reference:System.Management.dll',
        '/reference:System.Windows.Forms.dll',
        source,
      ],
      { stdio: 'inherit' }
    )
    console.log('[Prebuild] printer-agent.exe compiled')
  } catch (err) {
    console.warn('[Prebuild] Warning: printer agent compilation failed:', err.message)
  }
}

buildPrinterAgent()

// 1. Ensure resources directory exists
const resourcesDir = path.join(__dirname, '..', 'resources')
if (!fs.existsSync(resourcesDir)) {
  fs.mkdirSync(resourcesDir, { recursive: true })
  console.log('[Prebuild] Created resources directory')
}

// 2. Create a default icon if not exists (placeholder)
const iconPath = path.join(resourcesDir, 'icon.ico')
if (!fs.existsSync(iconPath)) {
  console.warn('[Prebuild] Warning: icon.ico not found in resources/. Using default Electron icon.')
  console.warn('[Prebuild] Please add a proper icon.ico file for production builds.')
}

// 3. Verify critical files exist
const criticalFiles = [
  'out/main/index.js',
  'out/preload/index.js',
  'out/renderer/index.html',
]

for (const file of criticalFiles) {
  const fullPath = path.join(__dirname, '..', file)
  if (!fs.existsSync(fullPath)) {
    console.warn(`[Prebuild] Warning: ${file} not found. Run 'npm run build' first.`)
  }
}

// 4. Create version file for runtime reference
const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf-8'))
const versionInfo = {
  version: packageJson.version,
  buildDate: new Date().toISOString(),
  nodeVersion: process.version,
  platform: process.platform,
  arch: process.arch,
}
fs.writeFileSync(
  path.join(__dirname, '..', 'out', 'version.json'),
  JSON.stringify(versionInfo, null, 2)
)
console.log('[Prebuild] Created version.json')

// 5. Clean up development files from out/
const devFilesToRemove = [
  'out/main/*.map',
  'out/preload/*.map',
  'out/renderer/*.map',
]

console.log('[Prebuild] Pre-build tasks completed.')