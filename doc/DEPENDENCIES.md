# Dependencies

What lo links to, how each dependency is pinned and built, how they are kept current, and what is left to do. Versions
and status are as of 2026-12-14.

## Policy

- **lo lives at head.** It tracks the next V8 stable release, and moves its dependencies to their latest release as it
  goes, major versions included: a major update is routine work (fix the binding's `api.js` and build script), not a
  reason to stay behind. `node tools/deps.js check` shows what is behind; see "Keeping current".
- **Exceptions are recorded in the pin itself**, so the tool and this page agree: `series` keeps a pin on one release
  line, `hold` keeps it where it is, with the reason. The current ones:
  - **OpenSSL stays on the 3.5 LTS line** (`series` `3.5`, supported until April 2030). The releases between LTS lines
    only get 13 months of fixes: 3.6 got no release when 4.1, 4.0 and 3.5 had security releases on 2026-12-01.
  - **mbedtls stays on the 3.6 LTS line** (`series` `3.6`). 4.x is a rewrite of the binding: see the to-do list.
  - **sanstun is held at the commit reviewed in LO_SANSTUN.md** (`hold`): 0.2.0 changed its API.
- **Release builds use system libraries** for libcurl, libssl and zlib, so they get security fixes from the OS.
- **OpenSSL on macOS is the exception: we build it and link it statically.** macOS has no OpenSSL we can link to. A lo
  linked to Homebrew's does not start on a machine without `openssl@3` in `/opt/homebrew`, even for scripts that don't
  use TLS. The cost is that a serious OpenSSL CVE needs a new macOS release of lo.
- **Static linking of the rest is opt-in**, for embedders and distros. They take on security updates and CA
  certificates themselves.
- **Every source we download is a fixed version with a checked SHA-256**, for every binding. V8, a prebuilt download
  of the Makefile and `lib/build.js`, isn't checked yet (to-do).

## Default runtime

The dependencies of `runtime/lo.config.js`:

| Dependency | Pinned to | Used by | Built from source |
|---|---|---|---|
| OpenSSL | 3.5.10 (3.5 LTS) | `lib/libssl` | macOS by default, Linux with `SSL_STATIC=1` |
| curl | 8.24.0 | `lib/curl` | Linux only, with `CURL_STATIC=1` |
| zlib-ng | 2.3.3 | `lib/zlib` | with `ZLIB_STATIC=1` |
| sqlite | 3.55.0 | `lib/sqlite` | always |
| bestline | `395fa5d` (2025-11-21) | `lib/bestlines` | always |
| picohttpparser | `dd573d8` (2026-10-27) | `lib/pico` | always |
| em_inflate | `d3994fe` (2022-10-12) | `lib/inflate` | always |
| V8 | 15.9 | everything | **no**, prebuilt from `just-js/v8` |

bestline, picohttpparser and em_inflate have no releases, so they are pinned to a commit of their default branch and
move to its head. em_inflate is also fetched by the `Makefile` and `build.cmd`, which `tools/deps.js` updates with it.

Notes:

- **OpenSSL is configured `no-deprecated`**, so deprecated names don't exist in a static build. That is why
  `SSL_get_peer_certificate` in `lib/libssl/api.js` calls `SSL_get1_peer_certificate`, which the old name is a macro for.
- **OpenSSL is configured `shared`**, so `deps/openssl` contains shared libraries next to the static ones. Another
  build pointed at that directory can pick up the wrong ones: curl's `configure` did.
- **picohttpparser now rejects responses with a status below 100 or above 599** (the parser returns -1). Some servers
  send codes like 999.
- **sqlite comes from sqlite.org's source tarball**, not the amalgamation, because some of our build options affect the
  generated parser. The tarball is generated on request, but downloads were byte-identical, and the source matches the
  official release zip. `tools/deps.js` checks for new versions on its GitHub mirror (`sqlite/sqlite`, same tags).

## Optional bindings

The other bindings, all pinned the same way. "Checked" is what was run on Linux x64 (musl) when updating them on
2026-12-14; the scripts are in `scratch/dec-2026/deps/` (local).

| Dependency | Pinned to | Binding | Tracks | Checked |
|---|---|---|---|---|
| ada | 4.1.1 | `lib/ada` | releases | parse and URL component offsets |
| BoringSSL | `a6b31b9` (2026-12-12) | `lib/boringssl` | `main` | pinned, not built |
| Cloudflare zlib | `3944b7d` (2026-02-25) | `lib/cfzlib` | `gcc.amd64` | deflate/inflate round trip |
| duckdb | 2.0.1 | `lib/duckdb` | releases | **pinned, not built** (a large build) |
| libdeflate | 1.27 | `lib/libdeflate` | releases | gzip round trip |
| linenoise | `a473823` (2026-05-02) | `lib/lines` | `master` | pinned, not built |
| LuaJIT | `b82d612` (2026-11-28) | `lib/luajit` | `v2.1` (rolling) | `make check-build` |
| mbedtls | 3.6.8 (3.6 LTS) | `lib/mbedtls` | releases in 3.6 | SHA-256 and MD5 test vectors; TLS not exercised |
| md4c | 0.6.0 | `lib/md4c` | tags | Markdown to HTML |
| raylib | 6.2 (prebuilt package) | `lib/raylib` | releases | builds (no display to run it) |
| sanstun | `bc6482d` (held) | `lib/sanstun` | `main` | `lib/sanstun/test.js` |
| simdjson | 5.4.1 (single header) | `lib/simdjson` | releases | `escape_into` against `JSON.stringify` |
| simdutf | 9.5.1 | `lib/simdutf8` | releases | UTF-8, Latin-1, ASCII, base64 |
| tinycc | `fb94e3a` (2026-12-13) | `lib/tcc` | `mob` | `make check-build` |
| ts-sema | 0.0.5 (prebuilt, per target) | `lib/sema` | releases | the `sema-tsc` runtime type checks a project |
| webui | 2.4.2 | `lib/webui` | tags | pinned, not built (only 2.5.0 betas since) |
| wireguard-tools | 1.0.20260223 | `lib/wireguard` | tags | `make check-build` |
| zstd | 1.6.0 | `lib/zstd` | releases (`meta/zstd`) | compress/decompress round trip |

hescape is vendored: `lib/hescape/hescape.c` and `.h` are in the repo (upstream `k0kubun/hescape` has not changed since
2020), so there is nothing to download.

Changes made while pinning them:

- **duckdb** downloads the release tarball, not a `git clone` of the tag. Its amalgamation script asks git for the
  version, so `build.js` sets `OVERRIDE_GIT_DESCRIBE`.
- **mbedtls** downloads the release tarball (`.tar.bz2`, with its submodules and generated files): GitHub's tarball of
  the tag lacks the `framework` submodule and doesn't build. `.tar.bz2` needs the `bzip2` and `tar` commands.
- **raylib**'s `build.js` was broken (it read mbedtls's `obj` and ran zlib's `./configure` on a prebuilt package):
  it now unpacks the release package for the platform, which includes Linux arm64 since 6.2.
- **ts-sema** pins the release asset of each target, with the checksums GitHub publishes, and its source tarball for
  `TS_SEMA_SOURCE=1`. sema only works linked into a runtime: `lo.load('sema')` of `sema.so` fails on an undefined Bun
  symbol, which the runtime's `--gc-sections` link removes.
- **libdeflate** never passed `CFLAGS` to CMake (`exec_env` got `['CFLAGS', ...]`, not `[['CFLAGS', ...]]`).
- **Overrides need a checksum:** `WG_TOOLS_REF`, `SANSTUN_REF` and `TS_SEMA_REF` now need `WG_TOOLS_SHA256`,
  `SANSTUN_SHA256` or `TS_SEMA_SHA256` with them.

## Choosing static or system libraries

`1` builds the library from source and links it statically, `0` links the system library:

| Variable | Linux default | macOS default |
|---|---|---|
| `SSL_STATIC` | 0 | 1 |
| `CURL_STATIC` | 0 | ignored, always system libcurl |
| `ZLIB_STATIC` | 0 | 0 |

On Linux, set all three or none. System libcurl brings in system OpenSSL and zlib, so setting only some leaves two
copies in the process:

```shell
CURL_STATIC=1 SSL_STATIC=1 ZLIB_STATIC=1 ./lo build runtime runtime/lo -v
readelf -d lo | grep NEEDED    # only libm, libc and the loader
```

Two copies are safe now, because a static OpenSSL or zlib is never exported (`--exclude-libs` in `lib/build.js`).
Before that, in an `-rdynamic` build, system libcurl took 176 OpenSSL functions from our copy and 21 from the system's.

Sizes of `lo` on arm64, measured while doing this work (the first three with OpenSSL 3.6.5 or the system's):

| Build | macOS | Linux (glibc) |
|---|---|---|
| system OpenSSL | 31.7MB | 31.4MB |
| `SSL_STATIC=1` | 34.6MB (34.5MB with 3.5.10) | 35.5MB |
| all three static | not supported by the build scripts | 36.0MB (current versions) |

`build.sh` (local, ignored by git) sets `SSL_STATIC=1` with system curl and zlib, and needs `ccache`.

## How pinning works

Each binding's `build.js` has its pins as one strict-JSON object between `/* deps */` and `/* end deps */`, one entry
per dependency. `lib/deps.js` uses them at build time and `tools/deps.js` reads and rewrites them. The pins live in
`build.js`, not in a separate manifest, because `build.js` is embedded in the lo binary and copied into projects. An
entry (the fields are described at the end of `lib/deps.js`):

```js
const deps = /* deps */ {
  "zstd": {
    "repo": "meta/zstd",
    "track": "release",
    "tag": "v{version}",
    "version": "1.6.0",
    "url": "https://github.com/meta/zstd/archive/refs/tags/{tag}.tar.gz",
    "sha256": "289bb207935e5b4f241239f9832e665fa6b9636c3f87f479e125371e13842b8e"
  }
} /* end deps */
```

- `track` is `release` (GitHub releases), `tag` (projects that only tag) or `branch` (`version` is a commit of
  `branch`). `tag` is how a version is spelled as a tag; `url` can use `{version}`, `{version_}` (dots as
  underscores), `{tag}` and `{file}`.
- A source tree has a `sha256` of its `.tar.gz` (or `.tar.bz2`); single files have `files` (name to SHA-256, and an
  optional `dir`); prebuilt downloads have `assets` (one per target, which `build.js` picks itself).
- `series` and `hold` are the exceptions described under Policy.
- `fetch_dep(name, entry)` in `lib/deps.js` makes sure the dependency is in place. A source tree goes to
  `lib/<binding>/deps/<name>`, with `deps/<name>.sha256` recording what is there; when the checksum in `build.js`
  changes, or the record is missing, the directory is deleted and replaced, **including local edits and anything built
  in it**. `fetch_file` and `fetch_source` do the work for single files and archives.
- A checksum that doesn't match stops the build. SHA-256 is implemented in JS because the bootstrap runtime has no
  libssl.
- `.tar.gz` is unpacked by lo's own inflate and untar. `.tar.bz2` needs the `bzip2` and `tar` commands: lo has no bzip2
  decoder, and `lib/untar.js` doesn't handle PAX archives without directory entries, which is what mbedtls releases are.

## Keeping current

`tools/deps.js` (Node 20+, no dependencies; `tools/README.md`):

```shell
node tools/deps.js list                      # every pin and what it tracks
node tools/deps.js check                     # what is behind: patch, minor, major or commit (exit 1 if anything is)
node tools/deps.js update zstd               # to the latest: downloads it, computes the SHA-256, rewrites the pin
node tools/deps.js update mbedtls 3.6.8      # to a given version (a commit for a branch)
node tools/deps.js update --all --minor      # everything behind, except major updates
```

A name is a dependency, a binding (all of its dependencies) or `binding/name` where two bindings have one of the same
name (`cfzlib/zlib` and `zlib/zlib`). Downloads of GitHub release assets are compared with the SHA-256 GitHub publishes
for them (curl, mbedtls, raylib and ts-sema match). Set `GH_TOKEN` for GitHub's higher API rate limit.

To update a dependency:

1. `node tools/deps.js update <name>`. If the download fails, upstream changed how it names tags or files (md4c went
   from `release-0.5.2` to `v0.6.0`): fix `tag` or `url` in the pin and run it again.
2. Build the binding with `LO_CACHE=1 ./lo build binding <name> -v` (for the default runtime,
   `LO_CACHE=1 ./lo build runtime runtime/lo -v`). Without `LO_CACHE=1`, lo uses the copy of `build.js` embedded in the
   binary, with the old version.
3. Test it: `./lo test/dump-binding.js <name>` and something that uses it, then `make check` and `make check-build`.
   A major version can need changes to the binding's `api.js` or `build.js`.

To rebuild after changing only build options, delete the binding's `deps` directory. sqlite detects this itself.

After a `./lo build`, use `make clean lo`, not `make lo`: `lo build` leaves a `main.o` that the Makefile would reuse,
and the link fails with undefined `_register_*` symbols.

## Versions at run time

`lo.version.deps` lists the pinned dependencies a runtime was built with:

```shell
$ ./lo eval 'console.log(JSON.stringify(lo.version))'
{"lo":"0.0.42-pre","v8":"15.9.128.52","deps":{"bestline":"395fa5d","em_inflate":"d3994fe","picohttpparser":"dd573d8","sqlite":"3.55.0"}}
```

- A binding's `build.js` calls `fetch_dep` (or `record_dep`) only for what it builds in, and `lib/deps.js` remembers
  each one. `lib/build.js` compiles the bindings first, then writes a `lo::versions_add(name, version)` call for each
  into `main.h`'s `register_builtins()`, and `lo.cc` adds them to `lo.version`. So a library linked from the
  system isn't listed: with system OpenSSL there is no `openssl` entry, and with `SSL_STATIC=1` there is
  (`"openssl":"3.5.10"`).
- Windows: `build.cmd` makes `main_win.h` with `lo gen --header --win`, where no `build.js` runs, so `lib/gen.js` reads
  the pins from the bindings' `deps` blocks.
- The Makefile's bootstrap build uses the committed `main.h`, regenerated from `runtime/base.config.js` with
  `LO_KEEP_GENERATED=1`: it lists em_inflate.

## Exported symbols

lo exports only the symbols that shared library bindings need, not everything. On macOS this took the binary from
41.8MB to 31.7MB.

- `runtime/lo.dynlist` (Linux) and `runtime/lo.exports` (macOS) hold the same patterns: keep them in step. They match
  public V8 classes, which are capitalised, and not V8's internal namespaces, so they don't need regenerating when V8
  changes.
- `lib/build.js` checks each binding against the list and fails if it needs a V8 or lo symbol that isn't exported.
- The `lo`, `base` and `repl` configs use the lists. The `Makefile` bootstrap build and the configs that
  `lo build runtime <name>` generates still use `-rdynamic`, and would get smaller with them.

Linking macOS with lld and `--icf=all`, as on Linux, saved about another 4MB in a test. It needs Homebrew's `lld` and a
separate `strip -x`. Not done.

## Testing

| Platform | Tested |
|---|---|
| macOS arm64 | `make`, `build.sh`, `make check`, `make check-build`, upgrading an existing checkout, HTTPS, certificates, compression, sqlite, HTTP parsing (default runtime, before the optional bindings were pinned) |
| Linux arm64 (glibc) | before `lib/deps.js` existed: all three static with OpenSSL 3.5.10, curl 8.24.0 and zlib-ng 2.3.3 |
| Linux x64 (musl) | commit `d8cf7a2` builds (tested by the maintainer); after pinning every binding (2026-12-14): `make check-build`, and each updated optional binding as in its table |
| CI | green on `1728487` |

Not tested: the fully static Linux build using `lib/deps.js`, and the optional bindings on macOS and arm64. CI only
builds the defaults, so it doesn't cover `CURL_STATIC=1` or `ZLIB_STATIC=1` at all.

CI fails if the macOS arm64 `lo` links anything outside `/usr/lib` and `/System`.

## To do

In suggested order:

1. **Check the V8 download.** It is the largest dependency, and neither the `Makefile` nor `lib/build.js` verifies it.
   `LO_V8_LIB` links a V8 you built yourself, but nothing in this repo builds one.
2. **Run the fully static Linux build**, and add it to CI.
3. **Build static curl against our own OpenSSL and zlib.** It is compiled against the system's OpenSSL headers and then
   linked to our library. This works but needs the system's development packages. Give `configure` a directory with
   only the static libraries and headers (see the `shared` note above).
4. **Find the CA bundle at runtime** in `lib/curl.js`, and respect `SSL_CERT_FILE`. Static curl fixes the path when it
   is built, so on a distro that keeps the bundle elsewhere every HTTPS request fails. Setting `SSL_CERT_FILE` had no
   effect in a test.
5. **Support `CURL_STATIC=1` on macOS.** `lib/curl/build.js` returns early there. Linking curl 8.24.0 by hand worked,
   with `-framework SystemConfiguration`. It uses `/etc/ssl/cert.pem`, so it doesn't see certificates added to the
   Keychain, which is why system curl should stay the default.
6. **Check for updates on a schedule:** a CI job running `node tools/deps.js check`, opening a pull request with
   `update --all --minor` when something is behind.
7. **Port the sanstun shim to 0.2.0** (`lib/sanstun/capi`): time is a `jiff::Timestamp`, decapsulation is batched.
   Then drop its `hold`.
8. **mbedtls 4.x:** rewrite the binding on PSA (no entropy/ctr_drbg/dhm, legacy hash calls replaced, split config).
   Only `test/build.js` uses it, so dropping it is an option too.
9. **Build duckdb 2.0.1** somewhere with the memory for its amalgamation, and test it.
10. **`lib/untar.js`: PAX headers and archives without directory entries.** It treats a PAX header (type `x`) as a file
    and only creates directories from directory entries, so a release tarball like mbedtls's fails; `.tar.bz2` works
    around it with the `tar` command.
11. **Run-time library versions:** `lo.version.deps` lists what was built in, not system libraries. Each binding could
    also ask its library (`OpenSSL_version()`, `curl_version_info()`, `zlibVersion()`...), which is what tells you the
    system libssl, libcurl and zlib a Linux release actually loaded.
