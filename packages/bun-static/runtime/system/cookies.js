// Bun.Cookie and Bun.CookieMap, as in Cookie.rs and CookieMap.rs.
// Spelled: \bCookie(Map)?\b

const { codedTypeError, hide, newInEngine, tag, withOwnProperties } = require("./interfaces");

const NAME = /^[!-:<>-~]+$/;
const PATH = /^[ -:=-~]*$/;
const DOMAIN = /^[-.\da-z]*$/;
/** RFC 6265, section 4.1.1. */
const VALUE = /^("?)[!#-+\--:<-[\]-~]*\1$/;
const SAME_SITES = { __proto__: null, strict: "Strict", lax: "Lax", none: "None" };

const usv = x => `${x}`.toWellFormed();
const lower = text => text.replace(/[A-Z]+/g, letters => letters.toLowerCase());
const isSpace = code => code === 32 || code === 9 || code === 10 || code === 12 || code === 13;
function trim(text, from, to) {
  while (from < to && isSpace(text.charCodeAt(from))) from++;
  while (from < to && isSpace(text.charCodeAt(to - 1))) to--;
  return text.slice(from, to);
}
/** The name and the value. The latter is undefined without a "=". */
function pairOf(text) {
  const at = text.indexOf("=");
  return at < 0 ? [trim(text, 0, text.length), undefined] : [trim(text, 0, at), trim(text, at + 1, text.length)];
}
function checked(what, pattern, text) {
  if (!pattern.test(text)) throw new TypeError(`Invalid cookie ${what}: contains invalid characters`);
  return text;
}
/** Bun asks a proxy whether it has a member before it reads that. */
const optionsIn = given =>
  $isObject(given) && $prelude.partsOfProxy(given)
    ? new Proxy({}, { __proto__: null, get: (_, key) => (key in given ? given[key] : undefined) })
    : $optionsIn(given);
const missingArguments = () => codedTypeError("ERR_MISSING_ARGS", "Not enough arguments");
function required(name) {
  if (!name) throw new TypeError("name is required");
  return name;
}
function checkedSameSite(text) {
  if (!SAME_SITES[text]) throw new TypeError("Invalid sameSite value. Must be 'strict', 'lax', or 'none'");
  return text;
}
const asInt64 = number => Math.max(Math.min(Math.trunc(number), 2 ** 63), -(2 ** 63)) + 0;
function parseDate(text) {
  const time = $sys.cookieDate(text);
  if (Number.isFinite(time)) return asInt64(time);
}
function timeOf(expires) {
  if (expires == null) return;
  if (typeof expires === "number") {
    if (!Number.isFinite(expires)) throw new RangeError("expires must be a valid Number (or Date)");
    return asInt64(expires * 1000);
  }
  if (expires instanceof Date) {
    const time = Date.prototype.getTime.call(expires);
    if (time !== time) throw new RangeError("expires must be a valid Date (or Number)");
    return time;
  }
  // The engine words the error.
  if (typeof expires !== "string") return +new ($inEngine("Bun.Cookie"))("a", "", { expires }).expires;
  const time = parseDate(expires);
  if (time === undefined) throw new TypeError("Invalid cookie expiration date");
  return time;
}

/** A Cookie shares this with the maps that it has been put in. */
class State {
  domain = null;
  path = "/";
  expires;
  maxAge;
  secure = false;
  httpOnly = false;
  partitioned = false;
  sameSite = "lax";
  /** Such a value is encoded already. */
  hasParsedValue = false;
  constructor(name, value) {
    this.name = name;
    this.value = value;
  }
  readScope(options) {
    const { domain } = options;
    if (domain != null) this.domain = usv(domain);
    this.path = usv(options.path ?? "/");
  }
  readOptions(given) {
    if (given == null) return this.check();
    if (!$isObject(given)) throw new TypeError("Options must be an object");
    const options = optionsIn(given);
    this.readScope(options);
    this.expires = timeOf(options.expires);
    const { maxAge } = options;
    if (typeof maxAge === "number" && maxAge === maxAge) this.maxAge = maxAge;
    this.secure = !!options.secure;
    this.httpOnly = !!options.httpOnly;
    this.partitioned = !!options.partitioned;
    this.sameSite = checkedSameSite(usv(options.sameSite ?? "lax"));
    return this.check();
  }
  readAttribute([spelling, value = ""]) {
    const name = lower(spelling);
    if (name === "domain" && value) this.domain = lower(value);
    else if (name === "path" && value[0] === "/") this.path = value;
    else if (name === "expires") this.expires = parseDate(value) ?? this.expires;
    else if (name === "secure" || name === "partitioned") this[name] = true;
    else if (name === "httponly") this.httpOnly = true;
    else if (name === "samesite" && SAME_SITES[lower(value)]) this.sameSite = lower(value);
    else if (name === "max-age") {
      const [, sign, digits] = /^[\t-\r ]*([+-]?)0*(\d{1,19})(?!\d)/.exec(value) ?? [];
      // It has to fit 64 bits.
      const largest = sign === "-" ? "9223372036854775808" : "9223372036854775807";
      if (digits?.padStart(19, "0") <= largest) this.maxAge = +(sign + digits) + 0;
    }
  }
  check() {
    checked("name", NAME, this.name);
    checked("path", PATH, this.path);
    checked("domain", DOMAIN, this.domain ?? "");
    return this;
  }
  serialize() {
    const { value } = this;
    let text = `${this.name}=${this.hasParsedValue && VALUE.test(value) ? value : encodeURIComponent(value)}`;
    if (this.domain) text += `; Domain=${this.domain}`;
    if (this.path) text += `; Path=${this.path}`;
    if (Math.abs(this.expires) <= 8.64e15) text += `; Expires=${new Date(this.expires).toUTCString()}`;
    if (this.maxAge !== undefined) text += `; Max-Age=${this.maxAge}`;
    if (this.secure) text += "; Secure";
    if (this.httpOnly) text += "; HttpOnly";
    if (this.partitioned) text += "; Partitioned";
    return `${text}; SameSite=${SAME_SITES[this.sameSite]}`;
  }
}
function fromInit(given) {
  const init = $optionsIn(given);
  const textOf = key => (key in init ? usv(init[key]) : "");
  return new State(required(textOf("name")), textOf("value")).readOptions(given);
}
/** A list of all parts could take many times the size of a long text, so that is split in stretches. */
const STRETCH = 65536;
function eachStretch(text, visit) {
  for (let from = 0, end = 0; end >= 0; from = end + 1) {
    end = text.indexOf(";", from + STRETCH);
    visit(text.slice(from, end < 0 ? text.length : end));
  }
}
const SHORTEST_ATTRIBUTE = "path=/".length;
function readMany(state, text) {
  for (let from = 0, { length } = text; from < length; from++) {
    if (text.charCodeAt(from) === 59) continue;
    const found = text.indexOf(";", from);
    const end = found < 0 ? length : found;
    if (end - from >= SHORTEST_ATTRIBUTE) state.readAttribute(pairOf(text.slice(from, end)));
    from = end;
  }
}
function parse(text) {
  if (/^[ \t]|[ \t]$|[\0\n\r\u0100-\uffff]/.test(text))
    throw new TypeError("cookie string is not a valid HTTP header value");
  if (text.length < 2) throw new TypeError("Invalid cookie string: empty");
  const isLong = text.length > STRETCH;
  const parts = isLong ? text.split(";", 1) : text.split(";");
  const [name, value] = pairOf(parts[0]);
  if (value === undefined) throw new TypeError("Invalid cookie string: no '=' found");
  if (!name) throw new TypeError("Invalid cookie string: name cannot be empty");
  const state = new State(name, value);
  for (let n = 1; n < parts.length; n++) state.readAttribute(pairOf(parts[n]));
  if (isLong) readMany(state, text.slice(parts[0].length + 1));
  state.hasParsedValue = true;
  return state.check();
}

const ATTRIBUTES = ["domain", "path", "maxAge", "secure", "httpOnly", "partitioned", "sameSite"];
const dateOf = time => (time === undefined ? time : new Date(time));
/** Makes a state a view of a Cookie of the engine. */
function follow(state, real) {
  for (const key of ["name", "value", ...ATTRIBUTES])
    Object.defineProperty(state, key, { __proto__: null, get: () => real[key], set: x => (real[key] = x) });
  return Object.defineProperties(state, {
    expires: { __proto__: null, get: () => real.expires?.getTime(), set: time => (real.expires = dateOf(time)) },
    serialize: { __proto__: null, value: () => real.serialize() },
  });
}
function makeRealCookie() {
  const state = stateOf(this);
  const { name, value, maxAge, expires } = state;
  const real =
    name && !state.hasParsedValue
      ? newInEngine("Bun.Cookie", name, value, { maxAge })
      : $prelude.original("Bun.Cookie").parse(name && `${name}=${value}`);
  for (const key of ATTRIBUTES) if (real[key] !== state[key]) real[key] = state[key];
  if (Math.abs(expires) <= 8.64e15) real.expires = dateOf(expires);
  follow(state, real);
  return withOwnProperties(real, this);
}

let stateOf;
class Cookie {
  #state;
  #date;
  static {
    stateOf = x => (#state in x ? x.#state : $isEngineInstance(x, "Bun.Cookie") ? follow(new State(), x) : fromInit(x));
  }
  constructor(first, value, options = undefined) {
    if (arguments.length > 1) this.#state = new State(required(usv(first)), usv(value)).readOptions(options);
    else if (typeof first === "string") this.#state = parse(first);
    else if ($isObject(first)) this.#state = first instanceof State ? first : fromInit(first);
    else throw missingArguments();
    $prelude.crossesAs(this, makeRealCookie);
  }
  static parse(text) {
    if (!arguments.length) throw missingArguments();
    return new Cookie(usv(text) || new State("", "").check());
  }
  static from(name, value, options) {
    if (arguments.length < 2) throw missingArguments();
    return new Cookie(name, value, $isObject(options) ? options : undefined);
  }
  get name() {
    return this.#state.name;
  }
  /** Bun has no setter, but ignores an assignment even in strict code. */
  set name(_) {}
  get value() {
    return this.#state.value;
  }
  set value(value) {
    this.#state.value = usv(value);
    this.#state.hasParsedValue = false;
  }
  get domain() {
    return this.#state.domain;
  }
  set domain(domain) {
    this.#state.domain = checked("domain", DOMAIN, usv(domain));
  }
  get path() {
    return this.#state.path;
  }
  set path(path) {
    this.#state.path = checked("path", PATH, usv(path));
  }
  get expires() {
    const { expires } = this.#state;
    if (expires !== undefined) return this.#date?.getTime() === expires ? this.#date : (this.#date = new Date(expires));
  }
  set expires(expires) {
    this.#state.expires = timeOf(expires);
    this.#date = undefined;
  }
  get maxAge() {
    return this.#state.maxAge;
  }
  set maxAge(given) {
    const maxAge = given == null ? undefined : +given;
    if (given != null && !Number.isFinite(maxAge)) throw new TypeError("The provided value is non-finite");
    this.#state.maxAge = maxAge;
  }
  get secure() {
    return this.#state.secure;
  }
  set secure(flag) {
    this.#state.secure = !!flag;
  }
  get httpOnly() {
    return this.#state.httpOnly;
  }
  set httpOnly(flag) {
    this.#state.httpOnly = !!flag;
  }
  get sameSite() {
    return this.#state.sameSite;
  }
  set sameSite(text) {
    this.#state.sameSite = checkedSameSite(lower(usv(text)));
  }
  get partitioned() {
    return this.#state.partitioned;
  }
  set partitioned(flag) {
    this.#state.partitioned = !!flag;
  }
  isExpired() {
    const { maxAge, expires } = this.#state;
    return maxAge === undefined ? Date.now() >= expires : maxAge <= 0;
  }
  toString() {
    return this.#state.serialize();
  }
  toJSON() {
    const { name, value, domain, path, expires, maxAge, secure, sameSite, httpOnly, partitioned } = this.#state;
    // prettier-ignore
    return {
      __proto__: null, name, value, ...(domain && { domain }), path, ...(expires !== undefined && { expires: new Date(expires) }),
      ...(maxAge !== undefined && { maxAge }), secure, sameSite, httpOnly, partitioned,
    };
  }
  serialize() {
    return this.#state.serialize();
  }
}

function entriesInLongHeader(header) {
  const entries = [];
  eachStretch(header, stretch => {
    $prelude.needRoom(16 * entries.length + 2 ** 24);
    for (const entry of entriesInHeader(stretch)) entries.push(entry);
  });
  return entries;
}
function entriesInHeader(header) {
  const entries = [];
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    const name = at > 0 && trim(part, 0, at);
    if (!name) continue;
    const value = trim(part, at + 1, part.length);
    entries.push({ name, value: value.includes("%") ? $sys.decodeComponent(value)[0] : value });
  }
  return entries;
}
function entriesOf(init) {
  if (init == null) return [];
  if (typeof init === "string") return init.length > STRETCH ? entriesInLongHeader(init) : entriesInHeader(init);
  if (!$isObject(init)) throw new TypeError("Invalid initializer type");
  if (!Array.isArray(init)) return Object.keys(init).map(name => ({ name, value: `${init[name]}` }));
  return Array.from({ length: init.length }, (_, n) => {
    const pair = init[n];
    if (!Array.isArray(pair)) throw new TypeError("Expected each element to be an array of two strings");
    if (pair.length !== 2) throw new TypeError("Expected arrays of exactly two strings");
    return { name: `${pair[0]}`, value: `${pair[1]}` };
  });
}
/** It sees what changes meanwhile. */
class CookieMapIterator {
  #step;
  #select;
  constructor(step, select) {
    [this.#step, this.#select] = [step, select];
  }
  next() {
    if (!$isObject(this) || !(#step in this))
      throw codedTypeError("ERR_INVALID_THIS", "Cannot call next() on a non-Iterator object");
    const entry = this.#step?.();
    if (!entry) this.#step = undefined;
    return { value: entry && this.#select(entry), done: !entry };
  }
}
delete Object.setPrototypeOf(CookieMapIterator.prototype, Iterator.prototype).constructor;

let changesOf, copyOf;
class CookieMap {
  #original;
  /** Those without a value are deletions. */
  #changed = [];
  static {
    changesOf = map => map.#changed.map(state => state.serialize());
    copyOf = map => {
      const copy = new CookieMap();
      [copy.#original, copy.#changed] = [map.#original, [...map.#changed]];
      return copy;
    };
  }
  constructor(init) {
    this.#original = entriesOf(init);
  }
  #find(name) {
    const isIt = entry => entry.name === name;
    return this.#changed.find(isIt)?.value || (this.#original.find(isIt)?.value ?? null);
  }
  #remove(name) {
    const isOther = entry => entry.name !== name;
    [this.#original, this.#changed] = [this.#original.filter(isOther), this.#changed.filter(isOther)];
  }
  /** Gives a function for the next entry. */
  #walk() {
    let n = 0;
    return () => {
      while (n < this.#changed.length) if (this.#changed[n++].value) return this.#changed[n - 1];
      return this.#original.at(n++ - this.#changed.length);
    };
  }
  get(name) {
    return arguments.length ? this.#find(usv(name)) : null;
  }
  toSetCookieHeaders() {
    return changesOf(this);
  }
  has(name) {
    return arguments.length > 0 && this.#find(usv(name)) !== null;
  }
  set(first, value, options = undefined) {
    if (!arguments.length) return;
    if (!$isObject(first) && arguments.length < 2) throw missingArguments();
    const state = $isObject(first) ? stateOf(first) : new State(usv(first), usv(value)).readOptions(options);
    this.#remove(state.name);
    this.#changed.push(state);
  }
  delete(first, second = undefined) {
    if (!arguments.length) return;
    const isOptions = $isObject(first);
    if (!isOptions && arguments.length > 1 && !$isObject(second)) throw new TypeError("Options must be an object");
    const options = optionsIn(isOptions ? first : second);
    const state = new State(isOptions || first === undefined ? options?.name : first, "");
    if (options) state.readScope(options);
    if (typeof state.name !== "string") throw new TypeError("Cookie name is required");
    this.#remove(usv(state.name));
    [state.expires, state.secure] = [1, /^__(secure|host)-/i.test(state.name)];
    this.#changed.push(state.check());
  }
  entries() {
    return new CookieMapIterator(this.#walk(), entry => [entry.name, entry.value]);
  }
  keys() {
    return new CookieMapIterator(this.#walk(), entry => entry.name);
  }
  values() {
    return new CookieMapIterator(this.#walk(), entry => entry.value);
  }
  forEach(callback, receiver = undefined) {
    const step = this.#walk();
    if (typeof callback !== "function")
      throw codedTypeError("ERR_INVALID_ARG_TYPE", "Cannot call callback on a non-function");
    for (let entry; (entry = step());) Reflect.apply(callback, receiver, [entry.value, entry.name, this]);
  }
  toJSON() {
    const [step, first] = [this.#walk(), {}];
    for (let entry, count = 0; (entry = step());)
      if (!Object.hasOwn(first, entry.name)) $prelude.addMember(first, entry.name, entry.value, ++count);
    return first;
  }
  get size() {
    return this.#changed.filter(state => state.value).length + this.#original.length;
  }
}
hide(CookieMap.prototype, Symbol.iterator, CookieMap.prototype.entries);
for (const { prototype, name } of [Cookie, CookieMap, CookieMapIterator]) {
  for (const key of Object.getOwnPropertyNames(prototype))
    if (key !== "constructor")
      Object.defineProperty(prototype, key, { enumerable: true, configurable: key !== "size" });
  tag(prototype, name.replace("Iterator", " Iterator"));
}
for (const { prototype } of [Cookie, CookieMap]) $printsAsJSON(prototype);
for (const key of ["parse", "from"]) Object.defineProperty(Cookie, key, { enumerable: true, configurable: false });

$provide("Bun.Cookie", $standsFor(Cookie, "Bun.Cookie"));
$provide("Bun.CookieMap", $standsFor(CookieMap, "Bun.CookieMap"));

module.exports = { CookieMap, changesOf, copyOf };
