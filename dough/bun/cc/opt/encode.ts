// The bytes of instructions.
import { Mend, SHIFT_OF_MEND } from "./holes.ts";
import { notePiece } from "./aside.ts";
import { i64, int } from "dough";
import { B_MEMORY, B_NEAR, B_NUMBER, B_REGISTER, Bound, Manner } from "../all.ts";
import { Refused } from "./variables.ts";
import { codeOfLoad } from "./address.ts";
import { Holds } from "./conditions.ts";
import { PAGE } from "./frame.ts";
import { fits32, Ty } from "./ir.ts";
import { Base, bit, Code, Form, M, Mf, R, REPEATS, WORDS_OF_BOUND } from "./machine.ts";
import { Assembler, NONE } from "./assemble.ts";

const WORTH_SHARING = 3;

export class Encoder extends Assembler {
  private move(to: int, from: int, size: int): void {
    this.register(from);
    if (to < R.X0) this.integer(0x8b, size, to);
    else this.vector(Code.X0f | 0x28, Math.max(size, 16), to, 0);
  }

  private moveStack(by: int): void {
    if (by === 0) return;
    this.register(R.Sp);
    if (by === 128) this.withNumber(5, 8, -128n);
    else if (by === -128) this.withNumber(0, 8, -128n);
    else this.withNumber(by > 0 ? 0 : 5, 8, i64(Math.abs(by)));
  }

  private touchStack(): void {
    this.memory(R.Sp, 0);
    this.integer(0xc7, 8, 0, 4);
    this.word(0);
  }

  private constant(r: int, imm: i64, keepsFlags: boolean): void {
    if (this.inContext(imm)) return this.integer(0x8b, 8, r);
    this.register(r);
    if (imm === 0n && !keepsFlags) return this.integer(0x33, 4, r);
    if (this.isShort && imm >= -128n && imm <= 127n) {
      this.byte(0x6a);
      this.number(1, imm);
      return this.short(0x58, r, false);
    }
    if (imm < 0n && imm >= -0x80000000n) this.integer(0xc7, 8, 0);
    else this.short(0xb8, r, imm < 0n || imm > 0xffffffffn);
    this.number(4, imm);
    if (imm < -0x80000000n || imm > 0xffffffffn) this.number(4, imm >> 32n);
  }

  private codeOfHome(size: int): int {
    return codeOfLoad(size === 4 ? Ty.F32 : size === 8 ? Ty.F64 : Ty.V128);
  }

  private makeAnew(recipe: M, r: int, keepsFlags: boolean): void {
    if (recipe.form === Form.Const) return this.constant(r, recipe.imm, keepsFlags);
    if (recipe.form === Form.Hole) return this.fill(recipe, r);
    this.register(r);
    if (recipe.form === Form.Zero && r >= R.X16) return this.vector(Code.X0f | Code.P66 | 0xef, 16, r, r);
    if (recipe.form === Form.Zero)
      return recipe.size > 16 ? this.vex(Code.X0f | 0x57, false, false, r, r, 0) : this.vector(Code.X0f | 0x57, 16, r, r);
    if (recipe.form === Form.Ones && recipe.size < 64 && r < R.X16) return this.vector(Code.X0f | Code.P66 | 0x76, recipe.size, r, r);
    if (recipe.form === Form.Ones) {
      this.evex(Code.X0f3a | Code.P66 | 0x25, recipe.size, r, r, 1, 0);
      return this.byte(255);
    }
    this.address(recipe.base, recipe.symbol, recipe.disp, NONE, NONE, 0);
    if (recipe.form === Form.Lea) this.integer(0x8d, 8, r);
    else if (r < R.X0) this.integer(recipe.code, recipe.size, r);
    else this.vector(recipe.code, recipe.size, r, 0);
  }

  private reload(it: M, keepsFlags: boolean): void {
    const [r, v] = [this.reg(it, 0), this.m.value[it.at]];
    if (it.x < 0) return this.makeAnew(this.m.remake[v]!, r, keepsFlags);
    this.inFrame(this.m.placeOfHome[it.x]);
    if (r < R.X0) this.integer(0x8b, this.m.sizeOf(v), r);
    else this.vector(this.codeOfHome(this.m.sizeOf(v)), this.m.sizeOf(v), r, 0);
  }

  private spill(it: M): void {
    const [r, size] = [this.reg(it, 0), Math.min(this.m.sizeOf(this.m.value[it.at]), this.m.sizeOfHome[it.x])];
    this.inFrame(this.m.placeOfHome[it.x]);
    // What has 32 bits may also stand for the same number with 64.
    if (r < R.X0) this.integer(0x89, Math.min(this.m.sizeOfHome[it.x], 8), r);
    else this.vector(this.codeOfHome(size) + 1, size, r, 0);
  }

  private transfer(it: M): void {
    const [m, v] = [this.m, this.m.value[it.at]];
    const [to, recipe] = [m.placeOfHome[it.x], it.symbol < 0 ? m.remake[v] : null];
    const room = Math.min(m.sizeOfHome[it.x], 8);
    const isBits = recipe !== null && (recipe.form === Form.Zero || recipe.form === Form.Ones);
    if (it.clobbers !== 0) {
      const through = 31 - Math.clz32(it.clobbers);
      this.inFrame(m.placeOfHome[it.symbol]);
      this.vector(this.codeOfHome(m.sizeOf(v)), m.sizeOf(v), through, 0);
      this.inFrame(to);
      return this.vector(this.codeOfHome(room) + 1, room, through, 0);
    }
    if (!m.isVector(v)) {
      if (recipe !== null && recipe.form === Form.Const && (it.size === 4 || fits32(recipe.imm))) {
        this.inFrame(to);
        this.integer(0xc7, it.size, 0);
        return this.number(4, recipe.imm);
      }
      this.byte(0x50);
      this.pushed = 8;
      if (recipe !== null) this.makeAnew(recipe, R.Ax, true);
      else {
        this.inFrame(m.placeOfHome[it.symbol]);
        this.integer(0x8b, m.sizeOf(v), R.Ax);
      }
      this.inFrame(to);
      this.integer(0x89, room, R.Ax);
      this.pushed = 0;
      return this.byte(0x58);
    }
    for (let k = 0; k < Math.min(m.sizeOf(v), m.sizeOfHome[it.x]); k += 8) {
      if (isBits) {
        this.byte(0x6a);
        this.byte(recipe!.form === Form.Zero ? 0 : 255);
      } else {
        if (recipe === null) this.inFrame(m.placeOfHome[it.symbol] + k);
        else this.address(recipe.base, recipe.symbol, recipe.disp + k, NONE, NONE, 0);
        this.integer(0xff, 4, 6);
      }
      this.inFrame(to + k);
      this.integer(0x8f, 4, 0);
    }
  }

  private swap(it: M): void {
    const [a, b, size] = [
      this.reg(it, 0),
      this.reg(it, 1),
      Math.max(this.m.sizeOf(this.m.value[it.at]), this.m.sizeOf(this.m.value[it.at + 1]), 16),
    ];
    this.register(b);
    if (a < R.X0) return this.integer(0x87, 8, a);
    const code = Code.X0f | Code.P66 | 0xef;
    this.vector(code, size, a, a);
    this.register(a);
    this.vector(code, size, b, b);
    this.register(b);
    this.vector(code, size, a, a);
  }

  private setUp(it: M): void {
    const m = this.m;
    this.makeRoom((m.frame >> 8) + 64);
    if (m.hasFramePointer) {
      this.byte(0x55);
      this.move(R.Bp, R.Sp, 8);
      if (m.alignment > 16) this.withNumber(4, 8, i64(-m.alignment));
    }
    for (let k = 0; k < it.count; k++) this.short(0x50, this.reg(it, k), false);
    let left = m.frame - it.count * 8 - (m.hasFramePointer ? 8 : 0);
    for (; left >= PAGE; left -= PAGE) {
      this.moveStack(-PAGE);
      this.touchStack();
    }
    if (left === 8) this.byte(0x50 | Math.max(it.symbol - 1, 0));
    else this.moveStack(-left);
    this.hasFrame = true;
  }

  private tearDown(it: M): void {
    this.hasFrame = false;
    if (this.m.hasFramePointer) return this.byte(0xc9);
    if (it.symbol > 0) return this.byte(0x58 | (it.symbol - 1));
    this.moveStack(this.m.frame - it.count * 8);
    for (let k = it.count - 1; k >= 0; k--) this.short(0x58, this.reg(it, k), false);
  }

  private alloca(r: int): void {
    this.register(r);
    this.withNumber(0, 8, 15n);
    this.withNumber(4, 8, -16n);
    const loop = this.at;
    this.withNumber(7, 8, i64(PAGE));
    this.byte(0x72);
    const exit = this.at++;
    this.moveStack(-PAGE);
    this.touchStack();
    this.register(r);
    this.withNumber(5, 8, i64(PAGE));
    this.byte(0xeb);
    this.byte((loop - this.at - 1) & 255);
    this.bytes[exit] = this.at - exit - 1;
    this.integer(0x2b, 8, R.Sp);
    this.touchStack();
    this.memory(R.Sp, (this.m.outgoing + 15) & -16);
    this.integer(0x8d, 8, r);
  }

  private regRm(it: M): void {
    const reg = it.form === Form.ToMask ? it.x : this.reg(it, it.regAt);
    this.rmOf(it);
    if ((it.code & Code.Sse) === 0) {
      if ((it.fl & Mf.ClearsFirst) !== 0 && this.base !== reg && this.index !== reg) {
        this.register(reg);
        this.integer(0x33, 4, reg);
        this.rmOf(it);
      }
      if ((it.fl & Mf.Locks) !== 0 && it.code !== 0x87) this.byte(0xf0);
      if ((it.fl & Mf.FromByte) !== 0) return this.legacy(it.code, it.size, it.size === 8, reg, this.isRegister && this.base >= 4, 0);
      if ((it.fl & Mf.Imm8) !== 0) {
        this.integer(it.code, it.size, reg, 1);
        return this.lastByte(it);
      }
      if (it.code !== 0x69) return this.integer((it.fl & Mf.Swapped) !== 0 ? 0x39 : it.code, it.size, reg);
      const isSmall = it.imm >= -128n && it.imm <= 127n && it.inImm === 0;
      this.integer(isSmall ? 0x6b : 0x69, it.size, reg, isSmall ? 1 : 4);
      return it.inImm !== 0 ? this.patched(it.inImm, 0) : this.number(isSmall ? 1 : 4, it.imm);
    }
    let third = Math.max(this.reg(it, it.thirdAt), 0);
    if ((it.fl & Mf.ClearsFirst) !== 0) {
      const isFromVector = this.isRegister && (it.code & 255) !== 0x2a;
      if (this.isVex && (isFromVector || it.x !== 0)) third = isFromVector ? this.base : it.x;
      else if (!isFromVector || this.base !== (reg & 15)) {
        this.register(reg);
        this.vector(Code.X0f | 0x57, 16, reg, reg);
        this.rmOf(it);
      }
    }
    const unit = (it.mask & REPEATS) !== 0 ? ((it.code & Code.Wide) !== 0 ? 8 : 4) : (it.fl & Mf.Partly) !== 0 ? 0 : it.size;
    this.vector(it.code, it.size, reg, third, (it.fl & Mf.Imm8) !== 0 ? 1 : 0, unit, it.mask);
    if ((it.fl & Mf.NamesLast) !== 0) this.byte((this.reg(it, it.count - 1) & 15) << 4);
    else if ((it.fl & Mf.Imm8) !== 0) this.lastByte(it);
  }

  private lastByte(it: M): void {
    if (it.inImm !== 0) this.fixes.push(this.at, Base.Hole, (Mend.Byte << SHIFT_OF_MEND) | it.inImm, 0);
    this.number(1, it.imm);
  }

  private masks(it: M): void {
    if (it.baseAt < 0) this.register(it.x >> 6);
    else this.rmOf(it);
    this.vector(it.code, it.size, it.regAt < 0 ? it.x & 7 : this.reg(it, it.regAt), (it.x >> 3) & 7);
  }

  private rmImm(it: M, keepsFlags: boolean): void {
    this.rmOf(it);
    if (it.code === 0xc7 && (it.fl & Mf.MayRead) !== 0 && this.isShort && !keepsFlags) return this.withNumber(4, it.size, 0n);
    if ((it.fl & Mf.Locks) !== 0) this.byte(0xf0);
    if ((it.code & Code.Sse) !== 0) {
      this.vector(it.code, it.size, it.x, it.thirdAt < 0 ? this.base : this.reg(it, it.thirdAt));
      return this.lastByte(it);
    }
    if (it.inImm !== 0 && (it.fl & Mf.Imm8) !== 0) {
      this.integer(it.code, it.size, it.x, 1);
      return this.lastByte(it);
    }
    if (it.inImm !== 0) {
      const [from, fixes] = [this.at, this.fixes.length];
      this.integer(it.code, it.size, it.x, 4);
      return this.patched(it.code === 0x81 && fixes === this.fixes.length ? this.narrowing(it.inImm, from) : it.inImm, int(it.imm));
    }
    if (it.code === 0x81) return this.withNumber(it.x, it.size, it.imm);
    if (it.code === 0xc1 && it.imm === 1n) return this.integer(0xd1, it.size, it.x);
    const size = (it.fl & Mf.Imm8) !== 0 ? 1 : Math.min(it.size, 4);
    if (it.size === 1) this.legacy(it.code - 1, 1, false, it.x, this.isRegister && this.base >= 4, 1);
    else this.integer(it.code, it.size, it.x, size);
    this.number(size, it.imm);
  }

  private add(it: M): void {
    const [to, a, b] = [this.reg(it, 0), this.reg(it, 1), it.form === Form.Add ? this.reg(it, 2) : NONE];
    const needsDistance = (a & 7) === 5;
    if (to !== a && to !== b && b !== R.Memory && !(needsDistance && b !== NONE && (b & 7) === 5)) {
      const doubles = it.imm === 1n && !needsDistance;
      if (it.form === Form.ShlImm) this.address(Base.Register, 0, 0, doubles ? a : NONE, a, doubles ? 0 : int(it.imm & 3n));
      else if (needsDistance && b !== NONE) this.address(Base.Register, 0, 0, b, a, 0);
      else this.address(Base.Register, 0, int(it.imm), a, b, 0);
      this.hole = it.inImm;
      return this.integer(0x8d, it.size, to);
    }
    if (to !== a && to !== b) this.move(to, a, it.size);
    this.register(to);
    if (it.inImm !== 0) {
      const from = this.at;
      this.integer(0x81, it.size, 0);
      return this.patched(this.narrowing(it.inImm, from), int(it.imm));
    }
    if (it.form === Form.AddImm) return it.imm === 128n ? this.withNumber(5, it.size, -128n) : this.withNumber(0, it.size, it.imm);
    if (it.form === Form.ShlImm && it.imm > 1n) {
      this.integer(0xc1, it.size, 4);
      return this.number(1, it.imm);
    }
    if (it.form === Form.Add) this.operand(it, to === b ? 1 : 2);
    this.integer(0x03, it.size, to);
  }

  private setCc(it: M): void {
    const set = (cc: int, r: int): void => {
      this.register(r);
      this.legacy(Code.X0f | 0x90 | cc, 1, false, 0, r >= 4, 0);
    };
    const [r, flips] = [this.reg(it, 0), it.x >= Holds.Unless ? 1 : 0];
    set((it.x & 15) ^ flips, r);
    if ((it.x & Holds.OrParity) !== 0) {
      set(10 ^ flips, this.reg(it, 1));
      this.integer(flips === 1 ? 0x23 : 0x0b, 1, r);
    }
    this.register(r);
    if ((it.fl & Mf.ClearsFirst) === 0) this.legacy(Code.X0f | 0xb6, 4, false, r, r >= 4, 0);
  }

  /** Its last operand is a number, which is all that its last byte has, and nothing else. */
  private leaveOpen(it: M, bound: Bound[], manner: Manner): void {
    const last = bound.length - 1,
      own = bound[last];
    const [one, other] = [i64(0), i64(255)].map(n => {
      bound[last] = new Bound(own.kind, own.ty, 0, 0, 0, n);
      return this.patterns.encode(it.x, bound, manner)[0].slice();
    });
    bound[last] = own;
    const differ = (b: int, k: int): boolean => b !== (k === one.length - 1 ? one[k] ^ 255 : one[k]);
    if (own.kind !== B_NUMBER || one.length !== other.length || one[one.length - 1] !== 0 || other.some(differ))
      throw new Refused("no number at the end");
    this.fixes.push(this.at + one.length - 1, Base.Hole, (Mend.Byte << SHIFT_OF_MEND) | it.inImm, 0);
  }

  private instruction(it: M): void {
    const all = this.m.bounds;
    const bound: Bound[] = [];
    let [near, distance] = [0, 0];
    for (let at = it.symbol + 2; at < it.symbol + 2 + it.disp * WORDS_OF_BOUND; at += WORDS_OF_BOUND) {
      const [kind, ty] = [all[at], all[at + 1]];
      if (kind === B_REGISTER && all[at + 2] >= 0) this.operand(it, all[at + 2]);
      else if (kind === B_MEMORY)
        this.address(all[at + 5], all[at + 6], all[at + 7], this.reg(it, all[at + 2]), this.reg(it, all[at + 3]), all[at + 4]);
      else {
        if (kind === B_NEAR) [near, distance] = [all[at + 6], all[at + 7]];
        bound.push(new Bound(kind, ty, 0, 0, 0, kind === B_NEAR ? 0n : i64(all[at + 7])));
        continue;
      }
      if (this.isRegister) bound.push(new Bound(B_REGISTER, ty, this.reg(it, all[at + 2]), 0, 0, 0n));
      else
        bound.push(new Bound(B_MEMORY, ty, this.base, Math.max(this.index, 0), this.index === NONE ? 0 : this.shift + 1, i64(this.disp)));
    }
    const manner = new Manner(this.isVex, Math.max(this.reg(it, all[it.symbol]), 0), Math.max(this.reg(it, all[it.symbol + 1]), 0));
    const [whole, far] = this.patterns.encode(it.x, bound, manner);
    const skipped = (it.fl & Mf.HasMask) === 0 ? 0 : whole[0] === 0xc5 ? 4 : 5;
    const [bytes, distanceAt] = [whole.subarray(skipped), far === 0 ? 0 : far - skipped];
    this.makeRoom(bytes.length + 64);
    if (it.inImm !== 0) this.leaveOpen(it, bound, manner);
    this.bytes.set(bytes, this.at);
    if (it.mask > 1) this.bytes[this.at + 3] += it.mask - 1;
    if (distanceAt !== 0)
      this.fixes.push(this.at + distanceAt, Base.Symbol, near, distance + bytes[distanceAt] - (bytes.length - distanceAt));
    this.at += bytes.length;
  }

  /** What does not depend on where it is done is left to the piece. */
  private callAside(it: M): void {
    const from = this.at;
    const recipeOf = (n: int): M | null => (this.reg(it, n) < R.Memory ? null : this.m.remake[this.m.value[it.at + n]]);
    const pushed = it.count - it.x;
    let isShared = true;
    for (let n = it.defs; n < pushed; n++) isShared &&= this.reg(it, n) < R.Memory || recipeOf(n)?.form === Form.Const;
    for (let n = it.defs; n < pushed; n++, this.pushed += 8) {
      const recipe = recipeOf(n);
      if (this.reg(it, n) < R.Memory) this.short(0x50, this.reg(it, n), false);
      else if (recipe?.form === Form.Const && (isShared || recipe.base !== Base.Pool)) {
        const isSmall = recipe.imm >= -128n && recipe.imm <= 127n;
        // What is stored in halves cannot be loaded before all earlier stores are done.
        const isLong = recipe.size !== 4 && !fits32(recipe.imm);
        for (const b of isLong ? [0x50, 0x50, 0x48, 0xb8] : [isSmall ? 0x6a : 0x68]) this.byte(b);
        this.number(isSmall ? 1 : 4, recipe.imm);
        if (!isLong) continue;
        this.number(4, recipe.imm >> 32n);
        for (const b of [0x48, 0x89, 0x44, 0x24, 8, 0x58]) this.byte(b);
      } else {
        this.operand(it, n);
        this.integer(0xff, 4, 6);
      }
    }
    for (let n = pushed - it.defs; n < it.defs; n++) this.byte(0x50);
    this.pushed = 0;
    const call = this.at;
    this.at += 5;
    for (let n = it.defs - 1; n >= 0; n--) this.short(0x58, this.reg(it, n), false);
    isShared &&= this.at - from >= 5 + WORTH_SHARING;
    const part = (first: int, until: int): u8[] => (isShared ? [...this.bytes.subarray(first, until)] : []);
    const [piece, end] = [notePiece(this.m.pieces, it.disp, int(it.imm), part(from, call), part(call + 5, this.at)), this.at];
    this.at = this.jumpAt = isShared ? from : call;
    this.toPiece(0xe8, it, piece);
    if (!isShared) this.at = end;
  }

  private toPiece(opcode: u8, it: M, piece: i32): void {
    this.byte(opcode);
    this.fixes.push(this.at, it.base, it.symbol, piece);
    this.word(0);
  }

  private transferControl(it: M): void {
    this.isLong = false;
    if ((it.fl & Mf.ClearsUpper) !== 0) for (const b of [0xc5, 0xf8, 0x77]) this.byte(b);
    if (it.base === Base.Aside) return this.callAside(it);
    if (it.form === Form.Ret || (it.fl & Mf.Closes) !== 0) this.moveStack(Math.abs(this.m.room));
    this.jumpAt = this.at;
    if (it.form === Form.Ret) return this.byte(0xc3);
    if (it.x === 0 && (it.base === Base.Symbol || it.base === Base.Hole)) {
      this.byte(it.form === Form.Call ? 0xe8 : 0xe9);
      this.fixes.push(this.at, it.base, it.symbol, -4);
      return this.word(0);
    }
    this.rmOf(it);
    this.integer(0xff, 4, it.form === Form.Call ? 2 : 4);
  }

  /** All but jumps to blocks. */
  encode(it: M, keepsFlags: boolean): void {
    this.makeRoom(256);
    this.isLong = false;
    this.isVex = this.m.hasVex || (it.fl & Mf.Vex) !== 0;
    for (let n = it.at; this.m.named !== 0 && n < it.at + it.count; n++) this.isLong ||= (this.m.named & bit(this.m.reg[n])) !== 0;
    switch (it.form) {
      case Form.RegRm:
      case Form.ToMask:
        return this.regRm(it);
      case Form.Masks:
        return this.masks(it);
      case Form.RmImm:
        return this.rmImm(it, keepsFlags);
      case Form.Rm:
        this.rmOf(it);
        return this.integer(it.code, it.size, it.x);
      case Form.Vex:
        this.rmOf(it);
        this.vex(it.code, it.size === 8, false, this.reg(it, 0), Math.max(this.reg(it, it.thirdAt), 0), (it.fl & Mf.Imm8) !== 0 ? 1 : 0);
        return (it.fl & Mf.Imm8) !== 0 ? this.lastByte(it) : undefined;
      case Form.Add:
      case Form.AddImm:
      case Form.ShlImm:
        return this.add(it);
      case Form.Lea: {
        const isSlow = this.turnsOften && !keepsFlags && it.base === Base.Register && it.baseAt >= 0 && it.indexAt >= 0 && it.inDisp === 0;
        this.rmOf(it);
        const more = isSlow ? this.disp : 0;
        this.disp -= more;
        this.integer(0x8d, it.size, this.reg(it, 0));
        if (more === 0) return;
        this.register(this.reg(it, 0));
        return this.withNumber(0, it.size, i64(more));
      }
      case Form.Copy:
        return this.move(this.reg(it, 0), this.reg(it, 1), this.m.sizeOf(this.m.value[it.at]));
      case Form.Const:
        return this.constant(this.reg(it, 0), it.imm, keepsFlags);
      case Form.Bswap:
        this.short(0, this.reg(it, 0), it.size === 8);
        this.bytes[this.at - 1] = 0x0f;
        return this.byte(0xc8 | (this.reg(it, 0) & 7));
      case Form.SetCc:
        return this.setCc(it);
      case Form.Cmov:
        this.rmOf(it);
        this.integer(Code.X0f | 0x40 | (it.x & 15), it.size, this.reg(it, 0));
        return it.x >= Holds.OrParity ? this.integer(Code.X0f | 0x4a, it.size, this.reg(it, 0)) : undefined;
      case Form.Div:
        this.register(R.Dx);
        if (it.x === 6) this.integer(0x33, 4, R.Dx);
        else this.short(0x98, 1, it.size === 8);
        this.rmOf(it);
        return this.integer(0xf7, it.size, it.x);
      case Form.Bytes:
        for (let k = 0; k < it.size; k++) this.number(1, it.imm >> i64(k * 8));
        return;
      case Form.Insn:
        return this.instruction(it);
      case Form.Alloca:
        return this.alloca(this.reg(it, 0));
      case Form.Enter:
        this.isLong = false;
        this.memory(R.R12, 0);
        return this.m.cuts ? this.integer(0x8b, 8, R.Sp) : this.moveStack(Math.min(this.m.room, 0));
      case Form.End:
        return it.base === Base.Aside ? this.toPiece(0xe9, it, it.disp) : undefined;
      case Form.Call:
      case Form.Ret:
      case Form.Tail:
        return this.transferControl(it);
      case Form.Reload:
        return this.reload(it, keepsFlags);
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
      case Form.Table: {
        const to = this.reg(it, 0);
        this.jumpAt = this.at;
        if (it.count === 2) {
          this.address(Base.Register, 0, 0, to, this.reg(it, 1), 3);
          return this.integer(0xff, 4, 4);
        }
        if (it.count > 1) {
          const table = this.reg(it, 1);
          this.address(Base.Register, 0, 0, table, this.reg(it, 2), 2);
          this.integer(0x63, 8, to);
          this.register(table);
          this.integer(0x03, 8, to);
        }
        this.register(to);
        this.jumpAt = this.at;
        return this.integer(0xff, 4, 4);
      }
      case Form.Trap:
        this.jumpAt = this.at + 2;
        this.byte(0x0f);
        return this.byte(0x0b);
    }
  }
}
