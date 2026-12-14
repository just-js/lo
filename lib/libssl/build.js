import { fetch_dep } from 'lib/deps.js'
import { isFile } from 'lib/fs.js'
import { exec_env, exec } from 'lib/proc.js'
import { obj } from 'lib/libssl/api.js'

// an LTS line, supported until April 2030 (series 3.5: tools/deps.js stays on it): the releases between LTS lines only
// get 13 months of security fixes. The exception to tracking the latest release, see doc/DEPENDENCIES.md
// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "openssl": {
    "repo": "openssl/openssl",
    "track": "release",
    "series": "3.5",
    "tag": "openssl-{version}",
    "version": "3.5.10",
    "url": "https://github.com/openssl/openssl/releases/download/{tag}/openssl-{version}.tar.gz",
    "sha256": "809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03"
  }
} /* end deps */

// cpuflags: lib/build.js CPUFLAGS (the CPU baseline lo is built for); none means the compiler default
async function build (CC, CXX, cpuflags = '') {
  // obj is only set for a static build (SSL_STATIC=1): nothing to do when linking the system OpenSSL
  if (!obj.length) return
  const { assert, core } = lo
  const { chdir } = core
  fetch_dep('openssl', deps.openssl)
  if (obj.some(o => !isFile(o))) {
    assert(chdir('deps/openssl') === 0)
    //const ssl_opts = 'shared no-zlib no-ssl no-tls1 no-dtls no-aria no-bf no-blake2 no-camellia no-cast no-chacha no-cmac no-des no-idea no-mdc2 no-ocb no-poly1305 no-rc2 no-scrypt no-seed no-siphash no-sm3 no-sm4 no-whirlpool no-afalgeng no-deprecated no-capieng no-cms no-comp no-dgram'
    const ssl_opts = 'shared no-zlib no-ssl no-tls1 no-dtls no-aria no-bf no-blake2 no-camellia no-cast no-cmac no-des no-idea no-mdc2 no-ocb no-rc2 no-scrypt no-seed no-siphash no-sm3 no-sm4 no-whirlpool no-afalgeng no-deprecated no-capieng no-cms no-comp no-dgram'
    assert(exec_env('./config', ssl_opts.split(' '), [['CFLAGS', `-fPIC ${cpuflags} ${lo.core.arch === 'x64' ? '-m64 ' : ''}-O3`]])[0] === 0)
    assert(exec('make', ['clean'])[0] === 0)
    assert(exec_env('make', ['-j', '4'], [['CFLAGS', `-fPIC ${cpuflags} ${lo.core.arch === 'x64' ? '-m64 ' : ''}-O3`]])[0] === 0)
    assert(chdir('../../') === 0)
  }
}

export { build }
