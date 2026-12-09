"use dough";
// Which stencils there are. See "Braids" in LANGUAGE.md.
import { formOf, isArm64, popcount64, traitsOf, u64, wrapU64 } from "dough";
import { H, interpreter, Op, Prefix, ref } from "./index.ts";

/** Where the register is that a unit names. */
export const enum In {
  Window,
  Word,
  Double,
  Single,
  First,
  Zero,
  Number,
  Vector,
}
const IS_FAR = 1 << 30;
const IS_FOR_SMALL = 1 << 31;
const WIDTHS = 65536;
const LOSES_ALL = 7;
const CASES = Op.Leave + 1;
/** For a while. They could not share a register then. */
const CHANGES_OPERANDS = 0xe000;
const CHANGES_FIRST = 0x1000;
export const NO_STENCIL = 0xffff;
export const FLOATS = (1 << In.Double) | (1 << In.Single) | (1 << In.Vector);

function count(places: u8): int {
  "use inline";
  return popcount64(u64(places));
}

export class Forms {
  // By case. A bit for each unit, from the first on.
  readonly reads = new Uint8Array(CASES);
  readonly writes = new Uint8Array(CASES);
  readonly wide = new Uint8Array(CASES);
  /** What is read, and can be a float: only that, or a word, too */
  readonly onlyFloats = new Uint8Array(CASES);
  readonly alsoFloats = new Uint8Array(CASES);
  /** And by unit: a bit for each place. */
  readonly places = new Uint8Array(CASES * 4);
  readonly givesUp = new Uint8Array(CASES);
  private readonly start = new Uint32Array(CASES + 1);
  private readonly stencils: Uint16Array;
  // By stencil. What `formOf` says about small registers, whether it changes that of the first unit, and what does the same if the address is small.
  private readonly widths: Uint16Array;
  private readonly changes: Uint8Array;
  private readonly twins: Uint16Array;
  hasTwins = false;

  /** `isFar`: the memory is. What is for such a one follows what is for any. */
  constructor(isFar: boolean) {
    const all: u32[] = [];
    for (let form = formOf(interpreter, 0); form !== 0; form = formOf(interpreter, all.length)) all.push(form);
    const mustStay = (i: u32): int => CHANGES_OPERANDS | (((all[i] >>> 26) & 1) === 0 ? CHANGES_FIRST : 0);
    const mustLook = (op: int): boolean => op >= Op.TryUpFew && op <= Op.TryFillFew;
    const canBe = (i: u32): boolean => (all[i] & IS_FAR) === 0 || !mustLook((all[i] >>> 12) & 1023);
    const works = (i: u32): boolean => canBe(i) && traitsOf(interpreter, i) !== 0 && (traitsOf(interpreter, i) & mustStay(i)) === 0;
    const isGood = (i: u32): boolean =>
      works(i) &&
      (all[i] & IS_FOR_SMALL) === 0 &&
      ((all[i] & IS_FAR) !== 0 ? isFar : !isFar || i + 1 === all.length || all[i + 1] !== (all[i] | IS_FAR) || !works(i + 1));
    [this.widths, this.changes, this.twins] = [new Uint16Array(all.length), new Uint8Array(all.length), new Uint16Array(all.length)];
    for (const [i, form] of all.entries()) {
      this.widths[i] = formOf(interpreter, WIDTHS + i);
      this.changes[i] = (traitsOf(interpreter, i) >>> 12) & ~(traitsOf(interpreter, i) >>> 16) & 1;
      if ((form & IS_FOR_SMALL) === 0 || !isFar || !works(i)) continue;
      this.twins[i - 1] = i;
      this.hasTwins = true;
    }
    for (const [i, form] of all.entries()) {
      const op = (form >>> 12) & 1023;
      if (!isGood(i)) continue;
      this.reads[op] = (form >>> 22) & 15;
      this.writes[op] = (form >>> 26) & 15;
      this.givesUp[op] |= (traitsOf(interpreter, i) >>> 26) & 1;
      for (let k = 0; k < 4; k++) {
        this.places[op * 4 + k] |= 1 << ((form >>> (3 * k)) & 7);
        if (((form >>> (3 * k)) & 7) === In.Vector) this.wide[op] |= 1 << k;
      }
    }
    for (let op = 0; op < CASES; op++) {
      let size = 1;
      for (let k = 0; k < 4; k++) {
        const places = this.places[op * 4 + k];
        size *= count(places);
        if ((places & FLOATS) !== 0) ((places & (1 << In.Word)) === 0 ? this.onlyFloats : this.alsoFloats)[op] |= this.reads[op] & (1 << k);
      }
      this.start[op + 1] = this.start[op] + size;
    }
    this.stencils = new Uint16Array(this.start[CASES]);
    this.stencils.fill(NO_STENCIL);
    for (const [i, form] of all.entries()) if (isGood(i)) this.stencils[this.indexOf((form >>> 12) & 1023, form & 4095)] = i;
  }

  has(op: int): boolean {
    return this.start[op + 1] > this.start[op];
  }

  /** Or -1. */
  private indexOf(op: int, key: int): int {
    let at = 0;
    for (let k = 0; k < 4; k++) {
      const [places, place] = [this.places[op * 4 + k], 1 << ((key >> (3 * k)) & 7)];
      if ((places & place) === 0) return -1;
      at = at * count(places) + count(places & (place - 1));
    }
    return this.start[op] + at;
  }

  /** `small`: a bit for each register for words whose upper half is clear, and above them for each that has a struct */
  bestFor(stencil: u16, units: Uint16Array, small: int): u16 {
    const twin = this.twins[stencil];
    return twin !== 0 && ((small >> (units[this.widths[twin] & 7] & 7)) & 1) !== 0 ? twin : stencil;
  }

  smallAfter(stencil: u16, units: Uint16Array, small: int): int {
    const how = this.widths[stencil], first = units[1] & 7;
    if ((how & 7) === LOSES_ALL) return 0;
    let is = this.hasTwins ? (how >> 3) & 1 : 0;
    for (let from = (how >> 4) & 15, k = 1; from !== 0; from >>= 1, k++) if ((from & 1) !== 0) is &= small >> (units[k] & 7);
    return (small & ~((this.changes[stencil] * 257) << first)) | ((is | ((how >> 12) << 8)) << first);
  }

  /** Of what has only that form */
  inSpools(op: int): u16 {
    const named = this.reads[op] | this.writes[op];
    return this.stencil(op, key((named & 1) !== 0 ? In.Word : In.Window, (named & 2) !== 0 ? In.Word : In.Window));
  }

  stencil(op: int, key: int): u16 {
    const at = this.indexOf(op, key);
    return at < 0 ? NO_STENCIL : this.stencils[at];
  }
}

export function key(a: In, b: In, c: In = In.Window, d: In = In.Window): int {
  return a | (b << 3) | (c << 6) | (d << 9);
}

const sizes = new Uint8Array(256);
function sized(size: u8, first: Op, last: Op = first): void {
  sizes.fill(size, first, last + 1);
}
sized(1, Op.Unreachable, Op.Ascend);
sized(2, Op.Return0);
for (const op of [Op.Look, Op.Zero, Op.Jump, Op.Return1, Op.TailRef, Op.Mov, Op.MovWide, Op.MovRef, Op.ClearRefs, Op.Widen]) sized(3, op);
for (const op of [Op.TailImport, Op.Const32, Op.JNull, Op.JNotNull, Op.Copy, Op.Fill, Op.Unary, Op.JZero, Op.JNotZero]) sized(4, op);
for (const op of [Op.Round, Op.GoOver, Op.TailCall, Op.Select, Op.SelectWide, Op.SelectRef, Op.Binary, Op.AddShifted32]) sized(5, op);
for (const op of [Op.Const64, Op.JFits, Op.JNotFits, Op.TryCopy, Op.TryFill]) sized(6, op);
for (const op of [Op.ThrowRef, Op.TailIndirect, Op.Other, Op.Vector]) sized(7, op);
sized(8, Op.Access);
sized(11, Op.CallRef);
for (const op of [Op.CallImport, Op.Throw]) sized(9, op);
for (const op of [Op.Call, Op.ConstWide]) sized(10, op);
sized(13, Op.CallIndirect);
sized(4, Op.GlobalGet, Op.SharedSet);
sized(4, Op.Add32, Op.Rotr64);
sized(5, Op.Add32I, Op.Rotl64I);
sized(4, Op.AddF32, Op.DivF64);
sized(7, Op.AddF64I, Op.DivF64I);
sized(4, Op.Eq32, Op.LeF64);
sized(5, Op.JEq32, Op.JNotLeF64);
sized(6, Op.JEq32I, Op.JNotAnd32I);
sized(3, Op.Eqz32, Op.Demote);
sized(5, Op.Load8S, Op.Store128);
sized(6, Op.Load8SSum, Op.Store64I);
sized(2, Op.Null, Op.NotNull);
sized(3, Op.IsNull, Op.SetLoose);
sized(4, Op.Same, Op.SetElementRef);
sized(5, Op.Element, Op.Fits);
sized(6, Op.Blank);

export function wideAt(code: Fixed<u16>, at: int): i32 {
  return code[at] | (code[at + 1] << 16);
}

export function longAt(code: Fixed<u16>, at: int): u64 {
  return u64(wideAt(code, at) >>> 0) | wrapU64(u64(wideAt(code, at + 2) >>> 0) << 32n);
}

export function sizeAt(code: Fixed<u16>, pc: u32): u32 {
  return code[pc] === Op.BrTable ? 6 + (wideAt(code, pc + 2) >>> 0) * 2 : sizes[code[pc] & 255];
}

export function branches(op: int): boolean {
  return (op >= Op.JEq32 && op <= Op.JNotZero) || (op >= Op.JNull && op <= Op.JNotFits);
}

export function isCall(op: int): boolean {
  return op >= Op.Call && op <= Op.CallRef;
}

export function touchesMemory(op: int): boolean {
  return op >= Op.Load8S && op <= Op.Store64I;
}

/** By instruction, a bit for each unit that names a reference: which is read, which can only be a struct or null, and which is written. */
export const refsRead = new Uint8Array(256), structsRead = new Uint8Array(256), refsWritten = new Uint8Array(256);
for (const op of [Op.NotNull, Op.CellSet, Op.Cast, Op.SetElement, Op.JNull, Op.JNotNull, Op.JFits, Op.JNotFits]) refsRead[op] = 1;
for (const op of [Op.MovRef, Op.IsNull, Op.Length, Op.ElementRef, Op.Element, Op.Fits]) refsRead[op] = 2;
for (const op of [Op.SelectRef, Op.Same]) refsRead[op] = 6;
for (const op of [Op.SetNear, Op.SetMore, Op.SetLoose]) refsRead[op] = structsRead[op] = 1;
for (const op of [Op.GetNear, Op.GetMore, Op.GetRef, Op.GetBoxed, Op.GetLoose, Op.ElementTight]) refsRead[op] = structsRead[op] = 2;
refsRead[Op.SetRef] = structsRead[Op.SetRef] = refsRead[Op.SetLoose] = 3;
refsRead[Op.SetElementTight] = structsRead[Op.SetElementTight] = refsRead[Op.SetElementRef] = 5;
for (const op of [Op.MovRef, Op.SelectRef, Op.Null, Op.CellGet, Op.GetRef, Op.GetBoxed, Op.GetLoose, Op.Blank]) refsWritten[op] = 1;
refsWritten[Op.ElementRef] = refsWritten[Op.ElementTight] = 1;
/** And which may be in a register of the processor, if it is a struct */
export function refsTaken(op: int): int {
  const isApart = op === Op.SetElement || op === Op.Element || op === Op.ElementRef || op === Op.SetElementRef;
  return isApart ? 0 : op === Op.SetLoose ? 1 : refsRead[op & 255];
}

/** Nothing follows. */
export function ends(op: int): boolean {
  return op <= Op.Outside || (op >= Op.Jump && op <= Op.Return1) || (op >= Op.TailCall && op <= Op.TailRef) || op === Op.Throw || op === Op.ThrowRef;
}

const ON_LANES = [
  ...[Op.Extract8S, Op.Extract8U, Op.Replace8, Op.Extract16S, Op.Extract16U, Op.Replace16, Op.Extract32, Op.Replace32],
  ...[Op.Extract64, Op.Replace64, Op.Extract32, Op.Replace32, Op.Extract64, Op.Replace64],
];

/** The case that does what the instruction does. */
const RARE = new Map<int, int>([
  [0x69, Op.Ones32], [0x79, Op.Clz64], [0x7a, Op.Ctz64], [0x7b, Op.Ones64], [0x91, Op.SqrtF32], [0xb3, Op.F32OfU32],
  [0xa8, Op.S32OfF32], [0xa9, Op.U32OfF32], [0xab, Op.U32OfF64], [0xae, Op.S64OfF32], [0xb0, Op.S64OfF64],
  [Prefix.Misc, Op.S32OfF32], [Prefix.Misc + 1, Op.U32OfF32], [Prefix.Misc + 2, Op.S32OfF64], [Prefix.Misc + 3, Op.U32OfF64],
  [Prefix.Misc + 4, Op.S64OfF32], [Prefix.Misc + 6, Op.S64OfF64],
]);
for (let k = 0; k < 3; k++) RARE.set(0x8d + k, Op.CeilF32 + k).set(0x9b + k, Op.CeilF64 + k).set(0x96 + k, Op.MinF32 + k).set(0xa4 + k, Op.MinF64 + k);

RARE.set(Prefix.Gc + 28, Op.MakeSmall).set(Prefix.Gc + 29, Op.SmallS).set(Prefix.Gc + 30, Op.SmallU).set(0xd2, Op.FuncAt);
RARE.set(0x25, Op.ValueAt).set(0x26, Op.PutValue);
// x86-64 keeps loads in order by itself.
if (!isArm64()) [2, 3, 0, 1, 0, 1, 2].forEach((log2, k) => void RARE.set(Prefix.Atomic + 0x10 + k, Op.AtomicLoad8 + log2));
const FOR_SMALL = new Map<int, int>([[Op.Fits, Op.IsSmall], [Op.Cast, Op.CastSmall], [Op.JFits, Op.JSmall], [Op.JNotFits, Op.JNotSmall]]);

/** Its operands follow each other, and the result takes the place of the first. */
export function isInARow(op: int): boolean {
  return op === Op.Other || op === Op.Access;
}

export function caseFor(code: Fixed<u16>, pc: u32): int {
  const op = code[pc];
  if (op === Op.Other) return code[pc + 2] === 0x3f && wideAt(code, pc + 3) === 0 ? Op.Pages : (RARE.get(code[pc + 2]) ?? op);
  if (op === Op.Access) return ((code[pc + 5] >> 13) | code[pc + 3] | code[pc + 6] | code[pc + 7]) === 0 ? (RARE.get(code[pc + 2]) ?? op) : op;
  if (refsRead[op] !== 0 && FOR_SMALL.has(op) && wideAt(code, pc + (op === Op.Fits ? 3 : 2)) === ref(H.I31, false)) return FOR_SMALL.get(op)!;
  if (op === Op.Copy || op === Op.Fill) return Op.CopyFew + op - Op.Copy;
  if (op === Op.TryCopy && code[pc + 5] !== 0) return Op.TryUpFew + code[pc + 5] - 1;
  if (op === Op.TryFill && code[pc + 5] === 1) return Op.TryFillFew;
  if (op === Op.Unary || op === Op.Binary) return RARE.get(code[pc + (op === Op.Unary ? 3 : 4)]) ?? op;
  if (op === Op.Vector) return code[pc + 5] >= 0x15 && code[pc + 5] < 0x23 ? ON_LANES[code[pc + 5] - 0x15] : Op.Lanes + code[pc + 5];
  if (op === Op.AddShifted32 && code[pc + 4] >= 1 && code[pc + 4] <= 3) return Op.AddTwice32 + code[pc + 4] - 1;
  if (op === Op.And32I && wideAt(code, pc + 3) === 255) return Op.Low8;
  if (op === Op.And32I && wideAt(code, pc + 3) === 65535) return Op.Low16;
  if (op === Op.GetNear || op === Op.SetNear) return (op === Op.GetNear ? Op.GetN0 : Op.SetN0) + code[pc + 3];
  if (op === Op.Element || op === Op.SetElement) return (op === Op.Element ? Op.Element8S : Op.SetElement8) + code[pc + 4];
  return op === Op.ConstWide ? Op.LowHalf : op;
}
