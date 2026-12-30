// Decompression of a body that arrives in pieces, and the functions of Bun that take all of their input at once.

const [INFLATE, GZIP, GUNZIP, DEFLATE_RAW, INFLATE_RAW, BROTLI_DECODE, ZSTD_ENCODE, ZSTD_DECODE] = [
  2, 3, 4, 5, 6, 8, 10, 11,
];
const ENOMEM = -12;
const NOTHING = Buffer.alloc(0);
const zlibParameters = (level = -1, memLevel = 8, strategy = 0) => new Int32Array([15, level, memLevel, strategy]);
const openDecoder = mode => $sys.codecOpen(mode, mode < BROTLI_DECODE && zlibParameters(), -1);
const closer = id => () => $sys.codecClose(id);
const tokenFor = id => $prelude.whenUnused(closer(id));
let scratch;

class Decompressor {
  #mode;
  #id = 0;
  #token;
  #rest = NOTHING;
  #hasEnded = false;
  /** The last push stopped at its limit. One without bytes goes on. */
  hasMore = false;
  constructor(kind) {
    this.#mode = { gzip: GUNZIP, deflate: INFLATE, br: BROTLI_DECODE, zstd: ZSTD_DECODE }[kind];
  }
  /** Throws for bad data, and drops what comes behind the end. Zstd has no end: only a frame may follow a frame. */
  push(bytes = NOTHING, limit = Infinity) {
    if (this.#hasEnded) return NOTHING;
    const input = !this.#rest.length ? bytes : bytes.length ? Buffer.concat([this.#rest, bytes]) : this.#rest;
    if (!this.#id) {
      if (input.length < (this.#mode === INFLATE ? 2 : 1)) return ((this.#rest = input), NOTHING);
      // Servers send "deflate" with a header or without.
      if (this.#mode === INFLATE && ((input[0] & 0x8f) !== 8 || (256 * input[0] + input[1]) % 31))
        this.#mode = INFLATE_RAW;
      // This one stops behind each member of gzip, where GUNZIP would refuse anything but another.
      this.#id =
        this.#mode === GUNZIP ? $sys.codecOpen(INFLATE, zlibParameters().fill(31, 0, 1), -1) : openDecoder(this.#mode);
      this.#token = tokenFor(this.#id);
    }
    const [chunks, size] = [[], (scratch ??= Buffer.allocUnsafe(32768)).length];
    let [left, total] = [input.length, 0];
    do {
      const result = $sys.codecStep(this.#id, 0, input, input.length - left, left, scratch, 0, size);
      if (result?.length !== 2)
        throw Object.assign(new Error(result?.[0] ?? "closed"), { errno: result?.[1], code: result?.[2] });
      const count = size - result[0];
      if ((total += count) > 2 ** 28)
        throw Object.assign(new RangeError("The output is too large"), { code: "ERR_BUFFER_TOO_LARGE" });
      if (count) chunks.push($sys.copyOfBytes(scratch, 0, count));
      [left, this.hasMore] = [result[1], count === size];
      if (!this.hasMore && this.#mode === GUNZIP && input[input.length - left] === 0x1f)
        ($sys.codecReset(this.#id), (this.hasMore = true));
    } while (this.hasMore && total < limit);
    this.#hasEnded = !this.hasMore && left > 0;
    if (this.#hasEnded && this.#mode === ZSTD_DECODE) throw new Error("Unknown frame descriptor");
    this.#rest = this.hasMore ? input.subarray(input.length - left) : NOTHING;
    return chunks.length === 1 ? chunks[0] : require("./interfaces").joinBytes(chunks);
  }
  /** At the end of the input. Throws if that is one byte, too few to tell the kind of "deflate", and of the reserved type. */
  checkRest() {
    if (!this.#id && (this.#rest[0] & 6) === 6) throw new Error("invalid block type");
  }
  /** Whether the input so far is a whole stream. */
  get isFinished() {
    const finish = this.#mode < BROTLI_DECODE ? 4 : 2;
    if (this.hasMore || $sys.codecStep(this.#id, finish, NOTHING, 0, 0, scratch, 0, 1)?.length !== 2) return false;
    if (this.#mode !== ZSTD_DECODE) return true;
    // The codec overlooks a part of a magic number, but takes no frame behind it.
    const skippable = Buffer.from("P*M\x18\0\0\0\0");
    return $sys.codecStep(this.#id, finish, skippable, 0, 8, scratch, 0, 1)[1] === 0;
  }
  close() {
    if (this.#token) this.#token.release = $sys.codecClose(this.#id);
  }
}

// The engine gets unusual options and bad data.

const isBetween = (x, least, most) => x === undefined || (Number.isInteger(x) && x >= least && x <= most);
function openWith(mode, options = {}, input) {
  if (typeof options !== "object" || !options) return 0;
  // Bun ignores it when it compresses.
  if (
    mode === GZIP || mode === DEFLATE_RAW ? !isBetween(options.windowBits, -15, 31) : options.windowBits !== undefined
  )
    return 0;
  const { level, memLevel, strategy, library = "zlib" } = options;
  if (library !== "zlib" && library !== "libdeflate") return 0;
  if (mode === ZSTD_ENCODE)
    return isBetween(level, 1, 22)
      ? $sys.codecOpen(mode, new Int32Array(101).fill(-1).fill(level ?? -1, 100), input.length)
      : 0;
  if (mode !== GZIP && mode !== DEFLATE_RAW) return openDecoder(mode);
  const isUsual =
    library === "zlib" && isBetween(level, -1, 9) && isBetween(memLevel, 1, 9) && isBetween(strategy, 0, 4);
  return isUsual ? $sys.codecOpen(mode, zlibParameters(level, memLevel, strategy)) : 0;
}
function withLibdeflate(mode, input, options) {
  if (options?.library !== "libdeflate" || (mode !== GZIP && mode !== DEFLATE_RAW)) return;
  const { level = 6, memLevel, strategy } = options;
  if (isBetween(level, 0, 12) && (memLevel ?? strategy) === undefined)
    return $sys.codecOneShot(mode === GZIP, input, level);
}
/** Whether the header of a zstd frame has its length in one or two bytes. */
const declaresLittle = frame => frame[4] >= 0x20 && frame[4] < 0x80;
function atOnce(name, mode) {
  const f = (data, ...rest) => {
    let input = typeof data === "string" ? !$isHugeText(data) && Buffer.from(data) : $steadyBytes(data);
    const packed = input && withLibdeflate(mode, input, rest[0]);
    if (packed) return new Uint8Array(packed.buffer);
    const id = input ? openWith(mode, rest[0], input) : 0;
    if (!id) return $inEngine(`Bun.${name}`)(data, ...rest);
    const finish = result => {
      $sys.codecClose(id);
      if (result === ENOMEM) throw new RangeError("Out of memory");
      // The output may have been too long. Its memory is still with malloc then.
      if (!result && input.length > 2 ** 12) $sys.releaseMemory();
      if (!result) return $inEngine(`Bun.${name}`)(input, ...rest);
      return mode < BROTLI_DECODE ? new Uint8Array(result[0].buffer) : result[0];
    };
    if (name.endsWith("Sync")) return finish($sys.codecWhole(id, input, 2 ** 28));
    const views = $prelude.isHost(data) ? data : input;
    // As in Bun, a short input is read before this returns. But it can expand to any size, or be for the engine.
    const isShort = input.length <= 4096;
    const early =
      isShort && (mode === ZSTD_ENCODE || declaresLittle(input)) && $sys.codecWhole(id, input, 2 ** 17, true);
    if (isShort && !early) input = new Uint8Array(input);
    const { holdViews, releaseViews } = require("./attached");
    const call = holdViews({ views, place: 0 });
    return new Promise(resolve => {
      resolve = $unlessDisposed(resolve);
      const answer = result => (releaseViews(call), resolve(result));
      if (early) $prelude.soon(answer, early);
      else
        require("./loop").inThread(
          x => answer(typeof x === "number" && x !== ENOMEM ? undefined : x),
          $sys.codecWhole,
          id,
          input,
          2 ** 28,
          true,
        );
    }).then(finish);
  };
  return Object.defineProperty(f, "name", { value: name });
}
$provideLazily("Bun.gzipSync", () => atOnce("gzipSync", GZIP));
$provideLazily("Bun.gunzipSync", () => atOnce("gunzipSync", GUNZIP));
$provideLazily("Bun.deflateSync", () => atOnce("deflateSync", DEFLATE_RAW));
$provideLazily("Bun.inflateSync", () => atOnce("inflateSync", INFLATE_RAW));
$provideLazily("Bun.zstdCompressSync", () => atOnce("zstdCompressSync", ZSTD_ENCODE));
$provideLazily("Bun.zstdCompress", () => atOnce("zstdCompress", ZSTD_ENCODE));
$provideLazily("Bun.zstdDecompressSync", () => atOnce("zstdDecompressSync", ZSTD_DECODE));
$provideLazily("Bun.zstdDecompress", () => atOnce("zstdDecompress", ZSTD_DECODE));

module.exports = { Decompressor, tokenFor };
