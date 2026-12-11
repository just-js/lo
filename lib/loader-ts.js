// A module loader for TypeScript projects that run with no build step: .ts files are type-stripped as they load
// (lib/strip.js, ts-blank-space style), never transpiled. Experimental. Built on lib/loader.js:
// - relative ('./x.ts', '../x.ts') and absolute specifiers resolve against the importing file, not the cwd
// - './x.js' loads './x.ts' when only the .ts exists (TypeScript's NodeNext convention)
// - bare specifiers keep lo's rules: embedded builtins ('lib/fs.js')
// - syntax that needs transpilation (enum, namespace, parameter properties) fails with an error naming the file
//
// The project must type-check with "erasableSyntaxOnly" and "verbatimModuleSyntax": a type imported without the
// `type` keyword (`import { User }`) survives stripping and fails at run time with "does not provide an export".
//
//   import { create_ts_loader } from 'lib/loader-ts.js'
//   const loader = create_ts_loader()
//   loader.install()
//   await loader.import('/abs/path/main.ts')   // or './src/main.ts', relative to the cwd ('src/main.ts' is bare)
//
// Options: read(path) -> Uint8Array and is_file(path) -> bool (default lo.core.read_file and lo.core.isFile, which
// main.js provides; a runtime without main.js passes its own).
import { create_loader } from 'lib/loader.js'
import { strip } from 'lib/strip.js'

function normalize (path) {
  const out = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return `/${out.join('/')}`
}

const dirname = path => path.slice(0, path.lastIndexOf('/')) || '/'

function create_ts_loader (options = {}) {
  const read = options.read || (path => lo.core.read_file(path))
  const is_file = options.is_file || (path => lo.core.isFile(path))
  const decoder = new TextDecoder()

  function resolve (specifier, referrer) {
    let path
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      // an entry point (no importer) resolves against the cwd
      const base = referrer && referrer.startsWith('/') ? dirname(referrer) : lo.getcwd()
      path = normalize(`${base}/${specifier}`)
    } else if (specifier.startsWith('/')) {
      path = normalize(specifier)
    } else {
      return specifier
    }
    if (path.endsWith('.js') && !is_file(path) && is_file(`${path.slice(0, -3)}.ts`)) {
      path = `${path.slice(0, -3)}.ts`
    }
    return path
  }

  function source (key) {
    if (!key.startsWith('/')) {
      const src = lo.builtin(key)
      if (!src) throw new Error(`module not found: ${key}`)
      return src
    }
    const src = decoder.decode(read(key))
    if (!key.endsWith('.ts') && !key.endsWith('.mts')) return src
    const { code, unsupported, fails } = strip(src)
    if (unsupported.length || fails) {
      throw new Error(`${key}: needs transpilation, not just type stripping (${unsupported.join(', ') || `${fails} parse failures`})`)
    }
    return code
  }

  return create_loader({ resolve, source, source_sync: source })
}

export { create_ts_loader, normalize }
