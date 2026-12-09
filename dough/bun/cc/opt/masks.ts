// Bits that stand for lanes are computed in the registers that there are for them, right where they are used.
import { Addressing } from "./address.ts";
import { Ins, Op, sizeOf, Ty } from "./ir.ts";
import { lowBits, unsigned } from "./known.ts";
import { OVERLAPPING, Shape, SHIFT_OF_LANE, testing, TOP_BITS } from "./lanes.ts";
import { Code, Form, M, Mf } from "./machine.ts";
import { Feature } from "./world.ts";

const LAST = 7;
const ON_ALL = Code.Sse | Code.X0f | Code.Wide;
const compares = (v: Ins): boolean => v.op === Op.Lanes && (v.y & Shape.Compares) !== 0;
/** For so many bits. */
const widthOf = (bits: int): int => Code.Sse | Code.X0f | (bits > 16 ? Code.Wide : 0) | (bits === 8 || bits === 32 ? Code.P66 : 0);

export class Masks extends Addressing {
  /** How many bits it turns round, or zero. */
  private inverts(v: Ins): int {
    if (v.op === Op.Not) return sizeOf(v.ty) * 8;
    if (v.op !== Op.Xor || !v.b.isConst) return 0;
    for (const bits of this.has(Feature.Avx512dq) ? [8, 16] : [16])
      if (unsigned(v.ty, v.b.imm) === lowBits(bits) && (v.a.known?.highU ?? lowBits(64)) <= lowBits(bits)) return bits;
    return 0;
  }

  /** It can be computed in the registers from `k` on. */
  isMask(v: Ins, k: int = 1): boolean {
    if (v.block !== this.block || k > LAST || !this.has(Feature.Avx512bw)) return false;
    if (compares(v)) return true;
    if (v.uses > 1 && k > 1) return false;
    const isPart = (o: Ins, at: int): boolean => (o.uses === 1 || compares(o)) && this.isMask(o, at);
    if (v.op === Op.Zext || this.inverts(v) > 0) return isPart(v.a, k);
    return v.op >= Op.And && v.op <= Op.Xor && v.isInt && isPart(v.a, k) && isPart(v.b, k + 1);
  }

  private between(code: int, size: int, to: int, a: int, b: int): M {
    const it = this.emit(new M(Form.Masks, code, size));
    it.x = to | (a << 3) | (b << 6);
    return it;
  }

  private compare(v: Ins, k: int, under: int, user: Ins): void {
    const it = new M(Form.ToMask, v.x, sizeOf(v.a.ty));
    const isEither = (v.y & Shape.Imm8) === 0 || (v.imm & 3n) === 0n;
    const [a, b] =
      v.n > 1 && isEither && v.uses === 1 && this.isFoldableLoad(v.a, user) && !this.isFixedLoad(v.a) ? [v.b, v.a] : [v.a, v.b];
    if (v.n > 1) it.thirdAt = this.m.operand(it, this.value(a), 0);
    if (v.n > 1) this.rm(it, b, v.uses === 1 ? user : this.fn.undef(Ty.Void), b.ty);
    else it.baseAt = this.m.operand(it, this.value(v.a), 0);
    it.x = k;
    it.mask |= under;
    it.imm = v.imm;
    this.emit(it).fl = (v.y & Shape.Imm8) !== 0 ? Mf.Imm8 : 0;
  }

  private compute(v: Ins, k: int, user: Ins): void {
    if (compares(v)) return this.compare(v, k, 0, user);
    const [a, b] = v.op === Op.And && compares(v.a) && v.a.n > 1 ? [v.b, v.a] : [v.a, v.b];
    this.compute(a, k, user);
    if (v.op === Op.Zext) return;
    if (this.inverts(v) > 0) return void this.between(widthOf(this.inverts(v)) | 0x44, 16, k, 0, k);
    if (v.op === Op.And && compares(b) && b.n > 1) return this.compare(b, k, k, user);
    this.compute(b, k + 1, user);
    this.between(ON_ALL | (v.op === Op.And ? 0x41 : v.op === Op.Or ? 0x45 : 0x47), 32, k, k, k + 1);
  }

  private moving(ty: Ty, opcode: int): M {
    return new M(
      Form.Masks,
      Code.Sse | Code.X0f | opcode | (!this.has(Feature.Avx512bw) ? 0 : ty === Ty.I64 ? Code.Pf2 | Code.Wide : Code.Pf2),
      16,
    );
  }

  /** Into the first of them. */
  mask(v: Ins, user: Ins): void {
    if ((v.uses === 1 || compares(v)) && this.isMask(v)) return this.compute(v, 1, user);
    const it = this.moving(v.ty, 0x92);
    it.baseAt = this.m.operand(it, this.value(v), 0);
    this.emit(it).x = 1;
  }

  /** And from there into its register. */
  bitsOf(i: Ins): void {
    if (compares(i) && i.n === 1 && i.a.ty < Ty.V512 && ((i.y >> SHIFT_OF_LANE) & 3) !== 1) {
      const it = this.m.def(new M(Form.RegRm, TOP_BITS[(i.y >> SHIFT_OF_LANE) & 3], sizeOf(i.a.ty)), this.result(i));
      it.regAt = 0;
      it.baseAt = this.m.operand(it, this.value(i.a), 0);
      return void this.emit(it);
    }
    this.compute(i, 1, i);
    const it = this.m.def(this.moving(i.ty, 0x93), this.result(i));
    it.regAt = 0;
    this.emit(it).x = 1 << 6;
  }

  /** Sets the flag for zero if they have nothing in common. */
  overlap(v: Ins, user: Ins): void {
    const it = new M(Form.RegRm, OVERLAPPING, sizeOf(v.a.ty));
    it.regAt = this.m.operand(it, this.value(v.a), 0);
    this.emit(this.rm(it, v.b, v.uses === 1 ? user : this.fn.undef(Ty.Void), v.b.ty)).fl = Mf.SetsFlags;
  }

  /** Sets the flag for zero. */
  testMask(v: Ins, user: Ins): void {
    if (compares(v) && v.n > 1 && v.a.ty < Ty.V512 && v.x === testing((v.y >> SHIFT_OF_LANE) & 3, false)) return this.overlap(v, user);
    const isEither = v.op === Op.Or;
    this.compute(isEither ? v.a : v, 1, user);
    if (isEither) this.compute(v.b, 2, user);
    this.between(ON_ALL | 0x98, 16, 1, 0, isEither ? 2 : 1).fl = Mf.SetsFlags;
  }
}
