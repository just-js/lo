import { fetch_dep } from 'lib/deps.js'
import { isDir, isFile } from 'lib/fs.js'
import { exec, exec_env } from 'lib/proc.js'
import { obj } from 'lib/libdeflate/api.js'

// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "libdeflate": {
    "repo": "ebiggers/libdeflate",
    "track": "release",
    "tag": "v{version}",
    "version": "1.27",
    "url": "https://github.com/ebiggers/libdeflate/archive/refs/tags/{tag}.tar.gz",
    "sha256": "ba2050017be82bac2b18b0bb0e27f1991fc2365cbe5ad5582e05371c617ab1cb"
  }
} /* end deps */

// cpuflags: lib/build.js CPUFLAGS (the CPU baseline lo is built for); none means the compiler default
async function build (CC, CXX, cpuflags = '') {
  const { assert, core } = lo
  const {
    chdir, mkdir, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH, readFile
  } = core
  fetch_dep('libdeflate', deps.libdeflate)
//  if (obj.some(o => !isFile(o))) {
    assert(chdir('deps/libdeflate') === 0)
    assert(exec_env('cmake', ['-B', 'build'], [['CFLAGS', `-fPIC -O3 ${cpuflags}`]])[0] === 0)
//    assert(exec('cmake', ['-B', 'build'])[0] === 0)
//    assert(exec('make', ['-C', 'build', '-j', '6'])[0] === 0)
    assert(exec_env('make', ['-C', 'build', '-j', '6'], [['CFLAGS', `-fPIC -O3 ${cpuflags}`]])[0] === 0)
    assert(chdir('../../') === 0)
//  }
}

export { build }
