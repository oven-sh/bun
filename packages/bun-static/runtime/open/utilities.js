// The rest of the language and of the small host APIs, for a program with the system library. See system/fallbacks.js for the other half.

/** Gives the library a chance at a request. It returns the operands to leave that to the engine. */
function withoutEngine(operation, values) {
  "use shared";
  const isCall = operation === "call" || operation === "read";
  const f = isCall ? values[0] : operation === "construct" && values[0] === values[1] && values[0];
  return typeof f === "function" && isBuiltin(f)
    ? SYSTEM_HOOKS.fallbacks()[isCall ? "call" : "construct"](values)
    : values;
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
  const pattern = new Pattern("", flags);
  [pattern.source, pattern.error] = [source, NOT_COMPILED];
  return pattern;
}
function finishPattern(pattern) {
  "use shared";
  if (pattern.error !== NOT_COMPILED) return;
  const [source, flags] = [sourceForYarr(pattern), pattern.flags];
  const code = new Int32Array(7 + (source.length >> 1));
  if (!$c_re_compile(code, source, flags))
    throw new SyntaxError("Invalid regular expression: regular expression too large");
  [pattern.code, pattern.groups, pattern.error] = [code, code[0] | 0, ""];
  let at = -1;
  while ((at = source.indexOf("(?<", at + 1)) >= 0 && "=!".includes(source.charAt(at + 3)));
  if (at < 0) return;
  const compiler = new PatternCompiler(source, flags);
  compiler.findGroups();
  compiler.names.forEach((name, n) => name.includes("\\") && (compiler.names[n] = ask("this group name", name)));
  if (compiler.names.length) pattern.names = compiler.names;
}
const foreignPattern = (source, flags) => new RegExp(source, flags);

// Dates

/** Only the engine follows a change of the zone. */
const hasOtherZone = () =>
  __mentions.timeZone
    ? (engineLeads && $c_host_has_other_zone()) ||
      changes.some(change => change[0] === "environment" && change[1] === "TZ")
    : __mentions.loadsEnvironment && !!environment && environment.TZ !== firstZone();

// Hashes. The state is always static, and the engine only gets a stream in front of it.

const hasMovedToEngine = () => false;
const keepsInputOfHashes = () => false;
const prepareForEngine = hash => makeSlot(hash, streamOfHash);
function copyOfHash(hash) {
  "use shared";
  const copy = $create(hash.$$outer ? $fold(hashPrototype, "Hmac") : $fold(hashPrototype, "Hash"));
  copy.$$algorithm = hash.$$algorithm;
  copy.$$context = new Uint8Array(contextOf(hash));
  copy.$$outer = hash.$$outer && new Uint8Array(hash.$$outer);
  copy.$$finished = false;
  return prepareForEngine(copy);
}
function streamOfHash() {
  const real = engine(
    "callMember",
    "node:crypto",
    this.$$outer ? "createHmac" : "createHash",
    "md5",
    this.$$outer && "",
  );
  const { update, digest } = this;
  const members = {
    update: (data, encoding) => $call(update, this, data, encoding),
    digest: encoding => $call(digest, this, encoding),
    _transform: (data, encoding, done) => ($call(update, this, data, encoding), done()),
    _flush: done => done(null, $call(digest, this.$$outer ? this : copyOfHash(this))),
  };
  for (const key in members) Object.defineProperty(real, key, hidden(members[key]));
  for (const type of EventEmitter.prototype.eventNames.call(this))
    for (const f of this.rawListeners(type)) real.on(type, f);
  for (const key of ["_events", "_eventsCount"]) delete this[key];
  return ($c_dyn_set_prototype(objectOnly(this), real), real);
}
HOST["node:crypto.Hash.prototype"].copy = function copy(options) {
  if (($runtimeOnly(), $is(this, "host"))) return forward(copy, this, options);
  if (options?.outputLength !== undefined && options.outputLength !== this.$$algorithm)
    engine("callMember", "node:crypto", "createHash", "md5", { outputLength: 1 });
  return copyOfHash(this);
};

// Shared memory. The engine's buffer has the same bytes.

const isSharedBuffer = x => $is(x, "object") && $hasOwn(x, "$$isShared");
const storageOf = view => ($is(view, "object") && $hasOwn(view, "$$words") ? view.$$words : view);
const kindOfBuffer = o => (isSharedBuffer(o) ? "shared" : "buffer");
function newSharedBuffer(length) {
  const buffer = $create(SharedArrayBuffer.prototype);
  buffer.$$bytes = $typed("Bytes", arrayLength(numberOnly(length)));
  return ((buffer.$$isShared = true), buffer);
}
implement(ArrayBuffer, {
  isView: x =>
    $is(x, "typed") ||
    ($is(x, "host")
      ? $c_host_view_size(idOf(x) | 0, 0) >= 0
      : $is(x, "object") && ($hasOwn(x, "$$view") || $hasOwn(x, "$$words"))),
});

// node:util

const hasTag = (x, tag) => !isProxy(x) && x[Symbol.toStringTag] === tag;
const iterates = (x, test) => $hasOwn(x, "$$map") && test(x.$$map);
for (const [kind, test] of Object.entries({
  ArrayBuffer: x => $hasOwn(x, "$$bytes") && !isSharedBuffer(x),
  SharedArrayBuffer: x => isSharedBuffer(x),
  ArgumentsObject: x => $is(x, "list") && !$is(x, "array"),
  AsyncFunction: x => typeof x === "function" && FUNCTION_PROTOTYPES.indexOf($prototypeOf(x)) % 2 === 1,
  GeneratorFunction: x => typeof x === "function" && FUNCTION_PROTOTYPES.indexOf($prototypeOf(x)) >= 2,
  GeneratorObject: x => $hasOwn(x, "$$frame"),
  MapIterator: x => iterates(x, isMap),
  SetIterator: x => iterates(x, isSet),
  WeakMap: x => $hasOwn(x, "$$weakMap"),
  WeakSet: x => $hasOwn(x, "$$weakSet"),
  ModuleNamespaceObject: x => !$prototypeOf(x) && hasTag(x, "Module"),
  External: () => false,
  CryptoKey: () => false,
  KeyObject: x => $hasOwn(x, "$$makeReal") && hasTag(x, "KeyObject"),
  Float16Array: () => false,
  TypedArray: x => $is(x, "typed") || $hasOwn(x, "$$words"),
  ...Object.fromEntries([
    ...["BigInt64Array", "BigUint64Array"].map(name => [
      name,
      x => $hasOwn(x, "$$words") && x[Symbol.toStringTag] === name,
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
  /** A date in local time, as if it were universal. */
  parseLocalDate: text => $c_date_parse($c_str_utf8(textOnly(text)), 1),
  timeOrigin: () => $c_sys_clock(0) - $c_sys_clock(1),
  sleep: time => void $c_sys_sleep(numberOnly(time)),
  collect: () => void (SYSTEM_HOOKS.loosen?.(), SYSTEM_HOOKS.beforeCollection?.(), releaseUnused(true)),
  /** The first key of a WeakSet that has not been collected. */
  firstKey: set => onTable(TABLE_FIRST, WEAK_SET_TABLE, set),
  newSharedBuffer: length => newSharedBuffer(length),
  sizeOfBuffer: o => ($is(o, "object") && $hasOwn(o, "$$bytes") ? o.$$bytes.length : undefined),
  /** The Int32Array behind an array of BigInts. */
  wordsOf: o => ($is(o, "object") && $hasOwn(o, "$$words") ? o.$$words : undefined),
  setWords: (o, words) => void (objectOnly(o).$$words = $any(words)),
  /** The bytes of a static typed array, or a copy of those of the engine's. */
  localBytes: x => localBytes(x, true),
  /** It stands for an object with native state. */
  isNative: o => $is(o, "host") || isBuiltin(o) || $hasOwn(o, "$$makeReal") || $hasOwn(o, "$$isCopied"),
  /** 0 while it is pending, 1 or 2 once it is fulfilled or rejected, and its result. */
  stateOfPromise: o => (o.$$state === FULFILLED ? [1, o.$$value] : o.$$state === REJECTED ? [2, o.$$reason] : [0]),
  partsOfProxy: o =>
    isProxy(o) && o !== environment && !$hasOwn(o, "$$words") && !$hasOwn(o, "$$primitive")
      ? [o.$$target, o.$$handler]
      : undefined,
});
