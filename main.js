// @ts-check
// global classes

function bootstrap_runtime () {

class TextEncoder {
  encoding = 'utf-8'

  encode (input = '') {
    // todo: empty string
    // todo: result cache
    return utf8Encode(input)
  }

  /**
  * @param {string} src
  * @param {TypedArray} dest
  */
  encodeInto (src, dest) {
    // todo: pass a u32array(2) handle in here so we can return read, written
    if (!dest.ptr) ptr(dest)
    return { written: utf8EncodeInto(src, dest.ptr) }
  }
}

class TextDecoder {
  encoding = 'utf-8'

  /**
  * @param {TypedArray} u8
  */
  decode (u8) {
    // todo: result cache
    if (!u8.ptr) ptr(u8)
    return utf8Decode(u8.ptr, u8.length)
  }
}

// externally exposed functions

/**
* @param {Error} err
*/
function fix_stack (err) {
  err.stack = err.stack.split('\n')
    .filter(line => !line.match(/\s+at assert \(main\.js.+/))
    .join('\n')
}

/**
* @param {string} condition
* @param {function} message
*/
function assert (condition, message, ErrorType = Error) {
  if (!condition) {
    if (message && message.constructor.name === 'Function') {
      const err = new ErrorType(message(condition))
      fix_stack(err)
      throw(err)
    }
    const err = new ErrorType(message || "Assertion failed")
    fix_stack(err)
    throw(err)
  }
  return condition
}

function wrap (handle, fn, plen = 0) {
  if (!handle.ptr) ptr(handle)
  const call = fn
  const params = (new Array(plen)).fill(0).map((_, i) => `p${i}`).join(', ')
  // TODO: Number.IsSafeInteger check - return BigInt if not safe
  const f = new Function(
    'handle',
    'call',
    `return function ${fn.name} (${params}) {
    call(${params}${plen > 0 ? ', ' : ''}handle.ptr);
    return handle[0] + ((2 ** 32) * handle[1]);
  }`,)
  const fun = f(handle, call)
  if (fn.state) fun.state = fn.state
  return fun
}

function ptr (u8) {
  if (u8.ptr) return u8
  u8.ptr = get_address(u8)
//  u8.size = u8.byteLength // TODO: this is not right?
  return u8
}

function cstr (str) {
  const buf = ptr(encoder.encode(`${str}\0`))
//  buf.size = buf.size - 1
  return buf
}

function addr (u32) {
  return u32[0] + ((2 ** 32) * u32[1])  
}

function check_mode (val, mode) {
  return (val & S_IFMT) === mode
}

function is_file (path) {
  const fd = open(path, defaultReadFlags)
  if (fd <= 2) return false
  if (fstat(fd, stat.ptr) !== 0) return false
  close(fd)
  if (core.os === 'win') {
    return check_mode(stat16[3], S_IFREG)
  }
  if (core.os === 'mac') {
    // macOS struct stat: st_dev (4 bytes), then st_mode (u16) at offset 4
    return check_mode(stat16[2], S_IFREG)
  }
  return check_mode(stat32[MODE_WORD], S_IFREG)
}

function read_file (path, flags = defaultReadFlags, size = 0) {
  const fd = open(path, flags)
  assert(fd > 0, `failed to open ${path} with flags ${flags}`)
  if (size === 0) {
    assert(fstat(fd, stat.ptr) === 0)
    if (core.os === 'mac') {
      size = Number(st[12])
    } else if (core.os === 'win') {
      size = stat32[5]
    } else {
      size = Number(st[6])
    }
  }
  let off = 0
  let len = 0
  // todo - check for max size
  const u8 = ptr(new Uint8Array(size))
  while ((len = read(fd, u8.ptr, size - off)) > 0) off += len
  close(fd)
  return u8
}

function write_file (path, u8, flags = defaultWriteFlags, 
  mode = defaultWriteMode) {
  if (!u8.ptr) ptr(u8)
  const len = u8.length
  if (!len) return -1
  const fd = open(path, flags, mode)
  assert(fd > 0)
  const chunks = Math.ceil(len / 4096)
  let total = 0
  let bytes = 0
  for (let i = 0, off = 0; i < chunks; ++i, off += 4096) {
    const towrite = Math.min(len - off, 4096)
    bytes = write(fd, u8.ptr + off, towrite);
    if (bytes <= 0) break
    total += bytes
  }
  assert(bytes > 0)
  close(fd)
  return total
}

// this is called to load a binding linked into runtime or from an external
// shared library
function load (name) {
  if (libCache.has(name)) return libCache.get(name)
  let lib
  if (core.binding_loader) {
    lib = core.binding_loader(name)
    if (!lib) lib = library(name)
  } else {
    lib = library(name)
  }
  if (lib) {
    lib.internal = true
    libCache.set(name, lib)
    return lib
  }
  // todo: we leak this handle - need to be able to unload
  if (core.os === 'win') {
    // TODO
    return
  } else {
    const handle = core.dlopen(`lib/${name}/${name}.so`, RTLD_NOW) ||
      core.dlopen(`${LO_HOME}/lib/${name}/${name}.so`, RTLD_NOW)
    if (!handle) return
    const sym = core.dlsym(handle, `_register_${name}`)
    if (!sym) return
    lib = library(sym)
    lib.handle = handle
    if (!lib) return
  }
  lib.fileName = `lib/${name}/${name}.so`
  libCache.set(name, lib)
  return lib
}

// internal functions
// this is called by the synchronous CJS require() loader
function load_source_sync (specifier, resource) {
  let src = ''
  if (core.sync_loader) {
    src = core.sync_loader(specifier, resource)
    if (src) return src
  }
  src = lo.builtin(specifier)
  if (!src || (LO_CACHE === 1)) {
    // todo: path.join
    try {
      src = decoder.decode(read_file(specifier))
    } catch (err) {
      src = decoder.decode(read_file(`${LO_HOME}/${specifier}`))
    }
  }
  return src
}

// this is called when async ESM modules are loaded
async function load_source (specifier, resource) {
  let src = ''
  if (core.loader) {
    src = await core.loader(specifier, resource)
    if (src) return src
  }
  src = lo.builtin(specifier)
  if (!src || (LO_CACHE === 1)) {
    // todo: path.join
    try {
      src = decoder.decode(read_file(specifier))
    } catch (err) {
      src = decoder.decode(read_file(`${LO_HOME}/${specifier}`))
    }
  }
  if (specifier.substring(specifier.length - 3) === '.ts') {
    if (!strip) strip = (await import('lib/strip.js')).strip
    src = strip(src).code
  }
  return src
}

let strip

// --- begin vendored lib/loader.js (edit lib/loader.js, then `make vendor`; tools/vendor-loader.js) ---
// lo's module loader: ES modules (static imports and import()) and a CommonJS-style require(), built on the
// runtime's primitives (lo.loadModule, lo.evaluateModule, lo.setModuleCallbacks). It has no imports and no
// top-level code, so:
// - main.js carries a copy of it between the "vendored lib/loader.js" markers. Edit this file, then run
//   `make vendor` (tools/vendor-loader.js); `make check` fails while the copy differs.
// - a runtime built without main.js (a snapshot runtime) can embed it and bring it up by hand:
//     const { identity } = lo.loadModule(lo.builtin('lib/loader.js'), 'lib/loader.js')
//     const { create_loader } = lo.evaluateModule(identity)
//     const loader = create_loader()   // embedded builtins only
//     loader.install()                 // static imports and import() now work
//     const ns = await loader.import('lib/ffi.js')
//
// Hooks, all optional:
//   resolve(specifier, referrer) the module's key (its name and cache key). referrer is the importing module's key,
//                                or for import() the importing script's name. Default: the specifier unchanged,
//                                lo's own resolution (builtins by name, then paths, in the source hooks).
//   source(key, resource)        source text, or a promise of it: import() and the modules it statically imports
//   source_sync(key, resource)   source text: static imports reached while instantiating, and require().
//                                Default for both: the embedded builtin, or an error.
//   cache, require_cache         the Maps to use (main.js passes lo.moduleCache and lo.requireCache)

function create_loader (hooks = {}) {
  const { loadModule, evaluateModule } = lo
  const builtin_source = key => {
    const src = lo.builtin(key)
    if (!src) throw new Error(`module not found: ${key}`)
    return src
  }
  const resolve = hooks.resolve || (specifier => specifier)
  const source_sync = hooks.source_sync || builtin_source
  const source = hooks.source || source_sync
  const cache = hooks.cache || new Map()
  const require_cache = hooks.require_cache || new Map()
  // import() loads in flight, by key
  const loads = new Map()
  // module identity -> key, so a static import can be resolved against its importer
  const keys = new Map()

  function compile (src, key) {
    const mod = loadModule(src, key)
    keys.set(mod.identity, key)
    return mod
  }

  // async module loader (import()). Concurrent imports of one module share
  // its in-flight load, so it is compiled and run once. A failed load is
  // dropped from loads, so a later import retries a failed fetch; a module
  // whose code threw stays errored in V8 and rejects again.
  function on_module_load (specifier, resource) {
    if (!specifier) return
    const key = resolve(specifier, resource)
    let load = loads.get(key)
    if (!load) {
      load = load_and_evaluate(key, resource)
      loads.set(key, load)
      load.catch(() => loads.delete(key))
    }
    return load
  }

  async function load_and_evaluate (key, resource) {
    let mod = cache.get(key)
    if (!mod) {
      const src = await source(key, resource)
      // a static import may have loaded it while we waited
      mod = cache.get(key)
      if (!mod) {
        mod = compile(src, key)
        mod.resource = resource
        cache.set(key, mod)
        for (const request of mod.requests) {
          const request_key = resolve(request, key)
          if (cache.has(request_key)) continue
          const src = await source(request_key, resource)
          if (cache.has(request_key)) continue
          cache.set(request_key, compile(src, request_key))
        }
      }
    } else {
      // a cached module may be mid-way through its own synchronous evaluation
      // (it imported itself, or a module it statically imports did): that
      // finishes before any microtask runs, so evaluate after one
      await null
    }
    if (!mod.evaluated) {
      // the namespace, or a promise of it while a module with top-level await
      // is still running
      mod.namespace = await evaluateModule(mod.identity)
      mod.evaluated = true
    }
    return mod.namespace
  }

  // sync module loader: V8 calls it while instantiating, for each static
  // import, with the importing module's identity; it returns the identity of
  // the imported module, compiling it first if needed
  function on_module_instantiate (specifier, referrer) {
    const key = resolve(specifier, keys.get(referrer))
    const cached = cache.get(key)
    if (cached) return cached.identity
    const mod = compile(source_sync(key), key)
    cache.set(key, mod)
    return mod.identity
  }

  /**
  * an approximation of node.js synchronous require. not sure if this should
  * be here at all but it's useful for compatibility testing
  * todo: add parent path support like it was in just
  * @param file_path {string} path to the file to be required
  */
  function require (file_path) {
    if (require_cache.has(file_path)) {
      return require_cache.get(file_path).exports
    }
    const src = source_sync(file_path)
    const f = new Function('exports', 'module', 'require', src)
    const mod = { exports: {} }
    f.call(globalThis, mod.exports, mod, require)
    require_cache.set(file_path, mod)
    return mod.exports
  }

  function install () {
    lo.setModuleCallbacks(on_module_load, on_module_instantiate)
  }

  return {
    on_module_load, on_module_instantiate, require, install,
    import: specifier => on_module_load(specifier),
    resolve, cache, require_cache, keys
  }
}
// --- end vendored lib/loader.js ---

/**
* handle any exceptions in async code that did not have a handler
* the best thing to do is die gracefully and log as much as possible
* we should make what happens here configurable
* @param err { Error } a javascript Error object
*/
function on_unhandled_rejection (err) {
  console.error(`${AR}Unhandled Rejection${AD}`)
  die(err, true)
}

const builtin_cache = new Map()

function on_load_builtin (identifier, is_source = true) {
  if (!is_source) {
    return builtin(identifier, true);
  }
  if (builtin_cache.has(identifier)) return builtin_cache.get(identifier)
  // todo: use the actual index.js specified for the compiled runtime if we are in a compiled runtime
  if (identifier === 'worker_source.js') {
    builtin_cache.set(identifier, workerSource)
    return workerSource
  }
  builtin_cache.set(identifier, builtin(identifier))
  return builtin(identifier)
}

function wrap_getenv () {
  const { getenv } = core
//  const getenv = wrap(handle, core.getenv, 1)
  return str => {
    const ptr = getenv(str)
    if (!ptr) return ''
//    console.error(ptr)
    const len = strnlen(ptr, MAX_ENV)
//    console.error(len === 0)
    if (len === 0) return ''
    return lo.utf8Decode(ptr, len)
  }
}

function wrap_getcwd () {
  const getcwd = core.getcwd
  const cwdbuf = ptr(new Uint8Array(MAX_DIR))

  return () => {
    const ptr = getcwd(cwdbuf.ptr, cwdbuf.length)
    if (!ptr) return ''
    const len = strnlen(ptr, MAX_DIR)
    if (len === 0) return ''
    return utf8Decode(ptr, len)
  }
}

function die (err, hide_fatal = false) {
  if (!hide_fatal) console.error(`${AR}Fatal Exception${AD}`)
  handle_error(err)
  console.error(`${AY}process will exit${AD}`)
  exit(1)
}

const { 
  utf8EncodeInto, utf8Encode, utf8Decode, getAddress, args, exit, builtin,
  library, workerSource, loadModule, evaluateModule, hrtime, wrapMemory
} = lo
const { core } = library('core')
const {
  O_WRONLY, O_CREAT, O_TRUNC, O_RDONLY, S_IWUSR, S_IRUSR, S_IRGRP, S_IROTH,
  S_IFREG, STDOUT, STDERR, S_IFMT, RTLD_NOW
} = core
const {
  write_string, open, fstat, read, write, close, strnlen
} = core

function little_endian () {
  const buffer = new ArrayBuffer(2)
  new DataView(buffer).setInt16(0, 256, true)
  return new Int16Array(buffer)[0] === 256
}

function get_address (buf) {
  getAddress(buf, handle)
  return addr(handle)
}

const handle = new Uint32Array(2)
const MAX_ENV = core.os === 'win' ? 32767 : 65536 // maximum environment variable size - todo
const MAX_DIR = 65536 // maximum path len - todo
const isatty = core.isatty(STDOUT)
const AD = isatty ? '\u001b[0m' : '' // ANSI Default
const A0 = isatty ? '\u001b[90m' : '' // ANSI Black
const AR = isatty ? '\u001b[91m' : '' // ANSI Red
const AG = isatty ? '\u001b[92m' : '' // ANSI Green
const AY = isatty ? '\u001b[93m' : '' // ANSI Yellow
const AB = isatty ? '\u001b[94m' : '' // ANSI Blue
const AM = isatty ? '\u001b[95m' : '' // ANSI Magenta
const AC = isatty ? '\u001b[96m' : '' // ANSI Cyan
const AW = isatty ? '\u001b[97m' : '' // ANSI White
let defaultReadFlags = O_RDONLY
let defaultWriteFlags = O_WRONLY | O_CREAT | O_TRUNC
let defaultWriteMode = S_IRUSR | S_IWUSR | S_IRGRP | S_IROTH
if (core.os === 'win') {
  defaultWriteFlags = O_WRONLY | O_CREAT | O_TRUNC | core._O_BINARY
  defaultWriteMode = core._S_IWRITE
  defaultReadFlags = O_RDONLY | core._O_BINARY
}
core.defaultWriteFlags = defaultWriteFlags
core.defaultWriteMode = defaultWriteMode
const encoder = new TextEncoder()
const decoder = new TextDecoder()
handle.ptr = get_address(handle)
//const env_buf = ptr(new Uint8Array(MAX_ENV))
const stat = ptr(new Uint8Array(160))
const stat32 = new Uint32Array(stat.buffer)
const stat16 = new Uint16Array(stat.buffer)
const st = new BigUint64Array(stat.buffer)
const moduleCache = new Map()
const requireCache = new Map()
const libCache = new Map()
// lib/loader.js (vendored above), with main.js's source loading: core.loader
// hooks, builtins, files, LO_CACHE, .ts stripping
const loader = create_loader({
  source: load_source,
  source_sync: load_source_sync,
  cache: moduleCache,
  require_cache: requireCache
})
const { on_module_load, on_module_instantiate, require } = loader
// todo: check errors
globalThis.console = {
  log: str => write_string(STDOUT, `${str}\n`),
  error: str => write_string(STDERR, `${str}\n`)
}
globalThis.onUnhandledRejection = on_unhandled_rejection
globalThis.require = require
globalThis.TextEncoder = TextEncoder
globalThis.TextDecoder = TextDecoder
lo.colors = { AD, A0, AR, AG, AY, AB, AM, AC, AW }
lo.builtin = on_load_builtin
lo.utf8Encode = utf8Encode
lo.load = load
lo.hrtime = function () {
  hrtime(handle.ptr)
  return handle[0] + ((2 ** 32) * handle[1])
}
//lo._hrtime = hrtime
//lo.hrtime = wrap(handle, hrtime, 0)
//lo.getAddress = wrap(handle, getAddress, 1)
lo.assert = assert
lo.moduleCache = moduleCache
lo.libCache = libCache
lo.requireCache = requireCache
lo.wrap = wrap
lo.handle_error = handle_error
lo.wrapMemory = (ptr, len, free = 0) => 
  new Uint8Array(wrapMemory(ptr, len, free))
lo.cstr = cstr
lo.ptr = ptr
lo.addr = addr
lo.core = core
// todo: should we just overwrite the existing ones and not put these on "lo"?
lo.getenv = wrap_getenv()
if (core.os !== 'win') {
  // TODO
  lo.setenv = lo.core.setenv
}
lo.getcwd = wrap_getcwd()
const LO_HOME = lo.getenv('LO_HOME') || lo.getcwd()
const LO_CACHE = parseInt(lo.getenv('LO_CACHE') || '0', 10)
core.homedir = LO_HOME
//if (core.dlopen) core.dlopen = wrap(handle, core.dlopen, 2)

//core.dlsym = wrap(handle, core.dlsym, 2)
//core.mmap = wrap(handle, core.mmap, 6)
//core.calloc = wrap(handle, core.calloc, 2)
//core.malloc = wrap(handle, core.malloc, 1)
//core.memcpy = wrap(handle, core.memcpy, 3)
//core.memmove = wrap(handle, core.memmove, 3)
//core.aligned_alloc = wrap(handle, core.aligned_alloc, 2)
core.isFile = is_file
core.read_file = read_file
core.write_file = write_file
core.little_endian = little_endian()

// todo: optimize this - return numbers and make a single call to get both
const MODE_WORD = core.arch === 'arm64' ? 4 : 6
const _builtins = lo.builtins()
lo.builtins = () => _builtins
const _libraries = lo.libraries()
lo.libraries = () => _libraries
// todo: depracte lo.libraries() in favour of lo.bindings()
lo.bindings = lo.libraries
//delete lo.library
//const noop = () => {}
//core.loader = core.sync_loader = noop
// todo. we can override these to deny any access to internal modules for any user code
// question - does this operate globally or do we get a new one per isolate?
lo.setModuleCallbacks(on_module_load, on_module_instantiate)
lo.on_module_load = on_module_load
lo.on_module_instantiate = on_module_instantiate
lo.loader = loader

// TODO: remove camel case names when we do a cleanup
/*
const usage = lo.heap_usage
const heapstats = new BigUint64Array(16)
lo.heap_usage = () => {
  usage(heapstats)
  const [
    total_heap_size, used_heap_size, external_memory, does_zap_garbage, 
    heap_size_limit, malloced_memory, number_of_detached_contexts, 
    number_of_native_contexts, peak_malloced_memory, total_available_size,
    total_heap_size_executable, total_physical_size
  ] = heapstats
  return {
    total_heap_size, used_heap_size, external_memory, does_zap_garbage, 
    heap_size_limit, malloced_memory, number_of_detached_contexts, 
    number_of_native_contexts, peak_malloced_memory, total_available_size,
    total_heap_size_executable, total_physical_size
  }
}
*/

const heapstats = new BigUint64Array(16)
const usage = lo.heap_usage
lo.heap_usage = () => usage(heapstats) || heapstats

core.readFile = read_file
core.writeFile = write_file
lo.evaluate_module = lo.evaluateModule
lo.get_address = get_address
//lo.get_address = lo.getAddress
lo.latin1_decode = lo.latin1Decode
lo.lib_cache = lo.libCache
lo.load_module = lo.loadModule
lo.module_cache = lo.moduleCache
lo.next_tick = lo.nextTick
lo.pump_message_loop = lo.pumpMessageLoop
lo.read_memory = lo.readMemory
lo.read_memory_at_offset = lo.readMemoryAtOffset
lo.register_callback = lo.registerCallback
lo.require_cache = lo.requireCache
lo.run_microtasks = lo.runMicroTasks
lo.run_script = lo.runScript
lo.set_flags = lo.setFlags
lo.set_module_callbacks = lo.setModuleCallbacks
lo.unwrap_memory = lo.unwrapMemory
lo.utf8_decode = lo.utf8Decode
lo.utf8_encode = lo.utf8Encode
lo.latin1_encode = lo.latin1Encode
lo.utf8_encode_into = lo.utf8EncodeInto
lo.utf8_encode_into_at_offset = lo.utf8EncodeIntoAtOffset
lo.utf8_length = lo.utf8Length
lo.wrap_memory = lo.wrapMemory
lo.latin1_decode = lo.latin1Decode
globalThis.performance = {
  now: () => lo.hrtime() / 1e6
}

const { lo_callback_address, isolate_start_address } = lo

lo.lo_callback_address = () => {
  lo_callback_address(handle)
  return addr(handle)
}

lo.isolate_start_address = () => {
  isolate_start_address(handle)
  return addr(handle)
}

// todo: fix this and write up/decide exactly what module resolution does
// currently we check/open each file twice
/*
core.loader = specifier => {
  if (is_file(specifier)) return
  const home_path = `${LO_HOME}/${specifier}`
  if (is_file(home_path)) return decoder.decode(read_file(home_path))
}

core.binding_loader = name => {
  const handle = core.dlopen(`${LO_HOME}/lib/${name}/${name}.so`, 1)
  if (!handle) return
  const sym = core.dlsym(handle, `_register_${name}`)
  if (!sym) return
  const lib = library(sym)
  if (!lib) return
  lib.fileName = `lib/${name}/${name}.so`
  lib.handle = handle
  libCache.set(name, lib)
  return lib
}
*/

function show_usage () {
//  console.log('show_usage not implemented')
}

function get_lines_for_error (file_name, line_num, col_num) {
//  console.log(`get_lines_for_error ${file_name}`)
  if (lo.builtins().includes(file_name)) {
    return builtin(file_name)
      .split('\n')
      .slice(line_num - 5, line_num + 5)
      .map((l, i) => `${AY}${(i + line_num - 4).toString().padStart(4, ' ')}${AD}: ${i === 4 ? AM : ''}${l}${AD}`)
      .join('\n')
  }
  if (lo.module_cache.has(file_name)) {
    return lo.module_cache.get(file_name).src
      .split('\n')
      .slice(line_num - 5, line_num + 5)
      .map((l, i) => `${AY}${(i + line_num - 4).toString().padStart(4, ' ')}${AD}: ${i === 4 ? AM : ''}${l}${AD}`)
      .join('\n')
  }
  // we might have failed importing the module, which means it won't be in the cache, so try to read it from the path
  try {
    const src = decoder.decode(read_file(file_name))
    return src
      .split('\n')
      .slice(line_num - 5, line_num + 5)
      .map((l, i) => `${AY}${(i + line_num - 4).toString().padStart(4, ' ')}${AD}: ${i === 4 ? AM : ''}${l}${AD}`)
      .join('\n')

  } catch (err) {
    // eat the exception
//    console.log(`error loading ${file_name}`)
//    console.log(err.stack)
  }
  return ''
}

const rx_err = /\(?([\w\/\.\-_]+):(\d+):(\d+)\)?/

function handle_error (err) {
  const { stack } = err
  try {
    const stack_lines = stack.split('\n')
    if (stack_lines.length > 1) {
      const match = rx_err.exec(stack_lines[1])
      if (match && match.length > 3) {
        const file_name = match[1].trim()
        const line_num = parseInt(match[2], 10)
        const col_num = parseInt(match[3], 10)
        const lines = get_lines_for_error(file_name, line_num, col_num)
        console.error(`${AR}Error${AD} ${err.message}${AD}\n${stack.split('\n').slice(1).join('\n')}`)
        console.error(lines)
        return
      }
    }
  } catch (err) {}
  console.error(`${AR}Error${AD} ${err.message}${AD}\n${stack.split('\n').slice(1).join('\n')}`)
}

async function handleCommand (args) {
  const command = args[1]
  if (command === 'gen') {
    const src = await (await import('lib/gen.js')).gen(args.slice(2))
    console.log(src)
  } else if (command === 'build') {
    //todo: should be awaited
    await (await import('lib/build.js')).build(args.slice(2))
  } else if (command === 'install') {
    await (await import('lib/build.js')).install(args.slice(2))
  } else if (command === 'init') {
    await (await import('lib/build.js')).init(args.slice(2))
  } else if (command === 'uninstall') {
    await (await import('lib/build.js')).uninstall(args.slice(2))
  } else if (command === 'upgrade') {
    await (await import('lib/build.js')).upgrade(args.slice(2))
  } else if (command === 'repl') {
    await (await import('lib/repl.js')).repl()
  } else if (command === 'eval') {
    await (new AsyncFunction(args[2]))()
  } else {
    let filePath = command
    const { main, serve, test, bench } = await import(filePath)
    const pargs = args.slice(2)
    if (test) await test(...pargs)
    if (bench) await bench(...pargs)
    if (main) await main(...pargs)
    if (serve) await serve(...pargs)
  }
}

// import a module synchronously: compile it into the loader's cache (so a later
// import() of the same specifier gets the same module) and evaluate it. Only for
// modules without top-level await, whose namespace evaluateModule returns directly.
function import_sync (specifier) {
  return lo.evaluateModule(loader.on_module_instantiate(specifier))
}

// Run the event loop with a microtask checkpoint after every poll, so promise
// reactions queued by loop callbacks (and wasm suspended with JSPI) run while the
// loop is still going, not after it has finished.
//
// Must be called from code that is not itself running as a microtask: V8 skips
// an explicit checkpoint while microtasks are running, so if this ran after an
// await (or in a .then) every runMicroTasks() here would do nothing. global_main
// calls it synchronously from the module's own evaluation for that reason.
function run_loop (loop) {
  // the script's import and its top-level code, up to its first real wait
  lo.runMicroTasks()
  while (loop.poll() > 0) lo.runMicroTasks()
}

function global_main () {
  // todo: upgrade, install etc. maybe install these as command scripts, but that would not be very secure
/*
  if (args.length === 1) {
    show_usage()
    return
  }
*/
//      lo.print('i\n')
  if (core.os === 'win') {
    handleCommand(args).catch(err => { handle_error(err); exit(1) })
  } else {
    // synchronous imports: no await anywhere before run_loop() below
    const { Loop } = import_sync('lib/loop.js')
    const { Timer } = import_sync('lib/timer.js')

    const loop = new Loop()
    lo.loop = loop

    globalThis.setTimeout = (fn, ms) => {
      const timer = new Timer(loop, ms, () => {
        timer.close()
        fn()
      })
      return timer
    }
    globalThis.clearTimeout = timer => timer.close()
    globalThis.setInterval = (fn, ms) => new Timer(loop, ms, fn)
    globalThis.clearInterval = globalThis.clearTimeout
    globalThis.setImmediate = fn => loop.setImmediate(fn)

    // starts the script's import; the rest of the command runs in microtasks,
    // which run_loop's checkpoints drive
    if (workerSource) {
      import_sync('worker_source.js')
    } else {
      handleCommand(args).catch(err => { handle_error(err); exit(1) })
    }
    run_loop(loop)
  }
}

const AsyncFunction = async function () {}.constructor

if (!workerSource && args.length === 1) {
  show_usage()
} else {
  try {
    global_main()
  } catch (err) {
    die(err)
  }
}

} // end bootstrap_runtime

try {
  bootstrap_runtime()
} catch (err) {
  lo.print(`${err.stack}\n`)
}

export {}
