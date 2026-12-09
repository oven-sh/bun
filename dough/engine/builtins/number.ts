"use dough";
import { fixed, heldAsInt32, ifNarrow, isInside, isInt32, Narrow, TextBuilder } from "dough";
import * as E from "../index.ts";
import { method, P, realm } from "../index.ts";
import type { JS } from "../index.ts";

function thisBoolean(self: JS): boolean {
  const v = self instanceof E.PrimitiveObject ? self.value : self;
  if (typeof v !== "boolean") E.throwType("Type error");
  return v;
}

function thisNumber(self: JS): number {
  "use inline";
  return typeof self === "number" ? self : wrappedNumber(self);
}

function wrappedNumber(self: JS): number {
  "use noinline";
  const v = self instanceof E.PrimitiveObject ? self.value : self;
  if (typeof v !== "number") E.throwType("thisNumberValue called on incompatible " + E.typeOf(self));
  return v;
}

function notWithin(least: int, most: int, what: string): never {
  E.throwRange(what + " must be between " + least + " and " + most);
}

function within(n: number, least: int, most: int, what: string): int {
  "use open";
  if (!(n >= least && n <= most)) notWithin(least, most, what);
  return 0 + (n as int);
}

function numberOf(v: JS): number {
  "use open";
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") return E.toNumber(v);
  const n = E.toNumeric(v);
  return typeof n === "number" ? n : (n as E.JSBigInt).toNumber();
}

function installBoolean(): void {
  const c = E.constructor("Boolean", 1, realm.booleanProto, (self, args, newTarget) => {
    const v = E.toBoolean(args.at(0));
    return newTarget === undefined ? v : new E.PrimitiveObject(E.shapeFor(newTarget, r => E.rootShape(r.booleanProto)), v);
  });
  E.global("Boolean", c);
  method(realm.booleanProto, "toString", 0, self => String(thisBoolean(self)));
  method(realm.booleanProto, "valueOf", 0, self => thisBoolean(self));
}

function installStatics(c: E.JSObject): void {
  method(c, "isFinite", 1, (self, args) => {
    const v = args.at(0);
    return typeof v === "number" && isFinite(v);
  });
  method(c, "isInteger", 1, (self, args) => {
    const v = args.at(0);
    return typeof v === "number" && Number.isInteger(v);
  });
  method(c, "isNaN", 1, (self, args) => args.at(0) !== args.at(0));
  method(c, "isSafeInteger", 1, (self, args) => {
    const v = args.at(0);
    return typeof v === "number" && Number.isSafeInteger(v);
  });
  const toFloat = method(c, "parseFloat", 1, (self, args) => {
    const v = args.at(0);
    return typeof v === "number" ? v + 0 : parseFloat(E.toStr(v));
  });
  const toInt = method(c, "parseInt", 2, (self, args) => {
    const v = args.at(0);
    const radix = args.at(1);
    if (radix === undefined || radix === 10) {
      if (isInt32(v)) return v;
      if (typeof v === "number" && isWrittenPlainly(v)) return Math.trunc(v);
      const quick = typeof v === "string" ? leadingDigits(v) : -1;
      if (quick >= 0) return quick;
    }
    E.noteUnusual();
    return slowParseInt(v, radix);
  });
  realm.global.append("parseFloat", toFloat, P.Hidden);
  realm.global.append("parseInt", toInt, P.Hidden);
  E.constant(c, "EPSILON", Number.EPSILON);
  E.constant(c, "MAX_SAFE_INTEGER", Number.MAX_SAFE_INTEGER);
  E.constant(c, "MAX_VALUE", Number.MAX_VALUE);
  E.constant(c, "MIN_SAFE_INTEGER", Number.MIN_SAFE_INTEGER);
  E.constant(c, "MIN_VALUE", Number.MIN_VALUE);
  E.constant(c, "NaN", NaN);
  E.constant(c, "NEGATIVE_INFINITY", -Infinity);
  E.constant(c, "POSITIVE_INFINITY", Infinity);
}

function digitsIn(units: Narrow, from: int, to: int): i32 {
  "use inline";
  let value = 0;
  for (let i = from; i < to; i++) {
    const digit = units.unit(i) - 48;
    if (digit < 0 || digit > 9) return i === from || digit === 72 || digit === 40 ? -1 : value | 0;
    if (i - from === 9) return -1;
    value = (value * 10 + digit) & 0x3fffffff;
  }
  return from === to ? -1 : value | 0;
}

/** What it begins with, if that is up to nine digits without an x after them. Else -1. */
function leadingDigits(s: string): i32 {
  "use noinline";
  "use repeatable";
  return ifNarrow<i32>(s, (units, begin) => digitsIn(units, begin, begin + s.length), () => -1);
}

/** Without an exponent, and with the sign that it has. */
export function isWrittenPlainly(v: number): boolean {
  "use inline";
  return Math.abs(v) >= 1e-6 ? Math.abs(v) < 9007199254740992 : Object.is(v, 0);
}

const bytesInHex = fixed<string | null>(256, null);

function slowParseInt(v: JS, radix: JS): number {
  "use noinline";
  const s = E.toStr(v), base = E.toInt32(radix), exact = parseInt(s, base);
  if (!(Math.abs(exact) >= 9007199254740992) || base === 10 || (base & (base - 1)) === 0) return exact;
  const digits = s.trimStart();
  let rounded: number = 0;
  for (let i = digits.charCodeAt(0) < 48 ? 1 : 0; i < digits.length; i++) {
    const digit = parseInt(digits[i], base);
    if (digit !== digit) break;
    rounded = rounded * base + digit;
  }
  return exact < 0 ? -rounded : rounded;
}

/** `digits` with a comma before every three. */
export function grouped(digits: string): string {
  const out = new TextBuilder();
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out.addCode(44);
    out.addCode(digits.charCodeAt(i));
  }
  return out.finish();
}

/** The shortest digits of `size`, rounded half up to `places` after the point, without the point. */
function roundedDigits(size: number, places: int): string {
  const parts = size.toExponential().split("e");
  const digits = parts[0].replace(".", "");
  const count = (Number(parts[1]) as int) + 1 + places;
  if (count >= digits.length) return digits.padEnd(count, "0");
  if (count < 0 || digits.charCodeAt(count) < 53) return digits.slice(0, Math.max(count, 0));
  let kept = count;
  while (kept > 0 && digits[kept - 1] === "9") kept--;
  const next = kept === 0 ? "1" : digits.slice(0, kept - 1) + String.fromCharCode(digits.charCodeAt(kept - 1) + 1);
  return next + "0".repeat(count - kept);
}

function placesOption(options: JS, name: Atom): int {
  const v = options === undefined ? undefined : E.getV(options, name);
  return v === undefined ? -1 : within(Math.floor(E.toNumber(v)), 0, 100, name);
}

/** As in American English. */
function localeText(x: number, options: JS): string {
  const givenLeast = placesOption(options, "minimumFractionDigits");
  const givenMost = placesOption(options, "maximumFractionDigits");
  const groups = options === undefined || E.getV(options, "useGrouping") !== false;
  const least = Math.max(givenLeast, 0);
  const most = givenMost < 0 ? Math.max(least, 3) : within(givenMost, least, 100, "maximumFractionDigits");
  if (x !== x) return "NaN";
  const sign = x < 0 || Object.is(x, -0) ? "-" : "";
  if (!isFinite(x)) return sign + "\u221e";
  const digits = roundedDigits(Math.abs(x), most).padStart(most + 1, "0");
  const point = digits.length - most;
  let end = digits.length;
  while (end > point + least && digits[end - 1] === "0") end--;
  const whole = digits.slice(0, point);
  return sign + (groups ? grouped(whole) : whole) + (end > point ? "." + digits.slice(point, end) : "");
}

/** `Boolean` and `Number` */
export function installNumbers(): void {
  installBoolean();
  const proto = realm.numberProto;
  const c = E.constructor("Number", 1, proto, (self, args, newTarget) => {
    if (newTarget === undefined && typeof args.at(0) === "number") return args.at(0);
    const v = args.length === 0 ? 0 : numberOf(args.at(0));
    return newTarget === undefined ? v : new E.PrimitiveObject(E.shapeFor(newTarget, r => E.rootShape(r.numberProto)), v);
  });
  E.global("Number", c);
  installStatics(c);
  method(proto, "toExponential", 1, (self, args) => {
    const x = thisNumber(self);
    const places = E.toInteger(args.at(0));
    if (!isFinite(x)) return String(x);
    return args.at(0) === undefined ? x.toExponential() : x.toExponential(within(places, 0, 100, "toExponential() argument"));
  });
  method(proto, "toFixed", 1, (self, args) => {
    const x = thisNumber(self);
    return x.toFixed(within(E.toInteger(args.at(0)), 0, 100, "toFixed() argument"));
  });
  method(proto, "toLocaleString", 0, (self, args) => localeText(thisNumber(self), args.at(1)));
  method(proto, "toPrecision", 1, (self, args) => {
    const x = thisNumber(self);
    if (args.at(0) === undefined) return String(x);
    const count = E.toInteger(args.at(0));
    return isFinite(x) ? x.toPrecision(within(count, 1, 100, "toPrecision() argument")) : String(x);
  });
  method(proto, "toString", 1, (self, args) => {
    if (heldAsInt32(self) && args.at(0) === undefined) return String(self);
    if (heldAsInt32(self) && args.at(0) === 16 && isInside(self, 256)) return (bytesInHex[self] ??= self.toString(16));
    const x = thisNumber(self);
    return args.at(0) === undefined ? String(x) : x.toString(within(E.toInteger(args.at(0)), 2, 36, "toString() radix argument"));
  });
  realm.numberValueOf = method(proto, "valueOf", 0, self => thisNumber(self));
}
