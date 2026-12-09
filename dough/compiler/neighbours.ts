"use dough";
import { copyOf } from "./inline.ts";
import { B, Block, Fn, Ins, Op, PK, Place, Proj, VK, Var } from "./ir.ts";
import { Program } from "./program.ts";
import { leastSum, mostSum } from "./exprs.ts";
import { TK } from "./types.ts";

const FURTHEST = 4096;

/** So far from what has that name. */
class Sum implements Value {
  constructor(
    readonly name: string,
    readonly more: number,
  ) {}
}

class Group {
  readonly offsets: number[] = [];
  constructor(readonly first: Ins) {}
}

/** Of elements next to each other that are all going to be used, the outermost are looked at first. The indices between need no check then. */
export class Neighbours {
  private readonly sums = new Map<Var, Sum>();
  private readonly groups = new Map<string, Group>();
  private count = 0;
  /** How often a field or a variable elsewhere has been set. */
  private epoch = 0;

  constructor(private readonly p: Program) {}

  private sumOf(v: Var): Sum {
    if (v.kind === VK.Const) return new Sum("", v.num);
    if (v.addressed) return new Sum("?" + this.count++, 0);
    if (!this.sums.has(v)) this.sums.set(v, new Sum("?" + this.count++, 0));
    return this.sums.get(v)!;
  }

  /** Of the first `steps` steps, if these are fields. */
  private nameOf(place: Place, steps: int): string | null {
    const way = place.projs.slice(0, steps);
    if (way.some(s => s.kind !== PK.Field)) return null;
    const isElsewhere = place.deref || place.base.kind === VK.Global || place.base.addressed;
    return (place.base.kind === VK.Global || place.base.addressed ? place.base.spelled() : this.sumOf(place.base).name) + way.map(s => "." + s.field!.key).join("") + (isElsewhere ? "@" + this.epoch : "");
  }

  private valueOf(ins: Ins): Sum {
    if (ins.op === Op.Mov || (ins.op === Op.Conv && !ins.wraps && ins.a!.type.kind === ins.dst!.type.kind)) return this.sumOf(ins.a!);
    const isStep = ins.op === Op.Bin && ins.sub <= B.Sub && !ins.wraps && ins.dst!.type.kind === TK.Int && ins.b!.kind === VK.Const;
    if (isStep) return new Sum(this.sumOf(ins.a!).name, this.sumOf(ins.a!).more + (ins.sub === B.Add ? ins.b!.num : -ins.b!.num));
    const name = ins.op === Op.Load || ins.op === Op.Borrow ? this.nameOf(ins.place!, ins.place!.projs.length) : null;
    return new Sum(name === null ? "?" + this.count++ : "(" + name + ")", 0);
  }

  private note(ins: Ins): void {
    const place = ins.place!, last = place.projs.at(-1);
    if (last?.kind !== PK.Index || !last.checked || !last.type.isNumber() || ["Weak", "Window", "Stack"].includes(last.from.name)) return;
    const list = this.nameOf(place, place.projs.length - 1), at = this.sumOf(last.index!);
    if (list === null || Math.abs(at.more) > FURTHEST) return;
    const key = list + "[" + at.name;
    if (!this.groups.has(key)) this.groups.set(key, new Group(ins));
    this.groups.get(key)!.offsets.push(at.more);
  }

  private lookAt(fn: Fn, like: Ins, further: number): Ins[] {
    const ts = this.p.types, place = like.place!, last = place.projs[place.projs.length - 1], index = last.index!;
    const add = new Ins(Op.Bin, like.pos), load = copyOf(like, v => v, b => b);
    fn.vars.push((add.dst = new Var(fn.vars.length, VK.Temp, ts.range(leastSum(index.type.lo, further), mostSum(index.type.hi, further)))));
    add.sub = B.Add;
    add.a = index;
    add.b = this.p.constant(ts.range(further, further), further, "");
    add.module = like.module;
    fn.vars.push((load.dst = new Var(fn.vars.length, VK.Temp, place.type)));
    load.op = Op.Load;
    load.a = null;
    load.place = new Place(place.base, place.deref, [...place.projs.slice(0, -1), new Proj(PK.Index, null, add.dst, last.from, last.type)], place.type);
    return [add, load];
  }

  private close(fn: Fn, before: Map<Ins, Ins[]>): void {
    for (const g of this.groups.values()) {
      const first = g.offsets[0], most = Math.max(...g.offsets), least = Math.min(...g.offsets);
      if (most > first) before.set(g.first, this.lookAt(fn, g.first, most - first));
      if (least < first && new Set<number>(g.offsets).size > 2) before.set(g.first, [...(before.get(g.first) ?? []), ...this.lookAt(fn, g.first, least - first)]);
    }
    this.groups.clear();
  }

  private goThrough(fn: Fn, b: Block): void {
    const before = new Map<Ins, Ins[]>();
    this.sums.clear();
    for (const ins of b.ins) {
      const isStore = ins.op === Op.Store && ins.place!.type.isNumber();
      if (ins.op === Op.Load || isStore) this.note(ins);
      if (isStore && ins.place!.projs.at(-1)?.kind !== PK.Index) this.epoch++;
      if (ins.op > Op.Is || ins.op === Op.MoveOut || ins.op === Op.MoveIn || ins.op === Op.Drop || (ins.op === Op.Store && !isStore)) {
        this.close(fn, before);
        this.epoch++;
      }
      if (ins.dst !== null) this.sums.set(ins.dst, this.valueOf(ins));
    }
    if (before.size > 0) b.ins = b.ins.flatMap(ins => [...(before.get(ins) ?? []), ins]);
  }

  run(fn: Fn): void {
    if (fn.cold || fn.isTable || fn.directives.includes("use threaded") || fn.directives.includes("use open")) return;
    for (const b of fn.blocks) if (!b.cold) this.goThrough(fn, b);
  }
}
