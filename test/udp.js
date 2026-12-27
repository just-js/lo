// lib/udp.js and lib/net.js sanity test, for Linux and macOS: the platform's
// struct sockaddr_in layout, non-blocking sockets on the event loop, connected
// sockets, a round trip through the loop and msghdr.msg_flags (MSG_TRUNC).
// usage: lo $PWD/test/udp.js   (part of make check; ~0.1 s)
import { Node, MsgHdr } from 'lib/udp.js'
import { net } from 'lib/net.js'

const { ptr, core, loop, colors } = lo
const { AD, AG, AY } = colors
const { os, fcntl, F_GETFL, O_NONBLOCK, EAGAIN, EWOULDBLOCK } = core
const { AF_INET, MSG_TRUNC } = net

const results = []
function check (name, ok, detail = '') {
  results.push(ok)
  console.log(`${ok ? `${AG}PASS${AD}` : `${AY}FAIL${AD}`} ${name}${detail && !ok ? ` (${detail})` : ''}`)
}

function err () {
  return `errno ${lo.errno}`
}

function bytes (u8, n = u8.length) {
  return Array.from(u8.subarray(0, n)).join(',')
}

// sockaddr_in: family (BSD: sin_len, sin_family), port and address in
// network order
const sa = net.types.sockaddr_in('127.0.0.1', 4000)
const family = os === 'mac' ? [16, AF_INET] : [AF_INET, 0]
check(`sockaddr_in: ${os} layout`, bytes(sa, 8) === [...family, 0x0f, 0xa0, 127, 0, 0, 1].join(','), bytes(sa, 8))

check(`msghdr: ${os} size`, new MsgHdr().size === (os === 'mac' ? 48 : 56))

// net.constants carry the platform's values: setsockopt with SOL_SOCKET and
// SO_REUSEPORT fails if they are another platform's numbers
const { constants } = net
check(`net.constants: ${os} SOL_SOCKET, SO_REUSEPORT, O_NONBLOCK`, constants.SOL_SOCKET === net.SOL_SOCKET && constants.SO_REUSEPORT === net.SO_REUSEPORT && constants.O_NONBLOCK === O_NONBLOCK && constants.EAGAIN === EAGAIN)
const opt_fd = net.socket(AF_INET, constants.SOCK_DGRAM, 0)
const reuse = ptr(new Uint32Array([1]))
check('net.constants: setsockopt(SOL_SOCKET, SO_REUSEPORT)', net.setsockopt(opt_fd, constants.SOL_SOCKET, constants.SO_REUSEPORT, reuse.ptr, 4) === 0, err())
net.close(opt_fd)

const received = { ping: [], pong: [] }
const recv_buf = ptr(new Uint8Array(Node.MAX_UDP_SIZE))
const small_buf = ptr(new Uint8Array(4))
let truncate = false

// port 0: the kernel picks one, read back through getsockname
function peer (name) {
  const node = new Node(loop)
  node.bind('127.0.0.1', () => on_readable(node, name), 0, () => check(`${name}: no loop error`, false))
  return node
}

const ping = peer('ping')
const pong = peer('pong')

check('bind: socket is non-blocking', (fcntl(ping.fd, F_GETFL, 0) & O_NONBLOCK) !== 0)
check('bind: port read back with getsockname', ping.port > 0 && pong.port > 0 && ping.port !== pong.port, `${ping.port} ${pong.port}`)

const rc = ping.recv(recv_buf)
const errno = lo.errno
check('recv on an empty socket: -1 EAGAIN, does not block', rc === -1 && (errno === EAGAIN || errno === EWOULDBLOCK), `rc ${rc} errno ${errno}`)

check('connect pong -> ping', pong.connect(ping.address, ping.port) === 0, err())
check('connect ping -> pong', ping.connect(pong.address, pong.port) === 0, err())

const message = new TextEncoder().encode('hello udp')
check('send on a connected socket', ping.send(message) === message.length, err())

// pong echoes the first message back, ping then sends an 8-byte message that
// pong reads into a 4-byte buffer: recvmsg returns 4 and sets MSG_TRUNC
function on_readable (node, name) {
  const buf = truncate && name === 'pong' ? small_buf : recv_buf
  const n = node.recv(buf)
  if (n < 0) return
  received[name].push(n)
  if (name === 'pong' && !truncate) {
    node.send(recv_buf, n)
    return
  }
  if (name === 'ping') {
    check('round trip: echo received', n === message.length && new TextDecoder().decode(recv_buf.subarray(0, n)) === 'hello udp', `${n}`)
    truncate = true
    node.send(ptr(new Uint8Array(8).fill(0x31)))
    return
  }
  check('truncated recv: returns the buffer size', n === 4, `${n}`)
  check('truncated recv: msg_flags has MSG_TRUNC', (node.msghdr.flags & MSG_TRUNC) !== 0, `flags ${node.msghdr.flags}`)
  finish()
}

const timeout = setTimeout(() => {
  check('round trip finished within 2 s', false, `ping ${received.ping} pong ${received.pong}`)
  finish()
}, 2000)

function finish () {
  clearTimeout(timeout)
  ping.close()
  pong.close()
  const failed = results.filter(ok => !ok).length
  console.log(`udp ${os}: ${results.length - failed}/${results.length} passed`)
  if (failed) lo.exit(1)
}
