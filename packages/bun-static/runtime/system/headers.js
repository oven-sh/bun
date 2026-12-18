// Headers. Once the engine has seen one, it has its state.

const { IN_ENGINE, constructInEngine, asInterface, tag, hide } = require("./interfaces");

const KNOWN = $data.knownHeaders;
const KNOWN_KEYS = KNOWN.toLowerCase();
const COOKIES = "set-cookie";
const recentNames = new Map();
/** Undefined if it is not valid. */
function nameOf(given) {
  let name = recentNames.get(given);
  if (name || !/^[\w!#$%&'*+.^`|~-]+$/.test(given)) return name;
  const key = given.toLowerCase();
  const at = KNOWN_KEYS.indexOf(` ${key} `) + 1;
  if (recentNames.size > 255) recentNames.clear();
  recentNames.set(given, (name = { key, spelling: at ? KNOWN.substr(at, key.length) : given, isKnown: at > 0 }));
  return name;
}
function validName(given) {
  const name = nameOf(`${given}`);
  if (name) return name;
  throw new TypeError(`Invalid header name: '${given}'`);
}
const isSpace = c => c <= 32 && (c === 32 || c === 9 || c === 10 || c === 13);
function trimmed(text) {
  let [from, to] = [0, text.length];
  while (from < to && isSpace(text.charCodeAt(from))) from++;
  while (from < to && isSpace(text.charCodeAt(to - 1))) to--;
  return text.slice(from, to);
}

class Fields {
  /** By key, the name and the value, which is a list for cookies. An entry does not change. */
  map = new Map();
  #sorted;
  put(name, text, appends) {
    const old = this.map.get(name.key);
    const value =
      name.key === COOKIES
        ? [...(appends && old ? old.value : []), text]
        : appends && old
          ? `${old.value}${name.key === "cookie" ? "; " : ", "}${text}`
          : text;
    this.map.set(name.key, { name: old?.name ?? name, value });
    this.#sorted = undefined;
  }
  add(given, value, appends) {
    const [name, text] = [validName(given), trimmed(`${value}`)];
    if (/[\0\n\r\u0100-\uffff]/.test(text)) throw new TypeError(`Header '${name.spelling}' has invalid value`);
    this.put(name, text, appends);
  }
  get(key) {
    const value = this.map.get(key)?.value;
    return key === COOKIES ? value?.join(", ") : value;
  }
  remove(key) {
    if (this.map.delete(key)) this.#sorted = undefined;
  }
  copy() {
    const out = new Fields();
    for (const entry of this.map.values()) out.map.set(entry.name.key, entry);
    return out;
  }
  /** As they are iterated and sent. */
  sorted() {
    if (this.#sorted) return this.#sorted;
    const [out, cookies] = [[], this.map.get(COOKIES)];
    for (const key of [...this.map.keys()].sort()) if (key !== COOKIES) out.push(this.map.get(key));
    for (const value of cookies?.value ?? []) out.push({ name: cookies.name, value });
    return (this.#sorted = out);
  }
}

/** New ones for what the constructor takes. Undefined if that is the engine's business. */
function fieldsFrom(init) {
  const out = new Fields();
  if (init === undefined) return out;
  if (!$isObject(init) || $prelude.isHost(init) || $prelude.crossed(init)) return;
  const iterate = init[Symbol.iterator];
  if (iterate === entries && fieldsIn(init)) return fieldsIn(init).copy();
  if (iterate == null) {
    if (Object.getOwnPropertySymbols(init).some(key => Object.getOwnPropertyDescriptor(init, key).enumerable)) return;
    for (const key of Object.keys(init)) out.add(key, init[key], true);
  } else
    for (const item of init) {
      const isIterable = $isObject(item) && item[Symbol.iterator];
      const pair = !isIterable ? item : Array.isArray(item) ? [...item] : Array.from(item, x => `${x}`);
      // This throws.
      if (!Array.isArray(pair) || pair.length !== 2) constructInEngine(Headers, Headers, [[pair]]);
      out.add(pair[0], pair[1], true);
    }
  return out;
}
const pairsOf = fields =>
  [...fields.map.values()].flatMap(({ name, value }) => [value].flat().map(text => [name.spelling, text]));
function makeRealHeaders() {
  return constructInEngine(Headers, Headers, [pairsOf(fieldsIn(this))]);
}

class Cursor {
  #fields;
  #pick;
  #at = 0;
  constructor(fields, pick) {
    [this.#fields, this.#pick] = [fields, pick];
  }
  next() {
    const entry = this.#fields?.sorted()[this.#at++];
    if (!entry) this.#fields = undefined;
    return { value: entry && this.#pick(entry), done: !entry };
  }
}
delete Object.setPrototypeOf(tag(Cursor.prototype, "Headers Iterator"), Iterator.prototype).constructor;

let fieldsIn;
class Headers {
  #fields;
  constructor(init = undefined) {
    if (!(this.#fields = init instanceof Fields ? init : fieldsFrom(init)))
      return constructInEngine(Headers, new.target, [init]);
    $prelude.crossesAs(this, makeRealHeaders);
  }
  append(name, value) {
    this.#fields.add(name, value, true);
  }
  delete(name) {
    this.#fields.remove(validName(name).key);
  }
  get(name) {
    return this.#fields.get(validName(name).key) ?? null;
  }
  getAll(name) {
    return nameOf(`${name}`)?.key === COOKIES ? this.#cookies() : IN_ENGINE;
  }
  has(name) {
    return this.#fields.map.has(validName(name).key);
  }
  set(name, value) {
    this.#fields.add(name, value, false);
  }
  entries() {
    return new Cursor(this.#fields, entry => [entry.name.key, entry.value]);
  }
  keys() {
    return new Cursor(this.#fields, entry => entry.name.key);
  }
  values() {
    return new Cursor(this.#fields, entry => entry.value);
  }
  forEach(f, self = undefined) {
    if (typeof f !== "function") return IN_ENGINE;
    for (let n = 0, entry; (entry = this.#fields.sorted()[n]); n++) f.call(self, entry.value, entry.name.key, this);
  }
  toJSON() {
    const rank = ({ name }) => (name.key === COOKIES ? 1 : name.isKnown ? 0 : 2);
    const all = [...this.#fields.map.values()].sort((a, b) => rank(a) - rank(b));
    return Object.fromEntries(all.map(({ name, value }) => [name.key, value.slice()]));
  }
  get count() {
    return this.#fields.sorted().length;
  }
  getSetCookie() {
    return this.#cookies();
  }
  #cookies() {
    return this.#fields.map.get(COOKIES)?.value.slice() ?? [];
  }
  static {
    fieldsIn = o =>
      $isObject(o) && #fields in o && !($prelude.engineLeads() && $prelude.crossed(o)) ? o.#fields : undefined;
    asInterface(this, fieldsIn);
  }
}
const { entries } = Headers.prototype;
hide(Headers.prototype, Symbol.iterator, entries);

$provide("Headers", Headers);
module.exports = { Headers, Fields, nameOf, trimmed, fieldsFrom, fieldsIn, pairsOf };
