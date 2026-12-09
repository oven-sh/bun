// SSA with types and ownership to C.

import { Image, STRING_TAG } from "./image";
import { keyOf, type Arm, type Class, type Field, type Instance, type Step } from "./infer";
import { Integers } from "./integers";
import { compilePatterns } from "./patterns";
import { NATIVES } from "./natives";
import { parameterOf, type Ownership } from "./ownership";
import { created, flagsOf, isVisible, written, type Plan, type Rep } from "./plan";
import { isHidden, type Key } from "./snapshot";
import { base, type Block, type Instr } from "./ssa";
import * as T from "./types";
import { constantOf, isNever, type Type } from "./types";

/** A C expression without side effects. */
interface Value {
  code: string;
  rep: Rep;
  type: Type;
  /** The same value as an i64, where it has been guessed to be one. */
  integer?: string;
}

const NUMBER_TAG = 5;
const UNPACKED: Record<Rep, Rep> = {
  R: "P",
  N32: "N",
  f32: "f64",
  i8: "i64",
  u8: "i64",
  i16: "i64",
  u16: "i64",
  i32: "i64",
  u32: "i64",
};
const OPERATORS: Record<string, string> = { lt: "<", le: "<=", gt: ">", ge: ">=" };
const HOLE: Value = { code: "(P)4", rep: "P", type: T.make(T.HOLE) };
const MEMBER_REPS = ["B", "R", "i32", "N32", "i64", "N", "f64", "V", "weak"];
const allKeys = (o: object | null): Key[] => (o ? [...Reflect.ownKeys(o), ...allKeys(Object.getPrototypeOf(o))] : []);
const identifier = (name: string) => name.replace(/\W/g, "_").slice(0, 40);
const nameOf = (f: Instance) =>
  `${identifier(f.fn.name || (f.fn.node.parent?.left?.property?.name ?? "")).replace(/^(?=\d|$)/, "fn")}_f${f.id}`;
const isStruct = (rep: Rep) => /^[SO]\d/.test(rep);

function convert(code: string, from: Rep, to: Rep): string {
  if (from === to) return code;
  if (from in UNPACKED)
    return convert(
      from === "R" || from === "N32" ? `${from}_${UNPACKED[from]}(${code})` : `(${UNPACKED[from]})${code}`,
      UNPACKED[from],
      to,
    );
  if (to in UNPACKED) {
    code = convert(code, from, UNPACKED[to]);
    return to === "R" || to === "N32" ? `${UNPACKED[to]}_${to}(${code})` : `(${to})${code}`;
  }
  if (isStruct(from) && from.slice(1) === to.slice(1)) return to[0] === "O" ? `((${to}){${code},8})` : `${code}.v`;
  if (from[0] === "O") return convert(`${code}.t`, "R", to);
  if (from[0] === "S" || to[0] === "S") return `((${to}){0})`;
  if (to[0] === "O") return `((${to}){.t=${convert(code, from, "R")}})`;
  if (from === "B" && to !== "P") return convert(`B_P(${code})`, "P", to);
  if (to === "B" && from !== "P") return `P_B(${convert(code, from, "P")})`;
  const numeric = (rep: Rep) => rep === "i64" || rep === "f64";
  return (from === "P" && numeric(to)) || (to === "P" && numeric(from)) ? `((${to})0)` : `${from}_${to}(${code})`;
}
const as = (v: Value, rep: Rep) => (v.integer ? convert(v.integer, "i64", rep) : convert(v.code, v.rep, rep));
const unguessed = (v: Value): Value => (v.integer ? { ...v, code: v.integer, rep: "i64" } : v);
const GUESSES: Record<string, string> = {
  "+": "add",
  "-": "subtract",
  "*": "multiply",
  "%": "mod",
  min: "min",
  max: "max",
};

export class Emitter {
  plan: Plan;
  image: Image;
  /** Classes that some code takes a second reference to. The others are uniquely owned and never counted. */
  shared = new Set<Class>();
  retains: Instr[] = [];
  #accessTypes = new Map<string, [number, Rep]>();
  #tagSets = new Map<string, number>();
  #keys = new Map<Key, number>();
  /** Typed arrays of different types may share storage. */
  #aliased: boolean;
  #instance!: Instance;
  #instr!: Instr;
  /** Set while the copy of a function that guesses integers is emitted. */
  #integers?: Integers;
  #held = new Set<Instr>();
  #jumpedTo = new Set<Block>();

  constructor(public ownership: Ownership) {
    this.plan = ownership.plan;
    this.image = new Image(this.plan);
    const typed = [...this.plan.tags.keys()].filter(c => c.kind === "typed" && c.name !== "Bytes");
    const buffers = typed.flatMap(c => [...new Set(c.statics.map(o => o.buffer))]);
    const reinterprets = this.plan.instances.some(f => f.fn.prelude && f.fn.name === "viewOfBuffer");
    this.#aliased = reinterprets || new Set(buffers).size < buffers.length;
  }

  // Values

  #literal(value: unknown): Value {
    const type = this.plan.inference.typeOf(value);
    const rep = this.plan.rep(type);
    if (rep === "i64" || rep === "B") return { code: `(${+(value as number)}LL)`, rep, type };
    if (typeof value === "number") {
      const bits = new BigUint64Array(new Float64Array([value]).buffer)[0];
      return { code: convert(`from_bits(${bits}ULL)`, "f64", rep), rep, type };
    }
    const address = `0x${this.image.address(value).toString(16)}`;
    return { code: isStruct(rep) ? `(*(${rep}*)${address})` : `((P)${address})`, rep, type };
  }
  #typed(code: string, type: Type, rep = this.plan.rep(type)): Value {
    const constant = constantOf(type);
    if (constant) return this.#literal(constant.value);
    return { code: convert(code, rep, this.plan.rep(type)), rep: this.plan.rep(type), type };
  }
  #value(v: Instr): Value {
    if (this.ownership.isRaw(v)) return { code: "a1", rep: "P", type: v.type };
    if (this.#integers?.guessed.has(v))
      return { ...this.#typed(`(i64)w${v.id}`, v.type, "i64"), integer: `(i64)w${v.id}` };
    return v.op === "const" ? this.#literal(v.x) : this.#typed(`v${v.id}`, v.type);
  }
  #hasVariable(v: Instr) {
    return !isNever(v.type) && !constantOf(v.type) && v.op !== "const" && !this.ownership.isRaw(v);
  }
  #narrow(v: Value, type: Type): Value {
    return v.rep === "P" && this.plan.valueClass(type) ? v : this.#typed(v.code, type, v.rep);
  }
  #isSpecial(v: Value, code: number) {
    if (v.rep === "B") return code === 3 ? v.code : `!${v.code}`;
    return `(${v.rep[0] === "O" ? `${v.code}.t==${code}` : `${v.code}==${convert(`(P)${code}`, "P", v.rep)}`})`;
  }
  #tagsOf(t: Type): number[] {
    const primitives = [0, 1, 2, 3, 4].filter(n => t.bits & (1 << n));
    if (t.bits & T.NUMBER) primitives.push(NUMBER_TAG);
    if (t.bits & T.STRING) primitives.push(STRING_TAG);
    return [...primitives, ...t.cls.flatMap(c => this.plan.tags.get(c) ?? [])];
  }
  #tag(v: Value, absent = 0) {
    if (v.rep[0] === "O") return `(${v.code}.t==8?${this.plan.tags.get(v.type.cls[0])}:${v.code}.t)`;
    return v.type.bits & ~T.STRING & ~absent ? `tag_of(${as(v, "V")})` : `TAG(${as(v, "P")})`;
  }
  /** A test that tells two disjoint parts of the value's type apart. */
  #test(v: Value, yes: Type, no: Type): string {
    if (isNever(yes) || isNever(no)) return isNever(yes) ? "0" : "1";
    const cost = (t: Type) => this.#tagsOf(t).length + (T.hasRef(t) ? 100 : 0);
    if (cost(no) < cost(yes)) return `!${this.#test(v, no, yes)}`;
    const one = (tag: number) =>
      tag < NUMBER_TAG
        ? this.#isSpecial(v, tag)
        : tag === NUMBER_TAG
          ? `${v.rep}_is_number(${v.code})`
          : `${this.#tag(v)}==${tag}`;
    const tags = this.#tagsOf(yes);
    if (tags.length <= 6) return `(${tags.map(one).join("||") || 0})`;
    if (!T.hasRef(no) && !(yes.bits & ~T.STRING)) return `${v.rep}_is_ref(${v.code})`;
    const members = tags.map(tag => `[${tag}]=1`).join();
    if (!this.#tagSets.has(members)) this.#tagSets.set(members, this.#tagSets.size);
    return `tags${this.#tagSets.get(members)}[${this.#tag(v)}]`;
  }
  #isKind(v: Value, kind: string) {
    return this.#test(v, T.kindPart(v.type, kind, true), T.kindPart(v.type, kind, false));
  }
  /** Runs the code for the arm that the value belongs to. Arms with the same code share it. */
  #dispatch(v: Value, arms: Arm[], body: (arm: Arm, narrowed: Value) => string): string {
    const i = this.#instr;
    const groups = new Map<string, number[]>();
    let keyed = "";
    for (const arm of arms) {
      const tags = this.#tagsOf(arm.type);
      if (!tags.length) continue;
      const narrowed = this.#narrow(v, arm.type);
      let code =
        arm.how === "trap"
          ? this.#trap(arm.error ?? `${i.op} on this kind of value`)
          : this.#checkChange(arm, narrowed) + body(arm, narrowed);
      if (arm.key !== undefined) {
        keyed += `if(${this.#equals(this.#value(i.args[1]), this.#literal(arm.key))}){${code}}else `;
        continue;
      }
      if (keyed) [code, keyed] = [`${keyed}{${code}}`, ""];
      groups.get(code)?.push(...tags) ?? groups.set(code, tags);
    }
    const covered = [...groups.values()].flat().length;
    const checked = ["get", "set", "call", "new", "delete"].includes(i.op);
    const cases = [...groups].sort((a, b) => a[1].length - b[1].length);
    const partial = !covered || (!checked && covered < this.#tagsOf(v.type).length);
    const last = partial ? this.#trap(`this receiver of a built-in`) : cases.pop()![0];
    if (!cases.length) return `{${last}}`;
    const labeled = cases.map(([code, tags]) => `${tags.map(t => `case ${t}:`).join("")}{${code}}break;\n`);
    return `switch(${this.#tag(v, checked ? T.NULLISH : 0)}){\n${labeled.join("")}default:{${last}}}`;
  }
  #checkChange(arm: Arm, object: Value): string {
    const i = this.#instr;
    const c = arm.type.cls[0];
    if (!c?.attributed || i.op === "copy" || !written(i, [arm]).some(([, slot]) => isVisible(slot))) return "";
    const attributes = this.#attributes(object, c);
    const key = i.op === "set" || i.op === "delete" ? as(this.#value(i.args[1]), "V") : "0";
    let exists = arm.how === "computed" ? `reflect_has(${object.code},${key},1)` : "0";
    if (arm.field) exists = c.has(arm.field.key) ? "1" : `!${this.#isSpecial(this.#loadField(object, arm.field), 4)}`;
    return `if(UNLIKELY(${attributes}->table))check_change(${attributes},${key},${exists},${+(i.op === "delete")});`;
  }
  #trap(what: string) {
    return `sys_trap((P)${this.image.address(what)});`;
  }
  #truthy(v: Value): string {
    v = unguessed(v);
    if (v.rep === "B" || v.rep === "i64") return `(${v.code}!=0)`;
    if (!(v.type.bits & (T.NUMBER | T.STRING))) return this.#test(v, T.truthy(v.type, true), T.truthy(v.type, false));
    return `${v.rep}_truthy(${v.code})`;
  }
  #double(v: Value) {
    v = unguessed(v);
    if (T.hasRef(v.type)) return `to_number(${as(v, "V")})`;
    if (v.rep === "V" && T.within(v.type, T.NUMBER | T.UNDEF)) return `number_or_nan(${v.code})`;
    return v.rep === "V"
      ? `to_number(${v.code})`
      : convert(
          v.rep === "P" || v.rep === "B" ? as(v, "N") : v.code,
          v.rep === "P" || v.rep === "B" ? "N" : v.rep,
          "f64",
        );
  }
  #int32(v: Value) {
    v = unguessed(v);
    if (v.rep === "i64" || v.rep === "B") return `(i32)${v.code}`;
    return v.rep === "N" ? `N_int32(${v.code})` : `to_int32(${this.#double(v)})`;
  }
  /** As an unsigned index, which is out of bounds for anything that is no index. */
  #index(v: Value) {
    v = unguessed(v);
    if (v.rep === "i64" || (v.rep === "N" && !(v.type.bits & T.NEGZERO))) return `(u64)${v.code}`;
    return v.rep === "N" || v.rep === "f64" ? `${v.rep}_index(${v.code})` : `V_index(${as(v, "V")})`;
  }

  // Ownership

  #eachReference(v: Value, stored: boolean, action: (pointer: string, classes: Class[], type: Type) => string): string {
    const { plan } = this;
    if (!plan.counted(v.type)) return "";
    const c = plan.valueClass(v.type);
    if (c) {
      const struct = { ...v, code: as(v, `S${c.id}`), rep: `S${c.id}` };
      return plan
        .inlineFields(c)
        .map(f => this.#eachReference(this.#loadField(struct, f), stored || v.rep[0] === "O", action))
        .join("");
    }
    const code = action(
      as(v, "P"),
      v.type.cls.filter(c => plan.onHeap(c)),
      v.type,
    );
    return code && (stored || v.type.bits & ~T.STRING) ? `if(${v.rep}_is_ref(${v.code})){${code}}` : code;
  }
  #retain(v: Value) {
    return this.#eachReference(v, false, (p, classes) => {
      for (const c of classes) this.shared.add(c);
      this.retains.push(this.#instr);
      return `retain(${p});`;
    });
  }
  /** `stored` values may also be zeroed storage. `depth` is given inside destructors. */
  #release(v: Value, stored = false, depth = "0") {
    return this.#eachReference(v, stored, (p, classes, type) => {
      if (!classes.length) return `str_release(${p});`;
      if (classes.length > 1 || type.bits & T.STR) return `if(unref(${p}))free_any(${p},${depth});`;
      const { id } = classes[0];
      return `if(${type.cls.length > 1 || type.bits & T.ATOM ? "" : `UNIQUE${id}||`}unref(${p}))free${id}(${p},${depth});`;
    });
  }
  #drop(v: Instr) {
    return this.ownership.onStack.has(v) ? `clear${created(v)[0].id}(v${v.id},0);` : this.#release(this.#value(v));
  }
  /** Sets the current instruction's result. */
  #result(v: Value, owned = false): string {
    const i = this.#instr;
    if (!this.#hasVariable(i)) return "";
    const retain = !owned && this.ownership.isOwned(i) && this.plan.counted(v.type) ? this.#retain(this.#value(i)) : "";
    return `v${i.id}=${as(v, this.plan.rep(i.type))};${retain}`;
  }
  #made(code: string, rep: Rep) {
    return this.#result({ code, rep, type: this.#instr.type }, true);
  }
  #edge(from: Block, to: Block): string {
    const { ownership } = this;
    const live = ownership.liveIn.get(to)!;
    const dying = new Set([...this.#held].filter(v => !live.has(v) || (v.op === "phi" && v.block === to)));
    let copies = "";
    let assignments = "";
    for (const phi of to.phis) {
      if (!this.#hasVariable(phi)) continue;
      const input = phi.args[to.preds.indexOf(from)];
      const guessed = this.#integers?.guessed.has(phi);
      const rep = guessed ? "i64" : this.plan.rep(phi.type);
      copies += `${rep} t${phi.id}=${rep === "f64" ? this.#double(this.#value(input)) : as(this.#value(input), rep)};`;
      assignments += `${guessed ? "w" : "v"}${phi.id}=t${phi.id};`;
      if (live.has(phi) && ownership.isOwned(phi) && ownership.tracked(input) && !dying.delete(base(input)))
        copies += this.#retain(this.#value(input));
    }
    this.#jumpedTo.add(to);
    return `{${copies}${[...dying].map(v => this.#drop(v)).join("")}${assignments}goto ${this.#label(to)};}`;
  }
  #label(b: Block) {
    return `${this.#integers ? "q" : "b"}${b.id}`;
  }
  #unwind(): string {
    const { block } = this.#instr;
    if (!this.#mayBeCaught()) return "uncaught();";
    if (block.handler) return this.#edge(block, block.handler);
    const rep = this.#resultRep(this.#instance);
    return `${[...this.#held].map(v => this.#drop(v)).join("")}return${rep === "void" ? "" : `(${rep}){0}`};`;
  }
  #mayBeCaught() {
    return this.#instr.block.guarded || this.ownership.guarded.has(this.#instance);
  }
  #typeError(failed: string, message: string) {
    return failed === "0"
      ? ""
      : `if(UNLIKELY(${failed})){type_error((P)${this.image.address(message)});${this.#unwind()}}`;
  }

  // Storage

  /** Each key has a C type of its own, which tells the C compiler that different fields never alias. */
  #access(key: Key, rep: Rep) {
    const name = `${this.#keyNumber(key)} ${rep}`;
    if (!this.#accessTypes.has(name)) this.#accessTypes.set(name, [this.#accessTypes.size, rep]);
    return `F${this.#accessTypes.get(name)![0]}`;
  }
  #fieldPlace(object: Value, f: Field) {
    this.plan.layout(f.cls);
    if (this.plan.values.has(f.cls))
      return `${object.rep === "P" ? `(*(S${f.cls.id}*)${object.code})` : object.code}.f${f.id}`;
    return `((${this.#access(f.key, this.plan.fieldRep(f))}*)(${object.code}+${f.offset}))->v`;
  }
  #table(object: Value, c: Class) {
    return `(TableRef*)(${object.code}+${this.plan.layout(c).table})`;
  }
  #tableArguments(object: Value, f: Field) {
    return `${this.#table(object, f.cls)},${this.image.key(f.key)},${this.#keyNumber(f.key) & 4095}`;
  }
  #attributes(object: Value, c: Class) {
    return `((TableRef*)(${object.code}+${this.plan.layout(c).attributes}))`;
  }
  #keyNumber(key: Key) {
    if (!this.#keys.has(key)) this.#keys.set(key, this.#keys.size + 1);
    return this.#keys.get(key)!;
  }
  /** The element at `n`, which is out of bounds. */
  #spilled(array: Value, c?: Class): Value {
    if (!c || !this.plan.spills(c)) return HOLE;
    return this.#typed(`negative_get(TABLE(${this.#table(array, c)}),n)`, T.join(c.elements.type, HOLE.type), "V");
  }
  #loadField(object: Value, f: Field): Value {
    const type = this.plan.fieldType(f);
    if (f.external) return this.#typed(`table_get(${this.#tableArguments(object, f)})`, type, "V");
    return isNever(f.type) ? HOLE : this.#typed(this.#fieldPlace(object, f), type, this.plan.fieldRep(f));
  }
  #replace(place: string, rep: Rep, type: Type, code: string) {
    const release = this.#release(this.#typed("old", type, rep), true);
    return release ? `{${rep} old=${place};${place}=${code};${release}}` : `${place}=${code};`;
  }
  #storeField(object: Value, f: Field, v: Value, fresh = false) {
    const rep = this.plan.fieldRep(f);
    if (f.external) return `table_set(${this.#tableArguments(object, f)},${as(v, "V")});`;
    if (rep === "none") return "";
    if (f.weak)
      return `${this.#fieldPlace(object, f)}=weak_replace(${this.#fieldPlace(object, f)},${as(v, "P")});${this.#release(v)}`;
    return this.#replace(this.#fieldPlace(object, f), rep, fresh ? T.NEVER : this.plan.fieldType(f), as(v, rep));
  }
  #element(array: Value, c: Class, index: string) {
    if (c.kind === "typed")
      return `((${this.#aliased ? "Aliased" : "Element"}_${this.plan.elementRep(c)}*)DATA(${array.code}))[${index}].v`;
    return `((${this.#access("0", this.plan.elementRep(c))}*)DATA(${array.code}))[${index}].v`;
  }
  #loadElement(array: Value, c: Class, index: string) {
    if (c.kind === "typed" && c.elements.type.bits & T.DOUBLE)
      return this.#typed(`purify(${this.#element(array, c, index)})`, c.elements.type);
    return this.#typed(this.#element(array, c, index), c.elements.type, this.plan.elementRep(c));
  }
  #asElement(c: Class, v: Value) {
    const rep = this.plan.elementRep(c);
    if (c.kind === "array") return as(v, rep);
    if (c.name === "Uint8ClampedArray") return `clamp_byte(${this.#double(v)})`;
    return `(${rep})${rep[0] === "f" ? this.#double(v) : this.#int32(v)}`;
  }
  #storeElement(array: Value, c: Class, v: Value) {
    const store = this.#replace(
      this.#element(array, c, "n"),
      this.plan.elementRep(c),
      c.elements.type,
      this.#asElement(c, v),
    );
    return c.kind === "typed" ? store + this.#release(v) : store;
  }
  #reserve(array: Value, c: Class, count: string) {
    return `array_reserve(${array.code},${count},${this.plan.sizeOf(this.plan.elementRep(c))});`;
  }
  #push(array: Value, c: Class, v: Value) {
    return `{u64 m=LEN(${array.code});${this.#reserve(array, c, "m+1")}${this.#element(array, c, "m")}=${this.#asElement(c, v)};LEN(${array.code})=m+1;}`;
  }
  #padWithHoles(array: Value, c: Class) {
    if (!(c.elements.type.bits & T.HOLE)) return "";
    return `if(n>LEN(${array.code})){${this.#reserve(array, c, "n")}for(u64 m=LEN(${array.code});m<n;m++)${this.#element(array, c, "m")}=${this.#asElement(c, HOLE)};LEN(${array.code})=n;}`;
  }
  #truncate(array: Value, c: Class) {
    return `if(n<LEN(${array.code})){u64 m=LEN(${array.code});LEN(${array.code})=n;while(m-->n){${this.#release(this.#loadElement(array, c, "m"), true)}}}`;
  }
  /** Yields a value from storage, or runs `otherwise` if it is a hole. */
  #unlessHole(v: Value, otherwise: string, owned = false) {
    if (!(v.type.bits & T.HOLE)) return this.#result(v, owned);
    const found = { ...v, code: "found" };
    const present = T.filter(v.type, ~T.HOLE, true);
    if (isNever(present)) return otherwise;
    return `${v.rep} found=${v.code};if(!${this.#isSpecial(found, 4)}){${this.#result(this.#narrow(found, present), owned)}}else{${otherwise}}`;
  }
  /** Declares `o`, an instance whose fields are zeroed or absent. */
  #allocate(c: Class, extra = 0): string {
    const { plan } = this;
    const i = this.#instr;
    if (plan.values.has(c)) return `S${c.id} s={0};P o=(P)&s;`;
    const { size } = plan.layout(c);
    const tag = plan.tags.get(c);
    let code = `P o=new_cell(${size + extra},${+plan.cyclic.has(c)});HEADER(o)=ONE|${tag};`;
    if (plan.arena.has(c))
      code = `P o=arena_alloc(${size + extra},${+this.#needsClearing(c)});HEADER(o)=IMMORTAL|${tag};`;
    if (this.ownership.onStack.has(i)) {
      this.#locals.push(`u32 stack${i.id}[${(size + extra + 3) >> 2}];`);
      code = `P o=(P)stack${i.id};HEADER(o)=IMMORTAL|${tag};`;
    }
    code += `memset(o+4,0,${size - 4});`;
    for (const f of plan.inlineFields(c)) if (!c.has(f.key)) code += this.#storeField(this.#self(c), f, HOLE, true);
    return code;
  }
  #locals: string[] = [];
  #self(c: Class): Value {
    return { code: "o", rep: "P", type: T.instanceOf(c) };
  }
  #finish(c: Class) {
    return this.plan.values.has(c) ? this.#made("s", `S${c.id}`) : this.#made("o", "P");
  }
  #needsClearing(c: Class) {
    return (
      (c.indexed && !(c.tuple && c.tuple.length <= 4)) ||
      !!this.plan.layout(c).table ||
      c.attributed ||
      this.plan.slots(c).some(s => this.plan.counted(s.type))
    );
  }

  // Calls

  #resultRep(f: Instance) {
    return isNever(f.result.type) || constantOf(f.result.type) ? "void" : this.plan.rep(f.result.type);
  }
  #params(f: Instance): [number, Rep][] {
    return f.params.flatMap((slot, n) =>
      constantOf(slot!.type) ? [] : [[n, n === 1 && f.constructs ? "P" : this.plan.rep(slot!.type)]],
    );
  }
  #signature(f: Instance) {
    return `static ${this.#resultRep(f)} ${nameOf(f)}(${
      this.#params(f)
        .map(([n, rep]) => `${rep} a${n}`)
        .join(",") || "void"
    })`;
  }
  #invoke(f: Instance, args: (Value | undefined)[]) {
    return `${nameOf(f)}(${this.#params(f).map(([n, rep]) => as(args[n] ?? this.#literal(undefined), rep))})`;
  }
  #call(
    f: Instance,
    args: (Value | undefined)[],
    useResult: boolean | ((result: Value, owned: boolean) => string) = true,
    onThrow = "",
  ): string {
    const { ownership } = this;
    const i = this.#instr;
    let before = "";
    let after = "";
    i.args.forEach((operand, index) => {
      const n = parameterOf(i, index);
      if (!args[n] || !ownership.tracked(operand)) return;
      const wanted = ownership.ownedParams.has(f.params[n]!);
      if (wanted && !ownership.consumes(i, index)) before += this.#retain(args[n]);
      if (!wanted && ownership.consumes(i, index)) after += this.#release(args[n]);
    });
    if (f.region !== this.#instance.region) {
      before += "Arena outer=arena_enter();";
      after += "arena_leave(outer);";
    }
    const rep = this.#resultRep(f);
    const result = this.#typed("r", f.result.type);
    const owned = !ownership.lends.has(f);
    const check = ownership.throws.has(f) ? `if(UNLIKELY(throwing)){${after}${onThrow}${this.#unwind()}}` : "";
    const use = isNever(f.result.type)
      ? "UNREACHABLE();"
      : typeof useResult === "function"
        ? useResult(result, owned)
        : useResult
          ? this.#result(result, owned)
          : owned
            ? this.#release(result)
            : "";
    return `${before}${rep === "void" ? "" : `${rep} r=`}${this.#invoke(f, args)};${check}${use}${after}`;
  }

  // Operators

  #binary(op: string, a: Value, b: Value): string {
    const { type } = this.#instr;
    if (T.BITWISE.has(op)) {
      const [x, y] = [this.#int32(a), this.#int32(b)];
      const shifts: Record<string, string> = {
        "<<": `(i32)((u32)${x}<<(${y}&31))`,
        ">>": `${x}>>(${y}&31)`,
        ">>>": `(u32)${x}>>(${y}&31)`,
      };
      return this.#made(`(i64)(${shifts[op] ?? x + op + y})`, "i64");
    }
    if (type.bits & T.STRING) {
      if (T.within(a.type, T.STRING)) {
        const add = this.#append(this.#instr);
        if (T.within(b.type, T.STRING)) return this.#made(add(a.code, b.code), "P");
        return `{P t=to_string(${as(b, "V")});${this.#made(add(a.code, "t"), "P")}str_release(t);}`;
      }
      return this.#made(`add_values(${as(a, "V")},${as(b, "V")})`, "V");
    }
    const named = ({ "%": "mod", "**": "pow", min: "min", max: "max" } as Record<string, string>)[op];
    const slow = this.#made(
      named ? `f64_${named}(${this.#double(a)},${this.#double(b)})` : `(${this.#double(a)}${op}${this.#double(b)})`,
      "f64",
    );
    if (type.bits & T.DOUBLE) return slow;
    const guards: string[] = [];
    let code = named ? `i64_${named}(${a.code},${b.code})` : `(${a.code}${op}${b.code})`;
    if (op === "%") {
      if (type.bits & T.NEGZERO) guards.push(`${a.code}>=0`);
      if (type.bits & T.NAN) guards.push(`${b.code}!=0`);
      if (Math.max(a.type.hi, b.type.hi) < 2 ** 32 && b.type.lo >= 0) code = `(i64)((u32)${a.code}%(u32)${b.code})`;
    } else if (op === "*" && type.bits & T.NEGZERO) guards.push(`(${code}!=0||(${a.code}|${b.code})>=0)`);
    else if (!named && (type.hi > T.SAFE || type.lo < -T.SAFE)) code = `round_counter(${code})`;
    return this.#ifIntegers(a, b, guards, this.#made(code, "i64"), slow);
  }
  #ifIntegers(a: Value, b: Value, guards: string[], fast: string, slow: string) {
    if (![a, b].every(v => v.rep === "i64" || v.rep === "N")) return slow;
    guards.unshift(...[a, b].filter(v => v.rep === "N").map(v => `N_is_int(${v.code})`));
    return guards.length ? `if(LIKELY(${guards.join("&&")})){${fast}}else{${slow}}` : fast;
  }
  #equals(a: Value, b: Value): string {
    if ([a, b].every(v => unguessed(v).rep === "i64")) return `(${as(a, "i64")}==${as(b, "i64")})`;
    const common = T.equalPart(a.type, b.type);
    const either = a.type.bits | b.type.bits;
    if (T.within(common, T.SPECIAL))
      return `(${
        this.#tagsOf(common)
          .map(n => `${this.#isSpecial(a, n)}&&${this.#isSpecial(b, n)}`)
          .join("||") || 0
      })`;
    const integers = [a, b].every(v => v.rep === "i64" || v.rep === "N");
    if (integers && !(either & T.NEGZERO) && !(a.type.bits & b.type.bits & T.NAN)) return `(${a.code}==${b.code})`;
    if (T.within(common, T.NUMBER) && [a, b].every(v => T.within(v.type, T.NUMBER | T.UNDEF)))
      return `(${this.#double(a)}==${this.#double(b)})`;
    if (!(a.type.bits & T.NUMBER && b.type.bits & T.NUMBER) && !(common.bits & T.STRING && either & T.STR))
      return `(${as(a, "V")}==${as(b, "V")})`;
    if (T.within(a.type, T.STRING) && T.within(b.type, T.STRING)) return `str_equals(${a.code},${b.code})`;
    return `strict_equals(${as(a, "V")},${as(b, "V")})`;
  }
  #holder(receiver: Value, { object, via }: { object?: unknown; via?: Field }): Value {
    return object !== undefined ? this.#literal(object) : via ? this.#loadField(receiver, via) : receiver;
  }
  #checkAlive(holder: Value, f: Field) {
    return f.weak ? `weak_load(${this.#fieldPlace(holder, f)},${this.image.address(f.weak)});` : "";
  }
  #steps(arm: Arm, object: Value, [step, ...rest]: Step[]): string {
    if (!step || ("accessor" in step && !arm.target)) return this.#result(this.#literal(undefined));
    if ("value" in step) return this.#result(this.#literal(step.value));
    if ("accessor" in step) return this.#call(arm.target!, [undefined, object]);
    const holder = this.#holder(object, step);
    if (!step.optional && isNever(step.field.type)) return "UNREACHABLE();";
    const found = this.#loadField(holder, step.field);
    return (
      this.#checkAlive(holder, step.field) +
      this.#unlessHole(found, step.optional ? this.#steps(arm, object, rest) : "")
    );
  }

  #operation(i: Instr): string {
    const { plan } = this;
    const args = i.args.map(v => this.#value(v));
    const [a, b, c] = args;
    const absent = () => this.#result(this.#literal(undefined));
    const mayBeNegative = b && (b.type.lo < 0 || b.type.bits & (T.DOUBLE | T.STRING));
    const elements = (body: (array: Value, cls: Class) => string) =>
      this.#dispatch(a, i.arms, (arm, array) => body(array, arm.type.cls[0]));
    const checkedIndex = (array: Value, index = b, name = "n") =>
      `u64 ${name}=${this.#index(index)};if(UNLIKELY(${name}>=LEN(${array.code})))out_of_bounds();`;
    const global = () => {
      const { type } = plan.inference.globals.get(i.x)!;
      return this.#typed(`g${i.x.id}`, type);
    };
    if (i.error && !i.arms.some(arm => arm.error === i.error)) return this.#trap(i.error);

    switch (i.op) {
      case "const":
      case "keep":
      case "runtimeOnly":
        return "";
      case "fold":
        return this.#result(this.#literal(i.x));
      case "freeze":
        return elements((o, cls) =>
          cls.attributed ? `table_set(${this.#attributes(o, cls)},WHOLE,0,READ_ONLY|PERMANENT);` : "",
        );
      case "attributes":
        if (c) return elements(o => `set_attributes(${o.code},${as(b, "V")},${as(c, "i64")});`);
        return this.#made(`get_attributes(${as(a, "P")},${as(b, "V")})`, "i64");
      case "param":
        return this.#made(`a${i.x}`, plan.rep(i.type));
      case "pi":
        return this.#result(a, true);
      case "catch":
        return `throwing=0;${this.#made("thrown", "V")}`;
      case "throw":
        return `thrown=${as(a, "V")};throwing=1;${this.#unwind()}`;
      case "ret": {
        const rep = this.#resultRep(this.#instance);
        return `${[...this.#held].map(v => this.#drop(v)).join("")}return ${rep === "void" ? "" : as(a, rep)};`;
      }
      case "jmp":
      case "br": {
        const edges = i.block.succs.filter(s => i.block.taken.has(s)).map(s => this.#edge(i.block, s));
        return edges.length === 2 ? `if(${this.#truthy(a)})${edges[0]}else${edges[1]}` : edges[0];
      }
      case "nonnull":
        return this.#typeError(this.#isKind(a, "%nullish"), "undefined or null is not an object");
      case "callable":
        return this.#typeError(
          this.#test(a, T.kindPart(a.type, "function", false), T.kindPart(a.type, "function", true)),
          "value is not a function",
        );

      case "binary":
        return this.#binary(i.x, a, b);
      case "tonumber":
        return this.#ifIntegers(a, a, [], this.#made(a.code, "i64"), this.#made(this.#double(a), "f64"));
      case "round":
        return a.rep === "f64" ? this.#made(`${b.type.only}(${a.code})`, "f64") : this.#result(a);
      case "tostring":
        if (T.within(a.type, T.STRING)) return this.#result(a);
        return this.#made(a.rep === "i64" ? `str_integer(${a.code})` : `to_string(${as(a, "V")})`, "P");
      case "concat":
        return this.#made(`str_concat(${args.length},(P[]){${args.map(v => v.code)}})`, "P");
      case "not":
        return this.#made(`(!${this.#truthy(a)})`, "B");
      case "is":
        return this.#made(this.#isKind(a, i.x), "B");
      case "typeof":
        return T.TYPEOF.map(kind => `if(${this.#isKind(a, kind)}){${this.#result(this.#literal(kind))}}`).join("");
      case "seq":
        return this.#made(this.#equals(a, b), "B");
      case "leq": {
        const both = T.filter(T.join(a.type, b.type), ~T.NULLISH, true);
        const sameKind = !both.bits || [T.NUMBER, T.STRING, T.BOOL].some(bits => T.within(both, bits));
        if (!sameKind && !both.cls.length) return this.#made(`loose_equals(${as(a, "V")},${as(b, "V")})`, "B");
        return this.#made(
          `(${this.#equals(a, b)}||${this.#isKind(a, "%nullish")}&&${this.#isKind(b, "%nullish")})`,
          "B",
        );
      }
      case "lt":
      case "le":
      case "gt":
      case "ge": {
        const compare = (x: string, y: string) => this.#made(`(${x}${OPERATORS[i.op]}${y})`, "B");
        const [x, y] = args.map(unguessed);
        const numeric = this.#ifIntegers(x, y, [], compare(x.code, y.code), compare(this.#double(a), this.#double(b)));
        if (!(a.type.bits & T.STRING && b.type.bits & T.STRING)) return numeric;
        return `if(${this.#isKind(a, "string")}&&${this.#isKind(b, "string")}){${compare(`str_compare(${as(a, "P")},${as(b, "P")})`, "0")}}else{${numeric}}`;
      }
      case "instanceof":
        return this.#dispatch(b, i.arms, ({ type }) =>
          this.#made(
            this.#test(
              a,
              plan.inference.instancePart(a.type, type, true),
              plan.inference.instancePart(a.type, type, false),
            ),
            "B",
          ),
        );
      case "hash":
        return this.#made(T.within(a.type, T.STRING) ? `str_hash(${a.code})` : `hash_value(${as(a, "V")})`, "i64");
      case "native": {
        const { params, result } = NATIVES[i.x];
        const operands = args.map((v, n) =>
          params[n] === "d" ? this.#double(v) : as(v, params[n] === "i" ? "i64" : "P"),
        );
        const doubtful = args.filter((v, n) => params[n] === "p" && v.type.bits & ~T.STRING);
        const checks = doubtful
          .map(v => `if(!V_is_ref(${as(v, "V")}))${this.#trap("this operand of a built-in")}`)
          .join("");
        return (
          checks +
          (this.#hasVariable(i)
            ? `{${plan.rep(result)} r=${i.x}(${operands});${this.#made("r", plan.rep(result))}}`
            : `${i.x}(${operands});`)
        );
      }

      case "gready":
        return this.#made(plan.inference.globals.has(i.x) ? `ready${i.x.id}` : "0", "B");
      case "gget":
        return this.#result(global());
      case "gset": {
        const g = global();
        return (
          (i.x.initialized ? "" : `ready${i.x.id}=1;`) +
          (constantOf(g.type) ? "" : this.#replace(g.code, g.rep, g.type, as(a, g.rep)))
        );
      }
      case "load":
        return this.#dispatch(
          a,
          i.arms,
          (arm, o) => this.#checkAlive(o, arm.field!) + this.#result(this.#loadField(o, arm.field!)),
        );
      case "take":
        return this.#dispatch(a, i.arms, ({ field }, o) => {
          const zero = plan.counted(field!.type) ? `${this.#fieldPlace(o, field!)}=(${plan.fieldRep(field!)}){0};` : "";
          return this.#result(this.#loadField(o, field!), true) + zero;
        });
      case "store":
        return this.#dispatch(a, i.arms, (arm, o) => this.#storeField(o, arm.field!, b));
      case "prototypeOf":
      case "ownValue":
      case "get":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const cls = arm.type.cls[0];
          if (arm.how === "named") return this.#steps(arm, o, arm.steps!);
          if (arm.how === "absent") return `${this.#index(b)};${absent()}`;
          if (arm.how === "length") return this.#made(`length_of(${o.code})`, "i64");
          if (arm.how === "computed")
            return `V r=reflect_get(${o.code},${as(b, "V")},${+(i.op === "ownValue")});${this.#result({ code: "r", rep: "V", type: i.type })}`;
          if (this.#integers?.hits.has(i)) {
            const found = this.#loadElement(o, cls, "n");
            return `u64 n=${this.#index(b)};if(UNLIKELY(n>=LEN(${o.code})||!${this.#isKind(found, "number")}))${this.#leave("before")}${this.#result(found)}`;
          }
          const load = cls
            ? this.#unlessHole(this.#loadElement(o, cls, "n"), absent())
            : this.#made(`str_unit(str_code(${o.code},n))`, "P");
          return `u64 n=${this.#index(b)};${arm.safe ? load : `if(LIKELY(n<LEN(${o.code}))){${load}}else{${this.#unlessHole(mayBeNegative ? this.#spilled(o, cls) : HOLE, absent())}}`}`;
        });
      case "set":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const cls = arm.type.cls[0];
          if (arm.target) return this.#call(arm.target, [undefined, o, c], false);
          if (arm.field)
            return i.x === "declare" && cls.has(keyOf(i.args[1])!) ? "" : this.#storeField(o, arm.field, c);
          if (arm.how === "computed") return `reflect_set(${o.code},${as(b, "V")},${as(c, "V")},${+!!i.x});`;
          if (arm.how === "length")
            return `u64 n=${this.#index(c)};${this.#truncate(o, cls)}${this.#padWithHoles(o, cls)}${this.#release(c)}`;
          let outside = cls.kind === "typed" ? this.#release(c) : this.#padWithHoles(o, cls) + this.#push(o, cls, c);
          if (cls.kind === "typed" && T.hasRef(b.type))
            outside += `if(n==NO_INDEX&&V_is_ref(${as(b, "V")}))${this.#trap("a computed name on a typed array")}`;
          if (mayBeNegative && plan.spills(cls))
            outside = `if(UNLIKELY(is_negative_key(n)))table_set(${this.#table(o, cls)},2*n+1,0,${as(c, "V")});else{${outside}}`;
          if (this.#integers?.hits.has(i)) outside = this.#leave("before");
          return `u64 n=${this.#index(b)};if(${arm.safe ? 1 : `LIKELY(n<LEN(${o.code}))`}){${this.#storeElement(o, cls, c)}}else{${outside}}`;
        });
      case "present":
      case "has":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const present = (v: Value) => (v.type.bits & T.HOLE ? `!${this.#isSpecial(v, 4)}` : "1");
          if (arm.how === "length") return this.#made("1", "B");
          if (arm.how === "computed")
            return this.#made(`reflect_has(${o.code},${as(b, "V")},${+(i.x === "own")})`, "B");
          if (arm.how === "element")
            return `u64 n=${this.#index(b)};${this.#made(`(n<LEN(${o.code})?${present(this.#loadElement(o, arm.type.cls[0], "n"))}:${present(mayBeNegative ? this.#spilled(o, arm.type.cls[0]) : HOLE)})`, "B")}`;
          const tests = arm.steps!.map(s =>
            "field" in s ? present(this.#loadField(this.#holder(o, s), s.field)) : "1",
          );
          return this.#made(`(${tests.join("||") || 0})`, "B");
        });
      case "delete":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const cls = arm.type.cls[0];
          if (arm.how === "element")
            return `u64 n=${this.#index(b)};if(n<LEN(${o.code})){${this.#storeElement(o, cls, HOLE)}}${plan.spills(cls) ? `else if(is_negative_key(n))table_delete(${this.#table(o, cls)},2*n+1);` : ""}`;
          if (!arm.field) return `reflect_delete(${o.code},${as(b, "V")});`;
          return arm.field.external
            ? `table_delete(${this.#table(o, cls)},${this.image.key(arm.field.key)});`
            : this.#storeField(o, arm.field, HOLE);
        });
      case "keys":
        return `reflect_keys(${a.code},${as(b, "P")},${i.x});`;
      case "copy":
        for (const from of b.type.cls)
          for (const slot of plan.slots(from)) for (const held of plan.pointees(slot.type)) this.shared.add(held);
        return elements(o => `reflect_copy(${o.code},${as(b, "P")});`);

      case "at":
        return elements(
          (array, cls) => checkedIndex(array) + this.#unlessHole(this.#loadElement(array, cls, "n"), absent()),
        );
      case "put":
        return elements((array, cls) => checkedIndex(array) + this.#storeElement(array, cls, c));
      case "clear":
        return elements((array, cls) => {
          const rep = plan.elementRep(cls);
          return (
            checkedIndex(array) + this.#replace(this.#element(array, cls, "n"), rep, cls.elements.type, `(${rep}){0}`)
          );
        });
      case "swap":
        return elements((array, cls) => {
          const [x, y] = ["n", "m"].map(index => this.#element(array, cls, index));
          return `${checkedIndex(array)}${checkedIndex(array, c, "m")}${plan.elementRep(cls)} t=${x};${x}=${y};${y}=t;`;
        });
      case "push":
      case "pop":
      case "shift":
      case "truncate":
      case "reserve":
        return elements((array, cls) => {
          if (cls.kind === "typed") return this.#trap("resizing a typed array");
          if (i.op === "push") return this.#push(array, cls, b);
          if (i.op === "reserve") return this.#reserve(array, cls, this.#index(b));
          if (i.op === "truncate") return `u64 n=${this.#index(b)};${this.#truncate(array, cls)}`;
          const advance = i.op === "shift" ? `array_advance(${array.code},${plan.sizeOf(plan.elementRep(cls))});` : "";
          const take = this.#unlessHole(this.#loadElement(array, cls, advance ? "0" : "n"), absent(), true);
          return `if(!LEN(${array.code}))out_of_bounds();u64 n=--LEN(${array.code});${take}${advance}`;
        });

      case "create":
        return this.#dispatch(a, i.arms, ({ creates }, proto) => {
          const link = creates!.delegate
            ? this.#retain(proto) + this.#storeField(this.#self(creates!), creates!.delegate, proto, true)
            : "";
          return this.#allocate(creates!) + link + this.#finish(creates!);
        });
      case "object":
      case "closure":
      case "cell": {
        const cls = i.cls!;
        const stores = (i.x?.keys ?? []).map((key: Key, n: number) =>
          this.#storeField(this.#self(cls), cls.fields.get(key)!, args[n], true),
        );
        return `{${this.#allocate(cls)}${stores.join("")}${this.#finish(cls)}}`;
      }
      case "array": {
        const cls = i.cls!;
        const o = this.#self(cls);
        const bytes = args.length * plan.sizeOf(plan.elementRep(cls));
        const storage =
          bytes > 256
            ? this.#allocate(cls) + this.#reserve(o, cls, `${args.length}`)
            : `${this.#allocate(cls, (bytes + 3) & ~3)}array_inline(o,${plan.layout(cls).size},${args.length});`;
        const stores = args.map((v, n) => `${this.#element(o, cls, `${n}`)}=${this.#asElement(cls, v)};`);
        return `{${storage}LEN(o)=${args.length};${stores.join("")}${this.#finish(cls)}}`;
      }
      case "typed":
        return `{${this.#allocate(i.cls!)}array_zeroed(o,${this.#index(b)},${plan.sizeOf(plan.elementRep(i.cls!))});${this.#finish(i.cls!)}}`;
      case "call":
      case "new":
        return this.#dispatch(args[i.on], i.arms, ({ target, creates }, narrowed) => {
          const values = args.with(i.on, narrowed);
          if (!creates) return this.#call(target!, values);
          values[1] = this.#self(creates);
          const partial = plan.values.has(creates) ? this.#typed("s", values[1].type) : values[1];
          const discard = this.ownership.onStack.has(i) ? `clear${creates.id}(o,0);` : this.#release(partial, true);
          if (!target!.result.type.cls.length)
            return this.#allocate(creates) + this.#call(target!, values, false, discard) + this.#finish(creates);
          const choose = (r: Value, owned: boolean) =>
            `if(${this.#isKind(r, "%object")}){${this.#result(r, owned)}${discard}}else{${owned ? this.#release(r) : ""}${this.#finish(creates)}}`;
          return this.#allocate(creates) + this.#call(target!, values, choose, discard);
        });
    }
    throw new Error(`cannot emit ${i.op}`);
  }

  /** Goes on in the copy of the function that does not guess. */
  #leave(where: "before" | "after"): string {
    const i = this.#instr;
    const { guessed, liveAfter } = this.#integers!;
    const live = new Set([...liveAfter.get(i)!, ...(where === "before" ? i.args.filter(v => guessed.has(v)) : [])]);
    return `{${[...live].map(v => `v${v.id}=${this.#value(v).code};`).join("")}goto ${where}${i.id};}`;
  }
  #guess(i: Instr): string {
    const integers = this.#integers!;
    if (!integers.follows(i))
      return `${this.#operation(i)}if(UNLIKELY(!guess_${this.plan.rep(i.type)}(v${i.id},&w${i.id})))${this.#leave("after")}`;
    const operands = i.args.map(v => as(this.#value(v), "i64"));
    if (i.op !== "binary") return `w${i.id}=${operands[0]};`;
    const fits = integers.small.has(i) ? "t==(i32)t" : "is_safe(t)";
    return `{i64 t;if(UNLIKELY(!(guess_${GUESSES[i.x]}(${operands},&t)&&${fits})))${this.#leave("before")}w${i.id}=t;}`;
  }
  /** `a + b` writes into `a` when nothing else can see it, as Rust's String does. */
  #append(i: Instr): (a: string, b: string) => string {
    const { ownership } = this;
    const left = base(i.args[0]);
    const dies = !ownership.liveAfter.get(i)!.has(left) && !ownership.needs(i.args[1]).includes(left);
    if (dies && ownership.tracked(i.args[0]) && this.#held.delete(left))
      return (a, b) => `str_append(${a},${b},${+(left.op === "phi")})`;
    const store = i.block.instrs
      .slice(i.block.instrs.indexOf(i) + 1)
      .find(next =>
        next.op === "nonnull"
          ? left.op !== "get" || base(next.args[0]) !== base(left.args[0])
          : next.op !== "load" || next.x === left.x,
      )!;
    const same = (x: Instr, y: Instr): boolean =>
      base(x) === base(y) ||
      (x.op === "load" &&
        y.op === "load" &&
        x.x === y.x &&
        x.args[0] === y.args[0] &&
        !x.arms.some(a => a.field!.assigned));
    const own = (arm: Arm) => arm.field && arm.field.cls.has(arm.field.key);
    const overwrites =
      store.op === "gset"
        ? left.op === "gget" && left.x === store.x
        : store.op === "store"
          ? left.op === "load" && left.x === store.x && same(left.args[0], store.args[0])
          : store.op === "set" &&
            left.op === "get" &&
            left.args[1] === store.args[1] &&
            same(left.args[0], store.args[0]) &&
            store.arms.every(own) &&
            !store.x;
    const name = overwrites && store.args.at(-1) === i && dies && ownership.loans.has(left) ? "str_replace" : "str_add";
    return (a, b) => `${name}(${a},${b})`;
  }

  #block(b: Block, { guessed, hits }: Integers): string {
    const { ownership } = this;
    const held = (this.#held = new Set([...ownership.liveIn.get(b)!].filter(v => ownership.isOwned(v))));
    let out = `${this.#label(b)}:;\n`;
    for (const i of b.instrs.slice(0, b.length)) {
      this.#instr = i;
      const live = ownership.liveAfter.get(i)!;
      const borrowed = new Set(i.args.flatMap((v, n) => (ownership.consumes(i, n) ? [] : ownership.needs(v))));
      let code = "";
      i.args.forEach((v, n) => {
        if (i.op === "pi") return;
        if (this.checking && !isStruct(this.plan.rep(v.type)) && T.hasRef(v.type))
          code += `check_alive(${as(this.#value(v), "V")});`;
        if (!ownership.tracked(v) || !ownership.consumes(i, n)) return;
        const moved = !live.has(base(v)) && !borrowed.has(base(v)) && held.delete(base(v));
        if (!moved) code += this.#retain(this.#value(v));
      });
      if (this.#integers) code += guessed.has(i) ? this.#guess(i) : this.#operation(i);
      else
        code +=
          guessed.has(i) || hits.has(i) ? `before${i.id}:;${this.#operation(i)}after${i.id}:;` : this.#operation(i);
      if (ownership.isOwned(i)) held.add(i);
      if (!isNever(i.type)) for (const v of held) if (!live.has(v) && held.delete(v)) code += this.#drop(v);
      if (code) out += code + "\n";
    }
    return out + "UNREACHABLE();\n";
  }
  checking = false;

  #function(f: Instance): string {
    this.#instance = f;
    this.#locals = [...f.instrs()].filter(v => this.#hasVariable(v)).map(v => `${this.plan.rep(v.type)} v${v.id};`);
    const integers = new Integers(f, !this.plan.options.without.includes("integers"));
    for (const v of integers.guessed) this.#locals.push(`${integers.small.has(v) ? "i32" : "i64"} w${v.id};`);
    let body = "";
    for (this.#integers of integers.any ? [integers, undefined] : [undefined]) {
      this.#jumpedTo = new Set([f.blocks[0]]);
      const blocks: string[] = [];
      for (const b of this.#jumpedTo) blocks[b.id] = this.#block(b, integers);
      body += blocks.join("");
    }
    return `${this.#signature(f)}{\n${[...new Set(this.#locals)].join("")}\n${body}}\n`;
  }

  #children(c: Class, each: (v: Value) => string) {
    const o = this.#self(c);
    const element = c.indexed && each(this.#loadElement(o, c, "n"));
    return (
      this.plan
        .inlineFields(c)
        .map(f => (f.weak ? "" : each(this.#loadField(o, f))))
        .join("") + (element ? `for(u64 n=0,m=LEN(o);n<m;n++){${element}}` : "")
    );
  }
  #description(c: Class): string {
    const { plan, image } = this;
    const { snapshot } = plan.inference;
    const { table, attributes } = plan.layout(c);
    const order = new Map((c.ordered ?? []).map((key, n) => [key, n]));
    const position = (f: Field) => order.get(f.key) ?? order.size;
    for (const key of c.fields.keys()) if (!isHidden(key)) image.key(key);
    const fields = plan
      .inlineFields(c)
      .filter(f => !isHidden(f.key))
      .sort((a, b) => position(a) - position(b));
    const rows = fields.flatMap(f => {
      const d = c.accessors.get(f.key) ?? (c.singleton && snapshot.properties(c.singleton).get(f.key));
      return [
        image.key(f.key),
        f.offset,
        MEMBER_REPS.indexOf(f.weak ? "weak" : plan.fieldRep(f)) | (d ? flagsOf(d) << 16 : 0),
      ];
    });
    const members = image.array([...rows, 0]);
    const index = image.keySet(
      fields.map(f => f.key),
      n => members + 12 * n,
    );
    const builtin = snapshot.builtins.has(c.proto);
    const proto = !builtin && plan.inference.objects.get(c.proto)?.reflected ? image.address(c.proto) : 0;
    const unordered = [...c.accessors].some(([key, d]) => d.enumerable && (c.deletesComputed || !order.has(key)));
    const isError = !c.singleton && plan.inference.inherits(c, snapshot.realm.Error.prototype);
    return `[${plan.tags.get(c)}]={${[members, index, image.keySet(builtin ? allKeys(c.proto) : []), proto, table, attributes, +isError, +unordered, +!!c.delegate]}},\n`;
  }
  #keyDefinitions(): string {
    const { plan, image } = this;
    const { realm } = plan.inference.snapshot;
    const indexed = [...plan.tags.keys()].filter(c => c.indexed);
    const prototypes = new Set([realm.String.prototype, realm.Number.prototype, ...indexed.map(c => c.proto)]);
    const keys = new Set([...[...prototypes].flatMap(allKeys), ...indexed.flatMap(c => [...c.fields.keys()])]);
    return `#define SEQUENCE_KEYS ${image.keySet([...keys])}\n#define ERROR_KEYS ${image.keySet(["message", "cause", "stack"])}\n#define PROTO_KEY ${image.key("__proto__")}\n`;
  }

  program(): { source: string; image: Uint8Array } {
    const { plan, image } = this;
    const { roots, globals, thrown } = plan.inference;
    const { acyclic } = plan.inference.snapshot.signatures;
    const weakRule = image.address("the signature of a weak field that is read by computed key");
    const functions = plan.instances.map(f => this.#function(f));
    const classes = [...plan.tags.keys()].filter(c => !plan.values.has(c));
    const heap = classes.filter(c => plan.onHeap(c));
    const cases = (list: Class[], body: (c: Class) => string) =>
      `switch(TAG(o)){${list.map(c => `case ${plan.tags.get(c)}:${body(c)}return;\n`).join("")}}`;
    const withTable = (c: Class, call: string, extra: string) =>
      plan.layout(c).table ? `${call}(${this.#table(this.#self(c), c)},${extra});` : "";

    const destructors = classes.map(c => {
      const clear =
        this.#children(c, v => this.#release(v, true, "d")) +
        plan
          .inlineFields(c)
          .map(f => (f.weak ? `weak_release(${this.#fieldPlace(this.#self(c), f)});` : ""))
          .join("") +
        withTable(c, "table_free", "d") +
        (c.attributed ? `table_free(${this.#attributes(this.#self(c), c)},d);` : "") +
        (c.indexed ? "array_free(o);" : "");
      const discard = plan.weaklyHeld.has(c) ? "retire(o);" : "free_cell(o);";
      const free = plan.recursive.has(c)
        ? `if(UNLIKELY(d>MAX_DEPTH))return defer_free(o);clear${c.id}(o,d+1);${discard}if(!d&&UNLIKELY(deferred.length))free_deferred();`
        : `clear${c.id}(o,d);${discard}`;
      return `INLINE void clear${c.id}(P o,int d){${clear}}\n${plan.onHeap(c) ? `OUTLINE void free${c.id}(P o,int d){${free}}\n` : ""}`;
    });
    const visit = (c: Class) =>
      this.#children(c, v =>
        this.#eachReference(v, true, (p, held) => (held.some(h => plan.cyclic.has(h)) ? `visit(${p});` : "")),
      ) + withTable(c, "table_visit", "visit");

    const variables = [...globals].map(([g, { type }]) => {
      const v = this.#typed(`g${g.id}`, type);
      const stored = !constantOf(type) && !isNever(type);
      return {
        declaration: `static B ready${g.id};${stored ? `static ${v.rep} g${g.id};` : ""}\n`,
        start: stored && g.initialized ? `g${g.id}=${as(this.#literal(g.value), v.rep)};` : "",
        end: this.#release(v, true),
      };
    });
    const message = this.#typed("message", T.make(T.ATOM));
    const mainResult = this.#typed("r", roots.main.result.type);
    const tail = `
      static void free_any(P o,int d){${cases(heap, c => `free${c.id}(o,d);`)}str_free(o);}
      static void clear_any(P o){${cases(
        classes.filter(c => this.checking || plan.cyclic.has(c) || plan.arena.has(c)),
        c => `clear${c.id}(o,0);`,
      )}}
      INLINE void visit_children(P o,void visit(P)){${cases([...plan.cyclic.keys()], visit)}}
      static const Description descriptions[TAG_COUNT]={${classes
        .filter(c => c.reflected)
        .map(c => this.#description(c))
        .join("")}};
      static const B weakly_held[TAG_COUNT]={${heap.flatMap(c => (plan.weaklyHeld.has(c) ? `[${plan.tags.get(c)}]=1` : []))}};
      static P class_name(P o){switch(TAG(o)){${[...(acyclic ? plan.cyclic.keys() : [])].map(c => `case ${plan.tags.get(c)}:return(P)${image.address(c.name)};`).join("")}}return EMPTY;}
      COLD void type_error(P message){thrown=P_V(${this.#invoke(roots.newTypeError, [undefined, undefined, message])});throwing=1;}
      COLD void uncaught(void){throwing=0;${this.#invoke(roots.uncaught, [undefined, undefined, this.#typed("thrown", thrown.type, "V")])};sys_exit(1);}
      static void run(void){${[...plan.inference.snapshot.unset].map(name => `assume_unset((P)${image.address(name)});`).join("")}${variables.map(v => v.start).join("")}
        ${this.#resultRep(roots.main) === "void" ? "" : `${mainResult.rep} r=`}${this.#invoke(roots.main, [])};${this.#release(mainResult)}${this.#invoke(roots.drainJobs, [])};}\n`;
    const patterns = compilePatterns(image);
    const keys = this.#keyDefinitions();
    const { bytes, atoms, mask } = image.finish();
    const teardown = `static void release_roots(void){${variables.map(v => v.end).join("")}
      static const R objects[]={${[...image.objects.map(([, at]) => at), 0]}};for(const R*o=objects;*o;o++)clear_any(R_P(*o));}\n`;

    const structs = new Map<Class, string>();
    const declare = (c?: Class) => {
      if (!c || structs.has(c)) return;
      const fields = plan.inlineFields(c);
      for (const f of fields) declare(plan.classOfRep(plan.fieldRep(f)));
      const members = fields.map(f => `${plan.fieldRep(f)} f${f.id};`).join("") || "u32 empty;";
      structs.set(
        c,
        `typedef struct{${members}}__attribute__((aligned(4)))S${c.id};typedef struct{S${c.id} v;R t;}O${c.id};\n`,
      );
    };
    plan.values.forEach(declare);
    const tagCount = plan.tags.size + 16;
    const source = [
      `#define TAG_COUNT ${tagCount}\n#define TAG_BITS ${Math.max(8, Math.ceil(Math.log2(tagCount)))}\n`,
      `#define HAS_CYCLES ${+(plan.cyclic.size > 0)}\n#define CHECKING ${+this.checking}\n#define IMAGE_SIZE ${bytes.length}\n`,
      `${keys}#define ATOMS ${atoms}\n#define ATOM_MASK ${mask}\n`,
      `#define CLAIMS_ACYCLIC ${+acyclic}\n#define WEAK_RULE ${weakRule}\n`,
      `#include "runtime.h"\n#pragma pack(4)\n`,
      ...structs.values(),
      ...[...this.#accessTypes.values()].map(([n, rep]) =>
        rep === "none" ? "" : `typedef struct F${n}{${rep} v;}F${n};\n`,
      ),
      ...heap.map(
        c =>
          `enum{UNIQUE${c.id}=${+(!this.shared.has(c) && !c.statics.length && !plan.cyclic.has(c))}};OUTLINE void free${c.id}(P,int);\n`,
      ),
      ...[...this.#tagSets].map(([members, n]) => `static const B tags${n}[TAG_COUNT]={${members}};\n`),
      ...variables.map(v => v.declaration),
      ...plan.instances.map(f => `${this.#signature(f)};\n`),
      ...destructors,
      ...functions,
      patterns,
      tail,
      this.checking ? teardown : "",
    ];
    return { source: source.join(""), image: bytes };
  }
}
