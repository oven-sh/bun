"use dough";

/**
 * r: a register. w: 32 bits in two units. q: 64 bits in four. j: how far to go from the start of the instruction, as w.
 * s: what ends an instruction that an exception can come out of, see `Site`. The upper half of a register with 32 bits means nothing.
 */
export const enum Op {
  Unreachable,
  /** Where a function returns to that was called from outside. */
  Exit,
  /** Where a function returns to that was called from another instance. */
  Restore,
  TooLarge,
  Outside,
  /** Where a function returns to that was called from a braid. The next instruction follows. */
  Ascend,
  // The head of a function. h: where one is, as w. That is also the number of its gate.
  First, // r(link) w(function)
  Enter, // r(link) w(function) w(where it goes on) n(how often until it is braided)
  Native, // r(link) w(function)
  /** A `Look` follows. */
  Round, // r(link) w(gate) n(how often until it is braided)
  /** In place of a `Round` at which a compiled copy can begin */
  GoOver,
  Look, // w(function)
  Zero, // r(first) r(end)
  Jump, // j
  BrTable, // r w(count) j... j(otherwise)
  Return0, // r(link)
  Return1, // r(link) r
  Call, // r(first) r(link) h s
  CallImport, // r(first) w(function) s
  CallIndirect, // r(first) r(link) r(index) w(type) w(table) s
  CallRef, // r(first) r(link) r(function) w(type) s
  TailCall, // r(link) r(where it goes) h
  TailImport, // r(link) w(function)
  TailIndirect, // r(link) r(index) w(type) w(table)
  TailRef, // r(link) r(function)
  Mov, // r r
  MovWide,
  MovRef,
  Const32, // r w
  Const64, // r q
  ConstWide, // r q q
  /** With zeros above. */
  Widen, // r r
  Select, // r r r r(condition)
  SelectWide,
  SelectRef,
  GlobalGet, // r w
  GlobalSet,
  /** One of the first 256. */
  NearGet, // r n
  NearSet,
  /** One that others can change. */
  SharedGet, // r w
  SharedSet,
  ClearRefs, // r(first) r(end)
  Throw, // r(first) w(tag) s
  ThrowRef, // r s
  JNull, // r j
  JNotNull,
  JFits, // r w(type) j
  JNotFits,
  Other, // r(first) n(what) w w
  Access, // r(first) n(what) n(memory, and the lane times 256) q(offset)
  Copy, // r r r
  Fill, // r r r
  TryCopy, // r r r r n(direction)
  TryFill, // r r r r n(size)
  Vector, // r r r r n(what) n(lane)
  Unary, // r r n(what)
  Binary, // r r r n(what)
  // r r r, in the order of WebAssembly
  Add32,
  Sub32,
  Mul32,
  DivS32,
  DivU32,
  RemS32,
  RemU32,
  And32,
  Or32,
  Xor32,
  Shl32,
  ShrS32,
  ShrU32,
  Rotl32,
  Rotr32,
  Add64,
  Sub64,
  Mul64,
  DivS64,
  DivU64,
  RemS64,
  RemU64,
  And64,
  Or64,
  Xor64,
  Shl64,
  ShrS64,
  ShrU64,
  Rotl64,
  Rotr64,
  // r r w
  Add32I,
  Mul32I,
  And32I,
  Or32I,
  Xor32I,
  Shl32I,
  ShrS32I,
  ShrU32I,
  Rotl32I,
  SubFrom32I,
  Add64I,
  Mul64I,
  And64I,
  Or64I,
  Xor64I,
  Shl64I,
  ShrS64I,
  ShrU64I,
  Rotl64I,
  // r r r
  AddF32,
  SubF32,
  MulF32,
  DivF32,
  AddF64,
  SubF64,
  MulF64,
  DivF64,
  // r r q
  AddF64I,
  MulF64I,
  DivF64I,
  // r r r
  Eq32,
  Ne32,
  LtS32,
  LtU32,
  LeS32,
  LeU32,
  Eq64,
  Ne64,
  LtS64,
  LtU64,
  LeS64,
  LeU64,
  EqF32,
  NeF32,
  LtF32,
  LeF32,
  EqF64,
  NeF64,
  LtF64,
  LeF64,
  // r r j
  JEq32,
  JNe32,
  JLtS32,
  JLtU32,
  JLeS32,
  JLeU32,
  JEq64,
  JNe64,
  JLtS64,
  JLtU64,
  JLeS64,
  JLeU64,
  JEqF32,
  JNeF32,
  JLtF32,
  JLeF32,
  JNotLtF32,
  JNotLeF32,
  JEqF64,
  JNeF64,
  JLtF64,
  JLeF64,
  JNotLtF64,
  JNotLeF64,
  // r w j, in the order of WebAssembly
  JEq32I,
  JNe32I,
  JLtS32I,
  JLtU32I,
  JGtS32I,
  JGtU32I,
  JLeS32I,
  JLeU32I,
  JGeS32I,
  JGeU32I,
  JEq64I,
  JNe64I,
  JLtS64I,
  JLtU64I,
  JGtS64I,
  JGtU64I,
  JLeS64I,
  JLeU64I,
  JGeS64I,
  JGeU64I,
  JAnd32I,
  JNotAnd32I,
  // r j
  JZero,
  JNotZero,
  // r r
  Eqz32,
  Eqz64,
  Clz32,
  Ctz32,
  Extend8,
  Extend16,
  Extend32,
  ZeroExtend32,
  NegF32,
  AbsF32,
  NegF64,
  AbsF64,
  SqrtF64,
  F64OfS32,
  F64OfU32,
  F64OfS64,
  F32OfS32,
  S32OfF64,
  Promote,
  Demote,
  // r r(address) w(offset)
  Load8S,
  Load8U,
  Load16S,
  Load16U,
  Load32S,
  Load32U,
  Load64,
  Store8,
  Store16,
  Store32,
  Store64,
  Load128,
  Store128,
  // r r r w(offset): the address is a sum
  Load8SSum,
  Load8USum,
  Load16SSum,
  Load16USum,
  Load32SSum,
  Load32USum,
  Load64Sum,
  // r(address) w(offset) w(value)
  Store8I,
  Store16I,
  Store32I,
  Store64I,
  /** r r r n: the second plus the third, which is shifted. */
  AddShifted32,
  // x: a register with a reference
  Null, // x
  NotNull,
  IsNull, // r x
  Length,
  GetLoose, // x x
  SetLoose,
  Same, // r x x
  CellGet, // x w
  CellSet,
  Cast, // x w(type)
  GetNear, // r x n(place)
  GetMore,
  GetRef, // x x n
  GetBoxed,
  SetNear, // x r n(place)
  SetMore,
  SetRef, // x x n
  ElementRef, // x x r
  ElementTight,
  SetElementTight, // x r x
  SetElementRef,
  Element, // r x r n(kind)
  SetElement, // x r r n(kind)
  Fits, // r x w(type)
  Blank, // x w(place of the type) w(of the first that takes as much room)
  /** `Native`, for braids. It ends like a call. */
  Relay, // r(link) r(link) w(0) w(function) n(256 times the registers that the copy leaves alone)
  // Only in braids. The place of a call is that of its `Ascend`.
  Descend = 256, // r(first) w(gate)
  DescendIndirect, // r(first) r(index) w(type)
  DescendAside, // r(first) j
  PassOn, // w(gate)
  Back,
  Small, // r w
  ByRow, // r
  AddTwice32, // r r r
  AddFourTimes32,
  AddEightTimes32,
  /** What compiler/braids.ts adds. */
  LowHalf, // r q
  HighHalf,
  NoBits, // r
  AllBits,
  DescendRef, // r(first) x
  // By place, or by kind
  GetN0,
  GetF0 = GetN0 + 8,
  SetN0 = GetF0 + 5,
  SetF0 = SetN0 + 8,
  Element8S = SetF0 + 5,
  SetElement8 = Element8S + 6,
  Low8 = 312, // r r
  Low16,
  // All operands are in registers of the processor.
  Pick = 320, // r r n
  Slide, // r r r n
  Mix32,
  Shuffle, // r r r
  ZipLow8, // and 16, 32, 64
  ZipHigh8 = 328,
  Extract8S = 332, // r r n
  Extract8U,
  Extract16S,
  Extract16U,
  Extract32,
  Extract64,
  Replace8, // r r r n
  Replace16,
  Replace32,
  Replace64,
  Shl16By, // r r n
  ShrS16By,
  ShrU16By,
  Shl32By,
  ShrS32By,
  ShrU32By,
  Shl64By,
  ShrU64By,
  // s has a struct or `NOTHING`.
  Tighten, // s x
  Loosen, // x s
  /** What is something */
  PutBack, // x s
  Take, // s x
  TakeCast, // s w(heap type) x
  MovTight, // s s
  SelectTight, // s s s r
  Nothing, // s
  Something,
  IsNothing, // r s
  SameTight, // r s s
  JNothing, // s j
  JSomething,
  JFitsTight, // s w(heap type) n(whether null does)
  JNotFitsTight,
  CastTight,
  FitsTight, // r s w n
  TightCell, // s w
  TightAtHand,
  PutCell,
  BlankTight,
  // As those above
  TightN0,
  TightF0 = TightN0 + 8,
  TightMore = TightF0 + 5,
  TightRef,
  TightBoxed,
  TightLoose,
  TightElement,
  PutN0,
  PutF0 = PutN0 + 8,
  PutMore = PutF0 + 5,
  PutRef,
  PutLoose,
  PutElement,
  // What `Unary` and `Binary` do. Where the result would not fit, they give up.
  SqrtF32,
  S32OfF32,
  U32OfF32,
  U32OfF64,
  S64OfF32,
  S64OfF64,
  F32OfU32,
  Clz64,
  Ctz64,
  Ones32,
  Ones64,
  CeilF32, // and `floor`, `trunc`
  CeilF64 = CeilF32 + 3,
  MinF32 = CeilF64 + 3,
  MaxF32,
  SignF32,
  MinF64,
  MaxF64,
  SignF64,
  /** The last byte is written first, so that it is all or nothing. */
  CopyFew, // r r r
  FillFew,
  /** What is outside is for the loop to find. */
  TryUpFew, // r r r r
  TryDownFew,
  TryFillFew,
  // For `i31`, which is not null
  IsSmall, // r x
  CastSmall, // x
  JSmall, // x w j
  JNotSmall,
  // What `Other` and `Access` do: the result, the operands, a number
  MakeSmall, // x r
  SmallS, // r x
  SmallU,
  Pages, // r
  FuncAt, // x - - - w
  ValueAt, // x r - - w
  PutValue, // - r x - w
  AtomicLoad8, // r r - - w, and 16, 32, 64
  PassIndirect = AtomicLoad8 + 4, // r(link) r(index) w(type) r(where the link goes)
  PassRef, // r(link) x
  /** And on, by the numbers of WebAssembly. */
  Lanes = 512, // r r r r
  Step = 1021,
  StepOrJump, // w(the place of the next) j
  Leave,
}

/** How much can be read from where an instruction begins. */
export const LONGEST = 16;

/** Counted back from the next instruction. */
export const enum Site {
  /** The register with the link of the function that it is in. */
  Link = 5,
  /** How far it is from the next instruction to the innermost `Try`, or 0. */
  Try = 4,
}

/** It lies among the code. What is far away is counted from its start. */
export const enum Try {
  /** The one to look at next, or 0. */
  Outer = 0,
  Count = 2,
  Clauses = 3,
}

export const enum Clause {
  /** Or `ALL`. */
  Tag = 0,
  Target = 2,
  /** The register for the first value. */
  Values = 4,
  /** The register for the exception, or 0. */
  Exception = 5,
  Size = 6,
}
export const ALL = 0xffffffff;

/** Added to what follows the prefix. */
export const enum Prefix {
  Simd = 0x1000,
  Atomic = 0x2000,
  Gc = 0x3000,
  Misc = 0x4000,
}
