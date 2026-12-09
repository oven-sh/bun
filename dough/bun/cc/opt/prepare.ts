// What the processor has no instruction for is taken apart, and values move to where they are needed.
import { storeParts } from "./inserts.ts";
import { KEPT_BY_PLAITS, KEPT_BY_PLAITS_ON_ARM64, PLAIT } from "./plaits.ts";
import { clz64, ctz64, i64, int, u64, wrapI64 } from "dough";
import { FN_ALLOCA, FN_FRAME, FN_TWICE, PRESERVES_ALL, PRESERVES_MOST, PRESERVES_NONE } from "../all.ts";
import { BARE, conventionAt, conventionOf } from "./holes.ts";
import { findEscapes, rootOf } from "./alias.ts";
import { Place } from "./build.ts";
import { isQuiet, magnitudeOf } from "./compare.ts";
import { numberIn } from "./spans.ts";
import { Refused } from "./variables.ts";
import { branchAt, chanceTo, gatherTests, masks, waitsLong } from "./flow.ts";
import { link, splitEdge, splitBehind } from "./edges.ts";
import {
  Block,
  Cc,
  drop,
  eachOperand,
  fits32,
  Fl,
  Fn,
  FROM_BELOW,
  inEachByte,
  Ins,
  insertBefore,
  mapOperands,
  Op,
  replace,
  Site,
  sizeOf,
  Ty,
  unlink,
  unsignedOf,
} from "./ir.ts";
import { asResult } from "./itself.ts";
import { Ahead, Shape, TOP_BITS } from "./lanes.ts";
import { knownOf, lowBits, unsigned } from "./known.ts";
import { gather } from "./loops.ts";
import { jumpAt, order, RARELY, sweep } from "./order.ts";
import { Feature, World } from "./world.ts";
import { lowerSwitch } from "./switches.ts";

const ahead = insertBefore;
const IS_LARGE = 1;

function expandCopy(world: World, fn: Fn, i: Ins): void {
  const size = int(i.imm);
  const widest = (fn.features & Feature.Avx) !== 0 ? 32 : 16;
  if (size > (i.op === Op.Copy ? 8 : 16) * widest) {
    const call = ahead(i, fn.make(Op.Call, Ty.Void));
    call.list = [i.a, i.op === Op.Copy ? i.b : fn.int(i.x), fn.const(Ty.I64, i.imm)];
    call.x = i.op === Op.Copy ? world.memcpy : world.memset;
    call.y =
      fn.sites.push(
        new Site(0, 0, -1, world.isArm64 ? [Place.NoEscape, 1 | Place.NoEscape, 2] : [7 | Place.NoEscape, 6 | Place.NoEscape, 2], []),
      ) - 1;
    call.fl = Fl.Direct | Fl.ThroughWord | Fl.Reads | Fl.Writes;
    return drop(i);
  }
  const isVector = i.op === Op.Copy || i.x === 0 || i.x === 255;
  const stores: Ins[] = [];
  for (let done = 0, piece = 0; done < size; done += piece) {
    const next = 1 << (31 - Math.clz32(Math.min(size - done, isVector ? 16 : 8)));
    // The last may overlap the one ahead of it.
    if (next < size - done && size - done < piece) done = size - piece;
    else piece = next;
    const mt = unsignedOf(piece);
    const bytes =
      piece === 16 ? fn.float(Op.FConst, mt, 0, i.x === 0 ? 0n : -1n) : fn.const(piece === 8 ? Ty.I64 : Ty.I32, inEachByte(i.x));
    stores.push(fn.store(mt, i.a, i64(done), i.op === Op.Copy ? ahead(i, fn.load(mt, i.b, i64(done), 0)) : bytes, 0));
    if (stores.length === 2) while (stores.length > 0) ahead(i, stores.shift()!);
  }
  for (const it of stores) ahead(i, it);
  drop(i);
}

function convertUnsigned(fn: Fn, i: Ins): void {
  const float = (bits: i64, narrow: i64): Ins =>
    fn.float(Op.FConst, i.op === Op.U2F ? i.ty : i.a.ty, 0, (i.op === Op.U2F ? i.ty : i.a.ty) === Ty.F64 ? bits : narrow);
  const op1 = (op: Op, ty: Ty, a: Ins): Ins => ahead(i, fn.make1(op, ty, a));
  const op2 = (op: Op, a: Ins, b: Ins): Ins => ahead(i, fn.make2(op, a.ty, a, b));
  if (i.op === Op.F2U) {
    const small = op1(Op.F2I, Ty.I64, i.a);
    const large = op1(Op.F2I, Ty.I64, op2(Op.Sub, i.a, float(0x43e0000000000000n, 0x5f000000n)));
    return replace(i, op2(Op.Or, small, op2(Op.And, large, op2(Op.Sar, small, fn.int(63)))));
  }
  if (i.ty === Ty.F64) {
    const high = op2(Op.Mul, op1(Op.I2F, i.ty, op2(Op.Shr, i.a, fn.int(32))), float(0x41f0000000000000n, 0n));
    return replace(i, op2(Op.Add, high, op1(Op.I2F, i.ty, op1(Op.Zext, Ty.I64, op1(Op.Trunc, Ty.I32, i.a)))));
  }
  const isLarge = ahead(i, fn.compare(Cc.Lt, i.a, fn.const(Ty.I64, 0n)));
  const half = op1(Op.I2F, i.ty, op2(Op.Or, op2(Op.Shr, i.a, fn.int(1)), op2(Op.And, i.a, fn.const(Ty.I64, 1n))));
  replace(i, ahead(i, fn.make3(Op.Select, i.ty, isLarge, op2(Op.Add, half, half), op1(Op.I2F, i.ty, i.a))));
}

/** Before the last walk, which can make something of the parts. */
export function expand(world: World, fn: Fn): void {
  const values = fn.values;
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op === Op.Copy || i.op === Op.Fill) expandCopy(world, fn, i);
      else if ((i.op === Op.U2F || i.op === Op.F2U) && !world.isArm64) convertUnsigned(fn, i);
    }
  }
  if (fn.values > values) sweep(fn);
}

export function asksTwice(b: Block): boolean {
  const c = b.end.a;
  if (b.end.op !== Op.Branch || c.op !== Op.Cmp || c.a.isInt || c.a.ty > Ty.F64) return false;
  return c.x <= Cc.Ne && c.uses === 1 && (c.fl & Fl.Fits) === 0 && c.block === b;
}

/** Of numbers that seem to be equal, and only of those, it is asked whether one is NaN. Needs to know how often blocks run. */
export function doubtLater(fn: Fn): void {
  let did = false;
  for (const b of fn.blocks.filter(it => it.depth > 0 && !it.isCold && asksTwice(it))) {
    const c = b.end.a;
    const [same, other] = [b.succ[c.x], b.succ[1 - c.x]];
    if (chanceTo(b, same) > 0.2 || same === other) continue;
    const doubt = gather(fn, same, [b]);
    c.fl |= Fl.Fits;
    doubt.end.become(Op.Branch, insertBefore(doubt.end, fn.compare(Cc.Ord, c.a, c.b)), null);
    for (const phi of other.phis) phi.args.push(phi.args[other.pred.indexOf(b)]);
    link(doubt, other);
    [doubt.chance, doubt.isChanceTold, b.isChanceTold] = [1 - RARELY, true, true];
    did = true;
  }
  if (did) order(fn);
  if (did) sweep(fn);
}

/** Needs the loops. */
export function guessInstead(fn: Fn): boolean {
  const all: Ins[] = [];
  for (const b of fn.blocks)
    for (let i = b.depth > 0 ? b.first : null; i !== null; i = i.next)
      if (i.op === Op.Select && i.isInt && waitsLong(b, i.a, i, i.b, i.c)) all.push(i);
  for (const i of all) branchForSelect(fn, i);
  if (all.length > 0) order(fn);
  if (all.length > 0) sweep(fn);
  return all.length > 0;
}

/** What is taken off `x` to get `v`, put ahead of `at` if that is given. Null if it is not made like that. */
function takenOff(fn: Fn, v: Ins, x: Ins, isTop: boolean, at: Ins | null): Ins | null {
  if (v === x) return fn.float(Op.FConst, x.ty, 0, 0n);
  if (v.uses > 1 && !isTop) return null;
  if (v.op === Op.Sub && v.a === x) return v.b;
  if (v.op === Op.Add && v.a === x && v.b.op === Op.FConst && !Number.isNaN(numberIn(v.b)))
    return fn.float(Op.FConst, x.ty, 0, v.b.imm ^ -0x8000000000000000n);
  if (v.op !== Op.Select || !masks(v.a, v.ty)) return null;
  const [yes, no] = [takenOff(fn, v.b, x, false, at), takenOff(fn, v.c, x, false, at)];
  if (yes === null || no === null) return null;
  return at === null ? v : insertBefore(at, fn.make3(Op.Select, v.ty, v.a, yes, no));
}

/** To choose what is taken off takes fewer moves than to choose among the differences. */
export function chooseAmounts(fn: Fn): void {
  if ((fn.features & (Feature.Sse4 | Feature.Avx | Feature.Arm64)) !== Feature.Sse4) return;
  let did = false;
  for (const b of fn.blocks)
    for (let i = b.last; i !== null; i = i.prev) {
      if (i.op !== Op.Select || i.ty !== Ty.F64 || i.uses === 0 || !masks(i.a, i.ty)) continue;
      const sum = [i.b, i.c].find(v => v.op === Op.Add || v.op === Op.Sub);
      if (sum === undefined || !isQuiet(sum.a) || takenOff(fn, i, sum.a, true, null) === null) continue;
      const amount = takenOff(fn, i, sum.a, true, i)!;
      for (const v of [i.b, i.c]) if (v.op === Op.Select) v.uses = 0;
      i.become(Op.Sub, sum.a, amount);
      i = amount;
      did = true;
    }
  if (did) sweep(fn);
}

function maskForSelect(fn: Fn, i: Ins): void {
  const it = new Ahead(fn, i);
  const inLane = (v: Ins): Ins => (v.op === Op.FConst ? it.same(sizeOf(v.ty) * 8, v.imm) : it.as(Ty.V128, v));
  i.become(
    Op.Bitcast,
    it.choose(it.compareNumbers(i.ty, i.a.x, inLane(i.a.a), inLane(i.a.b), true), inLane(i.b), inLane(i.c), false),
    null,
  );
}

function branchForSelect(fn: Fn, i: Ins): void {
  const b = i.block;
  const rest = splitBehind(fn, i);
  const other = fn.newBlock();
  unlink(i);
  branchAt(fn, b, i.a, rest, other, false);
  jumpAt(fn, other, rest);
  i.to = fn.phi(rest, i.ty);
  i.to.list = [i.b, i.c];
}

/** Many processors take several times as long for 64 bits as for 32, whatever the numbers are. */
function divideSmallOnes(fn: Fn, i: Ins): void {
  const b = i.block;
  const isNarrow = (v: Ins): boolean => knownOf(v, b).low >= -0x80000000n && knownOf(v, b).high <= 0x7fffffffn;
  const keepsSign = (i.op === Op.Div || i.op === Op.Mod) && isNarrow(i.a) && isNarrow(i.b);
  const rest = splitBehind(fn, i);
  const [small, large] = [fn.newBlock(), fn.newBlock()];
  const [x, y] = [ahead(i, fn.make1(Op.Trunc, Ty.I32, i.a)), ahead(i, fn.make1(Op.Trunc, Ty.I32, i.b))];
  const above = (): Ins => ahead(i, fn.make2(Op.Shr, Ty.I64, ahead(i, fn.make2(Op.Or, Ty.I64, i.a, i.b)), fn.int(32)));
  const fits = ahead(i, keepsSign ? fn.compare(Cc.Ne, y, fn.int(-1)) : fn.compare(Cc.Eq, above(), fn.const(Ty.I64, 0n)));
  unlink(i);
  branchAt(fn, b, fits, small, large, false);
  b.chance = keepsSign ? 0.99 : 0.9;
  b.isChanceTold = true;
  const result = small.append(fn.make2(keepsSign ? i.op : i.op <= Op.UDiv ? Op.UDiv : Op.UMod, Ty.I32, x, y));
  const both = [small.append(fn.make1(keepsSign ? Op.Sext : Op.Zext, Ty.I64, result))];
  if (keepsSign) both.push(i.op === Op.Div ? large.append(fn.make1(Op.Neg, Ty.I64, i.a)) : fn.const(Ty.I64, 0n));
  else both[both.push(large.append(fn.make2(i.op, Ty.I64, i.a, i.b))) - 1].x = IS_LARGE;
  jumpAt(fn, small, rest);
  jumpAt(fn, large, rest);
  i.to = fn.phi(rest, i.ty);
  i.to.list = both;
}

function loopForAtomic(fn: Fn, i: Ins): void {
  const b = i.block;
  const rest = splitBehind(fn, i);
  const loop = fn.newBlock();
  const first = ahead(i, fn.load(i.x, i.a, 0n, 0));
  first.fl |= Fl.Volatile;
  unlink(i);
  jumpAt(fn, b, loop);
  const old = fn.phi(loop, i.ty);
  const found = loop.append(fn.make3(Op.CmpXchg, i.ty, i.a, old, loop.append(fn.make2(i.y, i.ty, old, i.b))));
  found.x = i.x;
  found.fl = i.fl;
  branchAt(fn, loop, loop.append(fn.compare(Cc.Eq, found, old)), rest, loop, false);
  old.list = [first, found];
  i.to = old;
}

/** There is no instruction for lanes of `x` bytes. */
function loopForLanes(fn: Fn, i: Ins): void {
  const [b, address, size, all] = [i.block, i.a, i.x, lowBits(sizeOf(i.c.ty))];
  const [rest, some, whole, mixed, loop] = [splitBehind(fn, i), fn.newBlock(), fn.newBlock(), fn.newBlock(), fn.newBlock()];
  const signs = ahead(i, fn.make1(Op.Lanes, Ty.I32, i.b));
  [signs.x, signs.y] = [TOP_BITS[0], Shape.InRegister];
  unlink(i);
  branchAt(fn, b, b.append(fn.compare(Cc.Ne, signs, fn.int(0))), some, rest, false);
  branchAt(fn, some, some.append(fn.compare(Cc.Eq, signs, fn.const(Ty.I32, i64(all)))), whole, mixed, false);
  whole.append(fn.store(i.c.ty, address, i.imm, i.c, 0));
  jumpAt(fn, whole, rest);
  const room = fn.newSlot(sizeOf(i.c.ty), 16, -1);
  mixed.append(fn.store(i.c.ty, room, 0n, i.c, 0));
  const first = mixed.append(fn.make2(Op.And, Ty.I32, signs, fn.const(Ty.I32, i64(all / lowBits(size)))));
  jumpAt(fn, mixed, loop);
  const left = fn.phi(loop, Ty.I32);
  const at = loop.append(fn.make1(Op.Zext, Ty.I64, loop.append(fn.make1(Op.Ctz, Ty.I32, left))));
  const value = loop.append(fn.load(unsignedOf(size), loop.append(fn.make2(Op.Add, Ty.I64, room, at)), 0n, 0));
  loop.append(fn.store(unsignedOf(size), loop.append(fn.make2(Op.Add, Ty.I64, address, at)), i.imm, value, 0));
  const next = loop.append(fn.make2(Op.And, Ty.I32, left, loop.append(fn.make2(Op.Add, Ty.I32, left, fn.int(-1)))));
  branchAt(fn, loop, loop.append(fn.compare(Cc.Ne, next, fn.int(0))), loop, rest, false);
  loop.chance = 0.8;
  left.list = [first, next];
}

/** The registers for integers that a function leaves as they are. */
export function keptBy(convention: int): u32 {
  if (convention === PLAIT) return KEPT_BY_PLAITS;
  return convention >= BARE
    ? convention === BARE
      ? 0x2000
      : 0x2008
    : convention === PRESERVES_NONE
      ? 0x20
      : convention === PRESERVES_MOST
        ? 0xf7ef
        : convention === PRESERVES_ALL
          ? 0xfffff7ef
          : 0xf028;
}

/** arm64: x19 to x28 as a rule. */
export function keptIn(fn: Fn, convention: int): u32 {
  if ((fn.features & Feature.Arm64) === 0) return keptBy(convention);
  if (convention >= BARE) return convention === BARE ? 0x2000 : convention === PLAIT ? KEPT_BY_PLAITS_ON_ARM64 : 0x12000;
  return convention === PRESERVES_NONE
    ? 0
    : convention === PRESERVES_MOST
      ? 0xffffff
      : convention === PRESERVES_ALL
        ? 0xffffffff
        : 0xff6000;
}

function mayJump(fn: Fn, call: Ins, ret: Ins): boolean {
  const site = fn.sites[call.y];
  const mine = keptIn(fn, conventionOf(fn));
  if (
    (fn.above !== 0 && (call.fl & Fl.HasToJump) === 0) ||
    site.stack > 0 ||
    (mine & ~keptIn(fn, conventionAt(fn, site))) !== 0 ||
    ret.args.length > site.results.length ||
    (fn.flags & (FN_ALLOCA | FN_TWICE)) !== 0
  )
    return false;
  if (ret.args.length > 0 && (ret.args.length < site.results.length || mine > keptIn(fn, 0))) return false;
  if ((mine & 0xffffff) === 0xffffff && (call.fl & Fl.Direct) === 0) return false;
  if (!ret.args.every((v, k) => (site.results.length === 1 ? v === call : v.op === Op.Result && v.a === call && v.x === k))) return false;
  if (!call.args.every((v, k) => (mine & (1 << (site.places[k] & 31))) === 0 || (v.op === Op.Param && v.x === (site.places[k] & 31))))
    return false;
  return (
    (call.fl & Fl.HasToJump) !== 0 || !(fn.slots.some(s => s.escapes) || call.args.some(v => v.ty === Ty.I64 && rootOf(v).op === Op.Slot))
  );
}

function lastCallIn(fn: Fn, b: Block): Ins | null {
  let i = b.end.prev;
  while (i !== null && (i.op === Op.Result || asResult(fn, i) === i.prev)) i = i.prev;
  return i !== null && i.op === Op.Call ? i : null;
}

/** A call that the return follows becomes a jump. */
function jumpInstead(world: World, fn: Fn): void {
  findEscapes(world, fn);
  for (const b of fn.blocks) {
    const to = b.succ.length === 1 ? b.succ[0] : b;
    const call = lastCallIn(fn, b);
    if (call === null || to.first!.op !== Op.Ret) {
      if (call === null || b.end.op !== Op.Ret) continue;
    }
    const ret = fn.clone(b.end.op === Op.Ret ? b.end : to.end);
    if (b.end.op !== Op.Ret) ret.list = ret.args.map(v => (v.op === Op.Phi && v.block === to ? v.args[to.pred.indexOf(b)] : v));
    mapOperands(ret, v => asResult(fn, v));
    if (!mayJump(fn, call, ret)) continue;
    if (b.end.op !== Op.Ret) {
      const n = to.pred.indexOf(b);
      to.pred.splice(n, 1);
      for (const phi of to.phis) phi.args.splice(n, 1);
      b.succ.length = 0;
    }
    call.op = Op.Tail;
    call.ty = Ty.Void;
    call.next = null;
    b.last = call;
  }
  for (const b of fn.blocks)
    for (let i = b.first; i !== null; i = i.next)
      if (i.op === Op.Call && (i.fl & Fl.HasToJump) !== 0) throw new Refused("a call that cannot be a jump");
}

/** So that an address can take the last factor. */
function splitProduct(fn: Fn, i: Ins): void {
  const zeros = i.b.isConst && i.b.imm > 0n && i.ty === Ty.I64 ? ctz64(u64(i.b.imm)) : 0;
  const odd = i.b.imm >> i64(zeros);
  if (zeros > 0 && zeros < 4 && (odd === 3n || odd === 5n || odd === 9n))
    i.become(Op.Shl, ahead(i, fn.make2(Op.Mul, i.ty, i.a, fn.const(i.ty, odd))), fn.int(zeros));
}

function isTest(v: Ins, b: Block, depth: int): boolean {
  if (v.uses > 1 || v.block !== b) return false;
  return v.op === Op.Cmp || ((v.op === Op.And || v.op === Op.Or) && depth < 2 && isTest(v.a, b, depth + 1) && isTest(v.b, b, depth + 1));
}

function moveTest(v: Ins, to: Block): void {
  unlink(v);
  ahead(to.first!, v);
  if (v.op === Op.Cmp) return;
  moveTest(v.a, to);
  moveTest(v.b, to);
}

/** A branch on both of two tests, or on either, becomes two. */
function splitBranch(fn: Fn, b: Block): boolean {
  const c = b.end.a;
  const isWrapped = c.op === Op.Cmp && c.x <= Cc.Ne && c.b.is(0n) && c.uses === 1;
  const both = isWrapped ? c.a : c;
  if ((both.op !== Op.And && both.op !== Op.Or) || both.uses > 1 || both.block !== b || !isTest(both.a, b, 0) || !isTest(both.b, b, 0))
    return false;
  const isOpposite = isWrapped && c.x === Cc.Eq;
  const [yes, no, chance] = [b.succ[isOpposite ? 1 : 0], b.succ[isOpposite ? 0 : 1], isOpposite ? 1 - b.chance : b.chance];
  const [decided, open] = [both.op === Op.Or ? yes : no, both.op === Op.Or ? no : yes];
  const goesOn = Math.sqrt(both.op === Op.Or ? 1 - chance : chance);
  const next = fn.newBlock();
  next.append(fn.make1(Op.Branch, Ty.Void, both.b));
  next.succ = [yes, no];
  open.pred[open.pred.indexOf(b)] = next;
  const n = decided.pred.indexOf(b);
  for (const phi of decided.phis) phi.args.push(phi.args[n]);
  decided.pred.push(next);
  next.pred.push(b);
  b.succ = both.op === Op.Or ? [decided, next] : [next, decided];
  b.chance = next.chance = both.op === Op.Or ? 1 - goesOn : goesOn;
  next.isChanceTold = b.isChanceTold;
  b.end.a = both.a;
  if (isWrapped) unlink(c);
  unlink(both);
  moveTest(both.b, next);
  return true;
}

/** Where in its operand the vector begins that it takes from it, or -1. */
function placeOfPart(i: Ins): int {
  if (i.ty < Ty.V128 || i.a.ty <= i.ty || i.a.op !== Op.Load || i.a.writes || i.a.x !== i.a.ty) return -1;
  if (i.op === Op.Bitcast) return 0;
  return i.op === Op.Lanes && (i.x & 0x3dd) === 0x319 ? (int(i.imm & 3n) * sizeOf(i.ty)) % sizeOf(i.a.ty) : -1;
}

/** What is only loaded for its parts is loaded in parts. */
function loadParts(fn: Fn): void {
  const parts: Ins[] = [];
  for (const b of fn.blocks) for (let i = b.first; i !== null; i = i.next) if (placeOfPart(i) >= 0) parts.push(i);
  const count = new Map<Ins, i32>();
  for (const i of parts) count.set(i.a, (count.get(i.a) ?? 0) + 1);
  for (const i of parts)
    if (parts.some(k => k !== i && k.a === i.a && (k.ty !== i.ty || placeOfPart(k) === placeOfPart(i)))) count.set(i.a, 0);
  for (const i of parts) {
    if (count.get(i.a) !== i.a.uses || !fits32(i.a.imm + 64n)) continue;
    i.to = insertBefore(i.a, fn.load(i.ty, i.a.a, i.a.imm + i64(placeOfPart(i)), i.a.y));
    i.to.fl = i.a.fl;
  }
}

const yieldsBits = (v: Ins): boolean => v.op === Op.Lanes && (v.y & Shape.Compares) !== 0;

/** To compare again costs less than to bring the bits along. */
function compareAgain(fn: Fn, i: Ins): void {
  const isNear = (v: Ins): boolean => yieldsBits(v) && v.block !== i.block && v.block.loop === i.block.loop;
  if (isNear(i.a) && yieldsBits(i.b)) i.a = insertBefore(i, fn.clone(i.a));
  if (isNear(i.b) && yieldsBits(i.a)) i.b = insertBefore(i, fn.clone(i.b));
}

/** To find out how much of the stack is left, any address in the frame will do. */
export function doWithoutFrame(fn: Fn): void {
  const near = new Set<Ins>();
  let isCompared = (fn.flags & (FN_ALLOCA | FN_TWICE)) === 0;
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op === Op.SpSave) return;
      let count = 0;
      eachOperand(i, v => void (count += near.has(v) ? 1 : 0));
      if (i.op === Op.FrameAddr || (i.op === Op.Add && count === 1)) near.add(i);
      else isCompared &&= count === 0 || i.op === Op.Cmp || (i.op === Op.Sub && !near.has(i.b));
    }
  }
  for (const b of fn.blocks) for (const phi of b.phis) isCompared &&= !phi.args.some(v => near.has(v));
  if (!isCompared) return;
  for (const i of near) if (i.op === Op.FrameAddr) i.op = Op.StackPointer;
  fn.flags = (fn.flags & ~FN_FRAME) >>> 0;
}

/** What is not constant by now is taken not to be. */
export function giveUpOnConstants(fn: Fn): boolean {
  let did = false;
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op !== Op.IsKnown) continue;
      i.to = fn.int(0);
      did = true;
    }
  }
  if (did) sweep(fn);
  return did;
}

/** A sum that the usual way has made for its test is not made again behind the join to be stored. */
function addOnce(fn: Fn, b: Block): void {
  const n = b.pred.findIndex(it => !it.isCold);
  if (n < 0 || b.pred.some((it, k) => k > n && !it.isCold) || b.pred[n].end.op !== Op.Branch) return;
  const test = b.pred[n].end.a;
  const isHere = (v: Ins): boolean => !v.floats && v.block === b;
  for (let [store, left] = [b.first!, 4]; store !== b.last && left > 0; store = store.next!, left--) {
    const i = store.b;
    if (store.op !== Op.Store || i.op !== Op.Add || i.uses > 1 || i.block !== b) continue;
    const [phi, other] = isHere(i.a) ? [i.a, i.b] : [i.b, i.a];
    if (test.op !== Op.Cmp || phi.op !== Op.Phi || !isHere(phi) || isHere(other)) continue;
    const isSame = (v: Ins): boolean =>
      v.op === Op.Add && ((v.a === phi.args[n] && v.b === other) || (v.b === phi.args[n] && v.a === other));
    if (!isSame(test.a) && !isSame(test.b)) continue;
    const made = isSame(test.a) ? test.a : test.b;
    const sum = fn.phi(b, i.ty);
    b.pred.forEach((from, k) => void sum.args.push(k === n ? made : insertBefore(from.end, fn.make2(Op.Add, i.ty, phi.args[k], other))));
    replace(i, sum);
  }
}

/** Where nothing else of the word is needed. */
function loadTheByte(i: Ins): void {
  const shift = i.a;
  if (i.ty !== Ty.I32 || !(i.op === Op.Ext ? i.x === Ty.I8 : i.b.is(255n)) || shift.uses > 1) return;
  if ((shift.op !== Op.Shr && shift.op !== Op.Sar) || !shift.b.isConst || (shift.b.imm | 24n) !== 24n) return;
  const load = shift.a;
  if (load.op !== Op.Load || load.uses > 1 || load.writes || load.x !== Ty.I32) return;
  load.x = i.op === Op.Ext ? Ty.I8 : Ty.U8;
  load.imm += shift.b.imm >> 3n;
  load.known = null;
  replace(i, load);
}

/** Whether a byte lies in a range shows without widening it. */
function stayInTheByte(c: Ins): void {
  const [sum, byte] = [c.a, c.a.a];
  if (c.x < Cc.B || c.x > Cc.A || !c.b.isConst || sum.op !== Op.Add || sum.ty !== Ty.I32 || sum.uses > 1 || !sum.b.isConst) return;
  if (byte.op !== Op.And || byte.uses > 1 || !byte.b.is(255n) || byte.block !== c.block || sum.block !== c.block) return;
  if (sum.b.imm >= 0n || c.b.imm < 0n || c.b.imm - sum.b.imm > 255n) return;
  [byte.op, sum.op, byte.b, sum.b] = [Op.Add, Op.And, sum.b, byte.b];
  byte.fl = sum.fl = 0;
  byte.known = sum.known = null;
}

/** To negate tells the sign. */
function askTheNegated(fn: Fn, i: Ins): void {
  const v = magnitudeOf(i);
  const turned = i.b === v ? i.c : i.b;
  if (v === null || i.a.uses > 1 || turned.uses > 1 || turned.block !== i.block) return;
  [i.a, i.b, i.c] = [ahead(i, fn.compare(Cc.Lt, turned, fn.const(i.ty, 0n))), v, turned];
}

function loadTheHalf(cut: Ins): void {
  const load = cut.a;
  if (load.op !== Op.Load || load.uses > 1 || load.writes || load.x !== Ty.I64 || (load.fl & Fl.Once) !== 0) return;
  load.x = load.ty = Ty.I32;
  load.known = null;
  replace(cut, load);
}

/** Whether the upper bits are those of a constant can be seen without taking them out first. */
function compareUpperBits(fn: Fn, i: Ins): void {
  const [shift, less] = [i.a, i.a.a];
  if (i.x > Cc.Ne || !i.b.is(0n) || shift.op !== Op.Shr || shift.uses > 1 || !shift.b.isConst) return;
  if ((less.op !== Op.Xor && less.op !== Op.Add) || !less.b.isConst) return;
  const [all, by] = [unsigned(less.ty, less.op === Op.Add ? wrapI64(-less.b.imm) : less.b.imm), u64(shift.b.imm)];
  if ((all >> by) << by !== all || all >> by > 0x7fffffffn) return;
  less.uses--;
  less.a.uses++;
  shift.a = less.a;
  shift.known = null;
  i.b = fn.const(shift.ty, i64(all >> by));
}

/** That is what older processors tell. */
function countFromBelow(i: Ins): void {
  const [count, from] = i.op === Op.Xor ? [i.a, i.b] : [i.b, i.a];
  if (count.op !== (i.op === Op.Xor ? Op.Clz : Op.ClzOrAll) || count.uses > 1 || !from.is(i64(sizeOf(count.a.ty) * 8 - 1))) return;
  count.x = FROM_BELOW;
  count.known = i.known;
  replace(i, count);
}

/** It needs no copy of what is shifted, and what comes in at the top is cut off. */
function turnInstead(fn: Fn, i: Ins): void {
  const part = i.op === Op.Store ? i.b : i.a;
  const shift = part.op === Op.Trunc && part.uses === 1 ? part.a : part;
  if (shift.op !== Op.Shr || !shift.b.isConst || shift.uses > 1 || shift.a.uses < 2 || (i.op === Op.And && !i.b.isConst)) return;
  const needed = i.op === Op.And ? 64 - clz64(unsigned(i.ty, i.b.imm)) : i.op === Op.Trunc ? 32 : sizeOf(i.x) * 8;
  const rest = i64(sizeOf(shift.ty) * 8) - shift.b.imm;
  if (shift.b.imm <= 0n || rest < i64(needed)) return;
  shift.b.uses--;
  shift.become(Op.Rol, shift.a, fn.const(shift.b.ty, rest));
  shift.b.uses++;
  shift.fl = 0;
  shift.known = part.known = null;
}

/** `from` computes something only to bring it to `b`, where it does not go as a rule. */
function isSeldomWanted(fn: Fn, from: Block, b: Block): boolean {
  if (from.end.op !== Op.Branch || chanceTo(from, b) > 0.3 || b.headsLoop || fn.isStencil || fn.isSmall) return false;
  const n = b.pred.indexOf(from);
  return b.phis.some(phi => phi.args[n].block === from && phi.args[n].uses === 1 && phi.args[n].isPure);
}

/** After the last walk. Needs to know how often blocks run. */
export function lower(world: World, fn: Fn): void {
  jumpInstead(world, fn);
  if ((fn.features & Feature.Avx) !== 0 || fn.answer !== 0) loadParts(fn);
  for (let k = 0; k < fn.blocks.length; k++) {
    const b = fn.blocks[k];
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op === Op.Mul) splitProduct(fn, i);
      if (i.op === Op.Store && !world.isArm64) storeParts(fn, i);
      if (i.op === Op.Cmp) compareUpperBits(fn, i);
      if (i.op === Op.Cmp && !world.isArm64 && !fn.isStencil) stayInTheByte(i);
      if (i.op === Op.Select && !world.isArm64 && !fn.isStencil) askTheNegated(fn, i);
      if (i.op === Op.Ext || i.op === Op.And) loadTheByte(i);
      if (i.op === Op.Trunc) loadTheHalf(i);
      if ((i.op === Op.Xor || i.op === Op.Sub) && i.ty === Ty.I32 && (fn.features & Feature.Lzcnt) === 0) countFromBelow(i);
      if ((i.op === Op.Ext || i.op === Op.And || i.op === Op.Trunc || i.op === Op.Store) && (fn.features & Feature.Bmi2) !== 0)
        turnInstead(fn, i);
      if (i.op >= Op.And && i.op <= Op.Xor) compareAgain(fn, i);
      if (i.op === Op.Select && !i.isInt && masks(i.a, i.ty) && (fn.features & (Feature.Sse4 | Feature.Arm64)) === Feature.Sse4)
        maskForSelect(fn, i);
      if (i.op === Op.Select && i.ty > (world.isArm64 ? Ty.F64 : Ty.I64)) branchForSelect(fn, i);
      else if (world.isArm64 && i.op !== Op.Lanes) continue;
      else if (i.op >= Op.Div && i.op <= Op.UMod && i.ty === Ty.I64 && i.x !== IS_LARGE && !b.isCold) divideSmallOnes(fn, i);
      else if (i.op === Op.Atomic && i.y >= Op.And && i.uses > 0) loopForAtomic(fn, i);
      else if (i.op === Op.Lanes && i.y === Shape.InMemory && i.x <= 8) loopForLanes(fn, i);
      else continue;
      break;
    }
    if (b.succ.length === 0) continue;
    if (b.succ.length === 2) gatherTests(fn, b);
    if (b.end.op === Op.Switch && b.end.x === 0) lowerSwitch(fn, b, world.hottest);
    while (b.end.op === Op.Branch && splitBranch(fn, b));
  }
  for (const b of fn.blocks) if (b.phis.length > 0 && !b.isCold && !b.headsLoop) addOnce(fn, b);
  // What is brought can be computed on the way.
  for (const b of fn.blocks)
    for (const from of b.phis.length > 0 ? b.pred.slice() : [])
      if (!from.isCold && from.succ.length > 1 && (b.isCold || isSeldomWanted(fn, from, b))) splitEdge(fn, from, b);
  order(fn);
  sweep(fn);
}
