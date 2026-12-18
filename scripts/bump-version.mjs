#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const version = args.find((a) => !a.startsWith('-'))

if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('Usage: node scripts/bump-version.mjs <X.Y.Z> [--dry-run]')
  process.exit(1)
}

const [major, minor, patch] = version.split('.').map(Number)
const versionCode = major * 10000 + minor * 100 + patch
const root = path.resolve(import.meta.dirname, '..')

function updateFile(relPath, transform) {
  const fullPath = path.join(root, relPath)
  const before = fs.readFileSync(fullPath, 'utf8')
  const after = transform(before)
  if (after === before) {
    console.log(`unchanged: ${relPath}`)
    return
  }
  if (!dryRun) fs.writeFileSync(fullPath, after)
  console.log(`${dryRun ? 'would update' : 'updated'}: ${relPath}`)
}

updateFile('package.json', (src) => {
  const pkg = JSON.parse(src)
  pkg.version = version
  return `${JSON.stringify(pkg, null, 2)}\n`
})

if (fs.existsSync(path.join(root, 'package-lock.json'))) {
  updateFile('package-lock.json', (src) => {
    const lock = JSON.parse(src)
    lock.version = version
    if (lock.packages?.['']) lock.packages[''].version = version
    return `${JSON.stringify(lock, null, 2)}\n`
  })
}

updateFile('android/app/build.gradle', (src) =>
  src
    .replace(/versionCode\s+\d+/, `versionCode ${versionCode}`)
    .replace(/versionName\s+"[^"]+"/, `versionName "${version}"`),
)

updateFile('ios/App/App.xcodeproj/project.pbxproj', (src) =>
  src
    .replace(/CURRENT_PROJECT_VERSION = \d+;/g, `CURRENT_PROJECT_VERSION = ${versionCode};`)
    .replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`),
)

console.log(`Version ${version} (build ${versionCode})${dryRun ? ' [dry-run]' : ''}`)
