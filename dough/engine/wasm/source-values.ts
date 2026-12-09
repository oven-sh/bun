"use dough";
import { floatOf, int } from "dough";
import { isRef, MemArg, Prefix, T, Validator } from "./front.ts";
import type { ValType } from "./front.ts";

/** How an access to memory is kept within it. */
export const enum Bounds {
  /** It is compared with the length. */
  Compare,
  /** The size is a power of two, and the upper bits of the address are dropped. */
  Mask,
  /** All that 32 bits can address is there. */
  Reserve,
}

/** What lies beyond the part that is addressed, for offsets. */
export const SLACK = 65536;

export function typeName(t: ValType): string {
  return isRef(t) ? "unknown" : ["i32", "u64", "raw32", "raw64", "u64x2"][-1 - t];
}

export function zeroOf(t: ValType): string {
  return isRef(t) ? "null" : t === T.I64 ? "0n" : t === T.V128 ? "u64x2(0n, 0n)" : "0";
}

/** As it is in a register of the interpreter. */
export function toWord(t: ValType, x: string): string {
  return t === T.I32 ? `u64(${x} >>> 0)` : t === T.I64 ? x : t === T.F32 ? `u64(bitsOf32(${x}))` : `bitsOf(${x})`;
}

export function fromWord(t: ValType, x: string): string {
  return t === T.I32 ? `signed(${x})` : t === T.I64 ? x : t === T.F32 ? `rawOf32(low(${x}))` : `rawOf(${x})`;
}

/** An expression that does nothing, cannot fail and depends on local variables only. It needs no parentheses. */
export class Term implements Value {
  constructor(
    readonly text: string,
    readonly type: ValType,
    /** `bitOf` each local variable, and `RESULTS` for those that blocks leave their results in. */
    readonly reads: i32,
    readonly size: int,
    /** It is a `boolean`. */
    readonly isTest: boolean,
  ) {}
}

export const RESULTS = 1 << 31;

export function bitOf(local: u32): i32 {
  return 1 << local % 31;
}

const LARGEST_TERM = 12;
const COMPARISONS = ["===", "!==", "<", "<", ">", ">", "<=", "<=", ">=", ">="];
const FLOAT_COMPARISONS = ["", "", "<", ">", "<=", ">="];
/** From 0x67 on. `a` and `b` stand for the operands. What begins with ! can trap. */
const FORMS = [
  "Math.clz32(a)|ctz64(u64(a >>> 0) ¦ 0x100000000n)|popcount64(u64(a >>> 0))|(a + b) ¦ 0|(a - b) ¦ 0|Math.imul(a, b)|!divS32(a, b)",
  "!divU32(a >>> 0, b >>> 0) ¦ 0|!remS32(a, b)|!remU32(a >>> 0, b >>> 0) ¦ 0|a & b|a ¦ b|a ^ b|a << b|a >> b|(a >>> b) ¦ 0",
  "rotl32(a >>> 0, b & 31) ¦ 0|rotl32(a >>> 0, (0 - b) & 31) ¦ 0",
  "u64(clz64(a))|u64(ctz64(a))|u64(popcount64(a))|wrapU64(a + b)|wrapU64(a - b)|wrapU64(a * b)|!divS64(a, b)|!divU64(a, b)|!remS64(a, b)",
  "!remU64(a, b)|a & b|a ¦ b|a ^ b|wrapU64(a << (b & 63n))|shiftRightSigned(a, b)|a >> (b & 63n)|rotl64(a, low(b) & 63)|rotl64(a, (0 - low(b)) & 63)",
  "rawOf32(bitsOf32(a) & 0x7fffffff)|rawOf32((bitsOf32(a) ^ 0x80000000) >>> 0)|Math.fround(Math.ceil(numberOf(+a)))",
  "Math.fround(Math.floor(numberOf(+a)))|Math.fround(Math.trunc(numberOf(+a)))|Math.fround(nearest(numberOf(+a)))|Math.fround(rawSqrt(+a))",
  "Math.fround(a + b)|Math.fround(a - b)|Math.fround(a * b)|Math.fround(a / b)|Math.fround(Math.min(numberOf(+a), numberOf(+b)))",
  "Math.fround(Math.max(numberOf(+a), numberOf(+b)))|rawOf32(((bitsOf32(a) & 0x7fffffff) ¦ (bitsOf32(b) & 0x80000000)) >>> 0)",
  "rawOf(bitsOf(a) & 0x7fffffffffffffffn)|rawOf(bitsOf(a) ^ 0x8000000000000000n)|Math.ceil(numberOf(a))|Math.floor(numberOf(a))",
  "Math.trunc(numberOf(a))|nearest(numberOf(a))|rawSqrt(a)|a + b|a - b|a * b|a / b|Math.min(numberOf(a), numberOf(b))",
  "Math.max(numberOf(a), numberOf(b))|rawOf((bitsOf(a) & 0x7fffffffffffffffn) ¦ (bitsOf(b) & 0x8000000000000000n))",
  "signed(a)|!truncS32(+a)|!truncU32(+a) ¦ 0|!truncS32(a)|!truncU32(a) ¦ 0|extended(a)|u64(a >>> 0)",
  "!truncS64(+a)|!truncU64(+a)|!truncS64(a)|!truncU64(a)",
  "Math.fround(a)|Math.fround(a >>> 0)|f32OfS64(a)|f32OfU64(a)|Math.fround(a)|asRaw(a)|asRaw(a >>> 0)|Number(wrapI64(a))|Number(a)|+a",
  "bitsOf32(a) ¦ 0|bitsOf(a)|rawOf32(a >>> 0)|rawOf(a)",
  "(a << 24) >> 24|(a << 16) >> 16|extended((signed(a) << 24) >> 24)|extended((signed(a) << 16) >> 16)|extended(signed(a))",
]
  .join("|")
  .split("|")
  .map(form => form.replaceAll("¦", "|"));
const SATURATING = ["saturateS32(a)", "saturateU32(a) | 0", "saturateS64(a)", "saturateU64(a)"];
/** From 0x28 on. `p` stands for the address. */
export const ACCESSES = [
  "load32(M, p) | 0;load64(M, p);rawOf32(load32(M, p));rawOf(load64(M, p));(M[p] << 24) >> 24;M[p];(load16(M, p) << 16) >> 16;load16(M, p)",
  "extended((M[p] << 24) >> 24);u64(M[p]);extended((load16(M, p) << 16) >> 16);u64(load16(M, p));extended(load32(M, p) | 0);u64(load32(M, p))",
  "store32(M, p, a >>> 0);store64(M, p, a);store32(M, p, bitsOf32(a));store64(M, p, bitsOf(a));M[p] = a;store16(M, p, a & 0xffff)",
  "M[p] = low(a);store16(M, p, low(a) & 0xffff);store32(M, p, low(a))",
]
  .join(";")
  .split(";");
const NEUTRAL = "asRaw(1) asRaw(-1) rawOf(0n) rawOf(9223372036854775808n) rawOf32(0) rawOf32(2147483648) rawOf32(1065353216) rawOf32(3212836864)".split(" ");
export const SIZES = "48481122112244484812124";

function isWordPart(c: string): boolean {
  return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9");
}

/** Puts them in the place of the letters that stand alone. */
export function filled(form: string, a: string, b: string, p: string): string {
  let text = "";
  for (let i = 0; i < form.length; i++) {
    const c = form[i];
    const isAlone = !isWordPart(form.charAt(i - 1)) && !isWordPart(form.charAt(i + 1));
    text += !isAlone ? c : c === "a" ? a : c === "b" ? b : c === "p" ? p : c;
  }
  return text;
}

/** Of `a`, and of `b` if there are two. What begins with ! can trap, and what begins with ? is a `boolean`. */
export function numericForm(op: u32): string {
  if (op >= Prefix.Misc) return filled(SATURATING[((op & 7) >> 2) * 2 + (op & 1)], (op & 2) === 0 ? "+a" : "a", "", "");
  if (op >= 0x67) return FORMS[op - 0x67];
  if (op === 0x45 || op === 0x50) return op === 0x45 ? "?a === 0" : "?a === 0n";
  const which = op < 0x50 ? op - 0x46 : op < 0x5b ? op - 0x51 : (op - 0x5b) % 6;
  const isSigned = (which & 1) === 0;
  if (op >= 0x5b) return which > 1 ? `?a ${FLOAT_COMPARISONS[which]} b` : `?${which === 0 ? "" : "!"}rawEquals(+a, +b)`;
  if (which > 1 && op < 0x50 && !isSigned) return `?a >>> 0 ${COMPARISONS[which]} b >>> 0`;
  return which > 1 && op > 0x50 && isSigned ? `?wrapI64(a) ${COMPARISONS[which]} wrapI64(b)` : `?a ${COMPARISONS[which]} b`;
}

/** A C compiler leaves out what changes no number, but a NaN has to come out quiet. */
export function quiet(form: string, result: ValType): string {
  return (result === T.F32 ? "quiet32(" : "quiet64(") + form + ")";
}

function floatLiteral(bits: u64): string {
  const x = floatOf(bits);
  return Number.isFinite(x) && x !== 0 ? `asRaw(${x})` : `rawOf(${bits}n)`;
}

/** What is on the stack, and the instructions that compute. */
export abstract class SourceValues extends Validator {
  readonly lines: string[] = [];
  readonly stack: Term[] = [];
  private names = 0;
  bounds = Bounds.Compare;
  mask: u32 = 0;
  usesMemory = false;
  leavesMemory = false;

  /** For what has no form of its own. */
  abstract onSlowAccess(op: u32, at: MemArg, lane: u8, inputs: u32, outputs: u32): void;

  say(line: string): void {
    this.lines.push(line);
  }

  fresh(prefix: string): string {
    return prefix + this.names++;
  }

  valueOf(t: Term): string {
    return t.isTest ? `(${t.text} ? 1 : 0)` : t.text;
  }

  take(): string {
    return this.valueOf(this.stack.pop()!);
  }

  takeTest(): string {
    const t = this.stack.pop()!;
    return t.isTest ? t.text : `(${t.text} !== 0)`;
  }

  takeAll(count: int): string[] {
    return this.stack.splice(this.stack.length - count).map(t => this.valueOf(t));
  }

  holdName(name: string, type: ValType, reads: i32): void {
    this.stack.push(new Term(name, type, reads, 1, false));
  }

  named(text: string, type: ValType): string {
    const name = this.fresh("t");
    this.say(`const ${name}: ${typeName(type)} = ${text};`);
    return name;
  }

  /** It is computed here and now. */
  hold(text: string, type: ValType): void {
    this.holdName(this.named(text, type), type, 0);
  }

  /** Those that `is` picks are computed here and now. */
  settle(from: int, is: (t: Term) => boolean): void {
    for (let i = from; i < this.stack.length; i++) {
      const t = this.stack[i];
      if (is(t)) this.stack[i] = new Term(this.named(this.valueOf(t), t.type), t.type, 0, 1, false);
    }
  }

  /** Of the `count` on top. */
  combine(count: int, text: string, type: ValType, isTest: boolean): void {
    let reads = 0;
    let size = 1;
    for (const t of this.stack.splice(this.stack.length - count)) {
      reads |= t.reads;
      size += t.size;
    }
    this.stack.push(new Term(`(${text})`, type, reads, size, isTest));
    if (size > LARGEST_TERM) this.settle(this.stack.length - 1, t => true);
  }

  below(i: int): Term {
    return this.stack[this.stack.length - 1 - i];
  }

  onConst(type: ValType, low: u64, high: u64): void {
    if (type === T.I32) this.holdName((int(low) | 0) < 0 ? `(${int(low) | 0})` : `${low}`, type, 0);
    else if (type === T.I64) this.holdName(`u64(${low}n)`, type, 0);
    else if (type === T.F32) this.holdName(`rawOf32(${low})`, type, 0);
    else this.holdName(type === T.F64 ? floatLiteral(low) : `u64x2(${low}n, ${high}n)`, type, 0);
  }

  onRetype(type: ValType): void {}

  onDrop(): void {
    this.stack.pop();
  }

  onSelect(): void {
    const c = this.below(0);
    const test = c.isTest ? c.text : c.text + " !== 0";
    this.combine(3, `${test} ? ${this.valueOf(this.below(2))} : ${this.valueOf(this.below(1))}`, this.below(1).type, false);
  }

  private apply(form: string, count: int, result: ValType): void {
    const text = filled(form, this.valueOf(this.below(count - 1)), this.valueOf(this.below(0)), "");
    if (!form.startsWith("!")) return this.combine(count, text, result, false);
    this.stack.length -= count;
    this.hold(text.slice(1), result);
  }

  private isNeutral(t: Term): boolean {
    return NEUTRAL.includes(t.text);
  }

  onUnary(op: u32, result: ValType): void {
    const a = this.below(0);
    if (op === 0xb6 && a.text.startsWith("(+")) return this.apply(quiet(FORMS[op - 0x67], result), 1, result);
    if (op === 0x45) return this.combine(1, a.isTest ? "!" + a.text : a.text + " === 0", result, true);
    if (op === 0x50) return this.combine(1, a.text + " === 0n", result, true);
    this.apply(numericForm(op), 1, result);
  }

  onBinary(op: u32, result: ValType): void {
    const isArithmetic = (op >= 0x92 && op <= 0x95) || (op >= 0xa0 && op <= 0xa3);
    if (isArithmetic && (this.isNeutral(this.below(0)) || this.isNeutral(this.below(1)))) return this.apply(quiet(FORMS[op - 0x67], result), 2, result);
    if (op >= 0x67) return this.apply(FORMS[op - 0x67], 2, result);
    const [a, b] = [this.valueOf(this.below(1)), this.valueOf(this.below(0))];
    this.combine(2, filled(numericForm(op).slice(1), a, b, ""), result, true);
  }

  /** Where `size` bytes can be got at. */
  place(base: string, offset: u64, size: int): string {
    const p = this.fresh("p");
    this.usesMemory = true;
    const isNear = offset < 65000n && this.bounds !== Bounds.Compare;
    if (isNear) this.say(`const ${p} = ${this.bounds === Bounds.Mask ? `(${base} & ${this.mask})` : `(${base} >>> 0)`} + ${offset};`);
    else if (this.bounds === Bounds.Mask) this.say(`const ${p} = (${base} + ${offset}) & ${this.mask};`);
    if (isNear || this.bounds === Bounds.Mask) return p;
    this.say(`const ${p} = (${base} >>> 0) + ${offset};`);
    this.say(`if (${p} + ${size} > M.length) break outside;`);
    this.leavesMemory = true;
    return p;
  }

  isPlain(at: MemArg): boolean {
    return at.memory === 0 && !this.m.memories[0].is64 && !this.m.memories[0].isShared;
  }

  onLoad(op: u32, result: ValType, at: MemArg): void {
    if (!this.isPlain(at)) return this.onSlowAccess(op, at, 0, 1, 1);
    const p = this.place(this.take(), at.offset, SIZES.charCodeAt(op - 0x28) - 48);
    this.hold(filled(ACCESSES[op - 0x28], "", "", p), result);
  }

  onStore(op: u32, at: MemArg): void {
    if (!this.isPlain(at)) return this.onSlowAccess(op, at, 0, 2, 0);
    const value = this.take();
    const p = this.place(this.take(), at.offset, SIZES.charCodeAt(op - 0x28) - 48);
    this.say(filled(ACCESSES[op - 0x28], value, "", p) + ";");
  }
}
