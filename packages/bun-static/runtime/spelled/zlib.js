// The functions of node:zlib that take all of their input at once.
// Spelled, without the system library: "(node:)?zlib"

const isBetween = (x, least, most) => typeof x === "number" && x === (x | 0) && x >= least && x <= most;
const OPTIONS = ["level", "memLevel", "strategy", "windowBits", "chunkSize", "maxOutputLength"];
const BROTLI = 8;
const NO_LIMIT = 2 ** 31 - 1;
/** Undefined for unusual arguments. */
function settingsOf(mode, data, options = {}) {
  if (typeof data !== "string" && !$is(data, "typed")) return;
  if (!$is(options, "object") || $is(options, "remote") || $prototypeOf(options) !== Object.prototype) return;
  if (!namesOf(options, false).every(key => OPTIONS.includes(key))) return;
  const { level = -1, memLevel = 8, strategy = 0, chunkSize = 16384, maxOutputLength = NO_LIMIT } = options;
  const { windowBits = mode === 2 || mode === 4 || mode === 7 ? 0 : 15 } = options;
  if (!isBetween(level, -1, 9) || !isBetween(memLevel, 1, 9) || !isBetween(strategy, 0, 4)) return;
  if (
    !isBetween(options.windowBits === undefined ? 15 : windowBits, 9, 15) ||
    !isBetween(chunkSize, 64, 2 ** 20) ||
    !isBetween(maxOutputLength, 1, 2 ** 31)
  )
    return;
  return { level, memLevel, strategy, windowBits, chunkSize, maxOutputLength };
}
/** Undefined without settings, and for bad data. */
function converted(mode, data, settings) {
  if (!settings || (typeof data !== "string" && !$is(data, "typed"))) return;
  const { level, memLevel, strategy, windowBits, chunkSize, maxOutputLength } = settings;
  const parameters = $typed("Buffer", mode < BROTLI ? 16 : 0);
  if (parameters.length)
    [windowBits, level, memLevel, strategy].forEach((x, n) =>
      $c_bytes_set(parameters, 4 * (n & 3), 4, 0, numberOnly(x) | 0),
    );
  if (typeof data !== "string" && isTooLongForNatives(bytesOf(data))) return;
  const codec = nativeNumber(Native.codecOpen, mode, parameters, -1);
  let output = wholeOutput(codec, data, numberOnly(maxOutputLength));
  if (!output) {
    callNative(Native.codecReset, codec);
    const input = bytesOf(data);
    [codec, 0, mode < BROTLI ? 4 : 2, chunkSize, maxOutputLength].forEach((x, n) =>
      $c_native_number(n & 7, numberOnly(x)),
    );
    output = takeOutput($c_native_call_on(Native.codecDrain | 0, 5, 1, input, 1, input));
  }
  return (callNative(Native.codecClose, codec), output?.length <= maxOutputLength ? output : undefined);
}
/** Of the long results that wait for their callbacks. Beyond the most, the rest of a burst is only converted as its turn comes. */
let waitingOutput = 0;
const MOST_WAITING_OUTPUT = 2 ** 23;
/** In Bun, a thread reads a longer input, so the program cannot change that behind the call. */
const SHORT_INPUT = 32768;
function answerWithOutput(callback, output, lengthOfInput) {
  // Otherwise it would not be better to keep the input.
  const size = output.length > $max(SHORT_INPUT, lengthOfInput / 2) ? output.length : 0;
  waitingOutput += size;
  soon(() => void ((waitingOutput -= size), callback(null, output)));
}
function lastingInput(data) {
  if (typeof data === "string") return data;
  const bytes = bytesOf(data);
  if (bytes.length > SHORT_INPUT && !__mentions.detaches && !__mentions.byteStreams) return bytes;
  const copy = $typed("Buffer", bytes.length);
  return (copy.set(bytes), copy);
}
function convertLater(convert, mode, input, settings, callback) {
  soon(() => {
    const output = converted(mode, input, settings);
    if (output) return void callback(null, output);
    const { level, memLevel, strategy, windowBits, chunkSize, maxOutputLength: most } = settings;
    const maxOutputLength = most === NO_LIMIT ? undefined : most;
    fallBack(
      convert,
      undefined,
      input,
      { level, memLevel, strategy, windowBits, chunkSize, maxOutputLength },
      callback,
    );
  });
}
"deflate inflate gzip gunzip deflateRaw inflateRaw unzip brotliDecompress brotliCompress"
  .split(" ")
  .forEach((name, n) => {
    const mode = n + 1;
    HOST[`node:zlib.${name}Sync`] = function convert(data, options) {
      return (
        ($runtimeOnly(), converted(mode, data, settingsOf(mode, data, options))) ??
        localBytes(hostOnly(fallBack(convert, undefined, data, options)))
      );
    };
    HOST[`node:zlib.${name}`] = takesCallback(function convert(data, ...rest) {
      const [options, callback] = typeof rest[0] === "function" ? [undefined, rest[0]] : rest;
      $runtimeOnly();
      if (typeof callback === "function" && !engineLeads && (typeof data === "string" || $is(data, "typed"))) {
        const settings = settingsOf(mode, data, options);
        if (settings && waitingOutput > MOST_WAITING_OUTPUT && data.length <= HUGE)
          return convertLater(convert, mode, lastingInput(data), settings, callback);
        const output = converted(mode, data, settings);
        if (output) return answerWithOutput(callback, output, data.length);
      }
      fallBack(convert, undefined, data, ...rest);
    });
  });
HOST["node:zlib.crc32"] = function crc32(data, start = 0) {
  return (typeof data === "string" || $is(data, "typed")) && typeof start === "number" && start === start >>> 0
    ? nativeNumber(Native.codecChecksum, bytesOf(data), start)
    : numberOnly(onBytes(crc32, undefined, data, start));
};
