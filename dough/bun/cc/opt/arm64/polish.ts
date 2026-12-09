// What can be told only when registers and places are known.
import { int } from "dough";
import { A64_LOADS, A64_STORES, ADD_IMM, CSEL, LOADS_IT, SETS_FLAGS, STP_D, STP_Q, STP_X, SUB_IMM } from "../../all.ts";
import { PAGE } from "../frame.ts";
import { Ty } from "../ir.ts";
import { Base, Form, M, Machine, MBlock, Mf } from "../machine.ts";
import { joinEnds } from "../polish.ts";
import { isOpaque } from "./encode.ts";
import { Access, FIRST_VECTOR, logOf, reaches, reachesAsPair, Test, When, X } from "./words.ts";

const AHEAD = 10;
const FAR_AHEAD = 96;
const NONE = -1;
const FRAME = -2;
/** Instructions, each with the one that does the same for two registers */
const PAIRS = [0xb9000000, 0x29000000, 0xf9000000, STP_X, 0xbd000000, 0x2d000000, 0xfd000000, STP_D, 0x3d800000, STP_Q];
const LOADS_WITH_SIGN = 0xb9800000;
const FOR_TWO = 0x69400000;

function forTwo(code: int): int {
  if (code >>> 0 === LOADS_WITH_SIGN) return FOR_TWO;
  const at = PAIRS.indexOf((code & ~LOADS_IT) >>> 0);
  return at < 0 || (at & 1) !== 0 ? 0 : PAIRS[at + 1] | (code & LOADS_IT);
}

/** Where an access goes. */
class Spot {
  /** A register, the frame, or else it is not known. */
  base: int = NONE;
  disp: int = 0;
  size: int = 0;
  code: int = 0;
  /** The operand that is loaded or stored, or none for zero. */
  operand: int = NONE;
  isHome = false;
  stores = false;

  /** False if it is none. */
  take(m: Machine, it: M): boolean {
    this.isHome = it.form === Form.Spill || (it.form === Form.Reload && it.x >= 0);
    if (!this.isHome && it.form !== Form.Rm) return false;
    this.stores = it.defs === 0;
    if (this.isHome) {
      const [v, isVector] = [m.value[it.at], m.reg[it.at] >= FIRST_VECTOR];
      this.size = this.stores ? Math.min(isVector ? m.sizeOf(v) : 8, m.sizeOfHome[it.x]) : m.sizeOf(v);
      const ty = !isVector ? (this.size === 4 ? Ty.I32 : Ty.I64) : this.size === 4 ? Ty.F32 : this.size === 8 ? Ty.F64 : Ty.V128;
      [this.base, this.disp, this.code] = [m.movesStack ? NONE : FRAME, m.placeOfHome[it.x], (this.stores ? A64_STORES : A64_LOADS)[ty] | 0];
      this.operand = it.at;
      return true;
    }
    [this.base, this.disp, this.size, this.code] = [NONE, it.disp, it.size, it.code === Access.Plain ? it.x : 0];
    this.operand = it.regAt < 0 ? NONE : it.at + it.regAt;
    if (it.indexAt >= 0 || it.inDisp !== 0 || (it.fl & Mf.Partly) !== 0) return true;
    if (it.base === Base.Register) this.base = m.reg[it.at + it.baseAt];
    else if (!m.movesStack && it.base === Base.Outgoing) this.base = FRAME;
    else if (!m.movesStack && it.base === Base.Slot) [this.base, this.disp] = [FRAME, it.disp + m.placeOfSlot[it.symbol]];
    return true;
  }

  isApartFrom(other: Spot): boolean {
    if (this.base === NONE || this.base !== other.base) return this.isHome !== other.isHome;
    return this.disp + this.size <= other.disp || other.disp + other.size <= this.disp;
  }
}

const staysPut = (it: M): boolean =>
  isOpaque(it) || it.form >= Form.Bytes && it.form < Form.Reload || it.form === Form.Transfer || (it.fl & Mf.Locks) !== 0 ||
  (it.form === Form.Rm && it.code === Access.Bare) || (it.form === Form.RegRm && it.defs === 0 && (it.fl & Mf.SetsFlags) === 0);

function names(m: Machine, it: M, r: int, until: int): boolean {
  for (let n = it.at; n < it.at + until; n++) if (m.reg[n] === r) return true;
  return false;
}

class Polisher {
  private readonly first = new Spot();
  private readonly second = new Spot();
  private readonly other = new Spot();

  constructor(private readonly m: Machine) {}

  private regOf(it: Spot): int {
    return it.operand < 0 ? NONE : this.m.reg[it.operand];
  }

  /** The access can change places with what lies between. */
  private passes(it: Spot, code: M[], from: int, until: int): boolean {
    const [m, r] = [this.m, this.regOf(it)];
    for (let k = from; k < until; k++) {
      if (r !== NONE && names(m, code[k], r, it.stores ? code[k].defs : code[k].count)) return false;
      if (this.other.take(m, code[k]) && (it.stores || this.other.stores) && !it.isApartFrom(this.other)) return false;
    }
    return true;
  }

  private both(like: M): M {
    const m = this.m;
    const [low, high] = this.first.disp < this.second.disp ? [this.first, this.second] : [this.second, this.first];
    const it = new M(Form.Rm, Access.Pair, low.size * 2);
    const add = (operand: int): i8 => {
      const at = operand < 0 ? -1 : m.operand(it, m.value[operand], 0);
      if (at >= 0) m.reg[it.at + at] = m.reg[operand];
      return at;
    };
    it.regAt = add(low.operand);
    it.thirdAt = add(high.operand);
    if (!low.stores) it.defs = 2;
    it.base = low.base === FRAME ? Base.Outgoing : Base.Register;
    if (low.base !== FRAME) it.baseAt = add(like.at + like.baseAt);
    it.disp = low.disp;
    it.x = forTwo(low.code) | 0;
    return it;
  }

  /** Two neighbors are loaded or stored at once. */
  private pair(code: M[], at: int): void {
    const [m, first, second] = [this.m, this.first, this.second];
    if (staysPut(code[at]) || !first.take(m, code[at]) || first.base === NONE || forTwo(first.code) === 0) return;
    for (let k = at; k < at + AHEAD && !names(m, code[k], first.base, code[k].defs) && !staysPut(code[++k]);) {
      if (!second.take(m, code[k]) || second.base !== first.base || second.code !== first.code) continue;
      const low = Math.min(first.disp, second.disp);
      if (Math.abs(first.disp - second.disp) !== first.size || low % first.size !== 0) continue;
      if ((low < 0 || low >= PAGE) && !reachesAsPair(low < 0 ? low : low % PAGE, logOf(first.size))) continue;
      if (!first.stores && this.regOf(first) === this.regOf(second)) continue;
      const isEarly = this.passes(second, code, at + 1, k);
      if (!isEarly && !this.passes(first, code, at + 1, k)) continue;
      code[isEarly ? at : k] = this.both(code[at]);
      code.splice(isEarly ? k : at, 1);
      return isEarly ? undefined : this.pair(code, at);
    }
  }

  /** It does nothing with the register but count from it. */
  private countsFrom(it: M, r: int): boolean {
    if (it.form !== Form.Rm || it.code === Access.Bare || it.code >= Access.ThenAdds || it.base !== Base.Register || it.indexAt >= 0) return false;
    for (let n = 0; n < it.count; n++) if ((this.m.reg[it.at + n] === r) !== (n === it.baseAt)) return false;
    return (it.fl & Mf.Partly) === 0;
  }

  /** What is added to the base afterwards is added by the access, and those in between count from there. */
  private step(code: M[], at: int): void {
    const [m, it] = [this.m, code[at]];
    const base = it.baseAt < 0 ? NONE : m.reg[it.at + it.baseAt];
    if (it.disp !== 0 || !this.countsFrom(it, base)) return;
    const getsTo = (access: M, disp: int): boolean =>
      access.code === Access.Pair ? reachesAsPair(disp, logOf(access.size) - 1) : access.code === Access.Rows || reaches(disp, logOf(access.size));
    const followers: M[] = [];
    for (let k = at + 1; k < at + FAR_AHEAD && k < code.length && !isOpaque(code[k]); k++) {
      const next = code[k];
      if (!names(m, next, base, next.count)) continue;
      if (this.countsFrom(next, base)) {
        followers.push(next);
        continue;
      }
      const [kind, size] = [(next.x & 0xffc00000) >>> 0, (next.x >> 10) & 4095];
      if (next.form !== Form.RegRm || next.count !== 2 || m.reg[next.at] !== m.reg[next.at + 1]) return;
      if (kind !== (ADD_IMM | 0x80000000) >>> 0 && kind !== (SUB_IMM | 0x80000000) >>> 0) return;
      const all = kind === (ADD_IMM | 0x80000000) >>> 0 ? size : 0 - size, by = it.code === Access.Rows ? it.size : all;
      if (!(it.code === Access.Plain ? size < 256 : getsTo(it, by) && by <= all) || !followers.every(other => getsTo(other, other.disp - by))) return;
      for (const other of followers) other.disp -= by;
      it.code |= Access.ThenAdds;
      it.disp = by;
      next.x -= by << 10;
      if (by === all) return void code.splice(k, 1);
      const then = followers.find(other => other.disp === 0);
      return then === undefined ? undefined : this.step(code, code.indexOf(then));
    }
  }

  /** The same comparison has been made, and nothing has changed the flags since. */
  private isRepeated(code: M[], at: int): boolean {
    const [m, it] = [this.m, code[at]];
    if (it.form !== Form.RegRm || it.defs > 0 || (it.fl & (Mf.SetsFlags | Mf.ReadsFlags)) !== Mf.SetsFlags) return false;
    for (let k = at - 1; k >= 0 && k >= at - AHEAD; k--) {
      const other = code[k];
      if ((other.fl & Mf.SetsFlags) === 0) continue;
      if (other.form !== it.form || other.defs > 0 || other.x !== it.x || other.count !== it.count) return false;
      if (other.inImm !== it.inImm || other.imm !== it.imm) return false;
      for (let n = 0; n < it.count; n++) if (m.value[it.at + n] !== m.value[other.at + n]) return false;
      return true;
    }
    return false;
  }

  /** To take one from zero borrows. */
  private countDown(code: M[]): void {
    const [m, last] = [this.m, code.length - 1];
    if (last < 2) return;
    const [step, test, jump] = [code[last - 2], code[last - 1], code[last]];
    const one = (step.x & 0x80000000) | (1 << 10);
    if (jump.form !== Form.Branch || jump.code !== Test.Flags || jump.x > When.Ne || test.form !== Form.RegRm || step.form !== Form.RegRm) return;
    if (step.x !== (SUB_IMM | one) || test.x !== (ADD_IMM | SETS_FLAGS | one | X.Zero) || step.count !== 2 || test.count !== 1) return;
    if (m.value[test.at] !== m.value[step.at] || step.inImm !== 0 || test.inImm !== 0) return;
    step.x |= SETS_FLAGS;
    step.fl |= Mf.SetsFlags;
    jump.x = jump.x === When.Eq ? When.Lo : When.Hs;
    code.splice(last - 1, 1);
  }

  private choosesItself(it: M): boolean {
    if (it.form !== Form.RegRm || (it.x & 0x7fff0fff) !== CSEL || it.size < 8 || it.x > 0 || this.m.isStencil) return false;
    for (let n = 1; n < it.count; n++) if (this.m.reg[it.at + n] !== this.m.reg[it.at]) return false;
    return true;
  }

  run(b: MBlock): void {
    const code = b.code.filter((it, k) => it.form !== Form.Evict && !this.isRepeated(b.code, k) && !this.choosesItself(it));
    for (let k = 0; k < code.length && !this.m.mayFault; k++) this.pair(code, k);
    for (let k = code.length - 1; k >= 0 && !this.m.isStencil; k--) this.step(code, k);
    if (!this.m.isStencil) this.countDown(code);
    b.code = code;
  }
}

export function polish(m: Machine): void {
  if (m.isStencil) joinEnds(m);
  const it = new Polisher(m);
  for (const b of m.blocks) it.run(b);
}
