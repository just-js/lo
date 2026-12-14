import { fetch_dep } from 'lib/deps.js'
import { isDir, isFile } from 'lib/fs.js'
import { exec } from 'lib/proc.js'
import { obj } from 'lib/md4c/api.js'

// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "md4c": {
    "repo": "mity/md4c",
    "track": "tag",
    "tag": "v{version}",
    "version": "0.6.0",
    "url": "https://github.com/mity/md4c/archive/refs/tags/{tag}.tar.gz",
    "sha256": "4d151298125a81da3b2efa2e0eed8bdb7a9318569804e4fa4d7a2375ab83ef70"
  }
} /* end deps */

async function build () {
  const { assert, core } = lo
  const {
    chdir, mkdir, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH, readFile
  } = core
  fetch_dep('md4c', deps.md4c)
  if (obj.some(o => !isFile(o))) {
    assert(chdir('deps/md4c') === 0)
    assert(exec('cmake', ['-DBUILD_SHARED_LIBS=ON', '-B', 'build'])[0] === 0)
    assert(exec('make', ['-C', 'build', '-j', '6'])[0] === 0)
    assert(exec('cmake', ['-DBUILD_SHARED_LIBS=OFF', '-B', 'build'])[0] === 0)
    assert(exec('make', ['-C', 'build', '-j', '6'])[0] === 0)
    assert(chdir('../../') === 0)
  }
}

export { build }
