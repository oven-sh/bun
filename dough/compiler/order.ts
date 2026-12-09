"use dough";
import { askAhead } from "./ahead.ts";
import { countWithoutBranches } from "./counts.ts";
import { shareEndings } from "./endings.ts";
import { Facts } from "./facts.ts";
import { countDefinitions } from "./inline.ts";
import { Block, Fn, Ins, Op, Place, Proj, VK, Var, successors } from "./ir.ts";
import { jam } from "./jam.ts";
import { joinLimbs } from "./limbs.ts";
import { cutLast, cutSums, joinHalves, pairShifts } from "./turns.ts";
import { countRounds } from "./loops.ts";
import { chooseOnce, computeOnce, decideOnce, Tree } from "./numbering.ts";
import { Program } from "./program.ts";
import { keepFloating, keepRaw } from "./raw.ts";
import { combineTests } from "./spans.ts";
import { eachOperand } from "./template.ts";
import { Rep, TK } from "./types.ts";

export function eachNext(b: Block, visit: (next: Block) => void): void {
  for (const ins of b.ins) if (ins.throws && ins.handler !== null) visit(ins.handler);
  successors(b.last(), visit);
}

/** Lays the blocks out so that every jump goes forward, or to the head of a loop around it. It knows a block by its `slot`. */
class Orderer {
  readonly out: Block[] = [];
  private readonly blocks: Block[] = [];
  /** What follows each block, from `first[slot]` on. What is to be laid out last comes first. */
  private readonly next: int[] = [];
  private readonly first: int[] = [];
  private readonly index: Int32Array;
  private readonly low: Int32Array;
  private readonly done: Int32Array;
  /** The number of the set that it is a member of, or 0 once its part is complete. */
  private readonly among: Int32Array;
  private sets: i32 = 1;

  constructor(entry: Block) {
    const mine: Block[] = [];
    this.note(entry);
    for (let i = 0; i < this.blocks.length; i++) {
      mine.length = 0;
      eachNext(this.blocks[i], n => void mine.push(n));
      if (mine.length > 1) mine.sort((x, y) => (x.cold === y.cold ? y.id - x.id : x.cold ? -1 : 1));
      this.first.push(this.next.length);
      for (const n of mine) this.next.push(this.note(n));
    }
    this.first.push(this.next.length);
    this.index = new Int32Array(this.blocks.length);
    this.low = new Int32Array(this.blocks.length);
    this.done = new Int32Array(this.blocks.length);
    this.among = new Int32Array(this.blocks.length);
    this.among.fill(1);
  }

  private note(b: Block): int {
    if (b.slot < 0 || b.slot >= this.blocks.length || this.blocks[b.slot] !== b) b.slot = this.blocks.push(b) - 1;
    return b.slot;
  }

  /** The strongly connected parts of a set, one after the other, and where each ends. The first come last, and each begins with a block that is reached from outside. */
  private components(starts: int[], set: i32, found: int[], ends: int[]): void {
    const open: int[] = [], way: int[] = [];
    let count: i32 = 0;
    const enter = (b: int): void => {
      this.index[b] = this.low[b] = ++count;
      this.done[b] = this.first[b];
      open.push(b);
      way.push(b);
    };
    for (const start of starts) {
      if (this.among[start] === set && this.index[start] === 0) enter(start);
      while (way.length > 0) {
        const b = way[way.length - 1];
        if (this.done[b] < this.first[b + 1]) {
          const n = this.next[this.done[b]++];
          if (this.among[n] !== set) continue;
          if (this.index[n] === 0) enter(n);
          else this.low[b] = Math.min(this.low[b], this.index[n]);
          continue;
        }
        way.pop();
        if (way.length > 0) this.low[way[way.length - 1]] = Math.min(this.low[way[way.length - 1]], this.low[b]);
        if (this.low[b] !== this.index[b]) continue;
        const from = open.lastIndexOf(b);
        for (let i = from; i < open.length; i++) {
          this.among[open[i]] = 0;
          found.push(open[i]);
        }
        open.length = from;
        ends.push(found.length);
      }
    }
  }

  lay(starts: int[], set: i32): void {
    const found: int[] = [], ends: int[] = [];
    this.components(starts, set, found, ends);
    for (let part = ends.length - 1; part >= 0; part--) {
      const from = part === 0 ? 0 : ends[part - 1], slot = found[from], first = this.blocks[slot];
      let loops = ends[part] - from > 1;
      for (let i = this.first[slot]; i < this.first[slot + 1]; i++) loops ||= this.next[i] === slot;
      first.order = this.out.length;
      first.isLoop = loops;
      this.out.push(first);
      if (!loops) continue;
      const rest = ++this.sets;
      for (let i = from + 1; i < ends[part]; i++) {
        this.among[found[i]] = rest;
        this.index[found[i]] = 0;
      }
      this.lay(this.next.slice(this.first[slot], this.first[slot + 1]), rest);
      first.loopEnd = this.out.length;
    }
  }
}

export function layOut(fn: Fn): void {
  const orderer = new Orderer(fn.blocks[0]);
  orderer.lay([0], 1);
  fn.blocks = orderer.out.slice();
  for (const b of fn.blocks) b.reachable = true;
}

/** All ways lead on, or back to the head of a loop, and into a loop by its head. Blocks may have been dropped since they were laid out. */
export function isOrderly(fn: Fn): boolean {
  const heads: Block[] = [], around = new Map<Block, int>();
  let last = -1;
  for (const b of fn.blocks) {
    if (b.order <= last) return false;
    last = b.order;
    while (heads.length > 0 && heads[heads.length - 1].loopEnd <= last) heads.pop();
    around.set(b, heads.at(-1)?.order ?? -1);
    if (b.isLoop) heads.push(b);
  }
  let isSo = true;
  for (const b of fn.blocks) eachNext(b, to => void (isSo &&= to.order > b.order ? (around.get(to) ?? Infinity) <= b.order : to.isLoop && b.order < to.loopEnd));
  return isSo;
}

export function bodyOf(fn: Fn, head: Block): Block[] {
  return fn.blocks.filter(b => b.order >= head.order && b.order < head.loopEnd);
}

/** To what only leads there, and to what is only reached from there. There has to be a usual way to those of `goals` that are not cold. */
export function spreadCold(fn: Fn, goals: Set<Block>): void {
  layOut(fn);
  for (let i = fn.blocks.length - 1; i > 0; i--) {
    const b = fn.blocks[i];
    b.cold ||= !goals.has(b) && b.last().op === Op.Jmp && b.last().to!.cold && b.ins.every(ins => ins.op === Op.Mov || ins.op === Op.Conv || ins.op === Op.Jmp);
  }
  const warm = new Set<Block>();
  const before = new Map<Block, Block>();
  const spreadFrom = (first: Block): void => {
    const work = [first];
    while (work.length > 0) {
      const b = work.pop()!;
      if (warm.has(b)) continue;
      warm.add(b);
      eachNext(b, n => void (n.cold ? 0 : work.push(n)));
    }
  };
  spreadFrom(fn.blocks[0]);
  for (const b of fn.blocks) {
    if (goals.has(b) && !b.cold) for (let at = b; !warm.has(at); at = before.get(at)!) spreadFrom(at);
    eachNext(b, n => void (n.order > b.order && (!before.has(n) || warm.has(b)) ? before.set(n, b) : null));
  }
  for (const b of fn.blocks) b.cold = !warm.has(b);
}

export function isPure(ins: Ins): boolean {
  if (ins.isStable) return true;
  if (ins.op === Op.Load || ins.op === Op.Len || ins.op === Op.Borrow) return ins.isProven();
  if (ins.op === Op.Prim) return ins.name === "tail" || ins.name === "bitsOf" || ins.name === "floatOf" || ins.name === "stackUsed" || ins.name === "stackIsLow";
  return (ins.op === Op.Mov || ins.op === Op.Conv || (ins.op >= Op.Bin && ins.op <= Op.Is)) && ins.name !== "stage" && !ins.checked && (ins.dst!.type.kind < TK.Struct || (ins.dst!.type.kind === TK.Union && ins.dst!.type.rep !== Rep.Tagged));
}

function joinBlocks(fn: Fn): void {
  const ways = new Int32Array(fn.blocks.length);
  for (const b of fn.blocks) eachNext(b, n => void ways[n.order]++);
  for (const b of fn.blocks) {
    while (b.ins.length > 0 && b.last().op === Op.Jmp) {
      const next = b.last().to!;
      if (next === b || next === fn.blocks[0] || ways[next.order] !== 1 || (b.isUnsettled && !next.isUnsettled) || (next.cold && !b.cold)) break;
      b.ins.pop();
      for (const ins of next.ins.splice(0)) b.ins.push(ins);
    }
  }
  fn.blocks = fn.blocks.filter(b => b.ins.length > 0);
}

function forwardCopies(fn: Fn): void {
  countDefinitions(fn);
  const source = (v: Var): Var => {
    let at = v;
    while (at.defs === 1 && at.def !== null && at.def.op === Op.Mov && !at.addressed && at.type.kind < TK.Struct) {
      const from = at.def.a!;
      if (from.type !== at.type || from.defs !== 1 || from.addressed) break;
      at = from;
    }
    return at;
  };
  for (const b of fn.blocks) {
    for (const ins of b.ins) {
      if (ins.a !== null) ins.a = source(ins.a);
      if (ins.b !== null) ins.b = source(ins.b);
      for (let i = 0; i < ins.args.length; i++) ins.args[i] = source(ins.args[i]);
      const place = ins.place;
      if (place === null) continue;
      if ((!place.deref || source(place.base) === place.base) && place.projs.every(s => s.index === null || source(s.index) === s.index)) continue;
      const steps = place.projs.map(s => {
        if (s.index === null || source(s.index) === s.index) return s;
        const step = new Proj(s.kind, null, source(s.index), s.from, s.type);
        step.checked = s.checked;
        return step;
      });
      ins.place = new Place(place.deref ? source(place.base) : place.base, place.deref, steps, place.type);
    }
  }
}

function dropIdle(b: Block): void {
  let n = 0;
  for (let i = 0; i < b.ins.length; i++) if (b.ins[i].op !== Op.Nop) b.ins[n++] = b.ins[i];
  b.ins.length = n;
}

function dropUnused(fn: Fn): void {
  for (const v of fn.vars) v.uses = 0;
  for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => void v.uses++);
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = fn.blocks.length - 1; i >= 0; i--) {
      const list = fn.blocks[i].ins;
      for (let j = list.length - 1; j >= 0; j--) {
        const ins = list[j];
        if (ins.op === Op.Nop || ins.dst === null || ins.dst.uses > 0 || !isPure(ins) || ins.name === "keep") continue;
        eachOperand(ins, v => void v.uses--);
        ins.op = Op.Nop;
        changed = true;
      }
    }
  }
  const kept: Var[] = [];
  const keep = (v: Var): void => {
    if (v.uses >= 0) kept.push(v);
    v.uses = -1;
  };
  fn.params.forEach(keep);
  for (const b of fn.blocks) {
    dropIdle(b);
    for (const ins of b.ins) {
      if (ins.dst !== null) keep(ins.dst);
      eachOperand(ins, v => void (v.kind === VK.Temp ? keep(v) : null));
    }
  }
  fn.vars = kept;
  for (let i = 0; i < fn.vars.length; i++) {
    fn.vars[i].id = i;
    fn.vars[i].uses = 0;
  }
}

function canWait(ins: Ins): boolean {
  if (ins.dst === null || ins.dst.defs !== 1 || ins.dst.addressed || ins.dst.type.kind >= TK.Struct && ins.dst.type.kind !== TK.Union) return false;
  if (!ins.isStable && (!isPure(ins) || ins.op === Op.Load || ins.op === Op.Borrow || ins.name.startsWith("stack") || (ins.op === Op.Len && ins.place!.type.kind !== TK.Fixed))) return false;
  if (ins.op === Op.Conv && ins.a!.type.kind === TK.Int && ins.dst.type.kind === TK.Int && !ins.checked) return false;
  let lasts = true;
  eachOperand(ins, v => void (lasts &&= v.kind !== VK.Temp || (v.defs === 1 && !v.addressed)));
  return lasts;
}

export function replace(ins: Ins, old: Var, now: Var): void {
  if (ins.a === old) ins.a = now;
  if (ins.b === old) ins.b = now;
  for (let i = 0; i < ins.args.length; i++) if (ins.args[i] === old) ins.args[i] = now;
  const place = ins.place;
  if (place === null || (place.base !== old && !place.projs.some(s => s.index === old))) return;
  const steps = place.projs.map(s => {
    if (s.index !== old) return s;
    const step = new Proj(s.kind, null, now, s.from, s.type);
    step.checked = s.checked;
    return step;
  });
  ins.place = new Place(place.base === old ? now : place.base, place.deref, steps, place.type);
}

/** If a cell was freed too early, two loads from it differ, so what is found of one does not hold for the other. */
function canRepeat(ins: Ins, where: Block[]): boolean {
  if (where.length === 1 || ins.place === null || !ins.place.deref) return true;
  const v = ins.dst;
  const tests = (u: Ins): boolean => (u.a === v || u.b === v ? u.op !== Op.Store && u.op !== Op.Ret && !u.checked && !(u.op === Op.Conv && u.dst!.type.isBoxed()) : u.place?.base === v && (u.op === Op.Len || u.proven !== 0));
  return !where.some(b => b.ins.some(tests));
}

/** For some variables: the blocks that use them, and how often. */
class Users {
  private readonly first: Int32Array;
  private readonly last: Int32Array;
  private readonly blocks: Block[] = [];
  private readonly counts: int[] = [];
  private readonly next: i32[] = [];

  constructor(count: int) {
    this.first = new Int32Array(count);
    this.last = new Int32Array(count);
    this.first.fill(-2);
    this.last.fill(-1);
  }

  follow(v: Var): void {
    this.first[v.id] = -1;
  }

  /** `isInOrder`: no block but the last is mentioned again. */
  note(v: Var, b: Block, more: int, isInOrder: boolean): void {
    if (v.kind !== VK.Temp || v.id >= this.first.length || this.first[v.id] === -2) return;
    for (let at = isInOrder ? this.last[v.id] : this.first[v.id]; at >= 0; at = this.next[at]) {
      if (this.blocks[at] === b && this.counts[at] > 0) return void (this.counts[at] += more);
    }
    if (more < 0) return;
    const at = this.blocks.push(b) - 1;
    this.counts.push(more);
    this.next.push(-1);
    if (this.last[v.id] < 0) this.first[v.id] = at;
    else this.next[this.last[v.id]] = at;
    this.last[v.id] = at;
  }

  outside(v: Var, b: Block): Block[] {
    const found: Block[] = [];
    for (let at = this.first[v.id]; at >= 0; at = this.next[at]) if (this.counts[at] > 0 && this.blocks[at] !== b) found.push(this.blocks[at]);
    return found;
  }
}

/** What only the rare cases need is done where they need it. */
function postpone(fn: Fn): void {
  countDefinitions(fn);
  const users = new Users(fn.vars.length), usedIn = new Int32Array(fn.vars.length);
  usedIn.fill(-1);
  for (const b of fn.blocks) if (!b.cold) for (const ins of b.ins) if (canWait(ins)) users.follow(ins.dst!);
  for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => users.note(v, b, 1, true));
  for (let i = fn.blocks.length - 1; i >= 0; i--) {
    const b = fn.blocks[i];
    if (b.cold) continue;
    for (let j = b.ins.length - 1; j >= 0; j--) {
      const ins = b.ins[j];
      const where = ins.dst === null || usedIn[ins.dst.id] === i ? [] : users.outside(ins.dst, b);
      if (where.length === 0 || !where.every(u => u.cold && !(u.isUnsettled && ins.name === "stackUsed")) || !canRepeat(ins, where)) {
        eachOperand(ins, v => void (v.kind < VK.Global ? (usedIn[v.id] = i) : 0));
        continue;
      }
      for (const u of where) {
        const c = ins.clone();
        c.module = ins.module;
        c.a = ins.a;
        c.b = ins.b;
        c.args = ins.args.slice();
        c.place = ins.place;
        c.dst = new Var(fn.vars.length, VK.Temp, ins.dst!.type);
        fn.vars.push(c.dst);
        for (const user of u.ins) replace(user, ins.dst!, c.dst);
        u.ins.unshift(c);
        eachOperand(c, v => users.note(v, u, 1, false));
      }
      eachOperand(ins, v => users.note(v, b, -1, false));
      ins.op = Op.Nop;
    }
  }
  fn.blocks.forEach(dropIdle);
}

/** For what is to be copied many times. */
export function tidyBriefly(fn: Fn): void {
  for (let i = 0; i < 2; i++) {
    layOut(fn);
    joinBlocks(fn);
    forwardCopies(fn);
    dropUnused(fn);
  }
  layOut(fn);
  countDefinitions(fn);
}

/** For code that no one has written. */
/** With `facts`, it does what may have to be taken back after the proof. */
export function tidy(fn: Fn, p: Program, facts: Facts | null = null): void {
  layOut(fn);
  joinBlocks(fn);
  forwardCopies(fn);
  dropUnused(fn);
  layOut(fn);
  computeOnce(fn);
  forwardCopies(fn);
  if (decideOnce(fn)) {
    layOut(fn);
    computeOnce(fn);
    forwardCopies(fn);
  }
  chooseOnce(fn, p);
  layOut(fn);
  if (facts !== null) {
    askAhead(fn, p, facts);
    layOut(fn);
    forwardCopies(fn);
    computeOnce(fn);
    forwardCopies(fn);
  }
  keepFloating(fn, p.types);
  keepRaw(fn, p.types);
  const counted = countRounds(fn, p);
  layOut(fn);
  combineTests(fn, p);
  forwardCopies(fn);
  dropUnused(fn);
  if (counted.length > 0) {
    layOut(fn);
    countDefinitions(fn);
    const tree = new Tree(fn);
    for (const c of counted.filter(each => fn.blocks.at(each.head.order) === each.head && each.head.isLoop)) {
      if (facts !== null) jam(p, tree, c);
      joinLimbs(p, tree, c);
    }
    layOut(fn);
    forwardCopies(fn);
    dropUnused(fn);
  }
  joinHalves(fn, p);
  dropUnused(fn);
  if (countWithoutBranches(fn, p)) layOut(fn);
  postpone(fn);
  pairShifts(fn, p.types);
  cutSums(fn, p.types);
  layOut(fn);
  cutLast(fn);
  shareEndings(fn);
  layOut(fn);
}
