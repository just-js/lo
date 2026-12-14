# `tools/` — release tooling

Node ESM scripts (no dependencies, Node 20+), so releasing doesn't need a
lo built against the new V8 first. They take a GitHub token from
`$GH_TOKEN` or `$GITHUB_TOKEN`, and get the repo from the `origin` remote.

- **[`release.js`](release.js)** - releases lo for a V8 version:
  1. checks the just-js/v8 release for that version has every asset lo
     downloads (`include.tar.gz`, `src.tar.gz`, the four
     `libv8_monolith-*.a.gz`, `libv8_monolith-win-x64.zip`,
     `libcxx-headers-win-x64.zip`), so it can't run before V8 is built
  2. on `main`, sets `VERSION`/`V8_VERSION` in `Makefile` and
     `VERSION`/`V8` in `build.cmd` (keeping its CRLF line endings), and
     commits only those two files as `chore: v8 <v8-version>`; skipped if
     `main` already has those values
  3. tags the commit `<lo-version>` and pushes `main` and the tag in one
     atomic push
  4. with `--release`, publishes the GitHub prerelease (`- V8 Version X`
     plus the changelog link from the previous version tag), which starts
     `release.yml`

  It refuses unless you're on `main`, level with `origin/main`, with no
  local changes to `Makefile`/`build.cmd` and nothing staged. Untracked
  and other modified files are never added. If the push succeeds but
  publishing fails, re-run the same command: with the tag already on
  `origin` at matching versions, it only publishes. `--release` needs a
  token with Contents: Read and write. `--dry-run` does every check and
  prints what it would do, changing nothing.

  With `--release` the release build is the only build: the bump commit
  says `[skip ci]`, so the pushes start no `push.yml` runs, and any push
  runs for the tagged commit that start anyway are cancelled after
  publishing (they would build the same commit again).
  ```
  node tools/release.js --release --dry-run 0.0.36-pre 15.5
  node tools/release.js --release 0.0.36-pre 15.5
  ```

- **[`deps.js`](deps.js)** - checks the pinned dependencies of the bindings
  against upstream and updates them. The pins are the JSON between
  `/* deps */` and `/* end deps */` in each `lib/<binding>/build.js` (fields
  in `lib/deps.js`); `doc/DEPENDENCIES.md` has the list and the policy.

  ```
  node tools/deps.js list                     every pin and what it tracks
  node tools/deps.js check [name...]          what is behind: patch, minor, major or commit
  node tools/deps.js update <name> [version]  download, hash and rewrite the pin (default: the latest)
  node tools/deps.js update --all [--minor]   everything that is behind (--minor skips majors)
  ```

  A name can be a dependency, a binding (all of its dependencies) or
  `binding/name` where two bindings share one (`cfzlib/zlib`, `zlib/zlib`).
  Downloads of release assets are checked against the SHA-256 GitHub
  publishes for them. After an update, build and test the binding
  (`LO_CACHE=1 ./lo build binding <name>`): a major version can need changes
  to its `api.js`. `check` exits 1 when anything is behind. Two fields
  record exceptions to tracking the latest: `series` keeps a pin on one
  release line (OpenSSL `3.5`, mbedtls `3.6`), and `hold` (the reason)
  keeps it where it is: `check` still shows what is newer, but doesn't
  count it, and `update --all` skips it.

The V8 side (tagging and publishing just-js/v8 releases, bumping
`V8_VERSION`, watching a CI run) is in just-js/v8's `tools/`
(`release.js`, `bump.js`, `watch-run.js`).

## Build tooling (lo scripts)

Run from the repo root with a working `./lo`.

- **[`vendor-loader.js`](vendor-loader.js)** - copies `lib/loader.js` (the
  module loader and `require`) into `main.js`, between its
  `vendored lib/loader.js` markers and without the `export` line, so every
  runtime that has `main.js` has the loader without embedding
  `lib/loader.js`. `make vendor` runs it; `make check` runs it with
  `--check`, which exits 1 while `main.js`'s copy differs. Edit
  `lib/loader.js`, never the copy in `main.js`. Files are handled as
  Latin-1 (one character per byte), so any bytes round-trip unchanged.
