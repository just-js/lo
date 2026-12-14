import { fetch_dep } from 'lib/deps.js'
import { isDir, isFile } from 'lib/fs.js'
import { exec } from 'lib/proc.js'
import { obj } from 'lib/simdutf8/api.js'

// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "simdutf": {
    "repo": "simdutf/simdutf",
    "track": "release",
    "tag": "v{version}",
    "version": "9.5.1",
    "url": "https://github.com/simdutf/simdutf/archive/refs/tags/{tag}.tar.gz",
    "sha256": "c04207d091ad016f2b770f54b27987b9180e4dc303e758b990e7573d28eefa0d"
  }
} /* end deps */

async function build () {
  const { assert, core } = lo
  const {
    chdir, mkdir, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH, readFile
  } = core
  fetch_dep('simdutf', deps.simdutf)
  if (obj.some(o => !isFile(o))) {
    assert(chdir('deps/simdutf') === 0)
    assert(exec('cmake', ['-DCMAKE_POSITION_INDEPENDENT_CODE=ON', '-B', 'build'])[0] === 0)
    assert(exec('make', ['-C', 'build', '-j', '6'])[0] === 0)
    assert(chdir('../../') === 0)
  }
}

export { build }
