// Braids: stencils with operands in registers, which whoever copies them renames.
import { i64 } from "dough";
import { Refused } from "./variables.ts";
import type { Emitted } from "./emit.ts";
import { Hole, isWord, leaveListed, Mend, SHIFT_OF_MEND, Stands, withoutWidth } from "./holes.ts";
import { eachOperand, Fl, Fn, Ins, Op, Ty } from "./ir.ts";
import { Base, bit, Code, Form, M, Machine, Mf, R } from "./machine.ts";
import { sweep } from "./order.ts";
import type { Pass } from "./pass.ts";
import { isPlait, leaveCalls, OF_STRAND, PLACE_IN_PLAITS, PLAIT } from "./plaits.ts";
import { Feature } from "./world.ts";

/** A convention. */
export const BRAID = 6;
/** In `Fn.above`. The state is where the first argument points, and calls can lie in between. */
export const LOOSE = 1;
/** It begins by giving them up: the first word of the state says where the stack has ended. */
export const CUTS = 2;
// In the name of a stencil.
const IS_BRAIDED = 64;
/** If what it touches is not there, the interpreter takes over. */
const MAY_FAULT = 32;
const PLACE = 8;

export const enum Strand {
  Function,
  Onward,
  Again,
  Back,
  // Only in plaits: to the target, and onward with a frame of as many words as the first unit says, or without.
  Aside,
  Deeper,
  Shallower,
}

/** Beside what the low bits are multiplied by: what the high bit changes, the register that is there, whether it is changed. */
export const enum Spool {
  ShiftOfHigh = 8,
  ShiftOfOwn = 16,
  IsVector = 8,
  Changes = 1 << 24,
}

const FIRST = R.R8;
const FIRST_VECTOR = R.X0 + 8;
const NAMEABLE: u32 = 0x0f000f00;
/** What is left to the stencil: three and eight registers, the state, the context, the window, the memory. */
const OWN: u32 = 0x00ff302f;
const LASTING: u32 = 0x00003038;
const FROM = [R.R12, R.R14, R.R15, R.Di, R.Si, R.Dx, R.Cx, R.R8];
const TO = [R.Bx, R.Bp, R.R12, R.R8, R.R9, R.R10, R.R11, R.Ax];
// The same for arm64, which has v16 to v31 for the stencil.
export const NAMEABLE_ON_ARM64: u32 = 0x0f0000f0;
const OWN_ON_ARM64: u32 = 0x00fff00f;
const LASTING_ON_ARM64: u32 = 0x00036000;
const FROM_ON_ARM64 = [18, 19, 20, 21, 22, 23];
const TO_ON_ARM64 = [14, 4, 5, 6, 7, 0];
const nameableIn = (fn: Fn): u32 => ((fn.features & Feature.Arm64) !== 0 ? NAMEABLE_ON_ARM64 : NAMEABLE);

export const isStrand = (standing: int): boolean =>
  standing >> 8 === Stands.ForStrand >> 8 || (standing >= Stands.IsStencil && (standing & IS_BRAIDED) !== 0);

export const mayFault = (standing: int): boolean => standing >= Stands.IsStencil && isStrand(standing) && (standing & MAY_FAULT) !== 0;

/** The unit with the number for its one instruction on vectors that has any, or 0. */
export const strandOf = (standing: int): int => (standing >> 8 === Stands.ForStrand >> 8 ? standing & (OF_STRAND - 1) : Strand.Function);

export const numberFrom = (standing: int): int => (standing >= Stands.IsStencil && isStrand(standing) ? standing & 7 : 0);

/** For where `preserve_none` has it. */
export function placeInBraid(place: u32, isArm64: boolean): u32 {
  const r = place & 31;
  if (place >= 0x1000) throw new Error("an argument of a braid on the stack");
  if (isArm64) return FROM_ON_ARM64.includes(r) ? (place - r + TO_ON_ARM64[FROM_ON_ARM64.indexOf(r)]) >>> 0 : place;
  return (place - r + (r >= R.X0 ? r + 8 : FROM.includes(r) ? TO[FROM.indexOf(r)] : r)) >>> 0;
}

const isPair = (v: Ins): boolean => v.op === Op.Hole && v.x >> 3 === Hole.Pair >> 3;
const narrow = (v: Ins): Ins => (v.op === Op.Trunc ? v.a : v);

/** What whoever copies the stencil works out. */
export function foldHoles(p: Pass, i: Ins): Ins | null {
  const as = (which: int): Ins => (i.ty === Ty.I64 ? p.hole(which) : p.un(Op.Trunc, Ty.I32, p.hole(which)));
  const a = narrow(i.a);
  if (i.op === Op.Sext) return isPair(a) ? p.hole(a.x - Hole.Pair + Hole.SignedPair) : null;
  if (i.op === Op.And && a.op === Op.Hole && a.x < Hole.Place && i.b.is(255n)) return as(Hole.Byte + a.x);
  if (i.op === Op.And && isPair(a) && i.b.is(0x1fffffffn)) return as(a.x - Hole.Pair + Hole.Near);
  if (i.op === Op.And && isPair(a) && i.b.is(0x1ffff8n)) return as(a.x - Hole.Pair + Hole.Gate);
  if (i.op !== Op.Or) return null;
  const [low, high] = i.a.op === Op.Shl ? [narrow(i.b), i.a] : [a, i.b];
  if (low.op !== Op.Hole || low.x >= 7 || high.op !== Op.Shl || !high.b.is(16n)) return null;
  return narrow(high.a).op === Op.Hole && narrow(high.a).x === low.x + 1 ? as(Hole.Pair + low.x) : null;
}

/** The first of the two units that it is computed from, 0 if there are none, -1 if it takes more than holes. */
function pairIn(v: Ins): int {
  if (v.op === Op.Hole) return (v.x & Hole.Which) >= Hole.Pair ? v.x & 7 : 0;
  if (v.isConst) return 0;
  let found = v.isPure && v.op !== Op.Param && v.op !== Op.Phi && v.op !== Op.Undef ? 0 : -1;
  eachOperand(v, it => void (found = found < 0 || pairIn(it) < 0 ? -1 : Math.max(found, pairIn(it))));
  return found;
}

/** Like `findExits`, but there is no way to look up a place. */
export function findWays(fn: Fn, stands: u16[], isTrained: boolean): void {
  let [step, target] = [-1n, 0];
  const place = isPlait(stands[fn.symbol]) ? PLACE_IN_PLAITS : PLACE;
  if (place !== PLACE) leaveCalls(fn, stands, isTrained);
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op !== Op.Call || (i.fl & Fl.Direct) === 0) continue;
      if (stands[i.x] >> 8 === Stands.ForListed >> 8) leaveListed(i, stands);
      if (i.op !== Op.Call) continue;
      const which = strandOf(stands[i.x]);
      if (which === Strand.Aside) i.imm = i64((Mend.Target << SHIFT_OF_MEND) | 7);
      if (which > Strand.Aside) i.imm = i64((Mend.Next << SHIFT_OF_MEND) | 1);
      if (which === Strand.Again) {
        i.imm = i64(Mend.Again << SHIFT_OF_MEND);
        i.fl |= Fl.Cold;
        b.isCold = true;
      }
      if (which !== Strand.Onward) continue;
      const to = withoutWidth(i.args[place]);
      const isNext = to.op === Op.Add && to.b.isConst && withoutWidth(to.a).op === Op.Hole && withoutWidth(to.a).x === Hole.Place;
      if (isNext && to.b.imm > 0n && to.b.imm < 256n && (step < 0n || step === to.b.imm))
        i.imm = i64(Mend.Next << SHIFT_OF_MEND) | (step = to.b.imm);
      else if (pairIn(to) > 0 && (target === 0 || target === pairIn(to)))
        i.imm = i64((Mend.Target << SHIFT_OF_MEND) | (target = pairIn(to)));
      else throw new Refused("a place that is not known in time");
      i.args[place] = fn.undef(Ty.I64);
    }
  }
  sweep(fn);
}

/** What all ways within a plait hand on as it has come stays where it is. Otherwise it may be made anew from what a test has shown. */
export function keepOperands(fn: Fn, stands: u16[]): void {
  const ways: Ins[] = [];
  const isWithin = (i: Ins): boolean => strandOf(stands[i.x]) !== Strand.Function && strandOf(stands[i.x]) !== Strand.Back;
  for (const b of fn.blocks)
    for (let i = b.first; i !== null; i = i.next) if (i.op === Op.Call && (i.fl & Fl.Direct) !== 0 && isWithin(i)) ways.push(i);
  for (let k = 0; ways.length > 0 && k < ways[0].args.length; k++) {
    const place = fn.sites[ways[0].y].places[k];
    if ((nameableIn(fn) & bit(place)) === 0 || !ways.every(it => it.args[k].op === Op.Param && it.args[k].x === place)) continue;
    ways[0].args[k].fl |= Fl.Stays;
    for (const it of ways) it.args[k] = fn.undef(it.args[k].ty);
  }
}

export function keptOperands(fn: Fn): u32 {
  let kept = 0;
  for (let i = fn.isStencil ? fn.entry.first : null; i !== null; i = i.next)
    if (i.op === Op.Param && (i.fl & Fl.Stays) !== 0) kept |= bit(i.x);
  return kept >>> 0;
}

/** The registers that it may mention. */
export function usableIn(fn: Fn, isPlaited: boolean): u32 {
  let named = 0;
  const isKnown = (hole: int): boolean => !isWord(hole) || hole === Hole.Rows || (isPlaited && hole > Hole.Rows);
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      const it = i;
      if (it.op === Op.Hole && !isKnown(it.x)) throw new Refused("what is not known in time");
      if (it.op === Op.Param) named |= bit(it.x);
      if (it.op !== Op.Call && it.op !== Op.Tail) continue;
      if (fn.sites[it.y].convention !== (isPlaited ? PLAIT : BRAID)) throw new Refused("a call");
      it.args.forEach((v, k) => void (named |= v.op === Op.Undef ? 0 : bit(fn.sites[it.y].places[k] & 31)));
    }
  }
  return ((named & nameableIn(fn)) | ((fn.features & Feature.Arm64) !== 0 ? OWN_ON_ARM64 : OWN)) >>> 0;
}

/** It refuses what breaks the rules. */
export function changedIn(m: Machine): u32 {
  const isOwn = (r: int): boolean => (m.usable & bit(r)) !== 0 || (m.isArm64 ? r >= R.X16 : r === R.Sp || r >= R.Memory);
  let changed = 0;
  for (const b of m.blocks) {
    for (const it of b.code) {
      for (let n = it.at; n < it.at + it.count; n++) {
        if (!isOwn(m.reg[n])) throw new Refused("a register of others");
        if (it.form !== Form.Enter && (n < it.at + it.defs || it.form === Form.Swap)) changed |= bit(m.reg[n]);
      }
      if (it.form !== Form.Call && (it.clobbers & ~m.usable) !== 0) throw new Refused("a register of others");
      if (it.form !== Form.Call) changed |= it.clobbers;
    }
  }
  const hasFrame = m.extent !== 0 || m.pushes || m.blocks.some(b => b.code.some(it => it.form === Form.Call || it.form === Form.Insn));
  if (m.mayFault && (hasFrame || (changed & (m.isArm64 ? LASTING_ON_ARM64 : LASTING)) !== 0))
    throw new Refused("what could not be left at any time");
  return changed >>> 0;
}

/** What is all that the frame has gets there, and back, as the frame is made and given up. */
function pushAndPop(m: Machine): void {
  const isPlain = (it: M, form: Form): boolean =>
    it.form === form && it.x >= 0 && m.reg[it.at] < R.R8 && m.placeOfHome[it.x] === 0 && m.sizeOf(m.value[it.at]) === 8;
  for (const b of m.frame === 8 && m.extent === 8 ? m.blocks : []) {
    for (let k = b.code.length - 2; k >= 0; k--) {
      const [it, then] = [b.code[k], b.code[k + 1]];
      if (it.form === Form.SetUp && it.count === 0 && isPlain(then, Form.Spill)) it.symbol = m.reg[b.code.splice(k + 1, 1)[0].at] + 1;
      if (then.form === Form.TearDown && then.count === 0 && isPlain(it, Form.Reload)) then.symbol = m.reg[b.code.splice(k, 1)[0].at] + 1;
    }
  }
}

function leaveNumberOpen(m: Machine): void {
  const hasNumber = (it: M): boolean =>
    (it.code & Code.Sse) !== 0 && (it.form === Form.RmImm || (it.form === Form.RegRm && (it.fl & Mf.Imm8) !== 0));
  const all = m.blocks.flatMap(b => b.code.filter(it => hasNumber(it) || it.form === Form.Insn));
  if (all.length !== 1) throw new Refused("not one number");
  all[0].inImm = Hole.Byte + m.numberFrom;
}

/** Where the registers are named is what differs if they are others. */
export function withSpools(m: Machine, write: () => Emitted): Emitted {
  const changed = changedIn(m);
  pushAndPop(m);
  if (m.numberFrom !== 0) leaveNumberOpen(m);
  const own = m.reg.slice();
  const names = m.usable & NAMEABLE;
  const renamed = (to: (r: int) => int): Emitted => {
    m.named = 0;
    for (let r = FIRST; r < FIRST + 4; r++) if ((names & bit(r)) !== 0) m.named = (m.named | bit(to(r))) >>> 0;
    for (let n = 0; n < own.length; n++) m.reg[n] = own[n] < R.X16 && (names & bit(own[n])) !== 0 ? to(own[n]) & 255 : own[n];
    return write();
  };
  const first = renamed(r => r);
  const before = first.fixes.length;
  const alike = (it: Emitted): Emitted => {
    if (it.bytes.length !== first.bytes.length || it.fixes.some((n, k) => n !== first.fixes[k])) throw new Refused("a register matters");
    return it;
  };
  for (let r = 0; r < R.X16; r++) {
    if ((names & bit(r)) === 0) continue;
    const isVector = r >= R.X0;
    const last = alike(renamed(it => (it === r ? r | 7 : it)));
    const low = isVector ? last : alike(renamed(it => (it === r ? R.Di : it)));
    const differs = (r & 7) ^ 7;
    const how = (Mend.Spool << SHIFT_OF_MEND) | ((r & 3) + 1) | (isVector ? Spool.IsVector : 0);
    for (let at = 0; at < first.pool; at++) {
      const [bits, high] = [first.bytes[at] ^ last.bytes[at], last.bytes[at] ^ low.bytes[at]];
      const times = ((bits & 7) === 0 ? 0 : 1) + ((bits & 0xf8) === 0 ? 0 : 8);
      if (bits !== differs * times) throw new Refused("a register in an unknown place");
      if (bits + high === 0) continue;
      const more = ((r & 15) << Spool.ShiftOfOwn) | ((changed & bit(r)) !== 0 ? Spool.Changes : 0);
      first.fixes.push(at, Base.Hole, how, times | (high << Spool.ShiftOfHigh) | more);
    }
  }
  const others = [R.Si, R.R14, R.Di, R.R9];
  const other = (r: int): int => (r < R.X0 ? others[r & 3] : FIRST_VECTOR + ((r * 3 + 5) & 7));
  const [wanted, mended] = [alike(renamed(other)).bytes, first.bytes.slice()];
  for (let n = before; n < first.fixes.length; n += 4) {
    const [how, add] = [first.fixes[n + 2], first.fixes[n + 3]];
    const r = (add >> Spool.ShiftOfOwn) & 15;
    const by = (r ^ other(r + ((how & Spool.IsVector) !== 0 ? R.X0 : 0))) & 15;
    mended[first.fixes[n]] ^= ((by & 7) * (add & 15)) | (by > 7 ? (add >> Spool.ShiftOfHigh) & 255 : 0);
  }
  if (mended.some((it, at) => it !== wanted[at])) throw new Error("registers are not renamed as they should");
  return first;
}
