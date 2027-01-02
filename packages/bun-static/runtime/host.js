// The static half of the bridge to the engine. engine.js is the other half. prelude.js explains the notation.
//
// A message to the engine is an operation's name and values. One from the engine is an operation's number, then a value if it
// is a reply, or else a count and values. A value is one of the tags of protocol.js and what that tag needs.
//
// "use reserve" gives a function more stack than its callers have, so that an overflow rarely cuts a message.
// A full heap still may. So whatever starts a message drops it if it throws, and each request of the engine gets one reply in any case.
//
// Whatever `send` is given is inferred to be readable, writable and callable with anything that `receive` can return.

/** Once the engine has objects of the program, it runs the event loop and ends the process. */
let engineLeads = false;
const beforeSwitch = () => {};
let exposesObjects = false;
let nextId = 0;
let sweepAt = 64;
/** In a large table, the handles that have come since the last sweep have sweeps of their own before this count. */
let fullSweepAt = 0;
let youngStep = 0;
const youngIds = [];
let handleCount = 0;
const handles = [];
const exposed = new Map();
const exposedIds = new Map();
const shown = new Map();
const shownIds = new Map();
const environments = new Map();
const takeInteger = () => $c_host_take_number() | 0;
/** Those above are for static_tier/borrowers.h. */
const MAX_OBJECT_ID = MAX_ID & 0x3fffffff;
/** No id between the latest and this one has been used. A busy program runs out of them within hours. */
let freshIds = MAX_OBJECT_ID;
const newId = () => (nextId = nextId < freshIds ? (nextId + 1) & 0x7fffffff : idToReuse());
function idToReuse() {
  "use reserve";
  "use shared";
  "use rare";
  let id = nextId;
  do id = (id + 1) & MAX_OBJECT_ID;
  while (!id || exposed.has(id) || shown.has(~id) || environments.has(id));
  return ((freshIds = 0), id);
}

// Questions about primitives, which expose nothing and keep their results typed.

/** A getter may use the engine, so these are read before the message starts. */
function namesOfFunctions(values) {
  const names = [];
  for (const f of values) {
    const name = typeof f === "function" && !$is(f, "host") && f.name;
    if (typeof f === "function") $push(names, typeof name === "string" ? name : "");
  }
  return names;
}
function sendAsked(x, names) {
  if (typeof x !== "function") return sendPrimitive(x);
  ($c_host_number(Tag.SOME_OBJECT), $c_host_number(2), $c_host_text($shift(names)));
}
function sendPrimitive(x) {
  "use shared";
  if (typeof x === "number") ($c_host_number(Tag.NUMBER), $c_host_number(x));
  else if (typeof x === "string") ($c_host_number(Tag.STRING), $c_host_text(x));
  else if (typeof x === "bigint") ($c_host_number(Tag.BIGINT), $c_host_text($c_big_text(x.$$value, 16) ?? ""));
  else if ($is(x, "object")) ($c_host_number(Tag.SOME_OBJECT), $c_host_number(+$is(x, "array")));
  else $c_host_number(x === undefined ? Tag.UNDEFINED : x === null ? Tag.NULL : x ? Tag.TRUE : Tag.FALSE);
}
/** The answer as text. */
function ask(what, ...values) {
  "use single";
  "use rare";
  if (!__mixed) return $c_sys_trap(what);
  // An error message describes such a value.
  for (const value of values)
    if (__open && ($is(value, "object") || typeof value === "symbol")) return askAbout(what, ...values);
  const names = namesOfFunctions(values);
  replayChanges();
  beforeQuestion();
  // The engine may get to a built-in that an open program has replaced.
  __open && engineLeads ? ($c_host_text("answer"), sendPrimitive(what)) : $c_host_text(what);
  try {
    for (const value of values)
      // As a mere number, the id would not keep a collection from releasing the handle.
      what === "same" && $is(value, "host") ? $c_host_reference(Tag.HOST, idOf(value)) : sendAsked(value, names);
    return answer();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
const withCode = (error, code) => ((error.code = code), error);
/** Most errors of Bun's inherit their code, and have it in their text. */
const [CodedTypeError, CodedRangeError] = [TypeError, RangeError].map(Base => {
  class Coded extends Base {
    constructor(message, code) {
      super(message);
      this.$$errorCode = code;
    }
    get code() {
      return this.$$errorCode;
    }
    set code(code) {
      if (this instanceof Error) this.$$errorCode = code;
    }
    toString() {
      return `${textOnly(this.name)} [${textOnly(this.$$errorCode)}]: ${textOnly(this.message)}`;
    }
  }
  return (delete Coded.prototype.constructor, Coded);
});
function answer() {
  "use reserve";
  "use shared";
  if (__open && engineLeads)
    try {
      const reply = awaitEngine();
      return textOnly(typeof reply === "bigint" ? reply.$$value : reply);
    } catch (reply) {
      if (typeof reply !== "string") throw reply;
      throwAnswer(reply);
    }
  $c_host_switch(0, 0, 2);
  const hasFailed = takeInteger() === Op.THROW;
  const reply = (takeInteger(), $c_host_take_text());
  $c_host_end_message();
  return hasFailed ? throwAnswer(reply) : reply;
}
function throwAnswer(reply) {
  "use shared";
  if (__open && $c_host_is_stopping()) throw "Script execution was terminated";
  const error = $c_str_slice(reply, 0, $c_str_find(reply, " ", 0));
  const end = $c_str_find(reply, " ", error.length + 1);
  const code = $c_str_slice(reply, error.length + 1, end);
  const text = $c_str_slice(reply, end + 1, reply.length);
  if (code && error === "RangeError") throw new CodedRangeError(text, code);
  if (code && error === "TypeError") throw new CodedTypeError(text, code);
  if (code) throw withCode(error === "RangeError!" ? new RangeError(text) : new TypeError(text), code);
  throw error === "RangeError"
    ? new RangeError(text)
    : error === "SyntaxError"
      ? new SyntaxError(text)
      : new TypeError(text);
}

function hashOf(key) {
  // A built-in function and the handle to the engine's version of it are one key.
  if (typeof key === "function") return $hash($is(key, "host") || $is(key, "shared") ? 0 : key);
  return $hash(typeof key === "bigint" ? key.$$value : key);
}

// Symbols. The key of one is "#" and a well-known name, "@" and a name in the registry, or "%" and one of Bun's modules with its description.

const privateKeys = new Map();
/** The host and the system library share the symbol with PROMISIFY_KEY. */
const resultNames = { symbol: undefined };
function symbolOfModule(module, description) {
  const symbol = module === "promisify" ? (resultNames.symbol ??= Symbol(description)) : Symbol(description);
  return (privateKeys.set(symbol, `%${module} ${description}`), symbol);
}
__native(symbolOfModule, (module, description) => symbolFor(`%${module} ${description}`, `${description}`));
const registry = new Map();
function newSymbol(description, key) {
  "use shared";
  if (description !== undefined && description.length > 24) description = $c_str_apart(description) ?? description;
  const symbol = $c_symbol_new(Symbol.iterator, description ?? "");
  $store(symbol, "description", description);
  $store(symbol, "key", key);
  return symbol;
}
function symbolFor(key, description) {
  "use shared";
  if (!registry.size)
    for (let n = 0, s; (s = $c_symbol_at(Symbol.iterator, n)) !== undefined; n++)
      if (s?.$$key) registry.set(s.$$key, s);
  if ((registry.size < 4096 || key[0] !== "@") && !registry.has(key)) registry.set(key, newSymbol(description, key));
  return registry.get(key) ?? passingSymbol(key, description);
}
/** The rest of the registry has the distances of its symbols from Symbol.iterator, which do not keep them. */
const passingSymbols = new Map();
let pruneSymbolsAt = 4096;
function symbolIfKept(key, distance) {
  const symbol = $c_symbol_behind(Symbol.iterator, distance | 0);
  return symbol?.$$key === key ? symbol : undefined;
}
function passingSymbol(key, description) {
  "use shared";
  "use rare";
  const known = symbolIfKept(key, passingSymbols.get(key) ?? 0);
  if (known) return known;
  if (passingSymbols.size >= pruneSymbolsAt) {
    passingSymbols.forEach((distance, other) => void (symbolIfKept(other, distance) || passingSymbols.delete(other)));
    pruneSymbolsAt = passingSymbols.size + (passingSymbols.size >> 2) + 4096;
  }
  const symbol = newSymbol(description, key);
  const distance = (($c_address_of(symbol) / 16) | 0) - (($c_address_of(Symbol.iterator) / 16) | 0);
  return (passingSymbols.set(key, distance | 0), symbol);
}
const registeredSymbol = name => symbolFor(`@${name}`, name);
__native(Symbol, function (description) {
  "use call";
  return newSymbol(description === undefined ? undefined : `${description}`, "");
});

// Values

/** `writes` is false for the engine's built-ins that only look at a value. Their objects have negative ids. */
function sender(objects, ids, writes) {
  function sendObject(o) {
    "use sparse";
    "use reserve";
    if (writes && !$is(o, "typed") && !(o instanceof ArrayBuffer)) exposesObjects = true;
    let id = ids.get(o);
    if (id === undefined) {
      objects.set((id = writes ? newId() : ~newId()), o);
      try {
        ids.set(o, id);
      } catch (error) {
        // It is in both tables, or in neither.
        throw (objects.delete(id), error);
      }
    }
    $c_host_reference(Tag.STATIC, id);
    // Built-ins of the engine do not accept a proxy for most of these, so it makes one of its own.
    if ($is(o, "typed")) sendView(o, o.constructor.name);
    else if (o instanceof DataView && o.$$view) sendView(o.$$view, "DataView");
    else if (__mentions.byteStreams && o instanceof ArrayBuffer && o.$$isMemory) {
      ($c_host_text("pinned"), $c_host_reference(Tag.STATIC, id));
      ($c_host_text("buffer"), $c_host_bytes(o.$$bytes), $c_host_number(Tag.END));
    } else if (o instanceof ArrayBuffer && o.$$bytes) ($c_host_text("buffer"), $c_host_bytes(o.$$bytes));
    else if (o instanceof RegExp && o.$$pattern)
      sendCopy("pattern", o.$$pattern.source, o.$$pattern.flags, o.$$lastIndex);
    else if (primitiveIn(o) !== undefined) ($c_host_text("primitive"), send(o.$$primitive), $c_host_number(Tag.END));
    else if (o instanceof Date) sendCopy("date", o.$$time);
    else if (o instanceof Promise) sendPromise(o);
    else if (o.$$isCopied) o.$$send();
    else if ($is(o, "closure")) sendCopy("closure", o.$$boundTarget?.$$boundName ?? o.$$name, o.$$length);
    else if ($is(o, "array")) ($c_host_text("array"), $c_host_number(SPARSE.length(o)));
    else if (writes && $is(o, "plain") && $c_host_is_record(o)) ($c_host_text("record"), $c_host_record(o));
    else $c_host_text(typeof o === "function" ? "function" : isRealError(o) ? "error" : "object");
  }
  return x => {
    "use reserve";
    "use shared";
    if ($is(x, "host")) $c_host_reference(Tag.HOST, x.$$value);
    else if ($is(x, "shared")) ($c_host_number(Tag.SHARED), $c_host_text(x.$$path));
    else if ($is(x, "object")) sendObject(x);
    else typeof x === "symbol" ? sendSymbol(x) : sendPrimitive(x);
  };
}
const isRealError = o => o instanceof Error && $hasOwn(o, "$$error") && !$hasOwn(o, "constructor");
function sendCopy(kind, a, b, c) {
  "use reserve";
  "use shared";
  ($c_host_text(kind), sendPrimitive(a), sendPrimitive(b), sendPrimitive(c), $c_host_number(Tag.END));
}
function sendPromise(promise) {
  "use reserve";
  "use shared";
  sendCopy("promise", promise.$$state !== PENDING);
}
function sendSymbol(x) {
  "use reserve";
  $c_host_number(Tag.SYMBOL);
  $c_host_symbol(x);
  $c_host_text(x.$$key);
  sendPrimitive(x.$$description);
}
const newHandle = (id, isFunction) => (isFunction ? $box("function", id) : $box("object", id));
const idOf = handle => handle.$$value;
const builtinAt = () => {};
const hasNewArrivals = () => false;
const loadArrivals = () => {};
const ourVersionOf = o => o;
const isPinned = () => false;
function noteTables() {
  "use reserve";
  const ids = exposed.$$keys;
  // A dead key has no hash.
  if (!exposedIds.$$buckets) exposedIds.$$rehash();
  ($push(ids, 1), $c_weak_note_tables(exposed.$$values, exposedIds.$$keys, handles, ids), $pop(ids));
}
const leastSweep = () => 64;
const replayChanges = () => {};
const beforeQuestion = () => {};
const askAbout = () => "";
const hasOwnExit = () => false;
const send = sender(exposed, exposedIds, true);
const show = sender(shown, shownIds, false);
function sendView(view, name) {
  "use reserve";
  $c_host_text("view");
  sendPrimitive(name);
  send(view.buffer);
  (sendPrimitive(view.byteOffset), sendPrimitive(view.length), $c_host_number(Tag.END));
}
function receive() {
  "use reserve";
  "use shared";
  const tag = takeInteger();
  if (tag === Tag.NUMBER) return $c_host_take_number();
  if (tag === Tag.STRING) return $c_host_take_text();
  if (tag === Tag.BIGINT) return bigint($c_host_take_text());
  if (tag < Tag.NUMBER) return tag === Tag.UNDEFINED ? undefined : tag === Tag.NULL ? null : tag === Tag.TRUE;
  const id = takeInteger();
  if (tag === Tag.STATIC) return exposed.get(id) ?? $c_sys_trap("the engine keeping an object that it was only shown");
  if (tag === Tag.SYMBOL) {
    const known = $c_symbol_with_id(Symbol.iterator, id);
    if (known !== undefined) return known;
    const key = $c_host_take_text();
    const description = takeInteger() === Tag.STRING ? $c_host_take_text() : undefined;
    const symbol = key ? symbolFor(key, description) : newSymbol(description, key);
    return ($c_symbol_pair(symbol, id), symbol);
  }
  if (__mentions.gifts && tag === Tag.GIFT) return receiveGift(id);
  if (!__inParts && tag === Tag.BYTES && (copiesBytes || copiesBuffers)) return receiveCopy(id);
  if (tag === Tag.BUILTIN) return builtinAt(id);
  if (tag === Tag.HOST_LARGE) sweepAt = 0;
  return ownerOf(handleFor(id, tag === Tag.HOST_FUNCTION));
}
/** Passes over what is left of the engine's message, if anything. Only a sweep of their handles lets go of its objects. */
function skipMessage() {
  "use reserve";
  "use shared";
  "use rare";
  while ($c_host_skip_to_handle()) {
    const tag = takeInteger();
    handleFor(takeInteger(), tag === Tag.HOST_FUNCTION);
  }
}
const receiveGift = kind => (kind <= Gift.RECORD ? receiveHolder(kind) : receiveOtherGift(kind));
function receiveOtherGift(kind) {
  "use reserve";
  "use shared";
  "use rare";
  if (kind === Gift.FULFILLED || kind === Gift.PROMISE) {
    const promise = newPromise();
    kind === Gift.PROMISE ? followInEngine(promise, hostOnly(receive()), x => x, true) : fulfill(promise, receive());
    return promise;
  }
  if (kind === Gift.MORE) return ($c_host_take_more(+!!__mentions.writesInEngine), receive());
  if (kind >= Gift.DEEP) {
    // An earlier gift may have been cut.
    if (kind === Gift.DEEP && giftHolders.length) ($truncate(giftHolders, 0), $truncate(missingMembers, 0));
    const holder = receiveHolder(takeInteger());
    ($push(giftHolders, holder), $push(missingMembers, takeInteger()));
    return (kind === Gift.DEEP && receiveDeepMembers(), holder);
  }
  const count = takeInteger() & 0x1fffffff;
  const bytes = kind === Gift.BUFFER ? $typed("Buffer", count) : $typed("Uint8Array", count);
  return ($c_host_take_bytes(bytes), kind === Gift.ARRAY_BUFFER ? bufferOf(bytes) : bytes);
}
function receiveHolder(kind) {
  "use reserve";
  "use shared";
  "use expected lengths";
  let count = takeInteger() & 0x1fffffff;
  if (kind === Gift.LIST) {
    $c_expect_length(count);
    const list = [];
    for ($reserve(list, count); count > 0; count--) $push(list, receive());
    return list;
  }
  const record = {};
  for (; count > 0; count--) $define(record, $c_host_take_text(), receive());
  if ($is(record, "plain")) $c_reflect_trim(record);
  return record;
}
/** Deep in a gift, a list or a record comes empty, and its members follow. */
const [giftHolders, missingMembers] = [[], []];
function receiveDeepMembers() {
  "use reserve";
  "use shared";
  "use rare";
  while (giftHolders.length) {
    const holder = $pop(giftHolders);
    const count = $pop(missingMembers) | 0;
    if (count > 1) ($push(giftHolders, holder), $push(missingMembers, count - 1));
    if (!count || !holder) continue;
    if ($is(holder, "array")) $push(holder, receive());
    else $define(holder, $c_host_take_text(), receive());
  }
}
/** Settles a static promise with one of the engine. That holds the follower, which has nothing for it to see. */
function followInEngine(promise, handle, narrow, isGift) {
  const settled = (isFulfilled, x) => {
    retireFollower(follower);
    let value;
    try {
      if (!isFulfilled) throw x;
      value = narrow(x);
    } catch (error) {
      return settleNow(promise, false, error);
    }
    // What this calls is one instance for all followers, which would give each promise the values of all.
    if (__open) settleNow(promise, true, value);
    else ($store(promise, "value", value), settleNow(promise, true));
  };
  const follower = sendFollower(handle, settled, isGift);
  return promise;
}
const Reader = { JSON: 0, BYTES: 1, BUFFER: 2 };
/** See "watch_promise" in static_tier/stepping.h. */
const IF_SHORT = 1;
/**
 * For a request that src/bodies.ts expects to be as a server has made it. The result has only the type of `convert`.
 * The engine checks that. It gives any other body to the real reader, and turns the result back into text or bytes.
 */
function readBody(request, reader, convert) {
  const [promise, plain] = [newPromise(), hostOnly(engine("bytesOfRequest", request, reader))];
  const other = plain ? undefined : hostOnly(engine("readRequest", request, reader));
  const [reading, narrow] = [plain ?? other, x => convert(other ? engine("sourceOfResult", other, reader) : x)];
  // Long JSON is decoded where it is.
  const isGift = !other && !!__mentions.gifts && (reader !== Reader.JSON || IF_SHORT);
  if (!$c_host_read_result(idOf(reading) | 0)) return followInEngine(promise, reading, narrow, isGift);
  try {
    fulfill(promise, narrow(takeRead()));
  } catch (error) {
    rejectPromise(promise, error);
  }
  return promise;
}
/** An array of its own class, since the engine may have changed any other gift. */
function takeBody(x) {
  // The bytes have stayed in the engine if there is no room for them twice.
  const size = $is(x, "host") ? $c_host_view_size(idOf(x) | 0, 0) >>> 0 : 0;
  if (size > HUGE) needRoomForBytes(size);
  const bytes = $typed("Uint8Array", size);
  if ($is(x, "host")) $c_host_view_move(idOf(x) | 0, bytes);
  if ($is(x, "typed")) $c_bytes_hand_over(bytes, x);
  return bytes;
}
const bytesOfRequest = request => readBody(request, Reader.BYTES, takeBody);
const bufferOfRequest = request => readBody(request, Reader.BUFFER, x => bufferOf(takeBody(x)));
const jsonOfRequest = request => readBody(request, Reader.JSON, x => originalParse(textOfBody(request, x)));
function textOfBody(request, x) {
  if (typeof x === "string") return x;
  const bytes = x instanceof Uint8Array ? x : borrowedBytes(hostOnly(x));
  // An empty body is null for Bun. A missing one is never used up.
  if (!bytes.length && request.bodyUsed) return "null";
  if (!bytes.length) throw new SyntaxError("Unexpected end of JSON input");
  const hasMark = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const text = textOfBytes(bytes, hasMark ? 3 : 0, bytes.length, "utf8");
  $c_bytes_give_way(bytes, text);
  // Otherwise it would take a collection of each heap before the next body could have their memory.
  if (isWorthLending(x)) engine("freeBody", hostOnly(x));
  return text;
}
const originalParse = JSON.parse;
const { toString: textOfArray, join: joinOfArray } = Array.prototype;
const isStepOfStream = (next, source) =>
  $is(next, "host") && $is(source, "host") && $c_host_is_stream_step(idOf(next) | 0, idOf(source) | 0);
/** For a call that is only awaited. Neither its promise nor its result gets a handle. See static_tier/stepping.h. */
function stepInStream(next, source) {
  "use shared";
  const promise = newPromise();
  const follower = newFollower((outcome, x) => {
    retireFollower(follower);
    if (!outcome) return settleNow(promise, false, x);
    ($store(promise, "value", outcome === true ? x : { value: x, done: false }), settleNow(promise, true));
  });
  return (engine("advance", follower, hostOnly(next), hostOnly(source)), promise);
}
/** See "#callWithChunk" in lower.ts. */
const takesCopy = (f, self, bytes, isNew) =>
  $is(f, "host") &&
  $is(self, "host") &&
  isNew &&
  $is(bytes, "typed") &&
  bytes.length <= 1000 &&
  !bytes.$$buffer &&
  $c_host_takes_copy(bytes.length | 0, +__open);
/** Inference only expects the kinds that have gone to come back. */
let copiesBytes = false;
let copiesBuffers = false;
function receiveCopy(length) {
  "use reserve";
  "use shared";
  const [count, isBuffer] = [length & 1023, takeInteger()];
  const bytes = copiesBuffers && isBuffer ? $typed("Buffer", count) : copiesBytes && $typed("Uint8Array", count);
  if ($is(bytes, "typed")) return ($c_host_take_bytes(bytes), bytes);
}
function callWithCopy(f, self, bytes, isBuffer) {
  "use reserve";
  "use shared";
  if (!$is(f, "host") || !$is(self, "host") || !$is(bytes, "typed")) return;
  isBuffer ? (copiesBuffers = true) : (copiesBytes = true);
  ($c_host_text("call"), $c_host_reference(Tag.HOST, idOf(f)));
  $c_host_reference(Tag.HOST, idOf(self));
  ($c_host_number(Tag.BYTES), $c_host_number(+isBuffer), $c_host_number(idOf(self)), $c_host_bytes(bytes));
  try {
    return awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
/** For "for await". */
function stepsOfStream(iterator) {
  "use shared";
  "use rare";
  if (!$c_host_is_usual_iterator(idOf(iterator) | 0)) return iterator;
  const next = iterator.next;
  if (!isStepOfStream(next, iterator)) return iterator;
  return unbound({ next: () => stepInStream(hostOnly(next), iterator), return: x => iterator.return(x) });
}
/** As in static_tier/stepping.h. */
const Stepped = { NOT: 0, ITEM: 1, RESULT: 2, ERROR: 3 };
const isStepOfForm = next => __mentions.forms && $is(next, "host") && $c_host_is_form_step(idOf(next) | 0);
/** Leaves the item itself in "$$last". */
function stepInForm(steps, iterator) {
  "use shared";
  const outcome = $c_host_step_in_form(idOf(iterator) | 0);
  const found = outcome === Stepped.NOT ? engine("call", hostOnly(steps.$$next), iterator) : takeRead();
  if (outcome === Stepped.ERROR) throw found;
  if (outcome === Stepped.ITEM) return ((steps.$$last = found), true);
  return !found.done && ((steps.$$last = found.value), true);
}
class FormSteps extends ProtocolSteps {
  $$step() {
    return stepInForm(this, hostOnly(this.$$iterator));
  }
  $$current() {
    return this.$$last;
  }
}
function stepsOfHost(iterator) {
  "use shared";
  const next = iterator.next;
  return isStepOfForm(next) ? new FormSteps(iterator, next) : new ProtocolSteps(iterator, next);
}
/** They may still have their wrappers. */
const spareFollowers = [];
function retireFollower(follower) {
  "use shared";
  follower.$$onSettled = undefined;
  if (spareFollowers.length < 64) $push(spareFollowers, follower);
}
function newFollower(settled) {
  "use shared";
  const follower = spareFollowers.length ? $pop(spareFollowers) : $create(null);
  return ((follower.$$onSettled = settled), follower);
}
function sendFollower(handle, settled, isGift) {
  "use shared";
  // It stays until the engine has collected its wrapper, and the value may be large.
  const follower = newFollower((isFulfilled, x) => ((follower.$$onSettled = undefined), settled(isFulfilled, x)));
  return (engine("watch", handle, follower, isGift), follower);
}
/** Where a function of the engine leads, past bound functions and the proxies of other realms. */
const Origin = { MAIN: 0, FOREIGN: 1, STATIC: 2 };
/** The function of another realm that this one is or stands for, if any. */
function foreignTargetOf(given) {
  for (let f = given; typeof f === "function";)
    if ($is(f, "host")) {
      const origin = $c_host_origin(idOf(f) | 0);
      if (origin !== Origin.STATIC) return origin === Origin.FOREIGN ? f : undefined;
      f = engine("originOf", f);
    } else f = !__open || $hasOwn(f, "$$boundTarget") ? f.$$boundTarget : undefined;
}
/** The last comes with the value's "then", which has been read. */
const Outcome = { REJECTED: 0, RESOLVED: 1, INSPECTED: 2 };
/** The engine makes the resolving functions, in the realm of the target. */
function callForeignThen(promise, then, thenable, target) {
  "use rare";
  let isDone = false;
  /** Returns true for the promise itself, and then gets an error of that realm. */
  const take = (outcome, value, method) => {
    if (isDone) return;
    if (outcome === Outcome.RESOLVED && value === promise) return true;
    isDone = true;
    if (outcome === Outcome.REJECTED) rejectPromise(promise, value);
    else if (outcome === Outcome.RESOLVED) resolvePromise(promise, value);
    else if (typeof method !== "function") fulfill(promise, value);
    else
      $push(
        jobs,
        inCurrentContext(() => callThen(promise, method, value)),
      );
  };
  try {
    engine("callThen", target, then, thenable, take);
  } catch (error) {
    take(Outcome.REJECTED, error, undefined);
  }
}
function handleFor(id, isFunction) {
  "use reserve";
  "use shared";
  const known = handles[id];
  if (known !== undefined) return known;
  const handle = newHandle(id, isFunction);
  while (handles.length <= id) $push(handles, undefined);
  $put(handles, id, handle);
  if (!__inParts && sweepAt < fullSweepAt) $push(youngIds, id);
  return (handleCount++, handle);
}
/** Lets go of the objects whose wrappers are gone, and of the handles that only the table still has, each time it has doubled. */
function sweepTables() {
  "use reserve";
  "use shared";
  try {
    for (let id; (id = $c_host_collected());) id === -1 ? tidyTables() : removeFromTables(exposed.get(id), id);
  } catch {
    // There is no room for a smaller table. The entry has gone all the same, and the others can wait.
  }
  if (handleCount < sweepAt) return;
  ($c_host_tidy(), $c_weak_note_handles(handles));
  const delay = __inParts || $c_dyn_used_pages() < 128 ? ($c_settle(), 0) : settleLargeHeap();
  forgetContexts();
  const before = handleCount;
  // Each collection of a closed program lets go of handles too.
  if (!__open) handleCount -= $c_weak_take_dead_handles();
  const isYoung = !__inParts && sweepAt > 0 && sweepAt < fullSweepAt;
  for (let n = 0, count = isYoung ? youngIds.length : handles.length; n < count; n++) {
    const id = isYoung ? $at(youngIds, n) | 0 : n;
    const handle = $at(handles, id);
    if (handle === undefined) continue;
    if ($c_host_release(id, +($c_has_one_owner(handle) && !isPinned(handle))))
      ($put(handles, id, undefined), handleCount--);
  }
  if (!isYoung) fullSweepAt = 2 * handleCount + leastSweep() + delay + (handles.length >> 3);
  sweepAt = fullSweepAt;
  if (__inParts) return;
  // What they free dies young in the engine too.
  youngStep = isYoung && 4 * (before - handleCount) < youngIds.length ? 4 * youngStep : 4096 + 16 * delay;
  $truncate(youngIds, 0);
  if (youngStep < 2 ** 18 && 4 * youngStep < handleCount) sweepAt = $min(sweepAt, handleCount + youngStep);
}
function removeFromTables(o, id) {
  "use inline";
  try {
    exposedIds.delete(o);
  } catch (error) {
    throw (exposedIds.has(o) || exposed.delete(id), error);
  }
  exposed.delete(id);
}
let lastSettling = 0;
/** Even a young collection reads all of a dictionary that has changed. Returns how many handles pay for the time, unless that was an exception. */
function settleLargeHeap() {
  "use reserve";
  "use shared";
  const [before, start] = [lastSettling, $c_sys_clock(1)];
  $c_settle();
  lastSettling = $min(500 * ($c_sys_clock(1) - start), $c_dyn_used_pages()) | 0;
  return $min(before, lastSettling);
}
/** Does the bookkeeping for what joint collections have freed. See static_tier/joint.h. */
function tidyTables() {
  "use reserve";
  "use shared";
  if (!$c_weak_knows_tables()) return void noteTables();
  if (!__inParts) {
    for (let at = exposedIds.$$keys.length; (at = $c_weak_take_dead_key(at)) >= 0;) {
      unlink(exposedIds.$$table, exposedIds.$$buckets, at);
      exposedIds.$$size = (exposedIds.$$size - 1) & 536870911;
      $clear(exposedIds.$$keys, at);
      exposed.delete($at(exposedIds.$$values, at));
    }
  }
  const dead = $c_weak_take_dead_handles();
  if (!dead) return;
  handleCount -= dead;
  $truncate(youngIds, 0);
}

// Requests to the engine

function engine(operation, ...values) {
  "use reserve";
  "use shared";
  if (!engineLeads) handOver();
  $c_host_text(operation);
  try {
    for (const value of values) send(value);
    return awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
/** The name of the next reply. */
let replyName = "return";
const ownerOf = handle => handle;
const sendable = x => x;
const sendableOrAsItIs = x => x;
const giveContext = () => {};
const takeContext = () => {};
const forgetContexts = () => {};
/** The error is the reply in any case. */
function giveContextWithError() {
  "use reserve";
  try {
    giveContext();
  } catch {}
}
const serveOwnTask = (request, values) => serve(request, values);
const isOwnTask = request => request === Op.JOB || (request >= Op.TICK && request <= Op.SETTLED);
const isAboutKey = request => false;
const replyAboutKey = (request, count) => {};
function awaitEngine() {
  "use reserve";
  "use shared";
  if (__mentions.writesInEngine) $c_host_expect_returns();
  let value, isThrown;
  // Nothing may leave this loop while the engine waits for a reply, or it would take that of another request.
  for (let owesReply = false; ;)
    try {
      if (changedTexts) sendChangedTexts(changedTexts);
      beforeSwitch();
      $c_host_switch(jobs.length - announcedJobs, ticks.length - announcedTicks, +(rejections.length > 0));
      announcedJobs = jobs.length;
      announcedTicks = ticks.length;
      const request = takeInteger();
      if (request <= Op.THROW) {
        owesReply = false;
        ((isThrown = request === Op.THROW), (value = receive()));
        (sweepTables(), $c_host_end_message());
        break;
      }
      owesReply = true;
      const count = takeInteger();
      if (__open && isAboutKey(request)) {
        replyAboutKey(request, count);
        continue;
      }
      const values = [];
      $reserve(values, count & 0xffff);
      for (let n = 0; n < count; n++) $push(values, receive());
      if (request === Op.SWEEP) sweepAt = 0;
      (sweepTables(), $c_host_end_message());
      if (__open && hasNewArrivals()) {
        loadArrivals();
        for (let n = 0; n < values.length; n++) $put(values, n, ourVersionOf($at(values, n)));
      }
      let result;
      let hasContext = false;
      try {
        if (request === Op.INSPECT) {
          const found = inspect(shown.get(values[0]), values[1], values[2], values[3], values[4]);
          ($c_host_text("return"), show(found));
          continue;
        }
        // Nothing may cross in the middle of a collection.
        if (request !== Op.SWEEP && !isOwnTask(request)) (takeContext(), (hasContext = true));
        result = sendable(__open && isOwnTask(request) ? serveOwnTask(request, values) : serve(request, values));
        if (hasContext) giveContext();
        $c_host_text(replyName);
        replyName = "return";
      } catch (error) {
        // Any code may throw these two, so exposing one would make every message in the program unknown.
        if (exposesObjects) result = error;
        else result = error instanceof TypeError || error instanceof RangeError ? copyOfError(error) : error;
        if (__open) result = sendableOrAsItIs(result);
        if (__open && hasContext) giveContextWithError();
        $c_host_text("throw");
      }
      send(result);
    } catch (error) {
      skipMessage();
      if (!owesReply) throw error;
      // The error itself could not cross either.
      ($c_host_drop_message(), $c_host_text("refuse"));
    }
  if (isThrown) throw (takeContext(), value);
  const ours = __open && hasNewArrivals() ? (loadArrivals(), ourVersionOf(value)) : value;
  return (takeContext(), ours);
}
/** As `engine`, for the most frequent request. */
function requestMember(handle, key) {
  "use reserve";
  "use shared";
  if (!engineLeads) handOver();
  $c_host_text("get");
  try {
    ($c_host_reference(Tag.HOST, idOf(handle)), $c_host_number(Tag.STRING), $c_host_text(key));
    return awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
/** If so, `takeRead` has the value. */
const readsAtOnce = (handle, key) =>
  typeof key === "string"
    ? $c_host_read_member(idOf(handle) | 0, key)
    : isUpTo(key, 2 ** 31) && $c_host_read_element(idOf(handle) | 0, numberOnly(key) | 0);
function takeRead() {
  "use reserve";
  "use shared";
  try {
    const value = receive();
    (handleCount < sweepAt || sweepTables(), $c_host_end_message());
    return __open && hasNewArrivals() ? (loadArrivals(), ourVersionOf(value)) : value;
  } catch (error) {
    throw (skipMessage(), error);
  }
}
const HOST_WORD = new Uint8Array(8);
/** An element of an array of BigInts, or undefined. */
function readWord(handle, key) {
  const isSigned =
    __mentions.bigViews && isUpTo(key, 2 ** 31)
      ? $c_host_move_word(idOf(handle) | 0, numberOnly(key) | 0, HOST_WORD, 0)
      : -1;
  if (isSigned >= 0) return readBigInt(HOST_WORD, 0, false, isSigned > 0);
}
function writesAtOnce(handle, key, x) {
  if (!isUpTo(key, 2 ** 31)) return false;
  if (typeof x === "number") return $c_host_write_element(idOf(handle) | 0, numberOnly(key) | 0, x);
  if (!__mentions.bigViews || typeof x !== "bigint") return false;
  return (
    writeBigInt(HOST_WORD, 0, false, x),
    $c_host_move_word(idOf(handle) | 0, numberOnly(key) | 0, HOST_WORD, 1) >= 0
  );
}
/** A list is an array that iterates as usual. */
const HostKind = { OTHER: 0, RECORD: 1, LIST: 2 };
const kindOfHost = x => ($is(x, "host") ? $c_host_kind(idOf(x) | 0) : HostKind.OTHER);
const iteratesAsBytes = handle => $c_host_byte_count(idOf(handle) | 0) > 64 && engine("iteratorOf", handle) === handle;
class HostSteps extends Steps {
  constructor(list) {
    super();
    this.$$hostList = list;
    this.$$index = -1;
  }
  $$step() {
    return (this.$$index = $min(this.$$index + 1, 2147483647)) < numberOnly(this.$$hostList.length);
  }
  $$current() {
    return this.$$hostList[this.$$index];
  }
}
const Access = { SIGNED: 4, FLOAT: 8, BIG: 16, WRITING: 32, BUFFER: 64 };
const orNaN = x => (typeof x === "number" ? x : NaN);
/** See `host_access`. */
const accessAtOnce = (f, self, a, b, c) =>
  $is(self, "host") && $is(f, "host") && typeof a === "number"
    ? $c_host_access(idOf(f) | 0, idOf(self) | 0, a, orNaN(b), +!!b + 2 * +!!c)
    : NaN;
const isLongList = x => $is(x, "host") && $c_host_is_walkable(idOf(x) | 0);
const walkerOf = (f, self) => ($is(f, "host") && isLongList(self) ? $c_host_walker(idOf(f) | 0) : 0);
/** If the engine walked its array, each call of a static function would be a request. */
function walkOrCall(kind, method, list, ...args) {
  const f = args[0];
  if (typeof f !== "function" || $is(f, "host") || !$is(list, "host") || !isLongList(list))
    return engine("call", method, list, ...args);
  return walkHost(kind, list, f, args.length > 1, args[1]);
}
function walkHost(kind, list, f, hasSecond, second) {
  "use single";
  const [out, length] = [[], $c_host_length(idOf(list) | 0)];
  for (let n = 0; n < length; n++) {
    const isRead = readsAtOnce(list, n);
    if (!isRead && kind !== Walk.find && kind !== Walk.findIndex && !(n in list)) {
      if (kind === Walk.map) appendHole(out);
      continue;
    }
    const item = isRead ? takeRead() : list[n];
    if (kind === Walk.reduce) {
      ((second = hasSecond ? f(second, item, n, list) : item), (hasSecond = true));
      continue;
    }
    const result = $call(f, second, item, n, list);
    if (kind === Walk.map || (kind === Walk.filter && result)) $push(out, kind === Walk.map ? result : item);
    else if (kind === Walk.every ? !result : kind >= Walk.some && result)
      return kind === Walk.find ? item : kind === Walk.findIndex ? n : kind === Walk.some;
  }
  if (kind === Walk.reduce) return hasSecond ? second : throwTypeError("reduce of empty array with no initial value");
  if (kind === Walk.some || kind === Walk.every) return kind === Walk.every;
  return kind === Walk.findIndex ? -1 : kind === Walk.map || kind === Walk.filter ? out : undefined;
}
/** Until the engine runs code, its version of a stand-in has only the names that the build has seen. */
function lacks(standIn, key) {
  const names = $is(standIn, "host") ? undefined : standIn.$$allNames;
  return !engineLeads && typeof key === "string" && names !== undefined && $c_str_find(names, `\n${key}\n`, 0) < 0;
}
/** infer.ts calls these for an operation on an object of the engine. The first five have the callee in their own place. */
const ON_HOST = {
  call: function callee(...args) {
    return engine("call", callee, this, ...args);
  },
  access: function callee(...args) {
    const result = accessAtOnce(callee, this, args[0], args[1], args[2]);
    return result < Infinity ? result : result === Infinity ? undefined : engine("call", callee, this, ...args);
  },

  read: function callee(...args) {
    if (printsTables && callee === console.table && $is(args[0], "object"))
      return showTo(callee, this, rowsOf(args[0]), args[1]);
    return showTo(callee, this, ...args);
  },
  /** Response.json only reads its value, so that is not exposed. */
  json: function callee(value, options) {
    if (!arguments.length) return engine("call", callee, this);
    // Behind a test with several parts, it would have all of its classes again.
    if (!$is(value, "object")) return engine("call", callee, this, value, options);
    if ($is(value, "host")) return engine("call", callee, this, value, options);
    if ($is(value, "shared")) return engine("call", callee, this, value, options);
    if (typeof value === "function") return engine("call", callee, this, value, options);
    return respondWithText(originalStringify(value), options);
  },
  new: function callee(...args) {
    const made = newFromCopies(callee, args);
    return made === undefined ? engine("new", callee, ...args) : made;
  },
  length() {
    "use shared";
    const count = $c_host_length(idOf(this) | 0);
    return count >= 0 ? count : $call(ON_HOST.get, this, undefined, "length");
  },
  element(_, key) {
    "use shared";
    const byte = typeof key === "number" && key === (key | 0) ? $c_host_byte(idOf(this) | 0, key | 0) : -1;
    return byte >= 0 ? byte : $call(ON_HOST.get, this, undefined, key);
  },
  get(_, key) {
    "use shared";
    "use rare";
    if ($is(this, "host")) {
      const method = typeof key === "string" ? $c_host_method(idOf(this) | 0, key) : 0;
      if (method > 0) return handleFor(method, true);
      if (!method && readsAtOnce(this, key)) return takeRead();
      if (!__open && typeof key === "string") return requestMember(this, key);
      const word = readWord(this, key);
      if (word !== undefined) return word;
    }
    return lacks(this, key) ? undefined : engine("get", this, key);
  },
  set(value, key) {
    "use shared";
    if (!$is(this, "host") || !writesAtOnce(this, key, value)) engine("set", this, key, value);
  },
  setQuietly(value, key) {
    "use shared";
    forward(Reflect.set, undefined, this, key, value);
  },
  deleteQuietly(_, key) {
    "use shared";
    forward(Reflect.deleteProperty, undefined, this, key);
  },
  has(_, key) {
    "use shared";
    return !lacks(this, key) && !!engine("has", this, key);
  },
  own(_, key) {
    "use shared";
    return !lacks(this, key) && !!forward(Object.hasOwn, undefined, this, key);
  },
  delete(_, key) {
    "use shared";
    engine("delete", this, key);
  },
};
for (const [name, kind] of Object.entries(Walk)) {
  ON_HOST[name] = function callee(...args) {
    return walkerOf(callee, this) === kind
      ? walkOrCall(kind, callee, this, ...args)
      : engine("call", callee, this, ...args);
  };
}
/** Calls the engine's own version of a built-in. */
const forward = (f, self, ...args) => engine("call", f, self, ...args);
let showing = 0;
function showTo(f, self, ...args) {
  "use reserve";
  if (!engineLeads) handOver();
  (giveContext(), $c_host_text("read"));
  showing++;
  try {
    for (const value of [f, self, ...args]) show(value);
    return awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  } finally {
    if (!--showing) (shown.clear(), shownIds.clear());
  }
}
const isArray = x =>
  $is(x, "host")
    ? kindOfHost(x)
      ? kindOfHost(x) === HostKind.LIST
      : !!forward(Array.isArray, undefined, x)
    : $is(x, "array");
const prototypeOf = o => ($is(o, "host") ? forward(Object.getPrototypeOf, undefined, o) : $prototypeOf(o));
/** The body of a function that engine.ts has moved. `variables` reads and writes those around it. */
function runInEngine(unit, variables, isUnique, callee, self, ...args) {
  const id = isUnique ? -isUnique : newId();
  environments.set(id, variables);
  return engine("run", unit, id, callee, self, ...args);
}
/** A built-in comes back from the engine as an object of the engine. */
function strictEquals(a, b) {
  if (typeof a === "bigint") return typeof b === "bigint" && a.$$value === b.$$value;
  // The dead key of a weak collection has no class, so it passes for the one that is not tested for.
  if (($is(a, "host") && $c_weak_is_dead(a)) || ($is(a, "shared") && $c_weak_is_dead(a))) return false;
  if ($is(a, "shared") && $is(b, "shared")) return a.$$path === b.$$path;
  if ($is(a, "host") && $is(b, "shared")) return ask("same", a, b.$$path) === "true";
  if ($is(a, "shared") && $is(b, "host")) return ask("same", b, a.$$path) === "true";
  return $operator(a, b, "identical");
}
function instanceOf(o, C) {
  if ($is(C, "host")) return !!engine("instanceof", o, C);
  if (!$is(C, "object")) return throwTypeError("Right hand side of instanceof is not an object");
  const custom = C[Symbol.hasInstance];
  checkClass(C, custom);
  if (custom != null && custom !== Function.prototype[Symbol.hasInstance]) return !!$call(custom, C, o);
  if (typeof C !== "function") return false;
  const target = C.$$boundTarget;
  if (target !== undefined) return instanceOf(o, target);
  if ($is(C, "ordinary") && !$is(o, "host")) return o instanceof C;
  while ($is(o, "object")) if ((o = prototypeOf(o)) === prototypeToFind(C)) return true;
  return false;
}
if (!__open)
  implement(Function.prototype, {
    [Symbol.hasInstance](o) {
      if (typeof this !== "function") return false;
      const target = this.$$boundTarget;
      if (target !== undefined) return instanceOf(o, target);
      while ($is(o, "object")) if ((o = prototypeOf(o)) === prototypeToFind(this)) return true;
      return false;
    },
  });
function checkClass(C, custom) {
  // The engine takes the usual method for none.
  if (custom == null || (typeof C !== "function" && custom === Function.prototype[Symbol.hasInstance]))
    $callable(C, "\0  is not a function" + QUOTES_CLASS);
  else if (typeof custom === "function") return;
  else if (typeof C === "function")
    $refuse(undefined, "\0 [Symbol.hasInstance] is not a function, undefined, or null" + QUOTES_CLASS);
  else $refuse(C, "\0 [Symbol.hasInstance] is not a function, undefined, or null" + QUOTES_CLASS);
}
const prototypeToFind = ({ prototype }) =>
  $is(prototype, "object")
    ? prototype
    : throwTypeError("instanceof called on an object with an invalid prototype property.");

// Requests from the engine. It walks prototype chains itself.

// prettier-ignore
function callMethod(collection, name, a, b) {
  switch (name) {
    case "get": return collection.get(a);
    case "set": return collection.set(a, b);
    case "add": return collection.add(a);
    case "has": return collection.has(a);
    case "delete": return collection.delete(a);
    case "clear": return collection.clear();
    case "forEach": return collection.forEach(a, b);
    case "keys": return collection.keys();
    case "values": return collection.values();
    case "entries": return collection.entries();
  }
  return collection.size;
}
const serveTick = isLast => runAnnouncedTick();
const beforeServing = request => {};
function serve(given, values) {
  "use shared";
  const request = given === Op.HANDLE ? Op.CALL : given;
  beforeServing(request);
  const [o, name, value] = values;
  switch (request) {
    case Op.RESULT:
      return takeResult(numberOnly(o), name);
    case Op.JOB:
      return runAnnouncedJob();
    case Op.TICK:
      return serveTick(o);
    case Op.TIMER:
      if (o === 0) return runWaitingTask();
      if (pollFileJobs && o === -1) return pollFileJobs();
      return void (name
        ? timersInEngine.get(numberOnly(o) | 0)?.$$cancel()
        : timersInEngine.get(numberOnly(o) | 0)?.$$fire());
    case Op.SWEEP:
      return;
    case Op.REJECTIONS:
      // The first tick of all does not wait for the jobs. The engine asks again.
      if ($c_host_microtasks() > 0) return;
      return giveRejections(rejections);
    case Op.RELEASE:
      return void environments.delete(o);
    case Op.VARIABLE:
      return environments.get(o)(name, values.length > 2, value);
    case Op.CHANGED_VARIABLE:
      return takeVariable(textOnly(o), name);
    case Op.NOW:
      return $c_sys_clock(1);
    case Op.FAIL:
      return typeof o === "string" && $c_sys_trap(o);
  }
  if (__open && request === Op.THEN && $is(o, "object") && $hasOwn(o, "$$handled"))
    return serveThen(o, name, value, values.length > 3);
  if (!__open && request === Op.THEN && o instanceof Promise) return serveThen(o, name, value, values.length > 3);
  if (!__open && __mentions.byteStreams && request === Op.DETACH) return giveUpBytes(o);
  if (!__open && sharesURLs && request === Op.RENEW) return renewText(o, textOnly(value));
  const result = serveObject(request, o, values);
  if (given !== Op.HANDLE || !$is(result, "object") || $is(result, "host")) return result;
  if (__open && $hasOwn(result, "$$handled")) return keepResult(result);
  return !__open && result instanceof Promise ? keepResult(result) : result;
}
/**
 * The promises that handlers have returned to Bun's server, which runs the microtasks before it looks at one.
 * It then only wants the outcome, so the promise need not be exposed.
 */
const results = [];
/** A request for one may have failed. */
function dropResultsBehind(count) {
  while (results.length > count) $pop(results);
}
function keepResult(promise) {
  "use shared";
  (dropResultsBehind($c_host_keep_result()), $push(results, promise));
}
/**
 * Returns the value of the promise, or else keeps that. The engine then asks again, for a promise.
 * It offers one of its own if the server is about to subscribe, and otherwise null.
 */
function takeResult(place, offer) {
  "use shared";
  const o = (dropResultsBehind(place + 1), $pop(results));
  if (offer === undefined) return o.$$state === FULFILLED ? $load(o, "value") : keepResult(o);
  const follower = hostOnly(offer);
  // Many requests may wait for the same promise, and a follower takes more memory than a reaction to its copy.
  if (o.$$state !== PENDING || o.$$handled || !follower) return o;
  if (HAS_LEADS) noteLead(o, o);
  subscribe(o, () => {
    const isFulfilled = o.$$state === FULFILLED;
    engine("settleInTurn", follower, isFulfilled, isFulfilled ? $load(o, "value") : rejectionOf(o), earlyJobs);
  });
  return follower;
}
function giveUpBytes(buffer) {
  "use shared";
  if (!$is(buffer, "object") || $is(buffer, "host") || !(buffer instanceof ArrayBuffer)) return;
  $c_bytes_detach(buffer.$$bytes, buffer.$$epoch | 0);
  buffer.$$detached = true;
}
/** A closure would undo the test for a promise, and all that the engine may send would get the slots of one. */
function serveThen(o, name, id, isLate) {
  "use shared";
  // Unless the program subscribes too, a rejection is for the engine's promise to report.
  if (!__open && typeof o.$$handled === "number" && o.$$handled > 1) engine("handle", o.$$handled);
  const handled = o.$$handled === true || 1;
  const isJob = o.$$state === PENDING;
  // Only a new copy comes with its id. If there was an earlier one, that has been handled or has reported the rejection.
  const replacesCopy = !isJob && id !== undefined && o.$$handled === 1;
  const settleCopy = () => {
    try {
      engine(
        "settle",
        name,
        o.$$handled === true || replacesCopy,
        o.$$state === FULFILLED,
        o.$$state === FULFILLED ? $load(o, "value") : rejectionOf(o),
        isJob ? earlyJobs : -1,
      );
    } catch (error) {
      // The stack may still be nearly full. A settled promise is looked at again when it next crosses.
      if (!isJob && isLate) return;
      if (!isJob) throw error;
      // The call that passed the promise is over, so only what waits for the copy hears that the value cannot cross.
      const isHandled = o.$$handled === true || replacesCopy || o.$$state === FULFILLED;
      engine("settle", name, isHandled, false, reasonFor(error), isJob ? earlyJobs : -1);
    }
  };
  const tell =
    __open && __mentions.unhandled && __mentions.context ? () => inRejectionContext(o, settleCopy) : settleCopy;
  if (HAS_LEADS) noteLead(o, o);
  if (isJob) {
    subscribe(o, tell);
    // From now on, each subscription is noted. See reactions.h.
    $c_host_share_promise(exposedIds, numberOnly(id) | 0);
    if (__open) sharesPromises = true;
    else o.$$copyId = numberOnly(id) | 0;
  }
  o.$$handled = handled;
  return void (isJob || tell());
}
/** An error would lead a context of node:vm to the main realm. */
function reasonFor(error) {
  "use shared";
  "use rare";
  return __open && $c_host_has_realms() ? textOnly($is(error, "object") ? error.message : error) : copyOfError(error);
}
function handleCopy(promise) {
  engine("handle", promise);
}
/** Whether the engine has got a copy of a pending promise. Only in a closed program does such a promise have a slot for its id. */
let sharesPromises = false;
/** The engine's copy of each is rejected in turn. It hears of a handler that comes before it reports that. */
function giveRejections(list) {
  for (const promise of list.splice(0)) {
    if (__open && promise.$$handled) takeRejectionContext(promise);
    if (promise.$$handled) continue;
    if (__open) sealRejected(promise);
    // A listener gets the copy, which comes back as this promise.
    if (__open || __mentions.unhandled) engine("list", promise);
    else engine("reject", rejectionOf(promise), (promise.$$handled = lastRejection = (lastRejection % MAX_ID) + 2));
  }
}
/** A closed program does not show the promise to the engine. Its "$$handled" is the number of the copy then. */
let lastRejection = 0;
const originalStringify = JSON.stringify;
function serveObject(request, o, values) {
  "use shared";
  "use exposure";
  const [, name, value] = values;
  const object = wrapped(o);
  switch (request) {
    case Op.CALL:
      return $call(object, name, ...tail(values, 2));
    case Op.NEW:
      return $is(object, "constructor") ? new object(...tail(values, 1)) : throwNoConstructor();
    case Op.SETTLED:
      return void object.$$onSettled?.(name === 1 ? 1 : !!name, value);
    case Op.SOURCE:
      return typeof object === "function" ? object.$$source : badReceiver();
    case Op.JSON:
      return __mentions.sendsJSON && originalStringify(object);
    case Op.FREEZE:
      return $freeze(object, typeof name === "number" ? name & 7 : 0);
    case Op.METHOD:
      return callMethod(
        object instanceof Map
          ? object
          : object instanceof Set
            ? object
            : object instanceof WeakMap
              ? object
              : object instanceof WeakSet
                ? object
                : undefined,
        name,
        value,
        values[3],
      );
  }
  if (request === Op.CONTENTS) return object instanceof EntrySteps && restOf(object);
  if (request === Op.COPY) return copyExposed(object, numberOnly(name));
  const key = keyOnly(name);
  if (request === Op.RESTRICT) return void $attributes(object, key, typeof value === "number" ? value & 7 : 0);
  if (request === Op.ACCESSOR) {
    const found = $raw("describe", object, key);
    return found instanceof Accessor ? (value ? found.$$set : found.$$get) : undefined;
  }
  if (request !== Op.SET && request !== Op.DEFINE && request !== Op.DELETE) return readExposed(request, object, key);
  if (request === Op.DELETE) delete object[key];
  else if (request === Op.SET) object[key] = value;
  else {
    if ($hasOwn(object, key) && $attributes(object, key)) $attributes(object, key, 0);
    const flags = values[3];
    if (values.length > 4 && !__mentions.defining) cannot("the engine defining an accessor on a static object");
    $define(object, key, __mentions.defining && values.length > 4 ? new Accessor(value, values[4]) : value);
    if (typeof flags === "number") $attributes(object, key, flags & 7);
  }
}
const cannot = what => $c_sys_trap(what);
const keyOnly = x => (typeof x === "string" ? x : typeof x === "symbol" ? x : typeof x === "number" ? x : "");
/** spelled/blobs.js sets it. */
let classOfFiles = () => Timer;
// Each of these exists twice, so that what is only shown does not mix with what is exposed.
const onlyWrapped = isOptional => o => {
  if (
    !$is(o, "object") ||
    $is(o, "host") ||
    $is(o, "typed") ||
    o instanceof DataView ||
    o instanceof ArrayBuffer ||
    o instanceof RegExp ||
    o instanceof Date ||
    o instanceof URL ||
    o instanceof URLSearchParams ||
    o instanceof Timer ||
    o instanceof $fold(classOfFiles) ||
    o instanceof Promise
  )
    return isOptional ? undefined : $c_sys_trap("this request of the engine");
  return o;
};
const reader = () => (request, o, key) => {
  "use sparse";
  if (request === Op.PROTOTYPE) return $prototypeOf(o);
  if (request === Op.IS_CLOSED) return !!($attributes(o, undefined) & 16);
  if (request === Op.GET) return key === "length" ? o.length : o[key];
  if (hasMarks && request === Op.FLAGS && isMarked(o) && $hasOwn(o, key) && isExport(o, key, flagsOf(o, key)))
    if (exportOf(o, key, $raw("peek", o, key) instanceof Accessor)) return EXPORT_FLAGS;
  if (request === Op.FLAGS) return $hasOwn(o, key) ? wrapperFlags(flagsOf(o, key), $raw("peek", o, key)) : -1;
  if (request === Op.KIND) return kindOf(o);
  if (request === Op.FRAMES) return o instanceof Error && (__mentions.showsHidden || !key) ? framesOf(o, 0) : "";
  if (key === "dense") return denseLengthOf(o);
  const keys = [];
  // The engine only counts the indices of arrays.
  if ($is(o, "list") && !$is(o, "array")) {
    for (let n = 0; n < denseLengthOf(o); n++) if ($hasOwn(o, n)) $push(keys, `${n}`);
    $push(keys, "length");
  }
  $keys(keys, o, 10);
  return hostOnly(listInEngine(keys));
};
/** There may be too many for the arguments of a call. */
function listInEngine(keys) {
  "use reserve";
  "use shared";
  $c_host_text("list");
  try {
    for (const key of keys) typeof key === "symbol" ? sendSymbol(key) : sendPrimitive(key);
    return awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
/** The elements from there on are among the keys. */
function denseLengthOf(o) {
  "use dense";
  return $is(o, "indexed") ? o.length : 0;
}
/** In a list, if it is a WeakRef. */
const weakTargetOf = o => __open && o instanceof WeakRef && [$call(WeakRef.prototype.deref, o)];
/** A key of BLANKS in engine.js, or for a function its position in FLAVORS. */
function kindOf(o) {
  if (typeof o === "function") return flavorOf(o);
  if ($is(o, "list")) return $is(o, "array") ? "Array" : "Arguments";
  if (isMap(o) || isSet(o)) return isMap(o) ? "Map" : "Set";
  if (isRealError(o)) return "Error";
  if ($hasOwn(o, "constructor") || (__inParts && !$c_dyn_has_slots(o))) return "Object";
  if (__inParts ? $hasOwn(o, "$$weakMap") : __open ? isWeakMap(o) : o instanceof WeakMap) return "WeakMap";
  if (__inParts ? $hasOwn(o, "$$weakSet") : __open ? isWeakSet(o) : o instanceof WeakSet) return "WeakSet";
  if (__open && !__inParts && !$c_dyn_has_slots(o)) return "Object";
  if (__open && weakTargetOf(o)) return "WeakRef";
  if (o instanceof Generator) return "Generator";
  if (o instanceof AsyncGenerator) return "AsyncGenerator";
  if (__open && $hasOwn(o, "$$frame")) return isGenerator(o) ? "Generator" : "AsyncGenerator";
  if (isCursor(o)) return `${isMap(o.$$map) ? "Map" : "Set"} ${listedBy(o)}`;
  if (o instanceof IndexSteps) return "Array Iterator";
  if (o instanceof TextSteps) return "String Iterator";
  if (o instanceof MatchSteps) return "RegExp String Iterator";
  return o instanceof HelperSteps ? "Iterator Helper" : "Object";
}
const isCursor = o => $hasOwn(o, "$$map");
const flavorOf = f => f.$$flavor;
const listedBy = steps => textOnly(steps.$$kind);
/** What an iterator over a collection has left, without moving it. */
function restOf(steps) {
  const [index, serial, removed, rest] = [steps.$$index, steps.$$serial, steps.$$removed, []];
  while (steps.$$step()) $push(rest, steps.$$current());
  return ((steps.$$index = index), (steps.$$serial = serial), (steps.$$removed = removed), rest);
}
const wrapperFlags = (flags, found) =>
  found instanceof Accessor ? (found.$$set ? flags & ~READ_ONLY : flags) | ACCESSOR : flags;
const hostOnly = x => ($is(x, "host") ? x : undefined);
const [wrapped, wrappedShown, readExposed, readShown] = [onlyWrapped(), onlyWrapped(), reader(), reader()];
/** A message holds 2 GB and grows by half. A value takes 32 bytes of it, and an object counts twice. */
const MAX_SENT_VALUES = 40 * 2 ** 20;
/** A printer looks at so many. The size of a list that is cut to them is its negated length. As in bridge.h. */
const PRINTED_ELEMENTS = 102;
/**
 * Sends the properties of a plain object or array at once. With a Copy other than SHALLOW, it sends all that they lead to, breadth first,
 * or else nothing. That has to be plain data, and not much more than its widest parts, since a printer may leave out what is deep.
 * What asks for a TREE reads all of it, and no prototype.
 */
const literalSender = (narrow, isShown) => (root, how) => {
  "use shared";
  "use reserve";
  const [items, sizes] = [[root], []];
  const isTree = how === Copy.TREE || how === Copy.SMALL_TREE || how === Copy.WIDE_TREE;
  const isWhole = how === Copy.PRINTED || isTree;
  const addresses = isTree ? new Set() : undefined;
  const room = how === Copy.SMALL_TREE ? COPIED_ELEMENTS : isWhole ? 2 ** 23 : 2 ** 28;
  for (let n = 0, widest = 0; n < items.length; n++) {
    const [x, from] = [$at(items, n), items.length];
    if (n && (!isWhole || !$is(x, "object") || (!$is(x, "host") && $hasOwn(x, "$$time")))) {
      $push(sizes, -1);
      continue;
    }
    const o = narrow(x);
    if (!o || !isPlainKind(kindOf(o)) || (isWhole && !isBareLiteral(o, how === Copy.TREE))) return false;
    const length = how === Copy.PRINTED && $is(o, "array") && !$isSparse(o) ? o.length : 0;
    const most = length > PRINTED_ELEMENTS ? PRINTED_ELEMENTS : isWhole ? 2 ** 28 : COPIED_ELEMENTS;
    if (!pushMembers(o, items, room - from, most, how < 0 ? -how & 0x7fffffff : 0)) return false;
    widest = $max(widest, $max(length, items.length - from));
    if (how !== Copy.TREE && items.length > 256 + (widest < 64 ? 4 : isTree ? 4096 : 32) * widest) return false;
    if (addresses && addresses.size === addresses.add($c_address_of(o)).size) return false;
    $push(sizes, length > most ? -length : items.length - from);
  }
  ($push(items, $prototypeOf(root)), $push(sizes, -1));
  if (items.length > HUGE / 8) {
    let objects = 0;
    for (let n = 0; n < items.length; n++) if ($is($at(items, n), "object")) objects++;
    items.length + objects > MAX_SENT_VALUES ? throwTooLong() : needRoomToCopy(objects);
  }
  if (__open) for (let n = 0; n < items.length; n++) if (sizes[n] === -1) $put(items, n, sendable($at(items, n)));
  $c_host_text("take");
  try {
    for (let n = 0; n < items.length; n++) {
      const [x, size] = [$at(items, n), $at(sizes, n)];
      if (size !== -1) ($c_host_number($is(x, "array") ? Tag.LIST : Tag.RECORD), $c_host_number(size));
      else isShown ? show(x) : send(x);
    }
    return (awaitEngine(), true);
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
};
const isPlainKind = kind => kind === "Object" || kind === "Array";
const isBareLiteral = (o, mayBeInstance) =>
  typeof o === "object" &&
  ($prototypeOf(o) === ($is(o, "list") ? Array.prototype : Object.prototype) ||
    (__open && mayBeInstance && !$is(o, "list"))) &&
  (!__open || !$c_dyn_has_slots(o));
/** Appends the elements, or the keys and values, with `false` in front of an unlisted key. */
function pushMembers(o, items, room, most, first) {
  const keys = keysToSend(o);
  if (!keys || keys.length > room) return false;
  if ($is(o, "list")) {
    if (!$is(o, "array") || $isSparse(o) || keys.length) return false;
    const count = $min(o.length - first, most);
    if (count > room) return false;
    if (count > HUGE / 8) needRoomToGrow(40 * count);
    for (let n = first; n < first + count; n++)
      if ($hasOwn(o, n)) $push(items, o[n]);
      else return false;
    return true;
  }
  for (const key of keys) {
    const flags = flagsToSend(o, key);
    if (typeof key !== "string" || flags & ACCESSOR) return false;
    const value = o[key];
    if (flags & UNLISTED) $push(items, false);
    ($push(items, key), $push(items, value));
  }
  return true;
}
function keysToSend(o) {
  const keys = [];
  return ($keys(keys, o, 10), keys);
}
const flagsToSend = (o, key) => wrapperFlags(flagsOf(o, key), $raw("peek", o, key));
const orMembers = copy => (o, how) =>
  copy(o, how) ? how : how === Copy.PRINTED && copy(o, Copy.SHALLOW) && Copy.SHALLOW;
const copyExposed = orMembers(literalSender(onlyWrapped(true), false));
const copyShown = orMembers(literalSender(onlyWrapped(true), true));
const plainArgument = onlyWrapped(true);
/** The most keys or elements of one argument. Each takes some of the engine's stack. */
const MAX_COPIED_MEMBERS = 256;
/** What an argument may be besides a primitive. The `headers` of an INIT may be a RECORD. */
const Argument = { BODY: 0, PARTS: 1, RECORD: 2, INIT: 3, PRIMITIVE: 4 };
/**
 * These constructors convert their records and lists, and keep none of them. If all that is in those converts without running code,
 * nothing can tell them from copies. Returns undefined unless it has made the object.
 */
function newFromCopies(F, args) {
  if (!__mentions.converters) return;
  const first =
    (__mentions.newResponse && F === Response) || (__mentions.newRequest && F === Request)
      ? Argument.BODY
      : __mentions.newBlob && F === Blob
        ? Argument.PARTS
        : __mentions.newHeaders && F === Headers
          ? Argument.RECORD
          : -1;
  if (first < 0 || args.length > 2 || !$is(first === Argument.BODY ? args[1] : args[0], "object")) return;
  // That is no body, and its members are read.
  if (__mentions.newRequest && F === Request && $is(args[0], "object")) return;
  if (first === Argument.BODY && isFlatRecord(args[1], 1) && isInertPart(args[0]))
    return newFromRecord(F, args[1], true, args[0]);
  if (first === Argument.RECORD && args.length < 2 && isFlatRecord(args[0], 0)) return newFromRecord(F, args[0], false);
  const items = [];
  if (pushArgument(items, args[0], first) && (args.length < 2 || pushArgument(items, args[1], Argument.INIT)))
    return engine("newFromCopies", F, ...items);
}
/** Whether static_tier/records.h can copy it, which takes no reflection. */
const isFlatRecord = (x, areOptions) =>
  !__open &&
  engineLeads &&
  $is(x, "plain") &&
  !(Symbol.iterator in Object.prototype) &&
  $c_host_can_copy(x, areOptions);
function newFromRecord(F, record, hasBody, body) {
  "use reserve";
  "use shared";
  $c_host_text("new");
  try {
    send(F);
    if (hasBody) send(body);
    if ($is(record, "plain")) $c_host_copy(record);
    return awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
function respondWithText(text, options) {
  "use reserve";
  "use shared";
  if (!isFlatRecord(options, 1)) return engine("respondWithText", text, options);
  $c_host_text("respondWithText");
  try {
    sendPrimitive(text);
    if ($is(options, "plain")) $c_host_copy(options);
    return awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
const isInertPart = x => $is(x, "typed") || (!$is(x, "object") && typeof x !== "symbol");
/** Appends undefined and a leaf, the complement of a length and the elements, or a count and the keys with their values. */
function pushArgument(items, x, kind) {
  "use shared";
  if (!$is(x, "object") || kind === Argument.BODY) return ($push(items, undefined), $push(items, x), isInertPart(x));
  const o = kind === Argument.PRIMITIVE ? undefined : plainArgument(x);
  if (!o || kindOf(o) !== (kind === Argument.PARTS ? "Array" : "Object") || !isBareLiteral(o, false)) return false;
  const members = [];
  if (!pushMembers(o, members, MAX_COPIED_MEMBERS, 2 ** 28, 0)) return false;
  if (kind === Argument.PARTS) {
    $push(items, ~members.length);
    for (let n = 0; n < members.length; n++)
      if (isInertPart($at(members, n))) $push(items, $at(members, n));
      else return false;
    return true;
  }
  if (kind === Argument.RECORD && Symbol.iterator in o) return false;
  $push(items, members.length >> 1);
  for (let n = 0; n < members.length; n += 2) {
    const key = $at(members, n);
    if (typeof key !== "string") return false;
    const inner = kind === Argument.INIT && key === "headers" ? Argument.RECORD : Argument.PRIMITIVE;
    if (($push(items, key), !pushArgument(items, $at(members, n + 1), inner))) return false;
  }
  return true;
}
const CUSTOM_INSPECT = Symbol.for("nodejs.util.inspect.custom");
const definesIterators = !__open && __spells(/\bSymbol\.iterator\b/);
const overridesIteration = definesIterators && __spells(/\bextends (Map|Set)\b/);
const printsTables = definesIterators && __spells(/\bconsole\.table\b/);
function iteratedBy(o) {
  const items = [];
  for (const item of o) $push(items, item);
  return items;
}
/** The engine cannot iterate over what it is only shown. */
function rowsOf(o) {
  if (!$is(o, "object") || $is(o, "remote") || $is(o, "indexed") || o instanceof Map || o instanceof Set) return o;
  return typeof o[Symbol.iterator] === "function" ? iteratedBy(o) : o;
}
function storedIn(o) {
  const items = [];
  if (o instanceof Map) $call(Map.prototype.forEach, o, (value, key) => void $push(items, [key, value]));
  else $call(Set.prototype.forEach, o, value => void $push(items, value));
  return items;
}
function inspect(subject, request, name, a, b) {
  "use shared";
  if (subject instanceof Promise)
    return subject.$$state === FULFILLED
      ? [true, $load(subject, "value")]
      : subject.$$state === REJECTED && [false, rejectionOf(subject)];
  const o = wrappedShown(subject);
  if (request === Op.CONTENTS) {
    if (name === "iterated") return overridesIteration && (o instanceof Map || o instanceof Set) && iteratedBy(o);
    if (o instanceof Map) return overridesIteration ? storedIn(o) : [...o];
    if (o instanceof Set) return overridesIteration ? storedIn(o) : [...o];
    return o instanceof EntrySteps && restOf(o);
  }
  if (request === Op.COPY) return copyShown(o, numberOnly(name));
  if (request === Op.CALL) return o[CUSTOM_INSPECT](keyOnly(name), hostOnly(a), hostOnly(b));
  if (request === Op.CONVERT)
    return name === "toJSON"
      ? o.toJSON("")
      : toPrimitiveOrSymbol(o, name === "toString" || a === "string" ? "string" : "number");
  return readShown(request, o, keyOnly(name));
}

// A date is a number. The engine does local time if it may be in another zone, for which these functions answer NaN.

const DAY = 86400000;
const DATE_FIELDS = ["FullYear", "Month", "Date", "Hours", "Minutes", "Seconds", "Milliseconds", "Day"];
let hasTakenZone = false;
/** Whether TZ differs from what it was at the start, since its name may come from data. A closed program that may change it has no local time. */
let hasOtherZoneVariable = false;
/** After SHARE_ENV, nothing notes a store. */
let sharesEnvironment = false;
const hasStoredZone = () => hasOtherZoneVariable || (sharesEnvironment && $c_host_has_other_zone());
const hasOtherZone = () =>
  hasTakenZone ||
  hasStoredZone() ||
  (__mentions.timeZone && (engineLeads || (!!environment && environment.TZ !== firstZone())));
/** One that the engine has set or deleted in its process.env. */
function takeVariable(name, value) {
  "use shared";
  "use rare";
  if (name === "TZ") hasTakenZone = true;
  putVariable(name, value === undefined ? value : textOnly(value));
}
function putVariable(name, value) {
  value === undefined ? delete readEnvironment()[name] : $define(readEnvironment(), name, value);
}
let zoneVariable;
function firstZone() {
  "use shared";
  for (let i = 0; zoneVariable === undefined; i++) {
    const entry = $c_sys_environment(i) ?? "";
    if (!entry || entry.startsWith("TZ=")) zoneVariable = entry ? entry.slice(3) : null;
  }
  return zoneVariable ?? undefined;
}
function zoneOffset(time) {
  if (hasOtherZone()) return NaN;
  const offset = $c_sys_zone_offset(time);
  return offset === offset || time !== time ? offset : $c_sys_zone_offset_anywhen(time, 0);
}
const quotient = (a, b) => (a / b) | 0;
const dateField = (time, field) => (time > -8.7e15 && time < 8.7e15 ? $c_date_field(time, field | 0) : NaN);
function timeFrom(fields, isLocal) {
  const field = (n, otherwise = 0) => (n < fields.length ? +$at(fields, n) : otherwise);
  return timeAt(field(0, NaN), field(1), field(2, 1), field(3), field(4), field(5), field(6), isLocal);
}
function timeAt(given, month, day, hours, minutes, seconds, ms, isLocal) {
  "use single";
  // From a March so many eras ago that no count is negative.
  const since = (Math.trunc(given) + 4e6) * 12 + Math.trunc(month) - 2;
  if (!(since > 0 && since < 1e8)) return NaN;
  const [months, year] = [since | 0, quotient(since, 12)];
  const first =
    365 * year + (year >> 2) - quotient(year, 100) + quotient(year, 400) + quotient(153 * (months % 12) + 2, 5);
  const clock = Math.trunc(hours) * 36e5 + Math.trunc(minutes) * 6e4 + Math.trunc(seconds) * 1e3 + Math.trunc(ms);
  const time = (first - 1461689469 + Math.trunc(day)) * DAY + clock;
  return isLocal ? fromLocal(time) : clipTime(time);
}
const fieldOr = (time, n, field, value) => (n === field ? value : dateField(time, n));
/** What a setter makes of a valid time and one number, as is usual. */
function withField(time, name, field, isLocal, x) {
  "use shared";
  const t = isLocal ? time + zoneOffset(time) : time;
  // prettier-ignore
  const found = timeAt(fieldOr(t, 0, field, x), fieldOr(t, 1, field, x), fieldOr(t, 2, field, x), fieldOr(t, 3, field, x), fieldOr(t, 4, field, x), fieldOr(t, 5, field, x), fieldOr(t, 6, field, x), isLocal);
  return orAsk(found, "this method of a date", time, name, x);
}
/** The same for any time, and this many arguments. */
function withFields(time, name, field, isLocal, length, first, second, third, fourth) {
  "use shared";
  "use single";
  const [shifted, count] = [isLocal ? time + zoneOffset(time) : time, $min(length || 1, (field < 3 ? 3 : 7) - field)];
  const [a, b, c, d] = [+first, count > 1 ? +second : NaN, count > 2 ? +third : NaN, count > 3 ? +fourth : NaN];
  if (time !== time && field) return NaN;
  const given = n => (n === 0 ? a : n === 1 ? b : n === 2 ? c : d);
  const at = n => (n >= field && n - field < count ? given(n - field) : dateField(time === time ? shifted : 0, n));
  const found = timeAt(at(0), at(1), at(2), at(3), at(4), at(5), at(6), isLocal);
  if (found === found) return found;
  return orAsk(found, "this method of a date", time, name, ...[a, b, c, d].slice(0, count));
}
function fromLocal(time) {
  const offset = zoneOffset(time - DAY);
  const isSteady = offset !== offset || (offset === zoneOffset(time + DAY) && Math.abs(time) <= 8.64e15);
  return clipTime(time - (isSteady ? offset : $c_sys_zone_offset_anywhen(time, 1)));
}
const orAsk = (found, what, ...args) => (found === found || zoneOffset(1e12) < DAY ? found : +ask(what, ...args));
function parseDate(text) {
  "use shared";
  const ascii = $c_str_utf8(text);
  // No date is without a digit.
  if (ascii.length !== text.length && ![..."0123456789"].some(digit => text.includes(digit))) return NaN;
  const time = ascii.length === text.length ? $c_date_parse(ascii, 0) : +ask("making a date", "parse", text);
  return time === Infinity ? orAsk(fromLocal($c_date_parse(ascii, 1)), "making a date", "parse", text) : clipTime(time);
}
function textOfYear(year, isISO) {
  "use shared";
  "use rare";
  const isLong = isISO && (year < 0 || year > 9999);
  return (year < 0 ? "-" : isLong ? "+" : "") + `${Math.abs(year)}`.padStart(isLong ? 6 : 4, "0");
}
function textOfDate(time, isISO) {
  "use shared";
  if (isISO && time >= 0 && time < 25e13) return $c_date_text(time);
  if (time !== time && isISO) throw new RangeError("Invalid Date");
  if (time !== time) return "Invalid Date";
  const two = n => (n < 10 ? `0${n}` : `${n}`);
  const [count, month, day] = [dateField(time, 0), dateField(time, 1), two(dateField(time, 2))];
  const year = count > 999 && count < 1e4 ? `${count}` : textOfYear(count, isISO);
  const clock = `${two(dateField(time, 3))}:${two(dateField(time, 4))}:${two(dateField(time, 5))}`;
  if (isISO) return `${year}-${two(month + 1)}-${day}T${clock}.${`${dateField(time, 6)}`.padStart(3, "0")}Z`;
  return `${"SunMonTueWedThuFriSat".substr(3 * dateField(time, 7), 3)}, ${day} ${"JanFebMarAprMayJunJulAugSepOctNovDec".substr(3 * month, 3)} ${year} ${clock} GMT`;
}
/** Undefined where the engine has to be asked. */
function localTextOfDate(time, name) {
  "use shared";
  const offset = zoneOffset(time);
  const zone = dateField(time + offset, 7) >= 0 ? $c_sys_zone_name(time) : undefined;
  if (zone === undefined) return;
  const [s, minutes] = [textOfDate(time + offset, false), quotient(Math.abs(offset), 60000)];
  const day = `${s.slice(0, 3)} ${s.slice(8, 11)} ${s.slice(5, 7)} ${s.slice(12, -13)}`;
  const clock = `${s.slice(-12)}${offset < 0 && minutes ? "-" : "+"}${`${100 * quotient(minutes, 60) + (minutes % 60)}`.padStart(4, "0")} (${zone})`;
  return name === "toString" ? `${day} ${clock}` : name === "toDateString" ? day : clock;
}
const clipTime = time => (Math.abs(time) <= 8.64e15 ? Math.trunc(time) + 0 : NaN);
const fullYear = year => (year > -1 && year < 100 ? 1900 + Math.trunc(year) : year);
function timeOfFields(how, fields) {
  if (fields.length) $put(fields, 0, fullYear($at(fields, 0)));
  return orAsk(timeFrom(fields, how === "new"), "making a date", how, ...fields);
}

function Date(...args) {
  "use no receiver";
  $runtimeOnly();
  if (!__mixed) $unsupported("the host API Date");
  if (!(__open ? $is(this, "object") : this instanceof Date))
    return localTextOfDate(now(), "toString") ?? ask("this method of a date", now(), "toString");
  const [first] = args;
  const x = !args.length
    ? now()
    : !$is(first, "host") && first instanceof Date && args.length === 1 && (!__open || first.$$time !== undefined)
      ? (syncDate(first, false), first.$$time)
      : toPrimitive(first, $is(first, "host") || args.length > 1 ? "number" : "default");
  this.$$time =
    args.length > 1
      ? timeOfFields("new", [+x, ...tail(args, 1).map(n => +n)])
      : typeof x === "string"
        ? parseDate(x)
        : clipTime(+x);
}
/** Whether any date has "$$isShared", since a script of node:vm may keep its copy. */
let sharesDates = false;
/** Comes before each look at one, and after each change. */
function syncDate(o, hasChanged) {
  "use inline";
  if (__open && __mentions.vm && sharesDates && o?.$$isShared) syncTime(o, hasChanged);
}
const timeOf = date => (syncDate(date, false), date?.$$time ?? throwTypeError("Type error"));
function changeTime(date, time) {
  "use inline";
  return ((date.$$time = time), syncDate(date, true), time);
}
function dateAsJSON(o) {
  "use visible";
  const time = toPrimitiveOrSymbol(o, "number");
  return typeof time === "number" && time - time !== 0 ? null : o.toISOString();
}
const hidden = value => ({ value, writable: true, configurable: true });
for (const name of Object.getOwnPropertyNames(globalThis.Date.prototype).filter(name => name !== "constructor")) {
  const kind = /^(getTime|valueOf)$/.test(name) ? "time" : /^(toJSON|toLocale|get|set|to)/.exec(name)[0];
  const field = DATE_FIELDS.indexOf(name.replace(/^[gs]et(UTC)?/, ""));
  const [isField, isLocal, isPlainText] = [field >= 0, !name.includes("UTC"), /^to(ISO|UTC|GMT)/.test(name)];
  const isLocalText = /^to(Date|Time|)String$/.test(name);
  const withoutArguments = {
    [name]() {
      if ($is(this, "host")) return forward(method, this);
      if (kind === "toJSON") return dateAsJSON(toObject(this));
      const time = timeOf(this);
      if (kind === "time") return time;
      if (name === "toTemporalInstant") return showTo(method, this);
      if (isPlainText) return textOfDate(time, name === "toISOString");
      if (isLocalText)
        return time === time
          ? (localTextOfDate(time, name) ?? ask("this method of a date", time, name))
          : "Invalid Date";
      if (name === "getTimezoneOffset")
        return orAsk(0 - Math.trunc(zoneOffset(time) / 60000), "this method of a date", time, name);
      if (name === "getYear")
        return orAsk(dateField(time + zoneOffset(time), 0) - 1900, "this method of a date", time, name);
      if (!isField) return ask("this method of a date", time, name);
      const found = time === time ? dateField(isLocal ? time + zoneOffset(time) : time, field) : NaN;
      if (!isLocal || found === found || time !== time) return found;
      return orAsk(found, "this method of a date", time, name);
    },
  };
  const withArguments = {
    [name](...args) {
      if ($is(this, "host")) return forward(method, this, ...args);
      const time = timeOf(this);
      const [first, second] = args;
      if (kind === "toLocale")
        return first === undefined && second === undefined
          ? ask("this method of a date", time, name)
          : showTo(method, this, ...args);
      if (name === "setTime") return changeTime(this, clipTime(+first));
      if (!isField) return changeTime(this, +ask("this method of a date", time, name, +first));
      if (args.length === 1 && typeof first === "number" && time === time)
        return changeTime(this, withField(time, name, field, isLocal, first));
      const changed = withFields(time, name, field, isLocal, args.length, ...args);
      return time !== time && field ? NaN : changeTime(this, changed);
    },
  };
  const { [name]: method } = kind === "set" || kind === "toLocale" ? withArguments : withoutArguments;
  Object.defineProperty(Date.prototype, name, hidden(method));
}
Date.prototype.toGMTString = Date.prototype.toUTCString;
function ordinaryPrimitive(o, first, second) {
  const value = callForPrimitive(o, first);
  if (!$is(value, "object")) return value;
  const other = callForPrimitive(o, second);
  return $is(other, "object") ? throwTypeError("No default value") : other;
}
Object.defineProperty(
  Date.prototype,
  Symbol.toPrimitive,
  hidden(
    {
      convert(hint) {
        if (!$is(this, "object"))
          return throwTypeError("Date.prototype[Symbol.toPrimitive] expected |this| to be an object.");
        if (hint === "number") return ordinaryPrimitive(this, "valueOf", "toString");
        if (hint === "string" || hint === "default") return ordinaryPrimitive(this, "toString", "valueOf");
        return throwTypeError(
          typeof hint === "string"
            ? "Expected primitive hint to match one of 'default', 'number', 'string'."
            : "Primitive hint is not a string.",
        );
      },
    }.convert,
  ),
);
globalThis.Date = Object.defineProperties(Date, {
  length: { value: 7 },
  now: hidden(now),
  parse: hidden(text => parseDate(`${text}`)),
  UTC: hidden((...args) =>
    timeOfFields(
      "UTC",
      args.map(n => +n),
    ),
  ),
});

/** The iterator and its `next` are read before a constructor runs. */
function startedIteration(items) {
  const key = items[Symbol.asyncIterator] != null ? Symbol.asyncIterator : Symbol.iterator;
  const iterator = items[key]();
  const { next } = iterator;
  const close = () => (iterator.return == null ? {} : iterator.return());
  return { __proto__: null, [key]: () => ({ next: () => $call(next, iterator), return: close }) };
}
async function collectAsync(C, items, f, self) {
  if (f !== undefined) $callable(f, "Array.fromAsync requires that the second argument, when provided, be a function");
  const iterates = (items[Symbol.asyncIterator] ?? items[Symbol.iterator]) != null;
  const length = iterates ? 0 : arrayLength(lengthOfAny(items));
  const isOther = __open && C !== Array && $c_dyn_is_constructor(C);
  if (isOther && iterates) items = startedIteration(items);
  const other = isOther && (iterates ? new C() : new C(length));
  const out = [];
  if (iterates)
    for await (const item of items) {
      $push(out, f ? await $call(f, self, item, out.length) : item);
      if (other) $define(other, out.length - 1, $at(out, out.length - 1));
    }
  else
    for (let i = 0; i < length; i++) {
      const item = await items[i];
      $push(out, f ? await $call(f, self, item, i) : item);
      if (other) $define(other, i, $at(out, i));
    }
  if (!other) return out;
  return ((other.length = out.length), other);
}
// During the build, the real one would make a promise that is not the prelude's.
Array.fromAsync = {
  fromAsync(items, f = undefined, self) {
    $runtimeOnly();
    if (!__open && typeof this === "function" && this !== Array) $unsupported("extending Array");
    return collectAsync(this, items, f, self);
  },
}.fromAsync;

// The arguments that a built-in of the prelude looks into.
for (const [holder, names] of [
  [
    Object,
    "keys values entries assign freeze seal preventExtensions create defineProperty defineProperties setPrototypeOf isFrozen isSealed isExtensible",
  ],
  [Object, "getOwnPropertyDescriptor getOwnPropertyDescriptors getOwnPropertyNames getOwnPropertySymbols"],
  [Reflect, "defineProperty getOwnPropertyDescriptor ownKeys setPrototypeOf preventExtensions"],
  [String.prototype, "match matchAll replace replaceAll search split includes startsWith endsWith"],
  [
    globalThis,
    "RegExp DataView Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array",
  ],
  [ArrayBuffer, "isView"],
  [Error, "captureStackTrace"],
  [{ isMap, isSet, isTypedArray }, "isMap isSet isTypedArray"],
])
  for (const name of names.split(" ")) __inspects(holder[name], 0);

const opaques = new Map();
/**
 * Called by the compiler: what a computed key finds in place of a member of a built-in prototype.
 * A few classes stand for all of them, so that a table which may be asked for "constructor" gains two types rather than twelve.
 */
function opaque(original, key, holder) {
  if (opaques.has(original)) return opaques.get(original);
  const member =
    key === "__proto__" || key === "prototype"
      ? original === Object.prototype
        ? Object.defineProperty({ $$inherited: "Object.prototype" }, "__proto__", { value: null })
        : { $$inherited: "a built-in prototype" }
      : Object.assign(
          Object.create(Function.prototype, { name: { value: original.name }, length: { value: original.length } }),
          {
            $$inherited: holder === Object.prototype ? "a method of Object.prototype" : "a built-in method",
            $$source: `function ${original.name}() { [native code] }`,
          },
        );
  __alias(member, original);
  opaques.set(original, member);
  return member;
}
const callInherited = function callee(x) {
  "use rare";
  // prettier-ignore
  switch (callee.name) {
    case "Object": return Object(x);
    case "valueOf": return toObject(this);
    case "toString": return taggedText(this);
    case "toLocaleString": return `${toObject(this)}`;
    case "hasOwnProperty": return hasOwn(this, x);
    case "propertyIsEnumerable": return Object.prototype.propertyIsEnumerable.call(this, x);
    case "isPrototypeOf": return Object.prototype.isPrototypeOf.call(this, x);
  }
  if (this == null || callee.name.startsWith("__define")) throwTypeError("invalid getter usage");
};
/**
 * A call of "a built-in method" other than right where it was found. These only read, and see no argument but primitives.
 * To store an argument or to call one would widen the types of every program that calls what comes out of a table.
 */
const callLeftOut = function callee(a, b) {
  "use rare";
  if (!$is(this, "array")) {
    const result = callOnValue(callee, this, a, b);
    return result === null ? throwLeftOut() : result;
  }
  // prettier-ignore
  switch (nameIn("Array", callee)) {
    case "at": return $call(Array.prototype.at, this, simpleOnly(a));
    case "includes": return $call(Array.prototype.includes, this, simpleOnly(a), simpleOnly(b));
    case "indexOf": return $call(Array.prototype.indexOf, this, simpleOnly(a), simpleOnly(b));
    case "slice": return $call(Array.prototype.slice, this, simpleOnly(a), simpleOnly(b));
    case "join": return $call(Array.prototype.map, this, simpleOnly).join(simpleOnly(a));
  }
  return throwLeftOut();
};
/** Takes its place where the program may mean any method. See reflection.ts. */
// prettier-ignore
const callerOfFound = otherwise => function callee(...args) {
  "use rare";
  const [a, b] = [args[0], args[1]];
  if ($is(this, "array")) switch (nameIn("Array", callee)) {
    case "at": return $call(Array.prototype.at, this, a);
    case "includes": return $call(Array.prototype.includes, this, a, b);
    case "indexOf": return $call(Array.prototype.indexOf, this, a, b);
    case "slice": return $call(Array.prototype.slice, this, a, b);
    case "join": return $call(Array.prototype.join, this, a);
    case "push": return $call(Array.prototype.push, this, ...args);
    case "pop": return $call(Array.prototype.pop, this);
    case "shift": return $call(Array.prototype.shift, this);
    case "sort": return $call(Array.prototype.sort, this, a);
    case "map": return $call(Array.prototype.map, this, a, b);
    case "filter": return $call(Array.prototype.filter, this, a, b);
    case "forEach": return $call(Array.prototype.forEach, this, a, b);
    case "find": return $call(Array.prototype.find, this, a, b);
    case "findIndex": return $call(Array.prototype.findIndex, this, a, b);
    case "some": return $call(Array.prototype.some, this, a, b);
    case "every": return $call(Array.prototype.every, this, a, b);
    case "reverse": return $call(Array.prototype.reverse, this);
    case "reduce": return $call(Array.prototype.reduce, this, ...args);
    case "concat": return $call(Array.prototype.concat, this, ...args);
    case "splice": return $call(Array.prototype.splice, this, ...args);
    case "unshift": return $call(Array.prototype.unshift, this, ...args);
    case "reduceRight": return $call(Array.prototype.reduceRight, this, ...args);
    case "lastIndexOf": return $call(Array.prototype.lastIndexOf, this, ...args);
    case "toSpliced": return $call(Array.prototype.toSpliced, this, ...args);
    case "fill": return $call(Array.prototype.fill, this, a, b, args[2]);
    case "copyWithin": return $call(Array.prototype.copyWithin, this, a, b, args[2]);
    case "flatMap": return $call(Array.prototype.flatMap, this, a, b);
    case "findLast": return $call(Array.prototype.findLast, this, a, b);
    case "findLastIndex": return $call(Array.prototype.findLastIndex, this, a, b);
    case "with": return $call(Array.prototype.with, this, a, b);
    case "flat": return $call(Array.prototype.flat, this, a);
    case "toSorted": return $call(Array.prototype.toSorted, this, a);
    case "toReversed": return $call(Array.prototype.toReversed, this);
    case "toString": return $call(Array.prototype.toString, this);
    case "keys": return $call(Array.prototype.keys, this);
    case "values": return $call(Array.prototype.values, this);
    case "entries": return $call(Array.prototype.entries, this);
  }
  if (!$is(this, "remote") && this instanceof Map) switch (nameIn("Map", callee)) {
    case "get": return $call(Map.prototype.get, this, a);
    case "has": return $call(Map.prototype.has, this, a);
    case "delete": return $call(Map.prototype.delete, this, a);
    case "set": return $call(Map.prototype.set, this, a, b);
    case "forEach": return $call(Map.prototype.forEach, this, a, b);
    case "keys": return $call(Map.prototype.keys, this);
    case "values": return $call(Map.prototype.values, this);
    case "entries": return $call(Map.prototype.entries, this);
  }
  if (!$is(this, "remote") && this instanceof Set) switch (nameIn("Set", callee)) {
    case "add": return $call(Set.prototype.add, this, a);
    case "has": return $call(Set.prototype.has, this, a);
    case "delete": return $call(Set.prototype.delete, this, a);
    case "forEach": return $call(Set.prototype.forEach, this, a, b);
    case "values": return $call(Set.prototype.values, this);
    case "entries": return $call(Set.prototype.entries, this);
  }
  if (!$is(this, "remote") && this instanceof RegExp) switch (nameIn("RegExp", callee)) {
    case "test": return $call(RegExp.prototype.test, this, a);
    case "exec": return $call(RegExp.prototype.exec, this, a);
  }
  if (typeof this === "string" && nameIn("String", callee) === "concat") return this.concat(...args);
  if (typeof this === "boolean" && nameIn("Boolean", callee) === "toString") return String(this);
  const result = callOnValue(callee, this, a, b);
  return result === null ? otherwise(callee, this, ...args) : result;
};
const callFound = callerOfFound(() => throwLeftOut());
const forwardFound = callerOfFound(forward);
/** Null if it does not have the method. */
function callOnValue(f, x, a, b) {
  "use rare";
  if ($is(x, "object"))
    return !$is(x, "remote") && $hasOwn(x, "$$time") ? callOnDate(nameIn("Date", f), +x.$$time) : null;
  if ($is(a, "object") || typeof a === "symbol" || typeof a === "bigint") return null;
  if (typeof x === "number") return callOnNumber(nameIn("Number", f), x, a);
  if ($is(b, "object") || typeof b === "symbol" || typeof b === "bigint") return null;
  return typeof x === "string" ? callOnString(nameIn("String", f), x, a, b) : null;
}
const nameIn = (type, method) => (method.$$path.startsWith(`["${type}",["value","prototype"]`) ? method.name : "");
const simpleOnly = x => ($is(x, "object") || typeof x === "symbol" || typeof x === "bigint" ? throwLeftOut() : x);
function callOnString(name, s, a, b) {
  "use rare";
  "use shared";
  // prettier-ignore
  switch (name) {
    case "toString": case "valueOf": return s;
    case "toUpperCase": return s.toUpperCase();
    case "toLowerCase": return s.toLowerCase();
    case "trim": return s.trim();
    case "trimStart": return s.trimStart();
    case "trimEnd": return s.trimEnd();
    case "at": return s.at(a);
    case "charAt": return s.charAt(a);
    case "charCodeAt": return s.charCodeAt(a);
    case "codePointAt": return s.codePointAt(a);
    case "repeat": return s.repeat(a);
    case "slice": return s.slice(a, b);
    case "substring": return s.substring(a, b);
    case "substr": return s.substr(a, b);
    case "indexOf": return s.indexOf(a, b);
    case "lastIndexOf": return s.lastIndexOf(a, b);
    case "includes": return s.includes(a, b);
    case "startsWith": return s.startsWith(a, b);
    case "endsWith": return s.endsWith(a, b);
    case "padStart": return s.padStart(a, b);
    case "padEnd": return s.padEnd(a, b);
    case "split": return s.split(a, b);
    case "replace": return s.replace(a, b);
    case "replaceAll": return s.replaceAll(a, b);
  }
  return null;
}
/** Local time would bring the engine into the executable. */
function callOnDate(name, time) {
  "use rare";
  "use shared";
  if (name === "getTime" || name === "valueOf") return time;
  if (name === "toISOString" || name === "toUTCString") return textOfDate(time, name === "toISOString");
  if (!name.startsWith("getUTC")) return null;
  return time === time ? dateField(time, DATE_FIELDS.indexOf(name.slice(6))) : NaN;
}
function callOnNumber(name, x, a) {
  "use rare";
  "use shared";
  // prettier-ignore
  switch (name) {
    case "valueOf": return x;
    case "toString": return x.toString(a);
    case "toFixed": return x.toFixed(a);
    case "toPrecision": return x.toPrecision(a);
    case "toExponential": return x.toExponential(a);
  }
  return null;
}
const constructInherited = function callee(x) {
  return callee.name === "Object" ? Object(x) : throwNoConstructor();
};
