"use dough";
// What depends on which memory. This is for passes that move code before it is proved: a wrong answer makes a wrong program, but with all its checks.
import { allocates } from "./contracts.ts";
import { Ids } from "./effects.ts";
import { Facts, Writes } from "./facts.ts";
import { Fn, Ins, Op, PK, Place, VK } from "./ir.ts";
import { ClassInfo, TK, Type } from "./types.ts";

const OF_NUMBERS = "tail sqrt clz32 ctz64 popcount clz64 bitsOf rawOf floatOf bitsOf32 rawOf32 floatOf32 toFloat orNaN addressHash hashOfKey mulHigh holdsAddress bytesOf unitsOf bytesOfUnits typedSub".split(" ");
const OF_ELEMENTS = "load16 load32 load64 fixedSame typedSame".split(" ");

const OF_VALUES = ["/string.ts", "/decimal.ts", "/number.ts", "/math.ts"];

function isText(c: ClassInfo): boolean {
  return c.module !== null && c.module.isLib && c.module.path.endsWith("/string.ts");
}

/** Strings cannot change, whatever the library notes about them. */
export function isOfValues(fn: Fn): boolean {
  const isValue = (t: Type): boolean => t.kind <= TK.U64 || t.kind === TK.Str || (t.kind === TK.Struct && t.cls!.isTuple && t.cls!.fields.every(f => isValue(f.type)));
  return fn.module.isLib && OF_VALUES.some(name => fn.module.path.endsWith(name)) && !fn.name.endsWith("random") && fn.anchor === null && !fn.throws && fn.params.every(v => isValue(v.type)) && isValue(fn.ret!);
}

/** In the terms of `Writes`. */
export class Reads {
  readonly keys = new Ids();
  readonly arrays = new Ids();
  readonly owners = new Ids();
  structs = false;
  variables = false;
  isNothing = true;

  addAll(other: Reads): void {
    this.keys.addAll(other.keys);
    this.arrays.addAll(other.arrays);
    this.owners.addAll(other.owners);
    this.structs ||= other.structs;
    this.variables ||= other.variables;
    this.isNothing &&= other.isNothing;
  }

  isChangedBy(w: Writes): boolean {
    if (this.isNothing) return false;
    return (this.structs && w.structs) || (this.variables && w.variables) || this.keys.meets(w.keys) || this.arrays.meets(w.arrays) || this.owners.meets(w.owners);
  }
}

export class Memory {
  private readonly known = new Map<Fn, Reads | null>();

  constructor(private readonly facts: Facts) {}

  /** What it takes to find `place`, and unless `isAddress` what is there. */
  private notePlace(place: Place, isAddress: boolean, r: Reads): void {
    const steps = place.projs.length;
    if (place.base.kind === VK.Global && !place.base.own) r.keys.add(place.base.index);
    r.isNothing &&= place.base.kind !== VK.Global || place.base.own;
    for (let i = 0; i < steps; i++) {
      const s = place.projs[i];
      if (s.kind === PK.Field) {
        const f = s.field!;
        const isPassed = (isAddress || i + 1 < steps) && place.projs.slice(i + 1).every(next => next.kind === PK.Field) && isAddress;
        if (isPassed || isText(f.owner) || (f.readonly && !f.owner.isValue)) continue;
        r.keys.add(f.key);
        if (f.shadow >= 0) r.keys.add(f.shadow);
        r.structs ||= f.owner.isValue;
      } else if (s.from.kind === TK.Fixed && place.base.def?.name === "tail" && isText(place.base.def.ty!.cls!)) {
        continue;
      } else {
        r.arrays.add(this.facts.idOf(s.from) * 2);
        r.arrays.add(this.facts.idOf(s.from) * 2 + 1);
        r.owners.add(this.facts.idOf(s.from));
        r.variables ||= i === 0 && place.deref && s.from.kind !== TK.Fixed;
      }
      r.isNothing = false;
    }
    if (isAddress) return;
    if (place.type.kind >= TK.Struct) this.noteContent(place.type, r);
    if (steps === 0 && (place.deref ? place.type.kind !== TK.Fixed : place.base.kind !== VK.Global)) r.variables = !(r.isNothing = false);
  }

  private noteContent(t: Type, r: Reads): void {
    r.isNothing = false;
    if (t.kind === TK.Struct) this.keysIn(t, r.keys);
    r.structs ||= t.kind === TK.Struct || t.kind === TK.Union;
    if (t.kind === TK.Union) for (const m of t.members) if (m.kind >= TK.Struct) this.noteContent(m, r);
    if (t.kind !== TK.Array && t.kind !== TK.Typed && t.kind !== TK.Slice && t.kind !== TK.Box) return;
    r.arrays.add(this.facts.idOf(t) * 2);
    r.owners.add(this.facts.idOf(t));
  }

  private keysIn(t: Type, keys: Ids): void {
    if (t.kind === TK.Union) for (const m of t.members) this.keysIn(m, keys);
    if (t.kind !== TK.Struct) return;
    for (const f of t.cls!.fields) {
      keys.add(f.key);
      this.keysIn(f.type, keys);
    }
  }

  /** Adds what the result of `ins` depends on, apart from its operands. False if that is not all that it does, or not all that it depends on. */
  note(ins: Ins, r: Reads): boolean {
    switch (ins.op) {
      case Op.Load:
      case Op.Len:
      case Op.Borrow:
      case Op.Addr:
        if (ins.place!.projs.some(s => s.from.name === "Weak" || s.from.name === "Window" || s.from.name === "Stack" || s.field?.isGhost === true)) return false;
        this.notePlace(ins.place!, ins.op >= Op.Borrow && ins.op !== Op.Len && ins.dst!.type.kind === TK.Ref, r);
        return true;
      case Op.Prim: {
        if (ins.cases.some(c => c !== 0) || ins.name === "v_has") return ins.name === "v_has";
        const isOfElements = OF_ELEMENTS.includes(ins.name) || ins.name.startsWith("v_");
        for (const a of ins.args) {
          if (!isOfElements || a.type.elem === null) continue;
          r.arrays.add(this.facts.idOf(a.type) * 2 + 1);
          r.isNothing = false;
        }
        return isOfElements || OF_NUMBERS.includes(ins.name);
      }
      case Op.Call: {
        if (isOfValues(ins.fn!)) return true;
        const inner = this.readsOf(ins.fn!);
        if (inner !== null) r.addAll(inner);
        return inner !== null;
      }
      case Op.Conv:
        return !allocates(ins);
      default:
        return ins.op <= Op.Mov || (ins.op >= Op.Zero && ins.op <= Op.Is);
    }
  }

  /** Null if it does more than that. */
  readsOf(fn: Fn): Reads | null {
    const known = this.known.get(fn);
    if (known !== undefined) return known;
    this.known.set(fn, null);
    if (fn.throws || fn.resumable || fn.isCtor || fn.blocks.length === 0 || fn.params.some(v => v.own)) return null;
    const p = this.facts.p;
    if (p.isPolicy(fn.module) && this.facts.reach.callers.get(fn)?.every(c => p.isPolicy(c.module)) !== true) return null;
    const r = new Reads();
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        const place = ins.place;
        if (place !== null && place.base.kind !== VK.Global && place.isInVariable(place.projs.length) && ins.op !== Op.MoveIn && ins.op !== Op.MoveOut) continue;
        if (ins.op < Op.Jmp ? !this.note(ins, r) : ins.op === Op.Throw) return null;
      }
    }
    this.known.set(fn, r);
    return r;
  }

  /** Adds what `ins` may change, in the variables of the function too. */
  noteWrites(ins: Ins, w: Writes): void {
    const facts = this.facts;
    if (ins.op >= Op.Call && ins.op <= Op.CallValue) {
      if (ins.op === Op.Call && (isOfValues(ins.fn!) || this.readsOf(ins.fn!) !== null)) return;
      w.addAll(facts.writesBehind(ins));
      if (ins.op === Op.Call && ins.fn!.isCtor) for (const f of ins.fn!.cls?.fields ?? []) w.keys.add(f.key);
      if (ins.op === Op.Call && ins.fn!.isCtor) w.structs = true;
    }
    facts.eachOwner(ins, t => void w.owners.add(t));
    if (ins.dst?.addressed === true && (ins.dst!.type.kind !== TK.Struct || ins.dst!.type.cls!.fields.length > 0)) this.noteWhole(ins.dst.type, w, true);
    if (ins.op === Op.Prim) {
      for (const t of facts.reach.calledBack(ins)) w.addAll(facts.writesOf(t));
      for (let i = 0; i < ins.cases.length; i++) {
        if (ins.cases[i] === 0) continue;
        const array = ins.args[i].type.kind === TK.Ref ? ins.args[i].type.elem! : ins.args[i].type;
        w.arrays.add(facts.idOf(array) * 2 + 1);
        if (ins.cases[i] === 2) w.arrays.add(facts.idOf(array) * 2);
        this.keysIn(array.elem!, w.keys);
      }
    }
    if (ins.op !== Op.Store && ins.op !== Op.MoveIn && ins.op !== Op.MoveOut) return;
    const place = ins.place!, last = place.projs.at(-1);
    if (last?.kind === PK.Field) w.keys.add(last.field!.key);
    else if (last !== undefined) w.arrays.add(facts.idOf(last.from) * 2 + 1);
    else if (place.base.kind === VK.Global) w.keys.add(place.base.index);
    this.noteWhole(place.type, w, last === undefined && place.base.kind !== VK.Global && (place.deref || place.base.addressed));
  }

  private noteWhole(t: Type, w: Writes, isVariable: boolean): void {
    this.keysIn(t, w.keys);
    w.variables ||= isVariable;
    if (t.kind >= TK.Array && t.kind <= TK.Slice) w.owners.add(this.facts.idOf(t));
  }
}
