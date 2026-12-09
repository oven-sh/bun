// Instructions of the processor, with registers that are yet to be chosen.
import { int, u64, wrapU64 } from "dough";
import type { Block } from "./ir.ts";

export const enum R {
  Ax,
  Cx,
  Dx,
  Bx,
  Sp,
  Bp,
  Si,
  Di,
  R8,
  R9,
  R10,
  R11,
  R12,
  R13,
  R14,
  R15,
  X0,
  /** Only EVEX can name these. */
  X16 = 32,
  /** The operand lies in the frame, or is made anew. */
  Memory = 48,
}
export const INTEGERS: u32 = 0xffef;
export const VECTORS: u32 = 0xffff0000;
export const WORDS_OF_BOUND = 8;
/** In `mask`: what lies in memory is one lane, and stands for all. */
export const REPEATS = 16;
/** In a set that ends ahead of `R.X16`. */
export const bit = (r: int): u32 => (r < R.X16 ? (1 << r) >>> 0 : 0);
// Sets of all registers.
export const UPPER: u64 = 0xffff00000000n;
export const one = (r: int): u64 => wrapU64(1n << u64(r & 63));
export const but = (all: u64, some: u64): u64 => wrapU64(all & ~some);

/** How the registers ahead of `R.X16` are shared out. */
export class Registers {
  readonly vectors: u32;

  constructor(
    readonly firstVector: int,
    readonly integers: u32,
    /** By calls, as a rule. */
    readonly leftAlone: u32,
    /** It costs nothing to take them for a moment. */
    readonly notSaved: u64,
    /** Those that calls leave alone are last. */
    readonly preferred: int[],
  ) {
    this.vectors = (-1 << firstVector) >>> 0;
  }
}
/** Those that need no prefix come first. */
export const OF_X64 = new Registers(R.X0, INTEGERS, 0xf028, 0xfc7n, [0, 1, 2, 6, 7, 8, 9, 10, 11, 3, 5, 14, 15, 12, 13]);
/** x0 to x13, x19 to x28, v0 to v7, and v16 to v31: see arm64/words.ts. */
export const OF_ARM64 = new Registers(
  24,
  0xffffff,
  0xff6000,
  0x9fffn,
  [9, 10, 11, 12, 15, 8, 7, 6, 5, 4, 3, 2, 1, 0, 14, 16, 17, 18, 19, 20, 21, 22, 23, 13],
);

/** Of an operand, beside the number of a register or of the operand to which it is tied. */
export const enum How {
  Fixed = 32,
  /** The result is in the register of an operand. */
  Tied = 64,
  /** A result from all operands, an operand from all results. */
  Apart = 128,
  OrMemory = 256,
  /** Nothing uses it afterwards. */
  Dies = 512,
}

export const enum Form {
  RegRm,
  // With a digit in place of the register.
  RmImm,
  Rm,
  /** With VEX, whatever the function has. */
  Vex,
  /** Into the mask register `x`. */
  ToMask,
  /** `x` has the numbers of the mask registers, for what no operand stands for: the register, the third, the last. */
  Masks,
  Add,
  AddImm,
  ShlImm,
  Lea,
  Copy,
  Const,
  Zero,
  Ones,
  Hole,
  Bswap,
  SetCc,
  Cmov,
  Div,
  Bytes,
  Insn,
  Alloca,
  Enter,
  Call,
  // What the allocator adds. In `x`: the home.
  Reload,
  Evict,
  Spill,
  Swap,
  /** From the home `symbol`, or made anew. */
  Transfer,
  SetUp,
  TearDown,
  // What ends a block.
  Jump,
  Branch,
  Table,
  Ret,
  Tail,
  Trap,
  End,
}

/** What an address is counted from. */
export const enum Base {
  None,
  Register,
  Slot,
  Outgoing,
  Incoming,
  Symbol,
  /** The word that holds the address of the symbol. */
  Word,
  /** A piece that calls the symbol. */
  Aside,
  /** The symbol says what has to be done to a copy. */
  Hole,
  Pool,
  Table,
}

/** Of a cold block: it calls nothing but what serves, such blocks lead there from what is warm and back, and from or to a call. */
export const enum Near {
  IsPlain = 1,
  IsEntered = 2,
  GoesBack = 4,
  IsOnAWay = 7,
  IsBehind = 8,
  IsAhead = 16,
}

export const enum Mf {
  SetsFlags = 1,
  ReadsFlags = 2,
  /** Zero and sign tell about the result. */
  Tests = 4,
  Commutes = 8,
  /** Of a condition: or else if a number is none. */
  OrParity = 16,
  Locks = 32,
  /** A number of one byte follows. */
  Imm8 = 64,
  /** What the register has held is not to be waited for. */
  ClearsFirst = 128,
  /** What stands in place of the address is a byte register. */
  FromByte = 256,
  ClearsUpper = 512,
  /** Of a comparison: it is written the other way round. */
  Swapped = 1024,
  /** The byte that follows is the register of the last operand. */
  NamesLast = 2048,
  /** What lies in memory is less than a whole vector. */
  Partly = 4096,
  /** Of a pattern: its mask is in place already. */
  HasMask = 8192,
  /** Of a jump: what lies above is given up first. */
  Closes = 16384,
  /** It cannot name the registers from `R.X16` on, which the function uses. */
  StaysLow = 16384,
  /** Of a store of zero: it may read what has been there. */
  MayRead = NamesLast,
  /** Of a call: it does not come back, and does without the frame. */
  LeadsOut = Imm8,
  /** Of a call: it is to what keeps the registers. */
  Serves = HasMask,
  /** It lies where the processor is known to have that. */
  Vex = 32768,
}

/** Of `code`: the opcode, then what goes ahead of it. */
export const enum Code {
  X0f = 0x100,
  X0f38 = 0x200,
  X0f3a = 0x300,
  P66 = 0x400,
  Pf3 = 0x800,
  Pf2 = 0xc00,
  /** It has a form with VEX. */
  Sse = 0x1000,
  Wide = 0x2000,
  /** It only has a form with EVEX. */
  Evex = 0x4000,
}

export class M {
  // The operands, results first, in `Machine`.
  at: i32 = 0;
  defs: u8 = 0;
  count: u8 = 0;
  base = Base.None;
  // The numbers of operands, or -1. Without an address, `baseAt` is the register that stands in its place.
  regAt: i8 = -1;
  /** The one that only VEX has. */
  thirdAt: i8 = -1;
  baseAt: i8 = -1;
  indexAt: i8 = -1;
  /** Of a pattern: the last mask register that it may change. */
  shift: u8 = 0;
  /** The register that tells which lanes are written, and 128 if the others become zero. */
  mask: u8 = 0;
  fl: u16 = 0;
  disp: i32 = 0;
  /** The symbol, the slot or the place in the pool. */
  symbol: i32 = 0;
  /** The digit, the condition, the pattern. */
  x: i32 = 0;
  clobbers: u32 = 0;
  imm: i64 = 0n;
  // What is added to the distance, and to the number, when the code is copied.
  inDisp: u16 = 0;
  inImm: u16 = 0;

  constructor(
    public form: Form,
    public code: u16,
    public size: u8,
  ) {}
}

export const needsFrame = (it: M): boolean => it.form === Form.Call && it.base !== Base.Aside && (it.fl & Mf.LeadsOut) === 0;

export class MBlock {
  code: M[] = [];
  pred: MBlock[] = [];
  succ: MBlock[] = [];
  /** What the phis have become, and by predecessor what it brings for them. */
  params: i32[] = [];
  brought: i32[][] = [];
  /** By successor: which of its predecessors this is. */
  among: i32[] = [];
  /** Its table has them, not distances. */
  hasAddresses = false;
  /** By case of a table: the number of the successor. */
  cases: i32[] = [];
  /** That it goes to the first of two successors. */
  chance: number = 0.5;
  hasFrame = false;
  isWide = false;
  near: u8 = 0;
  /** It is cold, and lies with what is warm. */
  get isNear(): boolean {
    return (this.near & Near.IsOnAWay) === Near.IsOnAWay && this.near > Near.IsOnAWay;
  }
  /** It can only be reached from a block ahead of it, and takes over what that leaves. */
  get follows(): boolean {
    return this.pred.length === 1 && this.params.length === 0 && this.pred[0].index < this.index;
  }

  /** If it begins a loop that is to be aligned: the block that ends it. */
  endOfLoop: MBlock | null = null;
  offset: i32 = -1;

  constructor(
    public index: i32,
    readonly of: Block,
    public frequency: number,
    public isCold: boolean,
  ) {}

  get end(): M {
    return this.code[this.code.length - 1];
  }
}

export function frequencyOf(from: MBlock, to: MBlock): number {
  if (from.succ.length === 1) return from.frequency;
  if (to.pred.length === 1) return to.frequency;
  return from.frequency * (from.succ[0] === to ? from.chance : 1 - from.chance);
}

export class Machine {
  blocks: MBlock[] = [];
  // By operand.
  readonly value: i32[] = [0];
  readonly how: u16[] = [0];
  readonly reg: u8[] = [0];
  // By value: its size, times two, plus one for a vector register, and what makes it anew.
  readonly kind: u8[] = [0];
  readonly remake: (M | null)[] = [null];
  /** By value: the register that the caller wants it back in, or -1. */
  readonly kept: i8[] = [-1];
  /** By value that is made anew: what dominates its uses. */
  readonly above: (Block | null)[] = [null];
  readonly pool: u8[] = [];
  /** What in the pool means the same anywhere: where it begins, its size, and what its address is a multiple of. */
  readonly numbers: i32[] = [];
  readonly pieces: u8[] = [];
  /** Where the pool has the distance to a symbol: the place, the symbol, the addend. */
  readonly distances: i32[] = [];
  /** By instruction with a pattern, at `symbol`: the kind and the type of each operand. */
  readonly bounds: i32[] = [];
  readonly tables: MBlock[] = [];
  /** What is made anew, and not ahead of loops. */
  readonly local = new Set<i32>();
  usable: u32;
  isStencil = false;
  isSmall = false;
  hasOnlyLoopsAtHand = false;
  /** How often a block has to run for that, if the program has been tried out. */
  staysDecodedFrom: number = 0.0;
  /** Other programs than those that have been counted use it in other ways. */
  mayBeHot = false;
  /** As in `World`, if it can be relied on. */
  always: i64[] = [];
  /** Of a stencil: how far behind a multiple of 32 it starts, and that distances take a byte. */
  /** See `Fn.above`. */
  room: i32 = 0;
  cuts = false;
  /** It can call without a frame. */
  beginsAligned = false;
  /** The registers for integers that are going to be renamed. */
  named: u32 = 0;
  /** What touches memory says so: see `on_fault`. */
  mayFault = false;
  numberFrom = 0;
  hasVex = false;
  hasUpper = false;
  hasWide = false;
  hasFramePointer = false;
  movesStack = false;
  /** A call can return twice, and has to find the frame as it has left it. */
  comesBack = false;
  outgoing: i32 = 0;
  alignment: i32 = 16;
  /** By value: the number of its home in the frame. */
  home: Int32Array = new Int32Array(0);
  readonly sizeOfHome: i32[] = [0];
  // How far from the lower end of the frame.
  placeOfHome: Int32Array = new Int32Array(0);
  placeOfSlot: Int32Array = new Int32Array(0);
  /** The size of the frame without the address to return to, and by how much the stack pointer is moved. The rest lies below it. */
  extent: i32 = 0;
  frame: i32 = 0;
  pushes = false;
  /** The registers that it changes. */
  changes: u32 = 0;

  constructor(readonly file: Registers) {
    this.usable = (file.integers | file.vectors) >>> 0;
  }

  get isArm64(): boolean {
    return this.file.firstVector !== R.X0;
  }

  kindOf(isVector: boolean): u64 {
    return isVector ? u64(this.file.vectors) | UPPER : u64(this.file.integers);
  }

  newValue(size: int, isVector: boolean): i32 {
    this.remake.push(null);
    this.kept.push(-1);
    this.above.push(null);
    return this.kind.push(size * 2 + (isVector ? 1 : 0)) - 1;
  }

  /** A block on the edge to the successor. */
  split(from: MBlock, n: int): MBlock {
    const [to, among] = [from.succ[n], from.among[n]];
    const b = new MBlock(
      this.blocks.length,
      to.of.depth < from.of.depth ? to.of : from.of,
      frequencyOf(from, to),
      from.isCold || to.isCold || (this.isStencil && 16 * frequencyOf(from, to) < from.frequency),
    );
    b.isWide = to.isWide;
    b.pred.push(from);
    b.succ.push(to);
    b.among.push(among);
    to.pred[among] = from.succ[n] = b;
    from.among[n] = 0;
    this.blocks.push(b);
    return b;
  }

  sizeOf(v: i32): i32 {
    return this.kind[v] >> 1;
  }

  /** To make it takes no longer than to copy it. */
  isCheap(v: i32): boolean {
    const it = this.remake[v];
    return (
      it !== null && it.base === Base.None && (it.form === Form.Const || it.form === Form.Zero || (it.form === Form.Hole && it.inImm < 9))
    );
  }

  isVector(v: i32): boolean {
    return (this.kind[v] & 1) === 1;
  }

  /** The results have to come first. */
  operand(m: M, v: i32, how: u16): i8 {
    if (m.count === 0) m.at = this.value.length;
    this.value.push(v);
    this.how.push(how);
    this.reg.push(R.Memory);
    return m.count++;
  }

  def(m: M, v: i32, how: u16 = 0): M {
    this.operand(m, v, how);
    m.defs++;
    return m;
  }

  use(m: M, v: i32, how: u16 = 0): M {
    this.operand(m, v, how);
    return m;
  }
}
