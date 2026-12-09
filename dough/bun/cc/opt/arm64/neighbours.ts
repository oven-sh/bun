// Accesses that one instruction can do are brought together.
import { i64 } from "dough";
import { Fl, Fn, Ins, insertBefore, Op, sizeOf, unlink } from "../ir.ts";

const MOST_STEPS = 16;

const isPlain = (i: Ins): boolean =>
  sizeOf(i.x) >= 4 && (i.op === Op.Load ? !i.writes : i.op === Op.Store && (i.fl & (Fl.Volatile | Fl.Once | Fl.Pretended)) === 0);
const isApart = (i: Ins, k: Ins): boolean =>
  (k.op === Op.Load || k.op === Op.Store) && isPlain(k) && k.a === i.a && (i.imm + i64(sizeOf(i.x)) <= k.imm || k.imm + i64(sizeOf(k.x)) <= i.imm);

function partnerOf(i: Ins, taken: Set<Ins>): Ins | null {
  const size = i64(sizeOf(i.x));
  if (i.imm % size !== 0n || i.imm < size * -64n || (i.imm >= size * 63n && i.a.op !== Op.Slot)) return null;
  for (let [k, steps] = [i.next, 0]; k !== null && steps < MOST_STEPS; k = k.next, steps++) {
    if (k.op === i.op && k.x === i.x && k.a === i.a && (k.imm === i.imm + size || k.imm === i.imm - size) && isPlain(k) && !taken.has(k)) return k;
    if ((i.op === Op.Load ? k.writes : k.touchesMemory) && !isApart(i, k)) return null;
  }
  return null;
}

/** The second load passes no store but those that are beside both. */
function canRise(k: Ins, to: Ins): boolean {
  for (let at = k.prev!; at !== to; at = at.prev!) if (at.writes && !isApart(k, at)) return false;
  return true;
}

/** After `putOff` */
export function bringTogether(fn: Fn): void {
  const taken = new Set<Ins>();
  for (const b of fn.blocks) {
    for (let i = b.isCold ? null : b.first; i !== null;) {
      const [now, next]: [Ins, Ins | null] = [i, i.next];
      i = next;
      const other = (now.op === Op.Load || now.op === Op.Store) && isPlain(now) && !taken.has(now) ? partnerOf(now, taken) : null;
      if (other === null || (now.op === Op.Load && !canRise(other, now))) continue;
      taken.add(now).add(other);
      if (other === next) continue;
      const moved = now.op === Op.Load ? other : now;
      unlink(moved);
      insertBefore(now.op === Op.Load ? next! : other, moved);
    }
  }
}
