const { assert, core, ptr } = lo
const { os } = core

let Loop

// todo: have a Loop class that the specific loops extend. this works better with types

if (os === 'mac') {

const { kevents } = lo.load('kevents')
const { close, EAGAIN } = core
const { 
  kqueue, kevent64,
  EVFILT_READ, EV_ADD, EV_ENABLE, EV_ERROR, EV_DELETE, EVFILT_WRITE,
  struct_timespec_size, struct_kevent64_s_size,
  KEVENT_FLAG_IMMEDIATE
} = kevents

const empty_timespec = ptr(new Uint8Array(struct_timespec_size))
const timespec = new Uint32Array(empty_timespec.buffer)

function event (ident, filter, flags = 0, fflags = 0, data_ptr = 0, udata_ptr = 0, ext) {
  const event = ptr(new Uint32Array(struct_kevent64_s_size))
  const view = new DataView(event.buffer)
  view.setUint32(0, ident, true)
  //view.setBigUint64(0, BigInt(ident), true)
  if (filter !== 0) view.setInt16(8, filter, true)
  if (flags !== 0) view.setUint16(10, flags, true)
  if (fflags !== 0) view.setUint32(12, flags, true)
  if (data_ptr) {
    view.setBigInt64(16, BigInt(data_ptr), true)
  }
  if (udata_ptr) {
    view.setBigUint64(24, BigInt(udata_ptr), true)
  }
  if (ext) {
    view.setBigUint64(32, BigInt(ext[0]), true)
    view.setBigUint64(40, BigInt(ext[1]), true)
  }
  return event
}

const noop = () => {}

class Event {
  #dv

  constructor (buf, off) {
    this.#dv = new DataView(buf.buffer, off, struct_kevent64_s_size)
  }

  get fd () {
    return this.#dv.getUint32(0, true)
  }

  // struct kevent64_s: ident u64 @0, filter i16 @8, flags u16 @10,
  // fflags u32 @12, data i64 @16, udata u64 @24, ext[2] u64 @32
  get flags () {
    return this.#dv.getUint16(10, true)
  }

  // low 32 bits of data: bytes available, or the errno with EV_ERROR
  get mask () {
    return this.#dv.getUint32(16, true)
  }
}

function wrapEvents (nevents) {
  const buf = ptr(new Uint8Array(struct_kevent64_s_size * nevents))
  const events = []
  let off = 0
  for (let i = 0; i < nevents; i++) {
    events.push(new Event(buf, off))
    off += struct_kevent64_s_size
  }
  events.ptr = buf.ptr
  return events
}

class MacLoop {
  #size = 0
  
  constructor (nevents = 4096, flags = 0) {
    this.maxEvents = nevents
    this.events = wrapEvents(nevents)
    this.fd = assert(kqueue())
    this.callbacks = {}
    this.errors = {}
    this.immediates = []
    // optional hook: onexception(err, fd) for an exception thrown by a
    // callback (fd -1 for an immediate). Unset: poll() rethrows it (immediates'
    // exceptions are swallowed), as before. Set: it is called and the batch
    // continues; an exception thrown by the hook itself leaves poll()
    this.onexception = undefined
  }

  get size () {
    return this.#size
  } 

  setImmediate (fn) {
    this.immediates.push(fn)
  }

  add (fd, callback, flags = EVFILT_READ, onerror = noop, options = 0) {
    if (options & MacLoop.Events) throw new Error('Loop.Events is not implemented on mac')
    const set = event(fd, flags, EV_ADD | EV_ENABLE)
    const rc = kevent64(this.fd, set.ptr, 1, 0, 0, 0, 0)
    if (rc !== 0) return rc
    this.callbacks[fd] = callback
    if (onerror) this.errors[fd] = onerror
    this.#size++
    return rc
  }

  add_data (fd, callback, flags = EVFILT_READ, data, onerror = noop) {
    const set = event(fd, flags, EV_ADD | EV_ENABLE, 0, data.ptr || data)
    const rc = kevent64(this.fd, set.ptr, 1, 0, 0, 0, 0)
    if (rc !== 0) return rc
    this.callbacks[fd] = callback
    if (onerror) this.errors[fd] = onerror
    this.#size++
    return rc
  }

  modify (fd, callback = this.callbacks[fd], flags = EVFILT_READ, onerror = noop, options = 0) {
    return this.add(fd, callback, flags, onerror, options)
  }

  remove (fd, flags = EVFILT_READ) {
    if (!this.callbacks[fd]) return 0
    delete this.callbacks[fd]
    delete this.errors[fd]
    this.#size--
    const set = event(fd, flags, EV_DELETE)
    return kevent64(this.fd, set.ptr, 1, 0, 0, 0, 0)
  }

  poll (timeout = -1, flags = 0) {
    const { fd, maxEvents, events, callbacks, errors, immediates } = this
    let imm_len = immediates.length
    let completions = 0
    if (this.#size === 0 && imm_len === 0) return 0
    if (timeout > 0) {
      timespec[0] = 0
      timespec[2] = timeout * 1000000
    }
    if (imm_len) {
      flags = flags | KEVENT_FLAG_IMMEDIATE
    }
    const n = kevent64(fd, 0, 0, events.ptr, maxEvents, flags, timeout === -1 ? 0 : empty_timespec.ptr)
    completions = n
    if (imm_len && n !== -1) {
      completions += imm_len
      while (imm_len--) {
        try {
          this.immediates.shift()()
        } catch (err) {
          // swallowed when there is no hook (unchanged behaviour)
          if (this.onexception !== undefined) this.onexception(err, -1)
        }
      }
    }
    for (let i = 0; i < n; i++) {
      const { fd, flags } = events[i]
      try {
        if (flags & EV_ERROR) {
          // remove before calling: the callback may close fd and register a
          // new fd that reuses the same number, which must stay registered
          const onerror = errors[fd]
          this.remove(fd)
          onerror(fd, flags)
        } else {
          // an earlier callback in this batch (e.g. a timer) may have removed
          // fd: kevent64 already returned its event
          const callback = callbacks[fd]
          if (callback !== undefined) callback(fd)
        }
      } catch (err) {
        // no hook: rethrow, as before. With a hook the rest of the batch runs
        if (this.onexception === undefined) throw err
        this.onexception(err, fd)
      }
    }
    return completions
  }

  close () {
    return close(this.fd)
  }
}

MacLoop.Readable = EVFILT_READ
MacLoop.Writable = EVFILT_WRITE
MacLoop.ReadableWritable = MacLoop.Readable | MacLoop.Writable
MacLoop.EdgeTriggered = 0
MacLoop.Blocked = EAGAIN
MacLoop.Errored = EV_ERROR
MacLoop.Hangup = EV_ERROR
// add/modify option (Linux only for now, add() rejects it here)
MacLoop.Events = 1

Loop = MacLoop

} else if (os === 'linux') {

const { epoll } = lo.load('epoll')
const { create, wait, modify, close } = epoll

const {
  EPOLLIN, EPOLLOUT, EPOLLERR, EPOLLHUP, EPOLL_CLOEXEC, EPOLLEXCLUSIVE,
  EPOLLWAKEUP, EPOLLONESHOT, EPOLLET, EPOLL_CTL_ADD, EPOLL_CTL_DEL,
  EPOLL_CTL_MOD, EAGAIN, struct_epoll_event_size
} = epoll

function event (fd, mask = EPOLLIN | EPOLLOUT) {
  const buf = new ArrayBuffer(struct_epoll_event_size)
  const dv = new DataView(buf)
  dv.setUint32(0, mask, true)
  dv.setUint32(4, fd, true)
  return ptr(new Uint8Array(buf))
}

function events (nevents = 1024) {
  const buf = new ArrayBuffer(nevents * struct_epoll_event_size)
  return ptr(new Uint32Array(buf))
}

epoll.types = {
  event,
  events
}

const noop = () => {}
const nullptr = new Uint8Array(8)

class UnixLoop {
  #size = 0

  constructor (nevents = 4096, flags = EPOLL_CLOEXEC) {
    this.maxEvents = nevents
    this.events = events(nevents)
    this.fd = create(flags)
    this.callbacks = {}
    this.errors = {}
    this.handlers = {}
    this.immediates = []
    // optional hook: onexception(err, fd) for an exception thrown by a
    // callback (fd -1 for an immediate). Unset: poll() rethrows it (immediates'
    // exceptions are swallowed), as before. Set: it is called and the batch
    // continues; an exception thrown by the hook itself leaves poll()
    this.onexception = undefined
  }

  get size () {
    return this.#size
  } 

  setImmediate (fn) {
    this.immediates.push(fn)
  }

  // options: UnixLoop.Events registers callback in the events table instead:
  // it is called as callback(fd, mask) for every event on fd, EPOLLERR and
  // EPOLLHUP included, and the loop never removes fd itself (onerror is not
  // used). The owner reads the error (e.g. getsockopt SO_ERROR) and decides.
  // Plain callbacks keep the old (fd) signature and error handling.
  add (fd, callback = this.callbacks[fd], flags = EPOLLIN, onerror = noop, options = 0) {
    const ev = event(fd, flags)
    const rc = modify(this.fd, EPOLL_CTL_ADD, fd, ev.ptr)
    if (rc === -1) return rc
    if (options & UnixLoop.Events) {
      this.handlers[fd] = callback
    } else {
      this.callbacks[fd] = callback
      if (onerror) this.errors[fd] = onerror
    }
//    console.log(`add ${fd}`)
    this.#size++
    return rc
  }

  // todo - make add/modify same signature, just use .callbacks, not .handles
  // options must match the ones fd was added with
  modify (fd, callback = this.callbacks[fd], flags = EPOLLIN, onerror = noop, options = 0) {
    const ev = event(fd, flags)
    if (options & UnixLoop.Events) {
      this.handlers[fd] = callback
    } else {
      this.callbacks[fd] = callback
      if (onerror) this.errors[fd] = onerror
    }
    return modify(this.fd, EPOLL_CTL_MOD, fd, ev.ptr)
  }

  remove (fd) {
    // TODO: don't delete these = pre-allocate an array
    if (this.handlers[fd]) {
      delete this.handlers[fd]
      this.#size--
      return modify(this.fd, EPOLL_CTL_DEL, fd, nullptr)
    }
    if (!this.callbacks[fd]) return 0
    delete this.callbacks[fd]
    delete this.errors[fd]
    this.#size--
    return modify(this.fd, EPOLL_CTL_DEL, fd, nullptr)
  }

  poll (timeout = -1) {
    const { fd, maxEvents, events, callbacks, errors, handlers, immediates } = this
    let imm_len = immediates.length
    let completions = 0
    if (this.#size === 0 && imm_len === 0) return 0
    if (imm_len) timeout = 0
    const n = wait(fd, events.ptr, maxEvents, timeout)
    completions = n
    if (imm_len && n !== -1) {
      completions += imm_len
      while (imm_len--) {
        try {
          this.immediates.shift()()
        } catch (err) {
          // swallowed when there is no hook (unchanged behaviour)
          if (this.onexception !== undefined) this.onexception(err, -1)
        }
      }
    }
    let off = 0
    for (let i = 0; i < n; i++) {
      // struct epoll_event (packed): events u32, data u64 (fd in the low half)
      const mask = events[off]
      const fd = events[off + 1]
      off += 3
      try {
        const handler = handlers[fd]
        if (handler !== undefined) {
          handler(fd, mask)
        } else if (mask & EPOLLERR || mask & EPOLLHUP) {
          // remove before calling: the callback may close fd and register a
          // new fd that reuses the same number, which must stay registered
          const onerror = errors[fd]
          this.remove(fd)
          onerror(fd, mask)
        } else {
          const callback = callbacks[fd]
          if (callback !== undefined) callback(fd)
        }
      } catch (err) {
        // no hook: rethrow, as before. With a hook the rest of the batch
        // still runs (an edge-triggered fd would otherwise lose its event)
        if (this.onexception === undefined) throw err
        this.onexception(err, fd)
      }
    }
    return completions
  }

  close () {
    return close(this.fd)
  }
}

UnixLoop.Readable = EPOLLIN
UnixLoop.Writable = EPOLLOUT
UnixLoop.ReadableWritable = EPOLLIN | EPOLLOUT
UnixLoop.EdgeTriggered = EPOLLET
UnixLoop.Blocked = EAGAIN
UnixLoop.Errored = EPOLLERR
UnixLoop.Hangup = EPOLLHUP
// add/modify option: callback(fd, mask) for every event, no auto-remove
UnixLoop.Events = 1

Loop = UnixLoop

}

export { Loop }
