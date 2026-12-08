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
  validateOneOf,
  warnOnNonPortableTemplate,
} = require("internal/validators");

const { asyncWrap: asyncResources, optionOf } = require("internal/shared");
// An async function that awaits has a frame in the stack of the error.
const isInStackTraces: boolean = $bindgen("node_options_binding.bind.ts", "startedAsNode")();

const constants = $processBindingConstants.fs;

var PromisePrototypeFinally = $Promise.prototype.finally; //TODO
var SymbolAsyncDispose = Symbol.asyncDispose;
var ObjectFreeze = Object.freeze;

const kFd = Symbol("kFd");
const kAsyncId = Symbol("kAsyncId");
const kRefs = Symbol("kRefs");
const kClosePromise = Symbol("kClosePromise");
const kCloseResolve = Symbol("kCloseResolve");
const kCloseReject = Symbol("kCloseReject");
const kRef = Symbol("kRef");
const kUnref = Symbol("kUnref");
const kCloseReason = Symbol("kCloseReason");
const transferable = require("internal/worker/js_transferable");
const { kOwnedDescriptor, markTransferMode } = transferable;
const kTransfer: typeof transferable.kTransfer = transferable.kTransfer;
const kTransferList: typeof transferable.kTransferList = transferable.kTransferList;
const kDeserialize: typeof transferable.kDeserialize = transferable.kDeserialize;
const kEmptyObject = ObjectFreeze(Object.create(null));
const kFlag = Symbol("kFlag");
const kLocked = Symbol("kLocked");
const kCloseSync = Symbol("kCloseSync");

var SymbolDispose = Symbol.dispose;

// Default chunk size for FileHandle.pull/pullSync/writer (matches Node.js).
const kIterDefaultChunkSize = 131072;

let Interface: $BunModules["node:readline"]["Interface"] | undefined; // lazy value for require("node:readline").Interface.

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/fs/watchers.js#L380
async function* watch(
  filename: string | Buffer | URL,
  options: $Node.WatchOptions & { ignore?: unknown; maxQueue?: number; overflow?: string } = kEmptyObject,
) {
  type Event = { __proto__?: null; eventType: string; filename: string | Buffer | undefined };

  if (typeof options === "string") options = { encoding: options };
  validateObject(options, "options");
  let path = require("internal/validators").getValidatedFsPath(filename);
  if (typeof path !== "string") path = Buffer.from(path).toString();

  const {
    persistent = true,
    recursive = false,
    encoding = "utf8",
    maxQueue = 2048,
    overflow = "ignore",
  } = {
    persistent: optionOf(options, "persistent"),
    recursive: optionOf(options, "recursive"),
    encoding: optionOf(options, "encoding"),
    maxQueue: optionOf(options, "maxQueue"),
    overflow: optionOf(options, "overflow"),
  };
  const { signal, ignore } = options;

  validateBoolean(persistent, "options.persistent");
  validateBoolean(recursive, "options.recursive");
  validateInteger(maxQueue, "options.maxQueue");
  validateOneOf(overflow, "options.overflow", ["ignore", "error"]);
  validateAbortSignal(signal, "options.signal");
  const ignoreMatcher = require("internal/fs/watch").createIgnoreMatcher(ignore);

  if (encoding && (encoding as string) !== "buffer" && !Buffer.isEncoding(encoding)) {
    throw $ERR_INVALID_ARG_VALUE("encoding", encoding, "is invalid encoding");
  }

  if (signal?.aborted) throw $makeAbortError(undefined, { cause: signal.reason });

  let { promise, resolve } = Promise.withResolvers<void>();
  const queue = $createFIFO() as InstanceType<typeof import("internal/fifo").default<Event | Error>>;
  let closed = false;

  const watcher = fs.watch(path, { persistent, recursive, encoding }, (eventType, filename) => {
    if (eventType === "close") {
      closed = true;
    } else if (eventType === "error") {
      queue.push(filename as Error);
    } else if (filename != null && ignoreMatcher?.(filename)) {
      return;
    } else if (queue.size() < maxQueue) {
      queue.push({ __proto__: null, eventType, filename: filename as string | Buffer | undefined });
    } else if (overflow === "error") {
      while (queue.isNotEmpty()) queue.shift();
      queue.push($ERR_FS_WATCH_QUEUE_OVERFLOW(`fs.watch() queued more than ${maxQueue} events`));
    } else {
      process.emitWarning("fs.watch maxQueue exceeded");
      return;
    }
    resolve();
  });

  function oncancel() {
    watcher.close();
    resolve();
  }

  try {
    signal?.addEventListener(
      "abort",
      oncancel,
      require("internal/shared").resistStopPropagation({ __proto__: null, once: true }),
    );

    while (!signal?.aborted) {
      await promise;
      ({ promise, resolve } = Promise.withResolvers<void>());
      while (queue.isNotEmpty()) {
        const item = queue.shift()!;
        if (!("eventType" in item)) throw item;
        yield item;
      }
      if (closed && !signal?.aborted) return;
    }
    throw $makeAbortError(undefined, { cause: signal.reason });
  } finally {
    watcher.close();
    signal?.removeEventListener("abort", oncancel);
  }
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
      [kRef](): void;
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

function appendFileTo(fdOrPath, ...args: TailParameters<typeof _appendFile>) {
  if (isCustomIterable(args[0])) return writeFileAsyncIterator(fdOrPath, args[0], args[1], "a", undefined);
  return request(_appendFile(fdOrPath, ...args));
}

function readFileFrom(fdOrPath, ...args: TailParameters<typeof _readFile>) {
  return request(_readFile(fdOrPath, ...args));
}

async function readFileInNextTurn(fileHandleOrFd, isHandle: boolean, args: TailParameters<typeof _readFile>) {
  await new Promise(resolve => setImmediate(resolve));
  return isHandle ? withHandle(readFileFrom, fileHandleOrFd, args) : readFileFrom(fileHandleOrFd, ...args);
}

function writeFileTo(fdOrPath, ...args: TailParameters<typeof _writeFile>) {
  if (isCustomIterable(args[0])) {
    $debug("fs.promises.writeFile async iterator slow path!");
    // Node accepts an arbitrary async iterator here
    // @ts-expect-error
    return writeFileAsyncIterator(fdOrPath, ...args);
  }
  return request(_writeFile(fdOrPath, ...args));
}

// Argument validation must run at the first .next(), not at call time: Node's
// fs/promises glob is an async generator whose body constructs Glob lazily.
async function* glob(pattern, options) {
  yield* new (require("internal/fs/glob").Glob)(pattern, options).glob();
}

function isCustomIterable(data) {
  return (
    !$isTypedArrayView(data) &&
    typeof data !== "string" &&
    ($isCallable(data?.[Symbol.iterator]) || $isCallable(data?.[Symbol.asyncIterator]))
  );
}

async function raceWithSignal<T>(signal: AbortSignal, start: () => Promise<T>) {
  validateAbortSignal(signal, "options.signal");
  if (signal.aborted) throw $makeAbortError(undefined, { cause: signal.reason });
  const operation = start();
  const { promise, reject } = Promise.withResolvers<never>();
  using _ = EventEmitter.addAbortListener(signal, () => reject($makeAbortError(undefined, { cause: signal.reason })));
  return await Promise.race([operation, promise]);
}

function statWrap<F extends (target: any, options?: any) => Promise<unknown>>(fn: F, name: string): F {
  return asyncWrap(
    function (target, options) {
      if (options === undefined) return fn.$call(fs, target);
      validateObject(options, "options");
      const signal = optionOf(options, "signal");
      if (signal === undefined) return fn.$call(fs, target, options);
      return raceWithSignal(signal, () => fn.$call(fs, target, options));
    } as F,
    name,
  );
}

const namesResourceOfLstat =
  process.platform === "win32" && !IS_COMPILED_AHEAD_OF_TIME && $bindgen("permission.bind.ts", "isEnabled")();
const lstatNamingResource = async function (path, options?) {
  try {
    return await fs.lstat(path, options);
  } catch (error: any) {
    if (error?.code === "ERR_ACCESS_DENIED") error.resource = require("node:path").toNamespacedPath(error.resource);
    throw error;
  }
} as typeof fs.lstat;

const exports = {
  access: asyncWrap(fs.access, "access"),
  appendFile: async function (fileHandleOrFdOrPath, ...args: TailParameters<typeof _appendFile>) {
    if (fileHandleOrFdOrPath?.[kFd] !== undefined) return withHandle(appendFileTo, fileHandleOrFdOrPath, args);
    return appendFileTo(fileHandleOrFdOrPath, ...args);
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
  fstat: statWrap(fs.fstat, "fstat"),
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
  lstat: statWrap(namesResourceOfLstat ? lstatNamingResource : fs.lstat, "lstat"),
  mkdir: asyncWrap(fs.mkdir, "mkdir"),
  mkdtemp: async function mkdtemp(prefix, options?) {
    warnOnNonPortableTemplate(prefix);
    return request(fs.mkdtemp(prefix, options));
  } as typeof fs.mkdtemp,
  mkdtempDisposable: async function mkdtempDisposable(prefix, options) {
    warnOnNonPortableTemplate(prefix);
    const path = await fs.mkdtemp(prefix, options);
    // Stash the full path in case of process.chdir()
    const fullPath = $bindgen("node_path.bind.ts", "resolveWithRealCwd")(path);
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
    return new private_symbols.FileHandle(await request(fs.open(path, flags, mode)), flags, pathForDiag);
  },
  read: asyncWrap(fs.read, "read"),
  write: asyncWrap(fs.write, "write"),
  readdir: asyncWrap(fs.readdir, "readdir"),
  readFile: async function (fileHandleOrFdOrPath, ...args: TailParameters<typeof _readFile>) {
    const isHandle = fileHandleOrFdOrPath?.[kFd] !== undefined;
    if ((isHandle || typeof fileHandleOrFdOrPath === "number") && (args[0] as any)?.signal?.aborted === false) {
      // Node asks for the size first, so what aborts in this turn of the event loop comes before the read.
      return readFileInNextTurn(fileHandleOrFdOrPath, isHandle, args);
    }
    if (isHandle) return withHandle(readFileFrom, fileHandleOrFdOrPath, args);
    return readFileFrom(fileHandleOrFdOrPath, ...args);
  },
  writeFile: async function (fileHandleOrFdOrPath, ...args: TailParameters<typeof _writeFile>) {
    if (fileHandleOrFdOrPath?.[kFd] !== undefined) return withHandle(writeFileTo, fileHandleOrFdOrPath, args);
    return writeFileTo(fileHandleOrFdOrPath, ...args);
  },
  readlink: asyncWrap(fs.readlink, "readlink"),
  realpath: asyncWrap(fs.realpathNative, "realpath"),
  rename: asyncWrap(fs.rename, "rename"),
  stat: statWrap(fs.stat, "stat"),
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
    // https://github.com/nodejs/node/blob/v26.12.1/lib/internal/fs/rimraf.js
    for (let retries = 0; ;) {
      try {
        return await request(fs.rm(path, options));
      } catch (err: any) {
        if (retries >= (optionOf(options, "maxRetries") ?? 0) || !rmRetryErrorCodes.includes(err?.code)) throw err;
      }
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, ++retries * (options!.retryDelay ?? 100));
      await promise;
    }
  },
  rmdir: async function rmdir(path, options) {
    if (options?.recursive !== undefined)
      throw $ERR_INVALID_ARG_VALUE("options.recursive", options.recursive, "is no longer supported");
    return fs.rmdir(path, options);
  },
  writev: async (fd, buffers, position) => {
    var bytesWritten = await request(fs.writev(fd, buffers, position));
    return {
      bytesWritten,
      buffers,
    };
  },
  readv: async (fd, buffers, position) => {
    var bytesRead = await request(fs.readv(fd, buffers, position));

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

const rmRetryErrorCodes = ["EBUSY", "EMFILE", "ENFILE", "ENOTEMPTY", "EPERM"];

function request<P extends Promise<unknown>>(promise: P): P {
  asyncResources.hooks?.trackPromiseRequest(promise, false);
  return promise;
}

async function closeFileHandle(fd: number) {
  const promise = fs.close(fd);
  asyncResources.hooks?.trackPromiseRequest(promise, true);
  return promise;
}

// TODO: remove this in favor of just returning js functions that don't check `this`
function asyncWrap<F extends (...args: any[]) => Promise<unknown>>(fn: F, name: string): F;
function asyncWrap(fn: (...args: any[]) => Promise<unknown>, name: string) {
  const wrapped = isInStackTraces
    ? async function (...args: unknown[]) {
        return await request(fn.$apply(fs, args));
      }
    : async function (...args: unknown[]) {
        return request(fn.$apply(fs, args));
      };
  Object.defineProperty(wrapped, "name", { __proto__: null, value: name });
  Object.defineProperty(wrapped, "length", { __proto__: null, value: fn.length });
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
  } = exports;
  let isArrayBufferView: ((value: unknown) => value is ArrayBufferView) | undefined;

  // Partially taken from https://github.com/nodejs/node/blob/c25878d370/lib/internal/fs/promises.js#L148
  // These functions await the result so that errors propagate correctly with
  // async stack traces and so that the ref counting is correct.
  class FileHandle extends EventEmitter {
    constructor(fd: number, flag?: string | number, path?: string) {
      super();
      this[kFd] = fd ?? -1;
      this[kRefs] = 1;
      this[kClosePromise] = null;
      this[kFlag] = flag;
      if (!isTransferable) makeTransferable();
      if (this[kFd] !== -1) {
        (fileHandleRegistry ??= new FinalizationRegistry(onFileHandleCollected)).register(this, { fd, path }, this);
        const { hooks } = asyncResources;
        if (hooks !== undefined) this[kAsyncId] = hooks.initFileHandle(this);
      }
    }

    getAsyncId() {
      return (this[kAsyncId] ??= require("internal/async_hooks_tick").newAsyncId());
    }

    declare [kAsyncId]: number | undefined;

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
    declare [kCloseReason]: string | undefined;

    async appendFile(
      data,
      options?: BufferEncoding | { encoding?: BufferEncoding | null; flush?: boolean; signal?: AbortSignal } | null,
    ) {
      const fd = this[kFd];
      throwEBADFIfNecessary("writeFile", fd, this);
      let encoding: BufferEncoding = "utf8";
      let flush = false;
      let signal: AbortSignal | undefined;
      if (options == null || typeof options === "function") {
      } else if (typeof options === "string") {
        encoding = options;
      } else {
        encoding = options?.encoding ?? encoding;
        flush = options?.flush ?? flush;
        signal = options?.signal ?? undefined;
      }

      try {
        this[kRef]();
        return await writeFile(fd, data, { encoding, flush, flag: this[kFlag], signal });
      } finally {
        this[kUnref]();
      }
    }

    async chmod(mode) {
      const fd = this[kFd];
      throwEBADFIfNecessary("fchmod", fd, this);

      try {
        this[kRef]();
        return await fchmod(fd, mode);
      } finally {
        this[kUnref]();
      }
    }

    async chown(uid, gid) {
      const fd = this[kFd];
      throwEBADFIfNecessary("fchown", fd, this);

      try {
        this[kRef]();
        return await fchown(fd, uid, gid);
      } finally {
        this[kUnref]();
      }
    }

    async datasync() {
      const fd = this[kFd];
      throwEBADFIfNecessary("fdatasync", fd, this);

      try {
        this[kRef]();
        return await fdatasync(fd);
      } finally {
        this[kUnref]();
      }
    }

    async sync() {
      const fd = this[kFd];
      throwEBADFIfNecessary("fsync", fd, this);

      try {
        this[kRef]();
        return await fsync(fd);
      } finally {
        this[kUnref]();
      }
    }

    async read(bufferOrParams?, offset?, length?, position?) {
      const fd = this[kFd];
      throwEBADFIfNecessary("read", fd, this);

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
        this[kRef]();
        const bytesRead = await read(fd, buffer, offset, length, position);
        return { buffer, bytesRead };
      } finally {
        this[kUnref]();
      }
    }

    async readv(buffers, position) {
      const fd = this[kFd];
      throwEBADFIfNecessary("readv", fd, this);

      try {
        this[kRef]();
        return await readv(fd, buffers, position);
      } finally {
        this[kUnref]();
      }
    }

    async readFile(options) {
      const fd = this[kFd];
      throwEBADFIfNecessary("readFile", fd, this);

      try {
        this[kRef]();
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
      throwEBADFIfNecessary("fstat", fd, this);

      try {
        this[kRef]();
        return await fstat(fd, options);
      } finally {
        this[kUnref]();
      }
    }

    async truncate(len = 0) {
      const fd = this[kFd];
      throwEBADFIfNecessary("ftruncate", fd, this);

      try {
        this[kRef]();
        return await ftruncate(fd, len);
      } finally {
        this[kUnref]();
      }
    }

    async utimes(atime, mtime) {
      const fd = this[kFd];
      throwEBADFIfNecessary("futimes", fd, this);

      try {
        this[kRef]();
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
      throwEBADFIfNecessary("write", fd, this);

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
        this[kRef]();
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
      throwEBADFIfNecessary("writev", fd, this);

      try {
        this[kRef]();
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
      throwEBADFIfNecessary("writeFile", fd, this);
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
        this[kRef]();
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
        this[kClosePromise] = PromisePrototypeFinally.$call(closeFileHandle(fd), () => {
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
            ({ bytesRead } = await handle.read(view, 0, view.byteLength));
          } catch (err) {
            if (done) return;
            await ondone();
            throw err;
          }
          if (done) return;

          if (bytesRead === 0) {
            controller.close();
            await ondone();
          }

          controller.byobRequest!.respond(bytesRead);
        },

        async cancel() {
          await ondone();
        },
      });

      this[kRef]();
      this.once("close", onFileHandleClose);

      return readable;
    }

    createReadStream(options = kEmptyObject) {
      const fd = this[kFd];
      throwEBADFIfNecessary("createReadStream", fd, this);
      return new (require("internal/fs/streams").ReadStream)(undefined, {
        highWaterMark: 64 * 1024,
        ...options,
        fd: this,
      });
    }

    createWriteStream(options = kEmptyObject) {
      const fd = this[kFd];
      throwEBADFIfNecessary("createWriteStream", fd, this);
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

      const source = {
        __proto__: null,
        async *[Symbol.asyncIterator]() {
          lockForIteration(handle, fd);
          handle[kRef]();
          try {
            while (remaining !== 0) {
              if (signal?.aborted) {
                throw signal.reason;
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

      const fsSync = require("node:fs");

      function cleanup() {
        handle[kLocked] = false;
        handle[kUnref]();
        if (autoClose) {
          handle[kCloseSync]();
        }
      }

      const source = {
        __proto__: null,
        [Symbol.iterator]() {
          let started = false;
          let done = false;
          return {
            __proto__: null,
            next() {
              if (done) {
                return { value: undefined, done: true };
              }
              if (!started) {
                lockForIteration(handle, fd);
                handle[kRef]();
                started = true;
              }
              if (remaining === 0) {
                done = true;
                cleanup();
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
                if (started) cleanup();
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

      const { toWriterUint8Array, convertChunks, getWriterSignal } = require("internal/streams/iter/utils");

      validateObject(options, "options");
      const { autoClose = false, chunkSize: syncWriteThreshold = kIterDefaultChunkSize } = options;
      let { start: pos = -1, limit: bytesRemaining = -1 } = options;

      const handle = this;
      const fd = this[kFd];
      let totalBytesWritten = 0;
      let closed = false;
      let closing = false;
      let pendingEnd: PromiseWithResolvers<number> | null = null;
      let endingCleanup = false;
      let errored = false;
      // Not in Node. The position has moved past the bytes of a failed write, so a later write would leave a hole.
      let failedWrite: { reason: unknown; failsEnd: boolean } | undefined;
      let error: unknown;
      let asyncPending = 0;
      let released = false;
      const pendingWrites = new Set<{ reject(reason: unknown): void }>();
      // One write at a time, in call order: without `start` they all go to the position of the descriptor.
      let writeQueue: Promise<unknown> = Promise.$resolve();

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

      this[kLocked] = true;
      // Taken at the first write, so that an unused writer does not hang close().
      let refAcquired = false;
      function acquireRef() {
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

          totalBytesWritten += bytesWritten;
          offset += bytesWritten;
          length -= bytesWritten;
          if (position >= 0) position += bytesWritten;
        }
      }

      // Writev with retry. On partial write, concatenates remaining
      // buffers and falls back to writeAll.
      async function writevAll(buffers: Uint8Array[], position: number, signal: AbortSignal | undefined) {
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

          totalBytesWritten += bytesWritten;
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
      }

      function releaseAfterFailure() {
        if (!errored || asyncPending !== 0 || released) return;
        released = true;
        handle[kLocked] = false;
        releaseRef();
        if (autoClose) {
          handle[kCloseSync]();
        }
      }

      function finishEnd() {
        if (!closing || errored || asyncPending !== 0 || endingCleanup) return;
        endingCleanup = true;
        cleanup().$then(
          () => {
            endingCleanup = false;
            if (errored) return;
            closing = false;
            closed = true;
            if (failedWrite?.failsEnd) pendingEnd!.reject(failedWrite.reason);
            else pendingEnd!.resolve(totalBytesWritten);
            pendingEnd = null;
          },
          error => {
            endingCleanup = false;
            if (errored) return;
            closing = false;
            closed = true;
            pendingEnd!.reject(error);
            pendingEnd = null;
          },
        );
      }

      function ignoreWriteQueueResult() {}

      // Run `start` once every previously queued write has settled.
      function enqueueWrite(start, signal) {
        let started = false;
        const operation = writeQueue.$then(() => {
          // A failed writer must not touch the file again, and a write whose
          // signal aborted while it was queued must not be started.
          if (errored) throw error;
          if (failedWrite) throw failedWrite.reason;
          signal?.throwIfAborted();
          started = true;
          return start();
        });
        writeQueue = operation.$then(ignoreWriteQueueResult, reason => {
          if (started || pos >= 0) failedWrite ??= { reason, failsEnd: !closing };
        });
        return operation;
      }

      function trackOperation(operation) {
        const { promise, resolve, reject } = Promise.withResolvers();
        const pending = { __proto__: null, reject };
        pendingWrites.add(pending);
        asyncPending++;
        operation.$then(
          value => {
            const active = pendingWrites.delete(pending);
            asyncPending--;
            releaseAfterFailure();
            if (active) resolve(value);
            finishEnd();
          },
          error => {
            const active = pendingWrites.delete(pending);
            asyncPending--;
            releaseAfterFailure();
            if (active) reject(error);
            finishEnd();
          },
        );
        return promise;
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
          totalBytesWritten += bytesWritten;
          offset += bytesWritten;
          length -= bytesWritten;
          if (position >= 0) position += bytesWritten;
        }
      }

      async function cleanup() {
        if (released) return;
        released = true;
        handle[kLocked] = false;
        releaseRef();
        if (autoClose) {
          await handle.close();
        }
      }

      function refuseWrite(signal: AbortSignal | undefined) {
        if (errored) return Promise.$reject(error);
        if (failedWrite) return Promise.$reject(failedWrite.reason);
        if (closed) return Promise.$reject($ERR_INVALID_STATE_TypeError("The writer is closed"));
        if (closing) return Promise.$reject($ERR_INVALID_STATE_TypeError("The writer is closing"));
        if (handle[kFd] === -1) return Promise.$reject($ERR_INVALID_STATE("The FileHandle is closed"));
        if (signal?.aborted) return Promise.$reject(signal.reason);
      }

      return {
        __proto__: null,
        write(chunk, options = kEmptyObject) {
          chunk = toWriterUint8Array(chunk);
          const signal = getWriterSignal(options);
          const refusal = refuseWrite(signal);
          if (refusal) return refusal;
          const length = chunk.byteLength;
          if (bytesRemaining >= 0 && length > bytesRemaining) {
            return Promise.$reject($ERR_OUT_OF_RANGE("write", `<= ${bytesRemaining} bytes`, length));
          }
          if (bytesRemaining > 0) bytesRemaining -= length;
          const position = pos;
          if (pos >= 0) pos += length;
          acquireRef();
          return trackOperation(enqueueWrite(() => writeAll(chunk, 0, length, position, signal), signal));
        },

        writev(chunks, options = kEmptyObject) {
          chunks = convertChunks(chunks);
          const signal = getWriterSignal(options);
          const refusal = refuseWrite(signal);
          if (refusal) return refusal;
          let totalSize = 0;
          for (let i = 0; i < chunks.length; i++) {
            totalSize += chunks[i].byteLength;
          }
          if (bytesRemaining >= 0 && totalSize > bytesRemaining) {
            return Promise.$reject($ERR_OUT_OF_RANGE("writev", `<= ${bytesRemaining} bytes`, totalSize));
          }
          if (bytesRemaining > 0) bytesRemaining -= totalSize;
          const position = pos;
          if (pos >= 0) pos += totalSize;
          acquireRef();
          return trackOperation(enqueueWrite(() => writevAll(chunks, position, signal), signal));
        },

        writeSync(chunk) {
          chunk = toWriterUint8Array(chunk);
          if (errored || failedWrite || closed || closing || asyncPending) return false;
          if (handle[kFd] === -1) throw $ERR_INVALID_STATE("The FileHandle is closed");
          const length = chunk.byteLength;
          if (length > syncWriteThreshold) return false;
          if (length === 0) return true;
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
          chunks = convertChunks(chunks);
          if (errored || failedWrite || closed || closing || asyncPending) return false;
          if (handle[kFd] === -1) throw $ERR_INVALID_STATE("The FileHandle is closed");
          let totalSize = 0;
          for (let i = 0; i < chunks.length; i++) {
            totalSize += chunks[i].byteLength;
          }
          if (totalSize > syncWriteThreshold) return false;
          if (totalSize === 0) return true;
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
          const signal = getWriterSignal(options);
          if (errored) {
            return Promise.$reject(error);
          }
          if (closed) {
            return failedWrite?.failsEnd ? Promise.$reject(failedWrite.reason) : Promise.$resolve(totalBytesWritten);
          }
          if (closing) {
            return pendingEnd!.promise;
          }
          if (signal?.aborted) {
            return Promise.$reject(signal.reason);
          }
          closing = true;
          pendingEnd = Promise.withResolvers<number>();
          finishEnd();
          return pendingEnd.promise;
        },

        endSync() {
          if (errored || failedWrite) return -1;
          if (closed) return totalBytesWritten;
          if (closing) return -1;
          if (asyncPending) return -1;
          closed = true;
          released = true;
          handle[kLocked] = false;
          releaseRef();
          if (autoClose) {
            handle[kCloseSync]();
          }
          return totalBytesWritten;
        },

        fail(reason?: unknown) {
          if (closed || errored) return;
          errored = true;
          error = reason;
          closing = false;
          closed = true;
          pendingEnd?.reject(reason);
          pendingEnd = null;
          for (const pending of pendingWrites) {
            pending.reject(reason);
          }
          pendingWrites.clear();
          releaseAfterFailure();
        },

        [SymbolAsyncDispose](this: { fail(reason?: unknown): void }) {
          if (closing) {
            return pendingEnd?.promise ?? Promise.$resolve();
          }
          if (!closed && !errored) {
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
      fs.closeSync(fd);
      this.emit("close");
    }

    [kRef]() {
      this[kRefs]++;
    }

    [kUnref]() {
      if (--this[kRefs] === 0) {
        // Close the captured fd directly: this.close() would see kFd === -1
        // and short-circuit without ever closing the descriptor, leaking it
        // on the deferred-close path (close() called while an op was still
        // in flight).
        const fd = this[kFd];
        this[kFd] = -1;
        (fd !== -1 ? closeFileHandle(fd) : Promise.$resolve()).$then(this[kCloseResolve], this[kCloseReject]);
      }
    }
  }

  // In the class, members under the keys of another module would keep it in every compiled program that loads this one.
  let isTransferable = false;
  function makeTransferable() {
    isTransferable = true;
    const methods = {
      [kTransfer](this: $Node.FileHandle) {
        if (this[kClosePromise] || this[kRefs] > 1) {
          throw new DOMException("Cannot transfer FileHandle while in use", "DataCloneError");
        }

        const fd = this[kFd];
        const flag = this[kFlag];
        this[kFd] = -1;
        this[kCloseReason] = "The FileHandle has been transferred";
        fileHandleRegistry?.unregister(this);
        return {
          data: { fd, flag },
          deserializeInfo: "internal/fs/promises:FileHandle",
          [kOwnedDescriptor]: fd,
        };
      },
      [kTransferList]() {
        return [];
      },
      [kDeserialize](this: $Node.FileHandle, { fd, flag }) {
        this[kFd] = fd;
        this[kFlag] = flag;
        if (fd !== -1) {
          (fileHandleRegistry ??= new FinalizationRegistry(onFileHandleCollected)).register(
            this,
            { fd, path: undefined },
            this,
          );
        }
      },
    };
    for (const key of [kTransfer, kTransferList, kDeserialize]) {
      Object.defineProperty(FileHandle.prototype, key, {
        __proto__: null,
        value: methods[key],
        writable: true,
        configurable: true,
      });
    }
    markTransferMode(FileHandle.prototype, false, true);
  }
  private_symbols.FileHandle = FileHandle as unknown as $Node.FileHandleConstructor;
  const fileHandles = require("internal/fs/file_handles");
  fileHandles.internals = private_symbols;
  fileHandles.whenLoaded?.(private_symbols);
}

// An iterable that is never consumed must not keep the handle locked.
function lockForIteration(handle, fd: number) {
  if (handle[kFd] === -1 || handle[kFd] !== fd) throw $ERR_INVALID_STATE("The FileHandle is closed");
  if (handle[kClosePromise]) throw $ERR_INVALID_STATE("The FileHandle is closing");
  if (handle[kLocked]) throw $ERR_INVALID_STATE("The FileHandle is locked");
  handle[kLocked] = true;
}

function throwEBADFIfNecessary(fn: string, fd, handle) {
  if (fd === undefined) {
    // A FileHandle method invoked with a foreign receiver (fn.call({})); node's
    // fsCall asserts on the missing internal slot before touching the fd.
    throw $ERR_INTERNAL_ASSERTION(
      "handle must be an instance of FileHandle" + require("internal/shared").kInternalAssertionSuffix,
    );
  }
  if (fd === -1) {
    const err: any = new Error(handle[kCloseReason] ?? "file closed");
    err.code = "EBADF";
    err.syscall = fn;
    throw err;
  }
}

async function writeFileAsyncIteratorInner(fd, iterable, encoding, signal: AbortSignal | null) {
  const writer = Bun.file(fd).writer() as $Node.FileSink;

  const mustRencode = !(encoding === "utf8" || encoding === "utf-8" || encoding === "binary" || encoding === "buffer");
  let totalBytesWritten = 0;

  try {
    for await (let chunk of iterable) {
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
      if (prom && $isPromise(prom)) {
        totalBytesWritten += await prom;
      } else {
        totalBytesWritten += prom;
      }
    }
  } finally {
    await writer.end();
  }

  return totalBytesWritten;
}

// The only flag spellings whose `open` truncates. `r+` & co. overwrite in place,
// so resizing the file down to the bytes we wrote would destroy the rest of it.
function flagTruncates(flag): boolean {
  return flag === "w" || flag === "w+" || flag === "wx" || flag === "wx+" || flag === "xw" || flag === "xw+";
}

async function writeFileAsyncIterator(fdOrPath, iterable, optionsOrEncoding, flag, mode) {
  let encoding;
  let signal: AbortSignal | null = null;
  if (typeof optionsOrEncoding === "object") {
    encoding = optionsOrEncoding?.encoding ?? (encoding || "utf8");
    flag = optionOf(optionsOrEncoding, "flag") || flag || "w";
    mode = optionsOrEncoding?.mode ?? (mode || 0o666);
    signal = optionsOrEncoding?.signal ?? null;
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

  let mustClose = typeof fdOrPath !== "number";
  if (mustClose) {
    // Rely on fs.open for further argument validaiton.
    fdOrPath = await fs.open(fdOrPath, flag, mode);
  }

  if (signal?.aborted) {
    if (mustClose) await fs.close(fdOrPath);
    throw $makeAbortError(undefined, { cause: signal.reason });
  }

  let totalBytesWritten = 0;

  let error: Error | undefined;

  try {
    totalBytesWritten = await writeFileAsyncIteratorInner(fdOrPath, iterable, encoding, signal);
  } catch (err) {
    error = err as Error;
  }

  // Handle cleanup outside of try-catch
  if (mustClose) {
    if (flagTruncates(flag)) {
      try {
        await fs.ftruncate(fdOrPath, totalBytesWritten);
      } catch {}
    }

    await fs.close(fdOrPath);
  }

  // Abort signal shadows other errors
  if (signal?.aborted) {
    error = $makeAbortError(undefined, { cause: signal.reason });
  }

  if (error) {
    throw error;
  }
}
