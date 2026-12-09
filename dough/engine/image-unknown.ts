"use dough";
"use on demand";
// Values that each process finds for itself. See image.ts.
import { contact, EMPTY, tentatively } from "dough";
import { writesFirst } from "./foresee-forms.ts";
import { isForAll } from "./index.ts";
import { add, ahead, arithmetic, Arith, attempt, callWith, compare, isBeingLookedAt, isOld, isOrdinary, keyToValue, JSArray } from "./index.ts";
import { JSObject, looseEquals, NativeFunction, O, Op, P, protoOfPrimitive, put } from "./index.ts";
import { forgetScattered, mustNotScatter, refuse, sameValue, Makeshift, scattersAny, stack, strictEquals, toBoolean, toKey, trusting, typeOf } from "./index.ts";
import type { Code, JS, Key } from "./index.ts";

export const enum Sample {
  /** It only has the type. */
  Typed,
  /** A test is likely to come out the same. */
  Close,
  /** It is likely to be the value. */
  Likely,
}

/** It is primitive, and only ever in registers and in variables that native code does not read. Properties have its sample. */
export class Unknown {
  value: JS = undefined;
  isTypeKnown = false;
  type = "";
  /** More samples, if it is a matter of chance */
  readonly others: JS[] = [];

  constructor(
    public sample: JS,
    readonly how: Sample,
    /** It changes nothing outside, and runs no script. */
    readonly find: () => JS,
  ) {}

  goByType(): void {
    if (!this.isTypeKnown && typeof this.sample !== "number" && atStart.all.includes(this)) atStart.typed++;
    this.isTypeKnown = true;
  }
}

class Test {
  constructor(readonly holds: () => boolean) {}
}

export class Hidden {
  isFilled = false;

  constructor(
    readonly o: JSObject,
    readonly key: Key,
    readonly u: Unknown,
    readonly by: Unknowns,
  ) {}
}

/** They are found at the same time. */
export class Unknowns {
  readonly all: Unknown[] = [];
  readonly tests: Test[] = [];
  readonly holders = new Set<Fixed<JS>>();
  readonly hidden: Hidden[] = [];
  readonly scattered: Makeshift[] = [];
  readonly deeds: Unknown[] = [];
  /** How many may turn out to have another type */
  typed: int = 0;
}

export const atStart = new Unknowns();
const made: Unknown[] = [];

export function areAnyUnknown(): boolean {
  return made.length > 0;
}

export function current(): Unknowns {
  return ahead.now?.unknowns ?? atStart;
}

export function unknown(sample: JS, how: Sample, find: Own<() => JS>): Unknown {
  if (isForAll) contact();
  const u = new Unknown(sample, how, find);
  u.type = typeOf(sample);
  current().all.push(u);
  made.push(u);
  return u;
}

/** What comes of something that can as well be done later. It has not even a type. */
export function deed(doIt: Own<() => JS>): Unknown {
  if (isForAll) contact();
  const u = new Unknown(undefined, Sample.Typed, doIt);
  current().deeds.push(u);
  made.push(u);
  hasDeeds = true;
  return u;
}

let hasDeeds = false;

export function areAnyDeeds(): boolean {
  return hasDeeds;
}

function doAll(groups: Unknowns[]): boolean {
  for (const g of groups) for (const u of g.deeds.splice(0)) u.value = u.find();
  return true;
}

export function isDeed(v: JS): boolean {
  return v instanceof Unknown && v.type === "";
}

export function found(v: JS): JS {
  return v instanceof Unknown ? v.value : v;
}

function sampleOf(v: JS): JS {
  return v instanceof Unknown ? v.sample : v;
}

export function mayHoldUnknowns(place: Fixed<JS>): void {
  current().holders.add(place);
}

/** False if they are not as it has been counted on. */
function areAsExpected(groups: Unknowns[]): boolean {
  for (const u of groups.flatMap(g => g.all.slice())) {
    u.value = u.find();
    if (u.isTypeKnown && typeOf(u.value) !== u.type) return false;
  }
  return groups.every(g => g.tests.every(t => t.holds()) && g.scattered.every(s => s.isAlike()));
}

export function wouldBeAsExpected(group: Unknowns): boolean {
  let would = false;
  tentatively(() => ((would = areAsExpected([group])), false));
  return would;
}

export function fillIn(groups: Unknowns[]): boolean {
  if (!tentatively(() => attempt(() => areAsExpected(groups) && doAll(groups), () => false))) return false;
  for (const g of groups) {
    for (const s of g.scattered.splice(0)) s.putRight();
    for (const place of g.holders) for (let i = 0; i < place.length; i++) if (place[i] instanceof Unknown) place[i] = found(place[i]);
    for (const h of g.hidden.splice(0)) {
      put(h.o, h.key, h.u.value, h.o.shape.flagsAt(h.o.shape.find(h.key)) & ~P.Watched);
      h.isFilled = true;
    }
    g.holders.clear();
    g.all.length = g.tests.length = 0;
  }
  return true;
}

// ── computing ──

function isPrimitive(v: JS, type: string): boolean {
  if (v instanceof Unknown) v.goByType();
  return typeOf(sampleOf(v)) === type;
}

function areSimple(all: JS[]): boolean {
  return all.every(v => v == null || v instanceof Unknown || typeof v === "string" || typeof v === "number" || typeof v === "boolean");
}

function derived(from: Gc<JS[]>, compute: Own<(given: JS[]) => JS>): JS | Empty {
  const sample = attempt<JS | Empty>(() => compute(from.map<JS>(sampleOf)), () => EMPTY);
  if (sample === EMPTY || sample instanceof JSObject) return EMPTY;
  const how = from.reduce<Sample>((least, v) => (v instanceof Unknown && v.how < least ? v.how : least), Sample.Likely);
  const others = attempt<JS[] | null>(() => otherwise(from, compute), () => null);
  if (others === null) return EMPTY;
  const u = unknown(sample, how, () => compute(from.map<JS>(found)));
  u.others.push(...others);
  return u;
}

function otherwise(from: JS[], compute: (given: JS[]) => JS): JS[] {
  const any = from.find(v => v instanceof Unknown && v.others.length > 0) as Unknown | undefined;
  return any?.others.map<JS>((_, i) => compute(from.map<JS>(v => (v instanceof Unknown && v.others.length > 0 ? v.others[i] : sampleOf(v))))) ?? [];
}

export function computedLater(op: Arith, a: JS, b: JS): JS | Empty {
  if (!(a instanceof Unknown || b instanceof Unknown) || !areSimple([a, b])) return EMPTY;
  return derived([a, b], given => (op === Arith.Add ? add(given[0], given[1]) : arithmetic(op, given[0], given[1])));
}

export function joined(parts: Gc<JS[]>): JS | Empty {
  if (!parts.some(v => v instanceof Unknown) || !parts.every(v => isPrimitive(v, "string"))) return EMPTY;
  return derived(parts, given => given.reduce<JS>((all, v) => add(all, v), ""));
}

export function lengthLater(v: JS): JS | Empty {
  return v instanceof Unknown && isPrimitive(v, "string") ? derived([v], given => (given[0] as string).length) : EMPTY;
}

const PURE = new Set<string>(
  ("abs ceil floor round trunc max min pow sqrt sign log log2 log10 imul clz32 fround Number String parseInt parseFloat isNaN isFinite isInteger isSafeInteger slice substring substr " +
    "toLowerCase toUpperCase trim trimStart trimEnd padStart padEnd charAt charCodeAt concat startsWith endsWith includes indexOf lastIndexOf toString toFixed valueOf " +
    "encodeURIComponent decodeURIComponent").split(" "),
);
/** Of the host */
export const pure = new Set<JS>();

export function calledPurely(f: JS, self: JS, args: JS[]): JS | Empty {
  if (!(f instanceof NativeFunction) || !(f.isOfLanguage ? PURE.has(f.name) : pure.has(f))) return EMPTY;
  const above = protoOfPrimitive(sampleOf(self)), isMethod = above !== null && above.getOwn(toKey(f.name)).value === f;
  if (!(isMethod || f.name === "Number" || f.name === "String" || !f.isOfLanguage || !["toString", "valueOf", "concat", "slice", "includes", "indexOf", "lastIndexOf"].includes(f.name))) return EMPTY;
  const all: Gc<JS[]> = [isMethod ? self : undefined, ...args];
  if (!all.some(v => v instanceof Unknown) || !areSimple(all)) return EMPTY;
  return derived(all, given => trusting(() => callWith(f, given[0], given.slice(1))));
}

// ── samples ──

const sampledAt: int[] = [];
const sampled: JS[] = [];

/** For one instruction */
export function putSample(code: Code, op: Op, pc: u32, base: u32, register: int, goesByType: boolean): void {
  const u = stack[base + register] as Unknown;
  if (goesByType) u.goByType();
  stack[base + register] = u.sample;
  if (writesFirst(op) && code.ops[pc + 1] === register) return;
  sampledAt.push(base + register);
  sampled.push(u);
}

export function takeSamplesBack(): void {
  for (const at of sampledAt.splice(0)) stack[at] = sampled.shift();
}

const tried = new Map<Code, int>();

function countOnResult(code: Code, from: Gc<JS[]>, ask: Own<(given: JS[]) => JS>): boolean {
  tried.set(code, (tried.get(code) ?? 0) + 1);
  if (tried.get(code)! > 2000 || !areSimple(from) || from.some(v => v instanceof Unknown && v.how === Sample.Typed)) return false;
  const answer = ask(from.map<JS>(sampleOf));
  if (otherwise(from, ask).some(other => !sameValue(other, answer))) return false;
  current().tests.push(new Test(() => sameValue(ask(from.map<JS>(found)), answer)));
  return true;
}

/** The instruction only tells which way a test comes out, and that is now counted on. */
export function isTested(code: Code, op: Op, pc: u32, base: u32): boolean {
  const ops = code.ops, first = op >= Op.Jump ? 1 : 2, a = stack[base + ops[pc + first]], next = ops[pc + first + 1];
  if (op === Op.JTrue || op === Op.JFalse || op === Op.Not) return countOnResult(code, [a], given => toBoolean(given[0]));
  const isNumber = (op >= Op.JLtI && op <= Op.JStrictNeI) || op === Op.StrictEqI || op === Op.StrictNeI;
  const isConstant = op === Op.JStrictEqK || op === Op.JStrictNeK;
  if (!(isNumber || isConstant || (op >= Op.Lt && op <= Op.StrictNe) || (op >= Op.JLt && op <= Op.JStrictNe))) return false;
  const both: Gc<JS[]> = [a, isNumber ? (next << 16) >> 16 : isConstant ? code.constants[next] : stack[base + next]];
  if ([Op.Eq, Op.Ne, Op.JEq, Op.JNe].includes(op)) return countOnResult(code, both, given => looseEquals(given[0], given[1]));
  const isOrder = (op >= Op.Lt && op <= Op.Ge) || (op >= Op.JLt && op <= Op.JNGe) || (op >= Op.JLtI && op <= Op.JNGeI);
  return countOnResult(code, both, given => (isOrder ? compare(given[0], given[1]) : strictEquals(given[0], given[1])));
}

export function isDefined(code: Code, u: Unknown): boolean | Empty {
  return countOnResult(code, [u], given => given[0] !== undefined) ? u.sample !== undefined : EMPTY;
}

/** From now on it is counted on to be its sample. */
export function pinDown(at: int): boolean {
  const u = stack[at] as Unknown;
  if (u.how !== Sample.Likely) return false;
  stack[at] = pinned(u);
  return true;
}

function pinned(u: Unknown): JS {
  const sample = u.sample;
  current().tests.push(new Test(() => sameValue(u.value, sample)));
  return sample;
}

// ── properties ──

const hidden = new Map<JSObject, Gc<Map<Key, Hidden>>>();
/** Also those that no longer are */
const hiddenKeys = new Set<Key>();

export function hidesAny(): boolean {
  return hidden.size > 0 || scattersAny();
}

export function hides(o: JSObject): boolean {
  return hidden.has(o);
}

export function hiddenIn(o: JSObject, key: Key): Hidden | undefined {
  return hidden.get(o)?.get(key);
}

function hide(o: JSObject, key: Key, u: Unknown): void {
  if (!hidden.has(o)) hidden.set(o, new Map<Key, Hidden>());
  hidden.get(o)!.set(key, new Hidden(o, key, u, current()));
  hiddenKeys.add(key);
}

/** It is about to be overwritten or deleted. */
export function reveal(o: JS, key: Key, defines: boolean): void {
  const all = o instanceof JSObject ? hidden.get(o) : undefined;
  if (all === undefined || !all.has(key)) return;
  if (all.get(key)!.by !== current() || !takesPlainly(o as JSObject, key, defines)) refuse("it overwrites what is not known");
  all.delete(key);
  if (all.size === 0) hidden.delete(o as JSObject);
}

export function pinAllIn(o: JSObject): boolean {
  const all = [...hidden.get(o)!.values()];
  if (!all.every(h => h.u.how === Sample.Likely && h.by === current())) return false;
  for (const h of all) pinned(h.u);
  return hidden.delete(o);
}

/** What a look for the property finds, if that is unknown. */
export function hiddenFor(v: JS, key: Key): JS | Empty {
  if (!hiddenKeys.has(key)) return EMPTY;
  for (let o = v instanceof JSObject ? v : protoOfPrimitive(v); o !== null && (o.flags & O.Exotic) === 0; o = o.shape.proto) {
    if (o.shape.find(key) >= 0) return hiddenIn(o, key)?.u ?? EMPTY;
  }
  return EMPTY;
}

/** An assignment makes or changes a property of the object itself, and that is all. */
function takesPlainly(o: JSObject, key: Key, defines: boolean): boolean {
  if (!(isOrdinary(o) || (o.flags & O.Callable) !== 0) || (o.flags & (O.Exotic | O.Virtual | O.Guarded)) !== 0 || typeof key === "number") return false;
  if ((o.flags & O.Lazy) !== 0) o.getOwn("prototype");
  for (let each: JSObject | null = o; each !== null; each = defines ? null : each.shape.proto) {
    const slot = each.shape.find(key);
    if ((each.flags & (O.Exotic | O.Virtual | O.Lazy)) !== 0 && !(each instanceof JSArray)) return false;
    if (slot < 0) continue;
    if ((each.shape.flagsAt(slot) & (defines ? P.Configurable : P.Writable)) === 0) return false;
    if (each === o) return true;
    break;
  }
  return (o.flags & O.Extensible) !== 0;
}

export function canHide(o: JS, key: JS, u: Unknown, defines: boolean): boolean {
  if (!(o instanceof JSObject) || key instanceof JSObject || key instanceof Unknown || !areSimple([u]) || !takesPlainly(o, toKey(key), defines)) return false;
  if ((ahead.now !== null && isOld(o)) || isBeingLookedAt() || ahead.held.has(o)) return false;
  hide(o, toKey(key), u);
  return true;
}

/** `{ ...from }`, or `Object.assign` */
export function copyHidden(to: JSObject, from: JS, without: JS[], defines: boolean): void {
  for (const each of [to, from]) mustNotScatter(each);
  if (from == null || !(hidden.has(to) || (from instanceof JSObject && hidden.has(from)))) return;
  if (!isOrdinary(from) || without.some(key => key instanceof JSObject)) refuse("it copies what is not known");
  const left = new Set<Key>(without.map<Key>(toKey));
  for (const key of from.ownKeys()) {
    const flags = from.getOwn(key).flags, u = hiddenIn(from, key)?.u;
    if ((flags & P.Enumerable) === 0 || left.has(key)) continue;
    if ((flags & P.Accessor) !== 0 || !takesPlainly(to, key, defines)) refuse("it copies what is not known");
    reveal(to, key, defines);
    if (u !== undefined && !canHide(to, keyToValue(key), u, defines)) refuse("it copies what is not known");
  }
}

/** Nothing is going to run any more. */
export function settleUnknowns(): void {
  for (const all of hidden.values()) for (const h of all.values()) h.by.hidden.push(h);
  for (const u of made) u.others.length = 0;
  for (const u of made.splice(0)) u.sample = undefined;
  forgetScattered();
  hidden.clear();
  hiddenKeys.clear();
  tried.clear();
}
