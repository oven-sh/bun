// SSA with types and ownership to C.

import { Image, STRING_TAG } from "./image";
import { keyOf, type Arm, type Class, type Field, type Instance, type Step } from "./infer";
import { NATIVES } from "./natives";
import { parameterOf, type Ownership } from "./ownership";
import { created, type Plan, type Rep } from "./plan";
import { isHidden, type Key } from "./snapshot";
import { base, type Block, type Instr } from "./ssa";
import * as T from "./types";
import { constantOf, isNever, type Type } from "./types";

/** A C expression without side effects. */
interface Value {
  code: string;
  rep: Rep;
  type: Type;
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
const as = (v: Value, rep: Rep) => convert(v.code, v.rep, rep);

export class Emitter {
  plan: Plan;
  image: Image;
  /** Classes that some code takes a second reference to. The others are uniquely owned and never counted. */
  shared = new Set<Class>();
  retains: Instr[] = [];
  #accessTypes = new Map<string, [number, Rep]>();
  #keys = new Map<Key, number>();
  #instance!: Instance;
  #instr!: Instr;
  #held = new Set<Instr>();
  #jumpedTo = new Set<Block>();

  constructor(public ownership: Ownership) {
    this.plan = ownership.plan;
    this.image = new Image(this.plan);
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
    return `(${this.#tagsOf(yes).map(one).join("||") || 0})`;
  }
  #isKind(v: Value, kind: string) {
    return this.#test(v, T.kindPart(v.type, kind, true), T.kindPart(v.type, kind, false));
  }
  /** Runs the code for the arm that the value belongs to. Arms with the same code share it. */
  #dispatch(v: Value, arms: Arm[], body: (arm: Arm, narrowed: Value) => string): string {
    const groups = new Map<string, number[]>();
    for (const arm of arms) {
      const tags = this.#tagsOf(arm.type);
      if (!tags.length) continue;
      const code =
        arm.how === "trap"
          ? this.#trap(this.#instr.error ?? `${this.#instr.op} on ${T.show(arm.type)}`)
          : body(arm, this.#narrow(v, arm.type));
      groups.set(code, [...(groups.get(code) ?? []), ...tags]);
    }
    const covered = [...groups.values()].flat().length;
    const checked = ["get", "set", "call", "new", "delete"].includes(this.#instr.op);
    const cases = [...groups].sort((a, b) => a[1].length - b[1].length);
    const partial = !covered || (!checked && covered < this.#tagsOf(v.type).length);
    const last = partial ? this.#trap(`this receiver of a built-in`) : cases.pop()![0];
    if (!cases.length) return `{${last}}`;
    const labeled = cases.map(([code, tags]) => `${tags.map(t => `case ${t}:`).join("")}{${code}}break;\n`);
    return `switch(${this.#tag(v, checked ? T.NULLISH : 0)}){\n${labeled.join("")}default:{${last}}}`;
  }
  #trap(what: string) {
    return `sys_trap((P)${this.image.address(what)});`;
  }
  #truthy(v: Value): string {
    if (v.rep === "B" || v.rep === "i64") return `(${v.code}!=0)`;
    if (!(v.type.bits & (T.NUMBER | T.STRING))) return this.#test(v, T.truthy(v.type, true), T.truthy(v.type, false));
    return `${v.rep}_truthy(${v.code})`;
  }
  #double(v: Value) {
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
    if (v.rep === "i64" || v.rep === "B") return `(i32)${v.code}`;
    return v.rep === "N" ? `N_int32(${v.code})` : `to_int32(${this.#double(v)})`;
  }
  /** As an unsigned index, which is out of bounds for anything that is no index. */
  #index(v: Value) {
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
      const rep = this.plan.rep(phi.type);
      copies += `${rep} t${phi.id}=${rep === "f64" ? this.#double(this.#value(input)) : as(this.#value(input), rep)};`;
      assignments += `v${phi.id}=t${phi.id};`;
      if (live.has(phi) && ownership.isOwned(phi) && ownership.tracked(input) && !dying.delete(base(input)))
        copies += this.#retain(this.#value(input));
    }
    this.#jumpedTo.add(to);
    return `{${copies}${[...dying].map(v => this.#drop(v)).join("")}${assignments}goto b${to.id};}`;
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
    if (!this.#keys.has(key)) this.#keys.set(key, this.#keys.size);
    const name = `${this.#keys.get(key)} ${rep}`;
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
    return `${this.#table(object, f.cls)},(P)${this.image.address(f.key)},${+this.plan.isDictionary(f.cls)}`;
  }
  #loadField(object: Value, f: Field): Value {
    const type = this.plan.fieldType(f);
    if (f.external) return this.#typed(`table_get(${this.#tableArguments(object, f)},${f.id & 4095})`, type, "V");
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
    return this.#replace(this.#fieldPlace(object, f), rep, fresh ? T.NEVER : this.plan.fieldType(f), as(v, rep));
  }
  #element(array: Value, c: Class, index: string) {
    return `((${this.#access("0", this.plan.elementRep(c))}*)DATA(${array.code}))[${index}].v`;
  }
  #loadElement(array: Value, c: Class, index: string) {
    return this.#typed(this.#element(array, c, index), c.elements.type, this.plan.elementRep(c));
  }
  #asElement(c: Class, v: Value) {
    const rep = this.plan.elementRep(c);
    if (c.kind === "array") return as(v, rep);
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
  #call(f: Instance, args: (Value | undefined)[], useResult = true, onThrow = ""): string {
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
      if (T.within(a.type, T.STRING) && T.within(b.type, T.STRING))
        return this.#made(`str_add(${a.code},${b.code})`, "P");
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
  #steps(arm: Arm, object: Value, [step, ...rest]: Step[]): string {
    if (!step || ("accessor" in step && !arm.target)) return this.#result(this.#literal(undefined));
    if ("value" in step) return this.#result(this.#literal(step.value));
    if ("accessor" in step) return this.#call(arm.target!, [undefined, object]);
    const holder = step.object === undefined ? object : this.#literal(step.object);
    if (!step.optional && isNever(step.field.type)) return "UNREACHABLE();";
    return this.#unlessHole(this.#loadField(holder, step.field), step.optional ? this.#steps(arm, object, rest) : "");
  }

  #operation(i: Instr): string {
    const { plan } = this;
    const args = i.args.map(v => this.#value(v));
    const [a, b, c] = args;
    const absent = () => this.#result(this.#literal(undefined));
    const elements = (body: (array: Value, cls: Class) => string) =>
      this.#dispatch(a, i.arms, (arm, array) => body(array, arm.type.cls[0]));
    const checkedIndex = (array: Value, index = b, name = "n") =>
      `u64 ${name}=${this.#index(index)};if(UNLIKELY(${name}>=LEN(${array.code})))out_of_bounds();`;
    const global = () => {
      const { type } = plan.inference.globals.get(i.x)!;
      return this.#typed(`g${i.x.id}`, type);
    };
    if (i.error && !i.arms.some(arm => arm.how === "trap")) return this.#trap(i.error);

    switch (i.op) {
      case "const":
      case "runtimeOnly":
      case "freeze":
        return "";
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
        const numeric = this.#ifIntegers(a, b, [], compare(a.code, b.code), compare(this.#double(a), this.#double(b)));
        if (!(a.type.bits & T.STRING && b.type.bits & T.STRING)) return numeric;
        return `if(${this.#isKind(a, "string")}&&${this.#isKind(b, "string")}){${compare(`str_compare(${as(a, "P")},${as(b, "P")})`, "0")}}else{${numeric}}`;
      }
      case "instanceof":
        return this.#dispatch(
          b,
          b.type.cls.map(f => ({ type: T.instanceOf(f), how: "call" })),
          ({ type }) =>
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
        return this.#hasVariable(i)
          ? `{${plan.rep(result)} r=${i.x}(${operands});${this.#made("r", plan.rep(result))}}`
          : `${i.x}(${operands});`;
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
        return this.#dispatch(a, i.arms, (arm, o) => this.#result(this.#loadField(o, arm.field!)));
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
          if (arm.how === "length") return this.#made(`length_of(${o.code})`, "i64");
          if (arm.how === "computed")
            return `V r=reflect_get(${o.code},${as(b, "V")},${+(i.op === "ownValue")});${this.#result({ code: "r", rep: "V", type: i.type })}`;
          const load = cls
            ? this.#unlessHole(this.#loadElement(o, cls, "n"), absent())
            : this.#made(`str_unit(str_code(${o.code},n))`, "P");
          return `u64 n=${this.#index(b)};${arm.safe ? load : `if(LIKELY(n<LEN(${o.code}))){${load}}else{${absent()}}`}`;
        });
      case "set":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const cls = arm.type.cls[0];
          if (arm.target) return this.#call(arm.target, [undefined, o, c], false);
          if (arm.field)
            return i.x === "declare" && cls.has(keyOf(i.args[1])!) ? "" : this.#storeField(o, arm.field, c);
          if (arm.how === "computed") return `reflect_set(${o.code},${as(b, "V")},${as(c, "V")});`;
          if (arm.how === "length")
            return `u64 n=${this.#index(c)};${this.#truncate(o, cls)}${this.#padWithHoles(o, cls)}${this.#release(c)}`;
          const outside = cls.kind === "typed" ? this.#release(c) : this.#padWithHoles(o, cls) + this.#push(o, cls, c);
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
            return `u64 n=${this.#index(b)};${this.#made(`(n<LEN(${o.code})&&${present(this.#loadElement(o, arm.type.cls[0], "n"))})`, "B")}`;
          const tests = arm.steps!.map(s =>
            "field" in s ? present(this.#loadField(s.object ? this.#literal(s.object) : o, s.field)) : "1",
          );
          return this.#made(`(${tests.join("||") || 0})`, "B");
        });
      case "delete":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const cls = arm.type.cls[0];
          if (arm.how === "element")
            return `u64 n=${this.#index(b)};if(n<LEN(${o.code})){${this.#storeElement(o, cls, HOLE)}}`;
          return arm.field && !arm.field.external
            ? this.#storeField(o, arm.field, HOLE)
            : `table_delete(${this.#table(o, cls)},${as(b, "V")});`;
        });
      case "keys":
        return `reflect_keys(${a.code},${as(b, "P")},${c.code});`;
      case "copy":
        for (const from of b.type.cls)
          for (const slot of plan.slots(from)) for (const held of plan.pointees(slot.type)) this.shared.add(held);
        return elements(
          o => `if(${this.#isKind(b, "%indexed")}||${this.#isKind(b, "string")})${this.#trap("spreading elements into an object")}
          if(${this.#isKind(b, "%object")})reflect_copy(${o.code},${as(b, "P")});`,
        );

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

      case "object":
      case "closure":
      case "cell":
      case "create": {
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
          return this.#allocate(creates) + this.#call(target!, values, false, discard) + this.#finish(creates);
        });
    }
    throw new Error(`cannot emit ${i.op}`);
  }

  #block(b: Block): string {
    const { ownership } = this;
    const held = (this.#held = new Set([...ownership.liveIn.get(b)!].filter(v => ownership.isOwned(v))));
    let out = `b${b.id}:;\n`;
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
      code += this.#operation(i);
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
    this.#jumpedTo = new Set([f.blocks[0]]);
    const blocks: string[] = [];
    for (const b of this.#jumpedTo) blocks[b.id] = this.#block(b);
    return `${this.#signature(f)}{\n${this.#locals.join("")}\n${blocks.join("")}}\n`;
  }

  #children(c: Class, each: (v: Value) => string) {
    const o = this.#self(c);
    const element = c.indexed && each(this.#loadElement(o, c, "n"));
    return (
      this.plan
        .inlineFields(c)
        .map(f => each(this.#loadField(o, f)))
        .join("") + (element ? `for(u64 n=0,m=LEN(o);n<m;n++){${element}}` : "")
    );
  }
  #description(c: Class): string {
    const { plan, image } = this;
    const { snapshot } = plan.inference;
    const { table } = plan.layout(c);
    const position = (f: Field) => c.ordered!.indexOf(f.key) >>> 0;
    const fields = plan
      .inlineFields(c)
      .filter(f => !isHidden(f.key))
      .sort((a, b) => position(a) - position(b));
    const rows = fields.map(f => {
      const d = (c.singleton && snapshot.properties(c.singleton).get(f.key)) || {
        enumerable: true,
        writable: true,
        value: 0,
      };
      return `{${image.address(f.key)},${f.offset},REP_${plan.fieldRep(f)},${+d.enumerable},${+!!d.writable},${+!("value" in d)}},`;
    });
    const builtin = snapshot.builtins.has(c.proto);
    const inherited: Key[] = [];
    for (let o = builtin ? c.proto : null; o; o = Object.getPrototypeOf(o)) inherited.push(...Reflect.ownKeys(o));
    const proto = !builtin && plan.inference.objects.get(c.proto)?.reflected ? image.address(c.proto) : 0;
    const isError = plan.inference.inherits(c, snapshot.realm.Error.prototype);
    return `[${plan.tags.get(c)}]={(const Member[]){${rows.join("")}{0}},(const R[]){${[...inherited.map(k => image.address(k)), 0]}},${proto},${table},${+isError}},\n`;
  }

  program(): { source: string; image: Uint8Array } {
    const { plan, image } = this;
    const { roots, globals, thrown } = plan.inference;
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
        withTable(c, "table_free", "d") +
        (c.indexed ? "array_free(o);" : "");
      const free = plan.recursive.has(c)
        ? `if(UNLIKELY(d>MAX_DEPTH))return defer_free(o);clear${c.id}(o,d+1);free_cell(o);if(!d&&UNLIKELY(deferred.length))free_deferred();`
        : `clear${c.id}(o,d);free_cell(o);`;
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
      COLD void type_error(P message){thrown=P_V(${this.#invoke(roots.newTypeError, [undefined, undefined, message])});throwing=1;}
      COLD void uncaught(void){throwing=0;${this.#invoke(roots.uncaught, [undefined, undefined, this.#typed("thrown", thrown.type, "V")])};sys_exit(1);}
      static void run(void){${variables.map(v => v.start).join("")}
        ${this.#resultRep(roots.main) === "void" ? "" : `${mainResult.rep} r=`}${this.#invoke(roots.main, [])};${this.#release(mainResult)}${this.#invoke(roots.drainJobs, [])};}\n`;
    const bytes = image.finish();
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
      `#include "runtime.h"\n#pragma pack(4)\n`,
      ...structs.values(),
      ...[...this.#accessTypes.values()].map(([n, rep]) =>
        rep === "none" ? "" : `typedef struct F${n}{${rep} v;}F${n};\n`,
      ),
      ...heap.map(
        c =>
          `enum{UNIQUE${c.id}=${+(!this.shared.has(c) && !c.statics.length && !plan.cyclic.has(c))}};OUTLINE void free${c.id}(P,int);\n`,
      ),
      ...variables.map(v => v.declaration),
      ...plan.instances.map(f => `${this.#signature(f)};\n`),
      ...destructors,
      ...functions,
      tail,
      this.checking ? teardown : "",
    ];
    return { source: source.join(""), image: bytes };
  }
}
