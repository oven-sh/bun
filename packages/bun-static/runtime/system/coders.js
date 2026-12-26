// CompressionStream and DecompressionStream, as JSCompressionStreamShared.cpp. The coder is Bun's.
// Spelled: (C|Dec)ompressionStream

const { nothing, constructInEngine, anyBytesIn, piecesOf, encodeText, codedTypeError } = require("./interfaces");
const { ERRORED, Deferred, react, strategyOf } = require("./readable");
const { Transformer, asPair } = require("./writable");

const FORMATS = ["deflate", "deflate-raw", "gzip", "brotli", "zstd"];
const MAX_LEVELS = [9, 9, 9, 11, 22];
const MAX_ON_MAIN_THREAD = 128 * 1024;
const NOTHING = new Uint8Array(0);

function inputOf(chunk) {
  if (typeof chunk === "string") return encodeText(chunk);
  if (chunk === null) throw $ERR_STREAM_NULL_VALUES();
  const buffer = ArrayBuffer.isView(chunk) ? chunk.buffer : chunk;
  const bytes = !(buffer instanceof SharedArrayBuffer) && anyBytesIn(chunk);
  if (!bytes) throw $ERR_INVALID_ARG_TYPE("chunk", "BufferSource", chunk);
  if (!bytes.length && buffer.detached) throw new TypeError("Cannot transform a detached buffer");
  return bytes;
}
function errorOf(message, code) {
  if (!message) return new RangeError("Out of memory");
  if (!code) return new TypeError(message);
  if (!message.startsWith("brotli")) return codedTypeError(code, message);
  const cause = Object.assign(new Error(code.slice("ERR_".length)), { code });
  return Object.assign(new TypeError(message), { code, cause });
}
const closer = id => () => $sys.coderClose(id);

class Coder extends Transformer {
  #id;
  #token;
  /** The resolvers of the chunk whose output is not all out. */
  #pending;
  #usesThread = false;
  #isBusy = false;
  #watchesEnd = false;
  constructor(id) {
    const steps = {
      transform: chunk => this.#transform(chunk),
      flush: () => this.#begin(NOTHING, true).then(() => this.#close()),
      cancel: () => this.#close(),
    };
    super(undefined, steps, { limit: 1 }, { limit: 1 });
    [this.#id, this.#token] = [id, $prelude.whenUnused(closer(id))];
    this.sink.onErroringInWrite = () => this.abandon();
  }
  #close() {
    this.#token.release &&= $sys.coderClose(this.#id);
  }
  #transform(chunk) {
    try {
      const input = inputOf(chunk);
      return $prelude.isHost(input) ? this.#inPieces(input) : this.#begin(input, false);
    } catch (error) {
      throw (this.#close(), error);
    }
  }
  async #inPieces(input) {
    for (const piece of piecesOf(input))
      if (this.#token.release && this.source.accepts()) await this.#begin(piece, false);
      else return;
  }
  #begin(input, isLast) {
    // This throws.
    if (!this.#token.release) this.enqueue(NOTHING);
    const { promise } = (this.#pending = new Deferred());
    this.#usesThread = input.length > MAX_ON_MAIN_THREAD;
    return (this.#run(input, isLast), promise);
  }
  #run(input, isLast) {
    this.#isBusy = true;
    if (this.#usesThread) {
      const finish = result => (this.#take(result) ? this.#run(NOTHING, false) : (this.#isBusy = false));
      return require("./loop").inThread($unlessDisposed(finish), $sys.coderStep, this.#id, input, isLast);
    }
    while (this.#take($sys.coderStep(this.#id, input, isLast))) input = NOTHING;
    this.#isBusy = false;
  }
  /** Returns whether to go on. */
  #take({ 0: output, 1: more }) {
    if (this.source.state === ERRORED) this.abandon();
    if (!this.#pending) return false;
    try {
      if (typeof output !== "object") throw errorOf(output, more);
      if (output.length) this.enqueue(new Uint8Array(output.buffer));
      if (this.blocked && !this.#watchesEnd) this.#watchEnd();
      if (more) return !!this.#pending && !this.blocked;
      this.#pending?.resolve();
    } catch (error) {
      (this.#pending?.reject(error), this.#close());
    }
    return ((this.#pending = undefined), false);
  }
  /** Node's addAbortSignal() fails the readable side alone, and then no pull would come. */
  #watchEnd() {
    this.#watchesEnd = true;
    react(this.source.ending.promise, nothing, () => (this.abandon(), this.unblock()));
  }
  proceed() {
    if (this.#pending && !this.#isBusy) this.#run(NOTHING, false);
  }
  abandon() {
    if (this.#pending) ((this.#pending = this.#pending.resolve()), this.#close());
  }
}
/** Undefined for what the engine has to refuse. */
function newCoder(name, rules, decompresses) {
  const [format, strategy] = [FORMATS.indexOf(name), strategyOf(rules, 65536)];
  if (format < 0 || !strategy) return;
  const level = decompresses ? undefined : rules?.level;
  if (level !== undefined && !(Number.isInteger(level) && level >= +(name === "zstd") && level <= MAX_LEVELS[format]))
    return;
  const id = $sys.coderOpen(format, decompresses, Math.min(strategy.limit, 2 ** 28), level ?? -1);
  return id ? new Coder(id) : undefined;
}

class CompressionStream {
  #coder;
  constructor(format, rules = undefined) {
    if (!(this.#coder = newCoder(format, rules, false)))
      return constructInEngine(CompressionStream, new.target, [format, rules]);
  }
  static {
    asPair(this, o => $isObject(o) && #coder in o && o.#coder);
  }
}
class DecompressionStream {
  #coder;
  constructor(format, rules = undefined) {
    if (!(this.#coder = newCoder(format, rules, true)))
      return constructInEngine(DecompressionStream, new.target, [format, rules]);
  }
  static {
    asPair(this, o => $isObject(o) && #coder in o && o.#coder);
  }
}
$provide("CompressionStream", CompressionStream);
$provide("DecompressionStream", DecompressionStream);
