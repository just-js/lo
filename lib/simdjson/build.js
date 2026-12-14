// fetches simdjson's single-header amalgamation (simdjson.h + simdjson.cpp) at
// the pinned version and compiles it, plus the C wrappers in escape.cpp
import { fetch_dep } from 'lib/deps.js'
import { isFile } from 'lib/fs.js'
import { exec } from 'lib/proc.js'

// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "simdjson": {
    "repo": "simdjson/simdjson",
    "track": "release",
    "tag": "v{version}",
    "version": "5.4.1",
    "url": "https://raw.githubusercontent.com/simdjson/simdjson/{tag}/singleheader/{file}",
    "dir": "deps/simdjson",
    "files": {
      "simdjson.h": "c2bd73e053456b3095dfa583c599ae223c17a5c980932ba3ab9b2ff8ddf48560",
      "simdjson.cpp": "f22871a7a0205bceb721620015e616bfad571f110f1b35e4bc1c65d459c55302"
    }
  }
} /* end deps */

// cpuflags: lib/build.js CPUFLAGS (the CPU baseline lo is built for); none means the compiler default
async function build (CC = 'gcc', CXX = 'g++', cpuflags = '') {
  const { assert, core } = lo
  const { unlink } = core
  const dir = deps.simdjson.dir
  // a new version: compile simdjson.cpp again
  if (fetch_dep('simdjson', deps.simdjson) && isFile(`${dir}/simdjson.o`)) unlink(`${dir}/simdjson.o`)
  const CXXARGS = CXX.split(' ')
  const FLAGS = ['-fPIC', '-O3', ...cpuflags.split(' ').filter(f => f), '-std=c++20', '-DNDEBUG']
  if (!isFile(`${dir}/simdjson.o`)) {
    assert(exec(CXXARGS[0], [...CXXARGS.slice(1), ...FLAGS, '-c', '-o', `${dir}/simdjson.o`,
      `${dir}/simdjson.cpp`])[0] === 0)
  }
  assert(exec(CXXARGS[0], [...CXXARGS.slice(1), ...FLAGS, `-I${dir}`, '-I.', '-c', '-o', 'escape.o',
    'escape.cpp'])[0] === 0)
}

export { build }
