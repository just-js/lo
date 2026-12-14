import { fetch_dep } from 'lib/deps.js'
import { isFile } from 'lib/fs.js'
import { exec, exec_env } from 'lib/proc.js'
import { obj } from 'lib/duckdb/api.js'

// the release's source tarball (was a git clone of the tag), amalgamated and compiled to deps/duckdb/duckdb.o.
// There is no .git in a tarball: OVERRIDE_GIT_DESCRIBE gives duckdb's scripts the version git describe would
// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "duckdb": {
    "repo": "duckdb/duckdb",
    "track": "release",
    "tag": "v{version}",
    "version": "2.0.1",
    "url": "https://github.com/duckdb/duckdb/archive/refs/tags/{tag}.tar.gz",
    "sha256": "1deae9d4917bd069c46c25c6ddbe51a2ef06cc7c12e6a10132af4fa0fb834a14"
  }
} /* end deps */

async function build (CC = 'gcc', CXX = 'g++') {
  const { assert } = lo
  const { chdir } = lo.core
  const status = new Int32Array(3)
  const dep = deps.duckdb
  fetch_dep('duckdb', dep)
  if (obj.some(o => !isFile(o))) {
    assert(chdir('deps/duckdb') === 0)
    if (!isFile('duckdb.o')) {
      exec_env('python3', ['scripts/amalgamation.py'], [['OVERRIDE_GIT_DESCRIBE', `v${dep.version}`]], status)
      assert(status[0] === 0)
      exec(CXX.split(' ')[0], [...CXX.split(' ').slice(1), '-std=c++20', '-fPIC', '-c', '-O3', '-o', 'duckdb.o', '-Isrc/amalgamation', 'src/amalgamation/duckdb.cpp'], status)
      assert(status[0] === 0)
    }
    assert(chdir('../../') === 0)
  }
}

export { build }
