"use dough";
import { Fn, Ins, Op, VK, Var } from "./ir.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { TK, Type } from "./types.ts";

const KEPT = 0;
const RETURNED = 1;
const FIRST = 2;

/** The variables of a function that may lead to the same object, the heap and the result among them. */
class Sets {
  private readonly above: int[] = [];
  /** How many times JavaScript gets it. */
  readonly shown: int[] = [];

  constructor(size: int) {
    for (let i = 0; i < size; i++) this.above.push(i), this.shown.push(0);
  }

  find(i: int): int {
    let at = i;
    while (this.above[at] !== at) at = this.above[at] = this.above[this.above[at]];
    return at;
  }

  join(a: int, b: int): void {
    const [x, y] = [this.find(a), this.find(b)];
    if (x === y) return;
    this.above[Math.max(x, y)] = Math.min(x, y);
    this.shown[Math.min(x, y)] += this.shown[Math.max(x, y)];
  }
}

/** The copies of a value are one object in JavaScript. */
export class Sameness {
  private readonly sets = new Map<Fn, Sets>();
  private readonly summaries = new Map<Fn, string>();
  private readonly known = new Map<Type, boolean>();

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
  ) {
    const waiting = new Set<Fn>(reach.fns);
    for (const fn of waiting) {
      waiting.delete(fn);
      const s = this.analyze(fn);
      const ends = [KEPT, RETURNED, ...fn.params.map(v => FIRST + fn.vars.indexOf(v))].map(i => s.find(i));
      const summary = ends.map(e => ends.indexOf(e) + (s.shown[e] > 0 ? "!" : "")).join();
      this.sets.set(fn, s);
      if (this.summaries.get(fn) !== summary) for (const c of reach.callers.get(fn)!) waiting.add(c);
      this.summaries.set(fn, summary);
    }
  }

  private holds(t: Type): boolean {
    const known = this.known.get(t);
    if (known !== undefined) return known;
    this.known.set(t, true);
    const isIt = t.kind === TK.Struct && t.cls!.sym === null && this.p.types.isCopy(t);
    const parts = t.kind === TK.Struct ? t.cls!.fields.map(f => f.type) : t.kind === TK.Union ? t.members.slice() : t.elem === null || t.kind === TK.Fixed ? [] : [t.elem];
    const holds = isIt || parts.some(part => part !== t && this.holds(part));
    this.known.set(t, holds);
    return holds;
  }

  private analyze(fn: Fn): Sets {
    const s = new Sets(FIRST + fn.vars.length);
    for (let i = 0; i < fn.vars.length; i++) fn.vars[i].slot = i;
    const nodeOf = (v: Var): int => (v.kind === VK.Global || !this.holds(v.type) ? KEPT : FIRST + v.slot);
    const call = (ins: Ins, t: Fn): void => {
      const isCounted = t.name.startsWith("$give") && t.params[0].type.kind === TK.Struct && this.p.types.isCopy(t.params[0].type);
      const ends = isCounted ? [] : (this.summaries.get(t)?.split(",") ?? []);
      const here = (i: int): Var | null => (i === RETURNED ? ins.dst : (ins.args.at(i - FIRST) ?? null));
      for (let i = RETURNED; i < ends.length; i++) {
        const v = here(i), first = parseInt(ends[i]) | 0;
        if (v === null || v.kind === VK.Const || !this.holds(v.type)) continue;
        const other = first === KEPT ? null : here(first);
        if (first === KEPT || (other !== null && other.kind !== VK.Const)) s.join(nodeOf(v), other === null ? KEPT : nodeOf(other));
        if (ends[i].endsWith("!")) s.shown[s.find(nodeOf(v))]++;
      }
    };
    if (fn.name.startsWith("$take") || fn.name.startsWith("$steady")) s.shown[RETURNED]++;
    if (fn.resumable) for (const v of fn.params) s.join(nodeOf(v), KEPT);
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if (ins.op >= Op.Call && ins.op <= Op.CallValue) {
          for (const t of this.reach.targets(ins)) call(ins, t);
          continue;
        }
        if (ins.op === Op.FactDef || ins.op === Op.FactUse || ins.op === Op.Drop || ins.op === Op.Touch || ins.op === Op.Len) continue;
        const all = [ins.dst, ins.a, ins.b, ...ins.args].filter(v => v !== null && v.kind !== VK.Const).map(v => v!);
        const nodes = all.filter(v => this.holds(v.type)).map(nodeOf);
        if (ins.place !== null && this.holds(ins.place.type)) nodes.push(nodeOf(ins.place.base));
        if (ins.op === Op.Ret) nodes.push(RETURNED);
        if (ins.op === Op.New ? !this.holds(ins.dst!.type) : ins.op !== Op.Is && all.some(v => v.type.kind === TK.Fixed || v.type.cls?.transparent === true)) nodes.push(KEPT);
        for (const n of nodes) s.join(nodes[0], n);
        if (ins.name === "isNew" || (ins.name === "asTree" && nodes.length > 0)) s.shown[s.find(nodes[0])]++;
      }
    }
    for (const v of fn.vars) v.slot = -1;
    return s;
  }

  /** It may outlast the call. */
  keeps(fn: Fn, param: Var): boolean {
    const s = this.sets.get(fn)!, it = s.find(FIRST + fn.vars.indexOf(param));
    return it < FIRST || s.shown[it] > 0;
  }

  /** What `v` has goes to JavaScript once, and nowhere else. */
  isNew(fn: Fn, v: Var): boolean {
    const s = this.sets.get(fn)!, it = s.find(FIRST + fn.vars.indexOf(v));
    return it >= FIRST && s.shown[it] === 1 && fn.vars.every((other, i) => other.kind === VK.Temp || s.find(FIRST + i) !== it);
  }
}
