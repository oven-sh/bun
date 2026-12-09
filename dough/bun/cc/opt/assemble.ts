// Prefixes, operands and numbers: what instructions are made of.
import { needsVex } from "./wide.ts";
import { isWord, Mend, NARROWS, SHIFT_OF_MEND } from "./holes.ts";
import { i64, int } from "dough";
import type { Patterns } from "./texts.ts";
import { Base, Code, Form, M, Machine, R } from "./machine.ts";
import { evexOf } from "./upper.ts";

export const NONE = -1;
/** In place of a base register: the distance from the next instruction. */
const NEAR = -2;
const PREFIXES = [0, 0x66, 0xf3, 0xf2];
const fits8 = (v: int): boolean => v >= -128 && v <= 127;

export class Assembler {
  bytes = new Uint8Array(1024);
  at: i32 = 0;
  /** What is filled in later: where, the base, the symbol, the addend. */
  readonly fixes: i32[] = [];
  hasFrame = false;
  hole = 0;
  /** There has to be room for the high bit of a register. */
  isLong = false;
  /** Where the last jump begins. */
  jumpAt: i32 = 0;
  /** What has been pushed for a moment. */
  pushed: i32 = 0;
  // The operand that can lie in memory.
  isRegister = false;
  private isUpper = false;
  base: i32 = 0;
  index: i32 = NONE;
  shift: i32 = 0;
  disp: i32 = 0;
  private from = Base.None;
  private symbol: i32 = 0;

  constructor(
    readonly m: Machine,
    readonly patterns: Patterns,
  ) {}

  makeRoom(size: int): void {
    if (this.at + size <= this.bytes.length) return;
    const more = new Uint8Array((this.at + size) * 2);
    more.set(this.bytes);
    this.bytes = more;
  }

  byte(b: int): void {
    this.bytes[this.at++] = b;
  }

  word(v: int): void {
    this.byte(v & 255);
    this.byte((v >> 8) & 255);
    this.byte((v >> 16) & 255);
    this.byte((v >> 24) & 255);
  }

  number(size: int, v: i64): void {
    if (size === 1) return this.byte(int(v & 255n));
    if (size === 2) {
      this.byte(int(v & 255n));
      return this.byte(int((v >> 8n) & 255n));
    }
    this.word(int(v & 0xffffffffn) | 0);
  }

  /** Four bytes, to which the hole is added if there is one. */
  patched(hole: int, v: i32): void {
    if (hole !== 0) this.fixes.push(this.at, Base.Hole, hole, v);
    this.word(v);
  }

  /** For the number at the end of the instruction that begins there. */
  narrowing(hole: int, from: int): int {
    return hole + (8 + this.at - this.bytes.indexOf(0x81, from)) * NARROWS;
  }

  fill(it: M, r: int): void {
    const isLong = isWord(it.inImm) || it.disp !== 0 || it.inDisp !== 0;
    this.register(r);
    if (it.size === 8) this.integer(0xc7, 8, 0);
    else this.short(0xb8, r, isLong);
    if (isWord(it.inImm)) this.patched((Mend.Word << SHIFT_OF_MEND) | it.inImm, it.disp);
    else this.patched(it.inImm, 0);
    if (isLong) this.patched(it.inDisp, isWord(it.inImm) ? 0 : it.disp);
  }

  register(r: int): void {
    this.isRegister = true;
    this.hole = 0;
    this.isUpper = r >= R.X16;
    this.base = r & 15;
    this.index = NONE;
  }

  memory(base: int, disp: int): void {
    this.isRegister = this.isUpper = false;
    this.hole = 0;
    this.base = base;
    this.index = NONE;
    this.shift = 0;
    this.disp = disp;
  }

  inFrame(place: int): void {
    const m = this.m;
    if (m.movesStack) this.memory(R.Bp, place - m.extent + 8);
    else if (m.alignment > 16) this.memory(R.Sp, place + this.pushed);
    else this.memory(R.Sp, place - m.extent + (this.hasFrame ? m.frame : 0) + this.pushed);
  }

  address(from: Base, symbol: i32, disp: i32, base: int, index: int, shift: int): void {
    const m = this.m;
    if (from === Base.Register) this.memory(base, disp);
    else if (from === Base.Slot) this.inFrame(m.placeOfSlot[symbol] + disp);
    else if (from === Base.Outgoing) this.memory(R.Sp, disp + this.pushed);
    else if (from === Base.Incoming && m.hasFramePointer) this.memory(R.Bp, disp + 16);
    else if (from === Base.Incoming) this.memory(R.Sp, disp + (m.room === 0 ? 8 : 0) + (this.hasFrame ? m.frame : 0) + this.pushed);
    else this.memory(NEAR, disp);
    this.from = from;
    this.symbol = symbol;
    this.index = index;
    this.shift = shift;
  }

  reg(it: M, operand: int): int {
    return operand < 0 ? NONE : this.m.reg[it.at + operand];
  }

  operand(it: M, n: int): void {
    const [r, v] = [this.m.reg[it.at + n], this.m.value[it.at + n]];
    const recipe = this.m.remake[v];
    if (r < R.Memory) this.register(r);
    else if (recipe === null) this.inFrame(this.m.placeOfHome[this.m.home[v]]);
    else if (recipe.form !== Form.Const || !this.inContext(recipe.imm))
      this.address(recipe.base, recipe.symbol, recipe.disp, NONE, NONE, 0);
  }

  rmOf(it: M): void {
    if (it.base === Base.None) this.operand(it, it.baseAt);
    else this.address(it.base, it.symbol, it.disp, this.reg(it, it.baseAt), this.reg(it, it.indexAt), it.shift);
    if (it.base !== Base.None) this.hole = it.inDisp;
  }

  /** `after`: how many bytes of the instruction follow. */
  private modRm(reg: int, after: int, narrows: boolean = true): void {
    const [middle, base] = [(reg & 7) << 3, this.base];
    if (base === R.Sp) this.onStack = this.isRegister || this.onStack !== 0 ? -1 : this.at;
    if (this.isRegister) return this.byte(0xc0 | middle | (base & 7));
    if (base === NEAR) {
      this.byte(middle | 5);
      this.fixes.push(this.at, this.from, this.symbol, this.disp - 4 - after);
      return this.word(0);
    }
    const index = this.index === NONE ? 0x20 : ((this.index & 7) << 3) | (this.shift << 6);
    if (base === NONE) {
      this.byte(middle | 4);
      this.byte(index | 5);
      return this.patched(this.hole, this.disp);
    }
    const mod = this.hole !== 0 ? 0x80 : this.disp === 0 && (base & 7) !== 5 ? 0 : fits8(this.disp) ? 0x40 : 0x80;
    const hasIndex = this.index !== NONE || (base & 7) === 4;
    if (!hasIndex) this.byte(mod | middle | (base & 7));
    else {
      this.byte(mod | middle | 4);
      this.byte(index | (base & 7));
    }
    if (mod === 0x40) this.byte(this.disp & 255);
    else if (mod === 0x80) this.patched(this.hole === 0 || !narrows ? this.hole : this.hole + (hasIndex ? 2 : 1) * NARROWS, this.disp);
  }

  /** rbp and r13 need a distance if they come first, and with three parts a load takes longer. */
  private putInOrder(): void {
    const isFree = !this.isRegister && this.index >= 0 && this.base >= 0 && this.shift === 0 && this.disp === 0 && this.hole === 0;
    if (isFree && (this.base & 7) === 5) [this.base, this.index] = [this.index, this.base];
  }

  private sayIfFar(code: int): void {
    if (!this.m.mayFault || this.isRegister || this.base < 0 || code === 0x8d) return;
    if (this.index !== NONE || (this.base !== R.Bp && this.base !== R.Bx && this.base !== R.R13)) this.byte(0x3e);
  }

  legacy(code: int, size: int, isWide: boolean, reg: int, needsRex: boolean, after: int): void {
    this.putInOrder();
    this.sayIfFar(code);
    if (size === 2) this.byte(0x66);
    if ((code & Code.Pf2) !== 0) this.byte(PREFIXES[(code >> 10) & 3]);
    const rex = (isWide ? 8 : 0) | ((reg & 8) >> 1) | (this.index > 7 ? 2 : 0) | (this.base > 7 ? 1 : 0);
    if (rex !== 0 || needsRex || this.isLong) this.byte(0x40 | rex);
    const map = (code >> 8) & 3;
    if (map !== 0) this.byte(0x0f);
    if (map > 1) this.byte(map === 2 ? 0x38 : 0x3a);
    this.byte(code & 255);
    this.modRm(reg, after);
  }

  vex(code: int, isWide: boolean, isLong: boolean, reg: int, third: int, after: int): void {
    this.putInOrder();
    this.sayIfFar(code);
    const last = ((~third & 15) << 3) | (isLong ? 4 : 0) | ((code >> 10) & 3);
    const [map, far] = [(code >> 8) & 3, (this.index > 7 ? 0 : 0x40) | (this.base > 7 ? 0 : 0x20)];
    if (map === 1 && !isWide && far === 0x60 && !this.isLong) {
      this.byte(0xc5);
      this.byte(((reg & 8) === 0 ? 0x80 : 0) | last);
    } else {
      this.byte(0xc4);
      this.byte(((reg & 8) === 0 ? 0x80 : 0) | far | map);
      this.byte((isWide ? 0x80 : 0) | last);
    }
    this.byte(code & 255);
    this.modRm(reg, after);
  }

  /** A short distance counts in multiples of `unit`. `mask`: the number of the register, and 128 for zeros where it has none. */
  evex(code: int, size: int, reg: int, third: int, after: int, unit: int, mask: int = 0): void {
    this.putInOrder();
    this.byte(0x62);
    this.onStack = -1;
    const far = (this.index > 7 || this.isUpper ? 0 : 0x40) | (this.base > 7 ? 0 : 0x20);
    this.byte(((reg & 8) === 0 ? 0x80 : 0) | far | (reg < R.X16 ? 0x10 : 0) | ((code >> 8) & 3));
    this.byte(((code & Code.Wide) !== 0 ? 0x80 : 0) | ((~third & 15) << 3) | 4 | ((code >> 10) & 3));
    this.byte((size & 96) | (third < R.X16 ? 8 : 0) | mask);
    this.byte(code & 255);
    if (this.isRegister || this.base < 0 || this.hole !== 0 || (this.disp === 0 && (this.base & 7) !== 5))
      return this.modRm(reg, after, false);
    const isShort = unit > 0 && this.disp % unit === 0 && fits8(Math.trunc(this.disp / unit));
    this.byte((isShort ? 0x44 : 0x84) | ((reg & 7) << 3));
    this.byte((this.index === NONE ? 0x20 : ((this.index & 7) << 3) | (this.shift << 6)) | (this.base & 7));
    if (isShort) this.byte(Math.trunc(this.disp / unit) & 255);
    else this.word(this.disp);
  }

  integer(code: int, size: int, reg: int, after: int = 0): void {
    const isByte = size === 1;
    this.legacy(
      isByte ? code - 1 : code,
      size,
      size === 8,
      reg,
      isByte && ((reg >= 4 && reg < 8) || (this.isRegister && this.base >= 4)),
      after,
    );
  }

  isVex = false;
  /** What takes long counts more than what is long. */
  turnsOften = false;
  /** Size is all that counts, and it may push. */
  isShort = false;
  /** Where an address is counted from the stack pointer. Negative if there is more to it. */
  onStack = 0;

  vector(code: int, size: int, reg: int, third: int, after: int = 0, unit: int = size, mask: int = 0): void {
    if (size === 64 || (code & Code.Evex) !== 0) this.evex(code, size, reg, third, after, unit, mask);
    else if (reg >= R.X16 || third >= R.X16 || this.isUpper)
      this.evex(evexOf(code, reg), size, reg, third, after, (code & 0x3fe) === 0x110 ? size : 0);
    else if (this.m.hasWide && !this.isVex && (size === 32 || needsVex(code)))
      throw new Error(`a wide instruction has got away: ${code.toString(16)}, ${size} bytes`);
    else if (this.isVex || size === 32) this.vex(code, (code & Code.Wide) !== 0, size === 32, reg, third, after);
    else this.legacy(code, 4, (code & Code.Wide) !== 0, reg, false, after);
  }

  withNumber(digit: int, size: int, imm: i64): void {
    if (size === 1) this.legacy(0x80, 1, false, digit, this.isRegister && this.base >= 4, 1);
    else this.integer(imm >= -128n && imm <= 127n ? 0x83 : 0x81, size, digit, imm >= -128n && imm <= 127n ? 1 : Math.min(size, 4));
    this.number(imm >= -128n && imm <= 127n ? 1 : size, imm);
  }

  short(opcode: int, r: int, isWide: boolean): void {
    if (r > 7 || isWide || this.isLong) this.byte(0x40 | (isWide ? 8 : 0) | (r >> 3));
    this.byte(opcode | (r & 7));
  }

  inContext(imm: i64): boolean {
    const at = this.m.always.indexOf(imm, 1);
    if (at > 0) this.memory(R.R13, int(this.m.always[0]) + at * 8 - 8);
    return at > 0;
  }
}
