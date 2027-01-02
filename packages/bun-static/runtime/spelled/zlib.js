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
/** For calls of an encoder that come one at a time, and also take a few milliseconds at most. */
const mostLoneInput = (mode, { level }) => (mode > BROTLI ? 2 ** 11 : numberOnly(level) > 6 ? 2 ** 16 : 2 ** 18);
const triedOutput = (mode, data, settings, most) =>
  converted(mode, data, settings, most, isEncoder(mode) || numberOnly(settings.windowBits) % 15 > 0);
/** What calls have done since tasks last ran, in bytes of a decoder's output. */
let codecWork = 0;
function convertedNow(mode, data, size, settings) {
  const isShort = size <= mostShortInput(mode);
  const isAlone = !codecWork && !waitingCalls && isEncoder(mode) && size <= mostLoneInput(mode, settings);
  const hasTime = isAlone || (codecWork < QUICK_OUTPUT && !quickJobs.length && mayBeQuick(mode, size));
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

/** See codecPlainJob in StaticCompression.cpp. "receive" has to keep the output alive. */
function convertOnThread(mode, data, output, settings, mostGrowing, mostClaimed, receive) {
  "use shared";
  const input = isEncoder(mode) ? dataToWrite(data, undefined) : bytesOf(data);
  const { level, memLevel, strategy, windowBits, chunkSize } = settings;
  const most = mostOutput(numberOnly(settings.maxOutputLength));
  fileJobs.set((lastFileJob = (lastFileJob + 1) | 0), receive);
  lentToJobs.set(lastFileJob, input);
  // prettier-ignore
  [lastFileJob, Native.codecPlainJob, 0, 0, mode, windowBits, level, memLevel, strategy, chunkSize, most, $min(mostGrowing, most) >>> 0, $min(mostClaimed, most) >>> 0]
    .forEach((x, n) => $c_native_number(n & 15, numberOnly(x)));
  expectReply(
    typeof input === "string"
      ? $c_native_call_on_text(Native.startPlainComputation | 0, 13, 2, input)
      : $c_native_call_on(Native.startPlainComputation | 0, 13, 2, input, 3, output),
  );
}

// The long jobs that are ahead of their callbacks share a budget of memory. One that takes more than that runs alone.

let [memoryLeft, memoryUsed, measuredUntil] = [0, 0, 0];
function measureMemory() {
  "use shared";
  const now = $c_sys_clock(1);
  if (now < measuredUntil) return;
  ((memoryLeft = nativeNumber(Native.roomAndUse)), (memoryUsed = $c_native_take_number(1)), (measuredUntil = now + 1));
}
const BUDGET = 2 ** 25;
/** Its stack, and what malloc keeps for it. */
const ROOM_FOR_THREAD = 2 ** 23;
const needOfEncoder = (mode, size) => 2 * size + (mode > BROTLI ? 2 ** 22 + 12 * $min(size, 2 ** 23) : 2 ** 19);
/** Beside whatever the program does meanwhile. */
const hasRoomToEncode = (mode, size) => 4 * (ROOM_FOR_THREAD + needOfEncoder(mode, size)) < memoryLeft;
/** As "lastExpansion", but no guess. Zero if it is not known. */
let knownExpansion = 0;
const ALL_SHARES = 1024;
/** With ample memory, at least four encoders run at once, and at most four decoders. */
function sharesOfJob(mode, size) {
  "use shared";
  const length = isEncoder(mode) ? size : size * knownExpansion || Infinity;
  const need = isEncoder(mode) ? needOfEncoder(mode, size) : 4 * length;
  const usual = isEncoder(mode)
    ? $min((mode > BROTLI ? need / 2 : size) / BUDGET, mode > BROTLI ? 1 / 4 : 1 / 8)
    : $max(length / BUDGET, 1 / 4);
  return 1 + (($min($max(usual, (8 * (need + ROOM_FOR_THREAD)) / memoryLeft), 1) * (ALL_SHARES - 1)) | 0);
}
/** Each returns whether it has started. */
const longJobs = [];
let takenShares = 0;
function startLongJobs() {
  if (longJobs.length) measureMemory();
  while (longJobs.length && $at(longJobs, 0)()) $shift(longJobs);
}

/** A stream may take them, and "keepAttached" does nothing. */
const copiesInputs = () => !__open && __mentions.byteStreams;
/** Of the calls of "convertLater" that have no answer yet. */
let [waitingCalls, waitingInput, usedWithoutCalls] = [0, 0, 0];
/** Of the results of "encodedForRoom" that wait for their callbacks, and have saved little. */
let waitingOutput = 0;
/** If a thread would lack memory, or the program makes inputs faster than they go, an encoder works before the call returns. */
function encodedForRoom(mode, data, size, settings) {
  "use shared";
  measureMemory();
  if (!waitingCalls) usedWithoutCalls = memoryUsed;
  if (copiesInputs() && size > HUGE && waitingInput + size > $min(BUDGET, memoryLeft / 8))
    return converted(mode, data, settings);
  if (!isEncoder(mode) || waitingOutput > BUDGET / 4) return;
  const ofThreads = mode > BROTLI ? $min(2 * BUDGET, memoryLeft / 8) : 0;
  const piled = memoryUsed ? $min(waitingInput, memoryUsed - usedWithoutCalls - ofThreads) : waitingInput;
  if (hasRoomToEncode(mode, size) && piled < memoryLeft / 8 && (piled < BUDGET || waitingCalls < 16)) return;
  const output = converted(mode, data, settings);
  const length = output && output.length > $max(SHORT_OUTPUT, size / 2) ? output.length : 0;
  if (length) ((waitingOutput += length), soon(() => void (waitingOutput -= length)));
  return output;
}

/** In Bun, a thread reads a longer input, so the program cannot change that behind the call. */
function lastingInput(mode, data) {
  // This may throw.
  if (typeof data === "string")
    return data.length <= HUGE ? data : isEncoder(mode) ? dataToWrite(data, undefined) : bytesOf(data);
  const bytes = bytesOf(data);
  if (bytes.length > mostShortInput(mode) && !copiesInputs()) return bytes;
  const copy = $typed("Buffer", bytes.length);
  return (copy.set(bytes), copy);
}
function convertLater(convert, mode, input, settings, callback) {
  addCodecJob(mode, input, settings, (output, lacksRoom) => {
    if (output) return void callback(null, output);
    if (lacksRoom) return void callback(errorWithoutRoom());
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
function errorWithoutRoom() {
  "use shared";
  const error = new Error("Out of memory");
  return ((error.errno = -4), (error.code = "Z_MEM_ERROR"), error);
}
/** Calls back with the output, or else with whether the engine would have no room for it either. */
function addCodecJob(mode, input, settings, done) {
  "use shared";
  const [size, release] = [input.length, keepAttached(input, () => {}, true)];
  let result;
  let [shares, exactLength, lacksRoom] = [0, -1, false];
  (waitingCalls++, (waitingInput += size));
  const answer = inCurrentContext(() => {
    const output = result;
    // This closure may be old by now.
    result = undefined;
    (waitingCalls--, (waitingInput -= size), release(0));
    const isAtLimit = lacksRoom && nativeNumber(Native.isMemoryLimited) === 1;
    done(output, isAtLimit && nativeNumber(Native.roomAndUse) < exactLength + 2 ** 28);
  });
  const finish = () => {
    takenShares -= shares;
    // The next one may need the memory of this result.
    shares < ALL_SHARES ? startLongJobs() : soonWithoutContext(startLongJobs);
    answer();
  };
  const encodeOnLoop = () => {
    result = converted(mode, input, settings);
    ((lacksRoom = !result && size < 2 ** 27 && settings.maxOutputLength === NO_LIMIT), finish());
  };
  const fill = () => {
    if ((lacksRoom = !$c_has_room_for_bytes(exactLength >>> 0))) return finish();
    const output = (result = $typed("Buffer", exactLength >>> 0));
    convertOnThread(mode, input, output, settings, 0, 0, count => {
      if (!count || $c_native_take_number(0) !== exactLength) result = undefined;
      soonWithoutContext(finish);
    });
  };
  const receive = count => {
    const length = count ? $c_native_take_number(0) : 0;
    result = count < 3 ? takeOutput(count) : undefined;
    if (length > numberOnly(settings.maxOutputLength)) result = undefined;
    if (!isEncoder(mode)) knownExpansion = lastExpansion = length / (size || 1);
    // An encoder may have lacked memory that only the loop can free.
    const triesAgain = !result && (isEncoder(mode) ? nativeNumber(Native.isMemoryLimited) === 1 : count > 0);
    if (!triesAgain) return soonWithoutContext(finish);
    ((exactLength = length), (takenShares -= shares), longJobs.unshift(start), soonWithoutContext(startLongJobs));
  };
  const begin = () => {
    const isAlone = shares === ALL_SHARES;
    const [expected, part] = [size * knownExpansion, memoryLeft / (isAlone ? 5 : 32)];
    // To decode long runs twice takes less time than the pages of an output that grows.
    const countsFirst = expected > part || (expected > 2 * BUDGET && knownExpansion > 100);
    const mostGrowing = isEncoder(mode) ? Infinity : countsFirst ? 0 : isAlone ? part : $min(part, BUDGET + expected);
    const mostClaimed = $min(isAlone ? Infinity : part, 2 ** 30 - 1);
    convertOnThread(mode, input, $typed("Buffer", 0), settings, mostGrowing, mostClaimed, receive);
  };
  const start = () => {
    shares = exactLength < 0 ? sharesOfJob(mode, size) : ALL_SHARES;
    if (takenShares + shares > ALL_SHARES) return false;
    takenShares += shares;
    if (exactLength < 0 && (!isEncoder(mode) || hasRoomToEncode(mode, size))) begin();
    else soonWithoutContext(isEncoder(mode) ? encodeOnLoop : fill);
    return true;
  };
  if (!mayBeQuick(mode, size)) return void ($push(longJobs, start), startLongJobs());
  $push(quickJobs, () => {
    result = mayBeQuick(mode, size) ? triedOutput(mode, input, settings, QUICK_OUTPUT) : undefined;
    result ? answer() : ($push(longJobs, start), startLongJobs());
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
          const output = convertedNow(mode, data, size, settings) ?? encodedForRoom(mode, data, size, settings);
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
