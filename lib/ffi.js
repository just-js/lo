import { Assembler, Compiler, Registers, compiler, asm } from 'lib/asm.js'

/*
from: lib/core/api.js

typedef void (*lo_fast_call)(void*);

fastcall: {
  parameters: ['pointer'],
  pointers: ['struct fastcall*'],
  result: 'void',
  name: 'lo_fastcall'
},

void lo_fastcall (struct fastcall* state) {
  ((lo_fast_call)state->fn)(&state->args);
}

void bind_slowcallSlow(const FunctionCallbackInfo<Value> &args) {
void bind_fastcallSlow(const FunctionCallbackInfo<Value> &args) {
  struct fastcall* state = reinterpret_cast<struct fastcall*>(
    Local<Integer>::Cast(args[0])->Value());
}

struct fastcall {
  void* wrapper;      // 0-7   :   v8 fastcall wrapper function pointer
  uint8_t result;     // 8     :   the type of the result
  uint8_t nparam;     // 9     :   the number of args (max 255) 
  uint8_t param[30];  // 10-39 :   an array of types of the arguments
  uint64_t args[32];  // 40-295:   an array of pointer slots for arguments
                      // these will be filled in dynamically by 
                      // lo::core::SlowCallback for the slow call
                      // and then the slowcall wrapper will shift them from
                      // this structure into regs + stack and make the call
  void* fn;           // 296-303:  the slowcall wrapper function pointer
};


https://godbolt.org/z/zqPrY4r1P

*/

//const callback_address = assert(dlsym(0, 'lo_callback'))

function needs_unwrap (t) {
  switch (t) {
    case Types.buffer:
    case Types.pointer:
    case Types.u32array:
    case Types.u64:
    case Types.i64:
      return true
    default:
      return false
  }
}

// todo: rules for floating point and structs
// todo: if result is a struct we have to do weird things
function stack_size (params) {
  let n = Math.max(params.length - 6, 0)
  if (n % 2 > 0) n++
  return n * 8
}

function platform_x64 () {
  function compile_slowcall (address, result, params) {
    asm.reset()
    asm.push(rbx)
    asm.movreg(rdi, rbx)
    // todo we could just push rdi and use it instead of rbx
    const size = stack_size(params)
    if (size > 0) asm.sub(rsp, size)
    let state_off = 56
    let stack_off = 0
    for (let i = 0; i < Math.min(params.length, max_args); i++) {
      const type = params[i]
      if (i === 0) {
        // todo, function map/vtable
        if (type === Types.f32 || type === Types.f64) {
          // todo
          //asm.mov(rbx, xmm0, 8)
        } else {
          asm.movsrc(rbx, rdi, 8) // we start at offset 8 as first slot is for the result
        }
      } else if (i === 1) {
        asm.movsrc(rbx, rsi, 16)
      } else if (i === 2) {
        asm.movsrc(rbx, rdx, 24)
      } else if (i === 3) {
        asm.movsrc(rbx, rcx, 32)
      } else if (i === 4) {
        asm.movsrc(rbx, r8, 40)
      } else if (i === 5) {
        asm.movsrc(rbx, r9, 48)
      } else {
        asm.movsrc(rbx, rax, state_off)
        asm.movdest(rax, rsp, stack_off)
        state_off += 8
        stack_off += 8
      }
    }
    asm.call(address)
    if (result !== Types.void) {
      if (result === Types.f32 || result === Types.f64) {
        // todo
        //asm.mov(xmm0, rbx, null, 0)
      } else {
  //      asm.movabs(Math.pow(2, 31), rax)
        asm.movdest(rax, rbx, 0)
      }
    }
    if (size > 0) asm.add(rsp, size)
    asm.pop(rbx)
    asm.ret()
    return compiler.compile(asm.bytes())
  }

  function compile_fastcall (address, result, params, kHasReceiver = true) {
    asm.reset()
    let size = stack_size(params)
    let caller_off = size + 8
    let stack_off = 0
    // if we don't have any arguments and the return does not need to be 
    // unwrapped then we can just let v8 call the target directly
    if (params.length === 0 && !needs_unwrap(result)) return address
    if (size > 0) {
      asm.sub(rsp, size)
    }
    if (kHasReceiver) {
      for (let i = 0; i < Math.min(params.length, max_args); i++) {
        if (i === 0) {
          if (params[i] === Types.buffer || params[i] === Types.u32array) {
            asm.movsrc(rsi, rdi, 8)
          } else if (params[i] === Types.string) {
            asm.movsrc(rsi, rdi, 0)
          } else {
            asm.movreg(rsi, rdi)
          }
        } else if (i === 1) {
          if (params[i] === Types.buffer || params[i] === Types.u32array) {
            asm.movsrc(rdx, rsi, 8)
          } else if (params[i] === Types.string) {
            asm.movsrc(rdx, rsi, 0)
          } else {
            asm.movreg(rdx, rsi)
          }
        } else if (i === 2) {
          if (params[i] === Types.buffer || params[i] === Types.u32array) {
            asm.movsrc(rcx, rdx, 8)
          } else if (params[i] === Types.string) {
            asm.movsrc(rcx, rdx, 0)
          } else {
            asm.movreg(rcx, rdx)
          }
        } else if (i === 3) {
          asm.movreg(r8, rcx)
        } else if (i === 4) {
          asm.movreg(r9, r8)
        } else if (i === 5) {
          asm.movsrc(rsp, r9, caller_off)
          caller_off += 8
        } else {
          asm.movsrc(rsp, rax, caller_off)
          asm.movdest(rax, rsp, stack_off)
          caller_off += 8
          stack_off += 8
        }
      }
    }
    if (needs_unwrap(result)) {
      //asm.movsrc(rsp, rax, caller_off)
      //asm.movdest(rax, rsp, stack_off)
    }
    if (size > 0) {
      asm.call(address)
      asm.add(rsp, size)
      asm.ret()
    } else {
      asm.jmp(address)
    }
    return compiler.compile(asm.bytes())
  }

  function generate_real_callback (ctx, { result, parameters, callback }) {
    const u32 = new Uint32Array(ctx.buffer)
    const i32 = new Int32Array(ctx.buffer)
    const u64 = new BigUint64Array(ctx.buffer)
    const source = []
    if (result === 'u32') {
      source.push(`u32[4] = callback(`)
    } else if (result === 'i32') {
      source.push(`i32[4] = callback(`)
    } else {
      source.push(`callback(`)
    }
    let off = 24
    for (const param of parameters) {
      if (off > 24) source.push(', ')
      if (param === 'u32') {
        source.push(`u32[${off / 4}]`)
      } else if (param === 'i32') {
        source.push(`i32[${off / 4}]`)
      } else if (param === 'pointer') {
        source.push(`Number(u64[${off / 8}])`)
      }
      off += 8
    }
    source.push(')\n')
    return (new Function('i32', 'u32', 'u64', 'callback', `return function () {\n${source.join('')}\n}`))(i32, u32, u64, callback)
  }

  function generate_callback (def) {
    const { parameters, result } = def
    const nArgs = parameters.length
    if (nArgs > 6) throw new Error('more than 6 arguments not yet implemented')
    const ctx = ptr(new Uint8Array(((nArgs + 3) * 8)))
    lo.register_callback(ctx.ptr, generate_real_callback(ctx, def), nArgs)
    asm.reset()
      .movabs(ctx.ptr, rax)
    if (nArgs > 0) asm.movdest(rdi, rax, 24)
    if (nArgs > 1) asm.movdest(rsi, rax, 32)
    if (nArgs > 2) asm.movdest(rdx, rax, 40)
    if (nArgs > 3) asm.movdest(rcx, rax, 48)
    if (nArgs > 4) asm.movdest(r8, rax, 56)
    if (nArgs > 5) asm.movdest(r9, rax, 64)
    if (!callback_address) callback_address = lo.lo_callback_address()
    asm.movreg(rax, rdi)
      .push(r15)
      .movreg(rax, r15)
      .call(callback_address)
    if (result && result !== 'void') asm.movsrc(r15, rax, 16)
    asm.pop(r15)
      .ret()
    return { context: ctx, fn: compiler.compile(asm.bytes()) }
  }

  return { compile_slowcall, compile_fastcall, generate_callback }
}

function platform_arm64 () {
  const { x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13, x14, x15, x16, x17, x19, x20, x29, x30, sp } = Registers

  // AAPCS64: integer/pointer arguments in x0-x7, then the stack (not handled
  // here: at most 8 arguments, 7 for fast calls with a receiver). x16/x17 are
  // scratch registers any callee or PLT stub may clobber; x19 is callee-saved.

  // V8 calls the fast target with the receiver in x0: move every argument
  // down one register, unwrapping typed arrays (data pointer at +8) and
  // strings (at +0) as platform_x64 does, then tail-call the target.
  function compile_fastcall (address, result, params, kHasReceiver = true) {
    if (params.length === 0 && !needs_unwrap(result)) return address
    if (!kHasReceiver) return address
    if (params.length > 7) throw new Error('arm64 ffi: at most 7 arguments for a fast call')
    asm.reset()
    for (let i = 0; i < params.length; i++) {
      const src = Registers[`x${i + 1}`]
      const dest = Registers[`x${i}`]
      const type = params[i]
      if (type === Types.buffer || type === Types.u32array) {
        asm.ldr(src, dest, 8)
      } else if (type === Types.string) {
        asm.ldr(src, dest, 0)
      } else {
        asm.movreg(src, dest)
      }
    }
    asm.movabs(x17, address)
    asm.br(x17)
    return compiler.compile(asm.bytes())
  }

  // called as lo_fastcall's fn(&state->args): slot 0 receives the result,
  // the arguments start at slot 1 (offset 8). The args pointer is kept in
  // callee-saved x19 (saved with x20 to keep sp 16-byte aligned) across the
  // call, since x16/x17 do not survive it.
  function compile_slowcall (address, result, params) {
    if (params.length > 8) throw new Error('arm64 ffi: at most 8 arguments')
    asm.reset()
    asm.stp(x29, x30, sp, -16)
    asm.stp(x19, x20, sp, -16)
    asm.movreg(x0, x19)
    for (let i = 0; i < params.length; i++) {
      asm.ldr(x19, Registers[`x${i}`], 8 + i * 8)
    }
    asm.movabs(x17, address)
    asm.blr(x17)
    if (result !== Types.void) asm.stri(x0, x19, 0)
    asm.ldp(x19, x20, sp, 16)
    asm.ldp(x29, x30, sp, 16)
    asm.ret()
    return compiler.compile(asm.bytes())
  }

  function generate_callback () {
    throw new Error('Not Implemented')
  }

  return { compile_slowcall, compile_fastcall, generate_callback }
}

// Windows x64 (Microsoft x64 calling convention): integer/pointer args in
// rcx, rdx, r8, r9, then on the stack; the caller always reserves 32 bytes of
// "shadow space" above the return address, so the first stack argument is at
// [rsp + 40] on entry; rbx is callee-saved; rsp is 16-byte aligned at a call.
// Floating point arguments are not handled, as in platform_x64.
function platform_win64 () {
  // a function, not a const: platform_specific() runs while this module is
  // still loading, before the register constants below are initialized
  const arg_regs = () => [rcx, rdx, r8, r9]

  // bytes to reserve below a call: shadow space + stack args, rounded so rsp
  // ends 16-byte aligned (`entry_misaligned`: rsp is 8 mod 16 at entry)
  function frame_size (nstack, entry_misaligned) {
    let n = 32 + nstack * 8
    if (entry_misaligned) {
      if (n % 16 === 0) n += 8
    } else if (n % 16 !== 0) {
      n += 8
    }
    return n
  }

  // the slowcall wrapper is called as lo_fastcall's fn(&state->args): slot 0
  // receives the result, the arguments start at slot 1 (offset 8)
  function compile_slowcall (address, result, params) {
    asm.reset()
    asm.push(rbx)                     // rsp is now 16-byte aligned
    asm.movreg(rcx, rbx)              // rbx = &state->args
    const n = Math.min(params.length, max_args)
    const size = frame_size(Math.max(n - 4, 0), false)
    asm.sub(rsp, size)
    for (let i = 0; i < n; i++) {
      if (i < 4) {
        asm.movsrc(rbx, arg_regs()[i], 8 + i * 8)
      } else {
        asm.movsrc(rbx, rax, 8 + i * 8)
        asm.movdest(rax, rsp, 32 + (i - 4) * 8)
      }
    }
    asm.call(address)
    if (result !== Types.void && result !== Types.f32 && result !== Types.f64) {
      asm.movdest(rax, rbx, 0)
    }
    asm.add(rsp, size)
    asm.pop(rbx)
    asm.ret()
    return compiler.compile(asm.bytes())
  }

  // V8 calls the fast target with the receiver as the first argument (unless
  // kHasReceiver is false): drop it by moving every argument down one slot,
  // unwrapping typed arrays (data pointer at +8) and strings (at +0).
  function compile_fastcall (address, result, params, kHasReceiver = true) {
    if (params.length === 0 && !needs_unwrap(result)) return address
    if (!kHasReceiver) return address
    asm.reset()
    const n = Math.min(params.length, max_args)
    const nstack = Math.max(n - 4, 0)
    // with no stack arguments for the target the caller's frame (and its
    // shadow space) can be reused: shuffle registers and jump
    const size = nstack > 0 ? frame_size(nstack, true) : 0
    if (size > 0) asm.sub(rsp, size)
    // caller argument j (0 = receiver) on entry: j < 4 in arg_regs[j], else at
    // [rsp + 8 + 32 + (j - 4) * 8], shifted by `size` once we have a frame
    const caller_stack = j => size + 8 + 32 + (j - 4) * 8
    for (let i = 0; i < n; i++) {
      const j = i + 1
      const type = params[i]
      const deref = (type === Types.buffer || type === Types.u32array) ? 8
        : (type === Types.string ? 0 : -1)
      const dest = i < 4 ? arg_regs()[i] : rax
      if (j < 4) {
        if (deref >= 0) asm.movsrc(arg_regs()[j], dest, deref)
        else asm.movreg(arg_regs()[j], dest)
      } else {
        asm.movsrc(rsp, dest, caller_stack(j))
        if (deref >= 0) asm.movsrc(dest, dest, deref)
      }
      if (i >= 4) asm.movdest(rax, rsp, 32 + (i - 4) * 8)
    }
    if (size > 0) {
      asm.call(address)
      asm.add(rsp, size)
      asm.ret()
    } else {
      asm.jmp(address)
    }
    return compiler.compile(asm.bytes())
  }

  function generate_callback () {
    throw new Error('Not Implemented')
  }

  return { compile_slowcall, compile_fastcall, generate_callback }
}

function platform_specific () {
  if (lo.core.arch === 'x64') {
    return lo.core.os === 'win' ? platform_win64() : platform_x64()
  } else if (lo.core.arch === 'arm64') {
    // AAPCS64 for the integer/pointer arguments handled here is the same on
    // Linux and macOS (Apple only differs for variadic and packed stack args)
    return platform_arm64()
  }
  return {}
}

const { compile_slowcall, compile_fastcall, generate_callback } = platform_specific()

function bindall (api, addr = 0, constants = {} ) {
  const binding = { ...constants }
  for (const key of Object.keys(api)) {
    const { name, result, parameters, nofast } = api[key]
    binding[key] = bind(assert(dlsym(addr, name || key)), result, parameters, nofast)
  }
  return binding
}

function bind (address, res = 'void', params = [], slow = false, fast_address = 0, slow_address = 0, kHasReceiver = true) {
  // no fast calls in this V8: the slow call only (see fastcalls_available)
  if (!fastcalls) slow = true
  const state = ptr(new Uint8Array(struct_fastcall_size))
  const dv = new DataView(state.buffer)
  const result = Types[res]
  params = params.map(n => Types[n])
  const maxParam = Math.min(params.length, max_args)
  //const slowcall_target = slow_address ? slow_address : compile_slowcall(address, result, params)
  //const fastcall_target = fast_address ? fast_address : compile_fastcall(address, result, params)
  const slowcall_target = slow_address ? slow_address : compile_slowcall(address, result, params)
  const slow_src = asm.src
  let fast_src
  if (!slow) {
    const fastcall_target = fast_address ? fast_address : compile_fastcall(address, result, params, kHasReceiver)
    // 0-7:   set the fastcall wrapper pointer to first 64-bit slot in state
    //        this slot is also used to receive result in %rax
    dv.setBigUint64(fastcall_pointer_off, BigInt(fastcall_target), true)
    fast_src = asm.src
  }
  // 8:     set return type
  dv.setUint8(return_type_off, result)
  // 9:     set length of params
  dv.setUint8(param_length_off, maxParam)
  // 10-39: set param types - max 30 params
  for (let i = 0; i < maxParam; i++) dv.setUint8(param_types_off + i, params[i])
  // 104:    set function call pointer to state->fn slot (for slowcall)
  dv.setBigUint64(slowcall_pointer_off, BigInt(slowcall_target), true)
  dv.setUint8(slowcall_pointer_off + 8, kHasReceiver ? 1 : 0)
  // todo: wrap here
  const generated_fun = slow ? bind_slowcall(state.ptr) : 
    bind_fastcall(state.ptr)
  // keep the state alive
  generated_fun.state = state
  generated_fun.slow_src = slow_src
  generated_fun.fast_src = fast_src
//  return generated_fun
  return needs_unwrap(result) ? wrap(result_handle, generated_fun, 
    params.length) : generated_fun
}

function bind_custom (res = 'void', params = [], slow_address = 0, fast_address = 0, kHasReceiver = true) {
  if (!slow_address) throw new Error('address for slow function is missing')
  const state = ptr(new Uint8Array(struct_fastcall_size))
  const dv = new DataView(state.buffer)
  const result = Types[res]
  params = params.map(n => Types[n])
  const maxParam = Math.min(params.length, max_args)
  const slowcall_target = slow_address
  // no fast calls in this V8: register the slow call only (see fastcalls_available)
  if (!fastcalls) fast_address = 0
  if (fast_address) {
    const fastcall_target = fast_address
    // 0-7:   set the fastcall wrapper pointer to first 64-bit slot in state
    //        this slot is also used to receive result in %rax
    dv.setBigUint64(fastcall_pointer_off, BigInt(fastcall_target), true)
  }
  // 8:     set return type
  dv.setUint8(return_type_off, result)
  // 9:     set length of params
  dv.setUint8(param_length_off, maxParam)
  // 10-39: set param types - max 30 params
  for (let i = 0; i < maxParam; i++) dv.setUint8(param_types_off + i, params[i])
  // 104:    set function call pointer to state->fn slot (for slowcall)
  dv.setBigUint64(slowcall_pointer_off, BigInt(slowcall_target), true)
  dv.setUint8(slowcall_pointer_off + 8, kHasReceiver ? 1 : 0)
  // todo: wrap here
  const generated_fun = fast_address ? bind_fastcall(state.ptr) : 
    bind_slowcall(state.ptr)
  // keep the state alive
  generated_fun.state = state
//  return generated_fun
  return needs_unwrap(result) ? wrap(result_handle, generated_fun, 
    params.length) : generated_fun
}

const { ptr, core, wrap, assert } = lo

// Fast calls need an optimizing compiler, TurboFan or Maglev. A mini V8 has neither, and --jitless (or turning both
// off) disables them, so V8 only ever makes the slow call: bind() then makes only the slow call, and doesn't compile a
// fast call trampoline nothing can use. lo.v8flags is what lo started V8 with (a later lo.setFlags isn't seen); V8
// spells these boolean flags --x, --no-x or --nox, with _ or - (it rejects --x=false), and the last one wins
function fastcalls_available () {
  if (lo.version.v8_build === 'mini') return false
  const on = { jitless: false, turbofan: true, maglev: true }
  for (const arg of (lo.v8flags || '').split(/\s+/)) {
    if (!arg.startsWith('--')) continue
    let name = arg.slice(2).replaceAll('_', '-')
    let enable = true
    for (const prefix of ['no-', 'no']) {
      if (name.startsWith(prefix) && Object.hasOwn(on, name.slice(prefix.length))) {
        name = name.slice(prefix.length)
        enable = false
        break
      }
    }
    if (Object.hasOwn(on, name)) on[name] = enable
  }
  return !on.jitless && (on.turbofan || on.maglev)
}

const fastcalls = fastcalls_available()
const { 
  bind_fastcall, bind_slowcall, dlsym, struct_fastcall_size 
} = core
const { rdi, rsi, rdx, rcx, r8, r9, rsp, rax, rbx, r15 } = Registers
// maximum number of args we can handle - this is arbitrary
const max_args = 30
// the offset in struct fastcall where we place the function pointer for the 
// generated fastcall wrapper
const fastcall_pointer_off = 0
// the offset in struct fastcall where we place the function pointer for the 
// generated slowcall wrapper
const slowcall_pointer_off = 40 + (32 * 8)
const return_type_off = 8
const param_length_off = 9
const param_types_off = 10
const result_handle = new Uint32Array(2)
const Types = {
  i8: 1, i16: 2, i32: 3, u8: 4, u16: 5, u32: 6, void: 7, f32: 8, f64: 9,
  u64: 10, i64: 11, iSize: 12, uSize: 13, pointer: 14, buffer: 15, function: 16,
  u32array: 17, bool: 18, string: 19
}
let callback_address = 0 // lo.lo_callback_address()

class Struct {
  #u8
  #u32
  #u64
  #off = 0
  #size = 0
  
  constructor (size = 64) {
    const buf = new ArrayBuffer(size)
    this.#size = size
    this.#u8 = ptr(new Uint8Array(buf))
    this.#u64 = new BigUint64Array(buf)
    this.#u32 = new Uint32Array(buf)
    this.#off = 0
  }

  u32 (val) {
    this.#u32[this.#off / 4] = val
    this.#off += 4
    return this
  }

  u64 (val) {
    this.#u64[this.#off / 8] = BigInt(val)
    this.#off += 8
    return this
  }

  up (i) {
    if (this.#off + i > this.#size) throw new Error('OOB')
    this.#off += i
    return this
  }

  down (i) {
    if (this.#off - i < 0) throw new Error('OOB')
    this.#off -= i
    return this
  }

  get bytes () {
    return this.#u8
  }
}

// platform_* are exported so tests can generate another platform's wrappers
// (e.g. win64 code checked on linux x64 through ms_abi calls)
export {
  bind, bindall, bind_custom, fastcalls, generate_callback, Struct,
  platform_x64, platform_arm64, platform_win64
}
