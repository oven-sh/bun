"use dough";
// Functions that stop and go on.
import * as E from "../index.ts";
import { Closure, Op, Suspension, TDZ } from "../index.ts";
import { K, Type } from "./cases.ts";
import { g, Rep } from "./graph.ts";
import { Seen, Why } from "./notes.ts";
import { Driven } from "./driven.ts";
import { wide } from "./terrain.ts";

/** What follows an `await` is made once for each that leads to it. */
const MOST_REPEATED = 2400;

export abstract class Stops extends Driven {
  private fresh(op: K, own: i32 = 0): i32 {
    const f = this.frame;
    this.as(f.callee, Type.Closure, K.AsClosure);
    const n = this.add(op === K.NewResumable && f.code.registers > 8 ? K.NewWideResumable : op, Rep.Value, 0, f.callee, this.escaped(f.self), own);
    g.unit[8 * n + 5] = f.code.registers;
    return n;
  }

  /** `isNew`: nothing has been kept in it yet. */
  private pause(co: i32, how: Suspension, into: int, live: int, isNew: boolean): void {
    const [f, next] = [this.frame, this.after];
    const isKept = (r: int): boolean => r !== into && r !== into + 1 && (f.values[r] === co || f.course.terrain.isLive(next, r));
    for (let r = 0; r < live; r++) if (isKept(r) && g.rep[f.values[r]] === Rep.Value) this.escaped(f.values[r]);
    for (let r = live - 1; r >= 0; r--) {
      const v = isKept(r) ? f.values[r] : this.nothing;
      if (isNew ? v === this.nothing : this.it.isResumed && (f.saved.has(r) ? f.saved.get(r) === this.origin(v) : !isKept(r))) continue;
      const n = g.rep[v] === Rep.Int ? this.add(K.SetSavedInt, Rep.None, co, v) : this.add(K.SetSaved, Rep.None, co, this.value(v));
      g.unit[8 * n + 5] = r;
    }
    if (f.scope !== f.first || !this.it.isResumed) {
      this.scopeIn(this.escaped(f.scope));
      this.add(K.SetScopeOf, Rep.None, co, f.scope);
    }
    const gate = E.gateToResume(f.code, next);
    const n = this.add(how === Suspension.Yield && gate !== 0 ? K.Yields : K.Pause, Rep.None, co);
    [g.unit[8 * n + 2], g.unit[8 * n + 3], g.unit[8 * n + 4], g.unit[8 * n + 5]] = [how, into & 0xffff, gate, live & 0xffff];
    g.setWide(n, 6, next);
  }

  /** The way on which it has to wait comes first. */
  private unlessItGoesOn(op: K, awaited: i32, own: i32, wait: () => void): u32 {
    const [f, into] = [this.frame, this.unit(1)];
    if (f.code.ops.length * f.course.terrain.stops > MOST_REPEATED) return wait(), 0;
    const v = this.add(op, Rep.Value, 0, awaited, own);
    this.asks(K.JThis, v, 0, this.sew(TDZ));
    const [from, values, epochs] = [this.branch(), f.values.slice(), this.epochs.slice()];
    this.follow(from, 0);
    wait();
    f.values.set(values);
    this.epochs.set(epochs);
    this.follow(from, 1);
    const seen = g.sample[awaited];
    this.put(into, this.seen(v, seen instanceof E.JSPromise ? seen.value : seen));
    this.put(into + 1, this.constant(E.Mode.Next));
    return this.after;
  }

  private wait(): u32 {
    const [f, given, promise] = [this.frame, this.escaped(this.get(2)), this.unit(3)];
    const isObject = (this.kinds(given) & Seen.Object) !== 0;
    const awaited = isObject && this.has(Why.Kind) ? this.far(K.ToAwaited, Rep.Value, 0, given) : given;
    if (isObject && awaited === given) this.try(K.IsAwaitable, Why.Kind, Rep.None, given);
    const own = f.values[promise + 1];
    return this.unlessItGoesOn(K.GoesOn, awaited, own, () => {
      const isNew = (this.kinds(own) & ~Seen.Nullish) === 0;
      const co = g.type[own] === Type.Resumable ? own : isNew ? this.fresh(K.NewResumable) : this.fresh(K.WaitingFor, own);
      this.put(promise + 1, co);
      this.pause(co, Suspension.Await, this.unit(1), this.unit(1), isNew);
      this.mayThrow(this.add(K.WaitFor, Rep.None, awaited, co));
      this.finish(f.values[promise]);
    });
  }

  private yields(how: Suspension): void {
    const [f, result] = [this.frame, this.escaped(this.get(2))];
    this.pause(f.co, how, this.unit(1), how === Suspension.Await ? this.unit(1) : f.code.registers, false);
    this.finish(result);
  }

  private beginGenerator(): u32 {
    const f = this.frame;
    if (f.caller !== null) return this.finish(this.thinkOfGenerator()), 0;
    const make = (): void => {
      const co = this.fresh(K.NewResumable);
      this.pause(co, Suspension.InitialYield, f.code.registers, f.code.registers, true);
      const n = this.far(K.NewGenerator, Rep.Value, 0, f.callee, co);
      g.unit[8 * n + 5] = f.code.kind === E.Kind.Generator ? 0 : 1;
      this.isUnsettled = false;
      this.finish(n);
    };
    if (!f.code.neverYields) return make(), 0;
    this.asks(K.JNought, this.add(K.IsDelegated, Rep.Bool, 0, f.callee));
    const [from, epochs] = [this.branch(), this.epochs.slice()];
    this.follow(from, 0);
    make();
    this.epochs.set(epochs);
    this.follow(from, 1);
    return this.after;
  }

  private delegatesTo(f: i32): i32 {
    const known = g.constantIn(f), yields = g.isConstant(f) && (!(known instanceof Closure) || (known.code.pending === null && !known.code.neverYields));
    return yields ? this.constant(false) : this.add(K.Delegates, Rep.Bool, 0, this.escaped(f));
  }

  private stepInner(): void {
    const [ops, pc, into] = [this.frame.code.ops, this.pc, this.unit(1)];
    const [it, sent] = [this.escaped(this.get(2)), this.escaped(this.get(3))];
    if (this.walk(it, 4, true)) return;
    const source = this.sourceOf(it);
    const v = source !== 0 ? this.advance(source, sent, 0) : this.far(K.StepInner, Rep.Value, 0, it, sent);
    const passes = source !== 0 ? this.add(K.PassesOn, Rep.Bool, 0, source) : this.add(K.Second, Rep.Value);
    g.can[passes] = Seen.Bool;
    this.put(into, v);
    this.put(into + 1, passes);
    this.add(K.Table, Rep.None, source !== 0 ? this.add(K.WayOf, Rep.Int, 0, source) : this.add(K.Way, Rep.Int));
    const [from, values, epochs] = [this.block, this.frame.values.slice(), this.epochs.slice()];
    for (const [k, to] of [this.after, wide(ops, pc + 4), wide(ops, pc + 6)].entries()) {
      g.ways[from].push(-1);
      this.frame.values.set(values);
      this.epochs.set(epochs);
      this.follow(from, k);
      this.isUnsettled = true;
      this.settle(to);
      this.jump(to);
    }
  }

  /** The position of the next, if it goes on with that. */
  stop(op: Op): u32 {
    const f = this.frame;
    this.isDeep = true;
    if (op === Op.Fail) return this.leave(Why.Round), 0;
    if (op === Op.Wait) return this.wait();
    if (op === Op.Await) return this.unlessItGoesOn(K.GoesOnIfJob, this.escaped(this.get(2)), f.co, () => this.yields(Suspension.Await));
    if (op === Op.InitialYield) return this.beginGenerator();
    if (op === Op.Yield && f.keptAt !== 0) this.yieldInPlace();
    else if (op === Op.Yield || op === Op.YieldResult) this.yields(op === Op.Yield ? Suspension.Yield : Suspension.YieldResult);
    else if (op === Op.StepInner) this.stepInner();
    else if (op === Op.Delegates) this.set(1, this.delegatesTo(this.get(2)));
    else if (op === Op.Awaits) {
      const isOwn = this.unit(1) !== this.unit(2);
      this.add(isOwn ? K.Awaits : K.AwaitsIfJob, Rep.None, this.escaped(this.get(1)), isOwn ? f.values[this.unit(2) + 1] : f.co);
    } else if (op === Op.Async) {
      this.set(1, this.add(K.NewPromise, Rep.Value));
      const own = this.add(K.IfAwaited, Rep.Value, 0, f.callee);
      g.can[own] = Seen.Nullish;
      this.put(this.unit(1) + 1, own);
    } else {
      this.far(K.Fulfil, Rep.None, this.get(1), this.escaped(this.get(2)));
      this.isUnsettled = false;
      this.finish(this.get(1));
    }
    return this.after;
  }
}
