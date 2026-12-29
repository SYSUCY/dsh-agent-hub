#!/usr/bin/env node
/**
 * Build the DSH plugin-market index (format 1) at the repository root from
 * package.json, locale metadata and icon.svg. The index is hosted as a static
 * JSON file (for example raw.githubusercontent.com or GitHub Pages).
 *
 * Usage: node scripts/build-market-index.mjs [--timestamp=<unix-seconds>]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const en = JSON.parse(fs.readFileSync(path.join(root, 'locale/en.json'), 'utf8')).meta || {}
const zh = JSON.parse(fs.readFileSync(path.join(root, 'locale/zh.json'), 'utf8')).meta || {}
const icon = fs.readFileSync(path.join(root, 'icon.svg')).toString('base64')
const iconUrl = `data:image/svg+xml;base64,${icon}`
if (Buffer.from(icon, 'base64').length > 32 * 1024) throw new Error('inline icon exceeds the 32 KiB market limit')

const argTimestamp = process.argv.find(arg => arg.startsWith('--timestamp='))
const indexPath = path.join(root, 'index.json')
let publishTimestamp = Math.floor(Date.now() / 1000)
if (argTimestamp) publishTimestamp = Number(argTimestamp.split('=')[1])
else if (fs.existsSync(indexPath)) {
  try {
    const previous = JSON.parse(fs.readFileSync(indexPath, 'utf8'))
    const prevVersion = previous?.plugins?.[0]?.versions?.find?.(item => item.version === pkg.version)
    if (prevVersion?.publishTimestamp) publishTimestamp = prevVersion.publishTimestamp
  } catch { /* rebuild from scratch */ }
}
if (!Number.isInteger(publishTimestamp) || publishTimestamp <= 0) throw new Error('invalid publishTimestamp')

const repository = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || ''
const repoUrl = repository.replace(/^git\+/, '').replace(/\.git$/, '')

const index = {
  format: 1,
  title: { en: 'Agent Hub index', zh: 'Agent Hub 插件索引' },
  description: {
    en: 'Plugin index for Agent Hub and related DSH plugins.',
    zh: 'Agent Hub 及相关 DSH 插件的插件索引。',
  },
  plugins: [{
    name: pkg.name,
    title: { en: en.title || pkg.name, zh: zh.title || en.title || pkg.name },
    description: { en: en.description || pkg.description || '', zh: zh.description || en.description || pkg.description || '' },
    icon: iconUrl,
    author: pkg.author || '',
    homepage: pkg.homepage || repoUrl,
    repository: { url: repoUrl },
    versions: [{
      version: pkg.version,
      publishTimestamp,
      source: { type: 'npm' },
      engines: { dsh: pkg.engines?.dsh || '*' },
    }],
  }],
}
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n')
console.log(`wrote index.json for ${pkg.name}@${pkg.version} (engines.dsh=${pkg.engines?.dsh}, timestamp=${publishTimestamp})`)
