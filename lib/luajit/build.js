import { fetch_dep } from 'lib/deps.js'
import { isDir, isFile } from 'lib/fs.js'
import { exec, exec_env } from 'lib/proc.js'
import { obj } from 'lib/luajit/api.js'

// LuaJIT 2.1 is a rolling release: pinned to a commit of the v2.1 branch
// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "luajit": {
    "repo": "LuaJIT/LuaJIT",
    "track": "branch",
    "branch": "v2.1",
    "version": "b82d612fe6d4d9901e63cb9fb9d7ddd201b03180",
    "url": "https://github.com/LuaJIT/LuaJIT/archive/{version}.tar.gz",
    "sha256": "f3d3ac2702e8fac5e7db30d8ac8092e5180113f769d6f5ae0ac88d1f79c2ae9e"
  }
} /* end deps */

// cpuflags: lib/build.js CPUFLAGS (the CPU baseline lo is built for); none means the compiler default
async function build (CC, CXX, cpuflags = '') {
  const { assert, core, getenv } = lo
  const {
    chdir, mkdir, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH, readFile, unlink, os
  } = core
  fetch_dep('luajit', deps.luajit)
  if (obj.some(o => !isFile(o))) {
    const C_FLAGS = [
      '-fPIC', 
      '-O3', 
      ...cpuflags.split(' ').filter(f => f),
    ]
    assert(chdir('deps/luajit') === 0)
    assert(exec('make', ['clean'])[0] === 0)
    assert(exec_env('make', ['-j', '4', 'BUILDMODE=static'], [[
      'CFLAGS', 
      `${C_FLAGS.join(' ')}`]])[0] === 0)
    assert(chdir('../../') === 0)
  }
}

export { build }
