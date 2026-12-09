"use dough";
import { B, Block, Filling, Fn, Ins, Op, PK, Place, Proj, Var, VK } from "./ir.ts";
import { Program } from "./program.ts";
import { Residual } from "./residual.ts";
import { Stages } from "./stages.ts";
import { ClassInfo, Field, TK, Type } from "./types.ts";

function emptyStandIn(p: Program, fn: Fn): Fn {
  const other = new Fn(p.fns.length, fn.name, fn.module, fn.pos);
  other.ret = fn.ret;
  other.isEntry = true;
  for (const v of fn.params) other.vars.push(new Var(other.vars.length, VK.Param, v.type));
  other.params.push(...other.vars);
  p.fns.push(other);
  p.instead!.set(fn, other);
  return other;
}

/** It returns null. */
function standIn(p: Program, fn: Fn): Fn {
  const other = emptyStandIn(p, fn);
  const widen = new Ins(Op.Conv, fn.pos);
  widen.a = p.constant(p.types.nul, 0, "");
  widen.dst = new Var(other.vars.length, 0, fn.ret!);
  other.vars.push(widen.dst);
  const leave = new Ins(Op.Ret, fn.pos);
  leave.a = widen.dst;
  other.blocks.push(new Block(0));
  other.blocks[0].ins.push(widen, leave);
  return other;
}

/** `fn` returns `values[i]` unless that is null, or what it returned before. */
export function makeTable(p: Program, replaced: Fn, values: Var[]): void {
  const fn = p.instead === null ? replaced : standIn(p, replaced);
  const start = new Block(0);
  const choice = new Ins(Op.Switch, fn.pos);
  choice.a = fn.params[0];
  choice.other = fn.blocks[0];
  start.ins.push(choice);
  const blocks = [start, ...fn.blocks];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v.type === p.types.nul) continue;
    if (!p.types.isSubtype(v.type, fn.ret!)) throw new Error(fn.name + " cannot return a " + v.type.toString());
    const b = new Block(blocks.length);
    const widen = new Ins(Op.Conv, fn.pos);
    widen.a = v;
    widen.dst = new Var(fn.vars.length, 0, fn.ret!);
    fn.vars.push(widen.dst);
    const leave = new Ins(Op.Ret, fn.pos);
    leave.a = widen.dst;
    b.ins.push(widen, leave);
    choice.addCase(i);
    choice.addTarget(b);
    blocks.push(b);
  }
  for (let i = 0; i < blocks.length; i++) blocks[i].order = i;
  fn.blocks = blocks;
}

export function makeFiller(p: Program, replaced: Fn, fills: Filling[]): void {
  const fn = emptyStandIn(p, replaced);
  fn.fills = fills.slice();
  fn.blocks.push(new Block(0));
  fn.blocks[0].ins.push(new Ins(Op.Ret, fn.pos));
}

/** `fn` does nothing but call `to`. */
export function passOn(p: Program, fn: Fn, to: Fn): void {
  fn.params = to.params.map((v, i) => new Var(i, VK.Param, v.type));
  const own = p.constant(to.params[0].type, 0, "");
  own.cell = own.type.cls;
  const call = new Ins(Op.Call, fn.pos);
  call.fn = to;
  call.args = [own, ...fn.params.slice(1)];
  call.dst = new Var(fn.params.length, VK.Temp, to.ret!);
  fn.vars = [...fn.params, call.dst];
  const leave = new Ins(Op.Ret, fn.pos);
  leave.a = call.dst;
  fn.blocks = [new Block(0)];
  fn.blocks[0].ins.push(call, leave);
}

/** The first parameter of `fn` is for the closure. */
export function asValue(p: Program, fn: Fn, type: Type): Var {
  const given = type.params.filter(t => !t.isUnit());
  if ((fn.isLanded && !type.lands) || fn.ret !== type.ret || fn.params.length !== given.length + 1 || given.some((t, i) => t !== fn.params[i + 1].type))
    throw new Error(fn.name + " is no " + type.toString());
  const cell = p.newClass("native" + fn.id);
  cell.isClosure = cell.resolved = true;
  cell.fnType = type;
  cell.code = fn;
  p.typeFor(cell, TK.Class);
  const value = p.constant(type, 0, "");
  value.cell = cell;
  return value;
}

/** Writes functions that go by a number to a field or a class of `Stages`. */
class Cases extends Residual {
  private readonly otherwise: Block;

  constructor(
    p: Program,
    replaced: Fn,
    private readonly stages: Stages,
  ) {
    super(p, replaced, replaced.name);
    this.fn = p.instead === null ? replaced : emptyStandIn(p, replaced);
    this.fn.blocks = [];
    this.fn.vars = this.fn.params.slice();
    for (let i = 0; i < this.fn.vars.length; i++) this.fn.vars[i].id = i;
    this.cur = this.block(false);
    this.otherwise = this.block(true);
  }

  write(parameter: int, cases: int[], each: (i: int) => Var): void {
    const choice = this.emit(Op.Switch, null, this.fn.params[parameter], null);
    choice.other = this.otherwise;
    for (const i of cases) {
      choice.addCase(i);
      choice.addTarget((this.cur = this.block(false)));
      this.emit(Op.Ret, null, each(i), null);
    }
    this.cur = this.otherwise;
    if (this.fn.ret!.kind === TK.Bool) this.emit(Op.Ret, null, this.boolean(false).v, null);
    else if (this.fn.ret!.kind === TK.Union) this.emit(Op.Ret, null, this.returned(this.p.constant(this.ts.nul, 0, "")), null);
    else this.trap("no such field");
    for (let i = 0; i < this.fn.blocks.length; i++) this.fn.blocks[i].order = i;
  }

  private returned(v: Var): Var {
    return this.emit(Op.Conv, this.fn.ret, v, null).dst!;
  }

  private found(v: Var, test: Type): Var {
    if (test.kind === TK.Any) return v;
    const is = this.emit(Op.Is, this.ts.bool, v, null);
    is.ty = test;
    is.name = "stage";
    const passed = this.block(false);
    this.branch(is.dst!, passed, this.otherwise);
    this.cur = passed;
    const narrow = this.emit(Op.Conv, this.ts.remaining(test), v, null);
    narrow.checked = true;
    return narrow.dst!;
  }

  private placeOf(f: Field, object: Var): Place {
    return new Place(object, true, [new Proj(PK.Field, f, null, f.owner.type!, f.type)], f.type);
  }

  set(f: Field, of: ClassInfo, stage: int): Var {
    const object = this.found(this.fn.params[0], of.type!);
    const value = this.found(this.fn.params[2], this.stages.testFor(f));
    this.emit(Op.Store, null, value, null).place = this.placeOf(f, object);
    if (stage !== 0) this.stages.enter(this.emit(Op.Prim, null, null, null), object, stage);
    return this.boolean(true).v;
  }

  make(final: int): Var {
    const made = this.emit(Op.New, this.stages.nodes[final].type, null, null);
    made.stage = this.stages.firstOf(final);
    made.final = final;
    return made.dst!;
  }

  fill(final: int, most: int): Var {
    const [made, count, laid] = [this.make(final), this.fn.params[1], this.fn.params[2]];
    const steps = this.stages.stepsTo(final).slice(0, most);
    for (const [k, stage] of steps.entries()) {
      const f = this.stages.fields[this.stages.added[stage]];
      const load = this.emit(Op.Load, this.ts.any, null, null);
      load.place = new Place(laid, true, [new Proj(PK.Index, null, this.number(k).v, laid.type, this.ts.any)], this.ts.any);
      const value = this.found(load.dst!, this.stages.testFor(f));
      this.emit(Op.Store, null, value, null).place = this.placeOf(f, made);
      const more = k + 1 < steps.length ? this.block(false) : null;
      if (more !== null) {
        const done = this.block(false);
        this.branch(this.integers(B.Eq, count, this.number(k + 1).v, this.ts.bool, false).v, done, more);
        this.cur = done;
      }
      this.stages.enter(this.emit(Op.Prim, null, null, null), made, stage);
      if (more === null) break;
      this.emit(Op.Ret, null, this.returned(made), null);
      this.cur = more;
    }
    return this.returned(made);
  }
}

/** To make an object by its last stage, to set a field by its number, to get to a stage, and to make one with its first fields, `most` at most. */
export function makeAccessors(p: Program, make: Fn, set: Fn, advance: Fn, fill: Fn, most: int): void {
  const stages = p.stages!;
  const fields = stages.fields.map((_, i) => i).slice(1);
  const later = stages.added.map((_, i) => i).filter(i => stages.added[i] !== 0);
  const making = new Cases(p, make, stages);
  making.write(0, [...stages.finals], i => making.make(i));
  const setting = new Cases(p, set, stages);
  setting.write(1, fields, i => setting.set(stages.fields[i], stages.fields[i].owner, 0));
  const advancing = new Cases(p, advance, stages);
  advancing.write(1, later, i => advancing.set(stages.fields[stages.added[i]], stages.goals[i], i));
  const filling = new Cases(p, fill, stages);
  filling.write(0, [...stages.finals], i => filling.fill(i, most));
}
