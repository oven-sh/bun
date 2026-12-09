// Numbers of 32 bits that are made wider only to be compared and chosen among stay as they are.
import { eachOperand, fits32, Fn, Ins, insertBefore, Op, Ty } from "./ir.ts";
import { knownOf } from "./known.ts";
import { sweep } from "./order.ts";

const MOST_ROUNDS = 6;
/** Who runs so much less often may make it wider. */
const SELDOM = 8;

const chooses = (v: Ins): boolean => v.ty === Ty.I64 && (v.op === Op.Phi || v.op === Op.Select);
const waysOf = (v: Ins): Ins[] => (v.op === Op.Phi ? v.args.slice() : [v.b, v.c]);

/** Needs the frequencies, and what is known of the values. */
export function narrowChoices(fn: Fn): boolean {
  const all: Ins[] = [];
  for (const b of fn.blocks) {
    for (const phi of b.phis) if (chooses(phi)) all.push(phi);
    for (let i = b.first; i !== null; i = i.next) if (chooses(i)) all.push(i);
  }
  if (!all.some(v => v.block.depth > 0 && waysOf(v).some(it => it.op === Op.Sext))) return false;
  const [can, gains] = [++fn.epoch, ++fn.epoch];
  for (const v of all) v.mark = can;
  const fits = (v: Ins): boolean =>
    v.mark >= can || v.op === Op.Sext || v.op === Op.Undef || (fits32(knownOf(v, v.block).low) && fits32(knownOf(v, v.block).high));
  let changes = true;
  const giveUp = (v: Ins, frequency: number): void => {
    if (v.mark !== can || frequency * SELDOM <= v.block.frequency) return;
    v.mark = 0;
    changes = true;
  };
  for (let round = 0; changes; round++) {
    if (round === MOST_ROUNDS) return false;
    changes = false;
    for (const v of all) if (v.mark === can && !waysOf(v).every(fits)) giveUp(v, Infinity);
    for (const b of fn.blocks) {
      for (const phi of b.phis) if (phi.mark !== can) phi.args.forEach((v, k) => giveUp(v, b.pred[k].frequency));
      for (let i = b.first; i !== null; i = i.next) {
        if (i.mark === can || i.op === Op.Trunc || (i.op === Op.Cmp && fits(i.a) && fits(i.b))) continue;
        eachOperand(i, v => giveUp(v, b.frequency));
      }
    }
  }
  const narrow = new Map<Ins, Ins>();
  const join = (v: Ins): void => {
    if (v.mark !== can) return;
    v.mark = gains;
    changes = true;
    if (v.op === Op.Phi) narrow.set(v, fn.phi(v.block, Ty.I32));
  };
  for (changes = true; changes;) {
    changes = false;
    for (const v of all) {
      if (v.mark === gains) waysOf(v).forEach(join);
      else if (waysOf(v).some(it => it.op === Op.Sext || it.mark === gains)) join(v);
    }
  }
  const low = (v: Ins, ahead: Ins): Ins => {
    if (v.isConst || v.op === Op.Undef) return v.isConst ? fn.const(Ty.I32, v.imm) : fn.undef(Ty.I32);
    return narrow.get(v) ?? (v.op === Op.Sext || v.op === Op.Zext ? v.a : insertBefore(ahead, fn.make1(Op.Trunc, Ty.I32, v)));
  };
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if (i.mark === gains) narrow.set(i, insertBefore(i, fn.make3(Op.Select, Ty.I32, i.a, low(i.b, i), low(i.c, i))));
      else if (i.op === Op.Cmp && (i.a.mark === gains || i.b.mark === gains) && fits(i.a) && fits(i.b))
        [i.a, i.b] = [low(i.a, i), low(i.b, i)];
    }
  }
  for (const [v, it] of narrow) {
    if (v.op === Op.Phi) v.args.forEach((one, k) => void it.args.push(low(one, v.block.pred[k].end)));
    v.to = insertBefore(v.op === Op.Phi ? v.block.first! : v, fn.make1(Op.Sext, Ty.I64, it));
  }
  if (narrow.size > 0) sweep(fn);
  return narrow.size > 0;
}
