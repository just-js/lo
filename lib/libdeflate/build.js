import { fetch } from 'lib/curl.js'
import { inflate } from 'lib/inflate.js'
import { untar } from 'lib/untar.js'
import { isDir, isFile } from 'lib/fs.js'
import { exec, exec_env } from 'lib/proc.js'
import { obj } from 'lib/libdeflate/api.js'

// cpuflags: lib/build.js CPUFLAGS (the CPU baseline lo is built for); none means the compiler default
async function build (CC, CXX, cpuflags = '') {
  const { assert, core } = lo
  const {
    chdir, mkdir, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH, readFile
  } = core
  if (!isDir('deps/libdeflate')) {
    mkdir('deps', S_IRWXU | S_IRWXG | S_IROTH | S_IXOTH)
    assert(chdir('deps') === 0)
    if (!isFile('libdeflate.tar.gz')) {
      console.log('fetching release')
      fetch('https://github.com/ebiggers/libdeflate/archive/refs/tags/v1.21.tar.gz', 
        'libdeflate.tar.gz')
    }
    const bytes = readFile('libdeflate.tar.gz')
    const dir_name = untar(inflate(bytes))
    const cwd = lo.getcwd()
    assert(lo.core.rename(`${cwd}/${dir_name}`, `${cwd}/libdeflate`) === 0)
    assert(chdir('../') === 0)
  }
//  if (obj.some(o => !isFile(o))) {
    assert(chdir('deps/libdeflate') === 0)
    assert(exec_env('cmake', ['-B', 'build'], ['CFLAGS', `-fPIC -O3 ${cpuflags}`])[0] === 0)
//    assert(exec('cmake', ['-B', 'build'])[0] === 0)
//    assert(exec('make', ['-C', 'build', '-j', '6'])[0] === 0)
    assert(exec_env('make', ['-C', 'build', '-j', '6'], ['CFLAGS', `-fPIC -O3 ${cpuflags}`])[0] === 0)
    assert(chdir('../../') === 0)
//  }
}

export { build }
