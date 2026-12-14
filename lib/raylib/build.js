import { fetch_file, expand, record_dep } from 'lib/deps.js'
import { isFile, is_dir, rmdir_all } from 'lib/fs.js'
import { inflate } from 'lib/inflate.js'
import { untar } from 'lib/untar.js'
import { obj } from 'lib/raylib/api.js'

// raylib's prebuilt release package for this platform (lib/libraylib.a and include/raylib.h), unpacked to
// deps/raylib. Packages exist for Linux x64 and arm64 and macOS (universal); others need raylib built from source
// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "raylib": {
    "repo": "raysan5/raylib",
    "track": "release",
    "tag": "{version}",
    "version": "6.2",
    "url": "https://github.com/raysan5/raylib/releases/download/{tag}/raylib-{version}_{file}.tar.gz",
    "assets": {
      "linux_amd64": "586bbc32f3596d439382b1c5dbc6c1c573eb7e1d00fe92be7d4deb116883720d",
      "linux_arm64": "281f3456c9e11c090442f5c1ca923c2c272c8fe53e6693fcd22f07c52f76da5a",
      "macos": "100437734a44d56ed9d2a1c4b249dbfc6d6cc3477a45e306f9f56fe5f1e2b4ef"
    }
  }
} /* end deps */

function platform () {
  const { os, arch } = lo.core
  if (os === 'mac') return 'macos'
  if (os === 'linux' && arch === 'x64') return 'linux_amd64'
  if (os === 'linux' && arch === 'arm64') return 'linux_arm64'
  throw new Error(`no raylib package for ${os} ${arch}`)
}

async function build () {
  const { assert, core } = lo
  const { chdir, mkdir, read_file, rename, S_IRWXU, S_IRWXG, S_IROTH, S_IXOTH } = core
  const dep = deps.raylib
  record_dep('raylib', dep.version)
  if (!obj.some(o => !isFile(o))) return
  const target = platform()
  mkdir('deps', S_IRWXU | S_IRWXG | S_IROTH | S_IXOTH)
  assert(chdir('deps') === 0)
  fetch_file(expand(dep.url, dep, target), 'raylib.tar.gz', dep.assets[target])
  const top = untar(inflate(read_file('raylib.tar.gz')))
  if (is_dir('raylib')) rmdir_all('raylib')
  assert(rename(top.replace(/\/$/, ''), 'raylib') === 0)
  assert(chdir('../') === 0)
}

export { build }
