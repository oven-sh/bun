// Decides, for each class, how its instances are represented and what frees them.

import { Field, TYPED, type Class, type Inference, type Instance, type Region, type Slot } from "./infer";
import { isHidden } from "./snapshot";
import type { Instr } from "./ssa";
import * as T from "./types";
import { constantOf, isNever, type Type } from "./types";

export interface Options {
  /** Optimizations to leave out: values, stack, borrow, regions. */
  without: string[];
}

/** A C type of runtime.h, or `S<id>` / `O<id>` for a value class and its optional form. */
export type Rep = string;

const SIZES: Record<Rep, number> = {
  none: 0,
  B: 1,
  i8: 1,
  u8: 1,
  i16: 2,
  u16: 2,
  i32: 4,
  u32: 4,
  f32: 4,
  R: 4,
  N32: 4,
};
const MAX_VALUE_SIZE = 32;
const MAX_OPTIONAL_FIELDS = 8;
const FIRST_TAG = 16;
const ELEMENT_WRITES = ["push", "put", "pop", "shift", "truncate", "clear", "swap", "keys"];

export const targets = (i: Instr) => i.arms.flatMap(a => a.target ?? []);
export const created = (i: Instr) => (i.cls ? [i.cls] : i.arms.flatMap(a => a.creates ?? []));

/** The storage that an instruction itself writes. */
export function written(i: Instr): [Class, Slot][] {
  if (!["set", "store", "take", "delete", "copy", ...ELEMENT_WRITES].includes(i.op)) return [];
  return i.arms.flatMap(arm => {
    const c = arm.type.cls[0];
    if (arm.target || arm.how === "trap") return [];
    const slots = arm.how === "computed" ? [c.computed, ...c.fields.values()] : [arm.field ?? c.elements];
    return slots.map(slot => [c, slot] as [Class, Slot]);
  });
}

/** A `double | undefined` that is only ever used as a number can go round a loop unboxed. */
function convertPhisEarly(instance: Instance) {
  const instrs = [...instance.instrs()];
  const phis = new Set(instrs.filter(i => i.op === "phi" && i.type.bits & T.DOUBLE && !T.hasRef(i.type)));
  const numeric = (i: Instr) => phis.has(i) || i.op === "tonumber" || (i.op === "binary" && !T.hasRef(i.type));
  for (let before = -1; before !== phis.size;) {
    before = phis.size;
    for (const i of instrs) if (!numeric(i)) for (const a of i.args) phis.delete(a);
  }
  for (const phi of phis) phi.type = T.make(T.DOUBLE);
}

export class Plan {
  /** Reachable specializations, callees first. */
  instances: Instance[] = [];
  /** Classes that are instantiated at run time, with one place where. */
  allocated = new Map<Class, Instr>();
  values = new Set<Class>();
  arena = new Set<Class>();
  /** Classes of a region that outlive it, with the reason. */
  escaped = new Map<Class, string>();
  /** Classes that may be part of a cycle, with a store that may close it. */
  cyclic = new Map<Class, Instr>();
  /** Classes whose instances can own others of the same class, to any depth. */
  recursive = new Set<Class>();
  tags = new Map<Class, number>();
  errors: [Instr, string][] = [];
  owner = new Map<Instr, Instance>();
  #lateStores = new Map<Slot, Instr>();
  #layouts = new Map<Class, { size: number; table: number }>();

  constructor(
    public inference: Inference,
    public options: Options,
  ) {
    const seen = new Set<Instance>();
    const visit = (instance: Instance) => {
      if (seen.has(instance)) return;
      seen.add(instance);
      for (const i of instance.instrs()) {
        this.owner.set(i, instance);
        targets(i).forEach(visit);
        if (i.error) this.errors.push([i, i.error]);
        for (const c of created(i)) this.allocated.set(c, i);
        for (const [c, slot] of i.init ? [] : written(i)) {
          this.#lateStores.set(slot, i);
          if (c.frozen) throw new Error(`unsupported: a store to ${c.name}, which may be frozen`);
        }
      }
      convertPhisEarly(instance);
      this.instances.push(instance);
    };
    Object.values(inference.roots).forEach(visit);

    for (const c of inference.classes.values()) {
      if (this.allocated.has(c) || c.statics.length) this.tags.set(c, FIRST_TAG + this.tags.size);
      this.#refuseExotic(c);
      const optional = [...c.fields.values()].filter(f => !c.has(f.key) && !isHidden(f.key));
      const sparse = optional.filter(f => !f.constructed && !isNever(f.type)).length > MAX_OPTIONAL_FIELDS;
      for (const f of optional)
        f.external = c.enumerated || c.deletesComputed || (!f.constructed && (sparse || this.isDictionary(c)));
    }
    if (!options.without.includes("values")) this.#findValues();
    if (!options.without.includes("regions")) this.#findArenas();
    this.#findCycles();
  }

  /** Element access, iteration and the prelude take built-in objects to behave as specified. */
  #refuseExotic(c: Class) {
    const { builtins, library } = this.inference.snapshot;
    const fields = [...c.fields.values()];
    const changesElements = ({ key }: Field) =>
      typeof key === "symbol" || /^(constructor|undefined|null|true|false|NaN|Infinity|[-\d].*)$/.test(key);
    if (c.indexed && (!builtins.has(c.proto) || fields.some(changesElements)))
      throw new Error("unsupported: an array with a prototype or protocol of its own");
    const steps = this.inference.snapshot.prelude("Steps").prototype;
    if (this.inference.inherits(c, steps) && (this.isDictionary(c) || fields.some(f => f.assigned && !isHidden(f.key))))
      throw new Error("unsupported: changing a built-in iterator");
    if (library.has(c.singleton) && (this.isDictionary(c) || fields.some(f => f.assigned)))
      throw new Error("unsupported: changing a built-in object at run time");
  }

  isDictionary(c: Class) {
    return c.deletesComputed || !isNever(c.computed.type);
  }
  slots(c: Class): Slot[] {
    return [...c.fields.values(), c.elements, c.computed];
  }

  /** A class is copied like a Rust struct if nothing can tell: it is immutable and its identity is never observed. */
  #findValues() {
    const { values, inference } = this;
    for (const c of this.allocated.keys()) {
      if (c.indexed || c.reflected || c.leaksFromConstructor || c.kind === "cell") continue;
      if ([...c.fields.values()].every(f => c.has(f.key) && !this.#lateStores.has(f))) values.add(c);
    }
    const boxed = (t: Type) => t.cls.forEach(c => values.delete(c));
    const check = (t: Type) => (t.cls.length > 1 || t.bits & ~T.SPECIAL) && boxed(t);
    for (const i of this.owner.keys()) {
      check(i.type);
      if (i.op === "hash" || i.op === "create") boxed(i.args[0].type);
      if (i.op === "seq" || i.op === "leq") boxed(T.equalPart(i.args[0].type, i.args[1].type));
    }
    for (const instance of this.instances) check(instance.result.type);
    for (const slot of inference.globals.values()) check(slot.type);
    boxed(inference.thrown.type);
    for (const c of inference.classes.values()) {
      values.delete(inference.objects.get(c.proto)!);
      for (const slot of this.slots(c)) (c.reflected || (slot as Field).external ? boxed : check)(slot.type);
    }
    const state = new Map<Class, "open" | "done">();
    const measure = (c: Class) => {
      if (state.get(c) === "open") values.delete(c);
      if (state.has(c) || !values.has(c)) return;
      state.set(c, "open");
      for (const f of c.fields.values()) f.type.cls.forEach(measure);
      state.set(c, "done");
      if (values.has(c) && this.layout(c).size > MAX_VALUE_SIZE) values.delete(c);
    };
    [...values].forEach(measure);
    this.#layouts.clear();
  }

  /** The heap classes that a value of this type points at, looking through value classes. */
  pointees(t: Type): Class[] {
    if (t.only !== undefined) return [];
    return t.cls.flatMap(c =>
      this.values.has(c) ? this.slots(c).flatMap(s => this.pointees(s.type)) : this.allocated.has(c) ? [c] : [],
    );
  }

  /** The borrow check for regions: nothing that outlives a region may be able to point into it. */
  #findArenas() {
    const { arena, inference } = this;
    for (const c of this.allocated.keys()) if (c.region && !this.values.has(c)) arena.add(c);
    const heldIn = (region: Region | null, t: Type, reason: string) => {
      for (const c of this.pointees(t)) {
        let r = region;
        while (r && r !== c.region) r = r.parent;
        if (!r && arena.delete(c)) this.escaped.set(c, reason);
      }
    };
    heldIn(null, inference.thrown.type, "it is thrown");
    for (const [g, slot] of inference.globals) heldIn(null, slot.type, `it is stored in the variable ${g.v.name}`);
    for (const [i, instance] of this.owner)
      if (i.op === "call" && i.x.region) heldIn(instance.region, i.type, "it is returned");
    for (let before = -1; before !== arena.size;) {
      before = arena.size;
      for (const c of this.tags.keys()) {
        if (this.values.has(c)) continue;
        for (const slot of this.slots(c))
          heldIn(arena.has(c) ? c.region : null, slot.type, `it is stored in ${c.name}`);
      }
    }
  }

  /** A new object can only point at older ones, so a cycle needs a later store within one strongly connected component. */
  #findCycles() {
    const low = new Map<Class, number>();
    const stack: Class[] = [];
    const visit = (c: Class) => {
      const index = low.size;
      low.set(c, index);
      const depth = stack.push(c) - 1;
      for (const next of this.slots(c).flatMap(s => this.pointees(s.type))) {
        if (!low.has(next)) visit(next);
        low.set(c, Math.min(low.get(c)!, low.get(next)!));
      }
      if (low.get(c) !== index) return;
      const component = new Set(stack.splice(depth));
      const inner = [...component]
        .flatMap(m => this.slots(m))
        .filter(s => this.pointees(s.type).some(p => component.has(p)));
      const store = inner.map(s => this.#lateStores.get(s)).find(Boolean);
      for (const member of component) {
        low.set(member, Infinity);
        if (inner.length) this.recursive.add(member);
        if (store) this.cyclic.set(member, store);
      }
    };
    for (const c of this.allocated.keys()) if (!low.has(c) && this.onHeap(c)) visit(c);
  }

  onHeap(c: Class) {
    return this.allocated.has(c) && !this.values.has(c) && !this.arena.has(c);
  }
  valueClass(t: Type): Class | undefined {
    return this.values.has(t.cls[0]) ? t.cls[0] : undefined;
  }
  /** Whether a value of this type may have to be released. */
  counted(t: Type): boolean {
    if (t.only !== undefined) return false;
    const value = this.valueClass(t);
    if (value) return this.slots(value).some(s => this.counted(s.type));
    return !!(t.bits & T.STR) || t.cls.some(c => this.onHeap(c));
  }

  rep(t: Type): Rep {
    const value = this.valueClass(t);
    if (value) return (t.bits ? "O" : "S") + value.id;
    if (!(t.bits & T.NUMBER)) return t.bits && T.within(t, T.BOOL) ? "B" : "P";
    if (T.hasRef(t)) return "V";
    return t.bits === T.INT ? "i64" : t.bits === T.DOUBLE ? "f64" : t.bits & T.DOUBLE ? "V" : "N";
  }
  #packed(t: Type): Rep {
    const rep = this.rep(t);
    if (rep === "P") return "R";
    if (rep === "N") return t.lo >= -(2 ** 30) && t.hi <= T.INT32.hi ? "N32" : rep;
    return rep === "i64" && t.lo >= T.INT32.lo && t.hi <= T.INT32.hi ? "i32" : rep;
  }
  fieldType(f: Field): Type {
    return f.cls.has(f.key) ? f.type : T.join(f.type, T.make(T.HOLE));
  }
  fieldRep(f: Field): Rep {
    const t = this.fieldType(f);
    if (f.external) return "V";
    return !f.cls.reflected && (isNever(f.type) || constantOf(t)) ? "none" : this.#packed(t);
  }
  elementRep(c: Class): Rep {
    return c.kind === "typed" ? TYPED[c.name][0] : this.#packed(c.elements.type);
  }
  classOfRep(rep: Rep): Class | undefined {
    return /^[SO]\d/.test(rep) ? (this.#byId ??= [...this.inference.classes.values()])[+rep.slice(1)] : undefined;
  }
  #byId?: Class[];
  sizeOf(rep: Rep): number {
    const c = this.classOfRep(rep);
    return c ? this.layout(c).size + (rep[0] === "O" ? 4 : 0) : (SIZES[rep] ?? 8);
  }
  inlineFields(c: Class): Field[] {
    const fields = [...c.fields.values()].filter(f => !f.external && this.fieldRep(f) !== "none");
    return fields.sort((a, b) => +(this.fieldRep(a) === "B") - +(this.fieldRep(b) === "B"));
  }
  /** `table` is the offset of the pointer to the side table, or 0. */
  layout(c: Class) {
    let layout = this.#layouts.get(c);
    if (layout) return layout;
    let size = this.values.has(c) ? 0 : c.indexed ? 16 : 4;
    const table = this.isDictionary(c) || [...c.fields.values()].some(f => f.external) ? (size += 4) - 4 : 0;
    for (const f of this.inlineFields(c)) {
      f.offset = size;
      size += this.sizeOf(this.fieldRep(f));
    }
    this.#layouts.set(c, (layout = { size: Math.max((size + 3) & ~3, 4), table }));
    return layout;
  }
}
