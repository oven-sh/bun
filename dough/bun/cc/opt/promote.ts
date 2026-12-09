// Turns variables, which are read by `Get` and written by `Set`, into values.
import { Block, drop, Fn, Ins, Op, resolved, unlink } from "./ir.ts";

/** Lists of numbers by key, in one array. */
class Lists {
  readonly first: Int32Array;
  readonly next: i32[] = [0];
  readonly items: i32[] = [0];

  constructor(keys: int) {
    this.first = new Int32Array(keys);
  }

  add(key: int, item: i32): void {
    this.next.push(this.first[key]);
    this.first[key] = this.items.push(item) - 1;
  }

  latest(key: int): i32 {
    return this.first[key] === 0 ? -1 : this.items[this.first[key]];
  }
}

function frontiers(fn: Fn): Lists {
  const all = new Lists(fn.blocks.length);
  for (const b of fn.blocks) {
    if (b.pred.length < 2) continue;
    for (const p of b.pred) for (let at = p; at !== b.idom && all.latest(at.order) !== b.order; at = at.idom) all.add(at.order, b.order);
  }
  return all;
}

function placePhis(fn: Fn, setIn: Lists, readIn: Lists): void {
  const count = fn.blocks.length;
  const sets = new Int32Array(count);
  const isLive = new Int32Array(count);
  const isDone = new Int32Array(count);
  const work: i32[] = [];
  let borders: Lists | null = null;
  for (let v = 0; v < fn.variables.length; v++) {
    const only = setIn.first[v];
    if (readIn.first[v] === 0 || only === 0) continue;
    if (setIn.next[only] === 0) {
      const b = fn.blocks[setIn.items[only]];
      let at = readIn.first[v];
      while (at !== 0 && readIn.items[at] !== b.order && b.dominates(fn.blocks[readIn.items[at]])) at = readIn.next[at];
      if (at === 0) continue;
    }
    borders ??= frontiers(fn);
    for (let at = only; at !== 0; at = setIn.next[at]) sets[setIn.items[at]] = v + 1;
    for (let at = readIn.first[v]; at !== 0; at = readIn.next[at]) {
      isLive[readIn.items[at]] = v + 1;
      work.push(readIn.items[at]);
    }
    while (work.length > 0) {
      for (const p of fn.blocks[work.pop()!].pred) {
        if (sets[p.order] === v + 1 || isLive[p.order] === v + 1) continue;
        isLive[p.order] = v + 1;
        work.push(p.order);
      }
    }
    for (let at = only; at !== 0; at = setIn.next[at]) work.push(setIn.items[at]);
    while (work.length > 0) {
      for (let at = borders.first[work.pop()!]; at !== 0; at = borders.next[at]) {
        const b = borders.items[at];
        if (isDone[b] === v + 1 || isLive[b] !== v + 1) continue;
        isDone[b] = v + 1;
        const phi = fn.phi(fn.blocks[b], fn.variables[v]);
        phi.x = v + 1;
        for (let k = 0; k < phi.block.pred.length; k++) phi.args.push(phi);
        if (sets[b] !== v + 1) work.push(b);
      }
    }
  }
}

/** Needs the dominators. */
export function promote(fn: Fn): void {
  const count = fn.variables.length;
  if (count === 0) return;
  const setIn = new Lists(count);
  const readIn = new Lists(count);
  const accesses: Ins[] = [];
  const firstAccess = new Int32Array(fn.blocks.length + 1);
  for (const b of fn.blocks) {
    firstAccess[b.order] = accesses.length;
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op !== Op.Get && i.op !== Op.Set) continue;
      accesses.push(i);
      if (setIn.latest(i.x) === b.order) continue;
      if (i.op === Op.Set) setIn.add(i.x, b.order);
      else if (readIn.latest(i.x) !== b.order) readIn.add(i.x, b.order);
    }
  }
  firstAccess[fn.blocks.length] = accesses.length;
  placePhis(fn, setIn, readIn);

  const now = fn.variables.map(ty => fn.undef(ty));
  const former: Ins[] = [];
  const changed: i32[] = [];
  const stack: Block[] = [fn.entry];
  const marks: i32[] = [];
  const set = (v: i32, value: Ins): void => {
    changed.push(v);
    former.push(now[v]);
    now[v] = value;
  };
  const epoch = ++fn.epoch;
  while (stack.length > 0) {
    const b = stack[stack.length - 1];
    if (b.mark === epoch) {
      stack.pop();
      for (const until = marks.pop()!; changed.length > until;) now[changed.pop()!] = former.pop()!;
      continue;
    }
    b.mark = epoch;
    marks.push(changed.length);
    for (const phi of b.phis) if (phi.x !== 0) set(phi.x - 1, phi);
    for (let k = firstAccess[b.order]; k < firstAccess[b.order + 1]; k++) {
      const i = accesses[k];
      if (i.op === Op.Set) {
        set(i.x, resolved(i.a));
        drop(i);
      } else {
        i.to = now[i.x];
        i.to.uses += i.uses;
        unlink(i);
      }
    }
    for (const s of b.succ) {
      if (s.phis.length === 0 || s.phis[s.phis.length - 1].x === 0) continue;
      const at = s.pred.indexOf(b);
      for (const phi of s.phis) {
        if (phi.x === 0) continue;
        phi.args[at] = now[phi.x - 1];
        now[phi.x - 1].uses++;
      }
    }
    for (const kid of b.kids) stack.push(kid);
  }
  for (const b of fn.blocks) for (const phi of b.phis) phi.x = 0;
  fn.variables.length = 0;
}
