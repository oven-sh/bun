"use dough";
// `heapStats()`
import { bitFor, census, stageOf, Way } from "dough";
import * as E from "../index.ts";
import { Closure, JSObject, Loose, O, P, realm, Shape } from "../index.ts";
import { sizeOfDigestToCome } from "./crypto.ts";
import { isNative } from "./inspect-names.ts";
import { Ticks } from "./loop.ts";
import { eachClassInReserve, eachInReserve, whatIsSpare } from "./reserve.ts";
import { getReady, nameOf, nameOfOther, Sort, sortOf } from "./survey.ts";
import { bytesLeft, countAnew, wasJustCollected } from "./usage.ts";

class Counts {
  private readonly all = new Map<string, int>();
  private last = "";
  private run: int = 0;
  total: int = 0;

  add(name: string, count: int): void {
    this.total += count;
    if (name !== this.last) this.settle(name);
    this.run += count;
  }

  private settle(next: string): void {
    if (this.run !== 0) this.all.set(this.last, (this.all.get(this.last) ?? 0) + this.run);
    this.last = next;
    this.run = 0;
  }

  of(name: string): int {
    this.settle("");
    return this.all.get(name) ?? 0;
  }

  /** The largest first */
  object(): JSObject {
    this.settle("");
    const names = [...this.all.keys()].filter(name => this.all.get(name)! > 0);
    names.sort((a, b) => this.all.get(b)! - this.all.get(a)! || (a < b ? -1 : 1));
    const o = new E.PlainObject(realm.objectShape.asDict(realm.objectProto), names.length);
    for (const name of names) o.create(E.keyOfString(name), this.all.get(name)!);
    return o;
  }
}

let ofShape: u8 = 0;
let ofCode: u8 = 0;

class Tally {
  readonly counts = new Counts();
  readonly kept = new Counts();
  extra: int = 0;
  toCome: int = 0;
  private compiled: int = 0;
  private readonly names = new Map<Shape, string>();
  private readonly running = new Set<JSObject | null>();
  private readonly isSpare = whatIsSpare();

  constructor() {
    for (let depth = 0; depth <= E.vm.depth; depth++) this.running.add(E.frames[depth] ?? null);
  }

  private many(first: unknown, count: int, size: int): Way {
    if (first instanceof Ticks) return Way.Ends;
    const sort = sortOf(first);
    if (sort === Sort.Object || sort === Sort.Function || sort === Sort.Supply) return Way.Matters;
    if (sort === Sort.Code) return Way.Counts;
    if (sort === Sort.Part || sort === Sort.String) this.extra += count * size;
    if (first instanceof E.Module || (sort > Sort.Internal && sort !== Sort.Realm)) this.counts.add(nameOfOther(first, sort), count);
    return sort <= Sort.Internal && !(first instanceof E.Resumable) ? Way.LeadsOn : Way.Ends;
  }

  /** Empty if it is under construction */
  private nameOf(v: unknown, filled: u8): string {
    if (!(v instanceof JSObject)) return v === undefined ? "" : nameOfOther(v, Sort.Supply);
    const isReady = v instanceof Loose ? (filled & ofShape) !== 0 : (v as E.Fitted).spill !== null || E.knownStages[stageOf(v)] !== null;
    return isReady ? nameOf(v, (filled & ofCode) !== 0, this.names) : "";
  }

  private code(code: E.Code, count: int): void {
    this.counts.add(nameOfOther(code, Sort.Code), count);
    if (code.ops.length > 0 && !code.isProgram && !code.source.isNative) this.compiled += count;
  }

  private one(v: unknown, filled: u8): void {
    if (v instanceof E.Code) return this.code(v, 1);
    const name = this.nameOf(v, filled);
    if (name === "") return;
    this.counts.add(name, 1);
    this.toCome += sizeOfDigestToCome(v);
  }

  private held(v: unknown, filled: u8): void {
    const name = this.nameOf(v, filled);
    if (name === "" || (v instanceof Closure && ((filled & ofCode) === 0 || this.isSpare(v.code.source)))) return;
    if (v instanceof JSObject && ((v.flags & O.IsProto) !== 0 || isNative(v) || this.running.has(v) || v === realm.global)) return;
    this.kept.add(name, 1);
  }

  /** Whether nothing has come between */
  take(isThorough: boolean, first: () => void): boolean {
    const one = (v: unknown, filled: u8, isHeld: boolean): void => (isHeld ? this.held(v, filled) : this.one(v, filled));
    return census(isThorough, first, (v, count, size) => this.many(v, count, size), one);
  }

  setAside(): void {
    eachInReserve(spare => (spare instanceof Closure ? this.counts.add(nameOf(spare, true, this.names), -1) : this.code(spare, -1)));
    this.counts.add("FunctionCodeBlock", this.compiled);
    eachClassInReserve((name, count) => this.counts.add(name, -count));
  }
}

/** `first` runs after the collection. */
export function statistics(sample: Closure, first: () => void): JSObject {
  ofShape ||= bitFor(sample, sample.ownShape);
  ofCode ||= bitFor(sample, sample.code);
  const isThorough = !wasJustCollected();
  getReady(isThorough);
  let left: int = 0;
  const begin = (): void => (countAnew(isThorough), first(), void (left = bytesLeft()));
  let all = new Tally();
  for (let tries = 0; !all.take(isThorough, begin) && tries < 2; tries++) all = new Tally();
  all.setAside();
  all.kept.add("GlobalObject", 1);
  const o = E.objectWith("objectTypeCounts", all.counts.object());
  o.append("protectedObjectTypeCounts", all.kept.object(), P.All);
  o.append("heapSize", left + all.toCome, P.All);
  o.append("heapCapacity", left + all.toCome, P.All);
  o.append("extraMemorySize", Math.min(all.extra, left) + all.toCome, P.All);
  o.append("objectCount", all.counts.total, P.All);
  o.append("protectedObjectCount", all.kept.total, P.All);
  o.append("globalObjectCount", all.counts.of("GlobalObject"), P.All);
  o.append("protectedGlobalObjectCount", 1, P.All);
  return o;
}
