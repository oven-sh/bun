// Made by tools/from-rust/cc.sh.
import { ch, i64 } from "dough";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { repeated, utf8Of, zeros } from "../rust/buf.ts";
import { at4 } from "../rust/lists.ts";
import { log32 } from "../rust/integers.ts";
import { AMP, BAR, CARET } from "./constants.ts";
import { F64, GE, LE, LEX_EQ, LEX_GT, LEX_LT, LEX_NE, LEX_SHL, LEX_SHR } from "./constants-2.ts";
import { MINUS, PLUS, SLASH, STAR } from "./constants-3.ts";
import { V128 } from "./constants-4.ts";
import { DynRegisters } from "./abstract.ts";
import { Element } from "./records-2.ts";
import { MT_SIZE } from "./tables.ts";
import { elementIsFloat, elementSign } from "./vector.ts";

/** How many there are in a register of this type, and of what size. */
export function lanes(ty: u8, size: u32): string {
  return at4(ty === V128 ? ["16b", "8h", "4s", "2d"] : ["8b", "4h", "2s", "1d"], log32(size));
}

export function neon(self: DynRegisters, name: string, size: u32, a: u32, b: u32): u32 {
  const ty = self.typeOf(a);
  const t = lanes(ty, size);
  const flag = name === "add" || name === "orr" || name === "eor" ? "ca" : name === "sub" ? "a" : "";
  return self.insn(ty, `=rr${flag} ${name} %0.${t},%1.${t},%2.${t}`, [a, b]);
}

export function neon1(self: DynRegisters, name: string, size: u32, a: u32): u32 {
  const ty = self.typeOf(a);
  const t = lanes(ty, size);
  return self.insn(ty, `=r ${name} %0.${t},%1.${t}`, [a]);
}

export function shiftOnArm64(self: DynRegisters, k: u8, e: Element, a: u32, count: u32): u32 {
  const ty = self.typeOf(a);
  const sign = elementSign(e);
  const isLeft = k === LEX_SHL;
  const t = lanes(ty, e.size);
  let to: string;
  let from: string;
  let by: string;
  if (t === "1d") {
    to = "%d0";
    from = "%d1";
    by = "%dS";
  } else {
    to = `%${utf8Of(ch("0"))}.${t}`;
    from = `%${utf8Of(ch("1"))}.${t}`;
    by = `%${utf8Of(ch("S"))}.${t}`;
  }
  const number: i64 | null = self.numberIn(count);
  if (number === 0n) return a;
  if (number !== null && number >= 0n && number < i64(e.size) * 8n) {
    const name = isLeft ? "shl" : `${utf8Of(sign)}shr`;
    return self.insn(ty, `=r ${name} ${to},${from},#${number}`, [a]);
  }
  const negate = isLeft ? "" : "neg %S.16b,%S.16b\n";
  const text = `=rr dup %S.16b,%w2\n${negate}${utf8Of(sign)}shl ${to},${from},${by}`;
  return self.insn(ty, text, [a, count]);
}

export function computeOnArm64(self: DynRegisters, k: u8, e: Element, a: u32, b: u32): u32 | null {
  let a2: u32;
  let b2: u32;
  if (k === LEX_LT || k === LE) {
    a2 = b;
    b2 = a;
  } else {
    a2 = a;
    b2 = b;
  }
  const bytes = MT_SIZE[self.typeOf(a2)];
  const x = elementIsFloat(e);
  if (k === AMP) return neon(self, "and", 1, a2, b2);
  if (k === BAR) return neon(self, "orr", 1, a2, b2);
  if (k === CARET) {
    const x2: Bytes | null = self.bytesOfConstant(b2);
    if (x2 !== null && isSame(x2.subarray(0, bytes), repeated(255, 16).subarray(0, bytes))) return neon1(self, "mvn", 1, a2);
  }
  if (k === CARET) return neon(self, "eor", 1, a2, b2);
  let name: string;
  if (k === PLUS && x) {
    name = "fadd";
  } else if (k === MINUS && x) {
    name = "fsub";
  } else if (k === STAR && x) {
    name = "fmul";
  } else if (k === SLASH && x) {
    name = "fdiv";
  } else if ((k === LEX_LT || k === LEX_GT) && x) {
    name = "fcmgt";
  } else if ((k === LE || k === GE) && x) {
    name = "fcmge";
  } else if (x) {
    name = "fcmeq";
  } else if (k === PLUS) {
    name = "add";
  } else {
    if (k === MINUS) {
      const x2: Bytes | null = self.bytesOfConstant(a2);
      if (x2 !== null && isSame(x2, zeros(64))) return neon1(self, "neg", e.size, b2);
    }
    if (k === MINUS) {
      name = "sub";
    } else if (k === STAR && e.size < 8) {
      name = "mul";
    } else if (k === LEX_SHL) {
      name = "ushl";
    } else {
      if (k === LEX_SHR) {
        const b3 = neon1(self, "neg", e.size, b2);
        const name2 = e.isUnsigned ? "ushl" : "sshl";
        return neon(self, name2, e.size, a2, b3);
      }
      if ((k === LEX_LT || k === LEX_GT) && e.isUnsigned) {
        name = "cmhi";
      } else if ((k === LE || k === GE) && e.isUnsigned) {
        name = "cmhs";
      } else if (k === LEX_LT || k === LEX_GT) {
        name = "cmgt";
      } else if (k === LE || k === GE) {
        name = "cmge";
      } else if (k === LEX_EQ || k === LEX_NE) {
        name = "cmeq";
      } else {
        return null;
      }
    }
  }
  const n = neon(self, name, e.size, a2, b2);
  return k === LEX_NE ? neon1(self, "mvn", 1, n) : n;
}

export function convertOnArm64(self: DynRegisters, a: Element, b: Element, ty: u8, n: u32): u32 | null {
  const sign = a.isUnsigned || b.isUnsigned ? ch("u") : ch("s");
  const x2 = elementIsFloat(a);
  const x3 = elementIsFloat(b);
  let x: u32;
  if (!x2 && !x3) {
    const sign2 = elementSign(a);
    let size: u32 = a.size;
    let text: string = "=r ";
    let from: u32 = ch("1");
    while (size < b.size) {
      const narrow = lanes(F64, size);
      const wide = lanes(V128, size * 2);
      text += `${utf8Of(sign2)}xtl %0.${wide},%${utf8Of(from)}.${narrow}\n`;
      size = size * 2;
      from = ch("0");
    }
    x = self.insn(ty, text, [n]);
  } else if (x2 && x3 && a.size < b.size) {
    x = self.insn(ty, "=r fcvtl %0.2d,%1.2s", [n]);
  } else if (x2 && x3) {
    x = self.insn(ty, "=r fcvtn %0.2s,%1.2d", [n]);
  } else {
    if (a.size !== b.size) return null;
    if (x2 && !x3) {
      x = neon1(self, `fcvtz${utf8Of(sign)}`, a.size, n);
    } else {
      x = neon1(self, `${utf8Of(sign)}cvtf`, a.size, n);
    }
  }
  return x;
}
