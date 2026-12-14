import { fetch_dep } from 'lib/deps.js'
import { exec } from 'lib/proc.js'
import { isFile } from 'lib/fs.js'

const { assert, getenv, core } = lo
const { read_file } = core

// sanstun (github.com/firezone/sanstun, sans-IO WireGuard in Rust) through the C ABI crate in capi/ (sanstun.h is
// its contract). Needs Rust + cargo and a C compiler (ring builds C/asm with $CC).
//   SANSTUN_REF=<commit or tag>   sanstun source to build against instead of the pinned one below, with
//   SANSTUN_SHA256=<sha256>       the checksum of its tarball (fetched into deps/sanstun)
//   CARGO=<cargo command>         default cargo
//   SANSTUN_JOBS=<n>              cargo -j (default 1)
//   CARGO_TARGET_DIR              cargo's own, default capi/target
// Delete sanstun_capi.o to rebuild (sanstun.o is the generated binding wrapper); a new pin rebuilds it.
// sanstun has no releases: pinned to a commit of main (reviewed in LO_SANSTUN.md, mother repo).
// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "sanstun": {
    "repo": "firezone/sanstun",
    "track": "branch",
    "branch": "main",
    "hold": "0.2.0 changed the API (jiff::Timestamp time, batched decapsulation): capi/ needs porting, PLAN 184",
    "version": "bc6482d53f20ae2b318a900decf3a8766be294d0",
    "url": "https://github.com/firezone/sanstun/archive/{version}.tar.gz",
    "sha256": "53bdcfe59a77b1ebef8b223973ab0c0a5b858dfdfa208044cbb3a443c684e496"
  }
} /* end deps */
const exports = [
  'st_slot_size',
  'st_interface_new', 'st_interface_free', 'st_interface_public', 'st_interface_receive',
  'st_tunnel_new', 'st_tunnel_free', 'st_tunnel_id', 'st_tunnel_is_expired', 'st_tunnel_initiate',
  'st_tunnel_handle', 'st_tunnel_handle_timeout', 'st_tunnel_poll_timeout', 'st_tunnel_poll_event',
  'st_tunnel_encapsulate', 'st_tunnel_decapsulate',
  'st_tunnel_begin_encapsulate', 'st_pending_encrypt', 'st_tunnel_begin_decapsulate', 'st_pending_decrypt',
  'st_tunnel_commit_decapsulate', 'st_slot_drop'
]

function run (cmd, args) {
  const status = new Int32Array(3)
  exec(cmd, args, status)
  assert(status[0] === 0, `${cmd} ${args.join(' ')} failed: ${status[0]}`)
}

// deps/sanstun, which capi/Cargo.toml points at: the pinned commit, or SANSTUN_REF. Returns true if it changed
function fetch_source () {
  const ref = getenv('SANSTUN_REF')
  if (!ref) return fetch_dep('sanstun', deps.sanstun)
  const sha256 = getenv('SANSTUN_SHA256')
  assert(sha256, 'SANSTUN_REF needs SANSTUN_SHA256, the checksum of its tarball')
  return fetch_dep('sanstun', { ...deps.sanstun, version: ref, sha256 })
}

// Rust's std refers to the unwinder (_Unwind_*) even with panic = abort. On musl targets the toolchain ships its own
// libunwind.a (lib/rustlib/<triple>/lib/self-contained/): link it into the object, so a .so build needs no
// libgcc_s.so.1 at run time (glibc systems have libgcc_s anyway, so nothing is added there).
function rust_unwind_lib (cargo) {
  const toolchain = cargo.find(a => a.startsWith('+'))
  const rustc = ['rustc', ...(toolchain ? [toolchain] : [])].join(' ')
  const out = `rustc-info-${core.getpid()}.txt`
  const status = new Int32Array(3)
  exec('sh', ['-c', `${rustc} --print sysroot > ${out} && ${rustc} -vV >> ${out}`], status)
  if (status[0] !== 0) return ''
  const text = new TextDecoder().decode(read_file(out))
  run('rm', ['-f', out])
  const sysroot = text.split('\n')[0].trim()
  const host = (text.match(/^host: (.*)$/m) || [])[1]
  if (!host || !host.includes('musl')) return ''
  const lib = `${sysroot}/lib/rustlib/${host}/lib/self-contained/libunwind.a`
  return isFile(lib) ? lib : ''
}

// The archive carries Rust's std and sanstun's dependencies (ring's C/asm among them). Linking it into one
// relocatable object and keeping only the C ABI global means none of it can clash with lo's or V8's symbols.
async function build () {
  if (!fetch_source() && isFile('sanstun_capi.o')) return
  const cargo = (getenv('CARGO') || 'cargo').split(' ')
  run(cargo[0], [...cargo.slice(1), 'build', '--release', '--manifest-path', 'capi/Cargo.toml',
    '-j', getenv('SANSTUN_JOBS') || '1'])
  const target_dir = getenv('CARGO_TARGET_DIR') || 'capi/target'
  const archive = `${target_dir}/release/libsanstun_capi.a`
  assert(isFile(archive), `${archive} not found`)
  const unwind = rust_unwind_lib(cargo)
  run('ld', ['-r', '-o', 'sanstun.all.o', '--whole-archive', archive, '--no-whole-archive', ...(unwind ? [unwind] : [])])
  run('objcopy', [...exports.map(s => `--keep-global-symbol=${s}`), 'sanstun.all.o', 'sanstun_capi.o'])
  run('rm', ['-f', 'sanstun.all.o'])
}

export { build }
