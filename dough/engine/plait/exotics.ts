"use dough";
// Proxies, and what is asked about objects.
import { EMPTY } from "dough";
import { JSWeakMap } from "../builtins/weak.ts";
import * as E from "../index.ts";
import { Cache, Closure, Loose, O, ProxyObject, Shape } from "../index.ts";
import type { Key } from "../index.ts";
import { K, Test, Type } from "./cases.ts";
import { g, Heap, Rep } from "./graph.ts";
import { Outcome } from "./leave.ts";
import { Does } from "./natives.ts";
import { Seen, Why } from "./notes.ts";
import { Calls } from "./calls.ts";
import { Case, How, shapeLike } from "./places.ts";
import { fieldOf } from "./fields.ts";
import { MOST_SHAPES } from "./state.ts";

export abstract class Exotics extends Calls {
  /** The shape that it is taken to have, or null. */
  private likelyShape(o: i32): Shape | null {
    const seen = g.sample[o];
    const isWorthATry = !this.has(Why.Shape) && !this.has(Why.Kind) && g.rep[o] === Rep.Value && this.mayBe(o, Type.Loose);
    const shape = this.shapeOf(o) ?? (isWorthATry && seen instanceof Loose ? shapeLike(seen) : null);
    return shape === null || shape.isDict || shape === E.proxyShape ? null : shape;
  }

  /** 1 or 0, or -1 if the shapes do not say. */
  /** A truth value, or 0. */
  private hasByShape(o: i32, key: Key): i32 {
    if (typeof key === "number" || E.isNumericKey(key) || this.isShielded) return 0;
    const [likely, isAsked] = [this.likelyShape(o), this.op === E.Op.In && o === this.get(3) && this.frame.notes.timesAt(this.pc) <= 1];
    const met = this.shapesOf(o) ?? (isAsked && !this.has(Why.Kind) && g.rep[o] === Rep.Value && this.mayBe(o, Type.Loose) ? this.shapesMet(o) : []);
    const shapes = likely !== null ? [likely] : met.length < MOST_SHAPES ? met.slice() : [];
    const answers = shapes.map(it => this.hasIn(it, key));
    if (shapes.length === 0 || answers.includes(-1)) return 0;
    if (answers.includes(1 - answers[0])) return isAsked ? this.tellBy(o, key, shapes, answers.map(it => it === 1)) : 0;
    for (const it of shapes) if (it.find(key) < 0) this.rely(key, it.proto);
    this.shapedAs(o, shapes);
    return this.constant(answers[0] === 1);
  }

  private hasIn(shape: Shape, key: Key): int {
    if (shape.isSpecial || shape.isDict || shape === E.proxyShape || this.isBuiltOn(shape)) return -1;
    if (shape.find(key) >= 0) return 1;
    if (E.isUnsteady(key) || (E.isVirtualKey(key) && key !== "length" && key !== "name")) return -1;
    const odd = E.isVirtualKey(key) ? O.Exotic | O.Virtual | O.Lazy : O.Exotic;
    for (let at = shape.proto; at !== null; at = at.shape.proto) if ((at.flags & odd) !== 0) return -1;
    const holder = E.holderOf(shape.proto, key);
    if (shape.proto !== null) E.consult(shape.proto, holder, key);
    return holder !== null ? 1 : 0;
  }

  // ── proxies ──

  private target: i32 = 0;
  private trapper: i32 = 0;

  /** The trap, `nothing` if there is none, or 0 if it takes the long way. */
  private trapOf(o: i32, key: i32, name: Atom): i32 {
    const seen = g.sample[o];
    if (!(seen instanceof ProxyObject) || !(seen.handler instanceof Loose) || g.rep[o] !== Rep.Value || this.frame.code.source.isInternal) return 0;
    if (this.has(Why.Kind) || this.has(Why.Shape) || this.frame.notes.timesAt(this.pc) > 3) return 0;
    const isName = this.keyIn(key) !== 0 || (this.likely(key, 0) === Seen.Text && this.mayBe(key, Type.Text));
    const shape = seen.handler.ownShape;
    const found = shape.isDict || !isName ? null : this.lookUp(shape, name, true);
    const trap = found === null ? undefined : found.how === How.Own ? seen.handler.slots[found.slot] : found.how === How.Constant ? found.what : null;
    if (!isName || shape.isDict || (trap !== undefined && !(trap instanceof Closure))) return 0;
    if (!g.isConstant(key)) this.text(key);
    const handler = this.seen(this.compute(K.HandlerOf, Rep.Value, this.escaped(o), 0, Heap.Shapes), seen.handler);
    this.trapper = g.isConstant(o) ? this.demandThis(handler, seen.handler, Why.Kind) : handler;
    this.target = g.isConstant(o) ? this.constant(seen.target) : this.seen(this.guarded(this.compute(K.TargetOf, Rep.Value, o), handler), seen.target);
    g.can[this.target] &= Seen.Object;
    if (trap === undefined) return this.is(this.hasByShape(this.trapper, name), false) ? this.nothing : 0;
    this.shaped(this.trapper, shape);
    return this.getKnown(this.trapper, name);
  }

  /** What the trap returns, once it has been held against the target. 0 if it does not return. */
  private spring(trap: i32, given: i32[], outcome: Outcome, into: int, isEnough: (result: i32) => boolean): i32 {
    const [target, handler, seen] = [this.target, this.trapper, g.sample[this.target]];
    const isPliable = seen instanceof E.JSObject && E.isPliable(seen) && (seen.flags & O.Extensible) !== 0 && !this.has(Why.NoData);
    if (isPliable) this.demand(K.IsPliable, Why.NoData, target, 0, Heap.Shapes);
    const before = this.epochs[Heap.Shapes];
    const result = this.callFound(trap, handler, given, outcome, into, g.isConstant(handler));
    if (result === 0 || (isPliable && this.epochs[Heap.Shapes] === before && isEnough(result))) return result;
    if (given.length > 3) this.lay([given[2]]);
    const n = this.far(K.Sprung, Rep.Value, 0, this.value(result), target, this.value(given[1]));
    g.unit[8 * n + 5] = outcome;
    return n;
  }

  seemsProxy(o: i32): boolean {
    return g.sample[o] instanceof ProxyObject;
  }

  /** -1 if it takes the long way. */
  getOfProxy(o: i32, key: i32): i32 {
    const isPlace = g.rep[key] === Rep.Int, trap = this.trapOf(o, isPlace ? this.constant("length") : key, "get");
    if (trap === this.nothing && isPlace) return this.seemsDense(this.target) ? this.elementOf(this.target, key, Seen.Array, 0, false) : -1;
    if (trap === this.nothing) return this.dataAt(this.target, key) || -1;
    return trap === 0 ? -1 : this.spring(trap, [this.target, isPlace ? this.textOfInt(key) : key, o], Outcome.Got, this.unit(1), () => true);
  }

  private seemsDense(o: i32): boolean {
    const seen = g.sample[o];
    return seen instanceof E.JSArray && !seen.sparse && !E.epochs.indexedProtos && !this.has(Why.Bounds) && this.mayBe(o, Type.Array);
  }

  /** Of what is a proxy at times. */
  getOfEither(o: i32, c: E.Cache): i32 {
    const seen = g.sample[o], cases = this.casesOf(c, o, true);
    const trap = this.add(K.TrapAtHand, Rep.Value, 0, this.escaped(o));
    this.asks(K.JClosure, trap);
    const [from, epochs] = [this.branch(), this.epochs.slice()];
    const give = (n: i32, ways: i32): i32 => (n === 0 ? ways : (this.set(1, n), this.settle(), this.give(n, ways)));
    this.follow(from, 0);
    this.trapper = this.compute(K.HandlerOf, Rep.Value, o, 0, Heap.Shapes);
    this.target = this.guarded(this.compute(K.TargetOf, Rep.Value, o), this.trapper);
    g.can[this.target] &= Seen.Object;
    if (seen instanceof ProxyObject) this.seen(trap, seen.trapAtHand(false)), this.seen(this.target, seen.target);
    const ways = give(this.spring(trap, [this.target, this.constant(E.keyToValue(c.key)), o], Outcome.Got, this.unit(1), () => true), 0);
    this.epochs.set(epochs);
    this.follow(from, 1);
    return this.take(give(this.getBy(o, c, cases, true), ways));
  }

  setOfProxy(o: i32, key: i32, value: i32, strict: u16): boolean {
    const trap = this.trapOf(o, key, "set");
    if (trap === 0 || trap === this.nothing) return false;
    const given: i32[] = [this.target, key, this.escaped(value), o];
    this.spring(trap, given, strict !== 0 ? Outcome.StoredStrictly : Outcome.Stored, 0, result => this.is(result, true));
    return true;
  }

  // ── questions ──

  /** What `self` finds from a prototype on, or 0 */
  private gotFrom(proto: i32, key: i32, self: i32): i32 {
    const [seen, name] = [g.isConstant(proto) ? g.constantIn(proto) : undefined, this.keyIn(key)];
    if (!(seen instanceof E.PlainObject) || (seen.flags & O.IsProto) === 0 || typeof name === "number" || E.isNumericKey(name)) return 0;
    const found = this.lookUp(E.rootShape(seen), name, true), gets = found?.how === How.Accessor && found.what instanceof E.Closure;
    if (found === null || !(found.how === How.Constant || (gets && this.mayRunTwin(E.Errand.Get)))) return 0;
    this.rely(name, seen);
    return gets ? this.runTwin(E.Errand.Get, self, [this.constant(found.what)], this.unit(1)) || this.nothing : this.constant(found.what);
  }

  /** If reading it runs no code, else 0. */
  private dataAt(o: i32, key: i32): i32 {
    const [name, shape] = [this.keyIn(key), this.likelyShape(o)];
    if (name === "length" && this.seemsDense(o)) return this.lengthOfArray(o);
    const found = name === 0 || shape === null ? null : this.lookUp(shape, name, true);
    if (found !== null && found.how <= How.Inherited) return this.shaped(o, shape!), this.getKnown(o, name);
    return this.likely(key, 0) === Seen.Text && this.likely(o, 0) === Seen.Plain && !this.has(Why.NoData) ? this.getComputed(o, key, 0, 0) : 0;
  }

  /** `key in o`, or -1 if it takes the long way. */
  private hasKey(given: i32, computed: i32, ko: int, kk: int): i32 {
    const key = this.nameForLoop(given, computed), known = this.keyIn(key) === 0 ? 0 : this.hasByShape(given, this.keyIn(key));
    if (known !== 0) return known;
    const there = this.hasElement(given, key, ko, kk);
    if (there !== 0) return there;
    const o = this.tableLike(given);
    if (g.rep[o] === Rep.Value && this.isListed(key, o) && this.isAmongPlain(o)) return this.hasListed(this.escaped(o), key), this.constant(true);
    const name = this.keyIn(key), isPlain = this.likely(o, ko) === Seen.Plain && this.seemsPlain(o, ko);
    if (this.has(Why.NoData)) return -1;
    const seen = g.sample[o], isTable = isPlain && !(seen instanceof E.PlainObject && !seen.ownShape.isDict);
    const among = name instanceof E.JSSymbol || (typeof name === "string" && !isTable) ? this.hasAmong(K.HasAmong, o, name) : 0;
    if (among !== 0 || !isPlain || name instanceof E.JSSymbol) return among || -1;
    const isInt = this.likely(key, kk) === Seen.Int && (g.rep[key] === Rep.Int || g.rep[key] === Rep.Value);
    if (!isInt && (this.likely(key, kk) !== Seen.Text || !this.mayBe(key, Type.Text))) return -1;
    this.as(this.escaped(o), Type.Plain, K.AsPlain);
    const by = isInt ? this.int(key, kk, Why.NoData) : (this.text(key), key), at = isInt ? this.placeByShape(o, by, false) : 0;
    const ask = (it: i32): i32 => this.range(this.try(isInt ? K.HasIndexed : K.HasNamed, Why.NoData, Rep.Bool, 0, o, it), 0, 1);
    return at !== 0 ? this.either(K.JNe, at, this.constant(0), () => this.constant(true), () => ask(by)) : this.foundInMap(o, by, () => this.constant(true), ask);
  }

  /** 0 if it does not return. */
  isIn(key: i32, o: i32): i32 {
    const trap = this.trapOf(o, key, "has");
    if (trap !== 0 && trap !== this.nothing) {
      const n = this.spring(trap, [this.target, key], Outcome.Has, this.unit(1), result => this.kinds(result) === Seen.Bool);
      if (n !== 0 && g.op[n] === K.Sprung) g.can[n] = Seen.Bool;
      return n;
    }
    const by = (it: i32, kk: int): i32 => {
      const n = trap === 0 ? this.hasKey(o, it, 3, kk) : this.hasKey(this.target, it, 0, kk);
      return n >= 0 ? n : (this.isOrIsIn(Test.In, it, o), this.outcome());
    };
    return (trap === 0 && this.byKindOfKey(o, key, 3, 2, it => by(it, 0))) || by(key, 2);
  }

  /** What `super.key` comes to if it is a getter, or -1 */
  getBySuper(f: Closure, c: Cache, self: i32): i32 {
    const home = f.home;
    if (!(home instanceof Loose) || home.ownShape.proto === null) return -1;
    const found = this.lookUp(f.superShape(), c.key, true, true);
    if (found === null || found.how !== How.Accessor) return -1;
    this.keepsProto(home);
    this.rely(c.key, home.ownShape.proto);
    return this.callKnown(this.constant(found.what), self, [], Outcome.Result, this.unit(1));
  }

  /** False if it takes the long way. */
  deleteKnown(o: i32, key: i32): boolean {
    const [name, shape] = [this.keyIn(key), this.likelyShape(o)];
    if (typeof name !== "string" || shape === null || shape.isSpecial || this.isBuiltOn(shape) || shape.table.consulted !== 0 || !this.seemsPlain(o, 2)) return false;
    const slot = shape.find(name);
    const less = slot >= 0 && shape.isLeft && shape.flagsAt(slot) === E.P.All ? shape.less(slot) : null;
    if (less === null) return false;
    if (this.dropsSlot(o, slot, less)) return true;
    this.as(this.escaped(o), Type.Plain, K.AsPlain);
    this.shaped(o, shape);
    const n = this.try(K.Lose, Why.Shape, Rep.None, o);
    g.unit[8 * n + 5] = this.sew(less);
    g.unit[8 * n + 6] = slot;
    for (let i = slot; i < shape.count; i++) this.change(fieldOf(shape.table.keys[i] as Key));
    this.leaves(shape);
    this.hasShape(o, less, n);
    return true;
  }

  /** From whatever shape it has, or 0 */
  deleteNamed(o: i32, key: i32): i32 {
    const name = this.keyIn(key);
    if (typeof name !== "string" || this.has(Why.Kind) || (this.likely(o, 2) & ~Seen.Plain) !== 0 || !this.mayBe(o, Type.Plain)) return 0;
    this.as(this.escaped(o), Type.Plain, K.AsPlain);
    const less = this.add(K.WithoutLast, Rep.Part, 0, o);
    this.add(K.ClearLast, Rep.None, o, less);
    const n = this.far(K.LoseNamed, Rep.Bool, 0, o, less);
    [g.unit[8 * n + 4], g.unit[8 * n + 5], g.unit[8 * less + 5]] = [this.unit(4), this.sew(name), this.sew(name)];
    return this.range(n, 0, 1);
  }

  disposeMethod(o: i32): i32 {
    if ((this.kinds(o) & ~Seen.Nullish) === 0) return this.nothing;
    const shape = this.likelyShape(o), seen = g.sample[o];
    const found = shape === null ? null : this.lookUp(shape, E.symDispose, true);
    const isOwn = found?.how === How.Own && seen instanceof Loose && seen.ownShape === shape && seen.slots[found.slot] instanceof Closure;
    if (!isOwn && !(found?.how === How.Constant && found.what instanceof Closure)) return this.another(E.Op.DisposeMethod, o);
    this.shaped(o, shape!);
    const method = this.getKnown(o, E.symDispose);
    if (!g.isConstant(method)) this.as(method, Type.Closure, K.AsClosure);
    return method;
  }

  private protoOf(o: i32, takesPrimitives: boolean): i32 {
    const it = g.isConstant(o) ? g.constantIn(o) : undefined;
    const lasts = it instanceof E.PlainObject ? (it.flags & O.IsProto) !== 0 : it instanceof E.Closure;
    if (lasts && (this.mayBeOtherHere || !this.has(Why.Shape))) return this.keepsProto(it as Loose), this.constant((it as Loose).ownShape.proto);
    const known = this.typeHere(o) === Type.Plain ? this.shapeOf(o) : null;
    if (known !== null && !known.isDict) return this.constant(known.proto);
    const areObjects = (this.likely(o, 0) & ~Seen.Object) === 0, shape = areObjects ? this.likelyShape(o) : null;
    if (shape === null) {
      const isUsual = areObjects && !this.has(Why.Kind);
      if (!isUsual && this.has(Why.NoData)) return 0;
      const [op, why] = [isUsual ? K.ProtoOf : K.ProtoOfAny, isUsual ? Why.Kind : Why.NoData];
      const n = this.compute(op, Rep.Value, this.escaped(o), 0, Heap.Shapes, why, !isUsual && takesPrimitives ? 1 : 0);
      g.can[n] &= Seen.Object | Seen.Null;
      return n;
    }
    const seen = g.sample[o];
    if (!(seen instanceof Loose) || seen.ownShape !== shape || (seen.flags & O.Exotic) !== 0 || E.isGenerator(seen)) return 0;
    this.shaped(o, shape);
    return this.constant(shape.proto);
  }

  aboutPlain(which: E.Inner, o: i32): i32 {
    if (which === E.Inner.IsPlain) return this.constant(true);
    const shape = this.shapeOf(o);
    if (shape === null || shape.isDict) return 0;
    if (which === E.Inner.IsBare && this.isMadeHere(o) && !shape.hasIndices && shape.proto === E.realm.objectProto && !E.epochs.indexedProtos) return (this.relies = true), this.constant(true);
    const slot = which === E.Inner.LengthOf && !this.has(Why.Kind) ? shape.find("length") : -1;
    if (slot < 0 || (shape.flagsAt(slot) & E.P.Accessor) !== 0) return 0;
    const length = this.read(o, "length", new Case(shape, How.Own, slot, undefined), this.shapedAs(o, [shape]));
    if (this.likely(length, 0) !== Seen.Int) return 0;
    const n = this.int(length);
    return g.low[n] >= 0 ? n : this.range(this.compute(K.Max, Rep.Int, n, this.constant(0)), 0, 2147483647);
  }

  private weakValue(map: i32, key: i32): i32 {
    const epoch = this.epochs[Heap.Entries], place = this.recall(K.WeakPlace, map, key, epoch);
    if (place === 0 || this.recall(K.WeakLookUp, map, key, epoch) !== 0) return this.compute(K.WeakLookUp, Rep.Value, map, key, Heap.Entries);
    const at = this.found(place), n = this.lowest(at) > 0 ? this.add(K.WeakAt, Rep.Value, 0, map, key, at) : 0;
    if (n !== 0) this.note(K.WeakLookUp, map, key, epoch, n);
    return n || this.compute(K.WeakLookUp, Rep.Value, map, key, Heap.Entries);
  }

  aboutObject(does: Does, self: i32, given: i32[]): i32 {
    if (does === Does.ProtoOfThis) return this.aboutObject(Does.ProtoOfAny, self, [self]);
    if (given.length === 0 || g.rep[given[0]] !== Rep.Value) return 0;
    if (does === Does.ProtoOf || does === Does.ProtoOfAny) return this.protoOf(given[0], does === Does.ProtoOfAny);
    if (does === Does.WeakLookUp) {
      const [map, n] = [g.sample[self], this.weakValue(this.value(self), this.escaped(given[0]))];
      const like = map instanceof JSWeakMap ? map.table.lookUp(g.constantIn(given[0])) : EMPTY;
      return like instanceof E.JSObject ? this.seen(n, like) : n;
    }
    if (does === Does.WeakMapHas) return this.range(this.compute(K.Ne, Rep.Bool, this.weakPlace(this.value(self), this.escaped(given[0])), this.constant(0)), 0, 1);
    if (does === Does.WeakSetHas) return this.range(this.compute(K.WeakSetHas, Rep.Bool, this.value(self), this.escaped(given[0]), Heap.Entries), 0, 1);
    if (given.length === 1) return 0;
    return does === Does.Get ? this.gotFrom(given[0], given[1], given.at(2) ?? given[0]) || this.dataAt(given[0], given[1]) : does === Does.Has ? Math.max(this.hasKey(given[0], given[1], 0, 0), 0) : this.hasOwn(given[0], given[1]);
  }
}
