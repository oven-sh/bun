// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, int } from "dough";
import { utf8Of } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { at2 } from "../rust/lists.ts";
import { log32 } from "../rust/integers.ts";
import { AMP, AVX2, AVX512BW, AVX512DQ, AVX512F, AVX512VL, BAR, CARET } from "./constants.ts";
import { F32, F64, GE, I16, I32, I64, I8, IR_SHL, IR_SHR, LE, LEX_EQ, LEX_GT, LEX_LT, LEX_NE, LEX_SHL, LEX_SHR } from "./constants-2.ts";
import { MINUS, PLUS, STAR } from "./constants-3.ts";
import { U16, U8, V128, V256, V512 } from "./constants-4.ts";
import { DynRegisters } from "./abstract.ts";
import { Element } from "./records-2.ts";
import { COMPARE_TABLE_2, COMPUTE_ON_X64_TABLE, INVERSE_OF_TABLE, MULTIPLY_TABLE, MULTIPLY_TABLE_2, SIGN_BITS_TABLE } from "./tables.ts";
import { lanesRepeated, splat } from "./vector-lanes.ts";
import { elementIsFloat, sizeOf } from "./vector.ts";

export function letter(e: Element): u32 {
  return "bwdq".charCodeAt(log32(e.size));
}

export function floats(e: Element): string {
  if (e.mt === F32) return "ps";
  return "pd";
}

/** `name` may go on with a number. */
export function vectorX64X64Sse(self: DynRegisters, name: string, commutes: boolean, a: u32, b: u32): u32 {
  const ty = self.typeOf(a);
  const all: string[] = ["padd", "psub", "por", "pxor"];
  const adds = all.some(x => name.startsWith(x));
  const flag: string = at2(commutes ? ["c", "ca"] : ["", "a"], bitOf(adds));
  const text =
    ty === V256 || ty === V512
      ? `=ro${flag} v${name} %2,%1,%0`
      : ty === V128
        ? `=0o${flag} ~${name} %2,[%1,]%0`
        : `=0r${flag} ~${name} %2,[%1,]%0`;
  return self.insn(ty, text, [a, b]);
}

/** With one operand. */
export function sse1(self: DynRegisters, name: string, ty: u8, a: u32): u32 {
  const from = self.typeOf(a);
  const prefix = Math.max(ty, from) > V128 ? ch("v") : ch("~");
  const place = from >= V128 ? ch("o") : ch("r");
  return self.insn(ty, `=${utf8Of(place)} ${utf8Of(prefix)}${name} %1,%0`, [a]);
}

export function avx(self: DynRegisters, name: string, a: u32, b: u32): u32 {
  const ty = self.typeOf(a);
  const place = ty >= V128 ? ch("o") : ch("r");
  return self.insn(ty, `=r${utf8Of(place)} ${name} %2,%1,%0`, [a, b]);
}

/** Whether there are the instructions of this part of AVX-512 for registers of this type. */
export function hasAvx512(self: DynRegisters, part: Wide, ty: u8): boolean {
  const wanted = part.or(ty === V512 ? new Wide(0n, 0n) : AVX512VL);
  return self.featuresWith(ty).and(wanted).equals(wanted);
}

export function computesIntegers(self: DynRegisters, size: u32, ty: u8): boolean {
  if (ty === V256) return !self.featuresWith(ty).and(AVX2).isZero();
  if (ty === V512) return size >= 4 || hasAvx512(self, AVX512BW, ty);
  return true;
}

export function bitwise(self: DynRegisters, name: string, a: u32, b: u32): u32 {
  const ty = self.typeOf(a);
  const name2 = ty === V512 ? `p${name}q` : computesIntegers(self, 8, ty) ? `p${name}` : `${name}ps`;
  return vectorX64X64Sse(self, name2, true, a, b);
}

export function inverseOf(self: DynRegisters, a: u32): u32 {
  const all = lanesRepeated(self, self.typeOf(a), INVERSE_OF_TABLE);
  return bitwise(self, "xor", a, all);
}

export function signBits(self: DynRegisters, ty: u8, e: Element): u32 {
  return lanesRepeated(self, ty, SIGN_BITS_TABLE.subarray(8 - e.size, 8));
}

export function negativeOnX64(self: DynRegisters, e: Element, a: u32): u32 {
  const signs = signBits(self, self.typeOf(a), e);
  const x = self.typeOf(a);
  if (x === V512) return bitwise(self, "xor", a, signs);
  return vectorX64X64Sse(self, "xorps", true, a, signs);
}

export function shiftBy(self: DynRegisters, name: string, a: u32, count: u32): u32 {
  const ty = self.typeOf(a);
  const text =
    ty > V128 || name === "psraq"
      ? `=rn v${name} %u2,%1,%0|vmovd %k2,%xS; v${name} %xS,%1,%0`
      : `=0n ~${name} %u2,[%1,]%0|~movd %k2,%S; ~${name} %S,[%1,]%0`;
  return self.insn(ty, text, [a, count]);
}

export function shiftByNumber(self: DynRegisters, name: string, a: u32, count: i64): u32 {
  const count2 = self.number(count);
  return shiftBy(self, name, a, count2);
}

/** `signs` tells where the sign has got to. */
export function extendSigns(self: DynRegisters, e: Element, shifted: u32, signs: u32): u32 {
  const signs2 = self.rereadable(signs);
  const flipped = bitwise(self, "xor", shifted, signs2);
  return vectorX64X64Sse(self, `psub${utf8Of(letter(e))}`, false, flipped, signs2);
}

export function shiftOnX64(self: DynRegisters, k: u8, e: Element, a: u32, count: u32): u32 | null {
  const ty = self.typeOf(a);
  if (!computesIntegers(self, e.size, ty)) return null;
  const keepsSign = k === LEX_SHR && !e.isUnsigned;
  const name = k === LEX_SHL ? "psll" : "psrl";
  if (e.size === 1) {
    const x: i64 | null = self.numberIn(count);
    const count2 = x !== null && keepsSign ? self.number(i64(Math.min(int(x & 0xffffffffn), 7))) : count;
    const op = k === LEX_SHL ? IR_SHL : IR_SHR;
    const shiftedByte = (it: DynRegisters, byte: i64): u32 => {
      const byte2 = it.number(byte);
      const byte3 = it.scalar(op, byte2, count2);
      return splat(it, ty, U8, byte3);
    };
    const words = shiftBy(self, `${name}w`, a, count2);
    const mask = shiftedByte(self, 255n);
    const n = bitwise(self, "and", words, mask);
    if (!keepsSign) return n;
    const signs = shiftedByte(self, 128n);
    return extendSigns(self, e, n, signs);
  }
  if (keepsSign && e.size === 8 && !hasAvx512(self, AVX512F, ty)) {
    const signs = signBits(self, ty, e);
    const n = shiftBy(self, "psrlq", a, count);
    const signs2 = shiftBy(self, "psrlq", signs, count);
    return extendSigns(self, e, n, signs2);
  }
  const name2 = keepsSign ? "psra" : name;
  return shiftBy(self, `${name2}${utf8Of(letter(e))}`, a, count);
}

export function shiftEach(self: DynRegisters, k: u8, e: Element, a: u32, counts: u32): u32 | null {
  const ty = self.typeOf(a);
  const isThere = !(e.size === 1) && (e.size === 2 ? hasAvx512(self, AVX512BW, ty) : !self.featuresWith(ty).and(AVX2).isZero());
  const keepsSign = k === LEX_SHR && !e.isUnsigned;
  if (!isThere) return null;
  if (keepsSign && e.size === 8 && !hasAvx512(self, AVX512F, ty)) {
    const counts2 = self.rereadable(counts);
    const signs = signBits(self, ty, e);
    const n = avx(self, "vpsrlvq", a, counts2);
    const signs2 = avx(self, "vpsrlvq", signs, counts2);
    return extendSigns(self, e, n, signs2);
  }
  const name = k === LEX_SHL ? "vpsllv" : keepsSign ? "vpsrav" : "vpsrlv";
  return avx(self, `${name}${utf8Of(letter(e))}`, a, counts);
}

export function multiply(self: DynRegisters, e: Element, a: u32, b: u32): u32 {
  const ty = self.typeOf(a);
  switch (e.size) {
    case 2: {
      return vectorX64X64Sse(self, "pmullw", true, a, b);
    }
    case 4: {
      return vectorX64X64Sse(self, "pmulld", true, a, b);
    }
    case 8: {
      if (hasAvx512(self, AVX512DQ, ty)) return avx(self, "vpmullq", a, b);
      break;
    }
  }
  const a2 = self.rereadable(a);
  const b2 = self.rereadable(b);
  if (e.size === 1) {
    const even = vectorX64X64Sse(self, "pmullw", true, a2, b2);
    const mask = lanesRepeated(self, ty, MULTIPLY_TABLE);
    const even2 = bitwise(self, "and", even, mask);
    const x = shiftByNumber(self, "psrlw", a2, 8n);
    const mask2 = lanesRepeated(self, ty, MULTIPLY_TABLE_2);
    const y = bitwise(self, "and", b2, mask2);
    const odd = vectorX64X64Sse(self, "pmullw", true, x, y);
    return bitwise(self, "or", even2, odd);
  }
  const x = shiftByNumber(self, "psrlq", a2, 32n);
  const y = shiftByNumber(self, "psrlq", b2, 32n);
  const x2 = vectorX64X64Sse(self, "pmuludq", true, x, b2);
  const y2 = vectorX64X64Sse(self, "pmuludq", true, y, a2);
  const high = vectorX64X64Sse(self, "paddq", true, x2, y2);
  const high2 = shiftByNumber(self, "psllq", high, 32n);
  const low = vectorX64X64Sse(self, "pmuludq", true, a2, b2);
  return vectorX64X64Sse(self, "paddq", true, high2, low);
}

export function compare512Bits(self: DynRegisters, k: u8, e: Element, a: u32, b: u32): u32 {
  const letter2 = letter(e);
  const sign = e.isUnsigned ? "u" : "";
  let name: string;
  let conditions: Gc<i32[]>;
  const x = elementIsFloat(e);
  if (x) {
    name = `vcmp${floats(e)}`;
    conditions = [1, 14, 2, 13, 0, 4];
  } else {
    name = `vpcmp${sign}${utf8Of(letter2)}`;
    conditions = [1, 6, 2, 5, 0, 4];
  }
  const spread = e.size === 1 || e.size === 2 ? `vpmovm2${utf8Of(letter2)} %%k1,%0` : `vpternlog${utf8Of(letter2)} $255,%0,%0,%0{%%k1}{z}`;
  const condition = conditions[k - LEX_LT];
  const text = `=ro ${name} $${condition},%2,%1,%%k1; ${spread}`;
  return self.insn(V512, text, [a, b]);
}

export function x64Compare(self: DynRegisters, k: u8, e: Element, a: u32, b: u32): u32 {
  const ty = self.typeOf(a);
  const letter2 = letter(e);
  if (ty === V512) return compare512Bits(self, k, e, a, b);
  if (elementIsFloat(e)) {
    let a2: u32;
    let b2: u32;
    if (k === LEX_GT || k === GE) {
      a2 = b;
      b2 = a;
    } else {
      a2 = a;
      b2 = b;
    }
    const condition = COMPARE_TABLE_2[k - LEX_LT];
    return vectorX64X64Sse(self, `cmp${condition}${floats(e)}`, k >= LEX_EQ, a2, b2);
  }
  let n: u32;
  let isOpposite: boolean;
  if (k >= LEX_EQ) {
    n = vectorX64X64Sse(self, `pcmpeq${utf8Of(letter2)}`, true, a, b);
    isOpposite = k === LEX_NE;
  } else if (e.isUnsigned && e.size < 8) {
    const a2 = self.rereadable(a);
    const name = k === GE || k === LEX_LT ? "max" : "min";
    const n2 = vectorX64X64Sse(self, `p${name}u${utf8Of(letter2)}`, true, b, a2);
    n = vectorX64X64Sse(self, `pcmpeq${utf8Of(letter2)}`, true, n2, a2);
    isOpposite = k <= LEX_GT;
  } else {
    let a2: u32;
    let b2: u32;
    if (k === LEX_LT || k === GE) {
      a2 = b;
      b2 = a;
    } else {
      a2 = a;
      b2 = b;
    }
    if (e.isUnsigned) {
      const signs = signBits(self, ty, e);
      const next = bitwise(self, "xor", a2, signs);
      const next2 = bitwise(self, "xor", b2, signs);
      a2 = next;
      b2 = next2;
    }
    n = vectorX64X64Sse(self, `pcmpgt${utf8Of(letter2)}`, false, a2, b2);
    isOpposite = k >= LE;
  }
  if (isOpposite) return inverseOf(self, n);
  return n;
}

export function computeOnX64(self: DynRegisters, k: u8, e: Element, a: u32, b: u32): u32 | null {
  {
    switch (k) {
      case AMP: {
        return bitwise(self, "and", a, b);
      }
      case BAR: {
        return bitwise(self, "or", a, b);
      }
      case CARET: {
        return bitwise(self, "xor", a, b);
      }
    }
    if (elementIsFloat(e) && k < LEX_LT) {
      const name = COMPUTE_ON_X64_TABLE[k - STAR];
      const commutes = k === STAR || k === PLUS;
      return vectorX64X64Sse(self, `${name}${floats(e)}`, commutes, a, b);
    }
    if (!elementIsFloat(e) && !computesIntegers(self, e.size, self.typeOf(a))) return null;
  }
  let x: u32;
  switch (k) {
    case PLUS: {
      x = vectorX64X64Sse(self, `padd${utf8Of(letter(e))}`, true, a, b);
      break;
    }
    case MINUS: {
      x = vectorX64X64Sse(self, `psub${utf8Of(letter(e))}`, false, a, b);
      break;
    }
    case STAR: {
      x = multiply(self, e, a, b);
      break;
    }
    case LEX_SHL:
    case LEX_SHR: {
      const x2: u32 | null = shiftEach(self, k, e, a, b);
      if (x2 === null) return null;
      x = x2;
      break;
    }
    case 46:
    case 47:
    case 48:
    case 49:
    case 50:
    case 51: {
      x = x64Compare(self, k, e, a, b);
      break;
    }
    default: {
      return null;
    }
  }
  return x;
}

export function convertOnX64(self: DynRegisters, a: Element, b: Element, ty: u8, n: u32): u32 | null {
  const from = self.typeOf(n);
  const widest = Math.max(ty, from);
  const sign = a.isUnsigned || b.isUnsigned ? "u" : "";
  const whole = (e: Element): string => {
    if (e.size === 4) return "dq";
    return "qq";
  };
  const x = elementIsFloat(a);
  const x2 = elementIsFloat(b);
  if (!x && !x2 && !computesIntegers(self, b.size, ty)) return null;
  let name: string;
  if (!x && !x2) {
    const sign2 = a.isUnsigned ? ch("z") : ch("s");
    name = `pmov${utf8Of(sign2)}x${utf8Of(letter(a))}${utf8Of(letter(b))}`;
  } else if (x && x2) {
    name = `cvt${floats(a)}2${floats(b)}`;
  } else if (x && !x2) {
    name = `cvtt${floats(a)}2${sign}${whole(b)}`;
  } else {
    name = `cvt${sign}${whole(a)}2${floats(b)}`;
  }
  const integer = elementIsFloat(a) ? b : a;
  if (elementIsFloat(a) !== elementIsFloat(b) && (integer.size === 8 || integer.isUnsigned)) {
    const part = integer.size === 8 ? AVX512DQ : AVX512F;
    return hasAvx512(self, part, widest) ? self.insn(ty, `=r v${name} %1,%0`, [n]) : null;
  }
  const prefix = widest > V128 ? ch("v") : ch("~");
  const place = a.size <= b.size && sizeOf(widest) >= 16 ? ch("o") : ch("r");
  return self.insn(ty, `=${utf8Of(place)} ${utf8Of(prefix)}${name} %1,%0`, [n]);
}

export function splatOnX64(self: DynRegisters, ty: u8, mt: u8, scalar: u32): u32 {
  const size = sizeOf(mt);
  const features = self.featuresWith(ty);
  const letter = "bwdq".charCodeAt(log32(size));
  let toVector: string;
  let width: u32;
  if (mt === I64) {
    toVector = "movq";
    width = ch("q");
  } else {
    toVector = "movd";
    width = ch("k");
  }
  if (features.and(AVX2).isZero() && ty > V128) {
    const half = splatOnX64(self, V128, mt, scalar);
    return self.insn(ty, "=rsx vinsertf128 $1,%1,%t1,%0", [half]);
  }
  if (ty === V512 && size < 4 && features.and(AVX512BW).isZero()) {
    const half = splatOnX64(self, V256, mt, scalar);
    return self.insn(ty, "=rsy vinsertf64x4 $1,%1,%g1,%0", [half]);
  }
  let text: string;
  if (!features.and(AVX2).isZero()) {
    matched: {
      switch (mt) {
        case F32: {
          text = "=osd vbroadcastss %1,%0";
          break matched;
        }
        case F64: {
          if (ty > V128) {
            text = "=osq vbroadcastsd %1,%0";
            break matched;
          }
          text = "=osq vmovddup %1,%0";
          break matched;
        }
        case I32:
        case I64: {
          if (self.isLoad(scalar)) {
            const same = self.sameBits(scalar, mt + 2);
            return splatOnX64(self, ty, mt + 2, same);
          }
          break;
        }
      }
      text = `=rs${utf8Of(letter)} v${toVector} %${utf8Of(width)}1,%x0; vpbroadcast${utf8Of(letter)} %x0,%0`;
    }
  } else {
    let spread: string;
    switch (mt) {
      case F32: {
        return self.insn(ty, "=rsd ~pshufd $0,%1,%0", [scalar]);
      }
      case F64: {
        return self.insn(ty, "=osq ~movddup %1,%0", [scalar]);
      }
      case I8:
      case U8: {
        spread = "~punpcklbw %0,[%0,]%0; ~pshuflw $0,%0,%0; ~pshufd $0,%0,%0";
        break;
      }
      case I16:
      case U16: {
        spread = "~pshuflw $0,%0,%0; ~pshufd $0,%0,%0";
        break;
      }
      case I32: {
        spread = "~pshufd $0,%0,%0";
        break;
      }
      default: {
        spread = "~pshufd $68,%0,%0";
      }
    }
    text = `=rs${utf8Of(letter)} ~${toVector} %${utf8Of(width)}1,%0; ${spread}`;
  }
  return self.insn(ty, text, [scalar]);
}
