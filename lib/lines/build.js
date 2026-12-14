import { exec } from 'lib/proc.js'
import { fetch_dep } from 'lib/deps.js'

const { assert } = lo

// linenoise has no releases: pinned to a commit of master
// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "linenoise": {
    "repo": "antirez/linenoise",
    "track": "branch",
    "branch": "master",
    "version": "a473823d74b93eab2ba83480df16ed37617493f2",
    "url": "https://raw.githubusercontent.com/antirez/linenoise/{version}/{file}",
    "files": {
      "linenoise.h": "5f94c6295e3b62e0f8b4b62b0a2f351433d0b6b21029607aec0c9abbc60acff7",
      "linenoise.c": "4bc28faf2a46ccaea11d07aa056e21aa2e9a748b4dc6962346a3f658593103a8"
    }
  }
} /* end deps */

function build (CC = 'gcc', CXX = 'g++') {
//todo: a way to force re-compile and clean
//  if (isFile('bestline.o')) return
  console.log('willy')
  fetch_dep('linenoise', deps.linenoise)
  const CARGS = CC.split(' ')
  assert(exec(CARGS[0], [...CARGS.slice(1), '-I.', '-fPIC', '-c', '-o', 'linenoise.o', '-O3', 'linenoise.c'])[0] === 0)
}

export { build }
