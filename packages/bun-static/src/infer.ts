// Whole-program type inference. Starts from "nothing runs" and grows until no type changes.

import { hasDirective, isVariadic, Lowering, SPREAD, usesThis, type Code } from "./lower";
import { NATIVES } from "./natives";
import { HIDDEN } from "./scope";
import { isHidden, type Global, type Key, type Snapshot } from "./snapshot";
import { base, Instr, toSSA, type Block, type RegBlock } from "./ssa";
import * as T from "./types";
import { constantOf, filter, instanceOf, isNever, join, make, NEVER, type Type } from "./types";

let nextSlot = 0;
export class Slot {
  id = nextSlot++;
  type = NEVER;
  growth = 0;
  readers = new Set<Instance>();
}

export class Field extends Slot {
  /** The values that build-time objects have here are part of `type`. */
  read = false;
  /** Assigned outside of a constructor, so a build-time object's value is no constant. */
  assigned = false;
  constructed = false;
  offset = 0;
  /** Lives in the object's side table instead of at an offset. */
  external = false;
  constructor(
    public cls: Class,
    public key: Key,
  ) {
    super();
  }
}

export interface Region {
  id: number;
  parent: Region | null;
}

export class Class {
  fields = new Map<Key, Field>();
  /** Notifies whoever depends on the facts below. */
  facts = new Slot();
  /** Keys that every instance has by the time anything can see it, in creation order. */
  definite: Key[] | null = null;
  /** How many of those keys are created in the same order, and before any other, in every instance. */
  ordered: Key[] | null = null;
  unsure = new Set<Key>();
  statics: any[] = [];
  singleton?: any;
  elements = new Slot();
  /** Element types by index, for as long as the array is a literal that nothing changes. */
  tuple: Slot[] | null = null;
  shrinks = false;
  /** What is stored under keys that are only known at run time. */
  computed = new Slot();
  reflected = false;
  enumerated = false;
  deletesComputed = false;
  frozen = false;
  leaksFromConstructor = false;
  code?: Code;
  region: Region | null = null;
  constructor(
    public id: number,
    public name: string,
    public kind: "object" | "array" | "typed" | "function" | "cell" | "symbol",
    public proto: any,
  ) {}
  get indexed() {
    return this.kind === "array" || this.kind === "typed";
  }
  has(key: Key) {
    if (isHidden(key)) {
      if (key === HIDDEN + "value" || this.kind === "cell" || (this.code && !this.singleton))
        return this.fields.has(key);
    } else if (this.deletesComputed || (this.enumerated && this.ordered && !this.ordered.includes(key))) return false;
    return !this.unsure.has(key) && (this.definite?.includes(key) ?? this.fields.has(key));
  }
}

/** One specialization of a function. */
export class Instance {
  params: (Slot | undefined)[] = [];
  result = new Slot();
  constructor(
    public id: number,
    public callee: Class,
    public blocks: Block[],
    public context: string,
    public caller: Instance | null,
    public region: Region | null,
    /** The class of `this`, while `this` is still under construction. */
    public constructs?: Class,
  ) {
    const used = new Set(blocks.flatMap(b => [...b.phis, ...b.instrs].flatMap(i => i.args)));
    for (const i of blocks[0].instrs) if (i.op === "param" && used.has(i)) this.params[i.x] = new Slot();
  }
  get fn() {
    return this.callee.code!.fn;
  }
  /** The instructions that can run. */
  *instrs() {
    for (const b of this.blocks) if (b.reached) yield* [...b.phis, ...b.instrs.slice(0, b.length)];
  }
  isNewThis(v: Instr) {
    return !!this.constructs && base(v).op === "param" && base(v).x === 1;
  }
}

/** One place to look for a property. A lookup goes on to the next step if the property may be absent. */
export type Step =
  { field: Field; object?: any; optional: boolean } | { value: unknown } | { accessor: PropertyDescriptor };

/** What an instruction does for one part of its operand's type. */
export interface Arm {
  type: Type;
  how: "named" | "length" | "element" | "computed" | "call" | "trap";
  steps?: Step[];
  field?: Field;
  target?: Instance;
  /** The class that `new` creates. */
  creates?: Class;
  /** The index is known to be in bounds. */
  safe?: boolean;
}

export const TYPED: Record<string, [string, Type]> = {
  Int8Array: ["i8", T.int(-128, 127)],
  Uint8Array: ["u8", T.int(0, 255)],
  Int16Array: ["i16", T.int(-32768, 32767)],
  Uint16Array: ["u16", T.int(0, 65535)],
  Int32Array: ["i32", T.INT32],
  Uint32Array: ["u32", T.int(0, 2 ** 32 - 1)],
  Float32Array: ["f32", make(T.DOUBLE)],
  Float64Array: ["f64", make(T.DOUBLE)],
};

const UNDEFINED = make(T.UNDEF);
const BOOLEAN = make(T.BOOL);
const STRING = make(T.STR);
const SMALL_FUNCTION = 200;
const LARGE_FUNCTION = 20000;
const MEGAMORPHIC = 24;
const MAX_CONTEXT = 12;
const MAX_INSTANCES = 40000;
const MAX_WORK = 1e8;
const isIndex = (key: unknown) => typeof key === "string" && /^(0|[1-9]\d*)$/.test(key);
export const filledHoles = (t: Type) => (t.bits & T.HOLE ? join(filter(t, ~T.HOLE, true), UNDEFINED) : t);
const commonPrefix = (a: Key[], b: Key[]) => a.slice(0, a.findIndex((k, n) => k !== b[n]) >>> 0);

export function keyOf(v: Instr): Key | undefined {
  const c = constantOf(v.type);
  return c && (typeof c.value === "symbol" ? c.value : v.type.cls.length ? undefined : String(c.value));
}

/** Splits a type into the parts that have their own prototype or layout. */
export function parts(t: Type): Type[] {
  const primitives = [T.STRING, T.NUMBER, T.BOOL].filter(bits => t.bits & bits).map(bits => filter(t, bits, false));
  return [...primitives, ...t.cls.map(c => instanceOf(c, t.only))];
}

export class Inference {
  classes = new Map<string, Class>();
  instances = new Map<string, Instance>();
  globals = new Map<Global, Slot>();
  objects = new Map<unknown, Class>();
  thrown = new Slot();
  roots: Record<"main" | "drainJobs" | "newTypeError" | "uncaught", Instance>;
  #ids = new Map<unknown, number>();
  #templates = new Map<string, RegBlock>();
  #regions = new Map<string, Region>();
  #queue = new Set<Instance>();
  #depth = 0;
  #work = 0;
  #current!: Instance;
  #instr!: Instr;

  constructor(public snapshot: Snapshot) {
    const main = this.#class("main", "main", "function", null);
    main.code = { fn: snapshot.main, root: { fn: snapshot.main, env: snapshot.env } };
    const root = (c: Class) => this.#instance(c, c.name, 1, "", null, null);
    const helper = (name: string) => root(this.classOf(snapshot.prelude(name)));
    this.roots = {
      main: root(main),
      drainJobs: helper("drainJobs"),
      newTypeError: helper("newTypeError"),
      uncaught: helper("uncaught"),
    };
    this.roots.newTypeError.params[2]!.type = make(T.ATOM);
    this.roots.uncaught.params[2] = this.thrown;
    for (const instance of this.#queue) {
      this.#evaluate(instance);
      this.#write(this.thrown, this.roots.newTypeError.result.type);
    }
  }

  #id(o: unknown) {
    if (!this.#ids.has(o)) this.#ids.set(o, this.#ids.size);
    return this.#ids.get(o)!;
  }
  #read(slot: Slot) {
    if (this.#current) slot.readers.add(this.#current);
    return slot.type;
  }
  #wake(slot: Slot) {
    for (const reader of slot.readers) this.#queue.add(reader);
  }
  #write(slot: Slot, t: Type) {
    if (T.widenInto(slot, t)) this.#wake(slot);
  }
  #learn<K extends keyof Class>(c: Class, fact: K, value: Class[K]) {
    if (c[fact] === value) return;
    c[fact] = value;
    this.#wake(c.facts);
  }
  #fail(what: string) {
    this.#instr.error = what;
    return NEVER;
  }

  // Classes

  #class(key: string, name: string, kind: Class["kind"], proto: unknown): Class {
    let c = this.classes.get(key);
    if (!c) this.classes.set(key, (c = new Class(this.classes.size, name, kind, proto)));
    return c;
  }
  #allocated(key: string, name: string, kind: Class["kind"], proto: unknown): Class {
    const { region } = this.#current;
    return Object.assign(this.#class(region ? `${key}@${region.id}` : key, name, kind, proto), { region });
  }
  #site() {
    return `${this.#current.context}/${this.#instr.site}`;
  }
  #typedClass(name: string) {
    const c = this.#class(name, name, "typed", this.snapshot.realm[name].prototype);
    c.elements.type = TYPED[name][1];
    this.#bornWith(c, []);
    return c;
  }
  #bornWith(c: Class, keys: Key[], ordered = keys) {
    ordered = ordered.filter(k => !isHidden(k));
    const definite = c.definite?.filter(k => keys.includes(k)) ?? keys;
    if (c.ordered) ordered = commonPrefix(c.ordered, ordered);
    if (definite.length !== c.definite?.length) this.#learn(c, "definite", definite);
    if (ordered.length !== c.ordered?.length) this.#learn(c, "ordered", ordered);
  }
  #unsure(c: Class, key: Key) {
    if (c.unsure.has(key)) return;
    c.unsure.add(key);
    if (c.ordered?.includes(key)) c.ordered = c.ordered.slice(0, c.ordered.indexOf(key));
    this.#wake(c.facts);
  }
  #field(c: Class, key: Key): Field {
    let f = c.fields.get(key);
    if (!f) {
      c.fields.set(key, (f = new Field(c, key)));
      this.#wake(c.facts);
    }
    return f;
  }
  #includeStatic(f: Field, o: unknown) {
    const d = this.snapshot.properties(o).get(f.key);
    const path = `${f.cls.kind === "object" && f.cls.proto ? f.id : this.#id(o)}.${String(f.key)}`;
    if (d && "value" in d) this.#write(f, this.typeOf(d.value, path));
  }
  #readField(f: Field): Type {
    if (!f.read) {
      f.read = true;
      for (const o of f.cls.statics) this.#includeStatic(f, o);
    }
    if (!isHidden(f.key)) this.#write(f, this.#read(f.cls.computed));
    return this.#read(f);
  }
  #assign(f: Field, t: Type) {
    this.#write(f, t);
    if (f.assigned) return;
    f.assigned = true;
    this.#wake(f.cls.facts);
  }

  typeOf(value: unknown, path?: string): Type {
    if (typeof value === "bigint") throw new Error("unsupported: BigInt");
    const isReference = Object(value) === value || typeof value === "symbol";
    return isReference ? instanceOf(this.classOf(value, path), value) : T.primitive(value);
  }
  /** Build-time containers share a class if they were found along the same `path`. */
  classOf(o: any, path = `#${this.#id(o)}`): Class {
    let c = this.objects.get(o);
    if (c) return c;
    const { snapshot } = this;
    const proto = typeof o === "symbol" ? snapshot.realm.Symbol.prototype : Object.getPrototypeOf(o);
    const properties = snapshot.properties(o);
    const keys = [...properties.keys()];
    const plain = proto === snapshot.realm.Object.prototype || !proto;
    const name = plain ? `{${keys.slice(0, 4).map(String)}}` : (proto.constructor?.name ?? "object");
    const special = (d: PropertyDescriptor) => !d.writable || !d.enumerable || (plain && typeof d.value === "function");
    if (typeof o === "symbol") c = this.#class("symbol", "symbol", "symbol", proto);
    else if (ArrayBuffer.isView(o)) {
      if (!(name in TYPED) || this.#ids.has(o.buffer)) throw new Error(`unsupported: ${name} over a shared buffer`);
      this.#id(o.buffer);
      c = this.#typedClass(name);
    } else if (Array.isArray(o) && !snapshot.builtins.has(o))
      c = this.#class(`[${path}]${this.#id(proto)}`, "Array", "array", proto);
    else if (properties.has(HIDDEN + "keys")) c = this.#class(`<${path}>${this.#id(proto)}`, name, "object", proto);
    else if (
      typeof o === "function" ||
      snapshot.prototypes.has(o) ||
      snapshot.hosts.has(o) ||
      (plain && (!proto || !keys.length)) ||
      [...properties.values()].some(special)
    ) {
      const callable = typeof o === "function";
      c = this.#class(
        `=${this.#id(o)}`,
        callable ? `function ${o.name}` : name,
        callable ? "function" : "object",
        proto,
      );
      c.singleton = o;
      const root = snapshot.closure(o);
      if (root) c.code = { fn: root.fn, root };
    } else c = this.#class(plain ? JSON.stringify(keys) : `new ${this.#id(proto)}`, name, "object", proto);

    this.objects.set(o, c);
    c.statics.push(o);
    if (typeof o !== "symbol" && !Object.isExtensible(o)) c.frozen = true;
    this.#bornWith(c, keys);
    for (const key of keys) if (this.#field(c, key).read) this.#includeStatic(c.fields.get(key)!, o);
    if (c.kind === "array")
      for (let n = 0; n < o.length; n++)
        this.#write(c.elements, n in o ? this.typeOf(o[n], `${c.id}[]`) : make(T.HOLE));
    return c;
  }
  protoOf(part: Type) {
    const { realm } = this.snapshot;
    if (part.cls.length) return part.cls[0].proto;
    return (part.bits & T.STRING ? realm.String : part.bits & T.NUMBER ? realm.Number : realm.Boolean).prototype;
  }
  inherits(c: Class, proto: any) {
    return c.proto === proto || Object.prototype.isPrototypeOf.call(proto, c.proto);
  }

  // Properties

  #lookup(part: Type, key: Key, ownOnly = false): Step[] {
    const steps: Step[] = [];
    let object = part.cls.length ? part.only : this.protoOf(part);
    let c = part.cls[0] ?? this.classOf(object);
    if (c.code && !c.singleton) {
      if (key === "name" || key === "length" || key === "prototype") this.#fail(`.${key} of a run-time function`);
    }
    for (;;) {
      this.#read(c.facts);
      const open = !isHidden(key) && (c.deletesComputed || !isNever(this.#read(c.computed)));
      const field = open ? this.#field(c, key) : c.fields.get(key);
      const d = object === undefined ? undefined : this.snapshot.properties(object).get(key);
      if (d && !("value" in d)) return [...steps, { accessor: d }];
      if (field && (object === undefined || field.assigned || open)) {
        const optional = !c.has(key);
        steps.push({ field, object, optional });
        if (!optional) return steps;
      } else if (d) return [...steps, { value: d.value }];
      if (this.snapshot.hosts.has(object)) this.#fail(`the host API .${String(key)}`);
      if (ownOnly || !c.proto) return steps;
      c = this.classOf((object = c.proto));
    }
  }
  /** Whether a lookup with these steps can find nothing. */
  static mayMiss(steps: Step[]) {
    const last = steps.at(-1);
    return !last || ("field" in last && last.optional);
  }
  #stepsType(steps: Step[], onGetter: (getter: unknown) => Type): Type {
    let t = Inference.mayMiss(steps) ? UNDEFINED : NEVER;
    for (const s of steps) {
      if ("field" in s) t = join(t, this.#readField(s.field));
      else t = join(t, "value" in s ? this.typeOf(s.value) : s.accessor.get ? onGetter(s.accessor.get) : UNDEFINED);
    }
    return t;
  }
  /** Gives a class a run-time description of its keys, and returns what a computed read can find. */
  #reflect(c: Class, enumerate: boolean, inherited: boolean): Type {
    this.#read(c.facts);
    this.#learn(c, "reflected", true);
    if (enumerate) this.#learn(c, "enumerated", true);
    if (this.snapshot.hosts.has(c.singleton)) return this.#fail("a computed member of a host API");
    let t = this.#read(c.computed);
    for (const f of c.fields.values()) if (!isHidden(f.key)) t = join(t, this.#readField(f));
    if (!inherited || !c.proto || this.snapshot.builtins.has(c.proto)) return t;
    return join(t, this.#reflect(this.classOf(c.proto), enumerate, true));
  }
  /** Whether `index` was compared against the length of `array`, and the array cannot have shrunk since. */
  #inBounds(array: Instr, index: Instr, c?: Class) {
    if (index.type.bits !== T.INT || index.type.lo < 0 || c?.shrinks) return false;
    for (let v = index; v.op === "pi"; v = v.args[0]) {
      if (v.x.test !== (v.x.holds ? "lt" : "ge")) continue;
      const limit = base(v.x.other);
      if (limit.op === "get" && keyOf(limit.args[1]) === "length" && base(limit.args[0]) === base(array)) return true;
    }
    return false;
  }
  #access(part: Type, key: Key | undefined): Arm["how"] {
    const c = part.cls[0];
    if (c) this.#read(c.facts);
    if (c?.indexed || part.bits & T.STRING)
      return key === "length" ? "length" : key === undefined || isIndex(key) || key === "-1" ? "element" : "named";
    return key !== undefined ? "named" : c ? "computed" : "trap";
  }
  #get(i: Instr): Type {
    const [object, index] = i.args;
    const key = keyOf(index);
    let result = NEVER;
    for (const type of parts(object.type)) {
      const arm: Arm = { type, how: this.#access(type, key) };
      const c = type.cls[0];
      i.arms.push(arm);
      let t = NEVER;
      if (arm.how === "length") t = c?.tuple ? T.primitive(c.tuple.length) : T.LENGTH;
      else if (arm.how === "computed") t = join(UNDEFINED, this.#reflect(c, false, true));
      else if (arm.how === "element") {
        const slot = key === undefined ? undefined : c?.tuple?.[key as any];
        arm.safe = !!slot || this.#inBounds(object, index, c);
        t = join(c ? filledHoles(this.#read(slot ?? c.elements)) : STRING, arm.safe ? NEVER : UNDEFINED);
      } else if (arm.how === "named") {
        arm.steps = this.#lookup(type, key!);
        t = this.#stepsType(arm.steps, getter => this.#call(arm, this.typeOf(getter), type, [], c));
      }
      result = join(result, t);
    }
    return result;
  }
  #changeElements(c: Class, t: Type, shrinks = false) {
    if (c.kind === "typed") return;
    this.#learn(c, "tuple", null);
    if (shrinks) this.#learn(c, "shrinks", true);
    this.#write(c.elements, t);
  }
  #set(i: Instr): Type {
    const [object, index, value] = i.args;
    const key = keyOf(index);
    for (const type of parts(object.type)) {
      const c = type.cls[0];
      const arm: Arm = { type, how: c && c.kind !== "symbol" ? this.#access(type, key) : "trap" };
      i.arms.push(arm);
      if (arm.how === "length") {
        if (c.kind === "typed") arm.how = "trap";
        this.#changeElements(c, constantOf(value.type)?.value === 0 ? NEVER : make(T.HOLE), true);
      } else if (arm.how === "element") {
        arm.safe = this.#inBounds(object, index, c);
        this.#changeElements(c, join(value.type, arm.safe || key === "0" ? NEVER : make(T.HOLE)));
      } else if (arm.how === "computed") {
        this.#write(c.computed, value.type);
        this.#reflect(c, false, true);
      } else if (arm.how === "named") {
        let d: PropertyDescriptor | undefined;
        for (let o = c.singleton ?? c.proto; o && !d && !i.x; o = Object.getPrototypeOf(o))
          d = this.snapshot.properties(o).get(key!);
        if (d?.set) this.#call(arm, this.typeOf(d.set), type, [value.type], c);
        else if (
          (d && !d.writable) ||
          (c.kind === "function" && key === "prototype") ||
          this.snapshot.hosts.has(c.singleton)
        ) {
          this.#fail(`assignment to the read-only property ${String(key)}`);
          arm.how = "trap";
        } else {
          arm.field = this.#field(c, key!);
          if (i.x === "declare" && c.has(key!)) continue;
          this.#current.isNewThis(object) ? this.#write(arm.field, value.type) : this.#assign(arm.field, value.type);
        }
      }
    }
    return UNDEFINED;
  }

  // Calls

  #instance(
    callee: Class,
    context: string,
    argc: number,
    variant: string,
    caller: Instance | null,
    region: Region | null,
    constructs?: Class,
  ) {
    const code = callee.code!;
    if (argc !== SPREAD && (code.resume || !isVariadic(code.fn))) argc = code.fn.node.params?.length ?? 0;
    const key = `${callee.id}|${context}|${argc}|${variant}|${region?.id}|${constructs?.id}`;
    let instance = this.instances.get(key);
    if (instance) return instance;
    const templateKey = `${code.fn.id}|${this.#id(code.root)}|${argc}`;
    let template = code.resume ?? this.#templates.get(templateKey);
    if (!template) this.#templates.set(templateKey, (template = new Lowering(this.snapshot, code, argc).entry));
    instance = new Instance(this.instances.size, callee, toSSA(template), context, caller, region, constructs);
    this.instances.set(key, instance);
    this.#queue.add(instance);
    return instance;
  }
  #enterRegion(): Region | null {
    const parent = this.#current.region;
    if (!this.#instr.x?.region) return parent;
    const key = `${parent?.id}|${this.#site()}`;
    let depth = 0;
    for (let r = parent; r; r = r.parent) depth++;
    if (depth === 3) return parent;
    if (!this.#regions.has(key)) this.#regions.set(key, { id: this.#regions.size, parent });
    return this.#regions.get(key)!;
  }
  #call(arm: Arm, callee: Type, receiver: Type, args: Type[], receiverClass?: Class, constructs?: Class): Type {
    const c = callee.cls[0];
    const i = this.#instr;
    if (!c.code || (c.code.fn.classNode && !constructs)) {
      arm.how = "trap";
      return c.code ? NEVER : this.#fail(`the built-in ${c.singleton.name}`);
    }
    const { fn } = c.code;
    const current = this.#current;
    let depth = 0;
    let recursive: Instance | undefined;
    for (let up: Instance | null = current; up; up = up.caller, depth++)
      if (up.fn === fn && !c.code.resume) recursive = up;

    // The prelude is generic code, so each call site gets a copy. So do small helpers and base constructors.
    const delegated = constructs && i.op === "call" && (!recursive || depth < 12);
    const small = fn.node.end - fn.node.start <= SMALL_FUNCTION && depth <= 2 && !constructs;
    const large = current.fn.parent && current.fn.node.end - current.fn.node.start > LARGE_FUNCTION;
    const costly =
      large || current.context.split("/").length > MAX_CONTEXT || i.args.some(a => a.type.cls.length > MEGAMORPHIC);
    const perSite = delegated || (!c.code.resume && !costly && (fn.prelude ? !hasDirective(fn, "use shared") : small));
    if (i.op === "call" && !delegated) constructs = undefined;
    const context = recursive && !delegated ? recursive.context : perSite ? this.#site() : `f${fn.id}`;
    const split = receiverClass && !receiverClass.indexed && usesThis(fn) && !constructs;
    const variant = delegated ? `in${current.id}` : split ? String(receiverClass.id) : "";
    const argc = i.x?.spread ? SPREAD : args.length;
    const caller = delegated || (perSite && i.op !== "new") ? current : null;
    const target = (arm.target = this.#instance(c, context, argc, variant, caller, this.#enterRegion(), constructs));
    const values = [callee, receiver, ...args];
    target.params.forEach((slot, n) => this.#write(slot!, values[n] ?? UNDEFINED));
    // Without this, a function would be evaluated again from the top for each call that it gets past.
    if (!target.blocks[0].reached && this.#depth < 200) {
      this.#depth++;
      this.#evaluate(target);
      this.#depth--;
      [this.#current, this.#instr] = [current, i];
    }
    return this.#read(target.result);
  }
  #callInstr(i: Instr): Type {
    const [callee, receiver] = i.args;
    const args = i.args.slice(2).map(a => a.type);
    const constructs = i.x.explicitThis && this.#current.isNewThis(receiver) ? this.#current.constructs : undefined;
    const read = base(callee);
    let result = NEVER;

    // A method that is constant for each class of receiver is selected by the receiver.
    const constant = (a: Arm) => a.steps?.every(s => "value" in s);
    i.on = +(read.op === "get" && base(read.args[0]) === base(receiver) && read.arms.every(constant));
    for (const type of parts(i.args[i.on].type)) {
      const step: any = i.on && this.#lookup(type, keyOf(read.args[1])!)[0];
      const f = i.on ? this.typeOf(step?.value) : type;
      if (f.cls[0]?.kind !== "function") continue;
      if (i.x.super && f.cls[0].code && hasDirective(f.cls[0].code.fn, "use factory"))
        return this.#fail(`extending ${f.cls[0].name}`);
      const arm: Arm = { type, how: "call" };
      i.arms.push(arm);
      result = join(
        result,
        this.#call(arm, f, i.on ? type : receiver.type, args, i.on ? type.cls[0] : undefined, constructs),
      );
    }
    return i.x.super && result.cls.length ? this.#fail("a constructor that returns an object") : result;
  }
  #new(i: Instr): Type {
    const args = i.args.slice(2).map(a => a.type);
    let result = NEVER;
    for (const type of parts(T.kindPart(i.args[0].type, "function", true))) {
      const arm: Arm = { type, how: "call" };
      i.arms.push(arm);
      const { singleton: f, code } = type.cls[0];
      if (!code || hasDirective(code.fn, "use factory")) {
        result = join(result, this.#call(arm, type, UNDEFINED, args));
        continue;
      }
      if (!f?.prototype || code.fn.node.generator || hasDirective(code.fn, "use call")) {
        this.#fail(f ? `new ${f.name}` : "new on a function created at run time");
        arm.how = "trap";
        continue;
      }
      const generic = code.fn.prelude && !hasDirective(code.fn, "use shared");
      const c = (arm.creates = this.#allocated(
        `new ${this.#id(f.prototype)}${generic ? this.#site() : ""}`,
        f.name,
        "object",
        f.prototype,
      ));
      const returned = this.#call(arm, type, instanceOf(c), args, c, c);
      if (returned.cls.length) return this.#fail("a constructor that returns an object");
      if (!isNever(returned)) result = join(result, instanceOf(c));
    }
    return result;
  }

  /** Finds the fields that a constructor assigns before anything else can see `this`. */
  #followConstructor(instance: Instance, entry: Birth): Birth | undefined {
    const c = instance.constructs!;
    const states = new Map<Block, Birth>([[instance.blocks[0], entry]]);
    const pending = new Set([instance.blocks[0]]);
    let exit: Birth | undefined;
    const leak = (s: Birth): Birth => {
      c.leaksFromConstructor = true;
      this.#publish(c, s);
      return { ...s, leaked: true };
    };
    const flow = (from: Block, to: Block, s: Birth) => {
      if (to.phis.some(p => instance.isNewThis(p.args[to.preds.indexOf(from)]))) s = leak(s);
      const old = states.get(to);
      states.set(to, meet(old, s));
      if (states.get(to) !== old) pending.add(to);
    };
    blocks: for (const b of pending) {
      pending.delete(b);
      let s = states.get(b)!;
      if (b.handler) flow(b, b.handler, { ...s, branched: true, leaked: b.guarded || s.leaked });
      for (const i of b.instrs.slice(0, b.length)) {
        const uses = i.args.filter(a => instance.isNewThis(a)).length;
        const arm = uses === 1 && instance.isNewThis(i.args[0]) && !i.arms[0]?.target ? i.arms[0] : undefined;
        i.init = i.op === "set" && !!arm?.field && !s.leaked;
        if (i.op === "set" && arm?.field) {
          const { key } = arm.field;
          arm.field.constructed = true;
          const assigned = s.assigned.filter(k => k !== key).concat(i.x === "declare" ? [] : [key]);
          if (i.x === "declare" && s.leaked) this.#unsure(c, key);
          s = { ...s, assigned, order: s.branched || s.order.includes(key) ? s.order : [...s.order, key] };
        } else if (i.op === "get" && arm?.steps) {
          if (!s.assigned.includes(keyOf(i.args[1])!)) this.#unsure(c, keyOf(i.args[1])!);
        } else if (i.op === "call" && uses === 1 && i.arms.length && i.arms.every(a => a.target?.constructs)) {
          const outcomes = i.arms.flatMap(a => this.#followConstructor(a.target!, s) ?? []);
          if (!outcomes.length) continue blocks;
          s = outcomes.reduce(meet);
        } else if (uses && !["pi", "nonnull", "is", "instanceof"].includes(i.op)) {
          s = leak(s);
          if (i.op === "call") for (const a of i.arms) if (a.target?.constructs) this.#followConstructor(a.target, s);
        }
        if (i.op === "ret") exit = meet(exit, s);
      }
      for (const next of b.succs) if (b.taken.has(next)) flow(b, next, s);
    }
    return exit;
  }
  #publish(c: Class, s: Birth) {
    const solid = (k: Key) => isHidden(k) || (s.assigned.includes(k) && !c.unsure.has(k));
    this.#bornWith(c, s.assigned, s.order.slice(0, s.order.findIndex(k => !solid(k)) >>> 0));
  }

  // Functions

  #evaluate(instance: Instance) {
    if (this.#work > MAX_WORK || this.instances.size > MAX_INSTANCES)
      throw new Error("unsupported: a program this large or this polymorphic");
    this.#queue.delete(instance);
    this.#current = instance;
    instance.blocks[0].reached = true;
    for (let again = true; again;) {
      again = false;
      for (const b of instance.blocks) {
        if (!b.reached) continue;
        const take = (to: Block) => {
          again ||= to.id <= b.id && !b.taken.has(to);
          b.taken.add(to);
          to.reached = true;
          const loop = to.preds.some(p => p.id >= to.id);
          const n = to.preds.indexOf(b);
          for (const phi of to.phis) {
            if (!loop) phi.type = join(phi.type, phi.args[n].type);
            else if (T.widenInto(phi, phi.args[n].type) && to.id <= b.id) again = true;
          }
        };
        if (b.handler) take(b.handler);
        let i: Instr;
        b.length = 0;
        do {
          b.length = this.#convertObjects(b.instrs[b.length]) ?? b.length;
          i = this.#instr = b.instrs[b.length++];
          i.arms = [];
          i.error = undefined;
          i.type = join(i.type, this.#transfer(i));
          this.#work += 1 + i.arms.length * (1 + (i.type.cls.length >> 4));
        } while (!isNever(i.type));
        if (i.op === "jmp") take(b.succs[0]);
        else if (i.op === "br") b.succs.forEach((s, n) => isNever(T.truthy(i.args[0].type, !n)) || take(s));
      }
    }
    if (!instance.constructs) return;
    if (instance.caller) return void this.#queue.add(instance.caller);
    const exit = this.#followConstructor(instance, { assigned: [], order: [], branched: false, leaked: false });
    if (exit) this.#publish(instance.constructs!, exit);
  }

  /** Inserts a call to ToPrimitive in front of an operator, once an object reaches it, and returns where. */
  #convertObjects(i: Instr): number | undefined {
    const keyed = ["get", "set", "has", "delete"].includes(i.op);
    if (!keyed && !["binary", "tonumber", "tostring", "lt", "le", "gt", "ge", "leq"].includes(i.op)) return;
    const { block } = i;
    // The right operand may have got its conversion in an earlier round, and the left one goes first.
    const position = i.args[1]?.site === i.site ? i.args[1].args[0] : i;
    let first: number | undefined;
    const insert = (op: string, args: Instr[], x: unknown) => {
      const added = new Instr(op, args, x, block, i.site, i.node);
      first ??= block.instrs.indexOf(position);
      block.instrs.splice(block.instrs.indexOf(position), 0, added);
      return added;
    };
    const helper = (name: string) => [insert("const", [], this.snapshot.prelude(name)), insert("const", [], undefined)];
    if (i.op === "leq") {
      const coerces = (a: Instr, b: Instr) => a.type.cls.length && b.type.bits & ~T.NULLISH;
      if (coerces(i.args[0], i.args[1]) || coerces(i.args[1], i.args[0]))
        Object.assign(i, { op: "call", args: [...helper("looseEquals"), ...i.args], x: {} });
      return;
    }
    i.args = i.args.map((a, n) => {
      if ((keyed && n !== 1) || !a.type.cls.some(c => !keyed || c.kind !== "symbol")) return a;
      const hint = keyed || i.op === "tostring" ? "string" : i.x === "+" ? "default" : "number";
      return insert("call", [...helper(keyed ? "toKey" : "toPrimitive"), a, insert("const", [], hint)], {});
    });
    return first;
  }

  instancePart(t: Type, constructor: Type, holds: boolean) {
    const proto = constructor.only?.prototype;
    return proto ? filter(t, holds ? 0 : ~0, c => (c.kind !== "symbol" && this.inherits(c, proto)) === holds) : t;
  }
  #narrow(t: Type, { test, holds, other, key }: any): Type {
    const equality = (t: Type) => (holds ? T.equalPart : T.unequalPart)(t, other.type);
    switch (test) {
      case "truthy":
        return T.truthy(t, holds);
      case "is":
        return T.kindPart(t, other, holds);
      case "instanceof":
        return this.instancePart(t, other.type, holds);
      case "seq":
        return equality(t);
      case "field":
        return filter(t, ~T.NULLISH, c => {
          const steps = this.#lookup(instanceOf(c, t.only), key);
          return (
            c.indexed || steps.some(s => "accessor" in s) || !isNever(equality(this.#stepsType(steps, () => NEVER)))
          );
        });
    }
    return T.orderedPart(t, test, other.type, holds);
  }

  #transfer(i: Instr): Type {
    const [a, b] = i.args.map(v => v.type);
    const { realm } = this.snapshot;
    const arrays = () => {
      i.arms = a.cls.filter(c => c.indexed).map(c => ({ type: instanceOf(c), how: "element" }));
      return i.arms.map(arm => arm.type.cls[0]);
    };
    const create = (c: Class, keys: Key[]) => {
      this.#bornWith((i.cls = c), keys);
      keys.forEach((key, n) => this.#write(this.#field(c, key), i.args[n].type));
      return instanceOf(c);
    };
    const global = () => {
      if (!this.globals.has(i.x)) {
        this.globals.set(i.x, new Slot());
        if (i.x.initialized) this.#write(this.globals.get(i.x)!, this.typeOf(i.x.value));
      }
      return this.globals.get(i.x)!;
    };
    const test = (part: (holds: boolean) => Type) => T.bool(!isNever(part(true)), !isNever(part(false)));

    switch (i.op) {
      case "const":
        return isNever(i.type) ? this.typeOf(i.x) : i.type;
      case "param":
        return this.#current.params[i.x] ? this.#read(this.#current.params[i.x]!) : UNDEFINED;
      case "pi":
        return this.#narrow(a, i.x);
      case "catch":
        return this.#read(this.thrown);
      case "ret":
      case "throw":
        this.#write(i.op === "ret" ? this.#current.result : this.thrown, a);
      case "jmp":
      case "br":
        return NEVER;
      case "unsupported":
        return this.#fail(i.x);
      case "nonnull":
        return T.within(a, T.NULLISH) ? NEVER : UNDEFINED;
      case "callable":
        return a.cls.some(c => c.kind === "function") ? UNDEFINED : NEVER;
      case "runtimeOnly":
        return UNDEFINED;
      case "freeze":
        for (const c of a.cls) c.frozen = true;
        return UNDEFINED;

      case "binary":
        if (i.x !== "+" || !((a.bits | b.bits) & T.STRING)) return T.arithmetic(i.x, a, b);
        return join(STRING, T.arithmetic("+", filter(a, ~T.STRING, false), filter(b, ~T.STRING, false)));
      case "tonumber":
        return T.toNumber(a);
      case "round":
        return a.bits & T.DOUBLE ? make(T.DOUBLE) : a;
      case "tostring":
        return T.within(a, T.STRING) ? a : STRING;
      case "concat":
        return STRING;
      case "not":
        return test(holds => T.truthy(a, !holds));
      case "is":
        return test(holds => T.kindPart(a, i.x, holds));
      case "typeof":
        return T.TYPEOF.filter(k => !isNever(T.kindPart(a, k, true)))
          .map(T.primitive)
          .reduce(join);
      case "seq":
        return test(holds => (holds ? T.equalPart : T.unequalPart)(a, b));
      case "leq":
      case "gready":
        return BOOLEAN;
      case "lt":
      case "le":
      case "gt":
      case "ge":
        return test(holds => T.orderedPart(a, i.op, b, holds));
      case "instanceof": {
        const ordinary = (f: any) =>
          f?.prototype && f[Symbol.hasInstance] === realm.Function.prototype[Symbol.hasInstance];
        if (!b.cls.every(c => ordinary(c.singleton)) || !b.cls.length)
          return this.#fail("instanceof with this right operand");
        return b.cls.map(c => test(holds => this.instancePart(a, instanceOf(c), holds))).reduce(join);
      }
      case "hash":
        return T.int(0, 2 ** 29 - 1);
      case "native":
        return NATIVES[i.x].result;
      case "prototypeOf":
        i.arms = parts(a).map(type => ({ type, how: "named", steps: [{ value: this.protoOf(type) }] }));
        return i.arms.map(arm => this.typeOf(this.protoOf(arm.type))).reduce(join, NEVER);

      case "gget":
        return this.#read(global());
      case "gset":
        this.#write(global(), a);
        return UNDEFINED;
      case "load":
      case "take":
      case "store":
        i.arms = a.cls.map(c => ({ type: instanceOf(c), how: "named", field: this.#field(c, i.x) }));
        if (i.op !== "store") return i.arms.map(arm => this.#readField(arm.field!)).reduce(join, NEVER);
        for (const arm of i.arms) this.#assign(arm.field!, b);
        return UNDEFINED;
      case "get":
        return this.#get(i);
      case "set":
        return this.#set(i);
      case "has":
      case "delete": {
        const key = keyOf(i.args[1]);
        let result = NEVER;
        for (const type of parts(a)) {
          const c = type.cls[0];
          const arm: Arm = { type, how: c ? this.#access(type, key) : "trap" };
          i.arms.push(arm);
          if (arm.how === "computed") this.#reflect(c, false, true);
          if (i.op === "has") {
            if (arm.how === "named") arm.steps = this.#lookup(type, key!, i.x === "own");
            for (const s of arm.steps ?? []) if ("field" in s) this.#readField(s.field);
          } else if (arm.how === "computed") this.#learn(c, "deletesComputed", true);
          else if (arm.how === "element" && c.kind === "array") this.#changeElements(c, make(T.HOLE));
          else if (arm.how !== "named" || this.#lookup(type, key!, true).some(s => "accessor" in s)) arm.how = "trap";
          else {
            this.#assign((arm.field = this.#field(c, key!)), NEVER);
            this.#unsure(c, key!);
          }
          result = join(result, arm.steps ? T.bool(arm.steps.length, Inference.mayMiss(arm.steps)) : BOOLEAN);
        }
        return result;
      }
      case "keys":
        for (const c of b.cls) this.#reflect(c, true, !!(i.args[2].type.bits & T.TRUE));
        for (const c of arrays()) this.#changeElements(c, STRING);
        return UNDEFINED;
      case "ownValue":
        i.arms = a.cls.map(c => ({ type: instanceOf(c), how: "computed" }));
        return a.cls.map(c => this.#reflect(c, false, false)).reduce(join, NEVER);
      case "copy":
        i.arms = a.cls.map(c => ({ type: instanceOf(c), how: "computed" }));
        for (const to of a.cls) {
          this.#reflect(to, false, true);
          for (const from of b.cls) {
            this.#reflect(from, true, false);
            this.#write(to.computed, from.computed.type);
            for (const f of from.fields.values()) if (!isHidden(f.key)) this.#assign(this.#field(to, f.key), f.type);
          }
        }
        return UNDEFINED;

      case "at":
      case "pop":
      case "shift":
        if (i.op !== "at") for (const c of arrays()) this.#changeElements(c, NEVER, true);
        return filledHoles(
          arrays()
            .map(c => this.#read(c.elements))
            .reduce(join, NEVER),
        );
      case "present":
        return T.bool(
          true,
          arrays().some(c => this.#read(c.elements).bits & T.HOLE),
        );
      case "push":
      case "put":
        for (const c of arrays()) this.#changeElements(c, i.args.at(-1)!.type);
        return UNDEFINED;
      case "truncate":
      case "clear":
      case "swap":
      case "reserve":
        for (const c of arrays()) this.#changeElements(c, NEVER, i.op === "truncate");
        return UNDEFINED;

      case "object": {
        const { keys, tag, open } = i.x;
        const shared = keys.length && !open && !this.#current.fn.prelude;
        const key = shared ? JSON.stringify(keys) + tag : `{}${this.#site()}`;
        return create(
          this.#allocated(key, `{${keys.slice(0, 4)}}${tag ?? ""}`, "object", realm.Object.prototype),
          keys,
        );
      }
      case "create": {
        const proto = constantOf(a)?.value;
        if (typeof proto !== "object") return this.#fail("Object.create with a prototype made at run time");
        return create(this.#allocated(`create${this.#site()}|${this.#id(proto)}`, "{}", "object", proto), []);
      }
      case "cell":
        return create(
          this.#allocated(`cell${i.x.v.id}${this.#current.context}`, `let ${i.x.v.name}`, "cell", null),
          i.x.keys,
        );
      case "closure": {
        const { fn, root, resume }: Code = i.x.code;
        const key = `fn${fn.id}|${this.#id(resume ?? root)}|${this.#current.context}`;
        const c = this.#allocated(
          key,
          `${resume ? "frame" : "closure"} ${fn.name}`,
          "function",
          realm.Function.prototype,
        );
        c.code = i.x.code;
        return create(c, i.x.keys);
      }
      case "array": {
        const c = this.#allocated(`[]${this.#site()}`, "Array", "array", realm.Array.prototype);
        if (!c.definite) c.tuple = i.args.map(() => new Slot());
        i.args.forEach((v, n) => {
          this.#write(c.elements, v.type);
          if (c.tuple) this.#write(c.tuple[n], v.type);
        });
        return create(c, []);
      }
      case "typed":
        return create(this.#typedClass(a.only), []);
      case "call":
        return this.#callInstr(i);
      case "new":
        return this.#new(i);
    }
    throw new Error(`unknown operation ${i.op}`);
  }
}

interface Birth {
  assigned: Key[];
  order: Key[];
  /** Paths have created different keys, so the order of later ones is not fixed. */
  branched: boolean;
  leaked: boolean;
}

function meet(a: Birth | undefined, b: Birth): Birth {
  if (!a) return b;
  const assigned = a.assigned.filter(k => b.assigned.includes(k));
  const order = commonPrefix(a.order, b.order);
  const branched = a.branched || b.branched || order.length < Math.max(a.order.length, b.order.length);
  const leaked = a.leaked || b.leaked;
  const same = assigned.length === a.assigned.length && order.length === a.order.length;
  return same && branched === a.branched && leaked === a.leaked ? a : { assigned, order, branched, leaked };
}
