// lib/ffi.js sanity test, for every platform lo builds on (linux, mac and
// windows; x64 and arm64). Binds a few C library functions and checks the
// result of each one twice:
// - slow path: the first call from an interpreted caller goes through lib/core's
//   make_stub trampoline, a SlowCallback* and the generated slowcall wrapper
// - fast path: the same caller after %OptimizeFunctionOnNextCall, which V8
//   compiles with TurboFan, the tier that calls the generated fastcall wrapper
//   (fast API calls) directly; the test asserts the caller is TurboFan code
// Without fast calls in this V8 (a mini build, --jitless: lib/ffi's fastcalls is false) bind() makes slow calls
// only: the test checks that no fast call wrapper was compiled, and runs the slow path
//
// Not covered here: stack-passed arguments (more than 6 on System V x64, 4 on
// Windows, 8 on arm64), floating point, and callbacks from C into JS.
import { bind, fastcalls } from 'lib/ffi.js'

const { core, assert } = lo
const { os, arch } = core

lo.setFlags('--allow-natives-syntax')

// %-calls only parse with --allow-natives-syntax, which is set at runtime above
const optimize = new Function('caller', 'args', 'reset', `
  %PrepareFunctionForOptimization(caller);
  caller(...args);
  %OptimizeFunctionOnNextCall(caller);
  reset();
  const result = caller(...args);
  return { result, status: %GetOptimizationStatus(caller) };
`)
const kTurboFanned = 1 << 5

// a caller with a fixed number of arguments (fast API calls need the call
// site's argument count to match the C signature)
function callerFor (fn, n) {
  const names = Array.from({ length: n }, (_, i) => `a${i}`).join(', ')
  return new Function('fn', `return function (${names}) { return fn(${names}) }`)(fn)
}

// dlsym handle that searches every loaded image: RTLD_DEFAULT is 0 on linux
// (glibc and musl) and in lo's windows dlsym, but (void*)-2 on macOS
const anywhere = os === 'mac' ? Number(BigInt.asIntN(64, BigInt(core.RTLD_DEFAULT))) : 0

function sym (name) {
  const address = core.dlsym(anywhere, name)
  assert(address, `dlsym ${name} failed on ${os} ${arch}`)
  return address
}

let checks = 0

function check (label, actual, expected) {
  checks++
  if (actual !== expected) {
    throw new Error(`${os} ${arch} ${label}: got ${actual}, expected ${expected}`)
  }
}

// slow call, then the same call from TurboFan-optimized code
function run (label, fn, args, expected, verify = r => r, reset = () => {}) {
  const caller = callerFor(fn, args.length)
  check(`${label} (slow path)`, verify(caller(...args)), expected)
  reset()
  if (!fastcalls) {
    check(`${label} (no fast call wrapper)`, fn.fast_src === undefined, true)
    return
  }
  const { result, status } = optimize(caller, args, reset)
  check(`${label} (caller optimized by TurboFan)`, (status & kTurboFanned) !== 0, true)
  check(`${label} (fast path)`, verify(result), expected)
}

// no arguments, i32 result: lib/core's SlowCallbackI32 stub
const getpid = os === 'win'
  ? bind(sym('GetCurrentProcessId'), 'i32', [])
  : bind(sym('getpid'), 'i32', [])
run('getpid', getpid, [], core.getpid())

// one i32 argument, i32 result: SlowCallbackI32I32
const abs = bind(sym('abs'), 'i32', ['i32'])
run('abs', abs, [-42], 42)

// a string argument: the fastcall wrapper unwraps V8's one-byte string to
// its data pointer, the slow path passes a UTF-8 copy (SlowCallbackGeneric)
const strlen = bind(sym('strlen'), 'u32', ['string'])
run('strlen', strlen, ['hello, ffi'], 10)

// three arguments, void result, writing into a buffer we own
const memset = bind(sym('memset'), 'void', ['pointer', 'i32', 'u32'])
const buf = lo.ptr(new Uint8Array(64))
run('memset', memset, [buf.ptr, 0x5a, 32], true,
  () => buf.slice(0, 32).every(b => b === 0x5a) && buf[32] === 0,
  () => buf.fill(0))

// a slow-only binding (lib/core's bind_slowcall): never a fast call, but the
// optimized caller must still reach the slow path correctly
const abs_slow = bind(sym('abs'), 'i32', ['i32'], true)
run('abs (slow-only binding)', abs_slow, [-9], 9)

console.log(`ffi ${os} ${arch}: ${checks} checks passed${fastcalls ? '' : ' (no fast calls in this V8: slow calls only)'}`)
