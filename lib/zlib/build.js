import { fetch_source } from 'lib/deps.js'
import { isFile } from 'lib/fs.js'
import { exec, exec_env } from 'lib/proc.js'
import { obj } from 'lib/zlib/api.js'

// zlib-ng
const VERSION = '2.3.3'
const SHA256 = 'f9c65aa9c852eb8255b636fd9f07ce1c406f061ec19a2e7d508b318ca0c907d1'

// cpuflags: lib/build.js CPUFLAGS (the CPU baseline lo is built for); none means the compiler default
async function build (CC, CXX, cpuflags = '') {
  // obj is only set for a static build (ZLIB_STATIC=1)
  if (!obj.length) return
  const { assert, core } = lo
  const { chdir } = core
  fetch_source('zlib', `https://github.com/zlib-ng/zlib-ng/archive/refs/tags/${VERSION}.tar.gz`, SHA256)
  if (obj.some(o => !isFile(o))) {
    assert(chdir('deps/zlib') === 0)
    assert(exec_env('./configure', ['--zlib-compat', '--static', '--without-gzfileops'], [['CFLAGS', `-fPIC ${cpuflags} -O3 -fvisibility=hidden`]])[0] === 0)
    //assert(exec_env('./configure', [], [['CFLAGS', '-fPIC -mtune=native -m64 -O3']])[0] === 0)
//    assert(exec('make', ['clean'])[0] === 0)
    assert(exec('make', ['-j', '4'])[0] === 0)
    assert(chdir('../../') === 0)
  }
}

export { build }
