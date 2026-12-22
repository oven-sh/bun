// The native half of node:zlib.

const { tokenFor } = require("./compression");
const { holdViews, releaseViews } = require("./attached");
const realBinding = name => $engineNative(`node_zlib_binding.bind.ts:${name}`);
const [DEFLATE, GZIP, DEFLATE_RAW, BROTLI_ENCODE, ZSTD_ENCODE] = [1, 3, 5, 9, 10];
const ENOMEM = -12;
const NO_MEMORY = ["Out of memory", -4, "Z_MEM_ERROR"];

class Handle {
  #id = 0;
  #token;
  #state;
  #callback;
  #context;
  #isBusy = false;
  #isClosed = false;
  #fullSteps = 0;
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
  open(parameters, size, state, callback, dictionary) {
    if (!(state instanceof Uint32Array)) throw $ERR_INVALID_ARG_TYPE("writeState", "Uint32Array", state);
    this.#release();
    [this.#state, this.#callback, this.#context] = [state, callback, $sys.context()];
    this.#id = $sys.codecOpen(
      this.mode,
      $prelude.isHost(parameters) ? $readableBytes(parameters) : parameters,
      size,
      $steadyBytes(dictionary) ?? $hugeBytes(dictionary),
    );
    if (this.#id) this.#token = tokenFor(this.#id);
    return !!this.#id;
  }
  #release() {
    if (this.#id) [this.#token.release, this.#id] = [$sys.codecClose(this.#id), 0];
  }
  close() {
    this.#isClosed = true;
    if (!this.#isBusy) this.#release();
  }
  #succeeded(result) {
    if (typeof result !== "object")
      throw $ERR_INVALID_STATE(this.#id ? "a range is out of bounds" : "zlib binding closed");
    return result.length === 2 || void this.onerror?.(...result);
  }
  #record(result) {
    // Only a step that has filled its buffer counts.
    if (result?.[0] === 0 && ++this.#fullSteps > 8 && $prelude.isHeapNearlyFull()) result = NO_MEMORY;
    return this.#succeeded(result) && (this.#state.set(result), true);
  }
  /** "result" is what "native" returned if that was quick. */
  #answer(use, input, isQuick, result, native, ...args) {
    const call = input && holdViews({ views: input, place: 0 });
    const finish = result => {
      ((this.#isBusy = false), $sys.setContext(this.#context));
      if (call) releaseViews(call);
      if (this.#isClosed) this.#release();
      use(result);
    };
    this.#isBusy = true;
    isQuick ? $prelude.soon(finish, result) : require("./loop").inThread(finish, native, this.#id, ...args);
  }
  #checkIdle() {
    if (this.#isBusy) throw $ERR_INVALID_STATE("Write already in progress");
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
  writeSync(flush, input, from, count, out, at, room) {
    this.#checkIdle();
    if (this.#isHuge(input)) {
      const steps = this.#inPieces(flush, input, from, count, out, at, room);
      let step = steps.next();
      while (!step.done) step = steps.next($sys.codecStep(this.#id, ...step.value));
      return void this.#record(step.value);
    }
    const bytes = this.#unfinished?.[0] === input && input ? this.#unfinished[1] : $steadyBytes(input);
    const result = $sys.codecStep(this.#id, flush, bytes, from, count, out, at, room);
    this.#unfinished = bytes !== input && result?.[0] === 0 ? [input, bytes] : undefined;
    this.#record(result);
  }
  write(flush, input, from, count, out, at, room) {
    this.#checkIdle();
    if (this.#isHuge(input)) return this.#goOn(this.#inPieces(flush, input, from, count, out, at, room));
    const bytes = $steadyBytes(input);
    // The next step need not copy them again.
    if (this.buffer === input) this.buffer = bytes;
    const args = [flush, bytes, from, count, out, at, room];
    const isQuick = count <= this.#quickLength && room <= 2 ** 20;
    const use = result => this.#record(result) && this.#callback();
    this.#answer(use, bytes, isQuick, isQuick && $sys.codecStep(this.#id, ...args), $sys.codecStep, ...args);
  }
  #goOn(steps, result) {
    const { done, value } = steps.next(result);
    if (!done) this.#answer(next => this.#goOn(steps, next), undefined, false, undefined, $sys.codecStep, ...value);
    else if (this.#record(value)) this.#callback();
  }
  writeAllSync(input, most) {
    const isHuge = typeof input === "string" ? $isHugeText(input) : $hugeBytes(input);
    const result =
      !isHuge && $sys.codecWhole(this.#id, typeof input === "string" ? Buffer.from(input) : $steadyBytes(input), most);
    this.#release();
    this.#context = undefined;
    if (typeof result === "object" && result[0].length <= most) return result[0];
  }
  writeAll(input, limit, callback) {
    if ($hugeBytes(input)) return false;
    const bytes = $steadyBytes(input);
    const isQuick = bytes.length <= this.#quickLength;
    const most = Math.min(limit, isQuick ? 2 ** 20 : Infinity);
    const use = result => {
      // Without a result, the steps start again from there, and a buffer of the engine's may be gone by now.
      this.buffer = bytes;
      result === ENOMEM ? this.#record(NO_MEMORY) : callback.call(this, result?.[0], bytes.length - result?.[1]);
    };
    this.#answer(use, bytes, isQuick, isQuick && $sys.codecWhole(this.#id, bytes, most), $sys.codecWhole, bytes, most);
    return true;
  }
  reset() {
    if (this.#isBusy) throw new Error("Cannot reset zlib stream while a write is in progress");
    if (this.#id) this.#succeeded($sys.codecReset(this.#id));
  }
  params(level, strategy) {
    this.#checkIdle();
    this.#succeeded($sys.codecChange(this.#id, level, strategy));
  }
}
/** The engine words the error. */
function refuse(handle, ...args) {
  new (realBinding(handle.constructor.name))(handle.mode).init(
    ...args.map(x => (typeof x === "function" ? Object : x)),
  );
  throw $ERR_ZLIB_INITIALIZATION_FAILED();
}
class NativeZlib extends Handle {
  init(...args) {
    const [numbers, rest] = [args.slice(0, 4), args.slice(4)];
    if (!numbers.every(Number.isInteger) || !this.open(new Int32Array(numbers), -1, ...rest)) refuse(this, ...args);
  }
}
class NativeBrotli extends Handle {
  init(parameters, ...rest) {
    return this.open(parameters, -1, ...rest);
  }
}
class NativeZstd extends Handle {
  init(parameters, size, ...rest) {
    const isValid = size === undefined || (Number.isSafeInteger(size) && size >= 0);
    if (!isValid || !this.open(parameters, size ?? -1, ...rest)) refuse(this, parameters, size, ...rest);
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
