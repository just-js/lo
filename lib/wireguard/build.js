import { fetch_dep } from 'lib/deps.js'
import { exec } from 'lib/proc.js'

// the wireguard-tools release the embeddable library is built from. WG_TOOLS_REF overrides it (a tag or a commit),
// with WG_TOOLS_SHA256 the checksum of that tarball
// the pinned source: tools/deps.js reads and rewrites the JSON between the markers (lib/deps.js)
const deps = /* deps */ {
  "wireguard-tools": {
    "repo": "WireGuard/wireguard-tools",
    "track": "tag",
    "tag": "v{version}",
    "version": "1.0.20260223",
    "url": "https://github.com/WireGuard/wireguard-tools/archive/refs/tags/{tag}.tar.gz",
    "sha256": "859f8af03702db5e5c43f8ece77f5ebef40a2f4627c3e03997a031d4940ea9bc"
  }
} /* end deps */

// todo: we should pass everything above in so it can be driven from non lo js runtimes
// or we could have a separate build.js script in the same directory as api.js?
async function build (CC = 'gcc', CXX = 'g++') {
  const { assert, getenv } = lo
  const { read_file, write_file } = lo.core
  const dep = deps['wireguard-tools']
  const ref = getenv('WG_TOOLS_REF')
  if (ref) {
    const sha256 = getenv('WG_TOOLS_SHA256')
    assert(sha256, 'WG_TOOLS_REF needs WG_TOOLS_SHA256, the checksum of its tarball')
    fetch_dep('wireguard-tools', { ...dep, url: `https://github.com/WireGuard/wireguard-tools/archive/${ref}.tar.gz`, sha256 })
  } else {
    fetch_dep('wireguard-tools', dep)
  }
  const lib_dir = 'deps/wireguard-tools/contrib/embeddable-wg-library'
  const status = new Int32Array(3)
  const CARGS = CC.split(' ')
  const ARCH_ARGS = ['-fPIC', '-O3']
  if (lo.core.arch === 'x64') ARCH_ARGS.push('-mstackrealign')
  exec(CARGS[0], [...CARGS.slice(1), '-c', '-I.', ...ARCH_ARGS, `-I${lib_dir}`, '-o', 'wg.o', `${lib_dir}/wireguard.c`], status)
  assert(status[0] === 0)
  write_file('wireguard.h', read_file(`${lib_dir}/wireguard.h`))
}

export { build }
