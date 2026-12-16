// A net.Socket whose handle is the program's own and has the methods of Node's StreamBase, as that of handle-thing (spdy).
// https://github.com/nodejs/node/blob/v24.0.0/lib/internal/stream_base_commons.js
const {
  ShutdownWrap,
  WriteWrap,
  kArrayBufferOffset,
  kBytesWritten,
  kLastWriteWasAsync,
  kReadBytesOrError,
  streamBaseState,
} = require("internal/stream_wrap");
const { ErrnoException } = require("internal/shared");
const { owner_symbol } = require("internal/async_hooks_tick").symbols;
const { kDestroyOnRead, kReadStop } = require("internal/net/symbols");
const { kTimeout } = require("internal/timers");
const { UV_ENOTCONN, UV_EOF } = process.binding("uv");

const kLastWriteQueueSize = Symbol("lastWriteQueueSize");
const kBytes = Symbol("bytes");

function noop() {}

function readStop(socket: any, handle: any) {
  handle.reading = false;
  if (socket.destroyed) return;
  const err = handle.readStop();
  if (err) socket.destroy(new ErrnoException(err, "read"));
}

function onStreamRead(this: any, arrayBuffer: ArrayBuffer) {
  const nread = streamBaseState[kReadBytesOrError];
  const socket = this[owner_symbol];
  socket._unrefTimer();

  if (nread > 0 && !socket.destroyed) {
    if (socket[kDestroyOnRead]) return void socket.destroy();
    const wantsMore = socket.push(Buffer.from(arrayBuffer, streamBaseState[kArrayBufferOffset], nread));
    if (!wantsMore) readStop(socket, this);
  } else if (nread === 0) {
  } else if (nread !== UV_EOF) {
    socket.destroy(new ErrnoException(nread, "read"));
  } else if (!socket._readableState.endEmitted) {
    socket.push(null);
    socket.read(0);
  }
}

function onWriteComplete(this: any, status: number) {
  const socket = this.handle[owner_symbol];
  if (status < 0) return this.callback(new ErrnoException(status, "write", this.error));
  if (!socket.destroyed) {
    socket._unrefTimer();
    socket[kLastWriteQueueSize] = 0;
  }
  this.callback(null);
}

function createWriteWrap(handle: any, buffer: unknown, callback: Function) {
  // A handle that was written to before may have left these set.
  streamBaseState[kBytesWritten] = 0;
  streamBaseState[kLastWriteWasAsync] = 0;
  const req = new WriteWrap();
  req.handle = handle;
  req.oncomplete = onWriteComplete;
  req.async = false;
  req.bytes = 0;
  req.buffer = buffer;
  req.callback = callback;
  return req;
}

function afterWriteDispatched(socket: any, req: any, err: number) {
  req.bytes = streamBaseState[kBytesWritten];
  req.async ||= !!streamBaseState[kLastWriteWasAsync];
  if (err !== 0) req.callback(new ErrnoException(err, "write", req.error));
  else if (req.async) socket[kLastWriteQueueSize] = req.bytes;
  else req.callback();
}

function afterShutdown(this: any) {
  this.callback();
}

function closeHandle(socket: any, handle: any, isException: boolean) {
  handle.close(() => {
    socket.emit("close", isException);
    if (socket._handle === handle) detach(socket, handle);
  });
}

function detach(socket: any, handle: any) {
  handle.onread = noop;
  socket._handle = null;
  socket._sockname = null;
}

function getSocketName(handle: any, method: string) {
  const out = {};
  return typeof handle?.[method] === "function" && handle[method](out) === 0 ? out : undefined;
}

const methods = {
  _read(this: any) {
    const handle = this._handle;
    if (!handle || handle.reading) return;
    handle.reading = true;
    const err = handle.readStart();
    if (err) this.destroy(new ErrnoException(err, "read"));
  },

  [kReadStop](this: any) {
    const handle = this._handle;
    if (handle) readStop(this, handle);
  },

  _write(this: any, data: any, encoding: string, callback: Function) {
    const handle = this._handle;
    if (!handle) return callback($ERR_SOCKET_CLOSED());
    this._unrefTimer();
    const req = createWriteWrap(handle, data, callback);
    let err;
    switch (encoding) {
      case "buffer":
        err = handle.writeBuffer(req, data);
        break;
      case "latin1":
      case "binary":
        err = handle.writeLatin1String(req, data);
        break;
      case "utf8":
      case "utf-8":
        err = handle.writeUtf8String(req, data);
        break;
      case "ascii":
        err = handle.writeAsciiString(req, data);
        break;
      case "ucs2":
      case "ucs-2":
      case "utf16le":
      case "utf-16le":
        err = handle.writeUcs2String(req, data);
        break;
      default:
        err = handle.writeBuffer(req, (req.buffer = Buffer.from(data, encoding as BufferEncoding)));
    }
    afterWriteDispatched(this, req, err);
  },

  _writev(this: any, data: any, callback: Function) {
    const handle = this._handle;
    if (!handle) return callback($ERR_SOCKET_CLOSED());
    this._unrefTimer();
    const { allBuffers } = data;
    const chunks: unknown[] = [];
    for (const { chunk, encoding } of data) {
      chunks.push(chunk);
      if (!allBuffers) chunks.push(encoding);
    }
    const req = createWriteWrap(handle, chunks, callback);
    afterWriteDispatched(this, req, handle.writev(req, chunks, allBuffers));
  },

  _final(this: any, callback: Function) {
    const handle = this._handle;
    if (!handle) return callback();
    const req = new ShutdownWrap();
    req.oncomplete = afterShutdown;
    req.handle = handle;
    req.callback = callback;
    const err = handle.shutdown(req);
    if (err === 1 || err === UV_ENOTCONN) callback();
    else if (err !== 0) callback(new ErrnoException(err, "shutdown"));
  },

  _destroy(this: any, exception: Error | null, callback: Function) {
    const handle = this._handle;
    if (!handle) return require("node:net").Socket.prototype._destroy.$call(this, exception, callback);
    clearTimeout(this[kTimeout]);
    const isException = !!exception;
    this[kBytes] = { bytesRead: handle.bytesRead, bytesWritten: handle.bytesWritten };

    if (this.resetAndClosing) {
      this.resetAndClosing = false;
      const err = handle.reset(() => this.emit("close", isException));
      if (err) this.emit("error", new ErrnoException(err, "reset"));
    } else if (this._closeAfterHandlingError) {
      queueMicrotask(() => closeHandle(this, handle, isException));
    } else {
      closeHandle(this, handle, isException);
    }
    if (!this._closeAfterHandlingError) detach(this, handle);
    callback(exception);

    const server = this._server;
    if (server) {
      server._connections--;
      server._emitCloseIfDrained?.();
    }
  },

  _onTimeout(this: any) {
    const last = this[kLastWriteQueueSize];
    const size = this._handle ? this._handle.writeQueueSize : last;
    if (last > 0 && last !== size) {
      this[kLastWriteQueueSize] = size;
      this._unrefTimer();
    } else {
      this.emit("timeout");
    }
  },

  _getpeername(this: any) {
    return (this._peername ??= getSocketName(this._handle, "getpeername")) ?? {};
  },

  _getsockname(this: any) {
    return (this._sockname ??= getSocketName(this._handle, "getsockname")) ?? {};
  },

  // Over a handle of Bun's.
  connect(this: any, ...args: unknown[]) {
    removeStreamBaseMethods(this);
    const handle = this._handle;
    if (handle) {
      detach(this, handle);
      handle.close(noop);
    }
    return require("node:net").Socket.prototype.connect.$apply(this, args);
  },

  ref(this: any) {
    this._handle?.ref?.();
    return this;
  },

  unref(this: any) {
    this._handle?.unref?.();
    return this;
  },
};

function define(socket: object, name: PropertyKey, descriptor: PropertyDescriptor) {
  Object.defineProperty(socket, name, { __proto__: null, configurable: true, ...descriptor } as PropertyDescriptor);
}

function adoptStreamBase(socket: any, handle: any, options: any) {
  const { prototype } = require("node:net").Socket;
  for (const name of Reflect.ownKeys(methods)) {
    if (socket[name] === prototype[name]) define(socket, name, { value: methods[name], writable: true });
  }
  define(socket, "bytesRead", { get: () => (socket._handle ?? socket[kBytes]).bytesRead });
  define(socket, "_bytesDispatched", { get: () => (socket._handle ?? socket[kBytes]).bytesWritten || 0 });
  socket[kLastWriteQueueSize] = 0;
  socket[kBytes] = handle;
  handle[owner_symbol] = socket;
  handle.onread = onStreamRead;

  if (options.readable === false) return;
  if (options.pauseOnCreate) {
    handle.reading = false;
    handle.readStop();
    socket.readableFlowing = false;
  } else if (!options.manualStart) {
    socket.read(0);
  }
}

function removeStreamBaseMethods(socket: any) {
  for (const name of [...Reflect.ownKeys(methods), "bytesRead", "_bytesDispatched"]) {
    if (socket[name] === methods[name] || !(name in methods)) delete socket[name];
  }
}

export default { adoptStreamBase, removeStreamBaseMethods };
