// Of what is cleared, only the bytes that are not overwritten before they can be read.
import { i64, int, wrapI64 } from "dough";
import type { Aliases } from "./alias.ts";
import { Block, drop, Fl, Fn, Ins, insertBefore, Op, sizeOf, Ty } from "./ir.ts";

const MOST_BYTES = 1024;
const MOST_STEPS = 1500;
const WIDEST = 16;

function baseOf(a: Ins): Ins {
  while (a.op === Op.Add && a.b.isConst) a = a.a;
  return a;
}

function offsetOf(a: Ins): i64 {
  let offset: i64 = 0n;
  for (; a.op === Op.Add && a.b.isConst; a = a.a) offset = wrapI64(offset + a.b.imm);
  return offset;
}

const staysTheSame = (base: Ins): boolean => base.op === Op.Slot || (base.op === Op.Param && (base.fl & Fl.ForResult) !== 0);

/** By byte: whether something may read the zero. */
function neededOf(aliases: Aliases, fill: Ins): Gc<Uint8Array> {
  const [size, base, start] = [int(fill.imm), baseOf(fill.a), offsetOf(fill.a)];
  const needed: Gc<Uint8Array> = new Uint8Array(0 + size);
  const arriving = new Map<Block, Gc<Uint8Array>>();
  const work: Block[] = [];
  let steps = MOST_STEPS;
  const place = (at: i64): int => (at < 0n ? 0 : at > fill.imm ? size : int(at));
  const walk = (first: Ins | null, zeros: Uint8Array): void => {
    const need = (from: int, until: int): void => {
      for (let k = from; k < until; k++) needed[k] |= zeros[k];
      zeros.fill(0, from, until);
    };
    for (let i = first; i !== null; i = i.next) {
      if (--steps < 0) return need(0, size);
      const isPlain = i.op >= Op.Load && i.op <= Op.Fill && (i.fl & Fl.Volatile) === 0;
      const length = i.op === Op.Load || i.op === Op.Store ? i64(sizeOf(i.x)) : i.imm;
      const placeOf = (a: Ins): i64 => wrapI64(offsetOf(a) + (i.op <= Op.Store ? i.imm : i64(0)) - start);
      if ((i.fl & (Fl.Reads | Fl.Volatile)) !== 0 && aliases.maySee(i, fill.a, 0n, size, 0)) {
        const from = i.op === Op.Copy ? i.b : i.a;
        if (!isPlain || (i.op !== Op.Load && i.op !== Op.Copy) || baseOf(from) !== base) return need(0, size);
        need(place(placeOf(from)), place(placeOf(from) + length));
      }
      if (isPlain && i.op !== Op.Load && baseOf(i.a) === base) {
        zeros.fill(0, place(placeOf(i.a)), place(placeOf(i.a) + length));
        if (!zeros.includes(1)) return;
      }
      if (i.next !== null) continue;
      if (!staysTheSame(base)) return need(0, size);
      for (const s of i.block.succ) {
        const known = arriving.get(s);
        if (known === undefined) arriving.set(s, zeros.slice());
        else if (zeros.every((it, k) => it <= known[k])) continue;
        else for (let k = 0; k < size; k++) known[k] |= zeros[k];
        if (!work.includes(s)) work.push(s);
      }
    }
  };
  walk(fill.next, new Uint8Array(0 + size).fill(1));
  while (work.length > 0) {
    const next = work.reduce<Block>((x, y) => (x.order < y.order ? x : y), work[0]);
    work.splice(work.indexOf(next), 1);
    walk(next.first, arriving.get(next)!.slice());
  }
  return needed;
}

/** What clears a part of it once more. Few wide stores do for all. */
function dropRepeats(aliases: Aliases, fill: Ins): void {
  const [size, base, start] = [int(fill.imm), baseOf(fill.a), offsetOf(fill.a)];
  const zeros = new Uint8Array(0 + size).fill(1);
  for (let [i, steps] = [fill.next, MOST_STEPS]; i !== null && steps > 0; steps--) {
    const [it, next]: [Ins, Ins | null] = [i, i.next];
    i = next;
    if (!it.writes || !aliases.mayChange(it, fill.a, 0n, size, 0)) continue;
    const isPlain = it.op >= Op.Store && it.op <= Op.Fill && (it.fl & (Fl.Volatile | Fl.Once)) === 0;
    if (!isPlain || baseOf(it.a) !== base || (it.op === Op.Store && (it.fl & Fl.Reads) !== 0)) return;
    const from = wrapI64(offsetOf(it.a) + (it.op === Op.Store ? it.imm : i64(0)) - start);
    const until = from + (it.op === Op.Store ? i64(sizeOf(it.x)) : it.imm);
    if (from < 0n || until > fill.imm) return;
    const clears = it.op === Op.Fill ? it.x === 0 : it.op === Op.Store && it.b.is(0n);
    if (clears && !zeros.subarray(int(from), int(until)).includes(0)) drop(it);
    else if (!clears) zeros.fill(0, int(from), int(until));
  }
}

function trim(fn: Fn, aliases: Aliases, fill: Ins): void {
  const size = int(fill.imm);
  const needed = neededOf(aliases, fill);
  // Where each piece starts and ends.
  const pieces: int[] = [];
  for (let at = needed.indexOf(1); at >= 0; at = needed.indexOf(1, at + WIDEST)) {
    if (!staysTheSame(baseOf(fill.a))) at &= -8;
    pieces.push(at, at + needed.subarray(at, at + WIDEST).lastIndexOf(1) + 1);
  }
  if (pieces.length * WIDEST >= size * 2) return;
  for (let k = 0; k < pieces.length; k += 2) {
    const least = pieces[k + 1] - pieces[k];
    const length = pieces.length > 2 || least > 8 ? WIDEST : least > 4 ? 8 : least > 1 ? 4 : 1;
    const at = insertBefore(fill, fn.make2(Op.Add, Ty.I64, fill.a, fn.const(Ty.I64, i64(Math.min(pieces[k], size - length)))));
    const it = insertBefore(fill, fn.make1(Op.Fill, Ty.Void, at));
    it.imm = i64(length);
    it.fl = fill.fl;
    at.uses = 1;
    fill.a.uses++;
  }
  drop(fill);
}

export function trimFills(fn: Fn, aliases: Aliases): void {
  for (const b of fn.blocks) {
    for (let i = b.isCold ? null : b.first; i !== null;) {
      const it: Ins = i;
      i = it.next;
      if (it.op !== Op.Fill || it.x !== 0 || (it.fl & Fl.Volatile) !== 0 || it.imm < i64(WIDEST) || it.imm > i64(MOST_BYTES)) continue;
      dropRepeats(aliases, it);
      i = it.next;
      trim(fn, aliases, it);
    }
  }
}
