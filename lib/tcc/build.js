import { fetch_dep } from 'lib/deps.js'
import { isDir, isFile } from 'lib/fs.js'
import { exec_env, exec } from 'lib/proc.js'
import { obj } from 'lib/tcc/api.js'

// tinycc has no recent releases: pinned to a commit of its mob branch (GitHub mirror of repo.or.cz)
// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "libtcc": {
    "repo": "TinyCC/tinycc",
    "track": "branch",
    "branch": "mob",
    "version": "fb94e3a384387a7e30c21165a85a8111469996f6",
    "url": "https://github.com/TinyCC/tinycc/archive/{version}.tar.gz",
    "sha256": "9b72333385c4ad2d38012f0fb92f96aedb4793c8f3361e999774e9f2b505d6be"
  }
} /* end deps */

async function build (CC = 'gcc', CXX = 'g++') {
  const { assert } = lo
  const { chdir, mkdir, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH, readFile } = lo.core
  fetch_dep('libtcc', deps.libtcc)
  if (obj.some(o => !isFile(o))) {
    assert(chdir('deps/libtcc') === 0)
    const status = new Int32Array(3)
    let EXTRA_FLAGS = '-fPIC'
    if (lo.core.arch === 'x64') EXTRA_FLAGS += ' -mstackrealign'
    // Real CI failure under musl, not guessed: TinyCC's own ./configure
    // detects musl and prints "Perhaps you want ./configure
    // --config-musl" - without it, configure silently sets up a
    // glibc-shaped build that produces zero object files under musl
    // (`ar rcs libtcc.a` with nothing to archive, no top-level error),
    // same MUSL-env-var gating convention the top-level Makefile
    // already uses (`MUSL=1`, set by Dockerfile.alpine).
    const configureArgs = [`--extra-cflags=${EXTRA_FLAGS}`]
    if (lo.getenv('MUSL') === '1') configureArgs.push('--config-musl')
    // Real bug found interactively: TinyCC bakes CONFIG_SYSROOT/
    // CONFIG_TCCDIR into libtcc.a at *this* configure step, entirely
    // separate from the CC used to compile TinyCC's own source. Without
    // --sysroot here, the embedded tcc_compile_string()/tcc_relocate()
    // used at runtime (lib/tcc.js, lib/C.js) fall back to the compiled-in
    // default of plain "/usr/include"/"/usr/lib" for every <...> include
    // and library lookup - fine on a normal Linux host, but this sandbox
    // has no real /usr/include at all (real headers/libs live under
    // $SYSROOT instead, a musl toolchain fetched into a non-standard
    // location - see MUSL.md). Confirmed directly: `#include <stdlib.h>`
    // failed with "include file 'stdlib.h' not found" until this was
    // added. Gated on the SYSROOT env var (already exported by
    // build-module.sh) rather than hardcoded, same convention as MUSL
    // above, so this stays a no-op on a normal host where SYSROOT is unset
    // and /usr/include is real.
    const SYSROOT = lo.getenv('SYSROOT')
    if (SYSROOT) configureArgs.push(`--sysroot=${SYSROOT}`)
    exec('./configure', configureArgs, status)
    if (status[2]) console.error(`./configure killed by signal ${status[2]}`)
    assert(status[0] === 0)
    // libtcc1.a (TinyCC's own runtime helper archive - float conversion
    // shims etc., needed by tcc_relocate() at link time) was never built
    // here before - only libtcc.a (the compiler engine itself). Its
    // Makefile target depends on tcc$(EXESUF), which `make` pulls in
    // automatically as a prerequisite.
    exec('make', [`CC=${CC}`, 'clean', 'libtcc.a', 'libtcc1.a'], status)
    if (status[2]) console.error(`make libtcc.a killed by signal ${status[2]}`)
    assert(status[0] === 0)
    // Install libtcc1.a where TinyCC's own compiled-in default lib path
    // ({B}, i.e. CONFIG_TCCDIR - unaffected by --sysroot, see tcc.h)
    // expects to find it - the same location TinyCC's own upstream `make
    // install` uses, not a sandbox-specific path, so this is a no-op-safe
    // step on any host. Confirmed directly: tcc_relocate() failed with
    // "file 'libtcc1.a' not found" (and "library 'c' not found", fixed by
    // --sysroot above) before this was added.
    exec('mkdir', ['-p', '/usr/local/lib/tcc'], status)
    assert(status[0] === 0)
    exec('cp', ['libtcc1.a', '/usr/local/lib/tcc/libtcc1.a'], status)
    assert(status[0] === 0)
    assert(chdir('../../') === 0)
  }
}

export { build }
