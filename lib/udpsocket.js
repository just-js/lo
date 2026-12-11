import { net } from 'lib/net.js'
import { IoVec, MsgHdr, MMsgHdr, udp_error } from 'lib/udp.js'
import { Loop } from 'lib/loop.js'

const { ptr, core } = lo
const {
  socket, bind, connect, close, recvmsg, sendmsg, recvmmsg, sendmmsg,
  setsockopt, getsockopt, getsockname, AF_INET, SOCK_DGRAM, SOCK_NONBLOCK,
  SOCK_CLOEXEC, SOL_SOCKET, SO_ERROR, SOCKADDR_LEN, MSG_TRUNC, IPPROTO_UDP,
  UDP_SEGMENT, UDP_GRO, IPPROTO_IP, IP_PKTINFO
} = net
const { sockaddr_in } = net.types
const { EAGAIN, EWOULDBLOCK, ENOBUFS, EINTR, EINVAL, EBADF, EMSGSIZE } = core

const MAX_UDP_SIZE = 65507
// a GRO read can hold a whole coalesced train: up to 64 KiB
const GRO_BUFFER = 65536
// sendmmsg entries an add()/flush() queue holds by default
const SEND_BATCH = 64
const noop = () => {}

// receive slabs shared by every batching socket on a loop with the same batch
// size, slot size and control size: loop -> Map('n:slot:ctl' -> MMsgHdr). Safe because a slot
// is only valid inside the message callback
const shared_rx = new WeakMap()

function shared_slab (loop, n, slot_size, ctl_size) {
  let slabs = shared_rx.get(loop)
  if (slabs === undefined) {
    slabs = new Map()
    shared_rx.set(loop, slabs)
  }
  const key = `${n}:${slot_size}:${ctl_size}`
  let rx = slabs.get(key)
  if (rx === undefined) {
    rx = new MMsgHdr(n, slot_size, true, ctl_size)
    slabs.set(key, rx)
  }
  return rx
}

// msg_name of a struct msghdr through its u32 view: pointer @0, namelen @8
// (addr 0, len 0: none, the connected peer)
function set_name (u32, addr, len) {
  u32[0] = addr >>> 0
  u32[1] = (addr / 2 ** 32) >>> 0
  u32[2] = len
}

// a msghdr with one iovec and a control buffer for one UDP cmsg (struct
// cmsghdr: cmsg_len size_t @0, level int @8, type int @12, data @16)
class CMsgHdr {
  constructor (ctl_size) {
    this.hdr = new MsgHdr()
    this.iov = new IoVec()
    this.hdr.payload = this.iov
    this.ctl = ptr(new Uint8Array(ctl_size))
    this.cv = new DataView(this.ctl.buffer)
    this.ctl_size = ctl_size
    const u32 = this.hdr.u32
    // msg_control (u32 index 8, 9)
    u32[8] = this.ctl.ptr >>> 0
    u32[9] = (this.ctl.ptr / 2 ** 32) >>> 0
  }

  set controllen (n) {
    this.hdr.u32[10] = n
  }

  get controllen () {
    return this.hdr.u32[10]
  }
}

// A non-blocking UDP socket (IPv4) on a lib/loop.js Loop, callbacks only.
// Linux for now: it registers with Loop.Events (callback gets the mask).
//
// handler: one object, shareable by any number of sockets
//   message (sock, u8, len, off)   required
//   drain (sock)                   optional
//   error (sock, errno, op, err)   optional
//
// - message: the datagram is len bytes of u8 at off (off is 0 except for
//   GRO segments). u8 is a receive buffer, valid only inside the callback.
//   The lazy getters below read what the kernel already wrote for this
//   datagram; nothing is allocated unless asked for: remote_address (a
//   string), remote_port, truncated, wire_length, view, copy(len, off),
//   utf8(len, off), latin1(len, off)
// - max_datagram (default 65507, the IPv4 maximum: nothing is truncated):
//   the receive buffer size. A larger datagram is truncated by the kernel and
//   the rest is lost; it is delivered with len = the buffer size,
//   sock.truncated true and sock.wire_length = its real size, after
//   error(sock, EMSGSIZE, 'recvmsg'). To receive larger ones from then on,
//   set sock.max_datagram (manual, for now)
// - send(u8, len) returns bytes sent or -errno and never throws. EINTR is
//   retried. -EAGAIN/-EWOULDBLOCK (send buffer full) or -ENOBUFS (no buffer
//   space below the socket; libuv treats it the same way): the datagram was
//   NOT sent and the socket is now blocked (sock.blocked). It stops reading
//   (epoll interest EPOLLOUT only), calls drain(sock) once writable and
//   resumes reading. The caller decides whether to drop the datagram or keep
//   it and resend from drain; nothing is queued. While reads are paused a
//   batch-1 receive buffer is not overwritten, so an echo can resend it
//   without a copy. Any other -errno (EMSGSIZE, EHOSTUNREACH, ECONNREFUSED,
//   EACCES, ...) is about this datagram only. A closed socket gives -EBADF
// - unconnected sockets (no connect): send_to(u8, len, dst) with dst from
//   udp_address(ip, port) (lib/udp.js: the 16-byte sockaddr_in itself, made
//   once and reused; set_address(dst, ip, port) rewrites it in place);
//   reply(u8, len) inside message sends to the current datagram's source with
//   no copy; remote_into(dst) copies that source for a later send. add and
//   send_segments take an optional dst too. remote_address/remote_port read
//   the source as before
// - pktinfo: true (option, Linux): IP_PKTINFO. Getters local_address (the
//   address the datagram was sent to) and interface_index (where it arrived),
//   and reply() sends from that address. For a socket bound to 0.0.0.0 on a
//   host with several addresses (anycast, multi-homed): otherwise the kernel
//   picks the reply's source by routing and a client that sent to another
//   address may drop it. Works in batch mode and with gro
// - add(u8, len) + flush(): batched sends with sendmmsg, explicit (Bun's
//   sendMany, as two calls so nothing is allocated). add queues a datagram
//   (the queue holds send_batch, default 64) and returns how many are queued,
//   or -ENOBUFS when full. The buffer must stay valid until it is flushed.
//   flush() sends the queue and returns how many went out. Fewer than queued:
//   the send buffer filled (EAGAIN/ENOBUFS), the rest stays queued in order
//   and the socket is blocked, as for send(); call flush() again from drain,
//   or discard() it. Any other error belongs to one datagram: it is reported
//   as error(sock, errno, 'sendmmsg'), that datagram dropped, the rest sent.
//   send() is independent of the queue
// - send_segments(u8, len, segment): UDP GSO (UDP_SEGMENT). len bytes of u8
//   go out as datagrams of segment bytes (the last may be shorter) in one
//   sendmsg; the kernel splits them as late as possible. At most 64 segments
//   and 65507 bytes per call. Returns bytes or -errno like send()
// - gro: true (option, batch 1): UDP_GRO. The kernel may coalesce a train of
//   equal-size datagrams into one read (on loopback, a GSO send to a GRO
//   socket arrives unsplit); message is called once per datagram with off
//   stepping through the one buffer
// - batch: n > 1 (Linux) receives up to n datagrams per recvmmsg into a slab
//   of n slots of max_datagram bytes, shared by all sockets on the loop with
//   the same settings (n x 64 KiB once per loop by default, as usockets
//   does), and calls message once per datagram
// - error: non-fatal, the socket stays open (the handler may close it).
//   errno > 0 from a syscall: op 'recvmsg'/'recvmmsg'/'sendmmsg', or
//   'socket' for a pending SO_ERROR (e.g. ECONNREFUSED from an ICMP port
//   unreachable; UDP only reports hard ICMP errors this way). errno 0 and err
//   set: an exception thrown by message or drain. 'hangup' (EPOLLHUP) closes
//   the socket. udp_error(errno, op) (lib/udp.js) makes a Node-shaped Error.
//   No error handler: the error is thrown out of the event callback, to the
//   loop's onexception hook, or out of poll() without one (Node crashes on
//   an unhandled 'error' event the same way); an exception from message or
//   drain is rethrown as is. In a receive batch it is thrown after the
//   batch, so the other datagrams are still delivered
// - budget: receive calls per readable event (default 1). Each is one
//   recvmsg, or one recvmmsg in batch mode (which stops early when it gets
//   fewer than n, so there is no empty call to find EAGAIN)
// - context: a free slot for the owner's per-socket state, so a shared
//   handler needs no closures
class UdpSocket {
  fd = -1
  loop = undefined
  handler = undefined
  budget = 1
  batch = 1
  send_batch = SEND_BATCH
  gro = false
  pktinfo = false
  // n = 1: the receive buffer. batch > 1: the shared slab
  buffer = undefined
  context = undefined
  #max = MAX_UDP_SIZE
  #rx = undefined
  #cur_rx = undefined
  #cur = 0
  #cur_len = 0
  #read_len = 0
  #read_seg = 0
  // bytes of control buffer per receive entry: 128 with gro or pktinfo (room
  // for UDP_GRO and IP_PKTINFO together), else 0
  #ctl_size = 0
  // reply() with IP_PKTINFO: a msghdr carrying an in_pktinfo cmsg
  #src = undefined
  #tx = undefined
  #tx_count = 0
  #gso = undefined
  #deferring = false
  #stash = undefined
  #send_hdr = new MsgHdr()
  #send_iov = new IoVec()
  // unconnected sends: send_to, reply (msg_name set per call)
  #to_hdr = new MsgHdr()
  #to_iov = new IoVec()
  #blocked = false
  #paused = false
  #flags = 0
  #port = 0
  #address = ''
  #events = undefined
  #int = ptr(new Uint32Array(2))

  constructor (loop, handler, buffer, budget = 1, batch = 1, max_datagram = MAX_UDP_SIZE, gro = false, send_batch = SEND_BATCH, pktinfo = false) {
    this.loop = loop
    this.handler = handler
    this.budget = budget
    this.batch = batch
    this.gro = gro
    this.pktinfo = pktinfo
    if (pktinfo && IP_PKTINFO === undefined) throw new Error('udp socket: pktinfo needs IP_PKTINFO (Linux)')
    this.#ctl_size = gro || pktinfo ? 128 : 0
    this.send_batch = send_batch
    if (batch > 1) {
      if (recvmmsg === undefined) throw new Error('udp socket: batch > 1 needs recvmmsg (Linux)')
      if (buffer !== undefined) throw new Error('udp socket: a buffer can only be given with batch 1')
      if (gro) throw new Error('udp socket: gro needs batch 1')
    }
    if (gro) {
      if (UDP_GRO === undefined) throw new Error('udp socket: gro needs UDP_GRO (Linux)')
      this.#use_buffer(ptr(new Uint8Array(GRO_BUFFER)))
    } else if (buffer !== undefined) {
      this.#use_buffer(buffer.ptr ? buffer : ptr(buffer))
    } else {
      this.max_datagram = max_datagram
    }
    this.#send_hdr.payload = this.#send_iov
    this.#to_hdr.payload = this.#to_iov
    this.#events = (fd, mask) => this.#on_event(mask)
  }

  // 0 or -errno
  bind (address = '127.0.0.1', port = 0) {
    if (this.fd !== -1) return -EINVAL
    const fd = socket(AF_INET, SOCK_DGRAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0)
    if (fd === -1) return -lo.errno
    const addr = sockaddr_in(address, port)
    if (bind(fd, addr.ptr, addr.length) !== 0) {
      const errno = lo.errno
      close(fd)
      return -errno
    }
    const v = this.#int
    v[0] = 1
    if ((this.gro && setsockopt(fd, IPPROTO_UDP, UDP_GRO, v.ptr, 4) !== 0) ||
        (this.pktinfo && setsockopt(fd, IPPROTO_IP, IP_PKTINFO, v.ptr, 4) !== 0)) {
      const errno = lo.errno
      close(fd)
      return -errno
    }
    this.#flags = Loop.Readable
    if (this.loop.add(fd, this.#events, this.#flags, noop, Loop.Events) !== 0) {
      const errno = lo.errno
      close(fd)
      return -errno
    }
    this.fd = fd
    this.#address = address
    this.#port = port
    return 0
  }

  // 0 or -errno
  connect (address, port) {
    if (connect(this.fd, sockaddr_in(address, port).ptr, SOCKADDR_LEN) !== 0) return -lo.errno
    return 0
  }

  // bytes sent or -errno
  send (u8, len = u8.length) {
    const { fd } = this
    if (fd === -1) return -EBADF
    const iov = this.#send_iov
    iov.payload = u8
    iov.length = len
    return this.#sendmsg(this.#send_hdr.raw.ptr)
  }

  // unconnected: send to dst, an address from udp_address() (lib/udp.js; 16
  // bytes, reusable). bytes sent or -errno, like send()
  send_to (u8, len, dst) {
    if (this.fd === -1) return -EBADF
    const iov = this.#to_iov
    iov.payload = u8
    iov.length = len
    const hdr = this.#to_hdr
    set_name(hdr.u32, dst.ptr || ptr(dst).ptr, 16)
    return this.#sendmsg(hdr.raw.ptr)
  }

  // inside message: send to the current datagram's source (the address the
  // kernel wrote into the receive slot; no copy, no allocation). bytes sent
  // or -errno, like send()
  // With pktinfo, the reply leaves from the address the datagram was sent to
  // (anycast / several local addresses: otherwise the kernel picks the source
  // by routing, and a client that sent to another address may drop it)
  reply (u8, len = u8.length) {
    if (this.fd === -1) return -EBADF
    if (this.pktinfo) {
      const rx = this.#cur_rx
      const cur = this.#cur
      const o = rx.find_cmsg(cur, IPPROTO_IP, IP_PKTINFO)
      if (o >= 0) {
        let s = this.#src
        if (s === undefined) {
          // struct cmsghdr { cmsg_len = CMSG_LEN(12) = 28; IPPROTO_IP;
          // IP_PKTINFO; struct in_pktinfo { int ifindex; spec_dst; addr } }
          s = this.#src = new CMsgHdr(32)
          s.cv.setUint32(0, 28, true)
          s.cv.setInt32(8, IPPROTO_IP, true)
          s.cv.setInt32(12, IP_PKTINFO, true)
          s.controllen = 32
        }
        // ifindex 0: routing picks the interface; spec_dst = the received
        // datagram's local address (ipi_spec_dst): the source of the reply
        s.cv.setInt32(16, 0, true)
        s.cv.setUint32(20, rx.ctl_view.getUint32(o + 4, true), true)
        s.cv.setUint32(24, 0, true)
        s.iov.payload = u8
        s.iov.length = len
        set_name(s.hdr.u32, rx.names.ptr + cur * 16, 16)
        return this.#sendmsg(s.hdr.raw.ptr)
      }
    }
    const iov = this.#to_iov
    iov.payload = u8
    iov.length = len
    const hdr = this.#to_hdr
    set_name(hdr.u32, this.#cur_rx.names.ptr + this.#cur * 16, 16)
    return this.#sendmsg(hdr.raw.ptr)
  }

  // inside message: copy the current datagram's source into dst (an address
  // from udp_address()), to send to it later (e.g. add(u8, len, dst) and a
  // flush after the callback). Returns dst
  remote_into (dst) {
    const src = this.#cur_rx.names
    const o = this.#cur * 16
    for (let i = 0; i < 16; i++) dst[i] = src[o + i]
    return dst
  }

  // UDP GSO: len bytes as datagrams of segment bytes, one sendmsg. bytes
  // sent or -errno
  send_segments (u8, len, segment, dst) {
    const { fd } = this
    if (fd === -1) return -EBADF
    if (UDP_SEGMENT === undefined) return -EINVAL
    if (len <= segment) return dst === undefined ? this.send(u8, len) : this.send_to(u8, len, dst)
    let g = this.#gso
    if (g === undefined) {
      // struct cmsghdr { cmsg_len = CMSG_LEN(2) = 18; level IPPROTO_UDP; type UDP_SEGMENT; u16 }
      g = this.#gso = new CMsgHdr(24)
      g.cv.setUint32(0, 18, true)
      g.cv.setInt32(8, IPPROTO_UDP, true)
      g.cv.setInt32(12, UDP_SEGMENT, true)
      g.controllen = 24
    }
    if (dst === undefined) set_name(g.hdr.u32, 0, 0)
    else set_name(g.hdr.u32, dst.ptr || ptr(dst).ptr, 16)
    g.iov.payload = u8
    g.iov.length = len
    g.cv.setUint16(16, segment, true)
    return this.#sendmsg(g.hdr.raw.ptr)
  }

  // queue a datagram for flush(): how many are queued, or -errno (-ENOBUFS:
  // the queue is full; -EBADF: closed). u8 must stay valid until flushed
  add (u8, len = u8.length, dst) {
    if (this.fd === -1) return -EBADF
    let tx = this.#tx
    if (tx === undefined) tx = this.#tx = new MMsgHdr(this.send_batch, 0, false)
    if (this.#tx_count === tx.n) return -ENOBUFS
    if (!u8.ptr) ptr(u8)
    if (len > u8.length) len = u8.length
    const i = this.#tx_count++
    tx.set_iov(i, u8.ptr, len)
    tx.refs[i] = u8
    if (dst === undefined) {
      tx.set_name(i, 0, 0)
    } else {
      tx.set_name(i, dst.ptr || ptr(dst).ptr, 16)
      tx.name_refs[i] = dst
    }
    return this.#tx_count
  }

  // send the queue with sendmmsg: how many datagrams went out (see above)
  flush () {
    const tx = this.#tx
    const count = this.#tx_count
    if (count === 0) return 0
    const { fd } = this
    if (fd === -1) return -EBADF
    let off = 0
    let sent = 0
    while (off < count) {
      const r = sendmmsg(fd, tx.raw.ptr + off * 64, count - off, 0)
      if (r > 0) {
        for (let i = off; i < off + r; i++) tx.refs[i] = tx.name_refs[i] = undefined
        off += r
        sent += r
        continue
      }
      const errno = r === 0 ? EAGAIN : lo.errno
      if (errno === EINTR) continue
      if (errno === EAGAIN || errno === EWOULDBLOCK || errno === ENOBUFS) {
        // keep the rest, in order, at the front
        let j = 0
        for (let i = off; i < count; i++) {
          if (i !== j) tx.move(i, j)
          j++
        }
        this.#tx_count = j
        if (!this.#blocked) {
          this.#blocked = true
          this.#update()
        }
        return sent
      }
      // the first unsent datagram failed on its own: report, drop, go on
      tx.refs[off] = tx.name_refs[off] = undefined
      off++
      this.#fail(errno, 'sendmmsg')
      if (this.fd === -1) return sent
    }
    this.#tx_count = 0
    return sent
  }

  // drop whatever add() queued
  discard () {
    const tx = this.#tx
    if (tx === undefined) return
    for (let i = 0; i < this.#tx_count; i++) tx.refs[i] = tx.name_refs[i] = undefined
    this.#tx_count = 0
  }

  pause () {
    this.#paused = true
    this.#update()
  }

  resume () {
    this.#paused = false
    this.#update()
  }

  close () {
    if (this.fd === -1) return
    this.loop.remove(this.fd)
    close(this.fd)
    this.fd = -1
    this.discard()
  }

  // value or -errno
  getopt (level, name) {
    const v = this.#int
    v[0] = 0
    v[1] = 4
    if (getsockopt(this.fd, level, name, v.ptr, v.ptr + 4) !== 0) return -lo.errno
    return v[0]
  }

  // 0 or -errno
  setopt (level, name, value) {
    const v = this.#int
    v[0] = value
    if (setsockopt(this.fd, level, name, v.ptr, 4) !== 0) return -lo.errno
    return 0
  }

  // the receive buffer size; setting it makes a new buffer (batch 1) or
  // switches to the shared slab for that size (batch > 1), from the next
  // receive on. Datagrams already truncated are lost. Fixed with gro
  get max_datagram () {
    return this.#max
  }

  set max_datagram (size) {
    if (this.gro) return
    size = Math.max(1, Math.min(size | 0, MAX_UDP_SIZE))
    this.#max = size
    if (this.batch > 1) {
      // slots rounded up to a cache line
      this.#rx = shared_slab(this.loop, this.batch, Math.ceil(size / 64) * 64, this.#ctl_size)
      this.buffer = this.#rx.slab
      this.#cur_rx = this.#rx
    } else {
      this.#use_buffer(ptr(new Uint8Array(size)))
    }
  }

  // the current datagram (valid inside message only)
  get remote_port () {
    return this.#cur_rx.port(this.#cur)
  }

  get remote_address () {
    return this.#cur_rx.address(this.#cur)
  }

  // pktinfo (IP_PKTINFO): the address the current datagram was sent to
  // (ipi_addr), as a string; '' without pktinfo
  get local_address () {
    const rx = this.#cur_rx
    const o = rx.find_cmsg(this.#cur, IPPROTO_IP, IP_PKTINFO)
    if (o < 0) return ''
    const c = rx.ctls
    return `${c[o + 8]}.${c[o + 9]}.${c[o + 10]}.${c[o + 11]}`
  }

  // pktinfo: the index of the interface the current datagram arrived on; 0
  // without pktinfo
  get interface_index () {
    const rx = this.#cur_rx
    const o = rx.find_cmsg(this.#cur, IPPROTO_IP, IP_PKTINFO)
    return o < 0 ? 0 : rx.ctl_view.getInt32(o, true)
  }

  // the datagram was larger than the receive buffer: the kernel dropped the
  // rest, message got max_datagram bytes, wire_length is its real size
  get truncated () {
    return (this.#cur_rx.flags(this.#cur) & MSG_TRUNC) !== 0
  }

  // gro: the whole read the current datagram came from (a train of segment-
  // byte datagrams back to back in the receive buffer from offset 0). A
  // handler can send a whole train back with
  // send_segments(u8, sock.read_length, sock.segment) when off + len ===
  // read_length (the last datagram of the read): no copy. Other modes: the
  // current datagram's length for both
  get read_length () {
    return this.#read_len
  }

  get segment () {
    return this.#read_seg
  }

  get wire_length () {
    return this.#cur_len
  }

  // a DataView on the current receive buffer, created on first use per slot
  get view () {
    const rx = this.#cur_rx
    const i = this.#cur
    let v = rx.views[i]
    if (v === undefined) {
      const s = rx.slots[i]
      v = rx.views[i] = new DataView(s.buffer, s.byteOffset, s.length)
    }
    return v
  }

  // a copy of the current datagram (or part of it) the caller can keep
  // - up to UdpSocket.copy_slice_max bytes: u8.slice(). It zero-fills the new
  //   backing store and then copies (V8 typed-array-createtypedarray.tq
  //   ConstructByLength), but that is cheap while the buffer is small, and it
  //   is one builtin call. Up to 64 bytes the copy even lives inside the V8
  //   heap and ptr() moves it out (JSTypedArray::GetBuffer), yet the user's
  //   runs show that beats both alternatives at 64 B: new Uint8Array(view)
  //   (two typed arrays) and new ArrayBuffer + lo.readMemory (the JS
  //   ArrayBuffer constructor costs more than V8's internal move)
  // - larger: new Uint8Array(view) allocates through
  //   ArrayBufferConstructor_DoNotInitialize and does one memcpy, no
  //   zero-fill. Wins for large, cache-cold buffers (64 KiB: 67k vs 57k msg/s)
  // The crossover is somewhere between 4 KiB and 64 KiB; copy_slice_max is a
  // static so a benchmark can sweep it
  copy (len, off = 0) {
    const buffer = this.#cur_rx.slots[this.#cur]
    if (len <= UdpSocket.copy_slice_max) return buffer.slice(off, off + len)
    return new Uint8Array(buffer.subarray(off, off + len))
  }

  utf8 (len, off = 0) {
    return lo.utf8Decode(this.#cur_rx.slots[this.#cur].ptr + off, len)
  }

  latin1 (len, off = 0) {
    return lo.latin1Decode(this.#cur_rx.slots[this.#cur].ptr + off, len)
  }

  get closed () {
    return this.fd === -1
  }

  get blocked () {
    return this.#blocked
  }

  // current epoll interest: Loop.Readable, Loop.Writable (blocked) or 0
  get interest () {
    return this.#flags
  }

  // datagrams waiting in the add()/flush() queue
  get queued () {
    return this.#tx_count
  }

  get address () {
    return this.#address
  }

  get port () {
    if (this.#port > 0 || this.fd === -1) return this.#port
    const addr = sockaddr_in('0.0.0.0', 0)
    const len = ptr(new Uint32Array([addr.length]))
    if (getsockname(this.fd, addr.ptr, len.ptr) !== 0) return -lo.errno
    this.#port = new DataView(addr.buffer).getUint16(2)
    return this.#port
  }

  // batch 1: receive into this buffer (one msghdr, its own source address;
  // with gro/pktinfo also a control buffer for their cmsgs)
  #use_buffer (u8) {
    const rx = new MMsgHdr(1, 0, true, this.#ctl_size)
    rx.slots.push(u8)
    rx.slot_size = u8.length
    rx.set_iov(0, u8.ptr, u8.length)
    this.#rx = rx
    this.#cur_rx = rx
    this.#max = u8.length
    this.buffer = u8
  }

  #sendmsg (hdr) {
    const { fd } = this
    let n = sendmsg(fd, hdr, 0)
    if (n >= 0) return n
    let errno = lo.errno
    while (errno === EINTR) {
      n = sendmsg(fd, hdr, 0)
      if (n >= 0) return n
      errno = lo.errno
    }
    if ((errno === EAGAIN || errno === EWOULDBLOCK || errno === ENOBUFS) && !this.#blocked) {
      this.#blocked = true
      this.#update()
    }
    return -errno
  }

  // EPOLLOUT only while blocked, EPOLLIN unless blocked or paused. epoll
  // always reports EPOLLERR/EPOLLHUP, even with no interest at all
  #update () {
    if (this.fd === -1) return
    let flags = 0
    if (this.#blocked) flags = Loop.Writable
    else if (!this.#paused) flags = Loop.Readable
    if (flags === this.#flags) return
    this.#flags = flags
    this.loop.modify(this.fd, this.#events, flags, noop, Loop.Events)
  }

  #fail (errno, op, err) {
    const { handler } = this
    if (handler.error !== undefined) {
      handler.error(this, errno, op, err)
      return
    }
    // no error handler: never lose it. Thrown out of the loop callback, to
    // loop.onexception or out of poll(); in a receive batch, after the batch
    const e = err !== undefined ? err : errno === 0 ? new Error(`udp socket ${op}`) : udp_error(errno, op)
    if (this.#deferring) {
      if (this.#stash === undefined) this.#stash = e
      return
    }
    throw e
  }

  #throw_stash () {
    const e = this.#stash
    if (e === undefined) return
    this.#stash = undefined
    throw e
  }

  #on_event (mask) {
    if (mask & Loop.Errored) {
      // read and clear the pending error, or level-triggered epoll repeats it
      const errno = this.getopt(SOL_SOCKET, SO_ERROR)
      if (errno !== 0) this.#fail(errno < 0 ? -errno : errno, 'socket')
      if (this.fd === -1) return
    }
    if (mask & Loop.Hangup) {
      // close first: #fail throws when there is no error handler
      this.close()
      this.#fail(0, 'hangup')
      return
    }
    if (mask & Loop.Writable && this.#blocked) {
      this.#blocked = false
      this.#update()
      const { handler } = this
      if (handler.drain !== undefined) {
        try {
          handler.drain(this)
        } catch (err) {
          this.#fail(0, 'drain', err)
        }
      }
      if (this.fd === -1) return
    }
    if (mask & Loop.Readable) {
      if (this.batch > 1) this.#read_batch()
      else if (this.gro) this.#read_gro()
      else this.#read()
    }
  }

  #read () {
    const { fd, handler } = this
    const rx = this.#rx
    this.#cur_rx = rx
    this.#cur = 0
    const buf = rx.slots[0]
    const size = rx.slot_size
    const hdr = rx.raw.ptr
    const ctl = rx.ctl_size > 0
    let budget = this.budget
    while (budget-- > 0) {
      if (ctl) rx.reset_ctl(1)
      // MSG_TRUNC: the return value is the datagram's real length, even when
      // the kernel had to truncate it
      let n = recvmsg(fd, hdr, MSG_TRUNC)
      if (n === -1) {
        let errno = lo.errno
        while (errno === EINTR) {
          if (ctl) rx.reset_ctl(1)
          n = recvmsg(fd, hdr, MSG_TRUNC)
          errno = n === -1 ? lo.errno : 0
        }
        if (n === -1) {
          if (errno !== EAGAIN && errno !== EWOULDBLOCK) this.#fail(errno, 'recvmsg')
          return
        }
      }
      this.#cur_len = this.#read_len = this.#read_seg = n
      if (n > size) {
        n = size
        this.#fail(EMSGSIZE, 'recvmsg')
        if (this.fd === -1) return
      }
      try {
        handler.message(this, buf, n, 0)
      } catch (err) {
        this.#fail(0, 'message', err)
      }
      if (this.#blocked || this.#paused || this.fd === -1) return
    }
  }

  // UDP_GRO: one recvmsg may return a train of equal-size datagrams; the
  // UDP_GRO cmsg (level IPPROTO_UDP, type UDP_GRO, int gso_size) gives the
  // size. message is called per datagram, off stepping through the buffer
  #read_gro () {
    const { fd, handler } = this
    const rx = this.#rx
    this.#cur_rx = rx
    this.#cur = 0
    const buf = rx.slots[0]
    const hdr = rx.raw.ptr
    let budget = this.budget
    this.#deferring = true
    try {
      while (budget-- > 0) {
        rx.reset_ctl(1)
        let n = recvmsg(fd, hdr, 0)
        if (n === -1) {
          let errno = lo.errno
          while (errno === EINTR) {
            rx.reset_ctl(1)
            n = recvmsg(fd, hdr, 0)
            errno = n === -1 ? lo.errno : 0
          }
          if (n === -1) {
            if (errno !== EAGAIN && errno !== EWOULDBLOCK) this.#fail(errno, 'recvmsg')
            break
          }
        }
        let seg = n
        const g = n > 0 ? rx.find_cmsg(0, IPPROTO_UDP, UDP_GRO) : -1
        if (g >= 0) seg = rx.ctl_view.getInt32(g, true)
        this.#read_len = n
        this.#read_seg = seg
        for (let off = 0; off < n; off += seg) {
          const len = Math.min(seg, n - off)
          this.#cur_len = len
          try {
            handler.message(this, buf, len, off)
          } catch (err) {
            this.#fail(0, 'message', err)
          }
          if (this.fd === -1) break
        }
        if (this.#blocked || this.#paused || this.fd === -1) break
      }
    } finally {
      this.#deferring = false
    }
    this.#throw_stash()
  }

  #read_batch () {
    const { fd, handler } = this
    const rx = this.#rx
    const cap = rx.n
    const size = rx.slot_size
    const hdrs = rx.raw.ptr
    this.#cur_rx = rx
    this.#deferring = true
    try {
      const ctl = rx.ctl_size > 0
      let calls = this.budget
      while (calls-- > 0) {
        if (ctl) rx.reset_ctl(cap)
        let n = recvmmsg(fd, hdrs, cap, MSG_TRUNC, 0)
        if (n === -1) {
          let errno = lo.errno
          while (errno === EINTR) {
            if (ctl) rx.reset_ctl(cap)
            n = recvmmsg(fd, hdrs, cap, MSG_TRUNC, 0)
            errno = n === -1 ? lo.errno : 0
          }
          if (n === -1) {
            if (errno !== EAGAIN && errno !== EWOULDBLOCK) this.#fail(errno, 'recvmmsg')
            break
          }
        }
        for (let i = 0; i < n; i++) {
          this.#cur = i
          let len = rx.len(i)
          this.#cur_len = this.#read_len = this.#read_seg = len
          if (len > size) {
            len = size
            this.#fail(EMSGSIZE, 'recvmsg')
            if (this.fd === -1) break
          }
          try {
            handler.message(this, rx.slots[i], len, 0)
          } catch (err) {
            this.#fail(0, 'message', err)
          }
          if (this.fd === -1) break
        }
        // fewer than asked: the queue is empty, no need for another call
        if (this.fd === -1 || this.#blocked || this.#paused || n < cap) break
      }
    } finally {
      this.#deferring = false
    }
    this.#throw_stash()
  }
}

UdpSocket.MAX_UDP_SIZE = MAX_UDP_SIZE
// copy(): slice() up to this many bytes, new Uint8Array(view) above (see copy).
// Provisional: the crossover is between 4 KiB and 64 KiB, to be measured
UdpSocket.copy_slice_max = 16384

// Node-shaped, plus address and port: 'bind EADDRINUSE 127.0.0.1:4000'
function fail (syscall, errno, address, port) {
  const err = udp_error(errno, syscall)
  err.message = `${err.message} ${address}:${port}`
  err.address = address
  err.port = port
  return err
}

// options: { handler, loop = lo.loop, address = '127.0.0.1', port = 0,
//   connect: { address, port }, buffer, budget = 1, batch = 1,
//   max_datagram = 65507, gro = false, send_batch = 64, pktinfo = false,
//   context }
// Setup failures throw a Node-shaped Error (code, errno < 0, syscall,
// address, port); after that nothing throws
function udp_socket (options) {
  const {
    handler, loop = lo.loop, address = '127.0.0.1', port = 0, connect,
    buffer, budget = 1, batch = 1, max_datagram = MAX_UDP_SIZE, gro = false,
    send_batch = SEND_BATCH, pktinfo = false, context
  } = options
  if (!handler || typeof handler.message !== 'function') {
    throw new Error('udp_socket: handler.message is required')
  }
  const sock = new UdpSocket(loop, handler, buffer, budget, batch, max_datagram, gro, send_batch, pktinfo)
  sock.context = context
  let rc = sock.bind(address, port)
  if (rc < 0) throw fail('bind', rc, address, port)
  if (connect) {
    rc = sock.connect(connect.address, connect.port)
    if (rc < 0) {
      sock.close()
      throw fail('connect', rc, connect.address, connect.port)
    }
  }
  return sock
}

export { UdpSocket, udp_socket }
