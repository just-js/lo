const { net } = lo.load('net')

const { utf8EncodeIntoAtOffset, addr, assert, ptr, core } = lo

// BSD socket addresses (macOS) start with a u8 length, then a u8 family;
// Linux has a u16 family at offset 0
const bsd_sockaddr = core.os === 'mac'

// the platform's own values, from the net and core bindings (lib/net/api.js,
// lib/core/api.js). Linux-only ones (SOCK_NONBLOCK, SOCK_CLOEXEC, PF_PACKET,
// ETH_P_*, SIOCGIFHWADDR, SIOCGIFINDEX, IFF_TUN/TAP/NO_PI/UP, TUNSET*) are
// undefined elsewhere
const {
  AF_INET, AF_UNIX, SOCK_STREAM, SOCK_NONBLOCK, SOCK_CLOEXEC, EINPROGRESS,
  SOL_SOCKET, SO_REUSEPORT, SOMAXCONN, MSG_NOSIGNAL, PF_PACKET,
  SOCK_DGRAM, // for IP frames
  SOCK_RAW, // for Ethernet frames
  ETH_P_ALL, ETH_P_ARP, SIOCGIFHWADDR, SIOCGIFINDEX, SIOCGIFADDR, SIOCSIFADDR,
  IPPROTO_RAW, IFF_TUN, IFF_TAP, IFF_NO_PI, IFF_UP, SIOCSIFFLAGS,
  SIOCSIFNETMASK, TUNSETIFF, TUNSETPERSIST
} = net
const { O_NONBLOCK, O_CLOEXEC, EAGAIN } = core
const IFF_DOWN = 0
const SOCKADDR_LEN = 16
// sizeof(struct sockaddr_un): sun_path is 104 bytes on macOS, 108 on Linux
const MAX_UNIX_PATH = bsd_sockaddr ? 104 : 108
const SOCKADDR_LEN_UNIX = MAX_UNIX_PATH + 2

net.constants = {
  AF_INET, SOCK_STREAM, SOCK_NONBLOCK, O_NONBLOCK, SOL_SOCKET, SO_REUSEPORT,
  SOCKADDR_LEN, SOCKADDR_LEN_UNIX, SOMAXCONN, O_CLOEXEC, SOCK_CLOEXEC, MSG_NOSIGNAL, PF_PACKET,
  SOCK_DGRAM, SOCK_RAW, ETH_P_ALL, ETH_P_ARP, SIOCGIFADDR, SIOCGIFHWADDR, 
  SIOCGIFINDEX, IPPROTO_RAW, IFF_TUN, IFF_TAP, IFF_NO_PI, IFF_UP, IFF_DOWN,
  SIOCSIFFLAGS, SIOCSIFADDR, SIOCSIFNETMASK, TUNSETIFF, TUNSETPERSIST, EAGAIN,
  EINPROGRESS
}

function inet_aton(ip){
  const [b0, b1, b2, b3] = ip.split('.').map(v => (parseInt(v, 10) & 0xff))
  return (b0 << 24) + (b1 << 16) + (b2 << 8) + b3
}

function sockaddr_in (ip, port) {
  const buf = new ArrayBuffer(16)
  const dv = new DataView(buf)
  set_family(dv, AF_INET, 16)
  dv.setUint16(2, port & 0xffff)
  dv.setUint32(4, inet_aton(ip))
  return ptr(new Uint8Array(buf))
}

function get_sockname (fd, sockaddr) {
  u32[0] = 16
  assert(net.getsockname(fd, sockaddr, u32.ptr) === 0)
  return addr(u32)
}

function sockaddr_un (path) {
  const u8 = ptr(new Uint8Array(MAX_UNIX_PATH + 2))
  const dv = new DataView(u8.buffer)
  set_family(dv, AF_UNIX, SOCKADDR_LEN_UNIX)
  utf8EncodeIntoAtOffset(path, u8.ptr, 2)
  return u8
}

// sa_family (and sa_len on macOS) at the start of a struct sockaddr_*
function set_family (dv, family, len) {
  if (bsd_sockaddr) {
    dv.setUint8(0, len)
    dv.setUint8(1, family)
  } else {
    dv.setUint16(0, family, true)
  }
}

net.pipe = (pipes, flags = O_CLOEXEC) => {
  const fds = ptr(new Uint32Array(2))
  const rc = net.pipe2(fds.ptr, flags)
  if (rc === 0) {
    pipes[0] = fds[0]
    pipes[1] = fds[1]
  }
  return rc
}

net.inet_aton = inet_aton

const u32 = ptr(new Uint32Array(2))
const on = ptr(new Uint32Array([1]))
const off = ptr(new Uint32Array([0]))

net.on = on
net.off = off

net.get_sockname = get_sockname

net.types = {
  sockaddr_in,
  sockaddr_un,
  inet_aton
}

export { net }
