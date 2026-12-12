// Binds real zstd's simple one-call interface. Unlike lib/lzma, zstd.h
// carries no generic macro names (checked directly - every #define in it
// is ZSTD_/ZBUFF_/ZDICT_-prefixed), so #include-ing it directly here is
// safe and doesn't risk corrupting V8's own headers the way the LZMA
// SDK's `#define True 1`/`False 0` did - no hand-declared extern "C"
// workaround needed this time.
const api = {
  compress: {
    // size_t ZSTD_compress(void* dst, size_t dstCapacity,
    //   const void* src, size_t srcSize, int compressionLevel)
    parameters: ['buffer', 'u64', 'buffer', 'u64', 'i32'],
    result: 'u64',
    name: 'ZSTD_compress'
  },
  decompress: {
    // size_t ZSTD_decompress(void* dst, size_t dstCapacity,
    //   const void* src, size_t srcSize)
    parameters: ['buffer', 'u64', 'buffer', 'u64'],
    result: 'u64',
    name: 'ZSTD_decompress'
  },
  compressBound: {
    // size_t ZSTD_compressBound(size_t srcSize)
    parameters: ['u64'],
    result: 'u64',
    name: 'ZSTD_compressBound'
  },
  getFrameContentSize: {
    // unsigned long long ZSTD_getFrameContentSize(const void *src, size_t srcSize)
    parameters: ['buffer', 'u64'],
    result: 'u64',
    name: 'ZSTD_getFrameContentSize'
  },
  isError: {
    // unsigned ZSTD_isError(size_t result)
    parameters: ['u64'],
    result: 'u32',
    name: 'ZSTD_isError'
  },
  getErrorName: {
    // const char* ZSTD_getErrorName(size_t result)
    parameters: ['u64'],
    result: 'pointer',
    rpointer: 'const char*',
    name: 'ZSTD_getErrorName'
  },
  maxCLevel: {
    // int ZSTD_maxCLevel(void)
    parameters: [],
    result: 'i32',
    name: 'ZSTD_maxCLevel'
  }
}

const name = 'zstd'
const includes = ['zstd.h']
const obj = ['deps/zstd/lib/libzstd.a']
const include_paths = ['deps/zstd/lib']
const preamble = ''

export { name, api, includes, obj, include_paths, preamble }
