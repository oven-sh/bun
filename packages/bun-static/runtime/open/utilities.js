// The rest of the language and of the small host APIs, for a program with the system library. See system/fallbacks.js for the other half.

/** Gives the library a chance at a request. It returns the operands to leave that to the engine. */
function withoutEngine(operation, values) {
  "use shared";
  const isCall = operation === "call" || operation === "read";
  const f = isCall
    ? values[0]
    : operation === "construct" && (values[0] === values[1] || values[1] === SharedArrayBuffer) && values[1];
  return typeof f === "function" && isBuiltin(f)
    ? SYSTEM_HOOKS.fallbacks()[isCall ? "call" : "construct"](values)
    : isCall
      ? values
      : otherRequest(operation, values);
}
function ask(what, ...values) {
  "use single";
  "use rare";
  const found = SYSTEM_HOOKS.fallbacks().answer(what, ...values);
  if (found !== undefined) return `${found}`;
  const names = namesOfFunctions(values);
  (replayChanges(), beforeQuestion());
  engineLeads ? ($c_host_text("answer"), sendPrimitive(what)) : $c_host_text(what);
  for (const value of values) sendAsked(value, names);
  return answer();
}

// Patterns. static_tier/patterns.h has those that the build could not compile.

function sourceInImage(source, flags) {
  const recorded = source.length > 8192 && $c_re_recorded(textOnly(source), textOnly(flags));
  return $is(recorded, "array") ? textOnly(recorded[0]) : source;
}
function newPattern(source, flags) {
  const recorded = $c_re_recorded(textOnly(source), textOnly(flags));
  const known = $is(recorded, "array") && linkedPattern(recorded);
  if (known) return known;
  if (!$c_re_is_valid(source, flags)) throw new SyntaxError($c_re_problem(source, flags));
  $c_re_note_new(textOnly(source), textOnly(flags));
  return uncompiledPattern(textOnly(source), textOnly(flags));
}
function finishPattern(pattern) {
  "use shared";
  if (pattern.error !== NOT_COMPILED) return;
  const [source, flags] = [sourceForYarr(pattern), textOnly(pattern.flags)];
  // A source that has been rewritten is longer.
  const isShared = source.length > 128 && source.length === textOnly(pattern.source).length;
  const code = new Int32Array(isShared ? 7 : 7 + (source.length >> 1));
  if (!$c_re_compile(code, source, flags))
    throw new SyntaxError("Invalid regular expression: regular expression too large");
  [pattern.code, pattern.groups, pattern.error] = [code, code[0] | 0, ""];
  let at = -1;
  while ((at = source.indexOf("(?<", at + 1)) >= 0 && "=!".includes(source.charAt(at + 3)));
  if (at < 0) return;
  const compiler = new PatternCompiler(source, flags);
  compiler.findGroups();
  forEachName(compiler.names, (name, n) => name.includes("\\") && (compiler.names[n] = ask("this group name", name)));
  if (compiler.names.length) pattern.names = compiler.names;
}

// Dates

/** Only the engine follows a change of the zone. */
const hasOtherZone = () =>
  __mentions.timeZone || hasTakenZone
    ? (engineLeads && $c_host_has_other_zone()) ||
      changes.some(change => change[0] === "environment" && change[1] === "TZ")
    : __mentions.loadsEnvironment && !!environment && environment.TZ !== firstZone();

// Hashes are in hashes.js and system/crypto.js. A program without those has the engine's.
for (const name of ["createHash", "createHmac", "Hash.prototype", "Hmac.prototype"]) delete HOST[`node:crypto.${name}`];
/** Returns whether it has taken the data. A string counts as UTF-8. */
function addToDigest(state, size, data) {
  if (!$is(state, "typed")) return false;
  if (typeof data === "string") $c_bytes_hash_text(state, numberOnly(size) | 0, data);
  else if (hasHugeBytes && $is(data, "typed") && isHuge(data))
    for (let at = 0; at < data.length; at += 2 ** 24) addToDigest(state, size, data.subarray(at, at + 2 ** 24));
  else if ($is(data, "typed")) $c_bytes_hash(state, numberOnly(size) | 0, 1, data.$$size === 1 ? data : bytesOf(data));
  else return false;
  return true;
}

const PRIVATE_MAPS = Object.create(null);
for (const key of ["get", "set", "delete", "forEach", "size"])
  Object.defineProperty(PRIVATE_MAPS, key, Object.getOwnPropertyDescriptor(Map.prototype, key));

// Shared memory. The engine's buffer has the same bytes.

const isSharedBuffer = x => $is(x, "object") && $hasOwn(x, "$$isShared");
const unlessEmptyOrShared = x => ($is(x, "typed") && x.length > 0 && !isSharedBuffer(x.$$buffer) ? x : undefined);
function isHuge(x) {
  "use shared";
  "use rare";
  return $is(x, "typed")
    ? x.length * x.$$size > MAX_BYTES
    : $is(x, "object") && $hasOwn(x, "$$bytes") && x.$$bytes.length > MAX_BYTES;
}
function ownBytesBehind(x) {
  "use shared";
  if (!$is(x, "object")) return;
  if ($hasOwn(x, "$$view")) return unlessEmptyOrShared(x.$$view);
  if ($hasOwn(x, "$$bytes") && x.$$bytes.length && x.$$bytes.length <= MAX_BYTES && !isSharedBuffer(x))
    return new Uint8Array(x);
}
/** For cloneOf: a view, a buffer or a pattern. */
function cloneLeaf(x, copies) {
  "use shared";
  if (__mentions.vm) stopIfAsked();
  const copy = $is(x, "typed")
    ? cloneOfView(x, copies)
    : $prototypeOf(x) === ArrayBuffer.prototype && $hasOwn(x, "$$bytes") && !isSharedBuffer(x) && !x.$$detached
      ? cloneOfBytes(x.$$bytes)
      : $prototypeOf(x) === RegExp.prototype && $hasOwn(x, "$$pattern") && regExpLiteral(x.$$pattern);
  return copy ? ($call(MAP_SET, copies, x, copy), $any(copy)) : copies;
}
function cloneOfView(view, copies) {
  const C = VIEWS[view.$$kindOfArray];
  // An empty one may be detached.
  if (!C || !view.length) return;
  if (!view.$$buffer) return new C(view);
  const buffer = cloneOf(view.$$buffer, copies, 0);
  if (buffer !== copies) return new C(buffer, $c_bytes_offset(view, view.$$buffer.$$bytes), view.length);
}
function cloneOfBytes(bytes) {
  const copy = ownBuffer(bytes.length);
  return ($c_typed_move(copy.$$bytes, 0, bytes, 0, bytes.length, 1), copy);
}

const storageOf = view => ($is(view, "object") && $hasOwn(view, "$$words") ? view.$$words : view);
const kindOfBuffer = o => (isSharedBuffer(o) ? "shared" : "buffer");
function newSharedBuffer(length) {
  if (numberOnly(length) > HUGE) needRoomForBytes(numberOnly(length));
  const buffer = $create(SharedArrayBuffer.prototype);
  buffer.$$bytes = $typed("Bytes", arrayLength(numberOnly(length)));
  return ((buffer.$$isShared = true), buffer);
}
implement(ArrayBuffer, {
  isView: x =>
    $is(x, "typed") ||
    ($is(x, "host")
      ? $c_host_view_size(idOf(x) | 0, 2) >= 0
      : $is(x, "object") && ($hasOwn(x, "$$view") || $hasOwn(x, "$$words"))),
});

// node:util

/** It runs none of the program's code. */
function hasTag(x, tag) {
  for (let o = x; o && !isExotic(o); o = $prototypeOf(o)) {
    const flags = $c_dyn_flags(o, Symbol.toStringTag);
    if (flags >= 0) return flags < ACCESSOR && $c_dyn_own(o, Symbol.toStringTag) === tag;
  }
  return false;
}
/** The loader of src/loader.ts leaves its own extensible. Rollup freezes its imitations. */
const isBareNamespace = o => !($state(o) & CLOSED) || Object.values(NAMESPACES).includes(o);
/** The library marks the function that it gives to "crossesAs". */
const hasBrand = (x, brand) => __inParts && $hasOwn(x, "$$makeReal") && x.$$makeReal?.brand === brand;
const flavorOfFunction = x => (typeof x === "function" && !$hasOwn(x, "$$boundTarget") ? flavorOf(x) : 0);
const iterates = (x, test) => $hasOwn(x, "$$map") && test(x.$$map);
for (const [kind, test] of Object.entries({
  ArrayBuffer: x => $hasOwn(x, "$$bytes") && !isSharedBuffer(x),
  SharedArrayBuffer: x => isSharedBuffer(x),
  ArgumentsObject: x => $is(x, "list") && !$is(x, "array"),
  // Bun goes by the prototype, unless it is an async generator.
  AsyncFunction: x =>
    flavorOfFunction(x) === 3 ||
    (typeof x === "function" && !$hasOwn(x, "$$boundTarget") && $prototypeOf(x) === FUNCTION_PROTOTYPES[1]),
  GeneratorFunction: x => flavorOfFunction(x) >= 2,
  GeneratorObject: x => $hasOwn(x, "$$frame"),
  MapIterator: x => iterates(x, isMap),
  SetIterator: x => iterates(x, isSet),
  WeakMap: x => $hasOwn(x, "$$weakMap"),
  WeakSet: x => $hasOwn(x, "$$weakSet"),
  ModuleNamespaceObject: isNamespace,
  External: () => false,
  CryptoKey: x => hasBrand(x, "CryptoKey"),
  KeyObject: x => hasBrand(x, "KeyObject"),
  TypedArray: x => $is(x, "typed") || $hasOwn(x, "$$words"),
  ...Object.fromEntries([
    ...["BigInt64Array", "BigUint64Array", "Float16Array"].map(name => [
      name,
      x => $hasOwn(x, "$$words") && x.$$handler.name === name,
    ]),
    ..."Int8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float32 Float64"
      .split(" ")
      .map(name => [`${name}Array`, x => $is(x, "typed") && x.$$kindOfArray === `${name}Array`]),
    ...["String", "Number", "Boolean", "BigInt", "Symbol"].map(name => [
      `${name}Object`,
      x => typeof primitiveIn(x) === name.toLowerCase(),
    ]),
  ]),
})) {
  const f = x => ($runtimeOnly(), $is(x, "host") ? !!forward(f, undefined, x) : $is(x, "object") && test(x));
  HOST["node:util.types"][`is${kind}`] = Object.defineProperty(f, "name", { value: `is${kind}` });
}
HOST["node:util.isError"] = function isError(x) {
  if (($runtimeOnly(), $is(x, "host"))) return !!forward(isError, undefined, x);
  if (!$is(x, "object")) return false;
  if ($hasOwn(x, "$$error") || hasTag(x, "Error")) return true;
  const prototype = prototypeOf(x);
  return prototype === Error.prototype || ($is(prototype, "object") && $hasOwn(prototype, "$$error"));
};
for (const name of ["setTimeout", "setInterval", "setImmediate"])
  Object.defineProperty(HOST[name], PROMISIFIED, {
    get: () => (
      $runtimeOnly(),
      (knownModule("node:timers/promises") ?? engine("module", "node:timers/promises"))[name]
    ),
    enumerable: true,
  });
// Only the engine can make a context of an object, and it keeps the wrapper then.
HOST["node:vm.isContext"] = function isContext(o) {
  $runtimeOnly();
  return (
    (typeof o !== "object" || !o || $is(o, "host") || exposedIds.has(o) || $hasOwn(o, "$$real")) &&
    !!forward(isContext, undefined, o)
  );
};

Object.assign(SYSTEM, {
  hasOtherZone: () => hasOtherZone(),
  segmentSteps: (list, more) => new SegmentSteps(list, more),
  markSegments: o => ((objectOnly(o).$$segments = undefined), o),
  /** Whether it is the result of Intl.Segmenter's "segment" or a built-in iterator, whatever its prototype. */
  areSegmentsOrSteps: o =>
    $hasOwn(o, "$$segments") ||
    (($hasOwn(o, "$$index") || $hasOwn(o, "$$subject") || $hasOwn(o, "$$upstream")) && !!o.$$step),
  /** A date in local time, as if it were universal. */
  parseLocalDate: text => $c_date_parse($c_str_utf8(textOnly(text)), 1),
  timeOrigin: () => $c_sys_clock(0) - $c_sys_clock(1),
  sleep: time => void $c_sys_sleep(numberOnly(time)),
  collect: () =>
    void (SYSTEM_HOOKS.loosen?.(),
    SYSTEM_HOOKS.beforeCollection?.(),
    releaseUnused(true),
    SYSTEM_HOOKS.afterCollection?.()),
  /** Unlike that, it leaves what a WeakRef has shown in this turn. */
  collectFully: () => void $c_collect_all(),
  collectYoung: () => void $c_settle(),
  /** Once the engine has started, the timer of its collector calls the function. There is only one. */
  eachTickOfEngine: f => void (engineLeads ? engine("eachTick", f) : $push(changes, $any(["eachTick", f]))),
  usualLocale: () => usualLocale() || undefined,
  heapSize: () => 32768 * $c_dyn_used_pages(),
  /** Whatever has become of process.cwd. Undefined if only the engine knows. */
  directory: () => $c_sys_directory(),
  /** The first key of a WeakSet that has not been collected. */
  firstKey: set => onTable(TABLE_FIRST, WEAK_SET_TABLE, set),
  newSharedBuffer: length => newSharedBuffer(length),
  // See static_tier/parcels.h.
  writeParcel: (x, partsOf, handles, isCopy) =>
    $c_parcel_write(x, partsOf, listOnly(handles), Symbol.toStringTag, isCopy),
  readParcel: build => $c_parcel_read(build),
  contentsOf: buffer => $any(buffer.$$bytes),
  openWindow(handle) {
    const window = $typed("Bytes", 0);
    return $c_parcel_open_window(window, numberOnly(handle) | 0) ? $any(window) : undefined;
  },
  sharedBufferIn(window, offset, length, place) {
    const buffer = newSharedBuffer(0);
    // The engine may keep the bytes for longer than the buffer.
    buffer.$$bytes.$$window = $any(place);
    $c_parcel_view_window(buffer.$$bytes, window, numberOnly(offset) | 0, numberOnly(length) | 0);
    return ((buffer.$$sharedPlace = $any(place)), buffer);
  },
  /** The last argument of that. */
  placeOfShared: o => (isSharedBuffer(o) ? o.$$sharedPlace : undefined),
  sizeOfBuffer: o => ($is(o, "object") && $hasOwn(o, "$$bytes") ? o.$$bytes.length : undefined),
  /** A view has none until something asks for it. */
  knownBufferOf: view => ($is(view, "typed") ? view.$$buffer : undefined),
  isWasmBuffer: o => __mentions.wasm && $is(o, "object") && $hasOwn(o, "$$latestOfMemory"),
  isWasmInstance: o => __mentions.wasm && $is(o, "object") && $hasOwn(o, "$$wasmExports"),
  /** For bytes of a WebAssembly.Memory, a function that gives them again, though its growth has detached them. */
  followWasmBytes(bytes) {
    const latest = __mentions.wasm && $is(bytes, "typed") && bytes.$$buffer && bytes.$$buffer.$$latestOfMemory;
    if (!latest) return;
    const { byteOffset, byteLength } = bytes;
    return () => new Uint8Array(latest(), byteOffset, byteLength);
  },
  /** The Int32Array behind an array of BigInts. */
  wordsOf: o => ($is(o, "object") && $hasOwn(o, "$$words") ? o.$$words : undefined),
  /** The typed array behind a DataView. */
  viewedBy: o => ($is(o, "object") && $hasOwn(o, "$$view") ? o.$$view : undefined),
  isDetached: o => !!($is(o, "typed") ? o.$$buffer : o)?.$$detached,
  /** Without `isSigned`, its handler reads and writes the elements. */
  newView(target, handler, words, isSigned, makeReal) {
    const slots = $any([target, handler, words, isSigned, makeReal]);
    const view = $c_dyn_big_view(objectOnly(slots));
    if (view !== slots) return view;
    // There is no room for another shared shape.
    const proxy = newProxy(target, handler);
    return ((proxy.$$words = $any(words)), (proxy.$$isSigned = isSigned), makeSlot(proxy, makeReal));
  },
  /** Its buffer and its offset, whatever the program has done to their getters. */
  placeOfView(view) {
    const buffer = bufferOf(view);
    return [buffer, buffer.$$detached ? 0 : $c_bytes_offset(viewOnly(view), buffer.$$bytes)];
  },
  slotsOfView: o => [o.$$target, o.$$handler],
  linkView: (o, real) => void linkReal(objectOnly(o), $any(real)),
  addHiddenSlot: o => void (objectOnly(o).$$isUnusual = true),
  sortWords: (words, isSigned) => $c_typed_sort_words(viewOnly(words), isSigned ? 1 : 0),
  findWords: (words, low, high, from, step) =>
    $c_typed_find_words(viewOnly(words), low | 0, high | 0, from | 0, step > 0 ? 1 : -1),
  reverseWords: words => $c_typed_reverse_words(viewOnly(words)),
  joinWords: (words, isSigned) => $c_typed_join_words(viewOnly(words), isSigned ? 1 : 0),
  copyPair(to, at, from, fromAt) {
    if ($is(to, "typed") && $is(from, "typed") && to.$$size === 4 && from.$$size === 4)
      $c_typed_copy_pair(to, numberOnly(at) | 0, from, numberOnly(fromAt) | 0);
  },
  noteInstanceTest: f => $c_dyn_note_instance_test(objectOnly(f)),
  /** The bytes of a static typed array, or a copy of those of the engine's. */
  localBytes: x => localBytes(x, true),
  /** It is static, and its elements are numbers. */
  isTypedArray: x => $is(x, "typed"),
  /** These three throw for a detached one. */
  attachedView: x => attachedView(x),
  hexOf(x) {
    const bytes = attachedView(x);
    if (bytes.length > HUGE) needRoomToDecode(bytes, 0, bytes.length, "hex", true);
    return textOfBytes(bytes, 0, bytes.length, "hex");
  },
  base64Of(x, isURL, pads) {
    const bytes = attachedView(x);
    if (bytes.length > HUGE) needRoomToDecode(bytes, 0, bytes.length, "base64", true);
    return $c_bytes_digits(bytes, 0, bytes.length, isURL ? BASE64_URL : BASE64, pads ? 1 : 0);
  },
  /** Such an array, or one for a static ArrayBuffer or DataView, unless it is empty or shared. */
  ownBytesOf: x => ($is(x, "typed") ? unlessEmptyOrShared(x) : ownBytesBehind(x)),
  /** It keeps the members that Map.prototype starts with. */
  newPrivateMap: () => Object.setPrototypeOf(new Map(), PRIVATE_MAPS),
  /** None of its elements is an accessor. */
  isRegularArray: list => $is(list, "array") && $isRegular(list),
  /** For a spread or a pattern that does not hand the array to an iterator of the program's. */
  elementsOf(list) {
    if (!$is(list, "array") || $isUntouched(list)) return list;
    let n = 0;
    const next = () => (n < list.length ? { done: false, value: list[n++] } : { done: true, value: undefined });
    return { [Symbol.iterator]: () => ({ __proto__: null, next }) };
  },
  isMapIterator: HOST["node:util.types"].isMapIterator,
  isSetIterator: HOST["node:util.types"].isSetIterator,
  /** The count of the bytes of such an array, whatever it says of itself. */
  sizeOfView: x => ($is(x, "typed") ? x.length * x.$$size : 0),
  /** "ArrayBuffer.isView" does not know one that is too large to copy. */
  isHostViewAbove: (x, size) =>
    $is(x, "host") &&
    $c_host_view_size(idOf(x) | 0, 2) >= 0 &&
    $c_host_view_size(idOf(x) | 0, 0) >>> 0 > numberOnly(size),
  randomized: bytes => ($is(bytes, "typed") ? randomized(bytesOf(bytes)) : undefined),
  /** The size must be one that a static Buffer may have. */
  newBuffer(size) {
    const length = numberOnly(size) >>> 0;
    return (length > HUGE && needRoomForBytes(length), $typed("Buffer", length));
  },
  randomBelow: end => randomBelow(numberOnly(end)),
  /** It is no proxy, array, function or built-in, and has no accessors of its own. */
  hasOnlyData(o) {
    if (typeof o !== "object" || !o || $is(o, "list") || $is(o, "typed") || isExotic(o) || isBuiltin(o)) return false;
    const keys = ownKeys(o);
    for (let n = 0; n < keys.length; n++) if ($c_dyn_flags(o, keys[n]) & ACCESSOR) return false;
    return true;
  },
  // The digests of crypto.js, which it knows by their sizes. They are faster than those of "$sys".
  /** Its state is large enough for those too. */
  startDigest(size) {
    const state = new Uint8Array(256);
    return ($c_bytes_hash(state, numberOnly(size) | 0, 0, state), state);
  },
  addToDigest: (state, size, data) => addToDigest(state, size, data),
  endDigest: (state, size) => ($is(state, "typed") ? digestOf(state, numberOnly(size) | 0) : undefined),
  /** It leaves the bytes as they are for an encoding that is not one. */
  inEncoding: (bytes, encoding) => ($is(bytes, "typed") ? inEncoding(bytes, encoding) : bytes),
  /** It stands for an object with native state. */
  isNative(o) {
    // "inspect" asks this of each object, and may come to the same ones without end.
    stopIfLate();
    return $is(o, "host") || isBuiltin(o) || $hasOwn(o, "$$makeReal") || $hasOwn(o, "$$isCopied");
  },
  /** Whether it is an ordinary object of the engine, of any class. */
  isHostRecord: o => kindOfHost(o) === HostKind.RECORD,
  /** 0 while it is pending, 1 or 2 once it is fulfilled or rejected, and its result. */
  stateOfPromise: o => (o.$$state === FULFILLED ? [1, o.$$value] : o.$$state === REJECTED ? [2, rejectionOf(o)] : [0]),
  partsOfProxy: o =>
    isProxy(o) && o !== environment && !$hasOwn(o, "$$words") && !$hasOwn(o, "$$primitive")
      ? [o.$$target, o.$$handler]
      : undefined,
});
