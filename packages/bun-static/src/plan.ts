// Decides, for each class, how its instances are represented and what frees them.

import { usesFFI } from "./addresses";
import {
  changesProtocol,
  Field,
  parts,
  TYPED,
  type Class,
  type Inference,
  type Instance,
  type Region,
  type Slot,
} from "./infer";
import { isIdleKey } from "./lower";
import { HIDDEN } from "./scope";
import { isHidden } from "./snapshot";
import { base, dominates, Instr } from "./ssa";
import * as T from "./types";
import { constantOf, isNever, type Type } from "./types";

export interface Options {
  /** Optimizations to leave out: values, stack, borrow, drops, regions, integers, chains, patterns. */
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
const MAX_REMOVABLE_FIELDS = 32;
/** Counting the keys of an object looks at each of those, while a side table knows its number. */
const MAX_COUNTED_FIELDS = 4;
const MAX_OPTIONAL_FIELDS = 8;
const FIRST_TAG = 16;
const ELEMENT_WRITES = ["push", "put", "pop", "shift", "truncate", "clear", "swap", "keys"];

/** As in object.h. */
export const flagsOf = (d: PropertyDescriptor) =>
  +!d.enumerable | (d.configurable ? 0 : 4) | (!("value" in d) ? (d.set ? 8 : 10) : d.writable ? 0 : 2);
export const isVisible = (slot: Slot) =>
  !(slot instanceof Field) || !isHidden(slot.key) || slot.key === HIDDEN + "lastIndex";
const NONE: never[] = [];
const WRITES = new Set(["set", "store", "take", "delete", "copy", ...ELEMENT_WRITES]);
export function targets(i: Instr): Instance[] {
  if (!i.arms.length) return NONE;
  let all: Instance[] | undefined;
  for (const { target } of i.arms) if (target) (all ??= []).push(target);
  return all ?? NONE;
}
export function created(i: Instr): Class[] {
  if (i.cls) return [i.cls];
  if (!i.arms.length) return NONE;
  let all: Class[] | undefined;
  for (const { creates } of i.arms) if (creates) (all ??= []).push(creates);
  return all ?? NONE;
}

/** The storage that an instruction itself writes. */
export function written(i: Instr, arms = i.arms): [Class, Slot][] {
  if (!arms.length || !WRITES.has(i.op)) return NONE;
  const all: [Class, Slot][] = [];
  for (const arm of arms) {
    const c = arm.type.cls[0];
    if (arm.target || arm.how === "trap") continue;
    if (arm.how !== "computed") all.push([c, arm.field ?? c.elements]);
    else for (const slot of arm.slots ?? [c.computed, c.elements, ...c.fields.values()]) all.push([c, slot]);
  }
  return all;
}

/** A literal that is destructured or iterated goes through a choice that only has one outcome. Without that, it can be on the stack. */
function bypassPhis(instance: Instance) {
  const literals = new Map<Instr, Instr>();
  for (const b of instance.blocks)
    for (const phi of b.reached ? b.phis : []) {
      if (phi.type.bits || phi.type.cls.length !== 1 || phi.type.cls[0].dynamic) continue;
      const [first, other] = phi.args.filter((_, n) => b.preds[n].taken.has(b)).map(base);
      const made = literals.get(first) ?? first;
      if (!other && made?.op === "array" && made.block !== b && dominates(made.block, b)) literals.set(phi, made);
    }
  if (!literals.size) return;
  for (const b of instance.blocks) {
    b.phis = b.phis.filter(phi => !literals.has(phi));
    for (const i of [...b.phis, ...b.instrs]) i.args = i.args.map(v => literals.get(v) ?? v);
  }
}

/** An item of something unknown may be a character. It gets a second name, for integers.ts to guess that it is a number there. */
function nameItems(instance: Instance) {
  const names = new Map<Instr, Instr>();
  for (const b of instance.blocks)
    for (const phi of b.reached ? b.phis : []) {
      const { type } = phi;
      if (type.bits & T.DOUBLE && type.cls.length && phi.args.some(v => v.type.bits && !(v.type.bits & T.NUMBER)))
        names.set(phi, Object.assign(new Instr("pi", [phi], { test: "item" }, b), { type, instance }));
    }
  for (const b of names.size ? instance.blocks : [])
    for (const i of [...b.phis, ...b.instrs]) i.args = i.args.map(v => names.get(v) ?? v);
  for (const name of names.values()) (name.block.instrs.unshift(name), name.block.length++);
}

/** A `double | undefined` that is only ever used as a number can go round a loop unboxed. */
function convertPhisEarly(instrs: Instr[]) {
  const phis = new Set(instrs.filter(i => i.op === "phi" && i.type.bits & T.DOUBLE && !T.hasRef(i.type)));
  const numeric = (i: Instr) => phis.has(i) || i.op === "tonumber" || (i.op === "binary" && !T.hasRef(i.type));
  for (let before = 0; before !== phis.size;) {
    before = phis.size;
    for (const i of instrs) if (!numeric(i)) for (const a of i.args) phis.delete(a);
  }
  for (const phi of phis) phi.type = T.make(T.DOUBLE);
}

/** As in `(n / 10) | 0`. */
function forgetFractions(instrs: Instr[]) {
  const isSafe = ({ type: t }: Instr) => t.bits === T.INT && !t.cls.length && t.lo > -T.SAFE && t.hi < T.SAFE;
  const quotients = new Set(
    instrs.filter(
      i =>
        i.op === "binary" &&
        i.x === "/" &&
        !i.dynamic &&
        i.args.every(isSafe) &&
        T.constantOf(i.args[1].type)?.value > 0,
    ),
  );
  for (const i of quotients.size ? instrs : [])
    if (i.op !== "binary" || !T.BITWISE.has(i.x)) for (const a of i.args) quotients.delete(a);
  for (const i of quotients) i.type = T.int(Math.min(i.args[0].type.lo, 0), Math.max(i.args[0].type.hi, 1));
}

/** A product that is only added up and then truncated or used as an index does not have to keep the sign of zero. */
function forgetNegativeZero(instrs: Instr[]) {
  if (!instrs.some(i => i.op === "binary" && i.type.bits === (T.INT | T.NEGZERO))) return;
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

/** The operands whose lengths together may be more than the language allows, which throws a `RangeError`. */
export function measuredOperands(i: Instr): Instr[] {
  if (i.op === "call" || i.op === "new") return i.x?.spread && !i.x.target ? i.args.slice(-1) : NONE;
  const joins = i.op === "concat" || (i.op === "binary" && i.x === "+");
  if (!joins) return NONE;
  const texts = i.args.filter(v => v.type.bits & T.STR && !(v.op === "tostring" && !(v.args[0].type.bits & T.STR)));
  // One that only adds a few characters, and not over and over, needs no way out: see "tooLong" in snapshot.ts.
  const isLong = (v: Instr) => v.op === "const" && typeof v.x === "string" && v.x.length > 1024;
  const grows =
    !T.textsHaveLeeway() ||
    i.args.some(isLong) ||
    i.block.guarded ||
    [i.node, i.node?.parent].some(n => n?.type === "AssignmentExpression");
  return texts.length > (grows ? 0 : 1) ? i.args : [];
}
/** Turns `a + b + c` into one `concat` of strings. Each operand is still converted in its turn. */
function fuseConcatenations(instance: Instance) {
  const joins = (i: Instr) =>
    i.type.bits === T.STR &&
    !i.type.cls.length &&
    (i.op === "concat" || (i.op === "binary" && i.args.some(v => T.within(v.type, T.STRING))));
  const instrs = instance.instrs();
  if (!instrs.some(joins)) return;
  const uses = Map.groupBy(
    instrs.flatMap(i => i.args),
    v => v,
  );
  const isInside = (v: Instr, i: Instr) => v.node.parent === i.node || (v.block === i.block && v === i.args[0]);
  for (const i of instrs.filter(joins)) {
    const { block } = i;
    i.args = i.args.flatMap(v => {
      if (joins(v) && uses.get(v)!.length === 1 && isInside(v, i) && v.args.length < 32) {
        const { args } = v;
        Object.assign(v, { op: "keep", args: [], type: T.make(T.UNDEF) });
        return args;
      }
      if (T.within(v.type, T.STRING)) return v;
      const insert = (op: string, args: Instr[], x: unknown, type: Type) => {
        const added = Object.assign(new Instr(op, args, x, block, i.site, i.node), { type, instance });
        block.instrs.splice(block.instrs.indexOf(i), 0, added);
        return (block.length++, added);
      };
      if (!i.dynamic)
        return insert("tostring", [v], undefined, T.make(v.type.bits & (T.NUMBER | T.STR) ? T.STR : T.ATOM));
      return Object.assign(insert("binary", [v, insert("const", [], "", T.primitive(""))], "+", i.type), {
        dynamic: i.dynamic,
      });
    });
    Object.assign(i, { op: "concat", dynamic: undefined });
  }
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
  /** A call on every cycle of calls, where the stack is checked. */
  recursions = new Set<Instr>();
  tags = new Map<Class, number>();
  errors: [Instr, string][] = [];
  owner = new Map<Instr, Instance>();
  /** The idle fields of frames that something stores to. */
  idleKeys = new Set<unknown>();
  #lateStores = new Map<Slot, Instr>();
  #layouts = new Map<Class, { size: number; table: number; attributes: number; far: number }>();

  constructor(
    public inference: Inference,
    public options: Options,
  ) {
    const seen = new Set<Instance>();
    const active = new Set<Instance>();
    const counted = new Set<Class>();
    const visit = (instance: Instance) => {
      if (seen.has(instance)) return;
      seen.add(instance);
      active.add(instance);
      fuseConcatenations(instance);
      bypassPhis(instance);
      if (!inference.snapshot.open && !instance.fn.prelude) nameItems(instance);
      for (const i of instance.instrs()) {
        this.owner.set(i, instance);
        if (i.op === "native" && i.x === "reflect_count") for (const c of i.args[0].type.cls) counted.add(c);
        if (!i.arms.length && !i.cls && !i.error) continue;
        const callees = targets(i);
        if (callees.some(f => active.has(f))) this.recursions.add(i);
        callees.forEach(visit);
        if (i.error) this.errors.push([i, i.error]);
        for (const c of created(i)) this.allocated.set(c, i);
        for (const [c, slot] of i.init ? [] : written(i)) {
          this.#lateStores.set(slot, i);
          if (c.frozen && isVisible(slot)) c.attributed = true;
        }
      }
      const users = instance.instrs().filter(i => i.op !== "keep");
      convertPhisEarly(users);
      forgetNegativeZero(users);
      forgetFractions(users);
      active.delete(instance);
      this.instances.push(instance);
    };
    Object.values(inference.roots).forEach(visit);
    for (const entry of inference.entries.values()) {
      visit(entry);
      for (const i of entry.instrs()) if (i.op === "entry") this.recursions.add(i);
    }

    for (const c of inference.classes.values()) {
      if (c.replacement) continue;
      if (c.dynamic) {
        // The runtime makes these and stores to them.
        const somewhere = this.allocated.get(c) ?? inference.roots.main.blocks[0].instrs[0];
        this.allocated.set(c, somewhere);
        this.#lateStores.set(c.computed, somewhere);
        this.tags.set(c, FIRST_TAG + this.tags.size);
        continue;
      }
      if (this.allocated.has(c) || c.statics.length) this.tags.set(c, FIRST_TAG + this.tags.size);
      this.#refuseExotic(c);
      const optional = [...c.fields.values()].filter(f => !c.has(f.key) && !isHidden(f.key));
      const sparse = optional.filter(f => !f.constructed && !isNever(f.type)).length > MAX_OPTIONAL_FIELDS;
      for (const f of optional) f.external = c.enumerated || (!f.constructed && (sparse || this.isDictionary(c)));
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
      if (c.enumerated && c.deletesComputed) this.#findRemovable(c, counted.has(c));
    }
    this.#dropIdleStores();
    if (!inference.snapshot.parts && usesFFI(inference.snapshot.text)) this.#findKeepers();
    for (const i of this.owner.keys()) if (i.op === "keep") i.args = [];
    for (const i of this.owner.keys()) if (i.op === "freeze" || (i.op === "attributes" && i.args[2])) this.#restrict(i);
    if (!options.without.includes("values")) this.#findValues();
    if (!options.without.includes("regions")) this.#findArenas();
  }

  /**
   * The keys that every instance begins with need no side table to keep their order, unless one is deleted and comes back.
   * Such a key is slower than one that has always been in the table, so this is for classes that hardly ever lose one.
   */
  #findRemovable(c: Class, isCounted: boolean) {
    const pays = !c.expectsDeletion && !(isCounted && c.ordered?.length! > MAX_COUNTED_FIELDS);
    // That variable is for test/removable.test.ts.
    if (c.kind !== "object" || c.accessors.size || !(pays || process.env.BUN_STATIC_REMOVABLE)) return;
    for (const key of c.ordered?.slice(0, MAX_REMOVABLE_FIELDS) ?? []) {
      if (typeof key !== "string" || /^[-\d]/.test(key) || c.unsure.has(key) || !c.definite!.includes(key)) return;
      if (c.statics.some(o => flagsOf(this.inference.snapshot.properties(o).get(key)!))) return;
      Object.assign(c.fields.get(key)!, { external: false, removable: true });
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
  /** Unless the value can lead to the key of a weak collection, or to the target of a WeakRef, which is always dynamic. */
  #dropIdleStores() {
    const instrs = [...this.owner.keys()];
    const stores = instrs.filter(i => i.op === "store" && isIdleKey(i.x));
    if (!stores.length) return;
    const lists = instrs.flatMap(i => (i.op === "native" && i.x === "weak_watch" ? i.args[0].type.cls : []));
    const leads = this.#leadingTo(lists.flatMap(c => c.elements.type.cls));
    for (const i of stores)
      if (i.args[1].type.cls.some(c => leads.has(c))) this.idleKeys.add(i.x);
      else Object.assign(i, { op: "keep", arms: [] });
  }
  /** Those classes, and all that may lead to one. */
  #leadingTo(targets: Iterable<Class>) {
    const [leads, holders] = [new Set(targets), new Map<Class, Class[]>()];
    for (const c of this.inference.classes.values())
      if (c.dynamic || c.host || c.replacement) leads.add(c);
      else if (this.allocated.has(c))
        for (const { type } of this.slots(c)) for (const to of type.cls) holders.getOrInsert(to, []).push(c);
    for (const c of leads) for (const holder of holders.get(c) ?? []) leads.add(holder);
    return leads;
  }
  /** These may hold bytes that native code has the address of. A value or an object on the stack loses a field that is not read again. */
  keepers = new Set<Class>();
  /** The functions with held variables that may lead to bytes. */
  holders = new Set<Instance>();
  #findKeepers() {
    const leads = this.#leadingTo(this.allocated.keys().filter(c => c.kind === "typed"));
    const mayLead = ({ type }: Instr) => type.only === undefined && type.cls.some(c => leads.has(c));
    for (const f of this.instances) {
      const holds = f.instrs().filter(i => i.op === "keep" && typeof i.x === "number");
      const slots = new Set(holds.flatMap(i => (mayLead(i.args[0]) ? i.x : [])));
      // Any other value only replaces what the variable has had.
      for (const i of holds) if (slots.has(i.x)) Object.assign(i, { op: "hold", args: i.args.filter(mayLead) });
      if (slots.size) this.holders.add(f);
    }
    for (const c of leads) {
      const maker = this.owner.get(this.allocated.get(c)!);
      if (maker && !maker.fn.prelude && c.kind !== "function" && c.kind !== "cell") this.keepers.add(c);
    }
  }
  slots(c: Class): Slot[] {
    return [...c.fields.values(), c.elements, c.computed, c.unconverted];
  }

  /** A class is copied like a Rust struct if nothing can tell: it is immutable and its identity is never observed. */
  #findValues() {
    const { values, inference } = this;
    for (const c of this.allocated.keys()) {
      if (
        c.dynamic ||
        c.indexed ||
        c.host ||
        c.kind === "bigint" ||
        c.reflected ||
        c.leaksFromConstructor ||
        this.keepers.has(c) ||
        c.kind === "cell"
      )
        continue;

      if ([...c.fields.values()].every(f => c.has(f.key) && !this.#lateStores.has(f))) values.add(c);
    }
    const boxed = (t: Type) => t.cls.forEach(c => values.delete(c));
    const check = (t: Type) => (t.cls.length > 1 || t.bits & ~T.SPECIAL) && boxed(t);
    for (const i of this.owner.keys()) {
      check(i.type);
      if (i.op === "native" && i.x === "array_find") boxed(i.args[1].type);
      if (i.op === "hold") for (const v of i.args) boxed(v.type);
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
        (c.dynamic || c.reflected || (c.strays && slot === c.elements) || (slot as Field).external ? boxed : check)(
          slot.type,
        );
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
    if (!arena.size) return;
    const heldIn = (region: Region | null, t: Type, reason: string) => {
      for (const c of this.pointees(t)) {
        let r = region;
        while (r && r !== c.region) r = r.parent;
        if (!r && arena.delete(c)) this.escaped.set(c, reason);
      }
    };
    for (const i of this.owner.keys())
      if (i.op === "native" && i.x === "weak_watch") for (const v of i.args) heldIn(null, v.type, "it is weak");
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

  onHeap(c: Class) {
    return this.allocated.has(c) && !this.values.has(c) && !this.arena.has(c);
  }
  valueClass(t: Type): Class | undefined {
    return t.cls.length && this.values.has(t.cls[0]) ? t.cls[0] : undefined;
  }
  /** Whether a value of this type may be of a class that has one owner. */
  isTracked(t: Type): boolean {
    if (t.only !== undefined || !t.cls.length) return false;
    const value = this.valueClass(t);
    if (value) return this.slots(value).some(s => this.isTracked(s.type));
    return t.cls.some(c => this.mayBeOwned(c));
  }
  mayBeOwned(c: Class) {
    return !c.dynamic && c.kind !== "symbol" && c.kind !== "bigint" && this.onHeap(c);
  }
  /** Whether a value of this type may point at the heap. */
  isTraced(t: Type): boolean {
    if (t.only !== undefined) return false;
    if (!t.cls.length) return !!(t.bits & T.STR);
    const value = this.valueClass(t);
    if (value) return this.slots(value).some(s => this.isTraced(s.type));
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
    if (f.external || f.cls.dynamic) return "V";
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
    if (c.dynamic) return [];
    const fields = [...c.fields.values()].filter(f => !f.external && this.fieldRep(f) !== "none");
    return fields.sort((a, b) => +(this.fieldRep(a) === "B") - +(this.fieldRep(b) === "B"));
  }
  /** `table` is the offset of the pointer to the side table, or 0. */
  layout(c: Class) {
    let layout = this.#layouts.get(c);
    if (layout) return layout;
    if (c.dynamic) return { size: c.indexed ? 32 : c.kind === "function" ? 24 : 20, table: 0, attributes: 0, far: 0 };
    let size = this.values.has(c) ? 0 : c.indexed ? 16 : 4;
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
