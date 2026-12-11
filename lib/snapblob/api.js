// default_blob() -> address of V8's built-in v8::StartupData { const char* data; int raw_size; }
// adler32(ptr, len) -> V8's snapshot checksum of len bytes at ptr (zlib adler32 seeded with 0)
const api = {
  default_blob: {
    parameters: [],
    result: 'pointer'
  },
  adler32: {
    parameters: ['pointer', 'u32'],
    result: 'u32',
    name: 'snap_adler32'
  }
}

const preamble = `
void* default_blob () {
  return (void*)v8::internal::Snapshot::DefaultSnapshotBlob();
}

uint32_t snap_adler32 (void* buf, uint32_t len) {
  return (uint32_t)Cr_z_adler32(0, (const unsigned char*)buf, len);
}
`

const name = 'snapblob'
const includes = ['snapblob.h']

export { name, api, includes, preamble }
