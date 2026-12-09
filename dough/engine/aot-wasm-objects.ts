"use dough";
import { Op, PK, Place, Proj, Var, VK } from "../compiler/ir.ts";
import { TK } from "../compiler/types.ts";
import { Cast, ValueWriter } from "./aot-wasm-values.ts";
import { AT_HAND, bytesOf, definitionOf, DefType, Does, H, heapOf, isNullable, isRef, isTight, Kept, Near } from "./wasm/front.ts";
import { Prefix, Reader, ref, T, topOf, unpacked } from "./wasm/front.ts";
import type { ValType } from "./wasm/front.ts";
import { ACCESSES, fromWord, toWord, typeName } from "./wasm/source-values.ts";

/** Of memory, for elements of that type */
function accessFor(t: ValType, stores: boolean, isSigned: boolean): string {
  if (t >= T.F64) return ACCESSES[(stores ? 14 : 0) - 1 - t];
  return ACCESSES[stores ? (t === T.I8 ? 18 : 19) : (t === T.I8 ? 4 : 6) + (isSigned ? 0 : 1)];
}

const MOST_CASTS = 16;
/** So many references lead to tables of methods, as a rule. */
const SELDOM_WANTED = 2;
/** So many elements are set one by one. */
const FEW = 32;
const CASTS = { RefArray: "referencesIn", NumberArray: "numbersIn", GcObject: "objectIn" };

const PUT = "(s: Struct, k: u32, a: Struct): void {\ns.refs[k] = a;\n}";
const COPY = "(s: unknown, i: i32, a: unknown, k: i32, n: i32): void {\ncopyElements(s, i >>> 0, a, k >>> 0, n >>> 0);\n}";

function narrowed(t: ValType): string {
  return t === T.I8 ? "a & 0xff" : t === T.I16 ? "a & 0xffff" : t === T.F32 ? "bitsOf32(a)" : "a >>> 0";
}

function classOf(type: DefType): string {
  return isTight(ref(type.id, false)) ? "Struct" : isRef(type.fields[0].type) ? "RefArray" : "NumberArray";
}

function isOf(type: DefType): string {
  return type.isFinal ? "a.type === t" : "isDerived(a, t, b)";
}

/** References, and what they refer to */
export abstract class ObjectWriter extends ValueWriter {
  private noteCast(of: Var, is: Var, count: int = 0): void {
    if (!this.all.isWary && this.all.casts.push(new Cast(of, is, this.all.level, count)) > MOST_CASTS) this.all.casts.shift();
  }

  private isTight(v: Var): boolean {
    return v.type === this.usual.types[6];
  }

  isNull(v: Var): Var {
    return this.value(this.isTight(v) ? "(a: Struct): boolean {\nreturn a === NOTHING;\n}" : "(a: unknown): boolean {\nreturn a === null;\n}", [v]);
  }

  /** It is not null. `type`: one of its references is wanted. */
  private structIn(a: Var, mayBeNull: boolean, count: int, isWanted: boolean): Var {
    const known = this.all.casts.findLast(c => c.of === a && this.isTight(c.is));
    if (known !== undefined ? known.count >= count || !isWanted : !mayBeNull && !isWanted) return known?.is ?? this.w.suited(a, this.usual.types[6]);
    const s = known?.is ?? (this.isTight(a) ? this.w.copy(a) : this.w.suited(a, this.usual.types[6]));
    const expected = isWanted || count > SELDOM_WANTED ? count : 0;
    if (expected > 0) this.do("(a: Struct, b: u32): void {\nexpectReferences(a, b);\n}", [s, this.u32Of(expected)]);
    else this.do("(a: Struct): void {\nexpectSomething(a);\n}", [s]);
    this.noteCast(a, s, expected);
    return s;
  }

  /** It is not null. */
  private cast(a: Var, name: string, how: string): Var {
    const form = this.forms.of(`(a: unknown): ${name} {\nreturn ${how}(a);\n}`), type = form.fn.ret!;
    const known = this.all.casts.findLast(c => c.of === a && this.forms.p.types.isSubtype(c.is.type, type));
    if (known !== undefined) return known.is;
    const made = this.apply(form, [a])!;
    this.noteCast(a, made);
    return made;
  }

  private pushMade(made: Var, name: string, count: int): void {
    this.stack.push(this.isTight(made) ? made : this.value(`(a: ${name}): unknown {\nreturn a;\n}`, [made]));
    this.noteCast(this.stack[this.stack.length - 1], made, count);
  }

  /** The numbers of the types that modules define are not the same in each run. */
  private definition(index: u32): Var {
    const types = this.m.hasStructs && index < AT_HAND ? "typesAtHand.all" : "types";
    return this.value(`(m: Instance, a: u32): DefType {\nreturn m.${types}[a];\n}`, [this.instance, this.u32Of(index)]);
  }

  fits(a: Var, to: ValType): Var {
    if (heapOf(to) === H.I31) return this.value(`(a: unknown): boolean {\nreturn isI31(a)${isNullable(to) ? " || a === null" : ""};\n}`, [a]);
    if (heapOf(to) < H.Defined) return this.value("(a: unknown, b: i32): boolean {\nreturn fits(a, b);\n}", [a, this.w.number(this.usual.types[0], to)]);
    const type = definitionOf(heapOf(to)), index = this.placeOf(type);
    if (type.kind === H.Func) return this.value(`(m: Instance, a: unknown, b: u32): boolean {\nreturn isOfType(m, a, b, ${isNullable(to)});\n}`, [this.instance, a, this.u32Of(index)]);
    const form = this.isTight(a)
      ? `(a: Struct, t: DefType, b: u32): boolean {\nreturn ${isOf(type)}${isNullable(to) ? " || a === NOTHING" : ""};\n}`
      : `(a: unknown, t: DefType, b: u32): boolean {\nreturn a instanceof ${classOf(type)} ? ${isOf(type)} : ${isNullable(to) ? "a === null" : "false"};\n}`;
    return this.value(form, [a, this.definition(index), this.u32Of(type.line.length - 1)]);
  }

  /** What is on top of the stack, and nothing can be seen before */
  private isReadNext(): boolean {
    const r = new Reader(this.bytes, this.at, this.end);
    if (r.peek() === 0x22) r.byte(""), r.u32("");
    return r.byte("") === 0xfb && r.peek() >= 2 && r.peek() <= 4;
  }

  private insistOn(wanted: ValType): void {
    const isStruct = heapOf(wanted) >= H.Defined && definitionOf(heapOf(wanted)).kind === H.Struct, to = isStruct && this.isReadNext() ? ref(heapOf(wanted), false) : wanted;
    const a = this.take(), type = heapOf(to) < H.Defined || isNullable(to) || this.isTight(a) ? null : definitionOf(heapOf(to));
    if (type === null || type.kind === H.Func) {
      const [name, none] = this.isTight(a) ? ["Struct", "NOTHING"] : ["unknown", "null"];
      if (isNullable(to)) this.do("(a: boolean): void {\nif (!a) doesNotFit(false);\n}", [this.fits(a, to)]);
      else this.do(`(a: boolean, b: ${name}): void {\nif (a) return;\nif (b === ${none}) doesNotFit(true);\ndoesNotFit(false);\n}`, [this.fits(a, to), a]);
      if (!this.isTight(a) || !isTight(to) || isNullable(to)) return void this.stack.push(isTight(to) ? this.w.suited(a, this.usual.types[6]) : a);
      this.noteCast(a, this.w.copy(a));
      return void this.stack.push(a);
    }
    const form = `(a: unknown, t: DefType, b: u32): ${classOf(type)} {\nreturn a instanceof ${classOf(type)} && ${isOf(type)} ? a : a === null ? doesNotFit(true) : doesNotFit(false);\n}`;
    const is = this.value(form, [a, this.definition(this.placeOf(type)), this.u32Of(type.line.length - 1)]);
    this.stack.push(this.isTight(is) ? is : a);
    if (this.isTight(is)) this.noteCast(is, this.w.copy(is));
    else this.noteCast(a, is);
  }

  abstract placeOf(type: DefType): u32;

  private field(type: DefType, field: u32): string {
    const place = type.places[field];
    if (isRef(type.fields[field].type)) return type.kept[field] === Kept.Loose ? "s.loose" : "s.refs[k]";
    return place < Near.Wide ? "s.n" + place : place < Near.End ? "s.w" + (place - Near.Wide) : "s.extra.words[k]";
  }

  private indexOf(type: DefType, field: u32): Var {
    return this.u32Of(isRef(type.fields[field].type) ? type.places[field] : Math.max(type.places[field] - Near.End, 0));
  }

  private setField(s: Var, type: DefType, field: u32, value: Var): void {
    const t = type.fields[field].type, isWide = t === T.I64 || t === T.F64;
    const kept = type.kept[field], what = isRef(t) ? (kept === Kept.Boxed ? "boxed(a)" : "a") : isWide ? toWord(t, "a") : type.places[field] < Near.Wide ? narrowed(t) : `u64(${narrowed(t)})`;
    this.do(`(s: Struct, k: u32, a: ${kept === Kept.Tight ? "Struct" : typeName(unpacked(t))}): void {\n${this.field(type, field)} = ${what};\n}`, [s, this.indexOf(type, field), value]);
  }

  private getField(s: Var, type: DefType, field: u32, isSigned: boolean): Var {
    const t = type.fields[field].type, there = this.field(type, field), shift = t === T.I8 ? 24 : 16;
    const bits = type.places[field] < Near.Wide ? there : `low(${there})`;
    const narrow = t === T.F32 ? `rawOf32(${bits})` : isSigned ? `(${bits} << ${shift}) >> ${shift}` : `${bits} | 0`;
    const kept = type.kept[field], found = isRef(t) ? there + (kept === Kept.Boxed ? ".loose" : "") : t === T.I64 || t === T.F64 ? fromWord(t, there) : narrow;
    return this.value(`(s: Struct, k: u32): ${kept === Kept.Tight ? "Struct" : typeName(unpacked(t))} {\nreturn ${found};\n}`, [s, this.indexOf(type, field)]);
  }

  /** Without the constructor. What is not set is zero. */
  private made(name: string, count: int, given: Map<string, Var>): Var {
    const type = this.forms.of(`(a: ${name}): void {}`).fn.params[0].type, made = this.w.put(Op.New, this.w.fresh(type), this.u32Of(count)).dst!;
    for (const f of type.cls!.fields) {
      if (given.has(f.name)) this.w.put(Op.Store, null, given.get(f.name)!).place = new Place(made, true, [new Proj(PK.Field, f, null, type, f.type)], f.type);
    }
    return made;
  }

  private extra(words: int): Var {
    return this.value(`(a: u32): Extra {\nreturn ${words === 0 ? "NO_EXTRA" : "extraWith(a)"};\n}`, [this.u32Of(words)]);
  }

  private newStruct(index: u32, hasValues: boolean): void {
    const type = this.m.types[index], given = hasValues ? this.takeAll(type.fields.length) : type.fields.map(f => this.zero(unpacked(f.type)));
    const ready = (v: Var, kept: Kept): Var => (kept === Kept.Boxed ? this.value("(a: unknown): Struct {\nreturn boxed(a);\n}", [v]) : kept === Kept.Tight ? this.w.suited(v, this.usual.types[6]) : v);
    const values = given.map((v, i) => (type.kept[i] === Kept.Loose ? this.w.suited(v, this.usual.types[5]) : ready(v, type.kept[i])));
    const made = this.made("Struct", type.refCount, new Map<string, Var>([["type", this.definition(index)], ["extra", this.extra(type.wordCount)]]));
    const isNear = (i: int): boolean => isRef(type.fields[i].type) || type.places[i] < Near.End;
    for (const first of [true, false]) {
      values.forEach((v, i) => {
        if (type.kept[i] === Kept.Boxed && first) this.do(PUT, [made, this.u32Of(type.places[i]), v]);
        else if (type.kept[i] !== Kept.Boxed && isNear(i) === first) this.setField(made, type, i, v);
      });
    }
    this.pushMade(made, "Struct", type.refCount);
  }

  private structOp(op: u32, index: u32, field: u32): void {
    if (op < 2) return this.newStruct(index, op === 0);
    const type = this.m.types[index], value = op === 5 ? this.take() : null;
    const s = this.structIn(this.take(), this.mayBeNull, type.refCount, type.kept[field] === Kept.Tight || type.kept[field] === Kept.Boxed);
    if (value !== null) this.setField(s, type, field, value);
    else this.stack.push(this.getField(s, type, field, op === 3));
  }

  private tightElement(array: Var, i: Var, value: Var | null): Var | null {
    const test = `const p = i >>> 0;\nif (p >= of.refs.length) beyond(of, "${value !== null ? "set" : "get"}");`;
    if (value === null) return this.value(`(of: Struct, i: i32): Struct {\n${test}\nreturn of.refs[p];\n}`, [array, i]);
    return this.apply(this.forms.of(`(of: Struct, i: i32, a: Struct): void {\n${test}\nof.refs[p] = a;\n}`), [array, i, value]);
  }

  private element(op: u32, t: ValType, array: Var, i: Var, value: Var | null): Var | null {
    const name = typeName(unpacked(t)), head = `(of: ${isRef(t) ? "RefArray" : "NumberArray"}, i: i32${value !== null ? ", a: " + name : ""}): ${value !== null ? "void" : name}`;
    const find = isRef(t) ? "const M = of.refs, p = i >>> 0;" : `const M = of.bytes, p = (i >>> 0) * ${bytesOf(t)};`;
    const access = isRef(t) ? (value !== null ? "M[p] = a" : "M[p]") : accessFor(t, value !== null, op === 12);
    const test = `if (p + ${isRef(t) ? 1 : bytesOf(t)} > M.length) outsideOfArray("${value !== null ? "set" : "get"}");`;
    return this.apply(this.forms.of(`${head} {\n${find}\n${test}\n${value !== null ? "" : "return "}${access};\n}`), value !== null ? [array, i, value] : [array, i]);
  }

  private arrayIn(a: Var, t: ValType): Var {
    return isRef(t) ? this.cast(a, "RefArray", CASTS.RefArray) : this.cast(a, "NumberArray", CASTS.NumberArray);
  }

  private arrayOp(op: u32, type: DefType): void {
    const value = op === 14 ? this.take() : null, i = this.take(), array = this.take(), t = type.fields[0].type;
    const found = type.kept[0] === Kept.Tight ? this.tightElement(array, i, value) : this.element(op, t, this.arrayIn(array, t), i, value);
    if (found !== null) this.stack.push(found);
    else this.all.effects++;
  }

  private blank(index: u32, length: Var): Var {
    const made = this.value("(t: DefType, a: i32): unknown {\nreturn blankArray(t, a >>> 0);\n}", [this.definition(index), length]);
    return this.w.suited(made, this.usual.typeOf(ref(this.m.types[index].id, false)));
  }

  /** The array, the index, the value and the count */
  private fill(index: u32, given: Var[]): void {
    const t = unpacked(this.m.types[index].fields[0].type), how = isRef(t) ? "fillWithReference(s, i >>> 0, a" : `fillWithNumber(s, i >>> 0, ${toWord(t, "a")}`;
    this.do(`(s: unknown, i: i32, a: ${typeName(t)}, n: i32): void {\n${how}, n >>> 0);\n}`, given);
  }

  private filledArray(index: u32): void {
    const [value, length] = this.takeAll(2), made = this.blank(index, length);
    const isBlank = this.w.nulls.has(value) || (value.kind === VK.Const && value.type.kind === TK.Int && value.num === 0);
    if (!isBlank) this.fill(index, [made, this.zero(T.I32), value, length]);
    this.stack.push(made);
  }

  private useTable(table: u32, gets: boolean): boolean {
    const { elem, limits } = this.m.tables[table], holdsFuncs = topOf(heapOf(elem)) === H.Func;
    if (limits.is64 || (holdsFuncs && !gets)) return false;
    const given = [this.instance, this.u32Of(table), ...this.takeAll(gets ? 1 : 2)], head = "(m: Instance, t: u32, i: i32";
    if (!gets) return this.do(head + ", a: unknown): void {\nputInTable(m, t, i >>> 0, a);\n}", given), true;
    const found = this.value(`${head}): unknown {\nreturn ${holdsFuncs ? "func" : "value"}InTable(m, t, i >>> 0);\n}`, given);
    return this.stack.push(this.w.suited(found, this.usual.typeOf(elem))), true;
  }

  private fixedArray(index: u32, count: u32): void {
    const t = this.m.types[index].fields[0].type, values = this.takeAll(count), number = (n: int): Var => this.w.number(this.usual.types[0], n);
    if (!isRef(t)) {
      const blank = this.blank(index, number(count));
      values.forEach((v, i) => void this.element(14, t, this.arrayIn(blank, t), number(i), v));
      return void this.stack.push(blank);
    }
    const name = classOf(this.m.types[index]), ready = values.map(v => this.w.suited(v, this.usual.types[name === "Struct" ? 6 : 5]));
    const made = this.made(name, count, new Map<string, Var>([["type", this.definition(index)], ["extra", this.extra(0)], ["n0", this.u32Of(count)]]));
    ready.forEach((v, i) => this.do(name === "Struct" ? PUT : "(s: RefArray, k: u32, a: unknown): void {\ns.refs[k] = a;\n}", [made, this.u32Of(i), v]));
    this.pushMade(made, name, count);
  }

  /** `f` is of that type, and does nothing else. */
  callJavaScript(f: Var, type: DefType, given: Var[]): Var | null {
    const toJS = (t: ValType): string => (isRef(t) ? "refToJS(a)" : t === T.I32 ? "a" : t === T.F64 ? "floatOf(bitsOf(a))" : `wordToJS(${t}, ${toWord(t, "a")})`);
    const values = given.map((v, i) => this.value(`(a: ${typeName(type.params[i])}): unknown {\nreturn ${toJS(type.params[i])};\n}`, [v]));
    const names = [..."abcd"].slice(0, values.length), t = type.results.at(0), at = values.length > 4 ? this.value("(a: u32): u32 {\nreturn reserve(a);\n}", [this.u32Of(values.length)]) : null;
    if (at !== null) values.forEach((v, i) => this.do("(at: u32, k: u32, a: unknown): void {\npush((at + k) >>> 0, a);\n}", [at, this.u32Of(i), v]));
    const result = at !== null
      ? this.value("(f: Func, at: u32, a: u32): unknown {\nreturn callReserved(f.plain, at, a);\n}", [f, at, this.u32Of(values.length)])
      : this.value(`(${["f: Func", ...names.map(n => n + ": unknown")].join()}): unknown {\nreturn call${names.length}(${["f.plain", ...names].join()});\n}`, [f, ...values]);
    if (t === undefined) return null;
    const back = isRef(t) ? "returnedBy(f, a)" : t === T.I32 ? "integerFrom(a)" : fromWord(t, t === T.F64 ? "doubleFrom(a)" : `wordFromJS(${t}, a)`);
    return this.value(`(f: Func, a: unknown): ${typeName(t)} {\nreturn ${back};\n}`, [f, result]);
  }

  asBuiltin(which: int, type: DefType, given: Var[]): Var {
    const count = type.params.filter(isRef).length, [a, b] = [0, 1].map(i => (i < count ? given[i] : this.zero(0))), [i, k] = [0, 1].map(n => given.at(count + n) ?? this.zero(T.I32));
    if (which === Does.CharCodeAt) return this.value("(a: unknown, i: i32): i32 {\nreturn charCodeIn(a, i >>> 0);\n}", [a, i]);
    if (which === Does.Length) return this.value("(a: unknown): i32 {\nreturn textIn(a).length | 0;\n}", [a]);
    if (!isRef(type.results[0])) return this.value("(n: u32, a: unknown, b: unknown, i: i32): i32 {\nreturn numberOfText(n, a, b, i >>> 0);\n}", [this.u32Of(which), a, b, i]);
    return this.value("(n: u32, a: unknown, b: unknown, i: i32, k: i32): unknown {\nreturn madeText(n, a, b, i >>> 0, k >>> 0);\n}", [this.u32Of(which), a, b, i, k]);
  }

  private lengthOf(a: Var): Var {
    if (this.isTight(a)) return this.value("(a: Struct): i32 {\nreturn a.n0 | 0;\n}", [this.structIn(a, true, 0, false)]);
    return this.value("(a: GcObject): i32 {\nreturn a.n0 | 0;\n}", [this.cast(a, "GcObject", CASTS.GcObject)]);
  }

  private compare(both: Var[]): void {
    const name = both.every(v => this.isTight(v) || this.w.nulls.has(v)) ? "Struct" : "unknown";
    this.stack.push(this.value(`(a: ${name}, b: ${name}): boolean {\nreturn a === b;\n}`, both));
  }

  private unary(given: string, result: string, body: string): void {
    this.stack.push(this.value(`(a: ${given}): ${result} {\n${body};\n}`, [this.take()]));
  }

  /** False if it is left to the function that the interpreter has for it. */
  wroteForReferences(op: u32, a: u32, b: u32): boolean {
    const more = op - Prefix.Gc, hasVectors = more >= 0 && more <= 16 && more !== 15 && this.m.types[a].fields.some(f => f.type === T.V128);
    if (op === 0x25 || op === 0x26) return this.useTable(a, op === 0x25);
    if (op === 0xd0) this.stack.push(this.zero(0));
    else if (op === 0xd1) this.stack.push(this.isNull(this.take()));
    else if (op === 0xd2) this.stack.push(this.value("(m: Instance, a: u32): unknown {\nreturn m.funcs[a];\n}", [this.instance, this.u32Of(a)]));
    else if (op === 0xd3) this.compare(this.takeAll(2));
    else if (op === 0xd4) this.do('(a: boolean): void {\nif (a) nullAsNonNull();\n}', [this.isNull(this.stack[this.stack.length - 1])]);
    else if (more < 0 || op >= Prefix.Misc || hasVectors) return false;
    else if (more <= 5) this.structOp(more, a, b);
    else if (more === 6) this.filledArray(a);
    else if (more === 7) this.stack.push(this.blank(a, this.take()));
    else if (more === 8 && b <= FEW) this.fixedArray(a, b);
    else if (more >= 11 && more <= 14) this.arrayOp(more, this.m.types[a]);
    else if (more === 15) this.stack.push(this.lengthOf(this.take()));
    else if (more === 16) this.fill(a, this.takeAll(4));
    else if (more === 17) this.do(COPY, this.takeAll(5));
    else if (more === 20 || more === 21) this.stack.push(this.fits(this.take(), a | 0));
    else if (more === 22 || more === 23) this.insistOn(a | 0);
    else if (more === 28) this.unary("i32", "unknown", "return (a << 1) >> 1");
    else if (more >= 29) this.unary("unknown", "i32", `return ((a as i32 | null) ?? trap("i31.get_<sx> to a null reference"))${more === 29 ? "" : " & 0x7fffffff"}`);
    else return false;
    return true;
  }
}
