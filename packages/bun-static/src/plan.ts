// Decides, for each class, how its instances are represented and what frees them.

import {
  changesProtocol,
  parts,
  Field,
  TYPED,
  type Class,
  type Inference,
  type Instance,
  type Region,
  type Slot,
} from "./infer";
import { capturedName } from "./lower";
import { BrokenRule, sameName } from "./signatures";
import { HIDDEN } from "./scope";
import { isHidden } from "./snapshot";
import type { Instr } from "./ssa";
import * as T from "./types";
import { constantOf, isNever, type Type } from "./types";

export interface Options {
  /** Optimizations to leave out: values, stack, borrow, regions, integers, patterns. */
  without: string[];
  /** Keep track of possible cycles whatever the signatures say. */
  doubtsAcyclic?: boolean;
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

/** As in object.h. */
export const flagsOf = (d: PropertyDescriptor) =>
  +!d.enumerable | (d.configurable ? 0 : 4) | (!("value" in d) ? (d.set ? 8 : 10) : d.writable ? 0 : 2);
export const isVisible = (slot: Slot) =>
  !(slot instanceof Field) || !isHidden(slot.key) || slot.key === HIDDEN + "lastIndex";
export const targets = (i: Instr) => i.arms.flatMap(a => a.target ?? []);
export const created = (i: Instr) => (i.cls ? [i.cls] : i.arms.flatMap(a => a.creates ?? []));

/** The storage that an instruction itself writes. */
export function written(i: Instr, arms = i.arms): [Class, Slot][] {
  if (!["set", "store", "take", "delete", "copy", ...ELEMENT_WRITES].includes(i.op)) return [];
  return arms.flatMap(arm => {
    const c = arm.type.cls[0];
    if (arm.target || arm.how === "trap") return [];
    const slots =
      arm.how === "computed"
        ? (arm.slots ?? [c.computed, c.elements, ...c.fields.values()])
        : [arm.field ?? c.elements];
    return slots.map(slot => [c, slot] as [Class, Slot]);
  });
}

/** A `double | undefined` that is only ever used as a number can go round a loop unboxed. */
function convertPhisEarly(instance: Instance) {
  const instrs = [...instance.instrs()].filter(i => i.op !== "keep");
  const phis = new Set(instrs.filter(i => i.op === "phi" && i.type.bits & T.DOUBLE && !T.hasRef(i.type)));
  const numeric = (i: Instr) => phis.has(i) || i.op === "tonumber" || (i.op === "binary" && !T.hasRef(i.type));
  for (let before = -1; before !== phis.size;) {
    before = phis.size;
    for (const i of instrs) if (!numeric(i)) for (const a of i.args) phis.delete(a);
  }
  for (const phi of phis) phi.type = T.make(T.DOUBLE);
}

/** A product that is only added up and then truncated or used as an index does not have to keep the sign of zero. */
function forgetNegativeZero(instance: Instance) {
  const instrs = [...instance.instrs()].filter(i => i.op !== "keep");
  const unsigned = new Set(instrs.filter(i => i.op === "binary" && ["+", "-", "*"].includes(i.x) && !T.hasRef(i.type)));
  const ignores = (i: Instr, operand: number) =>
    unsigned.has(i) ||
    (i.op === "binary" && (T.BITWISE.has(i.x) || (i.x === "+" && i.type.bits === T.INT))) ||
    ((i.op === "get" || i.op === "set") && operand === 1);
  for (let before = -1; before !== unsigned.size;) {
    before = unsigned.size;
    for (const i of instrs) i.args.forEach((a, n) => ignores(i, n) || unsigned.delete(a));
  }
  for (const i of unsigned)
    if (i.type.bits === (T.INT | T.NEGZERO)) i.type = T.filter(T.rangeOf(i.type), ~T.NEGZERO, false);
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
  /** Classes that may be part of a cycle or lie between two, with a store that may close it. */
  cyclic = new Map<Class, Instr>();
  /** Classes whose instances can own others of the same class, to any depth. */
  recursive = new Set<Class>();
  /** Classes that a weak field points at. */
  weaklyHeld = new Set<Class>();
  /** A call on every cycle of calls, where the stack is checked. */
  recursions = new Set<Instr>();
  tags = new Map<Class, number>();
  errors: [Instr, string][] = [];
  owner = new Map<Instr, Instance>();
  #lateStores = new Map<Slot, Instr>();
  #layouts = new Map<Class, { size: number; table: number; attributes: number; far: number }>();

  constructor(
    public inference: Inference,
    public options: Options,
  ) {
    const seen = new Set<Instance>();
    const active = new Set<Instance>();
    const visit = (instance: Instance) => {
      if (seen.has(instance)) return;
      seen.add(instance);
      active.add(instance);
      for (const i of instance.instrs()) {
        this.owner.set(i, instance);
        if (targets(i).some(f => active.has(f))) this.recursions.add(i);
        targets(i).forEach(visit);
        if (i.error) this.errors.push([i, i.error]);
        for (const c of created(i)) this.allocated.set(c, i);
        for (const [c, slot] of i.init ? [] : written(i)) {
          this.#lateStores.set(slot, i);
          if (c.frozen && isVisible(slot)) c.attributed = true;
        }
      }
      convertPhisEarly(instance);
      forgetNegativeZero(instance);
      active.delete(instance);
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
      // An entry without a value keeps an accessor's place among the keys of the side table.
      for (const [key, d] of c.enumerated ? c.accessors : [])
        c.fields.get(key)!.external = !!d.enumerable && (c.deletesComputed || !c.ordered?.includes(key));
      for (const [key, d] of c.statics.flatMap(o => [...inference.snapshot.properties(o)]))
        if (
          flagsOf(d) &&
          !isHidden(key) &&
          (!c.has(key) || (!c.singleton && (c.reflected || c.fields.get(key)!.assigned) && !c.accessors.has(key)))
        ) {
          c.attributed = true;
          c.fields.get(key)!.external ||= !c.has(key);
        }
    }
    for (const i of this.owner.keys()) if (i.op === "freeze" || (i.op === "attributes" && i.args[2])) this.#restrict(i);
    this.#markWeakFields();
    if (!options.without.includes("values")) this.#findValues();
    if (!options.without.includes("regions")) this.#findArenas();
    this.#findCycles();
    if (inference.snapshot.signatures.acyclic && !options.doubtsAcyclic) this.cyclic.clear();
  }

  #markWeakFields() {
    for (const { kind, key, rule } of this.inference.snapshot.signatures.weak) {
      if (isHidden(key)) throw new BrokenRule(`${rule}: it names an internal slot`);
      const fields = [...this.tags.keys()]
        .filter(c => kind.has(c) && !c.code?.fn.prelude)
        .flatMap(c => [...c.fields.values()])
        .filter(f => f.key === key || sameName(key, capturedName(f.key)));
      if (!fields.length)
        throw new BrokenRule(
          [`${rule}: it matches nothing`, ...new Set(this.errors.map(([, what]) => `unsupported: ${what}`))].join("\n"),
        );
      for (const f of fields.filter(f => this.pointees(f.type).length)) {
        if (f.type.cls.some(c => c.kind === "cell"))
          throw new BrokenRule(`${rule}: the variable is shared, because it is assigned after its capture`);
        if (f.external) throw new BrokenRule(`${rule}: ${f.cls.name} keeps it in a side table`);
        if (f.type.bits & ~T.SPECIAL || f.type.cls.some(c => c.indexed))
          throw new BrokenRule(`${rule}: it can hold ${T.show(f.type)}`);
        f.weak = rule;
        for (const c of f.type.cls) this.weaklyHeld.add(c);
      }
    }
    // Any other value can still go at its last use.
    const owners = new Set(this.weaklyHeld);
    const owns = (t: Type) => t.cls.some(c => owners.has(c));
    for (let before = 0; before !== owners.size;) {
      before = owners.size;
      for (const c of this.allocated.keys()) if (this.slots(c).some(s => !s.weak && owns(s.type))) owners.add(c);
    }
    for (const i of this.instances.flatMap(f => f.blocks).flatMap(b => b.instrs))
      if (i.op === "keep") i.args = i.args.filter(v => owns(v.type));
    for (const { blocks } of this.inference.snapshot.signatures.weak.length ? this.instances : []) {
      const used = new Set(blocks.flatMap(b => b.instrs).flatMap(i => i.args));
      for (const v of used) for (const a of v.args) used.add(a);
      for (const b of blocks) {
        for (const phi of b.phis) if (!used.has(phi)) this.owner.delete(phi);
        b.phis = b.phis.filter(phi => used.has(phi));
      }
    }
  }
  /** A store checks the attributes of its own object only. */
  #restrict(i: Instr) {
    i.arms = parts(i.args[0].type).map(type => ({ type, how: "call" }));
    for (const arm of i.arms) {
      const proto = arm.type.cls[0];
      const overrides = (c: Class) =>
        this.isDictionary(c) ||
        c.fields
          .values()
          .some(
            f =>
              (f.assigned || f.constructed) &&
              isVisible(f) &&
              (proto.fields.has(f.key) || (c.delegate && this.isDictionary(proto))),
          );
      if (
        !this.tags
          .keys()
          .some(
            c =>
              (c.delegate?.type.cls[0] === proto || proto.statics.some(o => this.inference.inherits(c, o))) &&
              overrides(c),
          )
      )
        continue;
      arm.how = "trap";
      this.errors.push([i, (arm.error = "restricting a prototype whose properties are overridden")]);
    }
  }
  /** Element access, iteration and the prelude take built-in objects to behave as specified. */
  #refuseExotic(c: Class) {
    if (
      c.indexed &&
      (!this.inference.snapshot.builtins.has(c.proto) ||
        c.accessors.size ||
        c.fields
          .values()
          .some(f => changesProtocol(f.key) && (f.assigned || c.statics.some(o => Object.hasOwn(o, f.key)))))
    )
      throw new Error("unsupported: an array with a prototype or protocol of its own");
  }

  isDictionary(c: Class) {
    return c.deletesComputed || !isNever(c.computed.type) || (!c.indexed && !isNever(c.elements.type));
  }
  slots(c: Class): Slot[] {
    return [...c.fields.values(), c.elements, c.computed, c.unconverted];
  }

  /** A class is copied like a Rust struct if nothing can tell: it is immutable and its identity is never observed. */
  #findValues() {
    const { values, inference } = this;
    for (const c of this.allocated.keys()) {
      if (c.indexed || c.host || c.kind === "bigint" || c.reflected || c.leaksFromConstructor || c.kind === "cell")
        continue;
      if (this.weaklyHeld.has(c) || this.slots(c).some(s => s.weak)) continue;
      if ([...c.fields.values()].every(f => c.has(f.key) && !this.#lateStores.has(f))) values.add(c);
    }
    const boxed = (t: Type) => t.cls.forEach(c => values.delete(c));
    const check = (t: Type) => (t.cls.length > 1 || t.bits & ~T.SPECIAL) && boxed(t);
    for (const i of this.owner.keys()) {
      check(i.type);
      if (i.op === "native" && i.x === "array_find") boxed(i.args[1].type);
      if (i.op === "hash" || i.op === "create") boxed(i.args[0].type);
      if (i.op === "seq" || i.op === "leq") boxed(T.equalPart(i.args[0].type, i.args[1].type));
    }
    for (const instance of this.instances) check(instance.result.type);
    for (const instance of this.instances) if (instance.constructs) boxed(instance.result.type);
    for (const slot of inference.globals.values()) check(slot.type);
    boxed(inference.thrown.type);
    for (const c of inference.classes.values()) {
      values.delete(inference.objects.get(c.proto)!);
      for (const slot of this.slots(c))
        (c.reflected || (c.strays && slot === c.elements) || (slot as Field).external ? boxed : check)(slot.type);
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
    const owning = (c: Class) => this.slots(c).filter(s => !s.weak);
    const low = new Map<Class, number>();
    const stack: Class[] = [];
    const visit = (c: Class) => {
      const index = low.size;
      low.set(c, index);
      const depth = stack.push(c) - 1;
      for (const next of owning(c).flatMap(s => this.pointees(s.type))) {
        if (!low.has(next)) visit(next);
        low.set(c, Math.min(low.get(c)!, low.get(next)!));
      }
      if (low.get(c) !== index) return;
      const component = new Set(stack.splice(depth));
      const inner = [...component]
        .flatMap(m => owning(m))
        .filter(s => this.pointees(s.type).some(p => component.has(p)));
      const store = inner.map(s => this.#lateStores.get(s)).find(Boolean);
      for (const member of component) {
        low.set(member, Infinity);
        if (inner.length) this.recursive.add(member);
        if (store) this.cyclic.set(member, store);
      }
    };
    for (const c of this.allocated.keys()) if (!low.has(c) && this.onHeap(c)) visit(c);

    // The collector has to see through whatever lies between two cycles, or it would free one layer per collection.
    const held = (c: Class) => owning(c).flatMap(s => this.pointees(s.type));
    const below = new Set(this.cyclic.keys());
    for (const c of below) for (const next of held(c)) below.add(next);
    for (let before = -1; before !== this.cyclic.size;) {
      before = this.cyclic.size;
      for (const c of below) {
        const next = !this.cyclic.has(c) && held(c).find(next => this.cyclic.has(next));
        if (next) this.cyclic.set(c, this.cyclic.get(next)!);
      }
    }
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
    let size = this.values.has(c) ? 0 : c.indexed ? 16 : this.weaklyHeld.has(c) ? 8 : 4;
    const far = c.sparse ? (size += 4) - 4 : 0;
    const attributes = c.attributed ? (size += 4) - 4 : 0;
    const table =
      this.isDictionary(c) || c.strays || [...c.fields.values()].some(f => f.external) ? (size += 4) - 4 : 0;
    for (const f of this.inlineFields(c)) {
      f.offset = size;
      size += this.sizeOf(this.fieldRep(f));
    }
    this.#layouts.set(c, (layout = { size: Math.max((size + 3) & ~3, 4), table, attributes, far }));
    return layout;
  }
}
