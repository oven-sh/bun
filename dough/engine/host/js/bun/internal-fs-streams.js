// From Bun's src/js/internal/fs/streams by tools/port-node.ts
"use strict";
const { $ERR_FEATURE_UNAVAILABLE_ON_PLATFORM, $ERR_INCOMPATIBLE_OPTION_PAIR, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_METHOD_NOT_IMPLEMENTED, $ERR_OUT_OF_RANGE, $ERR_STREAM_DESTROYED, $isPromise, $min, $natives, $private, $toClass } = require("internal/node-natives");
var kept_internal_bun_url, kept_path, kept_internal_bun_streams_destroy;
var { Readable, Writable, finished } = require("stream"), fs = require("fs"), read, write, fsync, writev, fileHandlePrototypeRead, fileHandlePrototypeWrite, fileHandlePrototypeFsync, fileHandlePrototypeWritev, { FileHandle, kRef, kUnref, kFd } = require("fs/promises")[$private.data], { validateInteger, validateInt32, validateFunction } = require("internal/bun/validators");
var windowsHandleToFd = $natives.windowsHandleToFd, kIsPerformingIO = Symbol("kIsPerformingIO"), kIoDone = Symbol("kIoDone"), kWriteStreamFastPath = Symbol("kWriteStreamFastPath"), kFs = Symbol("kFs");
binding.whenAskedFor(() => ({ read, write, fsync, writev } = fs, void ({
  read: fileHandlePrototypeRead,
  write: fileHandlePrototypeWrite,
  fsync: fileHandlePrototypeFsync,
  writev: fileHandlePrototypeWritev
} = FileHandle.prototype)));
var fileHandleStreamFs = (fh) => ({
  read: fh.read === fileHandlePrototypeRead ? read : function(fd, buf, offset, length, pos, cb) {
    return fh.read(buf, offset, length, pos).then(({ bytesRead, buffer }) => cb(null, bytesRead, buffer), (err) => cb(err, 0, buf));
  },
  write: fh.write === fileHandlePrototypeWrite ? write : function(fd, buffer, offset, length, position, cb) {
    return fh.write(buffer, offset, length, position).then(({ bytesWritten, buffer }) => cb(null, bytesWritten, buffer), (err) => cb(err, 0, buffer));
  },
  writev: fh.writev === fileHandlePrototypeWritev ? writev : void 0,
  fsync: fh.sync === fileHandlePrototypeFsync ? fsync : function(fd, cb) {
    return fh.sync().then(() => cb(), cb);
  },
  close: streamFileHandleClose.bind(fh)
});
function streamFileHandleClose(fd, cb) {
  this[kUnref](), this.close().then(() => cb(), cb);
}
function getValidatedPath(p) {
  if (typeof p !== "string") {
    let path = ((kept_internal_bun_url ??= require.toKeep("internal/bun/url")) ?? require("internal/bun/url")).toPathIfFileURL(p);
    if (typeof path !== "string")
      throw $ERR_INVALID_ARG_TYPE("path", "string or URL", p);
    return path;
  }
  return ((kept_path ??= require.toKeep("path")) ?? require("path")).resolve(p);
}
function copyObject(source) {
  let target = {};
  for (let key in source)
    target[key] = source[key];
  return target;
}
function getStreamOptions(options, defaultOptions = {}) {
  if (options == null || typeof options === "function")
    return defaultOptions;
  if (typeof options === "string") {
    if (options !== "buffer" && !Buffer.isEncoding(options))
      throw $ERR_INVALID_ARG_VALUE("encoding", options, "is invalid encoding");
    return { encoding: options };
  } else if (typeof options !== "object")
    throw $ERR_INVALID_ARG_TYPE("options", ["string", "Object"], options);
  let { encoding, signal = !0 } = options;
  if (encoding && encoding !== "buffer" && !Buffer.isEncoding(encoding))
    throw $ERR_INVALID_ARG_VALUE("encoding", encoding, "is invalid encoding");
  if (signal !== !0 && !signal)
    throw $ERR_INVALID_ARG_TYPE("signal", "AbortSignal", signal);
  return options;
}
function validateWindowsHandle(windowsHandle, fd, customFs) {
  if (fd != null)
    throw $ERR_INCOMPATIBLE_OPTION_PAIR('Option "windowsHandle" cannot be used in combination with option "fd"');
  throw $ERR_FEATURE_UNAVAILABLE_ON_PLATFORM("The feature windowsHandle is unavailable on the current platform, which is being used to run Node.js");
}
function ReadStream(path, options) {
  if (!(this instanceof ReadStream))
    return new ReadStream(path, options);
  options = copyObject(getStreamOptions(options)), options.decodeStrings = !0;
  let { fd, autoClose, fs: customFs, start, end = 1 / 0, windowsHandle } = options;
  if (windowsHandle != null)
    validateWindowsHandle(windowsHandle, fd, customFs), this[kFs] = fs;
  else if (fd == null) {
    this[kFs] = customFs || fs, this.fd = null, this.path = getValidatedPath(path);
    let { flags, mode } = options;
    if (this.flags = flags === void 0 ? "r" : flags, this.mode = mode === void 0 ? 438 : mode, customFs)
      validateFunction(customFs.open, "options.fs.open");
  } else if (typeof options.fd === "number") {
    if (Object.is(fd, -0))
      fd = 0;
    else
      validateInt32(fd, "fd", 0, 2147483647);
    this.fd = fd, this[kFs] = customFs || fs;
  } else if (typeof fd === "object" && fd instanceof FileHandle) {
    if (options.fs)
      throw $ERR_METHOD_NOT_IMPLEMENTED("FileHandle with fs");
    this[kFs] = fileHandleStreamFs(fd), this.fd = fd[kFd], fd[kRef](), fd.on("close", this.close.bind(this));
  } else
    throw $ERR_INVALID_ARG_TYPE("options.fd", "number or FileHandle", fd);
  if (customFs)
    validateFunction(customFs.read, "options.fs.read");
  if ((options.autoDestroy = autoClose === void 0 ? !0 : autoClose) && customFs)
    validateFunction(customFs.close, "options.fs.close");
  if (this.start = start, this.end = end, this.pos = void 0, this.bytesRead = 0, start !== void 0)
    validateInteger(start, "start", 0), this.pos = start;
  if (end === void 0)
    end = 1 / 0;
  else if (end !== 1 / 0) {
    if (validateInteger(end, "end", 0), start !== void 0 && start > end)
      throw $ERR_OUT_OF_RANGE("start", `<= "end" (here: ${end})`, start);
  }
  if (windowsHandle != null)
    this.fd = windowsHandleToFd(windowsHandle);
  return Readable.call(this, options), this;
}
$toClass(ReadStream, "ReadStream", Readable);
var readStreamPrototype = ReadStream.prototype;
Object.defineProperty(readStreamPrototype, "autoClose", {
  get() {
    return this._readableState.autoDestroy;
  },
  set(val) {
    this._readableState.autoDestroy = val;
  }
});
var streamNoop = function open() {};
function streamConstruct(callback) {
  let { fd } = this;
  if (typeof fd === "number") {
    callback();
    return;
  }
  let fastPath = this[kWriteStreamFastPath];
  if (this.open !== streamNoop) {
    let orgEmit = this.emit;
    this.emit = function(...args) {
      if (args[0] === "open")
        this.emit = orgEmit, callback(), orgEmit.apply(this, args);
      else if (args[0] === "error")
        this.emit = orgEmit, callback(args[1]);
      else
        orgEmit.apply(this, args);
    }, this.open();
  } else {
    if (fastPath) {
      callback(), this.emit("open", this.fd), this.emit("ready");
      return;
    }
    this[kFs].open(this.path, this.flags, this.mode, (err, fd) => {
      if (err)
        callback(err);
      else
        this.fd = fd, callback(), this.emit("open", this.fd), this.emit("ready");
    });
  }
}
readStreamPrototype.open = streamNoop;
readStreamPrototype._construct = streamConstruct;
function readChunk(fs, fd, early, n, pos, done) {
  if (fs.read === $natives.fs.quickRead && early === void 0 && typeof fd === "number" && $natives.fs.readChunk(fd, n, pos, (er, buf) => done(er, buf ? buf.length : 0, buf)))
    return;
  fs.read(fd, early ?? Buffer.allocUnsafeSlow(n), 0, n, pos, done);
}
readStreamPrototype._read = function(n) {
  if (n = this.pos !== void 0 ? $min(this.end - this.pos + 1, n) : $min(this.end - this.bytesRead + 1, n), n <= 0) {
    this.push(null);
    return;
  }
  let buf = n <= 1048576 && n % 1 === 0 ? void 0 : Buffer.allocUnsafeSlow(n);
  this[kIsPerformingIO] = !0, readChunk(this[kFs], this.fd, buf, n, this.pos, (er, bytesRead, buf) => {
    if (this[kIsPerformingIO] = !1, this.destroyed) {
      this.emit(kIoDone, er);
      return;
    }
    if (er)
      ((kept_internal_bun_streams_destroy ??= require.toKeep("internal/bun/streams/destroy")) ?? require("internal/bun/streams/destroy")).errorOrDestroy(this, er);
    else if (bytesRead > 0) {
      if (this.pos !== void 0)
        this.pos += bytesRead;
      if (this.bytesRead += bytesRead, bytesRead !== buf.length) {
        let dst = Buffer.allocUnsafeSlow(bytesRead);
        buf.copy(dst, 0, 0, bytesRead), buf = dst;
      }
      this.push(buf);
    } else
      this.push(null);
  });
};
readStreamPrototype._destroy = function(err, cb) {
  if (this[kIsPerformingIO])
    this.once(kIoDone, (er) => close(this, err || er, cb));
  else
    close(this, err, cb);
};
readStreamPrototype.close = function(cb) {
  if (typeof cb === "function")
    finished(this, cb);
  this.destroy();
};
Object.defineProperty(readStreamPrototype, "pending", {
  get() {
    return this.fd == null;
  },
  configurable: !0
});
function close(stream, err, cb) {
  let fastPath = stream[kWriteStreamFastPath];
  if (fastPath && fastPath !== !0) {
    stream.fd = null;
    let maybePromise = fastPath.end(err);
    thenIfPromise(maybePromise, () => {
      cb(err);
    });
    return;
  }
  if (stream.fd == null)
    cb(err);
  else if (stream.flush)
    stream[kFs].fsync(stream.fd, (flushErr) => {
      closeAfterSync(stream, err || flushErr, cb);
    });
  else
    closeAfterSync(stream, err, cb);
}
function closeAfterSync(stream, err, cb) {
  stream[kFs].close(stream.fd, (er) => {
    cb(er || err);
  }), stream.fd = null;
}
function WriteStream(path, options) {
  if (!(this instanceof WriteStream))
    return new WriteStream(path, options);
  let fastPath = options?.[$private.fastPath];
  options = copyObject(getStreamOptions(options)), options.decodeStrings = !0;
  let { fd, autoClose, fs: customFs, start, flush, windowsHandle } = options;
  if (windowsHandle != null)
    validateWindowsHandle(windowsHandle, fd, customFs), this[kFs] = fs;
  else if (fd == null) {
    this[kFs] = customFs || fs, this.fd = null, this.path = fastPath ? path : getValidatedPath(path);
    let { flags, mode } = options;
    if (this.flags = flags === void 0 ? "w" : flags, this.mode = mode === void 0 ? 438 : mode, customFs)
      validateFunction(customFs.open, "options.fs.open");
  } else if (typeof options.fd === "number") {
    if (Object.is(fd, -0))
      fd = 0;
    else
      validateInt32(fd, "fd", 0, 2147483647);
    this.fd = fd, this[kFs] = customFs || fs;
  } else if (typeof fd === "object" && fd instanceof FileHandle) {
    if (options.fs)
      throw $ERR_METHOD_NOT_IMPLEMENTED("FileHandle with fs");
    this[kFs] = customFs = fileHandleStreamFs(fd), fd[kRef](), fd.on("close", this.close.bind(this)), this.fd = fd = fd[kFd];
  } else
    throw $ERR_INVALID_ARG_TYPE("options.fd", "number or FileHandle", fd);
  let autoDestroy = autoClose = options.autoDestroy = autoClose === void 0 ? !0 : autoClose;
  if (customFs) {
    let { write, writev, close, fsync } = customFs;
    if (write)
      validateFunction(write, "options.fs.write");
    if (writev)
      validateFunction(writev, "options.fs.writev");
    if (autoDestroy)
      validateFunction(close, "options.fs.close");
    if (flush)
      validateFunction(fsync, "options.fs.fsync");
    if (!write && !writev)
      throw $ERR_INVALID_ARG_TYPE("options.fs.write", "function", write);
    if (!write)
      this._write = null;
    if (!writev)
      this._writev = null;
  } else
    this._writev = void 0;
  if (flush == null)
    this.flush = !1;
  else {
    if (typeof flush !== "boolean")
      throw $ERR_INVALID_ARG_TYPE("options.flush", "boolean", flush);
    this.flush = flush;
  }
  if (this.start = start, this.pos = void 0, this.bytesWritten = 0, this[kIsPerformingIO] = !1, start !== void 0)
    validateInteger(start, "start", 0), this.pos = start;
  let fastWriter;
  if (fastPath && fd != null)
    try {
      fastWriter = Bun.file(fd).writer();
    } catch {
      fastPath = !1;
    }
  if (fastPath) {
    if (this[kWriteStreamFastPath] = fd != null ? fastWriter : !0, this._write = underscoreWriteFast, this._writev = void 0, this.write = writeFast, this._final = finalFast, fd != null)
      this._construct = void 0;
  }
  if (windowsHandle != null)
    this.fd = windowsHandleToFd(windowsHandle);
  Writable.call(this, options);
  let encoding = options.encoding;
  if (encoding)
    this.setDefaultEncoding(encoding);
  return this;
}
$toClass(WriteStream, "WriteStream", Writable);
var writeStreamPrototype = WriteStream.prototype;
writeStreamPrototype.open = streamNoop;
writeStreamPrototype._construct = streamConstruct;
function writeAll(data, size, pos, cb, retries = 0) {
  this[kFs].write(this.fd, data, 0, size, pos, (er, bytesWritten, buffer) => {
    if (er?.code === "EAGAIN")
      er = null, bytesWritten = 0;
    if (this.destroyed || er)
      return cb(er || $ERR_STREAM_DESTROYED("write"));
    if (this.bytesWritten += bytesWritten, retries = bytesWritten ? 0 : retries + 1, size -= bytesWritten, pos !== void 0)
      pos += bytesWritten;
    if (retries > 5)
      cb(Error("write failed"));
    else if (size)
      writeAll.call(this, buffer.slice(bytesWritten), size, pos, cb, retries);
    else
      cb();
  });
}
function writevAll(chunks, size, pos, cb, retries = 0) {
  this[kFs].writev(this.fd, chunks, this.pos, (er, bytesWritten, buffers) => {
    if (er?.code === "EAGAIN")
      er = null, bytesWritten = 0;
    if (this.destroyed || er)
      return cb(er || $ERR_STREAM_DESTROYED("writev"));
    if (this.bytesWritten += bytesWritten, retries = bytesWritten ? 0 : retries + 1, size -= bytesWritten, pos += bytesWritten, retries > 5)
      cb(Error("writev failed"));
    else if (size)
      writevAll.call(this, [Buffer.concat(buffers).slice(bytesWritten)], size, pos, cb, retries);
    else
      cb();
  });
}
function emitDrain(stream) {
  let state = stream._writableState;
  if (state === void 0 || !(state.ending || state.destroyed))
    stream.emit("drain");
}
function _write(data, encoding, cb) {
  let fileSink = this[kWriteStreamFastPath];
  if (fileSink && fileSink !== !0) {
    let maybePromise = fileSink.write(data);
    if ($isPromise(maybePromise))
      return maybePromise.then(() => {
        emitDrain(this), cb(null);
      }).catch(cb), !1;
    else
      return cb(null), !0;
  } else if (this[kIsPerformingIO] = !0, writeAll.call(this, data, data.length, this.pos, (er) => {
    if (this[kIsPerformingIO] = !1, this.destroyed)
      return cb(er), this.emit(kIoDone, er);
    cb(er);
  }), this.pos !== void 0)
    this.pos += data.length;
}
writeStreamPrototype._write = _write;
function underscoreWriteFast(data, encoding, cb) {
  let fileSink = this[kWriteStreamFastPath];
  if (!fileSink)
    return this._write = _write, this._write(data, encoding, cb);
  try {
    if (fileSink === !0)
      fileSink = this[kWriteStreamFastPath] = Bun.file(this.path).writer(), this.fd = fileSink._getFd();
    let maybePromise = fileSink.write(data);
    if ($isPromise(maybePromise))
      return maybePromise.then(() => {
        if (cb)
          cb(null);
        emitDrain(this);
      }, (err) => {
        if (cb)
          cb(err);
        ((kept_internal_bun_streams_destroy ??= require.toKeep("internal/bun/streams/destroy")) ?? require("internal/bun/streams/destroy")).errorOrDestroy(this, err);
      }), !1;
    else {
      if (cb)
        process.nextTick(cb, null);
      return !0;
    }
  } catch (e) {
    if (cb)
      process.nextTick(cb, e);
    return ((kept_internal_bun_streams_destroy ??= require.toKeep("internal/bun/streams/destroy")) ?? require("internal/bun/streams/destroy")).errorOrDestroy(this, e, !0), !1;
  }
}
function finalFast(cb) {
  let fileSink = this[kWriteStreamFastPath];
  if (!fileSink || fileSink === !0) {
    cb(null);
    return;
  }
  try {
    let maybePromise = fileSink.flush();
    if ($isPromise(maybePromise)) {
      maybePromise.then(() => cb(null), cb);
      return;
    }
  } catch (err) {
    cb(err);
    return;
  }
  cb(null);
}
var writablePrototypeWrite = Writable.prototype.write, kWriteMonkeyPatchDefense = Symbol("!");
function writeFast(data, encoding, cb) {
  if (this[kWriteMonkeyPatchDefense])
    return writablePrototypeWrite.call(this, data, encoding, cb);
  let state = this._writableState;
  if (state !== void 0 && (state.ending || state.destroyed))
    return writablePrototypeWrite.call(this, data, encoding, cb);
  if (typeof encoding === "function")
    cb = encoding, encoding = void 0;
  if (typeof cb !== "function")
    cb = streamNoop;
  let fileSink = this[kWriteStreamFastPath];
  if (fileSink && fileSink !== !0) {
    let maybePromise = fileSink.write(data);
    if ($isPromise(maybePromise))
      return maybePromise.then(() => {
        emitDrain(this), cb(null);
      }, (err) => {
        cb(err), ((kept_internal_bun_streams_destroy ??= require.toKeep("internal/bun/streams/destroy")) ?? require("internal/bun/streams/destroy")).errorOrDestroy(this, err);
      }), !1;
    else
      return cb(null), !0;
  } else {
    let result = this._write(data, encoding, cb);
    if (this.write === writeFast)
      this.write = writablePrototypeWrite;
    else
      this[kWriteMonkeyPatchDefense] = !0;
    return result;
  }
}
writeStreamPrototype._writev = function(data, cb) {
  let len = data.length, chunks = Array(len), size = 0;
  for (let i = 0;i < len; i++) {
    let chunk = data[i].chunk;
    chunks[i] = chunk, size += chunk.length;
  }
  let fileSink = this[kWriteStreamFastPath];
  if (fileSink && fileSink !== !0) {
    let maybePromise = fileSink.write(Buffer.concat(chunks));
    if ($isPromise(maybePromise))
      return maybePromise.then(() => {
        emitDrain(this), cb(null);
      }).catch(cb), !1;
    else
      return cb(null), !0;
  } else if (this[kIsPerformingIO] = !0, writevAll.call(this, chunks, size, this.pos, (er) => {
    if (this[kIsPerformingIO] = !1, this.destroyed)
      return cb(er), this.emit(kIoDone, er);
    cb(er);
  }), this.pos !== void 0)
    this.pos += size;
};
writeStreamPrototype._destroy = function(err, cb) {
  let sink = this[kWriteStreamFastPath];
  if (sink && sink !== !0) {
    let end = sink.end(err);
    if ($isPromise(end)) {
      end.then(() => cb(err), cb);
      return;
    }
  }
  if (this[kIsPerformingIO])
    this.once(kIoDone, (er) => close(this, err || er, cb));
  else
    close(this, err, cb);
};
writeStreamPrototype.close = function(cb) {
  if (cb) {
    if (this.closed) {
      process.nextTick(cb);
      return;
    }
    this.on("close", cb);
  }
  if (!this.autoClose)
    this.on("finish", this.destroy);
  this.end();
};
writeStreamPrototype.destroySoon = writeStreamPrototype.end;
Object.defineProperty(writeStreamPrototype, "autoClose", {
  get() {
    return this._writableState.autoDestroy;
  },
  set(val) {
    this._writableState.autoDestroy = val;
  }
});
Object.defineProperty(writeStreamPrototype, "pending", {
  get() {
    return this.fd === null;
  },
  configurable: !0
});
function thenIfPromise(maybePromise, cb) {
  if ($isPromise(maybePromise))
    maybePromise.then(() => cb(null), cb);
  else
    process.nextTick(cb, null);
}
function writableFromFileSink(fileSink) {
  let w = new WriteStream("", { [$private.fastPath]: !0 });
  return w[kWriteStreamFastPath] = fileSink, w.path = void 0, w;
}
var in_default = {
  ReadStream,
  WriteStream,
  kWriteStreamFastPath,
  writableFromFileSink
};
module.exports = in_default;
