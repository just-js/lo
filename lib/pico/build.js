import { fetch_file } from 'lib/deps.js'
import { exec } from 'lib/proc.js'

// picohttpparser has no releases: this is the latest commit, from 2026-10-27
const COMMIT = 'dd573d8fa9264c646a400e96ce9f07dea6f156e4'
const url = `https://raw.githubusercontent.com/h2o/picohttpparser/${COMMIT}`

async function build (CC = 'gcc', CXX = 'g++') {
  fetch_file(`${url}/picohttpparser.h`, 'picohttpparser.h', '1fc9074dd12418b2b91e55ef3a8279bccf8d3577b790dea6f2f908ab2a157f1c')
  fetch_file(`${url}/picohttpparser.c`, 'picohttpparser.c', '8aacb701e60a3a5c600f51845d9554463773eafed88f9c4f47472ed5dac6a942')
  const status = new Int32Array(3)
  const CARGS = CC.split(' ')
  const ARCH_ARGS = ['-fPIC', '-O3', '-Wall', '-Wextra', '-std=c11']
  if (lo.core.arch === 'x64') ARCH_ARGS.push('-msse4')
  exec(CARGS[0], [...CARGS.slice(1), '-c', '-I.', ...ARCH_ARGS, '-o', 'picohttpparser.o', 'picohttpparser.c'], status)
  lo.assert(status[0] === 0)
}

export { build }
