// What code that is compiled in parts needs of the prelude. It cannot see internal slots, whose types only inference knows.

// The compiler fills these in.
const [MODULES, IMPORTS] = [Object.create(null), Object.create(null)];

/** Only the system library has any. */
const tasks = [];
let nextPart = 0;
/** A part that awaits returns a promise, and calls this when it ends. */
function runParts() {
  for (let start; (start = $c_dyn_start(nextPart));)
    if (((nextPart = (nextPart + 1) | 0), $call(start, undefined))) return;
}
/** The compiler fills these too. The code then does not depend on what they hold, as src/parts/stock needs it. */
const [PROGRAM, MENTIONED, PROPERTY_RANGES] = [0, 1, 2].map(() => Object.create(null));
const scriptPath = () => textOnly(PROGRAM.script);
const keepsInputOfHashes = () => __mentions.sharesHashes;
__native(rangesOfProperty, name => {
  if (PROPERTY_RANGES[name] === undefined) return;
  const halves = textOnly(PROPERTY_RANGES[name]);
  const ranges = new Int32Array(halves.length >> 1);
  for (let n = 0; n < ranges.length; n++) ranges[n] = halves.charCodeAt(2 * n) | (halves.charCodeAt(2 * n + 1) << 16);
  return ranges;
});
globalThis.__parts = () => ($runtimeOnly(), noteLoadedStreams(), runParts());
/** A named import is read when it is first used, or before its member changes. IMPORTS has the modules for each name. */
function keepImport(o, key) {
  if (IMPORTS[key]?.includes(o)) (o.$$imports ??= $create(null))[key] = imported(o, key);
}
const imported = (o, key) => (o.$$imports && key in o.$$imports ? o.$$imports[key] : presentExport(o, key));
const presentExport = (o, key) => o[key];
__native(__module, name => {
  "use generic";
  return (
    $fold(builtinModule, name) ??
    (typeof name === "string" ? (MODULES[name] ?? spelledModule(name)) : undefined) ??
    loadInEngine(name)
  );
});
/** The linker's code of a pattern is a copy of this. */
const NO_CODE = new Int32Array(0);
/** Takes the list that an "r" link of link.ts stands for. */
function linkedPattern(list) {
  const [code, names] = [list[2], list[3]];
  if (code instanceof Int32Array)
    return new Pattern(
      textOnly(list[0]),
      textOnly(list[1]),
      code,
      $is(names, "array") ? names : undefined,
      indexOf(list[5]),
      // The lower half of a number that is just above 2.
      typeof list[4] === "number" ? (list[4] * 2 ** 51) | 0 : 0,
    );
}
function patternAt(list) {
  const pattern = linkedPattern(list);
  if (__mentions.lastMatch && pattern && list.length > 6) pattern.error = QUIET;
  return pattern ? regExpLiteral(pattern) : new RegExp(list[0], list[1]);
}
const template = (cooked, raw) =>
  Object.freeze(defineProperty(cooked, "raw", { __proto__: null, value: Object.freeze(raw) }));
const unusualView = (C, length) => (length < 0 ? refuseLength(length, "length") : engine("new", C, length));
const takeRest = (taker, from) =>
  $is(taker, "array") ? tail($isRegular(taker) ? taker : listOf(taker), indexOf(from)) : taker.$$rest();
const NOTHING_LEFT = [];
const isKeptArguments = x => false;
const takeNothing = taker => void ($is(taker, "array") || taker.$$pass());
/** Of an async generator. */
const METHODS = {
  adopt: (generator, frame) => void (generator.$$frame = frame),
  yield: (generator, value) => generator.$$yield(value),
  finish: (generator, value) => generator.$$finish(value),
  fail: (generator, error) => generator.$$fail(error),
  mode: generator => generator.$$mode,
  given: generator => generator.$$given,
  sent: generator => generator.$$sent(),
};

// A large program makes many patterns that it never uses, so one is only checked until then.

const followsProtocol = () => true;
const NOT_COMPILED = "not compiled";
function newPattern(source, flags) {
  checkPattern(source, flags);
  return uncompiledPattern(source, flags);
}
function uncompiledPattern(source, flags) {
  const sorted = flags.length < 2 ? flags : [..."dgimsuvy"].filter(flag => flags.includes(flag)).join("");
  const pattern = new Pattern(source, sorted, NO_CODE, undefined, 1, 0);
  pattern.error = NOT_COMPILED;
  return pattern;
}
function finishPattern(pattern) {
  "use shared";
  if (pattern.error === NOT_COMPILED)
    ({
      code: pattern.code,
      groups: pattern.groups,
      names: pattern.names,
      error: pattern.error,
    } = new Pattern(pattern.source, pattern.flags));
}
function searchSlowly(pattern, s, from, sticky) {
  "use shared";
  "use rare";
  if (pattern.error === QUIET) return $c_re_search(pattern.code, s, from, +sticky);
  finishPattern(pattern);
  const at = pattern.error ? searchInYarr(pattern, s, from, sticky) : $c_re_search(pattern.code, s, from, +sticky);
  if (__mentions.lastMatch && at >= 0) keepMatch(pattern, s);
  return at;
}
/** The "error" of a pattern of the system library whose matches do not show in `RegExp.$1`. So the others need no further test. */
const QUIET = "quiet";
function noteCopy(re, copy) {
  if (!__mentions.lastMatch || !$hasOwn(re, "$$pattern") || re.$$pattern.error !== QUIET) return;
  const { source, code, names, groups, matcher } = re.$$pattern;
  copy.$$pattern = new Pattern(textOnly(source), textOnly(copy.$$pattern.flags), code, names, groups | 0, matcher);
  copy.$$pattern.error = QUIET;
  preparePattern(copy);
}
/** builtins.h cannot look into a Pattern. */
function preparePattern(re) {
  "use shared";
  const { code, error, global, sticky, unicode, names, groups, matcher } = re.$$pattern;
  const hasIndices = hasFlag(re.$$pattern, "d");
  const bits = (global ? 1 : 0) | (sticky ? 2 : 0) | (unicode ? 4 : 0) | (hasIndices ? 8 : 0) | (names ? 64 : 0);
  re.$$program = code;
  if (!error) re.$$traits = 2 ** 52 + (bits + 256 * matcher + 2 ** 40 * groups);
  else if (error === QUIET) re.$$traits = 2 ** 52 + ((bits | 16 | 128) + 256 * matcher + 2 ** 40 * groups);
  else re.$$traits = 2 ** 52 + (error === NOT_COMPILED ? 32 : 16);
}
/** For kept_patterns.h, which leaves an error to the constructor. */
function patternToKeep(given, flags) {
  const source = textOnly(given);
  if (!$c_re_is_valid(source, textOnly(flags))) return;
  const pattern = patternOfText(source, textOnly(flags));
  // The one from the first time may keep a longer text alive.
  if (pattern.source === source) pattern.source = source;
  return regExpLiteral(pattern);
}
const sourceToKeep = re => re.$$pattern.source;
const startPattern = re => ((re.$$lastIndex = 0), preparePattern(re));
const keepMatch = (pattern, s) => $c_dyn_matched(s, pattern.groups | 0);
function latestMatch() {
  "use shared";
  const captures = $c_dyn_latest_match();
  const [s, at] = [$pop(captures), $pop(captures)];
  return s === undefined ? undefined : { captures, s: textOnly(s), at: numberOnly(at) };
}

// Collections, which are in tables.h.

const [MAP_TABLE, SET_TABLE, WEAK_MAP_TABLE, WEAK_SET_TABLE] = [0, 1, 2, 3];
const [
  TABLE_GET,
  TABLE_HAS,
  TABLE_PUT,
  TABLE_DELETE,
  TABLE_CLEAR,
  TABLE_COUNT,
  TABLE_KEYS,
  TABLE_VALUES,
  TABLE_ENTRIES,
  TABLE_STEP,
  TABLE_FIRST,
] = Array(11).keys();
const onTable = (op, kind, o, key, value) => $c_dyn_table(op, kind, o, key, value);
/** The prelude fills none of its own during the build. */
function slotsOfTable(o, isMap) {
  if (o.size) throw new Error(`a collection of the prelude has entries: ${String([...o.keys()][0])}`);
  return isMap ? { $$values: undefined } : { $$keys: undefined };
}
class EntrySteps extends Steps {
  $$step() {
    return (this.$$item = onTable(TABLE_STEP, 0, this, END_OF_STEPS)) !== END_OF_STEPS;
  }
  $$current() {
    const item = this.$$item;
    return ((this.$$item = undefined), item);
  }
}
const listedBy = steps => textOnly(["keys", "values", "entries"][onTable(TABLE_STEP, 1, steps) - TABLE_KEYS]);
const restOf = steps => [...onTable(TABLE_STEP, 2, steps)];
function cursorOf(op, kind, o) {
  const steps = objectOnly(onTable(op, kind, o));
  // This tells inference what the slot has.
  return ((steps.$$map = $any(o)), steps);
}
/** The slot is the brand, so only a new object may get it. */
const isNew = (o, C) =>
  ($is(o, "plain") && (o instanceof C || $c_dyn_is_bare(o)) && !$hasOwn(o, "$$values") && !$hasOwn(o, "$$keys")) ||
  throwTypeError(`calling ${C.name} constructor without new is invalid`);
__native(Map, function (entries) {
  "use new";
  isNew($any(this), Map);
  this.$$values = $any(undefined);
  if (entries != null) addEntries(this, entries, "Map");
});
__native(Set, function (items) {
  "use new";
  isNew($any(this), Set);
  this.$$keys = $any(undefined);
  if (items != null) addItems(this, items, "Set");
});
for (const [kind, { prototype }] of [Map, Set].entries())
  implement(prototype, {
    get size() {
      return numberOnly(onTable(TABLE_COUNT, kind, this)) | 0;
    },
    has(key) {
      return !!onTable(TABLE_HAS, kind, this, key);
    },
    delete(key) {
      return !!onTable(TABLE_DELETE, kind, this, key);
    },
    clear() {
      onTable(TABLE_CLEAR, kind, this);
    },
    forEach(f, self) {
      for (let steps = onTable(TABLE_ENTRIES, kind, this), entry; (entry = onTable(TABLE_STEP, 0, steps));)
        $call(f, self, entry[1], entry[0], this);
    },
    keys() {
      return cursorOf(TABLE_KEYS, kind, this);
    },
    values() {
      return cursorOf(TABLE_VALUES, kind, this);
    },
    entries() {
      return cursorOf(TABLE_ENTRIES, kind, this);
    },
  });
implement(Map.prototype, {
  get(key) {
    return onTable(TABLE_GET, MAP_TABLE, this, key);
  },
  set(key, value) {
    return (onTable(TABLE_PUT, MAP_TABLE, this, key, value), this);
  },
  getOrInsert(key, value) {
    if (!onTable(TABLE_HAS, MAP_TABLE, this, key)) onTable(TABLE_PUT, MAP_TABLE, this, key, value);
    return onTable(TABLE_GET, MAP_TABLE, this, key);
  },
  getOrInsertComputed(key, make) {
    if (
      ($callable(make, "Map.prototype.getOrInsertComputed requires the callback argument to be callable."),
      !onTable(TABLE_HAS, MAP_TABLE, this, key))
    )
      onTable(TABLE_PUT, MAP_TABLE, this, key, make(typeof key === "number" ? key + 0 : key));
    return onTable(TABLE_GET, MAP_TABLE, this, key);
  },
});
implement(Set.prototype, {
  add(key) {
    return (onTable(TABLE_PUT, SET_TABLE, this, key), this);
  },
});
class WeakMap {
  constructor(entries) {
    $any(this).$$weakMap = $any(undefined);
    if (entries != null) addEntries(this, entries, "WeakMap");
  }
  get(key) {
    return onTable(TABLE_GET, WEAK_MAP_TABLE, this, key);
  }
  set(key, value) {
    return onTable(TABLE_PUT, WEAK_MAP_TABLE, this, weakKey(key, "WeakMap keys"), value);
  }
  has(key) {
    return onTable(TABLE_HAS, WEAK_MAP_TABLE, this, key);
  }
  delete(key) {
    return onTable(TABLE_DELETE, WEAK_MAP_TABLE, this, key);
  }
}
class WeakSet {
  constructor(items) {
    $any(this).$$weakSet = $any(undefined);
    if (items != null) addItems(this, items, "WeakSet");
  }
  add(key) {
    return onTable(TABLE_PUT, WEAK_SET_TABLE, this, weakKey(key, "WeakSet values"));
  }
  has(key) {
    return onTable(TABLE_HAS, WEAK_SET_TABLE, this, key);
  }
  delete(key) {
    return onTable(TABLE_DELETE, WEAK_SET_TABLE, this, key);
  }
}
/** It takes a collection. */
const leastSweep = () => 512 + $c_dyn_used_pages();
const noteTables = () => $c_weak_note_tables(exposed, exposedIds, handles);
/** The image may have the same text, and then a long one need not be flattened, or stay on the heap. */
const sourceInImage = (source, flags) => source;
/** For further flags of the recent sources. All have to fit in the first "yarr_room" of patterns.h, or they would make it grow. */
const MAX_OTHER_FLAGS = 512;
let otherFlags = 0;
/** A table would make the patterns dynamic. */
function recentPattern(source, flags) {
  "use shared";
  source = sourceInImage(source, flags);
  const first = recentPatterns.get(source);
  let entry = first;
  while (entry && entry.flags !== flags) entry = entry.next;
  if (!entry) {
    if (recentPatterns.size === 256) (recentPatterns.clear(), (otherFlags = 0));
    source = first ? textOnly(first.source) : $c_str_excerpt(source, 0, source.length);
    const next = first && recentPatterns.size && otherFlags < MAX_OTHER_FLAGS ? first : undefined;
    (entry = $any({ flags, source, next })).$$pattern = newPattern(source, flags);
    if (next) otherFlags++;
    recentPatterns.set(source, entry);
  }
  return entry.$$pattern;
}

// Async generators, with their slots where steps.h expects them.
const [IS_NEW, IS_WAITING, IS_BUSY, IS_DONE] = [0, 1, 2, 3];
/** The current request is in the last three slots, and only later ones are in the list. */
class AsyncGenerator {
  constructor() {
    this.$$frame = undefined;
    this.$$requests = undefined;
    this.$$phase = IS_NEW;
    this.$$promise = undefined;
    this.$$mode = 0;
    this.$$given = undefined;
  }
  next(value) {
    return requestOf(this, 0, value);
  }
  return(value) {
    return requestOf(this, 1, value);
  }
  throw(error) {
    return requestOf(this, 2, error);
  }
  [Symbol.asyncIterator]() {
    return this;
  }
  $$request(mode, value) {
    "use shared";
    $needStack();
    const promise = newPromise();
    if (this.$$promise) $push((this.$$requests ??= []), { mode, value, promise });
    else [this.$$promise, this.$$mode, this.$$given] = [promise, mode, value];
    if (this.$$phase === IS_DONE || (this.$$phase === IS_NEW && mode)) this.$$drain();
    else if (this.$$phase !== IS_BUSY) ((this.$$phase = IS_BUSY), $call(this.$$frame, undefined));
    return promise;
  }
  /** Goes on to the next request, and returns the promise of this one. */
  $$advance() {
    "use shared";
    const [promise, next] = [$c_dyn_promise_for(this.$$promise), this.$$requests && $shift(this.$$requests)];
    if (!this.$$requests?.length) this.$$requests = undefined;
    [this.$$promise, this.$$mode, this.$$given] = [next?.promise, next?.mode, next?.value];
    return promise;
  }
  $$yield(value) {
    fulfill(this.$$advance(), { value, done: false });
    return !!this.$$promise || ((this.$$phase = IS_WAITING), false);
  }
  $$sent() {
    if (this.$$mode === 2) throw this.$$given;
    return this.$$given;
  }
  $$returns() {
    return this.$$mode === 1;
  }
  $$finish(value) {
    "use shared";
    fulfill(this.$$advance(), { value, done: true });
    this.$$drain();
  }
  $$fail(error) {
    "use shared";
    rejectPromise(this.$$advance(), error);
    this.$$drain();
  }
  $$drain() {
    "use shared";
    this.$$frame = undefined;
    while (this.$$promise && !this.$$returns()) {
      const value = this.$$given;
      this.$$mode
        ? rejectPromise(this.$$advance(), value)
        : fulfill(this.$$advance(), { value: undefined, done: true });
    }
    this.$$phase = this.$$promise ? IS_BUSY : IS_DONE;
    if (!this.$$promise) return;
    let given;
    try {
      given = toAwaited(this.$$given);
    } catch (error) {
      return this.$$fail(error);
    }
    const promise = given;
    subscribe(promise, () =>
      promise.$$state === FULFILLED ? this.$$finish(promise.$$value) : this.$$fail(rejectionOf(promise)),
    );
  }
}
/** It goes on running, whatever prototype it gets. */
function keepRequests(o) {
  "use shared";
  if (!o.$$request) return;
  [o.$$request, o.$$advance, o.$$yield, o.$$sent] = [o.$$request, o.$$advance, o.$$yield, o.$$sent];
  [o.$$returns, o.$$finish, o.$$fail, o.$$drain] = [o.$$returns, o.$$finish, o.$$fail, o.$$drain];
}
const bindToContext = HOST["node:async_hooks.AsyncResource"].bind;
const queueNothing = () => {};
/** Its shortcut tells no hook about the tick, so with hooks it goes to a function that nothing calls. */
const queueTick = __mentions.tickHooks ? queueNothing : HOST["process.nextTick"];
/** Where the shortcut of `Symbol.for` looks. It has only the first few, since a program may make any number. */
const REGISTERED_SYMBOLS = Object.create(null);
function registeredSymbol(name) {
  const symbol = REGISTERED_SYMBOLS[name] ?? symbolFor(`@${name}`, name);
  return registry.size < 1024 ? (REGISTERED_SYMBOLS[name] ??= symbol) : symbol;
}
/** For a trap that proxies.h has called. */
const checkTrap = (name, target, key, value, result) =>
  orThrow(
    name === "set" && !result
      ? refusedByTrap("set", propertyKey(key))
      : brokenInvariant(textOnly(name), objectOnly(target), propertyKey(key), value, result),
  );
const PATH = HOST["node:path"];
/** Its shortcut parses JSON, or else gives undefined too. */
const parseBytes = (buffer, from, to, mayBeHuge) => undefined;

/** It takes the place of its getter. */
function watchedEnvironment(variables) {
  $c_dyn_set_prototype(variables, Object.prototype);
  const proxy = newProxy(variables, ENVIRONMENT_HANDLER);
  if ($c_dyn_flags(process, "env") >= ACCESSOR) $c_dyn_put(process, "env", proxy, 0);
  return proxy;
}

class BigIntStats {}
for (const [name, kind] of Object.entries(FILE_KINDS))
  Object.assign(BigIntStats.prototype, {
    [name]() {
      return ((Number(this.mode) >> 12) & 15) === kind;
    },
  });
for (const name of ["atime", "mtime", "ctime", "birthtime"])
  Object.defineProperty(BigIntStats.prototype, name, {
    get() {
      return (this[name] = new Date(Number(this[`${name}Ms`])));
    },
    set(date) {
      if (isWatched(this)) refuseIfSealed(objectOnly(this), name, plainly(date));
      $c_dyn_put(objectOnly(this), name, date, 0);
    },
    enumerable: true,
    configurable: true,
  });
Object.defineProperty(BigIntStats.prototype, Symbol.toStringTag, { value: "BigIntStats" });
function lastExactStatus() {
  "use shared";
  const [s, field] = [$create(BigIntStats.prototype), n => BigInt($c_sys_status_field(n))];
  const ms = n => {
    const [whole, part] = [$c_sys_status_field(n) * 1e3, $c_sys_status_field(n + 1) / 1e6];
    return BigInt(whole + (whole < 0 ? Math.ceil(part) : Math.floor(part)));
  };
  const joined = (n, unit) => field(n) * unit + field(n + 1);
  [s.dev, s.ino, s.mode, s.nlink] = [field(0), joined(22, 0x100000000n), field(1), field(2)];
  [s.uid, s.gid, s.rdev, s.size, s.blksize, s.blocks] = [field(3), field(4), field(5), field(8), field(6), field(9)];
  [s.atimeMs, s.mtimeMs, s.ctimeMs, s.birthtimeMs] = [ms(14), ms(16), ms(18), ms(20)];
  [s.atimeNs, s.mtimeNs] = [joined(14, 1000000000n), joined(16, 1000000000n)];
  [s.ctimeNs, s.birthtimeNs] = [joined(18, 1000000000n), joined(20, 1000000000n)];
  return s;
}

const traceDetail = 1;
function hasWaiters() {
  return false;
}
const noteFollower = () => {};
function findLeads(first, watches) {
  const found = $c_dyn_leads(first);
  if (found[found.length - 1] !== first || (engineLeads && !watches)) return found;
  // Only the engine can hide a trail, and not a server that waits for its handler.
  for (let at = 0; at < found.length; at++) if (found[at].$$handled === 1) return found;
  return ($pop(found), found);
}
/** The last reaction of a promise that the loader watches. The next one takes its place. */
const LEAD_MARK = () => {};
function watchLeads(promise) {
  const others = promise.$$first;
  if (others === undefined) promise.$$first = LEAD_MARK;
  else if (($is(others, "array") ? others[others.length - 1] : others) !== LEAD_MARK) addReaction(promise, LEAD_MARK);
}
const noteSpecies = o => void (o === Promise && $c_dyn_distrust_species());
function clonePlainly(x, copies, depth) {
  const out = ($runtimeOnly(), $c_dyn_plain_copy(x));
  if (!out) return;
  $call(MAP_SET, copies, x, out);
  return $c_dyn_clone_members(objectOnly(out), cloneOf, copies, depth + 1) ? out : copies;
}
// A promise keeps its shape, by which steps.h knows it: the reason is in place of the value, and several reactions are in a list.
const rejectionOf = promise => promise.$$value;
const setRejection = (promise, reason) => void $store(promise, "value", reason);
/** Rejected promises, each with its context behind it. Most get a handler while they are here, and so keep their shape. */
const rejectionContexts = [];
function keepRejectionContext(promise) {
  const context = currentContext();
  if (!context || promise.$$handled === true) return;
  ($push(rejectionContexts, $any(promise)), $push(rejectionContexts, $any(context)));
}
function attachRejectionContexts() {
  for (let n = 0; n < rejectionContexts.length; n += 2) {
    const promise = $at(rejectionContexts, n);
    if (promise.$$handled !== true)
      [promise.$$rejectedIn, hasRejectionContexts] = [$at(rejectionContexts, n + 1), true];
  }
  $truncate(rejectionContexts, 0);
}
function addReaction(promise, reaction) {
  const others = promise.$$first;
  if ($is(others, "array")) {
    if (others[others.length - 1] === LEAD_MARK) ($pop(others), $push(jobs, announceLead));
    $push(others, $any(reaction));
  } else if (others === LEAD_MARK) ((promise.$$first = reaction), $push(jobs, announceLead));
  else promise.$$first = $any([others, reaction]);
}
function settle(promise, state) {
  promise.$$state = state;
  noteContext(promise);
  const reactions = promise.$$first;
  promise.$$first = undefined;
  if ($is(reactions, "array")) for (let i = 0; i < reactions.length; i++) $push(jobs, $at(reactions, i));
  else if (reactions !== undefined) $push(jobs, reactions);
}
// The iterator helpers. See stages.h.
const [STAGE_MAPS, STAGE_FILTERS, STAGE_FLATTENS, STAGE_TAKES, STAGE_DROPS] = [0, 1, 2, 3, 4];
const mappedSteps = (steps, change) => $c_dyn_stage(steps, STAGE_MAPS, change, 0);
const filteredSteps = (steps, test) => $c_dyn_stage(steps, STAGE_FILTERS, test, 0);
const flattenedSteps = (steps, change) => $c_dyn_stage(steps, STAGE_FLATTENS, change, 0);
const firstSteps = (count, steps) => $c_dyn_stage(steps, STAGE_TAKES, undefined, count);
const laterSteps = (count, steps) => $c_dyn_stage(steps, STAGE_DROPS, undefined, count);
/** What `dyn_stage` does. Inference has the types of the slots from here. */
function newStage(steps) {
  const stage = new HelperSteps($any(steps), advanceStage, readStage);
  return (($any(stage).$$inner = $any(steps)), stage);
}
function advanceStage() {
  return (this.$$last = $c_dyn_advance_stage(this, END_OF_STEPS)) !== END_OF_STEPS;
}
function readStage() {
  return this.$$last;
}
function closeUpstream(stage) {
  if (stage.$$inner) guarded(stage.$$upstream, () => stage.$$inner.$$close());
  stage.$$upstream.$$close();
}
let pulledValue;
const hasStep = steps => (pulledValue = $c_dyn_pull(steps, END_OF_STEPS)) !== END_OF_STEPS;
function valueOfStep(steps) {
  const value = pulledValue;
  return ((pulledValue = undefined), value);
}
/** An async iterator for a synchronous one. The program never sees it. */
class LiftedSteps {
  constructor(iterator, next) {
    $any(this).$$lifted = $any(iterator);
    this.$$next = $any(next);
  }
  next(...sent) {
    return liftedStep(this.$$lifted, this.$$next, true, ...sent);
  }
  return(...sent) {
    return liftedStep(this.$$lifted, this.$$lifted.return, false, ...sent);
  }
  throw(...sent) {
    return liftedStep(this.$$lifted, this.$$lifted.throw, true, ...sent);
  }
}
const lifted = (iterator, next) => new LiftedSteps(iterator, next);
let runningJob;
function runJob(job) {
  const outer = runningJob;
  try {
    ((runningJob = job), job());
  } finally {
    runningJob = outer;
  }
}
const awaitersOf = (promise, limit) => $c_dyn_awaits(promise, limit);
function awaitingPositions(limit) {
  const positions = awaitersOf(runningJob, limit);
  return !reportsTick && (drains() || $c_host_runs_ticks()) ? [...listOnly(positions ?? []), 0] : positions;
}
/** An error that the system library makes in the event loop has no other frames. */
function noteRejection(promise, reason) {
  if ($is(reason, "object") && reason.$$frames && $c_dyn_flags(reason, "code") >= 0 && awaitersOf(promise, 1))
    reason.$$awaiters ??= framesAwaiting(promise);
}

/** From the first tick of a turn until no tick or job is left, Bun's stack traces have processTicksAndRejections. */
let isDraining = false;
/** The engine has yet to go on with that. See "leaveTicks". */
let hasLeftTicks = false;
const drains = () => isDraining || hasLeftTicks;
/** The error of a tick is reported outside of that frame. */
let reportsTick = false;
/** Bun only prints it for an error whose "stack" has been read. */
function withoutTicks(frames) {
  const start = frames.indexOf("\n    at processTicksAndRejections (native:");
  return start < 0 ? frames : frames.slice(0, start) + frames.slice(frames.indexOf(")", start) + 1);
}
function framesOf(o, isReport) {
  const frames = textOfFrames(o.$$frames, isReport);
  return (o.$$awaiters && !withoutTicks(frames) && textOfFrames(o.$$awaiters, isReport)) || frames;
}

function complain(kind, value, what) {
  if (!(kind > 0)) throw newStackOverflow(kind === -1);
  if (kind === 1) throwAbout("\0 is not an object" + QUOTES_ACCESS, value);
  if (kind === 3) throwAbout("\0 is not a constructor" + QUOTES_CALLER, value);
  if (kind === 4 && !$c_quoted_text()) throwReferenceError("Cannot access uninitialized variable.");
  if (kind === 4) throwReferenceError(`Cannot access '${$c_quoted_text()}' before initialization.`);
  if (kind === 5) throwAbout("Cannot access invalid private field" + QUOTES_ACCESS);
  if (kind > 5) throwTypeError(brokenAnnotation(kind, value, what));
  throwAbout("\0 is not a function" + QUOTES_CALLEE, value);
}
const TYPE_NAMES = "undefined null false true hole int number string symbol bigint object function".split(" ");
function brokenAnnotation(kind, value, what) {
  "use rare";
  if (kind === 6)
    return `A value of type ${typeof value === "number" ? TYPE_NAMES[value] : value} breaks the annotation "${what}"`;
  if (kind === 8) return `A subclass, a call without new or an odd prototype breaks the annotation "${what}"`;
  return `A change to ${what === undefined ? "" : `"${textOfKey(what)}" of `}${describeValue(value)} breaks its annotation`;
}
function refusePrivate() {
  throwTypeError(`A use of a private field of ${describeValue(this)} from outside breaks its annotation`);
}
/** The slots of all packed objects. See declared.h. */
const REFUSALS = new Array(90).fill([refusePrivate, refusePrivate]);
/** In the order of parts.h. */
const HELPERS = [
  ..."+ - * / % ** & | ^ << >> >>> lt le gt ge".split(" ").map(op => generalOperator(op, false)),
  ..."+ - * ^".split(" ").map(op => generalOperator(op, true)),
  generalOperator("tonumber", false),
  generalOperator("tonumber", true),
  generalOperator("tostring", false),
  looseEquals,
  complain,
  spread,
  (list, source) => spreadInto(listOnly(list), source),
  source => ($is(source, "array") && iteratesPlainly(source) ? source : iterate(source)),
  (steps, end) => (steps.$$step() ? steps.$$current() : end),
  steps => void steps.$$close(),
  steps => void steps.$$abandon(),
  source => ($is(source, "array") && iteratesPlainly(source) ? source : take(source)),
  taker => taker.$$next(),
  (value, frame) => {
    const promise = toAwaited(value);
    return (subscribe(promise, frame), promise);
  },
  settledValue,
  () => (__mentions.context && engineLeads ? handleFor($c_host_context(), false) : undefined),
  patternAt,
  re => (finishPattern(re.$$pattern), preparePattern(re)),
  re => preparePattern(re),
  patternToKeep,
  sourceToKeep,
  re => re.$$pattern.names,
  copyExcept,
  rejectPromise,
  subscribe,
  follow,
  stepsFrom,
  iteratorResult,
  nameOfGroup,
  (promise, next, result) => {
    try {
      afterFinally(promise, next, result);
    } catch (error) {
      rejectPromise(next, error);
    }
  },
  errors => new AggregateError(errors),
  returnQuietly,
  item => stepsOf(flattenable(item, false)),
  steps => !!steps.$$step(),
  LEAD_MARK,
  announceLead,
];

// Sealed built-ins. See src/parts/sealed.ts.

const SEALED = {
  Object,
  Array,
  String,
  Number,
  Boolean,
  Symbol,
  Math,
  JSON,
  Reflect,
  Map,
  Set,
  WeakMap,
  WeakSet,
  RegExp,
  ...{ Date, Promise, BigInt },
  ...{ Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array },
  ...{ parseInt, parseFloat, isNaN, isFinite, encodeURI, encodeURIComponent, decodeURI, decodeURIComponent },
};
const STEPPING_PROTOTYPES = [
  ...[Steps, IndexSteps, EntrySteps, SetSteps, TextSteps, MatchSteps, Generator, AsyncGenerator].map(C => C.prototype),
  Object.getPrototypeOf(AsyncGenerator.prototype),
  ...PASSING_PROTOTYPES,
  ...FUNCTION_PROTOTYPES.slice(1),
];
const SEALED_OWNERS = [...Object.values(SEALED), TypedArray];
const SEALED_PROTOTYPES = [
  ...[...SEALED_OWNERS, Function, Iterator].flatMap(o => (o.prototype ? [o.prototype] : [])),
  ...STEPPING_PROTOTYPES,
];
const SEALED_HOLDERS = [...SEALED_OWNERS, ...SEALED_PROTOTYPES];
/** These stay the same functions, but their own members may change. */
const FIXED_GLOBALS = { Error, TypeError, RangeError };
const isFixedGlobal = o => o === Error || o === TypeError || o === RangeError;
const isBareFunction = f => typeof f === "function" && !$hasOwn(f, "prototype");
function functionsIn(o) {
  "use shared";
  const found = $any([]);
  for (const key of $c_dyn_keys(o, WITH_UNLISTED | WITH_NAMES | WITH_SYMBOLS)) {
    const member = $c_dyn_own(o, key);
    for (const f of $c_dyn_flags(o, key) >= ACCESSOR ? [member[0], member[1]] : [member])
      if (isBareFunction(f)) $push(found, f);
  }
  return found;
}
const isSealedHolder = o =>
  areBuiltinsSealed &&
  (isFixedGlobal(o) ||
    isSealedPromise(o) ||
    SEALED_HOLDERS.includes(o) ||
    (isBareFunction(o) && SEALED_HOLDERS.some(holder => functionsIn(objectOnly(holder)).includes(o))));
/** The engine does not hear of a change to it. */
const isOnlySealed = o => $hasOwn(objectOnly(o), "$$isOnlySealed");
/** Whether a new member would go against src/parts/world.ts. No built-in of the language looks for a registered symbol. */
const isNoticed = (o, key, d) =>
  isBareFunction(o) ||
  !SEALED_OWNERS.includes(o) ||
  isAccessor(d) ||
  key in o ||
  (typeof key === "symbol" && Symbol.keyFor(key) === undefined);
let areBuiltinsSealed = false;
function watchSealed(o) {
  if (!isWatched(o)) (($any(o).$$isOnlySealed = true), $c_dyn_watch(o));
}
/** Listeners get it without anybody passing it on. See "suspect_promise" of the solver. */
function sealRejected(promise) {
  if (areBuiltinsSealed) (($any(promise).$$isSealedPromise = true), watchSealed(objectOnly(promise)));
}
const isSealedPromise = o => $hasOwn(objectOnly(o), "$$isSealedPromise");
/** For fuzzers, which cannot replace the "toString" of functions. */
let functionText = "";
const textOfAllFunctions = () => functionText;
/** From "unsealedIn", between commas. */
let unsealed = "";
function isUnsealed(o, key) {
  "use shared";
  if (typeof key !== "string" || key.includes(",")) return false;
  if (o === Date) return unsealed.includes(`,Date.${key},`);
  if (FUNCTION_PROTOTYPES.includes(o))
    return o === Function.prototype && unsealed.includes(`,Function.prototype.${key},`);
  const maker = SEALED_PROTOTYPES.includes(o) && $c_dyn_own(o, "constructor");
  return typeof maker === "function" && unsealed.includes(`,${textOnly(maker.name)}.prototype.${key},`);
}
function sealBuiltins(text, codes) {
  if (areBuiltinsSealed) return;
  functionText = textOnly(text);
  unsealed = `,${textOnly(codes)},`;
  areBuiltinsSealed = true;
  $c_dyn_sealed();
  for (const o of STEPPING_PROTOTYPES) {
    watchSealed(objectOnly(o));
    for (const f of functionsIn(objectOnly(o))) watchSealed(objectOnly(f));
  }
}
function refuseIfSealed(o, key, d) {
  if (!areBuiltinsSealed) return;
  const flags = $c_dyn_flags(o, key);
  const keepsValue = d && !isAccessor(d) && !(flags >= ACCESSOR ? isData(d) : $hasOwn(d, "value"));
  if ((flags >= 0 ? keepsValue : !d) || (!(d && isAccessor(d)) && isUnsealed(o, key))) return;
  if (isSealedPromise(o) && (flags >= 0 || !(key in Promise.prototype))) return;
  // A host hides these from its guests.
  if (key === "constructor" && d && !d.set && FUNCTION_PROTOTYPES.includes(o)) return;
  if (
    o.$$path === '["globalThis"]'
      ? $c_dyn_flags(SEALED, key) >= 0 || $c_dyn_flags(FIXED_GLOBALS, key) >= 0 || key === "globalThis"
      : isFixedGlobal(o)
        ? key in Function.prototype
        : isSealedHolder(o) && (flags >= 0 || isNoticed(o, key, d))
  )
    throwTypeError(`Cannot change "${String(key)}" of a built-in in a sealed program`);
}
