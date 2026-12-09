"use dough";
import { countDefinitions } from "./inline.ts";
import { Fn, Ins, Op, VK, Var } from "./ir.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { eachOperand } from "./template.ts";
import { Field, TK, Type } from "./types.ts";

/** A field of a number that gets the same constant wherever it is set is that constant. */
export class OnlyValues {
  private readonly calls = new Map<Fn, Gc<Ins[]>>();
  private readonly hidden = new Set<Fn>();
  /** NaN: there are several */
  private readonly values = new Map<int, number>();
  private readonly stores: [Fn, Ins][] = [];

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
  ) {}

  private fieldOf(ins: Ins): Field | null {
    return ins.place?.projs.at(-1)?.field ?? null;
  }

  private spoil(t: Type, seen: Set<Type>): void {
    if (t.kind < TK.Class || seen.has(t)) return;
    seen.add(t);
    for (const part of [...t.members, t.elem]) if (part !== null) this.spoil(part, seen);
    for (const f of t.cls?.fields.slice() ?? []) this.values.set(f.key, NaN), this.spoil(f.type, seen);
  }

  /** Undefined: nothing has got there yet */
  private valueOf(fn: Fn, v: Var, depth: int): number | undefined {
    if (v.kind === VK.Const) return v.type.isNumber() && !Object.is(v.num, -0) ? v.num : NaN;
    if (v.addressed || !v.type.isNumber() || v.type.kind === TK.F32 || depth > 8 || v.defs !== 1) return NaN;
    if (v.kind === VK.Param) {
      const all = this.hidden.has(fn) || fn.isEntry || fn.resumable ? [] : (this.calls.get(fn)?.slice() ?? []), at = fn.params.indexOf(v) - fn.params.length;
      const given = all.map(call => this.valueOf(this.homes.get(call)!, call.args.at(at)!, depth + 1)).filter(each => each !== undefined);
      return all.length === 0 || all.length > 16 || given.some(each => each !== given[0]) ? NaN : given.at(0);
    }
    const def = v.def!, f = def.op === Op.Load ? this.fieldOf(def) : null;
    if (f !== null) return this.values.get(f.key);
    return v.kind < VK.Global && !v.zeroed && (def.op === Op.Mov || (def.op === Op.Conv && !def.wraps)) ? this.valueOf(fn, def.a!, depth) : NaN;
  }

  private readonly homes = new Map<Ins, Fn>();

  private survey(fn: Fn, ins: Ins, seen: Set<Type>): void {
    const f = this.fieldOf(ins), ts = this.p.types;
    if (ins.op === Op.Call) this.homes.set(ins, fn), (this.calls.get(ins.fn!) ?? this.calls.set(ins.fn!, []).get(ins.fn!)!).push(ins);
    else if (ins.fn !== null) this.hidden.add(ins.fn!);
    if (ins.op === Op.CallSlot || ins.op === Op.CallValue || ins.op === Op.Prim) for (const t of this.reach.targets(ins)) this.hidden.add(t);
    if (f !== null && ins.op === Op.Store) this.stores.push([fn, ins]);
    if (f !== null && (f.shadow >= 0 || (ins.op !== Op.Store && ins.op !== Op.Load && ins.op !== Op.FactDef && ins.op !== Op.FactUse))) this.values.set(f.key, NaN).set(f.shadow, NaN);
    eachOperand(ins, v => void (v.kind === VK.Const && this.spoil(v.type, seen)));
    if (ins.op === Op.Prim && ins.dst !== null && !ins.name.startsWith("vec")) this.spoil(ins.dst.type, seen);
    if (ins.op === Op.Zero && fn.module.isLib && (ins.dst!.type.has(TK.Struct) || ins.dst!.type.room > 0)) this.spoil(ins.dst!.type, seen);
    if (ins.op === Op.Conv && ins.a!.type.kind !== TK.Any && !ts.isSubtype(ins.a!.type, ins.dst!.type) && !ts.isSubtype(ins.dst!.type, ins.a!.type)) this.spoil(ins.dst!.type, seen), this.spoil(ins.a!.type, seen);
  }

  run(): void {
    const seen = new Set<Type>();
    for (const fn of this.reach.fns) countDefinitions(fn);
    for (const fn of this.reach.fns) for (const b of fn.blocks) for (const ins of b.ins) this.survey(fn, ins, seen);
    for (let isSettled = false; !isSettled; ) {
      isSettled = true;
      for (const [fn, ins] of this.stores) {
        const key = this.fieldOf(ins)!.key, before = this.values.get(key), now = before !== before ? undefined : this.valueOf(fn, ins.a!, 0);
        if (now === undefined || now === before) continue;
        this.values.set(key, before === undefined ? now : NaN);
        isSettled = false;
      }
    }
    for (const fn of this.reach.fns) {
      for (const b of fn.blocks) {
        for (const [i, ins] of b.ins.entries()) {
          const f = ins.op === Op.Load && !fn.module.isLib ? this.fieldOf(ins) : null, n = this.values.get(f?.key ?? -1) ?? NaN, t = ins.dst?.type;
          if (n !== n || f!.optional || f!.meant !== null || f!.type !== t || ins.place!.base.checkedInit || ins.place!.projs.some(s => s.index !== null) || (t!.kind !== TK.Int && t!.kind !== TK.F64) || t!.enm !== null) continue;
          const isOwn = t!.kind === TK.Int && ins.dst!.kind === VK.Temp && ins.dst!.defs === 1 && !ins.dst!.addressed, made = new Ins(t!.kind === TK.Int && !isOwn ? Op.Conv : Op.Mov, ins.pos);
          if (isOwn) ins.dst!.type = this.p.types.range(n, n);
          if (t === this.p.types.mostly && ins.dst!.kind === VK.Temp && ins.dst!.defs === 1 && !ins.dst!.addressed) ins.dst!.type = this.p.types.f64;
          made.dst = ins.dst;
          made.a = this.p.constant(t!.kind === TK.Int ? this.p.types.range(n, n) : ins.dst!.type, n, "");
          b.ins[i] = made;
        }
      }
    }
  }
}
