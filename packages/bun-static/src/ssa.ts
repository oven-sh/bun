import type { Arm, Class, Instance } from "./infer";
import type { Node } from "./scope";
import { NEVER, type Type } from "./types";

/** Register code, lowered once per function. Each specialization gets its own SSA copy. */
export interface RegInstr {
  op: string;
  dst: number;
  args: number[];
  x: any;
  site: number;
  node: Node;
  /** See parts/proven.ts. */
  fact?: import("./parts/facts").Fact;
  type?: number;
  /** Of a suspension. See parts/idle.ts. */
  idle?: number;
  guards?: import("./parts/guards").Guards;
}
export interface RegBlock {
  instrs: RegInstr[];
  succs: RegBlock[];
  /** The handler sees registers as they were on entry, so an assignment inside `try` ends the block. */
  handler: RegBlock | null;
  /** Some enclosing handler is a `catch` or `finally`, not just the closing of an iterator. */
  guarded: boolean;
  /** The last one that has come by. */
  walk?: number;
}

/** Most instructions have no arms and most blocks no phis. They share this list, which nothing may add to. */
export const EMPTY: never[] = [];
if (process.env.BUN_STATIC_VERIFY) Object.freeze(EMPTY);

let nextValue = 0;
export class Instr {
  id = nextValue++;
  type: Type = NEVER;
  growth = 0;
  arms: Arm[] = EMPTY;
  /** Which operand selects the arm. */
  on = 0;
  cls?: Class;
  error?: string;
  /** A store to an object that nothing else can see yet. */
  init = false;
  instance!: Instance;
  /** It has no arms, and the runtime does it. Unless it is "pure", that may run any dynamic function. */
  dynamic?: "pure" | "runs";
  /** What the last evaluation saw, unless something else that it read has changed since. */
  inputs?: unknown[];
  /** The tracked values that are still needed, once ownership has been inferred. */
  liveAfter!: Set<Instr>;
  /** The last one that has come by. */
  walk = 0;
  constructor(
    public op: string,
    public args: Instr[],
    public x: any,
    public block: Block,
    public site = 0,
    public node: Node = null,
  ) {}
}

/** The successors of a block and its handler, in the order in which they were added. A `Set` is ten times as large. */
class Exits {
  first: Block | null = null;
  second: Block | null = null;
  third: Block | null = null;
  has(b: Block) {
    return b === this.first || b === this.second || b === this.third;
  }
  add(b: Block) {
    if ((this.first ??= b) !== b && (this.second ??= b) !== b && (this.third ??= b) !== b)
      throw new TypeError("a block with more than three exits");
  }
  list(): Block[] {
    const { first, second, third } = this;
    return !first ? EMPTY : !second ? [first] : !third ? [first, second] : [first, second, third];
  }
}

export class Block {
  phis: Instr[] = EMPTY;
  instrs: Instr[] = EMPTY;
  preds: Block[] = EMPTY;
  succs: Block[] = EMPTY;
  handler: Block | null = null;
  guarded = false;
  idom: Block | null = null;
  reached = false;
  /** Successors that inference found reachable, and how many instructions run. */
  taken = new Exits();
  length = 0;
  constructor(public id: number) {}
}

export function base(v: Instr): Instr {
  while (v.op === "pi") v = v.args[0];
  return v;
}

export function dominates(a: Block, b: Block | null): boolean {
  while (b && b.id > a.id) b = b.idom;
  return a === b;
}

export const exits = (b: RegBlock) => (b.handler ? [...b.succs, b.handler] : b.succs);

let walks = 0;
/** Keeps the first of each, and returns how many are left. */
export function dropRepeated(list: Instr[]) {
  const walk = ++walks;
  let kept = 0;
  for (const i of list) if (i.walk !== walk) (list[kept++] = i).walk = walk;
  return (list.length = kept);
}
export function reversePostorder(entry: RegBlock): RegBlock[] {
  const order: RegBlock[] = [];
  const walk = (entry.walk = ++walks);
  // With how many of its exits each has left.
  const stack = [entry];
  const left = [entry.succs.length + +!!entry.handler];
  while (stack.length) {
    const b = stack[stack.length - 1];
    const n = --left[left.length - 1];
    const next = n < 0 ? null : n < b.succs.length ? b.succs[n] : b.handler;
    if (!next) (order.push(stack.pop()!), left.pop());
    else if (next.walk !== walk) ((next.walk = walk), stack.push(next), left.push(next.succs.length + +!!next.handler));
  }
  return order.reverse();
}

export function liveRegisters(entry: RegBlock): Map<RegBlock, Set<number>> {
  const order = reversePostorder(entry);
  const liveIn = new Map(order.map(b => [b, new Set<number>()]));
  // The order of each set decides that of the phis. A block is only done again if a set that it reads is another one.
  const read = new Map<RegBlock, Set<number>[]>();
  order.reverse();
  for (let changed = true; changed;) {
    changed = false;
    for (const b of order) {
      const sets = exits(b).map(s => liveIn.get(s)!);
      if (read.get(b)?.every((set, n) => set === sets[n])) continue;
      read.set(b, sets);
      const live = new Set<number>();
      for (let n = 0; n < b.succs.length; n++) for (const r of sets[n]) live.add(r);
      for (let n = b.instrs.length; n--;) {
        const { dst, args } = b.instrs[n];
        live.delete(dst);
        for (const a of args) live.add(a);
      }
      if (b.handler) for (const r of sets.at(-1)!) live.add(r);
      changed ||= live.size !== liveIn.get(b)!.size;
      liveIn.set(b, live);
    }
  }
  return liveIn;
}

const livenessCache = new WeakMap<RegBlock, Map<RegBlock, Set<number>>>();

/** Of a function with several instances: a form that nothing changes, and the ids that it has used up. */
const models = new WeakMap<RegBlock, { blocks: Block[]; first: number; count: number }>();

export function toSSA(entry: RegBlock): Block[] {
  if (!models.has(entry)) {
    const [liveIn, first] = [livenessCache.get(entry), nextValue];
    if (!liveIn) return construct(livenessCache.getOrInsertComputed(entry, liveRegisters));
    livenessCache.delete(entry);
    models.set(entry, { blocks: construct(liveIn), first, count: nextValue - first });
    nextValue = first;
  }
  const { blocks: model, first, count } = models.get(entry)!;
  const [start, made, blocks] = [nextValue, new Array<Instr>(count), model.map(b => new Block(b.id))];
  const block = (b: Block) => blocks[b.id];
  const instr = (i: Instr) => {
    nextValue = start + i.id - first;
    return (made[i.id - first] ??= new Instr(i.op, i.args, i.x, block(i.block), i.site, i.node));
  };
  const withOperands = (i: Instr) => {
    const copy = instr(i);
    copy.args = i.args.length ? i.args.map(instr) : EMPTY;
    if (i.op === "pi") copy.x = { ...i.x, other: i.x.other instanceof Instr ? instr(i.x.other) : i.x.other };
    return copy;
  };
  for (const from of model) {
    const b = block(from);
    if (from.phis.length) b.phis = from.phis.map(withOperands);
    b.instrs = from.instrs.map(withOperands);
    b.preds = from.preds.map(block);
    b.succs = from.succs.map(block);
    b.handler = from.handler && block(from.handler);
    b.idom = from.idom && block(from.idom);
    b.guarded = from.guarded;
  }
  nextValue = start + count;
  return blocks;
}

function construct(liveIn: Map<RegBlock, Set<number>>): Block[] {
  const order = [...liveIn.keys()];
  const copy = new Map(order.map((b, i) => [b, new Block(i)]));
  const blocks = [...copy.values()];
  for (const b of blocks) ((b.phis = []), (b.instrs = []), (b.preds = []));
  for (const [from, b] of copy) {
    b.succs = from.succs.map(s => copy.get(s)!);
    b.handler = from.handler && copy.get(from.handler)!;
    b.guarded = from.guarded;
    for (const s of exits(from)) copy.get(s)!.preds.push(b);
  }

  const missing = new Instr("const", [], undefined, blocks[0]);
  blocks[0].instrs.push(missing);
  const onEntry: Map<number, Instr>[] = [];
  const onExit: Map<number, Instr>[] = [];
  const along = (from: Block, to: Block, r: number) => (from.handler === to ? onEntry : onExit)[from.id].get(r)!;
  for (const [from, b] of copy) {
    const values = new Map<number, Instr>();
    for (const r of liveIn.get(from)!) {
      if (b.preds.length > 1) b.phis.push(new Instr("phi", [], r, b));
      values.set(r, b.phis.at(-1) ?? (b.id ? along(b.preds[0], b, r) : missing));
    }
    if (b.handler) onEntry[b.id] = new Map(values);
    for (const i of from.instrs) {
      const args = i.args.map(r => values.get(r)!);
      if (i.op !== "mov") b.instrs.push(new Instr(i.op, args, i.x, b, i.site, i.node));
      values.set(i.dst, i.op === "mov" ? args[0] : b.instrs.at(-1)!);
    }
    onExit[b.id] = values;
  }
  for (const b of blocks) for (const phi of b.phis) phi.args = b.preds.map(p => along(p, b, phi.x));

  const same = new Map<Instr, Instr>();
  const find = (v: Instr) => {
    while (v.op === "phi" && same.has(v)) v = same.get(v)!;
    return v;
  };
  for (let before = -1; before !== same.size;) {
    before = same.size;
    for (const b of blocks) {
      b.phis = b.phis.filter(phi => {
        let only: Instr | undefined;
        for (const arg of phi.args) if (find(arg) !== phi && find(arg) !== (only ??= find(arg))) return true;
        if (only) same.set(phi, only);
        return !only;
      });
    }
  }
  for (const b of same.size ? blocks : [])
    for (const list of [b.phis, b.instrs])
      for (const { args } of list) for (let n = 0; n < args.length; n++) args[n] = find(args[n]);

  for (let changed = true; changed;) {
    changed = false;
    for (const b of blocks.slice(1)) {
      const idom = b.preds
        .filter(p => p.idom || !p.id)
        .reduce((x, y) => {
          while (x !== y) x.id > y.id ? (x = x.idom!) : (y = y.idom!);
          return x;
        });
      changed ||= idom !== b.idom;
      b.idom = idom;
    }
  }
  insertNarrowing(blocks);
  return blocks;
}

const MIRROR: Record<string, string> = { lt: "gt", gt: "lt", le: "ge", ge: "le", seq: "seq" };

/** Gives a tested value a new name (`pi`) on each side of the branch. */
function insertNarrowing(blocks: Block[]) {
  const names: Map<Instr, Instr>[] = [];
  for (const b of blocks) {
    const branch = b.preds.length === 1 && b.preds[0].handler !== b ? b.preds[0].instrs.at(-1)! : null;
    let current = b.idom ? names[b.idom.id] : new Map<Instr, Instr>();
    const pis: Instr[] = [];
    if (branch?.op === "br") {
      current = new Map(current);
      const holds = b.preds[0].succs[0] === b;
      const narrow = (v: Instr, test: string, other?: unknown, key?: unknown) => {
        v = base(v);
        if (v.op === "const") return;
        pis.push(new Instr("pi", [current.get(v) ?? v], { test, holds, other, key }, b));
        current.set(v, pis.at(-1)!);
      };
      const test = base(branch.args[0]);
      const [l, r] = test.args;
      if (test.op === "is") narrow(l, "is", test.x);
      else if (test.op === "instanceof") narrow(l, "instanceof", r);
      else if (test.op in MIRROR) {
        narrow(l, test.op, r);
        narrow(r, MIRROR[test.op], l);
        const read = base(l);
        if (test.op === "seq" && read.op === "get" && read.args[1].op === "const" && typeof read.args[1].x === "string")
          narrow(read.args[0], "field", r, read.args[1].x);
      } else narrow(test, "truthy");
    }
    names[b.id] = current;
    for (const { args } of current.size ? b.instrs : [])
      for (let n = 0; n < args.length; n++) args[n] = current.get(args[n]) ?? args[n];
    b.instrs.unshift(...pis);
  }
  for (const b of blocks) for (const phi of b.phis) phi.args = phi.args.map((a, n) => names[b.preds[n].id].get(a) ?? a);
}

/** A store or a deletion that does not throw if it is refused. */
export const isQuiet = (i: Instr) => (i.op === "set" || i.op === "delete") && !i.x && i.instance.fn.isSloppy;
