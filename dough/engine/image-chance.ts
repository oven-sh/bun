"use dough";
// Random numbers. A process that cannot go on draws the same ones again, so it makes no difference what has been counted on. See image.ts.
import { EMPTY } from "dough";
import { registersRead } from "./foresee-forms.ts";
import { checkRegExp, newRegExp, patternOf, RegExpObject } from "./index.ts";
import { ahead, current, isBeingLookedAt, isOld, isOrdinary, JSObject, Op, P, realm, refuse, Sample, stack, toKey, unknown, Unknown, Unknowns } from "./index.ts";
import type { Code, JS, Key } from "./index.ts";

let state: int = 1;

function nextSample(): number {
  const next = (): int => (state = 0 + ((state * 48271) % 2147483647));
  return (next() + next() / 2147483647) / 2147483647;
}

export function byChance(): Unknown {
  const u = unknown(nextSample(), Sample.Close, () => Math.random());
  for (let i = 0; i < 12; i++) u.others.push(nextSample());
  return u;
}

function isIndex(v: JS): boolean {
  return typeof v === "number" && v >= 0 && v < 2147483648 && Math.trunc(v) === v;
}

/** It has been made of samples, which nothing may get to see. */
export abstract class Makeshift {
  readonly by: Unknowns = current();

  /** Once the values are known */
  abstract isAlike(): boolean;
  abstract putRight(): void;

  /** By this name */
  shows(key: Key): boolean {
    return false;
  }
}

class Draft extends Makeshift {
  constructor(
    private readonly o: RegExpObject,
    private readonly source: Unknown,
  ) {
    super();
  }

  isAlike(): boolean {
    return checkRegExp(this.source.value as string, this.o.pattern.flagText) === null;
  }

  putRight(): void {
    this.o.changeTo(patternOf(this.source.value as string, this.o.pattern.flagText));
  }
}

/** A table of hashes */
class Scattered extends Makeshift {
  readonly keys = new Map<Key, Gc<Unknown[]>>();
  readonly known = new Set<Key>();

  constructor(private readonly o: JSObject) {
    super();
    for (const key of o.ownKeys()) if (typeof key === "number") this.known.add(key);
  }

  /** The same keys are the same. */
  isAlike(): boolean {
    const seen = new Set<Key>(this.known);
    for (const all of this.keys.values()) {
      const key = all[0].value;
      if (!isIndex(key) || seen.has(toKey(key)) || all.some(u => u.value !== key)) return false;
      seen.add(toKey(key));
    }
    return true;
  }

  putRight(): void {
    const o = this.o, keys: Key[] = [], values: JS[] = [];
    for (const [sample, all] of this.keys) {
      const slot = o.shape.find(sample);
      if (slot < 0) continue;
      keys.push(toKey(all[0].value));
      values.push(o.slot(slot));
      o.remove(slot);
    }
    for (let i = 0; i < keys.length; i++) o.append(keys[i], values[i], P.All);
  }
}

const scattered = new Map<JS, Makeshift>();

export function isOnlyFor(o: JSObject, made: Makeshift): void {
  if (isBeingLookedAt() || ahead.held.has(o)) refuse("it is being looked at");
  scattered.set(o, made);
  current().scattered.push(made);
}

/** `new RegExp(source, flags)` */
export function patternLater(f: JS, args: JS[]): JS | Empty {
  const source = args.at(0), flags = args.at(1) === undefined ? "" : args.at(1);
  if (!(source instanceof Unknown) || f !== realm.intrinsic("RegExp") || typeof flags !== "string" || typeof source.sample !== "string") return EMPTY;
  if (source.how === Sample.Typed || checkRegExp(source.sample, flags) !== null) return EMPTY;
  const made = newRegExp(patternOf(source.sample, flags)) as RegExpObject;
  source.goByType();
  isOnlyFor(made, new Draft(made, source));
  return made;
}

export function scattersAny(): boolean {
  return scattered.size > 0;
}

export function forgetScattered(): void {
  scattered.clear();
}

export function isMakeshift(v: JS): boolean {
  return scattered.has(v);
}

export function mustNotScatter(v: JS): void {
  for (let o = v instanceof JSObject ? v : null; o !== null; o = o.shape.proto) if (scattered.has(o)) refuse("it shows what is not known");
}

function hasOnlyOwnIndices(o: JSObject): boolean {
  for (let above = o.shape.proto; above !== null; above = above.shape.proto) {
    if (!(isOrdinary(above) || above === realm.objectProto) || above.shape.hasIndices || scattered.has(above)) return false;
  }
  return true;
}

/** The registers of the object and of the key, or none */
function operands(code: Code, op: Op, pc: u32): int[] {
  const [a, b, c, d] = [1, 2, 3, 4].map(i => code.ops[pc + i]);
  if (op === Op.GetElem || op === Op.Delete) return [b, c];
  if (op === Op.SetElem || op === Op.InitElem || op === Op.DefineMethod) return [a, b];
  if (op === Op.GetKeyed) return [b, d];
  return op === Op.SetKeyed || op === Op.InitKeyed ? [a, d] : op === Op.In ? [c, b] : [];
}

/** The value in that register is only a key of such a table. */
export function scatters(code: Code, op: Op, pc: u32, base: u32, register: int): boolean {
  const both = operands(code, op, pc), u = stack[base + register] as Unknown;
  if (both.length === 0) return false;
  const [object, key] = both;
  if (key !== register || op === Op.DefineMethod || registersRead(code, pc).filter(r => r === key).length > 1) return false;
  if (u.others.length === 0 || ![u.sample, ...u.others].every(isIndex)) return false;
  const o = stack[base + object], sample = toKey(u.sample);
  if (!isOrdinary(o) || !hasOnlyOwnIndices(o) || (ahead.now !== null && isOld(o))) return false;
  if (!scattered.has(o)) isOnlyFor(o, new Scattered(o));
  const s = scattered.get(o);
  if (!(s instanceof Scattered) || s.by !== current() || s.known.has(sample)) return false;
  if (!s.keys.has(sample)) s.keys.set(sample, []);
  s.keys.get(sample)!.push(u);
  return true;
}

function usesIndex(v: JS, key: Key): void {
  const s = scattered.get(v);
  if (s?.shows(key) === true) mustNotScatter(v);
  if (typeof key !== "number") return;
  if (!(s instanceof Scattered) || s.by !== current() || s.keys.has(key)) return mustNotScatter(v);
  s.known.add(key);
}

/** A key that is known */
export function noteIndex(code: Code, op: Op, pc: u32, base: u32): void {
  const ops = code.ops, both = operands(code, op, pc);
  if (op === Op.GetProp) return usesIndex(stack[base + ops[pc + 2]], code.caches[ops[pc + 3]].key);
  if (op === Op.SetProp || op === Op.InitProp || op === Op.DefineProp) return usesIndex(stack[base + ops[pc + 1]], code.caches[ops[pc + 2]].key);
  if (both.length === 0) return;
  const o = stack[base + both[0]], key = stack[base + both[1]];
  if (key instanceof JSObject) mustNotScatter(o);
  else if (!(key instanceof Unknown)) usesIndex(o, toKey(key));
}
