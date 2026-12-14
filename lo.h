#pragma once

#include <v8.h>
#include <libplatform/libplatform.h>
#include <v8-fast-api-calls.h>
#include <v8-array-buffer.h>
#include <fcntl.h>

// V8 replaced String::{Utf8Length,WriteOneByte,WriteUtf8} with
// {Utf8LengthV2,WriteOneByteV2,WriteUtf8V2} - old names are gone entirely
// in newer V8 (confirmed: present in V8 12.4 (Node 22's bundled V8),
// absent in V8 14.3 (this repo's own monolith target); V2 names are the
// reverse - absent in 12.4, only present from 14.3). No known V8 ships
// both, so a single major-version cutoff is enough; 13 is a guess at the
// switchover point (untested against anything between the two data
// points above) - adjust if it turns out to be wrong.
#if V8_MAJOR_VERSION >= 13
#define LO_V8_STRING_WRITE_V2 1
#else
#define LO_V8_STRING_WRITE_V2 0
#endif

// V8 12.4 (Node 22's bundled V8) only has the 4-arg
// Function::Call(context, recv, argc, argv) overload; V8 14.3 (this
// repo's own monolith target) has both that one and the 5-arg
// Function::Call(isolate, context, recv, argc, argv) overload lo.cc was
// originally written against - not deprecated there, just an extra
// overload. Since the 4-arg form works on both, this isn't strictly
// required for compilation the way LO_V8_STRING_WRITE_V2 is - it exists
// so the original isolate-taking call sites stay untouched on newer V8
// rather than being silently rewritten everywhere.
#if V8_MAJOR_VERSION >= 13
#define LO_V8_CALL_HAS_ISOLATE_OVERLOAD 1
#else
#define LO_V8_CALL_HAS_ISOLATE_OVERLOAD 0
#endif

// V8 14.6 requires an explicit EmbedderDataTypeTag argument on
// Object::{Get,Set}AlignedPointerInInternalField - the old untagged
// overloads are removed entirely (confirmed: present in 14.5, absent in
// 14.6 - real compile log, not guessed). v8::kEmbedderDataTypeTagDefault
// is the correct tag value everywhere lo uses these - none of the call
// sites have an existing tagging scheme to preserve.
#if V8_MAJOR_VERSION > 14 || (V8_MAJOR_VERSION == 14 && V8_MINOR_VERSION >= 6)
#define LO_V8_INTERNAL_FIELD_TAG 1
#else
#define LO_V8_INTERNAL_FIELD_TAG 0
#endif

// V8 14.6 dropped FixedArray::Get's Local<Context> first parameter - now
// just Get(int) (confirmed: present in 14.5, absent in 14.6).
#if V8_MAJOR_VERSION > 14 || (V8_MAJOR_VERSION == 14 && V8_MINOR_VERSION >= 6)
#define LO_V8_FIXEDARRAY_GET_NO_CONTEXT 1
#else
#define LO_V8_FIXEDARRAY_GET_NO_CONTEXT 0
#endif

// V8 15.1 renamed the (already-deprecated, presumably headed for actual
// removal) PromiseRejectEvent::kPromise{Reject,Resolve}AfterResolved to
// kDeprecatedPromise{Reject,Resolve}AfterResolved - same enum values (2/3),
// name only. Confirmed via include/v8-promise.h: present under the old
// names through 15.0, renamed at 15.1.
#if V8_MAJOR_VERSION > 15 || (V8_MAJOR_VERSION == 15 && V8_MINOR_VERSION >= 1)
#define LO_V8_PROMISE_REJECT_EVENT_RENAMED 1
#else
#define LO_V8_PROMISE_REJECT_EVENT_RENAMED 0
#endif

// V8 15.6 added FunctionCallbackInfo::DataV2() (returns Local<v8::Data>), 15.8
// deprecated Data() and 15.9 removed it (confirmed against each version's
// include/v8-function-callback.h: no DataV2 through 15.5, Data() gone at 15.9).
#if V8_MAJOR_VERSION > 15 || (V8_MAJOR_VERSION == 15 && V8_MINOR_VERSION >= 6)
#define LO_V8_CALLBACK_DATA_V2 1
#else
#define LO_V8_CALLBACK_DATA_V2 0
#endif

// V8 15.8 added ArrayBufferView::GetBuffer() (returns Local<ArrayBufferBase>, which has Data()) and
// Context::SetEmbedderDataV3(), deprecating Buffer() and SetEmbedderData(); 16.0 removed both (confirmed
// against each branch-head's include/v8-array-buffer.h and v8-context.h, 14.7 to 16.0). LO_V8_VIEW_BUFFER is
// the method name, so call sites read view->LO_V8_VIEW_BUFFER()->Data(); V8 14.6 has no ArrayBufferBase, so
// call sites that keep the buffer declare it auto.
#if V8_MAJOR_VERSION > 15 || (V8_MAJOR_VERSION == 15 && V8_MINOR_VERSION >= 8)
#define LO_V8_GET_BUFFER 1
#define LO_V8_VIEW_BUFFER GetBuffer
#define LO_V8_EMBEDDER_DATA_V3 1
#else
#define LO_V8_GET_BUFFER 0
#define LO_V8_VIEW_BUFFER Buffer
#define LO_V8_EMBEDDER_DATA_V3 0
#endif

// the platform this binary was compiled for: lo.os()/lo.arch() and the core
// binding's os/arch constants (lib/core/api.js)
#ifdef __MACH__
#define LO_OS "mac"
#elif defined(_WIN64)
#define LO_OS "win"
#else
#define LO_OS "linux"
#endif
#if defined(_WIN64) || defined(__x86_64__)
#define LO_ARCH "x64"
#else
#define LO_ARCH "arm64"
#endif

#ifdef __MACH__
#include <mach/clock.h>
#include <mach/mach.h>
#include <unistd.h>
#endif

#if defined _WIN32 || defined __CYGWIN__
#include <windows.h>
#define DLL_PUBLIC __declspec(dllexport)
#else
#define DLL_PUBLIC __attribute__ ((visibility ("default")))
//#define DLL_LOCAL  __attribute__ ((visibility ("hidden")))
#endif
//#define DLL_PUBLIC __attribute__ ((visibility ("default")))
//#define DLL_LOCAL  __attribute__ ((visibility ("hidden")))

namespace lo {
/*
class SpecialArrayBufferAllocator : public v8::ArrayBuffer::Allocator {
 public:
  void* Allocate(size_t length) override { 
    return calloc(length, 1); 
  }

  void* AllocateUninitialized(size_t length) override {
    return malloc(length);
  }

  void Free(void* data, size_t) override { free(data); }

  void* Reallocate(void* data, size_t old_length, size_t new_length) override {
    void* new_data = realloc(data, new_length);
    if (new_length > old_length) {
      memset(reinterpret_cast<uint8_t*>(new_data) + old_length, 0,
             new_length - old_length);
    }
    return new_data;
  }
};
*/

// structs for passing typed arrays & strings in and out of v8 fast api calls
struct FastApiTypedArray {
  uintptr_t length_;
  void* data;
};

struct FastOneByteString {
  const char* data;
  uint32_t length;
};

struct FastApiArrayBuffer {
  void* data;
  size_t byte_length;
};

// struct for builtin JS and text files that have been linked into the runtime
struct builtin {
  unsigned int size;
  const char* source;
};

// enum for types of JS that can be loaded/compiled by v8 platform
enum ScriptType : int {
  kScript,
  kModule,
  kFunction,
};

// enum used for passing options to V8 compiler when initialising modules
enum HostDefinedOptions : int {
  kType = 8,
  kID = 9,
  kLength = 10,
};

// typedef and V8 callback for module registration
typedef void *(*register_plugin)();
using InitializerCallback = void (*)(v8::Isolate* isolate, 
  v8::Local<v8::ObjectTemplate> exports);

// enum of v8 fast api parameter and return types
enum FastTypes: int {
  i8 = 1, i16 = 2, i32 = 3, u8 = 4, u16 = 5, u32 = 6, empty = 7, f32 = 8,
  f64 = 9, u64 = 10, i64 = 11, iSize = 12, uSize = 13, pointer = 14,
  buffer = 15, function = 16, u32array = 17, boolean = 18, string = 19
};

// v8 callbacks
// callback for heap limit reached
size_t nearHeapLimitCallback(void* data, size_t current_heap_limit,
  size_t initial_heap_limit);

// declare the callback function for loading ES modules
v8::MaybeLocal<v8::Module> OnModuleInstantiate(v8::Local<v8::Context> context,
  v8::Local<v8::String> specifier, v8::Local<v8::FixedArray> import_assertions, 
  v8::Local<v8::Module> referrer);

// helpers for adding properties and methods to JS object templates
DLL_PUBLIC void SET_PROP(v8::Isolate *isolate, v8::Local<v8::ObjectTemplate> 
  recv, const char *name, v8::FunctionCallback getter,
  v8::FunctionCallback setter);
DLL_PUBLIC void SET_METHOD(v8::Isolate *isolate, v8::Local<v8::ObjectTemplate> 
  recv, const char *name, v8::FunctionCallback callback);
DLL_PUBLIC void SET_MODULE(v8::Isolate *isolate, v8::Local<v8::ObjectTemplate> 
  recv, const char *name, v8::Local<v8::ObjectTemplate> module);
DLL_PUBLIC void SET_VALUE(v8::Isolate *isolate, v8::Local<v8::ObjectTemplate> 
  recv, const char *name, v8::Local<v8::Value> value);
DLL_PUBLIC void SET_FAST_METHOD(v8::Isolate* isolate, v8::Local<v8::ObjectTemplate> exports, 
  const char * name, v8::CFunction* fastCFunc, v8::FunctionCallback slowFunc);
DLL_PUBLIC void SET_FAST_PROP(v8::Isolate* isolate, v8::Local<v8::ObjectTemplate> exports, 
  const char * name, v8::CFunction* fastGetter, v8::FunctionCallback slowGetter,
  v8::CFunction* fastSetter, v8::FunctionCallback slowSetter);

// internal API - on the lo:: namespace so can be used from other modules
DLL_PUBLIC uint64_t hrtime();
DLL_PUBLIC void builtins_add (const char* name, const char* source, 
  unsigned int size);
DLL_PUBLIC void modules_add (const char* name, register_plugin plugin_handler);
// the version of a dependency this runtime was built with (lo.version.deps): main.h's register_builtins() calls it
// for each one pinned by its bindings (lib/build.js create_header)
DLL_PUBLIC void versions_add (const char* name, const char* version);
// lo.version.v8_build: the V8 build this runtime links, full, mini or custom (main.h, from lib/build.js); full if unset
DLL_PUBLIC void v8_build_set (const char* build);
DLL_PUBLIC void Setup(
    int* argc, 
    char** argv,
    const char* v8flags,
    int v8_threads,
    int v8flags_from_commandline);
DLL_PUBLIC int CreateIsolate(int argc, char** argv, 
  const char* main, unsigned int main_len,
  const char* js, unsigned int js_len, char* buf, int buflen, int fd,
  uint64_t start, const char* globalobj, const char* scriptname,
  int cleanup, int onexit, void* startup_data);
DLL_PUBLIC int CreateIsolate(int argc, char** argv,
  const char* main, unsigned int main_len, uint64_t start,
  const char* globalobj, int cleanup, int onexit, void* startup_data);
// builds a V8 startup snapshot by running main_src (definitions only -
// no per-invocation state) in a dedicated, throwaway isolate, then
// writes the resulting blob to out_path. keep_code selects
// FunctionCodeHandling::kKeep (retain already-compiled bytecode/code)
// over the default kClear (discard it, recompile lazily on first real
// call after loading) - see PLAN.md task 64.
DLL_PUBLIC int CreateSnapshot(const char* main_src, unsigned int main_len,
  const char* out_path, int keep_code, int argc, char** argv);
// Same, but returns the blob instead of writing it: data is new char[]
// (caller frees with delete[]), { nullptr, 0 } on failure.
DLL_PUBLIC v8::StartupData CreateSnapshotBlob(const char* main_src,
  unsigned int main_len, int keep_code, int argc, char** argv);
void PrintStackTrace(v8::Isolate* isolate, const v8::TryCatch& try_catch);
void PromiseRejectCallback(v8::PromiseRejectMessage message);
void FreeMemory(void* buf, size_t length, void* data);

// external JS api - these are bound to the "lo" object on JS global
void Print(const v8::FunctionCallbackInfo<v8::Value> &args);
void Builtin(const v8::FunctionCallbackInfo<v8::Value> &args);
void Builtins(const v8::FunctionCallbackInfo<v8::Value> &args);
void Library(const v8::FunctionCallbackInfo<v8::Value> &args);
void Libraries(const v8::FunctionCallbackInfo<v8::Value> &args);
void LoadModule(const v8::FunctionCallbackInfo<v8::Value> &args);
void UnloadModule(const v8::FunctionCallbackInfo<v8::Value> &args);
void EvaluateModule(const v8::FunctionCallbackInfo<v8::Value> &args);
void SetModuleCallbacks(const v8::FunctionCallbackInfo<v8::Value> &args);
void NextTick(const v8::FunctionCallbackInfo<v8::Value> &args);
void RegisterCallback(const v8::FunctionCallbackInfo<v8::Value> &args);
void RunMicroTasks(const v8::FunctionCallbackInfo<v8::Value> &args);
void PumpMessageLoop(const v8::FunctionCallbackInfo<v8::Value> &args);
void Latin1Decode(const v8::FunctionCallbackInfo<v8::Value> &args);
void Utf8Decode(const v8::FunctionCallbackInfo<v8::Value> &args);
void Utf8Encode(const v8::FunctionCallbackInfo<v8::Value> &args);
void latin1Encode(const v8::FunctionCallbackInfo<v8::Value> &args);
void RunScript(const v8::FunctionCallbackInfo<v8::Value> &args);
void RunInNewContext(const v8::FunctionCallbackInfo<v8::Value> &args);
void SetFlags(const v8::FunctionCallbackInfo<v8::Value> &args);
void Arch(const v8::FunctionCallbackInfo<v8::Value> &args);
void Os(const v8::FunctionCallbackInfo<v8::Value> &args);
void Exit(const v8::FunctionCallbackInfo<v8::Value> &args);
void WrapMemory(const v8::FunctionCallbackInfo<v8::Value> &args);
void WrapMemoryShared(const v8::FunctionCallbackInfo<v8::Value> &args);
void UnWrapMemory(const v8::FunctionCallbackInfo<v8::Value> &args);

// messages between isolates: structured clone, plus shared structs/arrays
// (--harmony-struct) and SharedArrayBuffers shared by reference
void Serialize(const v8::FunctionCallbackInfo<v8::Value> &args);
void Deserialize(const v8::FunctionCallbackInfo<v8::Value> &args);
void FreeMessage(const v8::FunctionCallbackInfo<v8::Value> &args);
void MessageSize(const v8::FunctionCallbackInfo<v8::Value> &args);
void CreateSnapshotJS(const v8::FunctionCallbackInfo<v8::Value> &args);
void CreateSnapshotMem(const v8::FunctionCallbackInfo<v8::Value> &args);

void GetMeta(const v8::FunctionCallbackInfo<v8::Value> &args);
void HeapUsage(const v8::FunctionCallbackInfo<v8::Value> &args);
void SharedMemoryUsage(const v8::FunctionCallbackInfo<v8::Value> &args);
void GetIsolateStartAddress(const v8::FunctionCallbackInfo<v8::Value> &args);

// fast api methods
void GetAddress(const v8::FunctionCallbackInfo<v8::Value> &args);
void fastGetAddress(void* p, uint64_t* p_buf, 
  uint64_t* p_ret);
//void Utf8EncodeInto(const v8::FunctionCallbackInfo<v8::Value> &args);
//int32_t fastUtf8EncodeInto (void* p, struct FastOneByteString* const p_str, uint64_t* p_buf);

void Utf8EncodeInto(const v8::FunctionCallbackInfo<v8::Value> &args);
int32_t fastUtf8EncodeInto (void* p, struct FastOneByteString* const p_str, void* p_buf);

void Utf8EncodeIntoAtOffset(const v8::FunctionCallbackInfo<v8::Value> &args);
int32_t fastUtf8EncodeIntoAtOffset (void* p, struct FastOneByteString* const p_str, uint64_t* p_buf, uint32_t off);
void Utf8Length(const v8::FunctionCallbackInfo<v8::Value> &args);
int32_t fastUtf8Length (void* p, struct FastOneByteString* const p_ret);
void HRTime(const v8::FunctionCallbackInfo<v8::Value> &args);
void fastHRTime (void* p, uint64_t* p_ret);
void ReadMemory(const v8::FunctionCallbackInfo<v8::Value> &args);
void fastReadMemory (void* p, uint64_t* p_buf, void* start, uint32_t size);
void ReadMemoryAtOffset(const v8::FunctionCallbackInfo<v8::Value> &args);
void fastReadMemoryAtOffset (void* p, uint64_t* p_buf, void* start, uint32_t size, uint32_t off);

// fast api properties
void GetErrno(const v8::FunctionCallbackInfo<v8::Value> &args);
// lo.v8flags: the V8 flags lo started V8 with (the runtime's, then the command line's)
void GetV8Flags(const v8::FunctionCallbackInfo<v8::Value> &args);
int fastGetErrno(void* p);
void SetErrno(const v8::FunctionCallbackInfo<v8::Value> &args);
void fastSetErrno (void* p, int32_t e);

void GetLoCallbackAddress(const v8::FunctionCallbackInfo<v8::Value> &args);

// Module Initialization
void Init(v8::Isolate* isolate, v8::Local<v8::ObjectTemplate> target);
void InitSnapshot(v8::Isolate* isolate, v8::Local<v8::ObjectTemplate> target);
}

#ifdef __cplusplus
extern "C"
    {
#endif

struct isolate_context {
  uint64_t start;
  int rc;
  int argc;
  int fd;
  int buflen;
  int cleanup;
  int onexit;
  unsigned int main_len;
  unsigned int js_len;
  char** argv;
  char* main;
  char* js;
  char* buf;
  char* globalobj;
  char* scriptname;
  void* startup_data;
  void* isolate;
  // the fields below are only used by lo_start_isolate (worker threads)
  uint64_t heap_limit;      // in: max old generation bytes, 0 = V8 default
  uint64_t heap_used;       // out, from lo_isolate_request_stats
  uint64_t heap_total;
  uint64_t heap_max;        // V8's heap_size_limit
  uint64_t heap_external;   // external memory, incl. ArrayBuffer backing stores
  uint64_t gc_count;        // GCs since start
  uint64_t stats_time;      // lo::hrtime() of the last stats update, 0 = none
  int exit_reason;          // LO_EXIT_*: why the isolate stopped
  int padding;
};

#define LO_EXIT_NORMAL 0
#define LO_EXIT_TERMINATED 1  // lo_terminate_isolate
#define LO_EXIT_HEAP_LIMIT 2  // near heap limit: terminated instead of OOM

DLL_PUBLIC int lo_create_isolate (int argc, char** argv, 
  const char* main, unsigned int main_len,
  const char* js, unsigned int js_len, char* buf, int buflen, int fd,
  uint64_t start, const char* globalobj, const char* scriptname,
  int cleanup, int onexit, void* startup_data);
DLL_PUBLIC int lo_context_size ();
DLL_PUBLIC void lo_create_isolate_context (int argc, char** argv, 
  const char* main, unsigned int main_len,
  const char* js, unsigned int js_len, char* buf, int buflen, int fd,
  uint64_t start, const char* globalobj, const char* scriptname,
  int cleanup, int onexit, void* startup_data, struct isolate_context* ctx);
DLL_PUBLIC void lo_start_isolate (void* ptr);
DLL_PUBLIC int lo_terminate_isolate (struct isolate_context* ctx);
DLL_PUBLIC int lo_isolate_request_stats (struct isolate_context* ctx);
DLL_PUBLIC void lo_destroy_isolate_context (struct isolate_context* ctx);

struct exec_info {
  v8::Global<v8::Function> js_fn;
  v8::Isolate* isolate;
  uint64_t rv;
  int nargs;
};

struct callback_state {
  volatile int current = 0;
  int max_contexts = 0;
  exec_info** contexts;
};

DLL_PUBLIC void lo_callback (exec_info* info);
DLL_PUBLIC void lo_async_callback (exec_info* info, callback_state* state);

DLL_PUBLIC void lo_shutdown (int cleanup);

#ifdef __cplusplus
    }
#endif


