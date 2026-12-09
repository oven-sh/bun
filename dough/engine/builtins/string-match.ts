"use dough";
import { fixed, flat, hashIfKnown, ifNarrow, ifNarrowOnce, isSameWord, makeRoom, Narrow, TextBuilder, weakPairs } from "dough";
import * as E from "../index.ts";
import { Args, JSArray, JSObject, JSSymbol, method, realm, RegExpObject, toStr } from "../index.ts";
import type { JS } from "../index.ts";
import { aimAt, partsBetweenPlaces, withPlacesReplaced } from "./places.ts";
import { isPristine } from "./regexp-exec.ts";
import * as RegExpMethods from "./regexp-symbols.ts";

function methodOf(self: JS, pattern: JS, key: JSSymbol): JSObject | undefined {
  E.requireCoercible(self, "String.prototype." + key.description!.slice(7));
  if (!(pattern instanceof JSObject)) return undefined;
  if (key === E.symReplace) return E.methodOr("@@replace method is not callable", pattern, key);
  return key === E.symSplit ? E.methodOr("@@split method is not callable", pattern, key) : E.getMethod(pattern, key);
}

function requireGlobal(name: string, self: JS, pattern: JS): void {
  if (self == null) E.throwType("String.prototype." + name + " requires |this| not to be null nor undefined");
  if (!E.isRegExp(pattern)) return;
  const flags = E.getV(pattern, "flags");
  if (flags == null || !toStr(flags).includes("g"))
    E.throwType("String.prototype." + name + " argument must not be a non-global regular expression");
}

function byRegExp(self: JS, pattern: JS, key: JSSymbol, flags: string): JS {
  "use noinline";
  const custom = methodOf(self, pattern, key);
  if (custom !== undefined) return E.call1(custom, pattern, self);
  const s = toStr(self);
  const made = E.construct(realm.intrinsic("RegExp"), [pattern === undefined ? "" : toStr(pattern), flags]);
  return E.call1(made.getProp(key), made, s);
}

function replaceSlowly(self: JS, pattern: JS, by: JS, all: boolean): JS {
  "use noinline";
  const custom = methodOf(self, pattern, E.symReplace);
  if (custom !== undefined) return E.call2(custom, pattern, self, by);
  const s = toStr(self);
  const what = toStr(pattern);
  const template = E.isCallable(by) ? null : toStr(by);
  const isLiteral = template !== null && !template.includes("$");
  const replacement = (at: int): string => {
    if (template === null) return toStr(E.call3(by, undefined, what, at, s));
    return isLiteral ? template : E.getSubstitution(what, s, at, [], undefined, template);
  };
  let at = s.indexOf(what);
  if (at < 0) return s;
  if (!all) return E.concat(E.concat(s.slice(0, at), replacement(at)), s.slice(at + what.length));
  const out = new TextBuilder();
  const step = Math.max(what.length, 1);
  let done = 0;
  for (; at >= 0; at = at + step > s.length ? -1 : s.indexOf(what, at + step)) {
    out.addPart(s, done, at);
    out.add(replacement(at));
    done = at + what.length;
  }
  out.addPart(s, done, s.length);
  return out.finish();
}

function splitSlowly(self: JS, separator: JS, limit: JS): JS {
  "use noinline";
  const custom = methodOf(self, separator, E.symSplit);
  if (custom !== undefined) return E.call2(custom, separator, self, limit);
  const s = toStr(self);
  const most = limit === undefined ? 4294967295 : E.toUint32(limit);
  const what = toStr(separator);
  if (most === 0) return E.newArray([]);
  return separator === undefined ? E.newArray([s]) : partsOf(s, what, most);
}

function partsBetween(units: Narrow, begin: int, end: int, separator: u8): JSArray {
  "use inline";
  const parts: (JS | Empty)[] = [];
  makeRoom(parts, Math.min(((end - begin) >> 1) + 1, 8));
  let from = begin;
  for (let i = begin; i < end; i++) {
    if (units.unit(i) !== separator) continue;
    parts.push(units.text(from, i));
    from = i + 1;
  }
  parts.push(units.text(from, end));
  return E.newArray(parts);
}

class Split implements Value {
  constructor(
    readonly text: string,
    readonly separator: string,
    /** Null the first time. */
    readonly parts: JSArray | null,
  ) {}
}

/** A string that has a hash is a literal or a key, and may come again. */
const splits = fixed<Split>(64, new Split("", "", null));
E.asCache(() => void splits.fill(new Split("", "", null)));

function splitAgain(s: string, what: string): JSArray {
  const at = (hashIfKnown(s) ^ what.length) & 63;
  const isSame = isSameWord(splits[at].text, s) && splits[at].separator === what;
  const known = isSame ? splits[at].parts : null;
  if (known !== null) return E.arrayLike(known.elems);
  const parts = partsOf(s, what, 4294967295);
  splits[at] = new Split(s, what, isSame ? E.newArray(parts.elems.slice()) : null);
  return parts;
}

/** The last long text with what it was split by, and once more with the parts if that has happened twice. */
const lastLong = weakPairs(4);

function splitLong(s: string, what: string): JSArray {
  const isSame = isSameWord(lastLong[0], s) && lastLong[1] === what;
  const known = lastLong[3];
  if (isSame && known instanceof JSArray) return E.newArray(known.elems.slice());
  const parts = partsOf(s, what, 4294967295);
  lastLong[0] = lastLong[2] = s;
  lastLong[1] = what;
  lastLong[3] = isSame ? E.newArray(parts.elems.slice()) : null;
  return parts;
}

function splitText(s: string, what: string): JSArray {
  "use noinline";
  "use repeatable";
  if (s.length > 256) return splitLong(s, what);
  return hashIfKnown(s) !== 0 ? splitAgain(s, what) : partsOf(s, what, 4294967295);
}

function partsOf(s: string, what: string, most: u32): JSArray {
  if (s.length <= 64 && most > 64 && what.length === 1 && what.charCodeAt(0) < 256) {
    const quick = ifNarrow<JSArray | null>(s, (units, begin) => partsBetween(units, begin, begin + s.length, what.charCodeAt(0) & 255), () => null);
    if (quick !== null) return quick;
  }
  if (s.length > 64 && most > s.length && aimAt(what)) {
    const quick = ifNarrowOnce<JSArray | null>(s, (units, begin) => partsBetweenPlaces(units, begin, (begin + s.length) >>> 0), () => null);
    if (quick !== null) return quick;
  }
  const parts: (JS | Empty)[] = [];
  if (what === "") {
    E.checkRoom(Math.min(s.length, most));
    makeRoom(parts, Math.min(s.length, most));
    const all = flat(s);
    for (let i = 0; i < all.length && i < most; i++) parts.push(all[i]);
    return E.newArray(parts);
  }
  let from = 0;
  for (let at = s.indexOf(what); at >= 0; at = s.indexOf(what, from)) {
    parts.push(s.slice(from, at));
    if (parts.length === most) return E.newArray(parts);
    E.checkRoom(parts.length + 1);
    from = at + what.length;
  }
  parts.push(s.slice(from));
  return E.newArray(parts);
}

function match(self: JS, args: Args): JS {
  const re = args.at(0);
  if (typeof self === "string" && re instanceof RegExpObject && isPristine(re)) return RegExpMethods.matchPlainly(re, self);
  E.noteUnusual();
  return byRegExp(self, re, E.symMatch, "");
}

function matchAllSlowly(self: JS, pattern: JS): JS {
  "use noinline";
  requireGlobal("matchAll", self, pattern);
  return byRegExp(self, pattern, E.symMatchAll, "g");
}

function matchAll(self: JS, args: Args): JS {
  const re = args.at(0);
  if (typeof self === "string" && re instanceof RegExpObject && isPristine(re) && re.pattern.has(E.Flag.Global) && realm.regexpSpecies.areIntact()) {
    return RegExpMethods.matchAllPlainly(re, self);
  }
  E.noteUnusual();
  return matchAllSlowly(self, re);
}

function replaceText(s: string, what: string, by: string): string {
  "use noinline";
  const at = s.indexOf(what);
  if (at < 0) return s;
  if (s.length + by.length > 256) return E.concat(E.concat(s.slice(0, at), E.getSubstitution(what, s, at, [], undefined, by)), s.slice(at + what.length));
  const out = new TextBuilder();
  const isPlain = by.length < 2 || !by.includes("$");
  if (isPlain && ifNarrow<boolean>(s, () => true, () => false)) out.expect(s.length - what.length + by.length);
  out.addPart(s, 0, at);
  if (isPlain) out.add(by);
  else E.addSubstitution(out, what, s, at, [], undefined, by);
  out.addPart(s, at + what.length, s.length);
  return out.finish();
}

function replace(self: JS, args: Args): JS {
  "use open";
  const re = args.at(0);
  const by = args.at(1);
  if (typeof self === "string" && re instanceof RegExpObject && isPristine(re)) {
    if (typeof by === "string") return RegExpMethods.replacePlainly(re, self, by);
    if (by instanceof E.Closure) return RegExpMethods.replacePlainly(re, self, by);
  } else if (typeof self === "string" && typeof re === "string" && typeof by === "string") {
    return replaceText(self, re, by);
  }
  E.noteUnusual();
  if (typeof self === "string" && re instanceof RegExpObject && isPristine(re) && E.isCallable(by)) return RegExpMethods.replacePlainly(re, self, by);
  return replaceSlowly(self, re, by, false);
}

function replaceAllSlowly(self: JS, pattern: JS, by: JS): JS {
  "use noinline";
  requireGlobal("replaceAll", self, pattern);
  return replaceSlowly(self, pattern, by, true);
}

function replaceAllTexts(s: string, what: string, by: string): JS {
  "use noinline";
  if (!s.includes(what)) return s;
  if (by.includes("$") || !aimAt(what)) return replaceSlowly(s, what, by, true);
  return ifNarrowOnce<JS>(s, (units, begin) => withPlacesReplaced(units, begin, (begin + s.length) >>> 0, by), () => replaceSlowly(s, what, by, true));
}

function replaceAll(self: JS, args: Args): JS {
  const re = args.at(0);
  const by = args.at(1);
  if (typeof self === "string" && typeof re === "string" && typeof by === "string") return replaceAllTexts(self, re, by);
  return self != null && re instanceof RegExpObject && isPristine(re) && re.pattern.has(E.Flag.Global)
    ? replace(self, args)
    : replaceAllSlowly(self, re, args.at(1));
}

function search(self: JS, args: Args): JS {
  const re = args.at(0);
  if (typeof self === "string" && re instanceof RegExpObject && isPristine(re)) return RegExpMethods.searchPlainly(re.pattern, self);
  E.noteUnusual();
  return byRegExp(self, re, E.symSearch, "");
}

function split(self: JS, args: Args): JS {
  const re = args.at(0);
  if (typeof self === "string" && args.at(1) === undefined) {
    if (typeof re === "string") return splitText(self, re);
    if (re instanceof RegExpObject && isPristine(re) && realm.regexpSpecies.areIntact()) return RegExpMethods.splitPlainly(re.pattern, self, 4294967295);
  }
  E.noteUnusual();
  return splitSlowly(self, re, args.at(1));
}

/** The methods that take a string or a regular expression. */
export function installMatching(proto: JSObject): void {
  method(proto, "match", 1, match);
  method(proto, "matchAll", 1, matchAll);
  method(proto, "replace", 2, replace);
  method(proto, "replaceAll", 2, replaceAll);
  method(proto, "search", 1, search);
  method(proto, "split", 2, split);
}
