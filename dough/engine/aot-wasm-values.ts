"use dough";
import { floatOf, int, u64 } from "dough";
import { Form, Forms, Writer } from "./aot-wasm-forms.ts";
import { Block, Ins, Op, Var, VK } from "../compiler/ir.ts";
import { FARTHEST } from "../compiler/landing.ts";
import { TK, Type } from "../compiler/types.ts";
import { ACCESSED, isRef, isTight, MemArg, Module, NUMERIC, Prefix, slotsOf, T, Validator } from "./wasm/front.ts";
import type { ValType } from "./wasm/front.ts";
import { AS_IT_IS, Instead, shifted, shuffled } from "./wasm/braid-lanes.ts";
import { Op as Case } from "./wasm/ops.ts";
import { bytesAccessed } from "./wasm/simd.ts";
import { ACCESSES, fromWord, numericForm, quiet, SIZES, toWord, typeName, zeroOf } from "./wasm/source-values.ts";

const ADDRESS = "Int<0, 8589934590>";
const NEUTRAL = [0x3ff0000000000000n, 0xbff0000000000000n, 0n, 0x8000000000000000n, 0x80000000n, 0x3f800000n, 0xbf800000n];
export const HIDDEN = ["one", "minusOne", "zero", "minusZero", "minusZero32", "one32", "minusOne32"];

/** The forms that are found by a number */
export class Usual {
  private readonly numeric = new Map<int, Form>();
  private readonly accesses = new Map<int, Form>();
  private readonly words = new Map<int, Form>();
  /** By `-1 - T`, and then of references: any, and those that are tight */
  readonly types: Type[];
  readonly instance: Type;
  readonly place: Type;
  readonly nothing: Type;

  constructor(readonly forms: Forms) {
    const { params, ret } = forms.make("(a: i32, b: u64, c: raw32, d: raw64, e: u64x2, f: unknown, s: Struct, m: Instance, k: u16): void {}").fn, all = params.map(v => v.type);
    this.nothing = ret!;
    this.types = all.slice(0, 7);
    this.instance = all[7];
    this.place = all[8];
  }

  typeOf(t: ValType): Type {
    return this.types[isTight(t) ? 6 : isRef(t) ? 5 : -1 - t];
  }

  private remembered(where: Map<int, Form>, key: int, make: () => Form): Form {
    let form = where.get(key);
    if (form === undefined) where.set(key, (form = make()));
    return form;
  }

  computing(op: u32, result: ValType, isQuiet: boolean): Form {
    return this.remembered(this.numeric, isQuiet ? -op : op, () => {
      const at = (op - 0x45) * 3, text = numericForm(op);
      const given = typeName(op >= Prefix.Misc ? ((op & 2) === 0 ? T.F32 : T.F64) : 48 - NUMERIC.charCodeAt(at + 1));
      const parameters = op < Prefix.Misc && NUMERIC[at] === "2" ? `a: ${given}, b: ${given}` : `a: ${given}`;
      if (text.startsWith("?")) return this.forms.giving(parameters, "boolean", text.slice(1));
      return this.forms.giving(parameters, typeName(result), isQuiet ? quiet(text, result) : text.startsWith("!") ? text.slice(1) : text);
    });
  }

  hidden(t: ValType, which: int): Form {
    return this.forms.giving("m: Instance", typeName(t), fromWord(t, "m." + HIDDEN[which]));
  }

  accessing(op: u32, lane: u8, size: int, stores: boolean): Form {
    return this.remembered(this.accesses, op * 16 + lane, () => {
      const isVector = op >= Prefix.Simd, type = typeName(isVector ? T.V128 : 48 - ACCESSED.charCodeAt((op - 0x28) * 2));
      const what = isVector ? `${stores ? "stored" : "loaded"}(M, p, ${op - Prefix.Simd}, ${lane}, a)` : ACCESSES[op - 0x28];
      const head = `(M: Lasting<Uint8Array>, p: ${ADDRESS}${stores || isVector ? ", a: " + type : ""}): ${stores ? "void" : type}`;
      return this.forms.of(`${head} {\nif (p + ${size} > M.length) outOfBounds();\n${stores ? "" : "return "}${what};\n}`);
    });
  }

  /** What lies in the memory, by the number of bytes */
  lying(size: int, isSigned: boolean): Type {
    const ts = this.forms.p.types, count = 2 ** (8 * size);
    return size === 16 ? this.types[4] : size === 8 ? ts.u64 : isSigned ? ts.range(-count / 2, count / 2 - 1) : ts.range(0, count - 1);
  }

  toWord(t: ValType): Form {
    return this.remembered(this.words, t, () => this.forms.giving("a: " + typeName(t), "u64", toWord(t, "a")));
  }

  fromWord(t: ValType): Form {
    return this.remembered(this.words, -t, () => this.forms.giving("a: u64", typeName(t), fromWord(t, "a")));
  }
}

export function nameOf(t: ValType): string {
  return isTight(t) ? "Struct" : typeName(t);
}

/** What has been found of an address */
class Checked {
  /** So many bytes from there on are in the memory. */
  reach: number = 0;
  /** It adds that number. */
  sum: Ins | null = null;
  /** How much had happened by then that remains if there is a trap */
  effects = 0;
  uses = 0;
  constructor(
    readonly base: Var,
    readonly unsigned: Var,
  ) {}
}

/** What a reference has been found to be */
export class Cast {
  constructor(
    readonly of: Var,
    readonly is: Var,
    /** In so many blocks */
    readonly level: int,
    /** It has so many references at least. */
    public count: int = 0,
  ) {}
}

const MOST_CHECKED = 12;
/** The certifier does not look back for ever. */
const MOST_USES = 32;

/** What a function has in common with those that are put in the place of its calls */
export class Common {
  memoryBytes: Var | null = null;
  usesMemory = false;
  effects = 0;
  /** On the only way that leads here */
  readonly checked: Checked[] = [];
  /** On all ways that lead here */
  casts: Cast[] = [];
  level = 0;
  /** It begins with a look at the stack. */
  isGuarded = false;
  fixedBase: Var | null = null;
  /** What is to be restored when an exception is caught */
  state: Var[] = [];

  constructor(
    readonly w: Writer,
    /** It is set at the beginning, unless it is the first parameter. */
    readonly instance: Var,
    /** No test is left out. */
    readonly isWary: boolean,
    readonly isFar: boolean,
  ) {}
}

/** What is on the stack, and the instructions that compute. A comparison leaves a `boolean`. */
export abstract class ValueWriter extends Validator {
  readonly w: Writer;
  readonly forms: Forms;
  readonly stack: Var[] = [];
  readonly instance: Var;
  /** The variables of the function are numbered from there on. */
  firstLocal = 0;
  private readonly neutral = new Map<Var, int>();
  /** If they are NaN, they are quiet. */
  private readonly computed = new Set<Var>();
  /** Of the last vector that is a constant */
  private halves: u64[] = [];
  private readonly promoted = new Set<Var>();

  constructor(
    m: Module,
    readonly usual: Usual,
    readonly all: Common,
  ) {
    super(m, 0, 0);
    this.forms = usual.forms;
    this.w = all.w;
    this.instance = all.instance;
  }

  value(form: string, args: Var[]): Var {
    return this.apply(this.forms.of(form), args)!;
  }

  do(form: string, args: Var[]): void {
    this.all.effects++;
    this.apply(this.forms.of(form), args);
  }

  apply(form: Form, args: Var[]): Var | null {
    if (form.fn.blocks.length > 1) this.all.effects++;
    if (!form.hasOneWay) this.all.checked.length = 0;
    return this.w.use(form, args);
  }

  /** At a block to which there can be several ways */
  arrive(at: Block): void {
    this.all.checked.length = 0;
    this.w.begin(at);
  }

  u32Of(n: number): Var {
    return this.w.number(this.forms.p.types.u32, n);
  }

  word(n: u64): Var {
    return this.forms.p.constant(this.usual.types[1], 0, String(n));
  }

  asValue(v: Var): Var {
    return v.type.kind === TK.Bool ? this.value("(a: boolean): i32 {\nreturn bitOf(a);\n}", [v]) : v;
  }

  take(): Var {
    return this.asValue(this.stack.pop()!);
  }

  takeAll(count: int): Var[] {
    return this.stack.splice(this.stack.length - count).map(v => this.asValue(v));
  }

  /** The opposite of the test on top */
  takeFailure(): Var {
    const v = this.stack.pop()!;
    return v.type.kind === TK.Bool ? this.w.opposite(v) : this.w.isZero(v);
  }

  takeTest(): Var {
    const v = this.stack.pop()!;
    return v.type.kind === TK.Bool ? v : this.w.opposite(this.w.isZero(v));
  }

  variable(i: u32): Var {
    return this.w.vars[this.firstLocal + i];
  }

  isVariable(v: Var): boolean {
    return v.id >= this.firstLocal && v.id < this.firstLocal + this.locals.length;
  }

  /** What is on the stack does not change with the variables any more. */
  settle(): void {
    for (let i = 0; i < this.stack.length; i++) if (this.isVariable(this.stack[i])) this.stack[i] = this.w.copy(this.stack[i]);
  }

  zero(t: ValType): Var {
    if (t === T.I32 || t === T.I64) return t === T.I32 ? this.w.number(this.usual.types[0], 0) : this.word(0n);
    const made = this.w.use(this.forms.giving("", typeName(t), zeroOf(t)), [])!;
    if (isRef(t)) this.w.nulls.add(made);
    return made;
  }

  onConst(type: ValType, low: u64, high: u64): void {
    if (type === T.I32) return void this.stack.push(this.w.number(this.usual.types[0], int(low & 0xffffffffn) | 0));
    if (type === T.I64) return void this.stack.push(this.word(low));
    if (type === T.V128) this.halves = [low, high];
    if (type === T.V128) return void this.stack.push(this.value("(a: u64, b: u64): u64x2 {\nreturn u64x2(a, b);\n}", [this.word(low), this.word(high)]));
    const isPlain = type === T.F64 && Number.isFinite(floatOf(low)) && floatOf(low) !== 0;
    const made = isPlain ? this.w.number(this.usual.types[3], floatOf(low)) : this.w.use(this.usual.fromWord(type), [this.word(low)])!;
    if (NEUTRAL.includes(low)) this.neutral.set(made, NEUTRAL.indexOf(low));
    this.stack.push(made);
  }

  onLocalGet(i: u32): void {
    this.stack.push(this.variable(i));
  }

  onLocalSet(i: u32, keeps: boolean): void {
    const value = this.take(), v = this.variable(i);
    for (let k = 0; k < this.stack.length; k++) if (this.stack[k] === v) this.stack[k] = this.w.copy(v);
    const checked = this.all.checked, made = this.w.origin(value);
    for (let k = checked.length - 1; k >= 0 && value !== v; k--) if (checked[k].base === v) checked.splice(k, 1);
    if (this.all.casts.length > 0 && value !== v) this.passCasts(value, v);
    if (made !== null && made.handler === null && value.type === v.type && !this.w.nulls.has(value)) {
      made.dst = v;
      this.w.vars.pop();
    } else {
      this.w.move(v, value);
    }
    if (keeps) this.stack.push(v);
  }

  private passCasts(from: Var, to: Var): void {
    const others = this.all.casts.filter(c => c.of !== to);
    this.all.casts = [...others, ...others.filter(c => c.of === from).map(c => new Cast(to, c.is, this.all.level, c.count))];
  }

  onDrop(): void {
    this.stack.pop();
  }

  onSelect(): void {
    const test = this.stack.pop()!, [a, b] = this.takeAll(2), w = this.w;
    this.stack.push(test);
    const result = w.variable(this.usual.typeOf(this.types[this.types.length - 1])), ways = [w.block(), w.block()], after = w.block();
    w.branch(this.takeTest(), ways[0], ways[1]);
    for (let i = 0; i < 2; i++) {
      w.begin(ways[i]);
      w.move(result, i === 0 ? a : b);
      w.jump(after);
    }
    this.arrive(after);
    this.stack.push(result);
  }

  onUnary(op: u32, result: ValType): void {
    if (op === 0x45) return void this.stack.push(this.takeFailure());
    const a = this.take(), made = this.apply(this.usual.computing(op, result, op === 0xb6 && this.promoted.has(a)), [a])!;
    if (op === 0xbb) this.promoted.add(made);
    this.stack.push(made);
  }

  onBinary(op: u32, result: ValType): void {
    const given = this.takeAll(2), isArithmetic = (op >= 0x92 && op <= 0x95) || (op >= 0xa0 && op <= 0xa3);
    const mayVanish = isArithmetic && given.some(v => this.neutral.has(v)) && !given.some(v => this.computed.has(v));
    const seen = mayVanish ? given.map(v => (this.neutral.has(v) ? this.apply(this.usual.hidden(result, this.neutral.get(v)!), [this.instance])! : v)) : given;
    const made = this.apply(this.usual.computing(op, result, false), seen)!;
    if (isArithmetic) this.computed.add(made);
    this.stack.push(made);
  }

  // ── memory ──

  bytesOfMemory(): Var {
    this.all.usesMemory = true;
    return (this.all.memoryBytes ??= this.w.variable(this.forms.of(VIEW).fn.ret!));
  }

  /** It may have grown. */
  lookAgain(): void {
    this.all.checked.length = 0;
    if (this.m.memories.length === 0) return;
    const M = (this.all.memoryBytes ??= this.w.variable(this.forms.of(VIEW).fn.ret!));
    const made = this.value(VIEW, [this.instance]);
    this.w.origin(made)!.dst = M;
    this.w.vars.pop();
  }

  dropIdleLooks(): void {
    if (!this.all.usesMemory && this.all.memoryBytes !== null) for (const b of this.w.blocks) b.ins = b.ins.filter(ins => ins.dst !== this.all.memoryBytes);
  }

  private place(base: Var, offset: number, size: int): Var {
    let known = this.all.checked.findLast(c => c.base === base);
    if (known === undefined || ++known.uses > MOST_USES || this.all.isWary) {
      known = new Checked(base, base.kind === VK.Const ? this.u32Of(0) : this.value("(a: i32): u32 {\nreturn a >>> 0;\n}", [base]));
      if (this.all.checked.push(known) > MOST_CHECKED) this.all.checked.shift();
    }
    const reach = this.w.number(this.forms.p.types.int, offset + size);
    if (offset + size > known.reach && known.sum !== null && known.effects === this.all.effects) {
      known.sum.b = reach;
    } else if (offset + size > known.reach) {
      const from = this.w.here;
      this.w.use(this.forms.of("(M: Lasting<Uint8Array>, a: u32, b: Int<0, 8589934606>): void {\nif (a + b > M.length) outOfBounds();\n}"), [this.bytesOfMemory(), known.unsigned, reach]);
      known.sum = from.ins.findLast(ins => ins.b === reach) ?? null;
      known.effects = this.all.effects;
    }
    known.reach = Math.max(known.reach, offset + size);
    if (base.kind === VK.Const) return this.w.number(this.forms.p.types.int, offset);
    return offset === 0 ? known.unsigned : this.value(`(a: u32, b: u32): ${ADDRESS} {\nreturn a + b;\n}`, [known.unsigned, this.u32Of(offset)]);
  }

  private touch(op: u32, lane: u8, at: MemArg, size: int, value: Var | null, stores: boolean): void {
    const form = this.usual.accessing(op, lane, size, stores), given = this.take(), isFixed = given.kind === VK.Const;
    const p = this.place(isFixed ? (this.all.fixedBase ??= given) : given, Number(at.offset) + (isFixed ? given.num >>> 0 : 0), size);
    const args = value === null ? [this.bytesOfMemory(), p] : [this.bytesOfMemory(), p, value];
    const made = form.hasTail ? this.w.tailOf(form, args) : this.w.use(form, args);
    if (!form.hasTail) this.all.checked.length = 0;
    if (stores) this.all.effects++;
    else this.stack.push(made!);
  }

  private touchFar(there: Type, at: MemArg, value: Var | null, result: Type | null): Var | null {
    const base = this.take(), ins = this.w.put(Op.Prim, result === null ? null : this.w.fresh(result), null);
    ins.name = value === null ? "readFar" : "writeFar";
    ins.ty = there;
    ins.args = value === null ? [base, this.u32Of(Number(at.offset))] : [base, this.u32Of(Number(at.offset)), value];
    return ins.dst;
  }

  private loadFar(op: u32, result: ValType, at: MemArg): Var {
    const type = this.usual.typeOf(result), isSigned = (op & 1) === 0, there = op < 0x2c ? type : this.usual.lying(SIZES.charCodeAt(op - 0x28) - 48, isSigned);
    if (op < 0x30) return this.touchFar(there, at, null, type)!;
    if (isSigned) return this.value("(a: i32): u64 {\nreturn extended(a);\n}", [this.touchFar(there, at, null, this.usual.types[0])!]);
    return this.value("(a: u32): u64 {\nreturn u64(a);\n}", [this.touchFar(there, at, null, this.forms.p.types.u32)!]);
  }

  private storeFar(op: u32, at: MemArg): void {
    const given = this.take(), value = op < 0x3c ? given : this.value("(a: u64): u32 {\nreturn low(a);\n}", [given]);
    this.touchFar(op < 0x3a ? this.usual.types[op - 0x36] : this.usual.lying(SIZES.charCodeAt(op - 0x28) - 48, false), at, value, null);
  }

  private accessFar(op: u32, at: MemArg, lane: u8, x: Var, stores: boolean): void {
    const size = bytesAccessed(op), there = this.usual.lying(size, false), isWide = size >= 8;
    if (stores) {
      const part = size === 16 ? x : this.value(`(x: u64x2): u64 {\nreturn extracted(${op & 3}, x, ${lane});\n}`, [x]);
      return void this.touchFar(there, at, isWide ? part : this.value("(a: u64): u32 {\nreturn low(a);\n}", [part]), null);
    }
    const found = this.touchFar(there, at, null, isWide ? there : this.forms.p.types.u32)!;
    if (size === 16) return void this.stack.push(found);
    const word = isWide ? found : this.value("(a: u32): u64 {\nreturn u64(a);\n}", [found]);
    this.stack.push(this.value(`(x: u64x2, a: u64): u64x2 {\nreturn spread(${op}, ${lane}, x, a);\n}`, [x, word]));
  }

  isPlain(at: MemArg): boolean {
    return at.memory === 0 && !this.m.memories[0].is64 && (this.all.isFar ? Number(at.offset) <= FARTHEST : !this.m.memories[0].isShared);
  }

  onLoad(op: u32, result: ValType, at: MemArg): void {
    if (!this.isPlain(at)) this.accessSlowly(op, at, 0, 1, 1);
    else if (this.all.isFar) this.stack.push(this.loadFar(op, result, at));
    else this.touch(op, 0, at, SIZES.charCodeAt(op - 0x28) - 48, null, false);
  }

  onStore(op: u32, at: MemArg): void {
    if (!this.isPlain(at)) this.accessSlowly(op, at, 0, 2, 0);
    else if (this.all.isFar) this.storeFar(op, at);
    else this.touch(op, 0, at, SIZES.charCodeAt(op - 0x28) - 48, this.take(), true);
  }

  onAccess(op: u32, at: MemArg, lane: u8, inputs: u32, outputs: u32): void {
    if (op >= Prefix.Atomic + 0x10 && this.isPlain(at)) return this.accessAtomically(op - Prefix.Atomic, at, inputs, outputs);
    if (op >= Prefix.Atomic || !this.isPlain(at)) return this.accessSlowly(op, at, lane, inputs, outputs);
    const x = inputs === 2 ? this.take() : this.zero(T.V128);
    if (this.all.isFar) this.accessFar(op - Prefix.Simd, at, lane, x, outputs === 0);
    else this.touch(op, lane, at, bytesAccessed(op - Prefix.Simd), x, outputs === 0);
  }

  private accessAtomically(op: u32, at: MemArg, inputs: u32, outputs: u32): void {
    const kind = (op - 0x10) % 7, log2 = [2, 3, 0, 1, 0, 1, 2][kind], size = 1 << log2, t = kind === 1 || kind > 3 ? T.I64 : T.I32;
    const [b, c] = [inputs > 1 ? toWord(t, "b") : "0n", inputs > 2 ? toWord(t, "c") : "0n"], there = `(M, p, ${log2}`;
    const quick = op < 0x17 ? `atomicLoad${there})` : op >= 0x48 ? `compareExchange${there}, ${b}, ${c})`
      : op < 0x1e || op >= 0x41 ? `atomicExchange${there}, ${b})` : op < 0x2c ? `atomicAdd${there}, ${op < 0x25 ? b : `wrapU64(0n - ${b})`})` : "";
    const test = quick === "" ? "" : `p + ${size} <= M.length && (p & ${size - 1}) === 0 ? ${quick} : `;
    const given = ["m: Instance", "M: Lasting<Uint8Array>", "k: u32", "a: i32", `b: ${typeName(t)}`, `c: ${typeName(t)}`].slice(0, 3 + inputs);
    const form = `(${given.join()}): u64 {\nconst p = (a >>> 0) + k;\nreturn ${test}atomicAt(m.memory, ${op}, p, ${size}, ${b}, ${c});\n}`;
    const word = this.value(form, [this.instance, this.bytesOfMemory(), this.u32Of(Number(at.offset)), ...this.takeAll(inputs)]);
    this.all.effects++;
    if (outputs > 0) this.stack.push(this.apply(this.usual.fromWord(t), [word])!);
  }

  /** In a memory that is not the first, or whose addresses are long */
  private touchElsewhere(op: u32, at: MemArg, value: Var | null): void {
    const size = SIZES.charCodeAt(op - 0x28) - 48, form = this.usual.accessing(op, 0, size, value !== null), given = this.take();
    const M = this.value("(m: Instance, k: u32): Lasting<Uint8Array> {\nreturn m.memories[k].view;\n}", [this.instance, this.u32Of(at.memory)]);
    const short = "(a: u64): u32 {\nif (a > 0xffffffffn) outOfBounds();\nreturn low(a);\n}";
    const base = this.value(this.m.memories[at.memory].is64 ? short : "(a: i32): u32 {\nreturn a >>> 0;\n}", [given]);
    const p = this.value(`(a: u32, b: u32): ${ADDRESS} {\nreturn a + b;\n}`, [base, this.u32Of(Number(at.offset))]);
    const made = this.apply(form, value === null ? [M, p] : [M, p, value]);
    if (value !== null) this.all.effects++;
    else this.stack.push(made!);
  }

  private accessSlowly(op: u32, at: MemArg, lane: u8, inputs: u32, outputs: u32): void {
    const isNear = op < 0x40 && at.offset <= 0xffffffffn && !this.m.memories[at.memory].isShared;
    if (isNear) return this.touchElsewhere(op, at, inputs === 2 ? this.take() : null);
    const form = "(m: Instance, a: u32, b: u32, c: u8, d: u64, at: u32): void {\naccess(m.machine, m.memories[a], b, c, d, at);\n}";
    this.viaRegisters(form, [this.u32Of(at.memory), this.u32Of(op), this.w.number(this.forms.p.types.u8, lane), this.word(at.offset)], inputs, outputs);
  }

  // ── the registers of the interpreter ──

  /** Those that are free */
  scratch(): Registers {
    return new Registers(this, this.value("(m: Instance): u32 {\nreturn scratch(m);\n}", [this.instance]));
  }

  /** What is on the stack does not say more of a reference than that it is one. */
  typeOn(v: Var): ValType {
    const i = this.usual.types.indexOf(v.type);
    return i >= 5 ? ANY_REFERENCE : -1 - i;
  }

  /** The form takes the instance, `args` and the number of the first register. */
  viaRegisters(form: string, args: Var[], inputs: int, outputs: int): void {
    const given = this.takeAll(inputs), r = this.scratch();
    r.put(given.map(v => this.typeOn(v)), given, 0);
    this.do(form, [this.instance, ...args, r.at]);
    this.lookAgain();
    this.stack.push(...r.get(this.types.slice(this.types.length - outputs), 0, 0));
  }

  /** Of `a` and `b` */
  private spelled(how: Instead): string {
    const order = (bits: int): string => [0, 2, 4, 6].map(at => (bits >> at) & 3).join(), size = how.op >= Case.Shl32By ? 32 : 16;
    if (how.op === Case.Pick) return `as64(pick32(as32(a), ${order(how.b)}))`;
    if (how.op === Case.Slide) return `as64(slide(as8(a), as8(b), ${how.c}))`;
    if (how.op === Case.Mix32) return `as64(mix32(as32(a), as32(b), ${order(how.c)}))`;
    if (how.op === Case.Shuffle) return "as64(shuffle(as8(a), as8(b)))";
    if (how.op < Case.Shl16By) return `zipped(${how.op - Case.ZipLow8}, a, b)`;
    if (how.op >= Case.Shl64By) return `${how.op === Case.Shl64By ? "shl" : "shr"}(a, ${how.b})`;
    return `as64(${["shl", "shrSigned", "shr"][(how.op - Case.Shl16By) % 3]}(as${size}(a), ${how.b}))`;
  }

  /** What makes use of the last operand being a constant, or null */
  private withConstant(op: u32, given: Var[]): Var | null {
    const last = given[given.length - 1], lanes: int[] = [];
    for (let k = 0; k < 16 && op === 0x0d; k++) lanes.push(int((this.halves[k >> 3] >> u64(8 * (k & 7))) & 31n));
    const how = op === 0x0d ? shuffled(lanes, 0, given[0] === given[1] ? 0 : 1, 2) : last.kind === VK.Const ? shifted(op, 0, last.num & 63) : AS_IT_IS;
    if (how.op === Case.Unreachable) return null;
    const hasTwo = how.op > Case.Pick && how.op < Case.Shl16By, mask = (i: int): Var => this.word(this.halves[i] & 0x0f0f0f0f0f0f0f0fn);
    const second = how.op === Case.Shuffle ? this.value("(a: u64, b: u64): u64x2 {\nreturn u64x2(a, b);\n}", [mask(0), mask(1)]) : given[hasTwo ? how.b : how.a];
    return this.value(`(a: u64x2, b: u64x2): u64x2 {\nreturn ${this.spelled(how)};\n}`, [given[how.a], second]);
  }

  vectorOp(op: u32, lane: u32, inputs: int): void {
    const result = this.types[this.types.length - 1], given = this.takeAll(inputs), types = given.map(v => this.typeOn(v));
    const short = this.withConstant(op, given);
    if (short !== null) return void this.stack.push(short);
    const whole = types.map((t, i) => (t === T.V128 ? "abc"[i] : `u64x2(${toWord(t, "abc"[i])}, 0n)`));
    const call = `simd(${op}, ${lane}, ${whole[0]}, ${whole.at(1) ?? zeroOf(T.V128)}, ${whole.at(2) ?? zeroOf(T.V128)})`;
    const parameters = types.map((t, i) => "abc"[i] + ": " + typeName(t)).join();
    this.stack.push(this.apply(this.forms.giving(parameters, typeName(result), result === T.V128 ? call : fromWord(result, `lane(${call}, 0)`)), given)!);
  }
}

const VIEW = "(m: Instance): Lasting<Uint8Array> {\nreturn m.view;\n}";
const ANY_REFERENCE: ValType = 0;

/** From the one on whose number is in `at` */
export class Registers {
  private window: Var | null = null;

  constructor(
    private readonly of: ValueWriter,
    readonly at: Var,
  ) {}

  private given(isWord: boolean, slot: int): Var[] {
    const k = this.of.w.number(this.of.usual.place, slot);
    if (!isWord) return [this.of.instance, this.at, k];
    return [(this.window ??= this.of.value("(m: Instance, at: u32): Window<u64> {\nreturn windowOf(m.machine.words, at);\n}", [this.of.instance, this.at])), k];
  }

  putWord(slot: int, word: Var): void {
    this.of.do("(R: Window<u64>, k: u16, a: u64): void {\nR.set(k, a);\n}", [...this.given(true, slot), word]);
  }

  getWord(slot: int): Var {
    return this.of.value("(R: Window<u64>, k: u16): u64 {\nreturn R.get(k);\n}", this.given(true, slot));
  }

  putOne(t: ValType, slot: int, value: Var): void {
    if (isRef(t)) this.of.do("(m: Instance, at: u32, k: u16, a: unknown): void {\nm.machine.refs[at + k] = a;\n}", [...this.given(false, slot), value]);
    else if (t === T.V128) this.of.do("(R: Window<u64>, k: u16, a: u64x2): void {\nsetVector(R, k, a);\n}", [...this.given(true, slot), value]);
    else this.putWord(slot, this.of.w.use(this.of.usual.toWord(t), [value])!);
  }

  getOne(t: ValType, slot: int): Var {
    if (isRef(t)) return this.of.w.suited(this.of.value("(m: Instance, at: u32, k: u16): unknown {\nreturn m.machine.refs[at + k];\n}", this.given(false, slot)), this.of.usual.typeOf(t));
    if (t === T.V128) return this.of.value("(R: Window<u64>, k: u16): u64x2 {\nreturn vectorIn(R, k);\n}", this.given(true, slot));
    return this.of.w.use(this.of.usual.fromWord(t), [this.getWord(slot)])!;
  }

  /** All but those before `first` */
  put(types: ValType[], values: Var[], first: int): void {
    for (let i = 0, slot = 0; i < types.length; slot += slotsOf(types[i++])) if (i >= first) this.putOne(types[i], slot, values[i]);
  }

  get(types: ValType[], first: int, skipped: int): Var[] {
    const all: Var[] = [];
    for (let i = 0, slot = skipped; i < types.length; slot += slotsOf(types[i++])) if (i >= first) all.push(this.getOne(types[i], slot));
    return all;
  }
}
