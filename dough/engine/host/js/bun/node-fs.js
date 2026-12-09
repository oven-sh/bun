// From Bun's src/js/node/fs by tools/port-node.ts
"use strict";
const { $ERR_DIR_CLOSED, $ERR_DIR_CONCURRENT_OPERATION, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_THIS, $ERR_MISSING_ARGS, $isArray, $isCallable, $isFinite, $isPromise, $isUndefinedOrNull, $makeAbortError, $processBindingConstants, $toLength } = require("internal/node-natives");
var kept_internal_bun_fs_glob, kept_fs_promises, kept_path, kept_internal_bun_fs_cp_sync, kept_internal_bun_fs_watch, kept_internal_bun_fs_watchfile, kept_internal_bun_validators, kept_internal_bun_fs_streams, kept_internal_bun_streams_fast_utf8_stream;
var types = require("util/types"), {
  validateFunction,
  validateInteger,
  validateEncoding,
  getValidatedPath,
  throwIfNullBytesInFileName
} = require("internal/bun/validators"), kEmptyObject = Object.freeze(Object.create(null)), isDate = types.isDate, fs = binding.fs(), constants = $processBindingConstants.fs, _lazyGlob;
function lazyGlob() {
  return _lazyGlob ??= ((kept_internal_bun_fs_glob ??= require.toKeep("internal/bun/fs/glob")) ?? require("internal/bun/fs/glob"));
}
var { guardCallback, kCustomPromisifyArgsSymbol } = require("internal/bun/shared"), nextTick;
binding.whenAskedFor(() => void (nextTick = process.nextTick));
function wrapFsCallback(callback) {
  return guardCallback(callback);
}
function ensureCallback(callback) {
  if (!$isCallable(callback))
    throw $ERR_INVALID_ARG_TYPE("cb", "function", callback);
  return wrapFsCallback(callback);
}
function settleCallback(promise, callback) {
  promise.then((value) => nextTick(callback, null, value), (err) => nextTick(callback, err));
}
function settleCallbackWithNull(promise, callback) {
  promise.then(() => nextTick(callback, null), (err) => nextTick(callback, err));
}
function openAsBlob(path, options) {
  return Promise.resolve(Bun.file(path, options));
}
var access = function access(path, mode, callback) {
  if ($isCallable(mode))
    callback = mode, mode = void 0;
  callback = ensureCallback(callback), fs.accessCb((err) => callback(err), path, mode);
}, appendFile = function appendFile(path, data, options, callback) {
  if (!$isCallable(callback))
    callback = options, options = void 0;
  callback = ensureCallback(callback), fs.appendFileCb(callback, path, data, options);
}, close = function close(fd, callback) {
  if ($isCallable(callback))
    callback = wrapFsCallback(callback), fs.closeCb((err) => callback(err), fd);
  else if (callback === void 0)
    fs.close(fd).then(() => {});
  else
    callback = ensureCallback(callback);
}, rm = function rm(path, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  callback = ensureCallback(callback), settleCallback(((kept_fs_promises ??= require.toKeep("fs/promises")) ?? require("fs/promises")).rm(path, options), callback);
}, rmdir = function rmdir(path, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  if (callback = ensureCallback(callback), options?.recursive)
    settleCallback(((kept_fs_promises ??= require.toKeep("fs/promises")) ?? require("fs/promises")).rm(path, options), callback);
  else
    fs.rmdirCb(callback, path, options);
}, copyFile = function copyFile(src, dest, mode, callback) {
  if ($isCallable(mode))
    callback = mode, mode = 0;
  callback = ensureCallback(callback), fs.copyFileCb(callback, src, dest, mode);
}, exists = function exists(path, callback) {
  callback = ensureCallback(callback);
  try {
    fs.existsCb((err, existed) => callback(err ? !1 : existed), path);
  } catch {
    callback(!1);
  }
}, chown = function chown(path, uid, gid, callback) {
  callback = ensureCallback(callback), fs.chownCb(callback, path, uid, gid);
}, chmod = function chmod(path, mode, callback) {
  callback = ensureCallback(callback), fs.chmodCb(callback, path, mode);
}, fchmod = function fchmod(fd, mode, callback) {
  callback = ensureCallback(callback), fs.fchmodCb(callback, fd, mode);
}, fchown = function fchown(fd, uid, gid, callback) {
  callback = ensureCallback(callback), fs.fchownCb(callback, fd, uid, gid);
}, fstat = function fstat(fd, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  callback = wrapFsCallback(callback), fs.fstatCb(callback, fd, options);
}, fsync = function fsync(fd, callback) {
  callback = ensureCallback(callback), fs.fsyncCb(callback, fd);
}, ftruncate = function ftruncate(fd, len = 0, callback) {
  if ($isCallable(len))
    callback = len, len = 0;
  callback = ensureCallback(callback), fs.ftruncateCb(callback, fd, len);
}, futimes = function futimes(fd, atime, mtime, callback) {
  callback = ensureCallback(callback), fs.futimesCb(callback, fd, atime, mtime);
}, lchmod = constants.O_SYMLINK !== void 0 ? function lchmod(path, mode, callback) {
  callback = ensureCallback(callback), fs.lchmodCb(callback, path, mode);
} : void 0, lchown = function lchown(path, uid, gid, callback) {
  callback = ensureCallback(callback), fs.lchownCb(callback, path, uid, gid);
}, link = function link(existingPath, newPath, callback) {
  callback = ensureCallback(callback), fs.linkCb(callback, existingPath, newPath);
}, mkdir = function mkdir(path, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  callback = ensureCallback(callback), fs.mkdirCb(callback, path, options);
}, mkdtemp = function mkdtemp(prefix, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  callback = ensureCallback(callback), fs.mkdtempCb(callback, prefix, options);
}, open = function open(path, flags, mode, callback) {
  if (arguments.length < 3)
    callback = flags, flags = void 0;
  else if ($isCallable(mode))
    callback = mode, mode = void 0;
  callback = ensureCallback(callback), fs.openCb(callback, path, flags, mode);
}, fdatasync = function fdatasync(fd, callback) {
  callback = ensureCallback(callback), fs.fdatasyncCb(callback, fd);
}, read = function read(fd, buffer, offsetOrOptions, length, position, callback) {
  let offset = offsetOrOptions, params = null, argc = arguments.length;
  if (argc <= 4) {
    if (argc === 4) {
      if (typeof params !== "object" || $isArray(params))
        throw $ERR_INVALID_ARG_TYPE("options", "object", params);
      callback = length, params = offsetOrOptions;
    } else if (argc === 3) {
      if (!types.isArrayBufferView(buffer))
        params = buffer, { buffer = Buffer.alloc(16384) } = params ?? {};
      callback = offsetOrOptions;
    } else
      callback = buffer, buffer = Buffer.alloc(16384);
    if (params !== void 0) {
      if (typeof params !== "object" || $isArray(params))
        throw $ERR_INVALID_ARG_TYPE("options", "object", params);
    }
    ({ offset = 0, length = buffer?.byteLength - offset, position = null } = params ?? {});
  }
  if (!callback)
    throw $ERR_INVALID_ARG_TYPE("callback", "function", callback);
  callback = wrapFsCallback(callback), fs.readCb((err, bytesRead) => err ? callback(err, 0, buffer) : callback(null, bytesRead, buffer), fd, buffer, offset, length, position);
}, write = function write(fd, buffer, offsetOrOptions, length, position, callback) {
  function onWritten(err, bytesWritten) {
    if (err)
      callback(err, 0, buffer);
    else
      callback(null, bytesWritten, buffer);
  }
  if (types.isArrayBufferView(buffer)) {
    if (callback ||= position || length || offsetOrOptions, callback = ensureCallback(callback), typeof offsetOrOptions === "object")
      ({
        offset: offsetOrOptions = 0,
        length = buffer.byteLength - offsetOrOptions,
        position = null
      } = offsetOrOptions ?? {});
    fs.writeCb(onWritten, fd, buffer, offsetOrOptions, length, position);
    return;
  }
  if (typeof buffer !== "string")
    throw $ERR_INVALID_ARG_TYPE("buffer", ["string", "Buffer", "TypedArray", "DataView"], buffer);
  if (!$isCallable(position)) {
    if ($isCallable(offsetOrOptions))
      position = offsetOrOptions, offsetOrOptions = void 0;
    else
      position = length;
    length = "utf8";
  }
  validateEncoding(buffer, length), callback = position, callback = ensureCallback(callback), fs.writeCb(onWritten, fd, buffer, offsetOrOptions, length);
}, readdir = function readdir(path, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  callback = ensureCallback(callback), fs.readdirCb(callback, path, options);
}, readFile = function readFile(path, options, callback) {
  callback ||= options, callback = ensureCallback(callback), fs.readFileCb(callback, path, options);
}, writeFile = function writeFile(path, data, options, callback) {
  callback ||= options, callback = ensureCallback(callback), fs.writeFileCb(callback, path, data, options);
}, readlink = function readlink(path, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  callback = ensureCallback(callback), fs.readlinkCb(callback, path, options);
}, rename = function rename(oldPath, newPath, callback) {
  callback = ensureCallback(callback), fs.renameCb(callback, oldPath, newPath);
}, lstat = function lstat(path, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  callback = ensureCallback(callback), fs.lstatCb(callback, path, options);
}, stat = function stat(path, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  callback = ensureCallback(callback);
  let signal = options?.signal;
  if (signal?.aborted) {
    nextTick(callback, $makeAbortError(void 0, { cause: signal.reason }));
    return;
  }
  fs.statCb(callback, path, options);
}, statfs = function statfs(path, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  callback = ensureCallback(callback), fs.statfsCb(callback, path, options);
}, symlink = function symlink(target, path, type, callback) {
  if (callback === void 0)
    callback = ensureCallback(type), type = void 0;
  else if ($isCallable(callback))
    callback = wrapFsCallback(callback);
  if ($isCallable(callback))
    fs.symlinkCb((err) => callback(err === null ? void 0 : err), target, path, type);
  else
    fs.symlink(target, path, type).then(callback, callback);
}, truncate = function truncate(path, len, callback) {
  if (typeof path === "number") {
    ftruncate(path, len, callback);
    return;
  }
  if ($isCallable(len))
    callback = len, len = 0;
  else if (len === void 0)
    len = 0;
  callback = ensureCallback(callback), fs.truncateCb(callback, path, len);
}, unlink = function unlink(path, callback) {
  callback = ensureCallback(callback), fs.unlinkCb(callback, path);
}, utimes = function utimes(path, atime, mtime, callback) {
  callback = ensureCallback(callback), fs.utimesCb(callback, path, atime, mtime);
}, lutimes = function lutimes(path, atime, mtime, callback) {
  callback = ensureCallback(callback), fs.lutimesCb(callback, path, atime, mtime);
}, { accessSync, appendFileSync, closeSync, copyFileSync } = fs, existsSync = function existsSync(_path) {
  try {
    return fs.existsSync.apply(fs, arguments);
  } catch {
    return !1;
  }
}, { chownSync, chmodSync, fchmodSync, fchownSync, fstatSync, fsyncSync, ftruncateSync, futimesSync } = fs, lchmodSync = constants.O_SYMLINK !== void 0 ? fs.lchmodSync : void 0, { lchownSync, linkSync, lstatSync, mkdirSync, mkdtempSync } = fs, mkdtempDisposableSync = function mkdtempDisposableSync(prefix, options) {
  let path = mkdtempSync(prefix, options), fullPath = ((kept_path ??= require.toKeep("path")) ?? require("path")).resolve(path);
  function remove() {
    fs.rmSync(fullPath, { recursive: !0, force: !0 });
  }
  return { path, remove, [Symbol.dispose]: remove };
}, openSync = fs.openSync, readSync = function readSync(fd, buffer, offsetOrOptions, length, position) {
  let offset = offsetOrOptions;
  if (arguments.length <= 3 || typeof offsetOrOptions === "object") {
    if (offsetOrOptions !== void 0) {
      if (typeof offsetOrOptions !== "object" || $isArray(offsetOrOptions))
        throw $ERR_INVALID_ARG_TYPE("options", "object", offsetOrOptions);
    }
    ({ offset = 0, length = buffer.byteLength - offset, position = null } = offsetOrOptions ?? {});
  }
  return fs.readSync(fd, buffer, offset, length, position);
}, writeSync = function writeSync(fd, buffer, offsetOrOptions, length, position) {
  try {
    if (types.isArrayBufferView(buffer)) {
      let offset = offsetOrOptions;
      if (typeof offset === "object" && offset !== null)
        return { offset = 0, length = buffer.byteLength - offset, position = null } = offsetOrOptions, fs.writeSync(fd, buffer, offset, length, position);
      return arguments.length <= 2 ? fs.writeSync(fd, buffer) : fs.writeSync(fd, buffer, offset, length, position);
    }
    if (typeof buffer !== "string")
      throw $ERR_INVALID_ARG_TYPE("buffer", ["string", "Buffer", "TypedArray", "DataView"], buffer);
    return validateEncoding(buffer, length), fs.writeSync(fd, buffer, offsetOrOptions, length);
  } catch (err) {
    let ctx = {};
    throw ctx.errno = err?.errno, ctx.syscall = err?.syscall, ctx.code = err?.code, err;
  }
}, { readdirSync, readFileSync, fdatasyncSync, writeFileSync, readlinkSync, renameSync, statSync, statfsSync, symlinkSync, truncateSync, unlinkSync, utimesSync, lutimesSync } = fs, rmSync = function rmSync(path, options) {
  if (typeof options === "object" && options !== null)
    options = { ...options };
  if (!options?.recursive) {
    let stats;
    try {
      stats = fs.lstatSync(path);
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
  return fs.rmSync(path, options);
}, rmdirSync = function rmdirSync(path, options) {
  if (options?.recursive)
    return rmSync(path, options);
  return fs.rmdirSync(path, options);
}, writev = function writev(fd, buffers, position, callback) {
  if (typeof position === "function")
    callback = position, position = null;
  callback = ensureCallback(callback), fs.writevCb((err, bytesWritten) => err ? callback(err, 0, buffers) : callback(null, bytesWritten, buffers), fd, buffers, position);
}, writevSync = fs.writevSync, readv = function readv(fd, buffers, position, callback) {
  if (typeof position === "function")
    callback = position, position = null;
  callback = ensureCallback(callback), fs.readvCb((err, bytesRead) => err ? callback(err, 0, buffers) : callback(null, bytesRead, buffers), fd, buffers, position);
}, { readvSync, Dirent, Stats } = fs, watch = function watch(path, options, listener) {
  return ((kept_internal_bun_fs_watch ??= require.toKeep("internal/bun/fs/watch")) ?? require("internal/bun/fs/watch")).watch(path, options, listener);
}, opendir = function opendir(path, options, callback) {
  if (typeof options === "function")
    callback = options, options = void 0;
  validateFunction(callback, "callback");
  let result = new Dir(1, path, options, kAlreadyValidated);
  callback = wrapFsCallback(callback), fs.stat(path).then(onOpendirStatFulfilled.bind(null, callback, path, result), onOpendirStatRejected.bind(null, callback, path));
}, kCustomPromisifiedSymbol = Symbol.for("nodejs.util.promisify.custom"), existsCb = exists;
exists[kCustomPromisifiedSymbol] = {
  exists(path) {
    return new Promise((resolve) => existsCb(path, resolve));
  }
}.exists;
function defineCustomPromisifyArgs(target, args) {
  Object.defineProperty(target, kCustomPromisifyArgsSymbol, { value: args, enumerable: !1 });
}
defineCustomPromisifyArgs(read, ["bytesRead", "buffer"]);
defineCustomPromisifyArgs(readv, ["bytesRead", "buffers"]);
defineCustomPromisifyArgs(write, ["bytesWritten", "buffer"]);
defineCustomPromisifyArgs(writev, ["bytesWritten", "buffers"]);
function watchFile(filename, options, listener) {
  return ((kept_internal_bun_fs_watchfile ??= require.toKeep("internal/bun/fs/watchfile")) ?? require("internal/bun/fs/watchfile")).watchFile(filename, options, listener);
}
function unwatchFile(filename, listener) {
  return ((kept_internal_bun_fs_watchfile ??= require.toKeep("internal/bun/fs/watchfile")) ?? require("internal/bun/fs/watchfile")).unwatchFile(filename, listener);
}
function createReadStream(path, options) {
  return new exports.ReadStream(path, options);
}
function createWriteStream(path, options) {
  return new exports.WriteStream(path, options);
}
var realpathSync = fs.realpathSync, realpath = function realpath(p, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  callback = ensureCallback(callback), fs.realpathCb(callback, p, options);
};
realpath.native = function realpath(p, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  callback = ensureCallback(callback), fs.realpathNativeCb(callback, p, options);
};
realpathSync.native = fs.realpathNativeSync;
function cpSync(src, dest, options) {
  let { cpSyncFn, validateCpOptions, tryNativeFastPathSync } = ((kept_internal_bun_fs_cp_sync ??= require.toKeep("internal/bun/fs/cp-sync")) ?? require("internal/bun/fs/cp-sync")), { getValidatedFsPath } = ((kept_internal_bun_validators ??= require.toKeep("internal/bun/validators")) ?? require("internal/bun/validators"));
  options = validateCpOptions(options), src = getValidatedFsPath(src, "src"), dest = getValidatedFsPath(dest, "dest");
  let { filter, dereference, preserveTimestamps, verbatimSymlinks, mode, errorOnExist, force, recursive } = options;
  if (!filter && !dereference && !preserveTimestamps && !verbatimSymlinks && !mode && !errorOnExist && force) {
    let { ok, checked } = tryNativeFastPathSync(src, dest, options);
    if (ok)
      return fs.cpSync(src, dest, recursive, errorOnExist, force, mode);
    return cpSyncFn(src, dest, options, checked);
  }
  return cpSyncFn(src, dest, options);
}
function cp(src, dest, options, callback) {
  if ($isCallable(options))
    callback = options, options = void 0;
  if (!$isCallable(callback))
    throw $ERR_INVALID_ARG_TYPE("cb", "function", callback);
  let { validateCpOptions } = ((kept_internal_bun_fs_cp_sync ??= require.toKeep("internal/bun/fs/cp-sync")) ?? require("internal/bun/fs/cp-sync")), { getValidatedFsPath } = ((kept_internal_bun_validators ??= require.toKeep("internal/bun/validators")) ?? require("internal/bun/validators"));
  options = validateCpOptions(options), src = getValidatedFsPath(src, "src"), dest = getValidatedFsPath(dest, "dest"), callback = guardCallback(callback), settleCallbackWithNull(((kept_fs_promises ??= require.toKeep("fs/promises")) ?? require("fs/promises")).cp(src, dest, options), callback);
}
function _toUnixTimestamp(time, name = "time") {
  if (typeof time === "string" && +time == time)
    return +time;
  if ($isFinite(time)) {
    if (time < 0)
      return Date.now() / 1000;
    return time;
  }
  if (isDate(time))
    return time.getTime() / 1000;
  throw $ERR_INVALID_ARG_TYPE(name, "number or Date", time);
}
function onOpendirStatFulfilled(callback, path, result, stats) {
  if (!stats.isDirectory()) {
    nextTick(callback, opendirNotDirError(path));
    return;
  }
  nextTick(callback, null, result);
}
function onOpendirStatRejected(callback, path, err) {
  nextTick(callback, typeof err?.errno === "number" ? opendirStatError(err, path) : err);
}
function opendirSync(path, options) {
  return new Dir(1, path, options);
}
function opendirStatError(err, path) {
  err.syscall = "opendir";
  let description = err.message.replace(/^[A-Z]+: /, "").replace(/, l?stat '.*'$/, "");
  return err.message = `${err.code}: ${description}, opendir '${path}'`, err;
}
function opendirNotDirError(path) {
  let err = Error(`ENOTDIR: not a directory, opendir '${path}'`);
  return err.code = "ENOTDIR", err.errno = -20, err.syscall = "opendir", err.path = path, err;
}
var kAlreadyValidated = Symbol("kAlreadyValidated");

class Dir {
  #handle;
  #path;
  #options;
  #entries = null;
  #entriesIdx = 0;
  constructor(handle, path, options, validated) {
    if ($isUndefinedOrNull(handle))
      throw $ERR_MISSING_ARGS("handle");
    if (validateInteger(handle, "handle", 0), options != null && typeof options !== "object" && typeof options !== "string")
      throw $ERR_INVALID_ARG_TYPE("options", "object", options);
    if (typeof options === "string")
      options = { encoding: options };
    let encoding = options?.encoding;
    if (encoding != null && encoding !== "buffer" && !Buffer.isEncoding(encoding))
      throw $ERR_INVALID_ARG_VALUE("encoding", encoding, "is invalid encoding");
    if (options?.bufferSize !== void 0)
      validateInteger(options.bufferSize, "options.bufferSize", 1);
    if (handle === 1 && validated !== kAlreadyValidated) {
      let stats;
      try {
        stats = fs.statSync(path);
      } catch (err) {
        if (typeof err?.errno !== "number")
          throw err;
        throw opendirStatError(err, path);
      }
      if (!stats.isDirectory())
        throw opendirNotDirError(path);
    }
    this.#handle = $toLength(handle), this.#path = path, this.#options = options;
  }
  #pendingCount = 0;
  #pendingOp = null;
  #dirConcurrentError() {
    return $ERR_DIR_CONCURRENT_OPERATION("Cannot do synchronous work on directory handle with concurrent asynchronous operations");
  }
  #enqueue(run) {
    let prev = this.#pendingOp, p;
    if (prev)
      p = prev.then(run, run);
    else
      try {
        let r = run();
        p = $isPromise(r) ? r : Promise.resolve(r);
      } catch (e) {
        p = Promise.reject(e);
      }
    this.#pendingCount++, this.#pendingOp = p;
    let done = this.#opDone.bind(this);
    return p.then(done, done), p;
  }
  readSync() {
    if (this.#handle < 0)
      throw $ERR_DIR_CLOSED();
    if (this.#pendingCount > 0)
      throw this.#dirConcurrentError();
    let entries = this.#entries ??= fs.readdirSync(this.#path, {
      withFileTypes: !0,
      encoding: this.#options?.encoding,
      recursive: this.#options?.recursive
    });
    return this.#entriesIdx < entries.length ? entries[this.#entriesIdx++] : null;
  }
  read(cb) {
    if (!$isUndefinedOrNull(cb)) {
      validateFunction(cb, "callback"), cb = guardCallback(cb), settleCallback(this.read(), cb);
      return;
    }
    return this.#enqueue(this.#readOp.bind(this));
  }
  #opDone() {
    if (--this.#pendingCount === 0)
      this.#pendingOp = null;
  }
  #readOp() {
    if (this.#handle < 0)
      throw $ERR_DIR_CLOSED();
    let entries = this.#entries;
    if (entries)
      return this.#entriesIdx < entries.length ? entries[this.#entriesIdx++] : null;
    return fs.readdir(this.#path, {
      withFileTypes: !0,
      encoding: this.#options?.encoding,
      recursive: this.#options?.recursive
    }).then(this.#onReaddir.bind(this));
  }
  #onReaddir(entries) {
    return this.#entries = entries, this.#entriesIdx = 0, this.#entriesIdx < entries.length ? entries[this.#entriesIdx++] : null;
  }
  #closeOp() {
    let handle = this.#handle;
    if (handle < 0)
      throw $ERR_DIR_CLOSED();
    if (handle > 2)
      fs.closeSync(handle);
    this.#handle = -1;
  }
  close(cb) {
    if (!$isUndefinedOrNull(cb)) {
      validateFunction(cb, "callback"), cb = guardCallback(cb), settleCallbackWithNull(this.close(), cb);
      return;
    }
    return this.#enqueue(this.#closeOp.bind(this));
  }
  closeSync() {
    let handle = this.#handle;
    if (handle < 0)
      throw $ERR_DIR_CLOSED();
    if (this.#pendingCount > 0)
      throw this.#dirConcurrentError();
    if (handle > 2)
      fs.closeSync(handle);
    this.#handle = -1;
  }
  [Symbol.dispose]() {
    if (this.#handle < 0)
      return;
    this.closeSync();
  }
  async[Symbol.asyncDispose]() {
    if (this.#handle < 0)
      return;
    await this.close();
  }
  get path() {
    if (!(#path in this))
      throw $ERR_INVALID_THIS("Dir");
    return this.#path;
  }
  async* [Symbol.asyncIterator]() {
    try {
      let entry;
      while ((entry = await this.read()) !== null)
        yield entry;
    } finally {
      if (this.#handle >= 0)
        await this.close();
    }
  }
}
function glob(pattern, options, callback) {
  if (typeof options === "function")
    callback = options, options = void 0;
  validateFunction(callback, "callback"), settleCallback(Array.fromAsync(lazyGlob().glob(pattern, options ?? kEmptyObject)), callback);
}
function globSync(pattern, options) {
  return Array.from(lazyGlob().globSync(pattern, options ?? kEmptyObject));
}
function materializeStream(name, value) {
  return Reflect.defineProperty(exports, name, { value, writable: !0, configurable: !0 }), value;
}
var exports = {
  appendFile,
  appendFileSync,
  access,
  accessSync,
  chown,
  chownSync,
  chmod,
  chmodSync,
  close,
  closeSync,
  copyFile,
  copyFileSync,
  cp,
  cpSync,
  createReadStream,
  createWriteStream,
  exists,
  existsSync,
  fchown,
  fchownSync,
  fchmod,
  fchmodSync,
  fdatasync,
  fdatasyncSync,
  fstat,
  fstatSync,
  fsync,
  fsyncSync,
  ftruncate,
  ftruncateSync,
  futimes,
  futimesSync,
  glob,
  globSync,
  lchown,
  lchownSync,
  lchmod,
  lchmodSync,
  link,
  linkSync,
  lstat,
  lstatSync,
  lutimes,
  lutimesSync,
  mkdir,
  mkdirSync,
  mkdtemp,
  mkdtempSync,
  mkdtempDisposableSync,
  open,
  openSync,
  read,
  readFile,
  readFileSync,
  readSync,
  readdir,
  readdirSync,
  readlink,
  readlinkSync,
  readv,
  readvSync,
  realpath,
  realpathSync,
  rename,
  renameSync,
  rm,
  rmSync,
  rmdir,
  rmdirSync,
  stat,
  statfs,
  statSync,
  statfsSync,
  symlink,
  symlinkSync,
  truncate,
  truncateSync,
  unlink,
  unlinkSync,
  unwatchFile,
  utimes,
  utimesSync,
  watch,
  watchFile,
  write,
  writeFile,
  writeFileSync,
  writeSync,
  writev,
  writevSync,
  _toUnixTimestamp,
  openAsBlob,
  Dirent,
  opendir,
  opendirSync,
  F_OK: 0,
  R_OK: 4,
  W_OK: 2,
  X_OK: 1,
  constants,
  Dir,
  Stats,
  get ReadStream() {
    return materializeStream("ReadStream", ((kept_internal_bun_fs_streams ??= require.toKeep("internal/bun/fs/streams")) ?? require("internal/bun/fs/streams")).ReadStream);
  },
  set ReadStream(value) {
    materializeStream("ReadStream", value);
  },
  get WriteStream() {
    return materializeStream("WriteStream", ((kept_internal_bun_fs_streams ??= require.toKeep("internal/bun/fs/streams")) ?? require("internal/bun/fs/streams")).WriteStream);
  },
  set WriteStream(value) {
    materializeStream("WriteStream", value);
  },
  get FileReadStream() {
    return materializeStream("FileReadStream", ((kept_internal_bun_fs_streams ??= require.toKeep("internal/bun/fs/streams")) ?? require("internal/bun/fs/streams")).ReadStream);
  },
  set FileReadStream(value) {
    materializeStream("FileReadStream", value);
  },
  get Utf8Stream() {
    return materializeStream("Utf8Stream", ((kept_internal_bun_streams_fast_utf8_stream ??= require.toKeep("internal/bun/streams/fast-utf8-stream")) ?? require("internal/bun/streams/fast-utf8-stream")));
  },
  set Utf8Stream(value) {
    materializeStream("Utf8Stream", value);
  },
  get FileWriteStream() {
    return materializeStream("FileWriteStream", ((kept_internal_bun_fs_streams ??= require.toKeep("internal/bun/fs/streams")) ?? require("internal/bun/fs/streams")).WriteStream);
  },
  set FileWriteStream(value) {
    materializeStream("FileWriteStream", value);
  },
  get promises() {
    return ((kept_fs_promises ??= require.toKeep("fs/promises")) ?? require("fs/promises"));
  }
}, in_default = exports;
fs.hasten(exports);
module.exports = in_default;
