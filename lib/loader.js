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

export { create_loader }
