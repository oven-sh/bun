// The words of instructions.
import { i64, int, wrapI64 } from "dough";
import { A64_LOADS, A64_STORES, ADD_IMM, ADD_REG, ADRP, AND_REG, B_COND, B_IMM, B_NUMBER, bitmask, BL, BLR, Bound, BR_REG } from "../../all.ts";
import { CBZ, EXTENDS, IF_NOT_ZERO, LDAXR, LOADS_IT, Manner, MOVK, MOVZ, NOT_SCALED, ORR_REG, RET_LR, rrr, SETS_FLAGS } from "../../all.ts";
import { setToNumber, SMADDL, STLXR, STP_D, STP_X, SUB_IMM, SUB_REG, TO_IMM } from "../../all.ts";
import { notePiece } from "../aside.ts";
import { PAGE } from "../frame.ts";
import { Hole, isWord, Mend, NARROWS, SHIFT_OF_MEND } from "../holes.ts";
import { Ty } from "../ir.ts";
import { Base, Form, How, M, Machine, Mf, R, WORDS_OF_BOUND } from "../machine.ts";
import type { Patterns } from "../texts.ts";
import { Refused } from "../variables.ts";
import { PASSED } from "./aside.ts";
import { Access, Around, Extend, FAR, FIRST_VECTOR, logOf, MOVE_VECTOR, ONES, reaches, reachesAsPair, realOf, Several, TRAP } from "./words.ts";
import { Piece, twelveBits, When, X, ZEROS } from "./words.ts";

const WIDE = 0x80000000;
const SP = X.Zero;
const NONE = -1;
/** In place of a base: the symbol says where among the literals. */
export const LITERAL = 64;
/** Where the first argument is for what keeps no registers */
const STATE = 21;
/** How far the words of a frame in woven code are from where the stack ends */
const AHEAD_OF_FRAME = 8;
/** A call touches nothing, so two frames have to stay within a page. */
const UNTOUCHED = PAGE / 2;
const enum Moves {
  Not = 0,
  Afterwards = 0x01800000,
  First = 0x00800000,
}

/** It does more than its operands tell. */
export const isOpaque = (it: M): boolean =>
  it.form === Form.Call || it.form === Form.Insn || it.form === Form.Alloca || it.form === Form.Swap || it.form >= Form.SetUp;

export class Encoder {
  words = new Uint32Array(256);
  at: i32 = 0;
  /** What is filled in later: which word, the base, the symbol, the addend. */
  readonly fixes: i32[] = [];
  /** Words of 64 bits that are filled in when the code is copied: how, and what is added. */
  readonly literals: i32[] = [];
  private hasFrame = false;
  /** What `X.Page` and the next have: a register or none, and what has been added to it. Then which is to go first. */
  private pages: int[] = [NONE, 0, NONE, 0, 0];
  /** The instruction that has left `X.Address` as it is, if it is still good */
  private sum = 0;
  // While arguments are set aside.
  private passes = false;
  private pushed = 0;
  // Where an access goes.
  private base = 0;
  private disp = 0;

  constructor(
    private readonly m: Machine,
    private readonly patterns: Patterns,
    /** It is in the frame, or not needed any more. */
    private readonly savesLink: boolean,
  ) {
    this.link = m.room === 0 && !m.beginsAligned ? 8 : 0;
  }

  /** How much room there is for it above the frame */
  private readonly link: int;

  /** `pages`: as what lies ahead has left them. */
  enter(hasFrame: boolean, pages: int[] | null): void {
    this.hasFrame = hasFrame;
    this.sum = 0;
    for (let k = 0; k < this.pages.length; k++) this.pages[k] = pages !== null ? pages[k] : k % 2 === 0 && k < 4 ? NONE : 0;
  }

  leave(): int[] | null {
    return this.pages[0] === NONE && this.pages[2] === NONE ? null : this.pages.slice();
  }

  private forget(r: int): void {
    if (r === NONE || r === ((this.sum >> 5) & 31) || r === ((this.sum >> 16) & 31)) this.sum = 0;
    if (this.pages[0] === r || r === NONE) this.pages[0] = NONE;
    if (this.pages[2] === r || r === NONE) this.pages[2] = NONE;
  }

  /** Makes `disp` less than the size. */
  private turnToPage(size: int = PAGE): void {
    const high = this.disp & -size;
    const isIn = (k: int): boolean => this.pages[k * 2] === this.base && this.pages[k * 2 + 1] === high;
    const k = isIn(0) ? 0 : isIn(1) ? 1 : this.pages[4];
    if (!isIn(k)) this.plus(X.Page + k, this.base, high);
    [this.pages[k * 2], this.pages[k * 2 + 1], this.pages[4]] = [this.base, high, 1 - k];
    [this.base, this.disp] = [X.Page + k, this.disp - high];
  }

  private isFar(): boolean {
    return this.disp >= PAGE && this.disp < 1 << 24 && this.base !== X.Address && !this.passes && !this.m.isStencil;
  }

  private makeRoom(size: int): void {
    if (this.at + size <= this.words.length) return;
    const more = new Uint32Array((this.at + size) * 2);
    more.set(this.words);
    this.words = more;
  }

  private put(code: int, d: int = 0, n: int = 0, m: int = 0): void {
    if (((code | d) & 31) === X.Address) this.sum = 0;
    this.words[this.at++] = rrr(code >>> 0, d, n, m);
  }

  private reg(it: M, operand: int, otherwise: int = 0): int {
    return operand < 0 ? otherwise : realOf(this.m.reg[it.at + operand]);
  }

  private number(d: int, v: i64): void {
    setToNumber(Ty.I64, d, v, word => this.put(word));
  }

  /** Both can be the stack pointer. */
  private plus(d: int, n: int, by: int, w: int = WIDE): void {
    const [code, size] = [w | (by < 0 ? SUB_IMM : ADD_IMM), Math.abs(by)];
    if (size >= 1 << 24) {
      this.number(X.Value, i64(by));
      return this.put(w | ADD_REG | EXTENDS | (Extend.None << 13), d, n, X.Value);
    }
    if (size >= 4096) this.put(code | twelveBits(i64(size & -4096)), d, n);
    if (size < 4096 ? d !== n || size > 0 : (size & 4095) !== 0) this.put(code | ((size & 4095) << 10), d, size < 4096 ? n : d);
  }

  private inFrame(place: int): void {
    const m = this.m;
    this.base = m.movesStack ? X.Frame : SP;
    this.disp = m.movesStack ? place - m.extent + 8 : place + this.pushed;
  }

  /** False if an instruction cannot count from it. */
  private find(from: Base, symbol: i32, disp: i32, base: int): boolean {
    const m = this.m;
    if (from === Base.Slot) this.inFrame(m.placeOfSlot[symbol] + disp);
    else if (from === Base.Register || from === Base.Outgoing) [this.base, this.disp] = [from === Base.Register ? base : SP, disp];
    else if (from !== Base.Incoming) return false;
    else if (m.hasFramePointer) [this.base, this.disp] = [X.Frame, disp + 16];
    else [this.base, this.disp] = [SP, disp + (this.hasFrame ? m.frame + this.link : 0) + this.pushed];
    return true;
  }

  private named(code: int, d: int, n: int, it: M): void {
    this.fixes.push(this.at, it.base, it.symbol, it.disp);
    this.put(code, d, n);
  }

  private open(code: int, d: int, hole: int, piece: Piece, more: int): void {
    this.fixes.push(this.at, Base.Hole, hole + piece * NARROWS, more);
    this.put(code, d);
  }

  /** The word takes the number from `X.Address`. */
  private withHole(word: int, hole: int, more: int, user: Piece = Piece.User): void {
    this.open(MOVZ, X.Address, hole, Piece.LowFor, more);
    this.open(MOVK | (1 << 21), X.Address, hole, Piece.HighFor, more);
    this.open(word, 0, hole, user, more);
  }

  private fill(it: M, d: int): void {
    if (isWord(it.inImm)) {
      const how = (Mend.Word << SHIFT_OF_MEND) | it.inImm;
      let at = 0;
      while (at < this.literals.length && (this.literals[at] !== how || this.literals[at + 1] !== it.disp)) at += 2;
      if (at === this.literals.length) this.literals.push(how, it.disp);
      this.fixes.push(this.at, LITERAL, at * 4, 0);
      return this.put(0x58000000, d);
    }
    const isShort = (hole: int): boolean => hole < Hole.Place || (hole & Hole.Which) >> 3 === Hole.Byte >> 3;
    const w = it.size === 8 ? WIDE : 0;
    if (it.disp === 0 && it.inDisp === 0 && !isShort(it.inImm)) {
      this.open(MOVZ | w, d, it.inImm, Piece.LowWithSign, 0);
      if (it.inImm >> 3 !== Hole.Signed >> 3) this.open(MOVK | w | (1 << 21), d, it.inImm, Piece.HighWithSign, 0);
      return;
    }
    this.open(MOVZ, d, it.inImm, Piece.Low, 0);
    if (!isShort(it.inImm)) this.open(MOVK | (1 << 21), d, it.inImm, Piece.High, 0);
    if (it.inDisp !== 0) this.open(WIDE | MOVK | (2 << 21), d, it.inDisp, Piece.LowAgain, 0);
    if (it.inDisp !== 0 && !isShort(it.inDisp)) this.open(WIDE | MOVK | (3 << 21), d, it.inDisp, Piece.High, 0);
    if ((it.disp & 0xffff) !== 0) this.put(WIDE | MOVK | (2 << 21) | ((it.disp & 0xffff) << 5), d);
    if (it.disp >>> 16 !== 0) this.put(WIDE | MOVK | (3 << 21) | ((it.disp >>> 16) << 5), d);
  }

  private addressOf(it: M, d: int): void {
    if (this.find(it.base, it.symbol, it.disp, this.reg(it, it.baseAt))) return this.plus(d, this.base, this.disp);
    this.named(ADRP, d, 0, it);
    this.named(WIDE | ADD_IMM, d, d, it);
  }

  /** To where `base` and `disp` say. */
  private plain(code: int, log: int, r: int): void {
    if (!reaches(this.disp, log) && this.isFar()) this.turnToPage();
    if (!reaches(this.disp, log)) {
      const low = (this.disp & ((1 << log) - 1)) === 0 ? this.disp & 4095 : this.disp & 255;
      this.plus(X.Address, this.base, this.disp - low);
      [this.base, this.disp] = [X.Address, low];
    }
    if (this.disp >= 0 && (this.disp & ((1 << log) - 1)) === 0) this.put(code | ((this.disp >> log) << 10), r, this.base);
    else this.put((code & NOT_SCALED) | ((this.disp & 511) << 12), r, this.base);
  }

  private pair(code: int, log: int, one: int, other: int, moves: Moves = Moves.Not): void {
    if (this.isFar()) this.turnToPage();
    else if (this.disp > 0 && this.base !== X.Address && !this.m.isStencil && !reachesAsPair(this.disp, log)) this.turnToPage(64 << log);
    if (!reachesAsPair(this.disp, log)) {
      this.plus(X.Address, this.base, this.disp);
      [this.base, this.disp] = [X.Address, 0];
    }
    this.put((code ^ moves) | (((this.disp >> log) & 127) << 15) | (other << 10), one, this.base);
  }

  private access(it: M, r: int): void {
    const log = logOf(it.size);
    let index = this.reg(it, it.indexAt, NONE);
    if (!this.find(it.base, it.symbol, it.disp, this.reg(it, it.baseAt))) {
      this.named(ADRP, X.Address, 0, it);
      if (it.code === Access.Plain) return this.named(it.x, r, X.Address, it);
      this.named(WIDE | ADD_IMM, X.Address, X.Address, it);
      [this.base, this.disp] = [X.Address, 0];
    }
    const far = realOf(FAR);
    if (index === far && it.shift === 0 && it.mask === Extend.None) [this.base, index] = [far, this.base];
    // The context, the state and the window are there.
    const isFar = this.m.mayFault && (this.base < STATE - 1 || this.base > STATE + 1) && this.base !== SP;
    if (this.m.isStencil && !isFar && this.base === far) throw new Refused("it would be taken for far");
    const isAtOnce = index !== NONE && it.code === Access.Plain && this.disp === 0 && it.inDisp === 0 && (it.shift === 0 || it.shift === log);
    const withIndex = (it.x & NOT_SCALED) | 0x200800;
    if (isAtOnce && (!isFar || this.base === far)) return this.put(withIndex | (it.mask << 13) | (it.shift === 0 ? 0 : 1 << 12), r, this.base, index);
    const canBeOne = index !== NONE && it.code === Access.Plain && (it.shift === 0 || it.shift === log) && (!isFar || this.base === far);
    const sum = isFar ? X.Value : it.inDisp !== 0 ? X.Page : X.Address;
    if (index !== NONE) {
      const word = rrr((WIDE | ADD_REG | EXTENDS | (it.mask << 13) | (it.shift << 10)) >>> 0, sum, this.base, index) | 0;
      if (word !== this.sum) this.put(word);
      if (sum === X.Address && !this.m.isStencil) this.sum = word;
    } else if (isFar && this.base !== far) this.plus(sum, this.base, 0);
    if (index !== NONE || (isFar && this.base !== far)) this.base = sum;
    if (it.inDisp !== 0) {
      const code = it.code === Access.Plain ? withIndex : WIDE | ADD_REG | EXTENDS;
      const word = rrr((code | (Extend.I32 << 13)) >>> 0, it.code === Access.Plain ? r : X.Address, this.base, X.Address);
      this.withHole(word, it.inDisp, this.disp, canBeOne ? Piece.UserOfSum : Piece.User);
      if (it.code === Access.Plain) return;
      [this.base, this.disp] = [X.Address, 0];
    }
    if (isFar && !reaches(this.disp, log)) {
      this.number(X.Address, i64(this.disp));
      return this.put(withIndex | (Extend.None << 13), r, this.base, X.Address);
    }
    if (it.code === Access.Plain) return this.plain(it.x, log, r);
    if (it.code === Access.ThenAdds) return this.put((it.x & NOT_SCALED) | 0x400 | ((it.disp & 511) << 12), r, this.base);
    if (it.code === (Access.Pair | Access.ThenAdds)) return this.pair(it.x, log - 1, r, this.reg(it, it.thirdAt, X.Zero), Moves.Afterwards);
    if (it.code === Access.Pair) return this.pair(it.x, log - 1, r, this.reg(it, it.thirdAt, X.Zero));
    if (it.code === (Access.Rows | Access.ThenAdds)) return this.put(it.x | 0x9f0000, r, this.base);
    if (this.isFar()) this.turnToPage();
    if (this.disp !== 0) this.plus(X.Address, this.base, this.disp);
    this.put(it.x, r, this.disp !== 0 ? X.Address : this.base);
  }

  private move(to: int, from: int, size: int): void {
    if (to < FIRST_VECTOR) this.put(size === 8 ? WIDE | ORR_REG : ORR_REG, realOf(to), X.Zero, realOf(from));
    else this.put(MOVE_VECTOR, realOf(to), realOf(from), realOf(from));
  }

  private makeAnew(recipe: M, r: int): void {
    if (recipe.form === Form.Const && recipe.base === Base.None) return this.number(r, recipe.imm);
    if (recipe.form === Form.Zero || recipe.form === Form.Ones) return this.put(recipe.form === Form.Zero ? ZEROS : ONES, r);
    if (recipe.form === Form.Lea) return this.addressOf(recipe, r);
    if (recipe.form === Form.Hole) return this.fill(recipe, r);
    if (recipe.form === Form.Rm) return this.access(recipe, r);
    if (recipe.form === Form.Const) {
      const page = r === X.Value ? X.Address : r;
      this.named(ADRP, page, 0, recipe);
      return this.named(A64_LOADS[Ty.I64], r, page, recipe);
    }
    if (recipe.mask !== 0) this.number(X.Address, recipe.imm);
    this.put(recipe.x, r);
  }

  private typeOf(isVector: boolean, size: int): Ty {
    return isVector ? (size === 4 ? Ty.F32 : size === 8 ? Ty.F64 : Ty.V128) : size === 4 ? Ty.I32 : Ty.I64;
  }

  private reload(it: M): void {
    const [m, v] = [this.m, this.m.value[it.at]];
    if (it.x < 0) return this.makeAnew(m.remake[v]!, this.reg(it, 0));
    this.inFrame(m.placeOfHome[it.x]);
    this.plain(A64_LOADS[this.typeOf(m.isVector(v), m.sizeOf(v))], logOf(m.sizeOf(v)), this.reg(it, 0));
  }

  private spill(it: M): void {
    const [m, v] = [this.m, this.m.value[it.at]];
    // What has 32 bits may also stand for the same number with 64.
    const size = Math.min(m.isVector(v) ? m.sizeOf(v) : 8, m.sizeOfHome[it.x]);
    this.inFrame(m.placeOfHome[it.x]);
    this.plain(A64_STORES[this.typeOf(m.isVector(v), size)], logOf(size), this.reg(it, 0));
  }

  /** The bits of a vector that is made anew, or some of them. */
  private bitsOf(recipe: M, at: int, size: int): void {
    if (recipe.form === Form.Zero || recipe.form === Form.Ones) return this.number(X.Value, recipe.form === Form.Zero ? 0n : -1n);
    if (recipe.form === Form.RegRm) return this.number(X.Value, recipe.imm);
    const part = new M(Form.Rm, Access.Plain, size);
    [part.base, part.symbol, part.disp, part.x] = [recipe.base, recipe.symbol, recipe.disp + at, A64_LOADS[this.typeOf(false, size)] | 0];
    this.access(part, X.Value);
  }

  private transfer(it: M): void {
    const [m, v] = [this.m, this.m.value[it.at]];
    const [recipe, isVector] = [it.symbol < 0 ? m.remake[v] : null, m.isVector(v)];
    const [size, room] = [Math.min(m.sizeOf(v), 8), Math.min(m.sizeOfHome[it.x], isVector ? 8 : it.size)];
    for (let k = 0; k < Math.min(m.sizeOf(v), m.sizeOfHome[it.x]); k += 8) {
      if (recipe === null) {
        this.inFrame(m.placeOfHome[it.symbol] + k);
        this.plain(A64_LOADS[this.typeOf(false, size)], logOf(size), X.Value);
      } else if (isVector) this.bitsOf(recipe, k, size);
      else this.makeAnew(recipe, X.Value);
      this.inFrame(m.placeOfHome[it.x] + k);
      this.plain(A64_STORES[this.typeOf(false, room)], logOf(room), X.Value);
    }
  }

  private swap(it: M): void {
    const [a, b] = [this.reg(it, 0), this.reg(it, 1)];
    if (this.m.reg[it.at] >= FIRST_VECTOR) return [a, b, a].forEach(r => this.put(0x6e201c00, r, a, b));
    this.put(WIDE | ORR_REG, X.Value, X.Zero, a);
    this.put(WIDE | ORR_REG, a, X.Zero, b);
    this.put(WIDE | ORR_REG, b, X.Zero, X.Value);
  }

  private touch(): void {
    this.put(A64_LOADS[Ty.I64], X.Zero, SP);
  }

  /** To `X.Address`, a page at a time. */
  private growStack(): void {
    this.touch();
    this.put(WIDE | SUB_IMM | twelveBits(i64(PAGE)), SP, SP);
    this.put(WIDE | SUB_REG | SETS_FLAGS | EXTENDS | (Extend.None << 13), X.Zero, SP, X.Address);
    this.put(B_COND | When.Hi | ((-3 & 0x7ffff) << 5));
    this.plus(SP, X.Address, 0);
    this.touch();
  }

  private lower(by: int): void {
    for (let left = by; left >= PAGE; left -= PAGE) {
      this.plus(SP, SP, -PAGE);
      this.touch();
    }
    this.plus(SP, SP, -(by % PAGE));
    if (by >= UNTOUCHED) this.touch();
  }

  /** `top`: how far above the stack pointer they end. */
  private pairs(code: int, all: int[], top: int): void {
    for (let k = 0; k < all.length; k += 2) {
      [this.base, this.disp] = [SP, top - 8 * (k + 2)];
      if (all[k + 1] !== X.Zero) this.pair(code, 3, all[k + 1], all[k]);
      else this.put((code === STP_X ? A64_STORES : A64_LOADS)[Ty.I64] | ((this.disp + 8) << 7), all[k], SP);
    }
  }

  /** What is saved lies at the top, in pairs. Zero fills the gaps. */
  private saveOrRestore(it: M, saves: boolean): void {
    const [whole, code] = [this.m.frame + this.link, saves ? STP_X : STP_X | LOADS_IT];
    const all: int[] = this.link === 0 ? [] : [this.savesLink ? X.Link : X.Zero];
    for (let k = 0; k < it.count; k++) all.push(this.reg(it, k));
    const isBare = this.link !== 0 && !this.savesLink && (it.count & 1) === 0;
    if ((all.length & 1) === 1) all.push(X.Zero);
    const size = all.length * 8;
    if ((whole > size && whole <= 512) || size === 0 || (isBare && it.count === 0)) {
      if (saves) this.lower(whole);
      this.pairs(code, isBare ? all.slice(1, -1) : all, isBare ? whole - 8 : whole);
      return saves ? undefined : this.plus(SP, SP, whole);
    }
    const [lowest, next] = [all.pop()!, all.pop()!];
    if (!saves) {
      this.plus(SP, SP, whole - size);
      this.pairs(code, all, size);
    }
    [this.base, this.disp] = [SP, saves ? -size : size];
    this.pair(code, 3, lowest, next, saves ? Moves.First : Moves.Afterwards);
    if (!saves) return;
    this.pairs(code, all, size);
    this.lower(whole - size);
  }

  private setUp(it: M): void {
    const m = this.m;
    this.makeRoom((m.frame >> 11) + 64);
    this.hasFrame = true;
    if (!m.hasFramePointer) return this.saveOrRestore(it, true);
    [this.base, this.disp] = [SP, -16];
    this.pair(STP_X, 3, X.Frame, X.Link, Moves.First);
    this.plus(X.Frame, SP, 0);
    if (m.alignment > 16) this.put(WIDE | (AND_REG ^ TO_IMM) | bitmask(Ty.I64, i64(-m.alignment))!, SP, X.Frame);
    this.lower(m.frame - 8);
  }

  private tearDown(it: M): void {
    this.hasFrame = false;
    if (!this.m.hasFramePointer) return this.saveOrRestore(it, false);
    this.plus(SP, X.Frame, 0);
    [this.base, this.disp] = [SP, 16];
    this.pair(STP_X | LOADS_IT, 3, X.Frame, X.Link, Moves.Afterwards);
  }

  private alloca(it: M): void {
    this.plus(X.Address, this.reg(it, 1), 15);
    this.put(WIDE | (AND_REG ^ TO_IMM) | bitmask(Ty.I64, -16n)!, X.Address, X.Address);
    this.put(WIDE | SUB_REG | EXTENDS | (Extend.None << 13), X.Address, SP, X.Address);
    this.growStack();
    this.plus(this.reg(it, 0), SP, (this.m.outgoing + 15) & -16);
  }

  private several(it: M): void {
    const [old, p, v, size] = [this.reg(it, 0), this.reg(it, 1), this.reg(it, 2), logOf(it.size) << 30];
    if (it.code === Several.Product) {
      this.put(SMADDL | (X.Zero << 10), old, p, v);
      return this.put(WIDE | SUB_REG | SETS_FLAGS | EXTENDS | (Extend.I32 << 13), X.Zero, old, old);
    }
    const again = this.at;
    this.put(LDAXR | size, old, p);
    if (it.code === Several.Change) this.put(it.x, X.Address, old, v);
    if (it.code === Several.ExchangeIf) {
      this.put((it.size === 8 ? WIDE : 0) | SUB_REG | SETS_FLAGS | EXTENDS | (logOf(it.size) << 13), X.Zero, old, v);
      this.put(B_COND | When.Ne | (3 << 5));
    }
    this.put(STLXR | size, it.code === Several.Change ? X.Address : it.code === Several.Exchange ? v : this.reg(it, 3), p, X.Value);
    this.put(CBZ | IF_NOT_ZERO | (((again - this.at) & 0x7ffff) << 5), X.Value);
  }

  private instruction(it: M): void {
    const all = this.m.bounds;
    const named = (operand: int): u8 => this.reg(it, operand) + (this.m.reg[it.at + operand] < FIRST_VECTOR ? 0 : 32);
    const bound: Bound[] = [];
    for (let at = it.symbol + 2; at < it.symbol + 2 + it.disp * WORDS_OF_BOUND; at += WORDS_OF_BOUND) {
      if (all[at] !== B_NUMBER) bound.push(new Bound(all[at], all[at + 1], named(all[at + 2]), 0, 0, 0n));
      else bound.push(new Bound(B_NUMBER, all[at + 1], 0, 0, 0, wrapI64((i64(all[at + 6]) << 32n) | i64(all[at + 7] >>> 0))));
    }
    const bytes = this.patterns.encode(it.x, bound, new Manner(false, all[it.symbol] < 0 ? 0 : named(all[it.symbol]), X.Address))[0];
    const pairs = [...((it.mask & Around.Link) !== 0 ? [X.Frame as int] : []), ...((it.mask & Around.Halves) !== 0 ? [8, 10, 12, 14] : [])];
    const move = (r: int, loads: int, by: int, how: Moves): void => {
      [this.base, this.disp] = [SP, by];
      this.pair((r === X.Frame ? STP_X : STP_D) | loads, 3, r, r + 1, how);
    };
    this.makeRoom((bytes.length >> 2) + 64);
    for (const r of pairs) move(r, 0, -16, Moves.First);
    for (let k = 0; k + 3 < bytes.length; k += 4) this.put(bytes[k] | (bytes[k + 1] << 8) | (bytes[k + 2] << 16) | (bytes[k + 3] << 24));
    for (const r of pairs.reverse()) move(r, LOADS_IT, 16, Moves.Afterwards);
  }

  /** Returns where it is, which is `to` unless it `mayStay`. */
  private pass(it: M, operand: int, to: int, isShared: boolean, mayStay: boolean): int {
    const [m, v] = [this.m, this.m.value[it.at + operand]];
    if (m.reg[it.at + operand] < R.Memory) {
      if (mayStay) return this.reg(it, operand);
      this.put(WIDE | ORR_REG, to, X.Zero, this.reg(it, operand));
    } else if (isShared) this.number(to, m.remake[v]!.imm);
    else if (m.remake[v] !== null) this.makeAnew(m.remake[v]!, to);
    else {
      this.inFrame(m.placeOfHome[m.home[v]]);
      this.plain(A64_LOADS[this.typeOf(false, m.sizeOf(v))], logOf(m.sizeOf(v)), to);
    }
    return to;
  }

  private push(one: int, other: int): void {
    [this.base, this.disp] = [SP, -16];
    this.pair(STP_X, 3, one, other, Moves.First);
    this.pushed += 16;
  }

  /** From a copy of a stencil it is far. */
  private goTo(returns: boolean, base: Base, symbol: i32, more: i32): void {
    this.fixes.push(this.at, base, symbol, more);
    if (!this.m.isStencil || base === Base.Hole) return this.put(returns ? BL : B_IMM);
    this.put(ADRP, X.Address);
    this.fixes.push(this.at, base, symbol, more);
    this.put(base === Base.Word ? A64_LOADS[Ty.I64] : WIDE | ADD_IMM, X.Address, X.Address);
    this.put(returns ? BLR : BR_REG, 0, X.Address);
  }

  /** What lies above the state is the address to return to. */
  private begin(): void {
    const room = 0 - this.m.room;
    [this.base, this.disp] = [STATE, 0];
    if (this.m.cuts) this.pair(STP_X | LOADS_IT, 3, X.Address, X.Link);
    if (this.m.cuts) this.plus(SP, X.Address, -AHEAD_OF_FRAME);
    if (room <= 0) return;
    this.lower(room + 8);
    [this.base, this.disp] = [SP, room];
    this.plain(A64_STORES[Ty.I64], 3, X.Link);
  }

  private leaveFor(it: M): void {
    const room = Math.abs(this.m.room);
    if (room > 0 && (it.form === Form.Ret || (it.form === Form.Tail && (it.fl & Mf.Closes) !== 0))) {
      [this.base, this.disp] = [SP, room];
      this.plain(A64_LOADS[Ty.I64], 3, X.Link);
      this.plus(SP, SP, room + 8);
    }
    if (it.form === Form.Ret) return this.put(RET_LR);
    if (it.base === Base.Aside) return this.callAside(it);
    if (it.base === Base.None) return this.put(it.form === Form.Call ? BLR : BR_REG, 0, this.reg(it, it.baseAt));
    this.goTo(it.form === Form.Call, it.base, it.symbol, 0);
  }

  private callAside(it: M): void {
    const [m, passed, keepsLink] = [this.m, it.disp & 7, this.link !== 0 && !(this.hasFrame && this.savesLink)];
    if (keepsLink) this.push(X.Zero, X.Link);
    const from = this.at;
    let isShared = it.code === 1;
    for (let n = it.at + it.defs; n < it.at + it.count; n++) isShared &&= m.reg[n] < R.Memory || m.remake[m.value[n]]?.form === Form.Const;
    this.passes = true;
    if (passed > PASSED.length) {
      const fifth = this.pass(it, it.defs + 4, X.Page, isShared, true);
      this.push(fifth, passed > 5 ? this.pass(it, it.defs + 5, X.Page + 1, isShared, true) : X.Zero);
    }
    for (let k = 0; k < Math.min(passed, PASSED.length); k++) this.pass(it, it.defs + k, PASSED[k], isShared, false);
    this.passes = false;
    this.pushed = 0;
    const ahead: u8[] = [];
    for (let k = from; isShared && k < this.at; k++) for (let by = 0; by < 32; by += 8) ahead.push((this.words[k] >>> by) & 255);
    if (isShared) this.at = from;
    this.goTo(true, Base.Aside, it.symbol, notePiece(this.m.pieces, it.disp & 255, it.disp >> 8, ahead, []));
    [this.base, this.disp] = [SP, 16];
    if (keepsLink) this.pair(STP_X | LOADS_IT, 3, X.Zero, X.Link, Moves.Afterwards);
    for (let k = 0; k < it.defs; k++) if ((this.m.how[it.at + k] & How.Dies) === 0) this.put(WIDE | ORR_REG, this.reg(it, k), X.Zero, PASSED[k]);
  }

  /** All but jumps to blocks. */
  encode(it: M): void {
    this.makeRoom(64);
    this.write(it);
    if (it.form === Form.RegRm && it.defs === 0 && (it.fl & Mf.SetsFlags) === 0) this.forget(SP);
    else if (isOpaque(it)) this.forget(NONE);
    else if (it.form === Form.Rm && it.code >= Access.ThenAdds) this.forget(this.reg(it, it.baseAt));
    for (let n = 0; n < it.defs; n++) if (this.m.reg[it.at + n] < FIRST_VECTOR) this.forget(this.reg(it, n));
  }

  private plainly(it: M): void {
    const word = rrr((it.x | (this.reg(it, it.thirdAt) << 10)) >>> 0, this.reg(it, it.regAt), this.reg(it, it.baseAt), this.reg(it, it.indexAt));
    if (it.inImm === 0) this.put(word);
    else if (it.inImm < NARROWS) this.withHole(word, it.inImm, int(it.imm));
    else this.open(word, 0, it.inImm, Piece.Low, int(it.imm));
  }

  private write(it: M): void {
    switch (it.form) {
      case Form.RegRm:
        return this.plainly(it);
      case Form.Rm:
        return this.access(it, this.reg(it, it.regAt, (it.fl & Mf.Partly) !== 0 ? 0 : X.Zero));
      case Form.AddImm:
        return this.plus(this.reg(it, 0), this.reg(it, 1), int(it.imm), it.size === 8 ? WIDE : 0);
      case Form.Copy:
        return this.move(this.m.reg[it.at], this.m.reg[it.at + 1], this.m.sizeOf(this.m.value[it.at]));
      case Form.Bytes:
        return this.several(it);
      case Form.Insn:
        return this.instruction(it);
      case Form.Alloca:
        return this.alloca(it);
      case Form.Enter:
        return this.begin();
      case Form.Call:
      case Form.Tail:
      case Form.Ret:
        return this.leaveFor(it);
      case Form.Reload:
        return this.reload(it);
      case Form.Spill:
        return this.spill(it);
      case Form.Swap:
        return this.swap(it);
      case Form.Transfer:
        return this.transfer(it);
      case Form.SetUp:
        return this.setUp(it);
      case Form.TearDown:
        return this.tearDown(it);
      case Form.Table:
        this.put(0xb8a07800, X.Address, this.reg(it, 0), this.reg(it, 1));
        this.put(WIDE | ADD_REG, X.Address, this.reg(it, 0), X.Address);
        return this.put(BR_REG, 0, X.Address);
      case Form.Trap:
        return this.put(TRAP);
    }
  }
}
