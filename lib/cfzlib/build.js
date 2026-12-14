import { fetch_dep } from 'lib/deps.js'
import { isDir, isFile } from 'lib/fs.js'
import { exec, exec_env } from 'lib/proc.js'
import { obj } from 'lib/cfzlib/api.js'

// Cloudflare's zlib fork has no releases: pinned to a commit of its default branch, gcc.amd64
// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "zlib": {
    "repo": "cloudflare/zlib",
    "track": "branch",
    "branch": "gcc.amd64",
    "version": "3944b7d59cf50aa144d8bba69809edea072161d4",
    "url": "https://github.com/cloudflare/zlib/archive/{version}.tar.gz",
    "sha256": "028eef8def7130ab62e8144502c75ed0cc0567d2045e937ec159c43f560ad86b"
  }
} /* end deps */

// cpuflags: lib/build.js CPUFLAGS (the CPU baseline lo is built for); none means the compiler default
async function build (CC, CXX, cpuflags = '') {
  const { assert, core } = lo
  const {
    chdir, mkdir, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH, readFile
  } = core
  fetch_dep('zlib', deps.zlib)
  if (obj.some(o => !isFile(o))) {
    assert(chdir('deps/zlib') === 0)
    // todo: --64 fails on raspberry pi for some reason
//    assert(exec_env('./configure', ['--static', '--const', '--64'], [['CFLAGS', '-fPIC -mtune=native -m64 -O3']])[0] === 0)
    assert(exec_env('./configure', ['--static', '--const'], [['CFLAGS', `-fPIC ${cpuflags} -O3 -Doff64_t=__off64_t`]])[0] === 0)
    assert(exec('make', ['-j', '4'])[0] === 0)
    assert(chdir('../../') === 0)
  }
}

export { build }
