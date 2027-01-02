// Host APIs that packages use while they initialize, or once for each character. Each would otherwise start the engine.

const warnedCodes = new Set();
/** The engine's modules warn under Node's codes too, and only the first warning counts. */
const claimsCode = code =>
  !code.startsWith("DEP0") || (engineLeads ? engine("claimWarning", code) : (tellEngine("claimWarning", code), true));
Object.assign(HOST["node:util"], {
  deprecate: function deprecate(f, message, code) {
    if (typeof f !== "function" || (code !== undefined && typeof code !== "string"))
      return ($runtimeOnly(), forward(deprecate, undefined, f, message, code));
    let hasWarned = false;
    const deprecated = function (...args) {
      if (!hasWarned && !process.noDeprecation) {
        hasWarned = true;
        if (code === undefined || (!warnedCodes.has(code) && claimsCode(code)))
          $any(process).emitWarning(message, "DeprecationWarning", code);
        warnedCodes.add(code);
      }
      return new.target ? Reflect.construct(f, args, new.target) : callWith(f, this, ...args);
    };
    Object.setPrototypeOf(
      Object.defineProperties(deprecated, {
        name: ownFields({ value: "deprecated" }),
        length: ownFields({ value: f.length }),
      }),
      f,
    );
    return f.prototype
      ? Object.defineProperty(deprecated, "prototype", ownFields({ value: f.prototype, writable: true }))
      : deprecated;
  },
  debuglog: function debuglog(section) {
    let log;
    return (...args) => (
      $runtimeOnly(),
      (log ??= !!process.env.NODE_DEBUG && forward(debuglog, undefined, section)) ? log(...args) : undefined
    );
  },
});

const PROMISIFIED = Symbol.for("nodejs.util.promisify.custom");
const isFromHost = f => __isStandIn(f);
__native(isFromHost, f => isBuiltin(f) || $is(f, "host"));
const namesResults = f => Object.getOwnPropertySymbols(f).some(key => key.description === "customPromisifyArgs");
HOST["node:util.promisify"] = function promisify(original) {
  // One of the host has a private symbol for its results, which a wrapper may inherit or copy.
  let base = original;
  while (typeof base === "function" && !isFromHost(base) && !namesResults(base)) base = Object.getPrototypeOf(base);
  const isOurs =
    typeof original === "function" &&
    (typeof base !== "function" || base === Function.prototype || !!base.$$takesCallback);
  const custom = isOurs && original[PROMISIFIED];
  if (typeof (custom || original) !== "function" || (!isOurs && engineLeads))
    return ($runtimeOnly(), forward(promisify, undefined, original));
  let real;
  const f =
    custom ||
    // A method, since a prototype would lead a context of node:vm to this realm.
    {
      fn(...args) {
        if (!isOurs) return ($runtimeOnly(), $call((real ??= forward(promisify, undefined, original)), this, ...args));
        return new Promise(
          (resolve, reject) =>
            void $call(original, this, ...args, (error, value) => (error ? reject(error) : resolve(value))),
        );
      },
    }.fn;
  Object.defineProperty(f, PROMISIFIED, { value: f, configurable: true });
  if (custom) return f;
  if (!isOurs)
    return Object.defineProperties(f, { name: { value: original.name }, length: { value: original.length } });
  return Object.defineProperties(
    Object.setPrototypeOf(f, Object.getPrototypeOf(original)),
    Object.getOwnPropertyDescriptors(original),
  );
};
HOST["node:util.promisify"].custom = PROMISIFIED;

const makeSlot = (o, makeReal) => Object.defineProperty(o, "$$makeReal", { value: makeReal });
__native(makeSlot, (o, makeReal) => ((o.$$makeReal = makeReal), o));

// What runtime/modules.cjs needs.
const twins = [];
const markTwin = (o, module, path) =>
  __watch(Object.defineProperties(o, { $$twinIn: { value: module }, $$twinAt: { value: path } }));
__native(
  markTwin,
  (o, module, path) => void ((o.$$twinIn = `${module}`), (o.$$twinAt = `${path}`), $c_dyn_watch(objectOnly(o))),
);
/** What index.ts finds on the global object at run time. */
const PUBLIC_ANNOTATIONS = { region: __annotations.region, noHeap: __annotations.noHeap };
Object.assign(__annotations, {
  twin: (o, module, path) => void (markTwin(o, module, path), twins.push(o)),
  own: (name, module) => void (OWN_MODULES[name] = module),
  realm: () => globalThis,
  symbol: symbolOfModule,
  endModules,
  engineModule: name => ($runtimeOnly(), engine("module", name)),
  engineCall: (...args) => ($runtimeOnly(), engine("callMember", ...args)),
  engineError: (...args) => ($runtimeOnly(), engine("makeError", ...args)),
  hasContext: () => __mentions.context && engineLeads && inCurrentContext(markTwin) !== markTwin,
  isStandardOutput: x => x === process.stdout || x === process.stderr || !!x._isStdio,
});

// A hash that may be used as a stream keeps its first input, so that the engine can take it over.

const MAX_KEPT_INPUT = 1 << 16;
function prepareForEngine(hash, create, name, key) {
  if (!keepsInputOfHashes()) return hash;
  const secret = key && resized(key, key.length);
  hash.$$input = "";
  return makeSlot(hash, function () {
    const real = forward(create, undefined, name, secret).update(this.$$input, "latin1");
    if (this.$$finished) real.digest();
    for (const type of $hasOwn(this, "_events") ? EventEmitter.prototype.eventNames.call(this) : [])
      for (const f of this.rawListeners(type)) real.on(type, f);
    for (const key of ["_events", "_eventsCount"]) delete this[key];
    return ($c_dyn_set_prototype(objectOnly(this), real), real);
  });
}
function hasMovedToEngine(hash, bytes) {
  if (!keepsInputOfHashes() || hash.$$real || !bytes) return !!hash.$$real;
  if (textOnly(hash.$$input).length + bytes.length > MAX_KEPT_INPUT) return true;
  return ((hash.$$input += $c_bytes_text(bytes, 0, bytes.length, 0)), false);
}
const keepsInputOfHashes = () => __sharesHashes;

// AsyncLocalStorage. The engine has the contexts, and only `disable` changes one, so the handle of each remembers its stores.

let disablings = 0;
HOST["node:async_hooks.AsyncLocalStorage"] = function Storage(options) {
  if (new.target === Storage && options === undefined) return makeSlot(this, () => engine("new", Storage));
  return ($runtimeOnly(), new.target ? engine("construct", new.target, Storage, options) : forward(Storage, undefined));
};
addUnlisted("node:async_hooks.AsyncLocalStorage.prototype", "getStore", function getStore() {
  if (($runtimeOnly(), !$is(this, "object") || !$hasOwn(this, "$$makeReal"))) return forward(getStore, this);
  const id = this.$$real ? $c_host_context() : 0;
  if (!id) return;
  const context = handleFor(id, false);
  if (context.$$disablings !== disablings) [context.$$disablings, context.$$stores] = [disablings, $any([])];
  const stores = listOnly(context.$$stores);
  for (let i = 0; i < stores.length; i += 2) if (stores[i] === this) return stores[i + 1];
  const store = forward(getStore, this);
  if (stores.length < 64) ($push(stores, this), $push(stores, store));
  return store;
});
addUnlisted("node:async_hooks.AsyncLocalStorage.prototype", "disable", function disable() {
  ($runtimeOnly(), disablings++, $c_dyn_disabled_storage(), forward(disable, this));
});

const currentContext = () => ($c_host_context() ? handleFor($c_host_context(), false) : undefined);
const enterContext = context => $c_host_enter(context ? context.$$id | 0 : 0);
const { getStore } = HOST["node:async_hooks.AsyncLocalStorage.prototype"];
// The callback and its result stay on this side.
addUnlisted("node:async_hooks.AsyncLocalStorage.prototype", "run", function run(store, f, ...args) {
  if (($runtimeOnly(), disablings || typeof f !== "function" || !$is(this, "object") || !$hasOwn(this, "$$makeReal")))
    return forward(run, this, store, f, ...args);
  const [outer, before] = [currentContext(), $call(getStore, this)];
  if (Object.is(before, store)) return f(...args);
  engine("enterWith", this, store);
  const [inner, stores] = [currentContext(), $any([this, store])];
  for (let known = listOnly(outer?.$$stores ?? []), i = 0; i < known.length; i += 2)
    if (known[i] !== this) stores.push(known[i], known[i + 1]);
  [inner.$$disablings, inner.$$stores] = [0, stores];
  try {
    return f(...args);
  } finally {
    currentContext() === inner && !disablings ? enterContext(outer) : engine("enterWith", this, before);
  }
});
addUnlisted("node:async_hooks.AsyncResource", "bind", function bind(f, type, self) {
  if (($runtimeOnly(), typeof f !== "function" || type !== undefined || self !== undefined))
    return forward(bind, this, f, type, self);
  const context = currentContext();
  const bound = function (...args) {
    const outer = currentContext();
    try {
      return (enterContext(context), $call(f, this, ...args));
    } finally {
      enterContext(outer);
    }
  };
  $c_dyn_put(bound, "length", f.length, UNLISTED | READ_ONLY);
  return ($c_dyn_put(bound, "name", "bound", UNLISTED | READ_ONLY), bound);
});

// Questions that the engine would copy a whole graph of objects for.

/** Positive if they are equal, negative if they differ, and 0 if it depends. See static_tier/equality.h. */
function compareData(a, b) {
  const found = isPolluted() ? 0 : $c_dyn_compare_data(a, b, Symbol.toStringTag, Date.prototype);
  if (!found) stopIfAsked();
  return found;
}
/** Undefined if it meets anything but plain data. It runs none of the program's code. */
function isSameData(a, b, depth) {
  "use shared";
  if (Object.is(a, b)) return true;
  if (!$is(a, "object") || !$is(b, "object")) return false;
  const found = depth ? 0 : compareData(a, b);
  if (found) return found > 0;
  if (depth > 40 || !isLiteral(a) || !isLiteral(b)) return;
  if ($is(a, "array") !== $is(b, "array") || ($is(a, "array") && a.length !== b.length)) return false;
  if (hasOnlyElements(a) && hasOnlyElements(b)) {
    for (let n = 0; n < a.length; n++) {
      const isSame = isSameData(a[n], b[n], depth + 1);
      if (!isSame) return isSame;
    }
    return true;
  }
  const keys = $c_dyn_keys(a, WITH_NAMES | WITH_SYMBOLS);
  if (keys.length !== $c_dyn_keys(b, WITH_NAMES | WITH_SYMBOLS).length) return false;
  if (["constructor", Symbol.toStringTag].some(key => $hasOwn(a, key) || $hasOwn(b, key))) return;
  for (const key of keys) {
    const flags = $c_dyn_flags(a, key) | $c_dyn_flags(b, key);
    const isSame = flags & UNLISTED ? false : flags & ACCESSOR ? undefined : isSameData(a[key], b[key], depth + 1);
    if (!isSame) return isSame;
  }
  return true;
}
HOST["node:util.isDeepStrictEqual"] = function isDeepStrictEqual(a, b, options) {
  $runtimeOnly();
  return (
    (options ? undefined : isSameData($any(a), $any(b), 0)) ?? !!forward(isDeepStrictEqual, undefined, a, b, options)
  );
};
const isBareNamespace = o => false;
/** See "__exoticParts" in loader.js. The program's own proxy has a frozen namespace for its target. */
function isLoadersProxy(handler, target) {
  if (!$is(handler, "object") || isExotic(handler) || $c_dyn_flags(handler, "ownKeys") < 0) return false;
  const names = Object.keys(target);
  return !names.length || $c_dyn_flags(target, names[0]) === PERMANENT;
}
/** See "__namespace" in loader.js, and EXPORT_HELPER in src/loader.ts. */
function isNamespace(x) {
  "use shared";
  const o = isProxy(x) ? x.$$target : x;
  if (!$is(o, "object") || isExotic(o) || (o !== x && !($state(o) & CLOSED))) return false;
  const flags = $c_dyn_flags(o, Symbol.toStringTag);
  if ((flags | READ_ONLY) !== (UNLISTED | READ_ONLY | PERMANENT)) return false;
  if ($c_dyn_own(o, Symbol.toStringTag) !== "Module") return false;
  if (o !== x && !(flags & READ_ONLY && isLoadersProxy(x.$$handler, o))) return false;
  const above = $prototypeOf(o);
  if (!above) return (flags & READ_ONLY) !== 0 && isBareNamespace(o);
  return (
    !$prototypeOf(above) &&
    ($c_dyn_flags(above, "__esModule") >= ACCESSOR || (o === x && $c_dyn_flags(above, CUSTOM_INSPECT) >= 0))
  );
}
HOST["node:util.types"].isProxy = function test(x) {
  return (
    $runtimeOnly(),
    $is(x, "host")
      ? !!forward(test, undefined, x)
      : isProxy(x) && x !== environment && !$hasOwn(x, "$$primitive") && !isNamespace(x) && !isBigView(x)
  );
};
function hasOnlyElements(x) {
  "use shared";
  if (!$is(x, "array") || !$isUntouched(x) || !$c_dyn_is_bare(x)) return false;
  for (let n = 0; n < x.length; n++) if (x[n] === undefined && !$hasOwn(x, n)) return false;
  return true;
}
function isLiteral(x) {
  "use shared";
  if (typeof x !== "object" || !isOrdinaryData(x)) return false;
  if ($is(x, "indexed")) return $is(x, "array") && $prototypeOf(x) === Array.prototype;
  return (
    $prototypeOf(x) === Object.prototype &&
    (x.$$time ?? x.$$pattern ?? x.$$error ?? x.$$primitive ?? x.$$handled ?? x.$$bytes ?? x.$$view) === undefined &&
    !isMap(x) &&
    !isSet(x) &&
    !isWeakTable(x) &&
    !(__inParts && $hasOwn(x, "$$firstPrototype"))
  );
}
const isWeakTable = x =>
  __inParts ? $hasOwn(x, "$$weakMap") || $hasOwn(x, "$$weakSet") : isWeakMap(x) || isWeakSet(x);
for (const kind of "RegExp Date Promise NativeError BoxedPrimitive StringObject NumberObject BooleanObject BigIntObject SymbolObject ArrayBuffer AnyArrayBuffer SharedArrayBuffer ArrayBufferView DataView WeakMap WeakSet".split(
  " ",
))
  HOST["node:util.types"][`is${kind}`] ??= function test(x) {
    return ($runtimeOnly(), $is(x, "object") && !isLiteral(x) && !!forward(test, undefined, x));
  };
for (const [value, test] of Object.entries(HOST["node:util.types"])) Object.defineProperty(test, "name", { value });

// Intl

HOST["Intl.Segmenter"] = function Segmenter(locales, options) {
  return segmentsGraphemes(locales, options)
    ? makeSlot(this, () => engine("new", Segmenter, locales))
    : ($runtimeOnly(), engine("construct", this.constructor, Segmenter, locales, options));
};
class Segments {
  #input;
  constructor(input) {
    this.#input = input;
    this.$$segments = undefined;
  }
  containing(at) {
    const input = this.#input;
    const { items, more } = (this.$$segments ??= knownSegments(input));
    return segmentAt(items, more, at);
  }
  [Symbol.iterator]() {
    const items = newSegments();
    const more = fillGraphemes(items, textOnly(this.#input));
    return more ? new SegmentSteps(items, more) : items.values();
  }
}
delete Segments.prototype.constructor;
let hasGraphemes = false;
HOST["Intl.Segmenter.prototype"] = {
  segment: function segment(given) {
    const input = ($runtimeOnly(), `${given}`);
    // The engine has to do it without ICU's data.
    if (!hasGraphemes && $c_str_is_wide(input) && !(hasGraphemes = !!$c_str_graphemes(input, 0, 1)))
      return forward(segment, this, input);
    return new Segments(input);
  },
};
HOST["Intl.Collator"] = function Collator(locale, options) {
  const how = collation(locale, options);
  if (!new.target) return new Collator(locale, options);
  if (how === undefined) return ($runtimeOnly(), engine("construct", new.target, Collator, locale, options));
  const kept = { numeric: options?.numeric, sensitivity: options?.sensitivity };
  setComparer(this, (a, b) => collate(`${a}`, `${b}`, how));
  makeSlot(this, () => engine("new", Collator, locale, kept));
};
const setComparer = (o, f) => Object.defineProperty(o, "$$comparer", { value: f });
__native(setComparer, (o, f) => void (o.$$comparer = f));
addMembers("Intl.Collator.prototype", {
  get compare() {
    return this.$$comparer ?? badReceiver();
  },
});

// structuredClone

const [{ get: MAP_GET, set: MAP_SET, forEach: MAP_WALK }, { forEach: SET_WALK }] = [
  FIRST_METHODS.Map,
  FIRST_METHODS.Set,
];
const hasSlotsOfBuiltin = x =>
  $c_dyn_has_slots(objectOnly(x)) &&
  ($hasOwn(x, "$$keys") ||
    $hasOwn(x, "$$values") ||
    $hasOwn(x, "$$error") ||
    $hasOwn(x, "$$pattern") ||
    $hasOwn(x, "$$bytes") ||
    $hasOwn(x, "$$view") ||
    $hasOwn(x, "$$primitive") ||
    $hasOwn(x, "$$time") ||
    $hasOwn(x, "$$handled") ||
    $hasOwn(x, "$$step") ||
    $hasOwn(x, "$$isCopied") ||
    $hasOwn(x, "$$timerState") ||
    (__inParts && $hasOwn(x, "$$segments")) ||
    kindOf(x) !== "Object");
/** Undefined unless it is an array or a literal that the runtime can copy. */
const clonePlainly = (x, copies, depth) => {};
/** The objects that the latest clone has met. */
let clonedCount = 0;
const newCopies = () => ((clonedCount = 0), $any(new Map()));
const knownCopy = (copies, x) => $call(MAP_GET, copies, x);
const noteClone = (copies, x, copy) => void $call(MAP_SET, copies, x, copy);
const countOriginal = () => ++clonedCount;
const cloneWhole = (x, copies) => cloneOf(x, copies, 0);
/** Returns `copies` itself if it meets anything but plain data. It runs none of the program's code. */
function cloneOf(x, copies, depth) {
  "use shared";
  // Each mention of it gets a copy, so a long one stays shared.
  if (typeof x === "string" && x.length <= 256) return $c_str_excerpt(x, 0, x.length);
  if (!$is(x, "object")) return typeof x === "symbol" ? copies : x === x ? x : NaN;
  const known = knownCopy(copies, x);
  if (known) return known;
  // Bun refuses what is a little deeper.
  if (typeof x === "function" || !isOrdinaryData(x) || depth > 39990) return copies;
  const count = countOriginal();
  if (!(count & 4095)) needRoomToGrow(48 * count);
  const plain = clonePlainly(x, copies, depth);
  if (plain) return plain;
  // With an anchor, it may have been marked as uncloneable.
  if ($hasOwn(x, "$$makeReal") || $hasOwn(x, "$$anchor")) return copies;
  let base = $prototypeOf(x);
  while (base && base !== Object.prototype && isOrdinaryData(base) && !$hasOwn(base, Symbol.toStringTag))
    base = $prototypeOf(base);
  const isCollection =
    (base === Map.prototype || base === Set.prototype) &&
    $prototypeOf(x) === base &&
    (isMap(x) || isSet(x)) &&
    $c_dyn_is_bare(x);
  const isRecord =
    $is(x, "array") || (!$is(x, "indexed") && (!base || base === Object.prototype) && !hasSlotsOfBuiltin(x));
  if (!isCollection && !isRecord && !$hasOwn(x, "$$time")) return cloneLeaf(x, copies);
  if ($is(x, "array") && isFullList(x)) return cloneElements(x, copies, depth);
  const out = $any(
    isRecord ? ($is(x, "array") ? [] : {}) : !isCollection ? new Date(+timeOf(x)) : isMap(x) ? new Map() : new Set(),
  );
  noteClone(copies, x, out);
  let isPlain = true;
  const inner = value => {
    const copy = isPlain && cloneOf(value, copies, depth + 1);
    return copy === copies ? (isPlain = false) : copy;
  };
  if (isCollection)
    isMap(x)
      ? $call(MAP_WALK, x, (value, key) => $call(MAP_SET, out, inner(key), inner(value)))
      : $call(SET_WALK, x, value => $call(SET_ADD, out, inner(value)));
  if (isRecord)
    for (const key of keysToCopy(x, WITH_NAMES, true))
      $c_dyn_flags(x, key) & ACCESSOR ? (isPlain = false) : $define(out, key, inner(x[key]));
  if ($is(x, "array")) out.length = x.length;
  return isPlain ? out : copies;
}
function cloneElements(list, copies, depth) {
  "use expected lengths";
  $c_expect_length(list.length);
  const out = [];
  needRoomToCopy(list.length, true);
  ($reserve(out, list.length), noteClone(copies, list, $any(out)));
  for (let i = 0; i < list.length; i++) {
    const copy = cloneOf($at(list, i), copies, depth + 1);
    if (copy === copies) return copies;
    $push(out, copy);
  }
  return out;
}
const cloneLeaf = (x, copies) => copies;
HOST.structuredClone = (...args) => {
  const copies = newCopies();
  const copy = args.length === 1 ? cloneWhole($any(args[0]), copies) : copies;
  return copy === copies ? forward(structuredClone, undefined, ...args) : copy;
};
