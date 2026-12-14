import { fetch_dep } from 'lib/deps.js'
import { isDir, isFile } from 'lib/fs.js'
import { exec } from 'lib/proc.js'
import { obj } from 'lib/mbedtls/api.js'

// the 3.6 LTS line (series 3.6: tools/deps.js stays on it). 4.x is a rewrite of this binding (PSA crypto, no
// entropy/ctr_drbg/dhm, split config) and ships only as .tar.bz2 with submodules: a to-do, see doc/DEPENDENCIES.md
// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "mbedtls": {
    "repo": "Mbed-TLS/mbedtls",
    "track": "release",
    "series": "3.6",
    "tag": "mbedtls-{version}",
    "version": "3.6.8",
    "url": "https://github.com/Mbed-TLS/mbedtls/releases/download/{tag}/mbedtls-{version}.tar.bz2",
    "sha256": "bc54b818e87f49c0b3281dd85d24adaede0e63b4e822e3fbd49c005a38b9595b"
  }
} /* end deps */

async function build (CC = 'gcc', CXX = 'g++') {
  const { assert, core } = lo
  const {
    chdir, mkdir, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH, readFile, writeFile
  } = core
  fetch_dep('mbedtls', deps.mbedtls)
  if (obj.some(o => !isFile(o))) {
    writeFile('deps/mbedtls/include/mbedtls/mbedtls_config.h', readFile('./mbedtls_config.h'))
    assert(chdir('deps/mbedtls') === 0)
    const status = new Int32Array(3)
    // The release ships these two generated files, but unlike its other generated files mbedtls 3.5.1's
    // library/Makefile (lines 359-361) rebuilds them whenever generate_driver_wrappers.py or its .jinja templates are
    // newer. lib/untar.js stamps every file with the time it was unpacked, so that varies from run to run, and the
    // regeneration needs python3 with jsonschema and jinja2 (an intermittent macOS CI failure, 2026-11-15). Making
    // them newer than their inputs means make never regenerates them. -c: don't create a file that isn't shipped.
    exec('touch', ['-c', 'library/psa_crypto_driver_wrappers.h', 'library/psa_crypto_driver_wrappers_no_static.c'], status)
    assert(status[0] === 0)
    // this fixes an issue using g++ to compile C code as CC should really be the C compiler, not the C++ one. need to fix
    //if (lo.core.os === 'mac') {
    //  exec('make', ['CFLAGS="-fPIC"', 'lib'], status)
    //} else {
      exec('make', [`CC=${CC}`, 'CFLAGS="-fPIC"', 'lib'], status)
    //}
    assert(status[0] === 0)
    assert(chdir('../../') === 0)
  }
}

export { build }
