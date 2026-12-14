import { fetch } from 'lib/curl.js'
import { inflate } from 'lib/inflate.js'
import { untar } from 'lib/untar.js'
import { is_dir, is_file, mkdir_all_safe, rmdir_all, readdir_sync } from 'lib/fs.js'
import { exec } from 'lib/proc.js'

// Pinned, verified sources for the bindings' build.js scripts. They run in the binding's directory (lib/<name>), so
// paths here are relative to it

const { assert, core } = lo
const { chdir, read_file, write_file, rename, unlink } = core

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

// in JS because the bootstrap runtime has no libssl, and the command line tool differs per platform
function sha256 (bytes) {
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ])
  const w = new Uint32Array(64)
  function block (view, off) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + (i * 4))
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]
      const y = w[i - 2]
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)
      w[i] = w[i - 16] + s0 + w[i - 7] + s1
    }
    let [a, b, c, d, e, f, g, k] = h
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const t1 = (k + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0
      k = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b
      b = a
      a = (t1 + t2) | 0
    }
    h[0] += a
    h[1] += b
    h[2] += c
    h[3] += d
    h[4] += e
    h[5] += f
    h[6] += g
    h[7] += k
  }
  const { length } = bytes
  const whole = length - (length % 64)
  const view = new DataView(bytes.buffer, bytes.byteOffset, length)
  for (let off = 0; off < whole; off += 64) block(view, off)
  // the rest, then 0x80, zeros and the length in bits
  const rest = length - whole
  const tail = new Uint8Array(rest < 56 ? 64 : 128)
  tail.set(bytes.subarray(whole))
  tail[rest] = 0x80
  const tail_view = new DataView(tail.buffer)
  tail_view.setUint32(tail.length - 8, Math.floor(length / 0x20000000))
  tail_view.setUint32(tail.length - 4, (length << 3) >>> 0)
  for (let off = 0; off < tail.length; off += 64) block(tail_view, off)
  return Array.from(h).map(v => v.toString(16).padStart(8, '0')).join('')
}

function has_hash (path, hash) {
  return is_file(path) && sha256(read_file(path)) === hash
}

// Make sure path is the file at url with this sha256, downloading it if it is missing or different.
// Returns true if it was downloaded
function fetch_file (url, path, hash) {
  if (has_hash(path, hash)) return false
  console.log(`fetching ${url}`)
  const tmp_path = `${path}.tmp`
  fetch(url, tmp_path)
  const actual = sha256(read_file(tmp_path))
  if (actual !== hash) {
    unlink(tmp_path)
    throw new Error(`checksum of ${url} does not match\n  expected ${hash}\n  actual   ${actual}`)
  }
  assert(rename(tmp_path, path) === 0)
  return true
}

// Make sure deps/<name> is the source from the .tar.gz (or .tar.bz2) at url with this sha256. deps/<name>.sha256
// records what is there: when it is different (a new version) or missing, deps/<name> is deleted and replaced, with
// anything built in it. Returns true if it was replaced
function fetch_source (name, url, hash) {
  const dir = `deps/${name}`
  const stamp = `${dir}.sha256`
  if (is_dir(dir) && is_file(stamp) && decoder.decode(read_file(stamp)).trim() === hash) return false
  mkdir_all_safe('deps')
  // a .tar.gz, or a .tar.bz2 (some projects only release those, e.g. mbedtls)
  const ext = url.split('?')[0].endsWith('.tar.bz2') ? 'tar.bz2' : 'tar.gz'
  const archive = `${dir}.${ext}`
  fetch_file(url, archive, hash)
  if (is_file(stamp)) unlink(stamp)
  rmdir_all(dir)
  assert(chdir('deps') === 0)
  let top_dir
  if (ext === 'tar.bz2') {
    // lo has no bzip2 decoder, and release tarballs like mbedtls's are PAX archives without directory entries, which
    // lib/untar.js doesn't handle: use the bzip2 and tar commands, into an empty directory, and take its one entry
    const tmp = `.${name}.tmp`
    rmdir_all(tmp)
    mkdir_all_safe(tmp)
    const status = new Int32Array(3)
    exec('bzip2', ['-dkf', `${name}.tar.bz2`], status)
    assert(status[0] === 0, `bzip2 -dkf ${name}.tar.bz2 failed: ${name} needs the bzip2 command`)
    exec('tar', ['-xf', `${name}.tar`, '-C', tmp], status)
    unlink(`${name}.tar`)
    assert(status[0] === 0, `tar -xf ${name}.tar failed`)
    const entries = readdir_sync(tmp, [], { recursive: false })
    assert(entries.length === 1, `${name}: expected one top directory in the archive, found ${entries.length}`)
    assert(rename(`${tmp}/${entries[0].name}`, name) === 0)
    rmdir_all(tmp)
    top_dir = name
  } else {
    top_dir = untar(inflate(read_file(`${name}.tar.gz`)))
  }
  if (top_dir !== name) assert(rename(top_dir, name) === 0)
  assert(chdir('../') === 0)
  // last, so an interrupted run starts again
  write_file(stamp, encoder.encode(`${hash}\n`))
  return true
}

// The pins: each binding's build.js has one strict-JSON object between /* deps */ and /* end deps */, one entry per
// dependency, which tools/deps.js reads and rewrites (`node tools/deps.js check`). An entry:
//   repo     GitHub owner/name, where tools/deps.js looks for new versions
//   track    "release" (GitHub releases), "tag" (tags) or "branch" (the head of `branch`; version is a commit)
//   tag      the tag for a version, e.g. "v{version}" (release and tag)
//   version  the version, or the commit for a branch
//   series   optional: tools/deps.js only moves the pin within this series, e.g. "3.5" for an LTS line
//   hold     optional: why the pin stays where it is; tools/deps.js reports newer versions but doesn't count or
//            apply them
//   url      where to download it: {version}, {version_} (dots as underscores), {tag} and {file} are replaced
//   sha256   the checksum of the .tar.gz (or .tar.bz2: needs the bzip2 command) at url, extracted to deps/<name>
//   files    or: { "<file>": sha256 } for single files, each downloaded to <file>, with {file} in url
//   dir      for files: the directory they go in (default the current one)
// Placeholders in a template
function expand (template, dep, file = '') {
  const tag = dep.tag ? expand(dep.tag, { ...dep, tag: '' }) : ''
  return template.replaceAll('{version_}', dep.version.replaceAll('.', '_'))
    .replaceAll('{version}', dep.version).replaceAll('{tag}', tag).replaceAll('{file}', file)
}

// The dependencies this process put in place, name -> version (a commit shortened): lib/build.js puts them in the
// runtime's main.h, which makes lo.version.deps. A build.js only calls fetch_dep for what it uses: libssl's doesn't
// when linking the system OpenSSL, so it isn't listed then
const used = new Map()

function record_dep (name, version) {
  used.set(name, /^[0-9a-f]{40}$/.test(version) ? version.slice(0, 7) : version)
}

// Make sure the dependency `name` described by its deps entry is in place: a source tree in deps/<name>, or single
// files in the current directory. Returns true if anything was downloaded
function fetch_dep (name, dep) {
  record_dep(name, dep.version)
  if (dep.files) {
    let fetched = false
    if (dep.dir) mkdir_all_safe(dep.dir)
    for (const [file, hash] of Object.entries(dep.files)) {
      if (fetch_file(expand(dep.url, dep, file), dep.dir ? `${dep.dir}/${file}` : file, hash)) fetched = true
    }
    return fetched
  }
  return fetch_source(name, expand(dep.url, dep), dep.sha256)
}

export { sha256, fetch_file, fetch_source, fetch_dep, expand, record_dep, used }
