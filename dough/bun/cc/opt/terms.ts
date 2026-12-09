// Of the terms of a sum, the one that is there last is added last, so that less has to wait for it.
import { Block, Cc, eachOperand, Fl, Fn, Ins, insertBefore, Op, Ty, unlink } from "./ir.ts";
import { knownOf } from "./known.ts";

const MOST_TERMS = 12;
/** What a turn gets from the one before, unless it only counts. */
const TIME_OF_TURN = 32;
const LONG = 24;

const timeFor = (i: Ins): int =>
  i.op === Op.Load
    ? 5
    : i.op === Op.Mul || !i.isInt
      ? 3
      : i.op >= Op.Div && i.op <= Op.UMod
        ? 20
        : i.op === Op.Zext || i.op === Op.Trunc
          ? 0
          : 1;
const canTurn = (i: Ins): boolean =>
  i.isInt && ((i.op >= Op.And && i.op <= Op.Xor) || i.op === Op.Mul || (i.op === Op.Add && (i.ty === Ty.I32 || (i.fl & Fl.Counts) !== 0)));

function counts(phi: Ins): boolean {
  return phi.args.every(v => !phi.block.loop!.has(v.block) || v.floats || (v.op === Op.Add && v.a === phi && v.b.isConst));
}

function isLong(b: Block): boolean {
  let left = LONG;
  for (let i = b.first; i !== null && left > 0; i = i.next) left--;
  return left === 0;
}

/** `base + (early + late)`: what is there first is added to the base, which leads no further than the whole address. */
function addToBase(load: Ins, timeOf: (v: Ins) => int): void {
  const [sum, b] = [load.a, load.block];
  if (sum.op !== Op.Add || sum.uses > 1 || sum.block !== b || load.imm < 0n) return;
  const [base, index] = [sum.a, sum.b];
  if (index.op !== Op.Add || index.uses > 1 || index.block !== b || index.b.floats || base.floats || (base.fl & Fl.Loose) !== 0) return;
  const [early, late] = timeOf(index.a) < timeOf(index.b) ? [index.a, index.b] : [index.b, index.a];
  if (early.block !== b || timeOf(late) <= Math.max(timeOf(base), timeOf(early)) + 1) return;
  if (knownOf(early, b).low < 0n || knownOf(late, b).low < 0n || knownOf(index, b).high > 0xffffffffn) return;
  unlink(index);
  insertBefore(sum, index).become(Op.Add, base, early);
  [index.fl, index.known, index.facts] = [0, null, null];
  sum.become(Op.Add, index, late);
}

/** After the last walk. Needs the loops and the uses. */
export function orderTerms(fn: Fn): void {
  if (fn.isStencil || fn.isSmall) return;
  const [time, stays] = [new Int32Array(fn.values), new Uint8Array(fn.values)];
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op === Op.Cmp && i.x >= Cc.B) stays[i.a.id] = stays[i.b.id] = 1;
      if (i.op === Op.Load || i.op === Op.Store) stays[i.a.id] = 1;
    }
  }
  for (const b of fn.blocks) {
    const timeOf = (v: Ins): int => (v.floats || v.block.loop !== b.loop ? 0 : time[v.id]);
    for (const phi of b.phis) time[phi.id] = !b.headsLoop ? Math.max(...phi.args.map(timeOf)) : counts(phi) ? 0 : TIME_OF_TURN;
    const isWorth = !b.isCold && (b.depth > 0 || isLong(b));
    for (let i = b.first; i !== null; i = i.next) {
      const root = i;
      if (isWorth && i.op === Op.Load) addToBase(i, timeOf);
      let latest = 0;
      eachOperand(i, v => void (latest = Math.max(latest, timeOf(v))));
      time[i.id] = latest + timeFor(i);
      const isInner = (v: Ins): boolean => v.op === root.op && v.uses === 1 && v.block === b && canTurn(v);
      if (!isWorth || !canTurn(i) || stays[i.id] === 1 || !(isInner(i.a) || isInner(i.b))) continue;
      const [terms, inner]: [Ins[], Ins[]] = [[], []];
      const open = (v: Ins): void => {
        if (!isInner(v) || inner.length === MOST_TERMS) return void terms.push(v);
        inner.push(v);
        open(v.a);
        open(v.b);
      };
      open(i.a);
      open(i.b);
      if (terms.some(v => (v.op === Op.Zext ? v.a : v).op === Op.Cmp)) continue;
      const places = new Map<Ins, int>(terms.map((v, k): [Ins, int] => [v, k]));
      terms.sort((x, y) => timeOf(x) - timeOf(y) || places.get(x)! - places.get(y)!);
      if (terms[0].floats) [terms[0], terms[1]] = [terms[1], terms[0]];
      const done = terms.slice(1).reduce((at: int, v) => Math.max(at, timeOf(v)) + timeFor(root), timeOf(terms[0]));
      if (done >= time[i.id] || terms[0].floats) continue;
      let sum = terms[0];
      inner.forEach((it, k) => {
        unlink(it);
        [it.a, it.b, it.known] = [sum, terms[k + 1], null];
        it.fl &= Fl.Counts;
        time[it.id] = Math.max(timeOf(it.a), timeOf(it.b)) + timeFor(it);
        sum = insertBefore(root, it);
      });
      const last = terms[terms.length - 1];
      [i.a, i.b] = last.floats ? [sum, last] : [last, sum];
      i.fl &= Fl.Counts | Fl.Bool;
      time[i.id] = done;
    }
  }
}
