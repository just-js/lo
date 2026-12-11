// lib/loader-ts.js: a TypeScript project in test/modules/ts/ runs with type stripping only, no transpilation.
// Run from the repo root, like make check.
import { create_ts_loader } from 'lib/loader-ts.js'

const { assert } = lo
const root = `${lo.getcwd()}/test/modules/ts`

// fn() must throw (or reject) with a message containing text
async function throws (fn, text) {
  try {
    await fn()
  } catch (err) {
    assert(err.message.includes(text), `expected "${text}", got ${err.message}`)
    return err
  }
  assert(false, `expected a throw containing "${text}"`)
}

// as main.js does: a rejection with no handler yet is fatal unless collected
async function collecting_unhandled (fn) {
  const on_unhandled = globalThis.onUnhandledRejection
  const unhandled = []
  globalThis.onUnhandledRejection = err => unhandled.push(err)
  try {
    return { result: await fn(), unhandled }
  } finally {
    globalThis.onUnhandledRejection = on_unhandled
  }
}

async function test () {
  const loader = create_ts_loader()
  loader.install()
  try {
    // .ts importing .ts across directories, relative to each importer: type-only imports and exports,
    // generics, as, satisfies, typed class fields
    const main = await loader.import(`${root}/main.ts`)
    assert(main.result === 'ada#7 (v1.0) count=4', main.result)
    assert(loader.cache.has(`${root}/lib/util.ts`) && loader.cache.has(`${root}/lib/types.ts`))

    // './lib/util.js' loads util.ts (NodeNext); the module is the one already loaded
    const nodenext = await loader.import(`${root}/nodenext.ts`)
    assert(nodenext.result === 'bob#3 (v1.0)', nodenext.result)

    // a type imported without `type` survives stripping: the project needs verbatimModuleSyntax
    await throws(() => loader.import(`${root}/elided.ts`), "does not provide an export named 'User'")

    // an enum needs transpilation: an error naming the file, not wrong code
    await collecting_unhandled(() =>
      throws(() => loader.import(`${root}/uses-enum.ts`), 'uses-enum.ts: needs transpilation, not just type stripping (enum)'))
  } finally {
    lo.loader.install()
  }

  // main.js's loader is back
  const { join } = await import('lib/path.js')
  assert(typeof join === 'function')
}

export { test }
