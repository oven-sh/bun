// Headers, as src/jsc/webcore/FetchHeaders.rs. Once the engine has seen one, it has its state.
// Spelled: \b(set)?Headers\b

// prettier-ignore
const { OURS, constructInEngine, callInEngine, readInEngine, asBareInterface, withOwnProperties, hide, checkGrowth } = require("./interfaces");
const { flatPairs, iteratorClass, forEachEntry } = require("./records");

const KNOWN = $data.knownHeaders;
const KNOWN_KEYS = $data.knownHeaderKeys;
const COOKIES = "set-cookie";
const recentNames = new Map();
/** Undefined if it is not valid. */
function nameOf(given) {
  let name = recentNames.get(given);
  // A pattern that matches would change RegExp.$1 for the program.
  if (name || !given || /[^\w!#$%&'*+.^`|~-]/.test(given)) return name;
  const key = given.toLowerCase();
  const at = KNOWN_KEYS.indexOf(` ${key} `) + 1;
  name = { key, spelling: at ? KNOWN.substr(at, key.length) : given, isKnown: at > 0, inRequests: IN_REQUESTS[key] };
  if (recentNames.size > 255) recentNames.clear();
  if (given.length < 128) recentNames.set(given, name);
  return name;
}
function validName(given) {
  const name = nameOf(given);
  if (name) return name;
  throw new TypeError(`Invalid header name: '${given}'`);
}
const isSpace = c => c <= 32 && (c === 32 || c === 9 || c === 10 || c === 13);
function trimmed(text) {
  let [from, to] = [0, text.length];
  while (from < to && isSpace(text.charCodeAt(from))) from++;
  while (from < to && isSpace(text.charCodeAt(to - 1))) to--;
  return to - from < text.length ? text.slice(from, to) : text;
}
const NAME_OF_COOKIES = { key: COOKIES, spelling: COOKIES, isKnown: true };
// prettier-ignore
const IN_REQUESTS = { "__proto__": null, "icy-metaint": "Icy-Metaint", "last-event-id": "Last-Event-Id", "sourcemap": "Sourcemap", "x-sourcemap": "X-Sourcemap" };

class Fields {
  /** Names and values in turn, in the order of their arrival. */
  #list = [];
  /** Of a long list, by key. Searching it has to have cost more than this does. */
  #positions;
  #searches = 0;
  #cookies;
  /** Keys and values in turn, as they are iterated. */
  #listing;
  /** What a server or a client has read, until more than a few lookups need it. It has "headerLines()", and may have "headerValue(key)". */
  #arrival;
  #lookups = 0;
  /** The codings that "fetch" has taken off the body, while the fields still describe the encoded bytes. */
  facts = 0;
  /** The Headers that has taken them to the engine. */
  movedWith;
  constructor(arrival) {
    this.#arrival = arrival;
  }
  #takeLines() {
    const lines = this.#arrival.headerLines();
    this.#arrival = undefined;
    for (let n = 0; n < lines.length; n += 2) {
      const given = lines[n];
      this.#store(nameOf(given) ?? { key: given.toLowerCase(), spelling: given, isKnown: false }, lines[n + 1], true);
    }
  }
  #positionOf(key) {
    const list = this.#list;
    if (list.length > 64 && ++this.#searches > 16) return (this.#positions ??= this.#index()).get(key) ?? -1;
    for (let n = 0; n < list.length; n += 2) if (list[n].key === key) return n;
    return -1;
  }
  #index() {
    const positions = new Map();
    for (let n = 0; n < this.#list.length; n += 2) positions.set(this.#list[n].key, n);
    return positions;
  }
  #forgetPositions() {
    this.#listing = this.#positions = undefined;
    this.#searches = 0;
  }
  #store(name, text, appends) {
    const [{ key }, list] = [name, this.#list];
    this.#listing = undefined;
    if (key === COOKIES) {
      if (!appends || !this.#cookies) return void (this.#cookies = [text]);
      return (checkGrowth(this.#cookies.length, 8), void this.#cookies.push(text));
    }
    const at = this.#positionOf(key);
    if (at < 0) (this.#positions?.set(key, list.length), list.push(name, text));
    else list[at + 1] = appends ? `${list[at + 1]}${key === "cookie" ? "; " : ", "}${text}` : text;
  }
  /** Of a valid name and value. */
  put(name, text, appends) {
    if (this.#arrival) this.#takeLines();
    if (this.facts && (name.key === "content-encoding" || name.key === "content-length")) this.facts = 0;
    this.#store(name, text, appends);
  }
  add(given, value, appends) {
    if ($sys.isFieldValue(value)) return this.put(validName(`${given}`), value, appends);
    const [spelling, text] = [`${given}`, trimmed(`${value}`)];
    const name = validName(spelling);
    if (/[\0\n\r\u0100-\uffff]/.test(text))
      throw new TypeError(`Header '${appends ? name.spelling : spelling}' has invalid value`);
    this.put(name, text, appends);
  }
  get(key) {
    if (this.#arrival) {
      const value = this.#arrival.headerValue && this.#lookups++ < 8 ? this.#arrival.headerValue(key) : null;
      if (value !== null) return value;
      this.#takeLines();
    }
    const at = this.#positionOf(key);
    return at >= 0 ? this.#list[at + 1] : key === COOKIES ? this.#cookies?.join(", ") : undefined;
  }
  has(key) {
    return this.get(key) !== undefined;
  }
  remove(key) {
    if (this.#arrival) this.#takeLines();
    const at = this.#positionOf(key);
    if (at >= 0) (this.#list.splice(at, 2), this.#forgetPositions());
    else if (key === COOKIES) this.#cookies = this.#listing = undefined;
  }
  /** Removes it behind the back of the program, whose iterators then skip nothing else. */
  withdraw(key) {
    const before = this.#listing;
    this.remove(key);
    if (before && !this.#listing) this.listing().beforeWithdrawal = before.beforeWithdrawal ?? before;
  }
  cookies() {
    if (this.#arrival) this.#takeLines();
    return this.#cookies?.slice() ?? [];
  }
  get count() {
    if (this.#arrival) this.#takeLines();
    return this.#list.length / 2 + (this.#cookies?.length ?? 0);
  }
  copy() {
    if (this.#arrival) this.#takeLines();
    const out = new Fields();
    [out.#list, out.#cookies, out.facts] = [this.#list.slice(), this.#cookies?.slice(), this.facts];
    return out;
  }
  /** Themselves, or else a copy of what the engine has now. */
  current() {
    return this.movedWith ? fieldsOfEngine(this.movedWith) : this;
  }
  /** Names and values in turn, as a server sends them. */
  forResponse() {
    if (this.#arrival) this.#takeLines();
    const [out, list] = [[], this.#list];
    if (this.#cookies) for (const cookie of this.#cookies) out.push(NAME_OF_COOKIES, cookie);
    for (let n = 0; n < list.length; n += 2) if (list[n].isKnown) out.push(list[n], list[n + 1]);
    for (let n = 0; n < list.length; n += 2) if (!list[n].isKnown) out.push(list[n], list[n + 1]);
    return out;
  }
  /** The same in one text. The function gives that of a name and a value. */
  textForResponse(textOf) {
    if (this.#arrival) this.#takeLines();
    const list = this.#list;
    let [text, others] = ["", ""];
    if (this.#cookies) for (const cookie of this.#cookies) text += textOf(COOKIES, cookie);
    for (let n = 0; n < list.length; n += 2) {
      const { spelling, isKnown } = list[n];
      if (isKnown) text += textOf(spelling, list[n + 1]);
      else others += textOf(spelling, list[n + 1]);
    }
    return text + others;
  }
  /** Puts them in the order of these keys. */
  arrange(keys) {
    if (this.#arrival) this.#takeLines();
    const [list, positions] = [this.#list, this.#index()];
    const order = new Set([...keys.filter(key => positions.has(key)), ...positions.keys()]);
    this.#list = [...order].flatMap(key => list.slice(positions.get(key), positions.get(key) + 2));
    this.#forgetPositions();
  }
  #sortedBy(textOf) {
    if (this.#arrival) this.#takeLines();
    const list = this.#list.slice();
    for (let n = 0; n < list.length; n += 2) list[n] = textOf(list[n]);
    const out = list.length > 40 ? sortedAsPairs(list) : sortFew(list);
    if (this.#cookies) for (const cookie of this.#cookies) out.push(COOKIES, cookie);
    return out;
  }
  /** Spellings and values in turn, as a client sends them. */
  forRequest() {
    return this.#sortedBy(name => name.inRequests ?? name.spelling);
  }
  /** Only to be read. */
  listing() {
    return (this.#listing ??= this.#sortedBy(name => name.key));
  }
  toJSON() {
    if (this.#arrival) this.#takeLines();
    const [known, others, list] = [[], [], this.#list];
    for (let n = 0; n < list.length; n += 2) (list[n].isKnown ? known : others).push([list[n].key, list[n + 1]]);
    if (this.#cookies) known.push([COOKIES, this.cookies()]);
    return Object.fromEntries([...known, ...others]);
  }
}
function sortedAsPairs(list) {
  const pairs = [];
  for (let n = 0; n < list.length; n += 2) pairs.push([list[n], list[n + 1]]);
  return pairs.sort((a, b) => (a[0] < b[0] ? -1 : 1)).flat();
}
function sortFew(list) {
  for (let n = 2; n < list.length; n += 2) {
    const [text, value] = [list[n], list[n + 1]];
    let at = n;
    for (; at && (text.charCodeAt(0) - list[at - 2].charCodeAt(0) || (text < list[at - 2] ? -1 : 1)) < 0; at -= 2)
      ((list[at] = list[at - 2]), (list[at + 1] = list[at - 1]));
    ((list[at] = text), (list[at + 1] = value));
  }
  return list;
}

/** A copy of those of a Headers that the engine has. */
const fieldsOfEngine = headers => require("./enginebodies").fieldsOfEngine(headers);
const toText = x => `${x}`;
/** New ones for an object that the constructor takes. */
function fieldsFrom(init) {
  const iterate = $iteratorForCaller(init);
  const other = iterate === entries && isHeaders(init) && (fieldsIn(init)?.copy() ?? fieldsOfEngine(init));
  if (other) return other;
  if ($isEngineInstance(init, "Headers") && iterate === readInEngine("Headers", "entries", init))
    return fieldsOfEngine(init);
  const [out, list] = [new Fields(), (iterate == null && $sys.textsOfRecord(init)) || flatPairs(init, iterate, toText)];
  for (let n = 0; n < list.length; n += 2) {
    if (list[n] === undefined) throw new TypeError("Header sub-sequence must contain exactly two items");
    out.add(list[n], list[n + 1], true);
  }
  return out;
}
/** Unless they are to be normalized, they make the same values again. */
function pairsOf(fields, areNormalized) {
  const [pairs, list] = [[], fields.forResponse()];
  for (let n = 0; n < list.length; n += 2) {
    const pair = [list[n].spelling, list[n + 1]];
    pairs.push(pair);
    if (areNormalized) continue;
    // An empty last value leaves a space, which would be trimmed.
    const separator = list[n].key === "cookie" ? "; " : ", ";
    for (; pair[1].endsWith(separator); pair[1] = pair[1].slice(0, -2)) pairs.push([pair[0], ""]);
  }
  return pairs;
}
/** What the engine's constructors take. */
function initOf(fields) {
  if (fields.movedWith) return fields.movedWith;
  const lines = pairsOf(fields).map(pair => pair.join("\n"));
  // It would ask for each item of a static list.
  return lines.length ? $prelude.engine("pairsInLines", lines.join("\0")) : lines;
}

const ITERATION = { name: "Headers", listOf: o => fieldsIn(o)?.listing(), shown: undefined };
const Cursor = iteratorClass(ITERATION);
const leave = (o, key, ...args) => callInEngine("Headers", key, o, args);
/** For the members that need the count of their arguments, which is only asked for when one is undefined. */
const leaveFirst = (o, key, count, ...args) => callInEngine("Headers", key, o, args.slice(0, count));
let fieldsIn, isHeaders, moveHeaders;
function makeRealHeaders() {
  return moveHeaders(this, constructInEngine(Headers, Headers, [initOf(fieldsIn(this))]));
}
class Headers {
  #fields;
  constructor(init = undefined, fields) {
    if (init === OURS) this.#fields = fields;
    else if (init === undefined) this.#fields = new Fields();
    else if ($isObject(init)) this.#fields = fieldsFrom(init);
    else return constructInEngine(Headers, new.target, [init]);
    $prelude.crossesAs(this, makeRealHeaders);
  }
  append(name, value) {
    const fields = arguments.length > 1 && fieldsIn(this);
    fields ? fields.add(name, value, true) : leaveFirst(this, "append", arguments.length, name, value);
  }
  delete(name) {
    const fields = arguments.length && fieldsIn(this);
    fields ? fields.remove(validName(`${name}`).key) : leaveFirst(this, "delete", arguments.length, name);
  }
  get(name) {
    const fields = arguments.length && fieldsIn(this);
    return fields ? (fields.get(validName(`${name}`).key) ?? null) : leaveFirst(this, "get", arguments.length, name);
  }
  getAll(name) {
    const fields = typeof name === "string" && nameOf(name)?.key === COOKIES && fieldsIn(this);
    return fields ? fields.cookies() : leaveFirst(this, "getAll", arguments.length, name);
  }
  has(name) {
    const fields = arguments.length && fieldsIn(this);
    return fields ? fields.has(validName(`${name}`).key) : leaveFirst(this, "has", arguments.length, name);
  }
  set(name, value) {
    const fields = arguments.length > 1 && fieldsIn(this);
    fields ? fields.add(name, value, false) : leaveFirst(this, "set", arguments.length, name, value);
  }
  entries() {
    return fieldsIn(this) ? new Cursor(this, "entries") : leave(this, "entries");
  }
  keys() {
    return fieldsIn(this) ? new Cursor(this, "keys") : leave(this, "keys");
  }
  values() {
    return fieldsIn(this) ? new Cursor(this, "values") : leave(this, "values");
  }
  forEach(f, self = undefined) {
    fieldsIn(this) ? forEachEntry(ITERATION, this, f, self) : leave(this, "forEach", f, self);
  }
  toJSON() {
    return fieldsIn(this)?.toJSON() ?? leave(this, "toJSON");
  }
  get count() {
    return (
      fieldsIn(this)?.count ??
      (isHeaders(this) || $prelude.isHost(this) ? readInEngine("Headers", "count", this) : undefined)
    );
  }
  getSetCookie() {
    return fieldsIn(this)?.cookies() ?? leave(this, "getSetCookie");
  }
  static {
    isHeaders = o => $isObject(o) && #fields in o;
    fieldsIn = o => ($isObject(o) && #fields in o ? o.#fields : undefined);
    moveHeaders = (o, real) => (
      (o.#fields.listing().isOutdated = true),
      (o.#fields.movedWith = o),
      (o.#fields = undefined),
      withOwnProperties(real, o)
    );
    Object.defineProperty(asBareInterface(this).prototype, "count", { configurable: false });
  }
}
const { entries } = Headers.prototype;
hide(Headers.prototype, Symbol.iterator, entries);
/** Those of a Headers of either tier, only to be read. Otherwise undefined. */
const fieldsOf = o => fieldsIn(o) ?? (isHeaders(o) || $isEngineInstance(o, "Headers") ? fieldsOfEngine(o) : undefined);
const headersOf = fields => new Headers(OURS, fields);

$provide("Headers", Headers);
// prettier-ignore
module.exports = { Headers, Fields, nameOf, trimmed, fieldsFrom, fieldsIn, fieldsOf, fieldsOfEngine, headersOf, moveHeaders, pairsOf, initOf };
