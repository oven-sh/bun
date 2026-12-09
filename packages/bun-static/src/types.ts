import type { Class } from "./infer";

// The first five are 1 << (the value's encoding in runtime.h).
export const UNDEF = 1;
export const NULL = 2;
export const FALSE = 4;
export const TRUE = 8;
/** A missing element or property. Only storage has it. */
export const HOLE = 16;
export const NAN = 32;
export const NEGZERO = 64;
export const INT = 128;
export const DOUBLE = 256;
/** A string of the image: interned and never freed. */
export const ATOM = 512;
export const STR = 1024;

export const NULLISH = UNDEF | NULL;
export const BOOL = FALSE | TRUE;
export const SPECIAL = NULLISH | BOOL | HOLE;
export const NUMBER = NAN | NEGZERO | INT | DOUBLE;
export const STRING = ATOM | STR;

export const MAX_LENGTH = 2 ** 29;
export const SAFE = Number.MAX_SAFE_INTEGER;
export const WIDE = 2 ** 62;

export interface Type {
  bits: number;
  /** The range of INT. */
  lo: number;
  hi: number;
  cls: Class[];
  /** The one string, symbol or build-time object among the values, if there is just one. */
  only?: any;
}

const NONE: Class[] = [];
export const make = (bits: number, lo = Infinity, hi = -Infinity, cls = NONE, only?: unknown): Type => {
  if (bits & DOUBLE) bits &= ~(INT | NAN | NEGZERO);
  if (bits & STR) bits &= ~ATOM;
  if (!(bits & INT) || lo > hi) [bits, lo, hi] = [bits & ~INT, Infinity, -Infinity];
  return { bits, lo: lo + 0, hi: hi + 0, cls, only: bits & ATOM || cls.length ? only : undefined };
};
export const NEVER = make(0);
export const int = (lo: number, hi: number, extra = 0) => make(INT | extra, lo, hi);
export const INT32 = int(-(2 ** 31), 2 ** 31 - 1);
export const LENGTH = int(0, MAX_LENGTH);
export const instanceOf = (c: Class, only: unknown = c.singleton) => make(0, 0, 0, [c], only);
export const bool = (canBeTrue: unknown, canBeFalse: unknown) =>
  make((canBeTrue ? TRUE : 0) | (canBeFalse ? FALSE : 0));

export const isNever = (t: Type) => !t.bits && !t.cls.length;
export const hasRef = (t: Type) => !!(t.bits & STRING) || t.cls.length > 0;
export const within = (t: Type, bits: number) => !(t.bits & ~bits) && !t.cls.length;

export function filter(t: Type, bits: number, keep: boolean | ((c: Class) => boolean)): Type {
  const cls = keep === true ? t.cls : keep === false ? NONE : t.cls.filter(keep);
  const only = cls.length === 1 && !(t.bits & bits & STRING) ? (t.only ?? cls[0].singleton) : t.only;
  return make(t.bits & bits, t.lo, t.hi, cls, only);
}

function union(a: Class[], b: Class[]): Class[] {
  if (a === b || !b.length) return a;
  if (!a.length) return b;
  const out: Class[] = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (a[i] === b[j]) j++;
    out.push(j >= b.length || (i < a.length && a[i].id < b[j].id) ? a[i++] : b[j++]);
  }
  return out.length === a.length ? a : out;
}

/** Returns `a` itself when it already covers `b`. */
export function join(a: Type, b: Type): Type {
  if (a === b || b === NEVER) return a;
  const only = !hasRef(a) ? b.only : !hasRef(b) || a.only === b.only ? a.only : undefined;
  const t = make(a.bits | b.bits, Math.min(a.lo, b.lo), Math.max(a.hi, b.hi), union(a.cls, b.cls), only);
  return t.bits === a.bits && t.lo === a.lo && t.hi === a.hi && t.cls === a.cls && t.only === a.only ? a : t;
}

const UPPER = [255, 65535, MAX_LENGTH, 2 ** 30, 2 ** 31 - 1, 2 ** 32, WIDE];
const LOWER = [0, -1, -MAX_LENGTH, -(2 ** 31), -WIDE];

/** Joins into `holder`, jumping to a threshold once its range keeps growing. */
export function widenInto(holder: { type: Type; growth: number }, t: Type): boolean {
  const old = holder.type;
  t = join(old, t);
  if (t === old) return false;
  if (t.bits & INT && (t.lo !== old.lo || t.hi !== old.hi) && ++holder.growth > 2) {
    const lo = t.lo < old.lo ? LOWER.find(n => n <= t.lo) : t.lo;
    const hi = t.hi > old.hi ? UPPER.find(n => n >= t.hi) : t.hi;
    t = make(t.bits, lo, hi, t.cls, t.only);
  }
  holder.type = t;
  return true;
}

export function primitive(value: unknown): Type {
  if (typeof value === "string") return make(ATOM, 0, 0, NONE, value);
  if (typeof value !== "number")
    return make(value === undefined ? UNDEF : value === null ? NULL : value ? TRUE : FALSE);
  if (Object.is(value, -0)) return make(NEGZERO);
  return Number.isSafeInteger(value) ? int(value, value) : make(Number.isNaN(value) ? NAN : DOUBLE);
}

const SINGLE = new Map<number, unknown>([
  [UNDEF, undefined],
  [NULL, null],
  [FALSE, false],
  [TRUE, true],
]);

export function constantOf(t: Type): { value: any } | undefined {
  if (hasRef(t)) return t.only !== undefined && !(t.bits & ~ATOM) ? { value: t.only } : undefined;
  if (t.bits === INT && t.lo === t.hi) return { value: t.lo };
  return SINGLE.has(t.bits) ? { value: SINGLE.get(t.bits) } : undefined;
}

export function truthy(t: Type, holds: boolean): Type {
  if (holds) {
    const bits = t.bits & ~(NULLISH | FALSE | NAN | NEGZERO | (t.only === "" ? ATOM : 0));
    return make(bits, t.lo || 1, t.hi || -1, t.cls, t.only);
  }
  const bits = t.bits & ~(TRUE | (t.only ? ATOM : 0));
  return make(bits, Math.max(t.lo, 0), Math.min(t.hi, 0), NONE, bits & ATOM ? "" : undefined);
}

export function toNumber(t: Type): Type {
  if (hasRef(t)) return make(DOUBLE);
  let out = make((t.bits & NUMBER) | (t.bits & UNDEF ? NAN : 0), t.lo, t.hi);
  if (t.bits & (NULL | FALSE)) out = join(out, int(0, 0));
  return t.bits & TRUE ? join(out, int(1, 1)) : out;
}

/** The range of a number type with -0 counted as 0. */
export const rangeOf = (t: Type) => (t.bits & NEGZERO ? join(t, int(0, 0)) : t);

function toInt32(t: Type): Type {
  if (t.bits & DOUBLE || t.lo < INT32.lo || t.hi > INT32.hi) return INT32;
  return join(int(t.lo, t.hi), t.bits & ~INT ? int(0, 0) : NEVER);
}

export const BITWISE = new Set(["&", "|", "^", "<<", ">>", ">>>"]);

function bitwise(op: string, a: Type, b: Type): Type {
  const shift = b.lo === b.hi ? b.lo & 31 : undefined;
  switch (op) {
    case "&":
      return a.lo < 0 && b.lo < 0 ? INT32 : int(0, Math.min(a.lo < 0 ? Infinity : a.hi, b.lo < 0 ? Infinity : b.hi));
    case "<<": {
      const scale = 2 ** (b.lo >= 0 && b.hi < 32 ? b.hi : 31);
      return a.lo >= 0 && a.hi * scale <= INT32.hi ? int(a.lo << (shift ?? 0), a.hi * scale) : INT32;
    }
    case ">>":
      return shift === undefined ? join(a, int(0, 0)) : int(a.lo >> shift, a.hi >> shift);
    case ">>>":
      return int(0, (a.lo < 0 ? -1 : a.hi) >>> (shift ?? 0));
  }
  if (b.lo === 0 && b.hi === 0) return a;
  return a.lo < 0 || b.lo < 0 ? INT32 : int(0, 2 ** (32 - Math.clz32(a.hi | b.hi)) - 1);
}

const magnitude = (t: Type) => Math.max(-t.lo, t.hi);
const hasZero = (t: Type) => t.lo <= 0 && t.hi >= 0;

export function arithmetic(op: string, left: Type, right: Type): Type {
  if (isNever(left) || isNever(right)) return NEVER;
  const a = rangeOf(toNumber(left));
  const b = rangeOf(toNumber(right));
  if (BITWISE.has(op)) return bitwise(op, toInt32(a), toInt32(b));
  if ((a.bits | b.bits) & DOUBLE || op === "/" || op === "**") return make(DOUBLE);
  if (!(a.bits & b.bits & INT)) return make(NAN);
  let extra = (a.bits | b.bits) & NAN;
  switch (op) {
    case "min":
    case "max":
      return int(Math[op](a.lo, b.lo), Math[op](a.hi, b.hi), extra | ((a.bits | b.bits) & NEGZERO));
    case "%": {
      const limit = magnitude(b) - 1;
      extra |= (hasZero(b) ? NAN : 0) | (a.lo < 0 ? NEGZERO : a.bits & NEGZERO);
      return int(Math.max(Math.min(a.lo, 0), -limit), Math.min(Math.max(a.hi, 0), limit), extra);
    }
    case "*": {
      const ends = [a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi];
      if ((hasZero(a) && b.lo < 0) || (hasZero(b) && a.lo < 0) || (a.bits | b.bits) & NEGZERO) extra |= NEGZERO;
      const t = int(Math.min(...ends), Math.max(...ends), extra);
      return magnitude(t) > SAFE ? make(DOUBLE) : t;
    }
  }
  extra |= a.bits & (op === "+" ? b.bits : ~0) & NEGZERO;
  const t = op === "+" ? int(a.lo + b.lo, a.hi + b.hi, extra) : int(a.lo - b.hi, a.hi - b.lo, extra);
  if (magnitude(t) <= SAFE) return t;
  // A counter stays an integer: the emitted add rounds as a double would, and 2^62 is 2^33 such steps away.
  if (Math.min(magnitude(a), magnitude(b)) > MAX_LENGTH) return make(DOUBLE);
  return int(t.lo < -SAFE ? -WIDE : Math.min(t.lo, SAFE), t.hi > SAFE ? WIDE : Math.max(t.hi, -SAFE), extra);
}

/** The values of `a` that can be `===` to a value of `b`. */
export function equalPart(a: Type, b: Type): Type {
  const distinct = a.only !== undefined && b.only !== undefined && a.only !== b.only;
  const strings = b.bits & STRING && !distinct ? STRING : 0;
  const rest = filter(a, (b.bits & SPECIAL) | strings, c => !distinct && b.cls.includes(c));
  if (b.bits & DOUBLE) return join(rest, filter(a, NUMBER & ~NAN, false));
  b = rangeOf(b);
  if (!(b.bits & INT)) return rest;
  const bits = a.bits & (DOUBLE | INT | (hasZero(b) ? NEGZERO : 0));
  return join(rest, make(bits, Math.max(a.lo, b.lo), Math.min(a.hi, b.hi)));
}

/** The values of `a` that can be `!==` to a value of `b`. */
export function unequalPart(a: Type, b: Type): Type {
  if (!constantOf(b)) return a;
  if (b.bits === INT) return make(a.bits, a.lo + +(a.lo === b.lo), a.hi - +(a.hi === b.lo), a.cls, a.only);
  if (!hasRef(b)) return filter(a, ~b.bits, true);
  return a.only === b.only ? filter(a, ~ATOM, false) : filter(a, ~0, c => c.singleton !== b.only);
}

const NEGATED: Record<string, string> = { lt: "ge", le: "gt", gt: "le", ge: "lt" };

/** The values of `a` for which `a <test> b` can come out as `holds`. */
export function orderedPart(a: Type, test: string, b: Type, holds: boolean): Type {
  b = rangeOf(toNumber(b));
  if (holds) a = filter(a, ~(NAN | UNDEF), true);
  if (b.bits & DOUBLE || (!holds && b.bits & NAN)) return a;
  if (!holds) test = NEGATED[test];
  const strict = +(test[1] === "t");
  return test[0] === "l"
    ? make(a.bits, a.lo, Math.min(a.hi, b.hi - strict), a.cls, a.only)
    : make(a.bits, Math.max(a.lo, b.lo + strict), a.hi, a.cls, a.only);
}

const KINDS: Record<string, [number, string[]]> = {
  undefined: [UNDEF, []],
  boolean: [BOOL, []],
  number: [NUMBER, []],
  string: [STRING, []],
  symbol: [0, ["symbol"]],
  function: [0, ["function"]],
  object: [NULL, ["object", "array", "typed"]],
  "%nullish": [NULLISH, []],
  "%array": [0, ["array"]],
  "%indexed": [0, ["array", "typed"]],
  "%object": [0, ["object", "array", "typed", "function"]],
};
export const TYPEOF = Object.keys(KINDS).filter(k => k[0] !== "%");

export function kindPart(t: Type, kind: string, holds: boolean): Type {
  const [bits, kinds] = KINDS[kind];
  return filter(t, holds ? bits : ~bits, c => kinds.includes(c.kind) === holds);
}

export function show(t: Type): string {
  const names = [
    "undefined",
    "null",
    "false",
    "true",
    "hole",
    "NaN",
    "-0",
    `${t.lo}..${t.hi}`,
    "f64",
    "&str",
    "String",
  ];
  const parts = [...names.filter((_, n) => t.bits & (1 << n)), ...t.cls.slice(0, 6).map(c => c.name)];
  return (parts.join(" | ") || "never") + (t.cls.length > 6 ? ` | ${t.cls.length - 6} more` : "");
}
