// Instructions that compute with integers, and those that change memory.
import { ctz64, i64, int, wrapI64 } from "dough";
import { codeOfAccess, codeOfLoad, fitsNumber, isSum, lowWord } from "./address.ts";
import { Refused } from "./variables.ts";
import { isPowerOfTwo } from "./fold.ts";
import { BY_REGISTER, Cc, fits32, Fl, FROM_BELOW, Ins, Op, ROUNDS, sizeOf, Ty } from "./ir.ts";
import { highestOf, unsigned } from "./known.ts";
import { Base, Code, Form, How, M, Mf, R } from "./machine.ts";
import { carryIn, uses } from "./carries.ts";
import { fitsWith, isNumber as isHoleForNumber } from "./holes.ts";
import { scalar, Vectors } from "./vectors.ts";
import { Feature } from "./world.ts";

const digitOf = (op: Op): int => (op === Op.Add ? 0 : op === Op.Or ? 1 : op === Op.And ? 4 : op === Op.Sub ? 5 : 6);
const digitOfShift = (op: Op): int => (op === Op.Shl ? 4 : op === Op.Shr ? 5 : op === Op.Sar ? 7 : op === Op.Rol ? 0 : 1);
export const ARITHMETIC = Mf.SetsFlags | Mf.Tests;

/** The one bit that `user` sets, clears or flips by it */
function bitIn(mask: Ins, user: Ins): Ins | null {
  const bit = user.op === Op.And && mask.op === Op.Not ? mask.a : mask;
  if (user.op === Op.Sub || (user.op === Op.And && bit === mask) || mask.uses > 1 || bit.uses > 1 || bit.block !== user.block) return null;
  if (bit.op !== Op.Shl || !bit.a.is(1n)) return null;
  const all = i64(sizeOf(bit.ty) * 8 - 1);
  return bit.b.op === Op.And && bit.b.b.isConst && (bit.b.b.imm & all) === all ? bit.b.a : bit.b;
}

/** `n`, if it is (1 << n) - 1 and made for `user` */
function onesIn(mask: Ins, user: Ins): Ins | null {
  const inside = (v: Ins): Ins => (v.op === Op.Sext || v.op === Op.Zext ? v.a : v);
  const less = inside(mask);
  if (less.op !== Op.Add || !less.b.is(-1n) || (mask.uses > 1 && mask.block !== user.block)) return null;
  const bit = inside(less.a);
  if (bit.op !== Op.Shl || !bit.a.is(1n) || (bit.b.known?.highU ?? 64n) >= (bit.ty === Ty.I64 ? 64n : 31n)) return null;
  const count = bit.b.op === Op.Trunc ? bit.b.a : bit.b;
  return count.op === Op.And && count.b.is(255n) ? count.a : bit.b;
}

/** `x` if it is `~x & number` */
function clearing(i: Ins): Ins | null {
  const [a, b] = [i.a, i.b];
  if (!b.isConst || a.uses > 1) return null;
  if (i.op === Op.Xor) return a.op === Op.And && a.b.is(b.imm) ? a.a : null;
  if (i.op !== Op.And) return null;
  return a.op === Op.Not || (a.op === Op.Xor && a.b.isConst && (a.b.imm & b.imm) === b.imm) ? a.a : null;
}

export class Arithmetic extends Vectors {
  inPlace(form: Form, code: u16, digit: int, size: int, result: i32, a: i32, fl: u16): M {
    const it = this.withNumber(code, digit, size, result, a, 0n, fl);
    it.form = form;
    return it;
  }

  private lea(result: i32, size: int): void {
    this.emit(this.address(this.m.def(new M(Form.Lea, 0, size), result)));
  }

  private scaled(result: i32, size: int, a: Ins, shift: int): void {
    this.match(a, 0n, false);
    this.kind = Base.Register;
    this.base = this.index = a;
    this.disp = 0n;
    this.shift = shift;
    this.lea(result, size);
  }

  private setCarry(c: Ins, user: Ins): void {
    const test = c.op === Op.Overflows || c.x === Cc.B ? c : this.fn.compare(Cc.B, c.b, c.a);
    if (this.flags(test, user) !== 2) throw new Refused("carry");
    this.out[this.out.length - 1].fl &= ~Mf.Commutes;
  }

  withCarry(i: Ins, rest: Ins, c: Ins): void {
    this.setCarry(c, i);
    this.addCarry(i, rest);
  }

  /** What has been made together with something that comes later */
  readonly putOff = new Set<Ins>();

  /** One comparison does for a choice and for a sum that counts it. `i` is the later of the two. */
  choosesAndAdds(i: Ins): boolean {
    const counted = (v: Ins): Ins => (v.op === Op.Zext && v.uses === 1 ? v.a : v);
    const c = i.op === Op.Select ? i.a : counted(i.b).op === Op.Cmp ? counted(i.b) : counted(i.a);
    if (c.op !== Op.Cmp || c.uses !== 2 || !c.a.isInt || !i.isInt || c.a.floats || c.b.floats) return false;
    const isPlain = (c.x === Cc.Lt || c.x === Cc.Gt) && highestOf(c.a) <= 0x7fffffffn && highestOf(c.b) <= 0x7fffffffn;
    const how = isPlain ? c.x + 4 : c.x;
    if (how !== Cc.B && how !== Cc.A) return false;
    const isOther = (k: Ins): boolean =>
      i.op === Op.Select ? isSum(k) && (counted(k.a) === c || counted(k.b) === c) : k.op === Op.Select && k.a === c && k.isInt;
    let other = i.prev;
    for (let left = 20; other !== null && !isOther(other); other = other.prev) if (--left === 0) return false;
    if (other === null || other.mark !== i.mark || this.isNeeded[other.id] !== 1) return false;
    // What has only been taken into something later is not made.
    const late = [other];
    for (let k = other.next; k !== null && k !== i.next; k = k.next) {
      const user = k;
      if (!late.some(it => uses(user, it))) continue;
      if ((k.op !== Op.Shl && k.op !== Op.Trunc) || this.isNeeded[k.id] === 1) return false;
      late.push(k);
    }
    const [choice, sum] = i.op === Op.Select ? [i, other] : [other, i];
    this.choose(choice, this.integers(c, i, how, i), i);
    this.addCarry(sum, counted(sum.a) === c ? sum.b : sum.a);
    this.putOff.add(other);
    return true;
  }

  private addCarry(i: Ins, rest: Ins): void {
    const op = i.op === Op.Sub ? Op.Sub : Op.Add;
    const [size, digit, fl] = [sizeOf(i.ty), op === Op.Add ? 2 : 3, Mf.SetsFlags | Mf.ReadsFlags];
    if (op === Op.Add && rest.op === Op.Shl && rest.b.is(1n) && rest.uses === 1 && rest.a.op !== Op.Load)
      this.binary(digit * 8 + 3, size, this.result(i), rest.a, rest.a, i, fl);
    else if (rest.op !== op || rest.uses > 1 || rest.block !== i.block || rest.next === null)
      this.withNumber(0x81, digit, size, this.result(i), this.value(rest), 0n, fl);
    else if (fitsNumber(rest.b)) this.withNumber(0x81, digit, size, this.result(i), this.value(rest.a), rest.b.imm, fl);
    else this.binary(digit * 8 + 3, size, this.result(i), rest.a, rest.b, i, op === Op.Add ? fl | Mf.Commutes : fl);
  }

  /** Adds or takes away whether something is zero, or is not, which the carry tells after a comparison with one. */
  withZero(i: Ins, rest: Ins, v: Ins): boolean {
    const c = v.op === Op.Zext && v.uses === 1 ? v.a : v;
    if (c.op !== Op.Cmp || c.uses !== 1 || c.x > Cc.Ne || !c.a.isInt || !c.b.is(0n) || rest.floats) return false;
    this.setCarry(this.fn.compare(Cc.B, c.a, this.fn.const(c.a.ty, 1n)), i);
    const digit = (i.op === Op.Add) === (c.x === Cc.Eq) ? 2 : 3;
    this.withNumber(0x81, digit, sizeOf(i.ty), this.result(i), this.value(rest), c.x === Cc.Eq ? 0n : -1n, Mf.SetsFlags | Mf.ReadsFlags);
    return true;
  }

  /** The end of one word and the beginning of another. */
  joinsWords(i: Ins): boolean {
    const [low, high] = i.a.op === Op.Shr ? [i.a, i.b] : [i.b, i.a];
    if (i.ty !== Ty.I64 || low.op !== Op.Shr || high.op !== Op.Shl || low.uses > 1 || high.uses > 1 || !low.b.isConst || !high.b.isConst)
      return false;
    if (low.b.imm + high.b.imm !== 64n || high.b.imm <= 3n || low.b.imm < 1n || low.block !== i.block || high.block !== i.block)
      return false;
    const it = this.m.use(this.m.def(new M(Form.RegRm, Code.X0f | 0xac, 8), this.result(i), How.Tied | 1), this.value(low.a));
    it.regAt = this.m.operand(it, this.value(high.a), 0);
    it.baseAt = 0;
    it.imm = low.b.imm;
    this.emit(it).fl = Mf.SetsFlags | Mf.Imm8;
    return true;
  }

  add(i: Ins): void {
    const [a, b, size] = [i.a, i.b, sizeOf(i.ty)];
    const [first, second] = [carryIn(a), carryIn(b)];
    if (i.op === Op.Add && (first ?? second) !== null) return second !== null ? this.withCarry(i, a, second) : this.withCarry(i, b, first!);
    if ((i.op === Op.Add && (this.withZero(i, a, b) || this.withZero(i, b, a))) || this.choosesAndAdds(i)) return;
    const isWhole = (v: Ins): boolean => this.isFoldableLoad(v, i) && v.x === i.ty;
    if (!b.isConst && (isWhole(a) || isWhole(b))) return void this.binary(0x03, size, this.result(i), a, b, i, ARITHMETIC | Mf.Commutes);
    this.match(i, 0n, true, true);
    const [base, index] = [this.base, this.index];
    if (base !== null && index !== null && this.disp !== 0n && this.hole === 0 && this.isAwaited(i) && !this.block.isCold)
      return this.addInTwo(i, base, index);
    if (base === null || (index !== null && (this.shift !== 0 || this.disp !== 0n || this.hole !== 0)))
      return this.lea(this.result(i), size);
    const it = this.m.use(this.m.def(new M(index === null ? Form.AddImm : Form.Add, 0, size), this.result(i)), this.value(base));
    if (index !== null) this.m.use(it, this.value(index), How.OrMemory);
    it.imm = this.disp;
    it.inImm = this.hole;
    if (this.hole !== 0 && size === 8 && !fitsWith(this.hole, this.disp)) throw new Refused("too far");
    it.fl = index === null ? ARITHMETIC : ARITHMETIC | Mf.Commutes;
    this.emit(it);
  }

  /** A `lea` of three parts takes longer than two instructions. */
  private addInTwo(i: Ins, base: Ins, index: Ins): void {
    const [size, part, number] = [sizeOf(i.ty), this.newValue(i.ty), this.disp];
    const plus = (result: i32, a: i32): void => {
      const it = this.m.use(this.m.def(new M(Form.AddImm, 0, size), result), a);
      it.imm = number;
      this.emit(it).fl = ARITHMETIC;
    };
    this.disp = 0n;
    if (this.shift !== 0) {
      this.lea(part, size);
      return plus(this.result(i), part);
    }
    const isEarlier = this.isEarlier(index, base);
    plus(part, this.value(isEarlier ? index : base));
    const it = this.m.use(this.m.def(new M(Form.Add, 0, size), this.result(i)), part);
    this.m.use(it, this.value(isEarlier ? base : index), How.OrMemory);
    this.emit(it).fl = ARITHMETIC | Mf.Commutes;
  }

  product(i: Ins): void {
    const [a, size, u] = [i.a, sizeOf(i.ty), unsigned(i.ty, i.b.imm)];
    if (!i.b.isConst || i.b.imm < 3n) return this.multiply(this.result(i), a, i.b, i);
    const [zeros, odd] = [ctz64(u), u >> BigInt(ctz64(u))];
    if (odd === 3n || odd === 5n || odd === 9n) {
      const first = zeros === 0 ? this.result(i) : this.newValue(i.ty);
      this.scaled(first, size, a, ctz64(odd - 1n));
      if (zeros > 0) this.withNumber(0xc1, 4, size, this.result(i), first, i64(zeros), ARITHMETIC | Mf.Imm8);
    } else if (isPowerOfTwo(u - 1n) || isPowerOfTwo(u + 1n)) {
      const adds = isPowerOfTwo(u - 1n);
      const moved = this.newValue(i.ty);
      this.withNumber(0xc1, 4, size, moved, this.value(a), i64(ctz64(adds ? u - 1n : u + 1n)), ARITHMETIC | Mf.Imm8);
      const it = this.m.use(
        this.m.use(this.m.def(new M(Form.RegRm, adds ? 0x03 : 0x2b, size), this.result(i), How.Tied | 1), moved),
        this.value(a),
        How.OrMemory,
      );
      it.regAt = 0;
      it.baseAt = 2;
      this.emit(it).fl = ARITHMETIC;
    } else this.multiply(this.result(i), a, i.b, i);
  }

  private vex(code: u16, i: Ins, third: Ins, other: Ins, fl: u16): M {
    const it = this.m.use(this.m.def(new M(Form.Vex, code, sizeOf(i.ty)), this.result(i)), this.value(third));
    it.regAt = 0;
    it.thirdAt = 1;
    it.fl = fl;
    return this.emit(this.rm(it, other, i, i.ty));
  }

  logic(i: Ins): void {
    const [a, b, u] = [i.a, i.b, unsigned(i.ty, i.b.imm)];
    const [size, digit] = [sizeOf(i.ty), digitOf(i.op)];
    const clears = this.has(Feature.Bmi) && i.block.depth > 0 ? clearing(i) : null;
    if (clears !== null) {
      const it = this.m.use(this.m.def(new M(Form.Vex, Code.X0f38 | 0xf2, size), this.result(i)), this.value(clears));
      it.regAt = 0;
      it.thirdAt = 1;
      it.fl = ARITHMETIC;
      it.base = Base.Pool;
      it.symbol = this.inPool(size, b.imm, 0n);
      this.emit(it);
    } else if (i.op === Op.And && b.isConst && (u === 255n || u === 65535n))
      this.unary(Code.X0f | (u === 255n ? 0xb6 : 0xb7), 4, i, a, u === 255n ? Ty.U8 : Ty.U16, u === 255n ? Mf.FromByte : 0);
    else if (i.op === Op.And && b.isConst && u <= 0xffffffffn)
      this.withNumber(
        0x81,
        digit,
        4,
        this.result(i),
        this.value(a),
        lowWord(b.imm),
        u > 0x7fffffffn && size === 8 ? Mf.SetsFlags : ARITHMETIC,
      );
    else if (fitsNumber(b)) this.withNumber(0x81, digit, size, this.result(i), this.value(a), b.imm, ARITHMETIC);
    else if (isHoleForNumber(b)) this.withNumber(0x81, digit, size, this.result(i), this.value(a), 0n, ARITHMETIC).inImm = b.x;
    else if (b.isConst && isPowerOfTwo(i.op === Op.And ? unsigned(i.ty, ~b.imm) : u)) {
      this.withNumber(
        Code.X0f | 0xba,
        i.op === Op.Or ? 5 : i.op === Op.And ? 6 : 7,
        8,
        this.result(i),
        this.value(a),
        i64(ctz64(i.op === Op.And ? unsigned(i.ty, ~b.imm) : u)),
        Mf.SetsFlags | Mf.Imm8,
      );
    } else if (bitIn(b, i) !== null) this.changeBit(i, a, bitIn(b, i)!);
    else if (bitIn(a, i) !== null) this.changeBit(i, b, bitIn(a, i)!);
    else if (i.op === Op.And && this.has(Feature.Bmi) && (a.op === Op.Not || b.op === Op.Not))
      this.vex(Code.X0f38 | 0xf2, i, a.op === Op.Not ? a.a : b.a, a.op === Op.Not ? b : a, ARITHMETIC);
    else if (i.op === Op.And && this.has(Feature.Bmi2) && onesIn(b, i) !== null)
      this.vex(Code.X0f38 | 0xf5, i, onesIn(b, i)!, a, Mf.SetsFlags);
    else if (i.op === Op.And && this.has(Feature.Bmi2) && onesIn(a, i) !== null)
      this.vex(Code.X0f38 | 0xf5, i, onesIn(a, i)!, b, Mf.SetsFlags);
    else this.binary(digit * 8 + 3, size, this.result(i), a, b, i, i.op === Op.Sub ? ARITHMETIC : ARITHMETIC | Mf.Commutes);
  }

  private changeBit(i: Ins, a: Ins, which: Ins): void {
    const it = new M(Form.RegRm, Code.X0f | (i.op === Op.Or ? 0xab : i.op === Op.And ? 0xb3 : 0xbb), sizeOf(i.ty));
    this.m.use(this.m.use(this.m.def(it, this.result(i), How.Tied | 1), this.value(a)), this.value(which));
    it.baseAt = 0;
    it.regAt = 2;
    it.fl = Mf.SetsFlags;
    this.emit(it);
  }

  shiftBy(i: Ins): void {
    const [a, b, size] = [i.a, i.b, sizeOf(i.ty)];
    if (b.isConst && i.x !== BY_REGISTER) {
      if (i.op === Op.Shl && b.imm <= 3n)
        this.emit(this.m.use(this.m.def(new M(Form.ShlImm, 0, size), this.result(i)), this.value(a))).imm = b.imm;
      else if (i.op === Op.Rol && this.has(Feature.Bmi2)) {
        const it = this.unary(Code.X0f3a | Code.Pf2 | 0xf0, size, i, a, i.ty, Mf.Imm8);
        it.form = Form.Vex;
        it.imm = i64(size * 8) - b.imm;
        return;
      } else this.withNumber(0xc1, digitOfShift(i.op), size, this.result(i), this.value(a), b.imm, 0);
      this.out[this.out.length - 1].fl = i.op === Op.Rol ? Mf.SetsFlags | Mf.Imm8 : ARITHMETIC | Mf.Imm8;
    } else if (isHoleForNumber(b) && i.op === Op.Ror && this.has(Feature.Bmi2)) {
      const it = this.unary(Code.X0f3a | Code.Pf2 | 0xf0, size, i, a, i.ty, Mf.Imm8);
      it.form = Form.Vex;
      it.inImm = b.x;
    } else if (isHoleForNumber(b))
      this.withNumber(0xc1, digitOfShift(i.op), size, this.result(i), this.value(a), 0n, Mf.SetsFlags | Mf.Imm8).inImm = b.x;
    else if (this.has(Feature.Bmi2) && i.op <= Op.Sar)
      this.vex(Code.X0f38 | 0xf7 | (i.op === Op.Shl ? Code.P66 : i.op === Op.Shr ? Code.Pf2 : Code.Pf3), i, b, a, 0);
    else
      this.m.use(
        this.inPlace(Form.Rm, 0xd3, digitOfShift(i.op), size, this.result(i), this.value(a), Mf.SetsFlags),
        this.value(b),
        How.Fixed | How.Apart | R.Cx,
      );
  }

  /** From and to the two registers that the processor has for it. */
  twoRegisters(form: Form, digit: int, low: i32, high: i32, i: Ins): void {
    const it = this.m.def(this.m.def(new M(form, 0xf7, sizeOf(i.ty)), low, How.Fixed | R.Ax), high, How.Fixed | R.Dx);
    const swaps = form === Form.Rm && this.isFoldableLoad(i.a, i);
    this.m.use(it, this.value(swaps ? i.b : i.a), How.Fixed | R.Ax);
    it.x = digit;
    it.fl = Mf.SetsFlags;
    this.emit(this.rm(it, swaps ? i.a : i.b, i, i.ty, form === Form.Div ? How.Apart : 0));
  }

  lookUp(i: Ins): void {
    const isNear = i.args[0].op === Op.Global;
    const within = (low: i64, high: i64): boolean => i.args.every(v => v.imm >= low && v.imm <= high);
    let [mt, isSigned] = [i.ty, false];
    for (const it of i.isInt ? [Ty.I32, Ty.U16, Ty.U8] : []) {
      const half = i64(1) << i64(sizeOf(it) * 8 - 1);
      if (within(0n, half * 2n - 1n)) [mt, isSigned] = [it, false];
      else if (within(-half, half - 1n)) [mt, isSigned] = [it === Ty.I32 ? it : it - 1, true];
    }
    if (isNear) [mt, isSigned] = [Ty.I32, true];
    const [table, loaded] = [this.tableOf(i.args, sizeOf(mt)), isNear ? this.newValue(Ty.I64) : this.result(i)];
    const isWide = i.ty === Ty.I64 && isSigned;
    const it = this.m.def(new M(Form.RegRm, isWide && mt === Ty.I32 ? 0x63 : codeOfLoad(mt), isWide ? 8 : Math.max(sizeOf(mt), 4)), loaded);
    const isAhead = i.a.op === Op.Add && i.a.b.isConst && fits32(i.a.b.imm) && fits32(i.a.b.imm * 8n);
    it.regAt = 0;
    it.base = Base.Register;
    it.disp = isAhead ? 0 + int(i.a.b.imm) * sizeOf(mt) : 0;
    it.shift = 31 - Math.clz32(sizeOf(mt));
    it.baseAt = this.m.operand(it, table, 0);
    it.indexAt = this.m.operand(it, this.value(isAhead ? i.a.a : i.a), 0);
    this.emit(it);
    if (isNear) this.emit(this.m.use(this.m.use(this.m.def(new M(Form.Add, 0, 8), this.result(i)), loaded), table)).fl = ARITHMETIC;
  }

  convert(i: Ins): void {
    const a = i.a;
    const wide = (ty: Ty): u16 => (ty === Ty.I64 ? Code.Wide : 0);
    switch (i.op) {
      case Op.Ext:
        return void this.unary(codeOfLoad(i.x), 4, i, a, i.x, i.x <= Ty.U8 ? Mf.FromByte : 0);
      case Op.Sext:
        if (a.op === Op.Ext && a.uses === 1 && (a.x & 1) === 0)
          return void this.unary(codeOfLoad(a.x), 8, i, a.a, a.x, a.x === Ty.I8 ? Mf.FromByte : 0);
        if (this.isFoldableLoad(a, i) && (a.x === Ty.I8 || a.x === Ty.I16)) return void this.unary(codeOfLoad(a.x), 8, i, a, a.x, 0);
        return void this.unary(0x63, 8, i, a, Ty.I32, 0);
      case Op.Zext:
        return void this.unary(0x8b, 4, i, a, Ty.I32, 0);
      case Op.F2I:
        return void this.unary(scalar(a.ty, i.x === ROUNDS ? 0x2d : 0x2c) | wide(i.ty), sizeOf(a.ty), i, a, a.ty, 0);
      case Op.Bitcast: {
        if (!i.isInt) return void this.unary(Code.Sse | Code.X0f | Code.P66 | 0x6e | wide(a.ty), sizeOf(a.ty), i, a, a.ty, 0);
        const it = this.m.use(
          this.m.def(new M(Form.RegRm, Code.Sse | Code.X0f | Code.P66 | 0x7e | wide(i.ty), sizeOf(i.ty)), this.result(i)),
          this.value(a),
        );
        it.baseAt = 0;
        this.emit(it).regAt = 1;
        return;
      }
    }
    if (i.op !== Op.I2F && i.op !== Op.F2F && i.op !== Op.Sqrt)
      throw new Error(`there is no instruction for operation ${i.op}${this.fn.shown}`);
    const code = i.op === Op.I2F ? scalar(i.ty, 0x2a) | wide(a.ty) : scalar(a.ty, i.op === Op.Sqrt ? 0x51 : 0x5a);
    this.unary(code, sizeOf(a.ty), i, a, a.ty, Mf.ClearsFirst).thirdAt = 0;
  }

  count(i: Ins): void {
    const size = sizeOf(i.a.ty);
    const isLeading = i.op === Op.Clz || i.op === Op.ClzOrAll;
    if ((i.op === Op.CtzOrAll && !this.has(Feature.Bmi)) || (i.op === Op.ClzOrAll && !this.has(Feature.Lzcnt))) {
      // Older processors leave the register as it is if there is no one.
      const turns = isLeading && i.x !== FROM_BELOW;
      const found = turns ? this.newValue(Ty.I32) : this.result(i);
      const it = this.m.def(new M(Form.RegRm, isLeading ? Code.X0f | 0xbd : Code.Pf3 | Code.X0f | 0xbc, size), found, How.Tied | 1);
      this.rm(this.m.use(it, this.overwritten(this.fn.int(turns ? size * 16 - 1 : isLeading ? -1 : size * 8))), i.a, i, i.a.ty);
      it.regAt = 0;
      this.emit(it).fl = Mf.SetsFlags;
      if (turns) this.withNumber(0x81, 6, 4, this.result(i), found, i64(size * 8 - 1), ARITHMETIC);
      return;
    }
    const clears = (i.known?.high ?? 64n) < i64(size * 8) ? Mf.SetsFlags : Mf.SetsFlags | Mf.ClearsFirst;
    if (i.op !== Op.Clz || this.has(Feature.Lzcnt))
      return void this.unary(
        Code.Pf3 | Code.X0f | (isLeading ? 0xbd : i.op === Op.Popcnt ? 0xb8 : 0xbc),
        size,
        i,
        i.a,
        i.a.ty,
        i.op === Op.Popcnt ? Mf.SetsFlags | Mf.ClearsFirst : i.op === Op.Ctz && !this.has(Feature.Bmi) ? clears : Mf.SetsFlags,
      );
    const highest = i.x === FROM_BELOW ? this.result(i) : this.newValue(Ty.I32);
    const it = this.m.def(new M(Form.RegRm, Code.X0f | 0xbd, size), highest);
    it.regAt = 0;
    this.emit(this.rm(it, i.a, i, i.a.ty)).fl = clears;
    if (i.x !== FROM_BELOW) this.withNumber(0x81, 6, 4, this.result(i), highest, i64(size * 8 - 1), ARITHMETIC);
  }

  /** What is loaded, changed and stored back. */
  update(i: Ins, uses: int): boolean {
    const v = i.b;
    if ((i.fl & Fl.Volatile) !== 0 || !v.isInt || v.uses > uses || v.block !== i.block) return false;
    const isOld = (x: Ins): boolean => this.isFoldableLoad(x, i) && x.a === i.a && x.imm === i.imm && sizeOf(x.x) === sizeOf(i.x);
    const isLogic = v.op === Op.Add || v.op === Op.Sub || (v.op >= Op.And && v.op <= Op.Xor);
    if (!isLogic || !(isOld(v.a) || (v.op !== Op.Sub && isOld(v.b)))) return false;
    this.emit(this.toMemory(digitOf(v.op), i, isOld(v.a) ? v.b : v.a)).fl = Mf.SetsFlags;
    return true;
  }

  /** With the digit of the operation, or -1 for a store. */
  private toMemory(digit: int, i: Ins, v: Ins): M {
    const size = sizeOf(i.x);
    const isOpen = isHoleForNumber(v) && size === sizeOf(v.ty);
    const isNumber = isOpen || fitsNumber(v) || (v.isConst && size < 8);
    const it = new M(isNumber ? Form.RmImm : Form.RegRm, isNumber ? (digit < 0 ? 0xc7 : 0x81) : digit < 0 ? 0x89 : digit * 8 + 1, size);
    this.match(i.a, i.op === Op.Store ? i.imm : 0n, false, true);
    this.address(it);
    if (!isNumber) it.regAt = this.m.operand(it, this.value(v), 0);
    it.x = Math.max(digit, 0);
    if (isOpen) it.inImm = v.x;
    if (digit < 0 && size > 1 && v.is(0n) && (i.fl & Fl.Volatile) === 0) it.fl = Mf.MayRead;
    it.imm = wrapI64(v.imm << i64(64 - size * 8)) >> i64(64 - size * 8);
    return it;
  }

  store(i: Ins): void {
    if (i.x <= Ty.I64) return void (this.update(i, 1) || this.storesLane(i) || this.emit(this.toMemory(-1, i, i.b)));
    if (i.x === Ty.V128 && this.storesLane(i)) return;
    const it = this.addressOf(new M(Form.RegRm, codeOfAccess(i) + 1, sizeOf(i.x)), i);
    it.regAt = this.m.operand(it, this.value(i.b), 0);
    this.emit(it);
  }

  atomic(i: Ins): void {
    const size = sizeOf(i.x);
    if (i.op === Op.Atomic && i.y !== Op.Nop && this.isNeeded[i.id] === 0)
      return void (this.emit(this.toMemory(digitOf(i.y), i, i.b)).fl = Mf.SetsFlags | Mf.Locks);
    const old = size < 4 ? this.newValue(i.ty) : this.result(i);
    const it = new M(Form.RegRm, i.op === Op.CmpXchg ? Code.X0f | 0xb1 : i.y === Op.Nop ? 0x87 : Code.X0f | 0xc1, size);
    if (i.op === Op.CmpXchg) {
      this.m.use(this.m.def(it, old, How.Fixed | R.Ax), this.value(i.b), How.Fixed | R.Ax);
      it.regAt = this.m.operand(it, this.value(i.c), How.Apart);
    } else {
      let operand = this.value(i.b);
      if (i.y === Op.Sub) this.inPlace(Form.Rm, 0xf7, 3, sizeOf(i.ty), (operand = this.newValue(i.ty)), this.value(i.b), ARITHMETIC);
      this.m.use(this.m.def(it, old, How.Tied | 1), operand);
      it.regAt = 0;
    }
    this.match(i.a, 0n, false);
    this.emit(this.address(it, How.Apart)).fl = Mf.SetsFlags | Mf.Locks;
    if (size >= 4) return;
    const wide = this.m.use(this.m.def(new M(Form.RegRm, codeOfLoad(i.x), 4), this.result(i)), old);
    wide.regAt = 0;
    wide.baseAt = 1;
    this.emit(wide).fl = size === 1 ? Mf.FromByte : 0;
  }
}
