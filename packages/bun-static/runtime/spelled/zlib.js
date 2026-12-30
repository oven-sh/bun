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
/** Undefined without settings, for bad data, and for more than the most output. */
function converted(mode, data, settings, most = Infinity, takesSteps = true) {
  if (!settings || (typeof data !== "string" && !$is(data, "typed"))) return;
  const { level, memLevel, strategy, windowBits, chunkSize } = settings;
  const maxOutputLength = $min(numberOnly(settings.maxOutputLength), most);
  const parameters = $typed("Buffer", mode < BROTLI ? 16 : 0);
  if (parameters.length)
    [windowBits, level, memLevel, strategy].forEach((x, n) =>
      $c_bytes_set(parameters, 4 * (n & 3), 4, 0, numberOnly(x) | 0),
    );
  if (typeof data !== "string" && isTooLongForNatives(bytesOf(data))) return;
  const codec = nativeNumber(Native.codecOpen, mode, parameters, -1);
  let output = wholeOutput(codec, data, numberOnly(maxOutputLength));
  if (!output && takesSteps) {
    callNative(Native.codecReset, codec);
    const input = bytesOf(data);
    [codec, 0, mode < BROTLI ? 4 : 2, chunkSize, maxOutputLength].forEach((x, n) =>
      $c_native_number(n & 7, numberOnly(x)),
    );
    output = takeOutput($c_native_call_on(Native.codecDrain | 0, 5, 1, input, 1, input));
  }
  return (callNative(Native.codecClose, codec), output?.length <= maxOutputLength ? output : undefined);
}

// As in Bun, a short job is done before the call returns, and a long one takes a thread.
// Those in between would take more CPU time and memory there. So the loop does them, for a few milliseconds in each turn.

const isEncoder = mode => mode !== 7 && mode % 2 === 1;
/** As `quick_input_len` and QUICK_OUTPUT_LEN. */
const mostShortInput = mode => (mode > BROTLI ? 128 : isEncoder(mode) ? 4096 : 6144);
const SHORT_OUTPUT = 32768;
const QUICK_OUTPUT = 2 ** 22;
/** That of the last decoder on a thread. */
let lastExpansion = 0;
const mayBeQuick = (mode, size) =>
  isEncoder(mode) ? mode < BROTLI && size <= 32768 : size * $max(lastExpansion, 4) <= QUICK_OUTPUT;
const triedOutput = (mode, data, settings, most) =>
  converted(mode, data, settings, most, isEncoder(mode) || numberOnly(settings.windowBits) % 15 > 0);
/** What calls have done since tasks last ran, in bytes of a decoder's output. */
let codecWork = 0;
function convertedNow(mode, data, size, settings) {
  const isShort = size <= mostShortInput(mode);
  const hasTime = codecWork < QUICK_OUTPUT && !quickJobs.length && mayBeQuick(mode, size);
  if (!isShort && !hasTime) return;
  const most = hasTime ? QUICK_OUTPUT : SHORT_OUTPUT;
  const output = triedOutput(mode, data, settings, most);
  if (isShort && output && output.length <= SHORT_OUTPUT) return output;
  if (!codecWork) soon(() => void (codecWork = 0));
  codecWork += (output ? output.length : most) + (isEncoder(mode) ? 16 : 1) * size;
  if (hasTime && !output && !isEncoder(mode)) lastExpansion = (2 * QUICK_OUTPUT) / (size + 1);
  return output;
}

/** As "soon", for a task that may belong to any call. */
function soonWithoutContext(task) {
  $push(waitingTasks, task);
  if (engineLeads) engine("addTask", false);
}
/** Each takes a task. They get as much of a turn as the rest of the program has had. */
const quickJobs = [];
let quickTasks = 0;
let lastSliceEnd = 0;
let sliceEnd = 0;
function addQuickTasks() {
  while (quickTasks < $min(quickJobs.length, engineLeads ? 64 : 1024)) (quickTasks++, soonWithoutContext(runQuickJob));
}
function runQuickJob() {
  const now = $c_sys_clock(1);
  sliceEnd ||= now + (lastSliceEnd ? $min($max(now - lastSliceEnd, 5), 200) : 5);
  try {
    if (now < sliceEnd && quickJobs.length) $shift(quickJobs)();
  } finally {
    if (!--quickTasks) ((sliceEnd = 0), (lastSliceEnd = quickJobs.length ? $c_sys_clock(1) : 0), addQuickTasks());
  }
}

function convertOnThread(mode, data, settings, receive) {
  const input = dataToWrite(data, undefined);
  const { level, memLevel, strategy, windowBits, chunkSize } = settings;
  const most = numberOnly(settings.maxOutputLength);
  fileJobs.set((lastFileJob = (lastFileJob + 1) | 0), count => {
    const output = takeOutput(count);
    receive(output?.length <= most ? output : undefined);
  });
  lentToJobs.set(lastFileJob, input);
  [
    lastFileJob,
    Native.codecPlainJob,
    0,
    mode,
    windowBits,
    level,
    memLevel,
    strategy,
    chunkSize,
    mostOutput(most),
  ].forEach((x, n) => $c_native_number(n & 15, numberOnly(x)));
  expectReply(
    typeof input === "string"
      ? $c_native_call_on_text(Native.startPlainComputation | 0, 10, 2, input)
      : $c_native_call_on(Native.startPlainComputation | 0, 10, 2, input, 2, input),
  );
}
/** Only so many long jobs are ahead of their callbacks: 4 of decoders, or at least 16 of encoders. */
const MOST_WEIGHT = 2 ** 25;
const weightOfJob = (mode, size) => (isEncoder(mode) ? $min(size + 4096, MOST_WEIGHT / 16) : MOST_WEIGHT / 4);
const longJobs = [];
let weightOfJobs = 0;
function startLongJobs() {
  // Under a limit on addresses or data, one would take the room of another.
  const most = longJobs.length && nativeNumber(Native.isMemoryLimited) ? 1 : MOST_WEIGHT;
  while (longJobs.length && weightOfJobs < most) $shift(longJobs)();
}

/** In Bun, a thread reads a longer input, so the program cannot change that behind the call. */
function lastingInput(mode, data) {
  // This may throw.
  if (typeof data === "string") return data.length > HUGE ? dataToWrite(data, undefined) : data;
  const bytes = bytesOf(data);
  if (bytes.length > mostShortInput(mode)) return bytes;
  const copy = $typed("Buffer", bytes.length);
  return (copy.set(bytes), copy);
}
function convertLater(convert, mode, input, settings, callback) {
  const [size, release] = [input.length, keepAttached(input, () => {})];
  let result;
  const answer = inCurrentContext(() => {
    const output = result;
    // This closure may be old by now.
    result = undefined;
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
  const start = () => {
    weightOfJobs += weightOfJob(mode, size);
    convertOnThread(mode, input, settings, output => {
      if (!isEncoder(mode)) lastExpansion = output ? output.length / size : 0;
      ((result = output), release(0));
      soonWithoutContext(() => void ((weightOfJobs -= weightOfJob(mode, size)), startLongJobs(), answer()));
    });
  };
  if (!mayBeQuick(mode, size)) return void ($push(longJobs, start), startLongJobs());
  $push(quickJobs, () => {
    result = mayBeQuick(mode, size) ? triedOutput(mode, input, settings, QUICK_OUTPUT) : undefined;
    result ? (release(0), answer()) : ($push(longJobs, start), startLongJobs());
  });
  if (!sliceEnd) addQuickTasks();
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
        const size = typeof data === "string" ? data.length : bytesOf(data).length;
        if (settings && size < 2 ** 31) {
          const output = convertedNow(mode, data, size, settings);
          if (output) return soon(() => void callback(null, output));
          return convertLater(convert, mode, lastingInput(mode, data), settings, callback);
        }
      }
      fallBack(convert, undefined, data, ...rest);
    });
  });
HOST["node:zlib.crc32"] = function crc32(data, start = 0) {
  return (typeof data === "string" || $is(data, "typed")) && typeof start === "number" && start === start >>> 0
    ? nativeNumber(Native.codecChecksum, bytesOf(data), start)
    : numberOnly(onBytes(crc32, undefined, data, start));
};
