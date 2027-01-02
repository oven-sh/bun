// Decompression of a body that arrives in pieces, and the functions of Bun that take all of their input at once.

const [INFLATE, GZIP, GUNZIP, DEFLATE_RAW, INFLATE_RAW, BROTLI_DECODE, ZSTD_ENCODE, ZSTD_DECODE] = [
  2, 3, 4, 5, 6, 8, 10, 11,
];
const ZSTD_END = 2;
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

// Bun does a short job before the call returns, so the program may change the input then. The answer is in its next batch of tasks.
// A somewhat longer one is not worth a thread here either, but a burst of those must not hold up the loop.

/** As QUICK_OUTPUT_LEN. */
const SHORT_OUTPUT = 32768;
/** In milliseconds: how long the longer ones may take until the next tasks run, and how long they have. */
const SPARE_TIME = 20;
let timeTaken = 0;
const forgetTime = () => void (timeTaken = 0);
const isShortResult = result => typeof result === "object" && result[0].length <= SHORT_OUTPUT;
/** Without a result, it is for a thread. */
function convertNow(id, input, most, isShort) {
  if (timeTaken > SPARE_TIME) return isShort && $sys.codecWhole(id, input, Math.min(most, SHORT_OUTPUT), true);
  const start = $prelude.clock(1);
  const result = $sys.codecWhole(id, input, most, true);
  if (isShort && isShortResult(result)) return result;
  if (!timeTaken) $prelude.soon(forgetTime);
  timeTaken += $prelude.clock(1) - start;
  return result;
}
/** While the engine leads, each mail costs a switch. So the rest of a burst shares one of its tasks. */
let [mailed, posted] = [0, 0];
function answerSoon(answer, result, isShort) {
  if (!isShort) $prelude.soon(answer, result);
  else if (posted || (mailed && $prelude.engineLeads())) ($prelude.post(() => (posted--, answer(result))), posted++);
  else (require("./mail").post(() => (mailed--, answer(result))), mailed++);
}

// Threads convert short inputs faster than the loop copies the results, which Bun need not do. So all those of a burst would pile up.

const MOST_EXPANDING = 32;
/** In bytes per millisecond. More jobs than that keep up this rate, for a loop that is busy with something else. */
const LEAST_RATE = 1e6;
/** Behind a result of up to this size, the next job is likely not worth a thread. */
const QUICK_OUTPUT = 2 ** 18;
const waitingJobs = [];
let [expanding, nextIsDue] = [0, 0];
function startWaitingJobs(size) {
  const now = $prelude.clock(1);
  const interval = Math.max(size, SHORT_OUTPUT) / LEAST_RATE;
  while (waitingJobs.length && (expanding < MOST_EXPANDING || nextIsDue < now))
    ((nextIsDue = Math.min(nextIsDue + interval, now + 100)), waitingJobs.shift()(size <= QUICK_OUTPUT));
}
/** The answer may come in any context. */
function convertLater(answer, isPaced, id, input, most) {
  const { inThread } = require("./loop");
  if (!isPaced) return inThread(answer, $sys.codecWhole, id, input, most, true);
  const finish = result => {
    expanding--;
    if (waitingJobs.length) startWaitingJobs(typeof result === "object" ? result[0].length : input.length);
    answer(result);
  };
  const start = mayBeQuick => {
    const result = mayBeQuick && convertNow(id, input, Math.min(most, QUICK_OUTPUT), false);
    result ? $prelude.soon(finish, result) : inThread(finish, $sys.codecWhole, id, input, most, true);
    expanding++;
  };
  if (expanding < MOST_EXPANDING) start(false);
  else if (waitingJobs.push(start) === 1) nextIsDue = $prelude.clock(1);
}

// Under a limit on addresses or data, threads would take the room that the loop has just found for another result. So near the end, decoders take turns.

/** The stack of a thread, and what malloc keeps for it. */
const ROOM_FOR_THREAD = 2 ** 23;
const limitedJobs = [];
/** It stands for the length of frames that do not say. */
let longestOutput = 0;
let [promisedRoom, knownRoom, knownUntil, refusesUntil] = [0, 0, 0, 0];
function roomForJobs() {
  const now = $prelude.clock(1);
  if (now > knownUntil) [knownRoom, knownUntil] = [$sys.roomUnderLimit() / 2, now + 1];
  return knownRoom;
}
/** Or else the program could not deal with the errors of the next ones. The answer "no" takes collections, so it lasts for a part of the burst. */
function mayKeepOutput() {
  if (roomForJobs() > 2 ** 27) return true;
  const start = $prelude.clock(1);
  if (start < refusesUntil) return false;
  if ($prelude.hasRoom(2 ** 21 + 512 * Math.min(limitedJobs.length, 2 ** 13))) return true;
  return ((refusesUntil = start + 4 * ($prelude.clock(1) - start)), false);
}
function startLimitedJobs() {
  while (limitedJobs.length) {
    const { claimed, start } = limitedJobs[0];
    const room = ROOM_FOR_THREAD + 3 * Math.min((claimed === Infinity && longestOutput) || claimed, 2 ** 28);
    if (promisedRoom && promisedRoom + room > roomForJobs()) return;
    (limitedJobs.shift(), (promisedRoom += room), start(room));
  }
  if (!promisedRoom) longestOutput = 0;
}
const endLimitedJob = room => ((promisedRoom -= room), startLimitedJobs());
/** As "convertLater", for zstd. */
function expandUnderLimit(answer, isPaced, id, input, most) {
  const start = room => {
    const finish = result => {
      const length = typeof result === "object" ? result[0].length : most;
      longestOutput = Math.max(longestOutput, length);
      // The answer may try again in the heap.
      $prelude.soon(endLimitedJob, room);
      answer(typeof result === "object" && length > SHORT_OUTPUT && !mayKeepOutput() ? ENOMEM : result);
    };
    // With room for more jobs, their results would pile up.
    const isQuick = isPaced && longestOutput && longestOutput <= QUICK_OUTPUT && promisedRoom <= MOST_EXPANDING * room;
    const result = isQuick && convertNow(id, input, QUICK_OUTPUT, false);
    result ? $prelude.soon(finish, result) : convertLater(finish, isPaced, id, input, most);
  };
  // The program may have freed memory to try again.
  refusesUntil = 0;
  if (limitedJobs.push({ claimed: $sys.codecLengthOfZstd(input), start }) === 1) startLimitedJobs();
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
/** Bun does not trust a greater claim of a frame. */
const MOST_CLAIMED = 2 ** 24;
/** Of frames that do not say. Infinite for bad data, and beyond the most. */
function countOutput(input, most) {
  const [size, id] = [(scratch ??= Buffer.allocUnsafe(32768)).length, openDecoder(ZSTD_DECODE)];
  let [left, total] = [[0, input.length], 0];
  while (left?.[0] === 0 && total <= most)
    ((left = $sys.codecStep(id, ZSTD_END, input, input.length - left[1], left[1], scratch, 0, size)), (total += size));
  $sys.codecClose(id);
  if (left?.at(2) === "ZSTD_error_memory_allocation") throw new RangeError("Out of memory");
  return left?.length === 2 && left[0] ? total - left[0] : Infinity;
}
/** The first try may have lacked memory, and then the engine could not start. Throws if the heap has no room either. */
function expandInHeap(input) {
  const claimed = $sys.codecLengthOfZstd(input);
  const most = $sys.isMemoryLimited() ? 2 ** 28 : MOST_CLAIMED;
  const length =
    claimed === Infinity || (claimed > MOST_CLAIMED && claimed <= most) ? countOutput(input, most) : claimed;
  if (length <= SHORT_OUTPUT || length > most) return;
  const [out, id] = [Buffer.allocUnsafe(length), openDecoder(ZSTD_DECODE)];
  const left = $sys.codecStep(id, ZSTD_END, input, 0, input.length, out, 0, length);
  $sys.codecClose(id);
  if (left?.[0] === 0 && left[1] === 0) return [out];
}
function atOnce(name, mode) {
  const f = (data, ...rest) => {
    const input = typeof data === "string" ? !$isHugeText(data) && Buffer.from(data) : $steadyBytes(data);
    const packed = input && withLibdeflate(mode, input, rest[0]);
    if (packed) return new Uint8Array(packed.buffer);
    const id = input ? openWith(mode, rest[0], input) : 0;
    if (!id) return $inEngine(`Bun.${name}`)(data, ...rest);
    const finish = result => {
      $sys.codecClose(id);
      if (result === ENOMEM) throw new RangeError("Out of memory");
      if (!result && mode === ZSTD_DECODE) result = expandInHeap(input);
      // The output may have been too long. Its memory is still with malloc then.
      if (!result && input.length > 2 ** 12) $sys.releaseMemory();
      if (!result) return $inEngine(`Bun.${name}`)(input, ...rest);
      return mode < BROTLI_DECODE ? new Uint8Array(result[0].buffer) : result[0];
    };
    if (name.endsWith("Sync")) return finish($sys.codecWhole(id, input, 2 ** 28));
    const length = input.length > 4096 ? Infinity : mode === ZSTD_ENCODE ? 0 : $sys.codecLengthOfZstd(input);
    const isShort = length <= SHORT_OUTPUT && $sys.codecQuickLength(id) >= 0;
    const early = length <= 2 ** 17 && convertNow(id, input, 2 ** 17, isShort);
    if (isShort && !early) return finish(undefined);
    const { holdViews, releaseViews } = require("./attached");
    const call = holdViews({ views: $prelude.isHost(data) ? data : input, place: 0 });
    return new Promise(resolve => {
      resolve = $unlessDisposed(resolve);
      const answer = result => (releaseViews(call), resolve(result));
      if (early) answerSoon(answer, early, isShort);
      else
        (mode === ZSTD_DECODE && $sys.isMemoryLimited() ? expandUnderLimit : convertLater)(
          x => answer(typeof x === "number" && x !== ENOMEM ? undefined : x),
          input.length <= (mode === ZSTD_DECODE ? 65536 : 4096),
          id,
          input,
          2 ** 28,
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

module.exports = { Decompressor, tokenFor, convertNow, convertLater, isShortResult, answerSoon };
