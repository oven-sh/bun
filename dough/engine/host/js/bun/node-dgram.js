// From Bun's src/js/node/dgram by tools/port-node.ts
"use strict";
const { $ERR_BUFFER_OUT_OF_BOUNDS, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_FD_TYPE, $ERR_IP_BLOCKED, $ERR_MISSING_ARGS, $ERR_SOCKET_ALREADY_BOUND, $ERR_SOCKET_BAD_BUFFER_SIZE, $ERR_SOCKET_BAD_TYPE, $ERR_SOCKET_DGRAM_IS_CONNECTED, $ERR_SOCKET_DGRAM_NOT_CONNECTED, $ERR_SOCKET_DGRAM_NOT_RUNNING, $natives, $newPromise, $putByIdDirectPrivate, $rejectPromiseWithFirstResolvingFunctionCallCheck, $resolvePromiseWithFirstResolvingFunctionCallCheck, $toClass } = require("internal/dgram-natives");
var kept_util, kept_internal_bun_cluster_isPrimary, kept_dns, kept_internal_bun_net_errors;
var internalDgram = require("internal/bun/dgram"), { kStateSymbol, guessHandleType } = internalDgram, kOwnerSymbol = Symbol("owner symbol"), async_id_symbol = Symbol("async_id_symbol"), { throwNotImplemented, ErrnoException, ExceptionWithHostPort, builtinChannel } = require("internal/bun/shared"), {
  validateString,
  validateStringWithoutNullBytes,
  validateNumber,
  validateFunction,
  validatePort,
  validateAbortSignal,
  validateUint32
} = require("internal/bun/validators"), { isIP } = require("internal/bun/net/isIP"), EventEmitter = require("events"), { deprecate } = require("internal/bun/util/deprecate"), { dispose: SymbolDispose, asyncDispose: SymbolAsyncDispose } = Symbol, ObjectDefineProperty = Object.defineProperty, FunctionPrototypeBind = Function.prototype.bind;

class ERR_SOCKET_BUFFER_SIZE extends Error {
  constructor(ctx) {
    super(`Could not get or set buffer size: ${ctx.syscall} returned ${ctx.code} (${ctx.message})`);
    this.code = "ERR_SOCKET_BUFFER_SIZE", ObjectDefineProperty(this, "name", {
      value: "SystemError",
      enumerable: !1,
      writable: !0,
      configurable: !0
    });
    let stack = this.stack;
    if (typeof stack === "string") {
      let rest = stack.indexOf(`
`);
      this.stack = `${this.toString()}${rest === -1 ? "" : stack.slice(rest)}`;
    }
    ObjectDefineProperty(this, "info", { value: ctx, enumerable: !0, configurable: !0, writable: !1 }), ObjectDefineProperty(this, "errno", {
      get() {
        return ctx.errno;
      },
      set(value) {
        ctx.errno = value;
      },
      enumerable: !0,
      configurable: !0
    }), ObjectDefineProperty(this, "syscall", {
      get() {
        return ctx.syscall;
      },
      set(value) {
        ctx.syscall = value;
      },
      enumerable: !0,
      configurable: !0
    });
  }
  toString() {
    return `${this.name} [${this.code}]: ${this.message}`;
  }
  [Symbol.for("nodejs.util.inspect.custom")](_recurseTimes, ctx) {
    return ((kept_util ??= require.toKeep("util")) ?? require("util")).inspect(this, {
      ...ctx,
      getters: !0,
      customInspect: !1
    });
  }
}
var kUvErrors = {
  __proto__: null,
  EBADF: [-4083, "bad file descriptor"],
  EINVAL: [-4071, "invalid argument"],
  ENOTSOCK: [-4050, "socket operation on non-socket"],
  ENOBUFS: [-4060, "no buffer space available"]
};
function isInt32(value) {
  return value === (value | 0);
}
var UV_EBADF = -9, UV_EINVAL = -22, UV_ECANCELED = $natives.ecanceledErrorCode, kNoTrySend = Array.prototype.indexOf.call(process.execArgv, "--test-udp-no-try-send") !== -1, getFdFn = $natives.getFd, getSockNameFn = $natives.dgramGetSockNameFd, BlockList;
function isBlockList(value) {
  return BlockList ??= $natives.BlockList, BlockList.isBlockList(value);
}
function loadClusterOfWorker() {
  let { values: _ObjectValues, keys: _ObjectKeys } = Object, { isPrimary, loadChild } = ((kept_internal_bun_cluster_isPrimary ??= require.toKeep("internal/bun/cluster/isPrimary")) ?? require("internal/bun/cluster/isPrimary"));
  return isPrimary ? void 0 : loadChild();
}
function defaultTriggerAsyncIdScope(triggerAsyncId, block, ...args) {
  return block.apply(null, args);
}
function lookup4(lookup, address, callback) {
  return lookup(address || "127.0.0.1", 4, callback);
}
function lookup6(lookup, address, callback) {
  return lookup(address || "::1", 6, callback);
}
function defaultLookup(address, family, callback) {
  if (isIP(address) === family) {
    process.nextTick(callback, null, address, family);
    return;
  }
  return ((kept_dns ??= require.toKeep("dns")) ?? require("dns")).lookup(address, family, callback);
}
function newHandle(type, lookup) {
  if (lookup === void 0)
    lookup = defaultLookup;
  else
    validateFunction(lookup, "lookup");
  let handle = {
    socket: void 0,
    queueSize: 0,
    queueCount: 0,
    sendQueue: void 0,
    sendQueueHead: 0,
    send: handleSend,
    drain: handleDrain,
    getSendQueueSize: handleGetSendQueueSize,
    getSendQueueCount: handleGetSendQueueCount,
    get fd() {
      return this.socket ? getFdFn(this.socket) : -1;
    }
  };
  if (type === "udp4")
    handle.lookup = FunctionPrototypeBind.call(lookup4, handle, lookup);
  else if (type === "udp6")
    handle.lookup = FunctionPrototypeBind.call(lookup6, handle, lookup);
  else
    throw $ERR_SOCKET_BAD_TYPE();
  return handle.onmessage = onMessage, handle;
}
function handleSend(req, list, count, port, address, _hasCallback) {
  if (typeof port === "boolean")
    port = void 0, address = void 0;
  let socket = this.socket;
  if (!socket)
    return UV_EBADF;
  let data;
  if (count === 1) {
    let { buffer, byteOffset, byteLength } = list[0];
    data = new Buffer(buffer).slice(byteOffset).slice(0, byteLength);
  } else
    data = Buffer.concat(list);
  if (this.sendQueue !== void 0)
    return handleQueueSend(this, data, port, address, req);
  let accepted;
  try {
    accepted = port ? socket.send(data, port, address) : socket.send(data);
  } catch (err) {
    return err;
  }
  if (!accepted)
    return handleQueueSend(this, data, port, address, req);
  if (kNoTrySend)
    return this.queueCount += 1, this.queueSize += data.byteLength, process.nextTick(completeNoTrySend, this, req, data.byteLength), 0;
  return data.byteLength + 1;
}
function completeNoTrySend(handle, req, sent) {
  if (handle.queueCount -= 1, handle.queueSize -= sent, req && typeof req.oncomplete === "function")
    req.oncomplete(void 0, sent);
}
function handleQueueSend(handle, data, port, address, req) {
  let length = data.byteLength;
  return handle.sendQueue ??= [], handle.sendQueue.push({ data, length, port, address, req }), handle.queueCount += 1, handle.queueSize += length, 0;
}
function handleDrain() {
  let queue = this.sendQueue;
  if (queue === void 0)
    return;
  let socket = this.socket, head = this.sendQueueHead;
  while (head < queue.length) {
    let entry = queue[head], err, accepted = !1;
    try {
      accepted = entry.port ? socket.send(entry.data, entry.port, entry.address) : socket.send(entry.data);
    } catch (e) {
      err = e;
    }
    if (err === void 0 && !accepted)
      break;
    queue[head++] = void 0, completeQueuedSend(this, entry, err);
  }
  if (head === queue.length)
    this.sendQueue = void 0, this.sendQueueHead = 0;
  else if (head > 256)
    queue.splice(0, head), this.sendQueueHead = 0;
  else
    this.sendQueueHead = head;
}
function completeQueuedSend(handle, entry, err) {
  handle.queueCount -= 1, handle.queueSize -= entry.length;
  let req = entry.req;
  if (req && typeof req.oncomplete === "function")
    process.nextTick(runQueuedSendComplete, req, err, err === void 0 ? entry.length : 0);
}
function runQueuedSendComplete(req, err, sent) {
  req.oncomplete(err, sent);
}
function handleGetSendQueueSize() {
  return this.queueSize;
}
function handleGetSendQueueCount() {
  return this.queueCount;
}
function onMessage(nread, handle, buf, rinfo) {
  let self = handle[kOwnerSymbol];
  if (nread < 0) {
    let error = Error("recvmsg");
    return error.syscall = "recvmsg", error.errno = nread, self.emit("error", error);
  }
  rinfo.size = buf.length, self.emit("message", buf, rinfo);
}
var udpSocketChannel = builtinChannel("udp.socket");
function Socket(type, listener) {
  EventEmitter.call(this);
  let lookup, recvBufferSize, sendBufferSize, receiveBlockList, sendBlockList, options;
  if (type !== null && typeof type === "object") {
    if (options = type, type = options.type, lookup = options.lookup, recvBufferSize = options.recvBufferSize, recvBufferSize)
      validateUint32(recvBufferSize, "options.recvBufferSize");
    if (sendBufferSize = options.sendBufferSize, sendBufferSize)
      validateUint32(sendBufferSize, "options.sendBufferSize");
    if (receiveBlockList = options.receiveBlockList, receiveBlockList && !isBlockList(receiveBlockList))
      throw $ERR_INVALID_ARG_TYPE("options.receiveBlockList", "net.BlockList", receiveBlockList);
    if (sendBlockList = options.sendBlockList, sendBlockList && !isBlockList(sendBlockList))
      throw $ERR_INVALID_ARG_TYPE("options.sendBlockList", "net.BlockList", sendBlockList);
  }
  let handle = newHandle(type, lookup);
  if (handle[kOwnerSymbol] = this, this.type = type, typeof listener === "function")
    this.on("message", listener);
  if (this[kStateSymbol] = {
    handle,
    receiving: !1,
    bindState: 0,
    connectState: 0,
    queue: void 0,
    reuseAddr: options && options.reuseAddr,
    reusePort: options && options.reusePort,
    ipv6Only: options && options.ipv6Only,
    recvBufferSize,
    sendBufferSize,
    receiveBlockList,
    sendBlockList,
    unrefOnBind: !1,
    sharedHandle: void 0
  }, options?.signal !== void 0) {
    let { signal } = options;
    validateAbortSignal(signal, "options.signal");
    let onAborted = () => {
      if (this[kStateSymbol].handle)
        this.close();
    };
    if (signal.aborted)
      onAborted();
    else {
      let disposable = EventEmitter.addAbortListener(signal, onAborted);
      this.once("close", disposable[SymbolDispose]);
    }
  }
  if (udpSocketChannel.hasSubscribers)
    udpSocketChannel.publish({
      socket: this
    });
}
$toClass(Socket, "Socket", EventEmitter);
function createSocket(type, listener) {
  return new Socket(type, listener);
}
var bufferSizeFn = $natives.bufferSize;
function bufferSize(self, size, buffer) {
  if (size >>> 0 !== size)
    throw $ERR_SOCKET_BAD_BUFFER_SIZE();
  let syscall = `uv_${buffer === !0 ? "recv" : "send"}_buffer_size`;
  if (size > 2147483647)
    throw new ERR_SOCKET_BUFFER_SIZE({
      errno: UV_EINVAL,
      code: "EINVAL",
      message: kUvErrors.EINVAL[1],
      syscall
    });
  let socket = self[kStateSymbol].handle?.socket;
  if (!socket)
    throw new ERR_SOCKET_BUFFER_SIZE({
      errno: UV_EBADF,
      code: "EBADF",
      message: kUvErrors.EBADF[1],
      syscall
    });
  try {
    return bufferSizeFn(socket, size, buffer === !0);
  } catch (err) {
    let known = kUvErrors[err.code];
    throw new ERR_SOCKET_BUFFER_SIZE({
      errno: err.errno,
      code: err.code,
      message: known ? known[1] : err.code,
      syscall
    });
  }
}
Socket.prototype.bind = function(port_, address_) {
  let port = typeof port_ === "function" ? null : port_, address = port !== null && typeof port === "object" ? port.address : address_;
  healthCheck(this);
  let state = this[kStateSymbol];
  if (state.bindState !== 0)
    throw $ERR_SOCKET_ALREADY_BOUND();
  if (typeof address === "string")
    validateStringWithoutNullBytes(address, "address");
  state.bindState = 1;
  let cb = arguments.length && arguments[arguments.length - 1];
  if (typeof cb === "function") {
    let removeListeners = function() {
      this.removeListener("error", removeListeners), this.removeListener("listening", onListening);
    }, onListening = function() {
      removeListeners.call(this), cb.call(this);
    };
    this.on("error", removeListeners), this.on("listening", onListening);
  }
  if (port !== null && typeof port === "object" && typeof port.recvStart === "function")
    throwNotImplemented("Socket.prototype.bind(handle)");
  let fd = port !== null && typeof port === "object" ? port.fd : void 0;
  if (isInt32(fd) && fd > 0) {
    let exclusive = !!port.exclusive;
    if (loadClusterOfWorker()?.isWorker && !exclusive)
      return bindServerHandle(this, { address: null, port: null, addressType: this.type, fd, flags: null }, (err) => {
        state.bindState = 0, this.emit("error", new ErrnoException(err, "open"));
      }), this;
    let type = guessHandleType(fd);
    if (type !== "UDP")
      throw $ERR_INVALID_FD_TYPE(type);
    return startBunSocket(this, state, { fd }), this;
  }
  let exclusive = !1;
  if (port !== null && typeof port === "object")
    exclusive = !!port.exclusive, port = port.port;
  else if (typeof address === "function")
    address = "";
  if (!address)
    if (this.type === "udp4")
      address = "0.0.0.0";
    else
      address = "::";
  return state.handle.lookup(address, (err, ip) => {
    if (!state.handle)
      return;
    if (err) {
      state.bindState = 0, this.emit("error", err);
      return;
    }
    let flags = 32 /* LISTEN_DISALLOW_REUSE_PORT_FAILURE */;
    if (state.reuseAddr)
      flags |= 16 /* LISTEN_REUSE_ADDR */;
    if (state.ipv6Only)
      flags |= 8 /* SOCKET_IPV6_ONLY */;
    if (state.reusePort)
      exclusive = !0, flags |= 4 /* LISTEN_REUSE_PORT */;
    if (loadClusterOfWorker()?.isWorker && !exclusive) {
      bindServerHandle(this, {
        address: ip,
        port,
        addressType: this.type,
        fd: -1,
        flags: (state.ipv6Only ? 1 : 0) | (state.reuseAddr ? 4 : 0)
      }, (err) => {
        let ex = new ExceptionWithHostPort(err, "bind", ip, port);
        state.bindState = 0, this.emit("error", ex);
      });
      return;
    }
    startBunSocket(this, state, { hostname: ip, port: port || 0, flags });
  }), this;
};
function bindServerHandle(self, options, errCb) {
  let state = self[kStateSymbol];
  loadClusterOfWorker()._getServer(self, options, (err, handle) => {
    if (err) {
      if (state.handle)
        errCb(err);
      return;
    }
    if (!state.handle)
      return handle.close();
    let closeWrap = handle.close;
    handle.close = function() {
      if (handle.close = closeWrap, state.sharedHandle === handle) {
        if (state.sharedHandle = void 0, state.handle)
          self.close();
      }
      return closeWrap.apply(this, arguments);
    }, state.sharedHandle = handle, handle.adopted = !0, startBunSocket(self, state, { fd: handle.sharedFd ?? handle.fd }, handle);
  });
}
function releaseSharedHandle(state, handle) {
  if (state.sharedHandle === handle)
    state.sharedHandle = void 0;
  handle.adopted = !1, handle.close();
}
function startBunSocket(self, state, createOptions, sharedHandle) {
  try {
    let udpOptions = {
      ...createOptions,
      socket: {
        data: (_socket, data, port, address, flags) => {
          let family = flags?.ipv6 ? "IPv6" : "IPv4";
          if (state.receiveBlockList?.check(address, flags?.ipv6 ? "ipv6" : "ipv4"))
            return;
          self.emit("message", data, {
            port,
            address,
            size: data.length,
            family
          });
        },
        drain: () => {
          handleDrain.call(state.handle);
        },
        error: (error) => {
          if (error?.syscall === "recv") {
            if (error.errqueue === !0 && state.connectState !== 2)
              return;
            error.syscall = "recvmsg", error.message = `recvmsg ${error.code}`, self.emit("error", error);
            return;
          }
          self.emit("error", error);
        }
      }
    };
    if (sharedHandle)
      $putByIdDirectPrivate(udpOptions, "sharedFd", !0);
    Bun.udpSocket(udpOptions).then((socket) => {
      if (!state.handle) {
        socket.close();
        return;
      }
      if (state.unrefOnBind)
        socket.unref(), state.unrefOnBind = !1;
      state.handle.socket = socket, state.receiving = !0, state.bindState = 2;
      let { recvBufferSize, sendBufferSize } = state;
      try {
        if (recvBufferSize)
          bufferSize(self, recvBufferSize, !0);
        if (sendBufferSize)
          bufferSize(self, sendBufferSize, !1);
      } catch (err) {
        self.emit("error", err);
        return;
      }
      self.emit("listening");
    }, (err) => {
      if (state.bindState = 0, sharedHandle)
        releaseSharedHandle(state, sharedHandle);
      self.emit("error", ((kept_internal_bun_net_errors ??= require.toKeep("internal/bun/net/errors")) ?? require("internal/bun/net/errors")).bindException(err, createOptions.hostname, createOptions.port));
    });
  } catch (nativeError) {
    let err = ((kept_internal_bun_net_errors ??= require.toKeep("internal/bun/net/errors")) ?? require("internal/bun/net/errors")).bindException(nativeError, createOptions.hostname, createOptions.port);
    if (state.bindState = 0, sharedHandle)
      releaseSharedHandle(state, sharedHandle);
    else if (createOptions.fd !== void 0)
      throw err;
    self.emit("error", err);
  }
}
Socket.prototype.connect = function(port, address, callback) {
  if (port = validatePort(port, "Port", !1), typeof address === "function")
    callback = address, address = "";
  else if (address === void 0)
    address = "";
  validateStringWithoutNullBytes(address, "address");
  let state = this[kStateSymbol];
  if (state.connectState !== 0)
    throw $ERR_SOCKET_DGRAM_IS_CONNECTED();
  if (state.connectState = 1, state.bindState === 0)
    this.bind({ port: 0, exclusive: !0 }, null);
  if (state.bindState !== 2) {
    enqueue(this, FunctionPrototypeBind.call(_connect, this, port, address, callback));
    return;
  }
  _connect.apply(this, [port, address, callback]);
};
function _connect(port, address, callback) {
  let state = this[kStateSymbol];
  if (callback)
    this.once("connect", callback);
  let afterDns = (ex, ip) => {
    defaultTriggerAsyncIdScope(this[async_id_symbol], doConnect, ex, this, ip, address, port, callback);
  };
  state.handle.lookup(address, afterDns);
}
var connectFn = $natives.connect;
function doConnect(ex, self, ip, address, port, callback) {
  let state = self[kStateSymbol];
  if (!state.handle)
    return;
  if (!ex && state.sendBlockList?.check(ip, `ipv${isIP(ip)}`))
    ex = $ERR_IP_BLOCKED(ip);
  if (!ex)
    try {
      connectFn(state.handle.socket, ip, port);
    } catch (e) {
      ex = e;
    }
  if (ex)
    return state.connectState = 0, process.nextTick(() => {
      if (callback)
        self.removeListener("connect", callback), callback(ex);
      else
        self.emit("error", ex);
    });
  state.connectState = 2, process.nextTick(() => self.emit("connect"));
}
var disconnectFn = $natives.disconnect;
Socket.prototype.disconnect = function() {
  let state = this[kStateSymbol];
  if (state.connectState !== 2)
    throw $ERR_SOCKET_DGRAM_NOT_CONNECTED();
  disconnectFn(state.handle.socket), state.connectState = 0;
};
Socket.prototype.sendto = function(buffer, offset, length, port, address, callback) {
  validateNumber(offset, "offset"), validateNumber(length, "length"), validateNumber(port, "port"), validateString(address, "address"), this.send(buffer, offset, length, port, address, callback);
};
function sliceBuffer(buffer, offset, length) {
  if (typeof buffer === "string")
    buffer = Buffer.from(buffer);
  else if (!ArrayBuffer.isView(buffer))
    throw $ERR_INVALID_ARG_TYPE("buffer", ["string", "Buffer", "TypedArray", "DataView"], buffer);
  if (offset = offset >>> 0, length = length >>> 0, offset > buffer.byteLength)
    throw $ERR_BUFFER_OUT_OF_BOUNDS("offset");
  if (offset + length > buffer.byteLength)
    throw $ERR_BUFFER_OUT_OF_BOUNDS("length");
  return Buffer.from(buffer.buffer, buffer.byteOffset + offset, length);
}
function fixBufferList(list) {
  let newlist = Array(list.length);
  for (let i = 0, l = list.length;i < l; i++) {
    let buf = list[i];
    if (typeof buf === "string")
      newlist[i] = Buffer.from(buf);
    else if (!ArrayBuffer.isView(buf))
      return null;
    else
      newlist[i] = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  return newlist;
}
function enqueue(self, toEnqueue) {
  let state = self[kStateSymbol];
  if (state.queue === void 0)
    state.queue = [], self.once(EventEmitter.errorMonitor, onListenError), self.once("listening", onListenSuccess);
  state.queue.push(toEnqueue);
}
function onListenSuccess() {
  this.removeListener(EventEmitter.errorMonitor, onListenError), clearQueue.call(this);
}
function onListenError(_err) {
  this.removeListener("listening", onListenSuccess), this[kStateSymbol].queue = void 0;
}
function clearQueue() {
  let state = this[kStateSymbol], queue = state.queue;
  state.queue = void 0;
  for (let queueEntry of queue)
    queueEntry();
}
Socket.prototype.send = function(buffer, offset, length, port, address, callback) {
  let list, state = this[kStateSymbol], connected = state.connectState === 2;
  if (!connected)
    if (address || port && typeof port !== "function")
      buffer = sliceBuffer(buffer, offset, length);
    else
      callback = port, port = offset, address = length;
  else {
    if (typeof length === "number") {
      if (buffer = sliceBuffer(buffer, offset, length), typeof port === "function")
        callback = port, port = null;
    } else
      callback = offset;
    if (port || address)
      throw $ERR_SOCKET_DGRAM_IS_CONNECTED();
  }
  if (!Array.isArray(buffer))
    if (typeof buffer === "string")
      list = [Buffer.from(buffer)];
    else if (!ArrayBuffer.isView(buffer))
      throw $ERR_INVALID_ARG_TYPE("buffer", ["string", "Buffer", "TypedArray", "DataView"], buffer);
    else
      list = [buffer];
  else if (!(list = fixBufferList(buffer)))
    throw $ERR_INVALID_ARG_TYPE("buffer list arguments", ["string", "Buffer", "TypedArray", "DataView"], buffer);
  if (!connected)
    port = validatePort(port, "Port", !1);
  if (typeof callback !== "function")
    callback = void 0;
  if (typeof address === "function")
    callback = address, address = void 0;
  else if (address != null)
    validateStringWithoutNullBytes(address, "address");
  if (healthCheck(this), state.bindState === 0)
    this.bind({ port: 0, exclusive: !0 }, null);
  if (list.length === 0)
    list.push(Buffer.alloc(0));
  if (state.bindState !== 2) {
    enqueue(this, FunctionPrototypeBind.call(this.send, this, list, port, address, callback));
    return;
  }
  let afterDns = (ex, ip) => {
    defaultTriggerAsyncIdScope(this[async_id_symbol], doSend, ex, this, ip, list, address, port, callback);
  };
  if (!connected)
    state.handle.lookup(address, afterDns);
  else
    afterDns(null, null);
};
function doSend(ex, self, ip, list, address, port, callback) {
  let state = self[kStateSymbol];
  if (ex) {
    if (typeof callback === "function") {
      process.nextTick(callback, ex);
      return;
    }
    process.nextTick(() => self.emit("error", ex));
    return;
  }
  if (!state.handle)
    return;
  if (ip && state.sendBlockList?.check(ip, `ipv${isIP(ip)}`)) {
    if (callback)
      process.nextTick(callback, $ERR_IP_BLOCKED(ip));
    return;
  }
  let req = { oncomplete: void 0, address, port, callback }, err;
  if (port)
    err = state.handle.send(req, list, list.length, port, ip, !!callback);
  else
    err = state.handle.send(req, list, list.length, !!callback);
  if (typeof err !== "number") {
    if (callback)
      process.nextTick(callback, decorateSendError(err, address, port));
    return;
  }
  if (err >= 1) {
    if (callback)
      process.nextTick(callback, null, err - 1);
    return;
  }
  if (err === 0) {
    req.oncomplete = afterQueuedSend;
    return;
  }
  if (callback)
    process.nextTick(callback, new ExceptionWithHostPort(err, "send", address, port));
}
function afterQueuedSend(err, sent) {
  let callback = this.callback;
  if (!callback)
    return;
  if (err === void 0)
    callback(null, sent);
  else if (typeof err === "number")
    callback(new ExceptionWithHostPort(err, "send", this.address, this.port));
  else
    callback(decorateSendError(err, this.address, this.port));
}
function decorateSendError(err, address, port) {
  if (err.syscall = "send", err.address = address, port)
    err.port = port;
  let details = "";
  if (port && port > 0)
    details = ` ${address}:${port}`;
  else if (address)
    details = ` ${address}`;
  return err.message = `send ${err.code}${details}`, err;
}
Socket.prototype.close = function(callback) {
  let state = this[kStateSymbol], queue = state.queue;
  if (typeof callback === "function")
    this.on("close", callback);
  if (queue !== void 0)
    return queue.push(FunctionPrototypeBind.call(this.close, this)), this;
  healthCheck(this), state.receiving = !1;
  let handle = state.handle;
  if (state.handle.socket?.close(), state.handle = null, handle.sendQueue !== void 0) {
    let { sendQueue: queue, sendQueueHead: head } = handle;
    handle.sendQueue = void 0, handle.sendQueueHead = 0;
    for (let i = head;i < queue.length; i++)
      completeQueuedSend(handle, queue[i], UV_ECANCELED);
  }
  let sharedHandle = state.sharedHandle;
  if (sharedHandle)
    state.sharedHandle = void 0, sharedHandle.close();
  return defaultTriggerAsyncIdScope(this[async_id_symbol], process.nextTick, socketCloseNT, this), this;
};
Socket.prototype[SymbolAsyncDispose] = async function() {
  if (!this[kStateSymbol].handle)
    return;
  let promise = $newPromise();
  return this.close(createAsyncDisposeClosedCallback(promise)), promise;
};
function createAsyncDisposeClosedCallback(promise) {
  return (err) => {
    if (err)
      $rejectPromiseWithFirstResolvingFunctionCallCheck(promise, err);
    else
      $resolvePromiseWithFirstResolvingFunctionCallCheck(promise, void 0);
  };
}
function socketCloseNT(self) {
  self.emit("close");
}
Socket.prototype.address = function() {
  healthCheck(this);
  let socket = this[kStateSymbol].handle.socket;
  if (!socket)
    throw new ErrnoException(UV_EBADF, "getsockname");
  return getSockNameFn(getFdFn(socket));
};
Socket.prototype.remoteAddress = function() {
  healthCheck(this);
  let state = this[kStateSymbol], socket = state.handle.socket;
  if (!socket)
    throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
  if (state.connectState !== 2)
    throw $ERR_SOCKET_DGRAM_NOT_CONNECTED();
  if (!socket.remoteAddress)
    throw $ERR_SOCKET_DGRAM_NOT_CONNECTED();
  return socket.remoteAddress;
};
Socket.prototype.setBroadcast = function(arg) {
  let handle = this[kStateSymbol].handle;
  if (!handle?.socket)
    throw new ErrnoException(UV_EBADF, "setBroadcast");
  return handle.socket.setBroadcast(arg);
};
Socket.prototype.setTTL = function(ttl) {
  validateNumber(ttl, "ttl");
  let handle = this[kStateSymbol].handle;
  if (!handle?.socket)
    throw new ErrnoException(UV_EBADF, "setTTL");
  try {
    handle.socket.setTTL(ttl);
  } catch (err) {
    throw err.syscall = "setTTL", err.message = `setTTL ${err.code}`, err;
  }
  return ttl;
};
Socket.prototype.setMulticastTTL = function(ttl) {
  validateNumber(ttl, "ttl");
  let handle = this[kStateSymbol].handle;
  if (!handle?.socket)
    throw new ErrnoException(UV_EBADF, "setMulticastTTL");
  try {
    handle.socket.setMulticastTTL(ttl);
  } catch (err) {
    throw err.syscall = "setMulticastTTL", err.message = `setMulticastTTL ${err.code}`, err;
  }
  return ttl;
};
Socket.prototype.setMulticastLoopback = function(arg) {
  let handle = this[kStateSymbol].handle;
  if (!handle?.socket)
    throw new ErrnoException(UV_EBADF, "setMulticastLoopback");
  return handle.socket.setMulticastLoopback(arg);
};
Socket.prototype.setMulticastInterface = function(interfaceAddress) {
  validateString(interfaceAddress, "interfaceAddress");
  let handle = this[kStateSymbol].handle;
  if (!handle?.socket)
    throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
  if (!handle.socket.setMulticastInterface(interfaceAddress))
    throw new ErrnoException(UV_EINVAL, "setMulticastInterface");
};
Socket.prototype.addMembership = function(multicastAddress, interfaceAddress) {
  if (!multicastAddress)
    throw $ERR_MISSING_ARGS("multicastAddress");
  if (validateString(multicastAddress, "multicastAddress"), typeof interfaceAddress < "u")
    validateString(interfaceAddress, "interfaceAddress");
  let { handle, bindState } = this[kStateSymbol];
  if (!handle?.socket) {
    if (!isIP(multicastAddress))
      throw new ErrnoException(UV_EINVAL, "addMembership");
    throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
  }
  if (bindState === 0)
    this.bind({ port: 0, exclusive: !0 }, null);
  return handle.socket.addMembership(multicastAddress, interfaceAddress);
};
Socket.prototype.dropMembership = function(multicastAddress, interfaceAddress) {
  if (!multicastAddress)
    throw $ERR_MISSING_ARGS("multicastAddress");
  if (validateString(multicastAddress, "multicastAddress"), typeof interfaceAddress < "u")
    validateString(interfaceAddress, "interfaceAddress");
  let { handle } = this[kStateSymbol];
  if (!handle?.socket) {
    if (!isIP(multicastAddress))
      throw new ErrnoException(UV_EINVAL, "dropMembership");
    throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
  }
  return handle.socket.dropMembership(multicastAddress, interfaceAddress);
};
Socket.prototype.addSourceSpecificMembership = function(sourceAddress, groupAddress, interfaceAddress) {
  if (validateString(sourceAddress, "sourceAddress"), validateString(groupAddress, "groupAddress"), typeof interfaceAddress < "u")
    validateString(interfaceAddress, "interfaceAddress");
  let { handle, bindState } = this[kStateSymbol];
  if (!handle?.socket) {
    if (!isIP(sourceAddress) || !isIP(groupAddress))
      throw new ErrnoException(UV_EINVAL, "addSourceSpecificMembership");
    throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
  }
  if (bindState === 0)
    this.bind(0);
  return handle.socket.addSourceSpecificMembership(sourceAddress, groupAddress, interfaceAddress);
};
Socket.prototype.dropSourceSpecificMembership = function(sourceAddress, groupAddress, interfaceAddress) {
  if (validateString(sourceAddress, "sourceAddress"), validateString(groupAddress, "groupAddress"), typeof interfaceAddress < "u")
    validateString(interfaceAddress, "interfaceAddress");
  let { handle, bindState } = this[kStateSymbol];
  if (!handle?.socket) {
    if (!isIP(sourceAddress) || !isIP(groupAddress))
      throw new ErrnoException(UV_EINVAL, "dropSourceSpecificMembership");
    throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
  }
  if (bindState === 0)
    this.bind(0);
  return handle.socket.dropSourceSpecificMembership(sourceAddress, groupAddress, interfaceAddress);
};
Socket.prototype.ref = function() {
  let socket = this[kStateSymbol].handle?.socket;
  if (socket)
    socket.ref();
  else
    this[kStateSymbol].unrefOnBind = !1;
  return this;
};
Socket.prototype.unref = function() {
  let socket = this[kStateSymbol].handle?.socket;
  if (socket)
    socket.unref();
  else
    this[kStateSymbol].unrefOnBind = !0;
  return this;
};
Socket.prototype.setRecvBufferSize = function(size) {
  bufferSize(this, size, !0);
};
Socket.prototype.setSendBufferSize = function(size) {
  bufferSize(this, size, !1);
};
Socket.prototype.getRecvBufferSize = function() {
  return bufferSize(this, 0, !0);
};
Socket.prototype.getSendBufferSize = function() {
  return bufferSize(this, 0, !1);
};
Socket.prototype.getSendQueueSize = function() {
  return this[kStateSymbol].handle.getSendQueueSize();
};
Socket.prototype.getSendQueueCount = function() {
  return this[kStateSymbol].handle.getSendQueueCount();
};
ObjectDefineProperty(Socket.prototype, "_handle", {
  get: deprecate(function() {
    return this[kStateSymbol].handle;
  }, "Socket.prototype._handle is deprecated", "DEP0112"),
  set: deprecate(function(val) {
    this[kStateSymbol].handle = val;
  }, "Socket.prototype._handle is deprecated", "DEP0112")
});
ObjectDefineProperty(Socket.prototype, "_receiving", {
  get: deprecate(function() {
    return this[kStateSymbol].receiving;
  }, "Socket.prototype._receiving is deprecated", "DEP0112"),
  set: deprecate(function(val) {
    this[kStateSymbol].receiving = val;
  }, "Socket.prototype._receiving is deprecated", "DEP0112")
});
ObjectDefineProperty(Socket.prototype, "_bindState", {
  get: deprecate(function() {
    return this[kStateSymbol].bindState;
  }, "Socket.prototype._bindState is deprecated", "DEP0112"),
  set: deprecate(function(val) {
    this[kStateSymbol].bindState = val;
  }, "Socket.prototype._bindState is deprecated", "DEP0112")
});
ObjectDefineProperty(Socket.prototype, "_queue", {
  get: deprecate(function() {
    return this[kStateSymbol].queue;
  }, "Socket.prototype._queue is deprecated", "DEP0112"),
  set: deprecate(function(val) {
    this[kStateSymbol].queue = val;
  }, "Socket.prototype._queue is deprecated", "DEP0112")
});
ObjectDefineProperty(Socket.prototype, "_reuseAddr", {
  get: deprecate(function() {
    return this[kStateSymbol].reuseAddr;
  }, "Socket.prototype._reuseAddr is deprecated", "DEP0112"),
  set: deprecate(function(val) {
    this[kStateSymbol].reuseAddr = val;
  }, "Socket.prototype._reuseAddr is deprecated", "DEP0112")
});
function healthCheck(socket) {
  if (!socket[kStateSymbol].handle)
    throw $ERR_SOCKET_DGRAM_NOT_RUNNING();
}
Socket.prototype._healthCheck = deprecate(function() {
  healthCheck(this);
}, "Socket.prototype._healthCheck() is deprecated", "DEP0112");
function stopReceiving(socket) {
  let state = socket[kStateSymbol];
  if (!state.receiving)
    return;
  state.receiving = !1;
}
Socket.prototype._stopReceiving = deprecate(function() {
  stopReceiving(this);
}, "Socket.prototype._stopReceiving() is deprecated", "DEP0112");
var in_default = {
  createSocket,
  Socket
};
module.exports = in_default;

// From src/js/node/dgram.ts:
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
