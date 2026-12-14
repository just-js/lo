import { is_file, is_dir, mkdir_all_safe } from 'lib/fs.js'
import { inflate } from 'lib/inflate.js'
import { fetch } from 'lib/curl.js'
import { untar } from 'lib/untar.js'
import { used as pinned_deps } from 'lib/deps.js'
import {
  bindings, linkerScript, config, linkArgs, libPaths
} from 'lib/gen.js'
import { exec } from 'lib/proc.js'
import { fileName, extName, join, baseName } from 'lib/path.js'

const { core, getenv, getcwd, assert, colors } = lo
const { AM, AY, AG, AD } = colors
const {
  write_file, chdir, read_file, unlink, rename,
  S_IRWXU, S_IRWXG, S_IROTH, defaultWriteFlags
} = core

function exec2 (args, verbose = false) {
  if (verbose) console.log(args.join(' '))
  exec(args[0], args.slice(1), status)
  if (status[2]) console.error(`${args[0]} killed by signal ${status[2]}`)
  assert(status[0] === 0)
}

async function create_lo_home () {
  if (!is_file(join(LO_HOME, 'main.h'))) {
    mkdir_all_safe(LO_HOME)
    const dl_path = join(LO_HOME, '..')
    assert(chdir(dl_path) === 0)
    const file_name = 'lo.tar.gz'
    const url = `https://codeload.github.com/${org}/${project}/tar.gz/${VERSION}`
    console.log(`${AM}create LO_HOME in ${AD} ${LO_HOME}`)
    console.log(`${AY}download lo source from ${url} for version ${AD}${VERSION}`)
    const size = fetch(url, file_name)
    assert(size > 0)
    console.log(`${AY}downloaded${AD} ${file_name} ${AG}size${AY} ${size}`)
    const bytes = read_file(file_name)
    assert(bytes.length === size)
    untar(inflate(bytes))
    unlink(file_name)
    assert(is_dir(`${project}-${VERSION}`))
    rename(`${project}-${VERSION}`, '.lo')
    assert(is_dir(LO_HOME))
    assert(chdir(cwd) === 0)
  }
  const v8_dir = join(LO_HOME, 'v8/include')
  if (!is_dir(v8_dir)) {
    console.log(`${AM}creating${AD} ${v8_dir}`)
    assert(chdir(LO_HOME) === 0)
    const file_name = 'include.tar.gz'
    console.log(`${AY}download v8 includes for version ${AD}${v8}`)
    const size = fetch(`${v8_url_prefix}/${v8}/include.tar.gz`, file_name)
    assert(size > 0)
    console.log(`${AY}downloaded${AD} ${file_name} ${AG}size${AY} ${size}`)
    const bytes = read_file(file_name)
    assert(bytes.length === size)
    untar(inflate(bytes))
    unlink(file_name)
    assert(is_dir(v8_dir))
    assert(chdir(cwd) === 0)
  }
}

// The V8 library a runtime links: LO_V8_LIB (one you built, linked where it is), else the release's full or mini build
// for this os/arch, downloaded into v8/ the first time it is needed. The full one is v8/libv8_monolith.a, the file the
// Makefile downloads and links too; the mini one (no WebAssembly, TurboFan or Maglev) is v8/libv8_monolith_mini.a
function v8_library (build, cwd) {
  if (V8_LIB) {
    const path = V8_LIB[0] === '/' ? V8_LIB : join(cwd, V8_LIB)
    assert(is_file(path), `LO_V8_LIB: ${path} not found`)
    return path
  }
  assert(build === 'full' || build === 'mini', `V8 build ${build}: must be full or mini`)
  const lib = join(LO_HOME, build === 'mini' ? 'v8/libv8_monolith_mini.a' : 'v8/libv8_monolith.a')
  if (is_file(lib)) return lib
  const asset = `libv8_monolith-${os}-${arch}${build === 'mini' ? '-mini' : ''}.a.gz`
  const file_name = join(LO_HOME, `v8/${asset}`)
  console.log(`${AY}download v8 ${build} static lib for version ${AD}${v8}`)
  const size = fetch(`${v8_url_prefix}/${v8}/${asset}`, file_name)
  assert(size > 0)
  console.log(`${AY}downloaded${AD} ${asset} ${AG}size${AY} ${size}`)
  const bytes = read_file(file_name)
  assert(bytes.length === size)
  const inflated = inflate(bytes)
  assert(write_file(lib, inflated) === inflated.length)
  unlink(file_name)
  return lib
}

// the symbol list a runtime is linked with, if any: the V8/lo symbols it exports to shared library bindings
function export_list (link_type) {
  const match = link_type.match(/(?:--dynamic-list=|-exported_symbols_list,)([^\s,]+)/)
  if (!match) return ''
  return match[1][0] === '/' ? match[1] : join(LO_HOME, match[1])
}

// Fail if a compiled binding needs a V8 or lo symbol that list_path does not export. Without this it only shows up
// when the binding is loaded as a shared library: the linux linker does not report a missing or unmatched name.
function check_exports (name, obj_path, list_path) {
  const out_path = `${obj_path}.undefined`
  const status = exec('sh', ['-c', '$0 -u "$1" > "$2"', NM, obj_path, out_path])
  const undefined_symbols = is_file(out_path) ? decoder.decode(read_file(out_path)) : ''
  unlink(out_path)
  if (status[0] !== 0) {
    console.error(`${AY}warning${AD} could not run ${NM} on ${obj_path}, exported symbols not checked`)
    return
  }
  // mac symbols have an extra leading underscore
  const plain = sym => os === 'mac' ? sym.replace(/^_/, '') : sym
  const patterns = decoder.decode(read_file(list_path))
    .replace(/\/\*[^]*?\*\/|^#.*$/gm, '')
    .split(/[\s;{}]+/).filter(v => v)
    .map(p => new RegExp(`^${plain(p).replace(/[.$]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`))
  const missing = undefined_symbols.split('\n')
    .map(line => plain(line.trim().split(/\s+/).pop()))
    .filter(sym => /^(lo_|_Z(T[VTIS])?NK?(2v8|2lo|5cppgc))/.test(sym))
    .filter(sym => !patterns.some(rx => rx.test(sym)))
  if (!missing.length) return
  throw new Error(`binding ${name} needs symbols that are not exported by ${list_path}:\n  ${missing.join('\n  ')}`)
}

// todo: change these methods to accept objects, not filenames
async function compile_bindings (lib, verbose = false, opt = OPT, shared = true, commands = [],
  exports = '') {
  const cwd = getcwd()
  opt = with_cpuflags(opt)
  check_compilers()
/*
todo: check here if we have existing lib in LO_HOME and use that if so
todo: also try to fetch from github if not found in LO_HOME

*/
  const lib_dir = `lib/${lib}`
  const binding_path = `${lib_dir}/api.js`
  const build_path = `${lib_dir}/build.js`
  if (!is_dir(lib_dir)) {
    console.log(`${AM}create dir${AD} ${lib_dir}`)
    mkdir_all_safe(`${lib_dir}`)
  }

  if (!is_file(binding_path)) {
    console.log(`${AM}create bindings def at ${AD} ${binding_path}`)
    write_file(`${binding_path}`, read_file(join(LO_HOME, binding_path)))
  }

  if (!is_file(build_path) && is_file(join(LO_HOME, build_path))) {
    console.log(`${AM}create bindings build at ${AD} ${build_path}`)
    write_file(`${build_path}`, read_file(join(LO_HOME, build_path)))
  }
  const def = await import(binding_path)
  const src = bindings(def)
  const prefix = PREFIX || (def[os] ? def[os].prefix : '')
  let { obj = [], libs = [], lib_paths = [], include_paths = [] } = def
  if (def[os] && def[os].obj?.length) {
    obj = obj.concat(def[os].obj)
  }
  if (def[os] && def[os].libs?.length) {
    libs = libs.concat(def[os].libs)
  }
  if (def[os] && def[os].lib_paths?.length) {
    if (prefix) {
      lib_paths = lib_paths.concat(def[os].lib_paths.map(p => join(prefix, p)))
    } else {
      lib_paths = lib_paths.concat(def[os].lib_paths)
    }
  }
  if (def[os] && def[os].include_paths?.length) {
    if (prefix) {
      include_paths = include_paths.concat(def[os].include_paths.map(p => join(prefix, p)))
    } else {
      include_paths = include_paths.concat(def[os].include_paths)
    }
  }
  if (!NOGEN) {
    console.log(`${AY}create ${AD} ${lib_dir}/${def.name}.cc`)
    write_file(`${lib_dir}/${def.name}.cc`, encoder.encode(src))
  }
  if (is_file(build_path)) {
    console.log(`${AM}building dependencies${AD} ${lib} ${AY}in${AD} ${lib_dir}`)
    const { build } = await import (build_path)
    console.log(`${AY}change dir to ${AD}${lib_dir}`)
    assert(chdir(lib_dir) === 0)
    // CPUFLAGS: dependencies built from source (sqlite, ...) get the same CPU baseline as lo itself
    await build(CC, CXX, CPUFLAGS)
  } else {
    console.log(`${AY}change dir to ${AD}${lib_dir}`)
    assert(chdir(lib_dir) === 0)
  }
  console.log(`${AY}compile${AD} ${def.name}.cc ${AY}with${AG} ${CXX}${AD}`)
  unlink(`${def.name}.o`)
  const cc_args = [...CXX.split(' '), ...CFLAGS, ...opt.split(' '), `-I${LO_HOME}`, `-I${LO_HOME}/v8`,
    ...include_paths.map(p => `-I${p}`), '-I.', `-I${LO_HOME}/v8/include`,
    `-I${lib_dir}`, ...WARN, '-o', `${def.name}.o`, `${def.name}.cc`]
  exec2(cc_args, verbose)
  if (exports) check_exports(def.name, `${def.name}.o`, exports)
  commands.push({ command: cc_args.join(' '), directory: `${join(cwd, lib_dir)}`, file: `${join(join(cwd, lib_dir), def.name)}.cc` })

  console.log(`${AY}static lib ${AD}${def.name}.a`)
  unlink(`${def.name}.a`)
  if (obj && obj.length) {
    exec2(['ar', 'crsT', `${def.name}.a`, `${def.name}.o`,
      ...obj.filter(f => extName(f) === 'o')], verbose)
  } else {
    exec2(['ar', 'crsT', `${def.name}.a`, `${def.name}.o`], verbose)
  }
  if (shared) {
    console.log(`${AY}shared lib ${AD} ${def.name}.so ${AY}with${AG} ${CXX}${AD}`)
    unlink(`${def.name}.so`)
    if (os === 'mac') {
      exec2([...LINK.split(' '), '-bundle_loader', LO_PATH, ...LARGS, ...opt.split(' '), '-bundle', ...WARN, '-o',
        `${def.name}.so`, `${def.name}.o`,
        ...(obj || []),
        ...(libs || []).map(l => `-l${l}`),
        ...(lib_paths || []).map(l => `-L${l}`)],
        verbose)
    } else if (os === 'linux') {
      exec2([...LINK.split(' '), ...LARGS, ...opt.split(' '), '-shared', ...WARN, '-o',
        `${def.name}.so`, `${def.name}.o`,
        ...(obj || []),
        ...(libs || []).map(l => `-l${l}`),
        ...(lib_paths || []).map(l => `-L${l}`)],
        verbose)
    }
  }
  let results = []
  if (obj && obj.length) {
    results = obj.filter(f => extName(f) === 'a').map(f => {
      if (f.slice(0, 1) === '/') return f
      const lib_path = is_dir(lib_dir) ? join(cwd, lib_dir) : lib_dir
      return `${lib_path}/${f}`
    })
  }
  console.log(`${AY}change dir to ${AD}${cwd}`)
  assert(chdir(cwd) === 0)
  return results
}

function create_builtins (libs = [], main = 'main.js', os, extra = []) {
  const cwd = getcwd()
  function verify_path (path) {
    if (cwd !== LO_HOME && is_file(join(cwd, path))) {
      return linkerScript(path, cwd)
    }
    return linkerScript(path)
  }
  config.os = 'linux'
  write_file(`${LO_HOME}/builtins_linux.S`,
    encoder.encode(`${Array.from(new Set([main, ...libs, ...extra])).map(verify_path).join('')}.section .note.GNU-stack,"",@progbits`))
  config.os = 'mac'
  write_file(`${LO_HOME}/builtins.S`,
    encoder.encode(Array.from(new Set([main, ...libs, ...extra])).map(verify_path).join('')))
  config.os = os
}

// versions: [name, version] of the pinned dependencies the bindings were built with, for lo.version.deps;
// v8_build: full, mini or custom (LO_V8_LIB), for lo.version.v8_build
function create_header (libs = [], bindings = [], index = '', main = 'main.js', opts, snapshot = '', versions = [],
  v8_build = 'full') {
  const rx = /[./-]/g
  const main_name = main.replace(rx, '_')
  const snapshot_name = snapshot.replace(rx, '_')
  let source = `#pragma once
// [do not edit,<auto-generated />]
// This file has been automatically generated, please do not change unless you disable auto-generation in the Makefile

#include "${RUNTIME}.h"
#include <vector>

#ifdef _WIN64
#include "builtins.h"
static unsigned int ${main_name}_len = _binary_${main_name}_len;
#else
extern char _binary_${main_name}_start[];
extern char _binary_${main_name}_end[];
static unsigned int ${main_name}_len = _binary_${main_name}_end - _binary_${main_name}_start;
${libs.map(n => `extern char _binary_${n.replace(rx, '_')}_start[];`).join('\n')}
${libs.map(n => `extern char _binary_${n.replace(rx, '_')}_end[];`).join('\n')}
${snapshot ? `extern char _binary_${snapshot_name}_start[];
extern char _binary_${snapshot_name}_end[];` : ''}

#endif

extern "C" {
  ${bindings.map(b => {
    if (b.constructor.name === 'String') return `extern void* _register_${b}();\nextern const intptr_t* _external_references_${b}();`
    const name = Object.keys(b)[0]
    const platforms = b[name]
    return platforms.map(p => {
return `
#ifdef ${ifdefs[p]}
  extern void* _register_${name}();
  extern const intptr_t* _external_references_${name}();
#endif
`
    })
  }).join('\n  ')}
}

// Generated so lo.cc never has to hardcode which bindings a given build
// actually includes (it used to hardcode _external_references_core()
// specifically, unconditionally - broke any build without the core
// binding, e.g. runtime/zero-snap.config.js's bindings=[], real link
// failure: "undefined symbol: _external_references_core", reproduced
// and fixed 2026-08-27). Combines every actually-configured binding's
// own _external_references_<name>() (lib/gen.js always emits one per
// binding, even an empty {0}-only array) into a single null-terminated
// list - lo.cc's lo_external_references[] (its own base handles, no
// binding involved) is concatenated separately, in lo.cc itself, same
// as before.
extern "C" const intptr_t* combined_binding_external_references() {
  static std::vector<intptr_t> combined;
  if (combined.empty()) {
    ${bindings.map(b => {
      if (b.constructor.name === 'String') return `for (const intptr_t* p = _external_references_${b}(); *p; p++) combined.push_back(*p);`
      const name = Object.keys(b)[0]
      const platforms = b[name]
      return platforms.map(p => {
return `
#ifdef ${ifdefs[p]}
    for (const intptr_t* p = _external_references_${name}(); *p; p++) combined.push_back(*p);
#endif
`
      })
    }).join('\n    ')}
    combined.push_back(0);
  }
  return combined.data();
}

void register_builtins() {
  ${RUNTIME}::builtins_add("${main}", _binary_${main_name}_start, _binary_${main_name}_end - _binary_${main_name}_start);
  ${libs.map(n => {
    const name = `_binary_${n.replace(rx, '_')}`
    return `${RUNTIME}::builtins_add("${n}", ${name}_start, ${name}_end - ${name}_start);`
  }).join('\n  ')}
  ${bindings.map(b => {
    if (b.constructor.name === 'String') return `${RUNTIME}::modules_add("${b}", &_register_${b});`
    const name = Object.keys(b)[0]
    const platforms = b[name]
    return platforms.map(p => {
return `
#ifdef ${ifdefs[p]}
  ${RUNTIME}::modules_add("${name}", &_register_${name});
#endif
`
    })

  }).join('\n  ')}
  ${versions.map(([name, version]) => `${RUNTIME}::versions_add("${name}", "${version}");`).join('\n  ')}
  ${RUNTIME}::v8_build_set("${v8_build}");
}

${index ? `static const char* index_js = _binary_${index.replace(rx, '_')}_start;
static unsigned int index_js_len = _binary_${index.replace(rx, '_')}_end - _binary_${index.replace(rx, '_')}_start;
` : `static const char* index_js = NULL;
static unsigned int index_js_len = 0;`}

static const char* main_js = _binary_${main_name}_start;
${main !== 'main.js' ? `static unsigned int main_js_len = ${main_name}_len;` : ''}
static const char* v8flags = "${opts.v8flags}";
static unsigned int _v8flags_from_commandline = ${opts.v8flags ? 1 : 0};
static unsigned int _v8_threads = ${opts.v8_threads};
static unsigned int _v8_cleanup = ${opts.v8_cleanup};
static unsigned int _on_exit = ${opts.on_exit};
${snapshot ? `static v8::StartupData lo_snapshot_blob = { _binary_${snapshot_name}_start,
  (int)(_binary_${snapshot_name}_end - _binary_${snapshot_name}_start) };
static const v8::StartupData* lo_snapshot_data = &lo_snapshot_blob;` :
  `static const v8::StartupData* lo_snapshot_data = nullptr;`}
#ifdef __linux__

#endif
#ifdef __MACH__

#endif
`
  write_file(`${LO_HOME}/main.h`, encoder.encode(source))
}

function check_compilers () {

}

async function build_runtime ({ libs = lo.builtins(), bindings = lo.libraries(),
  embeds = [], target, link_type = LINK_TYPE, opt = OPT,
  v8_opts = {}, index = '', main = 'main.js', link_args = LARGS,
  // the V8 build to link, full or mini (LO_V8_BUILD overrides it)
  v8: v8_build = 'full',
  // Optional: libs/embeds to keep in the FINAL, post-snapshot relink.
  // Defaults to [...libs, ...embeds] (today's behavior, unchanged) when
  // not given. Real use case: a runtime whose entry script fully
  // resolves+evaluates everything it needs during the snapshot build
  // pass (checked directly against V8's real serializer source,
  // 2026-08-27 - a Script's source string is never stripped during
  // serialization, only its line-ends/compiled-lazy-positions caches
  // are, so even a lazily-uncompiled function can still lazy-parse from
  // the blob's own embedded copy post-restore) never needs its embedded
  // .js/.d.ts source again after the blob exists - re-embedding it in
  // the final binary is pure redundancy. Set to [] (or a smaller list)
  // to drop what the FIRST pass still needs (to actually produce the
  // blob) from the SECOND, final relink. See V8-SNAPSHOT.md/PLAN.md
  // task 73 in the main tracking repo for the full reasoning.
  post_snapshot_embeds = null }, verbose = false) {
  const cwd = getcwd()
  opt = with_cpuflags(opt)
  const v8_lib = v8_library(getenv('LO_V8_BUILD') || v8_build, cwd)
  const v8_build_name = V8_LIB ? 'custom' : (getenv('LO_V8_BUILD') || v8_build)
  console.log(`${AY}link v8${AD} ${v8_lib}`)
  if (index) embeds.push(index)
  if (TARGET) target = TARGET

  const platform_bindings = bindings.map(b => {
    if (b.constructor.name === 'String') return b
    const name = Object.keys(b)[0]
    const platforms = b[name]
    if (platforms.includes(os)) return name
    return ''
  }).filter(b => b)

  const builtins_linux_saved = read_file(`${SAVE_DIR}builtins_linux.S`)
  const builtins_saved = read_file(`${SAVE_DIR}builtins.S`)
  const main_saved = read_file(`${SAVE_DIR}main.h`)

  try {
    Object.assign(defaultOpts, v8_opts)
    // the bindings first: their build.js scripts record the pinned dependencies they use (lib/deps.js), which main.h
    // lists for lo.version.deps
    check_compilers()
    const commands = []
    const exports = export_list(link_type)
    let static_libs = platform_bindings.map(n => `lib/${n}/${n}.a`)
    for (const binding of platform_bindings) {
      static_libs = static_libs.concat(await compile_bindings(binding, verbose, opt, false, commands, exports))
    }
    assert(chdir(cwd) === 0)
    const versions = [...pinned_deps].sort((a, b) => a[0] < b[0] ? -1 : 1)
    console.log(`${AY}create${AD} builtins`)
    create_builtins([...libs, ...embeds], main, config.os)
    console.log(`${AY}create${AD} main header`)
    create_header([...libs, ...embeds], bindings, index, main, defaultOpts, '', versions, v8_build_name)
    check_compilers()
    assert(chdir(LO_HOME) === 0)
    console.log(`${AY}compile${AD} builtins`)
    if (os === 'linux') {
      exec2([...CC.split(' '), '-c', 'builtins_linux.S', '-o', 'builtins.o'], verbose)
    } else if (os !== 'win') {
      exec2([...CC.split(' '), '-c', 'builtins.S', '-o', 'builtins.o'], verbose)
    }
    if (os === 'linux' && MUSL) {
      // v8/libv8_monolith.a is a glibc build - these glibc-only symbols
      // (getrlimit64, backtrace, etc.) need the same shim object the
      // top-level Makefile links in via its own MUSL-gated BINDINGS entry
      // (see LO-MUSL.md). -U_LARGEFILE64_SOURCE cancels the -D this file
      // would otherwise pick up from CFLAGS, same reasoning as the
      // Makefile's own musl-glibc-compat.o rule: that define renames this
      // file's own *64 definitions out from under it.
      console.log(`${AY}compile${AD} musl-glibc-compat.c`)
      exec2([...CC.split(' '), '-fPIC', '-c', '-fomit-frame-pointer', '-fvisibility=hidden',
        '-D_LARGEFILE64_SOURCE', '-U_LARGEFILE64_SOURCE', '-O3',
        '-o', 'musl-glibc-compat.o', 'musl-glibc-compat.c'], verbose)
    }
    console.log(`${AY}compile${AD} main.cc`)
    const main_cc_args = [...CXX.split(' '), `-DRUNTIME="${RUNTIME}"`, `-DVERSION="${VERSION}"`,
      ...CFLAGS, ...opt.split(' '), `-I${LO_HOME}`, `-I${LO_HOME}/v8`,
      '-I.', `-I${LO_HOME}/v8/include`, ...WARN, '-o', 'main.o', 'main.cc']
    exec2(main_cc_args, verbose)
    commands.push({ command: main_cc_args.join(' '), directory: cwd, file: join(cwd, 'main.cc') })
    console.log(`${AY}compile${AD} lo.cc`)
    const lo_cc_args = [...CXX.split(' '), `-DRUNTIME="${RUNTIME}"`, `-DVERSION="${VERSION}"`,
      ...CFLAGS, ...opt.split(' '), `-I${LO_HOME}`, `-I${LO_HOME}/v8`,
      '-I.', `-I${LO_HOME}/v8/include`, ...WARN, '-o', `${target}.o`, `lo.cc`]
    exec2(lo_cc_args, verbose)
    commands.push({ command: lo_cc_args.join(' '), directory: cwd, file: join(cwd, 'lo.cc') })
    console.log(`${AY}link runtime ${AD}`)
    assert(chdir(cwd) === 0)
  /*
    const extra = await Promise.all(platform_bindings.map(binding => compile_bindings(binding, verbose, opt, false)))
    console.log(extra)
    static_libs = static_libs.concat(extra.flat())
    console.log(static_libs)
  */
  //  static_libs = static_libs.concat(await Promise.all(platform_bindings.map(binding => compile_bindings(binding, verbose, opt, false))))
    static_libs = static_libs.map(f => {
      if (is_file(f)) {
        if (f.slice(0, 1) === '/') return f
        return join(cwd, f)
      }
      return f
    })
    assert(chdir(LO_HOME) === 0)
    let dynamic_libs = await linkArgs(platform_bindings.map(n => `lib/${n}/api.js`))
    if (link_type.split(' ').includes('-static')) {
      dynamic_libs = dynamic_libs.filter(lib => lib !== '-ldl')
    }
    // todo: this is all just a first pass and quite inefficient, although modules should be cached
    let lib_paths = await libPaths(platform_bindings.map(n => `lib/${n}/api.js`), { prefix: PREFIX })
    // Never export the symbols of a static OpenSSL or zlib. With -rdynamic they would be, and system libraries like
    // libcurl.so would then call into our copy for some functions and the system one for others
    if (os === 'linux') link_args = [...link_args, '-Wl,--exclude-libs,libssl.a:libcrypto.a:libz.a']
    let bin = target
    if (cwd !== LO_HOME) bin = `${join(cwd, target)}`
  //  exec2([...LINK.split(' '), ...link_args, ...opt.split(' '), ...link_type.split(' '), ...WARN, '-o',
  //    `${bin}`, `${target}.o`, 'main.o', 'builtins.o', 'v8/libv8_monolith.a',
  //    ...static_libs, ...dynamic_libs, ...lib_paths].filter(v => v).flat(), verbose)
    exec2([...LINK.split(' '), ...link_args, ...link_type.split(' '), ...WARN, '-o',
      `${bin}`, `${target}.o`, 'main.o', 'builtins.o', v8_lib,
      ...(os === 'linux' && MUSL ? ['musl-glibc-compat.o'] : []),
      ...static_libs, ...dynamic_libs, ...lib_paths].filter(v => v).flat(), verbose)
    assert(chdir(cwd) === 0)

    if (v8_opts.snapshot) {
      // second pass: run the binary just linked above in its own
      // build-snapshot mode (main.cc's --build-snapshot flag -> lo::
      // CreateSnapshot, see PLAN.md task 64) to produce a real V8 startup
      // snapshot blob of this runtime's own main script, then embed that
      // blob into the binary the same way main.js/lib/*.js source is
      // already embedded (.incbin, via create_builtins/create_header),
      // and re-link. Same two-stage shape V8's own mksnapshot uses for
      // V8's own default snapshot - build once, run the result to
      // produce an artifact, build/link again embedding that artifact.
      console.log(`${AY}build${AD} snapshot`)
      const snapshot_path = `${target}.snapshot.bin`
      // exec()/execvp needs a real path, not a bare command name relying
      // on PATH lookup (known lib/proc.js gotcha, LO-REFERENCE.md) - bin
      // is bare when cwd === LO_HOME, which execvp can't resolve.
      const exe_path = (cwd === LO_HOME) ? join(cwd, bin) : bin
      exec2([...EXEC_WRAPPER, exe_path, '--build-snapshot', snapshot_path,
        ...(v8_opts.keep ? ['--keep'] : [])], verbose)
      if (v8_opts.snapshot_out) {
        write_file(v8_opts.snapshot_out, read_file(snapshot_path))
      }

      const final_embeds = post_snapshot_embeds === null ? [...libs, ...embeds] : post_snapshot_embeds
      console.log(`${AY}create${AD} builtins (with snapshot)`)
      create_builtins(final_embeds, main, config.os, [snapshot_path])
      console.log(`${AY}create${AD} main header (with snapshot)`)
      create_header(final_embeds, bindings, index, main, defaultOpts,
        snapshot_path, versions, v8_build_name)
      if (v8_opts.refs_out && is_file(join(LO_HOME, 'main.h'))) {
        write_file(v8_opts.refs_out, read_file(join(LO_HOME, 'main.h')))
      }

      assert(chdir(LO_HOME) === 0)
      console.log(`${AY}recompile${AD} builtins (with snapshot)`)
      if (os === 'linux') {
        exec2([...CC.split(' '), '-c', 'builtins_linux.S', '-o', 'builtins.o'], verbose)
      } else if (os !== 'win') {
        exec2([...CC.split(' '), '-c', 'builtins.S', '-o', 'builtins.o'], verbose)
      }
      console.log(`${AY}recompile${AD} main.cc (with snapshot)`)
      exec2(main_cc_args, verbose)
      commands.push({ command: main_cc_args.join(' '), directory: cwd, file: join(cwd, 'main.cc') })

      console.log(`${AY}re-link runtime (with snapshot)${AD}`)
      exec2([...LINK.split(' '), ...link_args, ...link_type.split(' '), ...WARN, '-o',
        `${bin}`, `${target}.o`, 'main.o', 'builtins.o', v8_lib,
        ...(os === 'linux' && MUSL ? ['musl-glibc-compat.o'] : []),
        ...static_libs, ...dynamic_libs, ...lib_paths].filter(v => v).flat(), verbose)
      assert(chdir(cwd) === 0)
    }


    write_file('compile_commands.json', encoder.encode(JSON.stringify(commands, null, '  ')))
  } catch (err) {
    throw err    
  } finally {
    if (!KEEP_GENERATED) {
      write_file(`${SAVE_DIR}builtins_linux.S`, builtins_linux_saved)
      write_file(`${SAVE_DIR}builtins.S`, builtins_saved)
      write_file(`${SAVE_DIR}main.h`, main_saved)
    }
  }
}

function create_binding (name) {
  return `const api = {
  noop: {
    parameters: [],
    result: 'void'
  }
}

const preamble = [
  'void noop () {',
  '}'
].join('\\n')

const name = '${name}'

const constants = {}

// put comments in here

export { name, api, constants, preamble }
`
}

function generate_config (config) {
  const { embeds = [], bindings = [], libs = [] } = config
  return `
const bindings = [${bindings.map(b => "'" + b + "'").join(',\n')}]
const libs = [${libs.map(l => "'" + l + "'").join(',\n')}]
const embeds = [${embeds.map(l => "'" + l + "'").join(',\n')}]

const target = '${config.target}'
const opt = '${config.opt || '-O3'}'

const v8_opts = {
  v8_cleanup: 0, v8_threads: 2, on_exit: 0,
  v8flags: '--stack-trace-limit=10 --use-strict --turbo-fast-api-calls --no-freeze-flags-after-init --cppgc-young-generation'
}

let link_type = '-rdynamic'
if (lo.core.os === 'linux') link_type += ' -fuse-ld=lld -static-libgcc'
if (lo.core.os === 'mac') {
  link_type += ' -w -framework CoreFoundation'
  bindings.push('mach')
}

const index = '${config.index}'
export default { bindings, libs, embeds, target, opt, v8_opts, link_type, index }
`
}

async function build (args) {
  let verbose = false
  if (args.includes('-v')) {
    args = args.filter(a => a !== '-v')
    verbose = true
  }
  await create_lo_home()
  const [ action = 'runtime', name = 'builder' ] = args
  if (action === 'runtime') {
    const config_name = `${name}.config.js`
    if (!is_file(config_name)) {
      if (config_name[0] !== '/' && is_file(join(LO_HOME, config_name))) {
        mkdir_all_safe(baseName(config_name))
        write_file(`${config_name}`, read_file(join(LO_HOME, config_name)))
      } else {
        const config = await import('runtime/base.config.js')
        config.default.target = fileName(name)
        config.default.index = `${config.default.target}.js`
        write_file(config_name, encoder.encode(generate_config(config.default)))
      }
    }
    const runtime_config = await import(config_name)
    await build_runtime(runtime_config.default, verbose)
  } else if (action === 'binding') {
    // todo: check if name is an existing binding and install that if it doesn't exist
    // or maybe this should be a different "add" command?
    const dir_path = `lib/${name}`
    if (!is_dir(dir_path)) {
      mkdir_all_safe(dir_path)
    }
    const file_path = `${dir_path}/api.js`
    if (!is_file(file_path)) {
      write_file(file_path, encoder.encode(create_binding(name)))
    }
    const so_path = `${dir_path}/${name}.${so_ext}`
    if (!is_file(so_path)) {
      if (is_file(`${join(LO_HOME, so_path)}`)) {
        write_file(so_path, read_file(join(LO_HOME, so_path)))
      } else {
        write_file(so_path, encoder.encode(create_binding(name)))
      }
    }
    // on mac the link checks this itself, against the running lo (-bundle_loader)
    const list_path = join(LO_HOME, 'runtime/lo.dynlist')
    await compile_bindings(name, verbose, OPT, true, [], os === 'linux' && is_file(list_path) ? list_path : '')
  } else {
    throw new Error('build command not understood')
  }
}

async function install (args = []) {
  // --docs and --bench for installing docs and bench repos in current dir
  let dest_path = args[0]
  if (!dest_path) {
    const HOME = lo.getenv('HOME')
    if (!HOME) throw new Error('HOME environment variable is not set')
    dest_path = join(HOME, '.lo/bin')
  }
  // we need to download the stdlib and install it in ~/.lo
  mkdir_all_safe(dest_path)
  const file_path = join(dest_path, 'lo')
  write_file(file_path, read_file(LO_PATH), defaultWriteFlags, S_IRWXU | S_IRWXG | S_IROTH)
  console.log(`${AY}lo${AD} has been installed at ${AG}${file_path}${AD}

to add ${AY}${dest_path}${AD} to your system path for this terminal
session. run this export command:

  export PATH="${dest_path}:$PATH"

to add it permanently edit your shell config and add the export.
  `)
}

async function upgrade (args) {
  console.log('upgrade not implemented')
}

async function uninstall (args) {
  console.log('uninstall not implemented')
}

function bootstrap_app_dir (app_name, config) {
  // todo - don't overwrite existing
  write_file('.gitignore', encoder.encode(`.lo
lib/**/*.cc
lib/**/*.o
lib/**/*.a
lib/**/*.so
lib/**/deps
globals.d.ts
tsconfig.json
${app_name}
`))
  // todo: don't overwrite existing
  write_file(`tsconfig.json`, encoder.encode(`{
  "files": ["${config.default.index}"],
  "compilerOptions": {
    "paths": {
      "lib": ["${LO_HOME}/lib"]
    },
    "types": [],
    "target": "es2022",
    "lib": ["es2023"],
    "outDir": "dist",
    "allowJs": true,
    "checkJs": true,
    "strict": true,
    "noImplicitAny": false,
    "isolatedModules": true,
    "noEmit": false,
    "module": "es2022"
  },
  "exclude": ["scratch", "v8", ".vscode", ".git", ".github"],
  "include": ["globals.d.ts", "lib"]
}`))
  // todo: don't overwrite existing
  write_file(`README.md`, encoder.encode(`
# Build
\`\`\`sh
lo build runtime ${app_name}
\`\`\`
# Run
\`\`\`sh
./${app_name}
\`\`\`
  `))
  if (lo.builtins().includes('globals.d.ts')) {
    // todo: don't overwrite existing
    write_file(`globals.d.ts`, encoder.encode(lo.builtin('globals.d.ts')))
  }
}

async function init (args = []) {
  const app_name = args[0] || fileName(lo.getcwd())
  const config = await import('runtime/core.config.js')
  config.default.target = app_name
  config.default.index = `${app_name}.js`
  if (!is_file(`${app_name}.config.js`)) {
    write_file(`${app_name}.config.js`, encoder.encode(generate_config(config.default)))
  }
//  bootstrap_app_dir(app_name, config)
  if (!is_file(`${app_name}.js`)) {
    write_file(`${app_name}.js`, encoder.encode(`console.log('hello')`))
  }
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const status = new Int32Array(3)
const org = getenv('LO_ORG') || 'just-js'
const project = getenv('LO_PROJECT') || 'lo'
const NOGEN = getenv('NOGEN')
const V8_LIB = getenv('LO_V8_LIB')
// todo: clean up api so we can pass a config in and run builds through api
const VERSION = getenv('LO_VERSION') || `${lo.version.lo.split('.').slice(0, 3).join('.')}`
const PREFIX = getenv('LO_PREFIX')
const RUNTIME = getenv('LO_RUNTIME') || 'lo'
const TARGET = getenv('LO_TARGET')
const LINK_TYPE = getenv('LO_LINK_TYPE') || '-rdynamic'
let OPT = getenv('LO_OPT') || '-O3'
// LO_EXEC_WRAPPER: a command to run the newly built binary with (its --build-snapshot pass) when it can't run on the
// build machine directly, e.g. an emulator for a cross build: 'qemu-aarch64 -L /path/to/sysroot'. Space-separated,
// prefixed to the command (like CMake's CMAKE_CROSSCOMPILING_EMULATOR)
const EXEC_WRAPPER = (getenv('LO_EXEC_WRAPPER') || '').split(' ').filter(w => w)
const WARN = (getenv('LO_WARN') ||
  '-Werror -Wpedantic -Wall -Wextra -Wno-unused-parameter -Wno-error=unknown-warning-option').split(' ')
const cwd = getcwd()
const LO_HOME = getenv('LO_HOME') || join(cwd, '.lo')
// build_runtime saves and restores the generated builtins/main.h here:
// LO_HOME when it's set, else the current directory as before
const SAVE_DIR = getenv('LO_HOME') ? `${LO_HOME}/` : ''
// LO_KEEP_GENERATED=1: leave the builtins_linux.S/builtins.S/main.h this
// build generates in place instead of restoring the previous ones, e.g. to
// regenerate the committed copies the Makefile's bootstrap build uses
const KEEP_GENERATED = getenv('LO_KEEP_GENERATED') === '1'
const v8 = getenv('V8_VERSION') || lo.version.v8.split('.').slice(0, 2).join('.')
const os = getenv('LO_OS') || core.os
const arch = getenv('LO_ARCH') || core.arch
const url_prefix = getenv('LO_URL_PREFIX') || `https://github.com/${org}`
const v8_path = getenv('LO_V8_PATH') || 'v8/releases/download'
const v8_url_prefix = `${url_prefix}/${v8_path}`
// todo: way to override these - usse env?
// todo: only set this if memory is > 16 GB on x86_64
// --huge-max-old-generation-size
let defaultOpts = {
  v8_cleanup: 0, v8_threads: 2, on_exit: 0,
  v8flags: '--stack-trace-limit=10 --use-strict --turbo-fast-api-calls --no-freeze-flags-after-init --cppgc-young-generation',
  prefix: PREFIX
}
// todo: clean this up
let c_compiler = 'clang'
if (os === 'mac' && arch === 'arm64') {
  c_compiler = 'clang -arch arm64'
} else {
  c_compiler = 'clang'
}
let cc_compiler = 'clang++'
if (os === 'mac' && arch === 'arm64') {
  cc_compiler = 'clang++ -arch arm64'
} else {
  cc_compiler = 'clang++'
}
// todo: allow overriding these
let link_args = '-s -O3'
if (os === 'mac') {
  if (arch === 'arm64') {
    link_args = '-s -arch arm64 -w -O3'
  } else {
    link_args = '-s -arch x86_64 -w -O3'
  }
} else if (os === 'linux') {
  link_args = '-s -fno-exceptions -O3'
}
// The oldest CPU a build runs on, the same as the Makefile's CPUFLAGS: not
// -march=native, so a binary built on one machine runs on others. x64 needs
// x86-64-v3 (AVX2, BMI2, FMA: Haswell, Zen 1 and later), Linux arm64 needs
// armv8-a+crc (cfzlib requires CRC32). LO_CPUFLAGS
// overrides it, e.g. LO_CPUFLAGS=-march=native for this machine only.
const CPUFLAGS = getenv('LO_CPUFLAGS') ||
  (arch === 'arm64' ? (os === 'mac' ? '-mcpu=apple-m1' : '-march=armv8-a+crc') : '-march=x86-64-v3')
// opt plus CPUFLAGS, unless opt already picks a CPU (-march= or -mcpu=)
function with_cpuflags (opt) {
  return /(^| )-m(arch|cpu)=/.test(opt) ? opt : `${opt} ${CPUFLAGS}`
}
OPT = with_cpuflags(OPT)

const ifdefs = {
  linux: '__linux__',
  mac: '__MACH__',
  win: '_WIN64'
}


const MUSL = getenv('MUSL') === '1'
const LINK = getenv('LINK') || cc_compiler
const CC = getenv('CC') || c_compiler
const CXX = getenv('CXX') || cc_compiler
const NM = getenv('NM') || 'nm'
// V8_COMPRESS_POINTERS must match repos/v8's own v8_enable_pointer_compression
// (all 6 args.*.gn platform files) or V8::Initialize() hard-aborts with
// "Embedder-vs-V8 build configuration mismatch" (real CI failure, run
// 32610257944) - api.cc's build_config compatibility check compares this
// embedder-side define against what libv8_monolith.a was actually built with.
// V8_CPPGC_MICROTASK_QUEUE must match repos/v8 v8_cppgc_microtask_queue
// (gni/v8.gni default true, not overridden in args.*.gn); V8 15.4 headers
// #error without it (v8-microtask-queue.h).
const CFLAGS = (getenv('CFLAGS') || `-fPIC -std=c++20 -c -fomit-frame-pointer -fno-rtti -fno-exceptions -DV8_TYPED_ARRAY_MAX_SIZE_IN_HEAP=64 -DV8_ALLOCATION_FOLDING -DV8_SHORT_BUILTIN_CALLS -DV8_COMPRESS_POINTERS -DV8_CPPGC_MICROTASK_QUEUE${MUSL ? ' -D_LARGEFILE64_SOURCE' : ''}`).split(' ')
const LARGS = (getenv('LARGS') || link_args).split(' ')
const so_ext = (os === 'linux' ? 'so' : (os === 'mac' ? 'so' : 'dll'))
config.os = os
config.arch = arch
let LO_PATH = '../../lo' // TODO

if (os === 'mac') {
  const { mach } = lo.load('mach')
  const max_path = lo.ptr(new Uint32Array([1024]))
  const path_name = lo.ptr(new Uint8Array(1024))
  assert(mach.get_executable_path(path_name.ptr, max_path.ptr) === 0)
  LO_PATH = lo.latin1Decode(path_name.ptr, max_path[0])
} else if (os === 'linux') {
  const path_name = lo.ptr(new Uint8Array(1024))
  const len = core.readlink('/proc/self/exe', path_name.ptr, 1024)
  assert(len > 0)
  LO_PATH = lo.latin1Decode(path_name.ptr, len)
}

export {
  build, build_runtime, create_binding, compile_bindings, create_lo_home,
  install, upgrade, uninstall, init,
  config
}
