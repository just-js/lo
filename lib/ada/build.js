import { fetch_dep } from 'lib/deps.js'
import { exec } from 'lib/proc.js'
import { isFile } from 'lib/fs.js'
import * as bindings from 'lib/ada/api.js'

// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "ada": {
    "repo": "ada-url/ada",
    "track": "release",
    "tag": "v{version}",
    "version": "4.1.1",
    "url": "https://github.com/ada-url/ada/archive/refs/tags/{tag}.tar.gz",
    "sha256": "ed818cfe260ec063e1f1d93fdafca4d158162ba515369bef085adc366a03a41c"
  }
} /* end deps */

const { core, assert } = lo
const { 
  chdir, read_file, write_file, unlink
} = core

// cpuflags: lib/build.js CPUFLAGS (the CPU baseline lo is built for); none means the compiler default
async function build (CC = 'gcc', CXX = 'g++', cpuflags = '') {
  const status = new Int32Array(3)
  // a new version replaces deps/ada: make the single-file ada.cpp/ada_c.h from it again, and recompile
  if (fetch_dep('ada', deps.ada) || !isFile('ada.cpp')) {
    if (isFile('ada_cpp.o')) unlink('ada_cpp.o')
    assert(chdir('deps/ada') === 0)
    exec('python3', ['singleheader/amalgamate.py'], status)
    assert(status[0] === 0)
    assert(chdir('../../') === 0)
    write_file('ada.cpp', read_file('deps/ada/singleheader/ada.cpp'))
    write_file('ada_c.h', read_file('deps/ada/singleheader/ada_c.h'))
  }
  const CXXARGS = CXX.split(' ')
  let obj = (bindings.obj || []).slice(0)
  if (!obj.length) return
  if (obj.some(o => !isFile(o))) {
    exec(CXXARGS[0], [...CXXARGS.slice(1), '-Ideps/ada/include', '-fPIC', '-O3', ...cpuflags.split(' ').filter(f => f), ...(lo.core.arch === 'x64' ? ['-msse4', '-msse4.2', '-mavx2'] : []), '-c', 'ada.cpp', '-o', 'ada_cpp.o', '-std=c++20'], status)
    assert(status[0] === 0)
  }
}

export { build }
