"use dough";
import { ifNarrow, isInt32, TextBuilder, textOfPair, textOfUnit } from "dough";
import * as E from "../index.ts";
import { JSObject, method, P, realm, toStr } from "../index.ts";
import type { JS } from "../index.ts";
import { installCasing } from "./string-case.ts";
import { installMatching } from "./string-match.ts";

function thisString(self: JS): string {
  "use open";
  if (typeof self === "string") return self;
  if (!(self instanceof E.StringObject)) E.throwType("Type error");
  return self.value;
}

function coerced(self: JS): string {
  "use noinline";
  return toStr(self ?? E.throwType("Type error"));
}

export function textOf(self: JS): string {
  "use inline";
  return typeof self === "string" ? self : coerced(self);
}

export function namedTextOf(self: JS, name: string): string {
  "use inline";
  return typeof self === "string" ? self : toStr(self ?? E.requireCoercible(self, "String.prototype." + name));
}

function within(v: JS, least: int, most: int): int {
  "use noinline";
  return Math.min(Math.max(E.toInteger(v), least), most) as int;
}

function clamped(v: JS, length: int): int {
  "use inline";
  return isInt32(v) ? Math.min(Math.max(v, 0), length) : within(v, 0, length);
}

/** For what takes any integer. */
function startOf(v: JS, length: int): int {
  "use inline";
  return isInt32(v) ? v : within(v, 0, length);
}

function relative(v: JS, length: int): int {
  "use inline";
  if (!isInt32(v)) return E.relativeIndex(v, length, 0);
  return v < 0 ? Math.max(length + v, 0) : Math.min(v, length);
}

/** Negative if it is, and at most `length`. */
function position(v: JS, length: int): int {
  "use inline";
  return isInt32(v) ? v : within(v, -1, length);
}

function notRegExp(name: string, v: JS): string {
  "use inline";
  return typeof v === "string" ? v : textUnlessRegExp(name, v);
}

function textUnlessRegExp(name: string, v: JS): string {
  "use noinline";
  if (E.isRegExp(v)) E.throwType("Argument to String.prototype." + name + " cannot be a RegExp");
  return toStr(v);
}

function checkLength(length: number): void {
  if (length > E.MAX_STRING_LENGTH) E.throwRange("Out of memory");
  E.byteCount(length * 2);
}

function pad(self: JS, args: E.Args, atStart: boolean): string {
  "use open";
  const s = namedTextOf(self, atStart ? "padStart" : "padEnd");
  const length = E.toLength(args.at(0));
  if (length <= s.length) return s;
  const fill = args.at(1) === undefined ? " " : toStr(args.at(1));
  if (fill === "") return s;
  checkLength(length);
  return atStart ? s.padStart(length, fill) : s.padEnd(length, fill);
}

export function toWellFormed(s: string): string {
  if (s.isWellFormed()) return s;
  const out = new TextBuilder();
  for (let i = 0; i < s.length; i++) {
    const c = s.codePointAt(i)!;
    if (c > 0xffff) i++;
    out.addCodePoint(c >= 0xd800 && c <= 0xdfff ? 0xfffd : c);
  }
  return out.finish();
}

function textOfCodePoints(args: E.Args): string {
  "use noinline";
  const out = new TextBuilder();
  for (let i = 0; i < args.length; i++) {
    const code = E.toNumber(args.at(i));
    if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) E.throwRange("Arguments contain a value that is out of range of code points");
    out.addCodePoint(code | 0);
  }
  return out.finish();
}

function installStatics(c: JSObject): void {
  method(c, "fromCharCode", 1, (self, args) => {
    if (args.length === 1) return textOfUnit(E.toInt32(args.at(0)) & 0xffff);
    const out = new TextBuilder();
    for (let i = 0; i < args.length; i++) out.addCode(E.toInt32(args.at(i)) & 0xffff);
    return out.finish();
  });
  method(c, "fromCodePoint", 1, (self, args) => {
    const first = args.at(0);
    if (args.length === 1 && isInt32(first) && first >= 0 && first <= 0xffff) return textOfUnit(first);
    if (args.length === 1 && isInt32(first) && first > 0xffff && first <= 0x10ffff) return textOfPair(0xd7c0 + (first >> 10), 0xdc00 + (first & 1023));
    return textOfCodePoints(args);
  });
  const given = (v: JS, part: string): JS => v ?? E.throwType("String.raw requires template" + part + " not be null or undefined");
  method(c, "raw", 1, (self, args) => {
    const literals = E.toObject(given(E.toObject(given(args.at(0), "")).getProp("raw"), ".raw"));
    const count = E.lengthOf(literals);
    let result = "";
    for (let i = 0; i < count; i++) {
      result = E.concat(result, toStr(E.getIndex(literals, i)));
      if (i + 1 < count && i + 1 < args.length) result = E.concat(result, toStr(args.at(i + 1)));
    }
    return result;
  });
}

function installAccess(proto: JSObject): void {
  method(proto, "at", 1, (self, args) => {
    const s = textOf(self), first = args.at(0);
    if (isInt32(first)) return s.at(first);
    const n = E.toInteger(first);
    return n >= -s.length && n < s.length ? s.at(n as int) : undefined;
  });
  method(proto, "charAt", 1, (self, args) => {
    const s = textOf(self);
    const i = position(args.at(0), s.length);
    if (i >= 0 && i < s.length) return s[i];
    E.noteUnusual();
    return "";
  });
  method(proto, "charCodeAt", 1, (self, args) => {
    const s = textOf(self);
    const i = position(args.at(0), s.length);
    if (i >= 0 && i < s.length) return s.charCodeAt(i);
    E.noteUnusual();
    return NaN;
  });
  method(proto, "codePointAt", 1, (self, args) => {
    const s = textOf(self);
    const i = position(args.at(0), s.length);
    return i >= 0 && i < s.length ? s.codePointAt(i) : undefined;
  });
  method(proto, "slice", 2, (self, args) => {
    const s = textOf(self);
    const from = relative(args.at(0), s.length);
    return s.slice(from, args.at(1) === undefined ? s.length : relative(args.at(1), s.length));
  });
  method(proto, "substr", 2, (self, args) => {
    const s = textOf(self);
    const from = relative(args.at(0), s.length);
    return s.slice(from, args.at(1) === undefined ? s.length : from + clamped(args.at(1), s.length));
  });
  method(proto, "substring", 2, (self, args) => {
    const s = textOf(self);
    const from = clamped(args.at(0), s.length);
    return s.substring(from, args.at(1) === undefined ? s.length : clamped(args.at(1), s.length));
  });
}

function installSearch(proto: JSObject): void {
  method(proto, "endsWith", 1, (self, args) => {
    const s = textOf(self);
    const what = notRegExp("endsWith", args.at(0));
    return s.endsWith(what, args.at(1) === undefined ? s.length : clamped(args.at(1), s.length));
  });
  method(proto, "includes", 1, (self, args) => {
    const s = textOf(self);
    const what = notRegExp("includes", args.at(0));
    return s.includes(what, args.length < 2 ? 0 : startOf(args.at(1), s.length));
  });
  method(proto, "indexOf", 1, (self, args) => {
    const s = textOf(self);
    const what = toStr(args.at(0));
    return s.indexOf(what, args.length < 2 ? 0 : startOf(args.at(1), s.length));
  });
  method(proto, "lastIndexOf", 1, (self, args) => {
    const s = textOf(self);
    const what = toStr(args.at(0));
    const from = E.toNumber(args.at(1));
    return s.lastIndexOf(what, from !== from ? s.length : clamped(from, s.length));
  });
  method(proto, "startsWith", 1, (self, args) => {
    const s = textOf(self);
    const what = notRegExp("startsWith", args.at(0));
    return s.startsWith(what, args.length < 2 ? 0 : clamped(args.at(1), s.length));
  });
}

function installMarkup(proto: JSObject): void {
  const names = "anchor a name,big big,blink blink,bold b,fixed tt,fontcolor font color,fontsize font size,italics i,link a href,";
  for (const entry of (names + "small small,strike strike,sub sub,sup sup").split(",")) {
    const parts = entry.split(" ");
    const tag = parts[1];
    const attribute = parts.length > 2 ? parts[2] : "";
    method(proto, E.keyOfString(parts[0]), parts.length - 2, (self, args) => {
      const s = namedTextOf(self, parts[0]);
      const out = new TextBuilder();
      out.add("<" + tag);
      if (attribute !== "") {
        out.add(" " + attribute + '="');
        const value = toStr(args.at(0));
        let done = 0;
        for (let i = value.indexOf('"'); i >= 0; done = i + 1, i = value.indexOf('"', done)) {
          out.addPart(value, done, i);
          out.add("&quot;");
        }
        out.addPart(value, done, value.length);
        out.add('"');
      }
      return E.concat(E.concat(out.finish(), ">"), E.concat(s, "</" + tag + ">"));
    });
  }
}

export function trimmed(s: string): string {
  "use inline";
  const isInk = (c: u8): boolean => c > 32 && c !== 0xa0;
  const isDone = s.length > 0 && ifNarrow<boolean>(s, (units, begin) => isInk(units.unit(begin)) && isInk(units.unit(begin + s.length - 1)), () => false);
  return isDone ? s : s.trim();
}

export function installString(): void {
  const proto = realm.stringProto;
  const c = E.constructor("String", 1, proto, (self, args, newTarget) => {
    const v = args.at(0);
    if (newTarget === undefined && v instanceof E.JSSymbol) return E.symbolText(v);
    const s = args.length === 0 ? "" : toStr(v);
    return newTarget === undefined ? s : new E.StringObject(E.shapeFor(newTarget, r => r.stringShape), s);
  });
  E.global("String", c);
  installStatics(c);
  installAccess(proto);
  installSearch(proto);
  installMatching(proto);
  installCasing(proto);
  method(proto, "concat", 1, (self, args) => {
    let s = namedTextOf(self, "concat");
    if (args.length === 2) return E.concatFew(s, toStr(args.at(0)), toStr(args.at(1)), "", "");
    for (let i = 0; i < args.length; i++) s = E.concat(s, toStr(args.at(i)));
    return s;
  });
  method(proto, "isWellFormed", 0, self => textOf(self).isWellFormed());
  method(proto, "padEnd", 1, (self, args) => pad(self, args, false));
  method(proto, "padStart", 1, (self, args) => pad(self, args, true));
  method(proto, "repeat", 1, (self, args) => {
    const s = namedTextOf(self, "repeat");
    const count = E.toInteger(args.at(0));
    if (count < 0 || count === Infinity) E.throwRange("String.prototype.repeat argument must be greater than or equal to 0 and not be Infinity");
    if (s === "") return s;
    checkLength(s.length * count);
    return s.repeat(count as int);
  });
  method(proto, "toString", 0, self => thisString(self));
  method(proto, "toWellFormed", 0, self => toWellFormed(textOf(self)));
  method(proto, "trim", 0, self => trimmed(textOf(self)));
  proto.append("trimRight", method(proto, "trimEnd", 0, self => textOf(self).trimEnd()), P.Hidden);
  proto.append("trimLeft", method(proto, "trimStart", 0, self => textOf(self).trimStart()), P.Hidden);
  method(proto, "valueOf", 0, self => thisString(self));
  method(proto, E.symIterator, 0, self => new E.StringIterator(textOf(self), 0));
  const iteratorProto = E.newProto(realm.iteratorProto);
  E.installSteps(E.Steps.String, iteratorProto, "String Iterator");
  realm.stringIteration.add(proto, E.symIterator);
  realm.stringIteration.add(iteratorProto, "next");
  realm.stringIteration.addLack(iteratorProto, "return");
  installMarkup(proto);
}
