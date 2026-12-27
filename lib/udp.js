import { net } from 'lib/net.js'
//import { system } from 'lib/system.js'

//const { strerror } = system
const { assert, ptr, core } = lo
const { 
  sendmsg, recvmsg, connect, listen,
  AF_INET, SOCK_DGRAM, SOCK_NONBLOCK, SOCKADDR_LEN, EINPROGRESS
} = net
const { socket, bind, close } = net
const { sockaddr_in } = net.types
const { fcntl, F_GETFL, F_SETFL, O_NONBLOCK } = core

const is_mac = core.os === 'mac'
const Readable = is_mac ? -1 : 1

// SOCK_NONBLOCK is Linux only: elsewhere the socket is made non-blocking with
// fcntl after socket()
function set_nonblocking (fd) {
  const flags = fcntl(fd, F_GETFL, 0)
  assert(flags >= 0)
  assert(fcntl(fd, F_SETFL, flags | O_NONBLOCK) === 0)
}

// 64-bit pointers and lengths are written as two native-endian u32 halves
// (lo's targets are all little-endian): no BigInt, which BigInt(ptr) would
// allocate on every call, e.g. once per message when each send uses a new
// buffer
const TWO32 = 2 ** 32

function set_ptr (u32, i, addr) {
  u32[i] = addr >>> 0
  u32[i + 1] = (addr / TWO32) >>> 0
}

// struct iovec: iov_base @0, iov_len @8 (u32 index 2)
class IoVec {
  constructor () {
    this.size = 16
    this.raw = ptr(new Uint8Array(16))
    this.view = new DataView(this.raw.buffer)
    this.u32 = new Uint32Array(this.raw.buffer)
    this.addr = 0
    // capacity of the current payload, for the length clamp. A number, not
    // the typed array: storing a new (young) view into this long-lived object
    // on every message takes the GC write barrier's slow path (~9% of user
    // time in the transfer() lend pattern, LO-BUFFER-REUSE.md)
    this.cap = 0
  }

  set payload (u8) {
    if (!u8.ptr) ptr(u8)
    this.cap = u8.length
    if (u8.ptr === this.addr) return
    this.addr = u8.ptr
    set_ptr(this.u32, 0, u8.ptr)
  }

  set length (len) {
    this.u32[2] = len > 0 ? Math.min(len, this.cap) : 0
  }
}

// struct msghdr: msg_name @0, msg_namelen @8, msg_iov @16, msg_iovlen @24,
// msg_control @32, msg_controllen @40, msg_flags @48 (u32 index = offset / 4).
// macOS: msg_controllen is a u32, so msg_flags is @44 and the struct 48 bytes
const MSGHDR_SIZE = is_mac ? 48 : 56
const MSG_FLAGS = is_mac ? 11 : 12

class MsgHdr {
  constructor () {
    this.size = MSGHDR_SIZE
    this.raw = ptr(new Uint8Array(MSGHDR_SIZE))
    this.view = new DataView(this.raw.buffer)
    this.u32 = new Uint32Array(this.raw.buffer)
  }

  set address (sockaddr) {
    if (sockaddr === this.sockaddr) return
    this.sockaddr = sockaddr.ptr ? sockaddr : ptr(sockaddr)
    set_ptr(this.u32, 0, sockaddr.ptr)
    this.u32[2] = sockaddr.length
  }

  set payload (iov) {
    if (iov === this.iov) return
    this.iov = iov
    set_ptr(this.u32, 4, iov.raw.ptr)
    this.u32[6] = 1
  }
/*
  set control (u8) {
    if (!u8.ptr) ptr(u8)
    set_ptr(this.u32, 8, u8.ptr)
    this.u32[10] = u8.length
  }
*/
  set flags (flags) {
    this.u32[MSG_FLAGS] = flags
  }

  // msg_flags as written back by recvmsg (MSG_TRUNC, MSG_CTRUNC, ...)
  get flags () {
    return this.u32[MSG_FLAGS]
  }
}

class Node {
  loop = undefined
  fd = -1
  msghdr = new MsgHdr()
  iov = new IoVec()
  #port = 0
  address = '127.0.0.1'
  peer_address = undefined

  constructor (loop) {
    if (loop) this.loop = loop
  }

  bind (address, on_readable, port = 0, on_error = noop) {
    assert(this.fd === -1)
    const { loop } = this
    let flags = SOCK_DGRAM
    if (loop && SOCK_NONBLOCK !== undefined) flags |= SOCK_NONBLOCK
    const fd = socket(AF_INET, flags, 0)
    assert(fd > 2)
    if (loop && SOCK_NONBLOCK === undefined) set_nonblocking(fd)
    const src = sockaddr_in(address, port)
    //assert(bind(fd, src, src.length) === 0, strerror)
    assert(bind(fd, src.ptr, src.length) === 0)
    if (loop) assert(loop.add(fd, on_readable, Readable, on_error) === 0)
    this.fd = fd
    this.#port = port
    this.address = address
    this.msghdr.payload = this.iov
    if (!loop) lo.nextTick(on_readable)
  }

  connect (address, port) {
    return connect(this.fd, sockaddr_in(address, port).ptr, SOCKADDR_LEN)
  }

  listen () {
    assert(listen(this.fd, 128) === 0)
  }

  recv (u8, flags = 0) {
    this.iov.payload = u8
    this.iov.length = u8.length
    return recvmsg(this.fd, this.msghdr.raw.ptr, flags)
  }

  send (u8, size = u8.length, flags = 0) {
    this.iov.payload = u8
    this.iov.length = size > 0 ? Math.min(size, u8.length) : 0
    return sendmsg(this.fd, this.msghdr.raw.ptr, flags)
  }

  sendto (u8, addr, size = u8.length, flags = 0) {
    this.iov.payload = u8
    this.iov.length = size > 0 ? Math.min(size, u8.length) : 0
    return sendmsg(this.fd, addr.raw.ptr, flags)
  }

  peer (address, port) {
    this.peer_address = sockaddr_in(address, port)
    this.msghdr.address = this.peer_address
  }

  close () {
    if (this.loop) this.loop.remove(this.fd)
    close(this.fd)
    this.fd = -1
  }

  get port () {
    if (this.#port > 0) return this.#port
    const src = sockaddr_in(this.address, this.#port)
    net.get_sockname(this.fd, src.ptr)
    this.#port = (new DataView(src.buffer)).getUint16(2)
    return this.#port    
  }
}


// struct mmsghdr[n] for recvmmsg/sendmmsg (Linux only: macOS has neither call;
// Linux x86-64/arm64 layout):
// struct msghdr (56 bytes, offsets as in MsgHdr) + msg_len (u32 @56) + pad,
// 64 bytes per entry, u32 index base i * 16. Each entry has its own iovec
// (16 bytes) and, if names is set, its own 16-byte sockaddr_in for msg_name,
// all written once here. The first entry is also a plain struct msghdr, so
// recvmsg/sendmsg can use it directly (n = 1).
// slot_size > 0: one slab of n * slot_size bytes, iovec i pointing at slot i,
// with a view per slot (slots[i], .ptr set, no GetAddress call). slot_size 0:
// no slab, the caller points each iovec with set_iov (sends)
class MMsgHdr {
  constructor (n, slot_size = 0, names = true, ctl_size = 0) {
    this.n = n
    // ctl_size > 0: a control buffer of that many bytes per entry (cmsgs:
    // UDP_GRO, IP_PKTINFO, ...); reset_ctl() before each receive
    this.ctl_size = ctl_size
    this.ctls = ctl_size > 0 ? ptr(new Uint8Array(n * ctl_size)) : undefined
    this.ctl_view = ctl_size > 0 ? new DataView(this.ctls.buffer) : undefined
    this.slot_size = slot_size
    this.raw = ptr(new Uint8Array(n * 64))
    this.u32 = new Uint32Array(this.raw.buffer)
    this.iovs = ptr(new Uint8Array(n * 16))
    this.iov_u32 = new Uint32Array(this.iovs.buffer)
    this.names = names ? ptr(new Uint8Array(n * 16)) : undefined
    this.names_view = names ? new DataView(this.names.buffer) : undefined
    this.names_u32 = names ? new Uint32Array(this.names.buffer) : undefined
    this.slab = slot_size > 0 ? ptr(new Uint8Array(n * slot_size)) : undefined
    this.slots = []
    // DataViews on the slots, created on first use (UdpSocket.view)
    this.views = []
    // the typed arrays an entry's iovec points at while it waits to be sent,
    // so the GC can't free one before sendmmsg has read it
    this.refs = new Array(n).fill(undefined)
    // and the destination addresses of queued sends (unconnected)
    this.name_refs = new Array(n).fill(undefined)
    const { u32 } = this
    for (let i = 0; i < n; i++) {
      const b = i * 16
      if (names) {
        set_ptr(u32, b, this.names.ptr + i * 16)
        u32[b + 2] = 16
      }
      set_ptr(u32, b + 4, this.iovs.ptr + i * 16)
      u32[b + 6] = 1
      if (ctl_size > 0) {
        set_ptr(u32, b + 8, this.ctls.ptr + i * ctl_size)
        u32[b + 10] = ctl_size
      }
      if (slot_size > 0) {
        const slot = this.slab.subarray(i * slot_size, (i + 1) * slot_size)
        slot.ptr = this.slab.ptr + i * slot_size
        this.slots.push(slot)
        this.set_iov(i, slot.ptr, slot_size)
      }
    }
  }

  set_iov (i, addr, len) {
    set_ptr(this.iov_u32, i * 4, addr)
    this.iov_u32[i * 4 + 2] = len
  }

  // iov_len of entry i (what set_iov wrote)
  iov_len (i) {
    return this.iov_u32[i * 4 + 2]
  }

  // iov_base of entry i, as a number
  iov_base (i) {
    return this.iov_u32[i * 4] + this.iov_u32[i * 4 + 1] * TWO32
  }

  // msg_len of entry i, written by recvmmsg/sendmmsg
  len (i) {
    return this.u32[i * 16 + 14]
  }

  // msg_flags of entry i, written by recvmsg/recvmmsg (MSG_TRUNC, ...)
  flags (i) {
    return this.u32[i * 16 + 12]
  }

  // source address of entry i (names only)
  port (i) {
    return this.names_view.getUint16(i * 16 + 2)
  }

  address (i) {
    const r = this.names
    const o = i * 16
    return `${r[o + 4]}.${r[o + 5]}.${r[o + 6]}.${r[o + 7]}`
  }

  // msg_controllen of the first count entries back to the full buffer: the
  // kernel writes back how much it used
  reset_ctl (count) {
    const { u32, ctl_size } = this
    for (let i = 0; i < count; i++) u32[i * 16 + 10] = ctl_size
  }

  // entry i's cmsg of this level and type: the byte offset of its data in
  // ctls/ctl_view, or -1. struct cmsghdr: cmsg_len size_t @0, level int @8,
  // type int @12, data @16; the next one starts at cmsg_len rounded up to 8
  find_cmsg (i, level, type) {
    if (this.ctl_size === 0) return -1
    const dv = this.ctl_view
    const base = i * this.ctl_size
    const end = base + this.u32[i * 16 + 10]
    let p = base
    while (p + 16 <= end) {
      const len = dv.getUint32(p, true)
      if (dv.getInt32(p + 8, true) === level && dv.getInt32(p + 12, true) === type) return p + 16
      if (len < 16) break
      p += (len + 7) & ~7
    }
    return -1
  }

  // msg_name of entry i: a sockaddr at addr (0 = none, a connected socket)
  set_name (i, addr, len) {
    const b = i * 16
    set_ptr(this.u32, b, addr)
    this.u32[b + 2] = len
  }

  // move entry from -> to (iovec, msg_name, refs), for compacting a send batch
  move (from, to) {
    this.set_iov(to, this.iov_base(from), this.iov_len(from))
    const f = from * 16
    const t = to * 16
    this.u32[t] = this.u32[f]
    this.u32[t + 1] = this.u32[f + 1]
    this.u32[t + 2] = this.u32[f + 2]
    this.refs[to] = this.refs[from]
    this.refs[from] = undefined
    this.name_refs[to] = this.name_refs[from]
    this.name_refs[from] = undefined
  }
}

// IPv4 addresses for unconnected sends: a 16-byte struct sockaddr_in, made once
// and reused (send_to, add, send_segments). Just bytes: family u16 (host
// order) @0, port u16 (network order) @2, address u32 (network order) @4
function udp_address (ip = '0.0.0.0', port = 0) {
  return net.types.sockaddr_in(ip, port)
}

// rewrite an address in place (no allocation besides parsing ip)
function set_address (addr, ip, port) {
  const dv = new DataView(addr.buffer, addr.byteOffset, 16)
  dv.setUint16(2, port & 0xffff)
  const [a, b, c, d] = ip.split('.').map(v => parseInt(v, 10) & 0xff)
  dv.setUint32(4, ((a << 24) | (b << 16) | (c << 8) | d) >>> 0)
  return addr
}

function address_port (addr) {
  return (addr[2] << 8) | addr[3]
}

function address_ip (addr) {
  return `${addr[4]}.${addr[5]}.${addr[6]}.${addr[7]}`
}

const MAX_UDP_SIZE = 65507
Node.MAX_UDP_SIZE = MAX_UDP_SIZE
const noop = () => {}

// errno helpers, for error paths only (the hot paths stay numeric: -errno)

// errno number -> name, from the platform's own values (lib/core/api.js).
// Where two names share a value (EAGAIN/EWOULDBLOCK on Linux) the first wins
const ERRNO_NAMES = [
  'EAGAIN', 'EWOULDBLOCK', 'EINTR', 'EPERM', 'EBADF', 'ENOMEM', 'EACCES',
  'EINVAL', 'EPIPE', 'EMSGSIZE', 'ENOBUFS', 'EINPROGRESS', 'EADDRINUSE',
  'EADDRNOTAVAIL', 'EAFNOSUPPORT', 'ECONNREFUSED', 'ECONNRESET',
  'EDESTADDRREQ', 'EHOSTUNREACH', 'ENETDOWN', 'ENETUNREACH', 'ENOTCONN',
  'ETIMEDOUT'
]
const errno_names = new Map()
for (const name of ERRNO_NAMES) {
  const value = core[name]
  if (typeof value === 'number' && !errno_names.has(value)) errno_names.set(value, name)
}

// 'ECONNREFUSED' for 111 (Linux); 'UNKNOWN' if the table doesn't have it
function errno_name (errno) {
  return errno_names.get(errno < 0 ? -errno : errno) || 'UNKNOWN'
}

// an Error shaped like Node's system errors: code, errno (negative, as in
// Node), syscall, message '<syscall> <code>'. errno may be given as n or -n
function udp_error (errno, syscall) {
  const n = errno < 0 ? -errno : errno
  const code = errno_name(n)
  const err = new Error(`${syscall} ${code}`)
  err.code = code
  err.errno = -n
  err.syscall = syscall
  return err
}

// a send that failed with this errno was not sent and should wait for the
// socket to become writable: EAGAIN/EWOULDBLOCK (send buffer full) and
// ENOBUFS (no buffer space below the socket), as libuv treats them
// (uv__udp_sendmsg)
function would_block (errno) {
  const n = errno < 0 ? -errno : errno
  return n === core.EAGAIN || n === core.EWOULDBLOCK || n === core.ENOBUFS
}

export {
  IoVec, MsgHdr, MMsgHdr, Node, errno_name, udp_error, would_block,
  udp_address, set_address, address_port, address_ip
}
