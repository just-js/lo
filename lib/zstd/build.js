import { fetch } from 'lib/curl.js'
import { inflate } from 'lib/inflate.js'
import { untar } from 'lib/untar.js'
import { isDir, isFile } from 'lib/fs.js'
import { exec_env } from 'lib/proc.js'
import { obj } from 'lib/zstd/api.js'

// Real zstd (Facebook, BSD/GPLv2 dual-licensed), fetched as a tarball and
// built via its own plain lib/Makefile - no ./configure step at all,
// unlike curl/openssl. Deliberately not using zstd's own "single file
// library" mechanism (build/single_file_libs/create_single_file_library.sh) -
// that's a *generator* script that concatenates the same many-file source
// tree into one amalgamated zstd.c at build time, not a pre-built
// artifact fetchable on its own, so it would mean fetching this same
// tarball anyway plus running an extra combine step for no real benefit
// here. `make libzstd.a` builds the static lib single-threaded by default
// (checked directly against the real Makefile: -DZSTD_MULTITHREAD is
// only added for the .so/-mt targets), so no pthread linkage needed,
// same simplicity as lib/lzma's -D_7ZIP_ST choice.
const ZSTD_VERSION = '1.5.7'

// cpuflags: lib/build.js CPUFLAGS (the CPU baseline lo is built for); none means the compiler default
async function build (CC, CXX, cpuflags = '') {
  const { assert, core } = lo
  const {
    chdir, mkdir, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH, readFile
  } = core
  if (!isDir('deps/zstd')) {
    mkdir('deps', S_IRWXU | S_IRWXG | S_IROTH | S_IXOTH)
    assert(chdir('deps') === 0)
    if (!isFile('zstd.tar.gz')) {
      console.log('fetching release')
      fetch(`https://codeload.github.com/facebook/zstd/tar.gz/refs/tags/v${ZSTD_VERSION}`,
        'zstd.tar.gz')
    }
    const bytes = readFile('zstd.tar.gz')
    const dir_name = untar(inflate(bytes))
    const cwd = lo.getcwd()
    assert(lo.core.rename(`${cwd}/${dir_name}`, `${cwd}/zstd`) === 0)
    assert(chdir('../') === 0)
  }
  if (obj.some(o => !isFile(o))) {
    assert(chdir('deps/zstd/lib') === 0)
    assert(exec_env('make', ['libzstd.a', '-j', '4'],
      [['CFLAGS', `-fPIC -O3 ${cpuflags}`]])[0] === 0)
    assert(chdir('../../../') === 0)
  }
}

export { build }
