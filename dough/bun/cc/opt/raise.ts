// What both ways from a branch begin with is done ahead of it, where it does not have to wait for the outcome.
import { Block, Fl, Fn, Ins, insertBefore, Op, replace, resolveOperands, sizeOf, unlink } from "./ir.ts";
import { isPlain } from "./joins.ts";
import { sweep } from "./order.ts";

const MOST_LOOKED_AT = 12;

/** The first that does something, if nothing else leads there. */
function startOf(b: Block): Block | null {
  while (b.pred.length === 1 && b.first === b.last && b.end.op === Op.Jump) b = b.succ[0];
  return b.pred.length === 1 && !b.isCold ? b : null;
}

/** Up to the first that changes something. */
function leading(b: Block): Ins[] {
  const all: Ins[] = [];
  for (let i = b.first!; i !== b.end && !i.writes && i.op !== Op.Call && all.length < MOST_LOOKED_AT; i = i.next!) {
    resolveOperands(i);
    if (i.list === null && i.n > 0 && (i.op === Op.Load ? isPlain(i) : i.isPure && !i.mayTrap && i !== b.end.a)) all.push(i);
  }
  return all;
}

const areAlike = (x: Ins, y: Ins): boolean =>
  x.op === y.op && x.ty === y.ty && x.x === y.x && x.imm === y.imm && x.n === y.n && (x.op === Op.Load || x.y === y.y);

const areSame = (x: Ins, y: Ins): boolean => areAlike(x, y) && x.a === y.a && (x.n < 2 || x.b === y.b) && (x.n < 3 || x.c === y.c);

/** What can take it from memory. */
function takerOf(load: Ins): Ins | null {
  let i = load.uses === 1 ? load.next : null;
  for (let left = MOST_LOOKED_AT; i !== null && left > 0 && !(i.n === 2 && (i.a === load || i.b === load)); left--) i = i.next;
  return i !== null && i.isPure && (i.op === Op.Cmp || sizeOf(load.x) >= 4) ? i : null;
}

function comesFree(x: Ins, y: Ins): boolean {
  const [one, other] = [takerOf(x), takerOf(y)];
  if (one === null || other === null) return one !== other;
  return one.op === Op.Cmp || !areAlike(one, other) || (one.a === x ? one.b : one.a) !== (other.a === y ? other.b : other.a);
}

function raiseTo(b: Block, x: Block, y: Block): boolean {
  const others = leading(y);
  const isLate = (v: Ins): boolean => v.block === x || v === b.end.a;
  let did = false;
  for (const i of leading(x)) {
    if (isLate(i.a) || (i.n > 1 && isLate(i.b)) || (i.n > 2 && isLate(i.c))) continue;
    const twin = others.find(it => it.to === it && (resolveOperands(it), areSame(i, it)));
    if (twin === undefined || (i.op === Op.Load && comesFree(i, twin))) continue;
    i.fl = (i.fl & twin.fl) | ((i.fl | twin.fl) & (i.op === Op.Add ? Fl.Counts : 0));
    if (i.y !== twin.y) i.y = 0;
    i.known = i.facts = null;
    unlink(i);
    insertBefore(b.end.a === b.end.prev ? b.end.a : b.end, i);
    replace(twin, i);
    did = true;
  }
  return did;
}

/** Needs the uses, and to know what is cold. */
export function raiseCommon(fn: Fn): void {
  let did = false;
  for (let k = fn.blocks.length - 1; k >= 0; k--) {
    const b = fn.blocks[k];
    const [x, y] = b.end.op === Op.Branch ? [startOf(b.succ[0]), startOf(b.succ[1])] : [null, null];
    if (x !== null && y !== null && x !== y && raiseTo(b, x, y)) did = true;
  }
  if (did) sweep(fn);
}
