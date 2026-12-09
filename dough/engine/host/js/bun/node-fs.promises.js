// From Bun's src/js/node/fs.promises by tools/port-node.ts
"use strict";
const { $ERR_INTERNAL_ASSERTION, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_STATE, $ERR_INVALID_STATE_TypeError, $ERR_METHOD_NOT_IMPLEMENTED, $ERR_OPERATION_FAILED, $ERR_OUT_OF_RANGE, $createFIFO, $isArray, $isCallable, $isPromise, $isTypedArrayView, $isUndefinedOrNull, $makeAbortError, $private, $processBindingConstants } = require("internal/node-natives");
var kept_internal_bun_url, kept_internal_bun_fs_watch, kept_internal_bun_fs_cp_sync, kept_internal_bun_validators, kept_internal_bun_fs_cp, kept_fs, kept_internal_bun_fs_glob, kept_path, kept_readline, kept_util_types, kept_internal_bun_fs_streams, kept_internal_bun_streams_iter_utils, kept_internal_bun_streams_iter_pull, kept_internal_bun_fs_file_handles, kept_internal_bun_shared;
var types = require("util/types"), EventEmitter = require("events"), fs = binding.fs(), {
  validateInteger,
  validateBoolean,
  validateObject,
  validateAbortSignal,
  validateEncoding
} = require("internal/bun/validators"), constants = $processBindingConstants.fs, PromisePrototypeFinally = Promise.prototype.finally, SymbolAsyncDispose = Symbol.asyncDispose, ObjectFreeze = Object.freeze, kFd = Symbol("kFd"), kRefs = Symbol("kRefs"), kClosePromise = Symbol("kClosePromise"), kCloseResolve = Symbol("kCloseResolve"), kCloseReject = Symbol("kCloseReject"), kRef = Symbol("kRef"), kUnref = Symbol("kUnref"), kTransfer = Symbol("kTransfer"), kTransferList = Symbol("kTransferList"), kDeserialize = Symbol("kDeserialize"), kEmptyObject = ObjectFreeze(Object.create(null)), kFlag = Symbol("kFlag"), kLocked = Symbol("kLocked"), kCloseSync = Symbol("kCloseSync"), SymbolDispose = Symbol.dispose, kIterDefaultChunkSize = 131072, Interface;
function watch(filename, options = {}) {
  if (typeof filename !== "string")
    if (Buffer.isBuffer(filename))
      filename = filename.toString();
    else {
      let path = ((kept_internal_bun_url ??= require.toKeep("internal/bun/url")) ?? require("internal/bun/url")).toPathIfFileURL(filename);
      if (typeof path !== "string")
        throw $ERR_INVALID_ARG_TYPE("filename", ["string", "Buffer", "URL"], filename);
      filename = path;
    }
  let nextEventResolve = null;
  if (typeof options === "string")
    options = { encoding: options };
  let queue = $createFIFO(), ignoreMatcher = ((kept_internal_bun_fs_watch ??= require.toKeep("internal/bun/fs/watch")) ?? require("internal/bun/fs/watch")).createIgnoreMatcher(options?.ignore), signal = options?.signal;
  validateAbortSignal(signal, "options.signal");
  function makeAbortError() {
    return $makeAbortError(void 0, { cause: signal.reason });
  }
  if (signal?.aborted)
    return {
      [Symbol.asyncIterator]() {
        let closed = !1;
        return {
          async next() {
            if (closed)
              return { value: void 0, done: !0 };
            throw closed = !0, makeAbortError();
          },
          return() {
            return closed = !0, { value: void 0, done: !0 };
          }
        };
      }
    };
  let watcher = fs.watch(filename, options || {}, (eventType, filename) => {
    if (eventType !== "close" && eventType !== "error" && filename != null && ignoreMatcher?.(filename))
      return;
    if (queue.push({ __proto__: null, eventType, filename }), nextEventResolve) {
      let resolve = nextEventResolve;
      nextEventResolve = null, resolve();
    }
  });
  function onAbort() {
    if (watcher.close(), nextEventResolve) {
      let resolve = nextEventResolve;
      nextEventResolve = null, resolve();
    }
  }
  signal?.addEventListener("abort", onAbort, { once: !0 });
  function removeAbortListener() {
    signal?.removeEventListener("abort", onAbort);
  }
  return {
    [Symbol.asyncIterator]() {
      let closed = !1;
      return {
        async next() {
          while (!closed) {
            if (signal?.aborted)
              throw closed = !0, makeAbortError();
            let event;
            while (event = queue.shift()) {
              if (event.eventType === "close")
                return closed = !0, removeAbortListener(), { value: void 0, done: !0 };
              if (event.eventType === "error")
                throw closed = !0, watcher.close(), removeAbortListener(), event.filename;
              return { value: event, done: !1 };
            }
            let { promise, resolve } = Promise.withResolvers();
            nextEventResolve = resolve, await promise;
          }
          return { value: void 0, done: !0 };
        },
        return() {
          if (!closed) {
            if (watcher.close(), closed = !0, removeAbortListener(), nextEventResolve) {
              let resolve = nextEventResolve;
              nextEventResolve = null, resolve();
            }
          }
          return { value: void 0, done: !0 };
        }
      };
    }
  };
}
async function cp(src, dest, options) {
  let { validateCpOptions } = ((kept_internal_bun_fs_cp_sync ??= require.toKeep("internal/bun/fs/cp-sync")) ?? require("internal/bun/fs/cp-sync")), { getValidatedFsPath } = ((kept_internal_bun_validators ??= require.toKeep("internal/bun/validators")) ?? require("internal/bun/validators"));
  options = validateCpOptions(options), src = getValidatedFsPath(src, "src"), dest = getValidatedFsPath(dest, "dest");
  let { filter, dereference, preserveTimestamps, verbatimSymlinks, mode, errorOnExist, force, recursive } = options;
  if (!filter && !dereference && !preserveTimestamps && !verbatimSymlinks && !mode && !errorOnExist && force) {
    let { ok, checked } = await ((kept_internal_bun_fs_cp ??= require.toKeep("internal/bun/fs/cp")) ?? require("internal/bun/fs/cp")).tryNativeFastPath(src, dest, options);
    if (ok)
      return fs.cp(src, dest, recursive, errorOnExist, force, mode);
    return ((kept_internal_bun_fs_cp ??= require.toKeep("internal/bun/fs/cp")) ?? require("internal/bun/fs/cp")).cpFn(src, dest, options, checked);
  }
  return ((kept_internal_bun_fs_cp ??= require.toKeep("internal/bun/fs/cp")) ?? require("internal/bun/fs/cp")).cpFn(src, dest, options);
}
function settleFromNodeCallback(resolve, reject, err, value) {
  if (err)
    reject(err);
  else
    resolve(value);
}
async function opendir(dir, options) {
  let { promise, resolve, reject } = Promise.withResolvers();
  return ((kept_fs ??= require.toKeep("fs")) ?? require("fs")).opendir(dir, options, settleFromNodeCallback.bind(null, resolve, reject)), promise;
}
var fileHandleRegistry;
function onFileHandleCollected(held) {
  try {
    fs.closeSync(held.fd);
  } catch {}
  let suffix = held.path !== void 0 ? ` (${held.path})` : "", err = Error(`A FileHandle object was closed during garbage collection. This used to be allowed with a deprecation warning but is now considered an error. Please close FileHandle objects explicitly. File descriptor: ${held.fd}${suffix}`);
  err.code = "ERR_INVALID_STATE", process.nextTick(() => {
    throw err;
  });
}
var private_symbols = {
  kRef,
  kUnref,
  kFd,
  kTransfer,
  kTransferList,
  kDeserialize,
  FileHandle: null
}, _readFile = fs.readFile.bind(fs), _writeFile = fs.writeFile.bind(fs), _appendFile = fs.appendFile.bind(fs);
async function withHandle(fn, handle, args) {
  try {
    return await fn(handle[kFd], ...args);
  } finally {
    handle[kFd];
  }
}
function writeFileTo(fdOrPath, ...args) {
  if (!$isTypedArrayView(args[0]) && typeof args[0] !== "string" && ($isCallable(args[0]?.[Symbol.iterator]) || $isCallable(args[0]?.[Symbol.asyncIterator])))
    return writeFileAsyncIterator(fdOrPath, ...args);
  return _writeFile(fdOrPath, ...args);
}
async function* glob(pattern, options) {
  yield* new (((kept_internal_bun_fs_glob ??= require.toKeep("internal/bun/fs/glob")) ?? require("internal/bun/fs/glob"))).Glob(pattern, options).glob();
}
var exports = {
  access: asyncWrap(fs.access, "access"),
  appendFile: async function(fileHandleOrFdOrPath, ...args) {
    if (fileHandleOrFdOrPath?.[kFd] !== void 0)
      return withHandle(_appendFile, fileHandleOrFdOrPath, args);
    return _appendFile(fileHandleOrFdOrPath, ...args);
  },
  close: asyncWrap(fs.close, "close"),
  copyFile: asyncWrap(fs.copyFile, "copyFile"),
  cp,
  exists: async function exists() {
    try {
      return await fs.exists.apply(fs, arguments);
    } catch {
      return !1;
    }
  },
  chown: asyncWrap(fs.chown, "chown"),
  chmod: asyncWrap(fs.chmod, "chmod"),
  fchmod: asyncWrap(fs.fchmod, "fchmod"),
  fchown: asyncWrap(fs.fchown, "fchown"),
  fstat: asyncWrap(fs.fstat, "fstat"),
  fsync: asyncWrap(fs.fsync, "fsync"),
  fdatasync: asyncWrap(fs.fdatasync, "fdatasync"),
  ftruncate: asyncWrap(fs.ftruncate, "ftruncate"),
  futimes: asyncWrap(fs.futimes, "futimes"),
  glob,
  lchmod: constants.O_SYMLINK !== void 0 ? asyncWrap(fs.lchmod, "lchmod") : async function lchmod(_path, _mode) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("lchmod()");
  },
  lchown: asyncWrap(fs.lchown, "lchown"),
  link: asyncWrap(fs.link, "link"),
  lstat: asyncWrap(fs.lstat, "lstat"),
  mkdir: asyncWrap(fs.mkdir, "mkdir"),
  mkdtemp: asyncWrap(fs.mkdtemp, "mkdtemp"),
  mkdtempDisposable: async function mkdtempDisposable(prefix, options) {
    let path = await fs.mkdtemp(prefix, options), fullPath = ((kept_path ??= require.toKeep("path")) ?? require("path")).resolve(path);
    async function remove() {
      await fs.rm(fullPath, { recursive: !0, force: !0 });
    }
    return { path, remove, [Symbol.asyncDispose]: remove };
  },
  statfs: asyncWrap(fs.statfs, "statfs"),
  open: async (path, flags = "r", mode = 438) => {
    let pathForDiag = typeof path === "string" ? path : path == null ? void 0 : String(path);
    return new private_symbols.FileHandle(await fs.open(path, flags, mode), flags, pathForDiag);
  },
  read: asyncWrap(fs.read, "read"),
  write: asyncWrap(fs.write, "write"),
  readdir: asyncWrap(fs.readdir, "readdir"),
  readFile: async function(fileHandleOrFdOrPath, ...args) {
    if (fileHandleOrFdOrPath?.[kFd] !== void 0)
      return withHandle(_readFile, fileHandleOrFdOrPath, args);
    return _readFile(fileHandleOrFdOrPath, ...args);
  },
  writeFile: async function(fileHandleOrFdOrPath, ...args) {
    if (fileHandleOrFdOrPath?.[kFd] !== void 0)
      return withHandle(writeFileTo, fileHandleOrFdOrPath, args);
    return writeFileTo(fileHandleOrFdOrPath, ...args);
  },
  readlink: asyncWrap(fs.readlink, "readlink"),
  realpath: asyncWrap(fs.realpathNative, "realpath"),
  rename: asyncWrap(fs.rename, "rename"),
  stat: asyncWrap(fs.stat, "stat"),
  symlink: asyncWrap(fs.symlink, "symlink"),
  truncate: asyncWrap(fs.truncate, "truncate"),
  unlink: asyncWrap(fs.unlink, "unlink"),
  utimes: asyncWrap(fs.utimes, "utimes"),
  lutimes: asyncWrap(fs.lutimes, "lutimes"),
  rm: async function rm(path, options) {
    if (typeof options === "object" && options !== null)
      options = { ...options };
    if (!options?.recursive) {
      let stats;
      try {
        stats = await fs.lstat(path);
      } catch {}
      if (stats?.isDirectory())
        throw ((kept_internal_bun_fs_cp_sync ??= require.toKeep("internal/bun/fs/cp-sync")) ?? require("internal/bun/fs/cp-sync")).fsEisdirError({
          code: "EISDIR",
          message: "is a directory",
          path,
          syscall: "rm",
          errno: $processBindingConstants.os.errno.EISDIR
        });
    }
    return fs.rm(path, options);
  },
  rmdir: async function rmdir(path, options) {
    if (options?.recursive)
      return exports.rm(path, options);
    return fs.rmdir(path, options);
  },
  writev: async (fd, buffers, position) => {
    var bytesWritten = await fs.writev(fd, buffers, position);
    return {
      bytesWritten,
      buffers
    };
  },
  readv: async (fd, buffers, position) => {
    var bytesRead = await fs.readv(fd, buffers, position);
    return {
      bytesRead,
      buffers
    };
  },
  constants,
  watch,
  opendir,
  [$private.data]: binding.fileHandles = private_symbols
}, in_default = exports;
function asyncWrap(fn, name) {
  let wrapped = async function(...args) {
    return fn.apply(fs, args);
  };
  return Object.defineProperty(wrapped, "name", { value: name }), Object.defineProperty(wrapped, "length", { value: fn.length }), wrapped;
}
{
  let {
    writeFile,
    readFile,
    fchmod,
    fchown,
    fdatasync,
    fsync,
    read,
    readv,
    fstat,
    ftruncate,
    futimes,
    write,
    writev,
    close
  } = exports, isArrayBufferView;

  class FileHandle extends EventEmitter {
    constructor(fd, flag, path) {
      super();
      if (this[kFd] = fd ? fd : -1, this[kRefs] = 1, this[kClosePromise] = null, this[kFlag] = flag, this[kFd] !== -1)
        (fileHandleRegistry ??= new FinalizationRegistry(onFileHandleCollected)).register(this, { fd, path }, this);
    }
    getAsyncId() {
      throw Error("BUN TODO FileHandle.getAsyncId");
    }
    get fd() {
      return this[kFd];
    }
    [kCloseResolve];
    [kFd];
    [kFlag];
    [kClosePromise];
    [kRefs];
    [Symbol("messaging_transfer_symbol")]() {}
    async appendFile(data, options) {
      let fd = this[kFd];
      throwEBADFIfNecessary("writeFile", fd);
      let encoding = "utf8", flush = !1;
      if (options == null || typeof options === "function")
        ;
      else if (typeof options === "string")
        encoding = options;
      else
        encoding = options?.encoding ?? encoding, flush = options?.flush ?? flush;
      try {
        return this[kRef](), await writeFile(fd, data, { encoding, flush, flag: this[kFlag] });
      } finally {
        this[kUnref]();
      }
    }
    async chmod(mode) {
      let fd = this[kFd];
      throwEBADFIfNecessary("fchmod", fd);
      try {
        return this[kRef](), await fchmod(fd, mode);
      } finally {
        this[kUnref]();
      }
    }
    async chown(uid, gid) {
      let fd = this[kFd];
      throwEBADFIfNecessary("fchown", fd);
      try {
        return this[kRef](), await fchown(fd, uid, gid);
      } finally {
        this[kUnref]();
      }
    }
    async datasync() {
      let fd = this[kFd];
      throwEBADFIfNecessary("fdatasync", fd);
      try {
        return this[kRef](), await fdatasync(fd);
      } finally {
        this[kUnref]();
      }
    }
    async sync() {
      let fd = this[kFd];
      throwEBADFIfNecessary("fsync", fd);
      try {
        return this[kRef](), await fsync(fd);
      } finally {
        this[kUnref]();
      }
    }
    async read(bufferOrParams, offset, length, position) {
      let fd = this[kFd];
      throwEBADFIfNecessary("read", fd);
      let buffer = bufferOrParams;
      if (!types.isArrayBufferView(buffer)) {
        if (bufferOrParams !== void 0) {
          if (typeof bufferOrParams !== "object" || $isArray(bufferOrParams))
            throw $ERR_INVALID_ARG_TYPE("options", "object", bufferOrParams);
        }
        ({
          buffer = Buffer.alloc(16384),
          offset = 0,
          length = buffer.byteLength - offset,
          position = null
        } = bufferOrParams ?? kEmptyObject);
      }
      if (offset !== null && typeof offset === "object")
        ({ offset = 0, length = buffer?.byteLength - offset, position = null } = offset);
      if (offset == null)
        offset = 0;
      else
        validateInteger(offset, "offset", 0);
      length ??= buffer?.byteLength - offset;
      try {
        this[kRef]();
        let bytesRead = await read(fd, buffer, offset, length, position);
        return { buffer, bytesRead };
      } finally {
        this[kUnref]();
      }
    }
    async readv(buffers, position) {
      let fd = this[kFd];
      throwEBADFIfNecessary("readv", fd);
      try {
        return this[kRef](), await readv(fd, buffers, position);
      } finally {
        this[kUnref]();
      }
    }
    async readFile(options) {
      let fd = this[kFd];
      throwEBADFIfNecessary("readFile", fd);
      try {
        return this[kRef](), await readFile(fd, options);
      } finally {
        this[kUnref]();
      }
    }
    readLines(options = void 0) {
      if (Interface === void 0)
        Interface = ((kept_readline ??= require.toKeep("readline")) ?? require("readline")).Interface;
      return new Interface({
        input: this.createReadStream(options),
        crlfDelay: 1 / 0
      });
    }
    async stat(options) {
      let fd = this[kFd];
      throwEBADFIfNecessary("fstat", fd);
      try {
        return this[kRef](), await fstat(fd, options);
      } finally {
        this[kUnref]();
      }
    }
    async truncate(len = 0) {
      let fd = this[kFd];
      throwEBADFIfNecessary("ftruncate", fd);
      try {
        return this[kRef](), await ftruncate(fd, len);
      } finally {
        this[kUnref]();
      }
    }
    async utimes(atime, mtime) {
      let fd = this[kFd];
      throwEBADFIfNecessary("futimes", fd);
      try {
        return this[kRef](), await futimes(fd, atime, mtime);
      } finally {
        this[kUnref]();
      }
    }
    async write(buffer, offset, length, position) {
      let fd = this[kFd];
      if (throwEBADFIfNecessary("write", fd), buffer?.byteLength === 0)
        return { __proto__: null, bytesWritten: 0, buffer };
      if (isArrayBufferView ??= ((kept_util_types ??= require.toKeep("util/types")) ?? require("util/types")).isArrayBufferView, isArrayBufferView(buffer)) {
        if (typeof offset === "object")
          ({ offset = 0, length = buffer.byteLength - offset, position = null } = offset ?? kEmptyObject);
        if (offset == null)
          offset = 0;
        if (typeof length !== "number")
          length = buffer.byteLength - offset;
        if (typeof position !== "number")
          position = null;
      } else {
        if (typeof buffer !== "string")
          throw $ERR_INVALID_ARG_TYPE("buffer", ["string", "Buffer", "TypedArray", "DataView"], buffer);
        validateEncoding(buffer, length);
      }
      try {
        return this[kRef](), {
          buffer,
          bytesWritten: await write(fd, buffer, offset, length, position)
        };
      } finally {
        this[kUnref]();
      }
    }
    async writev(buffers, position) {
      let fd = this[kFd];
      throwEBADFIfNecessary("writev", fd);
      try {
        return this[kRef](), await writev(fd, buffers, position);
      } finally {
        this[kUnref]();
      }
    }
    async writeFile(data, options = "utf8") {
      let fd = this[kFd];
      throwEBADFIfNecessary("writeFile", fd);
      let encoding = "utf8", signal = void 0;
      if (options == null || typeof options === "function")
        ;
      else if (typeof options === "string")
        encoding = options;
      else
        encoding = options?.encoding ?? encoding, signal = options?.signal ?? void 0;
      try {
        return this[kRef](), await writeFile(fd, data, {
          encoding,
          flag: this[kFlag],
          signal
        });
      } finally {
        this[kUnref]();
      }
    }
    async close() {
      let fd = this[kFd];
      if (fd === -1)
        return Promise.resolve();
      if (this[kClosePromise])
        return this[kClosePromise];
      if (fileHandleRegistry?.unregister(this), --this[kRefs] === 0)
        this[kFd] = -1, this[kClosePromise] = PromisePrototypeFinally.call(close(fd), () => {
          this[kClosePromise] = void 0;
        });
      else
        this[kClosePromise] = PromisePrototypeFinally.call(new Promise((resolve, reject) => {
          this[kCloseResolve] = resolve, this[kCloseReject] = reject;
        }), () => {
          this[kClosePromise] = void 0, this[kCloseReject] = void 0, this[kCloseResolve] = void 0;
        });
      return this.emit("close"), this[kClosePromise];
    }
    async[SymbolAsyncDispose]() {
      return this.close();
    }
    readableWebStream(options = kEmptyObject) {
      if (this[kFd] === -1)
        throw $ERR_INVALID_STATE("The FileHandle is closed");
      if (this[kClosePromise])
        throw $ERR_INVALID_STATE("The FileHandle is closing");
      if (this[kLocked])
        throw $ERR_INVALID_STATE("The FileHandle is locked");
      this[kLocked] = !0, validateObject(options, "options");
      let { type = "bytes", autoClose = !1 } = options;
      if (validateBoolean(autoClose, "options.autoClose"), type !== "bytes")
        process.emitWarning('A non-"bytes" options.type has no effect. A byte-oriented steam is always created.', "ExperimentalWarning");
      let handle = this, controllerRef, done = !1;
      async function ondone() {
        if (done)
          return;
        if (done = !0, handle.removeListener("close", onFileHandleClose), handle[kUnref](), autoClose)
          await handle.close();
      }
      function onFileHandleClose() {
        if (done)
          return;
        try {
          controllerRef?.close();
        } catch {}
        try {
          controllerRef?.byobRequest?.respond(0);
        } catch {}
        ondone();
      }
      let readable = new ReadableStream({
        type: "bytes",
        autoAllocateChunkSize: 16384,
        start(controller) {
          controllerRef = controller;
        },
        async pull(controller) {
          let request = controller.byobRequest;
          if (request === null)
            return;
          let view = request.view, bytesRead;
          try {
            ({ bytesRead } = await handle.read(view, view.byteOffset, view.byteLength));
          } catch (err) {
            if (done)
              return;
            throw await ondone(), err;
          }
          if (done)
            return;
          if (bytesRead === 0)
            controller.close(), await ondone();
          controller.byobRequest.respond(bytesRead);
        },
        async cancel() {
          await ondone();
        }
      });
      return this[kRef](), this.once("close", onFileHandleClose), readable;
    }
    createReadStream(options = kEmptyObject) {
      let fd = this[kFd];
      return throwEBADFIfNecessary("createReadStream", fd), new (((kept_internal_bun_fs_streams ??= require.toKeep("internal/bun/fs/streams")) ?? require("internal/bun/fs/streams"))).ReadStream(void 0, {
        highWaterMark: 65536,
        ...options,
        fd: this
      });
    }
    createWriteStream(options = kEmptyObject) {
      let fd = this[kFd];
      return throwEBADFIfNecessary("createWriteStream", fd), new (((kept_internal_bun_fs_streams ??= require.toKeep("internal/bun/fs/streams")) ?? require("internal/bun/fs/streams"))).WriteStream(void 0, {
        highWaterMark: 65536,
        ...options,
        fd: this
      });
    }
    pull(...args) {
      if (this[kFd] === -1)
        throw $ERR_INVALID_STATE("The FileHandle is closed");
      if (this[kClosePromise])
        throw $ERR_INVALID_STATE("The FileHandle is closing");
      if (this[kLocked])
        throw $ERR_INVALID_STATE("The FileHandle is locked");
      let { parsePullArgs } = ((kept_internal_bun_streams_iter_utils ??= require.toKeep("internal/bun/streams/iter/utils")) ?? require("internal/bun/streams/iter/utils")), { transforms, options = kEmptyObject } = parsePullArgs(args), { autoClose = !1, chunkSize: readSize = kIterDefaultChunkSize, signal } = options, { start: pos = -1, limit: remaining = -1 } = options, handle = this, fd = this[kFd];
      if (validateBoolean(autoClose, "options.autoClose"), pos !== -1)
        validateInteger(pos, "options.start", 0);
      if (remaining !== -1)
        validateInteger(remaining, "options.limit", 1);
      if (readSize !== void 0)
        validateInteger(readSize, "options.chunkSize", 1);
      if (signal !== void 0)
        validateAbortSignal(signal, "options.signal");
      if (signal?.aborted)
        return {
          __proto__: null,
          [Symbol.asyncIterator]() {
            let done = !1;
            return {
              __proto__: null,
              async next() {
                if (done)
                  return { value: void 0, done: !0 };
                if (done = !0, autoClose)
                  await handle.close();
                throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");
              },
              async return() {
                if (!done) {
                  if (done = !0, autoClose)
                    await handle.close();
                }
                return { value: void 0, done: !0 };
              }
            };
          }
        };
      this[kLocked] = !0;
      let source = {
        __proto__: null,
        async* [Symbol.asyncIterator]() {
          if (handle[kFd] === -1)
            throw $ERR_INVALID_STATE("The FileHandle is closed");
          handle[kRef]();
          try {
            while (remaining !== 0) {
              if (signal?.aborted)
                throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");
              let toRead = remaining > 0 ? Math.min(readSize, remaining) : readSize, buf = Buffer.allocUnsafe(toRead), bytesRead = await read(fd, buf, 0, toRead, pos >= 0 ? pos : null) || 0;
              if (bytesRead === 0)
                break;
              if (pos >= 0)
                pos += bytesRead;
              if (remaining > 0)
                remaining -= bytesRead;
              yield [bytesRead < toRead ? buf.subarray(0, bytesRead) : buf];
            }
          } finally {
            if (handle[kLocked] = !1, handle[kUnref](), autoClose)
              await handle.close();
          }
        }
      };
      if (transforms.length > 0) {
        let pullArgs = [...transforms];
        if (options)
          pullArgs.push(options);
        return ((kept_internal_bun_streams_iter_pull ??= require.toKeep("internal/bun/streams/iter/pull")) ?? require("internal/bun/streams/iter/pull")).pull(source, ...pullArgs);
      }
      return source;
    }
    pullSync(...args) {
      if (this[kFd] === -1)
        throw $ERR_INVALID_STATE("The FileHandle is closed");
      if (this[kClosePromise])
        throw $ERR_INVALID_STATE("The FileHandle is closing");
      if (this[kLocked])
        throw $ERR_INVALID_STATE("The FileHandle is locked");
      let { parsePullArgs } = ((kept_internal_bun_streams_iter_utils ??= require.toKeep("internal/bun/streams/iter/utils")) ?? require("internal/bun/streams/iter/utils")), { transforms, options = kEmptyObject } = parsePullArgs(args), { autoClose = !1, chunkSize: readSize = kIterDefaultChunkSize } = options, { start: pos = -1, limit: remaining = -1 } = options, handle = this, fd = this[kFd];
      if (validateBoolean(autoClose, "options.autoClose"), pos !== -1)
        validateInteger(pos, "options.start", 0);
      if (remaining !== -1)
        validateInteger(remaining, "options.limit", 1);
      if (readSize !== void 0)
        validateInteger(readSize, "options.chunkSize", 1);
      this[kLocked] = !0;
      let fsSync = ((kept_fs ??= require.toKeep("fs")) ?? require("fs")), source = {
        __proto__: null,
        [Symbol.iterator]() {
          if (handle[kFd] === -1)
            throw $ERR_INVALID_STATE("The FileHandle is closed");
          handle[kRef]();
          let done = !1, cleanedUp = !1;
          function cleanup() {
            if (cleanedUp)
              return;
            if (cleanedUp = !0, handle[kLocked] = !1, handle[kUnref](), autoClose)
              handle[kCloseSync]();
          }
          return {
            __proto__: null,
            next() {
              if (done || remaining === 0) {
                if (!done)
                  done = !0, cleanup();
                return { value: void 0, done: !0 };
              }
              let toRead = remaining > 0 ? Math.min(readSize, remaining) : readSize, buf = Buffer.allocUnsafe(toRead), bytesRead;
              try {
                bytesRead = fsSync.readSync(fd, buf, 0, toRead, pos >= 0 ? pos : null) || 0;
              } catch (err) {
                throw done = !0, cleanup(), err;
              }
              if (bytesRead === 0)
                return done = !0, cleanup(), { value: void 0, done: !0 };
              if (pos >= 0)
                pos += bytesRead;
              if (remaining > 0)
                remaining -= bytesRead;
              return { value: [bytesRead < toRead ? buf.subarray(0, bytesRead) : buf], done: !1 };
            },
            return() {
              if (!done)
                done = !0, cleanup();
              return { value: void 0, done: !0 };
            }
          };
        }
      };
      if (transforms.length > 0)
        return ((kept_internal_bun_streams_iter_pull ??= require.toKeep("internal/bun/streams/iter/pull")) ?? require("internal/bun/streams/iter/pull")).pullSync(source, ...transforms);
      return source;
    }
    writer(options = kEmptyObject) {
      if (this[kFd] === -1)
        throw $ERR_INVALID_STATE("The FileHandle is closed");
      if (this[kClosePromise])
        throw $ERR_INVALID_STATE("The FileHandle is closing");
      if (this[kLocked])
        throw $ERR_INVALID_STATE("The FileHandle is locked");
      let { toUint8Array, convertChunks } = ((kept_internal_bun_streams_iter_utils ??= require.toKeep("internal/bun/streams/iter/utils")) ?? require("internal/bun/streams/iter/utils"));
      validateObject(options, "options");
      let { autoClose = !1, chunkSize: syncWriteThreshold = kIterDefaultChunkSize } = options, { start: pos = -1, limit: bytesRemaining = -1 } = options, handle = this, fd = this[kFd], totalBytesWritten = 0, closed = !1, closing = !1, pendingEndPromise = null, error = null, asyncPending = 0, deferredTeardown = null;
      function runDeferredTeardown() {
        if (deferredTeardown !== null) {
          let teardown = deferredTeardown;
          deferredTeardown = null, teardown();
        }
      }
      if (validateBoolean(autoClose, "options.autoClose"), pos !== -1)
        validateInteger(pos, "options.start", 0);
      if (bytesRemaining !== -1)
        validateInteger(bytesRemaining, "options.limit", 1);
      if (syncWriteThreshold !== void 0)
        validateInteger(syncWriteThreshold, "options.chunkSize", 1);
      this[kLocked] = !0;
      let refAcquired = !1;
      function acquireRef() {
        if (!refAcquired)
          refAcquired = !0, handle[kRef]();
      }
      function releaseRef() {
        if (refAcquired)
          refAcquired = !1, handle[kUnref]();
      }
      let fsSync = ((kept_fs ??= require.toKeep("fs")) ?? require("fs"));
      async function writeAll(buf, offset, length, position, signal) {
        asyncPending++;
        try {
          let retries = 0;
          while (length > 0) {
            let bytesWritten = await write(fd, buf, offset, length, position >= 0 ? position : null) || 0;
            if (signal?.throwIfAborted(), bytesWritten === 0) {
              if (++retries > 5)
                throw $ERR_OPERATION_FAILED("write failed after retries");
            } else
              retries = 0;
            if (totalBytesWritten += bytesWritten, offset += bytesWritten, length -= bytesWritten, position >= 0)
              position += bytesWritten;
          }
        } catch (err) {
          if (!closed && !error)
            error = err;
          throw err;
        } finally {
          if (--asyncPending === 0)
            runDeferredTeardown();
        }
      }
      async function writevAll(buffers, position, signal) {
        asyncPending++;
        try {
          let totalSize = 0;
          for (let i = 0;i < buffers.length; i++)
            totalSize += buffers[i].byteLength;
          let retries = 0;
          while (totalSize > 0) {
            let { bytesWritten } = await writev(fd, buffers, position >= 0 ? position : null);
            if (signal?.throwIfAborted(), bytesWritten === 0) {
              if (++retries > 5)
                throw $ERR_OPERATION_FAILED("writev failed after retries");
              continue;
            }
            if (retries = 0, totalBytesWritten += bytesWritten, totalSize -= bytesWritten, position >= 0)
              position += bytesWritten;
            if (totalSize > 0) {
              let remaining = Buffer.concat(buffers), wrote = bytesWritten;
              await writeAll(remaining, wrote, remaining.length - wrote, position, signal);
              return;
            }
          }
        } catch (err) {
          if (!closed && !error)
            error = err;
          throw err;
        } finally {
          if (--asyncPending === 0)
            runDeferredTeardown();
        }
      }
      function writeSyncAll(buf, offset, length, position) {
        let retries = 0;
        while (length > 0) {
          let bytesWritten = fsSync.writeSync(fd, buf, offset, length, position >= 0 ? position : null) || 0;
          if (bytesWritten === 0) {
            if (++retries > 5)
              throw $ERR_OPERATION_FAILED("write failed after retries");
          } else
            retries = 0;
          if (totalBytesWritten += bytesWritten, offset += bytesWritten, length -= bytesWritten, position >= 0)
            position += bytesWritten;
        }
      }
      function returnTotalBytesWritten() {
        return totalBytesWritten;
      }
      async function cleanup() {
        if (closed)
          return;
        if (closed = !0, handle[kLocked] = !1, asyncPending) {
          let { promise, resolve, reject } = Promise.withResolvers();
          return deferredTeardown = function deferredCleanupTeardown() {
            if (releaseRef(), autoClose)
              handle.close().then(resolve, reject);
            else
              resolve(void 0);
          }, promise;
        }
        if (releaseRef(), autoClose)
          await handle.close();
      }
      return {
        __proto__: null,
        write(chunk, options = kEmptyObject) {
          if (error)
            return Promise.reject(error);
          if (closed)
            return Promise.reject($ERR_INVALID_STATE_TypeError("The writer is closed"));
          if (handle[kFd] === -1)
            return Promise.reject($ERR_INVALID_STATE("The FileHandle is closed"));
          validateObject(options, "options");
          let { signal } = options;
          if (signal !== void 0) {
            if (validateAbortSignal(signal, "options.signal"), signal.aborted)
              return Promise.reject(signal.reason);
          }
          chunk = toUint8Array(chunk);
          let chunkByteLength;
          if (bytesRemaining >= 0 && (chunkByteLength = chunk.byteLength) > bytesRemaining)
            return Promise.reject($ERR_OUT_OF_RANGE("write", `<= ${bytesRemaining} bytes`, chunkByteLength));
          if (bytesRemaining > 0)
            bytesRemaining -= chunkByteLength;
          chunkByteLength ??= chunk.byteLength;
          let position = pos;
          if (pos >= 0)
            pos += chunkByteLength;
          return acquireRef(), writeAll(chunk, 0, chunkByteLength, position, signal);
        },
        writev(chunks, options = kEmptyObject) {
          if (error)
            return Promise.reject(error);
          if (closed)
            return Promise.reject($ERR_INVALID_STATE_TypeError("The writer is closed"));
          if (handle[kFd] === -1)
            return Promise.reject($ERR_INVALID_STATE("The FileHandle is closed"));
          validateObject(options, "options");
          let { signal } = options;
          if (signal !== void 0) {
            if (validateAbortSignal(signal, "options.signal"), signal?.aborted)
              return Promise.reject(signal.reason);
          }
          chunks = convertChunks(chunks);
          let totalSize = 0;
          for (let i = 0;i < chunks.length; i++)
            totalSize += chunks[i].byteLength;
          if (bytesRemaining >= 0 && totalSize > bytesRemaining)
            return Promise.reject($ERR_OUT_OF_RANGE("writev", `<= ${bytesRemaining} bytes`, totalSize));
          if (bytesRemaining > 0)
            bytesRemaining -= totalSize;
          let position = pos;
          if (pos >= 0)
            pos += totalSize;
          return acquireRef(), writevAll(chunks, position, signal);
        },
        writeSync(chunk) {
          if (error || closed || asyncPending)
            return !1;
          if (handle[kFd] === -1)
            throw $ERR_INVALID_STATE("The FileHandle is closed");
          chunk = toUint8Array(chunk);
          let length = chunk.byteLength;
          if (length > syncWriteThreshold)
            return !1;
          if (length === 0)
            return !0;
          if (bytesRemaining >= 0 && length > bytesRemaining)
            return !1;
          let position = pos, bytesWritten;
          acquireRef();
          try {
            bytesWritten = fsSync.writeSync(fd, chunk, 0, length, position >= 0 ? position : null) || 0;
          } catch {
            return !1;
          }
          if (totalBytesWritten += bytesWritten, position >= 0)
            pos = position + bytesWritten;
          if (bytesWritten === length) {
            if (bytesRemaining > 0)
              bytesRemaining -= length;
            return !0;
          }
          if (writeSyncAll(chunk, bytesWritten, length - bytesWritten, position >= 0 ? position + bytesWritten : -1), position >= 0)
            pos = position + length;
          if (bytesRemaining > 0)
            bytesRemaining -= length;
          return !0;
        },
        writevSync(chunks) {
          if (error || closed || asyncPending)
            return !1;
          if (handle[kFd] === -1)
            throw $ERR_INVALID_STATE("The FileHandle is closed");
          chunks = convertChunks(chunks);
          let totalSize = 0;
          for (let i = 0;i < chunks.length; i++)
            totalSize += chunks[i].byteLength;
          if (totalSize > syncWriteThreshold)
            return !1;
          if (totalSize === 0)
            return !0;
          if (bytesRemaining >= 0 && totalSize > bytesRemaining)
            return !1;
          let position = pos, bytesWritten;
          acquireRef();
          try {
            bytesWritten = fsSync.writevSync(fd, chunks, position >= 0 ? position : null) || 0;
          } catch {
            return !1;
          }
          if (totalBytesWritten += bytesWritten, position >= 0)
            pos = position + bytesWritten;
          if (bytesWritten === totalSize) {
            if (bytesRemaining > 0)
              bytesRemaining -= totalSize;
            return !0;
          }
          let rest = Buffer.concat(chunks);
          if (writeSyncAll(rest, bytesWritten, rest.byteLength - bytesWritten, position >= 0 ? position + bytesWritten : -1), position >= 0)
            pos = position + totalSize;
          if (bytesRemaining > 0)
            bytesRemaining -= totalSize;
          return !0;
        },
        end(options = kEmptyObject) {
          if (error)
            return Promise.reject(error);
          if (closed)
            return Promise.resolve(totalBytesWritten);
          if (closing)
            return pendingEndPromise;
          validateObject(options, "options");
          let { signal } = options;
          if (signal !== void 0) {
            if (validateAbortSignal(signal, "options.signal"), signal.aborted)
              return Promise.reject(signal.reason);
          }
          return closing = !0, pendingEndPromise = cleanup().then(returnTotalBytesWritten), pendingEndPromise;
        },
        endSync() {
          if (error)
            return -1;
          if (closed)
            return totalBytesWritten;
          if (asyncPending)
            return -1;
          if (closed = !0, handle[kLocked] = !1, releaseRef(), autoClose)
            handle[kCloseSync]();
          return totalBytesWritten;
        },
        fail(reason) {
          if (closed || error)
            return;
          error = reason ?? $ERR_INVALID_STATE("Failed"), closed = !0, handle[kLocked] = !1;
          function teardown() {
            if (releaseRef(), autoClose)
              handle[kCloseSync]();
          }
          if (asyncPending) {
            deferredTeardown = teardown;
            return;
          }
          teardown();
        },
        [SymbolAsyncDispose]() {
          if (closing)
            return pendingEndPromise ?? Promise.resolve();
          if (!closed && !error)
            this.fail();
          return Promise.resolve();
        },
        [SymbolDispose]() {
          this.fail();
        }
      };
    }
    [kCloseSync]() {
      if (this[kFd] === -1)
        return;
      if (this[kClosePromise])
        throw $ERR_INVALID_STATE("The FileHandle is closing");
      let fd = this[kFd];
      this[kFd] = -1, fileHandleRegistry?.unregister(this), ((kept_fs ??= require.toKeep("fs")) ?? require("fs")).closeSync(fd), this.emit("close");
    }
    [kTransfer]() {
      if (this[kClosePromise] || this[kRefs] > 1)
        throw new DOMException("Cannot transfer FileHandle while in use", "DataCloneError");
      let fd = this[kFd], flag = this[kFlag];
      return this[kFd] = -1, fileHandleRegistry?.unregister(this), {
        data: { fd, flag },
        deserializeInfo: "internal/fs/promises:FileHandle"
      };
    }
    [kTransferList]() {
      return [];
    }
    [kDeserialize]({ fd, flag }) {
      if (this[kFd] = fd, this[kFlag] = flag, fd !== -1)
        (fileHandleRegistry ??= new FinalizationRegistry(onFileHandleCollected)).register(this, { fd, path: void 0 }, this);
    }
    [kRef]() {
      this[kRefs]++;
    }
    [kUnref]() {
      if (--this[kRefs] === 0) {
        let fd = this[kFd];
        this[kFd] = -1, (fd !== -1 ? close(fd) : Promise.resolve()).then(this[kCloseResolve], this[kCloseReject]);
      }
    }
  }
  private_symbols.FileHandle = FileHandle;
  let fileHandles = ((kept_internal_bun_fs_file_handles ??= require.toKeep("internal/bun/fs/file_handles")) ?? require("internal/bun/fs/file_handles"));
  fileHandles.internals = private_symbols, fileHandles.whenLoaded?.(private_symbols);
}
function throwEBADFIfNecessary(fn, fd) {
  if (fd === void 0)
    throw $ERR_INTERNAL_ASSERTION("handle must be an instance of FileHandle" + ((kept_internal_bun_shared ??= require.toKeep("internal/bun/shared")) ?? require("internal/bun/shared")).kInternalAssertionSuffix);
  if (fd === -1) {
    let err = Error("Bad file descriptor");
    throw err.code = "EBADF", err.name = "SystemError", err.syscall = fn, err;
  }
}
async function writeFileAsyncIteratorInner(fd, iterable, encoding, signal) {
  let writer = Bun.file(fd).writer(), mustRencode = !(encoding === "utf8" || encoding === "utf-8" || encoding === "binary" || encoding === "buffer"), totalBytesWritten = 0;
  try {
    for await (let chunk of iterable) {
      if (signal?.aborted)
        throw $makeAbortError(void 0, { cause: signal.reason });
      if (mustRencode && typeof chunk === "string")
        chunk = Buffer.from(chunk, encoding);
      else if ($isUndefinedOrNull(chunk))
        throw $ERR_INVALID_ARG_TYPE("chunk", ["string", "ArrayBufferView", "ArrayBuffer"], chunk);
      let prom = writer.write(chunk);
      if (prom && $isPromise(prom))
        totalBytesWritten += await prom;
      else
        totalBytesWritten += prom;
    }
  } finally {
    await writer.end();
  }
  return totalBytesWritten;
}
function flagTruncates(flag) {
  return flag === "w" || flag === "w+" || flag === "wx" || flag === "wx+" || flag === "xw" || flag === "xw+";
}
async function writeFileAsyncIterator(fdOrPath, iterable, optionsOrEncoding, flag, mode) {
  let encoding, signal = null;
  if (typeof optionsOrEncoding === "object") {
    if (encoding = optionsOrEncoding?.encoding ?? (encoding || "utf8"), flag = optionsOrEncoding?.flag ?? (flag || "w"), mode = optionsOrEncoding?.mode ?? (mode || 438), signal = optionsOrEncoding?.signal ?? null, signal?.aborted)
      throw $makeAbortError(void 0, { cause: signal.reason });
  } else if (typeof optionsOrEncoding === "string" || optionsOrEncoding == null)
    encoding = optionsOrEncoding || "utf8", flag ??= "w", mode ??= 438;
  if (!Buffer.isEncoding(encoding))
    throw TypeError(`Unknown encoding: ${encoding}`);
  let mustClose = typeof fdOrPath === "string";
  if (mustClose)
    fdOrPath = await fs.open(fdOrPath, flag, mode);
  if (signal?.aborted) {
    if (mustClose)
      await fs.close(fdOrPath);
    throw $makeAbortError(void 0, { cause: signal.reason });
  }
  let totalBytesWritten = 0, error;
  try {
    totalBytesWritten = await writeFileAsyncIteratorInner(fdOrPath, iterable, encoding, signal);
  } catch (err) {
    error = err;
  }
  if (mustClose) {
    if (flagTruncates(flag))
      try {
        await fs.ftruncate(fdOrPath, totalBytesWritten);
      } catch {}
    await fs.close(fdOrPath);
  }
  if (signal?.aborted)
    error = $makeAbortError(void 0, { cause: signal.reason });
  if (error)
    throw error;
}
module.exports = in_default;
