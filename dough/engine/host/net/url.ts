"use dough";
import { EMPTY, swap, utf8Length, validUtf8 } from "dough";
import { symComparesAs } from "../../../bun/equal/deep-equals.ts";
import { symLength } from "../../../bun/test/matchers-collections.ts";
import { formOf, parseForm } from "../../../bun/url/form.ts";
import { domainToAscii, domainToUnicode, room } from "../../../bun/url/idna.ts";
import { isPlainAscii, reading, unescape } from "../../../bun/url/sets.ts";
import { changedUrl, parseUrl, Part, Scheme, Url, urlOfPath } from "../../../bun/url/url.ts";
import * as E from "../../index.ts";
import { Args, Gives, JSObject, Loose, P, Peek, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Attribute, throwCoded } from "../../web/dom-exception.ts";
import { builtin } from "../builtins.ts";
import { webPrototypes } from "../inspect.ts";
import { isListFull, mostInList, outOfMemory } from "../limits.ts";
import { Json, symPrintAs } from "../printable.ts";
import { errorWithCode, expose, strings, text } from "../system.ts";
import { iteratorMethodOf, listsOfTexts, misused, need, usv, wrongThis } from "../web/interface.ts";
import { eachGlobal, former } from "../renewal.ts";

let urlShape = E.NO_SHAPE;
let paramsShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(urlShape, (urlShape = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(paramsShape, (paramsShape = it)), () => E.NO_SHAPE);

function expectRoom(s: string): void {
  if (s.length <= 65536) return;
  if (E.byteCount(s.length * 12) > E.MAX_STRING_LENGTH) E.throwRange("Out of memory");
  room.units = mostInList(2);
}

export function parsed(given: string, base: Url | null): Url | null {
  expectRoom(given);
  return parseUrl(given, base);
}

let lastBase: string | null = null;
let lastParsed: Url | null = null;

function parsedBase(base: string): Url | null {
  const url = parsed(base, null);
  if (base.length <= 4096) (lastBase = base), (lastParsed = url);
  return url;
}

function changed(from: Url, part: Part, given: string): Url {
  expectRoom(given);
  return changedUrl(from, part, given) ?? from;
}

export class UrlObject extends Loose {
  private params: ParamsObject | null = null;
  /** The parameters have changed since. */
  isBehind = false;

  constructor(
    private known: Url,
    shape: E.Shape = urlShape,
  ) {
    super(shape);
  }

  get url(): Url {
    const params = this.params;
    if (!this.isBehind || params === null) return this.known;
    this.known = changed(this.known, Part.Query, params.pairs.length === 0 ? "" : "?" + params.text());
    this.isBehind = false;
    return this.known;
  }

  atHand(what: Peek): JS | Empty {
    const url = this.known;
    if (this.isBehind) return EMPTY;
    if (what === Peek.Href) return url.href;
    if (what === Peek.Pathname) return url.pathname;
    if (what === Peek.SearchParams) return this.params ?? EMPTY;
    if (what === Peek.Search) return url.search;
    if (what === Peek.Hostname) return url.hostname;
    if (what === Peek.Host) return url.host;
    if (what === Peek.Protocol) return url.protocol;
    return what === Peek.Port ? url.port : what === Peek.Hash ? url.hash : EMPTY;
  }

  private pairs(): string[] {
    return pairsOfForm(this.known.search, this.known.queryEnd > this.known.pathEnd + 1 ? 1 : 0);
  }

  get searchParams(): ParamsObject {
    return (this.params ??= new ParamsObject(this.pairs(), this, paramsShape));
  }

  /** Its query stays. */
  change(part: Part, given: string): void {
    this.known = changed(this.url, part, given);
  }

  replace(url: Url): void {
    this.known = url;
    this.isBehind = false;
    const params = this.params;
    if (params === null) return;
    params.pairs = [];
    params.pairs = this.pairs();
  }
}

export class ParamsObject extends Loose {
  constructor(
    /** Names and values take turns. */
    public pairs: string[],
    private readonly owner: UrlObject | null,
    shape: E.Shape,
  ) {
    super(shape);
  }

  text(): string {
    return formOf(this.pairs, E.MAX_STRING_LENGTH) ?? E.throwRange("Out of memory");
  }

  update(): void {
    if (this.owner !== null) this.owner.isBehind = true;
  }

  add(name: string, value: string): void {
    if (isListFull(this.pairs.length >> 1, 16)) throw outOfMemory();
    this.pairs.push(name, value);
  }

  find(name: string, from: int): int {
    for (let i = from; i < this.pairs.length; i += 2) if (this.pairs[i] === name) return i;
    return -1;
  }

  contains(name: string, value: string | null): boolean {
    for (let i = this.find(name, 0); i >= 0; i = this.find(name, i + 2)) if (value === null || this.pairs[i + 1] === value) return true;
    return false;
  }

  all(name: string): string[] {
    const all: string[] = [];
    for (let i = this.find(name, 0); i >= 0; i = this.find(name, i + 2)) all.push(this.pairs[i + 1]);
    return all;
  }

  drop(name: string, value: string | null, from: int): void {
    const pairs = this.pairs;
    let kept = from;
    for (let i = from; i + 1 < pairs.length; i += 2) {
      if (pairs[i] === name && (value === null || pairs[i + 1] === value)) continue;
      swap(pairs, kept++, i);
      swap(pairs, kept++, i + 1);
    }
    pairs.length = Math.min(kept, pairs.length);
  }

  assign(name: string, value: string): void {
    const at = this.find(name, 0);
    if (at < 0) return this.add(name, value);
    this.pairs[at + 1] = value;
    this.drop(name, null, at + 2);
  }

  private sortFew(): void {
    const all = this.pairs;
    for (let i = 2; i < all.length; i += 2) {
      for (let k = i; k > 0 && all[k - 2] > all[k]; k -= 2) [all[k - 2], all[k - 1], all[k], all[k + 1]] = [all[k], all[k + 1], all[k - 2], all[k - 1]];
    }
  }

  sort(): void {
    if (this.pairs.length <= 32) return this.sortFew();
    const order: int[] = [];
    for (let i = 0; i < this.pairs.length; i += 2) order.push(i);
    order.sort((a, b) => (this.pairs[a] < this.pairs[b] ? -1 : this.pairs[a] > this.pairs[b] ? 1 : a - b));
    this.pairs = order.flatMap(i => [this.pairs[i], this.pairs[i + 1]]);
  }

  toJSON(): JSObject {
    const o = E.newObject();
    for (let i = 0; i < this.pairs.length; i += 2) {
      const key = E.keyOfString(this.pairs[i]);
      const before = o.getOwn(key).value;
      if (before instanceof E.JSArray) before.push(this.pairs[i + 1]);
      else o.create(key, before === EMPTY ? this.pairs[i + 1] : E.arrayOf([before, this.pairs[i + 1]]));
    }
    o.append(E.symToStringTag, "URLSearchParams", P.Configurable);
    return o;
  }
}

class ParamsIterator extends E.KeyedIterator {
  private at = 0;

  constructor(
    private readonly of: ParamsObject,
    gives: Gives,
  ) {
    super(E.Steps.Params, gives);
  }

  iteratesPlainly(): boolean {
    return false;
  }

  stepEntry(): E.Pair {
    const at = this.at;
    if (at + 1 >= this.of.pairs.length) return new E.Pair(EMPTY, undefined);
    this.at = at + 2;
    return new E.Pair(this.of.pairs[at], this.of.pairs[at + 1]);
  }

  step(): JS | Empty {
    const entry = this.stepEntry();
    if (entry.first === EMPTY || this.gives === Gives.Keys) return entry.first;
    return this.gives === Gives.Values ? entry.second : E.newArray([entry.first, entry.second]);
  }
}

function invalid(input: string, base: string | null): never {
  const e = errorWithCode(realm.typeErrorProto, "ERR_INVALID_URL", "Invalid URL");
  e.append("input", input, P.All);
  if (base !== null) e.append("base", base, P.All);
  throw e;
}

function parsedBoth(input: string, base: string | null, throws: boolean): Url | null {
  if (base === null) return parsed(input, null) ?? (throws ? invalid(input, null) : null);
  const from = base === lastBase ? lastParsed : parsedBase(base);
  return (from === null ? null : parsed(input, from)) ?? (throws ? invalid(input, base) : null);
}

const inputIn = (args: Args): string => (need(1, args), usv(args.at(0)));
const baseIn = (args: Args): string | null => (args.at(1) === undefined ? null : usv(args.at(1)));

function originOf(url: Url): string {
  if (url.protocol === "ftps:") return url.host === "" ? "ftps:" : "ftps://" + url.host;
  if (url.protocol !== "blob:") return url.origin ?? "null";
  const inner = parsed(url.pathname, null);
  if (inner === null || inner.protocol === "blob:") return "null";
  return inner.scheme === Scheme.File ? "file://" + inner.host : originOf(inner);
}

/** `parseURLEncodedForm` */
export function pairsOfForm(text: string, start: usize): string[] {
  const most = mostInList(2);
  for (const part of text.length * 3 > most ? text.slice(start).split("&") : []) {
    const at = part.indexOf("=");
    const isTooMuch = (s: string): boolean => utf8Length(s) > most && (s.includes("%") || !isPlainAscii(s));
    if (at < 0 ? isTooMuch(part) : isTooMuch(part.slice(0, at)) || isTooMuch(part.slice(at + 1))) throw outOfMemory();
  }
  const pairs = parseForm(text, start);
  if (isListFull((pairs.length >> 1) - 1, 16)) throw outOfMemory();
  return pairs;
}

function pairsIn(init: JSObject, shape: E.Shape): ParamsObject {
  const made = new ParamsObject([], null, shape);
  const iterate = iteratorMethodOf(init);
  if (iterate === undefined) {
    for (const key of init.ownKeys()) {
      if (!E.isEnumerable(init, key)) continue;
      const name = usv(E.toStr(E.keyToValue(key))), value = usv(init.getProp(key));
      if (name.includes("\ufffd")) made.assign(name, value);
      else made.add(name, value);
    }
    return made;
  }
  for (const pair of listsOfTexts(init, iterate, usv)) {
    if (pair.length !== 2) E.throwType("Type error");
    made.add(pair[0], pair[1]);
  }
  return made;
}

function params(self: JS, name: string, args: Args, least: u8): ParamsObject {
  "use inline";
  if (!(self instanceof ParamsObject)) wrongThis("URLSearchParams", name);
  need(least, args);
  return self;
}

function optional(v: JS): string | null {
  return v === undefined ? null : usv(v);
}

function defineParams(): JSObject {
  const proto = E.newProto(realm.objectProto);
  const c: JSObject = E.constructor("URLSearchParams", 0, proto, (self, args, newTarget) => {
    if (newTarget === undefined) throwCoded("ERR_ILLEGAL_CONSTRUCTOR", "Use `new URLSearchParams(...)` instead of `URLSearchParams(...)`");
    const shape = E.shapeFor(newTarget, () => paramsShape);
    const init = args.at(0);
    if (init instanceof JSObject) return pairsIn(init, shape);
    const query = init === undefined ? "" : usv(init);
    expectRoom(query);
    return new ParamsObject(pairsOfForm(query, query.startsWith("?") ? 1 : 0), null, shape);
  });
  const change = (name: Atom, arity: u8, body: Own<(p: ParamsObject, args: Args) => void>): void =>
    expose(proto, name, arity, (self, args) => {
      const p = params(self, name, args, arity);
      body(p, args);
      return void p.update();
    });
  change("append", 2, (p, args) => {
    const name = usv(args.at(0));
    const value = usv(args.at(1));
    p.add(name, value);
  });
  change("delete", 1, (p, args) => p.drop(usv(args.at(0)), optional(args.at(1)), 0));
  expose(proto, "get", 1, (self, args) => {
    const p = params(self, "get", args, 1);
    const at = p.find(usv(args.at(0)), 0);
    return at < 0 ? null : p.pairs[at + 1];
  });
  expose(proto, "getAll", 1, (self, args) => strings(params(self, "getAll", args, 1).all(usv(args.at(0)))));
  expose(proto, "has", 1, (self, args) => params(self, "has", args, 1).contains(usv(args.at(0)), optional(args.at(1))));
  change("set", 2, (p, args) => p.assign(usv(args.at(0)), usv(args.at(1))));
  change("sort", 0, p => p.sort());
  expose(proto, "entries", 0, (self, args) => new ParamsIterator(params(self, "entries", args, 0), Gives.Entries));
  expose(proto, "keys", 0, (self, args) => new ParamsIterator(params(self, "keys", args, 0), Gives.Keys));
  expose(proto, "values", 0, (self, args) => new ParamsIterator(params(self, "values", args, 0), Gives.Values));
  expose(proto, "forEach", 1, (self, args) => {
    const p = params(self, "forEach", args, 0);
    if (!E.isCallable(args.at(0))) throwCoded("ERR_INVALID_ARG_TYPE", "Cannot call callback on a non-function");
    for (let i = 0; i + 1 < p.pairs.length; i += 2) E.call3(args.at(0), args.at(1), p.pairs[i + 1], p.pairs[i], p);
    return undefined;
  });
  expose(proto, "toString", 0, (self, args) => params(self, "toString", args, 0).text());
  expose(proto, "toJSON", 0, (self, args) => params(self, "toJSON", args, 0).toJSON());
  const counts = (name: string): Attribute =>
    new Attribute(E.newNative("get " + name, 0, self => (self instanceof ParamsObject ? self.pairs.length >> 1 : E.throwType("Type error"))), undefined);
  proto.append("length", counts("length"), P.Accessor);
  const size = counts("size");
  proto.append("size", size, P.Enumerable | P.Configurable | P.Accessor);
  proto.append(E.symIterator, proto.getProp("entries"), P.Hidden);
  E.tag(proto, "URLSearchParams");
  E.method(proto, symPrintAs, 0, self => (self instanceof ParamsObject ? Json.AsItIs : undefined));
  E.method(proto, symComparesAs, 1, (self, args) => {
    const other = args.at(0);
    return other instanceof ParamsObject ? self instanceof ParamsObject && self.text() === other.text() : undefined;
  });
  proto.append(symLength, size.getter, P.Hidden);
  webPrototypes.add(proto);
  paramsShape = E.rootShape(proto);
  const iterators = E.newProto(realm.iteratorProto);
  expose(iterators, "next", 0, self => {
    if (!(self instanceof ParamsIterator)) throwCoded("ERR_INVALID_THIS", "Cannot call next() on a non-Iterator object");
    const v = self.step();
    return v === EMPTY ? E.resultObject(undefined, true) : E.resultObject(v, false);
  });
  E.tag(iterators, "URLSearchParams Iterator");
  E.noteNextMethod(E.Steps.Params, iterators);
  return c;
}

function urlIn(self: JS, name: string): Url {
  "use inline";
  return self instanceof UrlObject ? self.url : misused("URL", name, "getter");
}

const PEEKED = new Map<string, Peek>([
  ["href", Peek.Href],
  ["protocol", Peek.Protocol],
  ["host", Peek.Host],
  ["hostname", Peek.Hostname],
  ["port", Peek.Port],
  ["pathname", Peek.Pathname],
  ["hash", Peek.Hash],
  ["search", Peek.Search],
  ["searchParams", Peek.SearchParams],
]);

function defineUrl(): JSObject {
  const proto = E.newProto(realm.objectProto);
  const c: JSObject = E.constructor("URL", 1, proto, (self, args, newTarget) => {
    if (newTarget === undefined) throwCoded("ERR_ILLEGAL_CONSTRUCTOR", "Use `new URL(...)` instead of `URL(...)`");
    const [input, base] = [inputIn(args), baseIn(args)];
    const shape = E.shapeFor(newTarget, () => urlShape);
    return new UrlObject(parsedBoth(input, base, true) ?? new Url(), shape);
  });
  expose(c, "parse", 1, (self, args) => {
    const url = parsedBoth(inputIn(args), baseIn(args), false);
    return url === null ? null : new UrlObject(url);
  });
  expose(c, "canParse", 1, (self, args) => parsedBoth(inputIn(args), baseIn(args), false) !== null);
  const field = (name: Atom, get: Own<E.Native>, set: Own<((of: UrlObject, given: string) => void) | null>): void => {
    const checked = (self: JS): UrlObject => (self instanceof UrlObject ? self : misused("URL", name, "setter"));
    const setter = set === null ? undefined : E.newNative("set " + name, 1, (self, args) => void set(checked(self), usv(args.at(0))));
    const getter = E.newNative("get " + name, 0, get);
    getter.peeks = PEEKED.get(name) ?? Peek.Nothing;
    proto.append(name, new Attribute(getter, setter), P.Enumerable | P.Configurable | P.Accessor);
  };
  const part = (name: Atom, which: Part, get: Own<E.Native>): void =>
    field(name, get, (of, given) => of.change(which, given));
  field("href", self => urlIn(self, "href").href, (of, given) => of.replace(parsed(given, null) ?? invalid(given, null)));
  field("origin", self => originOf(urlIn(self, "origin")), null);
  part("protocol", Part.Scheme, self => urlIn(self, "protocol").protocol);
  part("username", Part.User, self => urlIn(self, "username").username);
  part("password", Part.Password, self => urlIn(self, "password").password);
  part("host", Part.Host, self => urlIn(self, "host").host);
  part("hostname", Part.Hostname, self => urlIn(self, "hostname").hostname);
  part("port", Part.Port, self => urlIn(self, "port").port);
  part("pathname", Part.Path, self => urlIn(self, "pathname").pathname);
  part("hash", Part.Hash, self => urlIn(self, "hash").hash);
  field("search", self => urlIn(self, "search").search, (of, given) => of.replace(changed(of.url, Part.Query, given)));
  field("searchParams", self => (self instanceof UrlObject ? self.searchParams : misused("URL", "searchParams", "getter")), null);
  expose(proto, "toJSON", 0, self => (self instanceof UrlObject ? self.url.href : wrongThis("URL", "toJSON")));
  expose(proto, "toString", 0, self => (self instanceof UrlObject ? self.url.href : wrongThis("URL", "toString")));
  E.tag(proto, "URL");
  E.method(proto, symComparesAs, 1, (self, args) => {
    const other = args.at(0);
    return other instanceof UrlObject ? self instanceof UrlObject && self.url.href === other.url.href : undefined;
  });
  webPrototypes.add(proto);
  urlShape = E.rootShape(proto);
  return c;
}

/** Undefined if there is something to complain about */
function pathOf(v: JS): JS {
  const url = v instanceof UrlObject ? v.url : typeof v === "string" ? parsed(v, null) : null;
  if (url === null || url.scheme !== Scheme.File || url.hostEnd > url.hostStart) return undefined;
  const path = url.pathname;
  if (!path.includes("%")) return path;
  if (path.includes("%2f") || path.includes("%2F")) return undefined;
  const out = new Uint8Array(path.length);
  return validUtf8(out.subarray(0, reading(path, true, bytes => unescape(bytes, out, false)))) ?? undefined;
}

/** 1: it has a host. 2: a slash is escaped. 3: it is not about a file. */
export function pathOfFileUrl(v: UrlObject): string | int {
  const url = v.url;
  if (url.scheme !== Scheme.File || url.hostEnd > url.hostStart) return url.scheme !== Scheme.File ? 3 : 1;
  const path = url.pathname;
  if (path.includes("%2f") || path.includes("%2F")) return 2;
  const out = new Uint8Array(path.length);
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(out.subarray(0, reading(path, true, bytes => unescape(bytes, out, false))));
}

let made: JSObject | null = null;
eachGlobal<JSObject | null>(it => former(made, (made = it)), () => null);

export function newUrl(href: string): JSObject {
  builtin("internal/whatwg-url");
  return new UrlObject(parsed(href, null) ?? invalid(href, null));
}

/** Empty if what the text begins with is not one */
function hostnameIn(text: string): string {
  expectRoom(text);
  let end = 0, hasMore = false;
  for (; end < text.length && !"/?#\\".includes(text[end]); end++) hasMore ||= text[end] === ":" || text[end] === "@";
  const host = text.slice(0, end);
  if (end === 0 || (host.startsWith("[") ? !host.endsWith("]") : hasMore)) return "";
  return parsed("ws://" + host + "/", null)?.hostname ?? "";
}

export function urls(): JSObject {
  if (made !== null) return made;
  const all = new Loose(E.rootShape(null));
  made = all;
  all.append("URL", defineUrl(), P.All);
  all.append("URLSearchParams", defineParams(), P.All);
  expose(all, "idnaToASCII", 1, (self, args) => domainToAscii(E.toStr(args.at(0))) ?? "");
  expose(all, "idnaToUnicode", 1, (self, args) => {
    const name = domainToUnicode(E.toStr(args.at(0)));
    if (name.length > mostInList(2)) throw outOfMemory();
    return name;
  });
  expose(all, "hostnameIn", 1, (self, args) => hostnameIn(usv(args.at(0))));
  expose(all, "pathOf", 1, (self, args) => pathOf(args.at(0)));
  expose(all, "ofPath", 1, (self, args) => {
    const path = text(args.at(0), "path");
    expectRoom(path);
    return new UrlObject(urlOfPath(path) ?? invalid(path, null));
  });
  if (E.imaging.isOn) E.permitAllIn(all, 3, ["createObjectURL", "revokeObjectURL", "ofPath"]);
  return all;
}
