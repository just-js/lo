import { fetch_dep, fetch_file, expand, record_dep } from 'lib/deps.js'
import { exec } from 'lib/proc.js'
import { inflate } from 'lib/inflate.js'
import { untar } from 'lib/untar.js'
import { isDir, isFile, readdir_sync } from 'lib/fs.js'

const { assert, getenv, core } = lo
const { chdir, mkdir, read_file, write_file, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH } = core

// Bun's TypeScript checker as a static library: github.com/just-js/ts-sema (README.md there has the requirements and
// build options). Where the archive comes from:
//   TS_SEMA_A=<path to libts_sema.a>   a local build (ts-sema's dist/, which also has ts_sema.h)
//   default                            the prebuilt release asset ts-sema-<target>.tar.gz of the pinned release, for
//                                      this platform's Rust target (TS_SEMA_TARGET overrides)
//   TS_SEMA_REF + TS_SEMA_SHA256       another release (or with TS_SEMA_SOURCE, a commit) and the checksum of what is
//                                      downloaded for it
//   TS_SEMA_SOURCE=1                   ts-sema's source tarball (the pinned release, or TS_SEMA_REF), built in
//                                      deps/ with its own build.js (Node 22+, Rust nightly + cargo, a C compiler, ~3 GB
//                                      of memory for rustc). TS_SEMA_BUILD_ARGS is passed to it, e.g. "--jobs 1 --nice 19".
// Downloads and builds stay in deps/ and are reused. Delete ts_sema.o to pick up a new archive.
const dir_mode = S_IRWXU | S_IRWXG | S_IROTH | S_IXOTH

// the pinned release: its per-target assets (checksums from the release's published digests) and its source
// the pinned sources: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "ts-sema": {
    "repo": "just-js/ts-sema",
    "track": "release",
    "tag": "{version}",
    "version": "0.0.5",
    "url": "https://github.com/just-js/ts-sema/releases/download/{tag}/ts-sema-{file}.tar.gz",
    "assets": {
      "aarch64-apple-darwin": "ac57b601c8af803fe39dd6bd9c0e2746e310ed3bd0ab9dddd6bfd744cd2e72b6",
      "aarch64-unknown-linux-gnu": "639a99a38a0ddcfef20ceeec8c1765b7040b2d32215434d87e9676bb78345572",
      "aarch64-unknown-linux-musl": "c9f5991572abc75f5ffab1c5131785ad883cf3a6c0f1ccff595afdfcbcca5c20",
      "x86_64-apple-darwin": "b26941e11d18ab2faefbddff4fc4e62fcd88b3d666270ef5360ea34d6db7ea10",
      "x86_64-unknown-linux-gnu": "08d34e66ec4a3180b700b1165acd360214f68e7d467fc323327f915ecb07f4ef",
      "x86_64-unknown-linux-musl": "e49d4169a8bb862699319746b22b0b6f0f5c3c27bdfa032a02cd75b12fcecf96"
    }
  },
  "ts-sema-source": {
    "repo": "just-js/ts-sema",
    "track": "release",
    "tag": "{version}",
    "version": "0.0.5",
    "url": "https://github.com/just-js/ts-sema/archive/refs/tags/{tag}.tar.gz",
    "sha256": "c8b1fbf6b3fd084e6ac2276e4204dc814cbb4d552b80235644a12e481fe99e78"
  }
} /* end deps */

// The Rust target triple of the release asset for this platform: lo's os/arch, and musl when lo is built with MUSL=1.
function rust_target () {
  const arch = { x64: 'x86_64', arm64: 'aarch64' }[core.arch]
  if (!arch) throw new Error(`no ts-sema build for arch ${core.arch}`)
  if (core.os === 'mac') return `${arch}-apple-darwin`
  if (core.os === 'linux') return `${arch}-unknown-linux-${getenv('MUSL') === '1' ? 'musl' : 'gnu'}`
  throw new Error(`no ts-sema build for os ${core.os}`)
}

// The asset holds one directory, ts-sema-<target>/, unpacked into a fresh deps/ts-sema-<ref>/. (lib/untar.js empties
// and recreates its first directory if it exists, so it only ever runs where that directory is new.)
function fetch_release (ref, target, sha256) {
  const parent = `deps/ts-sema-${ref}`
  const dir = `${parent}/ts-sema-${target}`
  if (isDir(dir)) return dir
  assert(sha256, `no checksum for the ts-sema ${ref} asset for ${target}`)
  mkdir('deps', dir_mode)
  mkdir(parent, dir_mode)
  assert(chdir(parent) === 0)
  const dep = deps['ts-sema']
  fetch_file(expand(dep.url, { ...dep, version: ref }, target), 'asset.tar.gz', sha256)
  const top = untar(inflate(read_file('asset.tar.gz')))
  const status = new Int32Array(3)
  exec('rm', ['-f', 'asset.tar.gz'], status)
  assert(chdir('../../') === 0)
  assert(top === `ts-sema-${target}/`, `unexpected top directory in the ts-sema asset: ${top}`)
  return dir
}

// the source in deps/ts-sema-source (the pinned release, or ref with its sha256), built with its own build.js
function fetch_and_build (ref, sha256, args) {
  const status = new Int32Array(3)
  const dep = deps['ts-sema-source']
  const changed = fetch_dep('ts-sema-source', ref ? { ...dep, version: ref, sha256, url: `https://github.com/just-js/ts-sema/archive/${ref}.tar.gz` } : dep)
  if (!changed && isDir('deps/ts-sema-source/dist')) return 'deps/ts-sema-source/dist'
  assert(chdir('deps/ts-sema-source') === 0)
  exec('node', ['build.js', ...args], status)
  assert(status[0] === 0, `ts-sema build.js failed: ${status[0]}`)
  assert(chdir('../../') === 0)
  return 'deps/ts-sema-source/dist'
}

// The archive carries Rust's std, mimalloc and Bun's stand-ins for its native C/C++ symbols (mi_*, highway_*,
// compiler-rt builtins, ...), and refers to more of Bun's C/C++ side from code the checker never reaches, so the
// final link needs --gc-sections (lo's runtimes have it). Linking it into one relocatable object and keeping only the
// C ABI global means none of that can clash with lo's or V8's own symbols.
async function build () {
  // lo.version.deps: the release linked (a local TS_SEMA_A build has no version to report)
  if (!getenv('TS_SEMA_A')) record_dep('ts-sema', getenv('TS_SEMA_REF') || deps['ts-sema'].version)
  if (isFile('ts_sema.o') && isFile('ts_sema.h')) return
  let dist
  const local = getenv('TS_SEMA_A')
  if (local) {
    if (!isFile(local)) throw new Error(`TS_SEMA_A: ${local} not found`)
    dist = local.slice(0, local.lastIndexOf('/')) || '.'
  } else {
    const ref = getenv('TS_SEMA_REF')
    const sha256 = getenv('TS_SEMA_SHA256')
    assert(!ref || sha256, 'TS_SEMA_REF needs TS_SEMA_SHA256, the checksum of what is downloaded for it')
    if (getenv('TS_SEMA_SOURCE') === '1') {
      dist = fetch_and_build(ref, sha256, (getenv('TS_SEMA_BUILD_ARGS') || '').split(' ').filter(Boolean))
    } else {
      const target = getenv('TS_SEMA_TARGET') || rust_target()
      const dep = deps['ts-sema']
      dist = fetch_release(ref || dep.version, target, ref ? sha256 : dep.assets[target])
    }
  }
  const archive = local || `${dist}/libts_sema.a`
  write_file('ts_sema.h', read_file(`${dist}/ts_sema.h`))
  if (core.os === 'mac') return link_mac(archive)
  const status = new Int32Array(3)
  exec('ld', ['-r', '-o', 'ts_sema.all.o', '--whole-archive', archive], status)
  assert(status[0] === 0)
  // A PGO build's .llvm.call-graph-profile sections come out of GNU `ld -r` with sh_entsize 0, which lld rejects
  // ("invalid sh_entsize"). Dropping them only loses lld's call-graph function ordering.
  exec('objcopy', [...keep.map(s => `--keep-global-symbol=${s}`),
    '--remove-section=.llvm.call-graph-profile', 'ts_sema.all.o', 'ts_sema.o'], status)
  assert(status[0] === 0)
  exec('rm', ['-f', 'ts_sema.all.o'], status)
}

// The C ABI: the only globals left in ts_sema.o.
const keep = ['bun_sema_check', 'bun_sema_free', 'bun_sema_set_libs', 'bun_sema_builtin_lib']

// macOS: Apple's ld has no --whole-archive and there is no GNU objcopy. The members are extracted and linked into
// one relocatable object, and -exported_symbol keeps the C ABI global and makes every other global private, which is
// what objcopy --keep-global-symbol does on Linux. Hiding them is required here, not only tidy: a macOS executable
// exports all its globals and -dead_strip keeps whatever is exported, so the Bun code the checker never reaches
// (and its undefined symbols) would stay. -dead_strip can only remove single functions from an object marked
// MH_SUBSECTIONS_VIA_SYMBOLS, and ld -r marks its output only when every input is: the aarch64 archive's
// compiler-rt lse_* atomics (assembly, referenced by nothing in it; checked on ts-sema 0.0.4) are not, so members
// without the flag are left out.
function link_mac (archive) {
  const status = new Int32Array(3)
  const dir = 'ts_sema.objs'
  const list = 'ts_sema.objs.txt'
  exec('rm', ['-rf', dir, list], status)
  mkdir(dir, dir_mode)
  assert(chdir(dir) === 0)
  exec('ar', ['x', archive.startsWith('/') ? archive : `../${archive}`], status)
  assert(chdir('..') === 0)
  assert(status[0] === 0, `ar x ${archive} failed: ${status[0]}`)
  const objs = []
  for (const entry of readdir_sync(dir)) {
    if (!entry.isFile) continue
    const path = `${dir}/${entry.name}`
    const bytes = read_file(path)
    if (bytes.length < 32) continue
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (view.getUint32(0, true) !== 0xfeedfacf) continue // MH_MAGIC_64; skips the symbol table member
    if (!(view.getUint32(24, true) & 0x2000)) { // MH_SUBSECTIONS_VIA_SYMBOLS
      console.log(`ts_sema: leaving out ${entry.name} (not MH_SUBSECTIONS_VIA_SYMBOLS)`)
      continue
    }
    objs.push(path)
  }
  assert(objs.length > 0, `no objects in ${archive}`)
  write_file(list, new TextEncoder().encode(`${objs.join('\n')}\n`))
  const arch = { arm64: 'arm64', x64: 'x86_64' }[core.arch]
  exec('ld', ['-r', '-arch', arch, '-o', 'ts_sema.o', '-filelist', list,
    ...keep.flatMap(s => ['-exported_symbol', `_${s}`])], status)
  assert(status[0] === 0, `ld -r for ts_sema.o failed: ${status[0]}`)
  exec('rm', ['-rf', dir, list], status)
}

export { build }
