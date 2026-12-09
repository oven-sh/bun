"use dough";
// Generators that are run in the loop that asks for their values. The frame of the loop keeps their state behind its registers.
import * as E from "../index.ts";
import { Closure, Code, Op, opAt } from "../index.ts";
import { K } from "./cases.ts";
import { Frame } from "./frame.ts";
import { g, N, Rep } from "./graph.ts";
import { Kept, Outcome } from "./leave.ts";
import { notesOf, Why } from "./notes.ts";
import { Steps } from "./steps.ts";
import { Course, sizeAt, wide } from "./terrain.ts";

const MOST_ROOM = 64;

export abstract class Driven extends Steps {
  /** Since the first time that the graph has been made */
  private readonly driven: Gc<Code[]> = [];

  /** False if there is none. */
  givesUpDriving(): boolean {
    const all = this.driven.splice(0);
    for (const code of all) notesOf(code).terrain.isNotDriven = true;
    return all.length > 0;
  }

  forgetDriven(): void {
    this.driven.length = 0;
  }

  private functionOf(it: i32): Closure {
    return g.constantIn(this.partOfUnborn(it, Kept.Function)) as Closure;
  }

  thinkOfGenerator(): i32 {
    const [f, next] = [this.frame, this.after];
    const [fn, shape] = [g.constantIn(f.callee) as Closure, (g.constantIn(f.callee) as Closure).usualShape()];
    if (shape === E.NO_SHAPE || this.steady(fn, "prototype" as E.Key) !== shape.proto) {
      f.course.terrain.isNotDriven = this.isWrong = true;
      return this.nothing;
    }
    const parts: i32[] = [f.callee, f.self, this.constant(next)];
    for (let r = 0; r < f.code.registers; r++) parts.push(f.course.terrain.isLive(next, r) ? f.values[r] : this.nothing);
    if (g.op[f.scope] !== N.Unborn) this.scopeIn(f.scope);
    return this.newGenerator(shape, [...parts, f.scope]);
  }

  driverFor(generator: i32): i32 {
    const [f, register, terrain] = [this.frame, this.unit(1), this.frame.course.terrain];
    const parts = opAt(f.code, this.pc) !== Op.GetIter || terrain.delegates || this.isShielded ? null : this.partsIfAlone(generator, register);
    if (parts === null) return 0;
    const code = this.functionOf(generator).code;
    const its = notesOf(code).terrain, count = code.registers + 2 + its.iterators.length;
    if (count > MOST_ROOM) return 0;
    const place = terrain.roomFor(register, count);
    if (place + count > f.values.length) return this.makeRoomAbove();
    if (!this.driven.includes(code)) this.driven.push(code);
    this.drives = true;
    f.values.fill(this.dead, place, place + count);
    f.values[place] = parts[Kept.State];
    for (let r = 0; r <= code.registers; r++) if (its.matters(g.low[parts[Kept.State]], r)) f.values[place + 1 + r] = parts[Kept.Registers + r];
    return this.newDriver(generator, register, place, code.registers + 2);
  }

  private makeRoomAbove(): i32 {
    for (let f = this.frame; f.keptAt !== 0; f = f.caller!) {
      const [around, count] = [f.caller!, f.code.registers + 2 + f.course.terrain.iterators.length];
      if (count <= MOST_ROOM) around.course.terrain.roomFor(around.values.indexOf(f.target), count);
    }
    this.isWrong = this.hasMadeRoom = true;
    return 0;
  }

  /** How often it can stop until it goes round, or -1 */
  haltsLeft(it: i32): int {
    const [state, terrain] = [this.frame.values[this.placeOfState(it)], notesOf(this.functionOf(it).code).terrain];
    if (!g.isConstant(state) || terrain.rounds.some(round => round.from < g.low[state] && g.low[state] <= round.to)) return -1;
    return terrain.halts.filter(halt => halt >= g.low[state]).length;
  }

  /** For the next value, or to close it. */
  drive(it: i32): u32 {
    const [f, pc, place, fn] = [this.frame, this.pc, this.placeOfState(it), this.functionOf(it)];
    const [op, code, terrain] = [opAt(f.code, pc), fn.code, notesOf(fn.code).terrain];
    const [state, end] = [f.values[place], Math.min(place + code.registers + 2 + terrain.iterators.length, f.values.length)];
    const [kept, closes] = [f.values.slice(place + 1, end), op === Op.IterClose];
    f.values.fill(this.dead, place + 1, end);
    if (closes && code.handlers.length === 0) return this.put(place, this.constant(Kept.IsDone)), 0;
    const isThere = (halt: int): boolean => {
      const [next, into] = [halt + sizeAt(code, halt), opAt(code, halt) === Op.Yield ? code.ops[halt + 1] : -2];
      const isKept = (r: int): boolean => r === into || r === into + 1 || kept[r] !== this.dead || !terrain.isLive(next, r);
      for (let r = 0; r < code.registers; r++) if (!isKept(r)) return false;
      return halt + 1 >= this.lowest(state) && halt + 1 <= this.highest(state) && !(closes && into < 0);
    };
    const halts = terrain.halts.filter(isThere).reverse();
    if (halts.length === 0) return this.leave(Why.Unknown), 0;
    this.put(place, this.constant(Kept.Runs));
    const [values, epochs] = [f.values.slice(), this.epochs.slice()];
    let last: Frame | null = null;
    this.splits += halts.length > 1 ? 1 : 0;
    for (const halt of halts) {
      const isLeft = halt === halts[halts.length - 1];
      if (!isLeft) this.asks(K.JEq, state, this.constant(halt + 1));
      const from = isLeft ? -1 : this.branch();
      if (!isLeft) this.follow(from, 0);
      last = this.goOnAfter(halt, it, kept, last);
      f.values.set(values);
      this.epochs.set(epochs);
      this.at(pc);
      if (!isLeft) this.follow(from, 1);
    }
    this.splits -= halts.length > 1 ? 1 : 0;
    const isOver = this.take(last!.returns) !== 0;
    if (isOver || closes) this.put(place, this.constant(Kept.IsDone));
    if (closes) return 0;
    if (isOver) this.jump(wide(f.code.ops, pc + (op === Op.IterNext ? 3 : 4)));
    const got = op === Op.IterNext ? wide(f.code.ops, pc + 5) : this.after;
    f.replaced.length = 0;
    if (this.arrive(last!.otherwise, f.values, -1)) {
      this.at(pc);
      this.set(1, this.another(Op.IterNext, this.get(1), this.constant(this.unit(3))));
      this.put(this.unit(1) + 1, this.add(K.Second, Rep.Value));
      this.settle(got);
      this.jump(got);
    }
    if (this.arrive(last!.yields, f.values, got)) this.jump(got);
    return 0;
  }

  /** Its ways out are added to those of `other`. */
  private goOnAfter(halt: int, it: i32, kept: Int32Array, other: Frame | null): Frame {
    const [caller, pc, code] = [this.frame, this.pc, this.functionOf(it).code];
    const [notes, next] = [notesOf(code), halt + sizeAt(code, halt)];
    const context = this.contextFor(this.contextFor(caller.context, pc, 4 + (notes.serial % 65000)), next, 2);
    const [fn, self, around] = [this.partOfUnborn(it, Kept.Function), this.partOfUnborn(it, Kept.This), this.during(Outcome.Resumed, 0)];
    const course = new Course(notes.terrain, next | 0, true);
    const frame = new Frame(code, course, this.numberOf(code), fn, self, it, [], caller, around, context, this.mayBeCaught);
    [frame.place, frame.site, frame.keptAt] = [this.place(), pc, this.placeOfState(it)];
    if (other !== null) [frame.yields, frame.returns, frame.otherwise] = [other.yields, other.returns, other.otherwise];
    frame.values.fill(this.nothing);
    for (let r = 0; r < kept.length && r < frame.values.length; r++) if (kept[r] !== this.dead || notes.terrain.isSpare(r)) frame.values[r] = kept[r];
    if (opAt(code, halt) === Op.Yield) {
      frame.values[code.ops[halt + 1]] = this.nothing;
      frame.values[code.ops[halt + 1] + 1] = this.constant(opAt(caller.code, pc) === Op.IterClose ? E.Mode.Return : E.Mode.Next);
    }
    this.frame = frame;
    if (course.isRegular) this.run();
    else notes.terrain.isNotDriven = this.isWrong = true;
    this.block = -1;
    this.frame = caller;
    return frame;
  }

  yieldInPlace(): void {
    const [f, next, into, result] = [this.frame, this.after, this.unit(1), this.get(2)];
    const [around, terrain] = [f.caller!, f.course.terrain];
    const [op, to, values] = [opAt(around.code, f.site), around.code.ops[f.site + 1], around.values.slice()];
    if (op === Op.IterClose) return this.finish(this.nothing);
    values[f.keptAt] = this.constant(this.pc + 1);
    for (let r = 0; r < f.values.length && f.keptAt + 1 + r < values.length; r++) {
      values[f.keptAt + 1 + r] = r !== into && r !== into + 1 && terrain.matters(next, r) ? f.values[r] : this.dead;
    }
    const pair = op === Op.IterNextPair && this.isListToBe(result) && this.iteratesPlainly() ? this.itemsOf(result) : null;
    values[to] = pair === null ? result : pair.at(0) ?? this.nothing;
    if (pair !== null) values[to + 1] = pair.at(1) ?? this.nothing;
    if (op === Op.IterNextPair && pair === null) f.otherwise = this.go(values, f.otherwise);
    else f.yields = this.go(values, f.yields);
  }
}
