// The form in which functions are optimized: a graph of blocks, and values that are assigned once.
import { i64, int, wrapI64 } from "dough";
import type { Fact, Known } from "./known.ts";
import { Cc, Fl, Op, Ty, valueOf } from "./ops.ts";

export * from "./ops.ts";

/** The register. */
const CONTEXT = 13;

export class Ins {
  a: Ins;
  b: Ins;
  c: Ins;
  /** What has replaced it, or itself. */
  to: Ins;
  prev: Ins | null = null;
  next: Ins | null = null;
  /** The inputs of a phi, in the order of the predecessors, or the arguments. */
  list: Gc<Ins[]> | null = null;
  known: Known | null = null;
  facts: Fact | null = null;
  imm: i64 = 0n;
  x: i32 = 0;
  y: i32 = 0;
  uses: i32 = 0;
  /** For the pass that is running. */
  mark: i32 = 0;
  fl: u16 = 0;
  /** How many of a, b and c are operands. */
  n: u8 = 0;

  constructor(
    public op: Op,
    public ty: Ty,
    public id: i32,
    public block: Block,
  ) {
    this.a = this.b = this.c = this.to = this;
  }

  get isConst(): boolean {
    return this.op === Op.Const;
  }

  is(value: i64): boolean {
    return this.op === Op.Const && this.imm === value;
  }

  hasCopies = false;

  get floats(): boolean {
    return this.op <= Op.Undef;
  }

  get isInt(): boolean {
    return this.ty <= Ty.I64;
  }

  /** It can be removed if nothing uses it. */
  get isIdle(): boolean {
    return this.op < Op.Store
      ? (this.fl & (Fl.Volatile | Fl.Writes | Fl.Stays)) === 0
      : this.op === Op.Call && (this.fl & (Fl.Writes | Fl.Stays)) === 0;
  }

  /** Its value depends on nothing but its operands. */
  get isPure(): boolean {
    return this.op > Op.Phi && this.op <= Op.Insn && this.op !== Op.Result && (this.fl & (Fl.Reads | Fl.Writes | Fl.Stays)) === 0;
  }

  get mayTrap(): boolean {
    if (this.op === Op.Lookup) return !staysBelow(this.a, this.x);
    return this.op >= Op.Div && this.op <= Op.UMod && this.isInt && !(this.b.isConst && this.b.imm !== 0n && this.b.imm !== -1n);
  }

  get writes(): boolean {
    return (this.fl & (Fl.Writes | Fl.Volatile)) !== 0;
  }

  /** A look at the context has to happen each time, but it cannot fault and leaves all as it is. */
  get changes(): boolean {
    return this.writes && !(this.op === Op.Load && (this.fl & Fl.Writes) === 0 && this.a.op === Op.Param && this.a.x === CONTEXT);
  }

  get touchesMemory(): boolean {
    return (this.fl & (Fl.Reads | Fl.Writes | Fl.Volatile)) !== 0;
  }

  get args(): Gc<Ins[]> {
    return this.list!;
  }

  become(op: Op, a: Ins, b: Ins | null): void {
    this.op = op;
    this.a = a;
    this.b = b ?? this;
    this.c = this;
    this.n = b === null ? 1 : 2;
  }
}

export function resolved(v: Ins): Ins {
  while (v.to !== v) v = v.to;
  return v;
}

/** What has got copies stands for another value at each place, until that is repaired. */
export function resolvedSoFar(v: Ins): Ins {
  while (v.to !== v && !v.hasCopies) v = v.to;
  return v;
}

export function resolveOperands(i: Ins): void {
  if (i.n > 0) i.a = resolved(i.a);
  if (i.n > 1) i.b = resolved(i.b);
  if (i.n > 2) i.c = resolved(i.c);
  const list = i.list;
  if (list !== null) for (let k = 0; k < list.length; k++) list[k] = resolved(list[k]);
}

export function eachOperand(i: Ins, visit: (v: Ins) => void): void {
  "use inline";
  if (i.n > 0) visit(i.a);
  if (i.n > 1) visit(i.b);
  if (i.n > 2) visit(i.c);
  const list = i.list;
  if (list !== null) for (let k = 0; k < list.length; k++) visit(list[k]);
}

export function mapOperands(i: Ins, change: (v: Ins) => Ins): void {
  "use inline";
  if (i.n > 0) i.a = change(i.a);
  if (i.n > 1) i.b = change(i.b);
  if (i.n > 2) i.c = change(i.c);
  const list = i.list;
  if (list !== null) for (let k = 0; k < list.length; k++) list[k] = change(list[k]);
}

export class Loop {
  readonly blocks: Block[] = [];
  readonly inner: Loop[] = [];
  depth: i32 = 1;
  /** It can be entered elsewhere than at its head. */
  isIrregular = false;
  /** It has been seen to make few turns. */
  isShort = false;
  /** See fresh.ts */
  waits: boolean | null = null;

  constructor(
    readonly head: Block,
    public outer: Loop | null,
  ) {}

  has(b: Block): boolean {
    let l = b.loop;
    while (l !== null && l.depth > this.depth) l = l.outer;
    return l === this;
  }
}

export class Block {
  first: Ins | null = null;
  last: Ins | null = null;
  phis: Ins[] = [];
  pred: Block[] = [];
  /** Of a branch: where it goes if the condition holds, and if not. No block is there twice. */
  succ: Block[] = [];
  idom: Block;
  kids: Block[] = [];
  loop: Loop | null = null;
  /** In reverse postorder, or -1. */
  order: i32 = -1;
  // In the tree of dominators.
  from: i32 = 0;
  until: i32 = -1;
  level: i32 = 0;
  mark: i32 = 0;
  /** What the pass that is running makes of it. */
  copy: Block;
  /** That a branch goes to the first successor. */
  chance: number = 0.5;
  /** The program has said so. */
  isChanceTold = false;
  isCold = false;
  // See wide.ts. The first of the wide blocks that dominate it.
  wideFrom: Block | null = null;
  isUnclean = false;
  /** As of the last sweep. */
  callsCold = false;
  calls = false;
  frequency: number = 1.0;

  constructor(public id: i32) {
    this.idom = this.copy = this;
  }

  get end(): Ins {
    return this.last!;
  }

  get depth(): i32 {
    return this.loop?.depth ?? 0;
  }

  get headsLoop(): boolean {
    return this.loop?.head === this;
  }

  dominates(b: Block): boolean {
    return (this.from <= b.from && b.from <= this.until) || this === b;
  }

  append(i: Ins): Ins {
    const last = this.last;
    i.block = this;
    i.prev = last;
    i.next = null;
    if (last === null) this.first = i;
    else last.next = i;
    return (this.last = i);
  }
}

export function insertBefore(at: Ins, i: Ins): Ins {
  const prev = at.prev;
  i.block = at.block;
  i.prev = prev;
  i.next = at;
  at.prev = i;
  if (prev === null) at.block.first = i;
  else prev.next = i;
  return i;
}

/** Its `next` stays, for who is walking the block. */
export function unlink(i: Ins): void {
  const prev = i.prev;
  const next = i.next;
  if (prev === null) i.block.first = next;
  else prev.next = next;
  if (next === null) i.block.last = prev;
  else next.prev = prev;
}

export function replace(i: Ins, by: Ins): void {
  i.to = by;
  by.uses += i.uses;
  drop(i);
}

export function drop(i: Ins): void {
  if (i.op !== Op.Phi) unlink(i);
  eachOperand(i, v => void v.uses--);
  i.op = Op.Nop;
  i.fl = i.n = 0;
  i.list = null;
}

/** An object in the frame. */
export class Slot {
  escapes = true;
  /** A smaller one has become a part of it. */
  hasParts = false;
  /** See `reopen`, which is tried once. */
  isReopened = false;
  /** Its distance from the first argument on the stack, if it is one. */
  incoming: i32 = -1;
  /** The same for a call that is made. */
  outgoing: i32 = -1;

  constructor(
    public size: i32,
    public align: i32,
    /** Bit `n`: the word at `8 * n` cannot have an address in it. The collector has to find the others in one piece. */
    public numbers: i32,
  ) {}
}

/** What a call passes where. It does not change. */
export class Site {
  constructor(
    readonly convention: u8,
    readonly stack: i32,
    /** For a function with variable arguments, or -1. */
    readonly vectors: i32,
    readonly places: Gc<u32[]>,
    readonly results: Gc<Ty[]>,
  ) {}
}

export class Cases {
  // In ascending order, as the signed values of constants.
  low: i64[] = [];
  high: i64[] = [];
  to: Block[] = [];
  /** How likely each is, if that is known. */
  chances: number[] = [];
  /** Of a table, if it goes on behind the last. */
  size = 0;

  constructor(public otherwise: Block) {}

  chanceOf(target: Block): number {
    let [mine, all]: [number, number] = [0.0, 0.0];
    for (let i = 0; i < this.to.length; i++) {
      all += this.chances[i];
      if (this.to[i] === target) mine += this.chances[i];
    }
    return target === this.otherwise ? mine + Math.max(1 - all, 1e-6) : mine;
  }

  /** Behind those that are there. */
  add(low: i64, high: i64, to: Block, chance: number = -1): void {
    const last = this.to.length - 1;
    const joins = last >= 0 && this.to[last] === to && this.high[last] + 1n === low;
    if (chance >= 0 && joins) this.chances[last] += chance;
    else if (chance >= 0) this.chances.push(chance);
    if (joins) return void (this.high[last] = high);
    this.low.push(low);
    this.high.push(high);
    this.to.push(to);
  }

  targetOf(value: i64): Block {
    for (let i = 0; i < this.low.length; i++) if (this.low[i] <= value && value <= this.high[i]) return this.to[i];
    return this.otherwise;
  }
}

export const narrowed = (ty: Ty, v: i64): i64 => (ty === Ty.I64 ? v : wrapI64(v << 32n) >> 32n);
export const inEachByte = (byte: int): i64 => wrapI64(i64(byte) * 0x0101010101010101n);
export const signed = (v: u64): i64 => wrapI64(v);
export const fits32 = (v: i64): boolean => v >= -0x80000000n && v <= 0x7fffffffn;

export class Fn {
  /** How often, when the program was tried out, or -1. */
  entered: number = -1;
  /** The bytes between where the stack ends when it is entered and the address to return to. Less than zero: it makes room for them. */
  above: i32 = 0;
  isStencil = false;
  /** No more is put in place of calls, and callers have their copy. */
  isWhole = false;
  blocks: Block[] = [];
  readonly nowhere = new Block(-1);
  slots: Slot[] = [];
  sites: Site[] = [];
  switches: Cases[] = [];
  /** The types of the variables. */
  variables: Ty[] = [];
  loops: Loop[] = [];
  readonly uppers: i64[] = [0n];
  values: i32 = 0;
  blockIds: i32 = 0;
  epoch: i32 = 0;
  /** For who looks for a fault. */
  shown = "";
  floating: (Ins | null)[] = [null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null];
  private afloat: i32 = 0;
  /** A table for a walk, which leaves it empty. */
  readonly numbered: (Ins | null)[] = [null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null];

  constructor(
    readonly symbol: u32,
    /** Those of the front end. */
    public flags: u32,
    public features: u32,
  ) {
    this.nowhere.from = this.nowhere.level = -1;
    this.nowhere.until = 0x7fffffff;
  }

  get entry(): Block {
    return this.blocks[0];
  }

  /** Counts how often the blocks have been put in order, and tells for which time loops have been found and frequencies estimated. */
  shape = 0;
  loopsOf = -1;
  estimateOf = -1;
  /** It has changed so much that what has failed is worth another try. */
  hasLanesOfTurns = false;
  /** Branches have become choices between floating point numbers. */
  hasLimits = false;
  /** It has not run when the program was tried out, so it is to be short. */
  get isSmall(): boolean {
    return this.entered === 0 && !this.isStencil;
  }

  /** It has a loop without calls. Should it run after all, the time goes to its loops, which are not to be short. */
  turnsTightly = false;
  /** Turns of loops may be made side by side. */
  takesLanes = true;

  /** See wide.ts. */
  answer: u32 = 0;
  isRenewed = false;

  newBlock(): Block {
    const b = new Block(this.blockIds++);
    this.blocks.push(b);
    return b;
  }

  make(op: Op, ty: Ty): Ins {
    return new Ins(op, ty, this.values++, this.nowhere);
  }

  make1(op: Op, ty: Ty, a: Ins): Ins {
    const i = this.make(op, ty);
    i.a = a;
    i.n = 1;
    a.uses++;
    return i;
  }

  make2(op: Op, ty: Ty, a: Ins, b: Ins): Ins {
    const i = this.make1(op, ty, a);
    i.b = b;
    i.n = 2;
    b.uses++;
    return i;
  }

  make3(op: Op, ty: Ty, a: Ins, b: Ins, c: Ins): Ins {
    const i = this.make2(op, ty, a, b);
    i.c = c;
    i.n = 3;
    c.uses++;
    return i;
  }

  compare(cc: i32, a: Ins, b: Ins): Ins {
    const i = this.make2(Op.Cmp, Ty.I32, a, b);
    i.x = cc;
    return i;
  }

  load(mt: Ty, a: Ins, offset: i64, tag: i32): Ins {
    const i = this.make1(Op.Load, valueOf(mt), a);
    i.x = mt;
    i.y = tag;
    i.imm = offset;
    i.fl = Fl.Reads;
    return i;
  }

  store(mt: Ty, a: Ins, offset: i64, value: Ins, tag: i32): Ins {
    const i = this.make2(Op.Store, Ty.Void, a, value);
    i.x = mt;
    i.y = tag;
    i.imm = offset;
    i.fl = Fl.Writes;
    return i;
  }

  phi(b: Block, ty: Ty): Ins {
    const i = this.make(Op.Phi, ty);
    i.block = b;
    i.list = [];
    b.phis.push(i);
    return i;
  }

  /** With the same operands. */
  /** What others may write is read once. */
  clone(i: Ins): Ins {
    if (i.op === Op.Load && (i.fl & Fl.Fixed) === 0) throw new Error("a load is repeated");
    return this.cloneForWay(i);
  }

  /** It runs in place of `i`, or in another turn. */
  cloneForWay(i: Ins): Ins {
    const it = this.make(i.op, i.ty);
    if (i.n > 0) it.a = i.a;
    if (i.n > 1) it.b = i.b;
    if (i.n > 2) it.c = i.c;
    it.n = i.n;
    it.x = i.x;
    it.y = i.y;
    it.fl = i.fl;
    it.imm = i.imm;
    if (i.list !== null) it.list = i.args.slice();
    return it;
  }

  /** There is one of each. */
  float(op: Op, ty: Ty, x: i32, imm: i64): Ins {
    const mask = this.floating.length - 1;
    let at = (Math.imul(int(imm & 0xffffffffn) ^ int((imm >> 29n) & 0xffffffffn) ^ (x << 7) ^ (op << 4) ^ ty, 0x9e3779b1) >>> 9) & mask;
    for (let it = this.floating[at]; it !== null; it = this.floating[at]) {
      if (it.imm === imm && it.x === x && it.op === op && it.ty === ty) return it;
      at = (at + 1) & mask;
    }
    const it = this.make(op, ty);
    it.x = x;
    it.imm = imm;
    this.floating[at] = it;
    if (++this.afloat * 2 > mask) this.makeRoomAfloat();
    return it;
  }

  private makeRoomAfloat(): void {
    const old = this.floating;
    this.floating = [];
    for (let i = 0; i < old.length * 4; i++) this.floating.push(null);
    const mask = this.floating.length - 1;
    for (const it of old) {
      if (it === null) continue;
      let at =
        (Math.imul(int(it.imm & 0xffffffffn) ^ int((it.imm >> 29n) & 0xffffffffn) ^ (it.x << 7) ^ (it.op << 4) ^ it.ty, 0x9e3779b1) >>> 9) &
        mask;
      while (this.floating[at] !== null) at = (at + 1) & mask;
      this.floating[at] = it;
    }
  }

  /** Without gaps. Returns how many there are. */
  renumber(): int {
    this.values = 0;
    for (const it of this.floating) if (it !== null) it.id = this.values++;
    for (const b of this.blocks) {
      for (const phi of b.phis) phi.id = this.values++;
      for (let i = b.first; i !== null; i = i.next) i.id = this.values++;
    }
    return this.values;
  }

  forgetUsesOfFloating(): void {
    for (const it of this.floating) if (it !== null) it.uses = 0;
  }

  const(ty: Ty, v: i64): Ins {
    return this.float(Op.Const, ty, 0, narrowed(ty, v));
  }

  int(v: int): Ins {
    return this.float(Op.Const, Ty.I32, 0, i64(v));
  }

  /** `imm` has the lower half, and x is the number of the upper one in `uppers`, or zero if they are the same. */
  vector(low: i64, high: i64, ty: Ty = Ty.V128): Ins {
    if (low !== high && this.uppers.indexOf(high, 1) < 0) this.uppers.push(high);
    return this.float(Op.FConst, ty, low === high ? 0 : this.uppers.indexOf(high, 1), low);
  }

  undef(ty: Ty): Ins {
    return this.float(Op.Undef, ty, 0, 0n);
  }

  newSlot(size: i32, align: i32, numbers: i32): Ins {
    return this.float(Op.Slot, Ty.I64, this.slots.push(new Slot(size, align, numbers)) - 1, 0n);
  }
}

/** It is `b`, but no more than the constant `c`. */
export const isLimited = (v: Ins): boolean =>
  v.op === Op.Select && v.a.op === Op.Cmp && v.a.x === Cc.B && v.a.a === v.b && v.a.b === v.c && v.c.isConst;

/** Wherever it is computed. */
function staysBelow(v: Ins, end: int): boolean {
  if (v.op === Op.Zext) v = v.a;
  if (v.op === Op.Load || v.op === Op.Ext) return v.x === Ty.U8 && end > 255;
  if (v.op === Op.And) return v.b.isConst && v.b.imm >= 0n && v.b.imm < i64(end);
  return isLimited(v) && v.c.is(i64(end - 1));
}
