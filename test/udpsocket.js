// lib/udpsocket.js: error paths, backpressure and the lazy per-datagram getters
// usage: lo $PWD/test/udpsocket.js   (Linux; the EAGAIN test needs root and
// /dev/net/tun and is skipped without them; ~3.5 s)
import { udp_socket, UdpSocket } from 'lib/udpsocket.js'
import { Loop } from 'lib/loop.js'
import { errno_name, udp_error, would_block, udp_address, set_address, address_port, address_ip } from 'lib/udp.js'
import { net } from 'lib/net.js'

const { ptr, core, colors, assert } = lo
const { AD, AG, AY } = colors
const { SOL_SOCKET, SO_SNDBUF } = net
const { EAGAIN, EMSGSIZE, ECONNREFUSED, EADDRINUSE, ENOBUFS, EWOULDBLOCK, EBADF, EINTR, EDESTADDRREQ } = core

const results = []
function check (name, ok, detail = '') {
  results.push(ok)
  console.log(`${ok ? `${AG}PASS${AD}` : `${AY}FAIL${AD}`} ${name}${detail ? ` (${detail})` : ''}`)
}

function payload (size, byte = 0x31) {
  return ptr(new Uint8Array(size).fill(byte))
}

const noop_handler = { message () {} }

// a connected socket whose peer port has nothing bound: the first send
// succeeds, the ICMP port unreachable comes back as EPOLLERR + SO_ERROR
// ECONNREFUSED. The socket must stay registered and usable
function test_refused (next) {
  const gone = udp_socket({ handler: noop_handler })
  const port = gone.port
  gone.close()
  const errors = []
  const sock = udp_socket({
    handler: { message () {}, error (s, errno, op) { errors.push(`${op}:${errno}`) } },
    connect: { address: '127.0.0.1', port }
  })
  const msg = payload(64)
  check('refused: first send succeeds', sock.send(msg) === 64)
  check('EMSGSIZE: oversized send returns -EMSGSIZE', sock.send(payload(UdpSocket.MAX_UDP_SIZE + 1)) === -EMSGSIZE)
  setTimeout(() => {
    check('refused: error(ECONNREFUSED, socket)', errors[0] === `socket:${ECONNREFUSED}`, errors.join(' '))
    check('refused: still registered on the loop', !sock.closed && lo.loop.handlers[sock.fd] !== undefined)
    // the pending error was cleared by SO_ERROR, so the next send goes out
    check('refused: send after the error succeeds', sock.send(msg) === 64)
    sock.close()
    next()
  }, 100)
}

// setup failures throw from the factory, with errno
function test_setup_errors (next) {
  const a = udp_socket({ handler: noop_handler })
  let err
  try {
    udp_socket({ handler: noop_handler, port: a.port })
  } catch (e) {
    err = e
  }
  check('setup: bind to a used port throws a Node-shaped EADDRINUSE', err && err.code === 'EADDRINUSE' && err.errno === -EADDRINUSE && err.syscall === 'bind' && err.port === a.port, err && err.message)
  err = undefined
  try {
    udp_socket({ handler: {} })
  } catch (e) {
    err = e
  }
  check('setup: a handler without message throws', err !== undefined)
  a.close()
  next()
}

// a pair sharing one handler; per-socket state in context
function pair (handler, opts = {}) {
  const a = udp_socket({ handler, context: { name: 'a', got: [] } })
  const b = udp_socket({ handler, context: { name: 'b', got: [] }, ...opts })
  assert(a.connect('127.0.0.1', b.port) === 0)
  assert(b.connect('127.0.0.1', a.port) === 0)
  return [a, b]
}

// an exception thrown by message goes to error and the socket keeps receiving
function test_throw (next) {
  const errors = []
  const handler = {
    message (sock) {
      sock.context.got.push(1)
      if (sock.context.got.length === 1) throw new Error('boom')
    },
    error (sock, errno, op, err) { errors.push(`${op}:${err && err.message}`) }
  }
  const [a, b] = pair(handler)
  a.send(payload(8))
  a.send(payload(8))
  setTimeout(() => {
    check('throw: error(0, message, err)', errors[0] === 'message:boom', errors.join(' '))
    check('throw: second datagram still received', b.context.got.length === 2, `received ${b.context.got.length}`)
    a.close()
    b.close()
    next()
  }, 100)
}

// lazy getters: source address and port, truncation, view, text decoding
function test_getters (next) {
  const seen = []
  const errors = []
  const handler = {
    error (sock, errno, op) { errors.push(`${op}:${errno}`) },
    message (sock, u8, len) {
      seen.push({
        len,
        address: sock.remote_address,
        port: sock.remote_port,
        truncated: sock.truncated,
        first: sock.view.getUint8(0),
        utf8: sock.utf8(len),
        latin1: sock.latin1(len),
        copy: sock.copy(len),
        wire: sock.wire_length
      })
    }
  }
  // b receives into a 16-byte buffer, so a 64-byte datagram is truncated
  const [a, b] = pair(handler, { buffer: new Uint8Array(16) })
  // 'héllo' as UTF-8, written as bytes: lo's TextEncoder writes U+00E9 as
  // one Latin-1 byte (PLAN task 138)
  const text = new Uint8Array([0x68, 0xc3, 0xa9, 0x6c, 0x6c, 0x6f])
  a.send(ptr(text))
  a.send(payload(64, 0x41))
  setTimeout(() => {
    const [m1, m2] = seen
    check('getters: remote_address', m1 && m1.address === '127.0.0.1', m1 && m1.address)
    check('getters: remote_port is the sender\'s port', m1 && m1.port === a.port, m1 && `${m1.port} vs ${a.port}`)
    check('getters: utf8(len) decodes', m1 && m1.utf8 === 'héllo', m1 && m1.utf8)
    check('getters: latin1(len) decodes bytes', m1 && m1.latin1.length === 6 && m1.latin1.charCodeAt(1) === 0xc3)
    check('getters: not truncated', m1 && m1.truncated === false)
    check('getters: 64 B into 16 B buffer: truncated, len 16, wire_length 64', m2 && m2.truncated === true && m2.len === 16 && m2.wire === 64, m2 && `len ${m2.len} wire ${m2.wire}`)
    check('getters: truncation reported as error(EMSGSIZE, recvmsg)', errors.length === 1 && errors[0] === `recvmsg:${EMSGSIZE}`, errors.join(' '))
    check('getters: view reads the buffer', m2 && m2.first === 0x41)
    // copy(): the bytes of that datagram, kept after later datagrams overwrote the receive buffer
    check('getters: copy(len) keeps the datagram', m1 && m1.copy.length === 6 && m1.copy[1] === 0xc3 && m1.copy[5] === 0x6f && m1.copy.buffer !== b.buffer.buffer)
    a.close()
    b.close()
    next()
  }, 100)
}

// EAGAIN: loopback orphans skbs on transmit, so the send buffer never fills
// there. Datagrams to an unresolved neighbour wait in the ARP queue still
// charged to the socket, so a small SO_SNDBUF fills. When ARP gives up
// (~3 s) the skbs are freed: EPOLLOUT -> drain, and reads resume
async function test_eagain (next) {
  const { Device } = await import('lib/tuntap.js')
  const tap = new Device()
  try {
    tap.create('udpt0', 'tap', false)
  } catch (err) {
    console.log(`${AY}SKIP${AD} eagain: no tap (${err.message})`)
    return next()
  }
  const rc = tap.setAddress('10.213.0.1', 24)
  if (rc !== 0) {
    check('eagain: tap address', false, `setAddress ${rc}`)
    tap.close()
    return next()
  }
  tap.up()
  const errors = []
  let drained = 0
  const sock = udp_socket({
    handler: {
      message () {},
      drain () { drained++ },
      error (s, errno, op) { errors.push(`${op}:${errno}`) }
    },
    address: '10.213.0.1',
    connect: { address: '10.213.0.2', port: 9 }
  })
  assert(sock.setopt(SOL_SOCKET, SO_SNDBUF, 4096) === 0)
  const sndbuf = sock.getopt(SOL_SOCKET, SO_SNDBUF)
  const msg = payload(2048)
  let sent = 0
  let rc2 = 0
  while (sent < 1000) {
    rc2 = sock.send(msg)
    if (rc2 < 0) break
    sent++
  }
  check('eagain: send returns -EAGAIN once the buffer is full', rc2 === -EAGAIN, `SO_SNDBUF ${sndbuf}, sent ${sent}, rc ${rc2}`)
  check('eagain: socket is blocked', sock.blocked)
  check('eagain: epoll interest is EPOLLOUT only (reads paused)', sock.interest === Loop.Writable)
  const started = Date.now()
  const timer = setInterval(() => {
    if (drained === 0 && Date.now() - started < 8000) return
    clearInterval(timer)
    check('eagain: drain called', drained === 1, `after ~${Date.now() - started} ms`)
    check('eagain: no longer blocked, reads resumed', !sock.blocked && sock.interest === Loop.Readable)
    check('eagain: send works again', sock.send(msg) === 2048)
    // ARP failure is ICMP host unreachable, a soft error: without IP_RECVERR
    // the kernel doesn't set sk_err for it (__udp4_lib_err), so no error
    check('eagain: no error for the soft host-unreachable', errors.length === 0, errors.join(' ') || 'none')
    sock.close()
    tap.close()
    next()
  }, 100)
}

// copy(): both paths (slice() up to UdpSocket.copy_slice_max, set to 64 here,
// new Uint8Array(view) above), contents kept after the receive buffer is
// reused, each copy with its own ArrayBuffer
function test_copy (next) {
  const saved = UdpSocket.copy_slice_max
  UdpSocket.copy_slice_max = 64
  const copies = []
  const [a, b] = pair({ message (sock, u8, len) { copies.push(sock.copy(len)) } })
  const sizes = [1, 64, 65, 1000]
  for (const [i, size] of sizes.entries()) a.send(payload(size, 0x41 + i))
  setTimeout(() => {
    UdpSocket.copy_slice_max = saved
    const ok = sizes.every((size, i) => {
      const c = copies[i]
      return c && c.length === size && c[0] === 0x41 + i && c[size - 1] === 0x41 + i
    })
    check('copy: 1, 64 (slice) and 65, 1000 (view) bytes kept intact', ok, copies.map(c => `${c.length}:${c[0]}`).join(' '))
    check('copy: every copy has its own ArrayBuffer of its size', copies.length === 4 && copies.every((c, i) => c.buffer !== b.buffer.buffer && c.buffer.byteLength === sizes[i]))
    a.close()
    b.close()
    next()
  }, 100)
}

// batch mode: recvmmsg into the shared slab. b receives 20 distinct
// datagrams (more than one batch of 8), keeps copies, and returns all 20 at
// once with add() + flush() (sendmmsg); both sides see them in order, intact
function test_batch (next) {
  const at_b = []
  const at_a = []
  const errors = []
  let flushed = -1
  const handler = {
    message (sock, u8, len) {
      if (sock.context.echo) {
        const copy = sock.copy(len)
        at_b.push({ byte: u8[0], len, port: sock.remote_port, copy })
        if (sock.add(copy) < 0) errors.push('add')
        if (at_b.length === count) flushed = sock.flush()
      } else {
        at_a.push({ byte: u8[0], len })
      }
    },
    error (sock, errno, op, err) { errors.push(`${op}:${errno}${err ? `:${err.message}` : ''}`) }
  }
  const count = 20
  const a = udp_socket({ handler, batch: 8, context: { echo: false } })
  const b = udp_socket({ handler, batch: 8, context: { echo: true } })
  assert(a.connect('127.0.0.1', b.port) === 0)
  assert(b.connect('127.0.0.1', a.port) === 0)
  for (let i = 0; i < count; i++) a.send(payload(100 + i, i + 1))
  setTimeout(() => {
    const in_order = at_b.length === count && at_b.every((m, i) => m.byte === i + 1 && m.len === 100 + i && m.copy[m.len - 1] === i + 1)
    check('batch: 20 datagrams received in order, intact', in_order, `got ${at_b.length}`)
    check('batch: remote_port per slot', at_b.length > 0 && at_b.every(m => m.port === a.port))
    check('batch: add() x 20 + flush() sent 20, queue empty', flushed === count && b.queued === 0, `flushed ${flushed} queued ${b.queued}`)
    const echoed = at_a.length === count && at_a.every((m, i) => m.byte === i + 1 && m.len === 100 + i)
    check('batch: the 20 arrive back in order', echoed, `got ${at_a.length}`)
    check('batch: shared slab (same buffer for a and b)', a.buffer === b.buffer)
    check('batch: no errors', errors.length === 0, errors.join(' '))
    a.close()
    b.close()
    next()
  }, 200)
}

// add()/flush() bookkeeping: counts, a full queue, discard, a closed socket
function test_add_flush (next) {
  const a = udp_socket({ handler: noop_handler, send_batch: 4 })
  const b = udp_socket({ handler: noop_handler })
  assert(a.connect('127.0.0.1', b.port) === 0)
  const p = payload(10)
  const counts = [a.add(p), a.add(p), a.add(p), a.add(p)]
  check('add: returns the queued count, -ENOBUFS when full', counts.join() === '1,2,3,4' && a.add(p) === -ENOBUFS, counts.join())
  check('flush: returns how many went out, queue empty', a.flush() === 4 && a.queued === 0)
  check('flush: an empty queue sends 0', a.flush() === 0)
  a.add(p)
  a.discard()
  check('discard: empties the queue', a.queued === 0)
  a.close()
  check('add: on a closed socket -EBADF', a.add(p) === -EBADF)
  b.close()
  next()
}

// UDP GSO + GRO: one send_segments() of 8 x 100 bytes. A gro socket gets
// them coalesced and message is called 8 times, off stepping by 100; a plain
// socket gets 8 separate datagrams (the kernel splits)
function test_gso_gro (next) {
  const seen_gro = []
  const seen_plain = []
  const errors = []
  const err = (sock, errno, op) => errors.push(`${op}:${errno}`)
  const g = udp_socket({ handler: { message (sock, u8, len, off) { seen_gro.push({ len, off, first: u8[off], last: u8[off + len - 1], wire: sock.wire_length }) }, error: err }, gro: true })
  const p = udp_socket({ handler: { message (sock, u8, len, off) { seen_plain.push({ len, off, first: u8[off] }) }, error: err } })
  const s1 = udp_socket({ handler: noop_handler })
  const s2 = udp_socket({ handler: noop_handler })
  assert(s1.connect('127.0.0.1', g.port) === 0)
  assert(s2.connect('127.0.0.1', p.port) === 0)
  const train = ptr(new Uint8Array(800))
  for (let i = 0; i < 8; i++) train.fill(i + 1, i * 100, (i + 1) * 100)
  const r1 = s1.send_segments(train, 800, 100)
  const r2 = s2.send_segments(train, 800, 100)
  setTimeout(() => {
    check('gso: send_segments returns the bytes sent', r1 === 800 && r2 === 800, `${r1} ${r2}`)
    const gro_ok = seen_gro.length === 8 && seen_gro.every((m, i) => m.len === 100 && m.off === i * 100 && m.first === i + 1 && m.last === i + 1)
    check('gro: 8 segments, off stepping by 100, contents intact', gro_ok, seen_gro.map(m => `${m.off}:${m.first}`).join(' '))
    const plain_ok = seen_plain.length === 8 && seen_plain.every((m, i) => m.len === 100 && m.off === 0 && m.first === i + 1)
    check('gso to a plain socket: 8 separate datagrams', plain_ok, `got ${seen_plain.length}`)
    check('gso/gro: no errors', errors.length === 0, errors.join(' '))
    for (const s of [g, p, s1, s2]) s.close()
    next()
  }, 100)
}

// batch mode truncation: max_datagram 100 (slots round up to 128, a cache line
// multiple), a 200-byte datagram arrives as 128
// bytes with error(EMSGSIZE, 'recvmsg') first; the next one is fine
function test_batch_truncate (next) {
  const seen = []
  const errors = []
  const handler = {
    message (sock, u8, len) { seen.push({ len, wire: sock.wire_length, truncated: sock.truncated }) },
    error (sock, errno, op) { errors.push(`${op}:${errno}`) }
  }
  const a = udp_socket({ handler: noop_handler })
  const b = udp_socket({ handler, batch: 4, max_datagram: 100 })
  assert(a.connect('127.0.0.1', b.port) === 0)
  a.send(payload(200))
  a.send(payload(8))
  setTimeout(() => {
    const [m1, m2] = seen
    check('batch truncate: len 128 (slot), truncated, wire_length 200', m1 && m1.len === 128 && m1.truncated && m1.wire === 200, m1 && JSON.stringify(m1))
    check('batch truncate: error(EMSGSIZE, recvmsg) once', errors.length === 1 && errors[0] === `recvmsg:${EMSGSIZE}`, errors.join(' '))
    check('batch truncate: the next datagram is whole', m2 && m2.len === 8 && !m2.truncated)
    b.max_datagram = 300
    check('batch truncate: max_datagram can be raised', b.max_datagram === 300 && b.buffer.length === 320 * 4)
    a.close()
    b.close()
    next()
  }, 100)
}

// batch mode with no error handler: an exception in message is thrown after
// the batch (to loop.onexception), so the rest of the batch is still delivered
function test_batch_no_handler (next) {
  const caught = []
  lo.loop.onexception = err => caught.push(err)
  let got = 0
  const a = udp_socket({ handler: noop_handler })
  const b = udp_socket({ handler: { message () { if (got++ === 0) throw new Error('batch boom') } }, batch: 4 })
  assert(a.connect('127.0.0.1', b.port) === 0)
  for (let i = 0; i < 3; i++) a.send(payload(8))
  setTimeout(() => {
    lo.loop.onexception = undefined
    check('batch no handler: all 3 delivered', got === 3, `got ${got}`)
    check('batch no handler: the exception reached onexception once', caught.length === 1 && caught[0].message === 'batch boom', caught.map(e => e.message).join(' '))
    a.close()
    b.close()
    next()
  }, 100)
}

// unconnected sockets: addresses are reusable 16-byte sockaddr_in buffers
function test_addresses (next) {
  const dst = udp_address('10.1.2.3', 4567)
  check('address: udp_address is the 16-byte sockaddr_in', dst.length === 16 && address_ip(dst) === '10.1.2.3' && address_port(dst) === 4567)
  const same = set_address(dst, '127.0.0.1', 9)
  check('address: set_address rewrites it in place', same === dst && address_ip(dst) === '127.0.0.1' && address_port(dst) === 9)
  next()
}

// an unconnected server answers two unconnected clients with reply(): each
// client gets its own datagram back; send() without a peer is EDESTADDRREQ.
// Then the same with a batch-4 server (reply per slot)
function test_unconnected (next) {
  const got = new Map()
  const seen_ports = []
  const errors = []
  const err = (sock, errno, op) => errors.push(`${op}:${errno}`)
  const client = { message (sock, u8, len) { got.set(sock.port, { len, byte: u8[0] }) }, error: err }
  const server = {
    message (sock, u8, len) {
      seen_ports.push(sock.remote_port)
      if (sock.reply(u8, len) !== len) errors.push('reply')
    },
    error: err
  }
  const s1 = udp_socket({ handler: server })
  const s4 = udp_socket({ handler: server, batch: 4 })
  const c1 = udp_socket({ handler: client })
  const c2 = udp_socket({ handler: client })
  const to1 = udp_address('127.0.0.1', s1.port)
  const to4 = udp_address('127.0.0.1', s4.port)
  const r1 = c1.send_to(payload(10, 1), 10, to1)
  const r2 = c2.send_to(payload(20, 2), 20, to1)
  check('unconnected: send() without a peer is -EDESTADDRREQ', c1.send(payload(5)) === -EDESTADDRREQ)
  setTimeout(() => {
    check('unconnected: send_to returns the bytes sent', r1 === 10 && r2 === 20)
    check('unconnected: the server saw both client ports', seen_ports.includes(c1.port) && seen_ports.includes(c2.port), seen_ports.join(' '))
    const g1 = got.get(c1.port)
    const g2 = got.get(c2.port)
    check('unconnected: reply() reaches each client with its own datagram', g1 && g1.len === 10 && g1.byte === 1 && g2 && g2.len === 20 && g2.byte === 2)
    got.clear()
    seen_ports.length = 0
    for (let i = 0; i < 3; i++) c1.send_to(payload(30 + i, 10 + i), 30 + i, to4)
    c2.send_to(payload(40, 20), 40, to4)
    setTimeout(() => {
      const g1b = got.get(c1.port)
      const g2b = got.get(c2.port)
      check('unconnected batch: reply() per slot goes to the right source', seen_ports.filter(p => p === c1.port).length === 3 && seen_ports.includes(c2.port) && g2b && g2b.len === 40 && g2b.byte === 20 && g1b !== undefined, seen_ports.join(' '))
      check('unconnected: no errors', errors.length === 0, errors.join(' '))
      for (const s of [s1, s4, c1, c2]) s.close()
      next()
    }, 100)
  }, 100)
}

// add() with per-datagram destinations, one flush; remote_into() keeps a
// source for a send after the callback; send_segments() to an address
function test_unconnected_batch (next) {
  const at = new Map()
  const record = { message (sock, u8, len, off) { const l = at.get(sock.port) || []; l.push({ len, byte: u8[off] }); at.set(sock.port, l) } }
  const a = udp_socket({ handler: record })
  const b = udp_socket({ handler: record })
  const g = udp_socket({ handler: record, gro: true })
  const saved = udp_address()
  let remembered = false
  const keeper = udp_socket({ handler: { message (sock) { sock.remote_into(saved); remembered = true } } })
  const sender = udp_socket({ handler: record })
  const to_a = udp_address('127.0.0.1', a.port)
  const to_b = udp_address('127.0.0.1', b.port)
  sender.add(payload(11, 1), 11, to_a)
  sender.add(payload(12, 2), 12, to_b)
  sender.add(payload(13, 3), 13, to_a)
  const flushed = sender.flush()
  const train = ptr(new Uint8Array(300))
  for (let i = 0; i < 3; i++) train.fill(i + 7, i * 100, (i + 1) * 100)
  const gso = sender.send_segments(train, 300, 100, udp_address('127.0.0.1', g.port))
  sender.send_to(payload(1), 1, udp_address('127.0.0.1', keeper.port))
  setTimeout(() => {
    // the keeper saved the sender's address in its callback: send to it now
    const later = remembered ? keeper.send_to(payload(14, 4), 14, saved) : -1
    setTimeout(() => {
      const la = at.get(a.port) || []
      const lb = at.get(b.port) || []
      const lg = at.get(g.port) || []
      const ls = at.get(sender.port) || []
      check('add+flush to two destinations: 3 sent, a got 2, b got 1', flushed === 3 && la.length === 2 && la[0].byte === 1 && la[1].byte === 3 && lb.length === 1 && lb[0].len === 12, `flushed ${flushed} a ${la.length} b ${lb.length}`)
      check('send_segments to an address: a GRO socket gets the 3-datagram train', gso === 300 && lg.length === 3 && lg.every((m, i) => m.len === 100 && m.byte === i + 7), `gso ${gso} got ${lg.length}`)
      check('remote_into: a saved source reached later with send_to', remembered && later === 14 && ls.some(m => m.len === 14 && m.byte === 4), `later ${later}`)
      for (const s of [a, b, g, keeper, sender]) s.close()
      next()
    }, 100)
  }, 100)
}

// IP_PKTINFO: servers bound to 0.0.0.0 receive on 127.0.0.1 and 127.0.0.2
// (loopback answers all of 127/8). With pktinfo, local_address says which
// address the client used and reply() comes from it; without pktinfo the
// kernel picks the source by routing (127.0.0.1 for a 127.0.0.1 client), so a
// request to .2 is answered from .1: the anycast problem. Also batch and gro
function test_pktinfo (next) {
  const errors = []
  const err = (sock, errno, op) => errors.push(`${op}:${errno}`)
  const seen = []
  const echo = {
    message (sock, u8, len, off) {
      seen.push({ port: sock.port, local: sock.local_address, ifindex: sock.interface_index, off })
      if (sock.reply(u8.subarray(off, off + len), len) !== len) errors.push('reply')
    },
    error: err
  }
  const replies = []
  const client = { message (sock, u8, len) { replies.push({ from: sock.remote_address, port: sock.remote_port, len }) }, error: err }
  const sp = udp_socket({ handler: echo, address: '0.0.0.0', pktinfo: true })
  const sn = udp_socket({ handler: echo, address: '0.0.0.0' })
  const sb = udp_socket({ handler: echo, address: '0.0.0.0', pktinfo: true, batch: 4 })
  const c = udp_socket({ handler: client })
  c.send_to(payload(10), 10, udp_address('127.0.0.2', sp.port))
  c.send_to(payload(11), 11, udp_address('127.0.0.1', sp.port))
  c.send_to(payload(12), 12, udp_address('127.0.0.2', sn.port))
  c.send_to(payload(13), 13, udp_address('127.0.0.2', sb.port))
  c.send_to(payload(14), 14, udp_address('127.0.0.1', sb.port))
  c.send_to(payload(15), 15, udp_address('127.0.0.2', sb.port))
  setTimeout(() => {
    const at = port => seen.filter(m => m.port === port)
    const from = len => replies.find(r => r.len === len)
    const p = at(sp.port)
    check('pktinfo: local_address is the address the client sent to', p.length === 2 && p.some(m => m.local === '127.0.0.2') && p.some(m => m.local === '127.0.0.1'), p.map(m => m.local).join(' '))
    check('pktinfo: interface_index set (lo)', p.length > 0 && p.every(m => m.ifindex > 0), p.map(m => m.ifindex).join(' '))
    check('pktinfo: reply() leaves from that address', from(10) && from(10).from === '127.0.0.2' && from(11) && from(11).from === '127.0.0.1', `${from(10) && from(10).from} ${from(11) && from(11).from}`)
    check('no pktinfo: local_address empty', at(sn.port).every(m => m.local === ''))
    check('no pktinfo: a request to .2 is answered from .1 (the kernel picks)', from(12) && from(12).from === '127.0.0.1', from(12) && from(12).from)
    const b = at(sb.port)
    check('pktinfo batch: per-slot local_address, replies from it', b.length === 3 && from(13) && from(13).from === '127.0.0.2' && from(14) && from(14).from === '127.0.0.1' && from(15) && from(15).from === '127.0.0.2', b.map(m => m.local).join(' '))
    // gro + pktinfo: a GSO train to .2, each segment knows its local address
    seen.length = 0
    replies.length = 0
    const g = udp_socket({ handler: echo, address: '0.0.0.0', pktinfo: true, gro: true })
    const train = ptr(new Uint8Array(300).fill(0x41))
    const sent = c.send_segments(train, 300, 100, udp_address('127.0.0.2', g.port))
    setTimeout(() => {
      const gs = at(g.port)
      check('pktinfo + gro: 3 segments, all local 127.0.0.2, replies from .2', sent === 300 && gs.length === 3 && gs.every(m => m.local === '127.0.0.2') && replies.length === 3 && replies.every(r => r.from === '127.0.0.2'), `${gs.map(m => `${m.off}:${m.local}`).join(' ')} replies ${replies.map(r => r.from).join(' ')}`)
      check('pktinfo: no errors', errors.length === 0, errors.join(' '))
      for (const s of [sp, sn, sb, c, g]) s.close()
      next()
    }, 100)
  }, 100)
}

// lib/udp.js errno helpers, and send on a closed socket
function test_errno_helpers (next) {
  check('errno: errno_name', errno_name(ECONNREFUSED) === 'ECONNREFUSED' && errno_name(-EMSGSIZE) === 'EMSGSIZE' && errno_name(99999) === 'UNKNOWN')
  check('errno: EAGAIN wins over EWOULDBLOCK when equal', EAGAIN !== EWOULDBLOCK || errno_name(EWOULDBLOCK) === 'EAGAIN')
  const err = udp_error(ECONNREFUSED, 'recvmsg')
  check('errno: udp_error is Node-shaped', err instanceof Error && err.code === 'ECONNREFUSED' && err.errno === -ECONNREFUSED && err.syscall === 'recvmsg' && err.message === 'recvmsg ECONNREFUSED', err.message)
  // ENOBUFS can't be produced on demand here: send() blocks on exactly the
  // errnos would_block() accepts, so this covers the classification
  check('errno: would_block: EAGAIN, EWOULDBLOCK, ENOBUFS', would_block(EAGAIN) && would_block(-EWOULDBLOCK) && would_block(ENOBUFS))
  check('errno: would_block: not EMSGSIZE, EINTR', !would_block(EMSGSIZE) && !would_block(EINTR))
  const sock = udp_socket({ handler: noop_handler })
  sock.close()
  check('closed: send returns -EBADF', sock.send(payload(8)) === -EBADF)
  next()
}

// no error handler: errors are thrown out of the event callback, so they
// reach loop.onexception (or leave poll() without one, like Node's unhandled
// 'error' event)
function test_no_handler (next) {
  const caught = []
  lo.loop.onexception = (err, fd) => caught.push(err)
  const gone = udp_socket({ handler: noop_handler })
  const port = gone.port
  gone.close()
  const sock = udp_socket({ handler: noop_handler, connect: { address: '127.0.0.1', port } })
  sock.send(payload(8))
  // and an exception thrown by message, with no error handler
  const [a, b] = pair({ message () { throw new Error('unhandled boom') } })
  a.send(payload(8))
  setTimeout(() => {
    lo.loop.onexception = undefined
    const refused = caught.find(e => e.code === 'ECONNREFUSED')
    check('no handler: ECONNREFUSED thrown to onexception, Node-shaped', refused !== undefined && refused.syscall === 'socket' && refused.errno === -ECONNREFUSED, caught.map(e => e.message).join(' | '))
    check('no handler: socket still registered', !sock.closed && lo.loop.handlers[sock.fd] !== undefined)
    check('no handler: message exception rethrown as is', caught.some(e => e.message === 'unhandled boom'))
    sock.close()
    a.close()
    b.close()
    next()
  }, 100)
}

const tests = [test_refused, test_setup_errors, test_throw, test_getters, test_copy, test_batch, test_add_flush, test_gso_gro, test_addresses, test_unconnected, test_unconnected_batch, test_pktinfo, test_batch_truncate, test_batch_no_handler, test_errno_helpers, test_no_handler, test_eagain]
function next () {
  const test = tests.shift()
  if (test) return test(next)
  const failed = results.filter(ok => !ok).length
  console.log(`${results.length - failed}/${results.length} passed`)
  if (failed) lo.exit(1)
}
next()
