"use dough";
// From instructions to a graph.
import { EMPTY, isClear } from "dough";
import * as E from "../index.ts";
import { Arith, Cache, Closure, Loose, Op, opAt, realm, Scope, TDZ } from "../index.ts";
import type { JS } from "../index.ts";
import { Asked, Both, K, Test, Type } from "./cases.ts";
import { ANYTHING, fits, g, Heap, Rep, Unfit, N } from "./graph.ts";
import { Outcome } from "./leave.ts";
import { notesOf, Seen, Why } from "./notes.ts";
import { Case, How } from "./places.ts";
import { sizeAt, wide } from "./terrain.ts";
import { Stops } from "./stops.ts";

const MOST_REPEATED = 48;
const MOST_SHOWN = 128;
const signed = (x: u16): i16 => (x << 16) >> 16;

export class Builder extends Stops {
  private cache(k: int): Cache {
    return this.frame.cacheAt(this.pc, k);
  }

  private constantAt(k: int): JS {
    return this.frame.code.constants[this.unit(k)];
  }

  private hasNotRun(op: Op): boolean {
    const isCall = op === Op.Call || op === Op.New;
    const isAsked = isCall || op === Op.GetProp || op === Op.SetProp || op === Op.GetGlobal || op === Op.ThrowError || op === Op.Throw;
    if (!isAsked && this.frame.course.terrain.isLabel[this.pc] === 0) return false;
    if (this.has(Why.NotRun) || this.frame.code.source.isTwin || (this.isWary && op !== Op.ThrowError && op !== Op.Throw)) return false;
    if (this.frame.course.terrain.onlyThrows(this.pc)) return true;
    if (isCall) return E.isUntrodden(this.frame.code, this.pc);
    if (op === Op.GetProp || op === Op.SetProp) {
      const c = this.cache(op === Op.GetProp ? 3 : 2);
      const o = this.get(op === Op.GetProp ? 2 : 1), isKnown = g.sample[o] instanceof E.JSObject || this.shapesOf(o) !== null || this.mayBeFitted(o, c);
      return !c.isUsed && c.column === E.NO_COLUMN && !(this.frame.code.isNative && isKnown);
    }
    return (op === Op.GetGlobal && this.cache(2).own === E.NO_SHAPE && !this.hasMissed) || op === Op.ThrowError || (op === Op.Throw && this.mayBeCaught);
  }

  /** Where the method is called that the current instruction gets, or 0. */
  private callOfMethod(): u32 {
    const [code, into, terrain] = [this.frame.code, this.unit(1), this.frame.course.terrain];
    for (let pc = this.after; pc < this.pc + MOST_REPEATED && terrain.isLabel[pc] === 0; pc += sizeAt(code, pc)) {
      const op = opAt(code, pc), mayBeIt = op === Op.CallMethod || op === Op.CallTwin || op === Op.New;
      if (mayBeIt && code.ops[pc + 2] === into) return pc;
      if (!terrain.goesOn(pc) || mayBeIt || op === Op.Call) break;
    }
    return 0;
  }

  /** All up to the call once for each shape. `ofTexts`: and for texts, which have that method. */
  private repeatUpTo(call: u32, o: i32, c: Cache, cases: Case[], isOpen: boolean, ofTexts: JS = undefined, holder: i32 = o): u32 {
    const next = (call + sizeAt(this.frame.code, call)) >>> 0;
    let ways = 0;
    const goOn = (method: i32): void => {
      for (let pc = this.result(method); pc < next && this.block >= 0; pc = this.instruction()) this.at(pc);
      if (this.block >= 0) ways = this.go(this.frame.values, ways);
    };
    const meet = (): void => {
      this.at(next);
      this.arrive(ways, this.frame.values, next);
    };
    if (ofTexts !== undefined) {
      const [values, epochs, pc, seen] = [this.frame.values.slice(), this.epochs.slice(), this.pc, g.sample[o]];
      this.rely(c.key, realm.stringProto);
      this.asks(K.JString, this.escaped(o));
      const from = this.branch();
      this.follow(from, 0);
      this.narrow(o, Seen.Text);
      this.text(o);
      g.sample[o] = typeof seen === "string" ? seen : "?";
      this.splits++;
      goOn(this.constant(ofTexts));
      this.splits--;
      g.sample[o] = typeof seen === "string" ? EMPTY : seen;
      this.frame.values.set(values);
      this.epochs.set(epochs);
      this.at(pc);
      this.follow(from, 1);
      this.narrow(o, ~Seen.Text);
    }
    this.eachCase(holder, c.key, cases, (it, guard) => goOn(this.read(o, c.key, it, guard, holder)), meet, isOpen ? () => goOn(this.unforeseen(this.getAnyhow(o, c))) : null);
    return next;
  }

  /** Of what has been a text at times. 0 if that is not so. */
  private methodOfEither(o: i32, c: Cache): u32 {
    if (c.more === null || !this.it.isRich || this.isShielded || !this.mayBe(o, Type.Text) || !this.mayBe(o, Type.Loose)) return 0;
    if (g.rep[o] !== Rep.Value || this.frame.notes.timesAt(this.pc) > 2 || (this.likely(o, 2) & ~(Seen.Text | Seen.Object)) !== 0) return 0;
    const [all, shape] = [c.links, realm.stringProto.ownShape], ofTexts = all.find(it => it.known === shape);
    if (ofTexts === undefined || all.some(it => it.own !== E.NO_SHAPE || it.other !== E.NO_SHAPE || !E.isCallable(it.value))) return 0;
    const others = all.filter(it => it.known !== shape).map(it => new Case(it.known, How.Constant, 0, it.value));
    const call = others.length === 0 || others.some(it => it.shape.isDict || it.shape.stage !== 0) ? 0 : this.callOfMethod();
    return call === 0 ? 0 : this.repeatUpTo(call, o, c, others, true, ofTexts.value);
  }

  private getProperty(): u32 {
    const [o, c] = [this.get(2), this.cache(3)];
    if (this.isWayToCall(o, c.key)) return this.result(this.constant(c.key === "call" ? realm.call : realm.apply));
    if (this.isShielded && E.shielding.all.some(it => it.original(c.key) !== undefined || it.isHidden(c.key))) return this.result(this.withCache(this.far(K.GetAny, Rep.Value, 0, this.escaped(o)), c));
    if (this.isKnownToOwn(o, c)) return this.result(this.getOwn(o, c));
    const named = this.isMatchToBe(o) ? this.namedInMatch(o, c.key) : 0;
    if (named !== 0) return this.result(named);
    const shown = this.shownBy(o, c.key);
    if (shown >= 0) return this.result(shown);
    if (this.isPatternToBe(o) && c.known === realm.regexp.shape && c.other !== c.known) return this.rely(c.key, c.known.proto), this.result(this.constant(c.value));
    const walker = g.op[o] === N.Unborn ? g.sample[o] : undefined;
    if (walker instanceof E.CollectionIterator && c.key === "next" && this.stepAsEver(walker.steps)) return this.result(this.constant(realm.nextMethods[walker.steps]));
    const link = walker instanceof E.NativeIterator && !this.isShielded ? c.links.find(it => it.known === walker.ownShape && it.other !== it.known) : undefined;
    if (link !== undefined) return this.rely(c.key, link.known.proto), this.result(this.constant(link.value));
    if (c.key === "next" && this.isSomeGenerator(o, c)) return this.result(this.constant(realm.nextMethods[E.Steps.Generator]));
    const sprung = this.seemsProxy(o) ? this.getOfProxy(o, this.constant(E.keyToValue(c.key))) : -1;
    if (sprung >= 0) return this.result(sprung);
    if (c.hasMetProxy && g.rep[o] === Rep.Value && !g.isConstant(o) && this.shapesOf(o) === null && !this.isShielded) return this.result(this.getOfEither(o, c));
    const steady = this.getSteady(o, c);
    if (steady >= 0) return this.result(steady);
    const here = this.overlooks && c.more !== null ? this.getKnown(o, c.key) : 0;
    if (here !== 0) return this.result(here);
    const lacking = this.lackedBy(o, c);
    if (lacking >= 0) return this.result(lacking);
    const after = this.methodOfEither(o, c);
    if (after !== 0) return after;
    const cases = this.casesBeside(c, o, true);
    const [isOpen, holder] = [this.isOpen, this.holder];
    const pays = isOpen ? cases.length > 0 && (!c.isFull || this.areFew) : cases.length > 1;
    const call = pays && cases.every(it => this.isMethod(it)) ? this.callOfMethod() : 0;
    return call !== 0 ? this.repeatUpTo(call, o, c, cases, isOpen, undefined, holder) : this.result(this.getBy(o, c, cases, isOpen, holder));
  }

  /** Each function gives them a shape of their own. */
  private isSomeGenerator(o: i32, c: Cache): boolean {
    if (c.more === null || g.rep[o] !== Rep.Value || g.isConstant(o) || g.op[o] === N.Unborn || this.shapesOf(o) !== null || this.has(Why.Kind) || this.isShielded) return false;
    if (!this.mayBe(o, Type.Generator) || E.realms.count > 1 || c.links.some(it => it.value !== realm.nextMethods[E.Steps.Generator])) return false;
    if (g.sample[o] === EMPTY) g.sample[o] = new E.GeneratorObject(c.known, null);
    if (!(g.sample[o] instanceof E.GeneratorObject)) return false;
    const isOne = this.as(this.escaped(o), Type.Generator, K.AsGenerator);
    this.rely(c.key, realm.generatorProto);
    this.guarded(this.demand(K.IsPlainGenerator, Why.Kind, o, 0, Heap.Shapes), isOne);
    return true;
  }

  /** In the code of the host, `f.call` and `f.apply` do not depend on `f`. */
  private isWayToCall(f: i32, key: E.Key): boolean {
    if ((key !== "call" && key !== "apply") || !this.frame.code.source.isInternal || this.has(Why.Kind)) return false;
    if (g.isConstant(f)) return E.isCallable(g.constantIn(f) as JS);
    if (g.rep[f] !== Rep.Value || (g.sample[f] !== EMPTY && !E.isCallable(g.sample[f] as JS))) return false;
    if (g.type[f] !== Type.Closure) this.demand(K.IsCallable, Why.Kind, this.value(f));
    return true;
  }

  /** What takes no test of the shape, or -1. */
  private getSteady(o: i32, c: Cache): i32 {
    const simple = this.getSimply(o, c);
    if (simple !== 0) return simple;
    const it = g.isConstant(o) && !this.has(Why.Shape) ? g.sample[o] : EMPTY, lasting = it instanceof Loose && (it.flags & E.O.Exotic) !== 0 ? it.lasting(c.key) : EMPTY;
    if (lasting !== EMPTY) return this.shaped(o, (it as Loose).ownShape), this.constant(lasting);
    const getter = this.steadyAccessor(o, c.key, false);
    return getter === undefined ? -1 : this.callKnown(this.constant(getter), o, [], Outcome.Result, this.unit(1));
  }

  /** Likewise, if both are always the same */
  private getSteadyNamed(o: i32, key: i32): i32 {
    const name = g.isConstant(o) && !this.isShielded ? this.keyIn(key) : 0;
    const shown = typeof name === "string" ? this.shownBy(o, name) : -1;
    return typeof name === "string" && shown < 0 ? this.getSteady(o, new Cache(name)) : shown;
  }

  private getKeyed(): u32 {
    const [o, c, key] = [this.get(2), this.cache(3), this.get(4)], steady = this.getSteadyNamed(o, key);
    if (steady >= 0) return this.result(steady);
    const own = this.bySymbol(c, key);
    if (own === null) return this.result(this.shownByName(o, key, 4) || this.element(this.getElement(o, key, 2, 4), K.GetKeyed, c, 4));
    const seen = g.sample[o], isUsual = seen instanceof E.JSArray || seen instanceof E.Collection;
    const known = this.iteratorOfText(o, c.key, 2) || ((isUsual && this.mayBeOtherHere) || this.overlooks ? this.getKnown(o, c.key) : 0);
    if (known !== 0) return this.result(known);
    const cases = this.casesOf(c, o, true);
    return this.result(this.getBy(o, own, cases, this.isOpen));
  }

  private typed(n: i32, kinds: int): i32 {
    g.can[n] = kinds;
    return n;
  }

  private asText(n: i32): i32 {
    return this.typed(n, Seen.Text);
  }

  private compare(which: int, x: i32, y: i32, kx: int, ky: int): void {
    if (which < 4) this.order(which as Test, x, y, kx, ky);
    else if (which < 6) this.loosely(x, y, kx, ky);
    else this.strictly(x, y, kx, ky);
    if (which === 5 || which === 7) this.turn();
  }

  private instanceOf(k: int): void {
    const [v, c] = [this.get(k), this.usualMaker(this.get(k + 1))];
    if (!this.isInstance(v, c, k) && !this.isInstanceOfAny(v, c, k)) this.isOrIsIn(Test.InstanceOf, v, c);
  }

  /** False if it has done nothing. `isTold`: the first operand gets the outcome. */
  private partByBadge(k: int, yes: u32, no: u32, isTold: boolean): boolean {
    const [v, pc] = [this.get(k), this.pc], from = this.followShown(v, this.usualMaker(this.get(k + 1)), k);
    if (from < 0) return false;
    const [r, values, epochs, isUnsettled] = [this.unit(1), this.frame.values.slice(), this.epochs.slice(), this.isUnsettled];
    const goOn = (isOne: boolean, isLast: boolean): void => {
      if (isTold) this.put(r, this.constant(isOne));
      this.settle(isOne ? yes : no);
      this.jump(isOne ? yes : no, isLast);
    };
    goOn(true, false);
    this.frame.values.set(values);
    this.epochs.set(epochs);
    this.isUnsettled = isUnsettled;
    this.at(pc);
    this.follow(from, 1);
    this.instanceOf(k);
    this.eachWay((isOne, isLast) => (isOne ? (this.award(v, Asked.InPassing, g.last[from]), this.leave(Why.Bounds)) : goOn(false, isLast)));
    return true;
  }

  private jumpIfInstance(holds: boolean): u32 {
    const [next, target] = [this.after, wide(this.frame.code.ops, this.pc + 3)];
    if (this.partByBadge(1, holds ? target : next, holds ? next : target, false)) return next;
    return this.aheadByStage(holds), this.instanceOf(1), this.jumpIf(holds, 3);
  }

  private tellIfInstance(): u32 {
    const [f, next] = [this.frame, this.after], isTested = f.tested !== null && opAt(f.code, next) === Op.Return && f.code.ops[next + 1] === this.unit(1);
    return isTested && this.partByBadge(2, next, next, true) ? next : (this.instanceOf(2), this.resultOfTest());
  }

  /** What is at a stage of the instances goes its way. */
  private aheadByStage(holds: boolean): void {
    const [v, pc, to] = [this.get(1), this.pc, holds ? wide(this.frame.code.ops, this.pc + 3) : this.after];
    if (to <= pc || !this.asksAlong(v, this.get(2))) return;
    const [from, epochs, isUnsettled] = [this.branchAlong(), this.epochs.slice(), this.isUnsettled];
    this.follow(from, 0);
    this.learn(K.JAlong, v, 0);
    this.settle(to);
    this.jump(to);
    this.epochs.set(epochs);
    this.isUnsettled = isUnsettled;
    this.at(pc);
    this.follow(from, 1);
  }

  private storeElement(op: K, c: Cache | null, key: int, strict: int): void {
    if (this.setOfProxy(this.get(1), this.get(key), this.get(3), this.unit(strict))) return;
    const own = c === null ? null : this.bySymbol(c, this.get(key));
    if (own !== null) return this.setProperty(this.get(1), c!, this.get(3), this.unit(strict), false, own);
    if (this.byKindOfKey(this.get(1), this.get(key), 1, key, it => this.storeBy(it, this.unit(strict))) !== 0) return;
    if (this.setElement(this.get(1), this.get(key), this.get(3), key, 3) || this.setComputed(this.get(1), this.get(key), this.get(3), key, this.unit(strict))) return;
    const [o, k, v] = [this.escaped(this.get(1)), this.value(this.get(key)), this.escaped(this.get(3))];
    const n = c === null ? this.far(op, Rep.None, o, k, v) : this.withCache(this.far(op, Rep.None, o, v, k), c);
    g.unit[8 * n + 4] = this.unit(strict);
  }

  private storeBy(key: i32, strict: u16): i32 {
    const [o, v] = [this.get(1), this.escaped(this.get(3))];
    if (!this.setComputed(o, key, v, 0, strict)) g.unit[8 * this.far(K.SetElement, Rep.None, o, this.value(key), v) + 4] = strict;
    return this.nothing;
  }

  private pushScope(info: E.ScopeInfo): void {
    while (info.made < 2) E.tally(info);
    const parent = this.frame.scope;
    this.scopeIn(parent);
    const size = info.initial.length;
    const values: i32[] = [];
    for (let i = 0; size <= 6 && i < size; i++) values.push(this.constant(info.initial[i]));
    const n = values.length > 0 ? this.newScope(parent, this.sew(info), values) : this.add(K.NewScope, Rep.Value, 0, this.escaped(parent));
    g.unit[8 * n + 5] = this.sew(info);
    const above = g.sample[parent];
    this.frame.scope = above instanceof Scope ? this.seen(n, E.newScope(above, info)) : n;
  }

  private closureOf(code: E.Code): i32 {
    if (code.isSingle) return this.leave(Why.Round), 0;
    notesOf(code).isShared = true;
    notesOf(code).isOfHelper ||= this.frame.isBold;
    this.scopeIn(this.frame.scope);
    return this.newClosure(code, this.frame.scope);
  }

  private protoAbove(f: i32, isHome: boolean): i32 {
    const holder = g.isConstant(f) ? (isHome ? (g.sample[f] as Closure).home : (g.sample[f] as Closure)) : null;
    if (!(holder instanceof E.Loose) || this.has(Why.Shape)) return this.unary(isHome ? Op.SuperHome : Op.SuperBase, f);
    if (isHome && !holder.ownShape.isDict) this.shaped(this.constant(holder), holder.ownShape);
    else this.keepsProto(holder);
    return this.constant(holder.ownShape.proto);
  }

  private getSuper(f: i32, c: Cache, self: i32): i32 {
    const fn = g.isConstant(f) ? (g.sample[f] as Closure) : null;
    if (fn !== null && c.known !== E.NO_SHAPE && c.known === fn.superShape() && !this.has(Why.Shape)) {
      this.protoAbove(f, true);
      this.rely(c.key, fn.home!.shape.proto);
      return this.constant(c.value);
    }
    const got = fn === null || this.has(Why.Shape) ? -1 : this.getBySuper(fn, c, self);
    if (got >= 0) return got;
    this.as(f, Type.Closure, K.AsClosure);
    return this.withCache(this.far(K.GetSuper, Rep.Value, 0, f, this.escaped(self)), c);
  }

  private initFields(f: i32, self: i32): void {
    const seen = g.sample[f];
    if (!g.isConstant(f) && seen instanceof Closure && seen.fields === null && !this.has(Why.Kind)) return void this.demand(K.HasNoFields, Why.Kind, f);
    if (!g.isConstant(f) && (!(seen instanceof Closure) || this.has(Why.Kind))) return this.leave(Why.Unknown);
    const fields = (seen as Closure).fields;
    if (!g.isConstant(f)) this.callFound(this.seen(this.try(K.FieldsOf, Why.Kind, Rep.Value, 0, f), fields), self, [], Outcome.None, 0, false);
    else if (fields !== null) this.callKnown(this.constant(fields), self, [], Outcome.None, 0);
  }

  private imported(it: E.Import): i32 {
    const value = it.vars[it.index];
    if (value === TDZ) return this.unary(Op.GetImport, this.constant(it));
    if (it instanceof E.Unchanging) return this.constant(value);
    if (it.scope !== null && it.index < 65536) return this.variableIn(this.constant(it.scope), it.index);
    if (it.scope !== null || value === undefined || E.supplied.changes > 7) return this.seen(this.unary(Op.GetImport, this.constant(it)), value);
    this.relies = this.it.hasSupplies = true;
    return this.constant(value);
  }

  private objectOf(v: i32): i32 {
    return (this.kinds(v) & ~Seen.Object) === 0 ? v : this.typed(this.unary(Op.ToObject, v), Seen.Object);
  }

  private shownBy(o: i32, key: E.Key): i32 {
    const seen = g.sample[o];
    const it = seen instanceof E.Namespace && (g.isConstant(o) || !this.has(Why.Shape)) ? seen.steadyCell(key) : null;
    if (it === null || (it.scope === null && !(it instanceof E.Unchanging) && E.supplied.changes > 7)) return -1;
    this.demandThis(o, seen as JS, Why.Shape);
    return this.imported(it);
  }

  /** From a table of the exports that stay as they are. Else 0. */
  private shownByName(o: i32, key: i32, kk: int): i32 {
    const seen = g.sample[o];
    if (!(seen instanceof E.Namespace) || seen.exports.size > MOST_SHOWN || this.likely(key, kk) !== Seen.Text) return 0;
    const [names, values] = [[] as JS[], [] as JS[]];
    for (const name of seen.exports.keys()) {
      const it = typeof name === "string" ? this.shownBy(o, name) : -1;
      if (it >= 0 && g.isConstant(it)) names.push(name as string), values.push(g.constantIn(it));
    }
    const at = names.length === 0 ? 0 : this.placeInModel(this.modelWith(names), key, false);
    const otherwise = (): i32 => this.far(K.GetElement, Rep.Value, 0, this.value(o), this.value(key));
    return at === 0 ? 0 : this.either(K.JGe, at, this.constant(0), () => this.inModel(this.modelWith(values), at), otherwise);
  }

  private getAbove(base: i32, self: i32, key: i32): i32 {
    const name = g.isConstant(base) && g.isConstant(key) && g.sample[base] instanceof E.JSObject ? g.sample[key] : undefined;
    const simple = typeof name === "string" && !this.isShielded ? this.getSimply(base, new Cache(E.keyOfString(name))) : 0;
    return simple || this.another(Op.GetSuper, base, self, key);
  }

  private setAbove(base: i32, self: i32, key: i32, value: i32, c: Cache): void {
    const setter = this.unit(5) >= 2 && g.isConstant(base) ? this.steadyAccessor(base, c.key, true) : undefined;
    if (setter instanceof Closure) return void this.callKnown(this.constant(setter), self, [value], Outcome.None, 0);
    const [above, to, given] = [this.escaped(base), this.escaped(self), this.escaped(value)];
    this.lay([key, this.constant(c), this.constant(this.unit(5))]);
    this.another(Op.SetSuper, above, to, given);
  }

  /** `{ __proto__: null` */
  private shapeOfLiteral(): E.Shape {
    const [code, at] = [this.frame.code, this.pc];
    const isBare = opAt(code, at + 4) === Op.LoadNull && opAt(code, at + 6) === Op.SetProtoOf && this.unit(7) === this.unit(1) && this.unit(8) === this.unit(5);
    return isBare ? E.rootShape(null) : realm.objectShape;
  }

  private isNegatedAgain(): boolean {
    const { code, course } = this.frame, [next, r] = [this.after, this.unit(1)];
    if (opAt(code, next) !== Op.Not || code.ops[next + 2] !== r || course.terrain.isLabel[next] !== 0) return false;
    return code.ops[next + 1] === r || !course.terrain.isLive(next + 3, r);
  }

  /** Where it goes on, if it does. */
  instruction(): u32 {
    const [f, op] = [this.frame, this.op];
    f.replaced.length = 0;
    if (this.hasNotRun(op)) return this.leave(Why.NotRun), 0;
    if (op >= Op.Add && op <= Op.Xor) return this.result(this.arithmetic((op - Op.Add) as Arith, this.unwrapped(this.get(2)), this.unwrapped(this.get(3)), 2, 3));
    if (op >= Op.AddI && op <= Op.OrI) {
      const which = op <= Op.MulI ? op - Op.AddI : op - Op.ShlI + Arith.Shl;
      return this.result(this.arithmetic(which as Arith, this.unwrapped(this.get(2)), this.constant(signed(this.unit(3))), 2, 0));
    }
    if (op >= Op.Lt && op <= Op.StrictNe) return this.compare(op - Op.Lt, this.get(2), this.get(3), 2, 3), this.resultOfTest();
    if (op >= Op.JTrue && op <= Op.JNeNull) return this.jumpIf(this.asksAbout(op, this.get(1)), 2);
    if (op >= Op.JLt && op <= Op.JNGe) return this.order(((op - Op.JLt) & 3) as Test, this.get(1), this.get(2), 1, 2), this.jumpIf(op <= Op.JGe, 3);
    if (op >= Op.JEq && op <= Op.JStrictNe) return this.compare(op - Op.JEq + 4, this.get(1), this.get(2), 1, 2), this.jumpIf(true, 3);
    if (op >= Op.JLtI && op <= Op.JNGeI) return this.order(((op - Op.JLtI) & 3) as Test, this.get(1), this.constant(signed(this.unit(2))), 1, 0), this.jumpIf(op <= Op.JGeI, 3);
    switch (op) {
      case Op.Mov: return this.passesBy(), this.result(this.get(2));
      case Op.LoadK: return this.result(this.constant(this.constantAt(2)));
      case Op.LoadKWide: return this.result(this.constant(f.code.constants[wide(f.code.ops, this.pc + 2)]));
      case Op.LoadI: return this.result(this.constant(signed(this.unit(2))));
      case Op.LoadUndefined: return this.result(this.putOffIn(this.unit(1)));
      case Op.LoadNull: return this.result(this.constant(null));
      case Op.LoadTrue: return this.result(this.constant(true));
      case Op.LoadFalse: return this.result(this.constant(false));
      case Op.LoadTDZ: return this.result(this.constant(TDZ));
      case Op.CheckTDZ:
        if (this.is(this.get(1), TDZ)) this.leave(Why.NotRun);
        else if (!g.isConstant(this.get(1)) && !this.isInitialized(this.get(1)) && (this.kinds(this.get(1)) & Seen.Other) !== 0) this.demand(K.IsNot, Why.NotRun, this.get(1), this.sew(TDZ));
        break;
      case Op.BindThis:
        if (!this.is(this.get(1), TDZ)) this.demand(K.IsThis, Why.NotRun, this.value(this.get(1)), this.sew(TDZ));
        break;
      case Op.This: {
        const kinds = this.kinds(f.self);
        if ((kinds & ~Seen.Object) === 0) return this.result(f.self);
        if ((kinds & ~Seen.Nullish) === 0) return this.result(this.constant(realm.global));
        if ((kinds & ~Seen.Number) === 0) return this.result(this.wrapper(f.self));
        if (f.notes.timesAt(this.pc) > 1 || (kinds & Seen.Object) === 0 || (this.likely(f.self, 0) & ~Seen.Object) !== 0) return this.result(this.typed(this.unary(op, f.self), Seen.Object));
        if (this.likely(f.self, 0) === Seen.Plain && !this.has(Why.Kind)) this.as(f.self, Type.Plain, K.AsPlain);
        else this.demand(K.IsObject, Why.Kind, f.self);
        this.narrow(f.self, Seen.Object);
        return this.result(f.self);
      }
      case Op.StrictThis: return this.result(f.self);
      case Op.Callee: return this.result(f.callee);
      case Op.NewTarget: return this.result(f.code.isResumable ? this.nothing : f.target);
      case Op.GetScoped0: return this.result(this.getVariable(0, this.unit(2)));
      case Op.GetScoped1: return this.result(this.getVariable(1, this.unit(2)));
      case Op.GetScoped: return this.result(this.getVariable(this.unit(2), this.unit(3)));
      case Op.SetScoped0: this.setVariable(0, this.unit(1), this.get(2)); break;
      case Op.SetScoped: this.setVariable(this.unit(1), this.unit(2), this.get(3)); break;
      case Op.PushScope: this.pushScope(this.constantAt(1) as E.ScopeInfo); break;
      case Op.PushWith: {
        const o = this.objectOf(this.get(2));
        this.pushScope(this.constantAt(1) as E.ScopeInfo);
        this.setVariable(0, 0, o);
        break;
      }
      case Op.Resolve:
        return this.result(this.holderInScope(this.constantAt(2) as Atom) || this.another(op, f.scope, this.constant(this.constantAt(2))));
      case Op.GetResolved: {
        const [o, name] = [this.get(2), this.constantAt(3) as Atom], known = this.hasForSure(o, name) ? this.getKnown(o, name) : 0;
        return this.result(known || this.another(op, o, this.constant(name), this.constant(this.unit(4) + (f.code.isStrict ? 2 : 0))));
      }
      case Op.SetResolved: {
        const [o, name] = [this.get(1), this.constantAt(2) as Atom];
        if (this.hasForSure(o, name)) this.setProperty(o, new Cache(name), this.get(3), this.unit(4), false);
        else this.effect(op, o, this.constant(name), this.get(3), this.unit(4));
        break;
      }
      case Op.ThisOfResolved:
        return this.result(fits(this.typeHere(this.get(2)), Type.Plain) ? this.get(2) : this.unary(op, this.escaped(this.get(2))));
      case Op.PopScope: f.scope = this.parentOf(f.scope); break;
      case Op.CopyScope:
        f.scope = this.seen(this.copyOfScope(f.scope), g.sample[f.scope]);
        break;
      case Op.SaveScope: return this.result(f.scope);
      case Op.RestoreScope: f.scope = this.get(1); break;
      case Op.GetGlobal: return this.result(this.getGlobal(this.cache(2), this.unit(3)));
      case Op.SetGlobal: this.setGlobal(this.cache(1), this.get(2), this.unit(3)); break;
      case Op.GetImport: return this.result(this.imported(f.code.imports[this.unit(2)]));
      case Op.DerefImport: return this.result(g.isConstant(this.get(1)) ? this.imported(g.sample[this.get(1)] as E.Import) : this.unary(op, this.get(1)));
      case Op.Inc: return this.result(this.step(1));
      case Op.Dec: return this.result(this.step(-1));
      case Op.Neg: return this.result(this.negated(this.get(2)));
      case Op.BitNot: return this.result(this.complement(this.get(2)));
      case Op.Not:
        this.truth(this.get(2), 2);
        if (this.isNegatedAgain()) this.passesBy(), this.at(this.after);
        else this.turn();
        return this.resultOfTest();
      case Op.ToNumber: case Op.ToNumeric: return this.result(this.numeric(op, this.get(2)));
      case Op.ToStr: case Op.ToText: return this.result(this.textOf(this.get(2), 2) || this.asText(this.unary(op, this.get(2))));
      case Op.TypeOf: return this.result(this.typeOf(this.get(2)));
      case Op.ToKey: return this.result((this.kinds(this.get(2)) & Seen.Object) === 0 ? this.get(2) : this.key(this.get(2)));
      case Op.ToObject: return this.result(this.objectOf(this.get(2)));
      case Op.Join: return this.result(this.joinAll(this.fewer(this.given(this.unit(2), this.unit(3)))));
      case Op.InstanceOf: return this.tellIfInstance();
      case Op.In: return this.result(this.isIn(this.get(2), this.get(3)));
      case Op.StrictEqI: case Op.StrictNeI: return this.compare(op - Op.StrictEqI + 6, this.get(2), this.constant(signed(this.unit(3))), 2, 0), this.resultOfTest();
      case Op.Jump: this.jump(wide(f.code.ops, this.pc + 1), true); break;
      case Op.JStrictEqI: case Op.JStrictNeI:
        if (this.goesByChain(true)) return 0;
        return this.strictly(this.get(1), this.constant(signed(this.unit(2))), 1, 0), this.jumpIf(op === Op.JStrictEqI, 3);
      case Op.JStrictEqK: case Op.JStrictNeK:
        if (this.goesByChain(false)) return 0;
        return this.strictly(this.get(1), this.constant(this.constantAt(2)), 1, 0), this.jumpIf(op === Op.JStrictEqK, 3);
      case Op.JTypeOf: case Op.JNotTypeOf: return this.typeTest(this.get(1), this.constantAt(2)), this.jumpIf(op === Op.JTypeOf, 3);
      case Op.JInstanceOf: case Op.JNotInstanceOf: return this.jumpIfInstance(op === Op.JInstanceOf);
      case Op.JAnd: case Op.JNotAnd: {
        const both = this.arithmetic(Arith.And, this.get(1), this.constant(wide(f.code.ops, this.pc + 2) | 0), 1, 0);
        if (g.op[both] === K.And) this.asks(K.JAnd, g.input[4 * both + 1], g.input[4 * both + 2]);
        else this.compare(7, both, this.constant(0), 0, 0);
        return this.jumpIf(op === Op.JAnd, 4);
      }
      case Op.Switch: this.choose(); break;
      case Op.GetProp: return this.getProperty();
      case Op.GetLength: {
        const sprung = this.seemsProxy(this.get(2)) ? this.getOfProxy(this.get(2), this.constant("length")) : -1;
        return this.result(sprung >= 0 ? sprung : this.getLength(this.get(2), this.cache(3)));
      }
      case Op.SetProp:
        this.detach(this.unit(1));
        if (this.seemsProxy(this.get(1)) && this.setOfProxy(this.get(1), this.constant(E.keyToValue(this.cache(2).key)), this.get(3), this.unit(4))) break;
        if (this.cache(2).key === "length" && this.setLength(this.get(1), this.get(3))) break;
        this.setProperty(this.get(1), this.cache(2), this.get(3), this.unit(4), false);
        break;
      case Op.InitProp: this.setProperty(this.get(1), this.cache(2), this.get(3), 0, true); break;
      case Op.GetElem: {
        const [o, key] = [this.get(2), this.get(3)], steady = this.getSteadyNamed(o, key);
        if (steady >= 0) return this.result(steady);
        return this.result(this.shownByName(o, key, 3) || this.element(this.getElement(o, key, 2, 3), K.GetElement, null, 3));
      }
      case Op.GetKeyed: return this.getKeyed();
      case Op.SetElem: this.detach(this.unit(1)), this.storeElement(K.SetElement, null, 2, 4); break;
      case Op.SetKeyed: this.storeElement(K.SetKeyed, this.cache(2), 4, 5); break;
      case Op.InitElem: if (!this.initNamed(this.get(1), this.get(2), this.get(3))) this.effect(op, this.get(1), this.get(2), this.get(3)); break;
      case Op.DefineMethod: if (!this.defineMethod(this.get(1), this.get(2), this.get(3), this.unit(4))) this.effect(op, this.get(1), this.get(2), this.get(3), this.unit(4)); break;
      case Op.SetName: if (!this.nameByKey(this.get(1), this.get(2), this.unit(3))) this.effect(op, this.get(1), this.get(2), this.nothing, this.unit(3)); break;
      case Op.ArraySpread: this.spread(this.get(1), this.get(2), this.unit(3)); break;
      case Op.SetProtoOf:
        if (!this.is(this.get(2), null) || this.shapesOf(this.get(1))?.every(it => it.proto === null) !== true) this.effect(op, this.get(1), this.get(2));
        break;
      case Op.SetHome: case Op.SetFields: this.effect(op, this.get(1), this.get(2)); break;
      case Op.DefineProp: this.effect(op, this.get(1), this.constant(this.cache(2)), this.get(3), this.unit(4)); break;
      case Op.InitKeyed: {
        if (g.isConstant(this.get(4)) && g.constantIn(this.get(4)) === this.cache(2).key && this.cache(2).key instanceof E.JSSymbol) {
          this.setProperty(this.get(1), this.cache(2), this.get(3), 0, true);
          break;
        }
        const [o, key, v] = [this.get(1), this.value(this.get(3)), this.value(this.get(4))];
        this.lay([this.constant(this.cache(2))]);
        this.another(op, o, key, v);
        break;
      }
      case Op.PrivateIn: {
        const [o, c, name] = [this.get(2), this.cache(3), this.get(4)];
        return this.result(this.hasPrivate(o, c, name, () => this.typed(this.another(op, o, this.constant(c), name), Seen.Bool)));
      }
      case Op.HasGlobal: return this.result(this.isHeld(this.cache(2)) ? this.constant(true) : this.typed(this.another(op, this.constant(this.cache(2))), Seen.Bool));
      case Op.ArrayHole: this.effect(op, this.get(1)); break;
      case Op.CopyProps:
        if (this.copyProperties(this.get(1), this.get(2), this.given(this.unit(3), this.unit(4)))) break;
        if (this.unit(4) === 0 && this.becomesClone(this.get(1), this.get(2))) break;
        this.lay(this.given(this.unit(3), this.unit(4)));
        this.another(op, this.get(1), this.get(2), this.constant(this.unit(4)));
        break;
      case Op.Delete:
        if (this.deleteKnown(this.get(2), this.get(3))) return this.result(this.constant(true));
        if (this.deleteElement(this.get(2), this.get(3))) return this.result(this.constant(true));
        return this.result(this.deleteNamed(this.get(2), this.get(3)) || this.typed(this.anyhow(this.unit(4) !== 0 ? Both.DeleteStrictly : Both.Delete, this.get(2), this.get(3)), Seen.Bool));
      case Op.SuperHome: case Op.SuperBase: return this.result(this.protoAbove(this.get(2), op === Op.SuperHome));
      case Op.GetSuperProp: return this.result(this.getSuper(this.get(2), this.cache(3), this.get(4)));
      case Op.GetSuper: return this.result(this.getAbove(this.get(2), this.get(3), this.get(4)));
      case Op.SetSuper: this.setAbove(this.get(1), this.get(2), this.get(3), this.get(4), this.cache(6)); break;
      case Op.ImportMeta:
        return this.result(f.code.source.meta !== undefined ? this.constant(f.code.source.meta) : this.unary(op, this.escaped(f.callee)));
      case Op.GetAsyncIter: return this.result(this.unary(op, this.escaped(this.get(2))));
      case Op.GetPrivate: return this.result(this.getPrivate(this.get(2), this.cache(3), this.get(4)));
      case Op.SetPrivate: case Op.AddPrivate: this.setPrivate(this.get(1), this.cache(2), this.get(3), this.get(4), op === Op.SetPrivate ? -1 : this.unit(5)); break;
      case Op.NewObject:
        return this.result(this.newObject(this.shapeOfLiteral(), this.unit(2), this.unit(3)));
      case Op.NewArray: return this.spreadAlone() || this.result(this.newArray(this.given(this.unit(2), this.unit(3)), this.unit(4)));
      case Op.CopyArray: {
        const literal = this.constantAt(2) as E.ArrayLiteral, isShort = literal.length <= 8 && this.unit(3) < E.Born.First;
        if (isShort) return this.result(this.newList(literal.elems.map<i32>(it => this.constant(it as JS))));
        return this.result(this.newCopy(literal, this.unit(3)));
      }
      case Op.ArrayPush:
        if (this.appendTo(this.get(1), [this.get(2)])) break;
        this.array(this.get(1));
        this.add(K.Append, Rep.None, this.get(1), this.escaped(this.get(2)));
        this.hasChangedIn(this.get(1), Heap.Lengths);
        this.hasChangedIn(this.get(1), this.elementsIn(this.get(1)));
        break;
      case Op.NewClosure: return this.result(this.closureOf(f.code.functions[wide(f.code.ops, this.pc + 2)]));
      case Op.NewRegExp: return this.result(this.newPattern(this.constantAt(2) as E.Pattern));
      case Op.Template: {
        const site = this.constantAt(2) as E.TemplateSite;
        return this.result(site.made !== undefined ? this.constant(site.made) : this.typed(this.unary(op, this.constant(site)), Seen.Object));
      }
      case Op.Call: return this.result(this.call(this.get(2), this.nothing, this.given(this.unit(3), this.unit(4)), this.unit(1)));
      case Op.CallMethod: return this.result(this.call(this.get(2), this.get(3), this.given(this.unit(4), this.unit(5)), this.unit(1)));
      case Op.CallTwin: {
        const twin = f.code.functions[wide(f.code.ops, this.pc + 6)];
        return this.result(this.callTwin(this.get(2), this.get(3), this.given(this.unit(4), this.unit(5)), twin, this.unit(1)));
      }
      case Op.Inner: {
        const last = E.givesBirth(this.unit(2)) ? this.constant(this.unit(5)) : this.get(5);
        return this.result(this.overEntries(this.unit(2) as E.Inner, this.get(3)) || this.inner(this.unit(2) as E.Inner, this.get(3), this.get(4), last));
      }
      case Op.CallSpread:
        if (this.isListToBe(this.get(4)) && this.itemsOf(this.get(4)) !== null) return this.result(this.call(this.get(2), this.get(3), this.itemsOf(this.get(4))!, this.unit(1), true));
        return this.result(this.pushList(this.get(2), this.get(3), this.get(4)) || this.another(op, this.get(2), this.get(3), this.get(4)));
      case Op.NewSpread:
        if (this.isListToBe(this.get(4)) && this.itemsOf(this.get(4)) !== null && this.unit(2) === this.unit(3)) return this.result(this.construct(this.get(2), this.itemsOf(this.get(4))!, 0, this.unit(1)));
        return this.result(this.typed(this.another(op, this.get(2), this.get(3), this.get(4)), Seen.Object));
      case Op.CallApply: return this.result(this.call(this.get(2), this.get(3), this.given(this.unit(4), 2), this.unit(1)));
      case Op.New: return this.result(this.construct(this.get(2), this.given(this.unit(3), this.unit(4)), this.unit(5), this.unit(1)));
      case Op.SuperCall: return this.result(this.superCall(this.get(2), this.get(3), this.get(6), this.given(this.unit(4), this.unit(5)), this.unit(1)));
      case Op.InitFields: this.initFields(this.get(1), this.get(2)); break;
      case Op.DerivedResult:
        if (this.get(2) === this.nothing || (this.kinds(this.get(2)) & Seen.Undefined) === 0) return this.result(this.get(this.get(2) === this.nothing ? 3 : 2));
        return this.result(this.another(op, this.get(2), this.get(3)));
      case Op.NewClass: {
        const made = f.values[this.unit(1) + 1];
        if (this.unit(3) !== 0xffff) this.effect(Op.SetName, made, this.get(3));
        this.put(this.unit(1) + 1, this.typed(this.another(op, made, this.get(2), this.constant(this.unit(4))), Seen.Object));
        return this.result(made);
      }
      case Op.Return: this.finish(this.get(1), true); break;
      case Op.ReturnUndefined: this.finish(this.nothing, true); break;
      case Op.Throw: this.throws(this.get(1)); break;
      case Op.ThrowError: this.leave(Why.Round); break;
      case Op.RequireCoercible:
        if ((this.kinds(this.get(1)) & Seen.Nullish) !== 0) this.demand(K.IsSomething, Why.NotRun, this.value(this.get(1)));
        break;
      case Op.RequireObject:
        if ((this.kinds(this.get(1)) & ~Seen.Object) !== 0) this.demand(K.IsObject, Why.NotRun, this.value(this.get(1)));
        break;
      case Op.ForIn: return this.result(this.namesIn(this.get(2)));
      case Op.GetIter: return this.result(this.iterate(this.asTable(this.get(2))));
      case Op.ForInNext: case Op.IterNext: return this.next(3);
      case Op.IterNextPair: return this.next(4);
      case Op.PatternIter: {
        const next = this.firstFew(this.get(2));
        if (next !== 0) return next;
        this.unpack(op);
        break;
      }
      case Op.LiteralIter: case Op.LiteralArray: case Op.IterStep: case Op.IterClose: case Op.IterCloseQuietly: this.unpack(op); break;
      case Op.IterRest: return this.result(this.restOf(this.get(2), this.unit(3)));
      case Op.IterExpose: return this.expose(this.get(1));
      case Op.IterDone: return this.result(this.add(K.IsDone, Rep.Bool, 0, this.escaped(this.get(2))));
      case Op.IterSetDone: this.setDone(this.unit(1), this.unit(2)); break;
      case Op.IterParts: {
        const it = this.get(2);
        this.put(this.unit(1) + 1, this.partOf(it, 1));
        return this.result(this.partOf(it, 0));
      }
      case Op.DisposeMethod: return this.result(this.disposeMethod(this.get(2)));
      case Op.GetMethod: return this.result(this.another(op, this.get(2), this.constant(this.constantAt(3))));
      case Op.Rest: case Op.RestArray: case Op.RestLength: case Op.RestAt: case Op.RestInto: case Op.JNotRest: case Op.JNotCount: case Op.Arguments:
      case Op.ArgumentCount: case Op.ArgumentAt: case Op.CallForward: case Op.ArgumentsObject: case Op.MappedArguments: case Op.SliceArguments:
      case Op.ForwardRest: case Op.NoteArguments:
        return this.withArguments(op);
      case Op.GetAdded: case Op.HolderOfAdded:
        if (!isClear(E.promises.broken, E.ADDED)) this.leave(Why.Unknown);
        else this.relies = true;
        if (this.block >= 0 && op === Op.HolderOfAdded) return this.result(this.nothing);
        if (this.block >= 0) this.jump(this.after);
        break;
      case Op.Tail:
        if (f.caller === null) this.beforeLast(this.unit(4));
        break;
      case Op.Loop:
        if (this.leg.ahead === null || this.leg.round !== null) if (this.looksUp()) this.try(K.Asked, Why.Asked, Rep.None);
        break;
      case Op.Changes:
        this.announce(this.unit(1), this.unit(2), this.get(3));
        break;
      case Op.Here:
        break;
      case Op.Pick:
        if (this.pick(this.cache(2))) return 0;
        break;
      case Op.Yield: case Op.Await: case Op.Wait: case Op.YieldResult: case Op.Fulfil: case Op.Fail:
      case Op.InitialYield: case Op.Async: case Op.Awaits: case Op.Delegates: case Op.StepInner:
        return this.stop(op);
      default:
        this.leave(Why.Unknown);
    }
    this.settle();
    return this.after;
  }

  private key(n: i32): i32 {
    if (this.has(Why.Kind) || (this.likely(n, 2) & Seen.Object) !== 0) return this.unary(Op.ToKey, n);
    this.demand(K.IsPrimitive, Why.Kind, n);
    this.narrow(n, ANYTHING & ~Seen.Object);
    return n;
  }
}
