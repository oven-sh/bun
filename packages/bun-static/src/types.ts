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
/** Of a view of bytes, in a program that is seen to have any. Sums of its positions do not fit 32 bits, so other programs keep to MAX_LENGTH. */
export const MAX_BYTES = 2 ** 32 - 2 ** 15;
/** Of an ArrayBuffer, which may have wider views. */
export const MAX_BUFFER = 2 ** 32 - 1;
/** The usual "maxText" of snapshot.ts, and that of the program whose types are being inferred. */
export const MAX_TEXT = 2 ** 31 - 2 ** 15;
let maxText = MAX_TEXT;
export const textsHaveLeeway = () => maxText === MAX_TEXT;
export const limitTexts = (most: number) => void (maxText = most);
/** How far a bound may be from a multiple of that, and still seem to come from the lengths of strings. */
const NEAR = 2 ** 13;
export const seemsPosition = (bound: number, most: number) =>
  bound > NEAR && bound <= 3 * most + NEAR && (bound + NEAR) % most <= 2 * NEAR;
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
  /** The values of ATOM in sorted order, if they are few. */
  atoms?: string[];
}

const NONE: Class[] = [];
export const MAX_ATOMS = 160;
export const make = (
  bits: number,
  lo = Infinity,
  hi = -Infinity,
  cls = NONE,
  only?: unknown,
  atoms?: string[],
): Type => {
  if (bits & DOUBLE) bits &= ~(INT | NAN | NEGZERO);
  if (bits & STR || atoms?.length === 0) bits &= ~ATOM;
  if (!(bits & INT) || lo > hi) ((bits &= ~INT), (lo = Infinity), (hi = -Infinity));
  if (!(bits & ATOM) || atoms?.length! > MAX_ATOMS) atoms = undefined;
  if (!cls.length) only = atoms?.length === 1 ? atoms[0] : undefined;
  return { bits, lo: lo + 0, hi: hi + 0, cls, only, atoms };
};
export const oneOf = (atoms: string[]) => make(ATOM, 0, 0, NONE, undefined, [...new Set(atoms)].sort());
const ranged = (t: Type, lo: number, hi: number) => make(t.bits, lo, hi, t.cls, t.only, t.atoms);
const withAtoms = (t: Type, keep: (atom: string) => unknown) =>
  t.atoms ? make(t.bits, t.lo, t.hi, t.cls, t.only, subset(t.atoms, keep)) : t;
function subset<E>(list: E[], keep: (item: E) => unknown) {
  let kept: E[] | undefined;
  for (let n = 0; n < list.length; n++)
    if (keep(list[n])) kept?.push(list[n]);
    else kept ??= list.slice(0, n);
  return kept ?? list;
}
export const NEVER = make(0);
export const int = (lo: number, hi: number, extra = 0) => make(INT | extra, lo, hi);
export const INT32 = int(-(2 ** 31), 2 ** 31 - 1);
export const LENGTH = int(0, MAX_LENGTH);
/** Of an array that may be sparse. */
export const ARRAY_LENGTH = int(0, 2 ** 32 - 1);
export const instanceOf = (c: Class, only: unknown = c.singleton) => make(0, 0, 0, [c], only);
const BOOLEANS = [0, TRUE, FALSE, BOOL].map(bits => make(bits));
export const bool = (canBeTrue: unknown, canBeFalse: unknown) => BOOLEANS[(canBeTrue ? 1 : 0) | (canBeFalse ? 2 : 0)];

export const isNever = (t: Type) => !t.bits && !t.cls.length;
export const hasRef = (t: Type) => !!(t.bits & STRING) || t.cls.length > 0;
export const within = (t: Type, bits: number) => !(t.bits & ~bits) && !t.cls.length;

export function filter(t: Type, bits: number, keep: boolean | ((c: Class) => boolean)): Type {
  const cls = keep === true ? t.cls : keep === false || !t.cls.length ? NONE : interned(subset(t.cls, keep));
  const only = cls.length === 1 && !(t.bits & bits & STRING) ? (t.only ?? cls[0].singleton) : t.only;
  if (cls === t.cls && only === t.only && !(t.bits & ~bits)) return t;
  return make(t.bits & bits, t.lo, t.hi, cls, only, t.atoms);
}

function union<E>(a: E[], b: E[], before: (x: E, y: E) => boolean): E[] {
  if (a === b || !b.length) return a;
  if (!a.length) return b;
  let covered = 0;
  for (let i = 0; i < a.length && covered < b.length; i++) if (a[i] === b[covered]) covered++;
  if (covered === b.length) return a;
  const out: E[] = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (a[i] === b[j]) j++;
    out.push(j >= b.length || (i < a.length && before(a[i], b[j])) ? a[i++] : b[j++]);
  }
  return out.length === b.length ? b : out;
}
/** Large sets with the same members are one array, so that their unions can be remembered. */
const LARGE = 12;
const setsByHash = new Map<number, Class[]>();
const unions = new WeakMap<Class[], WeakMap<Class[], Class[]>>();
/** A class leads to all that its run of inference has found. */
export const forgetClasses = () => setsByHash.clear();
export function interned(cls: Class[]): Class[] {
  if (cls.length < LARGE) return cls;
  let hash = 0;
  for (const c of cls) hash = Math.imul(hash ^ (hash >>> 15) ^ c.id, 0x9e3779b1) + 1;
  const known = setsByHash.get(hash);
  if (known?.length === cls.length && known.every((c, n) => c === cls[n])) return known;
  if (setsByHash.size > 1e5) setsByHash.clear();
  setsByHash.set(hash, cls);
  return cls;
}
/** Of the last class that does not come after it, or 0. */
function positionOf(cls: Class[], c: Class) {
  let at = 0;
  for (let step = 1 << (31 - Math.clz32(cls.length)); step; step >>= 1)
    if (at + step < cls.length && cls[at + step].id <= c.id) at += step;
  return at;
}
function withClass(cls: Class[], c: Class) {
  const at = positionOf(cls, c);
  return cls[at] === c ? cls : cls.toSpliced(at + +(cls[at].id < c.id), 0, c);
}
function unionOfClasses(a: Class[], b: Class[]): Class[] {
  if (a === b || a.length < LARGE) return union(a, b, byId);
  if (b.length < LARGE) {
    const both = b.reduce(withClass, a);
    return both === a ? a : interned(both);
  }
  let known = unions.get(a);
  if (!known) unions.set(a, (known = new WeakMap()));
  let both = known.get(b);
  if (!both) known.set(b, (both = (both = union(a, b, byId)) === a ? a : interned(both)));
  return both;
}
const byId = (x: Class, y: Class) => x.id < y.id;
const byText = (x: string, y: string) => x < y;

/** Returns `a` itself when it already covers `b`. */
export function join(a: Type, b: Type): Type {
  if (a === b || b === NEVER) return a;
  if (a === NEVER) return isNever(b) ? a : b;
  const isSame = a.bits === b.bits && a.cls === b.cls && a.only === b.only && a.atoms === b.atoms;
  if (isSame && a.lo <= b.lo && a.hi >= b.hi) return a;
  const only = !hasRef(a) ? b.only : !hasRef(b) || a.only === b.only ? a.only : undefined;
  const atoms = a.bits & b.bits & ATOM ? a.atoms && b.atoms && union(a.atoms, b.atoms, byText) : (a.atoms ?? b.atoms);
  const t = make(
    a.bits | b.bits,
    Math.min(a.lo, b.lo),
    Math.max(a.hi, b.hi),
    unionOfClasses(a.cls, b.cls),
    only,
    atoms,
  );
  const sameRefs = t.cls === a.cls && t.only === a.only && t.atoms === a.atoms;
  return t.bits === a.bits && t.lo === a.lo && t.hi === a.hi && sameRefs ? a : t;
}

/** Like `reduce(join)`, without a set of classes for each step. */
export function joinAll(types: Type[]): Type {
  if (types.length < LARGE) return types.reduce(join, NEVER);
  let all = NEVER;
  const more = new Set<Class>();
  for (const t of new Set(types)) {
    if (all.cls.length < 2 || t.cls.length >= LARGE) all = join(all, t);
    else {
      for (const c of t.cls) more.add(c);
      if (t.bits) all = join(all, filter(t, ~0, false));
    }
  }
  return join(all, make(0, 0, 0, interned([...more].sort((x, y) => x.id - y.id))));
}

const UPPER = [255, 65535, MAX_LENGTH, 2 ** 30, MAX_TEXT, MAX_TEXT + NEAR, 2 ** 31 - 1, 2 ** 32, WIDE];
const LOWER = [0, -1, -MAX_LENGTH, -MAX_TEXT, -(2 ** 31), -WIDE];

/** Joins into `holder`, jumping to a threshold once its range keeps growing. */
export function widenInto(holder: { type: Type; growth: number }, t: Type): boolean {
  const old = holder.type;
  t = join(old, t);
  if (t === old) return false;
  if (t.bits & INT && (t.lo !== old.lo || t.hi !== old.hi) && ++holder.growth > 2) {
    const lo = t.lo < old.lo ? LOWER.find(n => n <= t.lo)! : t.lo;
    const hi = t.hi > old.hi ? UPPER.find(n => n >= t.hi)! : t.hi;
    t = ranged(t, lo, hi);
  }
  holder.type = t;
  return true;
}

export function primitive(value: unknown): Type {
  if (typeof value === "string") return make(ATOM, 0, 0, NONE, value, [value]);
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
  t = withAtoms(t, atom => !!atom === holds);
  if (holds)
    return ranged(
      filter(t, ~(NULLISH | FALSE | NAN | NEGZERO), !hasBigInt(t) || (c => !c.falsy)),
      t.lo || 1,
      t.hi || -1,
    );
  return make(
    t.bits & ~TRUE,
    Math.max(t.lo, 0),
    Math.min(t.hi, 0),
    hasBigInt(t) ? t.cls.filter(c => c.falsy) : NONE,
    undefined,
    [""],
  );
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
  const power = op === "**" && constantOf(a) && b.lo >= 0 && constantOf(b) && a.lo ** b.lo;
  if (Number.isSafeInteger(power)) return primitive(power);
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
  // A counter stays an integer: the emitted add rounds as a double would, and 2^62 is 2^33 such steps away, or 2^30 of the largest buffers.
  const step = Math.min(magnitude(a), magnitude(b));
  const isOfText = step <= maxText && seemsPosition(step, maxText);
  if (step > MAX_LENGTH && !isOfText && (step > MAX_BYTES || MAX_BYTES % step)) return make(DOUBLE);
  return int(t.lo < -SAFE ? -WIDE : Math.min(t.lo, SAFE), t.hi > SAFE ? WIDE : Math.max(t.hi, -SAFE), extra);
}

export function quotient(how: "floor" | "ceil" | "trunc", a: Type, b: Type): Type {
  if ([a, b].some(t => t.bits !== INT || t.cls.length) || b.lo < 1 || (a.lo < 0 && how !== "floor"))
    return make(DOUBLE);
  const [lo, hi] = [Math.min(a.lo / b.lo, a.lo / b.hi), Math.max(a.hi / b.lo, a.hi / b.hi)].map(Math[how]);
  return int(lo < -SAFE ? -WIDE : Math.min(lo, SAFE), hi > SAFE ? WIDE : Math.max(hi, -SAFE));
}

/** The values of `a` that can be `===` to a value of `b`. */
export function equalPart(a: Type, b: Type): Type {
  if (mayAlias(a, b) || mayAlias(b, a)) return a;
  const distinct = a.only !== undefined && b.only !== undefined && a.only !== b.only;
  const strings = b.bits & STRING && !distinct ? STRING : 0;
  const [{ atoms }, classes] = [b, new Set(distinct || !a.cls.length ? NONE : b.cls)];
  if (atoms) a = withAtoms(a, atom => atoms.includes(atom));
  const rest = filter(a, (b.bits & SPECIAL) | strings, c => classes.has(c));
  if (b.bits & DOUBLE) return join(rest, filter(a, NUMBER & ~NAN, false));
  b = rangeOf(b);
  if (!(b.bits & INT)) return rest;
  const bits = a.bits & (DOUBLE | INT | (hasZero(b) ? NEGZERO : 0));
  return join(rest, make(bits, Math.max(a.lo, b.lo), Math.min(a.hi, b.hi)));
}

/** The values of `a` that can be `!==` to a value of `b`. */
export function unequalPart(a: Type, b: Type): Type {
  if (!constantOf(b)) return a;
  if (b.bits === INT) return ranged(a, a.lo + +(a.lo === b.lo), a.hi - +(a.hi === b.lo));
  if (b.atoms) return withAtoms(a, atom => atom !== b.only);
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
    ? ranged(a, a.lo, Math.min(a.hi, b.hi - strict))
    : ranged(a, Math.max(a.lo, b.lo + strict), a.hi);
}

const KINDS: Record<string, [number, string[]]> = {
  undefined: [UNDEF, []],
  boolean: [BOOL, []],
  number: [NUMBER, []],
  string: [STRING, []],
  symbol: [0, ["symbol"]],
  bigint: [0, ["bigint"]],
  function: [0, ["function"]],
  object: [NULL, ["object", "array", "typed"]],
  "%nullish": [NULLISH, []],
  "%array": [0, ["array"]],
  "%list": [0, ["array"]],
  "%typed": [0, ["typed"]],
  "%indexed": [0, ["array", "typed"]],
  "%object": [0, ["object", "array", "typed", "function"]],
};
const CLASS_TESTS: Record<string, (c: Class) => unknown> = {
  // Objects whose own properties the runtime can copy without running code.
  "%plain": c => c.kind === "object" && !c.accessors.size && !c.inherited && !c.host && !c.standIn,
  "%host": c => c.host,
  // Their elements are in their storage or nowhere.
  "%dense": c => c.indexed && !(c.dynamic && c.kind === "array"),
  "%remote": c => c.host || c.standIn,
  "%shared": c => c.shared,
  "%closure": c => c.code && !c.singleton,
  "%ordinary": c => c.singleton?.prototype && !Object.hasOwn(c.singleton, Symbol.hasInstance),
  "%inherited": c => c.inherited,
  "%leftOut": c => c.inherited && c.name === "a built-in method",
  "%constructor": c =>
    (c.singleton
      ? c.singleton.prototype
      : c.code &&
        !c.code.fn.prelude &&
        c.code.fn.node.type !== "ArrowFunctionExpression" &&
        !c.code.fn.node.async &&
        !c.code.fn.node.parent?.method) && !c.code?.fn.node.generator,
};
/** Whether objects of different classes in these types may be one built-in. */
export const mayAlias = (a: Type, b: Type) =>
  a.cls.some(c => c.host || c.inherited) && b.cls.some(c => c.shared && !c.inherited);
export const hasBigInt = (t: Type) => t.cls.some(c => c.kind === "bigint");
export const TYPEOF = Object.keys(KINDS).filter(k => k[0] !== "%");

/** A type of a signature. */
export interface Kind {
  bits: number;
  has: (c: Class) => boolean;
}

const NAMED_KINDS = new Map<string, Kind>();
for (const [name, [bits, kinds]] of Object.entries(KINDS)) {
  const [members, takesArguments] = [new Set(kinds), name !== "%array"];
  NAMED_KINDS.set(name, { bits, has: c => members.has(c.kind) && (takesArguments || !c.isArguments) });
}
for (const [name, test] of Object.entries(CLASS_TESTS)) NAMED_KINDS.set(name, { bits: 0, has: c => !!test(c) });

export function kindPart(t: Type, kind: string | Kind, holds: boolean): Type {
  const { bits, has } = typeof kind === "string" ? NAMED_KINDS.get(kind)! : kind;
  return filter(t, holds ? bits : ~bits, t.cls.length > 0 && (c => has(c) === holds));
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
