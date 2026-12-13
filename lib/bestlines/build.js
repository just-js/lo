import { exec } from 'lib/proc.js'
import { fetch_file } from 'lib/deps.js'

const { assert } = lo

// bestline has no releases: this is the latest commit, from 2025-11-21
const COMMIT = '395fa5d1680a1caaef60d903e71f7ee7a62d292b'
const url = `https://raw.githubusercontent.com/jart/bestline/${COMMIT}`

function build (CC = 'gcc', CXX = 'g++') {
  fetch_file(`${url}/bestline.h`, 'bestline.h', 'e001202db8d712f2090613d9a00e9896a8e144c1ff30a0897dd032e71a429b86')
  fetch_file(`${url}/bestline.c`, 'bestline.c', '5d5680b352d8e43c8e6aee758b45348a03e777fcd10ca15e52e2abe48ff61a36')
  const CARGS = CC.split(' ')
  assert(exec(CARGS[0], [...CARGS.slice(1), '-I.', '-fPIC', '-c', '-o', 'bestline.o', '-O3', 'bestline.c'])[0] === 0)
}

export { build }
