// Ported from Node.js lib/internal/streams/fast-utf8-stream.js, which is itself
// derived from the SonicBoom module (MIT, Copyright (c) 2017 Matteo Collina).
const {
  validateBoolean,
  validateFunction,
  validateObject,
  validateOneOf,
  validateString,
  validateUint32,
} = require("internal/validators");

const EventEmitter = require("node:events");
const path = require("node:path");

// Resolved lazily: node:fs itself exposes Utf8Stream, so requiring it at module
// scope would re-enter this module while node:fs is still being constructed.
let _fs: $BunModules["node:fs"] | undefined;
function lazyFs() {
  return (_fs ??= require("node:fs"));
}

const startWrite = $bindgen("node_fs_binding.bind.ts", "startWrite");
const settleWrite = $bindgen("node_fs_binding.bind.ts", "settleWrite");
let ownWrite: $BunModules["node:fs"]["write"];

const BUSY_WRITE_TIMEOUT = 100;
const kEmptyBuffer = Buffer.allocUnsafe(0);

// 16 KB. Don't write more than docker buffer size.
const kMaxWrite = 16 * 1024;
const kContentModeBuffer = "buffer";
const kContentModeUtf8 = "utf8";
const kNullPrototype = { __proto__: null };

// A synchronous sleep, used only on the EAGAIN/EBUSY retry paths.
function sleep(ms) {
  Bun.sleepSync(ms);
}

type FlushCallback = (err?: Error | null) => void;

/** The functions of node:fs that the stream calls. `options.fs` may replace any of them. */
interface StreamFs {
  write(fd: number, data: Buffer | Uint8Array, callback: (err: Error | null, written: number) => void): void;
  write(fd: number, data: string, encoding: string, callback: (err: Error | null, written: number) => void): void;
  writeSync(fd: number, data: string | Buffer | Uint8Array, encoding?: string): number;
  fsync(fd: number, callback: FlushCallback): void;
  fsyncSync(fd: number): void;
  close(fd: number, callback: FlushCallback): void;
  open(
    path: string,
    flags: string,
    mode: string | number | undefined,
    callback: (err: Error | null, fd?: number) => void,
  ): void;
  openSync(path: string, flags: string, mode: string | number | undefined): number;
  mkdir(path: string, options: { recursive: boolean }, callback: FlushCallback): void;
  mkdirSync(path: string, options: { recursive: boolean }): unknown;
}

// States returned by #beginFlushSync().
// No write is in flight.
const kFlushSyncIdle = 0;
// An EAGAIN/EBUSY retry timer was pending and has been cancelled, or a write
// was in flight and has been settled. Nothing is in flight, so the remainder of
// #writingBuf can be written synchronously.
const kFlushSyncRetry = 1;
// Called from a 'write' listener. The completed write has been released and
// nothing is in flight, so the remainder of #writingBuf can be written
// synchronously.
const kFlushSyncInWriteEvent = 2;
// An asynchronous write of #writingBuf is in flight: one to a pipe or the like
// with no buffers queued, or one by a write function of the program's own. Then
// the queued buffers can be written, but ordering relative to the in-flight
// chunk is not guaranteed.
const kFlushSyncInFlight = 3;

// fsync() error codes meaning the file descriptor cannot be synchronized
// (e.g. it is a pipe, socket, or TTY) or has already been closed. These are
// not treated as flush failures.
function isIgnorableFsyncError(err) {
  switch (err?.code) {
    case "EBADF":
    case "EINVAL":
    case "ENOTSUP":
    case "EOPNOTSUPP":
    case "EROFS":
      return true;
    default:
      return false;
  }
}

// Utf8Stream is a port of the original SonicBoom module
// (https://github.com/pinojs/sonic-boom) that provides a fast and efficient
// way to write UTF-8 encoded data to a file or stream.
class Utf8Stream extends EventEmitter {
  #len = 0;
  #fd = -1;
  #bufs: any[] = [];
  #lens: number[] = [];
  #writing = false;
  #ending = false;
  #reopening = false;
  // The files of reopen() calls that came while one was being opened.
  #filesToOpen: any[] = [];
  #asyncDrainScheduled = false;
  #flushPending = 0;
  #waitingFlushes = new Set<{ cb: FlushCallback }>();
  #flushInProgress = 0;
  #emittingFlush = false;
  #emittingWrite = false;
  #retryTimer: NodeJS.Timeout | null = null;
  #hwm = 16387; // 16 KB
  #file = null;
  #destroyed = false;
  #writeInFlight = false;
  // The number that startWrite() returned. 0 if a write function of the program's own is in flight.
  #startedWrite = 0;
  // What a write wrote that flushSync() waited for. Its 'write' event is still to come.
  #bytesOfSettledWrite = 0;
  // How many calls of #writeDone() are running. A listener that they call can come before the rest of a partial write.
  #writesBeingDone = 0;
  #closeAfterWrite = false;
  #closed = false;
  #minLength = 0;
  #maxLength = 0;
  #maxWrite = kMaxWrite;
  #opening = false;
  #periodicFlush = 0;
  #periodicFlushTimer: NodeJS.Timeout | undefined = undefined;
  #sync = false;
  #fsync = false;
  #append = true;
  #mode;
  #retryEAGAIN: (err: unknown, writeBufferLen: number, remainingBufferLen: number) => boolean = () => true;
  #mkdir = false;
  #maxWriteRetries = 0;
  #writeRetries = 0;
  #writingBuf: any = "";
  // The bytes of the first character of `#writingBuf` and of `#bufs[0]` that a partial write has written already.
  #writtenOfCharacter = 0;
  #writtenOfQueuedCharacter = 0;
  // How many of them the last write of `#writingBuf` left out. Node.js hands a write function of `options.fs` the whole
  // character again, so that's 0 for one.
  #skippedOfCharacter = 0;
  #write: (data: string | Uint8Array) => boolean;
  #flush: (cb: FlushCallback | null) => void;
  #flushSync: () => void;
  #actualWrite: () => void;
  #fsWriteSync: () => number;
  #fsWrite: () => void;
  #fs: StreamFs;
  #hasOwnWrite: boolean;
  #hasOwnWriteSync: boolean;

  constructor(options = kNullPrototype) {
    validateObject(options, "options");
    let { fd } = options as any;
    const {
      dest,
      minLength,
      maxLength,
      maxWrite,
      periodicFlush,
      sync,
      append = true,
      mkdir,
      retryEAGAIN,
      maxWriteRetries,
      fsync,
      contentMode = kContentModeUtf8,
      mode,
      // Provides for a custom fs implementation. Mostly useful for testing.
      fs: overrideFs = {},
    } = options as any;

    super();

    fd ??= dest;

    validateObject(overrideFs, "options.fs");
    this.#fs = { ...lazyFs(), ...overrideFs };
    this.#hasOwnWrite = overrideFs.write !== undefined;
    this.#hasOwnWriteSync = overrideFs.writeSync !== undefined;
    validateFunction(this.#fs.write, "options.fs.write");
    validateFunction(this.#fs.writeSync, "options.fs.writeSync");
    validateFunction(this.#fs.fsync, "options.fs.fsync");
    validateFunction(this.#fs.fsyncSync, "options.fs.fsyncSync");
    validateFunction(this.#fs.close, "options.fs.close");
    validateFunction(this.#fs.open, "options.fs.open");
    validateFunction(this.#fs.mkdir, "options.fs.mkdir");
    validateFunction(this.#fs.mkdirSync, "options.fs.mkdirSync");

    this.#hwm = Math.max(minLength || 0, this.#hwm);
    this.#minLength = minLength || 0;
    this.#maxLength = maxLength || 0;
    this.#maxWrite = maxWrite || kMaxWrite;
    this.#periodicFlush = periodicFlush || 0;
    this.#sync = sync || false;
    this.#fsync = fsync || false;
    this.#append = append || false;
    this.#mode = mode;
    this.#retryEAGAIN = retryEAGAIN || (() => true);
    this.#mkdir = mkdir || false;
    this.#maxWriteRetries = maxWriteRetries || 0;

    validateUint32(this.#hwm, "options.hwm");
    validateUint32(this.#minLength, "options.minLength");
    validateUint32(this.#maxLength, "options.maxLength");
    validateUint32(this.#maxWrite, "options.maxWrite");
    validateUint32(this.#periodicFlush, "options.periodicFlush");
    validateUint32(this.#maxWriteRetries, "options.maxWriteRetries");
    validateBoolean(this.#sync, "options.sync");
    validateBoolean(this.#fsync, "options.fsync");
    validateBoolean(this.#append, "options.append");
    validateBoolean(this.#mkdir, "options.mkdir");
    validateFunction(this.#retryEAGAIN, "options.retryEAGAIN");
    validateOneOf(contentMode, "options.contentMode", [kContentModeBuffer, kContentModeUtf8]);

    // Bound methods instead of node's rest/spread arrows: the arrows allocate an
    // arguments array on every write()/flush(), and the per-write inner release
    // callback allocated a fresh closure per fs.write. Bind once here.
    const boundWriteDone = this.#writeDone.bind(this) as (err: any, n: any) => void;
    const isSettleable = this.#fs.write === ownWrite;
    if (contentMode === kContentModeBuffer) {
      this.#writingBuf = kEmptyBuffer;
      this.#write = this.#writeBuffer.bind(this);
      this.#flush = this.#flushBuffer.bind(this);
      this.#flushSync = this.#flushBufferSync.bind(this);
      this.#actualWrite = this.#actualWriteBuffer.bind(this);
      this.#fsWriteSync = function fsWriteSyncBuffer(this: Utf8Stream) {
        return this.#fs.writeSync(this.#fd, this.#writingBuf);
      }.bind(this);
      this.#fsWrite = function fsWriteBuffer(this: Utf8Stream) {
        this.#writeInFlight = true;
        try {
          if (isSettleable) {
            this.#startedWrite = startWrite(boundWriteDone, this.#fd, this.#writingBuf);
          } else {
            this.#fs.write(this.#fd, this.#writingBuf, boundWriteDone);
          }
        } catch (err) {
          this.#writeInFlight = false;
          throw err;
        }
      }.bind(this);
    } else {
      this.#writingBuf = "";
      this.#write = this.#writeUtf8.bind(this);
      this.#flush = this.#flushUtf8.bind(this);
      this.#flushSync = this.#flushSyncUtf8.bind(this);
      this.#actualWrite = this.#actualWriteUtf8.bind(this);
      this.#fsWriteSync = function fsWriteSyncUtf8(this: Utf8Stream) {
        this.#skippedOfCharacter = this.#hasOwnWriteSync ? 0 : this.#writtenOfCharacter;
        return this.#writeTextSync(this.#writingBuf, this.#skippedOfCharacter);
      }.bind(this);
      this.#fsWrite = function fsWriteUtf8(this: Utf8Stream) {
        this.#writeInFlight = true;
        try {
          const skipped = this.#hasOwnWrite ? 0 : this.#writtenOfCharacter;
          this.#skippedOfCharacter = skipped;
          const rest = skipped > 0 ? Buffer.from(this.#writingBuf).subarray(skipped) : this.#writingBuf;
          if (isSettleable) {
            this.#startedWrite = startWrite(boundWriteDone, this.#fd, rest);
          } else if (typeof rest === "string") {
            this.#fs.write(this.#fd, rest, "utf8", boundWriteDone);
          } else {
            this.#fs.write(this.#fd, rest, boundWriteDone);
          }
        } catch (err) {
          this.#writeInFlight = false;
          throw err;
        }
      }.bind(this);
    }

    if (typeof fd === "number") {
      this.#fd = fd;
      process.nextTick(() => this.emit("ready"));
    } else if (typeof fd === "string") {
      this.#openFile(fd);
    } else {
      throw $ERR_INVALID_ARG_TYPE("fd", ["number", "string"], fd);
    }
    if (this.#minLength >= this.#maxWrite) {
      throw $ERR_INVALID_ARG_VALUE_RangeError(
        "minLength",
        this.#minLength,
        `should be smaller than maxWrite (${this.#maxWrite})`,
      );
    }

    this.on("newListener", name => {
      if (name === "drain") {
        this.#asyncDrainScheduled = false;
      }
    });

    if (this.#periodicFlush !== 0) {
      this.#periodicFlushTimer = setInterval(() => {
        if (this.#flushPending === 0 && this.#flushInProgress === 0) {
          this.flush();
        }
      }, this.#periodicFlush);
      this.#periodicFlushTimer!.unref();
    }
  }

  write(data) {
    return this.#write(data);
  }

  flush(cb: ((err?: Error | null) => void) | null = function (_err) {}) {
    this.#flush(cb);
  }

  flushSync() {
    return this.#flushSync();
  }

  reopen(file?) {
    if (this.#destroyed) {
      throw $ERR_INVALID_STATE("Utf8Stream is destroyed");
    }

    if (this.#ending) {
      return;
    }

    if (this.#opening) {
      this.#filesToOpen.push(file);
      return;
    }

    if (!this.#file) {
      throw $ERR_OPERATION_FAILED("Unable to reopen a file descriptor, you must pass a file to SonicBoom");
    }

    if (file) {
      this.#file = file;
    }
    this.#reopening = true;

    if (this.#writing) {
      return;
    }

    this.#openFile(this.#file);
  }

  end() {
    if (this.#destroyed) {
      throw $ERR_INVALID_STATE("Utf8Stream is destroyed");
    }

    if (this.#ending) {
      return;
    }

    // While a file is opened or written, what comes next goes on with it.
    this.#ending = true;

    if (this.#writing) {
      return;
    }

    if (this.#len > 0 && this.#fd >= 0) {
      this.#actualWrite();
    } else {
      this.#finishEnding();
    }
  }

  destroy() {
    if (this.#destroyed) {
      return;
    }
    const opening = this.#opening;
    this.#actualClose();
    if (opening && this.#flushPending > 0) {
      this.emit("error", $ERR_INVALID_STATE("Utf8Stream is destroyed"));
    }
  }

  get mode() {
    return this.#mode;
  }

  get file() {
    return this.#file;
  }

  get fd() {
    return this.#fd;
  }

  get minLength() {
    return this.#minLength;
  }

  get maxLength() {
    return this.#maxLength;
  }

  get writing() {
    return this.#writing;
  }

  get sync() {
    return this.#sync;
  }

  get fsync() {
    return this.#fsync;
  }

  get append() {
    return this.#append;
  }

  get periodicFlush() {
    return this.#periodicFlush;
  }

  get contentMode() {
    return this.#writingBuf instanceof Buffer ? kContentModeBuffer : kContentModeUtf8;
  }

  get mkdir() {
    return this.#mkdir;
  }

  [Symbol.dispose]() {
    this.destroy();
  }

  #release(err?, n?) {
    if (err) {
      const isRetryableErr = err.code === "EAGAIN" || err.code === "EBUSY";
      if (isRetryableErr) {
        this.#writeRetries++;
      }
      const retriesExhausted = this.#maxWriteRetries > 0 && this.#writeRetries > this.#maxWriteRetries;

      if (isRetryableErr && this.#destroyed) {
        this.#giveUpWrite();
      } else if (
        isRetryableErr &&
        !retriesExhausted &&
        this.#retryEAGAIN(err, this.#writingBuf.length, this.#len - this.#writingBuf.length)
      ) {
        if (this.#destroyed) {
          this.#giveUpWrite();
        } else if (this.#sync) {
          // This error code should not happen in sync mode, because it is
          // not using the underlining operating system asynchronous functions.
          // However it happens, and so we handle it.
          // Ref: https://github.com/pinojs/pino/issues/783
          try {
            sleep(BUSY_WRITE_TIMEOUT);
            this.#release(undefined, 0);
          } catch (err) {
            this.#release(err);
          }
        } else {
          // Let's give the destination some time to process the chunk.
          this.#retryTimer = setTimeout(() => {
            this.#retryTimer = null;
            this.#fsWrite();
          }, BUSY_WRITE_TIMEOUT);
        }
      } else {
        this.#writing = false;

        this.emit("error", err);
      }
      return;
    }

    // Reset the retry counter only once real forward progress (n > 0) is
    // confirmed. Otherwise a stuck destination would never accumulate past
    // one retry and `maxWriteRetries` could never trigger.
    if (n > 0) {
      this.#writeRetries = 0;
    }

    this.#releaseWritten(n);

    // Emit 'write' after the written bytes have been released so that a
    // listener calling flushSync() sees a consistent state with no I/O in
    // flight. flushSync() may consume the remainder of #writingBuf.
    this.#emittingWrite = true;
    try {
      this.emit("write", n);
    } finally {
      this.#emittingWrite = false;
    }

    if (this.#writingBuf.length) {
      if (!this.#sync) {
        this.#fsWrite();
        return;
      }

      try {
        do {
          this.#releaseWritten(this.#fsWriteSync());
        } while (this.#writingBuf.length);
      } catch (err) {
        this.#release(err);
        return;
      }
    }

    if (this.#destroyed) {
      this.#writing = false;
      this.#settleFlushOfDestroyed();
      return;
    }

    if (this.#fsync) {
      this.#fs.fsyncSync(this.#fd);
    }

    const len = this.#len;
    if (this.#reopening) {
      this.#writing = false;
      this.#openFile(this.#file);
    } else if (len > 0 && (len > this.#minLength || this.#flushPending)) {
      this.#actualWrite();
    } else if (this.#ending) {
      if (len > 0) {
        this.#actualWrite();
      } else {
        this.#writing = false;
        this.#finishEnding();
      }
    } else {
      this.#writing = false;
      this.#scheduleDrain();
    }
  }

  #releaseWritten(n: number) {
    if (n === 0) return;
    const released = releaseWritingBuf(this.#writingBuf, this.#len, n, this.#skippedOfCharacter);
    this.#len = released.len;
    this.#writingBuf = released.writingBuf;
    this.#writtenOfCharacter = released.writtenOfCharacter;
  }

  #writeTextSync(text: string, skipped: number) {
    return skipped > 0
      ? this.#fs.writeSync(this.#fd, Buffer.from(text).subarray(skipped))
      : this.#fs.writeSync(this.#fd, text, "utf8");
  }

  #openFile(file) {
    this.#opening = true;
    this.#writing = true;
    this.#asyncDrainScheduled = false;

    // NOTE: 'error' and 'ready' events emitted below only relevant when sync === false
    // for sync mode, there is no way to add a listener that will receive these

    const fileOpened = (err, fd?) => {
      if (err) {
        this.#reopening = false;
        this.#writing = false;
        this.#opening = false;

        // destroy() was called in the meantime. The file from before is still open.
        if (this.#destroyed && this.#fd !== -1) {
          this.#destroyed = false;
          this.#actualClose();
        }

        if (this.#sync) {
          process.nextTick(() => {
            if (this.listenerCount("error") > 0) {
              this.emit("error", err);
            }
            this.#finishEnding();
          });
        } else {
          try {
            this.emit("error", err);
          } finally {
            if (!this.#openNextFile()) this.#finishEnding();
          }
        }
        return;
      }

      const reopening = this.#reopening;
      const previousFd = this.#fd;

      this.#fd = fd;
      this.#file = file;
      this.#reopening = false;
      this.#opening = false;
      this.#writing = false;

      // Here and not in a 'ready' listener, so that it happens once for each file that was opened.
      if (previousFd !== -1 && previousFd !== fd) {
        this.#fs.close(previousFd, err => {
          if (err) this.emit("error", err);
        });
      }

      if (this.#sync) {
        process.nextTick(() => this.emit("ready"));
      } else {
        this.emit("ready");
      }

      if (this.#destroyed) {
        this.#settleFlushOfDestroyed();
        return;
      }

      // Do not emit 'drain' if a 'ready' listener started a write:
      // #release() will emit the real 'drain' when that write completes.
      if (this.#writing || this.#openNextFile()) return;
      if (this.#len > 0 && (this.#len > this.#minLength || this.#flushPending)) {
        this.#actualWrite();
      } else if (this.#ending) {
        this.#finishEnding();
      } else if (reopening || this.#flushPending) {
        process.nextTick(() => this.#emitDrain());
      }
    };

    const flags = this.#append ? "a" : "w";
    const mode = this.#mode;

    if (this.#sync) {
      try {
        if (this.#mkdir) this.#fs.mkdirSync(path.dirname(file), { recursive: true });
        const fd = this.#fs.openSync(file, flags, mode);
        fileOpened(null, fd);
      } catch (err) {
        fileOpened(err);
        throw err;
      }
    } else if (this.#mkdir) {
      this.#fs.mkdir(path.dirname(file), { recursive: true }, err => {
        if (err) return fileOpened(err);
        this.#fs.open(file, flags, mode, fileOpened);
      });
    } else {
      this.#fs.open(file, flags, mode, fileOpened);
    }
  }

  #openNextFile() {
    if (this.#filesToOpen.length === 0 || this.#destroyed || this.#writing) return false;
    const file = this.#filesToOpen.shift();
    if (file) this.#file = file;
    this.#reopening = true;
    this.#openFile(this.#file);
    return true;
  }

  #scheduleDrain() {
    if (this.#sync) {
      if (!this.#asyncDrainScheduled) {
        this.#asyncDrainScheduled = true;
        process.nextTick(() => this.#emitDrain());
      }
    } else {
      this.#emitDrain();
    }
  }

  #emitDrain() {
    this.#asyncDrainScheduled = false;
    if (this.#writing) return;
    this.#emitFlush();
    if (this.#writing || this.#destroyed) return;
    const hasListeners = this.listenerCount("drain") > 0;
    if (!hasListeners) return;
    this.emit("drain");
  }

  // The data that a flush() waits for is written, or destroy() has dropped it.
  #settleFlushOfDestroyed() {
    if (this.#flushPending === 0) return;
    if (this.#len === 0) {
      this.#scheduleDrain();
    } else {
      this.emit("error", $ERR_INVALID_STATE("Utf8Stream is destroyed"));
    }
  }

  #finishEnding() {
    if (!this.#ending || this.#writing || this.#destroyed || this.#fd === -1) return;
    if (this.#len > 0) {
      this.#actualWrite();
      return;
    }
    if (this.#flushPending > 0) this.#emitFlush();
    if (this.#flushPending === 0 && this.#flushInProgress === 0 && !this.#writing && this.#len === 0) {
      this.#actualClose();
    }
  }

  #emitFlush() {
    if (this.#emittingFlush || this.#flushPending === 0) return;
    this.#emittingFlush = true;
    // A callback may call flush() again, which waits for the next time.
    const flushes = [...this.#waitingFlushes];
    try {
      for (const flush of flushes) this.#syncForFlush(flush);
    } finally {
      this.#emittingFlush = false;
    }
    // If a callback led to flush() and end(), both have waited for the loop above.
    this.#finishEnding();
  }

  #actualClose() {
    if (this.#destroyed) return;

    // While reopen() opens a file, #fd is still the one before.
    if (this.#opening || this.#fd === -1) {
      this.#destroyed = true;
      this.once("ready", () => {
        this.#destroyed = false;
        this.#actualClose();
      });
      return;
    }

    if (this.#periodicFlushTimer !== undefined) {
      clearInterval(this.#periodicFlushTimer);
    }

    this.#destroyed = true;
    this.#bufs = [];
    this.#lens = [];
    this.#writtenOfQueuedCharacter = 0;

    // fs.write() runs on the thread pool, so the fd cannot be closed while
    // one is in flight: the write would fail with EBADF, or land in whatever
    // file is opened next and reuses the fd number. Nor can it be closed from
    // a listener that #release() calls, because it may write the rest of a
    // partial write next. #writeDone() closes it once both are over.
    if (this.#writeInFlight || this.#writesBeingDone > 0) {
      this.#closeAfterWrite = true;
      return;
    }

    // Node.js leaves the timer of a write that waits after EAGAIN running.
    if (this.#retryTimer !== null) {
      clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
      this.#giveUpWrite();
    }

    this.#closeFd();
  }

  #giveUpWrite() {
    this.#writing = false;
    if (this.#flushPending > 0) {
      this.emit("error", $ERR_INVALID_STATE("Utf8Stream is destroyed"));
    }
  }

  #writeDone(err, n?) {
    this.#writeInFlight = false;
    this.#writesBeingDone++;
    try {
      this.#release(err, n);
    } finally {
      this.#writesBeingDone--;
      // #release() may have started another write, for the rest of a partial
      // write or from an 'error' listener that then called destroy(). The
      // close then waits for that one.
      if (this.#closeAfterWrite && !this.#writeInFlight && this.#writesBeingDone === 0) {
        this.#closeAfterWrite = false;
        this.#closeFd();
      }
    }
  }

  #closeFd() {
    const done = (err?) => {
      if (err) {
        this.emit("error", err);
        return;
      }

      // destroy() may have dropped buffered data or a failed write.
      if (this.#ending && !this.#writing && this.#len === 0) {
        this.emit("finish");
      }
      this.emit("close");
    };

    const closeWrapped = () => {
      // We skip errors in fsync
      if (this.#fd !== 1 && this.#fd !== 2) {
        this.#closed = true;
        this.#fs.close(this.#fd, done);
      } else {
        done();
      }
    };

    try {
      this.#fs.fsync(this.#fd, closeWrapped);
    } catch {
      // Intentionally empty.
    }
  }

  #actualWriteBuffer() {
    this.#writing = true;
    this.#writingBuf = this.#writingBuf.length ? this.#writingBuf : mergeBuf(this.#bufs.shift(), this.#lens.shift());

    if (this.#sync) {
      try {
        const written = this.#fs.writeSync(this.#fd, this.#writingBuf);
        this.#writeDone(null, written);
      } catch (err) {
        this.#writeDone(err);
      }
    } else {
      // fs.write will need to copy string to buffer anyway so
      // we do it here to avoid the overhead of calculating the buffer size
      // in releaseWritingBuf.
      this.#writingBuf = Buffer.from(this.#writingBuf);
      this.#fsWrite();
    }
  }

  #actualWriteUtf8() {
    this.#writing = true;
    if (!this.#writingBuf) {
      this.#writingBuf = this.#bufs.shift() || "";
      this.#writtenOfCharacter = this.#writtenOfQueuedCharacter;
      this.#writtenOfQueuedCharacter = 0;
    }

    if (this.#sync) {
      try {
        const written = this.#fsWriteSync();
        this.#writeDone(null, written);
      } catch (err) {
        this.#writeDone(err);
      }
    } else {
      this.#fsWrite();
    }
  }

  #beginFlushSync() {
    if (this.#destroyed) {
      throw $ERR_INVALID_STATE("Utf8Stream is destroyed");
    }

    if (this.#fd < 0) {
      throw $ERR_INVALID_STATE("Invalid file descriptor");
    }

    // While reopening, #writing is set but no write is in flight and #fd still
    // refers to the previous file, which is only closed once the new file is
    // ready. Flush the buffered data to it.
    if (!this.#writing || this.#opening) {
      return kFlushSyncIdle;
    }

    if (this.#retryTimer !== null) {
      clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
      return kFlushSyncRetry;
    }

    if (this.#emittingWrite) {
      return kFlushSyncInWriteEvent;
    }

    if (this.#writeInFlight && this.#startedWrite !== 0) {
      // A write to a pipe may wait until this thread reads from it.
      if (this.#bufs.length === 0 && !this.#isRegularFile()) {
        return kFlushSyncInFlight;
      }
      this.#settleStartedWrite();
      return kFlushSyncRetry;
    }

    return kFlushSyncInFlight;
  }

  #isRegularFile() {
    try {
      return lazyFs().fstatSync(this.#fd).isFile();
    } catch {
      return false;
    }
  }

  // If the write failed, flushSync() writes the data again and throws what that gives.
  #settleStartedWrite() {
    const written = settleWrite(this.#startedWrite);
    this.#startedWrite = 0;
    this.#writeInFlight = false;
    if (written > 0) {
      this.#writeRetries = 0;
      this.#releaseWritten(written);
      this.#bytesOfSettledWrite = written;
    }
  }

  #endFlushSyncRetry() {
    this.#writing = false;
    const settled = this.#bytesOfSettledWrite;
    this.#bytesOfSettledWrite = 0;
    process.nextTick(() => {
      if (settled > 0 && !this.#destroyed) this.emit("write", settled);
      if (this.#destroyed) {
        this.#settleFlushOfDestroyed();
        return;
      }
      if (this.#writing) return;
      if (this.#reopening) {
        this.#openFile(this.#file);
      } else if (this.#ending) {
        this.#finishEnding();
      } else if (this.#len > 0 && (this.#len > this.#minLength || this.#flushPending)) {
        this.#actualWrite();
      } else {
        this.#emitDrain();
      }
    });
  }

  #flushBufferSync() {
    const state = this.#beginFlushSync();

    // Unless an fs.write() of #writingBuf is in flight, its unwritten
    // remainder must be written first to preserve ordering.
    if (state !== kFlushSyncInFlight && this.#writingBuf.length > 0) {
      this.#bufs.unshift([this.#writingBuf]);
      this.#lens.unshift(this.#writingBuf.length);
      this.#writingBuf = kEmptyBuffer;
    }

    try {
      let buf: Buffer = kEmptyBuffer;
      while (this.#bufs.length || buf.length) {
        if (buf.length <= 0) {
          buf = mergeBuf(this.#bufs[0], this.#lens[0]);
        }
        try {
          const n = this.#fs.writeSync(this.#fd, buf);
          this.#writeRetries = 0;
          buf = buf.subarray(n);
          this.#len = Math.max(this.#len - n, 0);
          if (buf.length <= 0) {
            this.#bufs.shift();
            this.#lens.shift();
          }
        } catch (err) {
          const { code } = err as NodeJS.ErrnoException;
          const shouldRetry = code === "EAGAIN" || code === "EBUSY";
          if (shouldRetry) {
            this.#writeRetries++;
          }
          const retriesExhausted = this.#maxWriteRetries > 0 && this.#writeRetries > this.#maxWriteRetries;
          if (!shouldRetry || retriesExhausted || !this.#retryEAGAIN(err, buf.length, this.#len - buf.length)) {
            throw err;
          }
          // destroy() closes the file at once if options.fs.fsync() calls back at once.
          if (this.#closed) throw err;

          sleep(BUSY_WRITE_TIMEOUT);
        }
      }
    } finally {
      if (state === kFlushSyncRetry) this.#endFlushSyncRetry();
    }
  }

  #flushSyncUtf8() {
    const state = this.#beginFlushSync();

    try {
      this.#flushSyncUtf8Bufs(state);
    } finally {
      if (state === kFlushSyncRetry) this.#endFlushSyncRetry();
    }

    try {
      this.#fs.fsyncSync(this.#fd);
    } catch {
      // Skip the error. The fd might not support fsync.
    }
  }

  #flushSyncUtf8Bufs(state) {
    // Unless an fs.write() of #writingBuf is in flight, its unwritten
    // remainder must be written first to preserve ordering.
    if (state !== kFlushSyncInFlight && this.#writingBuf.length > 0) {
      this.#bufs.unshift(this.#writingBuf);
      this.#writtenOfQueuedCharacter = this.#writtenOfCharacter;
      this.#writingBuf = "";
      this.#writtenOfCharacter = 0;
    }

    while (this.#bufs.length) {
      const buf: string = this.#bufs[0];
      try {
        const skipped = this.#hasOwnWriteSync ? 0 : this.#writtenOfQueuedCharacter;
        const n = this.#writeTextSync(buf, skipped);
        this.#writeRetries = 0;
        const released = releaseWritingBuf(buf, this.#len, n, skipped);
        this.#len = released.len;
        if (n !== 0) this.#writtenOfQueuedCharacter = released.writtenOfCharacter;
        if (released.writingBuf.length > 0) {
          this.#bufs[0] = released.writingBuf;
        } else {
          this.#bufs.shift();
        }
      } catch (err) {
        const { code } = err as NodeJS.ErrnoException;
        const shouldRetry = code === "EAGAIN" || code === "EBUSY";
        if (shouldRetry) {
          this.#writeRetries++;
        }
        const retriesExhausted = this.#maxWriteRetries > 0 && this.#writeRetries > this.#maxWriteRetries;
        const written = this.#writtenOfQueuedCharacter;
        if (!shouldRetry || retriesExhausted || !this.#retryEAGAIN(err, buf.length, this.#len - buf.length)) {
          throw err;
        }
        if (this.#closed) throw err;
        if (this.#destroyed) {
          // destroy() drops what is buffered, but not the text being written.
          this.#bufs = [buf];
          this.#writtenOfQueuedCharacter = written;
        }

        sleep(BUSY_WRITE_TIMEOUT);
      }
    }
  }

  // All flush() calls share one listener: EventEmitter warns about more than ten.
  #failWaitingFlushes = (err?: Error | null) => {
    const flushes = [...this.#waitingFlushes];
    for (const flush of flushes) {
      const { cb } = flush;
      if (this.#stopWaiting(flush)) cb(err);
    }
  };

  #callFlushCallbackOnDrain(cb: FlushCallback) {
    this.#flushPending++;
    this.#waitingFlushes.add({ cb });
    if (this.listenerCount("error", this.#failWaitingFlushes) === 0) this.on("error", this.#failWaitingFlushes);
  }

  #stopWaiting(flush: { cb: FlushCallback }) {
    if (!this.#waitingFlushes.delete(flush)) return false;
    if (--this.#flushPending === 0) this.off("error", this.#failWaitingFlushes);
    return true;
  }

  #syncForFlush(flush: { cb: FlushCallback }) {
    if (!this.#stopWaiting(flush)) return;
    const { cb } = flush;
    this.#flushInProgress++;
    let completed = false;
    const complete = (err?: Error | null) => {
      if (completed) return;
      completed = true;
      this.#flushInProgress--;
      try {
        cb(err);
      } finally {
        this.#finishEnding();
      }
    };
    // Only if _fsync is false to avoid double fsync
    if (this.#fsync || this.#destroyed) {
      complete();
      return;
    }
    try {
      this.#fs.fsync(this.#fd, err => {
        // Ignore errors meaning the fd is closed or cannot be synced
        // (e.g. stdout/stderr attached to a pipe or TTY). A regular
        // file, including a redirected stdout/stderr, is still synced.
        if (isIgnorableFsyncError(err)) {
          complete();
          return;
        }
        complete(err);
      });
    } catch (err) {
      complete(err as Error);
    }
  }

  #startFlush() {
    if (this.#writing) return;
    if (this.#len > 0) {
      this.#actualWrite();
    } else {
      process.nextTick(() => this.#emitDrain());
    }
  }

  #flushBuffer(cb: FlushCallback | null) {
    validateFunction(cb, "cb");

    if (this.#destroyed) {
      const error = $ERR_INVALID_STATE("Utf8Stream is destroyed");
      if (cb) {
        cb(error);
        return;
      }

      throw error;
    }

    if (this.#minLength <= 0 && !this.#writing && this.#len === 0) {
      cb?.();
      return;
    }

    if (cb) {
      this.#callFlushCallbackOnDrain(cb);
    }

    this.#startFlush();
  }

  #flushUtf8(cb: FlushCallback | null) {
    validateFunction(cb, "cb");

    if (this.#destroyed) {
      const error = $ERR_INVALID_STATE("Utf8Stream is destroyed");
      if (cb) {
        cb(error);
        return;
      }

      throw error;
    }

    if (this.#minLength <= 0 && !this.#writing && this.#len === 0) {
      cb?.();
      return;
    }

    if (cb) {
      this.#callFlushCallbackOnDrain(cb);
    }

    this.#startFlush();
  }

  #writeBuffer(data) {
    if (this.#destroyed) {
      throw $ERR_INVALID_STATE("Utf8Stream is destroyed");
    }

    if (!ArrayBuffer.isView(data)) {
      throw $ERR_INVALID_ARG_TYPE("data", ["Buffer", "TypedArray", "DataView"], data);
    }
    if (!Buffer.isBuffer(data)) {
      // Reinterpret the view as a byte-oriented Buffer without copying, so that
      // `data.length` below (and everywhere else `bufs`/`lens` are consumed)
      // reflects the byte length rather than the element count.
      data = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    }

    const { length } = data;
    const len = this.#len + length;
    const bufs = this.#bufs;
    const lens = this.#lens;

    if (this.#maxLength && len > this.#maxLength) {
      this.emit("drop", data);
      return this.#len < this.#hwm;
    }

    if (bufs.length === 0 || lens[lens.length - 1] + length > this.#maxWrite) {
      bufs.push([data]);
      lens.push(length);
    } else {
      bufs[bufs.length - 1].push(data);
      lens[lens.length - 1] += length;
    }

    this.#len = len;

    if (!this.#writing && this.#len >= this.#minLength) {
      this.#actualWrite();
    }

    return this.#len < this.#hwm;
  }

  #writeUtf8(data) {
    if (this.#destroyed) {
      throw $ERR_INVALID_STATE("Utf8Stream is destroyed");
    }
    validateString(data, "data");

    const len = this.#len + data.length;
    const bufs = this.#bufs;

    if (this.#maxLength && len > this.#maxLength) {
      this.emit("drop", data);
      return this.#len < this.#hwm;
    }

    if (bufs.length === 0 || bufs[bufs.length - 1].length + data.length > this.#maxWrite) {
      bufs.push("" + data);
    } else {
      bufs[bufs.length - 1] += data;
    }

    this.#len = len;

    if (!this.#writing && this.#len >= this.#minLength) {
      this.#actualWrite();
    }

    return this.#len < this.#hwm;
  }
}

/**
 * Release the writingBuf after fs.write n bytes data
 */
function releaseWritingBuf<T extends string | Buffer>(writingBuf: T, len: number, n: number, writtenOfCharacter = 0) {
  if (typeof writingBuf === "string") {
    // `fs.write` returns the number of bytes written, but `len` is tracked in
    // characters and `writingBuf` is sliced by character index below, so `n`
    // must be converted from bytes to characters.
    const end = writtenOfCharacter + n;
    writtenOfCharacter = 0;
    // A write function of `options.fs` may return nothing.
    if (n === undefined || Buffer.byteLength(writingBuf) === end) {
      n = writingBuf.length;
    } else {
      // A partial write may split a multi-byte UTF-8 character. The character then
      // stays in `writingBuf`, and the caller keeps how many of its bytes are written.
      const buf: Buffer = Buffer.from(writingBuf);
      let start = end;
      // UTF-8 continuation bytes have the pattern 10xxxxxx (0x80-0xBF).
      while (start > 0 && (buf[start] & 0xc0) === 0x80) {
        start--;
      }
      writtenOfCharacter = end - start;
      n = buf.subarray(0, start).toString().length;
    }
  }
  len = Math.max(len - n, 0);
  writingBuf = writingBuf.slice(n) as T;
  return { writingBuf, len, writtenOfCharacter };
}

function mergeBuf(bufs, len) {
  if (bufs === undefined || bufs.length === 0) {
    return kEmptyBuffer;
  }

  if (bufs.length === 1) {
    return bufs[0];
  }

  return Buffer.concat(bufs, len);
}

// node:fs calls it once, with the write function that a program may replace on its exports later.
export default function createUtf8Stream(write: $BunModules["node:fs"]["write"]) {
  ownWrite = write;
  return Utf8Stream;
}
