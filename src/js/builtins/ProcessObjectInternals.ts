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
  closed = 3,
}

export function getStdioWriteStream(
  process: typeof globalThis.process,
  fd: number,
  isTTY: boolean,
  fdType: BunProcessStdinFdType,
) {
  $assert(fd === 1 || fd === 2, `Expected fd to be 1 or 2, got ${fd}`);

  let stream;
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
  } else if (fdType === BunProcessStdinFdType.closed) {
    const { Writable } = require("node:stream");
    stream = new Writable({
      write(_chunk, _encoding, callback) {
        callback();
      },
    });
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
    stream._destroy = function (err, cb) {
      cb(err);
      this._undestroy();

      if (!this._writableState.emitClose) {
        process.nextTick(() => {
          this.emit("close");
        });
      }
    };
  }

  stream._isStdio = true;
  stream.fd = fd;

  // Node's is a TTY, a Pipe or a TCP. Command-line tools call setBlocking(true) before native code writes to the descriptor.
  if (isTTY || (fdType !== BunProcessStdinFdType.file && fdType !== BunProcessStdinFdType.closed)) {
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
    // A handle that is only written to holds the loop while a write is under way, whatever these say.
    stream.ref = stream.unref = function () {
      return this;
    };
  }

  // This is undefined if a FileSink couldn't be opened for the fd. The stream then writes through node:fs.
  const underlyingSink = stream[require("internal/fs/streams").kWriteStreamFastPath];
  return [stream, underlyingSink];
}

// node:worker_threads worker: process.stdout/stderr write to the parent Worker over a
// MessagePort; process.stdin reads from one for { stdin: true }, else is already ended.
export function getNodeWorkerStdioStream(process: typeof globalThis.process, fd: number, ports: any) {
  const stdio = require("internal/worker/stdio");
  if (fd === 0) {
    return ports.stdin ? stdio.makePortReadable(ports.stdin, true) : stdio.makeEndedReadable();
  }
  const stream = stdio.makePortWritable(fd === 1 ? ports.stdout : ports.stderr);
  // A synchronous exit leaves no loop turn for the reader's ack; complete the parked
  // writev so buffered chunks are posted before the thread goes away (node's flushSync).
  process.on("exit", stream[stdio.kFlushSync]);
  return stream;
}

export function getStdinStream(
  process: typeof globalThis.process,
  fd: number,
  isTTY: boolean,
  fdType: BunProcessStdinFdType,
) {
  $assert(fd === 0);
  if (!isTTY && fdType === BunProcessStdinFdType.closed) {
    const ended = require("internal/worker/stdio").makeEndedReadable();
    ended.fd = fd;
    return ended;
  }

  const native = Bun.stdin.stream();
  const source = native.$bunNativePtr;

  var reader: import("node:stream/web").ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> | undefined;

  let needsInternalReadRefresh = false;
  // if true, while the stream is own()ed it will not
  let forceUnref = false;
  let isHandleClosed = false;
  // In Node.js a destroyed stdin stays destroyed. Bun programs may destroy it after one prompt and read it again at the next.
  const isDestroyPermanent: boolean = $bindgen("node_options_binding.bind.ts", "startedAsNode")();

  function own() {
    if (isDestroyPermanent && stream.destroyed) return;
    // After EOF there is nothing left to read: no acquisition path ('readable'
    // listeners, resume(), ref(), an explicit read()) may take the reader back.
    if (stream_reachedEof) return;
    if (isHandleClosed) return destroyWithReadError();
    $debug("ref();", reader ? "already has reader" : "getting reader");
    // Attaching a reader also undoes the pause that disown() left on the source.
    reader ??= native.getReader();
    source?.updateRef?.(forceUnref ? false : true);

    if (needsInternalReadRefresh) {
      needsInternalReadRefresh = false;
      internalRead(stream);
    }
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

  function destroyWithReadError() {
    const { ErrnoException } = require("internal/shared");
    stream.destroy(new ErrnoException(process.platform === "win32" ? -4071 : -22 /* UV_EINVAL */, "read"));
  }

  const isSocketLike = isTTY || fdType !== BunProcessStdinFdType.file;
  const closesLikeSocket = isDestroyPermanent && isSocketLike;
  const ReadStream = isTTY ? require("node:tty").ReadStream : require("node:fs").ReadStream;
  const stream = new ReadStream(null, {
    fd,
    autoClose: closesLikeSocket,
    highWaterMark: isSocketLike ? null : undefined,
  });
  if (closesLikeSocket) {
    // Node builds these kinds as a net.Socket, which is constructed from the start. The first read and a first-tick destroy() then wait on no listener that removeAllListeners() can drop.
    stream._readableState.constructed = true;
    // https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L415: with emitClose off, finished() settles on 'end'. _destroy emits 'close'.
    stream._readableState.emitClose = false;
  }

  const hooks = closesLikeSocket && isTTY ? require("internal/shared").asyncWrap.hooks : undefined;
  const ttyResource = hooks?.initHandle({ fd }, "TTYWRAP");

  const originalOn = stream.on;

  let stream_destroyed = false;
  let stream_reachedEof = false;
  stream.addListener = stream.on = function (event, listener) {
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
      own();
    }
    return originalOn.$call(this, event, listener);
  };

  stream.fd = fd;

  function destroyAfterEnd() {
    stream.destroy();
  }

  // A net.Socket emits 'close' with hadError when its handle closes: https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L346-L350.
  function emitClose(hadError = false) {
    if (!ttyResource) return void stream.emit("close", hadError);
    hooks!.makeCallback(ttyResource, stream.emit, stream, ["close", hadError]);
    hooks!.destroyResource(ttyResource);
  }

  // Both in one tick, as in the stream layer: when 'error' throws because nothing listens, no 'close' listener runs after it. Node exits there.
  function emitErrorAndClose(err) {
    const state = stream._readableState;
    // The stream layer read process.nextTick when it loaded. When the program replaced it since, the layer's tick came first.
    if (!state.errorEmitted) {
      state.errorEmitted = true;
      stream.emit("error", err);
    } else if (!state.closeEmitted) {
      // That tick threw.
      return;
    }
    state.closeEmitted = true;
    emitClose(true);
  }

  // fd 0 belongs to the process and children inherit it, so it stays open. A final destroy() releases the reader here and not from a listener, which removeAllListeners() drops.
  stream._destroy = function (this: StdinStream, err: Error | null, cb: $Node.ErrorCallback) {
    if (isDestroyPermanent) disown();
    // Queued ahead of the stream layer's own tick, which then finds the error emitted.
    if (closesLikeSocket && err) process.nextTick(emitErrorAndClose, err);
    cb(err);
    if (closesLikeSocket && !err) process.nextTick(emitClose);
  };

  // A terminal is open in both directions.
  if (isTTY) {
    let writer: any;
    const getWriter = () => {
      writer ??= new (require("node:tty").WriteStream)(fd)
        .on("error", (error: Error) => stream.destroy(error))
        .on("drain", () => stream.emit("drain"))
        .on("finish", () => {
          (stream as any).writableFinished = true;
          stream.emit("finish");
        });
      if (stream.destroyed) writer.destroy();
      return writer;
    };
    (stream as any).write = (chunk: unknown, encoding: unknown, cb: unknown) => getWriter().write(chunk, encoding, cb);
    (stream as any).end = (chunk: unknown, encoding: unknown, cb: unknown) => {
      getWriter().end(chunk, encoding, cb);
      (stream as any).writableEnded = true;
      return stream;
    };
  }

  // tty.ReadStream is supposed to extend from net.Socket.
  // but we haven't made that work yet. Until then, we need to manually add some of net.Socket's methods
  if (isSocketLike) {
    stream.ref = function () {
      forceUnref = false;
      own();
      return this;
    };

    stream.unref = function () {
      forceUnref = true;
      source?.updateRef?.(false);
      return this;
    };
  }

  if (isSocketLike && !isTTY) {
    const setStdioBlocking = $bindgen("node_process.bind.ts", "setStdioBlocking");
    stream._handle = {
      fd,
      setBlocking: (blocking: boolean) => setStdioBlocking(fd, !!blocking),
      ref() {
        if (!isHandleClosed && !stream.destroyed) stream.ref!();
      },
      unref() {
        if (!isHandleClosed) stream.unref!();
      },
      close(callback?: () => void) {
        if (isHandleClosed) return;
        isHandleClosed = true;
        disown();
        if (callback) setImmediate(callback);
      },
    };
  }

  const originalPause = stream.pause;
  stream.pause = function () {
    return originalPause.$call(this);
  };

  const originalResume = stream.resume;
  stream.resume = function () {
    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/streams/readable.js#L1245. Readable.prototype.resume here is narrower.
    if (isDestroyPermanent && this.destroyed) return this;
    own();
    if (isDestroyPermanent) return originalResume.$call(this);
    // Readable.prototype.resume ignores a closed stream, and the 'resume' listener below reopens this one.
    const state = this._readableState;
    const { closed } = state;
    state.closed = false;
    originalResume.$call(this);
    state.closed = closed;
    return this;
  };

  const originalRead = stream.read;
  stream.read = function (size) {
    const ret = originalRead.$call(this, size);
    // An explicit read() must acquire the native reader: _read() without one only
    // records needsInternalReadRefresh, which own() replays. Owning afterwards so a
    // throwing size never refs stdin; read(0) kicks never own (pause() relies on it).
    if (size !== 0 && reader === undefined && !stream_destroyed) {
      own();
    }
    return ret;
  };

  function rethrowUncaught(err) {
    throw err;
  }

  function push(chunk: Uint8Array | null) {
    if (ttyResource) hooks!.makeCallback(ttyResource, pushAndReadOn, undefined, [chunk]);
    else stream.push(chunk);
  }

  // makeCallback() reports the exception, so internalRead() does not see it.
  function pushAndReadOn(chunk: Uint8Array | null) {
    try {
      stream.push(chunk);
    } catch (err) {
      if (chunk) triggerRead.$call(stream, undefined);
      throw err;
    }
  }

  async function internalRead(stream) {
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
      stream.destroy(err);
      return;
    }

    try {
      if (value) {
        push(value);
      } else {
        // EOF. Nothing is left to read, so release the native reader before
        // push(null) runs user 'readable' listeners; the process must be able
        // to exit even if one of them throws or never drains the buffer.
        stream_reachedEof = true;
        disown();
        // push(null) instead of emitting 'end' by hand so read(n) can still
        // return the buffered < n byte remainder and 'end'/'readableEnded'
        // come from the stream machinery once the buffer drains.
        push(null);
      }
    } catch (err) {
      if (value) triggerRead.$call(stream, undefined);
      process.nextTick(rethrowUncaught, err);
    }
  }

  function triggerRead(_size) {
    $debug("_read();", reader);

    if (reader) {
      internalRead(this);
    } else if (isHandleClosed) {
      destroyWithReadError();
    } else {
      // The stream has not been ref()ed yet. If it is ever ref()ed,
      // run internalRead()
      needsInternalReadRefresh = true;
    }
  }
  stream._read = triggerRead;

  stream._readableState.reading = false;

  stream.on("pause", () => {
    const wasHeldByAnotherReader = !reader && native.locked;
    process.nextTick(() => {
      // Only disown if the stream is still paused (not resumed in the meantime)
      if (!stream.readableFlowing) {
        stream._readableState.reading = false;
        disown(wasHeldByAnotherReader);
      }
    });
  });

  if (isDestroyPermanent) {
    if (!isSocketLike) {
      // Node does not destroy file stdin after 'end'. Bun does, and 'close' follows. An emit('end') by the user has readableEnded false.
      stream.on("end", () => {
        if (stream.readableEnded) process.nextTick(destroyAfterEnd);
      });
    }
    return stream;
  }

  stream.on("resume", () => {
    if (stream.isPaused()) return; // fake resume
    // After EOF, _undestroy() would clear `ended` and 'end' would never be emitted.
    if (stream_reachedEof || (stream._readableState.ended && !stream.destroyed) || isHandleClosed) return;
    $debug('on("resume");');
    own();
    stream._undestroy();
    stream_destroyed = false;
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
  $putInternalField(marker, 0, 0);
  function startRing() {
    const tickRing = require("internal/process/tick_ring");
    tickRing.start(process, marker, processTicksAndRejections);
    function processTicksAndRejections() {
      const context = asyncContext;
      do {
        for (let tick: Tick; (tick = ring.read!) !== ring.write;) {
          const callback = tick.callback!;
          const count = tick.count;
          const frame = tick.frame;
          tick.callback = undefined;
          tick.frame = undefined;
          ring.read = tick.next;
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
      } while (ring.read !== ring.write);
      $putInternalField(marker, 0, 0);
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
      // If `args` itself left this function, the JIT would allocate it for every tick.
      const list = count !== 0 ? $newArrayWithSize(count) : undefined;
      // An array of only numbers would turn its integers into doubles.
      if (count !== 0) $putByValDirect(list!, 0, undefined);
      for (let i = 0; i < count; i++) $putByValDirect(list!, i, args[i]);
      const tock = { callback: cb, args: list, frame };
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
  const asyncHooksTick = require("internal/async_hooks_tick");
  const tickInitHooks = asyncHooksTick.tickInitHooks;
  return install(process, marker, startRing, nextTick);
}

type InternalEnvMap = Record<string, string>;
type EditWindowsEnvVarCb = (key: string, value: null | string) => void;

export function windowsEnv(
  internalEnv: InternalEnvMap,
  envMapList: Array<string>,
  editWindowsEnvVar: EditWindowsEnvVarCb,
  coerceForWrite,
  resetForDelete,
  customInspect,
) {
  (internalEnv as any)[customInspect] = () => {
    let o = {};
    for (let k of envMapList) {
      o[k] = internalEnv[k.toUpperCase()];
    }
    return o;
  };

  (internalEnv as any).toJSON = () => {
    // Mirror enumeration: original-case key names, case-insensitive values.
    // Spreading internalEnv directly would leak the canonical UPPERCASE
    // storage keys into JSON.stringify(process.env) and IPC env echoes.
    let o = {};
    for (let k of envMapList) {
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
    const coerced = coerceForWrite(k, value);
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
      const i = envMapList.findIndex(x => x.toUpperCase() === k);
      if (i !== -1) {
        envMapList.splice(i, 1);
      }
      editWindowsEnvVar(k, null);
      // internalEnv is a plain object here so `delete internalEnv[k]` never
      // reaches the CustomAccessor — undo the native side effect explicitly.
      if (k === "TZ" || k === "NODE_TLS_REJECT_UNAUTHORIZED") resetForDelete(k);
      return delete internalEnv[k];
    },
    defineProperty(_, p, attributes) {
      // String(symbol) does not throw (it returns the descriptive string), so
      // reject symbol keys explicitly like the set trap does.
      if (typeof p === "symbol") {
        throw new TypeError("Cannot convert a Symbol value to a string");
      }
      attributes = { __proto__: null, ...attributes } as PropertyDescriptor;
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
      const desc =
        (typeof p === "string" && Reflect.getOwnPropertyDescriptor(target, p.toUpperCase())) ||
        // Own as-is properties (toJSON, Bun.inspect.custom symbol).
        Reflect.getOwnPropertyDescriptor(target, p);
      // The engine reads the fields that it lacks from its prototype.
      return desc && ({ __proto__: null, ...desc } as PropertyDescriptor);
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

type CountChannelRef = (isAdded: boolean) => void;

export function getChannel(countRef: CountChannelRef) {
  const EventEmitter = require("node:events");
  const setRef = $bindgen("node_cluster_binding.bind.ts", "setRef");
  return new (class Control extends EventEmitter {
    constructor() {
      super();
    }

    refCounted() {
      countRef(true);
    }

    unrefCounted() {
      countRef(false);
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
    const text = formatWithOptions({}, ...arguments) + "\n";
    writeSync(2, EOL === "\n" ? text : text.replaceAll("\n", EOL));
  } catch {}
}

// Port of https://github.com/nodejs/node/blob/main/lib/internal/process/warning.js onWarning.
// The 'warning' listener itself is a native trampoline registered when `process` is created
// (BunProcess.cpp); this builds the printer it forwards to on the first warning.
export function createOnWarning(
  // Not `process`: the platform below is the one that this text was built for.
  processObject,
  redirectPath,
  disabledArr,
  writeWarning,
) {
  // --disable-warning names/codes as a Set: matches Node's SafeSet lookup
  // and avoids an FFI + utf8() encode per emit.
  const disabled = disabledArr && disabledArr.length ? new Set(disabledArr) : null;
  let traceWarningHelperShown = false;

  function writeOut(message) {
    if (redirectPath) {
      // Simplification vs Node's writeToFile (single fd, async): open per-write and
      // fall back to stderr per-warning; open failures retry on the next warning.
      writeWarning(message + "\n", redirectPath);
      return;
    }
    // process.stderr.write, not console.error: under an inspector Session console.* emits
    // Runtime.consoleAPICalled, and a throwing listener there is surfaced via emitWarning,
    // so console.error would re-enter and loop. Read process.stderr per call (like Node) so
    // a reassigned process.stderr is honored and stderr is not materialized when redirected.
    const { stderr } = processObject;
    const onConsoleError = require("internal/shared").builtinChannel("console.error");
    if (onConsoleError.hasSubscribers) {
      const args = [message];
      onConsoleError.publish(args);
      message = require("internal/util/inspect").format.$apply(undefined, args);
    }
    stderr.write(message + "\n");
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
      const argv0 = processObject.argv0 || "node";
      let program = "node";
      // A string goes to the native path.basename(), so a path.basename() that the program replaced is not called.
      if (typeof argv0 === "string") {
        program = (
          process.platform === "win32"
            ? $bindgen("node_path.bind.ts", "basenameWin32")
            : $bindgen("node_path.bind.ts", "basenamePosix")
        )(argv0, ".exe");
      } else {
        // Throws unless the program replaced basename(). In Node process.argv0 is read-only, so this cannot throw there.
        try {
          program = require("node:path").basename(argv0);
        } catch {}
      }
      msg += `\n(Use \`${program} --trace-warnings ...\` to show where the warning was created)`;
    }
    writeOut(msg);
  };
}

export function getEnvAsString(processObject: typeof process, name: string) {
  const value = processObject.env[name];
  return value ? `${value}` : null;
}

export function loadEnvFile(path) {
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

export function createProcessFinalization(process) {
  type FinalizationEvent = "exit" | "beforeExit";
  type FinalizationCallback = (obj: object, event: FinalizationEvent) => void;
  type Entry = { ref: WeakRef<object>; fn: FinalizationCallback };
  // https://github.com/nodejs/node/blob/v26.12.1/lib/internal/process/finalization.js
  let registry: FinalizationRegistry<Entry> | null = null;
  const entries = { exit: new Set<Entry>(), beforeExit: new Set<Entry>() };
  const listeners = { exit: () => runFinalizers("exit"), beforeExit: () => runFinalizers("beforeExit") };
  const events: FinalizationEvent[] = ["exit", "beforeExit"];

  function uninstall(event: FinalizationEvent) {
    if (entries[event].size > 0) return;
    process.removeListener(event, listeners[event]);
    if (entries.exit.size === 0 && entries.beforeExit.size === 0) registry = null;
  }

  function runFinalizers(event: FinalizationEvent) {
    for (const { ref, fn } of entries[event]) {
      const obj = ref.deref();
      if (obj !== undefined) fn(obj, event);
    }
    entries[event].clear();
  }

  function clear(entry: Entry) {
    for (const event of events) {
      if (entries[event].delete(entry)) uninstall(event);
    }
  }

  function registerFinalizer(event: FinalizationEvent, obj: unknown, fn: FinalizationCallback) {
    if (obj === null || $isArray(obj) || (typeof obj !== "object" && typeof obj !== "function")) {
      throw $ERR_INVALID_ARG_TYPE("obj", "object", obj);
    }
    if (entries[event].size === 0) process.on(event, listeners[event]);
    const entry: Entry = { ref: new WeakRef(obj as object), fn };
    registry ||= new FinalizationRegistry(clear);
    registry.register(obj as object, entry);
    entries[event].add(entry);
  }

  return {
    register(obj: unknown, fn: FinalizationCallback) {
      registerFinalizer("exit", obj, fn);
    },
    registerBeforeExit(obj: unknown, fn: FinalizationCallback) {
      registerFinalizer("beforeExit", obj, fn);
    },
    unregister(obj: object) {
      if (!registry) return;
      registry.unregister(obj);
      for (const event of events) {
        for (const entry of entries[event]) {
          const target = entry.ref.deref();
          if (!target || target === obj) entries[event].delete(entry);
        }
        uninstall(event);
      }
    },
  };
}

export function buildAllowedNodeEnvironmentFlags() {
  // https://github.com/nodejs/node/blob/main/lib/internal/process/per_thread.js buildAllowedFlags:
  // a frozen Set whose has() normalizes _→-, missing dashes, and =value suffixes.
  const canonical: string[] = $bindgen("node_options_binding.bind.ts", "allowedEnvironmentFlags")();
  const canonicalSet = new Set(canonical);

  class NodeEnvironmentFlagsSet extends Set {
    add() {
      return this;
    }
    delete() {
      return false;
    }
    clear() {}
    has(key) {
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
    forEach(callback, thisArg) {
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
