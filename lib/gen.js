import { join } from 'lib/path.js'

function isNumeric (n) {
  return !isNaN(parseFloat(n)) && isFinite(n);
}

function getType (t, rv = false) {
  if (t === 'i8') return 'int8_t'
  if (t === 'i16') return 'int16_t'
  if (t === 'i32') return 'int32_t'
  if (t === 'u8') return 'uint8_t'
  if (t === 'bool') return 'uint8_t'
  if (t === 'u16') return 'uint16_t'
  if (t === 'u32') return 'uint32_t'
  if (t === 'void') return 'void'
  if (t === 'f32') return 'float'
  if (t === 'f64') return 'double'
  if (t === 'i64') return 'int64_t'
  if (t === 'u64') return 'uint64_t'
  if (t === 'isz') return 'intptr_t'
  if (t === 'usz') return 'uintptr_t'
  if (t === 'string') return 'struct FastOneByteString* const'
  if (rv) {
    if (t === 'buffer') return 'void*'
    if (t === 'pointer') return 'void*'
    if (t === 'u32array') return 'void*'
  } else {
    if (t === 'buffer') return 'uint64_t*'
    if (t === 'pointer') return 'uint64_t*'
    if (t === 'u32array') return 'uint64_t*'
  }
//  if (t === 'buffer') return 'struct FastApiArrayBuffer* const'
//  if (t === 'u32array') return 'struct FastApiArrayBuffer* const'
  if (rv) return 'void'
  return 'void*'
}

function getFastType (id = '') {
  if (id === 'u8') return 'kUint8'
  if (id === 'bool') return 'kUint8'
  if (id === 'u32') return 'kUint32'
  if (id === 'i32') return 'kInt32'
  if (id === 'pointer') return 'kUint64'
  if (id === 'void') return 'kVoid'
  if (id === 'u64') return 'kUint64'
  if (id === 'i64') return 'kInt64'
  if (id === 'f32') return 'kFloat32'
  if (id === 'f64') return 'kFloat64'
  if (id === 'string') return 'kSeqOneByteString'
//  if (id === 'buffer') return 'kUint8, CTypeInfo::SequenceType::kIsArrayBuffer, CTypeInfo::Flags::kNone'
//  if (id === 'u32array') return 'kUint32, CTypeInfo::SequenceType::kIsArrayBuffer, CTypeInfo::Flags::kNone'
  if (id === 'buffer') return 'kUint64'
  if (id === 'u32array') return 'kUint64'
  return 'kVoid'
}

function needsUnwrap (t) {
  if (t === 'u8') return false
  if (t === 'bool') return false
  if (t === 'u32') return false
  if (t === 'i32') return false
  if (t === 'f32') return false
  if (t === 'void') return false
  return true
}

function getParams (def) {
  let params
//  console.log(`// ${def.result}`)
  if (needsUnwrap(def.result)) {
    params = [...def.parameters.map((p, i) => `${getType(p)} p${i}`), `${getType('buffer')} p_ret`]
      .filter((p, i) => !(def.override && def.override[i]))
  } else {
    params = def.parameters.map((p, i) => `${getType(p)} p${i}`).filter((p, i) => !(def.override && def.override[i]))
  }
/*
  let params = def.parameters.map((p, i) => `${getType(p)} p${i}`).filter((p, i) => !(def.override && def.override[i]))
  if (needsUnwrap(def.result)) {
    params.push('struct FastApiTypedArray* const p_ret')
  }
*/
  return params.join(', ')
}

function getFastParameterCast (parameter, index, pointers, override) {
  if (parameter === 'pointer') {
    const pType = pointers[index] || 'void*'
    return `  ${pType} v${index} = reinterpret_cast<${pType}>(p${index});`
  }
  if (parameter === 'string') {
    return `  struct FastOneByteString* const v${index} = p${index};`
  }
  if (parameter === 'buffer') {
    const pType = pointers[index] || 'void*'
    return `  ${pType} v${index} = reinterpret_cast<${pType}>(p${index});`
//    return [
//      `  Local<Uint8Array> u8${index} = p.As<Uint8Array>();`,
//      `  uint8_t* ptr${index} = (uint8_t*)u8${index}->Buffer()->Data() + u8${index}->ByteOffset();`,
//      `  ${pType} v${index} = reinterpret_cast<${pType}>(ptr${index});`
//    ].join('\n')
  }
  if (parameter === 'u32array') {
    const pType = pointers[index] || 'void*'
//    return `  ${pType} v${index} = reinterpret_cast<${pType}>(p${index}->data);`
    return `  ${pType} v${index} = reinterpret_cast<${pType}>(p${index});`
  }
  if (override.length > index && override[index] !== undefined) {
    if (override[index].constructor.name === 'Object') {
      return `  ${getType(parameter)} v${index} = p${override[index].param}${override[index].fastfield};`
    } else if (override[index].constructor.name === 'Number') {
      return `  ${getType(parameter)} v${index} = ${override[index]};`
    } else if (override[index].constructor.name === 'String') {
      return `  ${getType(parameter)} v${index} = "${override[index]}";`
    } else {
      throw new Error('unsupported override type')
    }
  } else {
    return `  ${getType(parameter)} v${index} = p${index};`
  }
}

function getSlowParameterCast (parameter, index, pointers, override) {
//  if (parameter === 'pointer64') {
//    const pType = pointers[index] || 'void*'
//    return `  ${pType} v${index} = reinterpret_cast<${pType}>((uint64_t)Local<BigInt>::Cast(args[${index}])->Uint64Value());`
//  }
  if (parameter === 'pointer') {
    const pType = pointers[index] || 'void*'
//    return `  ${pType} v${index} = reinterpret_cast<${pType}>((uint64_t)Local<BigInt>::Cast(args[${index}])->Uint64Value());`
//    return `  v8::HandleScope scope(args.GetIsolate());\n${pType} v${index} = reinterpret_cast<${pType}>((uint64_t)Local<Integer>::Cast(args[${index}])->Value());`
    return `  ${pType} v${index} = reinterpret_cast<${pType}>((uint64_t)Local<Integer>::Cast(args[${index}])->Value());`
  }
  if (parameter === 'string') {
    // TODO: handle error if invalid UTF-8 - length() will be zero and * operator will return NULL
    return `  String::Utf8Value v${index}(isolate, args[${index}]);`
  }
  if (parameter === 'buffer') {
    const pType = pointers[index] || 'void*'
/*
    return [
//      `  Local<Uint8Array> u8${index} = args[${index}].As<Uint8Array>();`,
      `  uint8_t* ptr${index} = (uint8_t*)args[${index}].As<ArrayBuffer>()->Data();`,
      `  ${pType} v${index} = reinterpret_cast<${pType}>(ptr${index});`
    ].join('\n')
*/
    return `  ${pType} v${index} = reinterpret_cast<${pType}>((uint64_t)Local<Integer>::Cast(args[${index}])->Value());`
/*
    return [
      `  Local<Uint8Array> u8${index} = args[${index}].As<Uint8Array>();`,
      `  uint8_t* ptr${index} = (uint8_t*)u8${index}->Buffer()->Data() + u8${index}->ByteOffset();`,
      `  ${pType} v${index} = reinterpret_cast<${pType}>(ptr${index});`
    ].join('\n')
*/
  }
  if (parameter === 'u32array') {
    const pType = pointers[index] || 'void*'
    return `  ${pType} v${index} = reinterpret_cast<${pType}>((uint64_t)Local<Integer>::Cast(args[${index}])->Value());`
/*
    return [
      `  Local<Uint32Array> u32${index} = args[${index}].As<Uint32Array>();`,
      `  uint8_t* ptr${index} = (uint8_t*)u32${index}->Buffer()->Data() + u32${index}->ByteOffset();`,
      `  ${pType} v${index} = reinterpret_cast<${pType}>(ptr${index});`
    ].join('\n')
*/
  }
  if (override[index]) {
    return `  ${getType(parameter)} v${index} = v${override[index].param}${override[index].slowfield};`
  } else {
    return `  ${getType(parameter)} v${index} = Local<Integer>::Cast(args[${index}])->Value();`
  }
}

function getParameterInit(p, i, name) {
  return `  CTypeInfo(CTypeInfo::Type::${getFastType(p)}),`
}

// Per-OS sections of an api.js: linux, mac, posix (everything but Windows) and
// win, each with optional includes, preamble, api, constants and structs. A
// function in a section's api that has the same name as one in the common api
// replaces it on that OS (the common one is compiled out there), e.g. win's
// read -> _read. linux and mac blocks are always emitted (as before); posix
// and win blocks only when the binding has those sections.
const osConditions = {
  posix: '!defined(_WIN32)',
  linux: 'defined(__linux__)',
  mac: 'defined(__MACH__)',
  win: 'defined(_WIN32)'
}

function bindings ({ api, includes = [], name, preamble, constants, structs = [], linux, mac, posix, win, externs = [] }) {

  const fNames = []
  const linuxfNames = []
  const macfNames = []
  const posixfNames = []
  const winfNames = []

  function prepare (section, names) {
    if (!section || !section.api) return
    for (const name of Object.keys(section.api)) {
      const fn = section.api[name]
      fn.pointers = fn.pointers || []
      fn.name = fn.name || name
      names.push(name)
    }
  }
  prepare({ api }, fNames)
  prepare(linux, linuxfNames)
  prepare(mac, macfNames)
  prepare(posix, posixfNames)
  prepare(win, winfNames)

  // the OS conditions under which a common function is replaced
  const sections = { posix, linux, mac, win }
  function replacedOn (n) {
    return Object.keys(sections).filter(os => sections[os]?.api?.[n])
      .map(os => osConditions[os])
  }
  // common function text, compiled out where a section replaces it
  function common (n, text) {
    const conds = replacedOn(n)
    if (!text || !conds.length) return text
    return `\n#if !(${conds.map(c => `(${c})`).join(' || ')})\n${text}\n#endif\n`
  }
  // a block for an optional section (posix, win): nothing if it is absent
  function osBlock (os, text) {
    if (!sections[os] || !text) return ''
    return `#if ${osConditions[os]}\n${text}\n#endif\n`
  }

  function initConstant(n, constants) {
    if (!constants) return ''
    if (!constants.hasOwnProperty(n)) return ''
    const type = constants[n]
    if (type === 'u32') {
      return `  SET_VALUE(isolate, module, "${n}", Integer::New(isolate, (uint32_t)${n}));\n`
    }
    if (type ==='i32') {
      return `  SET_VALUE(isolate, module, "${n}", Integer::New(isolate, (int32_t)${n}));\n`
    }
    if (type ==='u64') {
      return `  SET_VALUE(isolate, module, "${n}", BigInt::New(isolate, (uint64_t)${n}));\n`
    }
    if (type ==='i64') {
      return `  SET_VALUE(isolate, module, "${n}", BigInt::New(isolate, (int64_t)${n}));\n`
    }
    // a constant whose C value is a pointer, e.g. dlfcn.h's RTLD_DEFAULT: (void*)0 on Linux, (void*)-2 on macOS.
    // A signed Number, not a BigInt: pointer parameters read Numbers (a BigInt reads as 0), and the small negative
    // handles convert back to the same 64 bits. A direct (int32_t) cast of a pointer doesn't compile.
    if (type === 'pointer') {
      return `  SET_VALUE(isolate, module, "${n}", Number::New(isolate, (double)(intptr_t)${n}));\n`
    }
    // { string: 'EXPR' }: a string constant whose value is the C expression
    // EXPR (a macro like LO_OS), so it is the compiling platform's value,
    // not the value on the machine that generated the .cc
    if (type && typeof type === 'object' && typeof type.string === 'string') {
      return `  SET_VALUE(isolate, module, "${n}", String::NewFromUtf8(isolate, ${type.string}, v8::NewStringType::kInternalized).ToLocalChecked());\n`
    }
    if (isNumeric(type)) {
      return `  SET_VALUE(isolate, module, "${n}", Number::New(isolate, (int64_t)${type}));\n`
    }
    throw new Error('TODO')
  }

  function initStruct(n) {
    return `  SET_VALUE(isolate, module, "struct_${n.replace(/\s/g, '_')}_size", Integer::New(isolate, sizeof(${n})));\n`
  }

  function initFunction (n, api) {
    const definition = api[n]
    if (definition.nofast || definition.slow) {
      return `  SET_METHOD(isolate, module, "${n}", ${n}Slow);\n`
    }
    return `  SET_FAST_METHOD(isolate, module, "${n}", &pF${n}, ${n}Slow);\n`
  }

  // one intptr_t per SnapshotCreator external_references entry - always
  // the plain slow FunctionCallback (registered either as the SET_METHOD
  // target directly, or as SET_FAST_METHOD's own slow-path fallback), plus,
  // for genuinely fast-registered functions, the same 3-address-per-site
  // shape lo.cc's own hand-written lo_external_references[] needs (the
  // CFunction object, its GetAddress(), and its GetTypeInfo() - V8 needs
  // an exact address match for all three, confirmed against Node's own
  // ExternalReferenceRegistry::Register(const v8::CFunction&), see the
  // comment above lo_external_references[] in lo.cc for the full history).
  function externalRef (n, api) {
    const definition = api[n]
    if (definition.nofast || definition.slow) {
      return `  (intptr_t)&${n}Slow,\n`
    }
    return `  (intptr_t)&${n}Slow,\n  (intptr_t)&pF${n}, (intptr_t)pF${n}.GetAddress(),\n    (intptr_t)pF${n}.GetTypeInfo(),\n`
  }

  function getFastFunctionDecl (n, api) {
    const definition = api[n]
    const { result, name = n, nofast, slow, override } = definition
    if (nofast || slow) {
      return ''
    }
    let parameters = definition.parameters.slice(0)
    if (override && override.length && override.length >= parameters.length) {
      const overrides_len = override.filter(v => v).length
      parameters = parameters.slice(0, parameters.length - overrides_len)
    }
    if (needsUnwrap(result)) {
      let src = `\nvoid ${n}Fast(void* p${(parameters.length || needsUnwrap(definition.result)) ? ', ' : ''}${getParams(definition)});`
      //let src = `\nvoid ${n}Fast(v8::Local<v8::Value> p${(parameters.length || needsUnwrap(definition.result)) ? ', ' : ''}${getParams(definition)});`
      src += `\nCTypeInfo cargs${n}[${parameters.length + 2}] = {\n`
      src += `  CTypeInfo(CTypeInfo::Type::kV8Value),\n`
      src += `${parameters.map((p, i) => getParameterInit(p, i, n)).join('\n')}\n`
      src += `  CTypeInfo(CTypeInfo::Type::kUint64)\n`
//      src += `  CTypeInfo(CTypeInfo::Type::kUint32, CTypeInfo::SequenceType::kIsArrayBuffer, CTypeInfo::Flags::kNone)\n`
      src += '};\n'
      src += `CTypeInfo rc${n} = CTypeInfo(CTypeInfo::Type::kVoid);
CFunctionInfo info${n} = CFunctionInfo(rc${n}, ${parameters.length + 2}, cargs${n});
CFunction pF${n} = CFunction((const void*)&${n}Fast, &info${n});\n`
      return src;
    }
    let src = `\n${getType(result, true)} ${n}Fast(void* p${(parameters.length || needsUnwrap(definition.result)) ? ', ' : ''}${getParams(definition)});`
    //let src = `\n${getType(result, true)} ${n}Fast(v8::Local<v8::Value> p${(parameters.length || needsUnwrap(definition.result)) ? ', ' : ''}${getParams(definition)});`
    src += `\nCTypeInfo cargs${n}[${parameters.length + 1}] = {
  CTypeInfo(CTypeInfo::Type::kV8Value),
${parameters.map((p, i) => getParameterInit(p, i, n)).join('\n')}
};
CTypeInfo rc${n} = CTypeInfo(CTypeInfo::Type::${getFastType(result)});
CFunctionInfo info${n} = CFunctionInfo(rc${n}, ${parameters.length + 1}, cargs${n});
CFunction pF${n} = CFunction((const void*)&${n}Fast, &info${n});\n`
    return src
  }

  function getFunction (n, api) {
    const definition = api[n]
    const { declare_only, parameters, pointers, result, name = n, rpointer, nofast, slow, casts = [], override = []} = definition
    function getCast (i) {
      return `${casts[i] ? casts[i]: ''}`
    }
    if (declare_only) return ''
    let src = `
void ${n}Slow(const FunctionCallbackInfo<Value> &args) {\n`
    //if ((result !== 'void' && result !== 'pointer') || parameters.includes('pointer') || parameters.includes('string') || parameters.includes('buffer') || parameters.includes('u32array')) {
    //if ((result !== 'void' && result !== 'pointer') || parameters.includes('string')) {
    if (needsUnwrap(result) || parameters.includes('string')) {
//    if ((result === 'i64' || result === 'u64') || parameters.includes('string')) {
      src += `  Isolate *isolate = args.GetIsolate();\n`
    }
    //if (parameters.includes('pointer')) {
    //  src += `\n  Local<Context> context = isolate->GetCurrentContext();\n`
    //}
    src += `${parameters.map((p, i) => getSlowParameterCast(p, i, pointers, override)).join('\n')}\n`
    if (result === 'void') {
      src += `  ${name}(${parameters.map((p, i) => `${p === 'string' ? getCast(i) + '*' : getCast(i)}v${i}`).join(', ')});\n`
    } else {
      src += `  ${rpointer || getType(result, true)} rc = ${name}(${parameters.map((p, i) => `${p === 'string' ? `${getCast(i)}*` : getCast(i)}v${i}`).join(', ')});\n`
    }
    if (needsUnwrap(result)) {
      if (result === 'pointer') {
        src += `  args.GetReturnValue().Set(Number::New(isolate, reinterpret_cast<uint64_t>(rc)));\n`

//        src += `  Local<ArrayBuffer> ab = args[${parameters.length - override.filter(v => v).length}].As<Uint32Array>()->Buffer();\n`
//        src += `  ((${rpointer || getType(result)}*)ab->Data())[0] = rc;\n`
      } else if (result === 'i64') {
        src += `  args.GetReturnValue().Set(Number::New(isolate, reinterpret_cast<int64_t>(rc)));\n`
      } else if (result === 'u64') {
        src += `  args.GetReturnValue().Set(Number::New(isolate, reinterpret_cast<uint64_t>(rc)));\n`
      }
    } else if (result !== 'void') {
      //src += `  args.GetReturnValue().Set(Number::New(isolate, rc));\n`
      src += `  args.GetReturnValue().Set(rc);\n`
    }
    src += `}\n`
    if (nofast || slow) return src
    src += `
${needsUnwrap(result) ? 'void' : getType(result, true)} ${n}Fast(void* p${(parameters.length || needsUnwrap(definition.result)) ? ', ' : ''}${getParams(definition)}) {
${parameters.map((p, i) => getFastParameterCast(p, i, pointers, override)).join('\n')}`
//${needsUnwrap(definition.result) ? 'void' : getType(result, true)} ${n}Fast(v8::Local<v8::Value> p${(parameters.length || needsUnwrap(definition.result)) ? ', ' : ''}${getParams(definition)}) {
//${parameters.map((p, i) => getFastParameterCast(p, i, pointers, override)).join('\n')}`
    if (result === 'void') {
      src += `\n  ${name}(${parameters.map((p, i) => `${getCast(i)}v${i}${p === 'string' ? '->data' : ''}`).join(', ')});`
    } else if (needsUnwrap(result)) {
      src += `\n  ${rpointer || getType(result, true)} r = ${name}(${parameters.map((p, i) => `${getCast(i)}v${i}${p === 'string' ? '->data' : ''}`).join(', ')});\n`
//      src += `\n  ((${rpointer || getType(result)}*)p_ret = r;`
      src += `\n  p_ret[0] = (uint64_t)r;`
//      src += `  ((${rpointer || getType(result)}*)p_ret->data)[0] = r;\n`
    } else {
      src += `\n  return ${name}(${parameters.map((p, i) => `${getCast(i)}v${i}${p === 'string' ? '->data' : ''}`).join(', ')});`
    }
    src += '\n}'
    return src
  }
  return `
// [do not edit,<auto-generated />]
// This file has been automatically generated, please do not change unless you disable auto-generation in the Makefile  
${includes.map(include => {
  let include_text = ''
  if (externs.includes(include)) {
    include_text += `
#ifdef __cplusplus
extern "C"
    {
#endif
`
  }
  include_text += `#include <${include}>\n`
  if (externs.includes(include)) {
    include_text += `
#ifdef __cplusplus
    }
#endif
`
  }
  return include_text
}).join('\n')}

${(linux && linux.includes) ? ['#ifdef __linux__', ...linux.includes.map(include => `#include <${include}>`), '#endif'].join('\n') : ''}
${(mac && mac.includes) ? ['#ifdef __MACH__', ...mac.includes.map(include => `#include <${include}>`), '#endif'].join('\n') : ''}
${osBlock('posix', (posix?.includes || []).map(include => `#include <${include}>`).join('\n'))}${osBlock('win', (win?.includes || []).map(include => `#include <${include}>`).join('\n'))}

#include <${config.runtime}.h>

namespace ${config.runtime} {
namespace ${name} {

using v8::FunctionCallbackInfo;
using v8::Local;
using v8::ObjectTemplate;
using v8::Isolate;
using v8::Value;
using v8::Integer;
using v8::Number;
using v8::FunctionTemplate;
using v8::FunctionCallback;
using v8::CFunction;
using v8::CTypeInfo;
using v8::Uint8Array;
using v8::CFunctionInfo;
using v8::String;
using v8::Uint32Array;
using v8::ArrayBuffer;
using v8::Context;
using v8::Function;
using v8::Object;
using v8::HandleScope;
using v8::BigInt;

${preamble || ''}
#ifdef __linux__
${linux?.preamble || ''}
#endif
#ifdef __MACH__
${mac?.preamble || ''}
#endif
${osBlock('posix', posix?.preamble || '')}${osBlock('win', win?.preamble || '')}${fNames.map(n => common(n, getFastFunctionDecl(n, api))).join('')}
#ifdef __linux__
${linuxfNames.map(n => getFastFunctionDecl(n, linux.api)).join('')}
#endif
#ifdef __MACH__
${macfNames.map(n => getFastFunctionDecl(n, mac.api)).join('')}
#endif
${osBlock('posix', posixfNames.map(n => getFastFunctionDecl(n, posix.api)).join(''))}${osBlock('win', winfNames.map(n => getFastFunctionDecl(n, win.api)).join(''))}${fNames.map(n => common(n, getFunction(n, api))).join('')}
#ifdef __linux__
${linuxfNames.map(n => getFunction(n, linux.api)).join('')}
#endif
#ifdef __MACH__
${macfNames.map(n => getFunction(n, mac.api)).join('')}
#endif
${osBlock('posix', posixfNames.map(n => getFunction(n, posix.api)).join(''))}${osBlock('win', winfNames.map(n => getFunction(n, win.api)).join(''))}void Init(Isolate* isolate, Local<ObjectTemplate> target) {
  Local<ObjectTemplate> module = ObjectTemplate::New(isolate);
${fNames.map(n => common(n, initFunction(n, api))).join('')}
#ifdef __linux__
${linuxfNames.map(n => initFunction(n, linux.api)).join('')}
#endif
#ifdef __MACH__
${macfNames.map(n => initFunction(n, mac.api)).join('')}
#endif
${osBlock('posix', posixfNames.map(n => initFunction(n, posix.api)).join(''))}${osBlock('win', winfNames.map(n => initFunction(n, win.api)).join(''))}${Object.keys(constants || {}).map(n => initConstant(n, constants)).join('')}
#ifdef __linux__
${(linux && linux.constants) ? Object.keys(linux.constants || {}).map(n => initConstant(n, linux.constants)).join('') : ''}
#endif
#ifdef __MACH__
${(mac && mac.constants) ? Object.keys(mac.constants || {}).map(n => initConstant(n, mac.constants)).join('') : ''}
#endif
${osBlock('posix', Object.keys(posix?.constants || {}).map(n => initConstant(n, posix.constants)).join(''))}${osBlock('win', Object.keys(win?.constants || {}).map(n => initConstant(n, win.constants)).join(''))}
#ifdef __MACH__
${[...structs, ...(posix?.structs || []), ...(mac?.structs || [])].map(initStruct).join('')}
#endif
#ifdef __linux__
${[...structs, ...(posix?.structs || []), ...(linux?.structs || [])].map(initStruct).join('')}
#endif
${osBlock('win', [...structs, ...(win?.structs || [])].map(initStruct).join(''))}  SET_MODULE(isolate, target, "${name}", module);
}

// Every native callback this binding registers, both plain (SET_METHOD)
// and fast-call (SET_FAST_METHOD/SET_FAST_PROP), needed in
// SnapshotCreator's external_references before this binding's own
// Init() can safely run inside lo::CreateSnapshot's isolate - PLAN.md
// task 66. Null-terminated, same convention as lo.cc's own
// lo_external_references[].
static const intptr_t ${name}_external_references[] = {
${fNames.map(n => common(n, externalRef(n, api))).join('')}
#ifdef __linux__
${linuxfNames.map(n => externalRef(n, linux.api)).join('')}
#endif
#ifdef __MACH__
${macfNames.map(n => externalRef(n, mac.api)).join('')}
#endif
${osBlock('posix', posixfNames.map(n => externalRef(n, posix.api)).join(''))}${osBlock('win', winfNames.map(n => externalRef(n, win.api)).join(''))}  0
};

} // namespace ${name}
} // namespace ${config.runtime}

extern "C"  {
  DLL_PUBLIC void* _register_${name}() {
    return (void*)${config.runtime}::${name}::Init;
  }
  DLL_PUBLIC const intptr_t* _external_references_${name}() {
    return ${config.runtime}::${name}::${name}_external_references;
  }
}
`
}

const rx = /[./-]/g

let readFile
if (globalThis.Deno) {
  readFile = fn => Deno.readFileSync(fn)
} else if (globalThis.Bun) {
  const fs = require('fs')
  readFile = fn => new Uint8Array(fs.readFileSync(fn))
} else if (globalThis.process?.versions?.node) {
  const fs = await import('node:fs')
  readFile = fn => new Uint8Array(fs.readFileSync(fn))
} else {
  readFile = lo.core.readFile
}

// todo: rename this - this is assembly, not linker script
function linkerScript (fileName, parent_path = '') {
  const name = `_binary_${fileName.replace(rx, '_')}`
  if (parent_path) fileName = `${parent_path}/${fileName}`
  if (config.os !== 'win') {
    if (config.os === 'linux') {
      return `.global ${name}_start
${name}_start:
        .incbin "${fileName}"
        .global ${name}_end
${name}_end:
`
    }
  return `.global _${name}_start
_${name}_start:
        .incbin "${fileName}"
        .global _${name}_end
_${name}_end:
`
  }
  const bytes = readFile(fileName)
  // bytes >= 0x80 (UTF-8) need the cast: char is signed on Windows, and
  // narrowing 0xe2 (226) to char in a braced initializer is an error
  const src = `
const char ${name}_start[] = {
${Array.from(bytes).map(b => (b < 0x80 ? '0x' : '(char)0x') + b.toString(16)).join(', ')}
}; 
unsigned int ${name}_len = ${bytes.length};
`
  return src
}

function fileName (path) {
  return path.slice(path.lastIndexOf('/') + 1)
}

function baseName (path) {
  return path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.'))
}

function extName (path) {
  const pos = path.lastIndexOf('.')
  if (pos < 0) return ''
  return path.slice(pos + 1)
}

async function linkArgs (deps = [], opts = defaultOpts) {
  const bindings = deps.filter(dep => fileName(dep) === 'api.js')
  const imports = await Promise.all(bindings.map(path => import(path)))
  const link_args = Array.from(new Set(imports.map(b => {
    if (b[config.os]?.libs?.length) {
      return [...b[config.os].libs, ...b.libs]
    }
    return b.libs || []
  }).flat()))
  return link_args.map(l => `-l${l}`)
}

async function libPaths (deps = [], opts = defaultOpts) {
  const bindings = deps.filter(dep => fileName(dep) === 'api.js')
  const imports = await Promise.all(bindings.map(path => import(path)))
  const lib_paths = Array.from(new Set(imports.map(b => {
    if (b[config.os]?.lib_paths?.length) {
      const prefix = defaultOpts.prefix || b[config.os].prefix
      if (prefix) {
        return [...b[config.os].lib_paths.map(p => join(prefix, p)), ...b.lib_paths.map(p => join(prefix, p))]
      } else {
        return [...b[config.os].lib_paths, ...b.lib_paths]
      }
    }
    const { prefix } = opts
    if (prefix) {
      return (b.lib_paths || []).map(p => join(prefix, p))
    } else {
      return b.lib_paths || []
    }
  }).flat()))
  return lib_paths.map(l => `-L${l}`)
}

// The pinned dependencies of a binding: the strict JSON between /* deps */ and /* end deps */ in its build.js (see
// lib/deps.js), as [name, version] pairs, a commit shortened. Empty when it has none or the file isn't there
function pinned_versions (binding) {
  const path = `lib/${binding}/build.js`
  const { read_file } = lo.core
  let src
  try {
    src = new TextDecoder().decode(read_file(path))
  } catch (err) {
    return []
  }
  const start = src.indexOf('/* deps */')
  const end = src.indexOf('/* end deps */')
  if (start < 0 || end < 0) return []
  const block = JSON.parse(src.slice(start + 10, end))
  const short = version => /^[0-9a-f]{40}$/.test(version) ? version.slice(0, 7) : version
  return Object.entries(block).map(([name, dep]) => [name, short(dep.version)])
}

function headerFile (deps = [], index = '', main = 'main.js', opts = defaultOpts) {
  const libs = deps.filter(dep => extName(dep) !== 'a')
  const modules = deps.filter(dep => extName(dep) === 'a')
  let source = `#pragma once
// [do not edit,<auto-generated />]
// This file has been automatically generated, please do not change unless you disable auto-generation in the Makefile

#include "${config.runtime}.h"
#include <vector>
`
  const main_name = main.replace(rx, '_')
  if (config.os === 'win') {
    source += `
#include "builtins.h"
static unsigned int ${main_name}_len = _binary_${main_name}_len;
`    
  } else {
    source += `
extern char _binary_${main_name}_start[];
extern char _binary_${main_name}_end[];
static unsigned int ${main_name}_len = _binary_${main_name}_end - _binary_${main_name}_start;
`
    for (const lib of libs) {
      const name = `_binary_${lib.replace(rx, '_')}`
      source += `extern char ${name}_start[];\n`
      source += `extern char ${name}_end[];\n`
    }
  }
  if (modules.length) {
    source += '\nextern "C" {\n'
    for (const module of modules) {
      source += `  extern void* _register_${baseName(module)}();\n`;
      source += `  extern const intptr_t* _external_references_${baseName(module)}();\n`;
    }
    source += '}\n'
  }
  // Same as lib/build.js create_header: lo.cc builds its snapshot
  // external references from this, so every header must define it, even
  // with no bindings. This path makes main_win.h (build.cmd).
  source += `
extern "C" const intptr_t* combined_binding_external_references() {
  static std::vector<intptr_t> combined;
  if (combined.empty()) {
`
  for (const module of modules) {
    source += `    for (const intptr_t* p = _external_references_${baseName(module)}(); *p; p++) combined.push_back(*p);\n`
  }
  source += `    combined.push_back(0);
  }
  return combined.data();
}
`
  if (config.os === 'win') {
    source += `
void register_builtins() {
  ${config.runtime}::builtins_add("${main}", _binary_${main_name}_start, _binary_${main_name}_len);
`
    for (const lib of libs) {
      const name = `_binary_${lib.replace(rx, '_')}`
      source += `  ${config.runtime}::builtins_add("${lib}", ${name}_start, ${name}_len);\n`
    }
  } else {
    source += `
void register_builtins() {
  ${config.runtime}::builtins_add("${main}", _binary_${main_name}_start, _binary_${main_name}_end - _binary_${main_name}_start);
`
    for (const lib of libs) {
      const name = `_binary_${lib.replace(rx, '_')}`
      source += `  ${config.runtime}::builtins_add("${lib}", ${name}_start, ${name}_end - ${name}_start);\n`
    }
  }
  for (const module of modules) {
    const name = baseName(module)
    source += `  ${config.runtime}::modules_add("${name}", &_register_${name});\n`;
  }
  // lo.version.deps: no build.js runs on this path (build.cmd fetches the same pins), so read them from the blocks
  for (const [name, version] of modules.flatMap(module => pinned_versions(baseName(module)))) {
    source += `  ${config.runtime}::versions_add("${name}", "${version}");\n`
  }
  // lo.version.v8_build: build.cmd links the full V8
  source += `  ${config.runtime}::v8_build_set("full");\n`
  source += '}\n'
  if (index && libs.includes(index)) {
    const lib = libs.filter(lib => lib === index)[0]
    const name = `_binary_${lib.replace(rx, '_')}`
    source += `static const char* index_js = ${name}_start;
static unsigned int index_js_len = ${name}_end - ${name}_start;
`
  } else {
    source += `static const char* index_js = NULL;
static unsigned int index_js_len = 0;
`
  }
  if (main !== 'main.js') {
    source += `static unsigned int main_js_len = ${main_name}_len;
`
  }
  source += `static const char* main_js = _binary_${main_name}_start;
static const char* v8flags = "${opts.v8flags}";
static unsigned int _v8flags_from_commandline = ${opts.v8flags ? 1 : 0};
static unsigned int _v8_threads = ${opts.v8_threads};
static unsigned int _v8_cleanup = ${opts.v8_cleanup};
static unsigned int _on_exit = ${opts.on_exit};
static const v8::StartupData* lo_snapshot_data = nullptr;
`
  return source
}

// todo: env vars to override these
const defaultOpts = {
  v8_cleanup: 0,
  v8_threads: 2,
  v8flags: '--stack-trace-limit=10 --use-strict --turbo-fast-api-calls --no-freeze-flags-after-init --cppgc-young-generation',
  on_exit: 0,
  prefix: ''
}

const config = {
  os: 'linux', 
  runtime: 'lo',
  CC: 'gcc',
  CXX: 'g++',
  arch: 'x64'
}

async function gen (args) {
  let source = ''
  if (args[0] === '--builtins') {
    let next = 1
    if (args[1] === '--win') {
      config.os = 'win'
      next = 2
    } else if (args[1] === '--linux') {
      config.os = 'linux'
      next = 2
    }
//    source += await linkerScript('main.js')
    for (const fileName of args.slice(next)) {
      source += await linkerScript(fileName, lo.getcwd())
    }
  } else if (args[0] === '--header') {
    let next = 1
    if (args[1] === '--win') {
      config.os = 'win'
      next = 2
    }
    source = await headerFile(args.slice(next))
  } else if (args[0] === '--link') {
    let next = 1
    if (args[1] === '--win') {
      config.os = 'win'
      next = 2
    }
    source = (await linkArgs(args.slice(next))).join(' ')
  } else {
    source = bindings(await import(args[0]))
  }
  return source
}

export { 
  bindings, linkerScript, headerFile, linkArgs, libPaths, config, gen
}
