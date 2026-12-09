// The order of blocks, which dominates which, loops, and how often each runs.
import { forgetEdge } from "./edges.ts";
import { Block, Cc, Fl, Fn, Ins, Loop, mapOperands, Op, resolved, Ty, unlink } from "./ir.ts";

/** Puts the blocks in reverse postorder, leaves out those to which nothing leads, and finds the dominators. */
export function order(fn: Fn): void {
  const count = fn.blocks.length;
  const epoch = ++fn.epoch;
  fn.shape++;
  const pre: Block[] = [fn.entry];
  const post: Block[] = [];
  const parent = new Int32Array(count);
  const stack: Block[] = [fn.entry];
  const seen = new Int32Array(count + 1);
  fn.entry.mark = epoch;
  fn.entry.from = 0;
  while (stack.length > 0) {
    const b = stack[stack.length - 1];
    const k = seen[stack.length]++;
    if (k === b.succ.length) {
      post.push(stack.pop()!);
      continue;
    }
    // The last one seen comes first.
    const s = b.succ[b.succ.length === 2 && b.chance < 0.5 ? k : b.succ.length - 1 - k];
    if (s.mark === epoch) continue;
    s.mark = epoch;
    parent[pre.length] = b.from;
    s.from = pre.length;
    pre.push(s);
    stack.push(s);
    seen[stack.length] = 0;
  }
  if (pre.length < count) for (const b of fn.blocks) if (b.mark !== epoch) abandon(b, epoch);
  findDominators(pre, parent);
  post.reverse();
  fn.blocks = post;
  for (let i = 0; i < pre.length; i++) {
    fn.blocks[i].order = i;
    fn.blocks[i].kids.length = 0;
  }
  for (let i = 1; i < pre.length; i++) {
    const b = fn.blocks[i];
    b.idom.kids.push(b);
    b.level = b.idom.level + 1;
  }
  let clock = 0;
  stack.push(fn.entry);
  seen[1] = 0;
  fn.entry.from = fn.entry.level = 0;
  while (stack.length > 0) {
    const b = stack[stack.length - 1];
    const k = seen[stack.length]++;
    if (k === b.kids.length) {
      b.until = clock;
      stack.pop();
      continue;
    }
    b.kids[k].from = ++clock;
    stack.push(b.kids[k]);
    seen[stack.length] = 0;
  }
}

function abandon(b: Block, epoch: i32): void {
  for (const s of b.succ) if (s.mark === epoch) forgetEdge(b, s);
  b.order = -1;
  b.succ.length = b.pred.length = 0;
}

/** The blocks are numbered in `from` as a search has found them. */
function findDominators(pre: Block[], parent: Int32Array): void {
  const n = pre.length;
  const semi = new Int32Array(n);
  const label = new Int32Array(n);
  const above = parent.slice(0, n);
  const path: i32[] = [];
  for (let i = 0; i < n; i++) semi[i] = label[i] = i;
  for (let w = n - 1; w > 0; w--) {
    let least = parent[w];
    for (const p of pre[w].pred) {
      let v = p.from;
      if (v > w) {
        for (; above[v] > w; v = above[v]) path.push(v);
        while (path.length > 0) {
          const u = path.pop()!;
          if (semi[label[v]] < semi[label[u]]) label[u] = label[v];
          above[u] = above[v];
          v = u;
        }
        v = semi[label[v]];
      }
      if (v < least) least = v;
    }
    semi[w] = least;
  }
  // `far` leads further up, so that it takes few steps to any height.
  const [idom, depth, far] = [parent, label, above];
  far[0] = 0;
  for (let w = 1; w < n; w++) {
    let d = idom[w];
    while (d > semi[w]) d = far[d] > semi[w] ? far[d] : idom[d];
    idom[w] = d;
    depth[w] = depth[d] + 1;
    far[w] = depth[d] - depth[far[d]] === depth[far[d]] - depth[far[far[d]]] ? far[far[d]] : d;
    pre[w].idom = pre[d];
  }
  pre[0].idom = pre[0];
}

export function commonDominator(a: Block, b: Block): Block {
  while (!a.dominates(b)) a = a.idom;
  return a;
}

/** The inner ones come first in `fn.loops`. */
export function findLoops(fn: Fn): void {
  if (fn.loopsOf === fn.shape) return;
  fn.loopsOf = fn.shape;
  fn.loops = [];
  for (const b of fn.blocks) b.loop = null;
  const work: Block[] = [];
  for (let i = fn.blocks.length - 1; i >= 0; i--) {
    const head = fn.blocks[i];
    for (const p of head.pred) if (p.order >= i && head.dominates(p)) work.push(p);
    if (work.length === 0) continue;
    const loop = new Loop(head, null);
    fn.loops.push(loop);
    head.loop = loop;
    while (work.length > 0) {
      const b = work.pop()!;
      let inner = b.loop;
      if (inner === null) {
        b.loop = loop;
        for (const p of b.pred) work.push(p);
        continue;
      }
      for (let outer = inner.outer; outer !== null; outer = inner.outer) inner = outer;
      if (inner === loop) continue;
      inner.outer = loop;
      loop.inner.push(inner);
      for (const p of inner.head.pred) work.push(p);
    }
  }
  for (let i = fn.loops.length - 1; i >= 0; i--) fn.loops[i].depth = (fn.loops[i].outer?.depth ?? 0) + 1;
  for (const b of fn.blocks) {
    for (let l = b.loop; l !== null; l = l.outer) l.blocks.push(b);
    for (const s of b.succ) if (s.order <= b.order && !s.dominates(b)) for (let l = b.loop; l !== null; l = l.outer) l.isIrregular = true;
  }
}

export const RARELY = 0.0005;
const HARDLY = 0.000001;
const TURNS = 32;

/** The numbers here have been counted in programs that doughc has written. Ways that begin with a call or a return are avoided. */
function appeal(to: Block, from: Block): number {
  for (let [b, steps] = [to, 0]; steps < 3 && b.order > from.order; steps++) {
    if (b.calls) return to.pred.length > 1 ? 0.2 : 0.35;
    if (b.end.op === Op.Ret) return to.pred.length > 1 ? 0.25 : 0.6;
    if (b.succ.length !== 1 && !(b.succ.length === 2 && to.pred.length > 1 && b.succ[0].isCold !== b.succ[1].isCold)) break;
    b = b.succ[b.succ[0].isCold ? b.succ.length - 1 : 0];
  }
  return 1;
}

function chanceOfSame(a: Ins, b: Ins): number {
  if (!b.isConst) return a.isInt ? 0.6 : 0.375;
  if (a.op === Op.Load && a.x <= Ty.U16) return b.imm !== 0n ? 0.3 : a.uses === 1 ? 0.85 : 0.375;
  if (a.op === Op.Load) return b.imm === 0n ? 0.55 : a.x === Ty.I32 ? 0.62 : 0.25;
  return a.op === Op.And && b.imm === 0n ? 0.62 : 0.33;
}

/** It stands for nothing being there. */
function putsNaN(b: Block, load: Ins): boolean {
  for (
    let [i, steps]: [Ins | null, int] = [load.op === Op.Load ? b.first : null, 4];
    i !== null && steps > 0;
    [i, steps] = [i.next, steps - 1]
  )
    if (i.op === Op.Store && i.a === load.a && i.imm === load.imm) return i.b.floats;
  return false;
}

export function guess(b: Block): number {
  const [yes, no] = [b.succ[0], b.succ[1]];
  const loop = b.loop;
  if (loop !== null) {
    if (loop.has(yes) !== loop.has(no)) return loop.has(yes) ? 0.96875 : 0.03125;
    if ((yes === loop.head) !== (no === loop.head)) return yes === loop.head ? 0.96875 : 0.03125;
  }
  const c = b.end.a;
  if (c.op === Op.Overflows) return RARELY;
  if (c.op !== Op.Cmp) return 0.5;
  const asksForNaN = c.x === Cc.Unord || c.x === Cc.Ord;
  if (asksForNaN) return putsNaN(c.x === Cc.Ord ? yes : no, c.a) ? 0.5 : c.x === Cc.Ord ? 1 - RARELY : RARELY;
  const isTagged = c.a.op === Op.And && c.a.b.isConst && c.a.b.imm < -0x100000000n;
  if (c.x <= Cc.Ne && c.b.is(0n) && isTagged) return c.x === Cc.Eq ? 0.94 : 0.06;
  const [there, otherwise] = [appeal(yes, b), appeal(no, b)];
  if (there !== otherwise) return there / (there + otherwise);
  if (c.x <= Cc.Ne) return c.x === Cc.Eq ? chanceOfSame(c.a, c.b) : 1 - chanceOfSame(c.a, c.b);
  if (c.x >= Cc.B && c.a.op === Op.Add && c.b.isConst) return (c.x & 1) === 0 ? 0.65 : 0.35;
  if (c.b.is(0n) && c.x <= Cc.Ge) return c.x === Cc.Lt ? 0.375 : 0.625;
  // A look ahead seldom passes the end.
  const looksAhead = (v: Ins, end: Ins): boolean =>
    v.op === Op.Add && v.b.isConst && v.b.imm > 0n && !end.floats && loop !== null && loop.has(v.block) && !loop.has(end.block);
  const isBelow = ((c.x - Cc.Lt) & 3) === 0 || ((c.x - Cc.Lt) & 3) === 2;
  if (c.a.isInt && (looksAhead(c.a, c.b) || looksAhead(c.b, c.a))) return isBelow === looksAhead(c.a, c.b) ? 0.875 : 0.125;
  return 0.5;
}

const USUALLY_PASSES = 0.97;

/** Tests in a row decide between two loops. Who writes that has a quick one, and another to fall back on. */
export function tellVersions(fn: Fn): void {
  findLoops(fn);
  const outermost = fn.loops.filter(it => it.outer === null);
  for (const slow of fn.loops) {
    let entry = slow.head;
    let ways = entry.pred.filter(b => !slow.has(b));
    for (let k = 0; k < 2 && ways.length === 1 && ways[0].succ.length === 1; k++) [entry, ways] = [ways[0], ways[0].pred.slice()];
    const tests = ways.filter(b => b.end.op === Op.Branch && !b.isChanceTold && b.loop === slow.outer).sort((x, y) => x.order - y.order);
    const passed = (b: Block): Block => b.succ[b.succ[0] === entry ? 1 : 0];
    if (tests.length < 2 || !tests.every((b, k) => k === 0 || passed(tests[k - 1]).dominates(b))) continue;
    const last = passed(tests[tests.length - 1]);
    if (last.pred.length > 2 || last.dominates(entry) || !(slow.outer?.inner ?? outermost).some(it => last.dominates(it.head))) continue;
    for (const b of tests) [b.chance, b.isChanceTold] = [b.succ[0] === entry ? 1 - USUALLY_PASSES : USUALLY_PASSES, true];
  }
}

export function chanceOf(fn: Fn, from: Block, k: int): number {
  if (from.succ.length === 1) return 1;
  if (from.succ.length === 2 && (from.end.op === Op.Branch || from.isChanceTold)) return k === 0 ? from.chance : 1 - from.chance;
  if (fn.switches[from.end.y].chances.length > 0) return fn.switches[from.end.y].chanceOf(from.succ[k]);
  const weightOf = (s: Block): number => (s.isCold ? 0 : from.loop === null || from.loop!.has(s) ? 1 : 1 / TURNS);
  let all: number = 0.0;
  for (const s of from.succ) all += weightOf(s);
  return all === 0 ? 1 / from.succ.length : from.succ[k].isCold ? HARDLY : weightOf(from.succ[k]) / all;
}

const isWeighed = (fn: Fn, b: Block): boolean =>
  b.end.op === Op.Branch || (b.end.op === Op.Switch && fn.switches[b.end.y].chances.length > 0);

/** However long a loop runs, what follows it runs too. */
function likeliestExit(fn: Fn, loop: Loop): Block {
  let [found, most]: [Block, number] = [fn.entry, 0.0];
  for (const b of loop.blocks) {
    for (let k = 0; b.succ.length > 1 && k < b.succ.length; k++) {
      if (b.succ[k].isCold || loop.has(b.succ[k]) || chanceOf(fn, b, k) < most) continue;
      found = b.succ[k];
      most = chanceOf(fn, b, k);
    }
  }
  return found;
}

/** Needs the loops. */
export function estimate(fn: Fn): void {
  if (fn.estimateOf === fn.shape) return;
  fn.estimateOf = fn.shape;
  const all = fn.blocks;
  for (let i = all.length - 1; i >= 0; i--) {
    const b = all[i];
    b.isCold =
      b.callsCold ||
      b.end.op === Op.Trap ||
      b.end.op === Op.Unreachable ||
      (b.succ.length > 0 && b.succ.every(s => s.order > i && s.isCold));
    if (b.end.op !== Op.Branch) continue;
    if (b.succ[0].order > i && b.succ[1].order > i && b.succ[0].isCold !== b.succ[1].isCold) {
      b.chance = b.succ[0].isCold ? HARDLY : 1 - HARDLY;
      b.isChanceTold = true;
    } else if (!b.isChanceTold) b.chance = guess(b);
  }
  fn.entry.isCold = false;
  const isWayOut = ++fn.epoch;
  for (const loop of fn.loops) likeliestExit(fn, loop).mark = isWayOut;
  for (const b of all) {
    if (b.order === 0 || b.isCold) continue;
    if (b.mark === isWayOut && b.pred.some(p => p.order < b.order && !p.isCold)) continue;
    b.isCold = b.pred.every(p => p.order >= b.order || p.isCold || (isWeighed(fn, p) && chanceOf(fn, p, p.succ.indexOf(b)) <= 2 * RARELY));
  }
  const turns = new Float64Array(all.length);
  turns.fill(1);
  for (const loop of fn.loops) turns[loop.head.order] = 1 / Math.max(1 - spread(fn, loop.blocks, turns), 1 / 1024);
  spread(fn, all, turns);
}

/** From the first block on, which counts as one. Returns how much comes back to it. */
function spread(fn: Fn, blocks: Block[], turns: Float64Array): number {
  for (const b of blocks) b.frequency = 0;
  const head = blocks[0];
  const within = head.loop;
  const isAll = blocks.length === fn.blocks.length && head.order === 0;
  head.frequency = 1;
  let back: number = 0.0;
  for (const b of blocks) {
    if (b !== head || isAll) b.frequency *= turns[b.order];
    for (let k = 0; k < b.succ.length; k++) {
      const s = b.succ[k];
      if (s === head) back += b.frequency * chanceOf(fn, b, k);
      else if (s.order > b.order && (isAll || within!.has(s))) s.frequency += b.frequency * chanceOf(fn, b, k);
    }
  }
  return back;
}

function passOverTrivialPhis(fn: Fn): void {
  for (const b of fn.blocks) {
    for (const phi of b.phis) {
      if (phi.to !== phi) continue;
      let only = phi;
      for (const v of phi.args) {
        const it = resolved(v);
        if (it === phi || it === only) continue;
        only = only === phi ? it : fn.entry.end;
        if (only !== it) break;
      }
      if (only !== fn.entry.end) phi.to = only;
    }
  }
}

/**
 * Removes what nothing needs, and counts the uses of the rest. Needs the order: but for what goes round, users come up ahead of what they
 * use.
 */
export function sweep(fn: Fn): void {
  const isUsed = ++fn.epoch;
  const isKept = ++fn.epoch;
  const [late, idle]: [Ins[], Ins[]] = [[], []];
  fn.forgetUsesOfFloating();
  passOverTrivialPhis(fn);
  const keep = (i: Ins, passed: i32): void => {
    "use inline";
    i.mark = isKept;
    mapOperands(i, it => {
      const v = resolved(it);
      if (v.mark === isUsed || v.mark === isKept) v.uses++;
      else {
        v.mark = isUsed;
        v.uses = 1;
        v.facts = null;
        if (v.block.order >= passed) late.push(v);
      }
      return v;
    });
  };
  for (let k = fn.blocks.length - 1; k >= 0; k--) {
    const b = fn.blocks[k];
    b.callsCold = b.calls = false;
    for (let i = b.last; i !== null; i = i.prev) {
      if (i.mark !== isUsed) {
        if (i.isIdle) {
          idle.push(i);
          continue;
        }
        i.uses = 0;
        i.facts = null;
      }
      if ((i.fl & (Fl.Cold | Fl.Usual)) === Fl.Cold) b.callsCold = true;
      if (i.op === Op.Call || i.op === Op.Tail) b.calls = true;
      keep(i, k + 1);
    }
    for (const phi of b.phis) if (phi.mark === isUsed) keep(phi, k);
    while (late.length > 0) {
      const i = late.pop()!;
      if (i.mark === isUsed) keep(i, k);
    }
  }
  for (const i of idle) if (i.mark !== isKept) unlink(i);
  for (const b of fn.blocks)
    if (b.phis.length > 0 && b.phis.some(phi => phi.mark !== isKept)) b.phis = b.phis.filter(phi => phi.mark === isKept);
}

export function jumpAt(fn: Fn, b: Block, to: Block): void {
  b.append(fn.make(Op.Jump, Ty.Void));
  b.succ.push(to);
  to.pred.push(b);
}
