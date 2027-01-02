// What `const h = vfsState.handlers` does at the head of the functions of Node's lib/fs.js, lib/internal/fs/promises.js and
// lib/internal/fs/dir.js. Only `--experimental-vfs` loads this module, before node:fs binds the methods of its binding.
const { getOptions, stringToFlags, toUnixTimestamp, vfsState } = require("internal/vfs/util");
const { kEmptyObject } = require("internal/shared");
const {
  getValidatedFsPath,
  validateBoolean,
  validateBuffer,
  validateFunction,
  validateInteger,
  validateObject,
  validateString,
} = require("internal/validators");
const { parseFileMode } = require("internal/fs/validators");
const { getVirtualFd } = require("internal/vfs/fd");
const { isArrayBufferView } = require("node:util/types");

const kMaxUserId = 2 ** 32 - 1;
const nextTick = process.nextTick;

function rejectIfAborted(signal) {
  if (signal?.aborted) return Promise.$reject($makeAbortError(undefined, { cause: signal.reason }));
}

function owner(path, uid, gid) {
  validateInteger(uid, "uid", -1, kMaxUserId);
  validateInteger(gid, "gid", -1, kMaxUserId);
  return [getValidatedFsPath(path), uid, gid];
}

function times(path, atime, mtime) {
  return [getValidatedFsPath(path), toUnixTimestamp(atime), toUnixTimestamp(mtime)];
}

function readdirArgs(path, options) {
  options = getOptions(options);
  path = getValidatedFsPath(path);
  if (options.recursive != null) validateBoolean(options.recursive, "options.recursive");
  return [path, options];
}

function writeFileArgs(path, data, options) {
  options = getOptions(options, { encoding: "utf8", mode: 0o666, flag: "w", flush: false });
  validateBoolean(options.flush ?? false, "options.flush");
  parseFileMode(options.mode, "mode", 0o666);
  return [path, data, options];
}

function appendFileArgs(path, data, options) {
  options = getOptions(options, { encoding: "utf8", mode: 0o666, flag: "a" });
  parseFileMode(options.mode, "mode", 0o666);
  return [path, data, options];
}

function validLength(len) {
  if (len === undefined) return 0;
  validateInteger(len, "len");
  return len < 0 ? 0 : len;
}

function readArgs(fd, buffer, offset, length, position) {
  validateBuffer(buffer);
  if (offset == null) offset = 0;
  else validateInteger(offset, "offset", 0);
  length |= 0;
  if (position == null) {
    position = -1;
  } else if (typeof position === "number") {
    validateInteger(position, "position", -1);
  } else if (typeof position === "bigint") {
    const maxPosition = 2n ** 63n - 1n - BigInt(length);
    if (!(position >= -1n && position <= maxPosition)) {
      throw $ERR_OUT_OF_RANGE("position", `>= -1 && <= ${maxPosition}`, position);
    }
  } else {
    throw $ERR_INVALID_ARG_TYPE("position", ["integer", "bigint"], position);
  }
  if (length !== 0) {
    const { byteLength } = buffer;
    if (byteLength === 0) throw $ERR_INVALID_ARG_VALUE("buffer", buffer, "is empty and cannot be written");
    if (length < 0) throw $ERR_OUT_OF_RANGE("length", ">= 0", length);
    if (offset + length > byteLength) throw $ERR_OUT_OF_RANGE("length", `<= ${byteLength - offset}`, length);
  }
  return [fd, buffer, offset, length, position];
}

function writeArgs(fd, buffer, offset, length, position) {
  if (!isArrayBufferView(buffer)) {
    const bytes = Buffer.from(buffer, length);
    return [fd, bytes, 0, bytes.length, offset];
  }
  if (offset == null || typeof offset === "function") offset = 0;
  else validateInteger(offset, "offset", 0);
  const { byteLength } = buffer;
  if (typeof length !== "number") length = byteLength - offset;
  if (typeof position !== "number") position = null;
  if (offset > byteLength) throw $ERR_OUT_OF_RANGE("offset", `<= ${byteLength}`, offset);
  if (length > byteLength - offset) throw $ERR_OUT_OF_RANGE("length", `<= ${byteLength - offset}`, length);
  if (length < 0) throw $ERR_OUT_OF_RANGE("length", ">= 0", length);
  return [fd, buffer, offset, length, position];
}

function vectorArgs(fd, buffers, position) {
  if (!$isArray(buffers)) throw $ERR_INVALID_ARG_TYPE("buffers", "ArrayBufferView[]", buffers);
  for (let i = 0; i < buffers.length; i++) {
    if (!isArrayBufferView(buffers[i])) throw $ERR_INVALID_ARG_TYPE("buffers", "ArrayBufferView[]", buffers);
  }
  return [fd, buffers, typeof position === "number" ? position : null];
}

const nothing = () => undefined;
const same = value => value;
const boxed = box => box.result;

// `args` turns what the binding was passed into what the handler takes. `result` turns what the handler answers into what the
// binding answers. The operations on a descriptor look at their arguments only if the descriptor is virtual.
const operations = {
  __proto__: null,
  access: { result: nothing },
  appendFile: { args: appendFileArgs, result: nothing, signalArgIndex: 2, syncOnFd: true },
  chmod: { args: (path, mode) => [getValidatedFsPath(path), parseFileMode(mode, "mode")], result: nothing },
  chown: { args: owner, result: nothing },
  close: { fd: true, result: nothing },
  copyFile: { result: nothing },
  fchmod: { fd: true, args: (fd, mode) => [fd, parseFileMode(mode, "mode")], result: nothing },
  fchown: {
    fd: true,
    args(fd, uid, gid) {
      validateInteger(uid, "uid", -1, kMaxUserId);
      validateInteger(gid, "gid", -1, kMaxUserId);
      return [fd];
    },
    result: nothing,
  },
  fdatasync: { fd: true, result: nothing },
  fstat: { fd: true, result: same },
  fsync: { fd: true, result: nothing },
  ftruncate: { fd: true, args: (fd, len) => [fd, validLength(len)], result: nothing },
  futimes: {
    fd: true,
    args: (fd, atime, mtime) => [fd, toUnixTimestamp(atime, "atime"), toUnixTimestamp(mtime, "mtime")],
    result: nothing,
  },
  lchmod: { result: nothing },
  lchown: { args: owner, result: nothing },
  link: { result: nothing },
  lstat: { result: same, signalArgIndex: 1 },
  lutimes: { args: times, result: nothing },
  mkdir: { result: boxed },
  mkdtemp: { result: same },
  open: { result: same },
  read: { fd: true, args: readArgs, result: same },
  readdir: { args: readdirArgs, result: same },
  readFile: { result: same, signalArgIndex: 1 },
  readlink: { result: same },
  readv: { fd: true, args: vectorArgs, result: same, syncOnFd: true },
  realpath: { result: same },
  realpathNative: { handler: "realpath", result: same },
  rename: { result: nothing },
  rm: { result: nothing },
  rmdir: { result: nothing },
  stat: { result: same, signalArgIndex: 1 },
  statfs: { result: same },
  symlink: { result: nothing },
  truncate: {
    args: (path, len) => [path, validLength(len)],
    syncArgs: (path, len = 0) => [path, len],
    result: nothing,
  },
  unlink: { result: nothing },
  utimes: { args: times, result: nothing },
  write: { fd: true, args: writeArgs, result: same },
  writeFile: { args: writeFileArgs, result: nothing, signalArgIndex: 2, syncOnFd: true },
  writev: { fd: true, args: vectorArgs, result: same, syncOnFd: true },
};

function hookOperation(binding, name, { handler = name, fd, args, syncArgs = args, result, signalArgIndex, syncOnFd }) {
  const handlerSync = handler + "Sync";
  const isStat = name === "stat" || name === "lstat";

  // A promise if a mounted file system serves the operands.
  function dispatch(h, operands) {
    const first = operands[0];
    if (fd && getVirtualFd(first) === undefined) return;
    if (args !== undefined) operands = args.$apply(undefined, operands);
    if (signalArgIndex !== undefined) {
      const rejected = rejectIfAborted(operands[signalArgIndex]?.signal);
      if (rejected !== undefined) return rejected;
    }
    if (syncOnFd && typeof first === "number") {
      if (getVirtualFd(first) === undefined) return;
      return new Promise(resolve => resolve(h[handlerSync].$apply(h, operands)));
    }
    return h[handler].$apply(h, operands);
  }

  const original = binding[name];
  binding[name] = function (...operands) {
    const h = vfsState.handlers;
    if (h !== null) {
      const promise = dispatch(h, operands);
      if (promise !== undefined) return Promise.$resolve(promise).then(result);
    }
    return original.$apply(binding, operands);
  };

  const originalCb = binding[name + "Cb"];
  binding[name + "Cb"] = function (callback, ...operands) {
    const h = vfsState.handlers;
    if (h !== null) {
      let promise;
      if (name === "statfs") {
        try {
          promise = dispatch(h, operands);
        } catch (err) {
          nextTick(callback, err);
          return;
        }
      } else {
        if (name === "open") {
          operands[2] = parseFileMode(operands[2], "mode", 0o666);
          operands[1] = stringToFlags(operands[1]);
        }
        promise = dispatch(h, operands);
      }
      if (promise !== undefined) {
        Promise.$resolve(promise).then(
          result === nothing ? () => nextTick(callback, null) : value => nextTick(callback, null, result(value)),
          err => nextTick(callback, err),
        );
        return;
      }
    }
    return originalCb.$apply(binding, arguments);
  };

  const originalSync = binding[name + "Sync"];
  binding[name + "Sync"] = function (...operands) {
    const h = vfsState.handlers;
    if (h !== null && h[handlerSync] !== undefined && (!fd || getVirtualFd(operands[0]) !== undefined)) {
      let value;
      try {
        value = h[handlerSync].$apply(h, syncArgs === undefined ? operands : syncArgs.$apply(undefined, operands));
      } catch (err) {
        if (isStat && err?.code === "ENOENT" && operands[1]?.throwIfNoEntry === false) return undefined;
        throw err;
      }
      if (value !== undefined) return result(value);
    }
    return originalSync.$apply(binding, operands);
  };

  copyFunctionProperties(binding[name], original);
  copyFunctionProperties(binding[name + "Cb"], originalCb);
  copyFunctionProperties(binding[name + "Sync"], originalSync);
}

function copyFunctionProperties(hook, original) {
  Object.defineProperty(hook, "name", { __proto__: null, value: original.name });
  Object.defineProperty(hook, "length", { __proto__: null, value: original.length });
}

function hookExists(binding) {
  const { exists, existsCb, existsSync } = binding;
  binding.exists = function (path) {
    const result = vfsState.handlers?.existsSync(path);
    return result !== undefined ? Promise.$resolve(result) : exists.$apply(binding, arguments);
  };
  binding.existsCb = function (callback, path) {
    const result = vfsState.handlers?.existsSync(path);
    if (result === undefined) return existsCb.$apply(binding, arguments);
    nextTick(callback, null, result);
  };
  binding.existsSync = function (path) {
    const result = vfsState.handlers?.existsSync(path);
    return result !== undefined ? result : existsSync.$apply(binding, arguments);
  };
}

// The native copy does not come down to the operations above.
function hookCopy(binding) {
  const { validateCpOptions, cpSyncFn, noteVirtualFileSystem } = require("internal/fs/cp-sync");
  noteVirtualFileSystem();
  const { cp, cpSync } = binding;
  binding.cp = function (src, dest, recursive, errorOnExist, force, mode) {
    if (vfsState.handlers === null) return cp.$apply(binding, arguments);
    return require("internal/fs/cp").cpFn(src, dest, validateCpOptions({ recursive, errorOnExist, force, mode }));
  };
  binding.cpSync = function (src, dest, recursive, errorOnExist, force, mode) {
    if (vfsState.handlers === null) return cpSync.$apply(binding, arguments);
    return cpSyncFn(src, dest, validateCpOptions({ recursive, errorOnExist, force, mode }));
  };
}

// `serve` answers `undefined` for what no mounted file system serves.
function hookExport(target, name, serve) {
  const original = target[name];
  if (original === undefined) return;
  const hook = function () {
    const h = vfsState.handlers;
    if (h !== null) {
      const result = serve.$call(h, ...arguments);
      if (result !== undefined) return result.value;
    }
    return original.$apply(this, arguments);
  };
  for (const key of Reflect.ownKeys(original)) {
    if (key !== "prototype") Object.defineProperty(hook, key, Object.getOwnPropertyDescriptor(original, key));
  }
  target[name] = hook;
}

const box = value => (value === undefined ? undefined : { value });
const kServed = { value: undefined };

function settle(promise, callback) {
  if (promise === undefined) return;
  promise.then(
    value => (value === true ? nextTick(callback, null) : nextTick(callback, null, value)),
    err => nextTick(callback, err),
  );
  return kServed;
}

function validateBlobOptions(options = kEmptyObject) {
  validateObject(options, "options");
  const { type = "" } = options;
  validateString(type, "options.type");
}

function attempt(serve) {
  return function () {
    try {
      return serve.$apply(this, arguments);
    } catch (err) {
      return { value: Promise.$reject(err) };
    }
  };
}

let isInstalled = false;
function install() {
  if (isInstalled) return;
  isInstalled = true;
  const binding = require("internal/fs/binding");
  for (const name in operations) hookOperation(binding, name, operations[name]);
  hookExists(binding);
  hookCopy(binding);

  // The functions that do not come down to one operation of the binding.
  const fs = require("node:fs");
  for (const name of ["createReadStream", "createWriteStream", "watch", "watchFile", "opendirSync"]) {
    hookExport(fs, name, function (a, b, c) {
      return box(this[name](a, b, c));
    });
  }
  for (const name of ["rmSync", "rmdirSync", "unwatchFile"]) {
    hookExport(fs, name, function (a, b) {
      if (this[name](a, b)) return kServed;
    });
  }
  for (const name of ["rm", "rmdir"]) {
    hookExport(fs, name, function (path, options, callback) {
      if (typeof options === "function") {
        callback = options;
        options = undefined;
      }
      validateFunction(callback, "cb");
      return settle(this[name](path, options), callback);
    });
  }
  hookExport(fs, "openAsBlobSync", function (path, options) {
    validateBlobOptions(options);
    return box(this.openAsBlobSync(getValidatedFsPath(path), options));
  });
  hookExport(fs, "openAsBlob", function (path, options) {
    validateBlobOptions(options);
    const blob = this.openAsBlob(path, options);
    if (blob !== undefined) return { value: Promise.$resolve(blob) };
  });
  hookExport(fs, "opendir", function (path, options, callback) {
    callback = typeof options === "function" ? options : callback;
    validateFunction(callback, "callback");
    try {
      const dir = this.opendirSync(path, options);
      if (dir === undefined) return;
      nextTick(callback, null, dir);
    } catch (err) {
      nextTick(callback, err);
    }
    return kServed;
  });
  if (process.platform === "win32") {
    hookExport(fs, "realpathSync", function (path, options) {
      return box(this.realpathSync(path, options));
    });
    hookExport(fs, "realpath", function (path, options, callback) {
      if (typeof options === "function") {
        callback = options;
        options = undefined;
      }
      validateFunction(callback, "cb");
      return settle(this.realpath(path, options), callback);
    });
  }

  const promises = require("node:fs/promises");
  for (const name of ["rm", "rmdir", "lchmod"]) {
    hookExport(
      promises,
      name,
      attempt(function (a, b) {
        return box(this[name](a, b)?.then(nothing));
      }),
    );
  }
  hookExport(
    promises,
    "open",
    attempt(function (path, flags, mode) {
      return box(this.promisesOpen(path, flags, mode));
    }),
  );
  hookExport(
    promises,
    "writeFile",
    attempt(function (path, data, options) {
      ({ 2: options } = writeFileArgs(path, data, options));
      return box(rejectIfAborted(options.signal) ?? this.writeFile(path, data, options)?.then(nothing));
    }),
  );
  const watch = promises.watch;
  promises.watch = function (filename, options) {
    if (vfsState.handlers === null) return watch.$apply(this, arguments);
    return watchLazily(filename, options);
  };
  copyFunctionProperties(promises.watch, watch);
  async function* watchLazily(filename, options = {}) {
    yield* vfsState.handlers?.promisesWatch(filename, options) ?? watch(filename, options);
  }
}

export default { install };
