// What JavaScript's own objects answer to, beside what every object does. The library may lack some of it. `Map.` is the class itself.
const IN_BYTES = ["Int8", "UInt8", "Uint8", "Float", "Double", ..."Int UInt Uint Int16 UInt16 Uint16 Int32 UInt32 Uint32 BigInt64 BigUInt64 BigUint64 Float Double".split(" ").flatMap<string>(each => [each + "BE", each + "LE"])];
const KNOWN = `
string: length anchor big bold blink fixed fontcolor fontsize italics link small strike sub sup at charAt charCodeAt codePointAt concat endsWith
  includes indexOf isWellFormed lastIndexOf localeCompare match matchAll normalize padEnd padStart repeat replace replaceAll search slice split
  startsWith substr substring toLocaleLowerCase toLocaleUpperCase toLowerCase toUpperCase toWellFormed trim trimEnd
  trimLeft trimRight trimStart @@iterator
number: toExponential toFixed toPrecision boolean: bigint: @@toStringTag symbol: description @@toPrimitive @@toStringTag
function: length name prototype apply arguments bind call caller @@hasInstance
Array: length at concat copyWithin entries every fill filter find findIndex findLast findLastIndex flat flatMap forEach includes indexOf join keys lastIndexOf map pop push
  reduce reduceRight reverse shift slice some sort splice toReversed toSorted toSpliced unshift values with @@iterator @@unscopables
RegExpMatchArray: Array index input groups indices
$View: length BYTES_PER_ELEMENT buffer byteLength byteOffset at copyWithin entries every fill filter find findIndex findLast findLastIndex forEach includes indexOf join keys
  lastIndexOf map reduce reduceRight reverse set setFromBase64 setFromHex slice some sort subarray toBase64 toHex toReversed toSorted values with @@iterator
  @@toStringTag
Buffer: compare copy equals inspect offset parent swap16 swap32 swap64 toJSON write @@species @@@inspect
  ${["ascii", "base64", "base64url", "hex", "latin1", "ucs2", "utf16le", "utf8"].map(each => each + "Slice " + each + "Write").join(" ")}
  ${IN_BYTES.map(each => "read" + each + " write" + each).join(" ")} readBigInt64 readBigUInt64 readInt16 readInt32 writeUInt16 writeUInt32 writeUint16 writeUint32
ArrayBuffer: byteLength detached maxByteLength resizable resize slice transfer transferToFixedLength @@toStringTag
DataView: buffer byteLength byteOffset @@toStringTag
  ${"Int8 Uint8 Int16 Uint16 Int32 Uint32 Float16 Float32 Float64 BigInt64 BigUint64".split(" ").map(each => "get" + each + " set" + each).join(" ")}
Map: size clear delete entries forEach get getOrInsert getOrInsertComputed has keys set values @@iterator @@toStringTag
Set: size add clear delete difference entries forEach has intersection isDisjointFrom isSubsetOf isSupersetOf keys symmetricDifference union
  values @@iterator @@toStringTag
WeakMap: delete get getOrInsert getOrInsertComputed has set @@toStringTag WeakSet: add delete has @@toStringTag WeakRef: deref @@toStringTag
Date: getDay getTime getTimezoneOffset getUTCDay getYear setTime setYear toDateString toGMTString toISOString toJSON toLocaleDateString
  toLocaleString toLocaleTimeString toString toTemporalInstant toTimeString toUTCString @@toPrimitive
  ${"FullYear Month Date Hours Minutes Seconds Milliseconds".split(" ").map(each => `get${each} getUTC${each} set${each} setUTC${each}`).join(" ")}
RegExp: lastIndex compile dotAll exec flags global hasIndices ignoreCase multiline source sticky test unicode unicodeSets @@match @@matchAll
  @@replace @@search @@split
Promise: catch finally then @@toStringTag Timeout: _destroyed _idleStart _idleTimeout _onTimeout _repeat close hasRef ref refresh unref @@dispose
  @@toPrimitive @@toStringTag Immediate: _destroyed hasRef ref unref @@dispose @@toPrimitive @@toStringTag
Generator: next return throw chunks drop every filter find flatMap forEach includes join map reduce some take toArray windows @@dispose
  @@iterator @@toStringTag
AsyncGenerator: next return throw @@asyncDispose @@asyncIterator @@toStringTag AsyncIterator: @@asyncDispose @@asyncIterator
Iterator: chunks drop every filter find flatMap forEach includes join map reduce some take toArray windows @@dispose @@iterator @@toStringTag
Iterator.: concat from zip zipKeyed
Event: type target currentTarget eventPhase cancelBubble bubbles cancelable defaultPrevented composed timeStamp srcElement returnValue isTrusted
  composedPath stopPropagation stopImmediatePropagation preventDefault initEvent NONE CAPTURING_PHASE AT_TARGET BUBBLING_PHASE @@toStringTag
CustomEvent: detail initCustomEvent type target currentTarget eventPhase cancelBubble bubbles cancelable defaultPrevented composed timeStamp
  srcElement returnValue isTrusted composedPath stopPropagation stopImmediatePropagation preventDefault initEvent NONE CAPTURING_PHASE AT_TARGET
  BUBBLING_PHASE @@toStringTag
Blob: arrayBuffer bytes delete exists formData image json lastModified name size slice stat stream text type unlink write writer @@toStringTag
File: arrayBuffer bytes delete exists formData image json lastModified name size slice stat stream text type unlink write writer @@toStringTag
Headers: append delete get getAll has set entries keys values forEach toJSON count getSetCookie @@iterator @@toStringTag
Request: arrayBuffer blob body bodyUsed bytes cache clone credentials destination formData headers integrity json method mode redirect referrer
  referrerPolicy signal text textStream url @@toStringTag
Response: arrayBuffer blob body bodyUsed bytes clone formData headers json ok redirected status statusText text textStream type url @@toStringTag
FormData: append delete get getAll has set entries keys values forEach toJSON length @@iterator @@toStringTag
TextEncoder: encode encodeInto encoding @@toStringTag TextDecoder: decode encoding fatal ignoreBOM @@toStringTag
EventEmitter: _events _eventsCount _maxListeners addListener emit eventNames getMaxListeners listenerCount listeners off on once prependListener
  prependOnceListener rawListeners removeAllListeners removeListener setMaxListeners
EventTarget: addEventListener dispatchEvent removeEventListener @@toStringTag AbortSignal: aborted onabort reason throwIfAborted
  addEventListener dispatchEvent removeEventListener @@toStringTag
AbortController: abort signal @@toStringTag EventTarget.: Body:
URL: hash host hostname href origin password pathname port protocol search searchParams toJSON username @@toStringTag
URLSearchParams: append delete entries forEach get getAll has keys length set size sort toJSON values @@iterator @@toStringTag
Error: name message cause stack line column originalLine originalColumn sourceURL AggregateError: errors SuppressedError: error suppressed
SystemError: code dest errno fd path syscall EvalError: RangeError: ReferenceError: SyntaxError: TypeError: URIError:
Error.: appendStackTrace captureStackTrace isError prepareStackTrace stackTraceLimit Map.: groupBy @@species Set.: @@species
AggregateError.: EvalError.: RangeError.: ReferenceError.: SuppressedError.: SyntaxError.: TypeError.: URIError.: WeakMap.: WeakSet.:
Promise.: all allSettled any race reject resolve try withResolvers @@species Date.: now parse UTC
Array.: from fromAsync isArray of @@species Boolean.: Function.: BigInt.: asIntN asUintN String.: fromCharCode fromCodePoint raw WeakRef.:
Object.: assign create defineProperties defineProperty entries freeze fromEntries getOwnPropertyDescriptor getOwnPropertyDescriptors
  getOwnPropertyNames getOwnPropertySymbols getPrototypeOf groupBy hasOwn is isExtensible isFrozen isSealed keys preventExtensions seal setPrototypeOf values
Number.: EPSILON MAX_SAFE_INTEGER MAX_VALUE MIN_SAFE_INTEGER MIN_VALUE NaN NEGATIVE_INFINITY POSITIVE_INFINITY isFinite isInteger isNaN isSafeInteger
  parseFloat parseInt $View.: BYTES_PER_ELEMENT from fromBase64 fromHex of @@species ArrayBuffer.: isView @@species
Math.: E LN2 LN10 LOG2E LOG10E PI SQRT1_2 SQRT2 abs acos asin atan acosh asinh atanh atan2 cbrt ceil clz32 cos cosh exp expm1 floor fround
  hypot log log10 log1p log2 max min pow random round sign sin sinh sqrt tan tanh trunc imul f16round sumPrecise
JSON.: parse stringify isRawJSON rawJSON Reflect.: apply construct defineProperty deleteProperty get getOwnPropertyDescriptor getPrototypeOf
  has isExtensible ownKeys preventExtensions set setPrototypeOf
console.: debug error log info warn clear dir dirxml table trace assert count countReset profile profileEnd time timeLog timeEnd timeStamp
  takeHeapSnapshot group groupCollapsed groupEnd record recordEnd screenshot write Console _stdout _stderr @@asyncIterator
Function.: Boolean.: Set.: @@species WeakMap.: WeakSet.: WeakRef.: Proxy.: revocable DataView.: BYTES_PER_ELEMENT URL.: parse canParse createObjectURL revokeObjectURL URLSearchParams.: TextEncoder.: TextDecoder.: AbortSignal.: abort timeout any AbortController.: Event.: NONE CAPTURING_PHASE AT_TARGET BUBBLING_PHASE EventTarget.: Response.: error json redirect Request.: Headers.: Blob.: SharedArrayBuffer.: @@species FinalizationRegistry.:
Symbol.: for keyFor hasInstance isConcatSpreadable asyncIterator iterator match matchAll replace search species split toPrimitive toStringTag unscopables dispose asyncDispose
RegExp.: input $_ multiline $* lastMatch $& lastParen $+ leftContext $\` rightContext $' $1 $2 $3 $4 $5 $6 $7 $8 $9 escape @@species
Buffer.: alloc allocUnsafe allocUnsafeSlow byteLength compare concat copyBytesFrom from isBuffer isEncoding poolSize BYTES_PER_ELEMENT fromBase64 fromHex of @@species
process.: _eval _getActiveHandles _getActiveRequests _kill _linkedBinding _preload_modules _rawDebug _tickCallback abort allowedNodeEnvironmentFlags loadEnvFile finalization arch argv argv0 assert availableMemory binding browser channel chdir config connected constrainedMemory cpuUsage threadCpuUsage cwd debugPort disconnect dlopen emitWarning env execArgv execPath execve exit exitCode _fatalException features getActiveResourcesInfo getBuiltinModule hasUncaughtExceptionCaptureCallback hrtime isBun kill mainModule memoryUsage moduleLoadList nextTick openStdin pid platform ppid reallyExit ref release report resourceUsage revision send setSourceMapsEnabled setUncaughtExceptionCaptureCallback stderr stdin stdout title umask unref uptime version versions getegid geteuid getgid getgroups getuid setegid seteuid setgid setgroups initgroups setuid _exiting _debugEnd _debugProcess _startProfilerIdleNotifier _stopProfilerIdleNotifier @@toStringTag addListener on once prependListener prependOnceListener removeListener off removeAllListeners emit eventNames listenerCount listeners rawListeners setMaxListeners getMaxListeners
navigator.: userAgent platform hardwareConcurrency @@toStringTag
performance.: now timeOrigin timing onresourcetimingbufferfull toJSON getEntries getEntriesByType getEntriesByName clearResourceTimings setResourceTimingBufferSize mark clearMarks measure clearMeasures markResourceTiming @@toStringTag addEventListener removeEventListener dispatchEvent
crypto.: getRandomValues randomUUID timingSafeEqual subtle @@toStringTag
Atomics.: add and compareExchange exchange isLockFree load notify or store sub wait xor pause waitAsync @@toStringTag
Intl.: getCanonicalLocales supportedValuesOf Collator DateTimeFormat DisplayNames DurationFormat ListFormat Locale NumberFormat PluralRules RelativeTimeFormat Segmenter @@toStringTag
Bun.: $ Archive ArrayBufferSink Cookie CookieMap CryptoHasher FFI FetchSession FileSystemRouter Glob Image MD4 MD5 ModuleGraph SHA1 SHA224 SHA256 SHA384 SHA512 SHA512_256 JSONC JSON5 JSONL markdown TOML XML YAML Transpiler embeddedFiles S3Client s3 CSRF allocUnsafe argv build concatArrayBuffers connect cron cwd color deepEquals deepMatch deflateSync diff dns enableANSIColors env escapeHTML fetch file fileURLToPath gc generateHeapSnapshot gunzipSync gzipSync hash indexOfLine inflateSync inspect isMainThread isStandaloneExecutable jest listen udpSocket main mmap nanoseconds openInEditor origin version_with_sha password pathToFileURL peek plugin randomUUIDv7 randomUUIDv5 readableStreamToArray readableStreamToArrayBuffer readableStreamToBytes readableStreamToBlob readableStreamToFormData readableStreamToJSON readableStreamToText registerMacro resolve resolveSync revision semver sql postgres SQL serve sha shrink sliceAnsi sleep sleepSync spawn spawnSync stderr stdin stdout stringWidth stripANSI wrapAnsi Terminal unsafe version WebView which RedisClient redis secrets write zstdCompressSync zstdDecompressSync zstdCompress zstdDecompress @@toStringTag
TypeError.: RangeError.: SyntaxError.: ReferenceError.: EvalError.: URIError.: AggregateError.:
`.split("\n").flatMap(line => line.trim().split(" "));

export function standardNames(): string {
  return KNOWN.join(" ");
}

/** Some methods have two names. */
export function otherNameOf(kind: string, name: string): string {
  if (name === "@@iterator" && ["Array", "$View", "Set", "Map"].includes(kind)) return kind === "Map" ? "entries" : "values";
  if (kind === "Buffer") return name === "toLocaleString" ? "toString" : name.replace("Uint", "UInt");
  if (kind === "string") return name === "trimLeft" ? "trimStart" : name === "trimRight" ? "trimEnd" : name;
  return kind === "Set" && name === "keys" ? "values" : kind === "Date" && name === "toGMTString" ? "toUTCString" : name;
}

/** By how many arguments they look at */
const LOOK_AT = [
  "entries keys values pop reverse shift toReversed isWellFormed toWellFormed toLowerCase toUpperCase trim trimStart trimEnd valueOf clear deref toArray toISOString toUTCString toDateString toTimeString toJSON",
  "at flat join sort toSorted charAt charCodeAt codePointAt match matchAll normalize repeat search toLocaleLowerCase toLocaleUpperCase toExponential toFixed toPrecision delete get has add union intersection difference symmetricDifference isSubsetOf isSupersetOf isDisjointFrom exec test catch finally next return throw take drop setTime setMilliseconds setUTCMilliseconds setDate setUTCDate",
  "every filter find findIndex findLast findLastIndex flatMap forEach includes indexOf lastIndexOf map reduce reduceRight slice some with endsWith startsWith padEnd padStart replace replaceAll split substr substring set getOrInsert getOrInsertComputed subarray then setSeconds setUTCSeconds setMonth setUTCMonth",
  "copyWithin fill localeCompare setMinutes setUTCMinutes setFullYear setUTCFullYear",
  "setHours setUTCHours",
].map(line => line.split(" "));

/** It ignores what comes after that many arguments. */
export function isContentWith(maker: string, name: string, count: int): boolean {
  if (!"Array String Number Boolean Map Set WeakMap WeakSet WeakRef Date RegExp Promise Generator AsyncGenerator".split(" ").includes(maker)) return false;
  if (name === "toString" || (maker === "Date" && name.startsWith("get"))) return count >= (maker === "Number" ? 1 : 0);
  if (maker === "Generator" && count === 1 && name !== "reduce") return true;
  const most = LOOK_AT.findIndex(all => all.includes(name));
  return most >= 0 && count >= most;
}

export const WAYS_OF_ALL = ["toString", "toLocaleString", "valueOf"];

/** It does not leave that to `Object.prototype`. */
export function hasOwnWay(kind: string, name: string): boolean {
  const all = name === "valueOf" ? "string boolean symbol" : name === "toString" ? "Array $View Buffer string boolean symbol RegExp URL URLSearchParams" : "Array $View Buffer";
  return (all + " number bigint Date").split(" ").includes(kind) || isStandard(kind, " ");
}

const PLAIN = " Object Function Array Number String Boolean Symbol BigInt Date RegExp Map Set WeakMap WeakSet WeakRef Error ArrayBuffer SharedArrayBuffer DataView URL URLSearchParams TextEncoder TextDecoder AbortController Event EventTarget Headers Request Response Blob File FormData Iterator DOMException ";

/** What the console shows for a class of the library. Empty if that is not known. */
export function titleInLibrary(name: string): string {
  if (name === "Promise") return "[Function: Promise]";
  if (PLAIN.includes(" " + name + " ")) return "[class " + name + "]";
  const above = name.endsWith("Error") ? "Error" : name.endsWith("Array") ? "TypedArray" : name === "Buffer" ? "Uint8Array" : name === "AbortSignal" ? "EventTarget" : "";
  return above === "" ? "" : "[class " + name + " extends " + above + "]";
}

export function kindOf(maker: string): string {
  return ["String", "Number", "Boolean", "BigInt", "Symbol"].includes(maker) ? maker.toLowerCase() : maker !== "Array" && maker.endsWith("Array") ? "$View" : maker;
}

/** What is not listed answers to everything. */
class Members {
  readonly names = new Set<string>();
}

const MEMBERS = new Map<string, Members>();

function sortOut(): void {
  let now = new Members();
  for (const word of KNOWN) {
    if (word.endsWith(":")) now = new Members();
    if (word.endsWith(":") && !MEMBERS.has(word.slice(0, -1))) MEMBERS.set(word.slice(0, -1), now);
    else now.names.add(word);
  }
}

export function isStandard(kind: string, name: string): boolean {
  if (MEMBERS.size === 0) sortOut();
  return isAmong(kind, name);
}

/** Null if they are not listed */
export function membersOf(kind: string): string | null {
  if (MEMBERS.size === 0) sortOut();
  const all = MEMBERS.get(kind);
  return all === undefined || all.names.has("Array") ? null : [...all.names].join(" ");
}

function isAmong(kind: string, name: string): boolean {
  const all = MEMBERS.get(kind);
  return all === undefined || (all.names.has(name) && name !== "Array") || (all.names.has("Array") && isAmong("Array", name));
}

/** Where `length` or `name` is not what lib/usual has */
const FACES = new Map<string, string>([
  ["node-assert", " ok 0 fail 5 throws 1 doesNotThrow 1 rejects 1 doesNotReject 1 "],
  ["node-crypto", " randomFillSync 3 randomInt 2 "],
  ["node-events", " once 2 on 2 "],
  ["node-fs", " readlinkSync 2 realpathSync 2 rmdirSync 2 copyFileSync 3 accessSync 2 statSync 1 lstatSync 1 mkdtempSync 2 truncateSync 2 "],
  ["fs-callbacks", " fstat 3 ftruncate 1 mkdtemp 3 readlink 3 realpath 3 rmdir 3 "],
  ["node-fs-promises", " readFile 1 writeFile 1 appendFile 1 copyFile 4 access 3 readdir 3 mkdir 3 mkdtemp 3 rmdir 2 unlink 2 rename 3 realpath 3 readlink 3 chmod 3 symlink 4 link 3 truncate 3 open 1 "],
  ["node-querystring", " unescapeBuffer 2 unescape 2qsUnescape escape 1qsEscape "],
  ["node-timers-promises", " setImmediate 1 "],
  ["node-url", " domainToASCII 1domainToAscii format 2urlFormat "],
  ["node-util", " inspect 2 isDeepStrictEqual 3jsFunctionIsDeepStrictEqual "],
]);

/** The two, for a function of Node */
export function faceInNode(path: string, name: string, length: int): [int, string] | null {
  const file = path.slice(path.lastIndexOf("/") + 1, -3), all = FACES.get(file) ?? "", at = all.indexOf(" " + name + " ") + name.length + 2;
  if (!path.includes("/lib/usual/") || !(file.startsWith("node-") || file === "fs-callbacks" || file === "ciphers") || name === "" || name.startsWith("$")) return null;
  if (file.startsWith("node-path")) return [name === "matchesGlob" ? 2 : 1, "bound " + name];
  return at === name.length + 1 ? [length, name] : [all.charCodeAt(at) - 48, all.slice(at + 1, all.indexOf(" ", at)) || name];
}
