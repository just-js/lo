import { exec } from 'lib/proc.js'
import { fetch_dep } from 'lib/deps.js'
import { isFile } from 'lib/fs.js'

const { assert, core } = lo

// em_inflate has no releases: pinned to a commit of master. Makefile and build.cmd fetch the same commit (tools/deps.js
// updates them too)
// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "em_inflate": {
    "repo": "emmanuel-marty/em_inflate",
    "track": "branch",
    "branch": "master",
    "version": "d3994fe353820da9e2524c80727ef259265670f7",
    "url": "https://raw.githubusercontent.com/emmanuel-marty/em_inflate/{version}/lib/{file}",
    "files": {
      "em_inflate.h": "e48468fb722c5303e7b3ac5be3d7eb7c6ec4edf3f865ab3605981ccf63886617",
      "em_inflate.c": "11f8d1e998e6b2ae65ce3dbd044fa6ae24d9fd0fa99daab881f68438bd883768"
    }
  }
} /* end deps */

function build (CC = 'gcc', CXX = 'g++') {
  const changed = fetch_dep('em_inflate', deps.em_inflate)
  if (changed && isFile('em_inflate.o')) assert(core.unlink('em_inflate.o') === 0)
  if (isFile('em_inflate.o')) return
  const CARGS = CC.split(' ')
  assert(exec(CARGS[0], [...CARGS.slice(1), '-I.', '-fPIC', '-c', '-o', 'em_inflate.o', '-O3', 'em_inflate.c'])[0] === 0)
  //assert(exec(CARGS[0], [...CARGS.slice(1), '-I.', '-c', '-o', 'em_inflate.o', '-O2', '-fomit-frame-pointer', 'em_inflate.c'])[0] === 0)
}

export { build }
