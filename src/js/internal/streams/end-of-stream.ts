// Ported from https://github.com/mafintosh/end-of-stream with
// permission from the author, Mathias Buus (@mafintosh).

"use strict";

const { kEmptyObject, once } = require("internal/shared");
const { validateAbortSignal, validateFunction, validateObject, validateBoolean } = require("internal/validators");
const {
  isClosed,
  isReadable,
  isReadableNodeStream,
  isReadableStream,
  isReadableFinished,
  isReadableErrored,
  isWritable,
  isWritableNodeStream,
  isWritableStream,
  isWritableFinished,
  isWritableErrored,
  isNodeStream,
  willEmitClose: _willEmitClose,
  kIsClosedPromise,
} = require("internal/streams/utils");

const SymbolDispose = Symbol.dispose;
const PromisePrototypeThen = $Promise.prototype.$then;

let addAbortListener;
let AsyncResource;
let enabledHooksExist;

function isRequest(stream) {
  return stream.setHeader && typeof stream.abort === "function";
}

const nop = () => {};

function bindAsyncResource(fn, type) {
  AsyncResource ??= require("node:async_hooks").AsyncResource;
  const resource = new AsyncResource(type);
  return function (...args) {
    return resource.runInAsyncScope(fn, this, ...args);
  };
}

// True when an AsyncLocalStorage context is active (node's
// AsyncContextFrame.current()) or createHook() hooks are enabled: eos() then
// binds an AsyncResource so hooks see STREAM_END_OF_STREAM events.
function hasAsyncContext() {
  if ($getInternalField($asyncContext, 0) !== undefined) return true;
  enabledHooksExist ??= require("internal/async_hooks").enabledHooksExist;
  return enabledHooksExist();
}

/**
 * Returns the current stream error tracked by eos(), if any.
 */
function getEosErrored(stream) {
  const errored = isWritableErrored(stream) || isReadableErrored(stream);
  return (typeof errored !== "boolean" && errored) || null;
}

/**
 * Returns the error eos() would report from an immediate close, including
 * premature close detection for unfinished readable or writable sides.
 */
function getEosOnCloseError(stream, readable, readableFinished, writable, writableFinished) {
  const errored = getEosErrored(stream);
  if (errored) {
    return errored;
  }

  if (readable && !readableFinished && isReadableNodeStream(stream, true)) {
    if (!isReadableFinished(stream, false)) {
      return $ERR_STREAM_PREMATURE_CLOSE();
    }
  }
  if (writable && !writableFinished) {
    if (!isWritableFinished(stream, false)) {
      return $ERR_STREAM_PREMATURE_CLOSE();
    }
  }

  return null;
}

// The stream's thread can still be about to emit the error when the callback removes the listeners.
const keepingErrorHandled = USES_THREADS
  ? (stream, callback) =>
      function (this: unknown, ...args: [error?: Error | null]) {
        const state = stream._writableState ?? stream._readableState;
        const mayBeToCome = state && (state.closed ? !state.closeEmitted : !state.errorEmitted);
        if (
          mayBeToCome &&
          args[0] &&
          args[0] === getEosErrored(stream) &&
          require("internal/threads").refusesThisThread(stream)
        )
          stream.once("error", () => {});
        callback.$apply(this, args);
      }
  : (undefined as never);

// Internal only: if eos() can settle immediately, invoke the callback before
// returning cleanup. Callers must tolerate cleanup yet to be assigned.
const kEosNodeSynchronousCallback = Symbol("kEosNodeSynchronousCallback");

function eos(stream, options, callback?) {
  if (arguments.length === 2) {
    callback = options;
    options = kEmptyObject;
  } else if (options == null) {
    options = kEmptyObject;
  } else {
    validateObject(options, "options");
  }
  validateFunction(callback, "callback");
  validateAbortSignal(options.signal, "options.signal");

  if (isReadableStream(stream) || isWritableStream(stream)) {
    return eosWeb(stream, options, callback);
  }

  if (!isNodeStream(stream)) {
    throw $ERR_INVALID_ARG_TYPE("stream", ["ReadableStream", "WritableStream", "Stream"], stream);
  }

  const readable = options.readable ?? isReadableNodeStream(stream);
  const writable = options.writable ?? isWritableNodeStream(stream);

  const isOfAnotherThread = USES_THREADS && require("internal/threads").refusesThisThread(stream);
  // Until an HTTP response has closed, only its own thread can tell whether it has finished.
  const hidesFinish = USES_THREADS && isOfAnotherThread && typeof stream._sent100 === "boolean" && !isClosed(stream);

  // TODO (ronag): Improve soft detection to include core modules and
  // common ecosystem modules that do properly emit 'close' but fail
  // this generic check.
  let willEmitClose =
    _willEmitClose(stream) && isReadableNodeStream(stream) === readable && isWritableNodeStream(stream) === writable;
  let writableFinished = USES_THREADS && hidesFinish ? false : isWritableFinished(stream, false);
  let readableFinished = isReadableFinished(stream, false);

  const wState = stream._writableState;
  const rState = stream._readableState;

  /**
   * undefined: to be determined
   * null: no error
   * Error: an error occurred
   */
  let immediateResult;
  if (isClosed(stream)) {
    immediateResult = getEosOnCloseError(stream, readable, readableFinished, writable, writableFinished);
  } else if (wState?.errorEmitted || rState?.errorEmitted) {
    if (!willEmitClose) {
      immediateResult = getEosErrored(stream);
    }
  } else if (
    !readable &&
    (!willEmitClose || isReadable(stream)) &&
    (writableFinished || isWritable(stream) === false) &&
    (wState == null || wState.pendingcb === undefined || wState.pendingcb === 0)
  ) {
    immediateResult = getEosErrored(stream);
  } else if (
    !writable &&
    (!willEmitClose || isWritable(stream)) &&
    (readableFinished || isReadable(stream) === false)
  ) {
    immediateResult = getEosErrored(stream);
  } else if (rState && stream.req && stream.aborted) {
    immediateResult = getEosErrored(stream);
  }

  if (USES_THREADS && isOfAnotherThread) {
    // That thread can be inside destroy(), before a _final() that fails, or handing out the last chunk.
    if (immediateResult === null) {
      if (stream.destroyed || wState?.destroyed || rState?.destroyed) {
        immediateResult = hidesFinish
          ? undefined
          : getEosOnCloseError(stream, readable, readableFinished, writable, writableFinished);
      } else if (writable && wState?.ending && !wState.finished && stream._final) {
        immediateResult = undefined;
      } else if (readable && rState?.ended && !rState.endEmitted && (rState.flowing || rState.readableListening)) {
        immediateResult = undefined;
      }
    }
    if (options.error !== false) callback = keepingErrorHandled(stream, callback);
  }

  let cleanup = () => {
    callback = nop;
  };
  if (immediateResult !== undefined) {
    if (options.error !== false) {
      stream.on("error", nop);
      cleanup = () => {
        callback = nop;
        stream.removeListener("error", nop);
      };
    }
  } else {
    const signal = options.signal;
    if (signal?.aborted) {
      immediateResult = $makeAbortError(undefined, { cause: signal.reason });
    }
  }
  // null means "finished without error": invoke with no error argument at all,
  // not an explicit null/undefined.
  const invokeImmediate = () => {
    if (immediateResult === null) {
      callback.$call(stream);
    } else {
      callback.$call(stream, immediateResult);
    }
  };

  if (immediateResult !== undefined && options[kEosNodeSynchronousCallback]) {
    invokeImmediate();
    return cleanup;
  }

  if (hasAsyncContext()) {
    callback = bindAsyncResource(callback, "STREAM_END_OF_STREAM");
  }

  if (immediateResult !== undefined) {
    process.nextTick(invokeImmediate);
    return cleanup;
  }

  // The callback may use `cleanup`, which the caller does not have yet.
  const held = USES_THREADS && isOfAnotherThread ? require("internal/threads").holdBack(callback) : undefined;
  if (USES_THREADS && held) callback = held.callback;

  callback = once(callback);

  const onlegacyfinish = () => {
    if (!stream.writable) {
      onfinish();
    }
  };

  const onfinish = () => {
    writableFinished = true;
    // Stream should not be destroyed here. If it is that
    // means that user space is doing something differently and
    // we cannot trust willEmitClose.
    if (stream.destroyed) {
      willEmitClose = false;
    }

    if (willEmitClose && (!stream.readable || readable)) {
      return;
    }

    if (!readable || readableFinished) {
      callback.$call(stream);
    }
  };

  const onend = () => {
    readableFinished = true;
    // Stream should not be destroyed here. If it is that
    // means that user space is doing something differently and
    // we cannot trust willEmitClose.
    if (stream.destroyed) {
      willEmitClose = false;
    }

    if (willEmitClose && (!stream.writable || writable)) {
      return;
    }

    if (!writable || writableFinished) {
      callback.$call(stream);
    }
  };

  const onerror = err => {
    callback.$call(stream, err);
  };

  const onclose = () => {
    const error = getEosOnCloseError(stream, readable, readableFinished, writable, writableFinished);
    if (error === null) {
      callback.$call(stream);
    } else {
      callback.$call(stream, error);
    }
  };

  const onrequest = () => {
    stream.req.on("finish", onfinish);
  };

  if (isRequest(stream)) {
    stream.on("complete", onfinish);
    if (!willEmitClose) {
      stream.on("abort", onclose);
    }
    if (stream.req) {
      onrequest();
    } else {
      stream.on("request", onrequest);
    }
  } else if (writable && !wState) {
    // legacy streams
    stream.on("end", onlegacyfinish);
    stream.on("close", onlegacyfinish);
  }

  // Not all streams will emit 'close' after 'aborted'.
  if (!willEmitClose && typeof stream.aborted === "boolean") {
    stream.on("aborted", onclose);
  }

  stream.on("end", onend);
  stream.on("finish", onfinish);
  if (options.error !== false) {
    stream.on("error", onerror);
  }
  stream.on("close", onclose);

  cleanup = () => {
    callback = nop;
    stream.removeListener("aborted", onclose);
    stream.removeListener("complete", onfinish);
    stream.removeListener("abort", onclose);
    stream.removeListener("request", onrequest);
    const streamReq = stream.req;
    if (streamReq) streamReq.removeListener("finish", onfinish);
    stream.removeListener("end", onlegacyfinish);
    stream.removeListener("close", onlegacyfinish);
    stream.removeListener("finish", onfinish);
    stream.removeListener("end", onend);
    stream.removeListener("error", onerror);
    stream.removeListener("close", onclose);
  };

  const signal = options.signal;
  if (signal) {
    const abort = () => {
      // Keep it because cleanup removes it.
      const endCallback = callback;
      cleanup();
      endCallback.$call(stream, $makeAbortError(undefined, { cause: signal.reason }));
    };
    addAbortListener ??= require("internal/abort_listener").addAbortListener;
    const disposable = addAbortListener(signal, abort);
    const originalCallback = callback;
    callback = once((...args) => {
      disposable[SymbolDispose]();
      originalCallback.$apply(stream, args);
    });
  }

  // The stream's thread can have emitted an event between the first look at its state and the listeners.
  if (USES_THREADS && held) {
    const { pauseOtherThreads } = require("internal/threads");
    pauseOtherThreads();
    if (!willEmitClose && readable && writable) {
      if (rState?.endEmitted) readableFinished = true;
      if (wState?.finished) writableFinished = true;
      pauseOtherThreads();
    }
    // `closed` of an HTTP/2 stream is the state of the protocol.
    if (wState || rState ? wState?.closed || rState?.closed : isClosed(stream)) {
      process.nextTick(onclose);
    } else if (!willEmitClose) {
      const hasFinished = !hidesFinish && isWritableFinished(stream, true);
      if (wState?.errorEmitted || rState?.errorEmitted) {
        if (options.error !== false) process.nextTick(onerror, getEosErrored(stream));
      } else if ((readable || writable) && (!readable || rState?.endEmitted) && (!writable || hasFinished)) {
        process.nextTick(() => callback.$call(stream));
      }
    }
    const cancel = () => {
      held.cancel();
      cleanup();
    };
    // No later: the caller may tell that thread to go on, and then block.
    held.release();
    return cancel;
  }

  return cleanup;
}

function eosWeb(stream, options, callback) {
  if (hasAsyncContext()) {
    callback = once(bindAsyncResource(callback, "STREAM_END_OF_STREAM"));
  } else {
    callback = once(callback);
  }

  let isAborted = false;
  let abort = nop;
  const signal = options.signal;
  if (signal) {
    abort = () => {
      isAborted = true;
      callback.$call(stream, $makeAbortError(undefined, { cause: signal.reason }));
    };
    if (signal.aborted) {
      process.nextTick(abort);
    } else {
      addAbortListener ??= require("internal/abort_listener").addAbortListener;
      const disposable = addAbortListener(signal, abort);
      const originalCallback = callback;
      callback = once((...args) => {
        disposable[SymbolDispose]();
        originalCallback.$apply(stream, args);
      });
    }
  }
  const resolverFn = (...args) => {
    if (!isAborted) {
      process.nextTick(() => callback.$apply(stream, args));
    }
  };
  // Bun's web streams carry the closed promise natively rather than on Node's symbol, which a
  // userland or polyfilled stream may still define.
  const closedPromise = stream[kIsClosedPromise]?.promise ?? $webStreamClosedPromise(stream);
  PromisePrototypeThen.$call(closedPromise, resolverFn, resolverFn);
  return nop;
}

function finished(stream, opts?) {
  let autoCleanup = false;
  if (opts === null) {
    opts = kEmptyObject;
  }
  if (opts?.cleanup) {
    validateBoolean(opts.cleanup, "cleanup");
    autoCleanup = opts.cleanup;
  }
  return new Promise<void>((resolve, reject) => {
    if (USES_THREADS && autoCleanup) {
      // Another thread can call back before eos() has returned.
      const { synchronize } = require("internal/threads");
      let isDone = false;
      let removeListeners = nop;
      removeListeners = eos(stream, opts, err => {
        isDone = true;
        synchronize(stream);
        removeListeners();
        if (err) reject(err);
        else resolve();
      });
      synchronize(stream);
      if (isDone) removeListeners();
      return;
    }
    const cleanup = eos(stream, opts, err => {
      if (autoCleanup) {
        cleanup();
      }
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

eos.finished = finished;
eos.kEosNodeSynchronousCallback = kEosNodeSynchronousCallback;
export default eos;
