// The native half of node:zlib, as node_zlib_binding.rs. Some packages use a stream's handle directly.

const { tokenFor, convertNow, convertLater, isShortResult, answerSoon } = require("./compression");
const { holdViews, releaseViews } = require("./attached");
const realBinding = name => $engineNative(`node_zlib_binding.bind.ts:${name}`);
const [DEFLATE, GZIP, DEFLATE_RAW, BROTLI_DECODE, BROTLI_ENCODE, ZSTD_ENCODE] = [1, 3, 5, 8, 9, 10];
const ENOMEM = -12;
const NO_MEMORY = ["Out of memory", -4, "Z_MEM_ERROR"];
/** Where a job is done: on a thread, at once, or at once in Bun too. */
const [LONG, QUICK, SHORT] = [0, 1, 2];
const MAX_COUNT = 2 ** 32 - 1;
const NOTHING = new Uint8Array(0);

const refusal = (C, code, text) => require("./errors").codedError(C, code, text);
const badValue = text => refusal(TypeError, "ERR_INVALID_ARG_VALUE", text);
const badRange = text => refusal(RangeError, "ERR_OUT_OF_RANGE", text);
const streamError = text => [text, -2, "Z_STREAM_ERROR"];
const countOf = x => (x > 0 ? Math.trunc(x) : 0);
/** A Uint8Array over the view or buffer, which may be the engine's. */
function checkedBytes(name, view, from, count, isForLater) {
  const isView = ArrayBuffer.isView(view);
  if (!isView && !require("node:util/types").isAnyArrayBuffer(view))
    throw refusal(TypeError, "ERR_INVALID_ARG_TYPE", `The "${name}" argument must be a TypedArray or DataView`);
  let bytes = view;
  if (!$prelude.isHost(view)) bytes = $readableBytes(view);
  else {
    const buffer = isView ? view.buffer : view;
    if (isForLater && buffer.resizable) throw resizableError(name);
    if (!buffer.byteLength) bytes = NOTHING;
    else if (!(view instanceof Uint8Array)) bytes = new Uint8Array(buffer, view.byteOffset, view.byteLength);
  }
  const length = $prelude.tellsItsLength(bytes) ? bytes.length : bytes.byteLength;
  if (from + count > length)
    throw badRange(`${name}_off + ${name}_len (${from + count}) exceeds ${name}put buffer length (${length})`);
  return bytes;
}
function resizableError(name) {
  const other = name === "out" ? " or a WebAssembly.Memory" : "";
  return badValue(`The "${name}" argument must not be backed by a resizable ArrayBuffer${other}`);
}
const isOfWasm = bytes => $prelude.isWasmBuffer($prelude.knownBufferOf(bytes));
function overlap(input, from, count, out, at, room) {
  if (input !== out && ($prelude.knownBufferOf(input) ?? input) !== $prelude.knownBufferOf(out)) return false;
  const distance = out.byteOffset + at - (input.byteOffset + from);
  return count > 0 && room > 0 && distance < count && -distance < room;
}

class Handle {
  /** 0 before "init", and once it is closed or has done all at once. */
  #id = 0;
  #token;
  #state;
  #callback;
  #context;
  #isBusy = false;
  #isClosed = false;
  /** Until the write during which it was closed has called back. */
  #isClosing = false;
  #hasBegun = false;
  #fullSteps = 0;
  /** The input that an encoder has had since its last flush. */
  #unflushed = 0;
  /** More input than this goes to a thread. */
  #quickLength;
  /** The input of a step that has filled its room, with its bytes. */
  #unfinished;
  /** The same for a huge input: that, a position, and what has been copied from there. */
  #rest;
  constructor(mode) {
    this.mode = mode;
    this.#quickLength =
      mode === BROTLI_ENCODE || mode === ZSTD_ENCODE ? -1 : [DEFLATE, GZIP, DEFLATE_RAW].includes(mode) ? 16384 : 65536;
  }
  /** "args" are those of "init", of which the last three begin at "at". */
  open(args, at, areUsual, parameters, size) {
    this.#checkIdle();
    const [state, callback, dictionary] = [args[at], args[at + 1], args[at + 2]];
    const bytes = $steadyBytes(dictionary) ?? $hugeBytes(dictionary);
    if (
      !(areUsual && state instanceof Uint32Array && state.length >= 2 && typeof callback === "function") ||
      !(dictionary === undefined || bytes?.length <= MAX_COUNT)
    )
      refuse(this, args);
    this.#release();
    [this.#state, this.#callback, this.#context, this.#hasBegun] = [state, callback, $sys.context(), false];
    const { mode } = this;
    if (bytes?.length > 2 ** 30 && (mode === BROTLI_DECODE || mode === BROTLI_ENCODE)) {
      const text = `Failed to ${mode === BROTLI_DECODE ? "attach" : "prepare"} brotli dictionary`;
      return !!this.#succeeded([text, -1, "ERR_ZLIB_DICTIONARY_LOAD_FAILED"]);
    }
    this.#id = $sys.codecOpen(mode, $prelude.isHost(parameters) ? $readableBytes(parameters) : parameters, size, bytes);
    this.#id ? (this.#token = tokenFor(this.#id)) : (this.#isClosed = true);
    return !!this.#id;
  }
  #release() {
    if (this.#id) [this.#token.release, this.#id] = [$sys.codecClose(this.#id), 0];
  }
  close() {
    [this.#isClosed, this.#isClosing] = [true, this.#isBusy];
    if (!this.#isBusy) this.#release();
  }
  #succeeded(result) {
    if (typeof result !== "object") throw $ERR_INVALID_STATE("a range is out of bounds");
    return result.length === 2 || void this.onerror?.(...result);
  }
  #record(result) {
    // Only a step that has filled its buffer counts.
    if (result?.[0] === 0 && ++this.#fullSteps > 8 && $prelude.isHeapNearlyFull()) result = NO_MEMORY;
    if (!this.#succeeded(result)) return false;
    if (this.#state) ((this.#state[0] = result[0]), (this.#state[1] = Math.min(result[1], MAX_COUNT)));
    return true;
  }
  /** What the state has no room for. */
  #uncountedIn(result) {
    return result[1] > MAX_COUNT ? result[1] - MAX_COUNT : undefined;
  }
  #callBack(result) {
    if (this.#record(result)) this.#callback?.(this.#uncountedIn(result));
  }
  /** "result" is what "native" returned, unless the job is long. Without a native, the job is all of the input. The two views stay attached meanwhile. */
  #answer(use, input, out, kind, result, native, ...args) {
    const call = holdViews({ views: [originals?.get(input) ?? input, out], place: 0 });
    use = $unlessDisposed(use);
    const finish = result => {
      releaseViews(call);
      ((this.#isBusy = false), $sys.setContext(this.#context));
      if (this.#isClosed) this.#release();
      use(result);
      if (!this.#isBusy) this.#isClosing = false;
    };
    this.#isBusy = true;
    if (kind !== LONG) answerSoon(finish, result, kind === SHORT);
    else if (native) require("./loop").inThread(finish, native, this.#id, ...args);
    else convertLater(finish, this.#quickLength === 65536 && input.length <= 65536, this.#id, ...args);
  }
  #checkIdle() {
    if (!this.#isBusy && !this.#isClosed) return;
    const text = this.#isBusy ? "Write already in progress" : this.#isClosing ? "Pending close" : "zlib binding closed";
    throw refusal(Error, "ERR_INVALID_STATE", text);
  }
  /** Returns the bytes of the output. */
  #beginWrite(isForLater, flush, input, from, count, out, at, room) {
    if (flush === undefined) throw badValue("flush value is required");
    if (flush >= (this.mode < BROTLI_DECODE ? 6 : this.mode < ZSTD_ENCODE ? 4 : 3))
      throw badValue("Invalid flush value");
    const source = input === null ? NOTHING : checkedBytes("in", input, from, count, isForLater);
    const target = checkedBytes("out", out, at, room, isForLater);
    if (room > MAX_COUNT) throw badRange(`out_len must be <= ${MAX_COUNT}`);
    if (isForLater && isOfWasm(target)) throw resizableError("out");
    if (overlap(source, from, count, target, at, room)) throw badValue(`The "in" and "out" ranges must not overlap`);
    return (this.#checkIdle(), (this.#hasBegun = true), target);
  }
  #stepWithoutCodec(count, room) {
    if (this.mode < BROTLI_DECODE) return streamError("Zlib error");
    return this.mode === BROTLI_ENCODE ? ["Compression failed", -1, "ERR_BROTLI_COMPRESSION_FAILED"] : [room, count];
  }
  #isHuge(input) {
    return $prelude.isHost(input) && (this.#rest?.[0] === input || $hugeBytes(input));
  }
  /** A step over bytes that only the engine has room for, as several over copies. Yields their arguments, and returns its result. */
  *#inPieces(flush, input, from, count, out, at, room) {
    let piece = this.#rest?.[0] === input && this.#rest[1] === from ? this.#rest[2].subarray(0, count) : undefined;
    for (this.#rest = undefined; ;) {
      if (!piece?.length) piece = $readableBytes($hugeBytes(input).subarray(from, from + Math.min(count, 2 ** 24)));
      const result = yield [count > piece.length ? 0 : flush, piece, 0, piece.length, out, at, room];
      if (result?.length !== 2) return result;
      const [roomLeft, read] = [result[0], piece.length - result[1]];
      [piece, from, count] = [piece.subarray(read), from + read, count - read];
      if (!roomLeft) this.#rest = [input, from, piece];
      if (!roomLeft || piece.length || !count || this.#isClosed) return [roomLeft, count];
      [at, room] = [at + room - roomLeft, roomLeft];
    }
  }
  /** The same for any input and output. One of the engine's is filled through a static buffer. */
  *#steps(flush, input, from, count, out, at, room) {
    if (!$prelude.isHost(out)) return yield* this.#inPieces(flush, input, from, count, out, at, room);
    const [isHuge, spare] = [this.#isHuge(input), new Uint8Array(Math.min(room, 2 ** 24))];
    for (;;) {
      const size = Math.min(room, spare.length);
      const args = [flush, input, from, count, spare, 0, size];
      const result = isHuge ? yield* this.#inPieces(...args) : yield args;
      if (result?.length !== 2) return result;
      const made = size - result[0];
      if (made && at + made <= out.length) out.set(spare.subarray(0, made), at);
      [at, room, from, count] = [at + made, room - made, from + count - result[1], result[1]];
      if (result[0] || !room || this.#isClosed) return [room, count];
    }
  }
  writeSync(flush, input, from, count, out, at, room) {
    [from, count] = input === null ? [0, 0] : [countOf(from), countOf(count)];
    [at, room] = [countOf(at), countOf(room)];
    out = this.#beginWrite(false, flush, input, from, count, out, at, room);
    const isHuge = this.#isHuge(input);
    const bytes = isHuge ? input : this.#unfinished?.[0] === input && input ? this.#unfinished[1] : $steadyBytes(input);
    let result;
    if (!this.#id) result = this.#stepWithoutCodec(count, room);
    else if (isHuge || $prelude.isHost(out)) {
      const steps = this.#steps(flush, bytes, from, count, out, at, room);
      let step = steps.next();
      while (!step.done) step = steps.next($sys.codecStep(this.#id, ...step.value));
      result = step.value;
    } else result = $sys.codecStep(this.#id, flush, bytes, from, count, out, at, room);
    this.#unfinished = bytes !== input && result?.[0] === 0 ? [input, bytes] : undefined;
    if (this.#record(result)) return this.#uncountedIn(result);
  }
  write(flush, input, from, count, out, at, room) {
    [from, count] = input === null ? [0, 0] : [countOf(from), countOf(count)];
    [at, room] = [countOf(at), countOf(room)];
    out = this.#beginWrite(true, flush, input, from, count, out, at, room);
    const use = result => this.#callBack(result);
    if (!this.#id) return this.#answer(use, out, out, QUICK, this.#stepWithoutCodec(count, room));
    const isHuge = this.#isHuge(input);
    const bytes = isHuge ? input : lastingBytes(input);
    // The next step need not copy them again.
    if (this.buffer === input) this.buffer = bytes;
    const args = [flush, bytes, from, count, out, at, room];
    if (isHuge || $prelude.isHost(out)) return this.#goOn(this.#steps(...args), bytes, out);
    const isQuick = count <= this.#quickLength && room <= 2 ** 20;
    const work = this.#unflushed + count;
    this.#unflushed = flush || this.#quickLength === 65536 ? 0 : work;
    const kind = !isQuick ? LONG : !this.#fullSteps && work <= $sys.codecQuickLength(this.#id) ? SHORT : QUICK;
    this.#answer(use, bytes, out, kind, isQuick && $sys.codecStep(this.#id, ...args), $sys.codecStep, ...args);
  }
  #goOn(steps, input, out, result) {
    const { done, value } = steps.next(result);
    if (done) return this.#callBack(value);
    const use = next => this.#goOn(steps, input, out, next);
    this.#answer(use, input, out, LONG, undefined, $sys.codecStep, ...value);
  }
  /** Whether an encoder may have to stop early. */
  #mayExceed(bytes, most) {
    return this.#quickLength < 65536 && 1.25 * bytes.length + 1024 > most;
  }
  writeAllSync(input, most) {
    this.#checkIdle();
    if (this.#hasBegun) return;
    const whole = data => data && !this.#mayExceed(data, most) && $sys.codecWhole(this.#id, data, most);
    const isText = typeof input === "string";
    let result = isText ? input.length > 2 ** 20 && whole(input) : whole($steadyBytes(input));
    if (isText && result === false && !$isHugeText(input)) result = whole(Buffer.from(input));
    this.#release();
    this.#context = undefined;
    if (typeof result === "object" && result[0].length <= most) return result[0];
  }
  writeAll(input, limit, callback) {
    this.#checkIdle();
    if (this.#hasBegun || $hugeBytes(input)) return false;
    // The first step refuses it. To ask a static view would make its buffer.
    if ($prelude.isHost(input) && input.buffer?.resizable) return false;
    const bytes = lastingBytes(input);
    const isShort = bytes.length <= $sys.codecQuickLength(this.#id);
    // That also goes for its steps, if it takes any.
    if (isShort && this.#quickLength < 0) this.#quickLength = bytes.length;
    if (this.#mayExceed(bytes, limit)) return false;
    const use = result => {
      // Without a result, the steps start again from there, and a buffer of the engine's may be gone by now.
      this.buffer = bytes;
      result === ENOMEM ? this.#record(NO_MEMORY) : callback.call(this, result?.[0], bytes.length - result?.[1]);
    };
    // A short input may turn out to have a long result, which is for a thread too.
    const result = bytes.length <= this.#quickLength && convertNow(this.#id, bytes, Math.min(limit, 2 ** 20), isShort);
    const kind = !result ? LONG : isShort && isShortResult(result) ? SHORT : QUICK;
    this.#answer(use, bytes, bytes, kind, result, undefined, bytes, Math.min(limit, 2 ** 28));
    return (this.#hasBegun = true);
  }
  reset() {
    if (this.#isBusy) throw new Error("Cannot reset zlib stream while a write is in progress");
    if (this.#id) this.#succeeded($sys.codecReset(this.#id));
    else if (!this.#isClosed && this.mode < BROTLI_DECODE) this.#succeeded(streamError("Failed to reset stream"));
  }
  params(level, strategy) {
    if (this.mode >= BROTLI_DECODE) return;
    this.#checkIdle();
    if (this.#id) this.#succeeded($sys.codecChange(this.#id, level, strategy));
    else if (this.mode === DEFLATE || this.mode === DEFLATE_RAW)
      this.#succeeded(streamError("Failed to set parameters"));
  }
}
/** The engine's input, by its copy. */
let originals;
/** A memory of WebAssembly detaches its buffer when it grows. */
function lastingBytes(input) {
  const bytes =
    input === null || ($prelude.isHost(input) && !(input.buffer ?? input).byteLength) ? NOTHING : $steadyBytes(input);
  if (bytes.length && $prelude.isHost(input)) (originals ??= new WeakMap()).set(bytes, input);
  return bytes.length && isOfWasm(bytes) ? new Uint8Array(bytes) : bytes;
}
/** The engine words the error. */
function refuse(handle, args) {
  new (realBinding(handle.constructor.name))(handle.mode).init(
    ...args.map(x => (typeof x === "function" ? Object : x)),
  );
  throw $ERR_ZLIB_INITIALIZATION_FAILED();
}
class NativeZlib extends Handle {
  init(...args) {
    const numbers = args.slice(0, 4);
    const areUsual = numbers.every(x => typeof x === "number" && x === (x | 0));
    this.open(args, 4, areUsual, areUsual && new Int32Array(numbers), -1);
  }
}
class NativeBrotli extends Handle {
  init(...args) {
    return this.open(args, 1, args[0] instanceof Uint32Array, args[0], -1);
  }
}
class NativeZstd extends Handle {
  init(...args) {
    const [parameters, size] = args;
    const isValid = size === undefined || (Number.isSafeInteger(size) && size >= 0);
    if (!this.open(args, 2, isValid && parameters instanceof Uint32Array, parameters, size ?? -1)) refuse(this, args);
  }
}
$provide("node_zlib_binding.bind.ts:NativeZlib", NativeZlib);
$provide("node_zlib_binding.bind.ts:NativeBrotli", NativeBrotli);
$provide("node_zlib_binding.bind.ts:NativeZstd", NativeZstd);
$provide("node_zlib_binding.bind.ts:crc32", function crc32(data, value = 0) {
  const bytes =
    typeof data === "string"
      ? !$isHugeText(data) && Buffer.from(data)
      : ArrayBuffer.isView(data) && $readableBytes(data);
  return bytes && typeof value === "number" && value >>> 0 === value
    ? $sys.codecChecksum(bytes, value)
    : realBinding("crc32")(data, value);
});
