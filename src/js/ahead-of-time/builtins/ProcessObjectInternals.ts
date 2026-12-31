// What the compiler reads in place of src/js/builtins/ProcessObjectInternals.ts, which `bun run` evaluates. The two do the same.
// Written against that file with the SHA-256 84b174c003000592f53be6716d755b5bd1e04af5fdad8dca317a0279a895ea81.
// When that file changes, bring the change here and write the new hash: test/internal/second-texts-of-modules.test.ts.

/*
 * Copyright Joyent, Inc. and other Node contributors.
 * Copyright 2023 Codeblog Corp. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

const enum BunProcessStdinFdType {
  file = 0,
  pipe = 1,
  socket = 2,
}

/** `process.stdout` and `process.stderr`: a `tty.WriteStream` or an `fs.WriteStream`. */
interface StdioWriteStream extends $Node.Writable {
  readable: boolean;
  fd: number;
  _type: "tty" | "fs";
  _isStdio: boolean;
  _handle?: { fd: number; setBlocking(blocking: boolean): number; ref(): void; unref(): void; hasRef(): boolean };
  /** `tty.WriteStream` only. */
  _refreshSize(): void;
  destroySoon: $Node.Writable["destroy"];
  [Symbol.asyncIterator]?(): AsyncGenerator<never, void, unknown>;
}

/** `process.stdin`: a `tty.ReadStream` or an `fs.ReadStream`. */
interface StdinStream extends $Node.Readable {
  fd: number;
  ref?(): this;
  unref?(): this;
}

export function getStdioWriteStream(
  process: NodeJS.Process,
  fd: number,
  isTTY: boolean,
  fdType: BunProcessStdinFdType,
) {
  $assert(fd === 1 || fd === 2, `Expected fd to be 1 or 2, got ${fd}`);

  let stream: StdioWriteStream;
  if (isTTY) {
    const tty = require("node:tty");
    stream = new tty.WriteStream(fd);
    // TODO: this is the wrong place for this property.
    // but the TTY is technically duplex
    // see test-fs-syncwritestream.js
    stream.readable = true;
    process.on("SIGWINCH", () => {
      stream._refreshSize();
    });
    stream._type = "tty";
  } else {
    const fs = require("node:fs");
    stream = new fs.WriteStream(null, { autoClose: false, fd, $fastPath: true });
    stream.readable = false;
    stream._type = "fs";

    // When stdout/stderr are piped or connected to a socket, they should have Symbol.asyncIterator
    // to match Node.js behavior where they become Duplex streams (Socket)
    // But when redirected to a file, they shouldn't have it
    if (fdType === BunProcessStdinFdType.pipe || fdType === BunProcessStdinFdType.socket) {
      stream[Symbol.asyncIterator] = function () {
        return (async function* () {
          // stdout/stderr don't produce readable data, so yield nothing
        })();
      };
    } else {
      // File-backed stdio: Node's SyncWriteStream runs end() -> finish ->
      // destroy -> the _destroy override below -> _undestroy(), which resets
      // writable state so later writes succeed. autoClose:false disabled that.
      stream._writableState.autoDestroy = true;
    }
  }

  if (fd === 1 || fd === 2) {
    stream.destroySoon = stream.destroy;
    stream._destroy = function (this: StdioWriteStream, err: Error | null, cb: $Node.ErrorCallback) {
      cb(err);
      this._undestroy();

      if (!this._writableState.emitClose) {
        process.nextTick(() => {
          this.emit("close");
        });
      }
    };
  }

  if (USES_THREADS) {
    require("internal/threads").exemptFromOwnerCheck(stream);
    require("internal/threads").markAsStandardOutput(stream);
  }

  stream._isStdio = true;
  stream.fd = fd;

  // Node's is a TTY, a Pipe or a TCP. Command-line tools call setBlocking(true) before native code writes to the descriptor.
  if (isTTY || fdType !== BunProcessStdinFdType.file) {
    const setStdioBlocking = $bindgen("node_process.bind.ts", "setStdioBlocking");
    let hasRef = true;
    stream._handle = {
      fd,
      setBlocking: (blocking: boolean) => setStdioBlocking(fd, !!blocking),
      // Dummies, so that code written for Node does not throw: they only keep the flag that hasRef() returns, and nothing else
      // reads it. An idle stream never holds the event loop, and a pending write always does.
      ref: () => void (hasRef = true),
      unref: () => void (hasRef = false),
      hasRef: () => hasRef,
    };
  }

  // This is undefined if a FileSink couldn't be opened for the fd. The stream then writes through node:fs.
  const underlyingSink = stream[require("internal/fs/streams").kWriteStreamFastPath];
  return [stream, underlyingSink];
}

// node:worker_threads worker: process.stdout/stderr write to the parent Worker over a
// MessagePort; process.stdin reads from one for { stdin: true }, else is already ended.
export function getNodeWorkerStdioStream(process: NodeJS.Process, fd: number, ports: $Node.WorkerStdioPorts) {
  const stdio = require("internal/worker/stdio");
  if (fd === 0) {
    return ports.stdin ? stdio.makePortReadable(ports.stdin, true) : stdio.makeEndedReadable();
  }
  const port = fd === 1 ? ports.stdout : ports.stderr;
  if (USES_THREADS) {
    const { createStreamOfWorker } = require("internal/process/shared_stdio");
    return createStreamOfWorker(port, fd === 2, stdio.makePortWritable, stdio.kFlushSync);
  }
  const stream = stdio.makePortWritable(port);
  // A synchronous exit leaves no loop turn for the reader's ack; complete the parked
  // writev so buffered chunks are posted before the thread goes away (node's flushSync).
  process.on("exit", stream[stdio.kFlushSync]);
  return stream;
}

export function getStdinStream(process: NodeJS.Process, fd: number, isTTY: boolean, fdType: BunProcessStdinFdType) {
  $assert(fd === 0);
  // The source belongs to the thread that opens it: the first that reads, not the first that asks for `isTTY`.
  let native: ReadableStream<Uint8Array> = USES_THREADS ? undefined! : Bun.stdin.stream();
  let source: $Bindgen.FileInternalReadableStreamSource = USES_THREADS ? undefined! : native.$bunNativePtr;
  // The program can replace it before the source is opened.
  const blob = USES_THREADS ? Bun.stdin : undefined!;
  function openStream() {
    return (native ??= blob.stream());
  }
  function openSource() {
    source = openStream().$bunNativePtr;
  }
  let wasUsedUnopened = false;
  let wasDestroyedUnopened = false;
  function sourceOfOpenedStream(): any {
    if (USES_THREADS) return $newCppFunction("InternalThreads.cpp", "jsSourceOfOpenedStream", 1)(blob);
  }
  function isOpen(): boolean {
    return native !== undefined || sourceOfOpenedStream() !== undefined;
  }
  function isOpenOnThisThread(): boolean {
    return !USES_THREADS || (isOpen() && !require("internal/threads").isOfAnotherThread(openStream()));
  }
  // For what does not read, so does not open the source.
  function findSource(): boolean {
    if (source !== undefined) return true;
    if (!isOpen()) {
      wasUsedUnopened = true;
      return false;
    }
    openSource();
    // $bunNativePtr hides a source that Readable.fromWeb() has taken since.
    if (wasUsedUnopened) source = sourceOfOpenedStream() ?? source;
    return true;
  }
  // The source refuses another thread too, but only after that has changed the stream or taken what it has buffered.
  function checkIsReader() {
    if (stream.destroyed || stream.readableEnded) return;
    if (!findSource()) openSource();
    if (USES_THREADS) require("internal/threads").checkOwner(native, "The reader of process.stdin");
  }

  var reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

  let needsInternalReadRefresh = false;
  // if true, while the stream is own()ed it will not
  let forceUnref = false;

  function own() {
    // After EOF there is nothing left to read: no acquisition path ('readable'
    // listeners, resume(), ref(), an explicit read()) may take the reader back.
    if (stream_reachedEof) return;
    if (USES_THREADS && !findSource()) openSource();
    $debug("ref();", reader ? "already has reader" : "getting reader");
    // Attaching a reader also undoes the pause that disown() left on the source.
    reader ??= native.getReader();
    source?.updateRef?.(forceUnref ? false : true);

    if (needsInternalReadRefresh) {
      needsInternalReadRefresh = false;
      internalRead(stream);
    }
  }

  // The thread that has destroyed it cannot release a reader of this one. own() refuses a source of another thread.
  function staysReleased(): boolean {
    return stream.destroyed && (!isOpen() || isOpenOnThisThread());
  }

  // process._exiting stays true after a process.exit() that has returned.
  function isExiting(): boolean {
    return USES_THREADS && $newCppFunction("InternalThreads.cpp", "jsIsAnyThreadExiting", 0)();
  }

  function disown(wasHeldByAnotherReader = !reader && native.locked) {
    $debug("unref();");

    // A reader of Bun.stdin.stream() that came after pause() keeps the source.
    if (reader || wasHeldByAnotherReader || !native.locked) source?.setFlowing?.(false);
    if (wasHeldByAnotherReader) source?.updateRef?.(false);
    if (reader) {
      // releaseLock() rejects any in-flight internalRead() with a TypeError; that
      // rejection is handled there by observing that `reader` was cleared here.
      reader.releaseLock();
      reader = undefined;
      $debug("released reader");
      // A paused source keeps nothing alive; its ref is for the next reader of Bun.stdin.stream().
      source?.updateRef?.(!forceUnref);
    }
  }

  const ReadStream = isTTY ? require("node:tty").ReadStream : require("node:fs").ReadStream;
  const stream: StdinStream = new ReadStream(null, { fd, autoClose: false });
  if (USES_THREADS)
    require("internal/threads").shareStandardInput(stream, takes => (takes || isOpen()) && checkIsReader());

  const originalOn = stream.on;

  let stream_destroyed = false;
  let stream_reachedEof = false;
  stream.addListener = stream.on = function (this: StdinStream, event: $Node.EventName, listener: $Node.Listener) {
    if (USES_THREADS && (event === "data" || event === "readable")) checkIsReader();
    // Streams don't generally required to present any data when only
    // `readable` events are present, i.e. `readableFlowing === false`
    //
    // However, Node.js has a this quirk whereby `process.stdin.read()`
    // blocks under TTY mode, thus looping `.read()` in this particular
    // case would not result in truncation.
    //
    // Therefore the following hack is only specific to `process.stdin`
    // and does not apply to the underlying Stream implementation.
    if (event === "readable") {
      if (!USES_THREADS || !staysReleased()) own();
    }
    return originalOn.$call(this, event, listener);
  };

  stream.fd = fd;

  // The descriptor belongs to the process and children inherit it. Destroying
  // stdin, which the 'end' handler below does, must not close it.
  stream._destroy = function (this: StdinStream, err: Error | null, cb: $Node.ErrorCallback) {
    if (USES_THREADS && !isOpen()) wasDestroyedUnopened = true;
    cb(err);
  };

  // tty.ReadStream is supposed to extend from net.Socket.
  // but we haven't made that work yet. Until then, we need to manually add some of net.Socket's methods
  if (isTTY || fdType !== BunProcessStdinFdType.file) {
    stream.ref = function (this: StdinStream) {
      if (USES_THREADS) checkIsReader();
      forceUnref = false;
      own();
      return this;
    };

    stream.unref = function (this: StdinStream) {
      if (USES_THREADS && isOpen()) checkIsReader();
      forceUnref = true;
      if (USES_THREADS && source === undefined) {
        $newCppFunction("InternalThreads.cpp", "jsUnrefStreamWhenOpened", 1)(blob);
        if (!findSource()) return this;
      }
      source?.updateRef?.(false);
      return this;
    };
  }

  if (USES_THREADS) {
    const { pipe, unpipe } = stream;
    stream.pipe = function (destination, options) {
      // First, or a refused call could make this thread the reader.
      require("internal/threads").checkDestination(destination);
      checkIsReader();
      return pipe.$call(this, destination, options) as typeof destination;
    };
    stream.unpipe = function (destination) {
      if (isOpen() && !isExiting()) checkIsReader();
      return unpipe.$call(this, destination);
    };
  }

  const originalPause = stream.pause;
  stream.pause = function (this: StdinStream) {
    // "exit" listeners run on whichever thread exits.
    if (USES_THREADS && stream.readableFlowing && !isExiting()) checkIsReader();
    return originalPause.$call(this);
  };

  const originalResume = stream.resume;
  stream.resume = function (this: StdinStream) {
    if (USES_THREADS) checkIsReader();
    own();
    return originalResume.$call(this);
  };

  const originalRead = stream.read;
  stream.read = function (this: StdinStream, size?: number) {
    if (USES_THREADS && size !== 0) checkIsReader();
    const ret = originalRead.$call(this, size);
    // An explicit read() must acquire the native reader: _read() without one only
    // records needsInternalReadRefresh, which own() replays. Owning afterwards so a
    // throwing size never refs stdin; read(0) kicks never own (pause() relies on it).
    if (size !== 0 && reader === undefined && !stream_destroyed) {
      // Another thread that destroys it, before own() or meanwhile, cannot release this thread's reader.
      if (USES_THREADS && stream.destroyed) return ret;
      own();
      if (USES_THREADS && stream.destroyed && reader) disown();
    }
    return ret;
  };

  if (USES_THREADS) {
    const { close } = stream as any;
    (stream as any).close = function (this: unknown, callback?: $Node.ErrorCallback) {
      if (isOpen() && !isExiting())
        require("internal/threads").checkCaller(openStream(), "The reader of process.stdin");
      return close.$call(this, callback);
    };
  }

  function rethrowUncaught(err: unknown) {
    throw err;
  }

  async function internalRead(stream: StdinStream) {
    $debug("internalRead();");
    // The reader this read belongs to. releaseLock() rejects the in-flight read(); by the
    // time that rejection lands, own() may already have acquired a NEW reader, so the catch
    // must key on this acquisition rather than on the current `reader`.
    const readerForThisRead = reader;
    let value;
    try {
      $assert(readerForThisRead);
      ({ value } = await readerForThisRead.read());
    } catch (err) {
      if (readerForThisRead !== reader) {
        // disown() released this read's reader while it was in flight (stdin may have been
        // re-owned since), so the read rejected because the stream was unref()ed, not
        // because it failed. triggerRead() re-arms if/when it is ref()ed again.
        triggerRead.$call(stream, undefined);
        return;
      }
      stream.destroy(err as Error);
      return;
    }

    try {
      if (value) {
        stream.push(value);
      } else {
        // EOF. Nothing is left to read, so release the native reader before
        // push(null) runs user 'readable' listeners; the process must be able
        // to exit even if one of them throws or never drains the buffer.
        stream_reachedEof = true;
        disown();
        // push(null) instead of emitting 'end' by hand so read(n) can still
        // return the buffered < n byte remainder and 'end'/'readableEnded'
        // come from the stream machinery once the buffer drains.
        stream.push(null);
      }
    } catch (err) {
      if (value) triggerRead.$call(stream, undefined);
      process.nextTick(rethrowUncaught, err);
    }
  }

  function triggerRead(this: StdinStream, _size?: number) {
    $debug("_read();", reader);

    if (reader) {
      internalRead(this);
    } else {
      // The stream has not been ref()ed yet. If it is ever ref()ed,
      // run internalRead()
      needsInternalReadRefresh = true;
    }
  }
  stream._read = triggerRead;

  stream.on("resume", () => {
    if (stream.isPaused()) return; // fake resume
    // After EOF, _undestroy() would clear `ended` and 'end' would never be emitted.
    if (stream_reachedEof) return;
    $debug('on("resume");');
    own();
    stream._undestroy();
    stream_destroyed = false;
  });

  stream._readableState.reading = false;

  stream.on("pause", () => {
    if (USES_THREADS && (isExiting() || stream.readableEnded) && isOpen() && !isOpenOnThisThread()) return;
    const wasUnopened = USES_THREADS && !findSource();
    const wasHeldByAnotherReader = !wasUnopened && !reader && native.locked;
    process.nextTick(() => {
      if (wasUnopened && !(isOpenOnThisThread() && findSource())) return;
      // Only disown if the stream is still paused (not resumed in the meantime)
      if (!stream.readableFlowing) {
        stream._readableState.reading = false;
        disown(wasHeldByAnotherReader);
      }
    });
  });

  // The stream is created with autoClose: false so autoDestroy is off; match
  // Node by destroying stdin once 'end' has emitted ('close' follows 'end').
  stream.on("end", () => {
    if (!stream_destroyed) {
      stream_destroyed = true;
      process.nextTick(() => {
        stream.destroy();
      });
    }
  });

  stream.on("close", () => {
    if (!stream_destroyed) {
      stream_destroyed = true;
      process.nextTick(() => {
        stream.destroy();
        if (USES_THREADS) {
          const wasUnopened = wasDestroyedUnopened;
          wasDestroyedUnopened = false;
          if (wasUnopened && !isOpenOnThisThread()) {
            wasUsedUnopened = true;
            return;
          }
          if (!findSource()) return;
        }
        disown();
      });
    }
  });

  return stream;
}
// JSNextTickQueue: whether ticks are queued, the queue, the function that runs it.
type NextTickQueue = InternalFieldObject<[number, unknown, (() => void) | undefined]>;
type DrainMicrotasks = () => void;
type Tick = import("../internal/process/tick_ring").Tick;
type TickCallback = import("../internal/process/tick_ring").TickCallback;
type TickFrame = import("../internal/process/tick_ring").Frame;

// A stack trace shows where in this function processTicksAndRejections and nextTick begin: native:7:39 and native:40:20.
// test/js/node/process/process-nexttick-is-native-code.test.ts holds their frames, without the line and column.
export function initializeNextTickQueue(process: NodeJS.Process, marker: NextTickQueue, drain: DrainMicrotasks) {
  const { ring, takeTick, setUp, asyncContext, install } = require("internal/process/next_tick_queue");
  if (!USES_THREADS) $putInternalField(marker, 0, 0);
  function startRing() {
    const tickRing = require("internal/process/tick_ring"),
      thread = USES_THREADS ? require("internal/threads").currentThread() : (undefined as never);
    tickRing.start(process, marker, processTicksAndRejections);
    function processTicksAndRejections() {
      const context = USES_THREADS ? $asyncContext : asyncContext,
        ticks = USES_THREADS ? thread.ring : ring;
      do {
        for (let tick: Tick; (tick = ticks.read!) !== ticks.write;) {
          const callback = tick.callback!;
          const count = tick.count;
          const frame = tick.frame;
          tick.callback = undefined;
          tick.frame = undefined;
          ticks.read = tick.next;
          var restore = $getInternalField(context, 0);
          $putInternalField(context, 0, frame);
          if (count === 0) {
            callback();
          } else if (count === 1) {
            const first = tick.first;
            tick.first = undefined;
            callback(first);
          } else if (count === -1) {
            // The TickObject is read in the async context that is current between ticks.
            $putInternalField(context, 0, restore);
            const { callback, args, frame } = tickRing.takeTickObject(tick);
            restore = $getInternalField(context, 0);
            $putInternalField(context, 0, frame);
            if (args === undefined) {
              callback();
            } else {
              switch (args.length) {
                case 1:
                  callback(args[0]);
                  break;
                case 2:
                  callback(args[0], args[1]);
                  break;
                case 3:
                  callback(args[0], args[1], args[2]);
                  break;
                case 4:
                  callback(args[0], args[1], args[2], args[3]);
                  break;
                default:
                  callback(...args);
                  break;
              }
            }
          } else if (count === 2) {
            const first = tick.first;
            const second = tick.second;
            tick.first = undefined;
            tick.second = undefined;
            callback(first, second);
          } else {
            const first = tick.first;
            const second = tick.second;
            const third = tick.third;
            tick.first = undefined;
            tick.second = undefined;
            tick.third = undefined;
            callback(first, second, third);
          }
          $putInternalField(context, 0, restore);
        }

        drain();
      } while (ticks.read !== ticks.write);
      $putInternalField(USES_THREADS ? thread.tickQueue : marker, 0, 0);
    }
  }
  // process.nextTick of a program that is not compiled ahead of time.
  function nextTick(cb: TickCallback, ...args: unknown[]) {
    if (typeof cb !== "function") require("internal/validators").validateFunction(cb, "callback");
    if (ring.write === undefined) setUp();
    if (process._exiting) return;
    const hooked = tickInitHooks.length !== 0;
    const count = args.length | 0;
    const frame: TickFrame = $getInternalField(asyncContext, 0);
    if (count > 3 || hooked) {
      const tock = { callback: cb, args: count !== 0 ? args : undefined, frame };
      if (hooked) {
        // node fires one TickObject init per process.nextTick() call, at
        // construction time (before the callback runs).
        const asyncId = asyncHooksTick.newAsyncId();
        // Snapshot: enable()/disable() from inside a hook must not affect the
        // in-flight dispatch (node stages such mutations in tmp_array until
        // the emit completes).
        const hooks = tickInitHooks.slice();
        for (let i = 0; i < hooks.length; i++) {
          try {
            hooks[i](asyncId, "TickObject", 0, tock);
          } catch (err) {
            // node: a throwing init hook is fatal (fatalError: print + exit 1),
            // never surfaced to the process.nextTick() caller. console is a
            // user-mutable global, so shield the print; exit regardless.
            try {
              console.error(
                typeof (err as Partial<Error> | null | undefined)?.stack === "string" ? (err as Error).stack : err,
              );
            } catch {}
            process.exit(1);
          }
        }
      }
      require("internal/process/tick_ring").pushTickObject(tock);
    } else {
      const tick = takeTick(cb, frame);
      tick.count = count;
      if (count !== 0) {
        tick.first = args[0];
        if (count !== 1) {
          tick.second = args[1];
          if (count !== 2) tick.third = args[2];
        }
      }
    }
    $putInternalField(marker, 0, 1);
  }
  // Object lists a member from when it is first read. internal/validators, which is loaded for a callback that is no function, reads these
  // three when it loads: whoever has read process.nextTick finds them read, in this order.
  const { freeze: _ObjectFreeze, create: _ObjectCreate, defineProperty: _ObjectDefineProperty } = Object;
  if (IS_COMPILED_AHEAD_OF_TIME) {
    return install(process, marker, startRing, require("internal/process/next_tick_queue").nextTick);
  }
  const asyncHooksTick = require("internal/async_hooks_tick");
  const tickInitHooks = asyncHooksTick.tickInitHooks;
  if (USES_THREADS) {
    const { onSpawnedThread } = require("internal/threads");
    const ofEveryThread = {
      nextTick(cb: TickCallback, ..._args: unknown[]) {
        if (typeof cb !== "function" || !onSpawnedThread()) return nextTick.$apply(undefined, arguments);
        require("internal/process/next_tick_queue").nextTick.$apply(undefined, arguments);
      },
    };
    return install(process, marker, startRing, ofEveryThread.nextTick);
  }
  return install(process, marker, startRing, nextTick);
}

type InternalEnvMap = Record<string, string>;
type EditWindowsEnvVarCb = (key: string, value: null | string) => void;
type CoerceEnvVarForWrite = (key: string, value: unknown) => string;
type ResetEnvVarForDelete = (key: string) => void;

export function windowsEnv(
  internalEnv: InternalEnvMap,
  envMapList: Array<string>,
  editWindowsEnvVar: EditWindowsEnvVarCb,
  coerceForWrite: CoerceEnvVarForWrite,
  resetForDelete: ResetEnvVarForDelete,
  customInspect: symbol,
) {
  (internalEnv as any)[customInspect] = () => {
    let o = {};
    for (let k of USES_THREADS ? envMapList.slice() : envMapList) {
      o[k] = internalEnv[k.toUpperCase()];
    }
    return o;
  };

  (internalEnv as any).toJSON = () => {
    // Mirror enumeration: original-case key names, case-insensitive values.
    // Spreading internalEnv directly would leak the canonical UPPERCASE
    // storage keys into JSON.stringify(process.env) and IPC env echoes.
    let o = {};
    for (let k of USES_THREADS ? envMapList.slice() : envMapList) {
      o[k] = internalEnv[k.toUpperCase()];
    }
    return o;
  };

  // Shared write path for the `set` and `defineProperty` traps. Plain
  // assignment (never Object.defineProperty on the target) keeps the
  // proxy CustomAccessors on `internalEnv` and their side effects intact.
  function writeEnvVar(p: string, k: string, value: unknown) {
    // Node's EnvSetter semantics (DEP0104 + ToString) and the TZ side effect;
    // name-matching TZ here survives a prior `delete process.env.TZ`.
    const coerced = coerceForWrite(USES_THREADS ? "" : k, value);
    if (USES_THREADS) require("internal/threads").lock(envMapList);
    try {
      // The side effect belongs under the lock, and toString() does not.
      if (USES_THREADS) coerceForWrite(k, coerced);
      // Track the key for enumeration if it isn't already there. Don't gate on
      // `k in internalEnv`: the TZ and NODE_TLS_REJECT_UNAUTHORIZED accessors
      // always exist as DontEnum CustomAccessors even when the variable was never set.
      if (!envMapList.includes(p) && !envMapList.some(x => x.toUpperCase() === k)) {
        envMapList.push(p);
      }
      if (internalEnv[k] !== coerced) {
        editWindowsEnvVar(k, coerced);
        internalEnv[k] = coerced;
      }
    } finally {
      if (USES_THREADS) require("internal/threads").unlock(envMapList);
    }
  }

  const envProxy = new Proxy(internalEnv, {
    get(_, p) {
      if (typeof p !== "string") {
        // Symbol keys (e.g. Bun.inspect.custom) live on internalEnv as-is.
        return (internalEnv as any)[p];
      }
      // Env-var lookup is case-insensitive on Windows: the canonical
      // uppercase key wins when the variable exists.
      const k = p.toUpperCase();
      if (k in internalEnv) {
        return internalEnv[k];
      }
      // Not an env var: fall through to own as-is properties (toJSON) and
      // inherited Object.prototype methods (hasOwnProperty, toString, ...),
      // matching node where `process.env.hasOwnProperty` is callable.
      return internalEnv[p];
    },
    set(_, p, value, receiver) {
      // A write to an object that inherits from process.env is that object's
      // own: OrdinarySet past a prototype chain that does not have the key.
      if (receiver !== envProxy) {
        return Reflect.set({ __proto__: null }, p, value, receiver);
      }
      // Node's process.env throws a TypeError for symbol keys and symbol
      // values (ToString on a Symbol throws).
      if (typeof p === "symbol" || typeof value === "symbol") {
        throw new TypeError("Cannot convert a Symbol value to a string");
      }
      const k = p.toUpperCase();
      // Node silently ignores assignments to an empty variable name
      // (https://github.com/nodejs/node/issues/32920).
      if (k === "") {
        return true;
      }
      // If toString() throws, we want to avoid the key existing in envMapList.
      writeEnvVar(p, k, value);
      return true;
    },
    has(_, p) {
      // Case-insensitive env-var query first, then ordinary lookup so own
      // as-is properties and Object.prototype methods answer `in` like node
      // (`'hasOwnProperty' in process.env` is true on all platforms).
      if (typeof p === "string" && p.toUpperCase() in internalEnv) {
        return true;
      }
      return p in internalEnv;
    },
    deleteProperty(_, p) {
      // Deleting a symbol key is a no-op that reports success in Node.
      if (typeof p === "symbol") {
        return true;
      }
      const k = String(p).toUpperCase();
      if (USES_THREADS) require("internal/threads").lock(envMapList);
      try {
        const i = envMapList.findIndex(x => x.toUpperCase() === k);
        if (i !== -1) {
          envMapList.splice(i, 1);
        }
        editWindowsEnvVar(k, null);
        // internalEnv is a plain object here so `delete internalEnv[k]` never
        // reaches the CustomAccessor — undo the native side effect explicitly.
        if (k === "TZ" || k === "NODE_TLS_REJECT_UNAUTHORIZED") resetForDelete(k);
        return delete internalEnv[k];
      } finally {
        if (USES_THREADS) require("internal/threads").unlock(envMapList);
      }
    },
    defineProperty(_, p, attributes) {
      // String(symbol) does not throw (it returns the descriptive string), so
      // reject symbol keys explicitly like the set trap does.
      if (typeof p === "symbol") {
        throw new TypeError("Cannot convert a Symbol value to a string");
      }
      // Same validation as JSEnvironmentVariableMap::defineOwnProperty on
      // POSIX: only plain, fully-permissive data descriptors are accepted.
      if ("get" in attributes || "set" in attributes) {
        throw $ERR_INVALID_OBJECT_DEFINE_PROPERTY(
          "'process.env' does not accept an accessor(getter/setter) descriptor",
        );
      }
      // Node also requires a [[Value]]: a value-less data descriptor is
      // rejected rather than defining the property as undefined.
      if (
        !("value" in attributes) ||
        attributes.configurable !== true ||
        attributes.writable !== true ||
        attributes.enumerable !== true
      ) {
        throw $ERR_INVALID_OBJECT_DEFINE_PROPERTY(
          "'process.env' only accepts a configurable, writable, and enumerable data descriptor",
        );
      }
      if (typeof attributes.value === "symbol") {
        throw new TypeError("Cannot convert a Symbol value to a string");
      }
      const k = p.toUpperCase();
      // Node silently ignores an empty variable name, like the set trap.
      if (k === "") {
        return true;
      }
      // Node's EnvDefiner delegates the validated value to EnvSetter, i.e.
      // plain assignment — never a real defineProperty on the target.
      writeEnvVar(p, k, attributes.value);
      return true;
    },
    getOwnPropertyDescriptor(target, p) {
      if (typeof p === "string") {
        const desc = Reflect.getOwnPropertyDescriptor(target, p.toUpperCase());
        if (desc) return desc;
      }
      // Own as-is properties (toJSON, Bun.inspect.custom symbol).
      return Reflect.getOwnPropertyDescriptor(target, p);
    },
    ownKeys() {
      // .slice() because paranoia that there is a way to call this without the engine cloning it for us
      return envMapList.slice();
    },
    preventExtensions() {
      // As in Node: Object.preventExtensions(), Object.seal() and Object.freeze() throw a TypeError. Of a target that
      // cannot be extended ownKeys() would have to answer the target's own keys, which are in upper case.
      return false;
    },
  });
  return envProxy;
}

export function getChannel() {
  const EventEmitter = require("node:events");
  const setRef: (enabled: boolean) => void = $bindgen("node_cluster_binding.bind.ts", "setRef");
  return new (class Control extends EventEmitter {
    constructor() {
      super();
    }

    ref() {
      setRef(true);
    }

    unref() {
      setRef(false);
    }
  })();
}

export function rawDebug() {
  // util.format straight to fd 2, bypassing process.stderr (which may be
  // hijacked or broken). os.EOL, not "\n": Node's _rawDebug writes through
  // text-mode stderr (\r\n on Windows) and the upstream test asserts it.
  const { formatWithOptions } = require("node:util");
  const { writeSync } = require("node:fs");
  const { EOL } = require("node:os");
  // Node's _rawDebug is a never-throw last resort (fwrite return ignored):
  // an EBADF on a closed fd 2 must not surface.
  try {
    writeSync(2, formatWithOptions({}, ...arguments) + EOL);
  } catch {}
}

// Port of https://github.com/nodejs/node/blob/main/lib/internal/process/warning.js onWarning.
// The 'warning' listener itself is a native trampoline registered when `process` is created
// (BunProcess.cpp); this builds the printer it forwards to on the first warning.
type WriteWarning = (message: string, file: string | undefined) => boolean | undefined;

export function createOnWarning(
  // Not `process`: the platform below is the one that this text was built for.
  processObject: NodeJS.Process,
  redirectPath: string | undefined,
  disabledArr: string[] | undefined,
  writeWarning: WriteWarning,
) {
  // --disable-warning names/codes as a Set: matches Node's SafeSet lookup
  // and avoids an FFI + utf8() encode per emit.
  const disabled = disabledArr && disabledArr.length ? new Set(disabledArr) : null;
  let traceWarningHelperShown = false;

  function writeOut(message: string) {
    // writeWarning (BunProcess.cpp) appends to the file where there is one.
    // Simplification vs Node's writeToFile (single fd, async): open per-write and
    // fall back to stderr per-warning; open failures retry on the next warning.
    //
    // process.stderr.write, not console.error: under an inspector Session console.* emits
    // Runtime.consoleAPICalled, and a throwing listener there is surfaced via emitWarning,
    // so console.error would re-enter and loop. writeWarning reads process.stderr per call, as Node does.
    // The global console of a compiled program publishes nothing to node:diagnostics_channel, so this does not either.
    // A compiled program may write without making the stream, whose modules put the operators of node:stream on Readable.prototype.
    if (IS_COMPILED_AHEAD_OF_TIME && !redirectPath) require("internal/streams/load_all").rest?.();
    const wroteInPlaceOfStream = writeWarning(message + "\n", redirectPath);
    // Those modules also load node:events, which puts its EventEmitter.prototype above the prototype of `process`. Behind writeWarning(), which reads the members
    // of built-in objects that they read, in their order. A program that cannot tell does without the module.
    if (IS_COMPILED_AHEAD_OF_TIME && WARNINGS_LOAD_NODE_EVENTS && wroteInPlaceOfStream) require("node:events");
  }

  interface ProcessWarning extends Error {
    detail?: unknown;
  }
  return function onWarning(warning: ProcessWarning) {
    if (!(warning instanceof Error)) return;
    const name = warning.name || "Warning";
    const isDeprecation = name === "DeprecationWarning";
    if (isDeprecation && processObject.noDeprecation) return;
    const code = warning.code;
    // --disable-warning filters the *print*, not the emit — user listeners
    // still receive the event (Node keeps this check inside onWarning).
    if (disabled && (disabled.has(name) || (code && disabled.has(code)))) return;
    const trace = processObject.traceProcessWarnings || (isDeprecation && processObject.traceDeprecation);
    let msg = `(node:${processObject.pid}) `;
    if (code) msg += `[${code}] `;
    // Only touch `.stack` when tracing: it materializes the lazy trace and may run
    // a user Error.prepareStackTrace (Node short-circuits `trace && warning.stack`).
    // oxlint-disable-next-line bun/no-duplicate-conditional-property-access
    if (trace && warning.stack) {
      msg += warning.stack;
    } else {
      const s = typeof warning.toString === "function" ? warning.toString() : `${name}: ${warning.message}`;
      msg += s;
    }
    const detail = warning.detail;
    if (typeof detail === "string") msg += `\n${detail}`;
    if (!trace && !traceWarningHelperShown) {
      traceWarningHelperShown = true;
      const argv0: unknown = processObject.argv0 || "node";
      let program: string;
      // A string goes to the native path.basename(), so a path.basename() that the program replaced is not called.
      // Anything else goes to node:path, which throws unless the program replaced basename().
      if (typeof argv0 !== "string" && CAN_LOAD_NODE_PATH) {
        program = require("node:path").basename(argv0);
      } else {
        // Nothing can have replaced basename(), so the module stays out of the executable. Object lists a member from when it is first read,
        // and node:path reads these three when it loads.
        if (typeof argv0 !== "string") {
          const { freeze: _ObjectFreeze, create: _ObjectCreate, defineProperty: _ObjectDefineProperty } = Object;
        }
        program = (
          process.platform === "win32"
            ? $bindgen("node_path.bind.ts", "basenameWin32")
            : $bindgen("node_path.bind.ts", "basenamePosix")
        )(argv0 as string);
      }
      msg += `\n(Use \`${program} --trace-warnings ...\` to show where the warning was created)`;
    }
    writeOut(msg);
  };
}

export function loadEnvFile(path?: string) {
  // process.loadEnvFile(path = ".env"): parse a dotenv file and apply it to
  // process.env. Reading with fs gives the Node-shaped ENOENT error
  // ({ code, syscall: "open", path }) for missing files.
  if (path === undefined) {
    path = ".env";
  } else {
    const { validateString } = require("internal/validators");
    validateString(path, "path");
  }
  const content = require("node:fs").readFileSync(path, "utf8");
  const parsed = require("node:util").parseEnv(content);
  const env = process.env;
  for (const key of Object.keys(parsed)) {
    // Node: existing env keys win; the file only fills in missing ones.
    // Compare against undefined rather than `in`: accessor-backed keys (TZ,
    // HTTP_PROXY) always exist but read back undefined while unset.
    if (env[key] === undefined) {
      env[key] = parsed[key];
    }
  }
}

export function createProcessFinalization(process: NodeJS.Process) {
  type FinalizationEvent = "exit" | "beforeExit";
  type FinalizationCallback = (obj: object, event: FinalizationEvent) => void;
  let entries: Array<{ ref: WeakRef<object>; fn: FinalizationCallback; evt: FinalizationEvent }> = [];
  // In place of `entries`, since each change to a Map is atomic.
  const sharedEntries = USES_THREADS ? new $Map<(typeof entries)[number], true>() : undefined!;
  let installed = false;

  // Node uses validateObject(obj, "obj", kValidateObjectAllowFunction): the
  // ref may be a function (any WeakRef-compatible target), and the argument
  // is named "obj" in error messages.
  function validateRef(obj: unknown): asserts obj is object {
    if (obj === null || (typeof obj !== "object" && typeof obj !== "function")) {
      throw $ERR_INVALID_ARG_TYPE("obj", "object", obj);
    }
  }

  function runFinalization(event: FinalizationEvent) {
    // Node clears refs[event] before invoking, so each registration fires
    // at most once even if beforeExit runs again. Splitting first also lets
    // a callback re-register for a later event without re-firing now.
    const toRun: typeof entries = [];
    if (USES_THREADS) {
      sharedEntries.$forEach((_, e) => {
        if (e.evt === event && sharedEntries.$delete(e)) toRun.push(e);
      });
    } else {
      entries = entries.filter(e => {
        if (e.evt !== event) return true;
        toRun.push(e);
        return false;
      });
    }
    for (const entry of toRun) {
      const obj = entry.ref.deref();
      if (obj !== undefined) entry.fn(obj, event);
    }
  }

  function ensureInstalled() {
    if (installed) return;
    if (USES_THREADS && !require("internal/threads").exclusively(() => !installed && (installed = true))) return;
    installed = true;
    // process.on (append), not prependListener: Node's install() uses
    // process.on so a user exit listener added before the first
    // finalization.register() fires before the finalization callback.
    process.on("exit", () => runFinalization("exit"));
    process.on("beforeExit", () => runFinalization("beforeExit"));
  }

  function registerWithEvent(ref: unknown, fn: FinalizationCallback, evt: FinalizationEvent) {
    validateRef(ref);
    // Node does not validate `fn` here; a non-callable fn only throws at
    // exit/beforeExit time when it's invoked.
    ensureInstalled();
    if (USES_THREADS) sharedEntries.$set({ ref: new WeakRef(ref), fn, evt }, true);
    else entries.push({ ref: new WeakRef(ref), fn, evt });
  }

  return {
    register(ref: unknown, fn: FinalizationCallback) {
      registerWithEvent(ref, fn, "exit");
    },
    registerBeforeExit(ref: unknown, fn: FinalizationCallback) {
      registerWithEvent(ref, fn, "beforeExit");
    },
    unregister(ref: unknown) {
      validateRef(ref);
      // Node also drops entries whose target was already collected, so a dead
      // registration stops pinning its callback.
      if (USES_THREADS) {
        return sharedEntries.$forEach((_, entry) => {
          const target = entry.ref.deref();
          if (target === undefined || target === ref) sharedEntries.$delete(entry);
        });
      }
      entries = entries.filter(entry => {
        const target = entry.ref.deref();
        return target !== undefined && target !== ref;
      });
    },
  };
}

export function buildAllowedNodeEnvironmentFlags() {
  // https://github.com/nodejs/node/blob/main/lib/internal/process/per_thread.js buildAllowedFlags:
  // a frozen Set whose has() normalizes _→-, missing dashes, and =value suffixes.
  const canonical = [
    "--conditions",
    "--diagnostic-dir",
    "--disable-warning",
    "--dns-result-order",
    "--enable-source-maps",
    "--import",
    "--inspect",
    "--inspect-brk",
    "--inspect-port",
    "--max-http-header-size",
    "--no-addons",
    "--no-deprecation",
    "--no-warnings",
    "--pending-deprecation",
    "--perf-basic-prof",
    "--perf-basic-prof-only-functions",
    "--perf-prof",
    "--perf-prof-unwinding-info",
    "--preserve-symlinks",
    "--preserve-symlinks-main",
    "--redirect-warnings",
    "--require",
    "-r",
    "--stack-trace-limit",
    "--throw-deprecation",
    "--title",
    "--trace-deprecation",
    "--trace-warnings",
    "--use-bundled-ca",
    "--use-openssl-ca",
    "--use-system-ca",
    "--zero-fill-buffers",
  ];
  const canonicalSet = new Set(canonical);

  class NodeEnvironmentFlagsSet extends Set {
    add() {
      return this;
    }
    delete() {
      return false;
    }
    clear() {}
    // Any value. Written as a union so that the assignments below narrow it.
    has(key: string | number | bigint | boolean | symbol | object | null | undefined) {
      if (typeof key === "string") {
        key = key.replaceAll("_", "-");
        if (/^--?[^-]/.test(key)) {
          key = key.replace(/=.*$/, "");
          return canonicalSet.has(key);
        }
        if (!key.startsWith("-")) {
          if (canonicalSet.has(`--${key}`)) return true;
          return canonicalSet.has(`-${key}`);
        }
      }
      return false;
    }
    forEach(callback: (value: string, key: string, set: Set<string>) => void, thisArg?: unknown) {
      for (const flag of canonical) {
        callback.$call(thisArg, flag, flag, this);
      }
    }
    get size() {
      return canonicalSet.size;
    }
    *[Symbol.iterator](): SetIterator<string> {
      yield* canonical;
    }
    *values(): SetIterator<string> {
      yield* canonical;
    }
    *keys(): SetIterator<string> {
      yield* canonical;
    }
    *entries(): SetIterator<[string, string]> {
      for (const flag of canonical) yield [flag, flag];
    }
  }

  Object.freeze(NodeEnvironmentFlagsSet.prototype.constructor);
  Object.freeze(NodeEnvironmentFlagsSet.prototype);
  return Object.freeze(new NodeEnvironmentFlagsSet());
}
