"use dough";
import { Block, Fn, Ins, Op, Place, Proj, VK, Var } from "./ir.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { eachOperand } from "./template.ts";
import { Type } from "./types.ts";

const MOST = 4;
const SMALL = 30;

class Asked {
  /** The parameter, and the copies of it. */
  readonly names = new Set<Var>();
  count = 0;
  length: Proj | null = null;
  rest: Fn | null = null;
  kept: int[] = [];
  constructor(readonly list: Var) {}
}

/**
 * `"use early"` in a method `at(i)` says that the result is the same for as long as a function runs that is given the object.
 * One that only asks for a few constant places is divided: the first part asks, and the rest takes the answers. A copy does the first part in place.
 */
export class Early {
  readonly firsts = new Set<Fn>();
  private readonly asked = new Map<Fn, Asked>();

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
    private readonly at: Fn,
  ) {}

  private isLength(ins: Ins, a: Asked): boolean {
    const place = ins.place;
    return ins.op === Op.Load && a.names.has(place!.base) && place!.projs.length === 1 && place!.projs[0].field?.name === "length";
  }

  private isCopy(ins: Ins, a: Asked): boolean {
    return ins.op === Op.Mov ? a.names.has(ins.a!) : ins.op === Op.Load && a.names.has(ins.place!.base) && ins.place!.projs.length === 0;
  }

  private placeAsked(ins: Ins): int {
    let i = ins.args[1];
    while (i.kind === VK.Temp && i.defs === 1 && (i.def!.op === Op.Mov || i.def!.op === Op.Conv)) i = i.def!.a!;
    return i.kind === VK.Const && i.num < MOST ? (i.num as int) : -1;
  }

  /** What the function wants, if it is given the list and nothing else of the kind. */
  private passedTo(ins: Ins, a: Asked): Asked | undefined {
    const its = ins.op === Op.Call ? this.asked.get(ins.fn!) : undefined;
    return its !== undefined && ins.args.every((v, i) => a.names.has(v) === (i === its.list.index)) ? its : undefined;
  }

  private look(fn: Fn): Asked | null {
    const lists = fn.params.filter(v => v.type === this.at.params[0].type);
    if (lists.length !== 1 || lists[0].defs !== 1 || lists[0].addressed || fn.isCtor || fn.resumable || fn.isTable || fn.anchor !== null) return null;
    if (fn.directives.some(d => d !== "use noinline") || fn.params.some(v => !this.p.types.isCopy(v.type))) return null;
    const a = new Asked(lists[0]);
    a.names.add(a.list);
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        let mentions = false;
        eachOperand(ins, v => void (mentions ||= a.names.has(v)));
        if (!mentions) continue;
        const its = this.passedTo(ins, a);
        if (this.isCopy(ins, a) && ins.dst!.defs === 1 && !ins.dst!.addressed) a.names.add(ins.dst!);
        else if (this.isLength(ins, a)) a.length = ins.place!.projs[0];
        else if (ins.fn === this.at && ins.op === Op.Call && this.placeAsked(ins) >= 0) a.count = Math.max(a.count, this.placeAsked(ins) + 1);
        else if (its === undefined) return null;
        a.count = Math.max(a.count, its?.count ?? 0);
        a.length ??= its?.length ?? null;
      }
    }
    return a;
  }

  private callOfRest(call: Ins, its: Asked, length: Var | null, values: Var[]): void {
    call.fn = its.rest;
    call.args = [...its.kept.map(i => call.args[i]), ...(its.length === null ? [] : [length!]), ...values.slice(0, its.count)];
  }

  private divide(fn: Fn, a: Asked): Fn {
    const rest = (a.rest = fn.rest = new Fn(this.p.fns.length, fn.name, fn.module, fn.pos));
    rest.takeOver(fn);
    rest.noinline = true;
    rest.size = fn.size;
    const used = new Set<Var>();
    for (const b of rest.blocks) for (const ins of b.ins) eachOperand(ins, v => void used.add(v));
    rest.params = rest.params.filter(v => v !== a.list && used.has(v));
    a.kept = rest.params.map(v => v.index);
    const given = (type: Type): Var => {
      const v = new Var(rest.vars.length, VK.Param, type);
      rest.vars.push(v);
      rest.params.push(v);
      return v;
    };
    const length = a.length === null ? null : given(a.length.type);
    const values: Var[] = [];
    while (values.length < a.count) values.push(given(this.at.ret!));
    for (const b of rest.blocks) {
      for (const ins of b.ins) {
        const its = this.passedTo(ins, a);
        const isAsking = ins.fn === this.at && ins.op === Op.Call && a.names.has(ins.args[0]);
        if (its !== undefined) this.callOfRest(ins, its, length, values);
        else if (this.isCopy(ins, a)) ins.op = Op.Nop;
        else if (isAsking || this.isLength(ins, a)) this.becomesCopy(ins, isAsking ? values[this.placeAsked(ins)] : length!);
      }
      b.ins = b.ins.filter(ins => ins.op !== Op.Nop);
    }
    this.ask(fn, a);
    for (let i = 0; i < rest.params.length; i++) rest.params[i].index = i;
    this.p.fns.push(rest);
    this.reach.fns.push(rest);
    const callees = this.reach.callees.get(fn)!;
    this.reach.callees.set(rest, [...callees, ...callees.flatMap(f => (f.rest === null ? [] : [f.rest]))]);
    this.reach.callees.set(fn, a.count > 0 ? [this.at, rest] : [rest]);
    this.firsts.add(fn);
    return rest;
  }

  private becomesCopy(ins: Ins, of: Var): void {
    ins.op = ins.dst === null ? Op.Nop : Op.Mov;
    ins.a = of;
    ins.fn = ins.place = ins.handler = null;
    ins.args = [];
    ins.throws = false;
  }

  /** Writes the first part. */
  private ask(fn: Fn, a: Asked): void {
    fn.params = fn.params.map((v, i) => new Var(i, VK.Param, v.type));
    for (const v of fn.params) v.index = v.id;
    fn.vars = fn.params.slice();
    const only = new Block(0);
    only.order = 0;
    only.reachable = true;
    fn.blocks = [only];
    const add = (op: Op, type: Type | null): Ins => {
      const ins = new Ins(op, fn.pos);
      if (type !== null) fn.vars.push((ins.dst = new Var(fn.vars.length, VK.Temp, type)));
      only.ins.push(ins);
      return ins;
    };
    const list = fn.params[a.list.index];
    const length = a.length === null ? null : add(Op.Load, a.length.type);
    if (length !== null) length.place = new Place(list, false, [a.length!], length.dst!.type);
    const values: Var[] = [];
    for (let i = 0; i < a.count; i++) {
      const asks = add(Op.Call, this.at.ret);
      asks.fn = this.at;
      asks.args = [list, this.p.constant(this.p.numberType(i), i, "")];
      values.push(asks.dst!);
    }
    const call = add(Op.Call, fn.ret!.isUnit() ? null : fn.ret);
    call.args = fn.params.slice();
    call.throws = fn.throws;
    this.callOfRest(call, a, length?.dst ?? null, values);
    add(Op.Ret, null).a = call.dst;
  }

  /** `groups` has the functions that are called before those that call them. */
  run(groups: Fn[][]): void {
    const methods = new Set<Fn>([...this.reach.impls.values()].flatMap(all => all.slice()));
    for (let i = 0; i < groups.length; i++) {
      for (const fn of groups[i].slice()) {
        const a = fn === this.at || (fn.indirect && fn.size <= SMALL) || methods.has(fn) ? null : this.look(fn);
        if (a === null) continue;
        groups[i].push(this.divide(fn, a));
        this.asked.set(fn, a);
      }
    }
  }
}
