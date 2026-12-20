// NativeReadable is an implementation of ReadableStream which contains
// a pointer to a native handle. This is used, for example, to make
// child_process' stderr/out streams go through less hoops.
//
// Normally, Readable.fromWeb will wrap the ReadableStream in JavaScript. In
// Bun, `fromWeb` is able to check if the stream is backed by a native handle,
// to which it will take this path.
const Readable = require("internal/streams/readable");
const transferToNativeReadable: (stream: ReadableStream) => NativePtr | undefined = $newCppFunction(
  "streams/BunStreamConsumers.cpp",
  "jsFunctionTransferToNativeReadableStream",
  1,
);
const { addAbortSignal } = require("internal/streams/add-abort-signal");
const { errorOrDestroy } = require("internal/streams/destroy");
const { reportUncaughtException } = require("internal/shared");

const kRefCount = Symbol("refCount");
const kCloseState = Symbol("closeState");
const kConstructed = Symbol("constructed");
const kStartChunk = Symbol("startChunk");
const kDefersFirstRead = Symbol("defersFirstRead");
const kHighWaterMark = Symbol("highWaterMark");
const kPendingRead = Symbol("pendingRead");
const kHasResized = Symbol("hasResized");
const kRemainingChunk = Symbol("remainingChunk");
const kFirstChunkSize = Symbol("firstChunkSize");
const kOnListenerThrow = Symbol("onListenerThrow");
const kAfterPush = Symbol("afterPush");

const MIN_BUFFER_SIZE = 512;
let dynamicallyAdjustChunkSize = (_?) => (
  (_ = process.env.BUN_DISABLE_DYNAMIC_CHUNK_SIZE !== "1"),
  (dynamicallyAdjustChunkSize = () => _)
);

interface NativeReadable extends $Node.Readable {
  $bunNativePtr: NativePtr | undefined;
  ref: typeof ref;
  unref: typeof unref;
  [kRefCount]: number;
  [kCloseState]: [boolean];
  [kConstructed]: boolean;
  /** What the source already had when it was started, until that is pushed. */
  [kStartChunk]: ArrayBufferView | undefined;
  [kDefersFirstRead]?: true;
  [kPendingRead]: boolean;
  [kHighWaterMark]: number;
  [kHasResized]: boolean;
  [kRemainingChunk]: Buffer | undefined;
  [kFirstChunkSize]: number;
  /** Takes what a listener throws at a chunk that was waited for. Without it that is a rejection, as in Node's fromWeb(). */
  [kOnListenerThrow]?: (error: unknown) => void;
  [kAfterPush]?: () => void;
  debugId: number;
}

interface NativePtr {
  onClose: () => void;
  onDrain: (chunk: any) => void;
  start: (highWaterMark: number) => number;
  drain: () => any;
  pull: (view: any, closer: any) => any;
  updateRef: (ref: boolean) => void;
  cancel: (error: any) => void;
  setFlowing?: (flowing: boolean) => void;
}

let debugId = 0;

/** `firstChunkSize` is for a pipe, whose reader returns a chunk that does not fit in an array of its own. */
function constructNativeReadable(
  readableStream: ReadableStream,
  options: $Node.ReadableOptions,
  firstChunkSize = 0,
): NativeReadable {
  $assert(typeof readableStream === "object" && readableStream instanceof ReadableStream, "Invalid readable stream");
  // A closed stream with nothing left to read has no native handle, so read() ends it immediately.
  return fromNativeHandle(transferToNativeReadable(readableStream), options, undefined, firstChunkSize);
}

// Readable.fromWeb(): returns undefined for a stream that something has started, whose queue only a reader can empty.
function tryConstructNativeReadable(readableStream: ReadableStream, options, signal): NativeReadable | undefined {
  const bunNativePtr = transferToNativeReadable(readableStream);
  if (bunNativePtr === undefined) return undefined;
  try {
    const stream = fromNativeHandle(bunNativePtr, options, signal);
    stream[kDefersFirstRead] = true;
    return stream;
  } catch (error) {
    bunNativePtr.cancel(error);
    throw error;
  }
}

// The caller took the handle first, because a getter in `options` could start the stream.
function fromNativeHandle(bunNativePtr: NativePtr | undefined, options, signal, firstChunkSize = 0): NativeReadable {
  const stream = new Readable(options) as NativeReadable;
  stream._read = read;
  stream._destroy = destroy;

  if (!!$debug) {
    stream.debugId = ++debugId;
  }

  // Define the own property directly: an ordinary put would walk the prototype
  // chain, which user code can graft onto ReadableStream.prototype's accessors.
  $putByIdDirectPrivate(stream, "bunNativePtr", bunNativePtr);
  stream[kRefCount] = 0;
  stream[kConstructed] = false;
  stream[kStartChunk] = undefined;
  stream[kPendingRead] = false;
  stream[kHasResized] = !dynamicallyAdjustChunkSize();
  stream[kCloseState] = [false];
  stream[kFirstChunkSize] = firstChunkSize;

  const highWaterMark = options.highWaterMark;
  stream[kHighWaterMark] = typeof highWaterMark === "number" ? highWaterMark : 256 * 1024;

  stream.ref = ref;
  stream.unref = unref;

  // Not through `options`: an aborted signal destroys the stream at once, and only `destroy` above cancels the handle.
  if (signal) addAbortSignal(signal, stream);

  $debug(`[${stream.debugId}] constructed!`);

  return stream;
}

// maxToRead can be the highWaterMark (by default) or the remaining amount of the stream to read
// This is so the consumer of the stream can terminate the stream early if they know
// how many bytes they want to read (ie. when reading only part of a file)
// ObjectDefinePrivateProperty(NativeReadable.prototype, "_getRemainingChunk", );
function getRemainingChunk(stream: NativeReadable, maxToRead?: number) {
  maxToRead ??= stream[kHighWaterMark] as number;
  var chunk = stream[kRemainingChunk];
  if ((chunk?.byteLength ?? 0) < MIN_BUFFER_SIZE) {
    var size = stream[kFirstChunkSize] || (maxToRead > MIN_BUFFER_SIZE ? maxToRead : MIN_BUFFER_SIZE);
    stream[kFirstChunkSize] = 0;
    stream[kRemainingChunk] = chunk = Buffer.alloc(size);
  }
  $debug(`[${stream.debugId}] getRemainingChunk, ${chunk?.byteLength} bytes`);
  return chunk;
}

function read(this: NativeReadable, maxToRead: number) {
  $debug(`[${this.debugId}] read${this[kPendingRead] ? ", is already pending" : ""}`);
  var ptr = this.$bunNativePtr;
  // Readable called `_read`, so it wants data: make sure the native reader is
  // not paused from a previous `push()===false` (readStart, like net.Socket).
  // Runs even when a pull promise is outstanding so that promise can resolve.
  if (ptr) ptr.setFlowing?.(true);
  if (this[kPendingRead]) {
    return;
  }
  if (!ptr) {
    $debug(`[${this.debugId}] read, no ptr`);
    this.push(null);
    return;
  }
  if (!this[kConstructed]) {
    const result: any = ptr.start(this[kHighWaterMark]);
    $debug(`[${this.debugId}] start, initial hwm:`, result);
    if (typeof result === "number" && result > 1) {
      this[kHasResized] = true;
      this[kHighWaterMark] = Math.min(this[kHighWaterMark], result);
    }
    // start() returns bytes only when they are all there is.
    this[kStartChunk] = $isTypedArrayView(result) ? result : ptr.drain();
    this[kConstructed] = true;
    if (this[kDefersFirstRead]) {
      // Node's fromWeb() waits for reader.read(), so a reader added right after this one gets the first chunk too.
      Promise.$resolve().$then(() => repeatFirstRead(this));
      return;
    }
  }
  const startChunk = this[kStartChunk];
  if (startChunk) {
    $debug(`[${this.debugId}] start chunk: ${startChunk.byteLength}`);
    this[kStartChunk] = undefined;
    if (startChunk.byteLength > 0) pushAndCheck(this, startChunk);
  }
  const chunk = getRemainingChunk(this, maxToRead);
  var result = ptr.pull(chunk, this[kCloseState]);
  $assert(result !== undefined);
  $debug(
    `[${this.debugId}] pull ${chunk?.byteLength} bytes, result: ${$isPromise(result) ? "<pending>" : $isTypedArrayView(result) ? `<${result.byteLength} bytes>` : result}, closeState: ${this[kCloseState][0]}`,
  );
  if ($isPromise(result)) {
    this[kPendingRead] = true;
    return result.then(
      result => {
        $debug(
          `[${this.debugId}] pull, resolved: ${$isTypedArrayView(result) ? `<${result.byteLength} bytes>` : result}, closeState: ${this[kCloseState][0]}`,
        );
        this[kPendingRead] = false;
        try {
          handleResult(this, result, chunk, this[kCloseState][0]);
        } catch (error) {
          if (!this[kOnListenerThrow]) throw error;
          this[kOnListenerThrow](error);
        }
      },
      reason => {
        errorOrDestroy(this, reason);
      },
    );
  } else {
    handleResult(this, result, chunk, this[kCloseState][0]);
  }
}

function repeatFirstRead(stream: NativeReadable) {
  const state = stream._readableState;
  state.reading = false;
  stream.read(0);
  // Readers can be added until the tick of resume(), which flows by itself. Once it has run, it found nothing to flow.
  if (!state.resumeScheduled) flow(stream);
}

function flow(stream: NativeReadable) {
  try {
    while (stream.readableFlowing && stream.read() !== null);
  } catch (error) {
    reportUncaughtException(error);
    process.nextTick(flow, stream);
  }
}

function handleResult(stream: NativeReadable, result: any, chunk: Buffer | undefined, isClosed: boolean) {
  if (typeof result === "number") {
    $debug(`[${stream.debugId}] handleResult(${result})`);
    if (result >= stream[kHighWaterMark] && !stream[kHasResized] && !isClosed) {
      adjustHighWaterMark(stream);
    }
    handleNumberResult(stream, result, chunk, isClosed);
  } else if (typeof result === "boolean") {
    $debug(`[${stream.debugId}] handleResult(${result})`, chunk, isClosed);
    process.nextTick(pushEof, stream);
  } else if ($isTypedArrayView(result)) {
    if (result.byteLength >= stream[kHighWaterMark] && !stream[kHasResized] && !isClosed) {
      adjustHighWaterMark(stream);
    }
    handleArrayBufferViewResult(stream, result, isClosed);
  } else {
    $assert(false, "Invalid result from pull");
  }
}

// EOF is pushed a tick after the last chunk. After a destroy() in between, Node emits 'close' without 'end'.
function pushEof(stream: NativeReadable) {
  if (!stream.destroyed) stream.push(null);
}

// `push()` returning false means the Readable's buffer is at/above hwm (or
// the consumer paused); stop the native reader so kernel backpressure reaches
// the writer (readStop, like net.Socket). The next `_read()` re-enables it.
function pushAndCheck(stream: NativeReadable, chunk: Buffer | ArrayBufferView) {
  if (!stream.push(chunk)) {
    const ptr = stream.$bunNativePtr;
    if (ptr) ptr.setFlowing?.(false);
  }
  stream[kAfterPush]?.();
}

function handleNumberResult(stream: NativeReadable, result: number, chunk: Buffer | undefined, isClosed: boolean) {
  if (result > 0) {
    const slice = chunk!.subarray(0, result);
    // Before the push: a 'data' listener that calls read() pulls into it.
    stream[kRemainingChunk] = slice.byteLength < chunk!.byteLength ? chunk!.subarray(result) : undefined;
    if (slice.byteLength > 0) {
      pushAndCheck(stream, slice);
    }
  }

  if (isClosed) {
    process.nextTick(pushEof, stream);
  }
}

function handleArrayBufferViewResult(stream: NativeReadable, result: ArrayBufferView, isClosed: boolean) {
  if (result.byteLength > 0) {
    pushAndCheck(stream, result);
  }

  if (isClosed) {
    process.nextTick(pushEof, stream);
  }
}

function adjustHighWaterMark(stream: NativeReadable) {
  stream[kHighWaterMark] = $min(stream[kHighWaterMark] * 2, 1024 * 1024 * 2);
  stream[kHasResized] = true;
}

function destroy(this: NativeReadable, error: any, cb: () => void) {
  const ptr = this.$bunNativePtr;
  if (ptr) {
    ptr.cancel(error);
  }
  dropReadAhead(this);
  if (cb) {
    // `_destroy` reports its error through the callback.
    process.nextTick(cb, error);
  }
}

// `_read()` pushes synchronously, so flow() stays one chunk ahead of the 'data' listener. Node's async sources do not.
function dropReadAhead(stream: NativeReadable) {
  const state = stream._readableState;
  // Paused: Node has this buffered too, and a later read() returns it.
  if (!state.flowing) return;
  // Ended: the buffer is all that is left, and 'end' must not follow dropped data.
  if (state.ended) return;
  // Inside `_read()` the source failed: the bytes it read before the error are still delivered.
  if (state.sync) return;
  state.buffer.length = 0;
  state.bufferIndex = 0;
  state.length = 0;
}

function ref(this: NativeReadable) {
  const ptr = this.$bunNativePtr;
  if (ptr === undefined) return;
  if (this[kRefCount]++ === 0) {
    ptr.updateRef(true);
  }
}

function unref(this: NativeReadable) {
  const ptr = this.$bunNativePtr;
  if (ptr === undefined) return;
  if (this[kRefCount]-- === 1) {
    ptr.updateRef(false);
  }
}

export default { constructNativeReadable, tryConstructNativeReadable, kOnListenerThrow, kAfterPush };
