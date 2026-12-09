// Changes to the ways between blocks.
import { Block, eachOperand, Fn, Ins, Op, Ty } from "./ir.ts";

export function link(from: Block, to: Block): void {
  from.succ.push(to);
  to.pred.push(from);
}

/** Takes the edge out of `to`. `from.succ` is left to the caller. */
export function forgetEdge(from: Block, to: Block): void {
  const at = to.pred.indexOf(from);
  const last = to.pred.length - 1;
  to.pred[at] = to.pred[last];
  to.pred.pop();
  for (const phi of to.phis) {
    const list = phi.list;
    if (list === null) continue;
    list[at].uses--;
    list[at] = list[last];
    list.pop();
  }
}

/** The edge leads to `now`, whose predecessors are left to the caller, as are those of `to`. */
export function retarget(fn: Fn, from: Block, to: Block, now: Block): void {
  from.succ[from.succ.indexOf(to)] = now;
  if (from.end.op !== Op.Switch) return;
  const cases = fn.switches[from.end.y];
  if (cases.otherwise === to) cases.otherwise = now;
  for (let i = 0; i < cases.to.length; i++) if (cases.to[i] === to) cases.to[i] = now;
}

export function splitEdge(fn: Fn, from: Block, to: Block): Block {
  const b = fn.newBlock();
  b.append(fn.make(Op.Jump, Ty.Void));
  retarget(fn, from, to, b);
  to.pred[to.pred.indexOf(from)] = b;
  b.pred.push(from);
  b.succ.push(to);
  b.isCold = from.isCold || to.isCold;
  return b;
}

/** The block ends with a jump to one of its successors. */
export function goOnly(b: Block, to: Block): void {
  for (const s of b.succ) if (s !== to) forgetEdge(b, s);
  b.succ = [to];
  const end = b.end;
  eachOperand(end, v => void v.uses--);
  end.op = Op.Jump;
  end.n = 0;
}

/** What follows `i` goes to a new block, to which nothing leads yet. */
export function splitBehind(fn: Fn, i: Ins): Block {
  const b = i.block;
  const rest = fn.newBlock();
  rest.first = i.next;
  rest.last = b.last;
  for (let k = rest.first; k !== null; k = k.next) k.block = rest;
  rest.first!.prev = null;
  i.next = null;
  b.last = i;
  const succ = b.succ;
  b.succ = [];
  rest.succ = succ;
  for (const s of rest.succ) s.pred[s.pred.indexOf(b)] = rest;
  rest.chance = b.chance;
  rest.isChanceTold = b.isChanceTold;
  rest.isCold = b.isCold;
  rest.frequency = b.frequency;
  return rest;
}
