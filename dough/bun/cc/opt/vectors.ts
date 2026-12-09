// The instructions for what is in vector registers.
import { i64, int } from "dough";
import { Conditions } from "./conditions.ts";
import { eachOperand, Ins, Op, sizeOf, Ty } from "./ir.ts";
import { comparing, EQUALS, EXCEEDS, extracting, P, P38, P3A, Shape, SHIFT_OF_LANE } from "./lanes.ts";
import { Base, Code, Form, How, M, Mf, R } from "./machine.ts";

export const scalar = (ty: Ty, opcode: int): u16 => Code.Sse | Code.X0f | opcode | (ty === Ty.F32 ? Code.Pf3 : Code.Pf2);

export class Vectors extends Conditions {
  /** One operand, and a result that may be anywhere. */
  unary(code: u16, size: int, i: Ins, a: Ins, mt: Ty, fl: u16): M {
    const it = this.m.def(new M(Form.RegRm, code, size), this.result(i));
    it.regAt = 0;
    it.fl = fl;
    return this.emit(this.rm(it, a, i, mt));
  }

  private withMask(i: Ins, opcode: int, wide: i64, narrow: i64): void {
    const it = this.m.use(
      this.m.def(new M(Form.RegRm, Code.Sse | Code.X0f | opcode, 16), this.result(i), this.isVex ? 0 : How.Tied | 1),
      this.value(i.a),
    );
    it.regAt = 0;
    it.thirdAt = this.isVex ? 1 : -1;
    it.base = Base.Pool;
    it.symbol = i.ty === Ty.F64 ? this.inPool(16, wide, wide) : this.inPool(16, narrow, narrow);
    this.emit(it);
  }

  float(i: Ins): void {
    if (i.op === Op.Neg) return this.withMask(i, 0x57, -0x8000000000000000n, -0x7fffffff80000000n);
    if (i.op === Op.Xor) return this.withMask(i, 0x57, i.b.imm, i.b.imm);
    if (i.op === Op.FAbs) return this.withMask(i, 0x54, 0x7fffffffffffffffn, 0x7fffffff7fffffffn);
    const opcode =
      i.op === Op.Add ? 0x58 : i.op === Op.Mul ? 0x59 : i.op === Op.Sub ? 0x5c : i.op === Op.Div ? 0x5e : i.op === Op.FMin ? 0x5d : 0x5f;
    this.binary(scalar(i.ty, opcode), sizeOf(i.ty), this.result(i), i.a, i.b, i, i.op === Op.Add || i.op === Op.Mul ? Mf.Commutes : 0);
  }

  /** Nothing behind `user` needs it. */
  private endsAt(v: Ins, user: Ins): boolean {
    let left = v.block === user.block && v.op !== Op.Phi ? v.uses : v.uses === 1 && v.block.loop === user.block.loop ? 1 : Infinity;
    for (let [i, steps]: [Ins | null, int] = [user, 40]; i !== null && i !== v && steps > 0; [i, steps] = [i.prev, steps - 1])
      eachOperand(i, it => void (left -= it === v ? 1 : 0));
    return left <= 0;
  }

  /** The result may take the place of any operand, and any other may lie in memory. */
  fuse(i: Ins): void {
    const isLoaded = i.args.map(v => (v.op === Op.FConst ? i.block.depth === 0 && v.imm !== 0n : this.isFoldableLoad(v, i)));
    const isSpent = i.args.map(v => !v.floats && this.endsAt(v, i) && i.args.indexOf(v) === i.args.lastIndexOf(v));
    let [tied, last, least] = [0, 2, 9];
    for (const [one, other] of [
      [2, 1],
      [2, 0],
      [0, 2],
      [1, 2],
      [0, 1],
      [1, 0],
    ]) {
      const price = (isLoaded[one] || !isSpent[one] ? 1 : 0) + (isLoaded[3 - one - other] ? 1 : 0);
      if (price < least) [tied, last, least] = [one, other, price];
    }
    const code = P38 | (i.ty === Ty.F64 ? Code.Wide : 0) | (tied === 2 ? 0xb9 : last === 2 ? 0xa9 : 0x99);
    const it = this.m.def(new M(Form.RegRm, code, sizeOf(i.ty)), this.result(i), How.Tied | 1);
    this.m.use(this.m.use(it, this.value(i.args[tied])), this.value(i.args[3 - tied - last]));
    this.emit(this.rm(it, i.args[last], i, i.ty));
    it.regAt = 0;
    it.thirdAt = 2;
  }

  private masked(i: Ins): void {
    const c = i.a;
    if (i.n === 1 && i.ty < Ty.V512 && c.op === Op.Lanes && c.uses === 1 && c.a.ty === i.ty) {
      const lane = (i.y >> SHIFT_OF_LANE) & 3;
      if (c.x === comparing(lane) && c.imm === 0n)
        return void this.binary(EQUALS[lane], sizeOf(i.ty), this.result(i), c.a, c.b, i, Mf.Commutes);
      if (c.x === comparing(lane) && c.imm === 6n) return void this.binary(EXCEEDS[lane], sizeOf(i.ty), this.result(i), c.a, c.b, i, 0);
      if (c.x === comparing(lane) && c.imm === 1n) return void this.binary(EXCEEDS[lane], sizeOf(i.ty), this.result(i), c.b, c.a, i, 0);
    }
    this.mask(i.n === 1 ? i.a : i.n === 2 ? i.b : i.c, i);
    const isTied = (i.y & Shape.Tied) !== 0;
    const it = this.m.def(new M(i.n === 1 ? Form.Masks : Form.RegRm, i.x, sizeOf(i.ty)), this.result(i), isTied ? How.Tied | 1 : 0);
    it.regAt = 0;
    if (i.n === 1) return void (this.emit(it).x = 1 << 6);
    if (i.n === 3) it.thirdAt = this.m.operand(it, this.value(i.a), 0);
    it.mask = (i.y & Shape.Zeroes) !== 0 ? 129 : 1;
    it.baseAt = this.m.operand(it, this.value(i.n === 2 ? i.a : i.b), 0); // What is read does not depend on the mask, which may be a secret.
    this.emit(it);
  }

  private repeat(i: Ins): void {
    const lane = (i.y >> SHIFT_OF_LANE) & 3;
    const isInMemory = this.isFoldableLoad(i.a, i) && sizeOf(i.a.x) >= 1 << lane;
    const from = isInMemory ? 0 : (i.x & Code.Evex) !== 0 ? this.value(i.a) : this.inFirstLane(i.a);
    const it = this.m.def(new M(Form.RegRm, i.x, sizeOf(i.ty)), this.result(i));
    it.regAt = 0;
    it.fl = Mf.Partly;
    if (isInMemory) this.addressOf(it, i.a, 0).code = (i.x & ~255) | [0x78, 0x79, 0x58, 0x59][lane];
    else it.baseAt = this.m.operand(it, from, 0);
    this.emit(it);
  }

  private inFirstLane(v: Ins): i32 {
    const lanes = this.newValue(Ty.V128);
    const it = this.m.use(this.m.def(new M(Form.RegRm, P | 0x6e, 4), lanes), this.value(v));
    it.regAt = 0;
    it.baseAt = 1;
    this.emit(it);
    return lanes;
  }

  /** A lane goes straight to memory. */
  storesLane(i: Ins): boolean {
    const v = i.b;
    if (v.op !== Op.Lanes || v.uses > 1 || (v.y & Shape.Extracts) === 0) return false;
    const isHalf = i.x === Ty.V128;
    if (isHalf ? v.x !== (P3A | 0x39) || v.a.ty !== Ty.V256 : v.x !== extracting(sizeOf(i.x))) return false;
    const it = this.addressOf(new M(Form.RegRm, v.x, isHalf ? 32 : 16), i);
    it.regAt = this.m.operand(it, this.value(v.a), 0);
    it.imm = v.imm;
    this.emit(it).fl = Mf.Imm8 | Mf.Partly;
    return true;
  }

  private someLanes(i: Ins): void {
    const it = new M(Form.RegRm, i.x, sizeOf(i.b.ty));
    if (i.n === 2) this.m.def(it, this.result(i));
    this.addressOf(it, i);
    it.regAt = i.n === 2 ? 0 : this.m.operand(it, this.value(i.c), 0);
    it.thirdAt = this.m.operand(it, this.value(i.b), 0);
    this.emit(it);
  }

  lanes(i: Ins): void {
    let it: M;
    if ((i.y & Shape.InMemory) !== 0) return this.someLanes(i);
    if ((i.y & Shape.Compares) !== 0) return this.bitsOf(i);
    if ((i.y & Shape.Overlaps) !== 0) return this.setCc(i);
    if ((i.y & Shape.Masked) !== 0) return this.masked(i);
    if ((i.y & Shape.Shift) !== 0) {
      it = this.withNumber(i.x, int(i.imm >> 8n), sizeOf(i.ty), this.result(i), this.value(i.a), i.imm & 255n, Mf.Imm8);
      if (!this.isVex) return;
      this.m.how[it.at] = it.thirdAt = 0;
      return void (it.baseAt = 1);
    }
    const size = Math.max(sizeOf(i.ty), sizeOf(i.a.ty));
    if ((i.y & Shape.Repeats) !== 0) return this.repeat(i);
    if ((i.y & Shape.Extracts) !== 0) {
      it = this.emit(this.m.use(this.m.def(new M(Form.RegRm, i.x, i.isInt ? 16 : size), this.result(i)), this.value(i.a)));
      it.baseAt = 0;
      it.regAt = 1;
    } else if ((i.y & Shape.Inserts) !== 0) {
      const mt = (i.x & 255) === 0x20 ? Ty.U8 : (i.x & 255) === 0xc4 ? Ty.U16 : i.b.ty;
      it = this.binary(i.x, size, this.result(i), i.a, i.b, i, 0, mt);
    } else if ((i.y & Shape.Tied) !== 0) {
      it = this.m.def(new M(Form.RegRm, i.x, size), this.result(i), How.Tied | 1);
      this.m.use(this.m.use(it, this.value(i.a)), this.value(i.b));
      this.emit((i.y & Shape.InRegister) !== 0 ? this.m.use(it, this.value(i.c)) : this.rm(it, i.c, i, i.c.ty));
      if ((i.y & Shape.InRegister) !== 0) it.baseAt = 3;
      it.regAt = 0;
      it.thirdAt = 2;
    } else if ((i.y & Shape.InRegister) !== 0) {
      const isTied = i.n > 1 && !this.isVex;
      it = this.emit(this.m.use(this.m.def(new M(Form.RegRm, i.x, size), this.result(i), isTied ? How.Tied | 1 : 0), this.value(i.a)));
      if (i.n > 1) this.m.use(it, this.value(i.b));
      if (i.n > 1 && !isTied) it.thirdAt = 1;
      it.regAt = 0;
      it.baseAt = i.n;
    } else if (i.n > 1) {
      const mt = i.a.ty === Ty.V256 && i.b.ty === Ty.V128 && (i.x & Code.Evex) === 0 ? i.b.ty : i.a.ty;
      it = this.binary(i.x, size, this.result(i), i.a, i.b, i, (i.y & Shape.Commutes) !== 0 ? Mf.Commutes : 0, mt);
    } else it = this.unary(i.x, i.ty >= Ty.V256 ? size : sizeOf(i.a.ty), i, i.a, i.a.ty, 0);
    const chooses = i.n > 2 && (i.y & Shape.Tied) === 0;
    if (chooses) this.m.use(it, this.value(i.c), this.isVex ? 0 : How.Fixed | How.Apart | R.X0);
    if (chooses && this.isVex) it.fl |= Mf.Imm8 | Mf.NamesLast;
    if (chooses && this.isVex && (i.x & 0x3f0) === 0x210) it.code = P3A | ((i.x & 15) === 0 ? 0x4c : 0x46 + (i.x & 15));
    if ((i.y & Shape.Partly) !== 0) it.fl |= Mf.Partly;
    if ((i.y & Shape.Imm8) !== 0) it.fl |= Mf.Imm8;
    it.imm = i.imm;
  }
}
