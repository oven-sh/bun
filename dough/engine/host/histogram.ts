"use dough";
// From histogram/lib.rs and runtime/node/histogram.rs
import { alsoShared, atOnce, atomicAdd, atomicExchange, atomicLoad, clz64, compareExchange, int, mulHigh, nanoseconds } from "dough";
import { notify, sharedBytes, u64, waitFor, wrapU64 } from "dough";
import { registeredSymbol } from "../builtins/symbol.ts";
import * as E from "../index.ts";
import { JSObject, Loose, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { symCloneAs } from "../web/clone.ts";
import { Attribute } from "../web/dom-exception.ts";
import { Alarm } from "./loop.ts";
import { errorWithCode, expose, integer, invalidArgument, specificType, whenCollected } from "./system.ts";
import { grouped, validateInteger } from "./validators.ts";
import { eachGlobal, former } from "./renewal.ts";

const MOST = 0x7fffffffffffffffn;
const ALL = 0xffffffffffffffffn;
const CHUNK = 512;
const NONE = 1 << 30;

/** What the shared memory begins with. A cell for each chunk follows, and then the slots. */
const enum Cell {
  Lock,
  Highest,
  Unit,
  Half,
  Count,
  Exceeds,
  First,
  Last,
  Previous,
  Chunks,
}

function sum(a: u64, b: u64): u64 {
  return a > ALL - b ? ALL : a + b;
}

/** Bucket 0 has slots of the width `1 << unit`. Each later one has half as many, twice as wide as those before. */
class Counts {
  count: u64 = 0n;
  exceeds: u64 = 0n;
  first = NONE;
  last = 0;
  previous: u64 = 0n;
  private chunks: (BigUint64Array | null)[] = [];
  private shared: Uint8Array | null = null;
  private readonly chunkCount: int;
  private readonly slotsAt: int;

  constructor(
    readonly highest: u64,
    readonly unit: Int<0, 63>,
    readonly half: Int<0, 63>,
  ) {
    this.chunkCount = Math.trunc(this.indexOf(highest) / CHUNK) + 1;
    this.slotsAt = (Cell.Chunks + this.chunkCount + CHUNK) & ~511;
  }

  private indexOf(value: u64): int {
    const bucket = Math.max(64 - clz64(value) - (this.unit + this.half + 1), 0);
    return bucket * (1 << this.half) + int(value >> u64(bucket + this.unit));
  }

  private shiftAt(index: int): u64 {
    return u64(Math.max((index >> this.half) - 1, 0) + this.unit);
  }

  lowestAt(index: int): u64 {
    const half = 1 << this.half;
    return wrapU64(u64(index < half ? index : (index & (half - 1)) + half) << this.shiftAt(index));
  }

  highestAt(index: int): u64 {
    return this.lowestAt(index) + (wrapU64(1n << this.shiftAt(index)) - 1n);
  }

  private medianAt(index: int): u64 {
    return this.lowestAt(index) + (wrapU64(1n << this.shiftAt(index)) >> 1n);
  }

  record(value: u64, n: u64): void {
    if (value > this.highest || this.count > ALL - n) return void (this.exceeds = sum(this.exceeds, n));
    const index = this.indexOf(value);
    const shared = this.shared;
    if (shared !== null) {
      atomicExchange(shared, (Cell.Chunks + (index >> 9)) * 8, 3, 1n);
      atomicAdd(shared, (this.slotsAt + index) * 8, 3, n);
    } else {
      while (this.chunks.length < this.chunkCount) this.chunks.push(null);
      (this.chunks[index >> 9] ??= new BigUint64Array(CHUNK))[index & 511] += n;
    }
    this.count += n;
    this.first = Math.min(this.first, index);
    this.last = Math.max(this.last, index);
  }

  recordDelta(): void {
    const now = nanoseconds();
    if (this.previous > 0n) this.record(now > this.previous ? now - this.previous : 0n, 1n);
    this.previous = now;
  }

  /** Of those in use, until it returns false */
  eachSlot(visit: (index: int, n: u64) => boolean): void {
    const shared = this.shared;
    for (let c = this.first >> 9; c <= this.last >> 9; c++) {
      const chunk = shared === null ? this.chunks[c] : null;
      if (shared === null ? chunk === null : atomicLoad(shared, (Cell.Chunks + c) * 8, 3) === 0n) continue;
      for (let i = 0; i < CHUNK; i++) {
        const n = chunk !== null ? chunk[i] : atomicLoad(shared!, (this.slotsAt + c * CHUNK + i) * 8, 3);
        if (n !== 0n && !visit(c * CHUNK + i, n)) return;
      }
    }
  }

  reset(): void {
    const shared = this.shared;
    if (shared !== null) {
      this.eachSlot(index => (atomicExchange(shared, (this.slotsAt + index) * 8, 3, 0n), true));
      for (let c = this.first >> 9; c <= this.last >> 9; c++) atomicExchange(shared, (Cell.Chunks + c) * 8, 3, 0n);
    }
    this.chunks = [];
    this.count = this.exceeds = this.previous = 0n;
    this.first = NONE;
    this.last = 0;
  }

  /** In bytes */
  size(): int {
    const shared = this.shared;
    let used = 0;
    for (let c = this.first >> 9; c <= this.last >> 9; c++) {
      if (shared === null ? this.chunks[c] !== null : atomicLoad(shared, (Cell.Chunks + c) * 8, 3) !== 0n) used++;
    }
    return used === 0 ? 0 : (this.chunkCount + used * CHUNK) * 8;
  }

  min(): u64 {
    return this.count === 0n ? MOST : this.lowestAt(this.first);
  }

  max(): u64 {
    return this.count === 0n ? 0n : this.highestAt(this.last);
  }

  /** Null if it is shared, or if the sum may be too large */
  private sumOfAll(): u64 | null {
    if (this.shared !== null || mulHigh(this.max(), this.count) !== 0n) return null;
    let all = 0n;
    for (let c = this.first >> 9; c <= this.last >> 9; c++) {
      const chunk = this.chunks[c];
      if (chunk === null) continue;
      const isEven = this.half >= 9, step = wrapU64(1n << this.shiftAt(c * CHUNK));
      let median = this.medianAt(c * CHUNK);
      for (let i = 0; i < CHUNK; i++) {
        all = wrapU64(all + wrapU64(chunk[i] * (isEven ? median : this.medianAt(c * CHUNK + i))));
        median = wrapU64(median + step);
      }
    }
    return all;
  }

  mean(): number {
    const all = this.sumOfAll();
    if (all !== null) return Number(all) / Number(this.count);
    let low = 0n;
    let high = 0n;
    this.eachSlot((index, n) => {
      const more = wrapU64(this.medianAt(index) * n);
      low = wrapU64(low + more);
      high += mulHigh(this.medianAt(index), n) + (low < more ? 1n : 0n);
      return true;
    });
    if (high === 0n) return Number(low) / Number(this.count);
    const zeros = clz64(high);
    const top = wrapU64(high << u64(zeros)) | (low >> u64(64 - zeros)) | (wrapU64(low << u64(zeros)) === 0n ? 0n : 1n);
    return (Number(top) * 2 ** (64 - zeros)) / Number(this.count);
  }

  stddev(): number {
    const mean = this.mean();
    let total: number = 0;
    this.eachSlot((index, n) => {
      const deviation = Number(this.medianAt(index)) - mean;
      total += deviation * deviation * Number(n);
      return true;
    });
    return Math.sqrt(total / Number(this.count));
  }

  valueAt(percentile: number): u64 {
    const exact = (percentile / 100) * Number(this.count) + 0.5;
    const rank = exact >= Number(this.count) ? this.count : u64(Math.max(exact - (exact % 1), 1));
    if (this.shared === null && this.count > 0n) return this.highestAt(rank > this.count >> 1n ? this.fromAbove(this.count - rank) : this.fromBelow(rank));
    let seen = 0n;
    let value = 0n;
    this.eachSlot((index, n) => ((value = this.highestAt(index)), (seen += n) < rank));
    return value;
  }

  private fromBelow(rank: u64): int {
    let seen = 0n;
    for (let c = this.first >> 9; c <= this.last >> 9; c++) {
      const chunk = this.chunks[c];
      for (let i = 0; chunk !== null && i < CHUNK; i++) if ((seen = wrapU64(seen + chunk[i])) >= rank) return c * CHUNK + i;
    }
    return this.last;
  }

  /** The slot that has no more than so many above it */
  private fromAbove(most: u64): int {
    let seen = 0n;
    for (let c = this.last >> 9; c >= this.first >> 9; c--) {
      const chunk = this.chunks[c];
      for (let i = CHUNK - 1; chunk !== null && i >= 0; i--) if ((seen = wrapU64(seen + chunk[i])) > most) return c * CHUNK + i;
    }
    return this.first;
  }

  eachPercentile(visit: (percentile: number, value: u64) => void): void {
    let target: number = 0;
    let step: number = 50;
    let seen = 0n;
    this.eachSlot((index, n) => {
      seen += n;
      const reached = (100 * Number(seen)) / Number(this.count);
      while (target <= reached && target < 100) {
        visit(target, target === 0 ? this.lowestAt(index) : this.highestAt(index));
        target += step;
        step /= 2;
        if (seen === this.count) break;
      }
      return true;
    });
    visit(100, this.max());
  }

  add(other: Counts): void {
    const values: u64[] = [];
    let count = 0n;
    let exceeds = 0n;
    let previous = 0n;
    other.alone(() => {
      other.eachSlot((index, n) => (values.push(other.lowestAt(index), n), true));
      count = other.count;
      exceeds = other.exceeds;
      previous = other.previous;
    });
    this.alone(() => {
      const fits = this.count <= ALL - count;
      this.exceeds = sum(sum(this.exceeds, exceeds), fits ? 0n : count);
      for (let i = 0; fits && i + 1 < values.length; i += 2) this.record(values[i], values[i + 1]);
      if (previous > this.previous) this.previous = previous;
    });
  }

  private save(shared: Uint8Array): void {
    atomicExchange(shared, Cell.Count * 8, 3, this.count);
    atomicExchange(shared, Cell.Exceeds * 8, 3, this.exceeds);
    atomicExchange(shared, Cell.First * 8, 3, u64(this.first));
    atomicExchange(shared, Cell.Last * 8, 3, u64(this.last));
    atomicExchange(shared, Cell.Previous * 8, 3, this.previous);
  }

  /** Other threads keep out meanwhile. It must not throw. */
  alone(act: () => void): void {
    const shared = this.shared;
    if (shared === null) return act();
    atOnce(() => {
      if (compareExchange(shared, 0, 2, 0n, 1n) !== 0n) while (atomicExchange(shared, 0, 2, 2n) !== 0n) waitFor(shared, 0, 2, 2n, 10);
      this.count = atomicLoad(shared, Cell.Count * 8, 3);
      this.exceeds = atomicLoad(shared, Cell.Exceeds * 8, 3);
      this.first = int(atomicLoad(shared, Cell.First * 8, 3));
      this.last = int(atomicLoad(shared, Cell.Last * 8, 3));
      this.previous = atomicLoad(shared, Cell.Previous * 8, 3);
      act();
      this.save(shared);
      if (atomicExchange(shared, 0, 2, 0n) === 2n) notify(shared, 0, 1);
    });
  }

  share(): Uint8Array {
    if (this.shared !== null) return alsoShared(this.shared);
    const shared = sharedBytes((this.slotsAt + this.chunkCount * CHUNK) * 8);
    atomicExchange(shared, Cell.Highest * 8, 3, this.highest);
    atomicExchange(shared, Cell.Unit * 8, 3, u64(this.unit));
    atomicExchange(shared, Cell.Half * 8, 3, u64(this.half));
    this.save(shared);
    this.eachSlot((index, n) => {
      atomicExchange(shared, (Cell.Chunks + (index >> 9)) * 8, 3, 1n);
      atomicExchange(shared, (this.slotsAt + index) * 8, 3, n);
      return true;
    });
    this.chunks = [];
    const another = alsoShared(shared);
    this.shared = shared;
    return another;
  }

  static over(shared: Own<Uint8Array>): Counts {
    const small = (cell: Cell): Int<0, 63> => int(atomicLoad(shared, cell * 8, 3) & 63n);
    const counts = new Counts(atomicLoad(shared, Cell.Highest * 8, 3), small(Cell.Unit), small(Cell.Half));
    counts.shared = shared;
    return counts;
  }
}

function newCounts(lowest: u64, highest: u64, figures: int): Counts | null {
  if (lowest < 1n || highest > MOST || lowest > highest >> 1n) return null;
  const half = 31 - Math.clz32(2 * 10 ** figures - 1);
  const unit = 63 - clz64(lowest);
  return unit + half > 61 ? null : new Counts(highest, unit, half);
}

class Monitor extends Alarm {
  constructor(
    readonly counts: Counts,
    readonly resolution: number,
  ) {
    super();
  }

  ring(): void {
    this.counts.alone(() => this.counts.recordDelta());
    this.set(this.resolution);
  }
}

class Interval {
  monitor: Monitor | null = null;
  constructor(readonly resolution: number) {}

  stop(): boolean {
    const monitor = this.monitor;
    this.monitor = null;
    monitor?.silence();
    return monitor !== null;
  }

  start(counts: Counts): boolean {
    if (this.monitor !== null) return false;
    counts.alone(() => void (counts.previous = 0n));
    (this.monitor = new Monitor(counts, this.resolution)).set(this.resolution);
    return true;
  }
}

function stopWhenCollected(h: Histogram, interval: Interval): void {
  whenCollected(h, () => void interval.stop());
}

const NAMES = ["Histogram", "RecordableHistogram", "ELDHistogram"];
const enum Kind {
  Plain,
  Recordable,
  Interval,
}
let shapes: Gc<E.Shape[]> = [];
eachGlobal<Gc<E.Shape[]>>(it => former(shapes, (shapes = it)), () => []);

class Histogram extends Loose {
  constructor(
    readonly kind: Kind,
    readonly counts: Counts,
    readonly interval: Interval | null = null,
  ) {
    super(shapes[kind]);
  }

  read(what: (counts: Counts) => u64): u64 {
    let value = 0n;
    this.counts.alone(() => void (value = what(this.counts)));
    return value;
  }

  measure(what: (counts: Counts) => number): number {
    let value: number = 0;
    this.counts.alone(() => void (value = what(this.counts)));
    return value;
  }

  eachPercentile(visit: (percentile: number, value: u64) => void): void {
    const percentiles: number[] = [];
    const values: u64[] = [];
    this.counts.alone(() => this.counts.eachPercentile((percentile, value) => void (percentiles.push(percentile), values.push(value))));
    percentiles.forEach((percentile, i) => visit(percentile, values[i]));
  }

  map(isBig: boolean): JS {
    const map = new E.JSMap(realm.mapShape);
    this.eachPercentile((percentile, value) => void map.put(percentile, isBig ? E.bigFromU64(value) : Number(value)));
    return map;
  }

  valueAt(v: JS): u64 {
    if (typeof v !== "number") invalidArgument("percentile", "of type number", v);
    if (v > 0 && v <= 100) return this.read(counts => counts.valueAt(v));
    throw outOfRange('The value of "percentile" is out of range. It must be > 0 && <= 100. Received ' + grouped(v));
  }

  record(v: JS): void {
    if (v instanceof E.JSBigInt && (v.size !== 1 || v.isNegative || v.low64() > MOST)) throw outOfRange("value is out of range");
    const value = v instanceof E.JSBigInt ? v.low64() : u64(validateInteger(v, "val", 1, 9007199254740991));
    this.counts.alone(() => this.counts.record(value, 1n));
  }

  toJSON(): JS {
    const json = E.newObject();
    for (const name of ["count", "min", "max", "mean", "exceeds", "stddev"]) json.create(E.keyOfString(name), this.number(name));
    const percentiles = E.newObject();
    this.eachPercentile((percentile, value) => void percentiles.create(E.toKey(percentile), Number(value)));
    json.create("percentiles", percentiles);
    return json;
  }

  whole(name: string): u64 {
    return this.read(c => (name === "count" ? c.count : name === "min" ? c.min() : name === "max" ? c.max() : c.exceeds));
  }

  number(name: string): number {
    return name === "mean" ? this.measure(c => c.mean()) : name === "stddev" ? this.measure(c => c.stddev()) : Number(this.whole(name));
  }
}

function outOfRange(message: string): JSObject {
  return errorWithCode(realm.rangeErrorProto, "ERR_OUT_OF_RANGE", message);
}

function method(proto: JSObject, kind: Kind, name: Atom, arity: u8, body: Own<(h: Histogram, v: JS) => JS>): void {
  E.method(proto, name, arity, (self, args) => {
    if (self instanceof Histogram && (kind === Kind.Plain || self.kind === kind)) return body(self, args.at(0));
    const message = "Expected this to be instanceof " + NAMES[kind] + ", but received " + specificType(self);
    throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_THIS", message);
  });
}

function getter(proto: JSObject, name: string, get: Own<(h: Histogram) => JS>): void {
  const f = E.newNative("get " + name, 0, self =>
    self instanceof Histogram ? get(self) : E.throwType("The Histogram." + name + " getter can only be used on instances of Histogram"),
  );
  proto.append(E.keyOfString(name), new Attribute(f, undefined), P.Configurable | P.Accessor);
}

function finish(proto: JSObject, kind: Kind, last: E.JSSymbol | null, f: JS): JSObject {
  const made = E.constructor(NAMES[kind], 0, proto, (self, args, newTarget) => {
    const complaint = newTarget === undefined ? NAMES[kind] + " constructor cannot be invoked without 'new'" : "Illegal constructor";
    throw errorWithCode(realm.typeErrorProto, "ERR_ILLEGAL_CONSTRUCTOR", complaint);
  });
  if (last !== null) proto.append(last, f, P.Hidden);
  E.tag(proto, NAMES[kind]);
  shapes.push(E.rootShape(proto));
  return made;
}

function wholeOf(v: JS): u64 {
  return v instanceof E.JSBigInt ? v.low64() : u64(integer(v, "value", 0, 9007199254740991));
}

export function sizeOfHistogram(v: JS): int {
  return v instanceof Histogram ? 128 + int(v.read(counts => u64(counts.size()))) : -1;
}

export function newHistograms(inspect: JS, dispose: JS): JSObject {
  const plain = E.newProto(realm.objectProto);
  for (const name of ["count", "min", "max", "mean", "exceeds", "stddev"]) {
    getter(plain, name, h => h.number(name));
    if (name !== "mean" && name !== "stddev") getter(plain, name + "BigInt", h => E.bigFromU64(h.whole(name)));
  }
  method(plain, Kind.Plain, "percentile", 1, (h, v) => Number(h.valueAt(v)));
  method(plain, Kind.Plain, "percentileBigInt", 1, (h, v) => E.bigFromU64(h.valueAt(v)));
  getter(plain, "percentiles", h => h.map(false));
  getter(plain, "percentilesBigInt", h => h.map(true));
  method(plain, Kind.Plain, "reset", 0, h => void h.counts.alone(() => h.counts.reset()));
  method(plain, Kind.Plain, "toJSON", 0, h => h.toJSON());
  const copy = E.newNative("", 0, self =>
    self instanceof Histogram ? new Histogram(self.kind === Kind.Recordable ? self.kind : Kind.Plain, self.counts) : undefined,
  );
  plain.append(symCloneAs, copy, P.Hidden);
  const base = finish(plain, Kind.Plain, registeredSymbol("nodejs.util.inspect.custom"), inspect);

  const recordable = E.newProto(plain);
  method(recordable, Kind.Recordable, "record", 1, (h, v) => void h.record(v));
  method(recordable, Kind.Recordable, "recordDelta", 0, h => void h.counts.alone(() => h.counts.recordDelta()));
  method(recordable, Kind.Recordable, "add", 1, (h, v) => {
    if (!(v instanceof Histogram) || v.kind !== Kind.Recordable) invalidArgument("other", "an instance of RecordableHistogram", v);
    return void h.counts.add(v.counts);
  });
  finish(recordable, Kind.Recordable, null, undefined).setProto(base);

  const interval = E.newProto(plain);
  method(interval, Kind.Interval, "enable", 0, h => h.interval!.start(h.counts));
  method(interval, Kind.Interval, "disable", 0, h => h.interval!.stop());
  finish(interval, Kind.Interval, E.symDispose, dispose).setProto(base);

  const all = E.newObject();
  expose(all, "createRecordable", 3, (self, args) => {
    const counts = newCounts(wholeOf(args.at(0)), wholeOf(args.at(1)), integer(args.at(2), "figures", 1, 5));
    return counts === null ? null : new Histogram(Kind.Recordable, counts);
  });
  expose(all, "createInterval", 1, (self, args) => {
    const each = new Interval(Math.min(E.toNumber(args.at(0)), 4294967295));
    const h = new Histogram(Kind.Interval, newCounts(1000n, MOST, 3)!, each);
    stopWhenCollected(h, each);
    return h;
  });
  /** What another thread can make one of */
  expose(all, "share", 1, (self, args) => {
    const h = args.at(0) as Histogram;
    return E.arrayOf([E.newBuffer(E.Block.shared(h.counts.share(), -1)), h.kind === Kind.Recordable]);
  });
  expose(all, "over", 2, (self, args) => {
    const counts = Counts.over(alsoShared((args.at(0) as E.BufferObject).block.bytes));
    return new Histogram(args.at(1) === true ? Kind.Recordable : Kind.Plain, counts);
  });
  return all;
}

export function isHistogram(v: JS): boolean {
  return v instanceof Histogram;
}
