#!/usr/bin/env node
/**
 * Lightweight pre-flight checks with zero dependencies: syntax-check every
 * JavaScript module shipped or used for verification, and parse JSON metadata.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const files = []
function walk(dir, predicate) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, predicate)
    else if (predicate(full)) files.push(full)
  }
}

for (const file of ['index.js', 'client.js']) {
  if (fs.existsSync(path.join(root, file))) files.push(path.join(root, file))
}
for (const dir of ['host', 'tests', 'scripts', '.github']) {
  const full = path.join(root, dir)
  if (fs.existsSync(full)) walk(full, file => /\.(js|mjs|cjs)$/.test(file))
}
files.sort()

let failed = 0
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
  if (result.status !== 0) {
    failed++
    console.error(`SYNTAX FAIL ${path.relative(root, file)}\n${result.stderr || result.stdout}`)
  }
}
console.log(`checked ${files.length} JS files`)

const jsonFiles = [path.join(root, 'package.json'), path.join(root, 'index.json'), path.join(root, 'locale/en.json'), path.join(root, 'locale/zh.json')]
  .filter(file => fs.existsSync(file))
for (const file of jsonFiles) {
  try { JSON.parse(fs.readFileSync(file, 'utf8')) }
  catch (error) {
    failed++
    console.error(`JSON FAIL ${path.relative(root, file)}: ${error.message}`)
  }
}
console.log(`parsed ${jsonFiles.length} JSON files`)
if (failed > 0) { console.error(`${failed} check(s) failed`); process.exit(1) }
console.log('check OK')
