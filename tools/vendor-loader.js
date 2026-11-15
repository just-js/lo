// Copies lib/loader.js into main.js, between the "vendored lib/loader.js" markers, without its export line, so
// every runtime with main.js has the loader without embedding lib/loader.js. Run from the repo root:
//   ./lo tools/vendor-loader.js           update main.js (make vendor)
//   ./lo tools/vendor-loader.js --check   exit 1 if main.js's copy differs (make check)
// The files are handled as Latin-1, one character per byte, so any bytes round-trip unchanged (lo's UTF-8
// encoder writes U+0080-U+00FF as single bytes, PLAN task 138 in the just-js/lo notes).
const { core } = lo
const MAIN = 'main.js'
const LOADER = 'lib/loader.js'
const BEGIN = '// --- begin vendored lib/loader.js'
const END = '// --- end vendored lib/loader.js'

function read_latin1 (path) {
  const bytes = core.read_file(path)
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192))
  }
  return text
}

function write_latin1 (path, text) {
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  core.write_file(path, bytes)
}

function fail (message) {
  console.error(`vendor-loader: ${message}`)
  lo.exit(1)
}

const check = lo.args.includes('--check')
const main = read_latin1(MAIN)
const begin = main.indexOf(BEGIN)
const end = main.indexOf(END)
if (begin < 0 || end < begin) fail(`${MAIN} has no "${BEGIN}" ... "${END}" markers`)
const after_begin = main.indexOf('\n', begin) + 1
const body = read_latin1(LOADER)
  .split('\n')
  .filter(line => !line.startsWith('export '))
  .join('\n')
  .replace(/\n+$/, '\n')
const vendored = `${main.slice(0, after_begin)}${body}${main.slice(end)}`

if (vendored === main) {
  if (!check) console.log(`vendor-loader: ${MAIN} is up to date with ${LOADER}`)
} else if (check) {
  fail(`${MAIN}'s copy of ${LOADER} is out of date: run make vendor`)
} else {
  write_latin1(MAIN, vendored)
  console.log(`vendor-loader: copied ${LOADER} into ${MAIN}`)
}
