// process.stdout and process.stderr where any thread may write to them. A FileSink belongs to one event loop.

type Write = (data: unknown) => number | Promise<number>;
const writeOutput: Write = $newCppFunction("BunProcess.cpp", "Process_functionWriteToStandardOutputWithoutSink", 1);
const writeError: Write = $newCppFunction("BunProcess.cpp", "Process_functionWriteToStandardErrorWithoutSink", 1);

const kAdded = Symbol("kAdded");

/** What to add in place of `listener`, so that it runs on this thread whichever one has written. */
function keptListener(stream: any, type: unknown, listener: any) {
  if (typeof listener !== "function" || listener[kAdded] !== undefined) return listener;
  const isError = type === "error";
  if (!isError && type !== "drain" && type !== "finish" && type !== "close" && type !== "resize") return listener;
  const threads = require("internal/threads");
  const runsOnAnyThread = isError && threads.hearsErrorOnAnyThread(listener);

  let isQueued = false;
  function deliver(args: unknown[]) {
    isQueued = false;
    // emit() has counted the error as handled, so it goes even to a listener that has been removed since.
    if (isError || stream.listenerCount(type, kept) !== 0) listener.$apply(stream, args);
  }
  function kept(...args: unknown[]) {
    if (runsOnAnyThread || !threads.isOfAnotherThread(kept)) return listener.$apply(stream, args);
    // A blocked thread would collect a task for each write.
    if (isQueued) return;
    isQueued = true;
    threads.callOnThreadOf(kept, () => process.nextTick(deliver, args));
  }
  kept.listener = listener.listener ?? listener;
  kept[kAdded] = listener;
  threads.markAsOfThisThread(kept);
  return kept;
}

function listenerToRemove(stream: any, type: unknown, listener: any) {
  const all: any[] = stream.rawListeners(type);
  let found: unknown;
  for (let i = 0; i < all.length; i++) {
    const kept = all[i];
    const added = kept[kAdded];
    if (added === undefined || (added !== listener && kept.listener !== listener)) continue;
    // Other threads can have added the same function.
    if (found === undefined || !require("internal/threads").isOfAnotherThread(kept)) found = kept;
  }
  return found ?? listener;
}

const ObjectDefineProperties = Object.defineProperties;
const sharedStreams = new WeakSet<object>();
const { add: WeakSetPrototypeAdd, has: WeakSetPrototypeHas } = WeakSet.prototype;

function isShared(stream: object): boolean {
  return WeakSetPrototypeHas.$call(sharedStreams, stream);
}

function keepListenersOnTheirThreads(stream: object): void {
  WeakSetPrototypeAdd.$call(sharedStreams, stream);
  const prototype = Object.getPrototypeOf(stream);
  const method = (inherited: () => Function, replace: typeof keptListener) => ({
    __proto__: null,
    value(type: unknown, listener: unknown) {
      return inherited().$call(this, type, replace(this, type, listener));
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });
  ObjectDefineProperties(stream, {
    on: method(() => prototype.on, keptListener),
    addListener: method(() => prototype.addListener, keptListener),
    prependListener: method(() => prototype.prependListener, keptListener),
    off: method(() => prototype.off, listenerToRemove),
    removeListener: method(() => prototype.removeListener, listenerToRemove),
  });
}

/** What internal/fs/streams asks of a FileSink. No other write lands inside one. */
function createSink(fd: number): any {
  const write = (data: unknown) => (fd === 1 ? writeOutput(data) : writeError(data));
  const flush = () => write("");
  return { write, flush, end: flush, _getFd: () => fd };
}

/** console.write() of one argument. Queued writes may have one promise between them, which counts the bytes of the first. */
function writeForConsole(data: any): number | Promise<number> {
  const written = writeOutput(data);
  if (typeof written === "number") return written;
  const length = Buffer.byteLength(data);
  return written.$then(() => length);
}

/** console.write() of several arguments adds up their bytes, also those that are queued. */
function createSinkOfConsole(): any {
  function write(data: any) {
    const written = writeOutput(data);
    if (typeof written === "number") return written;
    // It has failed at once, so no other write has this promise.
    if ($peekPromiseStatus(written) === 2) {
      $pokePromiseAsHandled(written);
      throw $peekPromiseSettledValue(written);
    }
    return Buffer.byteLength(data);
  }
  return { write, flush() {} };
}

/** Not with process.emitWarning(): no tick runs during an exit, and a listener may use the same stream. */
function warnOnce(message: string, advice = ""): void {
  // --no-warnings leaves out the default listener.
  if (process.listenerCount("warning") === 0 || require("internal/threads").hasWarned(message)) return;
  const written = writeError(`Warning: ${message}${advice}\n`);
  if (typeof written !== "number") written.$then(undefined, () => {});
}

const StringPrototypeIndexOf = String.prototype.indexOf;
const StringPrototypeSlice = String.prototype.slice;

function warnOfDroppedMessage({ message = "" }: Error): void {
  const endOfFirstSentence = StringPrototypeIndexOf.$call(message, ". ");
  const advice = endOfFirstSentence === -1 ? "" : StringPrototypeSlice.$call(message, endOfFirstSentence);
  warnOnce("A Console dropped a message because its stream belongs to another thread", advice);
}

/** For each stream: the Consoles whose error may be on its way, and whether one has come since the last of them failed. */
const ignoredErrors = new WeakMap<object, { expecting: number; hasCome: boolean }>();
const WeakMapPrototypeGetOrInsert = WeakMap.prototype.getOrInsert;

function updateIgnoring(stream: any, change: number, hasCome?: boolean): void {
  const { add, remove } = require("internal/shared_events");
  const { lock, unlock } = require("internal/threads");
  const state = WeakMapPrototypeGetOrInsert.$call(ignoredErrors, stream, { expecting: 0, hasCome: false });
  lock(stream);
  try {
    state.expecting += change;
    state.hasCome = hasCome ?? state.hasCome;
    if (state.expecting === 0 && state.hasCome) remove(stream, "error", ignoredByConsole, () => true);
    else if (change > 0 && !isIgnoring(stream._events.error)) add(stream, "error", ignoredByConsole, false, true);
  } finally {
    unlock(stream);
  }
}

function isIgnoring(listeners: Function | Function[] | undefined): boolean {
  if (typeof listeners !== "object") return listeners === ignoredByConsole;
  for (let i = 0; i < listeners.length; i++) if (listeners[i] === ignoredByConsole) return true;
  return false;
}

function ignoredByConsole(this: object) {
  updateIgnoring(this, 0, true);
}

/** For a Console whose write has failed. Another thread could use up a once() listener. */
function ignoreNextError(stream: $Node.Writable, listenerDuringWrites: Function): void {
  // That of pipe() throws the error if there is no other.
  const listeners = stream.listeners("error");
  for (let i = 0; i < listeners.length; i++) {
    if (listeners[i] !== ignoredByConsole && listeners[i] !== listenerDuringWrites) return;
  }
  updateIgnoring(stream, 1, false);
  // destroy() emits the error in a tick that it has yet to queue.
  process.nextTick(() => process.nextTick(updateIgnoring, stream, -1));
}

/** What becomes `console[Symbol.asyncIterator]`. */
function keepLinesToReader<T extends AsyncGenerator>(stdin: ReadableStream, lines: () => T): () => T {
  const { refuseOtherThreads, keepGenerator } = require("internal/threads");
  const what = "The reader of stdin";
  const instead = "Read the lines there, and pass them to other threads";
  refuseOtherThreads(stdin, what, instead);
  return function ConsoleAsyncIterator() {
    refuseOtherThreads(stdin, what, instead);
    return keepGenerator(lines(), what, instead);
  };
}

/**
 * The stream of a node:worker_threads Worker writes to a MessagePort, so its threads hand it their chunks.
 * During an exit the Worker may never get to them. Then a thread reads what is unsent and sends it ahead.
 */
function createStreamOfWorker(
  port: MessagePort,
  isStderr: boolean,
  makePortWritable: (port: any) => $Node.Writable,
  kFlushSync: symbol,
): $Node.Writable {
  const { takeOwnership, isOfAnotherThread, callOnThreadOf, lock, unlock } = require("internal/threads");
  const send = $newCppFunction("InternalThreads.cpp", "jsSendOutputOfWorker", 2);
  $newCppFunction("InternalThreads.cpp", "jsShareOutputOfWorker", 2)(isStderr, port);
  const BufferFrom: Function = Buffer.from;
  const ArrayBufferIsView = ArrayBuffer.isView;
  const getLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), "length")!.get!;
  const lengthOf = (chunk: any): number => ($isTypedArrayView(chunk) ? getLength.$call(chunk) : chunk.length);
  const SafeSet = Set;
  const SafeMap = Map;
  const kIsPosted = Symbol("kIsPosted");

  // A thread's chunk goes from `pending` through `flushing` to the stream, which posts it or buffers it.
  let pending: Uint8Array[] = [];
  let flushing: Uint8Array[] = [];
  let sentOfFlushing = 0;
  let sentOfBuffer = 0;
  let sentOutsideBuffer: Set<Uint8Array> | undefined;
  // The stream posts its whole buffer at once. It takes a single entry out before that, and drops the array after.
  let firstEntry: unknown;

  function postMessage(chunks: Uint8Array[] | null) {
    lock(stream);
    try {
      if (chunks === null) return send(isStderr, null);
      state.buffered[kIsPosted] = true;
      firstEntry = undefined;
      if (sentOfFlushing < flushing.length && flushing[sentOfFlushing] === chunks[0]) sentOfFlushing++;
      if (sentOutsideBuffer === undefined) return send(isStderr, chunks);
      const rest: Uint8Array[] = [];
      for (let i = sentOfBuffer; i < chunks.length; i++) {
        if (!sentOutsideBuffer.$has(chunks[i])) $arrayPush(rest, chunks[i]);
      }
      sentOfBuffer = 0;
      // The parent does not acknowledge an empty array.
      send(isStderr, rest.length !== 0 ? rest : [BufferFrom("")]);
    } finally {
      unlock(stream);
    }
  }

  // A hook of the program may be there to filter the output, and is not for another thread to call.
  function maySendAhead(): boolean {
    try {
      return stream._write === _write && stream._writev === _writev && !state.destroyed;
    } catch {
      // Thread.restrict()
      return false;
    }
  }

  // A message has a size limit.
  function sendInParts(chunks: Uint8Array[]) {
    const maxSizeOfPart = 1 << 24;
    for (let i = 0; i < chunks.length;) {
      const part: Uint8Array[] = [];
      // A view would take its whole ArrayBuffer into each part.
      const copies = new SafeMap<Uint8Array, Uint8Array>();
      for (let size = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        let copy = copies.$get(chunk);
        if (copy === undefined) {
          size += lengthOf(chunk);
          if (size > maxSizeOfPart && part.length !== 0) break;
          copies.$set(chunk, (copy = BufferFrom(chunk)));
        }
        $arrayPush(part, copy);
      }
      send(isStderr, part);
    }
  }

  function sendAhead() {
    if (!maySendAhead()) return;
    const hasEnded = state.ending;
    const chunks: Uint8Array[] = [];
    const inBuffer = new SafeSet<unknown>();
    lock(stream);
    try {
      const sent = (sentOutsideBuffer ??= new SafeSet<Uint8Array>());
      const buffer = state.buffered ?? [];
      for (const count = buffer[kIsPosted] ? 0 : buffer.length; sentOfBuffer < count; sentOfBuffer++) {
        const entry = buffer[sentOfBuffer] ?? firstEntry;
        if (entry === undefined) break;
        const { chunk, encoding } = entry;
        if (sentOfFlushing < flushing.length) inBuffer.$add(chunk);
        if (lengthOf(chunk) === 0 || sent.$has(chunk)) continue;
        $arrayPush(chunks, typeof chunk === "string" ? BufferFrom(chunk, encoding) : chunk);
      }
      if (!hasEnded) {
        for (; sentOfFlushing < flushing.length; sentOfFlushing++) {
          const chunk = flushing[sentOfFlushing];
          if (inBuffer.$has(chunk)) continue;
          sent.$add(chunk);
          $arrayPush(chunks, chunk);
        }
        for (let i = 0; i < pending.length; i++) $arrayPush(chunks, pending[i]);
        pending = [];
      }
      sendInParts(chunks);
    } finally {
      unlock(stream);
    }
  }

  function onAck() {
    firstEntry = state.buffered[0];
    completeWrite();
  }

  const stream = makePortWritable({
    postMessage,
    ref: () => port.ref(),
    unref: () => port.unref(),
    addEventListener: () => port.addEventListener("message", onAck),
    removeEventListener: () => port.removeEventListener("message", onAck),
  });
  takeOwnership(stream);
  require("internal/threads").markAsStandardOutput(stream);
  keepListenersOnTheirThreads(stream);
  const prototype = Object.getPrototypeOf(stream);
  const { write, _write, _writev, _writableState: state, [kFlushSync]: completeWrite } = stream as any;

  function flush() {
    const none: Uint8Array[] = [];
    lock(stream);
    const chunks = (flushing = pending);
    sentOfFlushing = 0;
    pending = none;
    unlock(stream);
    try {
      for (let i = 0; i < chunks.length; i++) write.$call(stream, chunks[i]);
    } finally {
      const done: Uint8Array[] = [];
      lock(stream);
      flushing = done;
      unlock(stream);
    }
  }

  process.on("exit", () => {
    if (!isOfAnotherThread(stream)) {
      flush();
      onAck();
    } else if (process._exiting) {
      sendAhead();
    }
  });

  function add(method: Function, receiver: unknown, chunk: unknown, encoding: unknown, callback: unknown) {
    if (pending.length !== 0) flush();
    const result = method.$call(receiver, chunk, encoding, callback);
    if (sentOutsideBuffer !== undefined && process._exiting) sendAhead();
    return result;
  }

  // Only its own thread's writes wait for 'drain', and that thread may be in join().
  const getter = (get: () => unknown) => ({ __proto__: null, get, configurable: true });
  ObjectDefineProperties(stream, {
    writableNeedDrain: getter(() => !isOfAnotherThread(stream) && Reflect.get(prototype, "writableNeedDrain", stream)),
    writableLength: getter(() => (isOfAnotherThread(stream) ? 0 : state.length)),
  });
  stream.uncork = function (this: unknown) {
    if (!isOfAnotherThread(stream)) firstEntry = state.buffered[0];
    prototype.uncork.$call(this);
  };

  stream.end = function (this: unknown, chunk?: any, encoding?: any, callback?: any) {
    if (isOfAnotherThread(stream)) return prototype.end.$call(this, chunk, encoding, callback);
    return add(prototype.end, this, chunk, encoding, callback);
  };

  stream.write = function (this: unknown, chunk: any, encoding?: any, callback?: any) {
    if (!isOfAnotherThread(stream)) return add(write, this, chunk, encoding, callback);
    if (typeof encoding === "function") {
      callback = encoding;
      encoding = undefined;
    }
    let copy: Uint8Array;
    if (typeof chunk === "string") copy = BufferFrom(chunk, encoding);
    else if (ArrayBufferIsView(chunk))
      copy = BufferFrom(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    else throw $ERR_INVALID_ARG_TYPE("chunk", ["string", "Buffer", "TypedArray", "DataView"], chunk);
    lock(stream);
    try {
      if (pending.length === 0) callOnThreadOf(stream, flush);
      $arrayPush(pending, copy);
    } finally {
      unlock(stream);
    }
    if (process._exiting) sendAhead();
    if (typeof callback === "function") process.nextTick(callback, null);
    return true;
  };
  require("internal/threads").markAsOutputOfWorker(stream);
  return stream;
}

export default {
  writeForConsole,
  isShared,
  keepListenersOnTheirThreads,
  createSink,
  createSinkOfConsole,
  warnOnce,
  warnOfDroppedMessage,
  ignoreNextError,
  keepLinesToReader,
  createStreamOfWorker,
};
