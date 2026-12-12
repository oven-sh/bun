import { fullGC, heapStats } from "bun:jsc";
import { EventEmitter } from "node:events";

class Span {
  lo: number;
  hi: number;
  constructor(lo: number, hi: number) {
    this.lo = lo;
    this.hi = hi;
  }
  plus(other: Span) {
    return new Span(this.lo + other.lo, this.hi + other.hi);
  }
  width() {
    return this.hi - this.lo;
  }
}
class Flag {
  isSet = false;
}

// The compiler loses sight of the objects here, and sees none of the changes below.
const emitter = new EventEmitter();
function unseen(value: unknown): any {
  let result;
  emitter.once("value", given => (result = given));
  emitter.emit("value", value);
  return result;
}

const spans = [new Span(0.5, 1.5), new Span(2.5, 3.5)];
// Only one thread has each list, so no loop holds one.
function listOf(length: number) {
  const list: Span[] = [];
  for (let i = 0; i < length; i++) list.push(spans[i & 1]);
  return list;
}
const receiver = new Span(4.5, 5.5);
const flag = new Flag();
const scans = new Int32Array(new SharedArrayBuffer(4));

// Each counts the turns that give the first answer although the flag is set.
function scanSums(a: Span, list: Span[]) {
  let late = 0;
  for (const b of list) {
    const isSet = flag.isSet;
    const width = a.plus(b).width() * a.width();
    if (width !== 2 && width !== 6) throw new Error(`found ${width}`);
    if (width === 2 && isSet) late++;
  }
  return late;
}
function scanFields(a: Span, list: Span[]) {
  let late = 0;
  for (const b of list) {
    const isSet = flag.isSet;
    const width = a.hi - a.lo + b.width();
    if (width !== 2 && width !== 3) throw new Error(`found ${width}`);
    if (width === 2 && isSet) late++;
  }
  return late;
}
function scanWidths(a: Span, list: Span[]) {
  let late = 0;
  for (const b of list) {
    const isSet = flag.isSet;
    if (a.width() === b.width() && isSet) late++;
  }
  return late;
}
function scanClasses(a: Span, list: Span[]) {
  let late = 0;
  for (const b of list) {
    const isSet = flag.isSet;
    if (a instanceof Span && b.width() === 1 && isSet) late++;
  }
  return late;
}
function scanNames(a: Span, list: Span[]) {
  let late = 0;
  for (const b of list) {
    const isSet = flag.isSet;
    if (!("added" in a) && b.width() === 1 && isSet) late++;
  }
  return late;
}

function race(scan: (a: Span, list: Span[]) => number, change: (a: any) => unknown) {
  const a = unseen(receiver);
  const reader = new Thread(() => {
    const list = listOf(200_000);
    let late = 0;
    for (let isLast = false; !isLast;) {
      isLast = flag.isSet;
      Atomics.add(scans, 0, 1);
      late += scan(a, list);
    }
    return late;
  });
  const writer = new Thread(() => {
    while (Atomics.load(scans, 0) < 3);
    // Lets the reader get into its loop.
    for (let i = 0; i < 20_000; i++) Atomics.load(scans, 0);
    change(a);
    Atomics.add(scans, 0, 1);
    flag.isSet = true;
  });
  const late = reader.join();
  writer.join();
  // Plain reads are not ordered, so the flag may be seen somewhat before the change.
  if (late > 4096) throw new Error(`${late} turns have missed the change`);
}

function sumByLoop(list: Span[]) {
  let sum = 0;
  for (const a of list) for (const b of list) sum += a.plus(b).width() * a.width();
  return sum;
}
function sumOfFields(list: Span[]) {
  let sum = 0;
  for (const a of list) for (const b of list) sum += new Span(a.lo * b.lo, a.hi * b.hi).plus(b).width();
  return sum;
}

function countOlderValues(a: Span, list: Span[]) {
  let older = 0;
  for (const b of list) {
    const first = a.width();
    const second = b.width();
    if (a.width() < second && first > 0) older++;
  }
  return older;
}

const cases: Record<string, () => void> = {
  temporariesAreNotAllocated() {
    const sums = () => sumByLoop(listOf(100)) + sumOfFields(listOf(100));
    const countCells = () => Object.values(heapStats().objectTypeCounts).reduce((sum, count) => sum + count, 0);
    const expected = new Thread(sums).join();
    fullGC();
    const before = countCells();
    const found = sums();
    const allocated = countCells() - before;
    if (found !== expected || allocated > 2_000) throw new Error(`${found}, with ${allocated} objects`);
  },
  methodIsReplaced: () =>
    race(scanSums, () => Reflect.set(unseen(Span.prototype), unseen("plus"), () => new Span(0, 6))),
  methodIsShadowed: () => race(scanSums, a => (a.width = () => 3)),
  prototypeIsReplaced: () => race(scanWidths, a => Object.setPrototypeOf(a, { width: () => 3 })),
  classIsLeft: () => race(scanClasses, a => Object.setPrototypeOf(a, null)),
  nameIsAdded: () => race(scanNames, a => (a.added = true)),
  fieldIsStored: () => race(scanFields, a => (a.hi = 6.5)),
  fieldGetsOtherType: () => race(scanFields, a => Reflect.set(a, unseen("hi"), "6.5")),
  fieldBecomesAccessor: () => race(scanFields, a => Object.defineProperty(a, unseen("hi"), { get: () => 6.5 })),
  fieldIsDeleted: () => race(scanWidths, a => Reflect.deleteProperty(a, unseen("hi"))),
  readUnderOtherName() {
    const a = unseen(spans[0]);
    const writer = new Thread(() => {
      while (!flag.isSet) a.hi++;
    });
    const list = listOf(200_000);
    while (a.hi < 2);
    let older = 0;
    for (let i = 0; i < 20; i++) older += countOlderValues(a, list);
    flag.isSet = true;
    writer.join();
    if (older) throw new Error(`${older} reads gave an older value`);
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
