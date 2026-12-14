import { fetch_dep } from 'lib/deps.js'
import { isDir, isFile } from 'lib/fs.js'
import { exec } from 'lib/proc.js'
import { obj } from 'lib/webui/api.js'

// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "webui": {
    "repo": "webui-dev/webui",
    "track": "tag",
    "tag": "{version}",
    "version": "2.4.2",
    "url": "https://github.com/webui-dev/webui/archive/refs/tags/{tag}.tar.gz",
    "sha256": "c51967bbab472655d04e28ce1668ee4adda1f320e05f98c14f071b2cdf61228b"
  }
} /* end deps */

async function build () {
  const { assert, core } = lo
  const {
    chdir, mkdir, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH, readFile
  } = core
  fetch_dep('webui', deps.webui)
  if (obj.some(o => !isFile(o))) {
    assert(chdir('deps/webui') === 0)
    assert(exec('make', ['release'])[0] === 0)
    assert(chdir('../../') === 0)
  }
}

export { build }
