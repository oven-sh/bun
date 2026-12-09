// Objects in the frame that are never needed at the same time get the same place.
import { i64 } from "dough";
import { rootOf } from "./alias.ts";
import { Place } from "./build.ts";
import { Block, eachOperand, Fl, Fn, Ins, Op, Ty } from "./ir.ts";
import { sweep } from "./order.ts";

const enum Way {
  Writes,
  Reads,
  Fills,
}

function wayOf(fn: Fn, i: Ins, slot: Ins): Way {
  const isIt = (v: Ins): boolean => v.ty === Ty.I64 && rootOf(v) === slot;
  if (i.op === Op.Store && (i.fl & Fl.Reads) === 0) return Way.Writes;
  if (i.op === Op.Copy && isIt(i.b)) return Way.Reads;
  if (i.op === Op.Copy || i.op === Op.Fill) return i.a === slot && i.imm >= i64(fn.slots[slot.x].size) ? Way.Fills : Way.Writes;
  if (i.op !== Op.Call) return Way.Reads;
  const places = fn.sites[i.y].places;
  if (i.args.some((v, k) => isIt(v) && (places[k] & Place.Fills) === 0)) return Way.Reads;
  return i.args.includes(slot) && !fn.slots[slot.x].hasParts ? Way.Fills : Way.Writes;
}

/** By block: the first in the order that can be reached from it. */
function earliestFrom(fn: Fn): Gc<Int32Array> {
  const found: Gc<Int32Array> = new Int32Array(fn.blocks.length);
  found.fill(-1);
  for (const b of fn.blocks) {
    const work = [b];
    while (work.length > 0) {
      const it = work.pop()!;
      if (found[it.order] >= 0) continue;
      found[it.order] = b.order;
      work.push(...it.pred);
    }
  }
  return found;
}

/** Needs the order, and to know what escapes. */
export function shareSlots(fn: Fn): void {
  const count = fn.slots.length;
  if (count < 2) return;
  const users = fn.slots.map((): Ins[] => []);
  const isAlone = fn.slots.map(it => it.escapes || it.incoming >= 0 || it.outgoing >= 0);
  const [first, last] = [new Int32Array(count), new Int32Array(count)];
  const start = new Int32Array(fn.blocks.length + 1);
  let at = 0;
  for (const b of fn.blocks) {
    start[b.order] = at;
    for (let i = b.first; i !== null; i = i.next, at++) {
      const user = i;
      if (i.op === Op.Add) continue;
      eachOperand(i, v => {
        const root = v.ty === Ty.I64 ? rootOf(v) : v;
        if (root.op !== Op.Slot || users[root.x].at(-1) === user) return;
        if (users[root.x].push(user) === 1) first[root.x] = at;
        last[root.x] = at;
        isAlone[root.x] ||= user.op === Op.Cmp || (user.fl & Fl.Volatile) !== 0;
      });
    }
  }
  start[fn.blocks.length] = at;
  const all = users.map((_, k): int => k).filter(k => !isAlone[k] && users[k].length > 0);
  if (all.length < 2) return;
  // By block, for the slot at hand: it has been written on some way to the start, it is filled, it is needed at the start.
  const [written, filled, needed] = [new Int32Array(at), new Int32Array(at), new Int32Array(at)];
  const earliest = earliestFrom(fn);
  let steps = fn.values * 30 + 10000;
  for (const k of all) {
    const [slot, stamp] = [fn.float(Op.Slot, Ty.I64, k, 0n), k + 1];
    const [ahead, back]: [Block[], Block[]] = [[], []];
    for (const i of users[k]) {
      const way = wayOf(fn, i, slot);
      if (way === Way.Fills) filled[i.block.order] = stamp;
      else if (way === Way.Reads && filled[i.block.order] !== stamp) back.push(i.block);
      ahead.push(...i.block.succ);
    }
    const end = users[k].at(-1)!.block.order;
    while (ahead.length > 0 && --steps > 0) {
      const b = ahead.pop()!;
      if (written[b.order] === stamp || earliest[b.order] > end) continue;
      written[b.order] = stamp;
      ahead.push(...b.succ);
    }
    while (back.length > 0 && --steps > 0) {
      const b = back.pop()!;
      if (needed[b.order] === stamp || written[b.order] !== stamp) continue;
      needed[b.order] = stamp;
      first[k] = Math.min(first[k], start[b.order]);
      for (const from of b.pred) {
        last[k] = Math.max(last[k], start[from.order + 1] - 1);
        if (filled[from.order] !== stamp) back.push(from);
      }
    }
    if (steps <= 0) return;
  }
  const free: int[] = [];
  let taken: Gc<int[]> = [];
  let did = false;
  for (const k of all.sort((x, y) => first[x] - first[y] || x - y)) {
    free.push(...taken.filter(n => last[n] < first[k]));
    taken = taken.filter(n => last[n] >= first[k]);
    const size = fn.slots[k].size;
    const misfit = (n: int): int => (fn.slots[n].size >= size ? fn.slots[n].size - size : (size - fn.slots[n].size) * 2);
    const best = free.reduce<int>((x, y) => (x < 0 || misfit(y) < misfit(x) ? y : x), -1);
    taken.push(best < 0 ? k : best);
    if (best < 0) continue;
    free.splice(free.indexOf(best), 1);
    const [it, into] = [fn.slots[k], fn.slots[best]];
    into.hasParts ||= it.hasParts || it.size !== into.size;
    into.numbers &= it.numbers;
    [into.size, into.align, last[best]] = [Math.max(into.size, size), Math.max(into.align, it.align), last[k]];
    fn.float(Op.Slot, Ty.I64, k, 0n).to = fn.float(Op.Slot, Ty.I64, best, 0n);
    did = true;
  }
  if (did) sweep(fn);
}
