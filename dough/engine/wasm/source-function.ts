"use dough";
import { Body, C, CatchClause, Control, DefType, Form, MemArg, Module, Prefix, Sweep, T } from "./front.ts";
import type { ValType } from "./front.ts";
import { bytesAccessed } from "./simd.ts";
import { bitOf, Bounds, fromWord, RESULTS, SourceValues, toWord, typeName, zeroOf } from "./source-values.ts";

export class Unsupported {
  constructor(readonly what: string) {}
}

/** What the code of a function has to know of what is around it. */
export abstract class Surroundings {
  bounds = Bounds.Compare;
  mask: u32 = 0;
  /** What has all the bytes of the first memory. */
  view = "";
  guard = "";
  abstract callOf(func: u32, given: string): string;
  abstract indirectCall(type: u32, table: u32, index: string, given: string): string;
  abstract nameOf(func: u32): string;
  /** Where a global variable is that is a number, or "". */
  abstract cellOf(global: u32): string;
  abstract mayGrow(func: u32): boolean;
  abstract needsGuard(func: u32): boolean;
}

export function resultName(type: DefType): string {
  if (type.results.length === 0) return "void";
  return type.results.length === 1 ? typeName(type.results[0]) : "[" + type.results.map(typeName).join(", ") + "]";
}

export function parameters(type: DefType): string {
  return type.params.map((t, i) => `, l${i}: ${typeName(t)}`).join("");
}

export function passed(type: DefType): string {
  return type.params.map((t, i) => ", l" + i).join("");
}

class Scope {
  isTarget = false;
  constructor(
    readonly label: string,
    /** The line that opens it. */
    readonly line: int,
    readonly height: int,
  ) {}
}

export class SourceFunction extends SourceValues {
  private readonly scopes: Scope[] = [];
  private readonly variables = new Map<string, ValType>();
  private words: u32 = 0;
  private repeats = false;
  private self: u32 = 0;

  constructor(
    m: Module,
    private readonly around: Surroundings,
  ) {
    super(m, 0, 0);
    this.bounds = around.bounds;
    this.mask = around.mask;
  }

  onStart(body: Body): void {
    this.scopes.push(new Scope("", 0, 0));
  }

  onLocalGet(i: u32): void {
    this.holdName("l" + i, this.locals[i], bitOf(i));
  }

  onLocalSet(i: u32, keeps: boolean): void {
    const value = this.take();
    this.settle(0, t => (t.reads & bitOf(i)) !== 0);
    if (value !== "l" + i) this.say(`l${i} = ${value};`);
    if (keeps) this.onLocalGet(i);
  }

  private placeOf(global: u32): string {
    const g = this.m.globals[global];
    const cell = this.around.cellOf(global);
    if (cell !== "" || g.place < 0 || g.type === T.V128) return cell;
    this.words = Math.max(this.words, g.place + 1);
    return `G[${g.place}]`;
  }

  onGlobalGet(i: u32): void {
    const g = this.m.globals[i];
    if (!g.isMutable && g.init?.form === Form.Bits) return this.onConst(g.type, g.init.low, 0n);
    const place = this.placeOf(i);
    if (place === "") return this.onOther(0x23, i, 0, 0, 1);
    this.hold(fromWord(g.type, place), g.type);
  }

  onGlobalSet(i: u32): void {
    const place = this.placeOf(i);
    if (place === "") return this.onOther(0x24, i, 0, 1, 0);
    this.say(`${place} = ${toWord(this.m.globals[i].type, this.take())};`);
  }

  private lookAgain(): void {
    if (this.bounds === Bounds.Compare && this.m.memories.length > 0) this.say("@");
  }

  onSlowAccess(op: u32, at: MemArg, lane: u8, inputs: u32, outputs: u32): void {
    throw new Unsupported("such a memory");
  }

  onAccess(op: u32, at: MemArg, lane: u8, inputs: u32, outputs: u32): void {
    if (op >= Prefix.Atomic || !this.isPlain(at)) return this.onSlowAccess(op, at, lane, inputs, outputs);
    const value = inputs === 2 ? this.take() : zeroOf(T.V128);
    const p = this.place(this.take(), at.offset, bytesAccessed(op - Prefix.Simd));
    const given = `(M, ${p}, ${op - Prefix.Simd}, ${lane}, ${value})`;
    if (outputs === 0) this.say(`stored${given};`);
    else this.hold("loaded" + given, T.V128);
  }

  private vectorOp(op: u32, lane: u32, inputs: int): void {
    const result = this.types[this.types.length - 1];
    const given = this.stack.splice(this.stack.length - inputs).map(t => (t.type === T.V128 ? t.text : `u64x2(${toWord(t.type, this.valueOf(t))}, 0n)`));
    const call = `simd(${op}, ${lane}, ${given[0]}, ${given.at(1) ?? zeroOf(T.V128)}, ${given.at(2) ?? zeroOf(T.V128)})`;
    this.hold(result === T.V128 ? call : fromWord(result, `lane(${call}, 0)`), result);
  }

  onOther(op: u32, a: u32, b: u32, inputs: u32, outputs: u32): void {
    if (op >= Prefix.Simd && op < Prefix.Atomic) return this.vectorOp(op - Prefix.Simd, a, inputs);
    if (op === 0xd0) return this.holdName("null", this.types[this.types.length - 1], 0);
    if (op === 0xd1) return this.combine(1, this.below(0).text + " === null", T.I32, true);
    if (op >= Prefix.Misc + Sweep.Fill) {
      const [to, second, count] = this.takeAll(3), isFill = op === Prefix.Misc + Sweep.Fill;
      this.usesMemory = true;
      return this.hold(`${isFill ? "tryFill" : "tryCopy"}(M, ${to} >>> 0, ${second}${isFill ? "" : " >>> 0"}, ${count} >>> 0, ${a})`, T.I32);
    }
    const isOfMemory = op === 0x3f || op === 0x40 || op === Prefix.Misc + 10 || op === Prefix.Misc + 11;
    if (!isOfMemory || b !== 0 || !this.isPlain(new MemArg(a, 0n))) throw new Unsupported("the instruction " + op);
    if (op === 0x3f) return this.hold("pagesOf(m)", T.I32);
    if (op === 0x40) {
      this.hold(`grow(m, ${this.take()} >>> 0)`, T.I32);
      return this.lookAgain();
    }
    const [x, y, z] = this.takeAll(3);
    this.usesMemory = true;
    this.say(op === Prefix.Misc + 10 ? `copyBytes(M, ${x} >>> 0, ${y} >>> 0, ${z} >>> 0);` : `fillBytes(M, ${x} >>> 0, ${y} & 255, ${z} >>> 0);`);
  }

  // ── blocks ──

  private variable(depth: int, type: ValType): string {
    const name = "s" + depth + typeName(type);
    this.variables.set(name, type);
    return name;
  }

  private holdVariables(height: int, types: ValType[]): void {
    this.stack.length = height;
    for (const t of types) this.holdName(this.variable(this.stack.length, t), t, RESULTS);
  }

  /** The values on top, which stay there. */
  private carry(types: ValType[], height: int): void {
    const first = this.stack.length - types.length;
    if (types.length > 1) this.settle(first, t => t.reads !== 0);
    for (let i = 0; i < types.length; i++) {
      const [to, from] = [this.variable(height + i, types[i]), this.valueOf(this.stack[first + i])];
      if (to !== from) this.say(`${to} = ${from};`);
    }
  }

  private current(): Scope {
    return this.scopes[this.scopes.length - 1];
  }

  private enclosing(depth: u32): Scope {
    return this.scopes[this.scopes.length - 1 - depth];
  }

  private enter(c: Control, opening: string): void {
    const height = this.stack.length - c.type.params.length;
    this.settle(0, t => t.reads !== 0);
    this.carry(c.type.params, height);
    this.holdVariables(height, c.type.params);
    this.scopes.push(new Scope(this.fresh("b"), this.lines.length, height));
    this.say(opening);
  }

  onBlock(c: Control): void {
    if (c.kind === C.If) {
      const test = this.takeTest();
      return this.enter(c, `if (${c.type.params.length === 0 ? test : this.named(test, T.Bottom)}) {`);
    }
    if (c.kind === C.Try) throw new Unsupported("exceptions");
    this.enter(c, c.kind === C.Loop ? "for (;;) {" : "{");
  }

  named(text: string, type: ValType): string {
    if (type !== T.Bottom) return super.named(text, type);
    const name = this.fresh("c");
    this.say(`const ${name} = ${text};`);
    return name;
  }

  onTryTable(c: Control, clauses: CatchClause[]): void {
    throw new Unsupported("exceptions");
  }

  private endPart(c: Control): Scope {
    const s = this.current();
    if (this.isLive) this.carry(c.type.results, s.height);
    return s;
  }

  onElse(c: Control): void {
    const s = this.endPart(c);
    this.say("} else {");
    this.holdVariables(s.height, c.type.params);
  }

  private shut(c: Control, s: Scope): void {
    this.scopes.pop();
    const isPlain = c.kind === C.Block || c.kind === C.Loop;
    if (s.isTarget) this.lines[s.line] = s.label + ": " + this.lines[s.line];
    else if (isPlain) this.lines[s.line] = "";
    if (s.isTarget || !isPlain) this.say("}");
    this.holdVariables(s.height, c.type.results);
  }

  onEnd(c: Control): void {
    if (c.kind === C.Function) return this.isLive ? this.onBr(0) : undefined;
    const s = this.current();
    if (!s.isTarget && (c.kind === C.Block || c.kind === C.Loop) && this.isLive) {
      this.lines[s.line] = "";
      return void this.scopes.pop();
    }
    this.endPart(c);
    if (c.kind === C.Loop && this.isLive) this.say(`break ${s.label};`);
    this.shut(c, s);
  }

  // ── branches ──

  private leave(values: string[]): string {
    return values.length < 2 ? `return ${values.join()};` : `return [${values.join(", ")}];`;
  }

  /** `depth` among the scopes, `control` among the controls. The values are where they belong, unless it returns. */
  private leap(depth: u32, control: u32, values: string[]): string {
    const s = this.enclosing(depth);
    if (s === this.scopes[0]) return this.leave(values);
    s.isTarget = true;
    return `${this.outer(control).kind === C.Loop ? "continue" : "break"} ${s.label};`;
  }

  onBr(depth: u32): void {
    const types = this.outer(depth).carried().slice();
    if (depth + 1 < this.scopes.length) this.carry(types, this.enclosing(depth).height);
    this.say(this.leap(depth, depth, this.stack.slice(this.stack.length - types.length).map(t => this.valueOf(t))));
  }

  private branchIf(test: string, depth: u32): void {
    const count = this.outer(depth).carried().length;
    this.settle(this.stack.length - count, t => t.size > 1 || (count > 1 && t.reads !== 0));
    this.say(`if (${test}) {`);
    this.onBr(depth);
    this.say("}");
  }

  onBrIf(depth: u32): void {
    this.branchIf(this.takeTest(), depth);
  }

  onBrTable(depths: u32[]): void {
    const index = this.take();
    const otherwise = depths[depths.length - 1];
    const cases = new Map<u32, Gc<string[]>>();
    for (let i = 0; i + 1 < depths.length; i++) {
      if (!cases.has(depths[i])) cases.set(depths[i], []);
      cases.get(depths[i])!.push(`case ${i}:`);
    }
    cases.delete(otherwise);
    this.settle(this.stack.length - this.outer(otherwise).carried().length, t => t.size > 1 || t.reads !== 0);
    this.say(`switch (${index}) {`);
    for (const [depth, labels] of cases) {
      this.say(labels.join(" "));
      this.onBr(depth);
    }
    this.say("default:");
    this.onBr(otherwise);
    this.say("}");
  }

  onBrOnNull(depth: u32, ifNull: boolean): void {
    const t = this.below(0);
    if (ifNull) this.stack.pop();
    this.branchIf(`${t.text} ${ifNull ? "===" : "!=="} null`, depth);
    if (ifNull) this.stack.push(t);
    else this.stack.pop();
  }

  onBrOnCast(depth: u32, to: ValType, ifFits: boolean): void {
    throw new Unsupported("casts");
  }

  onUnreachable(): void {
    this.say("unreachable();");
  }

  onThrow(tag: u32): void {
    throw new Unsupported("exceptions");
  }

  onThrowRef(): void {
    throw new Unsupported("exceptions");
  }

  // ── calls ──

  private argumentsFor(type: DefType): string {
    return this.takeAll(type.params.length).map(a => ", " + a).join("");
  }

  private calling(text: string, type: DefType, mayGrow: boolean): void {
    if (type.results.length === 0) this.say(text + ";");
    else if (type.results.length === 1) this.hold(text, type.results[0]);
    if (type.results.length > 1) {
      const all = this.named(text, T.Bottom);
      for (let i = 0; i < type.results.length; i++) this.hold(`${all}[${i}]`, type.results[i]);
    }
    if (mayGrow) this.lookAgain();
  }

  onCall(i: u32, isTail: boolean): void {
    const type = this.m.funcs[i];
    if (!isTail) return this.calling(this.around.callOf(i, this.argumentsFor(type)), type, this.around.mayGrow(i));
    if (i !== this.self || this.controls.some(c => c.kind >= C.Try)) throw new Unsupported("tail calls");
    this.settle(this.stack.length - type.params.length, t => t.reads !== 0);
    this.takeAll(type.params.length).forEach((a, k) => this.say(`l${k} = ${a};`));
    this.say("continue again;");
    this.repeats = true;
  }

  onCallIndirect(type: u32, table: u32, isTail: boolean): void {
    if (isTail) throw new Unsupported("tail calls");
    const index = this.take();
    this.calling(this.around.indirectCall(type, table, index, this.argumentsFor(this.m.types[type])), this.m.types[type], true);
  }

  onCallRef(type: u32, isTail: boolean): void {
    throw new Unsupported("references");
  }

  /** `self` is the type of the first parameter. */
  text(body: Body, name: string, self: string): string {
    this.isLive = true;
    this.self = body.index;
    this.validate(body);
    const head = [`function ${name}(m: ${self}${parameters(body.type)}): ${resultName(body.type)} {`];
    if (this.around.needsGuard(body.index)) head.push(this.around.guard);
    if (this.usesMemory) head.push(`${this.bounds === Bounds.Compare ? "let" : "const"} M = ${this.around.view};`);
    if (this.words > 0) head.push(`const G = atLeast(m.words, ${this.words});`);
    if (this.leavesMemory) head.push("outside: {");
    if (this.repeats) head.push("again: for (;;) {");
    for (let i = body.type.params.length; i < this.locals.length; i++) head.push(`let l${i}: ${typeName(this.locals[i])} = ${zeroOf(this.locals[i])};`);
    for (const [name, type] of this.variables) head.push(`let ${name}: ${typeName(type)} = ${zeroOf(type)};`);
    const again = this.usesMemory ? `M = ${this.around.view};` : "";
    const lines = this.lines.map(line => (line === "@" ? again : line)).filter(line => line !== "");
    return head.concat(lines).join("\n") + (this.repeats ? "\n}" : "") + (this.leavesMemory ? "\n}\noutOfBounds();" : "") + "\n}\n";
  }
}
