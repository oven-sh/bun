"use dough";
import { isInt32, isSpecialized, Narrow, offsetOf, TextBuilder, unitsOf } from "dough";
import * as E from "../index.ts";
import { accessor, At, Flag, JSObject, method, P, realm, RegExpObject, registers, toStr } from "../index.ts";
import type { JS, Units } from "../index.ts";
import { builtinExec, builtinTest, isPristine, regExpExec, setLastIndex, thisRegExp } from "./regexp-exec.ts";
import { installRegExpSymbols } from "./regexp-symbols.ts";

/** In the order of the bits of `Flag`. */
const FLAG_NAMES: Atom[] = ["hasIndices", "global", "ignoreCase", "multiline", "dotAll", "unicode", "unicodeSets", "sticky"];

function textOrNothing(v: JS): string {
  return v === undefined ? "" : toStr(v);
}

function construct(pattern: JS, flags: JS, newTarget: JSObject | undefined): JS {
  const isRegExp = E.isRegExp(pattern);
  const own = realm.intrinsic("RegExp");
  if (newTarget === undefined && isRegExp && flags === undefined && E.getV(pattern, "constructor") === own) return pattern;
  let source = pattern;
  let flagText = flags;
  if (pattern instanceof RegExpObject) {
    source = pattern.pattern.source;
    if (flags === undefined) flagText = pattern.pattern.flagText;
  } else if (isRegExp) {
    source = E.getV(pattern, "source");
    if (flags === undefined) flagText = E.getV(pattern, "flags");
  }
  const target = newTarget ?? own;
  const isOwn = target === own;
  const shape = isOwn ? realm.regexp.shape : E.shapeFor(target, r => E.rootShape(r.regexpProto)).with("lastIndex", P.Writable);
  const text = textOrNothing(source);
  return new RegExpObject(shape, isOwn ? 1 : 4, E.patternOf(text, textOrNothing(flagText)), isOwn ? realm : null);
}

function patternFor(self: JS, getter: string): E.Pattern {
  return self instanceof RegExpObject ? self.pattern : E.throwType("The RegExp.prototype." + getter + " getter can only be called on a RegExp object");
}

function compile(self: JS, pattern: JS, flags: JS): JS {
  const re = self instanceof RegExpObject ? self : E.throwType("Type error");
  if (re.home !== realm) E.throwType("|this| RegExp object's legacy features are not enabled");
  if (pattern instanceof RegExpObject) {
    if (flags !== undefined) E.throwType("Cannot supply flags when constructing one RegExp from another.");
    re.changeTo(pattern.pattern);
  } else {
    const text = textOrNothing(pattern);
    re.changeTo(E.patternOf(text, textOrNothing(flags)));
  }
  setLastIndex(re, 0);
  return re;
}

function testSlowly(self: JS, text: JS): boolean {
  "use noinline";
  const re = E.objectOr("RegExp.prototype.test requires that |this| be an Object", self);
  const s = toStr(text);
  return re instanceof RegExpObject && isPristine(re) ? builtinTest(re, s) : regExpExec(re, s) !== null;
}

function test(self: JS, args: E.Args): JS {
  const text = args.at(0);
  if (typeof text === "string" && self instanceof RegExpObject && realm.regexpMethods.areIntact() && self.shape === realm.regexp.shape) {
    return !(!isSpecialized() && isInt32(self.slots[0]) && E.cannotMatch(self.pattern, text)) && builtinTest(self, text);
  }
  E.noteUnusual();
  return testSlowly(self, text);
}

function execSlowly(self: JS, text: JS): JS {
  "use noinline";
  return builtinExec(thisRegExp(self), toStr(text));
}

function exec(self: JS, args: E.Args): JS {
  const text = args.at(0);
  if (typeof text === "string" && self instanceof RegExpObject) return builtinExec(self, text);
  E.noteUnusual();
  return execSlowly(self, text);
}

function lineEndEscape(c: u16): string {
  return c === 10 ? "n" : c === 13 ? "r" : c === 0x2028 ? "u2028" : c === 0x2029 ? "u2029" : "";
}

/** `EscapeRegExpPattern` */
export function escapedSource(source: string): string {
  if (source === "") return "(?:)";
  const out = new TextBuilder();
  let done = 0;
  let inClass = false;
  for (let i = 0; i < source.length; i++) {
    const isEscaped = source.charCodeAt(i) === 92 && i + 1 < source.length;
    const c = source.charCodeAt(isEscaped ? ++i : i);
    if (!isEscaped && (c === 91 || c === 93)) inClass = c === 91;
    const escape = c === 47 && !isEscaped && !inClass ? "/" : lineEndEscape(c);
    if (escape === "") continue;
    out.addPart(source, done, i);
    out.add(isEscaped ? escape : "\\" + escape);
    done = i + 1;
  }
  if (done === 0) return source;
  out.addPart(source, done, source.length);
  return out.finish();
}

function flagsOf(self: JS): string {
  const re = E.objectOr("The RegExp.prototype.flags getter can only be called on an object", self);
  let flags = "";
  if (re instanceof RegExpObject && isPristine(re)) {
    for (let i = 0; i < 8; i++) if (re.pattern.has(1 << i)) flags += E.FLAG_LETTERS[i];
  } else {
    for (let i = 0; i < 8; i++) if (E.toBoolean(re.getProp(FLAG_NAMES[i]))) flags += E.FLAG_LETTERS[i];
  }
  return flags;
}

function hexEscape(c: u16): string {
  return c < 256 ? "\\x" + c.toString(16).padStart(2, "0") : "\\u" + c.toString(16).padStart(4, "0");
}

function escape(s: JS): string {
  if (typeof s !== "string") E.throwType("RegExp.escape requires a string");
  const out = new TextBuilder();
  for (let i = 0; i < s.length; i++) {
    const c = s.codePointAt(i)!;
    const isAlphanumeric = (c >= 48 && c <= 57) || ((c | 32) >= 97 && (c | 32) <= 122);
    if (c > 0xffff) i++;
    if (c > 0xffff || (isAlphanumeric && i > 0)) out.addCodePoint(c);
    else if (E.isOneOf(c, "^$\\.*+?()[]{}|/")) out.add("\\" + s[i]);
    else if (c >= 9 && c <= 13) out.add("\\" + "tnvfr"[c - 9]);
    else if (isAlphanumeric || E.isOneOf(c, ",-=<>#&!%:;@~'`\"") || E.SPACES.has(c) || (c & 0xf800) === 0xd800) out.add(hexEscape(c));
    else out.addCode(c);
  }
  return out.finish();
}

function findAgain<S extends Units>(pattern: E.Pattern, s: string, units: S, start: u32): boolean {
  const begin = offsetOf(s), end = begin + s.length;
  if (start === E.THE_FIRST && !pattern.find(units, begin, end, begin)) return false;
  let at = start === E.THE_FIRST ? registers[0] : begin + (start & ~E.TO_THE_LAST);
  while (start >= E.TO_THE_LAST && start !== E.THE_FIRST && pattern.findHere(units, at, end, begin)) {
    const from = pattern.next(units, end, begin);
    if (from > end || !pattern.find(units, from, end, begin)) break;
    at = registers[0];
  }
  realm.regexp.lastStart = (at - begin) >>> 0;
  if (!pattern.findHere(units, at, end, begin)) return false;
  for (let r = 0; r < pattern.groups * 2; r++) if (registers[r] !== E.UNSET) registers[r] -= begin;
  return true;
}

function capture(s: string, group: int): string {
  return registers[group * 2] === E.UNSET ? "" : s.slice(registers[group * 2], registers[group * 2 + 1]);
}

function onlyForRegExp(what: string): never {
  E.throwType("RegExp." + what + " RegExp constructor as |this|");
}

/** `read` is told how many groups the last match has, and finds in `registers` where they are in `s`. */
function legacy(c: JSObject, names: Atom[], read: Own<(s: string, groups: int) => string>): void {
  const who = names.length === 1 ? "$N getters require" : names[0] + " getter require";
  for (const name of names) {
    accessor(
      c,
      name,
      self => {
        if (self !== c) onlyForRegExp(who);
        const { lastPattern, lastSubject, lastStart } = realm.regexp;
        if (lastPattern === null) return "";
        const units = unitsOf(lastSubject);
        const isFound =
          units instanceof Narrow
            ? findAgain(lastPattern, lastSubject, units, lastStart)
            : findAgain(lastPattern, lastSubject, units, lastStart);
        return isFound ? read(lastSubject, lastPattern.groups) : "";
      },
      null,
    );
  }
}

function installLegacy(c: JSObject): void {
  const state = (self: JS, what: string): E.RegExpRealm => (self === c ? realm.regexp : onlyForRegExp(what));
  for (const name of ["input", "$_"]) {
    accessor(
      c,
      E.keyOfString(name),
      self => state(self, "input getter requires").input ?? realm.regexp.lastSubject,
      (self, args) => void (state(self, "input setters require").input = toStr(args.at(0))),
    );
  }
  for (const name of ["multiline", "$*"]) {
    accessor(
      c,
      E.keyOfString(name),
      self => state(self, "multiline getter require").isMultiline,
      (self, args) => void (state(self, "multiline setters require").isMultiline = E.toBoolean(args.at(0))),
    );
  }
  legacy(c, ["lastMatch", "$&"], s => capture(s, 0));
  legacy(c, ["lastParen", "$+"], (s, groups) => (groups > 1 ? capture(s, groups - 1) : ""));
  legacy(c, ["leftContext", "$`"], s => s.slice(0, registers[0]));
  legacy(c, ["rightContext", "$'"], s => s.slice(registers[1]));
  const numbered: Atom[] = ["$1", "$2", "$3", "$4", "$5", "$6", "$7", "$8", "$9"];
  numbered.forEach((name, i) => legacy(c, [name], (s, groups) => (i + 1 < groups ? capture(s, i + 1) : "")));
}

function installAccessors(proto: JSObject): void {
  accessor(proto, "flags", flagsOf, null);
  realm.regexpMethods.add(proto, "flags");
  for (let i = 0; i < 8; i++) {
    const flag: u8 = 1 << i;
    accessor(proto, FLAG_NAMES[i], self => (self === proto ? undefined : patternFor(self, FLAG_NAMES[i]).has(flag)), null);
    realm.regexpMethods.add(proto, FLAG_NAMES[i]);
  }
  accessor(proto, "source", self => (self === proto ? "(?:)" : escapedSource(patternFor(self, "source").source)), null);
}

export function installRegExp(): void {
  const proto = realm.regexpProto;
  const c = E.constructor("RegExp", 2, proto, (self, args, newTarget) => construct(args.at(0), args.at(1), newTarget));
  E.global("RegExp", c);
  E.species(c);
  method(c, "escape", 1, (self, args) => escape(args.at(0)));
  installLegacy(c);
  const ownExec = method(proto, "exec", 1, exec);
  method(proto, "test", 1, test);
  method(proto, "compile", 2, (self, args) => compile(self, args.at(0), args.at(1)));
  method(proto, "toString", 0, self => {
    const re = E.objectOr("Type error", self);
    const source = toStr(re.getProp("source"));
    return E.concat(E.concat("/", source), E.concat("/", toStr(re.getProp("flags"))));
  });
  installAccessors(proto);
  installRegExpSymbols(proto);
  for (const key of ["exec", E.symMatch, E.symMatchAll, E.symReplace, E.symSearch, E.symSplit]) realm.regexpMethods.add(proto, key);
  realm.regexpSpecies.add(proto, "constructor");
  realm.regexpSpecies.add(c, E.symSpecies);
  const state = realm.regexp;
  state.shape = E.rootShape(proto).with("lastIndex", P.Writable);
  state.indicesShape = realm.arrayShape.with("groups", P.All);
  state.matchShape = realm.arrayShape.with("index", P.All).with("input", P.All).with("groups", P.All);
  state.exec = ownExec;
}
