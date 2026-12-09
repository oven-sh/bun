"use strict";
const errors = require("internal/errors");
const { isDate } = require("internal/types");
const isBlank = c => c === 32 || (c >= 9 && c <= 13 && c !== 11);
function part(s, from, to) {
  while (from < to && isBlank(s.charCodeAt(from))) from++;
  while (from < to && isBlank(s.charCodeAt(to - 1))) to--;
  return s.slice(from, to);
}
const isObject = v => Object(v) === v;
const tooFew = () => Object.assign(new TypeError("Not enough arguments"), { code: "ERR_MISSING_ARGS" });
let make, stateOf, partsOf;

function text(v) {
  if (typeof v === "symbol") throw new TypeError("Cannot convert a Symbol value to a string");
  return `${v}`.toWellFormed();
}

function valid(what, pattern, v) {
  if (!pattern.test(v)) throw new TypeError(`Invalid cookie ${what}: contains invalid characters`);
  return v;
}
const validPath = v => valid("path", /^[\x20-\x3a\x3d-\x7e]*$/, v);
const validDomain = v => valid("domain", /^[a-z0-9.-]*$/, v);

/** A day and a month's name come first, or numbers with slashes. */
const timeIn = text =>
  /^\D*(\d+\/\d+\/\d|\d\d?[ -]+[a-z]{3}|\b(jan|feb|ma[ry]|apr|ju[nl]|aug|sep|oct|nov|dec)[a-z]*\W+\d\d?\b)/i.test(text) ? Date.parse(text) : NaN;

function expiresFrom(v) {
  if (v == null) return;
  if (isDate(v)) {
    const time = Date.prototype.getTime.call(v);
    if (time !== time) throw new RangeError("expires must be a valid Date (or Number)");
    return time;
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new RangeError("expires must be a valid Number (or Date)");
    return Math.trunc(Math.min(Math.max(v * 1000, -8.64e15), 8.64e15));
  }
  if (typeof v !== "string") throw errors.ERR_INVALID_ARG_VALUE("expires", v, "Invalid expires value. Must be a Date or a number");
  const time = timeIn(v);
  if (!time) throw new TypeError("Invalid cookie expiration date");
  return time;
}

function sameSiteFrom(v) {
  const s = text(v);
  if (s !== "strict" && s !== "lax" && s !== "none") throw new TypeError("Invalid sameSite value. Must be 'strict', 'lax', or 'none'");
  return s;
}

const usual = (name, value) => ({ name, value, domain: "", path: "/", expires: undefined, maxAge: NaN, secure: false, httpOnly: false, partitioned: false, sameSite: "lax" });

function withOptions(c, options) {
  if (options == null) return c;
  if (!isObject(options)) throw new TypeError("Options must be an object");
  let v;
  if ((v = "domain" in options ? options.domain : undefined) != null) c.domain = text(v);
  if ((v = "path" in options ? options.path : undefined) != null) c.path = text(v);
  if ("expires" in options) c.expires = expiresFrom(options.expires);
  if (typeof (v = "maxAge" in options ? options.maxAge : undefined) === "number") c.maxAge = v;
  c.secure = "secure" in options && !!options.secure;
  c.httpOnly = "httpOnly" in options && !!options.httpOnly;
  c.partitioned = "partitioned" in options && !!options.partitioned;
  if ((v = "sameSite" in options ? options.sameSite : undefined) != null) c.sameSite = sameSiteFrom(v);
  return c;
}

function named(name) {
  if (name === "") throw new TypeError("name is required");
  return name;
}

const ofObject = o => withOptions(usual(named("name" in o ? text(o.name) : ""), "value" in o ? text(o.value) : ""), o);

const isEdge = c => c === " " || c === "\t";

function next(s, c, from) {
  const at = s.indexOf(c, from);
  return at < 0 ? s.length : at;
}

function parse(s) {
  if (isEdge(s[0]) || isEdge(s.at(-1)) || /[\0\n\r\u0100-\uffff]/.test(s)) throw new TypeError("cookie string is not a valid HTTP header value");
  if (s.length < 2) throw new TypeError("Invalid cookie string: empty");
  let end = next(s, ";", 0), equals = next(s, "=", 0);
  if (equals >= end) throw new TypeError("Invalid cookie string: no '=' found");
  const c = usual(part(s, 0, equals), part(s, equals + 1, end));
  if (c.name === "") throw new TypeError("Invalid cookie string: name cannot be empty");
  for (let from = end + 1; from < s.length; from = end + 1) {
    end = next(s, ";", from);
    if (equals < from) equals = next(s, "=", from);
    const name = part(s, from, Math.min(equals, end)).toLowerCase();
    const value = equals < end ? part(s, equals + 1, end) : "";
    if (name === "domain") c.domain = value.toLowerCase() || c.domain;
    else if (name === "path") c.path = value.startsWith("/") ? value : c.path;
    else if (name === "expires") c.expires = Number.isFinite(timeIn(value)) ? timeIn(value) : c.expires;
    else if (name === "max-age") c.maxAge = Math.abs(parseInt(value, 10)) < 2 ** 63 ? parseInt(value, 10) + 0 : c.maxAge;
    else if (name === "secure") c.secure = true;
    else if (name === "partitioned") c.partitioned = true;
    else if (name === "httponly") c.httpOnly = true;
    else if (name === "samesite" && /^(strict|lax|none)$/i.test(value)) c.sameSite = value.toLowerCase();
  }
  return c;
}

function checked(c) {
  valid("name", /^[\x21-\x3a\x3c\x3e-\x7e]+$/, c.name);
  if (c.path !== "/") validPath(c.path);
  if (c.domain !== "") validDomain(c.domain);
  return c;
}

function serialize(c) {
  let s = `${c.name}=${encodeURIComponent(c.value)}`;
  if (c.domain) s += `; Domain=${c.domain}`;
  if (c.path) s += `; Path=${c.path}`;
  if (c.expires !== undefined) s += `; Expires=${new Date(c.expires).toUTCString()}`;
  if (c.maxAge === c.maxAge) s += `; Max-Age=${c.maxAge}`;
  if (c.secure) s += "; Secure";
  if (c.httpOnly) s += "; HttpOnly";
  if (c.partitioned) s += "; Partitioned";
  s += `; SameSite=${c.sameSite[0].toUpperCase()}${c.sameSite.slice(1)}`;
  if (s.length > binding.mostAllocated()) throw new RangeError("Out of memory");
  return s;
}

const MADE = Symbol();

class Cookie {
  #c;
  #date;

  static {
    make = c => new Cookie(MADE, c);
    stateOf = v => (isObject(v) && #c in v ? v.#c : undefined);
  }

  constructor(name, value, options = undefined) {
    if (name === MADE) this.#c = checked(value);
    else if (arguments.length >= 2) this.#c = checked(withOptions(usual(named(text(name)), text(value)), options));
    else if (typeof name === "string") this.#c = checked(parse(name));
    else if (isObject(name)) this.#c = checked(ofObject(name));
    else throw tooFew();
  }

  static parse(s) {
    if (arguments.length < 1) throw tooFew();
    s = text(s);
    return make(s === "" ? usual("", "") : parse(s));
  }

  static from(name, value, options) {
    if (arguments.length < 2) throw tooFew();
    return make(withOptions(usual(named(text(name)), text(value)), isObject(options) ? options : undefined));
  }

  get name() {
    return this.#c.name;
  }

  set name(v) {}

  get value() {
    return this.#c.value;
  }

  set value(v) {
    this.#c.value = text(v);
  }

  get domain() {
    return this.#c.domain || null;
  }

  set domain(v) {
    this.#c.domain = validDomain(text(v));
  }

  get path() {
    return this.#c.path;
  }

  set path(v) {
    this.#c.path = validPath(text(v));
  }

  get expires() {
    const time = this.#c.expires;
    if (time === undefined) return;
    if (!this.#date || Date.prototype.getTime.call(this.#date) !== time) this.#date = new Date(time);
    return this.#date;
  }

  set expires(v) {
    this.#c.expires = expiresFrom(v);
  }

  get maxAge() {
    const { maxAge } = this.#c;
    return maxAge === maxAge ? maxAge : undefined;
  }

  set maxAge(v) {
    const c = this.#c;
    if (v != null && !Number.isFinite((v = +v))) throw new TypeError("The provided value is non-finite");
    c.maxAge = v ?? NaN;
  }

  get secure() {
    return this.#c.secure;
  }

  set secure(v) {
    this.#c.secure = !!v;
  }

  get httpOnly() {
    return this.#c.httpOnly;
  }

  set httpOnly(v) {
    this.#c.httpOnly = !!v;
  }

  get sameSite() {
    return this.#c.sameSite;
  }

  set sameSite(v) {
    this.#c.sameSite = sameSiteFrom(v);
  }

  get partitioned() {
    return this.#c.partitioned;
  }

  set partitioned(v) {
    this.#c.partitioned = !!v;
  }

  isExpired() {
    const { maxAge, expires } = this.#c;
    return maxAge === maxAge ? maxAge <= 0 : binding.wallClock() > expires;
  }

  toString() {
    return serialize(this.#c);
  }

  toJSON() {
    const { name, value, domain, path, expires, maxAge, secure, sameSite, httpOnly, partitioned } = this.#c;
    const o = { __proto__: null, name, value };
    if (domain) o.domain = domain;
    o.path = path;
    if (expires !== undefined) o.expires = new Date(expires);
    if (maxAge === maxAge) o.maxAge = maxAge;
    return Object.assign(o, { secure, sameSite, httpOnly, partitioned });
  }

  serialize() {
    return serialize(this.#c);
  }

  [binding.printAs]() {
    return #c in this ? 0 : undefined;
  }
}

/** Names and values take turns. */
function pairsIn(header) {
  const pairs = [], isEncoded = header.includes("%");
  for (let from = 0, equals = -1, end; from < header.length; from = end + 1) {
    if ((end = header.indexOf(";", from)) < 0) end = header.length;
    if (equals < from && (equals = header.indexOf("=", from)) < 0) break;
    const name = equals < end ? part(header, from, equals) : "";
    if (name) pairs.push(name, isEncoded ? binding.net().looselyDecoded(errors.fitting(part(header, equals + 1, end))) : part(header, equals + 1, end));
  }
  return pairs;
}

function pairsOf(init) {
  if (init == null) return [];
  if (typeof init === "string") return pairsIn(text(init));
  if (!isObject(init)) throw new TypeError("Invalid initializer type");
  if (!Array.isArray(init)) return Object.keys(init).flatMap(name => [name.toWellFormed(), text(init[name])]);
  return Array.from(init, pair => {
    if (!Array.isArray(pair)) throw new TypeError("Expected each element to be an array of two strings");
    if (pair.length !== 2) throw new TypeError("Expected arrays of exactly two strings");
    return [text(pair[0]), text(pair[1])];
  }).flat();
}

/** It sees what is changed while it is under way. */
class CookieMapIterator {
  #rest;

  constructor(rest) {
    this.#rest = rest;
  }

  next() {
    if (Object(this) !== this || !(#rest in this)) throw binding.coded(new TypeError("Cannot call next() on a non-Iterator object"), "ERR_INVALID_THIS");
    return this.#rest.next();
  }
}
delete CookieMapIterator.prototype.constructor;
Object.defineProperties(Object.setPrototypeOf(CookieMapIterator.prototype, Iterator.prototype), {
  next: { __proto__: null, enumerable: true },
  [Symbol.toStringTag]: { __proto__: null, value: "CookieMap Iterator", configurable: true },
});

function* entriesOf({ given, changed }) {
  for (let i = 0; i < changed.length + given.length / 2; i++) {
    if (i >= changed.length) yield [given[2 * (i - changed.length)], given[2 * (i - changed.length) + 1]];
    else if (changed[i].value) yield [changed[i].name, changed[i].value];
  }
}

function forget({ given, changed }, name) {
  for (let i = given.length; (i -= 2) >= 0; ) if (given[i] === name) given.splice(i, 2);
  let kept = 0;
  for (let i = 0; i < changed.length; i++) if (changed[i].name !== name) changed[kept++] = changed[i];
  if (kept < changed.length) changed.length = kept;
}

function change(all, c) {
  forget(all, c.name);
  all.changed.push(c);
}

function find({ given, changed }, name) {
  for (let i = 0; i < changed.length; i++) if (changed[i].name === name) return changed[i].value || null;
  for (let i = 0; i < given.length; i += 2) if (given[i] === name) return given[i + 1];
  return null;
}

class CookieMap {
  #all;

  static {
    partsOf = map => map.#all;
  }

  constructor(init = undefined) {
    this.#all = { given: pairsOf(init), changed: [] };
  }

  get(name) {
    const all = this.#all;
    return arguments.length < 1 ? null : find(all, text(name));
  }

  has(name) {
    const all = this.#all;
    return arguments.length > 0 && find(all, text(name)) !== null;
  }

  set(name, value) {
    const all = this.#all;
    if (arguments.length < 1) return;
    if (!isObject(name) && arguments.length < 2) throw tooFew();
    if (isObject(name)) change(all, stateOf(name) ?? checked(ofObject(name)));
    else change(all, checked(withOptions(usual(text(name), text(value)), arguments[2])));
  }

  delete(name) {
    const all = this.#all;
    if (arguments.length < 1) return;
    const options = isObject(name) ? name : arguments.length < 2 ? { __proto__: null } : arguments[1];
    if (!isObject(options)) throw new TypeError("Options must be an object");
    const given = name !== undefined && name !== options ? name : "name" in options ? options.name : undefined;
    const c = usual("", "");
    let v;
    if ((v = "domain" in options ? options.domain : undefined) != null) c.domain = text(v);
    if ((v = "path" in options ? options.path : undefined) != null) c.path = text(v);
    if (typeof given !== "string") throw new TypeError("Cookie name is required");
    Object.assign(c, { name: text(given), expires: 1, secure: /^__(secure|host)-/i.test(given) });
    forget(all, c.name);
    all.changed.push(checked(c));
  }

  entries() {
    return new CookieMapIterator(entriesOf(this.#all));
  }

  keys() {
    return new CookieMapIterator(entriesOf(this.#all).map(pair => pair[0]));
  }

  values() {
    return new CookieMapIterator(entriesOf(this.#all).map(pair => pair[1]));
  }

  forEach(f) {
    const all = this.#all;
    if (typeof f !== "function") throw binding.coded(new TypeError("Cannot call callback on a non-function"), "ERR_INVALID_ARG_TYPE");
    for (const [name, value] of entriesOf(all)) f.call(arguments[1], value, name, this);
  }

  toJSON() {
    const o = {};
    for (const [name, value] of entriesOf(this.#all)) {
      if (!Object.hasOwn(o, name)) Object.defineProperty(o, name, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
    }
    return o;
  }

  get size() {
    const { given, changed } = this.#all;
    return given.length / 2 + changed.filter(c => c.value).length;
  }

  toSetCookieHeaders() {
    return this.#all.changed.map(serialize);
  }

  [binding.printAs]() {
    return #all in this ? 0 : undefined;
  }
}
Object.defineProperty(CookieMap.prototype, Symbol.iterator, { __proto__: null, value: CookieMap.prototype.entries, writable: true, configurable: true });
for (const c of [Cookie, CookieMap]) {
  for (const name of Object.getOwnPropertyNames(c.prototype).slice(1)) Object.defineProperty(c.prototype, name, { __proto__: null, enumerable: true });
  Object.defineProperty(c.prototype, Symbol.toStringTag, { __proto__: null, value: c.name, configurable: true });
  Object.setPrototypeOf(c, Object.prototype);
  errors.withoutNew(c, "Use `new @(...)` instead of `@(...)`");
  errors.waryOfStrangers(c, name => {
    throw name === "get size" ? new TypeError("Type error") : errors.canOnlyCall(c.name, name.split(" ").at(-1));
  });
}
binding.ignoreWrites(Cookie.prototype, "name");
for (const name of ["parse", "from"]) Object.defineProperty(Cookie, name, { __proto__: null, enumerable: true, configurable: false });
Object.defineProperty(CookieMap, "length", { __proto__: null, value: 1 });
Object.defineProperty(CookieMap.prototype, "size", { __proto__: null, configurable: false });

exports.Cookie = Cookie;
exports.CookieMap = CookieMap;
exports.parse = header => new CookieMap(header);
exports.changes = map => partsOf(map).changed.map(serialize);
exports.clone = function (map) {
  const copy = new CookieMap();
  partsOf(copy).given = partsOf(map).given.slice();
  partsOf(copy).changed = partsOf(map).changed.slice();
  return copy;
};
