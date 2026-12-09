// The types, operations, conditions and flags of instructions.
import type { int } from "dough";

/** How a value lies in memory. From `I32` on these are also the types of values. The numbers are those of the front end. */
export const enum Ty {
  I8,
  U8,
  I16,
  U16,
  I32,
  I64,
  F32,
  F64,
  F80,
  V128,
  V256,
  V512,
  Agg,
  Void,
}
export const sizeOf = (t: Ty): i32 =>
  t <= Ty.U8 ? 1 : t <= Ty.U16 ? 2 : t === Ty.I32 || t === Ty.F32 ? 4 : t <= Ty.F64 ? 8 : t <= Ty.V128 ? 16 : t === Ty.V256 ? 32 : 64;
export const valueOf = (t: Ty): Ty => (t < Ty.I32 ? Ty.I32 : t);
export const unsignedOf = (bytes: int): Ty =>
  bytes === 1 ? Ty.U8 : bytes === 2 ? Ty.U16 : bytes === 4 ? Ty.I32 : bytes === 8 ? Ty.I64 : Ty.V128;

export const enum Op {
  Nop,
  // These lie in no block. `Global`: the symbol in x. `Slot`: its number in x. `FConst`: the bits, of a vector see `Fn.vector`.
  Const,
  FConst,
  Global,
  Slot,
  Undef,
  /** x: the place. */
  Param,
  Phi,
  // From here to `Insn` they depend on nothing but their operands. The first are in the order of the front end.
  Add,
  Sub,
  Mul,
  Div,
  UDiv,
  Mod,
  UMod,
  And,
  Or,
  Xor,
  Shl,
  Shr,
  Sar,
  Rol,
  Ror,
  MulHi,
  UMulHi,
  Neg,
  Not,
  FAbs,
  Sqrt,
  Clz,
  Ctz,
  Popcnt,
  /** x: the type in memory. */
  Bswap,
  /** x: the condition. */
  Cmp,
  /** x: the type in memory. */
  Ext,
  Sext,
  Zext,
  Trunc,
  I2F,
  U2F,
  F2I,
  F2U,
  F2F,
  Bitcast,
  /** Whether it has turned out to be constant. */
  IsKnown,
  /** The number of bits for zero. */
  ClzOrAll,
  CtzOrAll,
  Select,
  /** x: the operation, on signed numbers. */
  Overflows,
  /** a < b ? a : b, and a > b ? a : b. */
  FMin,
  FMax,
  /** The same value, of which nothing is known. */
  Opaque,
  /** The word with the address of the symbol x, plus imm. */
  Imported,
  /** x, imm: see holes.ts */
  Hole,
  /** What `Fn.above` tells of. x: something else may lead there. */
  Above,
  FrameAddr,
  /** Some address in the frame. */
  StackPointer,
  /** What the list has at the place a. x: its length. */
  Lookup,
  /** x: the instruction, y: its shape. */
  Lanes,
  /** x: which of the results of a. */
  Result,
  /** x: the pattern. What it does is in the flags. */
  Insn,
  // The address is a + imm. x: the type in memory, y: the tag.
  Load,
  Store,
  /** To a from b, imm bytes. */
  Copy,
  /** To a, imm bytes with the value x. */
  Fill,
  /** To a, or the symbol x. y: what `Fn.sites` says about it. */
  Call,
  Alloca,
  SpSave,
  SpRestore,
  /** y: the operation. */
  Atomic,
  CmpXchg,
  Fence,
  Prefetch,
  // Of the variable x, until it has been turned into values.
  Get,
  Set,
  // What ends a block.
  Jump,
  Branch,
  /** y: what `Fn.switches` says about it. */
  Switch,
  Ret,
  /** A call in place of a return. */
  Tail,
  Trap,
  Unreachable,
}

/** In `x` of `Clz`: the place of the highest bit is wanted. */
export const FROM_BELOW = 1;
/** Of a shift by a constant */
export const BY_REGISTER = 1;

export const enum Cc {
  Eq,
  Ne,
  Lt,
  Ge,
  Le,
  Gt,
  B,
  Ae,
  Be,
  A,
  Unord,
  Ord,
  /** Equal, or one is NaN */
  Alike,
  Apart,
  /** On floating point numbers: the opposite, which holds for NaN. */
  Neg = 16,
  NotLt = 18,
  NotGe,
  NotLe,
  NotGt,
}

/** Of `F2I`: to the nearest. */
export const ROUNDS = 1;

export const enum Fl {
  /** It does not overflow as a signed number. */
  Fits = 1,
  Volatile = 2,
  Reads = 4,
  Writes = 8,
  /** It is not to be removed, repeated or moved. */
  Stays = 16,
  Bool = 32,
  Aligned = 64,
  /** What is read never changes. */
  Fixed = 128,
  /** Nothing else leads to what it points to. */
  Restrict = 256,
  ThroughWord = 512,
  /** Of `Insn`: it has several results. */
  Direct = 1024,
  NoReturn = 2048,
  HasToJump = 4096,
  Cold = 8192,
  /** The load cannot fault. */
  Safe = 16384,
  /** The sum may lie outside of the object, so the collector would not take it for a reference. It is only to be part of addresses. */
  Loose = 32768,
  // Of a load or a store: it has been searched for in vain, once and twice.
  Missed = Direct,
  GivenUp = ThroughWord,
  /** Of a sum: it is one of numbers, which may lead from one object to another. */
  Counts = ThroughWord,
  /** Of a parameter: nothing changes what it points to. */
  ReadOnly = Aligned,
  /** Of a parameter: see `Place.Fills`. */
  ForResult = Direct,
  /** Of a call: it is no sign that the place is cold. */
  Usual = Fits,
  /** Of a store: what it stores is there already. */
  Pretended = Bool,
  /** Of a load or a store: it is not repeated, split or widened. Such a store also reads, for it lets others see what has been stored. */
  Once = HasToJump,
  /** Of a comparison with a number: what is not below it exceeds it by less than 2^32. */
  Tells = Fits,
  /** Of a comparison: it has been written as one of the order of two variables. */
  OfTwo = Aligned,
}
