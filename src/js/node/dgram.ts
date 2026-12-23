// Copyright Joyent, Inc. and other Node contributors.
//
// Permission is hereby granted, free of charge, to any person obtaining a
// copy of this software and associated documentation files (the
// "Software"), to deal in the Software without restriction, including
// without limitation the rights to use, copy, modify, merge, publish,
// distribute, sublicense, and/or sell copies of the Software, and to permit
// persons to whom the Software is furnished to do so, subject to the
// following conditions:
//
// The above copyright notice and this permission notice shall be included
// in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
// OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
// NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
// DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
// OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
// USE OR OTHER DEALINGS IN THE SOFTWARE.

const BIND_STATE_UNBOUND = 0;
const BIND_STATE_BINDING = 1;
const BIND_STATE_BOUND = 2;

const CONNECT_STATE_DISCONNECTED = 0;
const CONNECT_STATE_CONNECTING = 1;
const CONNECT_STATE_CONNECTED = 2;

const RECV_BUFFER = true;
const SEND_BUFFER = false;

const enum uSockets {
  LISTEN_DEFAULT = 0,
  LISTEN_EXCLUSIVE_PORT = 1,
  SOCKET_ALLOW_HALF_OPEN = 2,
  LISTEN_REUSE_PORT = 4,
  SOCKET_IPV6_ONLY = 8,
  LISTEN_REUSE_ADDR = 16,
  LISTEN_DISALLOW_REUSE_PORT_FAILURE = 32,
}

const internalDgram = require("internal/dgram");
const kStateSymbol: typeof internalDgram.kStateSymbol = internalDgram.kStateSymbol;
const guessHandleType = internalDgram.guessHandleType;
const kOwnerSymbol = Symbol("owner symbol");
const { async_id_symbol } = require("internal/async_hooks_tick").symbols;
const { asyncWrap } = require("internal/shared");
const activeResources = IS_COMPILED_AHEAD_OF_TIME ? undefined : require("internal/process/active_resources");

const {
  throwNotImplemented,
  ErrnoException,
  ExceptionWithHostPort,
  builtinChannel,
  guardCallback,
  reportUncaughtException,
} = require("internal/shared");
const {
  validateString,
  validateStringWithoutNullBytes,
  validateNumber,
  validateObject,
  validateFunction,
  validatePort,
  validateAbortSignal,
  validateUint32,
} = require("internal/validators");

const { isIP } = require("internal/net/isIP");

const EventEmitter = require("node:events");
// Read once at load. The export is writable, and a listener under any other key would count as an 'error' handler.
const kErrorMonitor = EventEmitter.errorMonitor;

const { deprecate } = require("internal/util/deprecate");

const SymbolDispose = Symbol.dispose;
const SymbolAsyncDispose = Symbol.asyncDispose;
const ObjectDefineProperty = Object.defineProperty;
const FunctionPrototypeBind = Function.prototype.bind;
const StringPrototypeIndexOf = String.prototype.indexOf;
const StringPrototypeSlice = String.prototype.slice;

function bufferSizeError(context: { errno: number; code: string; message: string; syscall: string }) {
  const { SystemError } = require("internal/system_error");
  return new SystemError("ERR_SOCKET_BUFFER_SIZE", "Could not get or set buffer size", context);
}

// uv_strerror() text and libuv Windows constants for the buffer-size path.
// On POSIX a native err.errno is already libuv-semantic; on Windows it's
// -(Bun's discriminant), not the -4xxx Node reports, so map by code string.
type UvError = [errno: number, message: string];
const kUvErrors: { __proto__: null; EBADF: UvError; EINVAL: UvError; ENOTSOCK: UvError; ENOBUFS: UvError } = {
  __proto__: null,
  EBADF: [-4083, "bad file descriptor"],
  EINVAL: [-4071, "invalid argument"],
  ENOTSOCK: [-4050, "socket operation on non-socket"],
  ENOBUFS: [-4060, "no buffer space available"],
};

function isInt32(value): value is number {
  return value === (value | 0);
}

// libuv-style negative errnos used where Node reports uv error codes (the POSIX
// values match every supported platform; Windows uses libuv's own values).
// NOT from process.binding("uv"): Bun's ProcessBindingUV.cpp negates the
// COMPILING HOST's <errno.h> value, so on Windows it reports -9/-22/-105
// where Node/libuv report the synthetic -4083/-4071/-4081.
const UV_EBADF = process.platform === "win32" ? -4083 : -9;
const UV_EINVAL = process.platform === "win32" ? -4071 : -22;
// Unlike the codes above, ECANCELED's number differs across the POSIX
// platforms (Linux 125, Darwin 89, FreeBSD 85) and is a libuv-synthetic
// -4081 on Windows, so it has to come from native.
const UV_ECANCELED: number = $bindgen("node_util_binding.bind.ts", "ecanceledErrorCode");

// Node's --test-udp-no-try-send makes udp_wrap skip uv_udp_try_send so every
// request is counted until its callback runs. Only Node's own tests use it.
const kNoTrySend = Array.prototype.indexOf.$call(process.execArgv, "--test-udp-no-try-send") !== -1;

const getFdFn = $bindgen("udp_socket.bind.ts", "getFd") as (socket: $Node.UDPSocketHandle) => number;
// Fresh getsockname on a live socket's descriptor: the cached `.address`
// getter can be stale for an adopted-but-unbound fd once the kernel
// auto-binds on first sendto(); Node calls getsockname on every address().
const getSockNameFn: (fd: number) => { address: string; port: number; family: string } = $bindgen(
  "udp_socket.bind.ts",
  "dgramGetSockNameFd",
);

let BlockList: $Node.BlockListConstructor | undefined;
function isBlockList(value: unknown): value is $Node.BlockList {
  BlockList ??= $bindgen("BlockList.bind.ts", "BlockList") as unknown as $Node.BlockListConstructor;
  return BlockList.isBlockList(value);
}

function loadClusterOfWorker() {
  // Object lists a member from when it is first read. node:cluster, which the primary has no need to load here, reads these two when it loads.
  const { values: _ObjectValues, keys: _ObjectKeys } = Object;
  const { isPrimary, loadChild } = require("internal/cluster/isPrimary");
  return isPrimary ? undefined : loadChild();
}

function isOpen(socket: $Node.DgramSocket) {
  return socket[kStateSymbol].handle !== null;
}

function defaultTriggerAsyncIdScope<Args extends unknown[], Result>(
  triggerAsyncId: number | undefined,
  block: (...args: Args) => Result,
  ...args: Args
): Result {
  const { hooks } = asyncWrap;
  return hooks === undefined
    ? block.$apply(null, args)
    : hooks.defaultTriggerAsyncIdScope(triggerAsyncId, block, ...args);
}

function lookup4(lookup: LookupFunction, address: string | null | undefined, callback: LookupCallback) {
  return lookup(address || "127.0.0.1", 4, callback);
}

function lookup6(lookup: LookupFunction, address: string | null | undefined, callback: LookupCallback) {
  return lookup(address || "::1", 6, callback);
}

type LookupCallback = (err: Error | null, ip: string) => void;
// `dns.lookup`, or the `lookup` option.
type LookupFunction = (hostname: string, family: number, callback: LookupCallback) => void;
type SendCallback = (err: Error | null, sent?: number) => void;
type SendData = ArrayBufferView;
type RemoteInfo = { address: string; family: string; port: number; size?: number };

// What `cluster._getServer` answers in a worker: the wrap of the descriptor that the primary shares.
interface SharedHandle {
  close(): unknown;
  adopted?: boolean;
  sharedFd?: number;
  fd?: number;
}

interface DgramState {
  handle: UDPHandle | null;
  receiving: boolean;
  bindState: number;
  connectState: number;
  queue: (() => void)[] | undefined;
  reuseAddr: boolean | undefined;
  reusePort: boolean | undefined;
  ipv6Only: boolean | undefined;
  recvBufferSize: number | undefined;
  sendBufferSize: number | undefined;
  receiveBlockList: $Node.BlockList | undefined;
  sendBlockList: $Node.BlockList | undefined;
  sharedHandle: SharedHandle | undefined;
}

interface DgramOptions {
  type: string;
  lookup?: LookupFunction;
  recvBufferSize?: number;
  sendBufferSize?: number;
  receiveBlockList?: $Node.BlockList;
  sendBlockList?: $Node.BlockList;
  reuseAddr?: boolean;
  reusePort?: boolean;
  ipv6Only?: boolean;
  signal?: AbortSignal;
}

interface BindOptions {
  port?: number;
  address?: string;
  exclusive?: boolean;
  fd?: number;
}

type MessageListener = (message: Buffer, remote: RemoteInfo) => void;

declare global {
  namespace $Node {
    interface DgramSocket extends EventEmitter {
      type: string;
      [kStateSymbol]: DgramState;
      bind(
        port?: number | BindOptions | (() => void) | null,
        address?: string | (() => void) | null,
        callback?: () => void,
      ): this;
      connect(port: number, address?: string | ((err?: Error) => void), callback?: (err?: Error) => void): void;
      disconnect(): void;
      bindSync(options?: { port?: unknown; address?: unknown }): { address: string; family: string; port: number };
      connectSync(port: number, address?: string | null): void;
      send(
        buffer: string | ArrayBufferView | readonly (string | ArrayBufferView)[],
        offset?: number | SendCallback | null,
        length?: number | string | SendCallback | null,
        port?: number | SendCallback | null,
        address?: string | SendCallback | null,
        callback?: SendCallback,
      ): void;
      sendto(
        buffer: string | ArrayBufferView,
        offset: number,
        length: number,
        port: number,
        address: string,
        callback?: SendCallback,
      ): void;
      close(callback?: () => void): this;
      address(): { address: string; family: string; port: number };
      remoteAddress(): { address: string; family: string; port: number };
      ref(): this;
      unref(): this;
    }

    interface DgramSocketConstructor {
      new (type: string | DgramOptions, listener?: MessageListener): DgramSocket;
      (this: DgramSocket, type: string | DgramOptions, listener?: MessageListener): void;
      prototype: any;
    }
  }
}

interface SendRequest {
  oncomplete: ((this: SendRequest, err: unknown, sent: number) => void) | undefined;
  address: string | undefined;
  port: number | undefined;
  callback: SendCallback | undefined;
}

interface QueuedSend {
  data: Uint8Array;
  length: number;
  port: number | undefined;
  address: string | null | undefined;
  req: SendRequest;
}

interface UDPHandle {
  socket: $Node.UDPSocketHandle | undefined;
  queueSize: number;
  queueCount: number;
  sendQueue: (QueuedSend | undefined)[] | undefined;
  sendQueueHead: number;
  send: typeof handleSend;
  drain: typeof handleDrain;
  getSendQueueSize: typeof handleGetSendQueueSize;
  getSendQueueCount: typeof handleGetSendQueueCount;
  readonly fd: number;
  ref?: () => void;
  unref?: () => void;
  hasRef?: () => boolean;
  lookup?: (address: string | null | undefined, callback: LookupCallback) => void;
  onmessage?: typeof onMessage;
  [kOwnerSymbol]?: $Node.DgramSocket;
}

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/dgram.js#L31-L42
function defaultLookup(address: string, family: number, callback: LookupCallback) {
  if (isIP(address) === family) {
    process.nextTick(callback, null, address, family);
    return;
  }
  return require("node:dns").lookup(address, family, callback);
}

const { addHandleWrapMethods } = require("internal/handle_wrap");

function newHandle(type: string, lookup: LookupFunction | undefined) {
  if (lookup === undefined) {
    lookup = defaultLookup;
  } else {
    validateFunction(lookup, "lookup");
  }

  const handle: UDPHandle = {
    socket: undefined,
    // Bytes/requests the kernel has not yet accepted — the uv_udp_send fallback
    // queue. A synchronously accepted send (uv_udp_try_send fast path) never
    // touches these, matching Node.
    queueSize: 0,
    queueCount: 0,
    // Requests the kernel refused (send buffer full): flushed by on_drain.
    sendQueue: undefined,
    // Index of the first not-yet-drained sendQueue entry (see handleDrain).
    sendQueueHead: 0,
    send: handleSend,
    drain: handleDrain,
    getSendQueueSize: handleGetSendQueueSize,
    getSendQueueCount: handleGetSendQueueCount,
    get fd() {
      return this.socket ? getFdFn(this.socket) : -1;
    },
  };
  if (type === "udp4") {
    handle.lookup = FunctionPrototypeBind.$call(lookup4, handle, lookup);
  } else if (type === "udp6") {
    handle.lookup = FunctionPrototypeBind.$call(lookup6, handle, lookup);
  } else {
    throw $ERR_SOCKET_BAD_TYPE();
  }

  handle.onmessage = onMessage;
  addHandleWrapMethods(
    handle,
    (hasRef: boolean) => (hasRef ? handle.socket?.ref() : handle.socket?.unref()),
    () => handle.socket?.close(),
  );

  return handle;
}

// Mirrors the libuv UDP wrap's send(): sentBytes + 1 on synchronous success,
// 0 when queued for the next writable event (callback fires on drain), or a
// negative uv errno / native error. Connected form omits port/address.
function handleSend(
  this: UDPHandle,
  req: SendRequest,
  list: SendData[],
  count: number,
  port?: number | boolean,
  address?: string | null,
  _hasCallback?: boolean,
) {
  if (typeof port === "boolean") {
    port = undefined;
    address = undefined;
  }

  const socket = this.socket;
  if (!socket) {
    return UV_EBADF;
  }

  let data;
  if (count === 1) {
    const { buffer, byteOffset, byteLength } = list[0];
    data = new $Buffer(buffer).slice(byteOffset).slice(0, byteLength);
  } else {
    data = Buffer.concat(list as Uint8Array[]);
  }

  // Don't jump the queue: if earlier requests are still waiting for the kernel
  // to accept them, this one goes behind them (libuv's uv_udp_send order).
  if (this.sendQueue !== undefined) {
    return handleQueueSend(this, data, port, address, req);
  }

  let accepted;
  try {
    accepted = port ? socket.send(data, port, address!) : socket.send(data);
  } catch (err) {
    // Hand the original error back so the caller keeps the platform-correct
    // code; a numeric return is reserved for libuv-style errno values.
    return err;
  }

  if (!accepted) {
    // Kernel send buffer is full. The native send re-armed writable and
    // on_drain will fire when it clears — queue this request until then like
    // libuv's uv_udp_send() does when uv_udp_try_send() reports EAGAIN.
    return handleQueueSend(this, data, port, address, req);
  }

  if (kNoTrySend) {
    // Emulate uv_udp_send: the datagram was written, but the request stays
    // counted until its callback runs on the next turn. On Windows a
    // synchronously-completed WSASend contributes 0 queued bytes.
    this.queueCount += 1;
    if (process.platform !== "win32") this.queueSize += data.byteLength;
    process.nextTick(completeNoTrySend, this, req, data.byteLength);
    return 0;
  }

  // uv_udp_try_send fast path: the kernel accepted the datagram and Node's
  // wrap returns bytes+1 without ever creating a uv_udp_send_t, so the queue
  // counters stay untouched.
  return data.byteLength + 1;
}

function completeNoTrySend(handle: UDPHandle, req: SendRequest, sent: number) {
  handle.queueCount -= 1;
  if (process.platform !== "win32") handle.queueSize -= sent;
  if (req && typeof req.oncomplete === "function") req.oncomplete(undefined, sent);
}

function handleQueueSend(
  handle: UDPHandle,
  data: Uint8Array,
  port: number | undefined,
  address: string | null | undefined,
  req: SendRequest,
) {
  // Capture the length once: `data` is a view over the caller's ArrayBuffer,
  // and a detach between enqueue and completion would report byteLength 0,
  // stranding bytes in getSendQueueSize(). libuv captures uv_buf_t.len the
  // same way.
  const length = data.byteLength;
  handle.sendQueue ??= [];
  handle.sendQueue.push({ data, length, port, address, req });
  handle.queueCount += 1;
  handle.queueSize += length;
  return 0;
}

// Drains queued sends after the kernel signals writable. Consumes from the
// live queue front so a send() from a completion callback lands behind the
// remaining entries (libuv's FIFO order); stops on renewed backpressure.
function handleDrain(this: UDPHandle) {
  const queue = this.sendQueue;
  if (queue === undefined) return;
  // A non-empty queue implies the native socket: entries are only enqueued
  // after handleSend's `!this.socket` guard, and close() flushes the queue in
  // the same breath as it closes the socket.
  const socket = this.socket!;
  let head = this.sendQueueHead;
  while (head < queue.length) {
    const entry = queue[head]!;
    let err;
    let accepted = false;
    try {
      accepted = entry.port ? socket.send(entry.data, entry.port, entry.address!) : socket.send(entry.data);
    } catch (e) {
      err = e;
    }
    if (err === undefined && !accepted) {
      // Still full: leave this and everything behind it queued for the next
      // drain (native send has re-armed writable again).
      break;
    }
    queue[head++] = undefined;
    completeQueuedSend(this, entry, err);
  }
  if (head === queue.length) {
    this.sendQueue = undefined;
    this.sendQueueHead = 0;
  } else if (head > 256) {
    // Compact the consumed prefix only once it is worth an O(remaining)
    // splice; doing it on every partial drain is quadratic under sustained
    // backpressure. Same running-index shape (and threshold) as writable's
    // buffered list.
    queue.splice(0, head);
    this.sendQueueHead = 0;
  } else {
    this.sendQueueHead = head;
  }
}

function completeQueuedSend(handle: UDPHandle, entry: QueuedSend, err: unknown) {
  handle.queueCount -= 1;
  handle.queueSize -= entry.length;
  // Next tick, like libuv's uv__udp_run_completed: a throwing or re-entrant
  // callback cannot skip a sibling entry or run inside close()/drain.
  const req = entry.req;
  if (req && typeof req.oncomplete === "function") {
    process.nextTick(runQueuedSendComplete, req, err, err === undefined ? entry.length : 0);
  }
}

function runQueuedSendComplete(req: SendRequest, err: unknown, sent: number) {
  req.oncomplete!(err, sent);
}

function handleGetSendQueueSize(this: UDPHandle) {
  return this.queueSize;
}

function handleGetSendQueueCount(this: UDPHandle) {
  return this.queueCount;
}

function onMessage(nread: number, handle: UDPHandle, buf: Buffer, rinfo: RemoteInfo) {
  const self = handle[kOwnerSymbol]!;
  if (nread < 0) {
    const error: NodeJS.ErrnoException = new Error("recvmsg");
    error.syscall = "recvmsg";
    error.errno = nread;
    return self.emit("error", error);
  }
  rinfo.size = buf.length; // compatibility
  self.emit("message", buf, rinfo);
}

const udpSocketChannel = builtinChannel("udp.socket");

function Socket(this: $Node.DgramSocket, type: string | DgramOptions, listener?: MessageListener) {
  EventEmitter.$call(this);
  let lookup;
  let recvBufferSize;
  let sendBufferSize;
  let receiveBlockList;
  let sendBlockList;

  let options;
  if (type !== null && typeof type === "object") {
    options = type;
    type = options.type;
    lookup = options.lookup;
    recvBufferSize = options.recvBufferSize;
    if (recvBufferSize) {
      validateUint32(recvBufferSize, "options.recvBufferSize");
    }
    sendBufferSize = options.sendBufferSize;
    if (sendBufferSize) {
      validateUint32(sendBufferSize, "options.sendBufferSize");
    }
    receiveBlockList = options.receiveBlockList;
    if (receiveBlockList && !isBlockList(receiveBlockList)) {
      throw $ERR_INVALID_ARG_TYPE("options.receiveBlockList", "net.BlockList", receiveBlockList);
    }
    sendBlockList = options.sendBlockList;
    if (sendBlockList && !isBlockList(sendBlockList)) {
      throw $ERR_INVALID_ARG_TYPE("options.sendBlockList", "net.BlockList", sendBlockList);
    }
  }

  const handle = newHandle(type as string, lookup);
  handle[kOwnerSymbol] = this;

  const { hooks } = asyncWrap;
  if (hooks !== undefined) this[async_id_symbol] = hooks.initHandle(handle, "UDPWRAP")[async_id_symbol];
  this.type = type as string;

  if (typeof listener === "function") this.on("message", listener);

  this[kStateSymbol] = {
    handle,
    receiving: false,
    bindState: BIND_STATE_UNBOUND,
    connectState: CONNECT_STATE_DISCONNECTED,
    queue: undefined,
    reuseAddr: options && options.reuseAddr,
    reusePort: options && options.reusePort,
    ipv6Only: options && options.ipv6Only,
    recvBufferSize,
    sendBufferSize,
    receiveBlockList,
    sendBlockList,
    sharedHandle: undefined,
  };
  activeResources?.track(this, "UDPWrap", isOpen);

  if (options?.signal !== undefined) {
    const { signal } = options;
    validateAbortSignal(signal, "options.signal");
    const onAborted = () => {
      if (this[kStateSymbol].handle) this.close();
    };
    if (signal.aborted) {
      onAborted();
    } else {
      const disposable = EventEmitter.addAbortListener(signal, onAborted);
      this.once("close", disposable[SymbolDispose]);
    }
  }
  if (udpSocketChannel.hasSubscribers) {
    udpSocketChannel.publish({
      socket: this,
    });
  }
}
$toClass(Socket, "Socket", EventEmitter);

function createSocket(type: string | DgramOptions, listener?: MessageListener): $Node.DgramSocket {
  return new Socket(type, listener);
}

const bufferSizeFn = $bindgen("udp_socket.bind.ts", "bufferSize") as (
  socket: $Node.UDPSocketHandle,
  size: number,
  isRecv: boolean,
) => number;

function bufferSize(self: $Node.DgramSocket, size: number, buffer: boolean) {
  if (size >>> 0 !== size) throw $ERR_SOCKET_BAD_BUFFER_SIZE();

  const syscall = `uv_${buffer === RECV_BUFFER ? "recv" : "send"}_buffer_size`;

  // The handle takes the size as a C int, so anything past INT32_MAX is
  // rejected by libuv with EINVAL before it reaches the kernel.
  if (size > 0x7fffffff) {
    throw bufferSizeError({
      errno: UV_EINVAL,
      code: "EINVAL",
      message: kUvErrors.EINVAL[1],
      syscall,
    });
  }

  const socket = self[kStateSymbol].handle?.socket;
  if (!socket) {
    // Node reports the libuv failure from the unbound handle's missing fd.
    const code = process.platform === "win32" ? "ENOTSOCK" : "EBADF";
    throw bufferSizeError({
      errno: process.platform === "win32" ? kUvErrors[code][0] : UV_EBADF,
      code,
      message: kUvErrors[code][1],
      syscall,
    });
  }

  try {
    return bufferSizeFn(socket, size, buffer === RECV_BUFFER);
  } catch (err: any) {
    const known = kUvErrors[err.code];
    throw bufferSizeError({
      // err.errno is only libuv-semantic on POSIX; on Windows it is Bun's
      // own negated discriminant, so re-derive from the code string.
      errno: process.platform === "win32" && known ? known[0] : err.errno,
      code: err.code,
      message: known ? known[1] : err.code,
      syscall,
    });
  }
}

Socket.prototype.bind = function (this: $Node.DgramSocket, port_, address_ /* , callback */) {
  // bind(cb): a function first argument is the callback, not a port.
  let port = typeof port_ === "function" ? null : port_;
  let address = port !== null && typeof port === "object" ? port.address : address_;

  healthCheck(this);
  const state = this[kStateSymbol];

  if (state.bindState !== BIND_STATE_UNBOUND) {
    throw $ERR_SOCKET_ALREADY_BOUND();
  }

  if (typeof address === "string") validateStringWithoutNullBytes(address, "address");

  state.bindState = BIND_STATE_BINDING;

  const cb: unknown = arguments.length && arguments[arguments.length - 1];
  if (typeof cb === "function") {
    function removeListeners(this: $Node.DgramSocket) {
      this.removeListener(kErrorMonitor, removeListeners);
      this.removeListener("listening", onListening);
    }

    function onListening(this: $Node.DgramSocket) {
      removeListeners.$call(this);
      (cb as (this: $Node.DgramSocket) => void).$call(this);
    }

    this.on(kErrorMonitor, removeListeners);
    this.on("listening", onListening);
  }

  if (port !== null && typeof port === "object" && typeof port.recvStart === "function") {
    throwNotImplemented("Socket.prototype.bind(handle)");
  }

  // Open an existing fd instead of creating a new one.
  const fd = port !== null && typeof port === "object" ? port.fd : undefined;
  if (isInt32(fd) && fd > 0) {
    const exclusive = !!port.exclusive;
    // In a worker the fd number refers to the primary's descriptor space
    // (Node's test-cluster-dgram-bind-fd sends a number over IPC), so route
    // through the primary before touching it locally.
    if (loadClusterOfWorker()?.isWorker && !exclusive) {
      bindServerHandle(this, { address: null, port: null, addressType: this.type, fd, flags: null }, err => {
        state.bindState = BIND_STATE_UNBOUND;
        this.emit("error", new ErrnoException(err, "open"));
      });
      return this;
    }
    const type = guessHandleType(fd);
    if (type !== "UDP") {
      throw $ERR_INVALID_FD_TYPE(type);
    }
    startBunSocket(this, state, { fd });
    return this;
  }

  let exclusive = false;

  if (port !== null && typeof port === "object") {
    exclusive = !!port.exclusive;
    port = port.port;
  } else if (typeof address === "function") {
    address = "";
  }

  // Defaulting address for bind to all interfaces
  if (!address) {
    if (this.type === "udp4") address = "0.0.0.0";
    else address = "::";
  }

  // Resolve address first
  state.handle!.lookup!(address, (err, ip) => {
    if (!state.handle) return; // Handle has been closed in the mean time

    if (err) {
      state.bindState = BIND_STATE_UNBOUND;
      this.emit("error", err);
      return;
    }

    // SO_REUSEPORT sockets are bound per worker. The kernel spreads the datagrams.
    if (state.reusePort) exclusive = true;

    if (loadClusterOfWorker()?.isWorker && !exclusive) {
      // Non-exclusive binds in a cluster worker go through the primary, which
      // creates (or reuses) one shared descriptor per address/port.
      bindServerHandle(
        this,
        {
          address: ip,
          port: port,
          addressType: this.type,
          fd: -1,
          // UV_UDP_IPV6ONLY | UV_UDP_REUSEADDR for the primary's bind of the
          // shared descriptor.
          flags: (state.ipv6Only ? 1 : 0) | (state.reuseAddr ? 4 : 0),
        },
        err => {
          const ex = new ExceptionWithHostPort(err, "bind", ip, port);
          state.bindState = BIND_STATE_UNBOUND;
          this.emit("error", ex);
        },
      );
      return;
    }

    startBunSocket(this, state, { hostname: ip, port: port || 0, flags: bindFlags(state) });
  });

  return this;
};

function bindFlags(state: DgramState): number {
  let flags = uSockets.LISTEN_DISALLOW_REUSE_PORT_FAILURE;
  if (state.reuseAddr) flags |= uSockets.LISTEN_REUSE_ADDR;
  if (state.ipv6Only) flags |= uSockets.SOCKET_IPV6_ONLY;
  if (state.reusePort) flags |= uSockets.LISTEN_REUSE_PORT;
  return flags;
}

function emitIfOpenNT(self: $Node.DgramSocket, event: string) {
  if (self[kStateSymbol].handle) self.emit(event);
}

Socket.prototype.bindSync = function (this: $Node.DgramSocket, options: { port?: unknown; address?: unknown } = {}) {
  healthCheck(this);
  validateObject(options, "options");
  const state = this[kStateSymbol];

  if (state.bindState !== BIND_STATE_UNBOUND) throw $ERR_SOCKET_ALREADY_BOUND();

  const port = validatePort(options.port ?? 0, "options.port");
  let address = options.address as string;
  if (!address) {
    address = this.type === "udp4" ? "0.0.0.0" : "::";
  } else {
    validateString(address, "options.address");
    if (isIP(address) === 0) {
      throw $ERR_INVALID_ARG_VALUE(
        "options.address",
        address,
        "must be a numeric IP address; bindSync does not perform DNS resolution",
      );
    }
  }
  if (isIP(address) !== (this.type === "udp4" ? 4 : 6)) {
    throw new ExceptionWithHostPort(process.binding("uv").UV_EINVAL, "bind", address, port);
  }

  startBunSocket(this, state, { hostname: address, port, flags: bindFlags(state) }, undefined, true);
  process.nextTick(emitIfOpenNT, this, "listening");
  return this.address();
};

// Asks the cluster primary for a shared descriptor and adopts it. Mirrors
// Node's bindServerHandle()/replaceHandle() pair.
function bindServerHandle(self: $Node.DgramSocket, options: object, errCb: (err: number) => void) {
  const state = self[kStateSymbol];
  loadClusterOfWorker()!._getServer(self, options, (err: number, handle: SharedHandle | null) => {
    if (err) {
      // Do not call the callback if the socket was closed in the mean time.
      if (state.handle) errCb(err);
      return;
    }

    if (!state.handle) {
      // Handle has been closed in the mean time.
      return handle!.close();
    }

    // The shared handle from the primary never reads; adopt its descriptor
    // into a reading socket and keep the wrap so close() can notify the
    // primary. In Node the wrap *is* the socket's handle, so closing it (e.g.
    // on cluster disconnect) closes the socket — mirror that here.
    const closeWrap = handle!.close;
    handle!.close = function (this: SharedHandle) {
      handle!.close = closeWrap;
      if (state.sharedHandle === handle) {
        // Detach first so Socket#close() doesn't re-enter this handle and
        // invoke the original close twice.
        state.sharedHandle = undefined;
        if (state.handle) self.close();
      }
      return closeWrap.$apply(this, arguments);
    };
    state.sharedHandle = handle!;
    // Set before the async adoption so a close() racing it cannot free the fd; releaseSharedHandle() undoes it on failure.
    handle!.adopted = true;
    startBunSocket(self, state, { fd: handle!.sharedFd ?? handle!.fd }, handle!);
  });
}

function releaseSharedHandle(state: DgramState, handle: SharedHandle) {
  if (state.sharedHandle === handle) state.sharedHandle = undefined;
  handle.adopted = false;
  handle.close();
}

// Creates the underlying Bun.udpSocket for `self` and completes the bind:
// either from a resolved hostname/port or by adopting an existing descriptor
// (`{ fd }`). Mirrors what Node's startListening() makes observable before
// 'listening' fires.
function startBunSocket(
  self: $Node.DgramSocket,
  state: DgramState,
  createOptions:
    | { fd: number | undefined; hostname?: undefined; port?: undefined }
    | { fd?: undefined; hostname: string; port: number; flags: number },
  sharedHandle?: SharedHandle,
  isSync?: boolean,
) {
  let opened: Promise<$Node.UDPSocketHandle>;
  try {
    const udpOptions: any = {
      ...createOptions,
      socket: {
        data: (
          _socket: $Node.UDPSocketHandle,
          data: Buffer,
          port: number,
          address: string,
          flags?: { ipv6?: boolean },
        ) => {
          // Per-packet, from the received sockaddr's family: bind({ fd }) can
          // adopt a descriptor of the other family than `type`.
          const family = flags?.ipv6 ? "IPv6" : "IPv4";
          if (state.receiveBlockList?.check(address, flags?.ipv6 ? "ipv6" : "ipv4")) {
            return;
          }
          const rinfo = { port: port, address: address, size: data.length, family };
          const { hooks } = asyncWrap;
          const handle = hooks !== undefined && state.handle;
          try {
            if (handle) {
              hooks!.makeCallback(handle, self.emit, self, ["message", data, rinfo]);
            } else {
              self.emit("message", data, rinfo);
            }
          } catch (err) {
            reportUncaughtException(err);
          }
        },
        drain: guardCallback(() => {
          handleDrain.$call(state.handle!);
        }),
        error: guardCallback(error => {
          if (error?.syscall === "recv") {
            // Drop errqueue-origin ICMP errors on unconnected sockets like
            // Node (which never enables IP_RECVERR); always emit real
            // recvmmsg failures — the errno namespaces overlap.
            if (error.errqueue === true && state.connectState !== CONNECT_STATE_CONNECTED) {
              return;
            }
            // Node reports receive-path failures as `recvmsg` errors; keep
            // the native error so its code stays platform-correct.
            error.syscall = "recvmsg";
            error.message = `recvmsg ${error.code}`;
            self.emit("error", error);
            return;
          }
          self.emit("error", error);
        }),
      },
    };
    // Private name: a cluster-shared descriptor is read one datagram at a time so workers share the load.
    if (sharedHandle) $putByIdDirectPrivate(udpOptions, "sharedFd", true);
    opened = Bun.udpSocket(udpOptions) as Promise<$Node.UDPSocketHandle>;
  } catch (nativeError) {
    const err = require("internal/net/errors").bindException(nativeError, createOptions.hostname, createOptions.port);
    state.bindState = BIND_STATE_UNBOUND;
    if (sharedHandle) releaseSharedHandle(state, sharedHandle);
    // bind({ fd }) is the caller, and node throws what handle.open(fd) returns.
    else if (isSync || createOptions.fd !== undefined) throw err;
    self.emit("error", err);
    return;
  }

  // Bun.udpSocket() binds before it returns. Only the promise of a module graph that was stopped stays pending.
  if (isSync) {
    const socket = $peekPromiseSettledValue(opened);
    if (socket) startReceiving(self, state, socket);
    return;
  }

  opened.$then(
    (socket: $Node.UDPSocketHandle) => {
      if (!state.handle) {
        // Closed while the bind was in flight.
        socket.close();
        return;
      }
      try {
        startReceiving(self, state, socket);
      } catch (err) {
        self.emit("error", err);
        return;
      }
      self.emit("listening");
    },
    err => {
      state.bindState = BIND_STATE_UNBOUND;
      if (sharedHandle) releaseSharedHandle(state, sharedHandle);
      self.emit("error", require("internal/net/errors").bindException(err, createOptions.hostname, createOptions.port));
    },
  );
}

function startReceiving(self: $Node.DgramSocket, state: DgramState, socket: $Node.UDPSocketHandle) {
  if (state.handle?.hasRef!() === false) socket.unref();
  state.handle!.socket = socket;
  state.receiving = true;
  state.bindState = BIND_STATE_BOUND;
  const { recvBufferSize, sendBufferSize } = state;
  if (recvBufferSize) bufferSize(self, recvBufferSize, RECV_BUFFER);
  if (sendBufferSize) bufferSize(self, sendBufferSize, SEND_BUFFER);
}

Socket.prototype.connect = function (this: $Node.DgramSocket, port, address, callback) {
  port = validatePort(port, "Port", false);
  if (typeof address === "function") {
    callback = address;
    address = "";
  } else if (address === undefined) {
    address = "";
  }

  validateStringWithoutNullBytes(address, "address");

  const state = this[kStateSymbol];

  if (state.connectState !== CONNECT_STATE_DISCONNECTED) throw $ERR_SOCKET_DGRAM_IS_CONNECTED();

  state.connectState = CONNECT_STATE_CONNECTING;
  if (state.bindState === BIND_STATE_UNBOUND) this.bind({ port: 0, exclusive: true }, null);

  if (state.bindState !== BIND_STATE_BOUND) {
    enqueue(this, FunctionPrototypeBind.$call(_connect, this, port, address, callback));
    return;
  }

  _connect.$apply(this, [port, address, callback]);
};

Socket.prototype.connectSync = function (this: $Node.DgramSocket, port, address) {
  healthCheck(this);
  port = validatePort(port, "Port", false);

  const state = this[kStateSymbol];
  if (state.connectState !== CONNECT_STATE_DISCONNECTED) throw $ERR_SOCKET_DGRAM_IS_CONNECTED();

  if (address == null || address === "") {
    address = this.type === "udp4" ? "127.0.0.1" : "::1";
  } else {
    validateString(address, "address");
    if (isIP(address) === 0) {
      throw $ERR_INVALID_ARG_VALUE(
        "address",
        address,
        "must be a numeric IP address; connectSync does not perform DNS resolution",
      );
    }
  }

  if (state.bindState === BIND_STATE_UNBOUND) this.bindSync();
  else if (state.bindState !== BIND_STATE_BOUND) throw $ERR_SOCKET_ALREADY_BOUND();

  if (state.sendBlockList?.check(address, `ipv${isIP(address)}`)) throw $ERR_IP_BLOCKED(address);

  if (isIP(address) !== (this.type === "udp4" ? 4 : 6)) {
    throw new ExceptionWithHostPort(process.binding("uv").UV_EINVAL, "connect", address, port);
  }
  connectHandle(state.handle!.socket!, address, address, port);
  state.connectState = CONNECT_STATE_CONNECTED;
  process.nextTick(emitIfOpenNT, this, "connect");
};

function _connect(this: $Node.DgramSocket, port: number, address: string, callback?: (err?: Error) => void) {
  const state = this[kStateSymbol];
  if (callback) this.once("connect", callback);

  const afterDns = (ex: Error | null, ip: string) => {
    defaultTriggerAsyncIdScope(this[async_id_symbol], doConnect, ex, this, ip, address, port, callback);
  };

  state.handle!.lookup!(address, afterDns);
}

const connectFn = $bindgen("udp_socket.bind.ts", "connect") as (
  socket: $Node.UDPSocketHandle,
  host: string,
  port: number,
) => void;

function connectHandle(socket: $Node.UDPSocketHandle, ip: string, address: string, port: number) {
  try {
    connectFn(socket, ip, port);
  } catch (err: any) {
    throw err.syscall === "connect" ? new ExceptionWithHostPort(err.errno, "connect", address, port) : err;
  }
}

function doConnect(
  ex: Error | null,
  self: $Node.DgramSocket,
  ip: string,
  address: string,
  port: number,
  callback?: (err?: Error) => void,
) {
  const state = self[kStateSymbol];
  if (!state.handle) return;

  if (!ex && state.sendBlockList?.check(ip, `ipv${isIP(ip)}`)) {
    ex = $ERR_IP_BLOCKED(ip);
  }

  if (!ex) {
    try {
      connectHandle(state.handle.socket!, ip, address, port);
    } catch (e) {
      ex = e as Error;
    }
  }

  if (ex) {
    state.connectState = CONNECT_STATE_DISCONNECTED;
    return process.nextTick(() => {
      if (callback) {
        self.removeListener("connect", callback);
        callback(ex);
      } else {
        self.emit("error", ex);
      }
    });
  }

  state.connectState = CONNECT_STATE_CONNECTED;
  process.nextTick(() => self.emit("connect"));
}

const disconnectFn = $bindgen("udp_socket.bind.ts", "disconnect") as (socket: $Node.UDPSocketHandle) => void;

Socket.prototype.disconnect = function (this: $Node.DgramSocket) {
  const state = this[kStateSymbol];
  if (state.connectState !== CONNECT_STATE_CONNECTED) throw $ERR_SOCKET_DGRAM_NOT_CONNECTED();

  disconnectFn(state.handle!.socket!);
  state.connectState = CONNECT_STATE_DISCONNECTED;
};

// Thin wrapper around `send`, here for compatibility with dgram_legacy.js
Socket.prototype.sendto = function (
  this: $Node.DgramSocket,
  buffer: string | ArrayBufferView,
  offset: number,
  length: number,
  port: number,
  address: string,
  callback?: SendCallback,
) {
  validateNumber(offset, "offset");
  validateNumber(length, "length");
  validateNumber(port, "port");
  validateString(address, "address");

  this.send(buffer, offset, length, port, address, callback);
};

function sliceBuffer(buffer, offset, length) {
  if (typeof buffer === "string") {
    buffer = Buffer.from(buffer);
  } else if (!ArrayBuffer.isView(buffer)) {
    throw $ERR_INVALID_ARG_TYPE("buffer", ["string", "Buffer", "TypedArray", "DataView"], buffer);
  }

  offset = offset >>> 0;
  length = length >>> 0;
  if (offset > buffer.byteLength) {
    throw $ERR_BUFFER_OUT_OF_BOUNDS("offset");
  }

  if (offset + length > buffer.byteLength) {
    throw $ERR_BUFFER_OUT_OF_BOUNDS("length");
  }

  return Buffer.from(buffer.buffer, buffer.byteOffset + offset, length);
}

function fixBufferList(list: readonly unknown[]): SendData[] | null {
  const newlist: SendData[] = new Array(list.length);

  for (let i = 0, l = list.length; i < l; i++) {
    const buf = list[i];
    if (typeof buf === "string") newlist[i] = Buffer.from(buf);
    else if (!ArrayBuffer.isView(buf)) return null;
    else newlist[i] = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  return newlist;
}

function enqueue(self: $Node.DgramSocket, toEnqueue: () => void) {
  const state = self[kStateSymbol];

  // If the send queue hasn't been initialized yet, do it, and install an
  // event handler that flushes the send queue after binding is done.
  if (state.queue === undefined) {
    state.queue = [];
    self.once(kErrorMonitor, onListenError);
    self.once("listening", onListenSuccess);
  }
  state.queue.push(toEnqueue);
}

function onListenSuccess(this: $Node.DgramSocket) {
  this.removeListener(kErrorMonitor, onListenError);
  clearQueue.$call(this);
}

function onListenError(this: $Node.DgramSocket, _err: Error) {
  this.removeListener("listening", onListenSuccess);
  this[kStateSymbol].queue = undefined;
}

function clearQueue(this: $Node.DgramSocket) {
  const state = this[kStateSymbol];
  const queue = state.queue;
  state.queue = undefined;

  // Flush the send queue.
  for (const queueEntry of queue!) queueEntry();
}

// valid combinations
// For connectionless sockets
// send(buffer, offset, length, port, address, callback)
// send(buffer, offset, length, port, address)
// send(buffer, offset, length, port, callback)
// send(buffer, offset, length, port)
// send(bufferOrList, port, address, callback)
// send(bufferOrList, port, address)
// send(bufferOrList, port, callback)
// send(bufferOrList, port)
// For connected sockets
// send(buffer, offset, length, callback)
// send(buffer, offset, length)
// send(bufferOrList, callback)
// send(bufferOrList)
Socket.prototype.send = function (this: $Node.DgramSocket, buffer, offset, length, port, address, callback) {
  let list: SendData[] | null;
  const state = this[kStateSymbol];
  const connected = state.connectState === CONNECT_STATE_CONNECTED;
  if (!connected) {
    if (address || (port && typeof port !== "function")) {
      buffer = sliceBuffer(buffer, offset, length);
    } else {
      callback = port;
      port = offset;
      address = length;
    }
  } else {
    if (typeof length === "number") {
      buffer = sliceBuffer(buffer, offset, length);
      if (typeof port === "function") {
        callback = port;
        port = null;
      }
    } else {
      callback = offset;
    }

    if (port || address) throw $ERR_SOCKET_DGRAM_IS_CONNECTED();
  }

  if (!Array.isArray(buffer)) {
    if (typeof buffer === "string") {
      list = [Buffer.from(buffer)];
    } else if (!ArrayBuffer.isView(buffer)) {
      throw $ERR_INVALID_ARG_TYPE("buffer", ["string", "Buffer", "TypedArray", "DataView"], buffer);
    } else {
      list = [buffer];
    }
  } else if (!(list = fixBufferList(buffer))) {
    throw $ERR_INVALID_ARG_TYPE("buffer list arguments", ["string", "Buffer", "TypedArray", "DataView"], buffer);
  }

  if (!connected) port = validatePort(port, "Port", false);

  // Normalize callback so it's either a function or undefined but not anything
  // else.
  if (typeof callback !== "function") callback = undefined;

  if (typeof address === "function") {
    callback = address;
    address = undefined;
  } else if (address != null) {
    validateStringWithoutNullBytes(address, "address");
  }

  healthCheck(this);

  if (state.bindState === BIND_STATE_UNBOUND) this.bind({ port: 0, exclusive: true }, null);

  if (list.length === 0) list.push(Buffer.alloc(0));

  // If the socket hasn't been bound yet, push the outbound packet onto the
  // send queue and send after binding is complete.
  if (state.bindState !== BIND_STATE_BOUND) {
    enqueue(this, FunctionPrototypeBind.$call(this.send, this, list, port, address, callback));
    return;
  }

  const afterDns = (ex: Error | null, ip: string | null) => {
    defaultTriggerAsyncIdScope(this[async_id_symbol], doSend, ex, this, ip, list, address, port, callback);
  };

  if (!connected) {
    state.handle!.lookup!(address, afterDns);
  } else {
    afterDns(null, null);
  }
};

function doSend(
  ex: Error | null,
  self: $Node.DgramSocket,
  ip: string | null,
  list: SendData[],
  address: string | undefined,
  port: number | undefined,
  callback: SendCallback | undefined,
) {
  const state = self[kStateSymbol];

  if (ex) {
    if (typeof callback === "function") {
      process.nextTick(callback, ex);
      return;
    }

    process.nextTick(() => self.emit("error", ex));
    return;
  }
  if (!state.handle) {
    return;
  }

  if (ip && state.sendBlockList?.check(ip, `ipv${isIP(ip)}`)) {
    if (callback) {
      process.nextTick(callback, $ERR_IP_BLOCKED(ip));
    }
    return;
  }

  // The queued (async) path invokes req.oncomplete once the kernel accepts
  // the write; the synchronous path uses the numeric return.
  const req: SendRequest = { oncomplete: undefined, address, port, callback };
  let err;
  if (port) err = state.handle.send(req, list, list.length, port, ip, !!callback);
  else err = state.handle.send(req, list, list.length, !!callback);

  if (typeof err !== "number") {
    if (callback) process.nextTick(callback, decorateSendError(err, address, port));
    return;
  }

  if (err >= 1) {
    // Synchronous finish. The return code is msg_length + 1 so that we can
    // distinguish between synchronous success and asynchronous success.
    if (callback) process.nextTick(callback, null, err - 1);
    return;
  }

  if (err === 0) {
    // Queued behind kernel backpressure: completion arrives via on_drain.
    req.oncomplete = asyncWrap.hooks?.wrapRequest("UDPSENDWRAP", afterQueuedSend, req) ?? afterQueuedSend;
    return;
  }

  if (callback) {
    // Don't emit as error, dgram_legacy.js compatibility
    process.nextTick(callback, new ExceptionWithHostPort(err, "send", address!, port));
  }
}

function afterQueuedSend(this: SendRequest, err: unknown, sent: number) {
  const callback = this.callback;
  if (!callback) return;
  if (err === undefined) {
    callback(null, sent);
  } else if (typeof err === "number") {
    callback(new ExceptionWithHostPort(err, "send", this.address!, this.port));
  } else {
    callback(decorateSendError(err, this.address, this.port));
  }
}

// Native send failure: keep the original error (its code is already
// platform-correct) and decorate it like Node's ExceptionWithHostPort, which
// omits the host segment when no address/port is known.
function decorateSendError(err, address: string | undefined, port: number | undefined) {
  err.syscall = "send";
  err.address = address;
  if (port) err.port = port;
  let details = "";
  if (port && port > 0) details = ` ${address}:${port}`;
  else if (address) details = ` ${address}`;
  err.message = `send ${err.code}${details}`;
  return err;
}

Socket.prototype.close = function (this: $Node.DgramSocket, callback?: () => void) {
  const state = this[kStateSymbol];
  const queue = state.queue;

  if (typeof callback === "function") this.on("close", callback);

  if (queue !== undefined) {
    queue.push(FunctionPrototypeBind.$call(this.close, this));
    return this;
  }

  healthCheck(this);
  state.receiving = false;
  const handle = state.handle!;
  state.handle!.socket?.close();
  state.handle = null;
  asyncWrap.hooks?.destroyResource(handle);
  // Requests still queued behind backpressure never reach the kernel once the
  // descriptor is gone. libuv reports each as ECANCELED, not EBADF
  // (uv__udp_finish_close); callbacks fire on the next tick, after close.
  if (handle.sendQueue !== undefined) {
    const queue = handle.sendQueue;
    const head = handle.sendQueueHead;
    handle.sendQueue = undefined;
    handle.sendQueueHead = 0;
    for (let i = head; i < queue.length; i++) completeQueuedSend(handle, queue[i]!, UV_ECANCELED);
  }
  const sharedHandle = state.sharedHandle;
  if (sharedHandle) {
    // Tells the cluster primary this worker no longer uses the shared
    // descriptor (the descriptor itself was owned and closed by the socket).
    state.sharedHandle = undefined;
    sharedHandle.close();
  }
  defaultTriggerAsyncIdScope(this[async_id_symbol], process.nextTick, socketCloseNT, this);

  return this;
};

Socket.prototype[SymbolAsyncDispose] = async function (this: $Node.DgramSocket) {
  if (!this[kStateSymbol].handle) {
    return;
  }
  const promise = $newPromise();
  this.close(createAsyncDisposeClosedCallback(promise));

  return promise;
};

// A closure, not bind(). A patched Function.prototype.bind would receive a function that settles any argument without a type check.
function createAsyncDisposeClosedCallback(promise: Promise<unknown>) {
  return (err?: unknown) => {
    if (err) {
      $rejectPromiseWithFirstResolvingFunctionCallCheck(promise, err);
    } else {
      $resolvePromiseWithFirstResolvingFunctionCallCheck(promise, undefined);
    }
  };
}

function socketCloseNT(self: $Node.DgramSocket) {
  self.emit("close");
}

Socket.prototype.address = function (this: $Node.DgramSocket) {
  healthCheck(this);

  const socket = this[kStateSymbol].handle!.socket;
  // Node calls getsockname() on the (lazily created, still fd-less) handle,
  // which reports EBADF until the socket is bound.
  if (!socket) throw new ErrnoException(UV_EBADF, "getsockname");
  if (process.platform === "win32") {
    // No fd registry on Windows (fd adoption isn't supported there anyway),
    // so the cached value is never stale.
    return socket.address;
  }
  // Fresh getsockname each call, like Node — the cached `.address` can be
  // stale if an adopted-but-unbound fd auto-bound on the first sendto().
  return getSockNameFn(getFdFn(socket));
};

Socket.prototype.remoteAddress = function (this: $Node.DgramSocket) {
  healthCheck(this);

  const state = this[kStateSymbol];
  if (state.connectState !== CONNECT_STATE_CONNECTED) throw $ERR_SOCKET_DGRAM_NOT_CONNECTED();

  const remoteAddress = state.handle!.socket?.remoteAddress;
  if (!remoteAddress) throw $ERR_SOCKET_DGRAM_NOT_CONNECTED();

  return remoteAddress;
};

/** Keeps the platform's code, with the message of an ErrnoException ("setTTL EINVAL"). */
function asErrnoException(err: any, syscall: string) {
  // Addresses of two families.
  if (err.errno === undefined) return new ErrnoException(UV_EINVAL, syscall);
  err.syscall = syscall;
  err.message = `${syscall} ${err.code}`;
  return err;
}

Socket.prototype.setBroadcast = function (this: $Node.DgramSocket, arg: boolean) {
  const handle = this[kStateSymbol].handle;
  if (!handle?.socket) {
    throw new ErrnoException(UV_EBADF, "setBroadcast");
  }
  handle.socket.setBroadcast(!!arg);
};

Socket.prototype.setTTL = function (this: $Node.DgramSocket, ttl: number) {
  validateNumber(ttl, "ttl");

  const handle = this[kStateSymbol].handle;
  if (!handle?.socket) {
    throw new ErrnoException((ttl | 0) >= 1 && (ttl | 0) <= 255 ? UV_EBADF : UV_EINVAL, "setTTL");
  }
  try {
    handle.socket.setTTL(ttl);
  } catch (err) {
    throw asErrnoException(err, "setTTL");
  }
  return ttl;
};

Socket.prototype.setMulticastTTL = function (this: $Node.DgramSocket, ttl: number) {
  validateNumber(ttl, "ttl");

  const handle = this[kStateSymbol].handle;
  if (!handle?.socket) {
    throw new ErrnoException((ttl | 0) >= 0 && (ttl | 0) <= 255 ? UV_EBADF : UV_EINVAL, "setMulticastTTL");
  }
  try {
    handle.socket.setMulticastTTL(ttl);
  } catch (err) {
    throw asErrnoException(err, "setMulticastTTL");
  }
  return ttl;
};

Socket.prototype.setMulticastLoopback = function (this: $Node.DgramSocket, arg: boolean) {
  const handle = this[kStateSymbol].handle;
  if (!handle?.socket) {
    throw new ErrnoException(UV_EBADF, "setMulticastLoopback");
  }
  return handle.socket.setMulticastLoopback(arg);
};

Socket.prototype.setMulticastInterface = function (this: $Node.DgramSocket, interfaceAddress: string) {
  healthCheck(this);
  validateString(interfaceAddress, "interfaceAddress");
  const handle = this[kStateSymbol].handle;
  if (!handle?.socket) {
    throw new ErrnoException(isIPWithAnyZone(interfaceAddress) ? UV_EBADF : UV_EINVAL, "setMulticastInterface");
  }
  if (!handle.socket.setMulticastInterface(interfaceAddress)) {
    throw new ErrnoException(UV_EINVAL, "setMulticastInterface");
  }
};

// isIP() refuses some names of interfaces, such as "br_lan".
function isIPWithAnyZone(address: unknown) {
  const zone = typeof address === "string" ? StringPrototypeIndexOf.$call(address, "%") : -1;
  return zone === -1 ? isIP(address as string) !== 0 : isIP(StringPrototypeSlice.$call(address, 0, zone)) === 6;
}

function validateMembership(syscall: string, address: unknown, interfaceAddress: unknown) {
  if (!isIPWithAnyZone(address) || (interfaceAddress != null && !isIPWithAnyZone(interfaceAddress))) {
    throw new ErrnoException(UV_EINVAL, syscall);
  }
}

Socket.prototype.addMembership = function (
  this: $Node.DgramSocket,
  multicastAddress: string,
  interfaceAddress?: string,
) {
  healthCheck(this);
  if (!multicastAddress) {
    throw $ERR_MISSING_ARGS("multicastAddress");
  }
  validateMembership("addMembership", multicastAddress, interfaceAddress);
  const { handle, bindState } = this[kStateSymbol];
  if (!handle?.socket) {
    throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
  }
  if (bindState === BIND_STATE_UNBOUND) {
    this.bind({ port: 0, exclusive: true }, null);
  }
  try {
    handle.socket.addMembership(multicastAddress, interfaceAddress ?? undefined);
  } catch (err) {
    throw asErrnoException(err, "addMembership");
  }
};

Socket.prototype.dropMembership = function (
  this: $Node.DgramSocket,
  multicastAddress: string,
  interfaceAddress?: string,
) {
  healthCheck(this);
  if (!multicastAddress) {
    throw $ERR_MISSING_ARGS("multicastAddress");
  }
  validateMembership("dropMembership", multicastAddress, interfaceAddress);
  const { handle } = this[kStateSymbol];
  if (!handle?.socket) {
    throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
  }
  try {
    handle.socket.dropMembership(multicastAddress, interfaceAddress ?? undefined);
  } catch (err) {
    throw asErrnoException(err, "dropMembership");
  }
};

Socket.prototype.addSourceSpecificMembership = function (
  this: $Node.DgramSocket,
  sourceAddress: string,
  groupAddress: string,
  interfaceAddress?: string,
) {
  healthCheck(this);
  validateString(sourceAddress, "sourceAddress");
  validateString(groupAddress, "groupAddress");
  validateMembership("addSourceSpecificMembership", sourceAddress, undefined);
  validateMembership("addSourceSpecificMembership", groupAddress, interfaceAddress);

  const { handle, bindState } = this[kStateSymbol];
  if (!handle?.socket) {
    throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
  }
  if (bindState === BIND_STATE_UNBOUND) {
    this.bind(0);
  }
  try {
    handle.socket.addSourceSpecificMembership(sourceAddress, groupAddress, interfaceAddress ?? undefined);
  } catch (err) {
    throw asErrnoException(err, "addSourceSpecificMembership");
  }
};

Socket.prototype.dropSourceSpecificMembership = function (
  this: $Node.DgramSocket,
  sourceAddress: string,
  groupAddress: string,
  interfaceAddress?: string,
) {
  healthCheck(this);
  validateString(sourceAddress, "sourceAddress");
  validateString(groupAddress, "groupAddress");
  validateMembership("dropSourceSpecificMembership", sourceAddress, undefined);
  validateMembership("dropSourceSpecificMembership", groupAddress, interfaceAddress);

  const { handle, bindState } = this[kStateSymbol];
  if (!handle?.socket) {
    throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
  }
  if (bindState === BIND_STATE_UNBOUND) {
    this.bind(0);
  }
  try {
    handle.socket.dropSourceSpecificMembership(sourceAddress, groupAddress, interfaceAddress ?? undefined);
  } catch (err) {
    throw asErrnoException(err, "dropSourceSpecificMembership");
  }
};

Socket.prototype.ref = function (this: $Node.DgramSocket) {
  activeResources?.setHasRef(this, true);
  this[kStateSymbol].handle?.ref!();
  return this;
};

Socket.prototype.unref = function (this: $Node.DgramSocket) {
  activeResources?.setHasRef(this, false);
  this[kStateSymbol].handle?.unref!();
  return this;
};

Socket.prototype.setRecvBufferSize = function (this: $Node.DgramSocket, size: number) {
  bufferSize(this, size, RECV_BUFFER);
};

Socket.prototype.setSendBufferSize = function (this: $Node.DgramSocket, size: number) {
  bufferSize(this, size, SEND_BUFFER);
};

Socket.prototype.getRecvBufferSize = function (this: $Node.DgramSocket) {
  return bufferSize(this, 0, RECV_BUFFER);
};

Socket.prototype.getSendBufferSize = function (this: $Node.DgramSocket) {
  return bufferSize(this, 0, SEND_BUFFER);
};

Socket.prototype.getSendQueueSize = function (this: $Node.DgramSocket) {
  return this[kStateSymbol].handle!.getSendQueueSize();
};

Socket.prototype.getSendQueueCount = function (this: $Node.DgramSocket) {
  return this[kStateSymbol].handle!.getSendQueueCount();
};

// Deprecated private APIs.
ObjectDefineProperty(Socket.prototype, "_handle", {
  __proto__: null,
  get: deprecate(
    function (this: $Node.DgramSocket) {
      return this[kStateSymbol].handle;
    },
    "Socket.prototype._handle is deprecated",
    "DEP0112",
  ),
  set: deprecate(
    function (this: $Node.DgramSocket, val) {
      this[kStateSymbol].handle = val;
    },
    "Socket.prototype._handle is deprecated",
    "DEP0112",
  ),
});

ObjectDefineProperty(Socket.prototype, "_receiving", {
  __proto__: null,
  get: deprecate(
    function (this: $Node.DgramSocket) {
      return this[kStateSymbol].receiving;
    },
    "Socket.prototype._receiving is deprecated",
    "DEP0112",
  ),
  set: deprecate(
    function (this: $Node.DgramSocket, val) {
      this[kStateSymbol].receiving = val;
    },
    "Socket.prototype._receiving is deprecated",
    "DEP0112",
  ),
});

ObjectDefineProperty(Socket.prototype, "_bindState", {
  __proto__: null,
  get: deprecate(
    function (this: $Node.DgramSocket) {
      return this[kStateSymbol].bindState;
    },
    "Socket.prototype._bindState is deprecated",
    "DEP0112",
  ),
  set: deprecate(
    function (this: $Node.DgramSocket, val) {
      this[kStateSymbol].bindState = val;
    },
    "Socket.prototype._bindState is deprecated",
    "DEP0112",
  ),
});

ObjectDefineProperty(Socket.prototype, "_queue", {
  __proto__: null,
  get: deprecate(
    function (this: $Node.DgramSocket) {
      return this[kStateSymbol].queue;
    },
    "Socket.prototype._queue is deprecated",
    "DEP0112",
  ),
  set: deprecate(
    function (this: $Node.DgramSocket, val) {
      this[kStateSymbol].queue = val;
    },
    "Socket.prototype._queue is deprecated",
    "DEP0112",
  ),
});

ObjectDefineProperty(Socket.prototype, "_reuseAddr", {
  __proto__: null,
  get: deprecate(
    function (this: $Node.DgramSocket) {
      return this[kStateSymbol].reuseAddr;
    },
    "Socket.prototype._reuseAddr is deprecated",
    "DEP0112",
  ),
  set: deprecate(
    function (this: $Node.DgramSocket, val) {
      this[kStateSymbol].reuseAddr = val;
    },
    "Socket.prototype._reuseAddr is deprecated",
    "DEP0112",
  ),
});

function healthCheck(socket: $Node.DgramSocket) {
  if (!socket[kStateSymbol].handle) {
    throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
  }
}

Socket.prototype._healthCheck = deprecate(
  function (this: $Node.DgramSocket) {
    healthCheck(this);
  },
  "Socket.prototype._healthCheck() is deprecated",
  "DEP0112",
);

function stopReceiving(socket: $Node.DgramSocket) {
  const state = socket[kStateSymbol];

  if (!state.receiving) return;

  // state.handle.recvStop();
  state.receiving = false;
}

Socket.prototype._stopReceiving = deprecate(
  function (this: $Node.DgramSocket) {
    stopReceiving(this);
  },
  "Socket.prototype._stopReceiving() is deprecated",
  "DEP0112",
);

export default {
  createSocket,
  Socket: Socket as unknown as $Node.DgramSocketConstructor,
};
