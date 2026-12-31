// Hardcoded module "node:fs/promises"
const types = require("node:util/types");
const EventEmitter = require("node:events");
const fs = require("internal/fs/binding");
const {
  validateInteger,
  validateBoolean,
  validateObject,
  validateAbortSignal,
  validateEncoding,
} = require("internal/validators");

const constants = $processBindingConstants.fs;

var PromisePrototypeFinally = $Promise.prototype.finally; //TODO
var SymbolAsyncDispose = Symbol.asyncDispose;
var ObjectFreeze = Object.freeze;

const kFd = Symbol("kFd");
const kRefs = Symbol("kRefs");
const kClosePromise = Symbol("kClosePromise");
const kCloseResolve = Symbol("kCloseResolve");
const kCloseReject = Symbol("kCloseReject");
const kRef = Symbol("kRef");
const kUnref = Symbol("kUnref");
const kTransfer = Symbol("kTransfer");
const kTransferList = Symbol("kTransferList");
const kDeserialize = Symbol("kDeserialize");
const kEmptyObject = ObjectFreeze(Object.create(null));
const kFlag = Symbol("kFlag");
const kLocked = Symbol("kLocked");
const kCloseSync = Symbol("kCloseSync");

var SymbolDispose = Symbol.dispose;

// Default chunk size for FileHandle.pull/pullSync/writer (matches Node.js).
const kIterDefaultChunkSize = 131072;

let Interface: $BunModules["node:readline"]["Interface"] | undefined; // lazy value for require("node:readline").Interface.

function watch(filename: string | Buffer | URL, options: $Node.WatchOptions & { ignore?: unknown } = {}) {
  type Event = {
    __proto__?: null;
    eventType: string;
    filename: string | Buffer | Error | undefined;
  };

  if (typeof filename !== "string") {
    if (Buffer.isBuffer(filename)) {
      filename = filename.toString();
    } else {
      const path = require("internal/url").toPathIfFileURL(filename);
      if (typeof path !== "string") throw $ERR_INVALID_ARG_TYPE("filename", ["string", "Buffer", "URL"], filename);
      filename = path;
    }
  }
  let nextEventResolve: (() => void) | null = null;
  if (typeof options === "string") {
    options = { encoding: options };
  }
  const queue = $createFIFO() as InstanceType<typeof import("internal/fifo").default<Event>>;
  const ignoreMatcher = require("internal/fs/watch").createIgnoreMatcher(options?.ignore);
  const signal = options?.signal;
  validateAbortSignal(signal, "options.signal");
  function makeAbortError() {
    return $makeAbortError(undefined, { cause: signal!.reason });
  }

  // node never creates the native handle when the signal is already
  // aborted (its async generator throws on first next() before opening
  // it); creating one here would leak it, since the "abort" event never
  // fires for a pre-aborted signal.
  if (signal?.aborted) {
    return {
      [Symbol.asyncIterator]() {
        let closed = false;
        return {
          async next() {
            if (closed) return { value: undefined, done: true };
            closed = true;
            throw makeAbortError();
          },
          return() {
            closed = true;
            return { value: undefined, done: true };
          },
        };
      },
    };
  }

  const watcher = fs.watch(filename, options || {}, (eventType, filename) => {
    if (eventType !== "close" && eventType !== "error" && filename != null && ignoreMatcher?.(filename)) {
      return;
    }
    queue.push({ __proto__: null, eventType, filename });
    if (nextEventResolve) {
      const resolve = nextEventResolve;
      nextEventResolve = null;
      resolve();
    }
  });

  function onAbort() {
    watcher.close();
    if (nextEventResolve) {
      const resolve = nextEventResolve;
      nextEventResolve = null;
      resolve();
    }
  }
  signal?.addEventListener("abort", onAbort, { once: true });
  // {once: true} only auto-removes when the event fires; detach explicitly on
  // the other exit paths so a long-lived signal doesn't retain this closure.
  function removeAbortListener() {
    signal?.removeEventListener("abort", onAbort);
  }

  return {
    [Symbol.asyncIterator]() {
      let closed = false;
      return {
        async next() {
          while (!closed) {
            if (signal?.aborted) {
              closed = true;
              throw makeAbortError();
            }
            let event: Event;
            while ((event = queue.shift()!)) {
              if (event.eventType === "close") {
                closed = true;
                removeAbortListener();
                return { value: undefined, done: true };
              }
              if (event.eventType === "error") {
                closed = true;
                watcher.close();
                removeAbortListener();
                throw event.filename;
              }
              return { value: event, done: false };
            }
            const { promise, resolve } = Promise.withResolvers<void>();
            nextEventResolve = resolve;
            await promise;
          }
          return { value: undefined, done: true };
        },

        return() {
          if (!closed) {
            watcher.close();
            closed = true;
            removeAbortListener();
            if (nextEventResolve) {
              const resolve = nextEventResolve;
              nextEventResolve = null;
              resolve();
            }
          }
          return { value: undefined, done: true };
        },
      };
    },
  };
}

// attempt to use the native code version if possible
// and on MacOS, simple cases of recursive directory trees can be done in a single `clonefile()`
// using filter and other options uses a lazily loaded js fallback ported from node.js
async function cp(src, dest, options) {
  const { validateCpOptions } = require("internal/fs/cp-sync");
  const { getValidatedFsPath } = require("internal/validators");
  options = validateCpOptions(options);
  src = getValidatedFsPath(src, "src");
  dest = getValidatedFsPath(dest, "dest");
  const { filter, dereference, preserveTimestamps, verbatimSymlinks, mode, errorOnExist, force, recursive } = options;
  if (!filter && !dereference && !preserveTimestamps && !verbatimSymlinks && !mode && !errorOnExist && force) {
    const { ok, checked } = await require("internal/fs/cp").tryNativeFastPath(src, dest, options);
    if (ok) {
      return fs.cp(src, dest, recursive, errorOnExist, force, mode);
    }
    return require("internal/fs/cp").cpFn(src, dest, options, checked);
  }
  return require("internal/fs/cp").cpFn(src, dest, options);
}

function settleFromNodeCallback<T>(
  resolve: (value: T) => void,
  reject: (reason: unknown) => void,
  err: unknown,
  value: T,
) {
  if (err) reject(err);
  else resolve(value);
}

async function opendir(dir: string, options?) {
  // Delegate to the callback form so the eager path check (ENOTDIR/ENOENT at
  // open time, like node) runs on an async stat instead of blocking.
  const { promise, resolve, reject } = Promise.withResolvers<import("node:fs").Dir>();
  require("node:fs").opendir(
    dir,
    options,
    settleFromNodeCallback.bind(null, resolve as (value: unknown) => void, reject),
  );
  return promise;
}

// Node.js closes a FileHandle's fd in its native finalizer and raises
// ERR_INVALID_STATE (DEP0137 end-of-life) when collected without close().
// Mirror that with a FinalizationRegistry so dropped handles don't leak fds.
let fileHandleRegistry: FinalizationRegistry<{ fd: number; path: string | undefined }> | undefined;
if (USES_THREADS) fileHandleRegistry = new FinalizationRegistry(onFileHandleCollected);

// close(), [kRef]() and [kUnref]() of a FileHandle that threads may share.
const kClosedBy = USES_THREADS ? Symbol("kClosedBy") : undefined!;
function closeSharedHandle(handle: any): Promise<void> | undefined {
  const { lock, unlock } = require("internal/threads");
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  // Not in a finally(), which would make other closers wait for this thread.
  const finishWith = (settle: (result: any) => void) => (result: unknown) => {
    handle[kClosePromise] = handle[kCloseReject] = handle[kCloseResolve] = undefined;
    settle(result);
  };
  lock(handle);
  try {
    if (handle[kFd] === -1) return undefined;
    if (handle[kClosePromise]) return handle[kClosePromise];
    handle[kCloseResolve] = finishWith(resolve);
    handle[kCloseReject] = finishWith(reject);
    handle[kClosePromise] = promise;
  } finally {
    unlock(handle);
  }
  fileHandleRegistry!.unregister(handle);
  handle[kUnref]();
  handle.emit("close");
  return promise;
}

function newCloser() {
  return {};
}

function refSharedHandle(handle: any, syscall: string | undefined): void {
  const { lock, unlock, ofThread } = require("internal/threads");
  lock(handle);
  try {
    handle[kRefs]++;
  } finally {
    unlock(handle);
  }
  // The caller may have read the descriptor before that.
  const closedBy = handle[kClosedBy];
  if (closedBy === undefined || closedBy === ofThread(newCloser)) return;
  if (syscall === undefined) throw $ERR_INVALID_STATE("The FileHandle is closed");
  throwEBADFIfNecessary(syscall, -1);
}

function unrefSharedHandle(handle: any, close: (fd: number) => Promise<void>): void {
  const { lock, unlock, ofThread } = require("internal/threads");
  let fd: number;
  lock(handle);
  try {
    if (--handle[kRefs] !== 0 || handle[kClosedBy] !== undefined) return;
    fd = handle[kFd];
    handle[kFd] = -1;
    Object.$defineProperty(handle, kClosedBy, { __proto__: null, value: ofThread(newCloser) } as PropertyDescriptor);
  } finally {
    unlock(handle);
  }
  (fd !== -1 ? close(fd) : Promise.$resolve()).$then(handle[kCloseResolve], handle[kCloseReject]);
}

function onFileHandleCollected(held: { fd: number; path: string | undefined }) {
  try {
    fs.closeSync(held.fd);
  } catch {}
  const suffix = held.path !== undefined ? ` (${held.path})` : "";
  const err: NodeJS.ErrnoException = new Error(
    "A FileHandle object was closed during garbage collection. This used to be allowed " +
      "with a deprecation warning but is now considered an error. Please close FileHandle " +
      `objects explicitly. File descriptor: ${held.fd}${suffix}`,
  );
  err.code = "ERR_INVALID_STATE";
  process.nextTick(() => {
    throw err;
  });
}

declare global {
  namespace $Node {
    interface FileHandle extends EventEmitter {
      readonly fd: number;
      /** -1 once the handle is closed. */
      [kFd]: number;
      [kRef](syscall?: string): void;
      [kUnref](): void;
      [kDeserialize](data: { fd: number; flag: string | number }): void;
      read<T extends ArrayBufferView>(
        buffer: T,
        offset?: number | FileHandleReadOptions | null,
        length?: number | null,
        position?: number | bigint | null,
      ): Promise<{ buffer: T; bytesRead: number }>;
      read(
        buffer?: ArrayBufferView | FileHandleReadOptions | null,
        offset?: number | FileHandleReadOptions | null,
        length?: number | null,
        position?: number | bigint | null,
      ): Promise<{ buffer: ArrayBufferView; bytesRead: number }>;
      write<T extends string | ArrayBufferView>(
        data: T,
        offsetOrPosition?: number | { offset?: number; length?: number; position?: number | null } | null,
        lengthOrEncoding?: number | string | null,
        position?: number | null,
      ): Promise<{ buffer: T; bytesWritten: number }>;
      writev(
        buffers: readonly ArrayBufferView[],
        position?: number | null,
      ): Promise<{ bytesWritten: number; buffers: readonly ArrayBufferView[] }>;
      sync(): Promise<void>;
      close(): Promise<void>;
      createReadStream(options?: object): ReadStream;
      truncate(len?: number): Promise<void>;
    }

    interface FileHandleReadOptions {
      buffer?: ArrayBufferView;
      offset?: number | null;
      length?: number | null;
      position?: number | bigint | null;
    }

    interface FileHandleConstructor {
      new (fd: number, flag?: string | number, path?: string): FileHandle;
      prototype: any;
    }
  }
}

const private_symbols: {
  kRef: typeof kRef;
  kUnref: typeof kUnref;
  kFd: typeof kFd;
  kTransfer: typeof kTransfer;
  kTransferList: typeof kTransferList;
  kDeserialize: typeof kDeserialize;
  FileHandle: $Node.FileHandleConstructor;
} = {
  kRef,
  kUnref,
  kFd,
  kTransfer,
  kTransferList,
  kDeserialize,
  FileHandle: null!,
};

const _readFile = fs.readFile.bind(fs);
const _writeFile = fs.writeFile.bind(fs);
const _appendFile = fs.appendFile.bind(fs);

type TailParameters<F> = F extends (first: any, ...rest: infer Rest) => any ? Rest : never;

// The native call takes the number alone. A collected handle closes it.
async function withHandle(fn, handle, args) {
  try {
    return await fn(handle[kFd], ...args);
  } finally {
    // Reading it here keeps the handle in this function's frame across the await.
    void handle[kFd];
  }
}

function writeFileTo(fdOrPath, ...args: TailParameters<typeof _writeFile>) {
  if (
    !$isTypedArrayView(args[0]) &&
    typeof args[0] !== "string" &&
    ($isCallable(args[0]?.[Symbol.iterator]) || $isCallable(args[0]?.[Symbol.asyncIterator]))
  ) {
    $debug("fs.promises.writeFile async iterator slow path!");
    // Node accepts an arbitrary async iterator here
    // @ts-expect-error
    return writeFileAsyncIterator(fdOrPath, ...args);
  }
  return _writeFile(fdOrPath, ...args);
}

// Argument validation must run at the first .next(), not at call time: Node's
// fs/promises glob is an async generator whose body constructs Glob lazily.
async function* glob(pattern, options) {
  yield* new (require("internal/fs/glob").Glob)(pattern, options).glob();
}

const exports = {
  access: asyncWrap(fs.access, "access"),
  appendFile: async function (fileHandleOrFdOrPath, ...args: TailParameters<typeof _appendFile>) {
    if (fileHandleOrFdOrPath?.[kFd] !== undefined) return withHandle(_appendFile, fileHandleOrFdOrPath, args);
    return _appendFile(fileHandleOrFdOrPath, ...args);
  },
  close: asyncWrap(fs.close, "close"),
  copyFile: asyncWrap(fs.copyFile, "copyFile"),
  cp,
  exists: async function exists() {
    try {
      return await fs.exists.$apply(fs, arguments);
    } catch {
      return false;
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
  lchmod:
    constants.O_SYMLINK !== undefined
      ? asyncWrap(fs.lchmod, "lchmod")
      : async function lchmod(_path, _mode) {
          throw $ERR_METHOD_NOT_IMPLEMENTED("lchmod()");
        },
  lchown: asyncWrap(fs.lchown, "lchown"),
  link: asyncWrap(fs.link, "link"),
  lstat: asyncWrap(fs.lstat, "lstat"),
  mkdir: asyncWrap(fs.mkdir, "mkdir"),
  mkdtemp: asyncWrap(fs.mkdtemp, "mkdtemp"),
  mkdtempDisposable: async function mkdtempDisposable(prefix, options) {
    const path = await fs.mkdtemp(prefix, options);
    // Stash the full path in case of process.chdir()
    const fullPath = require("node:path").resolve(path);
    async function remove() {
      // force makes repeated removal a no-op; real failures (EACCES) still throw
      await fs.rm(fullPath, { recursive: true, force: true });
    }
    return { path, remove, [Symbol.asyncDispose]: remove };
  },
  statfs: asyncWrap(fs.statfs, "statfs"),
  open: async (path, flags = "r", mode = 0o666) => {
    // Snapshot the path as a string before the fd is opened so a throwing
    // Buffer/URL toString cannot leak the fd, and the registry never retains
    // the caller's object.
    const pathForDiag = typeof path === "string" ? path : path == null ? undefined : String(path);
    return new private_symbols.FileHandle(await fs.open(path, flags, mode), flags, pathForDiag);
  },
  read: asyncWrap(fs.read, "read"),
  write: asyncWrap(fs.write, "write"),
  readdir: asyncWrap(fs.readdir, "readdir"),
  readFile: async function (fileHandleOrFdOrPath, ...args: TailParameters<typeof _readFile>) {
    if (fileHandleOrFdOrPath?.[kFd] !== undefined) return withHandle(_readFile, fileHandleOrFdOrPath, args);
    return _readFile(fileHandleOrFdOrPath, ...args);
  },
  writeFile: async function (fileHandleOrFdOrPath, ...args: TailParameters<typeof _writeFile>) {
    if (fileHandleOrFdOrPath?.[kFd] !== undefined) return withHandle(writeFileTo, fileHandleOrFdOrPath, args);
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
    if (typeof options === "object" && options !== null) {
      // Node merges the caller's options over the defaults with a spread, which
      // copies own enumerable keys only -- including ones holding `undefined`.
      // Normalize here so the native parser sees exactly that set.
      options = { ...options };
    }
    if (!options?.recursive) {
      // node validates in JS and reports ERR_FS_EISDIR for directories
      // (same check as rmSync)
      let stats: $Node.Stats | undefined;
      try {
        stats = await fs.lstat(path);
      } catch {
        // let the native call produce the error (respects force/ENOENT)
      }
      if (stats?.isDirectory()) {
        throw require("internal/fs/cp-sync").fsEisdirError({
          code: "EISDIR",
          message: "is a directory",
          path,
          syscall: "rm",
          errno: $processBindingConstants.os.errno.EISDIR,
        });
      }
    }
    return fs.rm(path, options);
  },
  rmdir: async function rmdir(path, options) {
    // Node 26 removed `recursive` (DEP0147), but packages still pass it. Keep it working through `rm`.
    if (options?.recursive) return exports.rm(path, options);
    return fs.rmdir(path, options);
  },
  writev: async (fd, buffers, position) => {
    var bytesWritten = await fs.writev(fd, buffers, position);
    return {
      bytesWritten,
      buffers,
    };
  },
  readv: async (fd, buffers, position) => {
    var bytesRead = await fs.readv(fd, buffers, position);

    return {
      bytesRead,
      buffers,
    };
  },
  constants,
  watch,
  opendir,

  // "$data" is reuse of private symbol
  // this is used to export the private symbols to internal/fs/streams and node:http2 without making them public.
  $data: private_symbols,
};
export default exports;

// TODO: remove this in favor of just returning js functions that don't check `this`
function asyncWrap<F extends (...args: any[]) => Promise<unknown>>(fn: F, name: string): F;
function asyncWrap(fn: (...args: any[]) => Promise<unknown>, name: string) {
  const wrapped = async function (...args: unknown[]) {
    return fn.$apply(fs, args);
  };
  Object.defineProperty(wrapped, "name", { value: name });
  Object.defineProperty(wrapped, "length", { value: fn.length });
  return wrapped;
}

{
  const {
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
    close,
  } = exports;
  let isArrayBufferView: ((value: unknown) => value is ArrayBufferView) | undefined;

  // Partially taken from https://github.com/nodejs/node/blob/c25878d370/lib/internal/fs/promises.js#L148
  // These functions await the result so that errors propagate correctly with
  // async stack traces and so that the ref counting is correct.
  class FileHandle extends EventEmitter {
    constructor(fd: number, flag?: string | number, path?: string) {
      super();
      this[kFd] = fd ? fd : -1;
      this[kRefs] = 1;
      this[kClosePromise] = null;
      this[kFlag] = flag;
      if (this[kFd] !== -1) {
        (fileHandleRegistry ??= new FinalizationRegistry(onFileHandleCollected)).register(this, { fd, path }, this);
      }
    }

    getAsyncId() {
      throw new Error("BUN TODO FileHandle.getAsyncId");
    }

    get fd() {
      return this[kFd];
    }

    [kCloseResolve]: ((value: void) => void) | undefined;
    declare [kCloseReject]: ((reason?: unknown) => void) | undefined;
    [kFd]: number;
    [kFlag]: string | number | undefined;
    [kClosePromise]: Promise<void> | null | undefined;
    [kRefs]: number;
    declare [kLocked]: boolean | undefined;
    // needs to exist for https://github.com/nodejs/node/blob/8641d941893/test/parallel/test-worker-message-port-transfer-fake-js-transferable.js to pass
    [Symbol("messaging_transfer_symbol")]() {}

    async appendFile(data, options?: BufferEncoding | { encoding?: BufferEncoding | null; flush?: boolean } | null) {
      const fd = this[kFd];
      throwEBADFIfNecessary("writeFile", fd);
      let encoding: BufferEncoding = "utf8";
      let flush = false;
      if (options == null || typeof options === "function") {
      } else if (typeof options === "string") {
        encoding = options;
      } else {
        encoding = options?.encoding ?? encoding;
        flush = options?.flush ?? flush;
      }

      try {
        this[kRef]("writeFile");
        return await writeFile(fd, data, { encoding, flush, flag: this[kFlag] });
      } finally {
        this[kUnref]();
      }
    }

    async chmod(mode) {
      const fd = this[kFd];
      throwEBADFIfNecessary("fchmod", fd);

      try {
        this[kRef]("fchmod");
        return await fchmod(fd, mode);
      } finally {
        this[kUnref]();
      }
    }

    async chown(uid, gid) {
      const fd = this[kFd];
      throwEBADFIfNecessary("fchown", fd);

      try {
        this[kRef]("fchown");
        return await fchown(fd, uid, gid);
      } finally {
        this[kUnref]();
      }
    }

    async datasync() {
      const fd = this[kFd];
      throwEBADFIfNecessary("fdatasync", fd);

      try {
        this[kRef]("fdatasync");
        return await fdatasync(fd);
      } finally {
        this[kUnref]();
      }
    }

    async sync() {
      const fd = this[kFd];
      throwEBADFIfNecessary("fsync", fd);

      try {
        this[kRef]("fsync");
        return await fsync(fd);
      } finally {
        this[kUnref]();
      }
    }

    async read(bufferOrParams?, offset?, length?, position?) {
      const fd = this[kFd];
      throwEBADFIfNecessary("read", fd);

      let buffer = bufferOrParams;
      if (!types.isArrayBufferView(buffer)) {
        // This is fh.read(params)
        if (bufferOrParams !== undefined) {
          // validateObject(bufferOrParams, 'options', kValidateObjectAllowNullable);
          if (typeof bufferOrParams !== "object" || $isArray(bufferOrParams)) {
            throw $ERR_INVALID_ARG_TYPE("options", "object", bufferOrParams);
          }
        }
        ({
          buffer = Buffer.alloc(16384),
          offset = 0,
          length = buffer.byteLength - offset,
          position = null,
        } = bufferOrParams ?? kEmptyObject);
      }

      if (offset !== null && typeof offset === "object") {
        // This is fh.read(buffer, options)
        ({ offset = 0, length = buffer?.byteLength - offset, position = null } = offset);
      }

      if (offset == null) {
        offset = 0;
      } else {
        validateInteger(offset, "offset", 0);
      }

      length ??= buffer?.byteLength - offset;

      try {
        this[kRef]("read");
        const bytesRead = await read(fd, buffer, offset, length, position);
        return { buffer, bytesRead };
      } finally {
        this[kUnref]();
      }
    }

    async readv(buffers, position) {
      const fd = this[kFd];
      throwEBADFIfNecessary("readv", fd);

      try {
        this[kRef]("readv");
        return await readv(fd, buffers, position);
      } finally {
        this[kUnref]();
      }
    }

    async readFile(options) {
      const fd = this[kFd];
      throwEBADFIfNecessary("readFile", fd);

      try {
        this[kRef]("readFile");
        return await readFile(fd, options);
      } finally {
        this[kUnref]();
      }
    }

    readLines(options = undefined) {
      if (Interface === undefined) Interface = require("node:readline").Interface;
      return new Interface({
        input: this.createReadStream(options),
        crlfDelay: Infinity,
      });
    }

    async stat(options) {
      const fd = this[kFd];
      throwEBADFIfNecessary("fstat", fd);

      try {
        this[kRef]("fstat");
        return await fstat(fd, options);
      } finally {
        this[kUnref]();
      }
    }

    async truncate(len = 0) {
      const fd = this[kFd];
      throwEBADFIfNecessary("ftruncate", fd);

      try {
        this[kRef]("ftruncate");
        return await ftruncate(fd, len);
      } finally {
        this[kUnref]();
      }
    }

    async utimes(atime, mtime) {
      const fd = this[kFd];
      throwEBADFIfNecessary("futimes", fd);

      try {
        this[kRef]("futimes");
        return await futimes(fd, atime, mtime);
      } finally {
        this[kUnref]();
      }
    }

    write<T extends string | ArrayBufferView>(
      data: T,
      offsetOrPosition?: number | { offset?: number; length?: number; position?: number | null } | null,
      lengthOrEncoding?: number | string | null,
      position?: number | null,
    ): Promise<{ buffer: T; bytesWritten: number }>;
    async write(buffer, offset, length, position) {
      const fd = this[kFd];
      throwEBADFIfNecessary("write", fd);

      if (buffer?.byteLength === 0) return { __proto__: null, bytesWritten: 0, buffer };

      isArrayBufferView ??= require("node:util/types").isArrayBufferView;
      if (isArrayBufferView(buffer)) {
        if (typeof offset === "object") {
          ({ offset = 0, length = buffer.byteLength - offset, position = null } = offset ?? kEmptyObject);
        }

        if (offset == null) {
          offset = 0;
        }
        if (typeof length !== "number") length = buffer.byteLength - offset;
        if (typeof position !== "number") position = null;
      } else {
        // filehandle.write(string[, position[, encoding]]): `length` is the
        // encoding. Node rejects a non-string before it validates the encoding.
        if (typeof buffer !== "string") {
          throw $ERR_INVALID_ARG_TYPE("buffer", ["string", "Buffer", "TypedArray", "DataView"], buffer);
        }
        validateEncoding(buffer, length);
      }
      try {
        this[kRef]("write");
        return {
          buffer,
          bytesWritten: await write(fd, buffer, offset, length, position),
        };
      } finally {
        this[kUnref]();
      }
    }

    async writev(buffers, position) {
      const fd = this[kFd];
      throwEBADFIfNecessary("writev", fd);

      try {
        this[kRef]("writev");
        return await writev(fd, buffers, position);
      } finally {
        this[kUnref]();
      }
    }

    async writeFile(
      data: string,
      options: BufferEncoding | { encoding?: BufferEncoding | null; signal?: AbortSignal } | null = "utf8",
    ) {
      const fd = this[kFd];
      throwEBADFIfNecessary("writeFile", fd);
      let encoding: BufferEncoding = "utf8";
      let signal: AbortSignal | undefined = undefined;

      if (options == null || typeof options === "function") {
      } else if (typeof options === "string") {
        encoding = options;
      } else {
        encoding = options?.encoding ?? encoding;
        signal = options?.signal ?? undefined;
      }

      try {
        this[kRef]("writeFile");
        return await writeFile(fd, data, {
          encoding,
          flag: this[kFlag],
          signal,
        });
      } finally {
        this[kUnref]();
      }
    }

    async close() {
      if (USES_THREADS) return closeSharedHandle(this);
      const fd = this[kFd];
      if (fd === -1) {
        return Promise.$resolve();
      }

      if (this[kClosePromise]) {
        return this[kClosePromise];
      }

      fileHandleRegistry?.unregister(this);

      if (--this[kRefs] === 0) {
        this[kFd] = -1;
        this[kClosePromise] = PromisePrototypeFinally.$call(close(fd), () => {
          this[kClosePromise] = undefined;
        });
      } else {
        this[kClosePromise] = PromisePrototypeFinally.$call(
          new Promise((resolve, reject) => {
            this[kCloseResolve] = resolve;
            this[kCloseReject] = reject;
          }),
          () => {
            this[kClosePromise] = undefined;
            this[kCloseReject] = undefined;
            this[kCloseResolve] = undefined;
          },
        );
      }

      this.emit("close");
      return this[kClosePromise];
    }

    async [SymbolAsyncDispose]() {
      return this.close();
    }

    // Port of Node.js FileHandle.prototype.readableWebStream
    // (https://github.com/nodejs/node/blob/v26.3.0/lib/internal/fs/promises.js#L324).
    // The handle is locked for the lifetime of the stream, is kept referenced
    // until the stream ends or is cancelled, and closing the handle closes the
    // stream even while a reader holds it.
    readableWebStream(options = kEmptyObject) {
      const fd = this[kFd];
      // Node reports a closed or closing handle as ERR_INVALID_STATE here
      // rather than the EBADF the other FileHandle methods use.
      if (fd === -1) throw $ERR_INVALID_STATE("The FileHandle is closed");
      if (this[kClosePromise]) throw $ERR_INVALID_STATE("The FileHandle is closing");
      if (this[kLocked]) throw $ERR_INVALID_STATE("The FileHandle is locked");
      this[kLocked] = true;

      validateObject(options, "options");
      const { type = "bytes", autoClose = false } = options;
      validateBoolean(autoClose, "options.autoClose");

      if (type !== "bytes") {
        process.emitWarning(
          'A non-"bytes" options.type has no effect. A byte-oriented steam is always created.',
          "ExperimentalWarning",
        );
      }

      const handle = this;
      let controllerRef: ReadableByteStreamController | undefined;
      let done = false;

      async function ondone() {
        if (done) return;
        done = true;
        // Release the listener with the stream it was cancelling, so a drained
        // stream is not retained for the rest of the handle's life.
        handle.removeListener("close", onFileHandleClose);
        handle[kUnref]();
        if (autoClose) await handle.close();
      }

      // Node cancels the stream from here with the internal readableStreamCancel,
      // which is not reachable from JS. Closing the controller and then settling
      // any outstanding BYOB request ends the stream the same way, including when
      // a reader is attached and waiting on a read.
      function onFileHandleClose() {
        if (done) return;
        if (USES_THREADS && require("internal/threads").isOfAnotherThread(onFileHandleClose)) {
          require("internal/threads").callOnThreadOf(onFileHandleClose, () => {
            try {
              controllerRef?.close();
              controllerRef?.byobRequest?.respond(0);
            } catch {}
          });
          return void ondone();
        }
        try {
          controllerRef?.close();
        } catch {}
        try {
          controllerRef?.byobRequest?.respond(0);
        } catch {}
        ondone();
      }

      const readable = new ReadableStream({
        type: "bytes",
        autoAllocateChunkSize: 16384,

        start(controller: ReadableByteStreamController) {
          controllerRef = controller;
        },

        async pull(controller: ReadableByteStreamController) {
          const request = controller.byobRequest;
          // The handle can be closed while a pull is in flight, which settles the
          // request and drops the fd out from under the read below.
          if (request === null) return;
          const view = request.view!;

          let bytesRead;
          try {
            ({ bytesRead } = await (USES_THREADS
              ? require("internal/threads").here(handle.read(view, view.byteOffset, view.byteLength))
              : handle.read(view, view.byteOffset, view.byteLength)));
          } catch (err) {
            if (done) return;
            await ondone();
            throw err;
          }
          if (done) return;

          if (bytesRead === 0) {
            controller.close();
            await (USES_THREADS ? require("internal/threads").here(ondone()) : ondone());
          }

          controller.byobRequest!.respond(bytesRead);
        },

        async cancel() {
          await ondone();
        },
      });

      this[kRef]();
      if (USES_THREADS) require("internal/threads").markAsOfThisThread(onFileHandleClose);
      this.once("close", onFileHandleClose);

      return readable;
    }

    createReadStream(options = kEmptyObject) {
      const fd = this[kFd];
      throwEBADFIfNecessary("createReadStream", fd);
      return new (require("internal/fs/streams").ReadStream)(undefined, {
        highWaterMark: 64 * 1024,
        ...options,
        fd: this,
      });
    }

    createWriteStream(options = kEmptyObject) {
      const fd = this[kFd];
      throwEBADFIfNecessary("createWriteStream", fd);
      return new (require("internal/fs/streams").WriteStream)(undefined, {
        highWaterMark: 64 * 1024,
        ...options,
        fd: this,
      });
    }

    // Port of Node.js FileHandle.prototype.pull (lib/internal/fs/promises.js).
    // Returns the file contents as an AsyncIterable<Uint8Array[]> using the
    // iterable streams pull model. Optional transforms and options (including
    // AbortSignal) may be provided as trailing arguments.
    pull(...args) {
      if (this[kFd] === -1) throw $ERR_INVALID_STATE("The FileHandle is closed");
      if (this[kClosePromise]) throw $ERR_INVALID_STATE("The FileHandle is closing");
      if (this[kLocked]) throw $ERR_INVALID_STATE("The FileHandle is locked");

      const { parsePullArgs } = require("internal/streams/iter/utils");
      const { transforms, options = kEmptyObject } = parsePullArgs(args);

      const { autoClose = false, chunkSize: readSize = kIterDefaultChunkSize, signal } = options;
      let { start: pos = -1, limit: remaining = -1 } = options;

      const handle = this;
      const fd = this[kFd];

      validateBoolean(autoClose, "options.autoClose");

      if (pos !== -1) {
        validateInteger(pos, "options.start", 0);
      }
      if (remaining !== -1) {
        validateInteger(remaining, "options.limit", 1);
      }
      if (readSize !== undefined) {
        validateInteger(readSize, "options.chunkSize", 1);
      }
      if (signal !== undefined) {
        validateAbortSignal(signal, "options.signal");
      }

      if (signal?.aborted) {
        // Don't lock the handle: with transforms, the pull pipeline's
        // pre-abort branch returns a rejecting iterator without ever
        // consuming the source, so the unlock in its finally would never
        // run. Reject on first next() like the source itself would.
        return {
          __proto__: null,
          [Symbol.asyncIterator]() {
            let done = false;
            return {
              __proto__: null,
              async next() {
                if (done) return { value: undefined, done: true };
                done = true;
                if (autoClose) await handle.close();
                throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");
              },
              async return() {
                if (!done) {
                  done = true;
                  if (autoClose) await handle.close();
                }
                return { value: undefined, done: true };
              },
            };
          },
        };
      }

      this[kLocked] = true;

      const source = {
        __proto__: null,
        async *[Symbol.asyncIterator]() {
          // The fd was captured when pull() was called; the handle may have
          // been closed in between (an unstarted source doesn't hold a ref).
          if (handle[kFd] === -1) throw $ERR_INVALID_STATE("The FileHandle is closed");
          handle[kRef]();
          try {
            while (remaining !== 0) {
              if (signal?.aborted) {
                throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");
              }
              const toRead = remaining > 0 ? Math.min(readSize, remaining) : readSize;
              const buf: Buffer = Buffer.allocUnsafe(toRead);
              const bytesRead = (await read(fd, buf, 0, toRead, pos >= 0 ? pos : null)) || 0;
              if (bytesRead === 0) break;
              if (pos >= 0) pos += bytesRead;
              if (remaining > 0) remaining -= bytesRead;
              yield [bytesRead < toRead ? buf.subarray(0, bytesRead) : buf];
            }
          } finally {
            handle[kLocked] = false;
            handle[kUnref]();
            if (autoClose) {
              await handle.close();
            }
          }
        },
      };

      // If transforms provided, wrap with pull pipeline
      if (transforms.length > 0) {
        const pullArgs = [...transforms];
        if (options) {
          pullArgs.push(options);
        }
        return require("internal/streams/iter/pull").pull(source, ...pullArgs);
      }
      return source;
    }

    // Port of Node.js FileHandle.prototype.pullSync. Returns the file
    // contents as an Iterable<Uint8Array[]> using synchronous reads.
    pullSync(...args) {
      if (this[kFd] === -1) throw $ERR_INVALID_STATE("The FileHandle is closed");
      if (this[kClosePromise]) throw $ERR_INVALID_STATE("The FileHandle is closing");
      if (this[kLocked]) throw $ERR_INVALID_STATE("The FileHandle is locked");

      const { parsePullArgs } = require("internal/streams/iter/utils");
      const { transforms, options = kEmptyObject } = parsePullArgs(args);

      const { autoClose = false, chunkSize: readSize = kIterDefaultChunkSize } = options;
      let { start: pos = -1, limit: remaining = -1 } = options;

      const handle = this;
      const fd = this[kFd];

      validateBoolean(autoClose, "options.autoClose");

      if (pos !== -1) {
        validateInteger(pos, "options.start", 0);
      }
      if (remaining !== -1) {
        validateInteger(remaining, "options.limit", 1);
      }
      if (readSize !== undefined) {
        validateInteger(readSize, "options.chunkSize", 1);
      }

      this[kLocked] = true;

      const fsSync = require("node:fs");

      const source = {
        __proto__: null,
        [Symbol.iterator]() {
          // The fd was captured when pullSync() was called; the handle may
          // have been closed in between (an unstarted source doesn't hold a
          // ref).
          if (handle[kFd] === -1) throw $ERR_INVALID_STATE("The FileHandle is closed");
          // Acquire the ref per iteration (like pull()'s async generator), so
          // an iterable that is never consumed doesn't pin the handle open;
          // cleanup is idempotent so a stray next() after return() can't
          // double-unref.
          handle[kRef]();
          let done = false;
          let cleanedUp = false;
          function cleanup() {
            if (cleanedUp) return;
            cleanedUp = true;
            handle[kLocked] = false;
            handle[kUnref]();
            if (autoClose) {
              handle[kCloseSync]();
            }
          }
          return {
            __proto__: null,
            next() {
              if (done || remaining === 0) {
                if (!done) {
                  done = true;
                  cleanup();
                }
                return { value: undefined, done: true };
              }
              const toRead = remaining > 0 ? Math.min(readSize, remaining) : readSize;
              const buf: Buffer = Buffer.allocUnsafe(toRead);
              let bytesRead;
              try {
                bytesRead = fsSync.readSync(fd, buf, 0, toRead, pos >= 0 ? pos : null) || 0;
              } catch (err) {
                done = true;
                cleanup();
                throw err;
              }
              if (bytesRead === 0) {
                done = true;
                cleanup();
                return { value: undefined, done: true };
              }
              if (pos >= 0) pos += bytesRead;
              if (remaining > 0) remaining -= bytesRead;
              const chunk = bytesRead < toRead ? buf.subarray(0, bytesRead) : buf;
              return { value: [chunk], done: false };
            },
            return() {
              if (!done) {
                done = true;
                cleanup();
              }
              return { value: undefined, done: true };
            },
          };
        },
      };

      if (transforms.length > 0) {
        return require("internal/streams/iter/pull").pullSync(source, ...transforms);
      }
      return source;
    }

    // Port of Node.js FileHandle.prototype.writer. Returns an iterable-streams
    // Writer backed by this file handle. Supports writev() for batch writes,
    // handles zero-byte writes with retry (up to 5 attempts).
    writer(options = kEmptyObject) {
      if (this[kFd] === -1) throw $ERR_INVALID_STATE("The FileHandle is closed");
      if (this[kClosePromise]) throw $ERR_INVALID_STATE("The FileHandle is closing");
      if (this[kLocked]) throw $ERR_INVALID_STATE("The FileHandle is locked");

      const { toUint8Array, convertChunks } = require("internal/streams/iter/utils");

      validateObject(options, "options");
      const { autoClose = false, chunkSize: syncWriteThreshold = kIterDefaultChunkSize } = options;
      let { start: pos = -1, limit: bytesRemaining = -1 } = options;

      const handle = this;
      const fd = this[kFd];
      let totalBytesWritten = 0;
      let closed = false;
      let closing = false;
      let pendingEndPromise: Promise<number> | null = null;
      let error: unknown = null;
      // Count of in-flight async writes (write() doesn't serialize callers,
      // so several can be on the threadpool at once).
      let asyncPending = 0;
      // Set when end()/fail() must tear down while an async write is still on
      // the threadpool: writeAll/writevAll run it from their finally so the
      // fd is never closed under an in-flight write.
      let deferredTeardown: (() => void) | null = null;
      function runDeferredTeardown() {
        if (deferredTeardown !== null) {
          const teardown = deferredTeardown;
          deferredTeardown = null;
          teardown();
        }
      }

      validateBoolean(autoClose, "options.autoClose");

      if (pos !== -1) {
        validateInteger(pos, "options.start", 0);
      }
      if (bytesRemaining !== -1) {
        validateInteger(bytesRemaining, "options.limit", 1);
      }
      if (syncWriteThreshold !== undefined) {
        validateInteger(syncWriteThreshold, "options.chunkSize", 1);
      }

      if (USES_THREADS && require("internal/threads").exclusively(() => this[kLocked] || !(this[kLocked] = true)))
        throw $ERR_INVALID_STATE("The FileHandle is locked");
      this[kLocked] = true;
      // Acquire the ref on first actual write (like pull/pullSync defer it to
      // iteration) so an unused writer can't pin the handle and hang close().
      let refAcquired = false;
      function acquireRef() {
        if (USES_THREADS) return shared.acquireRef();
        if (!refAcquired) {
          refAcquired = true;
          handle[kRef]();
        }
      }
      function releaseRef() {
        if (refAcquired) {
          refAcquired = false;
          handle[kUnref]();
        }
      }

      const fsSync = require("node:fs");

      // Write a single buffer with retry on zero-byte writes (up to 5 retries).
      async function writeAll(
        buf: Uint8Array,
        offset: number,
        length: number,
        position: number,
        signal: AbortSignal | undefined,
      ) {
        acquireRef();
        if (USES_THREADS) shared.changePending(1);
        else asyncPending++;
        try {
          let retries = 0;
          while (length > 0) {
            const bytesWritten = (await write(fd, buf, offset, length, position >= 0 ? position : null)) || 0;

            signal?.throwIfAborted();

            if (bytesWritten === 0) {
              if (++retries > 5) {
                throw $ERR_OPERATION_FAILED("write failed after retries");
              }
            } else {
              retries = 0;
            }

            if (USES_THREADS) shared.didWrite(bytesWritten);
            else totalBytesWritten += bytesWritten;
            offset += bytesWritten;
            length -= bytesWritten;
            if (position >= 0) position += bytesWritten;
          }
        } catch (err) {
          // A failed/aborted write may have hit the disk partially and the
          // cursor/limit were advanced optimistically; the writer's state is
          // no longer trustworthy, so poison it like fail() does.
          if (!closed && !error) error = err;
          throw err;
        } finally {
          if (USES_THREADS) {
            shared.changePending(-1);
          } else if (--asyncPending === 0) {
            runDeferredTeardown();
          }
        }
      }

      // Writev with retry. On partial write, concatenates remaining
      // buffers and falls back to writeAll.
      async function writevAll(buffers: Uint8Array[], position: number, signal: AbortSignal | undefined) {
        acquireRef();
        if (USES_THREADS) shared.changePending(1);
        else asyncPending++;
        try {
          let totalSize = 0;
          for (let i = 0; i < buffers.length; i++) {
            totalSize += buffers[i].byteLength;
          }

          let retries = 0;
          while (totalSize > 0) {
            const { bytesWritten } = await writev(fd, buffers, position >= 0 ? position : null);

            signal?.throwIfAborted();

            if (bytesWritten === 0) {
              // Retry the writev as-is on a zero-byte write (up to 5 times)
              // instead of degrading to the concat fallback below.
              if (++retries > 5) {
                throw $ERR_OPERATION_FAILED("writev failed after retries");
              }
              continue;
            }
            retries = 0;

            if (USES_THREADS) shared.didWrite(bytesWritten);
            else totalBytesWritten += bytesWritten;
            totalSize -= bytesWritten;
            if (position >= 0) position += bytesWritten;

            if (totalSize > 0) {
              // Partial write - concatenate remaining and use writeAll.
              const remaining = Buffer.concat(buffers);
              const wrote = bytesWritten;
              await writeAll(remaining, wrote, remaining.length - wrote, position, signal);
              return;
            }
          }
        } catch (err) {
          // See writeAll: the optimistic cursor/limit accounting is invalid
          // after a failure, so subsequent writes must reject.
          if (!closed && !error) error = err;
          throw err;
        } finally {
          if (USES_THREADS) {
            shared.changePending(-1);
          } else if (--asyncPending === 0) {
            runDeferredTeardown();
          }
        }
      }

      // Synchronous write with retry. Throws on I/O error.
      function writeSyncAll(buf, offset, length, position) {
        let retries = 0;
        while (length > 0) {
          const bytesWritten = fsSync.writeSync(fd, buf, offset, length, position >= 0 ? position : null) || 0;
          if (bytesWritten === 0) {
            if (++retries > 5) {
              throw $ERR_OPERATION_FAILED("write failed after retries");
            }
          } else {
            retries = 0;
          }
          if (USES_THREADS) shared.didWrite(bytesWritten);
          else totalBytesWritten += bytesWritten;
          offset += bytesWritten;
          length -= bytesWritten;
          if (position >= 0) position += bytesWritten;
        }
      }

      function returnTotalBytesWritten() {
        return totalBytesWritten;
      }

      async function cleanup() {
        if (USES_THREADS ? !shared.closes(null) : closed) return;
        closed = true;
        handle[kLocked] = false;
        if (USES_THREADS ? shared.isWriting() : asyncPending) {
          const { promise, resolve, reject } = Promise.withResolvers();
          deferredTeardown = function deferredCleanupTeardown() {
            releaseRef();
            if (autoClose) {
              handle.close().$then(resolve, reject);
            } else {
              resolve(undefined);
            }
          };
          if (USES_THREADS) shared.changePending(0);
          return promise;
        }
        releaseRef();
        if (autoClose) {
          await handle.close();
        }
      }

      // A write reserves its range before it starts, and counts in `asyncPending` from then on, even a synchronous one.
      const shared = USES_THREADS
        ? (() => {
            const { lock, unlock } = require("internal/threads");
            let syncPending = 0;
            function locked<T>(fn: () => T): T {
              lock(handle);
              try {
                return fn();
              } finally {
                unlock(handle);
              }
            }
            const reserve = (size: number, sync: number): number | undefined =>
              locked(() => {
                if (
                  error ||
                  closed ||
                  closing ||
                  (sync && asyncPending > syncPending) ||
                  (bytesRemaining >= 0 && size > bytesRemaining)
                )
                  return;
                const position = pos;
                if (pos >= 0) pos += size;
                if (bytesRemaining > 0) bytesRemaining -= size;
                asyncPending++;
                syncPending += sync;
                return position;
              });
            /** With 0 after storing `deferredTeardown`, as the last write may have ended meanwhile. */
            function changePending(change: number, sync = 0) {
              locked(() => {
                syncPending += sync;
                if ((asyncPending += change) !== 0) return null;
                const teardown = deferredTeardown;
                if (teardown !== null) deferredTeardown = null;
                return teardown;
              })?.();
            }
            const didWrite = (size: number) => locked(() => (totalBytesWritten += size));
            return {
              changePending,
              didWrite,
              acquireRef() {
                if (locked(() => refAcquired)) return;
                // Before the flag, which lets other threads write. It throws if the handle has been closed.
                handle[kRef]();
                if (!locked(() => !refAcquired && (refAcquired = true))) handle[kUnref]();
              },
              hasFailed: () => locked(() => !!error),
              isWriting: () => locked(() => asyncPending > 0),
              isWritingAsync: () => locked(() => asyncPending > syncPending),
              closes: (reason: unknown, onlyIfIdle = false) =>
                locked(() => {
                  if (closed || (onlyIfIdle && asyncPending)) return false;
                  if (reason !== null) error = reason;
                  return (closed = true);
                }),
              end() {
                // Not the first caller's promise: its thread may be waiting for this one.
                if (!locked(() => !closing && (closing = true))) return Promise.$resolve(totalBytesWritten);
                return (pendingEndPromise = cleanup().$then(() => {
                  if (error) throw error;
                  return totalBytesWritten;
                }));
              },
              write(name: string, size: number, start: (position: number, size: number) => Promise<void>) {
                const position = reserve(+size, 0);
                if (position === undefined)
                  return Promise.$reject(
                    error ||
                      (closed || closing
                        ? $ERR_INVALID_STATE_TypeError("The writer is closed")
                        : $ERR_OUT_OF_RANGE(name, `<= ${bytesRemaining} bytes`, size)),
                  );
                try {
                  return start(position, size);
                } finally {
                  changePending(-1);
                }
              },
              writeSync(chunks: Uint8Array[], size: number, attempt: (position: number | null) => number) {
                // NaN if a chunk is not a buffer.
                if (!((size = +size) > 0)) return false;
                const position = reserve(size, 1);
                if (position === undefined) return false;
                let written = 0;
                let isFirstAttempt = false;
                try {
                  acquireRef();
                  isFirstAttempt = true;
                  written = attempt(position >= 0 ? position : null) || 0;
                  isFirstAttempt = false;
                  didWrite(written);
                  if (written < size)
                    writeSyncAll(
                      Buffer.concat(chunks),
                      written,
                      size - written,
                      position >= 0 ? position + written : -1,
                    );
                  return true;
                } catch (cause) {
                  locked(() => {
                    if (bytesRemaining >= 0) bytesRemaining += size;
                    if (position < 0) return;
                    if (pos === position + size) return void (pos = position + written);
                    // Another thread writes behind the gap, so this does what fail() does.
                    error ||= cause;
                    if (closed) return;
                    closed = true;
                    deferredTeardown = () => {
                      handle[kLocked] = false;
                      releaseRef();
                      if (autoClose) handle[kCloseSync]();
                    };
                  });
                  if (isFirstAttempt) return false;
                  throw cause;
                } finally {
                  changePending(-1, -1);
                }
              },
            };
          })()
        : (undefined as never);

      return {
        __proto__: null,
        write(chunk, options = kEmptyObject) {
          if (error) {
            return Promise.$reject(error);
          }
          if (closed) {
            return Promise.$reject($ERR_INVALID_STATE_TypeError("The writer is closed"));
          }
          if (USES_THREADS ? handle[kFd] === -1 && !closed : handle[kFd] === -1) {
            // The handle was closed before this writer took its ref.
            return Promise.$reject($ERR_INVALID_STATE("The FileHandle is closed"));
          }
          validateObject(options, "options");
          const { signal } = options;
          if (signal !== undefined) {
            validateAbortSignal(signal, "options.signal");
            if (signal.aborted) {
              return Promise.$reject(signal.reason);
            }
          }
          chunk = toUint8Array(chunk);
          if (USES_THREADS)
            return shared.write("write", chunk.byteLength, (at, size) => writeAll(chunk, 0, size, at, signal));
          let chunkByteLength;
          if (bytesRemaining >= 0 && (chunkByteLength = chunk.byteLength) > bytesRemaining) {
            return Promise.$reject($ERR_OUT_OF_RANGE("write", `<= ${bytesRemaining} bytes`, chunkByteLength));
          }
          if (bytesRemaining > 0) bytesRemaining -= chunkByteLength;
          chunkByteLength ??= chunk.byteLength;
          const position = pos;
          if (pos >= 0) pos += chunkByteLength;
          return writeAll(chunk, 0, chunkByteLength, position, signal);
        },

        writev(chunks, options = kEmptyObject) {
          if (error) {
            return Promise.$reject(error);
          }
          if (closed) {
            return Promise.$reject($ERR_INVALID_STATE_TypeError("The writer is closed"));
          }
          if (USES_THREADS ? handle[kFd] === -1 && !closed : handle[kFd] === -1) {
            return Promise.$reject($ERR_INVALID_STATE("The FileHandle is closed"));
          }
          validateObject(options, "options");
          const { signal } = options;
          if (signal !== undefined) {
            validateAbortSignal(signal, "options.signal");
            if (signal?.aborted) {
              return Promise.$reject(signal.reason);
            }
          }
          chunks = convertChunks(chunks);
          let totalSize = 0;
          for (let i = 0; i < chunks.length; i++) {
            totalSize += chunks[i].byteLength;
          }
          if (USES_THREADS) return shared.write("writev", totalSize, at => writevAll(chunks, at, signal));
          if (bytesRemaining >= 0 && totalSize > bytesRemaining) {
            return Promise.$reject($ERR_OUT_OF_RANGE("writev", `<= ${bytesRemaining} bytes`, totalSize));
          }
          if (bytesRemaining > 0) bytesRemaining -= totalSize;
          const position = pos;
          if (pos >= 0) pos += totalSize;
          return writevAll(chunks, position, signal);
        },

        writeSync(chunk) {
          if (error || closed || (USES_THREADS ? shared.isWritingAsync() : asyncPending)) return false;
          if (USES_THREADS ? handle[kFd] === -1 && !closed : handle[kFd] === -1)
            throw $ERR_INVALID_STATE("The FileHandle is closed");
          chunk = toUint8Array(chunk);
          const length = chunk.byteLength;
          if (length > syncWriteThreshold) return false;
          if (length === 0) return true;
          if (USES_THREADS) return shared.writeSync([chunk], length, at => fsSync.writeSync(fd, chunk, 0, length, at));
          if (bytesRemaining >= 0 && length > bytesRemaining) return false;
          const position = pos;
          // First attempt - if this fails, return false so pipeTo can
          // fall back to async write().
          let bytesWritten;
          acquireRef();
          try {
            bytesWritten = fsSync.writeSync(fd, chunk, 0, length, position >= 0 ? position : null) || 0;
          } catch {
            return false;
          }
          totalBytesWritten += bytesWritten;
          if (position >= 0) {
            pos = position + bytesWritten;
          }
          if (bytesWritten === length) {
            if (bytesRemaining > 0) bytesRemaining -= length;
            return true;
          }
          // Partial write - bytes are on disk. Must complete or throw.
          writeSyncAll(chunk, bytesWritten, length - bytesWritten, position >= 0 ? position + bytesWritten : -1);
          // writeSyncAll only advances its local position; move the cursor
          // past the whole chunk so the next write doesn't overwrite its tail.
          if (position >= 0) {
            pos = position + length;
          }
          if (bytesRemaining > 0) bytesRemaining -= length;
          return true;
        },

        writevSync(chunks) {
          if (error || closed || (USES_THREADS ? shared.isWritingAsync() : asyncPending)) return false;
          if (USES_THREADS ? handle[kFd] === -1 && !closed : handle[kFd] === -1)
            throw $ERR_INVALID_STATE("The FileHandle is closed");
          chunks = convertChunks(chunks);
          let totalSize = 0;
          for (let i = 0; i < chunks.length; i++) {
            totalSize += chunks[i].byteLength;
          }
          if (totalSize > syncWriteThreshold) return false;
          if (totalSize === 0) return true;
          if (USES_THREADS) return shared.writeSync(chunks, totalSize, at => fsSync.writevSync(fd, chunks, at));
          if (bytesRemaining >= 0 && totalSize > bytesRemaining) return false;
          const position = pos;
          let bytesWritten;
          acquireRef();
          try {
            bytesWritten = fsSync.writevSync(fd, chunks, position >= 0 ? position : null) || 0;
          } catch {
            return false;
          }
          totalBytesWritten += bytesWritten;
          if (position >= 0) {
            pos = position + bytesWritten;
          }
          if (bytesWritten === totalSize) {
            if (bytesRemaining > 0) bytesRemaining -= totalSize;
            return true;
          }
          // Partial writev - bytes are on disk. Must complete or throw.
          const rest = Buffer.concat(chunks);
          writeSyncAll(
            rest,
            bytesWritten,
            rest.byteLength - bytesWritten,
            position >= 0 ? position + bytesWritten : -1,
          );
          // writeSyncAll only advances its local position; move the cursor
          // past all chunks so the next write doesn't overwrite their tail.
          if (position >= 0) {
            pos = position + totalSize;
          }
          if (bytesRemaining > 0) bytesRemaining -= totalSize;
          return true;
        },

        end(options = kEmptyObject) {
          if (error) {
            return Promise.$reject(error);
          }
          if (closed) {
            if (USES_THREADS && shared.hasFailed()) return Promise.$reject(error);
            return Promise.$resolve(totalBytesWritten);
          }
          if (!USES_THREADS && closing) {
            return pendingEndPromise;
          }
          validateObject(options, "options");
          const { signal } = options;
          if (signal !== undefined) {
            validateAbortSignal(signal, "options.signal");
            if (signal.aborted) {
              return Promise.$reject(signal.reason);
            }
          }
          if (USES_THREADS) return shared.end();
          closing = true;
          pendingEndPromise = cleanup().$then(returnTotalBytesWritten);
          return pendingEndPromise;
        },

        endSync() {
          if (error) return -1;
          if (closed) return USES_THREADS && shared.hasFailed() ? -1 : totalBytesWritten;
          if (USES_THREADS ? !shared.closes(null, true) : asyncPending) return -1;
          closed = true;
          handle[kLocked] = false;
          releaseRef();
          if (autoClose) {
            handle[kCloseSync]();
          }
          return totalBytesWritten;
        },

        fail(reason?: unknown) {
          if (closed || error) return;
          if (!USES_THREADS) error = reason ?? $ERR_INVALID_STATE("Failed");
          else if (!shared.closes(reason ?? $ERR_INVALID_STATE("Failed"))) return;
          closed = true;
          handle[kLocked] = false;
          function teardown() {
            releaseRef();
            if (autoClose) {
              handle[kCloseSync]();
            }
          }
          if (USES_THREADS ? shared.isWriting() : asyncPending) {
            // an async write is still using the fd - tear down after it lands
            deferredTeardown = teardown;
            if (USES_THREADS) shared.changePending(0);
            return;
          }
          teardown();
        },

        [SymbolAsyncDispose](this: { fail(reason?: unknown): void }) {
          if (closing) {
            return pendingEndPromise ?? Promise.$resolve();
          }
          if (!closed && !error) {
            this.fail();
          }
          return Promise.$resolve();
        },

        [SymbolDispose](this: { fail(reason?: unknown): void }) {
          this.fail();
        },
      };
    }

    // Synchronously close the FileHandle (used by pullSync/writer autoClose).
    [kCloseSync]() {
      if (this[kFd] === -1) return;
      if (this[kClosePromise]) {
        throw $ERR_INVALID_STATE("The FileHandle is closing");
      }
      const fd = this[kFd];
      this[kFd] = -1;
      fileHandleRegistry?.unregister(this);
      require("node:fs").closeSync(fd);
      this.emit("close");
    }

    [kTransfer]() {
      if (this[kClosePromise] || this[kRefs] > 1) {
        throw new DOMException("Cannot transfer FileHandle while in use", "DataCloneError");
      }

      const fd = this[kFd];
      const flag = this[kFlag];
      this[kFd] = -1;
      fileHandleRegistry?.unregister(this);
      return {
        data: { fd, flag },
        deserializeInfo: "internal/fs/promises:FileHandle",
      };
    }

    [kTransferList]() {
      return [];
    }

    [kDeserialize]({ fd, flag }) {
      this[kFd] = fd;
      this[kFlag] = flag;
      if (fd !== -1) {
        (fileHandleRegistry ??= new FinalizationRegistry(onFileHandleCollected)).register(
          this,
          { fd, path: undefined },
          this,
        );
      }
    }

    [kRef](syscall?: string) {
      if (USES_THREADS) return refSharedHandle(this, syscall);
      this[kRefs]++;
    }

    [kUnref]() {
      if (USES_THREADS) return unrefSharedHandle(this, close);
      if (--this[kRefs] === 0) {
        // Close the captured fd directly: this.close() would see kFd === -1
        // and short-circuit without ever closing the descriptor, leaking it
        // on the deferred-close path (close() called while an op was still
        // in flight).
        const fd = this[kFd];
        this[kFd] = -1;
        (fd !== -1 ? close(fd) : Promise.$resolve()).$then(this[kCloseResolve], this[kCloseReject]);
      }
    }
  }
  private_symbols.FileHandle = FileHandle;
  const fileHandles = require("internal/fs/file_handles");
  fileHandles.internals = private_symbols;
  fileHandles.whenLoaded?.(private_symbols);
}

function throwEBADFIfNecessary(fn: string, fd) {
  if (fd === undefined) {
    // A FileHandle method invoked with a foreign receiver (fn.call({})); node's
    // fsCall asserts on the missing internal slot before touching the fd.
    throw $ERR_INTERNAL_ASSERTION(
      "handle must be an instance of FileHandle" + require("internal/shared").kInternalAssertionSuffix,
    );
  }
  if (fd === -1) {
    const err: any = new Error("Bad file descriptor");
    err.code = "EBADF";
    err.name = "SystemError";
    err.syscall = fn;
    throw err;
  }
}

async function writeFileAsyncIteratorInner(fd, iterable, encoding, signal: AbortSignal | null) {
  const writer = Bun.file(fd).writer() as $Node.FileSink;
  if (USES_THREADS) require("internal/threads").markAsOfThisThread(writer);

  const mustRencode = !(encoding === "utf8" || encoding === "utf-8" || encoding === "binary" || encoding === "buffer");

  try {
    for await (let chunk of iterable) {
      if (USES_THREADS && require("internal/threads").isOfAnotherThread(writer))
        await require("internal/threads").returnToThreadOf(writer);
      if (signal?.aborted) {
        throw $makeAbortError(undefined, { cause: signal.reason });
      }

      if (mustRencode && typeof chunk === "string") {
        $debug("Re-encoding chunk to", encoding);
        chunk = Buffer.from(chunk, encoding);
      } else if ($isUndefinedOrNull(chunk)) {
        throw $ERR_INVALID_ARG_TYPE("chunk", ["string", "ArrayBufferView", "ArrayBuffer"], chunk);
      }

      const prom = writer.write(chunk);
      if ($isPromise(prom)) await prom;
    }
  } finally {
    if (USES_THREADS && require("internal/threads").isOfAnotherThread(writer))
      await require("internal/threads").returnToThreadOf(writer);
    await writer.end();
  }
}

async function writeFileAsyncIterator(fdOrPath, iterable, optionsOrEncoding, flag, mode) {
  let encoding;
  let signal: AbortSignal | null = null;
  if (typeof optionsOrEncoding === "object") {
    encoding = optionsOrEncoding?.encoding ?? (encoding || "utf8");
    flag = optionsOrEncoding?.flag || flag || "w";
    mode = optionsOrEncoding?.mode ?? (mode || 0o666);
    signal = optionsOrEncoding?.signal ?? null;
    if (USES_THREADS) require("internal/threads").followSignal(signal);
    if (signal?.aborted) {
      throw $makeAbortError(undefined, { cause: signal.reason });
    }
  } else if (typeof optionsOrEncoding === "string" || optionsOrEncoding == null) {
    encoding = optionsOrEncoding || "utf8";
    flag ??= "w";
    mode ??= 0o666;
  }

  if (!Buffer.isEncoding(encoding)) {
    // ERR_INVALID_OPT_VALUE_ENCODING was removed in Node v15.
    throw new TypeError(`Unknown encoding: ${encoding}`);
  }

  const mustClose = typeof fdOrPath !== "number";
  if (mustClose) {
    // Rely on fs.open for further argument validaiton.
    fdOrPath = await fs.open(fdOrPath, flag, mode);
  }

  if (signal?.aborted) {
    if (mustClose) await fs.close(fdOrPath);
    throw $makeAbortError(undefined, { cause: signal.reason });
  }

  try {
    await writeFileAsyncIteratorInner(fdOrPath, iterable, encoding, signal);
  } finally {
    if (mustClose) await fs.close(fdOrPath);

    // Abort signal shadows other errors
    if (signal?.aborted) {
      throw $makeAbortError(undefined, { cause: signal.reason });
    }
  }
}
