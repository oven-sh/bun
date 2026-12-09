// Vectors that are put together from integers.
import { i64, int, u64, wrapI64, wrapU64 } from "dough";
import { Fl, fits32, Fn, Ins, insertBefore, narrowed, Op, sizeOf, Ty, unlink, unsignedOf, valueOf } from "./ir.ts";
import { lowBits } from "./known.ts";
import { extracting, Shape } from "./lanes.ts";
import { Code } from "./machine.ts";
import type { Pass } from "./pass.ts";

const FEW = 3;
const MOST_STEPS = 60;

/** How many bytes it puts in, or zero. */
function sizeIn(v: Ins): int {
  if (v.op !== Op.Lanes || v.ty !== Ty.V128) return 0;
  const [opcode, usual] = [v.x & 0x3ff, (v.x & Code.Wide) !== 0 ? 8 : 4];
  if (v.n === 1) return opcode === 0x16e && v.y === 0 && v.imm === 0n && v.a.isInt ? usual : 0;
  if (v.n !== 2 || v.y !== (Shape.Imm8 | Shape.Inserts)) return 0;
  return opcode === 0x320 ? 1 : opcode === 0x1c4 ? 2 : opcode === 0x322 ? usual : 0;
}
const numberOf = (v: Ins): Ins => (v.n === 1 ? v.a : v.b);
const below = (fn: Fn, v: Ins): Ins => (v.n === 1 ? fn.float(Op.FConst, Ty.V128, 0, 0n) : v.a);
const isKnown = (v: Ins): boolean => v.op === Op.FConst || v.op === Op.Undef;
const placeOf = (v: Ins): int => Math.imul(int(v.imm & 15n), sizeIn(v)) & 15;
const bytes = (at: int, size: int): int => ((1 << size) - 1) << at;
const bytesOf = (v: Ins): int => bytes(placeOf(v), sizeIn(v));

/** The constant `v` with the number that `i` puts in */
function withNumber(fn: Fn, v: Ins, i: Ins): Ins {
  const halves: i64[] = v.op === Op.Undef ? [0n, 0n] : [v.imm, v.x === 0 ? v.imm : fn.uppers[v.x]];
  const [half, by] = [placeOf(i) >> 3, u64((placeOf(i) & 7) * 8)];
  const mask = lowBits(sizeIn(i) * 8);
  const it = wrapI64((wrapU64(halves[half]) & ~(mask << by)) | ((wrapU64(i.b.imm) & mask) << by));
  return half === 0 ? fn.vector(it, halves[1]) : fn.vector(halves[0], it);
}

/** `i` puts back what has been taken from the same place. */
function putsBack(i: Ins, into: Ins): boolean {
  const it = i.b;
  if (it.op === Op.Bitcast) return it.a === into && i.imm === 0n && sizeOf(it.ty) === sizeIn(i);
  return (
    it.op === Op.Lanes && it.a === into && it.x === extracting(sizeIn(i)) && it.y === (Shape.Imm8 | Shape.Extracts) && it.imm === i.imm
  );
}

const startOf = (part: Ins): i64 => numberOf(part).imm - i64(placeOf(part));

/** The parts that are being copied from where the last byte is */
function copiedAmong(parts: Ins[]): Ins[] {
  const last = parts.find(it => (bytesOf(it) & 0x8000) !== 0)!;
  return parts.filter(it => {
    const v = numberOf(it);
    if (v.op !== Op.Load || sizeOf(v.x) !== sizeIn(it) || v.y !== 0 || v.uses !== 1 || v.writes) return false;
    return (v.fl & (Fl.Once | Fl.Volatile | Fl.Fixed)) === 0 && v.a === numberOf(last).a && startOf(it) === startOf(last);
  });
}

/** With the first and the last byte, all between them can be read. */
function loadedAtOnce(p: Pass, all: Ins[]): Ins | null {
  if (all.length < 2 || !all.some(it => (bytesOf(it) & 0x8000) !== 0) || !all.some(it => placeOf(it) === 0)) return null;
  const left = new Set(all.map(numberOf));
  let [at, found]: [Ins | null, Ins | null] = [p.cursor, null];
  for (let steps = 0; at !== null && left.size > 0 && steps < MOST_STEPS; at = at.prev, steps++) {
    if (left.delete(at)) found ??= at;
    else if (found !== null && at.writes) return null;
  }
  return left.size > 0 ? null : insertBefore(found!, p.fn.load(Ty.V128, found!.a, startOf(all[0]), 0));
}

/** What a later one covers is left out, and constants are put in ahead. */
export function withoutCovered(p: Pass, i: Ins): Ins {
  if (sizeIn(i) === 0) return i;
  if (putsBack(i, i.a)) return i.a;
  const low = sizeIn(i) === 8 && i.imm === 1n ? insertedAt(i.a, 0, 8) : null;
  if (low?.op === Op.Bitcast && low!.a.ty === Ty.V128 && putsBack(i, low!.a)) return low!.a;
  const kept = [i];
  let [covered, size, v, isLess] = [bytesOf(i), sizeIn(i), i.a, false];
  for (; sizeIn(v) > 0 && v.uses === 1; v = below(p.fn, v)) {
    if ((bytesOf(v) & ~covered) === 0) isLess = true;
    else {
      kept.push(v);
      size += sizeIn(v);
    }
    covered |= bytesOf(v);
  }
  const copied = covered === 0xffff && size === 16 ? copiedAmong(kept) : [];
  const whole = loadedAtOnce(p, copied);
  const goesAhead = whole === null && i.b.isConst && isKnown(v) && kept.every(it => it === i || (bytesOf(it) & bytesOf(i)) === 0);
  if (!isLess && !goesAhead && whole === null) return i;
  v = whole ?? (goesAhead ? withNumber(p.fn, v, i) : v);
  for (const it of kept.toReversed()) {
    if (whole !== null ? copied.includes(it) : goesAhead && it === i) continue;
    const again = p.fn.make2(Op.Lanes, Ty.V128, v, numberOf(it));
    [again.x, again.y, again.imm] = [it.n === 1 ? (it.x & ~0x3ff) | 0x322 : it.x, i.y, it.imm];
    v = p.value(again);
  }
  return v;
}

/** The integer that has been put just there, or null. */
export function insertedAt(v: Ins, at: int, size: int): Ins | null {
  while (sizeIn(v) > 0 && v.n === 2 && (bytesOf(v) & bytes(at, size)) === 0) v = v.a;
  return size >= 4 && sizeIn(v) === size && placeOf(v) === at ? numberOf(v) : null;
}

/** The parts are stored one by one. */
export function storeParts(fn: Fn, store: Ins): void {
  if (store.x !== Ty.V128 || (store.fl & (Fl.Once | Fl.Volatile)) !== 0 || !fits32(store.imm + 16n)) return;
  const parts: Ins[] = [];
  let [covered, v] = [0, store.b];
  for (; sizeIn(v) >= 4 && v.uses <= FEW; v = below(fn, v)) {
    if ((bytesOf(v) & ~covered) !== 0) parts.push(v);
    covered |= bytesOf(v);
  }
  if (parts.length === 0 || parts.length > 4 || (covered !== 0xffff && !isKnown(v))) return;
  const put = (at: int, size: int, value: Ins): void =>
    void (insertBefore(store, fn.store(unsignedOf(size), store.a, store.imm + i64(at), value, store.y)).fl = store.fl & ~Fl.Aligned);
  for (let at = 0; at < 16 && v.op === Op.FConst;) {
    const size = (at & 7) === 0 && (covered & bytes(at, 8)) === 0 ? 8 : 4;
    const half = at < 8 || v.x === 0 ? v.imm : fn.uppers[v.x];
    const ty = valueOf(unsignedOf(size));
    if ((covered & bytes(at, size)) === 0) put(at, size, fn.const(ty, narrowed(ty, wrapI64(half >> i64((at & 7) * 8)))));
    at += size;
  }
  for (const it of parts.toReversed()) put(placeOf(it), sizeIn(it), numberOf(it));
  unlink(store);
}
