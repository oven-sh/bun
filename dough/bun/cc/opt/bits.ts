// Rules for comparisons of lanes, which yield a bit for each, and for what is made of such bits.
import { i64, int, wrapI64 } from "dough";
import { Cc, Ins, narrowed, Op, sizeOf, Ty } from "./ir.ts";
import { lowBits } from "./known.ts";
import { blending, choosing, comparing, EQUALS, EXCEEDS, lanesIn, moving, repeating, Shape, SHIFT_OF_LANE } from "./lanes.ts";
import { OVERLAPPING, P, P38, signing, spreading, testing, TOP_BITS, typeOfBits } from "./lanes.ts";
import { Code } from "./machine.ts";
import { Pass, Walk } from "./pass.ts";
import { Feature } from "./world.ts";

const enum Logic {
  None,
  And,
  AndNot,
  Or,
  Xor,
}
const EQUAL: i64 = 0n;
const NOT_MORE: i64 = 2n;
const DIFFERENT: i64 = 4n;
const NOT_LESS: i64 = 5n;
const MORE: i64 = 6n;
const ALL_MASKS = Feature.Avx512 | Feature.Avx512bw | Feature.Avx512dq;
const SWAPPED: i64[] = [0n, 6n, 5n, 3n, 4n, 2n, 1n, 7n];
const TERNARY = Code.Sse | Code.Evex | Code.Wide | Code.P66 | Code.X0f3a | 0x25;
const LOGIC = [0, 0xdb, 0xdf, 0xeb, 0xef].map(it => Code.Sse | Code.P66 | Code.X0f | it);
/** For integers. */
const widestOf = (p: Pass): int => ((p.fn.features & Feature.Avx2) !== 0 || p.block.wideFrom !== null ? 32 : 16);
/** By the logarithm of the size of a lane. */
const ADD = [0x1fc, 0x1fd, 0x1fe, 0x1d4];
const SUB = [0x1f8, 0x1f9, 0x1fa, 0x1fb];
const LEAST = [0x1da, 0x23a, 0x23b];
const MOST = [0x1de, 0x23e, 0x23f];
const LESS_OR_NOTHING = [0x1d8, 0x1d9];

const laneOf = (v: Ins): int => (v.y >> SHIFT_OF_LANE) & 3;
const has = (v: Ins, shape: int): boolean => v.op === Op.Lanes && (v.y & shape) !== 0;
const isPlain = (v: Ins): boolean => v.op === Op.Lanes && v.n === 2 && !has(v, Shape.Masked | Shape.Compares | Shape.Overlaps);
const isSpread = (v: Ins): boolean => has(v, Shape.Masked) && v.n === 1;
const isZeroed = (v: Ins): boolean => has(v, Shape.Masked) && v.n === 2;
const compares = (v: Ins): boolean => has(v, Shape.Compares) && v.n === 2;
const tests = (v: Ins): boolean => compares(v) && !has(v, Shape.Imm8);
const isTernary = (v: Ins): boolean => v.op === Op.Lanes && v.n === 3 && (v.x | Code.Wide) === TERNARY && !has(v, Shape.Masked);
const isAll = (v: Ins, bits: i64): boolean => v.op === Op.FConst && v.x === 0 && v.imm === bits;
const allOf = (ty: Ty, lane: int): i64 => narrowed(typeOfBits(ty, lane), wrapI64(lowBits(lanesIn(ty, lane))));

function logicOf(v: Ins): Logic {
  const opcode = isPlain(v) ? v.x & 0x3ff : 0;
  if (opcode >= 0x154 && opcode <= 0x157) return opcode - 0x153;
  return opcode === 0x1db ? Logic.And : opcode === 0x1df ? Logic.AndNot : opcode === 0x1eb ? Logic.Or : opcode === 0x1ef ? Logic.Xor : 0;
}

function made(p: Pass, i: Ins, code: int, shape: int, imm: i64 = 0n): Ins {
  i.x = code;
  i.y = shape;
  i.imm = imm;
  return p.value(i);
}

const like = (p: Pass, model: Ins, a: Ins): Ins => made(p, p.fn.make1(Op.Lanes, model.ty, a), model.x, model.y);
const opposite = (p: Pass, spread: Ins): Ins => p.binK(Op.Xor, spread.n === 1 ? spread.a : spread.b, allOf(spread.ty, laneOf(spread)));
const zeroed = (p: Pass, v: Ins, bits: Ins, lane: int): Ins =>
  made(p, p.fn.make2(Op.Lanes, v.ty, v, bits), moving(lane), Shape.Masked | Shape.Zeroes | (lane << SHIFT_OF_LANE));
const chosen = (p: Pass, bits: Ins, yes: Ins, no: Ins, lane: int): Ins =>
  made(p, p.fn.make3(Op.Lanes, yes.ty, no, yes, bits), blending(lane), Shape.Masked | (lane << SHIFT_OF_LANE));
const tested = (p: Pass, a: Ins, b: Ins, lane: int, isZero: boolean): Ins =>
  made(p, p.fn.make2(Op.Lanes, typeOfBits(a.ty, lane), a, b), testing(lane, isZero), Shape.Compares | (lane << SHIFT_OF_LANE));
const compared = (p: Pass, model: Ins, code: int, a: Ins, b: Ins, how: i64): Ins =>
  made(p, p.fn.make2(Op.Lanes, model.ty, a, b), code, model.y | Shape.Imm8, how);
const joined = (logic: Logic): Op => (logic === Logic.Or ? Op.Or : logic === Logic.Xor ? Op.Xor : Op.And);

export const inAllLanes = (p: Pass, ty: Ty, lane: int, v: Ins): Ins =>
  made(p, p.fn.make1(Op.Lanes, ty, v), repeating(lane), Shape.Repeats | (lane << SHIFT_OF_LANE));

/** Best from memory */
export const inAllNarrowLanes = (p: Pass, ty: Ty, lane: int, v: Ins): Ins =>
  made(p, p.fn.make1(Op.Lanes, ty, v), P38 | (0x78 + lane), Shape.Repeats | (lane << SHIFT_OF_LANE));

export function inAllBytes(p: Pass, v: Ins): Ins {
  const first = p.un(Op.Bitcast, Ty.V128, p.un(Op.Bitcast, Ty.F32, v));
  return made(p, p.fn.make2(Op.Lanes, Ty.V128, first, p.fn.float(Op.FConst, Ty.V128, 0, 0n)), Code.Sse | Code.P66 | Code.X0f38, 0);
}

/** The table of a function of up to three vectors, which are added to `leaves`, or -1. `opened`: a bit for each operand to look into. */
function tableOf(v: Ins, leaves: Ins[], depth: int, opened: int): int {
  if (isAll(v, 0n) || isAll(v, -1n)) return v.imm === 0n ? 0 : 255;
  const opens = depth === 0 || (v.uses === 1 && depth < 3);
  const [logic, before] = [opens ? logicOf(v) : Logic.None, leaves.length];
  const of = (operand: Ins, k: int): int => tableOf(operand, leaves, ((opened >> k) & 1) === 0 ? 3 : depth + 1, 7);
  if (logic !== Logic.None) {
    const [a, b] = [of(v.a, 0), of(v.b, 1)];
    if ((a | b) >= 0) return logic === Logic.And ? a & b : logic === Logic.Or ? a | b : logic === Logic.Xor ? a ^ b : ~a & b & 255;
  } else if (opens && isTernary(v)) {
    const [a, b, c] = [of(v.a, 0), of(v.b, 1), of(v.c, 2)];
    let table = 0;
    for (let k = 0; k < 8; k++) table |= ((int(v.imm) >> (((a >> k) & 1) * 4 + ((b >> k) & 1) * 2 + ((c >> k) & 1))) & 1) << k;
    if ((a | b | c) >= 0) return table;
  }
  leaves.length = before;
  if (!leaves.includes(v) && (depth === 0 || leaves.length === 3 || leaves.push(v) === 0)) return -1;
  return [0xf0, 0xcc, 0xaa][leaves.indexOf(v)];
}

function ternary(p: Pass, i: Ins): Ins {
  const isDeep = (v: Ins): boolean => v.uses === 1 && (logicOf(v) !== Logic.None || isTernary(v));
  const isDue = isTernary(i) || isAll(i.b, -1n);
  if (p.walk === Walk.Early || (p.fn.features & Feature.Avx512) === 0 || !(isDue || isDeep(i.a) || isDeep(i.b))) return i;
  const leaves: Ins[] = [];
  let table = -1;
  for (let opened = 7; table < 0 && opened >= 0; opened--)
    if (isDue || ((opened & 1) !== 0 && isDeep(i.a)) || ((opened & 2) !== 0 && isDeep(i.b))) table = tableOf(i, leaves, 0, opened);
  if (table < 0 || leaves.length === 0 || leaves.some(v => v.ty !== i.ty) || (!isDue && leaves.includes(i.a) && leaves.includes(i.b)))
    return i;
  while (leaves.length < 3) leaves.push(leaves[0]);
  // The first is overwritten, and the last may lie in memory.
  const exchange = (m: int, n: int): void => {
    [leaves[m], leaves[n]] = [leaves[n], leaves[m]];
    let changed = 0;
    for (let k = 0; k < 8; k++) {
      const differ = ((k >> (2 - m)) ^ (k >> (2 - n))) & 1;
      changed |= ((table >> (k ^ (differ << (2 - m)) ^ (differ << (2 - n)))) & 1) << k;
    }
    table = changed;
  };
  const rank = (v: Ins): int => (v.op === Op.Load || has(v, Shape.Repeats) ? (v.uses > 1 ? 2 : 3) : v.floats ? 2 : v.uses > 1 ? 1 : 0);
  if (rank(leaves[0]) > rank(leaves[1])) exchange(0, 1);
  if (rank(leaves[1]) > rank(leaves[2])) exchange(1, 2);
  if (rank(leaves[0]) > rank(leaves[1])) exchange(0, 1);
  if (isTernary(i) && i.a === leaves[0] && i.b === leaves[1] && i.c === leaves[2] && i.imm === i64(table)) return i;
  return made(p, p.fn.make3(Op.Lanes, i.ty, leaves[0], leaves[1], leaves[2]), TERNARY, Shape.Tied | Shape.Imm8, i64(table));
}

/** Where the mask has no bit, the first operand stays as it is. */
function underMask(p: Pass, i: Ins, a: Ins, b: Ins): Ins {
  const [lane, opcode, logic] = [laneOf(b), i.x & 0x3ff, logicOf(i)];
  if (!isZeroed(b) || b.uses > 1) return i;
  if (opcode !== ADD[lane] && opcode !== SUB[lane] && !(lane >= 2 && (opcode === 0x1eb || opcode === 0x1ef))) return i;
  const code = (i.x & ~Code.Wide) | Code.Evex | (lane === 3 || (lane === 1 && logic !== Logic.None) ? Code.Wide : 0);
  return made(p, p.fn.make3(Op.Lanes, i.ty, a, b.a, b.b), code, Shape.Masked | Shape.Tied | (lane << SHIFT_OF_LANE));
}

const isInverted = (v: Ins): boolean => logicOf(v) === Logic.Xor && isAll(v.b, -1n);
const isZeroIn = (v: Ins): boolean => isPlain(v) && EQUALS.includes(v.x) && isAll(v.b, 0n);
const both = (p: Pass, logic: Logic, a: Ins, b: Ins): Ins =>
  made(p, p.fn.make2(Op.Lanes, a.ty, a, b), LOGIC[logic], logic === Logic.AndNot ? 0 : Shape.Commutes);

/** Each of its bytes has all bits, or none. */
function isMask(v: Ins, depth: int): boolean {
  if (isPlain(v) && (EQUALS.includes(v.x) || EXCEEDS.includes(v.x))) return true;
  const spreadsSign = (v.x === (P | 0x71) && v.imm === 0x40fn) || (v.x === (P | 0x72) && v.imm === 0x41fn);
  if (has(v, Shape.Shift) && v.n === 1 && spreadsSign) return true;
  return isAll(v, -1n) || (depth > 0 && logicOf(v) !== Logic.None && isMask(v.a, depth - 1) && isMask(v.b, depth - 1));
}

/** Where comparisons yield vectors. */
function withoutBits(p: Pass, i: Ins): Ins {
  const [a, b, logic] = [i.a, i.b, logicOf(i)];
  if (logic === Logic.And && (isInverted(a) || isInverted(b)))
    return isInverted(a) ? both(p, Logic.AndNot, a.a, b) : both(p, Logic.AndNot, b.a, a);
  if (logic === Logic.AndNot && isInverted(a)) return both(p, Logic.And, a.a, b);
  if (a.uses > 1 || b.uses > 1) return i;
  if (logic === Logic.Or && isInverted(a) && isInverted(b)) return both(p, Logic.Xor, both(p, Logic.And, a.a, b.a), a.b);
  if (logic === Logic.And && isZeroIn(a) && isZeroIn(b) && a.x === b.x)
    return made(p, p.fn.make2(Op.Lanes, i.ty, both(p, Logic.Or, a.a, b.a), a.b), a.x, a.y);
  if (logic !== Logic.Or) return i;
  for (const [x, y] of [
    [a, b],
    [b, a],
  ]) {
    if (logicOf(x) !== Logic.And || (y.a !== x.a && y.a !== x.b)) continue;
    const other = y.a === x.a ? x.b : x.a;
    if (logicOf(y) === Logic.And) return both(p, Logic.And, y.a, both(p, Logic.Or, other, y.b));
    if (logicOf(y) === Logic.AndNot && isMask(y.a, 3) && (p.fn.features & Feature.Sse4) !== 0)
      return made(p, p.fn.make3(Op.Lanes, i.ty, y.b, other, y.a), choosing(p.fn, true), 0);
  }
  const shares = logicOf(a) === Logic.And && logicOf(b) === Logic.And && a.b === b.b;
  return shares ? both(p, Logic.And, both(p, Logic.Or, a.a, b.a), a.b) : i;
}

function logical(p: Pass, i: Ins): Ins {
  const [a, b, logic] = [i.a, i.b, logicOf(i)];
  if ((p.fn.features & Feature.Avx512) === 0) return logic === Logic.None || sizeOf(i.ty) > widestOf(p) ? i : withoutBits(p, i);
  if (logic !== Logic.None && isSpread(a) && isSpread(b) && laneOf(a) === laneOf(b))
    return like(p, a, p.bin(joined(logic), logic === Logic.AndNot ? opposite(p, a) : a.a, b.a));
  if (logic === Logic.Xor && isSpread(a) && isAll(b, -1n)) return like(p, a, opposite(p, a));
  if (logic === Logic.AndNot && isSpread(a)) return zeroed(p, b, opposite(p, a), laneOf(a));
  if (logic === Logic.And && (isSpread(a) || isSpread(b))) return isSpread(a) ? zeroed(p, b, a.a, laneOf(a)) : zeroed(p, a, b.a, laneOf(b));
  if (logic === Logic.Or && isZeroed(a) && isZeroed(b) && laneOf(a) === laneOf(b) && opposite(p, a) === b.b)
    return chosen(p, a.b, a.a, b.a, laneOf(a));
  let it = underMask(p, i, a, b);
  if (it === i && has(i, Shape.Commutes)) it = underMask(p, i, b, a);
  return it === i && logic !== Logic.None ? ternary(p, i) : it;
}

function signs(p: Pass, i: Ins): Ins {
  const [a, lane, logic] = [i.a, laneOf(i), logicOf(i.a)];
  if (isSpread(a) && laneOf(a) === lane) return a.a;
  if (isZeroed(a) && laneOf(a) === lane && a.uses === 1) return p.bin(Op.And, like(p, i, a.a), a.b);
  if (logic === Logic.Xor && isAll(a.b, -1n)) return p.binK(Op.Xor, like(p, i, a.a), allOf(a.ty, lane));
  const fits = (v: Ins): boolean => isSpread(v) && laneOf(v) === lane;
  return logic >= Logic.Or && a.uses === 1 && (fits(a.a) || fits(a.b)) ? p.bin(joined(logic), like(p, i, a.a), like(p, i, a.b)) : i;
}

function comparison(p: Pass, i: Ins): Ins {
  const [a, b, lane] = [i.a, i.b, laneOf(i)];
  const isZero = tests(i) ? (i.x & Code.Pf2) === Code.Pf3 : i.imm === EQUAL;
  if (tests(i)) {
    if (a === b && logicOf(a) === Logic.And && a.uses === 2) return tested(p, a.a, a.b, lane, isZero);
    return a.floats && !b.floats ? tested(p, b, a, lane, isZero) : i;
  }
  if (a.floats && !b.floats) return compared(p, i, i.x, b, a, SWAPPED[int(i.imm & 7n)]);
  if (i.imm !== EQUAL && i.imm !== DIFFERENT) return i;
  const unsigned = (i.x & ~1) | Code.Evex;
  if (isAll(b, 0n) && isPlain(a) && lane < 2 && (a.x & 0x3ff) === LESS_OR_NOTHING[lane])
    return compared(p, i, unsigned, a.a, a.b, NOT_MORE ^ i.imm);
  if (isAll(b, 0n)) return tested(p, a, a, lane, isZero);
  for (const [x, y] of [
    [a, b],
    [b, a],
  ]) {
    const opcode = isPlain(x) && lane < 3 && (x.x & (Code.Evex | Code.Wide)) !== (Code.Evex | Code.Wide) ? x.x & 0x3ff : 0;
    if (opcode !== 0 && (opcode === LEAST[lane] || opcode === MOST[lane]) && (x.a === y || x.b === y))
      return compared(p, i, unsigned, y, x.a === y ? x.b : x.a, (opcode === LEAST[lane] ? NOT_MORE : NOT_LESS) ^ i.imm);
  }
  return (i.x & 1) === 0 ? compared(p, i, i.x | 1, a, b, i.imm) : i;
}

/** What older instructions do is written the same way. */
function withBits(p: Pass, i: Ins): Ins {
  if (has(i, Shape.Overlaps)) return p.cmpK(Cc.Ne, tested(p, i.a, i.b, 3, false), 0n);
  const lane = i.n === 1 ? TOP_BITS.indexOf(i.x) : Math.max(EQUALS.indexOf(i.x), EXCEEDS.indexOf(i.x));
  if (lane < 0 || i.a.ty < Ty.V128 || i.a.ty === Ty.V512) return i;
  const shape = Shape.Compares | (lane << SHIFT_OF_LANE);
  if (i.n === 1) return made(p, p.fn.make1(Op.Lanes, Ty.I32, i.a), signing(lane), shape);
  const bits = made(p, p.fn.make2(Op.Lanes, Ty.I32, i.a, i.b), comparing(lane), shape | Shape.Imm8, i.x === EQUALS[lane] ? EQUAL : MORE);
  return made(p, p.fn.make1(Op.Lanes, i.ty, bits), spreading(lane), Shape.Masked | Shape.Zeroes | (lane << SHIFT_OF_LANE));
}

export function foldMasked(p: Pass, i: Ins): Ins {
  if (has(i, Shape.Compares)) return i.n === 1 ? signs(p, i) : comparison(p, i);
  if (isTernary(i)) return i.imm === 0xcan && isSpread(i.a) ? chosen(p, i.a.a, i.b, i.c, laneOf(i.a)) : ternary(p, i);
  // One overwrites the first table, the other the indices.
  if (has(i, Shape.Tied) && (i.x & 0xff7) >= 0x675 && (i.x & 0xff7) <= 0x677 && i.a.uses > 1 && i.b.uses === 1)
    return made(p, p.fn.make3(Op.Lanes, i.ty, i.b, i.a, i.c), i.x ^ 8, i.y);
  if (i.x === TOP_BITS[0] && isInverted(i.a)) return p.binK(Op.Xor, like(p, i, i.a.a), allOf(i.a.ty, 0));
  if (has(i, Shape.Overlaps) && i.a === i.b && logicOf(i.a) === Logic.And && i.a.uses === 2) return p.change(i, i.op, i.a.a, i.a.b);
  const it = (p.fn.features & ALL_MASKS) === ALL_MASKS ? withBits(p, i) : i;
  return it === i && isPlain(i) ? logical(p, i) : it;
}

/** Of `And`, `Or`, `Xor`, `Not`, and of a comparison with zero. */
export function foldBits(p: Pass, i: Ins): Ins {
  const [a, b] = [i.a, i.b];
  const seesAll = has(a, Shape.Compares) && (a.n === 1 ? laneOf(a) <= laneOf(a.a) : a.x === testing(laneOf(a), false) && a.a === a.b);
  if (i.op === Op.Cmp && i.x <= Cc.Ne && b.is(0n) && seesAll && isSpread(a.a)) return p.cmpK(i.x, a.a.a, 0n);
  if (a.op === Op.Or && a.uses === 1 && compares(a.a) && compares(a.b) && a.a.uses === 1 && a.b.uses === 1 && i.op !== Op.Cmp) {
    const [one, other] = [allOf(a.a.a.ty, laneOf(a.a)), allOf(a.b.a.ty, laneOf(a.b))];
    if (one === other && (i.op === Op.Not ? one === -1n : i.op === Op.Xor && b.is(one)))
      return p.bin(Op.And, p.binK(Op.Xor, a.a, one), p.binK(Op.Xor, a.b, one));
  }
  if (i.op === Op.Cmp && i.x <= Cc.Ne && a.x === TOP_BITS[0] && a.op === Op.Lanes && isZeroIn(a.a) && b.is(allOf(a.a.ty, 0))) {
    if ((p.fn.features & Feature.Sse4) !== 0)
      return p.cmpK(i.x, made(p, p.fn.make2(Op.Lanes, Ty.I32, a.a.a, a.a.a), OVERLAPPING, Shape.Overlaps), 0n);
  }
  if (!has(a, Shape.Compares)) return i;
  const [lane, all] = [laneOf(a), allOf(a.a.ty, laneOf(a))];
  const inverts = i.op === Op.Not ? all === -1n : i.op === Op.Xor && b.is(all);
  if (a.n === 1) return inverts ? compared(p, a, comparing(lane), a.a, p.fn.float(Op.FConst, a.a.ty, 0, 0n), NOT_LESS) : i;
  if (i.op === Op.Cmp) return i;
  if (inverts) return tests(a) ? tested(p, a.a, a.b, lane, a.x === testing(lane, false)) : compared(p, a, a.x, a.a, a.b, a.imm ^ 4n);
  if (i.op === Op.Xor || !tests(a) || a.x !== testing(lane, i.op === Op.And) || b.op !== Op.Lanes || b.x !== a.x) return i;
  if (a.uses > 1 || b.uses > 1 || a.a.ty !== b.a.ty || (a.a === a.b) !== (b.a === b.b)) return i;
  const shared = a.a === a.b ? null : a.a === b.a || a.a === b.b ? a.a : a.b;
  if (shared !== null && shared !== b.a && shared !== b.b) return i;
  const either = both(p, Logic.Or, shared === a.a ? a.b : a.a, shared === b.a ? b.b : b.a);
  return tested(p, either, shared ?? either, lane, i.op === Op.And);
}
