// A choice among cases that only bring constants becomes a look into a table.
import { i64, int, wrapI64 } from "dough";
import { forgetEdge, link } from "./edges.ts";
import { gatherTests } from "./flow.ts";
import { Block, Cases, Cc, fits32, Fl, Fn, Ins, insertBefore, isLimited, narrowed, Op, Ty } from "./ir.ts";
import { knownOf } from "./known.ts";
import { order, sweep } from "./order.ts";

const MOST: i64 = 512n;
const LEAST_TESTS = 4;
/** So many can be in the table though no case names them. */
const SPARE: i64 = 256n;

/** A way that does nothing but bring values to `join`, or return them. */
class Way {
  readonly key: string;

  constructor(
    readonly to: Block,
    readonly join: Block | null,
    readonly values: Ins[],
  ) {
    const kindOf = (v: Ins): string =>
      v.op === Op.Global && fits32(v.imm) ? "g" : v.isConst || (v.op === Op.FConst && v.ty <= Ty.F64) ? "c" : `${v.id}`;
    this.key = `${join?.id ?? -1} ${this.values.map(kindOf).join()}`;
  }
}

function wayBy(b: Block, to: Block): Way | null {
  for (let [from, at, steps] = [b, to, 0]; steps < 4; [from, at, steps] = [at, at.succ[0], steps + 1]) {
    const n = at.pred.indexOf(from);
    if (at.phis.length > 0)
      return new Way(
        to,
        at,
        at.phis.map(phi => phi.args[n]),
      );
    if (at.first !== at.last || at.isCold || (at.end.op !== Op.Ret && at.end.op !== Op.Jump)) return null;
    if (at.end.op === Op.Ret) return new Way(to, null, at.end.args.slice());
  }
  return null;
}

/** `entries`: null where it does not matter. */
function pick(fn: Fn, ahead: Ins, index: Ins, entries: (Ins | null)[]): Ins {
  const given = entries.map((_, k): i32 => k).filter(k => entries[k] !== null);
  const first = entries[given[0]]!;
  const other = entries.find(it => it !== null && it !== first) ?? null;
  if (other === null) return first;
  const put = (i: Ins): Ins => insertBefore(ahead, i);
  if (entries.length <= 64 && entries.every(it => it === null || it === first || it === other) && first.isInt) {
    let bits: i64 = 0n;
    for (const k of given) if (entries[k] === other) bits |= wrapI64(1n << i64(k));
    const shifted = put(fn.make2(Op.Shr, Ty.I64, fn.const(Ty.I64, bits), put(fn.make1(Op.Trunc, Ty.I32, index))));
    const bit = put(fn.make2(Op.And, Ty.I64, shifted, fn.const(Ty.I64, 1n)));
    return put(fn.make3(Op.Select, first.ty, put(fn.compare(Cc.Ne, bit, fn.const(Ty.I64, 0n))), other, first));
  }
  const step: i64 = first.isConst && given[1] === given[0] + 1 ? wrapI64(entries[given[1]]!.imm - first.imm) : 0n;
  const at = (k: int): i64 => narrowed(first.ty, wrapI64(first.imm + step * i64(k - given[0])));
  if (step !== 0n && given.every(k => entries[k]!.imm === at(k))) {
    const count = first.ty === Ty.I64 ? index : put(fn.make1(Op.Trunc, Ty.I32, index));
    return put(fn.make2(Op.Add, first.ty, put(fn.make2(Op.Mul, first.ty, count, fn.const(first.ty, step))), fn.const(first.ty, at(0))));
  }
  const it = put(fn.make1(Op.Lookup, first.ty, index));
  it.list = entries.map(v => v ?? first);
  it.x = entries.length;
  return it;
}

function replaceCases(fn: Fn, b: Block): boolean {
  const [v, cases] = [b.end.a, fn.switches[b.end.y]];
  const ways = b.succ.map(to => wayBy(b, to));
  const count = new Map<string, i32>();
  let best: Way | null = null;
  for (const it of ways) {
    if (it === null) continue;
    count.set(it.key, (count.get(it.key) ?? 0) + 1);
    if (best === null || count.get(it.key)! > count.get(best.key)!) best = it;
  }
  if (best === null || b.succ.some(to => cases.chances.length > 0 && cases.chanceOf(to) > 0.9)) return false;
  const byBlock = new Map<Block, Way>();
  for (const it of ways) if (it !== null && it.key === best.key) byBlock.set(it.to, it);
  const isOpen = cases.otherwise.first!.op !== Op.Unreachable;
  const isAll = byBlock.size + (isOpen ? 0 : 1) === b.succ.length;
  if (byBlock.size < (isAll ? 2 : 4)) return false;
  const mine = cases.to.map((_, k): i32 => k).filter(k => byBlock.has(cases.to[k]));
  let [low, high] = [cases.low[mine[0]], cases.high[mine[mine.length - 1]]];
  if (!fits32(low) || !fits32(high) || high - low >= MOST) return false;
  let named: i64 = 0n;
  for (const k of mine) named += cases.high[k] - cases.low[k] + 1n;
  if (high - low >= 64n && high - low > named * 8n) return false;
  if (isAll && low > 0n && (low <= 16n || high < 63n)) low = 0n;
  const known = knownOf(v, b);
  const coversAll = fits32(known.low) && fits32(known.high) && known.high - known.low < high - low + SPARE;
  if (isAll && isOpen && coversAll) [low, high] = [known.low < low ? known.low : low, known.high > high ? known.high : high];
  const chosen: (Way | null)[] = [];
  const rest = new Cases(cases.otherwise);
  const chanceOf = (k: int): number => cases.chances.at(k) ?? -1;
  cases.to.forEach((to, k) => void (cases.high[k] < low && rest.add(cases.low[k], cases.high[k], to, chanceOf(k))));
  for (let value = low, k = 0; value <= high; value++) {
    while (k < cases.to.length && cases.high[k] < value) k++;
    const isCase = k < cases.to.length && cases.low[k] <= value;
    const to = isCase ? cases.to[k] : cases.otherwise;
    const chance = cases.chances.length === 0 ? -1 : isCase ? chanceOf(k) / Number(cases.high[k] - cases.low[k] + 1n) : 0;
    chosen.push(byBlock.get(to) ?? null);
    if (byBlock.has(to) || (to === cases.otherwise && !isOpen)) rest.add(value, value, fn.entry, chance);
    else if (to !== cases.otherwise) rest.add(value, value, to, chance);
  }
  cases.to.forEach((to, k) => void (cases.low[k] > high && rest.add(cases.low[k], cases.high[k], to, chanceOf(k))));
  // What is left has to be simpler.
  if (!isAll && rest.to.length * 2 > cases.to.length) return false;
  const at = isAll ? b : fn.newBlock();
  rest.to = rest.to.map(to => (to === fn.entry ? at : to));
  const end = fn.make(best.join === null ? Op.Ret : Op.Jump, Ty.Void);
  if (isAll) insertBefore(b.end, end);
  else at.append(end);
  let index = insertBefore(end, fn.make2(Op.Sub, v.ty, v, fn.const(v.ty, low)));
  if (isAll && isOpen && !coversAll) {
    const last = fn.const(v.ty, high - low + 1n);
    index = insertBefore(end, fn.make3(Op.Select, v.ty, insertBefore(end, fn.compare(Cc.B, index, last)), index, last));
    chosen.push(byBlock.get(cases.otherwise)!);
  }
  if (v.ty === Ty.I32) index = insertBefore(end, fn.make1(Op.Zext, Ty.I64, index));
  const values = best.values.map((_, n) =>
    pick(
      fn,
      end,
      index,
      chosen.map(it => (it === null ? null : it.values[n])),
    ),
  );
  const stays = (to: Block): boolean => !isAll && (to === cases.otherwise || !byBlock.has(to));
  for (const to of b.succ) if (!stays(to)) forgetEdge(b, to);
  b.succ = b.succ.filter(stays);
  if (isAll) {
    b.last = end;
    end.next = null;
  } else {
    link(b, at);
    fn.switches[b.end.y] = rest;
  }
  if (best.join === null) {
    end.list = values;
    end.fl = Fl.Reads;
  } else {
    link(at, best.join);
    best.join.phis.forEach((phi, n) => void phi.args.push(values[n]));
  }
  return true;
}

/** A choice by what a table has goes by the place, if that is about as simple. Returns what it goes by. */
export function choiceByPlace(fn: Fn, b: Block): Ins {
  const [table, cases] = [b.end.a, fn.switches[b.end.y]];
  if (!table.args[0].isConst || cases.chances.length > 0) return table;
  let place = table.a.op === Op.Zext ? table.a.a : table.a;
  const count = isLimited(place) && place.c.is(i64(table.x - 1)) ? table.x - 1 : table.x;
  if (count < table.x) place = place.b;
  const ahead: i64 = place.op === Op.Add && place.b.isConst && place.b.imm <= 0n && place.b.imm > -0x40000000n ? place.b.imm : 0n;
  const now = new Cases(count < table.x ? cases.targetOf(table.args[count].imm) : cases.otherwise);
  for (let k = 0; k < count; k++) now.add(i64(k) - ahead, i64(k) - ahead, cases.targetOf(table.args[k].imm));
  if (now.to.filter(to => to !== now.otherwise).length > 2 * cases.to.length) return table;
  fn.switches[b.end.y] = now;
  return ahead === 0n ? place : place.a;
}

/** Needs what is known of the values. */
export function lookUp(fn: Fn): boolean {
  let did = false;
  const bringsConstants = (from: Block, to: Block): boolean => wayBy(from, to)?.values.some(v => v.floats) === true;
  for (const b of fn.blocks.slice()) {
    if (b.end.op === Op.Branch && b.succ.length === 2 && b.succ.some(to => bringsConstants(b, to))) {
      gatherTests(fn, b, LEAST_TESTS, bringsConstants);
      did ||= b.succ.length > 2;
    }
    if (b.end.op === Op.Switch && b.end.x === 0 && b.succ.length > 0 && replaceCases(fn, b)) did = true;
  }
  if (!did) return false;
  order(fn);
  sweep(fn);
  return true;
}
