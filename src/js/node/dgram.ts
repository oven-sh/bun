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
const async_id_symbol = Symbol("async_id_symbol");

const {
  throwNotImplemented,
  ErrnoException,
  ExceptionWithHostPort,
  builtinChannel,
  domains,
  kEmptyObject,
  reportUncaughtException,
} = require("internal/shared");
const {
  validateObject,
  validateString,
  validateStringWithoutNullBytes,
  validateNumber,
  validateFunction,
  validatePort,
  validateAbortSignal,
  validateUint32,
} = require("internal/validators");

const { isIP } = require("internal/net/isIP");

const EventEmitter = require("node:events");

const { deprecate } = require("internal/util/deprecate");

const SymbolDispose = Symbol.dispose;
const SymbolAsyncDispose = Symbol.asyncDispose;
const ObjectDefineProperty = Object.defineProperty;
const FunctionPrototypeBind = Function.prototype.bind;

// Mirrors Node's SystemError shape for ERR_SOCKET_BUFFER_SIZE: name
// "SystemError", an enumerable `info` object, errno/syscall accessors that
// read through to it, a "SystemError [ERR_...]" stack header, and a custom
// inspect that renders the accessor values like Node's SystemError does.
class ERR_SOCKET_BUFFER_SIZE extends Error {
  constructor(ctx: { errno: number; code: string; message: string; syscall: string }) {
    super(`Could not get or set buffer size: ${ctx.syscall} returned ${ctx.code} (${ctx.message})`);
    this.code = "ERR_SOCKET_BUFFER_SIZE";
    ObjectDefineProperty(this, "name", {
      value: "SystemError",
      enumerable: false,
      writable: true,
      configurable: true,
    });
    const stack = this.stack;
    if (typeof stack === "string") {
      const rest = stack.indexOf("\n");
      this.stack = `${this.toString()}${rest === -1 ? "" : stack.slice(rest)}`;
    }
    ObjectDefineProperty(this, "info", { value: ctx, enumerable: true, configurable: true, writable: false });
    ObjectDefineProperty(this, "errno", {
      get() {
        return ctx.errno;
      },
      set(value) {
        ctx.errno = value;
      },
      enumerable: true,
      configurable: true,
    });
    ObjectDefineProperty(this, "syscall", {
      get() {
        return ctx.syscall;
      },
      set(value) {
        ctx.syscall = value;
      },
      enumerable: true,
      configurable: true,
    });
  }

  toString() {
    return `${this.name} [${this.code}]: ${this.message}`;
  }

  [Symbol.for("nodejs.util.inspect.custom")](_recurseTimes, ctx) {
    return require("node:util").inspect(this, {
      ...ctx,
      getters: true,
      customInspect: false,
    });
  }
}

// uv_strerror() text for the buffer-size path.
const kUvMessages = {
  __proto__: null,
  EBADF: "bad file descriptor",
  EINVAL: "invalid argument",
  ENOTSOCK: "socket operation on non-socket",
  ENOBUFS: "no buffer space available",
};

function isInt32(value): value is number {
  return value === (value | 0);
}

// libuv-style negative errnos used where Node reports uv error codes (the POSIX
// values match every supported platform; Windows uses libuv's own values).
const UV_EBADF = process.platform === "win32" ? -4083 : -9;
const UV_EINVAL = process.platform === "win32" ? -4071 : -22;
// Unlike the codes above, ECANCELED's number differs across the POSIX
// platforms (Linux 125, Darwin 89, FreeBSD 85) and is a libuv-synthetic
// -4081 on Windows, so it has to come from native.
const UV_ECANCELED: number = $bindgen("node_util_binding.bind.ts", "ecanceledErrorCode");

// Node's --test-udp-no-try-send makes udp_wrap skip uv_udp_try_send so every
// request is counted until its callback runs. Only Node's own tests use it.
const kNoTrySend = Array.prototype.indexOf.$call(process.execArgv, "--test-udp-no-try-send") !== -1;

const openFn = $bindgen("udp_socket.bind.ts", "open") as (options: object) => $Node.UDPSocketHandle | undefined;
const getFdFn = $bindgen("udp_socket.bind.ts", "getFd") as (socket: $Node.UDPSocketHandle) => number;
const addressFamily: (address: string) => number = $bindgen("udp_socket.bind.ts", "addressFamily");
const trySendFn = $bindgen("udp_socket.bind.ts", "trySend") as (
  socket: $Node.UDPSocketHandle,
  data: SendData,
  port: number,
  address: string,
  isIPv6: boolean,
) => number;
const connectFn = $bindgen("udp_socket.bind.ts", "connect") as (
  socket: $Node.UDPSocketHandle,
  address: string,
  port: number,
  isIPv6: boolean,
) => number;
const disconnectFn = $bindgen("udp_socket.bind.ts", "disconnect") as (socket: $Node.UDPSocketHandle) => number;
const getSockNameFn = $bindgen("udp_socket.bind.ts", "getSockName") as (socket: $Node.UDPSocketHandle) => AddressInfo;
const getPeerNameFn = $bindgen("udp_socket.bind.ts", "getPeerName") as (socket: $Node.UDPSocketHandle) => AddressInfo;

function errnoOf(err: any): number {
  const errno = err?.errno;
  if (typeof errno !== "number") throw err;
  return errno;
}

let BlockList: $Node.BlockListConstructor | undefined;
function isBlockList(value: unknown): value is $Node.BlockList {
  BlockList ??= $bindgen("BlockList.bind.ts", "BlockList") as $Node.BlockListConstructor;
  return BlockList.isBlockList(value);
}

// The first to load it sets the worker up.
function loadClusterOfWorker() {
  // Object lists a member from when it is first read. node:cluster, which the primary has no need to load here, reads these two when it loads.
  const { values: _ObjectValues, keys: _ObjectKeys } = Object;
  const { isPrimary, loadChild } = require("internal/cluster/isPrimary");
  return isPrimary ? undefined : loadChild();
}

// placeholder
function defaultTriggerAsyncIdScope<Args extends unknown[], Result>(
  triggerAsyncId: unknown,
  block: (...args: Args) => Result,
  ...args: Args
): Result {
  return block.$apply(null, args);
}

function lookup4(lookup: LookupFunction, address: string | null | undefined, callback: LookupCallback) {
  return lookup(address || "127.0.0.1", 4, callback);
}

function lookup6(lookup: LookupFunction, address: string | null | undefined, callback: LookupCallback) {
  return lookup(address || "::1", 6, callback);
}

type LookupCallback = (err: Error | null, ip: unknown) => void;
// `dns.lookup`, or the `lookup` option.
type LookupFunction = (hostname: string, family: number, callback: LookupCallback) => void;
type SendCallback = (err: Error | null, sent?: number) => void;
type SendData = ArrayBufferView;
type AddressInfo = { address: string; family: string; port: number };
type RemoteInfo = AddressInfo & { size: number };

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
  unrefOnBind: boolean;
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
      [async_id_symbol]?: number;
      bind(
        port?: number | BindOptions | UDPHandle | (() => void) | null,
        address?: string | (() => void) | null,
        callback?: () => void,
      ): this;
      bindSync(options?: { port?: number; address?: string }): AddressInfo;
      connect(port: number, address?: string | ((err?: Error) => void), callback?: (err?: Error) => void): void;
      connectSync(port: number, address?: string | null): void;
      disconnect(): void;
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
      address(): AddressInfo;
      remoteAddress(): AddressInfo;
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
  oncomplete: ((this: SendRequest, err: number, sent: number) => void) | undefined;
  address: string | undefined;
  port: number | undefined;
  callback: SendCallback | undefined;
}

interface QueuedSend {
  data: SendData;
  length: number;
  port: number;
  address: string;
  req: SendRequest;
}

interface UDPHandle {
  socket: $Node.UDPSocketHandle | undefined;
  isIPv6: boolean;
  queueSize: number;
  queueCount: number;
  sendQueue: (QueuedSend | undefined)[] | undefined;
  sendQueueHead: number;
  open: typeof handleOpen;
  send: typeof handleSend;
  trySend: typeof handleTrySend;
  drain: typeof handleDrain;
  getSendQueueSize: typeof handleGetSendQueueSize;
  getSendQueueCount: typeof handleGetSendQueueCount;
  readonly fd: number;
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

function newHandle(type: string, lookup: LookupFunction | undefined) {
  if (lookup === undefined) {
    lookup = defaultLookup;
  } else {
    validateFunction(lookup, "lookup");
  }

  const handle: UDPHandle = {
    socket: undefined,
    isIPv6: type === "udp6",
    // Bytes/requests the kernel has not yet accepted — the uv_udp_send fallback
    // queue. A synchronously accepted send (uv_udp_try_send fast path) never
    // touches these, matching Node.
    queueSize: 0,
    queueCount: 0,
    // Requests the kernel refused (send buffer full): flushed by on_drain.
    sendQueue: undefined,
    // Index of the first not-yet-drained sendQueue entry (see handleDrain).
    sendQueueHead: 0,
    open: handleOpen,
    send: handleSend,
    trySend: handleTrySend,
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

  return handle;
}

// Emits nothing, and throws unless the socket owns `fd` now.
function handleOpen(this: UDPHandle, fd: number) {
  loadClusterOfWorker();
  openDescriptor(this[kOwnerSymbol]!, fd);
  if (!this.socket) throw new ErrnoException(UV_ECANCELED, "open");
}

// Buffer.concat() refuses a buffer that is detached.
function concat(list: SendData[]) {
  let count = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i].byteLength > 0) list[count++] = list[i];
  }
  list.length = count;
  return Buffer.concat(list as Uint8Array[]);
}

// Mirrors the libuv UDP wrap's send(): sentBytes + 1 on synchronous success,
// 0 when queued for the next writable event (callback fires on drain), or a
// negative uv errno. Connected form omits port/address.
function handleSend(
  this: UDPHandle,
  req: SendRequest,
  list: SendData[],
  count: number,
  port: number | boolean,
  address: string = "",
  _hasCallback?: boolean,
) {
  if (typeof port === "boolean") port = 0;

  if (!this.socket) {
    return UV_EBADF;
  }

  const data = count === 1 ? list[0] : concat(list);

  // Don't jump the queue: if earlier requests are still waiting for the kernel
  // to accept them, this one goes behind them (libuv's uv_udp_send order).
  if (this.sendQueue !== undefined) {
    return handleQueueSend(this, data, port, address, req);
  }

  const result = this.trySend(data, port, address);
  if (result < 0) {
    return result;
  }

  if (result === 0) {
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
    if (process.platform !== "win32") this.queueSize += result - 1;
    process.nextTick(completeNoTrySend, this, req, result - 1);
    return 0;
  }

  // uv_udp_try_send fast path: the kernel accepted the datagram and Node's
  // wrap returns bytes+1 without ever creating a uv_udp_send_t, so the queue
  // counters stay untouched.
  return result;
}

function handleTrySend(this: UDPHandle, data: SendData, port: number, address: string) {
  // handleSend() checks for the socket before it sends or queues.
  return trySendFn(this.socket!, data, port, address, this.isIPv6);
}

function completeNoTrySend(handle: UDPHandle, req: SendRequest, sent: number) {
  handle.queueCount -= 1;
  if (process.platform !== "win32") handle.queueSize -= sent;
  if (req && typeof req.oncomplete === "function") req.oncomplete(0, sent);
}

function handleQueueSend(handle: UDPHandle, data: SendData, port: number, address: string, req: SendRequest) {
  // Capture the length once: `data` is a view over the caller's ArrayBuffer,
  // and a detach between enqueue and completion would report byteLength 0,
  // stranding bytes in getSendQueueSize(). libuv captures uv_buf_t.len the
  // same way.
  const length = Buffer.byteLength(data);
  // `data` can follow the length of a resizable buffer.
  data = length ? Buffer.from(data.buffer, data.byteOffset, length) : Buffer.alloc(0);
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
  let head = this.sendQueueHead;
  while (head < queue.length) {
    const entry = queue[head]!;
    const result = this.trySend(entry.data, entry.port, entry.address);
    if (result === 0) {
      // Still full: leave this and everything behind it queued for the next
      // drain (native send has re-armed writable again).
      break;
    }
    queue[head++] = undefined;
    completeQueuedSend(this, entry, result < 0 ? result : 0);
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

function completeQueuedSend(handle: UDPHandle, entry: QueuedSend, err: number) {
  handle.queueCount -= 1;
  handle.queueSize -= entry.length;
  // Next tick, like libuv's uv__udp_run_completed: a throwing or re-entrant
  // callback cannot skip a sibling entry or run inside close()/drain.
  const req = entry.req;
  if (req && typeof req.oncomplete === "function") {
    process.nextTick(runQueuedSendComplete, req, err, entry.length);
  }
}

function runQueuedSendComplete(req: SendRequest, err: number, sent: number) {
  req.oncomplete!(err, sent);
}

function handleGetSendQueueSize(this: UDPHandle) {
  return this.queueSize;
}

function handleGetSendQueueCount(this: UDPHandle) {
  return this.queueCount;
}

// node:domain does not follow the async context here. 'error' is the only way for this to reach a domain.
function reportThrownByListener(self: $Node.DgramSocket, err: unknown) {
  if (!domains.module || self.listenerCount("error") === 0) return reportUncaughtException(err);
  try {
    self.emit("error", err);
  } catch (thrown) {
    reportUncaughtException(thrown);
  }
}

function emitBindError(self: $Node.DgramSocket, err: unknown, domain: $Node.Domain | null | undefined) {
  if (typeof domain?.intercept !== "function" || self.listenerCount("error") > 0) return self.emit("error", err);
  domain.add(self);
  try {
    self.emit("error", err);
  } finally {
    domain.remove(self);
  }
}

function onMessage(nread: number, handle: UDPHandle, buf?: Buffer, rinfo?: RemoteInfo) {
  const self = handle[kOwnerSymbol]!;
  if (nread < 0) {
    return self.emit("error", new ErrnoException(nread, "recvmsg"));
  }
  if (self[kStateSymbol].receiveBlockList?.check(rinfo!.address, rinfo!.family === "IPv6" ? "ipv6" : "ipv4")) {
    return;
  }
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

  // this[async_id_symbol] = handle.getAsyncId();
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
    unrefOnBind: false,
    sharedHandle: undefined,
  };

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
    throw new ERR_SOCKET_BUFFER_SIZE({
      errno: UV_EINVAL,
      code: "EINVAL",
      message: kUvMessages.EINVAL,
      syscall,
    });
  }

  const socket = self[kStateSymbol].handle?.socket;
  if (!socket) {
    // Node reports the libuv failure from the unbound handle's missing fd.
    const code = process.platform === "win32" ? "ENOTSOCK" : "EBADF";
    throw new ERR_SOCKET_BUFFER_SIZE({
      errno: process.platform === "win32" ? -4050 : UV_EBADF,
      code,
      message: kUvMessages[code],
      syscall,
    });
  }

  try {
    return bufferSizeFn(socket, size, buffer === RECV_BUFFER);
  } catch (err: any) {
    throw new ERR_SOCKET_BUFFER_SIZE({
      errno: err.errno,
      code: err.code,
      message: kUvMessages[err.code] ?? err.code,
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

  // The domain of the caller, from when that cannot catch any more.
  let domain: $Node.Domain | null | undefined;
  const cb: unknown = arguments.length && arguments[arguments.length - 1];
  const removeListeners = () => {
    this.removeListener(EventEmitter.errorMonitor, removeListeners);
    this.removeListener("listening", onListening);
  };
  const onListening = () => {
    removeListeners();
    (cb as (this: $Node.DgramSocket) => void).$call(this);
  };
  if (typeof cb === "function") {
    this.on(EventEmitter.errorMonitor, removeListeners);
    this.on("listening", onListening);
  }

  if (port === state.handle && port!.socket) {
    startListening(this);
    return this;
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
        emitBindError(this, new ErrnoException(err, "open"), domain);
      });
      domain = domains.module?.active;
      return this;
    }
    try {
      openDescriptor(this, fd);
    } catch (err) {
      // Node stays in BIND_STATE_BINDING, where send() and then close() wait for good.
      state.bindState = BIND_STATE_UNBOUND;
      removeListeners();
      throw err;
    }
    startListening(this);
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
  state.handle!.lookup!(address, (err, answer) => {
    if (!state.handle) return; // Handle has been closed in the mean time

    if (err) {
      state.bindState = BIND_STATE_UNBOUND;
      emitBindError(this, err, domain);
      return;
    }

    const ip = `${answer}`;
    const portNumber = +(port || 0);
    if (!state.handle) return;

    const onError = (err: number) => {
      const ex = new ExceptionWithHostPort(err, "bind", ip, port);
      state.bindState = BIND_STATE_UNBOUND;
      emitBindError(this, ex, domain);
    };

    // Node converts with ToUint32 and keeps 16 bits, so it binds 4464 for 70000. That is refused here.
    // https://github.com/nodejs/node/blob/v26.12.1/src/udp_wrap.cc#L318-L323
    if (portNumber <= -1 || portNumber >= 0x10000 || !canBind(state, ip)) {
      return onError(UV_EINVAL);
    }

    // SO_REUSEPORT load-balances in the kernel; treat it as exclusive like
    // Node so the cluster does not also share one descriptor.
    if (loadClusterOfWorker()?.isWorker && !exclusive && !state.reusePort) {
      // Non-exclusive binds in a cluster worker go through the primary, which
      // creates (or reuses) one shared descriptor per address/port.
      bindServerHandle(
        this,
        {
          address: ip,
          port: port && portNumber | 0,
          addressType: this.type,
          fd: -1,
          // UV_UDP_IPV6ONLY | UV_UDP_REUSEADDR for the primary's bind of the
          // shared descriptor.
          flags: (state.ipv6Only ? 1 : 0) | (state.reuseAddr ? 4 : 0),
        },
        onError,
      );
      return;
    }

    const bindErr = openSocket(this, { hostname: ip, port: portNumber | 0, flags: bindFlags(state) });
    if (bindErr) return onError(bindErr);
    startListening(this, domain);
  });

  domain = domains.module?.active;
  return this;
};

Socket.prototype.bindSync = function (this: $Node.DgramSocket, options = kEmptyObject) {
  loadClusterOfWorker();
  healthCheck(this);
  validateObject(options, "options");
  const state = this[kStateSymbol];

  if (state.bindState !== BIND_STATE_UNBOUND) throw $ERR_SOCKET_ALREADY_BOUND();

  const port = validatePort(options.port ?? 0, "options.port");
  let { address } = options;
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
  healthCheck(this);

  let err = canBind(state, address)
    ? openSocket(this, { hostname: address, port, flags: bindFlags(state) })
    : UV_EINVAL;
  if (!err && !state.handle!.socket) err = UV_ECANCELED;
  if (err) throw new ExceptionWithHostPort(err, "bind", address, port);

  startReceiving(this);
  process.nextTick(emitListeningNT, this);
  return this.address();
};

function canBind(state: DgramState, ip: string) {
  return state.handle!.isIPv6 ? addressFamily(ip) === 6 : addressFamily(ip) === 4 && !state.ipv6Only;
}

function bindFlags(state: DgramState) {
  let flags = uSockets.LISTEN_DISALLOW_REUSE_PORT_FAILURE;
  if (state.reuseAddr) flags |= uSockets.LISTEN_REUSE_ADDR;
  if (state.ipv6Only) flags |= uSockets.SOCKET_IPV6_ONLY;
  if (state.reusePort) flags |= uSockets.LISTEN_REUSE_PORT;
  return flags;
}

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
    const openErr = openSocket(self, { fd: handle!.sharedFd ?? handle!.fd }, true);
    if (openErr || !state.handle.socket) {
      handle!.close();
      if (openErr) errCb(openErr);
      return;
    }
    state.sharedHandle = handle!;
    handle!.adopted = true;
    startListening(self);
  });
}

// Binds a new socket or adopts a descriptor: 0 or a negative uv errno.
// Script of a disposed Bun.ModuleGraph gets neither a socket nor an error.
function openSocket(
  self: $Node.DgramSocket,
  createOptions: { fd: number | undefined } | { hostname: string; port: number; flags: number },
  isShared?: boolean,
) {
  const state = self[kStateSymbol];
  const handle = state.handle;
  // A getter of the options can close or bind the socket, and a `lookup` can answer twice.
  if (!handle) return UV_EBADF;
  if (handle.socket) return UV_EINVAL;
  const udpOptions: any = {
    __proto__: null,
    ...createOptions,
    socket: {
      data: (_socket: $Node.UDPSocketHandle, data: Buffer, port: number, address: string, flags: { ipv6: boolean }) => {
        // The family is the packet's: bind({ fd }) can adopt a descriptor of the other family than `type`.
        const rinfo = { address, family: flags.ipv6 ? "IPv6" : "IPv4", port, size: data.length };
        try {
          onMessage(rinfo.size, handle, data, rinfo);
        } catch (err) {
          reportThrownByListener(self, err);
        }
      },
      drain: () => {
        handle.drain();
      },
      error: error => {
        // Only an adopted descriptor can have IP_RECVERR. Drop its errqueue-origin
        // ICMP errors while it is unconnected; always emit real
        // recvmmsg failures — the errno namespaces overlap.
        if (error.errqueue === true && state.connectState !== CONNECT_STATE_CONNECTED) {
          return;
        }
        onMessage(errnoOf(error), handle);
      },
    },
  };
  // Private name: a cluster-shared descriptor is read one datagram at a time so workers share the load.
  if (isShared) $putByIdDirectPrivate(udpOptions, "sharedFd", true);
  try {
    handle.socket = openFn(udpOptions);
  } catch (err) {
    return errnoOf(err);
  }
  if (state.unrefOnBind) {
    handle.socket?.unref();
    state.unrefOnBind = false;
  }
  return 0;
}

function openDescriptor(self: $Node.DgramSocket, fd: number) {
  const type = guessHandleType(fd);
  if (type !== "UDP") throw $ERR_INVALID_FD_TYPE(type);
  const err = openSocket(self, { fd });
  if (err) throw new ErrnoException(err, "open");
}

function startReceiving(self: $Node.DgramSocket) {
  const state = self[kStateSymbol];
  state.receiving = true;
  state.bindState = BIND_STATE_BOUND;

  const { recvBufferSize, sendBufferSize } = state;
  if (recvBufferSize) bufferSize(self, recvBufferSize, RECV_BUFFER);
  if (sendBufferSize) bufferSize(self, sendBufferSize, SEND_BUFFER);
}

function startListening(self: $Node.DgramSocket, domain?: $Node.Domain | null) {
  if (!self[kStateSymbol].handle!.socket) return;
  try {
    startReceiving(self);
  } catch (err) {
    // Node throws where nothing can catch it, and close() then waits for 'listening'.
    emitBindError(self, err, domain);
    return;
  }
  self.emit("listening");
}

function emitListeningNT(self: $Node.DgramSocket) {
  if (self[kStateSymbol].handle) self.emit("listening");
}

function emitConnectNT(self: $Node.DgramSocket) {
  if (self[kStateSymbol].handle) self.emit("connect");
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

  if (isSendBlocked(state, address)) throw $ERR_IP_BLOCKED(address);

  const err = connectFn(state.handle!.socket!, address, port, state.handle!.isIPv6);
  if (err) throw new ExceptionWithHostPort(err, "connect", address, port);

  state.connectState = CONNECT_STATE_CONNECTED;
  process.nextTick(emitConnectNT, this);
};

function isSendBlocked(state: DgramState, ip: string) {
  return state.sendBlockList?.check(ip, `ipv${addressFamily(ip)}`);
}

function _connect(this: $Node.DgramSocket, port: number, address: string, callback?: (err?: Error) => void) {
  const state = this[kStateSymbol];
  if (callback) this.once("connect", callback);

  const afterDns = (ex: Error | null, ip: unknown) => {
    defaultTriggerAsyncIdScope(this[async_id_symbol], doConnect, ex, this, `${ip}`, address, port, callback);
  };

  state.handle!.lookup!(address, afterDns);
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

  if (!ex && isSendBlocked(state, ip)) {
    ex = $ERR_IP_BLOCKED(ip);
  }

  if (!ex) {
    const err = connectFn(state.handle.socket!, ip, port, state.handle.isIPv6);
    if (err) ex = new ExceptionWithHostPort(err, "connect", address, port);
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

Socket.prototype.disconnect = function (this: $Node.DgramSocket) {
  const state = this[kStateSymbol];
  if (state.connectState !== CONNECT_STATE_CONNECTED) throw $ERR_SOCKET_DGRAM_NOT_CONNECTED();

  const err = disconnectFn(state.handle!.socket!);
  if (err) throw new ErrnoException(err, "connect");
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
    else if (Buffer.isBuffer(buf)) newlist[i] = buf;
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
    self.once(EventEmitter.errorMonitor, onListenError);
    self.once("listening", onListenSuccess);
  }
  state.queue.push(toEnqueue);
}

function onListenSuccess(this: $Node.DgramSocket) {
  this.removeListener(EventEmitter.errorMonitor, onListenError);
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

  if (!connected) {
    state.handle!.lookup!(address, (ex, ip) => {
      defaultTriggerAsyncIdScope(this[async_id_symbol], doSend, ex, this, `${ip}`, list, address, port, callback);
    });
  } else {
    defaultTriggerAsyncIdScope(this[async_id_symbol], doSend, null, this, undefined, list, address, port, callback);
  }
};

function doSend(
  ex: Error | null,
  self: $Node.DgramSocket,
  ip: string | undefined,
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

  if (ip && isSendBlocked(state, ip)) {
    if (callback) {
      process.nextTick(callback, $ERR_IP_BLOCKED(ip));
    }
    return;
  }

  const req: SendRequest = { oncomplete: callback && afterSend, address, port, callback };
  let err;
  if (port) err = state.handle.send(req, list, list.length, port, ip, !!callback);
  else err = state.handle.send(req, list, list.length, !!callback);

  if (err >= 1) {
    // Synchronous finish. The return code is msg_length + 1 so that we can
    // distinguish between synchronous success and asynchronous success.
    if (callback) process.nextTick(callback, null, err - 1);
    return;
  }

  if (err && callback) {
    // Don't emit as error, dgram_legacy.js compatibility
    process.nextTick(callback, new ExceptionWithHostPort(err, "send", address!, port));
  }
}

function afterSend(this: SendRequest, err: number, sent: number) {
  const callback = this.callback!;
  callback(err ? new ExceptionWithHostPort(err, "send", this.address!, this.port) : null, sent);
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

  const socket = boundSocket(this, "getsockname");
  try {
    return getSockNameFn(socket);
  } catch (err) {
    throw new ErrnoException(errnoOf(err), "getsockname");
  }
};

Socket.prototype.remoteAddress = function (this: $Node.DgramSocket) {
  healthCheck(this);

  const state = this[kStateSymbol];
  if (state.connectState !== CONNECT_STATE_CONNECTED) throw $ERR_SOCKET_DGRAM_NOT_CONNECTED();

  try {
    return getPeerNameFn(state.handle!.socket!);
  } catch (err) {
    throw new ErrnoException(errnoOf(err), "getpeername");
  }
};

// Node's handle has no descriptor until it is bound.
function boundSocket(self: $Node.DgramSocket, syscall: string) {
  const socket = self[kStateSymbol].handle?.socket;
  if (!socket) throw new ErrnoException(UV_EBADF, syscall);
  return socket;
}

Socket.prototype.setBroadcast = function (this: $Node.DgramSocket, arg: boolean) {
  const socket = boundSocket(this, "setBroadcast");
  try {
    socket.setBroadcast(!!arg);
  } catch (err) {
    throw new ErrnoException(errnoOf(err), "setBroadcast");
  }
};

// libuv looks at the range before it looks at the descriptor. Stricter than Node, which takes NaN and 2 ** 32 for 0.
function validateTTL(ttl: number, min: number, syscall: string) {
  validateNumber(ttl, "ttl");
  if (!(Math.trunc(ttl) >= min && ttl < 256)) throw new ErrnoException(UV_EINVAL, syscall);
}

Socket.prototype.setTTL = function (this: $Node.DgramSocket, ttl: number) {
  validateTTL(ttl, 1, "setTTL");

  const socket = boundSocket(this, "setTTL");
  try {
    socket.setTTL(ttl | 0);
  } catch (err) {
    throw new ErrnoException(errnoOf(err), "setTTL");
  }
  return ttl;
};

Socket.prototype.setMulticastTTL = function (this: $Node.DgramSocket, ttl: number) {
  validateTTL(ttl, process.platform === "win32" ? -1 : 0, "setMulticastTTL");

  const socket = boundSocket(this, "setMulticastTTL");
  try {
    socket.setMulticastTTL(ttl | 0);
  } catch (err) {
    throw new ErrnoException(errnoOf(err), "setMulticastTTL");
  }
  return ttl;
};

Socket.prototype.setMulticastLoopback = function (this: $Node.DgramSocket, arg: boolean) {
  const socket = boundSocket(this, "setMulticastLoopback");
  try {
    socket.setMulticastLoopback(!!arg);
  } catch (err) {
    throw new ErrnoException(errnoOf(err), "setMulticastLoopback");
  }
  return arg; // 0.4 compatibility
};

Socket.prototype.setMulticastInterface = function (this: $Node.DgramSocket, interfaceAddress: string) {
  healthCheck(this);
  validateString(interfaceAddress, "interfaceAddress");

  if (!addressFamily(interfaceAddress)) throw new ErrnoException(UV_EINVAL, "setMulticastInterface");
  const socket = boundSocket(this, "setMulticastInterface");
  try {
    socket.setMulticastInterface(interfaceAddress);
  } catch (err) {
    throw new ErrnoException(errnoOf(err), "setMulticastInterface");
  }
};

// libuv binds an unbound handle here without Node knowing, and then bind() and send() fail with EINVAL. This throws instead.
// https://github.com/nodejs/node/blob/v26.12.1/deps/uv/src/unix/udp.c#L1024-L1045
function socketForMembership(
  self: $Node.DgramSocket,
  syscall: string,
  groupAddress: string,
  interfaceAddress: string | undefined,
  sourceAddress: string = groupAddress,
) {
  const family = addressFamily(groupAddress);
  if (
    !family ||
    addressFamily(sourceAddress) !== family ||
    (interfaceAddress !== undefined && addressFamily(interfaceAddress) !== family)
  ) {
    throw new ErrnoException(UV_EINVAL, syscall);
  }
  const socket = self[kStateSymbol].handle?.socket;
  if (!socket) throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
  return socket;
}

function toInterfaceAddress(interfaceAddress: unknown) {
  return interfaceAddress == null ? undefined : `${interfaceAddress}`;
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

  multicastAddress = `${multicastAddress}`;
  interfaceAddress = toInterfaceAddress(interfaceAddress);
  const socket = socketForMembership(this, "addMembership", multicastAddress, interfaceAddress);
  try {
    socket.addMembership(multicastAddress, interfaceAddress);
  } catch (err) {
    throw new ErrnoException(errnoOf(err), "addMembership");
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

  multicastAddress = `${multicastAddress}`;
  interfaceAddress = toInterfaceAddress(interfaceAddress);
  const socket = socketForMembership(this, "dropMembership", multicastAddress, interfaceAddress);
  try {
    socket.dropMembership(multicastAddress, interfaceAddress);
  } catch (err) {
    throw new ErrnoException(errnoOf(err), "dropMembership");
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

  interfaceAddress = toInterfaceAddress(interfaceAddress);
  const socket = socketForMembership(
    this,
    "addSourceSpecificMembership",
    groupAddress,
    interfaceAddress,
    sourceAddress,
  );
  try {
    socket.addSourceSpecificMembership(sourceAddress, groupAddress, interfaceAddress);
  } catch (err) {
    throw new ErrnoException(errnoOf(err), "addSourceSpecificMembership");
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

  interfaceAddress = toInterfaceAddress(interfaceAddress);
  const socket = socketForMembership(
    this,
    "dropSourceSpecificMembership",
    groupAddress,
    interfaceAddress,
    sourceAddress,
  );
  try {
    socket.dropSourceSpecificMembership(sourceAddress, groupAddress, interfaceAddress);
  } catch (err) {
    throw new ErrnoException(errnoOf(err), "dropSourceSpecificMembership");
  }
};

Socket.prototype.ref = function (this: $Node.DgramSocket) {
  const socket = this[kStateSymbol].handle?.socket;

  if (socket) socket.ref();
  // The last ref()/unref() before bind wins, like Node's always-present handle.
  else this[kStateSymbol].unrefOnBind = false;

  return this;
};

Socket.prototype.unref = function (this: $Node.DgramSocket) {
  const socket = this[kStateSymbol].handle?.socket;

  if (socket) {
    socket.unref();
  } else {
    this[kStateSymbol].unrefOnBind = true;
  }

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
