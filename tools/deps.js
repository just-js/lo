#!/usr/bin/env node
// Check lo's pinned dependencies against upstream and update them.
//
//   node tools/deps.js list                       every pinned dependency and what it tracks
//   node tools/deps.js check [name...]            what is behind upstream, and by how much (patch, minor, major)
//   node tools/deps.js update <name> [version]    pin to version (a commit for a branch), default the latest:
//                                                 downloads it, computes the SHA-256 and rewrites the pin
//   node tools/deps.js update --all [--minor]     update everything that is behind (--minor: skip major updates)
//
// The pins are the strict-JSON objects between /* deps */ and /* end deps */ in each lib/<binding>/build.js; the
// fields are described in lib/deps.js. <name> is a dependency, a binding (all of its dependencies), or binding/name
// where two bindings have a dependency of the same name (cfzlib/zlib, zlib/zlib). Set GH_TOKEN for GitHub's higher API
// rate limit. After an update, build and test the binding: a new version can need changes to its api.js. Zero
// dependencies, so it runs with any Node 20+.

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const START = '/* deps */'
const END = '/* end deps */'

// every pinned dependency: { name, binding, path, dep }
function load () {
  const all = []
  for (const binding of readdirSync(join(root, 'lib')).sort()) {
    const path = join(root, 'lib', binding, 'build.js')
    if (!existsSync(path)) continue
    const src = readFileSync(path, 'utf8')
    const start = src.indexOf(START)
    if (start < 0) continue
    const end = src.indexOf(END, start)
    if (end < 0) throw new Error(`${path}: ${START} without ${END}`)
    const block = JSON.parse(src.slice(start + START.length, end))
    for (const [name, dep] of Object.entries(block)) all.push({ name, binding, path, dep })
  }
  return all
}

// rewrite the dependency's entry in its build.js
function save ({ name, path, dep }) {
  const src = readFileSync(path, 'utf8')
  const start = src.indexOf(START) + START.length
  const end = src.indexOf(END, start)
  const block = JSON.parse(src.slice(start, end))
  block[name] = dep
  writeFileSync(path, `${src.slice(0, start)} ${JSON.stringify(block, null, 2)} ${src.slice(end)}`)
}

// the same placeholders as lib/deps.js expand()
function expand (template, dep, file = '') {
  const tag = dep.tag ? expand(dep.tag, { ...dep, tag: '' }) : ''
  return template.replaceAll('{version_}', dep.version.replaceAll('.', '_'))
    .replaceAll('{version}', dep.version).replaceAll('{tag}', tag).replaceAll('{file}', file)
}

async function github (path) {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'lo-tools-deps' }
  if (process.env.GH_TOKEN) headers.authorization = `Bearer ${process.env.GH_TOKEN}`
  const res = await fetch(`https://api.github.com/${path}`, { headers })
  if (!res.ok) throw new Error(`GitHub ${path}: ${res.status} ${res.statusText}`)
  return res.json()
}

// the version in a tag, or null if the tag doesn't fit the template or isn't a plain release (rc, beta...)
function tag_version (dep, tag) {
  const [before, after] = dep.tag.split(/\{version_?\}/)
  if (!tag.startsWith(before) || !tag.endsWith(after)) return null
  let version = tag.slice(before.length, tag.length - after.length)
  if (dep.tag.includes('{version_}')) version = version.replaceAll('_', '.')
  return /^\d+(\.\d+)*$/.test(version) ? version : null
}

const parts = version => version.split('.').map(Number)

// a pin with a series ("3.5") only moves within it
const in_series = (dep, version) => !dep.series || version === dep.series || version.startsWith(`${dep.series}.`)

function compare (a, b) {
  const x = parts(a)
  const y = parts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0)
    if (d) return d
  }
  return 0
}

// how far apart two versions are: 'major', 'minor' or 'patch'
function distance (from, to) {
  const x = parts(from)
  const y = parts(to)
  if (x[0] !== y[0]) return 'major'
  if (x[1] !== y[1]) return 'minor'
  return 'patch'
}

// the newest upstream version (a commit for a branch), and the date it was made when GitHub says
async function latest (dep) {
  if (dep.track === 'branch') {
    const c = await github(`repos/${dep.repo}/commits/${dep.branch}`)
    return { version: c.sha, date: c.commit.committer.date.slice(0, 10) }
  }
  if (dep.track === 'release' && dep.series) {
    // the newest release of one series (e.g. an LTS line: "series": "3.5"), not the newest overall
    let best = null
    for (let page = 1; page <= 10; page++) {
      const releases = await github(`repos/${dep.repo}/releases?per_page=100&page=${page}`)
      for (const r of releases) {
        if (r.draft || r.prerelease) continue
        const version = tag_version(dep, r.tag_name)
        if (version && in_series(dep, version) && (!best || compare(version, best.version) > 0)) {
          best = { version, date: r.published_at.slice(0, 10) }
        }
      }
      if (releases.length < 100) break
    }
    if (!best) throw new Error(`no release in series ${dep.series}`)
    return best
  }
  if (dep.track === 'release') {
    const r = await github(`repos/${dep.repo}/releases/latest`)
    const version = tag_version(dep, r.tag_name)
    if (!version) throw new Error(`latest release ${r.tag_name} doesn't match the tag template ${dep.tag}`)
    return { version, date: r.published_at.slice(0, 10) }
  }
  if (dep.track === 'tag') {
    // the tags API is not sorted by version: read them all and pick the highest
    let best = null
    for (let page = 1; page <= 20; page++) {
      const tags = await github(`repos/${dep.repo}/tags?per_page=100&page=${page}`)
      for (const { name } of tags) {
        const version = tag_version(dep, name)
        if (version && in_series(dep, version) && (!best || compare(version, best) > 0)) best = version
      }
      if (tags.length < 100) break
    }
    if (!best) throw new Error(`no tag matches ${dep.tag}`)
    return { version: best, date: '' }
  }
  throw new Error(`unknown track ${dep.track}`)
}

async function download (url) {
  const res = await fetch(url, { headers: { 'user-agent': 'lo-tools-deps' } })
  if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`)
  return Buffer.from(await res.arrayBuffer())
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

// the SHA-256 GitHub publishes for each asset of a release (its `digest`), by file name. Empty for a URL that isn't a
// release asset, or a release without digests
async function published (dep, url) {
  if (!url.includes(`github.com/${dep.repo}/releases/download/`)) return {}
  const tag = decodeURIComponent(url.split('/releases/download/')[1].split('/')[0])
  const r = await github(`repos/${dep.repo}/releases/tags/${tag}`)
  const digests = {}
  for (const a of r.assets) if (a.digest?.startsWith('sha256:')) digests[a.name] = a.digest.slice(7)
  return digests
}

// download url and return its SHA-256, checked against the published one when there is one
async function hash (dep, url) {
  console.log(`  ${url}`)
  const actual = sha256(await download(url))
  const expected = (await published(dep, url))[url.slice(url.lastIndexOf('/') + 1)]
  if (expected && expected !== actual) {
    throw new Error(`${url}: SHA-256 ${actual} but the release publishes ${expected}`)
  }
  if (expected) console.log('    matches the checksum the release publishes')
  return actual
}

function short (version) {
  return /^[0-9a-f]{40}$/.test(version) ? version.slice(0, 7) : version
}

// files outside lib/ that pin the same thing: em_inflate is also fetched by the Makefile and build.cmd
const ALSO = { em_inflate: ['Makefile', 'build.cmd'] }

async function update (entry, version) {
  const { name, dep } = entry
  const next = { ...dep, version }
  if (dep.files) {
    next.files = {}
    for (const file of Object.keys(dep.files)) next.files[file] = await hash(dep, expand(dep.url, next, file))
  } else if (dep.assets) {
    // one prebuilt download per target: the release's published checksums, without downloading them all
    next.assets = {}
    for (const target of Object.keys(dep.assets)) {
      const url = expand(dep.url, next, target)
      const digest = (await published(dep, url))[url.slice(url.lastIndexOf('/') + 1)]
      next.assets[target] = digest || await hash(dep, url)
      if (digest) console.log(`  ${url}: published checksum`)
    }
  } else {
    next.sha256 = await hash(dep, expand(dep.url, next))
  }
  save({ ...entry, dep: next })
  for (const file of ALSO[name] || []) {
    const path = join(root, file)
    const src = readFileSync(path, 'utf8')
    if (!src.includes(dep.version)) throw new Error(`${file} doesn't contain ${dep.version}`)
    writeFileSync(path, src.replaceAll(dep.version, version))
    console.log(`  ${file}: ${short(dep.version)} -> ${short(version)}`)
  }
  console.log(`${name}: ${short(dep.version)} -> ${short(version)} in lib/${entry.binding}/build.js`)
}

async function status (entry) {
  const { dep } = entry
  const up = await latest(dep)
  if (dep.track === 'branch') {
    return { ...up, behind: up.version !== dep.version ? 'commit' : '' }
  }
  const c = compare(up.version, dep.version)
  return { ...up, behind: c > 0 ? distance(dep.version, up.version) : '' }
}

function pick (all, names) {
  if (!names.length) return all
  // binding/name, a name (unless two bindings have it: zlib is in lib/zlib and lib/cfzlib), or a binding: all of its
  return names.flatMap(n => {
    const exact = all.filter(d => `${d.binding}/${d.name}` === n)
    if (exact.length) return exact
    const named = all.filter(d => d.name === n)
    if (named.length > 1) {
      throw new Error(`${n} is ambiguous: ${named.map(d => `${d.binding}/${d.name}`).join(', ')}`)
    }
    if (named.length) return named
    const bound = all.filter(d => d.binding === n)
    if (!bound.length) throw new Error(`no pinned dependency ${n}: see node tools/deps.js list`)
    return bound
  })
}

async function main ([command = 'check', ...args]) {
  const all = load()
  if (command === 'list') {
    for (const { name, binding, dep } of all) {
      const tracks = dep.track === 'branch' ? `${dep.branch} branch` : `${dep.track}s`
      const columns = [name.padEnd(16), short(dep.version).padEnd(12), dep.repo.padEnd(28), tracks.padEnd(16)]
      console.log(`${columns.join(' ')} lib/${binding}`)
    }
    return 0
  }
  if (command === 'check') {
    let behind = 0
    for (const entry of pick(all, args)) {
      const { name, dep } = entry
      try {
        const s = await status(entry)
        let now = s.behind ? `-> ${short(s.version)}${s.date ? ` (${s.date})` : ''}  ${s.behind}` : 'up to date'
        // a held pin is reported but not counted: it is behind on purpose
        if (s.behind && dep.hold) now += `  held: ${dep.hold}`
        else if (s.behind) behind++
        console.log(`${name.padEnd(16)} ${short(dep.version).padEnd(12)} ${now}`)
      } catch (err) {
        console.log(`${name.padEnd(16)} ${short(dep.version).padEnd(12)} error: ${err.message}`)
      }
    }
    return behind ? 1 : 0
  }
  if (command === 'update') {
    const minor_only = args.includes('--minor')
    if (args.includes('--all')) {
      for (const entry of all) {
        const s = await status(entry)
        if (!s.behind) continue
        if (entry.dep.hold) {
          const { name, dep } = entry
          console.log(`${name}: held at ${short(dep.version)} (${dep.hold}), not updating to ${short(s.version)}`)
          continue
        }
        if (minor_only && s.behind === 'major') {
          console.log(`${entry.name}: skipping major update to ${s.version}`)
          continue
        }
        await update(entry, s.version)
      }
      return 0
    }
    const [name, version] = args
    if (!name) throw new Error('update <name> [version], or update --all')
    const entries = pick(all, [name])
    // a version given for a binding applies to each of its dependencies (ts-sema and its source are one release)
    for (const entry of entries) await update(entry, version || (await latest(entry.dep)).version)
    return 0
  }
  throw new Error(`unknown command ${command}: list, check or update`)
}

main(process.argv.slice(2)).then(code => { process.exitCode = code }, err => {
  console.error(err.message)
  process.exitCode = 2
})
