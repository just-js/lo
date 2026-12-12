// wasmcache: V8's compiled wasm code cache for lo (PLAN task 170, UNKERNEL.md).
//
// serialize(module) -> ArrayBuffer | undefined
//   CompiledWasmModule::Serialize(): the module's machine code, without the
//   wire bytes. Only TurboFan code is stored; functions that ran on Liftoff
//   are recompiled eagerly with Liftoff on load, functions that never ran
//   stay lazy (v8 src/wasm/wasm-serialization.cc).
// install()
//   Sets the isolate's wasm streaming callback, so that
//   WebAssembly.compileStreaming({ wire, cache }) compiles `wire` (bytes), or
//   with `cache` (bytes from serialize()) deserializes it instead. The JS
//   functions exist only if a callback was set when the context was created:
//   the runtime needs --wasm-test-streaming in its v8flags (V8 installs its
//   test callback then, and compileStreaming looks the callback up per call).
// hit() -> bool
//   Whether the last compileStreaming() with a cache used it (false: version
//   or flag mismatch; V8 then compiles the wire bytes).
const preamble = `
static bool wasmcache_last_hit = false;

static bool wasmcache_bytes (Local<Value> v, const uint8_t** p, size_t* n) {
  if (v->IsArrayBufferView()) {
    Local<v8::ArrayBufferView> view = v.As<v8::ArrayBufferView>();
    *p = static_cast<const uint8_t*>(view->Buffer()->Data()) + view->ByteOffset();
    *n = view->ByteLength();
    return true;
  }
  if (v->IsArrayBuffer()) {
    Local<ArrayBuffer> ab = v.As<ArrayBuffer>();
    *p = static_cast<const uint8_t*>(ab->Data());
    *n = ab->ByteLength();
    return true;
  }
  return false;
}

static void wasmcache_streaming (const FunctionCallbackInfo<Value>& info) {
  Isolate* isolate = info.GetIsolate();
  std::shared_ptr<v8::WasmStreaming> streaming = v8::WasmStreaming::Unpack(isolate, info.DataV2());
  Local<Context> context = isolate->GetCurrentContext();
  const uint8_t* wire = nullptr;
  size_t wire_len = 0;
  const uint8_t* cache = nullptr;
  size_t cache_len = 0;
  Local<Value> v;
  if (info[0]->IsObject()) {
    Local<Object> src = info[0].As<Object>();
    if (src->Get(context, String::NewFromUtf8Literal(isolate, "wire")).ToLocal(&v)) wasmcache_bytes(v, &wire, &wire_len);
    if (src->Get(context, String::NewFromUtf8Literal(isolate, "cache")).ToLocal(&v)) wasmcache_bytes(v, &cache, &cache_len);
  }
  if (!wire_len) {
    streaming->Abort(v8::Exception::TypeError(String::NewFromUtf8Literal(isolate,
      "wasmcache: compileStreaming() takes { wire: bytes, cache?: bytes }")));
    return;
  }
  wasmcache_last_hit = false;
  if (cache_len) streaming->SetHasCompiledModuleBytes();
  streaming->OnBytesReceived(wire, wire_len);
  if (cache_len) {
    streaming->Finish([cache, cache_len](v8::WasmStreaming::ModuleCachingInterface& iface) {
      wasmcache_last_hit = iface.SetCachedCompiledModuleBytes(std::span<const uint8_t>(cache, cache_len));
    });
  } else {
    streaming->Finish(v8::WasmStreaming::ModuleCachingCallback{});
  }
}

void installSlow (const FunctionCallbackInfo<Value>& args) {
  args.GetIsolate()->SetWasmStreamingCallback(wasmcache_streaming);
}

void hitSlow (const FunctionCallbackInfo<Value>& args) {
  args.GetReturnValue().Set(wasmcache_last_hit);
}

void serializeSlow (const FunctionCallbackInfo<Value>& args) {
  Isolate* isolate = args.GetIsolate();
  if (!args[0]->IsWasmModuleObject()) return;
  v8::CompiledWasmModule compiled = args[0].As<v8::WasmModuleObject>()->GetCompiledModule();
  v8::OwnedBuffer buf = compiled.Serialize();
  if (!buf.buffer || !buf.size) return;
  size_t size = buf.size;
  void* data = const_cast<uint8_t*>(buf.buffer.release());
  std::unique_ptr<v8::BackingStore> store = ArrayBuffer::NewBackingStore(data, size,
    [](void* d, size_t, void*) { delete[] static_cast<const uint8_t*>(d); }, nullptr);
  args.GetReturnValue().Set(ArrayBuffer::New(isolate, std::move(store)));
}
`

const api = {
  install: { declare_only: true, nofast: true },
  hit: { declare_only: true, nofast: true },
  serialize: { declare_only: true, nofast: true },
}

const includes = ['span', 'v8-wasm.h']
const name = 'wasmcache'

export { name, api, preamble, includes }
