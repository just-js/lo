import { fetch_dep } from 'lib/deps.js'
import { isDir, isFile } from 'lib/fs.js'
import { exec } from 'lib/proc.js'
import { obj } from 'lib/boringssl/api.js'

// BoringSSL has no releases: pinned to a commit of main
// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "boringssl": {
    "repo": "google/boringssl",
    "track": "branch",
    "branch": "main",
    "version": "a6b31b98e6b8b0760021cfbfc6a4518965346ee8",
    "url": "https://github.com/google/boringssl/archive/{version}.tar.gz",
    "sha256": "a823e4d6784517c89ea318d66caac01ebdec9699f892ed434af331bb7bd21f6f"
  }
} /* end deps */

async function build () {
  const { assert, core } = lo
  const {
    chdir, mkdir, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH, readFile
  } = core
  fetch_dep('boringssl', deps.boringssl)
  if (obj.some(o => !isFile(o))) {
    assert(chdir('deps/boringssl') === 0)
    if (lo.core.arch === 'arm64') {
      assert(exec('cmake', ['-S', '.', '-B', 'build', '-DCMAKE_OSX_ARCHITECTURES=arm64', '-DCMAKE_POSITION_INDEPENDENT_CODE=ON', '-DBUILD_SHARED_LIBS=0'])[0] === 0)
    } else {
      assert(exec('cmake', ['-DCMAKE_POSITION_INDEPENDENT_CODE=ON', '-DBUILD_SHARED_LIBS=0', '-B', 'build'])[0] === 0)
    }
    assert(exec('make', ['-C', 'build', '-j', '6', 'ssl', 'crypto'])[0] === 0)
    assert(chdir('../../') === 0)
  }
}

export { build }
