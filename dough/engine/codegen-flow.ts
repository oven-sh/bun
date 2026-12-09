"use dough";
import { stackGuard } from "dough";
import { F, K, Node, T } from "../compiler/ast.ts";
import { defaultNameIn } from "../compiler/names.ts";
import { ANY, BindingKind, ClassGen, conventions, debugging, declaredName, Halt, IGNORED, isDebugged, Kind, Label, Op, Role } from "./index.ts";
import { isTypeOnly } from "../compiler/parser.ts";
import { erased, isAnonymous, StaticScope, watching } from "./index.ts";

export const enum C {
  Target,
  Scope,
  /** Something has to run on the way out, outside what its handler covers. */
  Detour,
}

export class Exit {
  readonly label = new Label();
  constructor(
    /** Null for `return`. */
    readonly to: Label | null,
    readonly depth: int,
  ) {}
}

export class Control {
  readonly names: string[] = [];
  out: Label | null = null;
  again: Label | null = null;
  /** `break` without a label does not see it. */
  isPlainLabel = false;
  readonly exits: Exit[] = [];
  constructor(readonly kind: C) {}
}

/** Of the `catch` that is around */
class Landing {
  readonly label = new Label();
  constructor(
    readonly thrown: i32,
    readonly depth: int,
  ) {}
}

const enum Reach {
  Passed,
  Stopped,
  Found,
}
function isPlainValue(n: Node | null): boolean {
  return n !== null && (n.kind <= K.Str || (n.kind >= K.Null && n.kind <= K.False));
}

function isLeftOut(s: Node): boolean {
  return isTypeOnly(s) || s.kind === K.Empty || (s.kind === K.Var && s.op === T.Const && s.list.every(d => d.a!.kind === K.Ident && isPlainValue(d.b)));
}

const TAKE_VALUES = [K.Expr, K.Throw, K.Return, K.If, K.Switch];
const IN_ORDER = [K.New, K.Call, K.Spread, K.Await, K.Yield, K.Unary, K.Dot, K.Index, K.Binary, K.Logical, K.Seq, K.Array, K.Template, K.Tagged, K.OptChain];

export abstract class FlowGen extends ClassGen {

  readonly control: Control[] = [];
  labels: string[] = [];
  result: i32 = ANY;
  /** What a script or an eval evaluates to. */
  completion: i32 = ANY;
  disposer: i32 = ANY;
  /** `disposer` is where the next method and value go. */
  private disposesOfFew = false;

  // ── leaving ──

  /** Leaves everything in `control` above `depth`. */
  private leave(to: Label | null, depth: int): void {
    for (let i = this.control.length - 1; i >= depth; i--) {
      const c = this.control[i];
      if (c.kind === C.Scope) this.op(Op.PopScope);
      if (c.kind !== C.Detour) continue;
      const exit = new Exit(to, depth);
      c.exits.push(exit);
      return this.jump(exit.label);
    }
    if (to !== null) this.jump(to);
    else this.finishWith(this.result);
  }

  private finishWith(r: i32): void {
    if (this.promise !== ANY) {
      const before = this.ops.length >>> 0;
      this.exactly(this.f.node.end);
      this.op(Op.Fulfil, this.promise, r);
      if (this.f.waits) this.code.more().lastCalls.push(before, (this.ops.length - 3) >>> 0);
      return;
    }
    if (!this.code.isDerived) return this.op(Op.Return, r);
    const value = this.temp();
    this.op(Op.DerivedResult, value, r, this.read(this.find("this"), ANY));
    this.op(Op.Return, value);
  }

  private landing: Landing | null = null;

  /** False if what it throws has to go the long way. */
  jumpToCatch(value: Node): boolean {
    const [to, kind] = [this.landing, erased(value).kind];
    if (to === null || debugging.by !== null || this.control.some((c, i) => i >= to.depth && c.kind === C.Detour)) return false;
    if (kind !== K.New && kind !== K.Object && kind !== K.Str && kind !== K.Num && kind !== K.Template) return false;
    this.move(to.thrown, this.expr(value, ANY));
    this.jump(to.label);
    return true;
  }

  /** In how many statements that do not let a call be the last */
  catching = 0;

  returnOutcome(n: Node): void {
    const code = this.code;
    const isLast = this.strict && debugging.by === null && !code.isResumable && !code.isClass && this.catching === 0 && !this.control.some(c => c.kind === C.Detour);
    if (isLast && conventions.makesTailCalls && !code.source.isNative) this.findLastCalls(n);
    this.noteReturned(n);
    this.eachOutcome(n, value => this.returnValue(value));
  }

  mayHalt(how: Halt, position: i32): void {
    if (position >= 0 && isDebugged(this.code.source)) this.halt(how, this.evalContext(), position);
  }

  returnValue(r: i32): void {
    if (!this.f.node.has(F.ExprBody) && this.f.role === Role.Function) this.mayHalt(Halt.Leaving, this.f.node.end - 1);
    if (!this.code.isDerived && !this.control.some(c => c.kind === C.Detour)) return this.finishWith(r);
    this.move(this.result, r);
    const scope = this.scope;
    this.scope = this.f.body;
    this.leave(null, 0);
    this.scope = scope;
  }

  private continueExit(exit: Exit): void {
    const scope = this.scope;
    if (exit.to === null) this.scope = this.f.body;
    this.leave(exit.to, exit.depth);
    this.scope = scope;
  }

  jumpOut(n: Node): void {
    for (let i = this.control.length - 1; i >= 0; i--) {
      const c = this.control[i];
      if (c.kind !== C.Target || (n.str === "" ? c.isPlainLabel : !c.names.includes(n.str))) continue;
      const to = n.kind === K.Break ? c.out : c.again;
      if (to !== null) return this.leave(to, i + 1);
    }
  }

  pushTarget(out: Label, again: Label | null): void {
    const c = new Control(C.Target);
    for (const name of this.labels) c.names.push(name);
    this.labels = [];
    c.out = out;
    c.again = again;
    this.control.push(c);
  }

  scoped(s: StaticScope, body: () => void): void {
    const around = this.scope;
    const mark = this.next;
    const pushed = this.enterScope(s);
    if (pushed) this.control.push(new Control(C.Scope));
    this.instantiate(s);
    body();
    if (pushed) {
      this.control.pop();
      this.op(Op.PopScope);
    }
    this.scope = around;
    this.next = mark;
  }

  instantiate(s: StaticScope): void {
    const outside = s === this.f.body && this.f.declaresOutside();
    for (const fn of s.functions) {
      const mark = this.next;
      const name = declaredName(fn);
      const info = this.f.unit.funcs[fn.id];
      if (fn.str === "") info.code.name = this.f.origin.isTranspiled() && !this.f.origin.source.isCompiled ? defaultNameIn(this.f.origin.source.base) : "default";
      const r = this.closure(info, outside ? ANY : this.registerOf(name));
      if (outside) this.op(Op.SetVar, this.string(name), r, 0);
      else this.initialize(name, r);
      this.next = mark;
    }
  }

  /** `finalizer` runs however `body` ends. It is given the registers that say how: 1 for an exception, then the exception. */
  protectedBy(body: () => void, finalizer: (how: i32) => void): void {
    const mark = this.next;
    const how = this.temps(3);
    const detour = new Control(C.Detour);
    const last = new Label();
    const after = new Label();
    this.op(Op.SaveScope, how + 2);
    this.control.push(detour);
    const start = this.here();
    body();
    const end = this.here();
    this.control.pop();
    this.op(Op.LoadI, how, 0);
    this.jump(last);
    for (let i = 0; i < detour.exits.length; i++) {
      this.place(detour.exits[i].label);
      this.op(Op.LoadI, how, i + 2);
      if (detour.exits[i].to === null) this.move(how + 1, this.result);
      this.jump(last);
    }
    this.protect(start, end, this.here(), how + 1);
    this.op(Op.RestoreScope, how + 2);
    this.op(Op.LoadI, how, 1);
    this.place(last);
    finalizer(how);
    this.jumpIf2(Op.JStrictEqI, how, 0, after);
    for (let i = 0; i < detour.exits.length; i++) {
      const next = new Label();
      this.jumpIf2(Op.JStrictNeI, how, i + 2, next);
      if (detour.exits[i].to === null) this.move(this.result, how + 1);
      this.continueExit(detour.exits[i]);
      this.place(next);
    }
    this.op(Op.Throw, how + 1);
    this.place(after);
    this.next = mark;
  }

  caught(body: () => void, handler: (thrown: i32) => void, ignores: boolean = false): void {
    const mark = this.next;
    const thrown = this.temps(2);
    const after = new Label();
    this.op(Op.SaveScope, thrown + 1);
    const start = this.here();
    const [outer, landing] = [this.landing, new Landing(thrown, this.control.length)];
    this.catching++;
    this.landing = landing;
    body();
    this.landing = outer;
    this.catching--;
    const end = this.here();
    this.jump(after);
    this.place(landing.label);
    this.protect(start, end, this.here(), ignores ? thrown + IGNORED : thrown);
    this.op(Op.RestoreScope, thrown + 1);
    handler(thrown);
    this.place(after);
    this.next = mark;
  }

  closeIterator(it: i32, isAsync: boolean): void {
    if (!isAsync) return this.op(Op.IterClose, it);
    const parts = this.temps(2);
    const done = new Label();
    this.op(Op.IterParts, parts, it);
    this.op(Op.GetMethod, parts + 1, parts, this.string("return"));
    this.jumpIf(Op.JUndefined, parts + 1, done);
    this.op(Op.CallMethod, parts, parts + 1, parts, this.next, 0);
    this.op(Op.RequireObject, this.await(parts, ANY));
    this.place(done);
    this.next = parts;
  }

  /** The iterator is closed unless `body` comes to its end. */
  whileIterating(it: i32, isAsync: boolean, body: () => void, beforeClosing: () => void): void {
    const mark = this.next;
    const thrown = this.temps(2);
    const detour = new Control(C.Detour);
    const after = new Label();
    this.op(Op.SaveScope, thrown + 1);
    this.control.push(detour);
    const start = this.here();
    body();
    const end = this.here();
    this.control.pop();
    this.jump(after);
    for (const exit of detour.exits) {
      this.place(exit.label);
      beforeClosing();
      this.closeIterator(it, isAsync);
      this.continueExit(exit);
    }
    this.protect(start, end, this.here(), thrown);
    this.op(Op.RestoreScope, thrown + 1);
    beforeClosing();
    if (!isAsync) {
      this.op(Op.IterCloseQuietly, it);
    } else {
      const skip = new Label();
      this.op(Op.IterDone, thrown + 1, it);
      this.jumpIf(Op.JTrue, thrown + 1, skip);
      this.caught(
        () => this.closeIterator(it, true),
        () => {},
      );
      this.place(skip);
    }
    this.op(Op.Throw, thrown);
    this.place(after);
    this.next = mark;
  }

  addDisposable(value: i32, isAsync: boolean): void {
    if (!this.disposesOfFew) return this.op(Op.AddDisposable, this.disposer, value, isAsync ? 1 : 0);
    this.move(this.disposer + 1, value);
    this.op(Op.DisposeMethod, this.disposer, value);
    this.disposer += 2;
  }

  private suppress(how: i32, thrown: i32): void {
    const first = new Label();
    this.jumpIf2(Op.JStrictNeI, how, 1, first);
    this.op(Op.Suppress, thrown, how + 1);
    this.place(first);
    this.move(how + 1, thrown);
    this.op(Op.LoadI, how, 1);
  }

  private disposingOfFew(count: int, body: () => void): void {
    const first = (this.disposer = this.temps(2 * count));
    for (let i = 0; i < 2 * count; i++) this.op(Op.LoadUndefined, first + i);
    this.protectedBy(body, how => {
      for (let at = first + 2 * count - 2; at >= first; at -= 2) {
        const skip = new Label();
        this.atTheEnd();
        this.jumpIf(Op.JUndefined, at, skip);
        this.caught(
          () => this.op(Op.CallMethod, at, at, at + 1, this.next, 0),
          thrown => this.suppress(how, thrown),
        );
        this.place(skip);
      }
    });
  }

  /** `usings`: the declarations in it. */
  disposing(usings: Node[], body: () => void): void {
    if (usings.length === 0) return body();
    const [outer, was, mark] = [this.disposer, this.disposesOfFew, this.next];
    const count = usings.reduce<int>((sum, n) => sum + n.list.length, 0);
    this.disposesOfFew = count <= 4 && !usings.some(n => n.has(F.Async));
    if (this.disposesOfFew) this.disposingOfFew(count, body);
    else this.disposingOfAny(body);
    this.disposer = outer;
    this.disposesOfFew = was;
    this.next = mark;
  }

  private disposingOfAny(body: () => void): void {
    const disposer = this.load(Op.NewDisposer, ANY);
    this.disposer = disposer;
    this.protectedBy(body, how => {
      const done = new Label();
      const call = this.temps(3);
      const again = this.here();
      this.atTheEnd();
      this.jumpIf2(Op.NextDisposable, call, disposer, done);
      this.caught(
        () => {
          const skip = new Label();
          const sync = new Label();
          this.jumpIf(Op.JUndefined, call, skip);
          this.op(Op.CallMethod, call, call, call + 1, this.next, 0);
          this.place(skip);
          this.jumpIf(Op.JFalse, call + 2, sync);
          if (this.code.kind >= Kind.Async) this.await(call, ANY);
          this.place(sync);
        },
        thrown => this.suppress(how, thrown),
      );
      this.jump(again);
      this.place(done);
    });
  }

  // ── patterns ──

  /** Of the pattern that is being written */
  private isOfVar = false;
  /** Bun has no place for a bracket: the one that follows the keyword is said to be there. */
  private keyword: i32 = -8;

  element(e: Node, fetch: (dst: i32) => i32, declares: boolean, loop: i32 = ANY, isBesideRest: boolean = false): void {
    const target = e.kind === K.AssignPat ? e.a! : e;
    const compute = (dst: i32): i32 => {
      if (e.kind !== K.AssignPat) return fetch(dst);
      const r = this.temp();
      const there = new Label();
      this.move(r, fetch(r));
      this.jumpIf(Op.JNotUndefined, r, there);
      this.move(r, this.named(e.b!, this.nameGivenBy(target), r));
      this.place(there);
      return r;
    };
    if (target.kind === K.ArrayPat || target.kind === K.ObjectPat) this.pattern(target, compute(ANY), declares);
    else if (declares) this.initializeName(target, compute);
    else this.assignTo(target, compute, this.isOfVar, loop, isBesideRest);
  }

  /** Giving it its value runs no code and cannot fail. */
  private isQuiet(e: Node, declares: boolean): boolean {
    const target = e.kind === K.Rest ? e.a! : e;
    if (target.kind !== K.Ident || declares) return target.kind === K.Ident || target.kind === K.Omitted;
    const found = this.find(target.str);
    const v = found.v;
    return v !== null && !found.dynamic && v.kind <= BindingKind.Let && !this.mayBeUnset(v, target.pos);
  }

  private placeOfList(p: Node): i32 {
    return !this.isExact && p.pos > this.keyword && p.pos - this.keyword < 8 ? this.keyword : p.pos;
  }

  /** For a literal, the values are in the registers from `given` up to `it`. */
  private arrayPattern(p: Node, it: i32, given: i32, declares: boolean, at: i32): void {
    const beforeClosing = (): void => {
      this.exactly(p.pos, p.pos, p.end);
      if (given !== ANY) this.op(Op.LiteralArray, it, given, it - given);
    };
    const all = (): void => {
      for (let i = 0; i < p.list.length; i++) {
        const e = p.list[i];
        const inner = this.next;
        const fetch = (dst: i32): i32 => {
          const r = given === ANY ? this.target(dst) : given + i;
          this.again(at, p.pos, p.end);
          this.op(e.kind === K.Rest ? Op.IterRest : Op.IterStep, r, it, i & 0xffff);
          this.survey(r, e.pos);
          return this.move(dst, r);
        };
        if (e.kind === K.Omitted) fetch(ANY);
        else this.element(e.kind === K.Rest ? e.a! : e, fetch, declares);
        this.next = inner;
      }
    };
    if (p.list.every(e => this.isQuiet(e, declares))) {
      all();
    } else {
      this.whileIterating(it, false, all, beforeClosing);
      beforeClosing();
    }
    this.again(at, p.pos, p.end);
    this.op(Op.IterClose, it);
  }

  /** `[a, b] = [b, a]`, where nothing else gets to see the array. False if it does not have that form. */
  patternOfLiteral(p: Node, literal: Node, declares: boolean): boolean {
    if (p.kind !== K.ArrayPat || literal.kind !== K.Array || p.list.length > literal.list.length || literal.list.length > 16) return false;
    if (p.list.some(e => e.kind === K.Rest) || literal.list.some(e => e.kind === K.Spread || e.kind === K.Omitted)) return false;
    const mark = this.next;
    for (const e of literal.list) this.intoTemp(e);
    const it = this.temps(2);
    this.exactly(p.pos, p.pos, p.end);
    this.op(Op.LiteralIter, it, mark, literal.list.length);
    this.arrayPattern(p, it, mark, declares, this.placeOfList(p));
    this.next = mark;
    return true;
  }

  pattern(p: Node, value: i32, declares: boolean): void {
    stackGuard();
    const mark = this.next;
    if (p.kind === K.ArrayPat) {
      const it = this.temps(2), at = this.placeOfList(p);
      this.quote(at, p.pos, p.end);
      this.op(p.list.length < 65536 ? Op.PatternIter : Op.GetIter, it, value);
      this.arrayPattern(p, it, ANY, declares, at);
      this.next = mark;
      return;
    }
    const hasRest = p.list.some(e => e.kind === K.Rest);
    const readsAtOnce = !hasRest && p.list.length > 0 && !p.list[0].has(F.Computed) && (declares || (this.isQuiet(p.list[0].b!, false) && !this.isElsewhere(p.list[0].b!)));
    this.quoteFromLast(p.pos, p.end);
    if (!readsAtOnce) this.quoting(p.pos, p.end, () => this.op(Op.RequireCoercible, value));
    const keys = hasRest ? this.temps(p.list.length - 1) : ANY;
    for (let i = 0; i < p.list.length; i++) {
      const e = p.list[i];
      const inner = this.next;
      const key = e.kind !== K.Rest && (hasRest || e.has(F.Computed)) ? this.move(hasRest ? keys + i : ANY, this.keyInRegister(e)) : ANY;
      const fetch = (dst: i32): i32 => {
        const r = e.kind === K.Rest ? this.temp() : this.target(dst);
        if (e.kind === K.Rest) {
          this.op(Op.NewObject, r, 4, 0);
          this.exactly(p.pos, p.pos, p.end);
          this.op(Op.CopyProps, r, value, keys, i);
        } else if (key !== ANY && (e.has(F.Computed) || e.a!.kind !== K.Ident)) {
          this.op(Op.GetElem, r, value, key);
        } else if (readsAtOnce && i === 0) {
          this.quoting(p.pos, p.end, () => this.getProp(r, value, this.keyOf(e)));
        } else {
          this.getProp(r, value, this.keyOf(e));
        }
        return r;
      };
      this.element(e.kind === K.Rest ? e.a! : e.b!, fetch, declares, ANY, hasRest);
      this.next = inner;
    }
    this.next = mark;
  }

  initializeName(target: Node, compute: (dst: i32) => i32, isPlaced: boolean = true): void {
    const v = this.find(target.str).v;
    const value = compute(v === null || v.inHeap() || v.needsHole ? ANY : v.index);
    if (isPlaced && this.isElsewhere(target)) this.atName(target);
    this.initialize(target.str, value);
  }

  bindDeclared(kind: T, target: Node, value: i32): void {
    this.declaring(kind, () => this.element(target, () => value, kind !== T.Var));
  }

  private declaring(kind: T, write: () => void): void {
    const was = this.isOfVar;
    this.isOfVar = kind === T.Var;
    write();
    this.isOfVar = was;
  }

  private isLiteral(n: Node): boolean {
    if (n.kind === K.Ident) return this.find(n.str).v?.isLiteral === true;
    if (n.kind === K.Unary) return this.isLiteral(n.a!);
    return n.kind === K.Num || (n.kind === K.Binary && this.isLiteral(n.a!) && this.isLiteral(n.b!));
  }

  private noteLiteral(target: Node, init: Node | null): void {
    const last = init?.kind === K.Logical ? init.b : init;
    const named = last?.kind === K.Dot && this.mayBeSymbol(last) ? this.find(target.str).v : null;
    if (named !== null) named.getsSymbol = true;
    const v = watching.isOn && init !== null ? this.find(target.str).v : null;
    if (v !== null) v.isLiteral = this.isLiteral(init!);
    if (v !== null && init!.kind === K.Num) v.literal = init!.num;
  }

  /** Bun's transpiler writes a value in the place of its variable if only what is done next names that. What a function is called there */
  private readonly moved = new Map<Node, string>();
  private nameThere = "";

  lookAhead(list: Node[], i: int): void {
    const { origin, role, body } = this.f;
    if (!origin.isTranspiled() || origin.source.isInternal || (this.scope === body && (role !== Role.Function || this.isFile()))) return;
    list[i].list.forEach((d, k) => {
      const value = d.b === null ? null : this.comesTo(d.b);
      if (value !== null && isAnonymous(value) && this.isMoved(list, i, k, value.kind === K.Func || this.isIdleClass(value))) this.moved.set(d, this.nameThere);
    });
  }

  private isIdleClass(c: Node): boolean {
    const isIdle = (m: Node): boolean => !m.has(F.Computed) && m.kind !== K.StaticBlock && (!m.has(F.Static) || m.b === null || this.isIdle(m.b));
    return c.c === null && (c.a === null || this.isIdle(c.a)) && c.list.every(isIdle);
  }

  /** `passes`: it may be evaluated later than what has no effect. */
  private isMoved(list: Node[], i: int, k: int, passes: boolean): boolean {
    stackGuard();
    const s = list[i], target = s.list[k].a!, v = target.kind === K.Ident && s.op !== T.Var && s.op !== T.Using ? this.find(target.str).v : null;
    if (v === null || v.mentions !== 1 || v.captured || v.scope.allCaptured) return false;
    const isName = (n: Node | null): boolean => n !== null && erased(n).kind === K.Ident && erased(n).str === target.str;
    if (k + 1 < s.list.length) return isName(s.list[k + 1].b) && this.isMoved(list, i, k + 1, passes);
    let at = i + 1;
    while (at < list.length && isLeftOut(list[at])) at++;
    const next = list.at(at);
    if (next === undefined) return false;
    if (next.kind !== K.Var) return TAKE_VALUES.includes(next.kind) && this.reaches(next.a, target.str, passes, "") === Reach.Found;
    const first = next.list[0];
    if (first.a!.kind !== K.Ident || this.reaches(first.b, target.str, passes, first.a!.str) !== Reach.Found) return false;
    if (isName(first.b) && !this.isMoved(list, at, 0, passes)) this.nameThere = first.a!.str;
    return true;
  }

  private reaches(node: Node | null, name: string, passes: boolean, gives: string): Reach {
    if (node === null) return Reach.Passed;
    stackGuard();
    const n = erased(node);
    if (n.kind === K.Ident && n.str === name) return (this.nameThere = gives), Reach.Found;
    let result = Reach.Passed;
    const into = (part: Node | null, as: string = ""): void => void (result ||= this.reaches(part, name, passes, as));
    if (n.kind === K.Assign) {
      if (!this.isIdle(n.a!) || (n.op !== T.Assign && !passes)) return Reach.Stopped;
      into(n.b, n.op === T.Assign || n.op >= T.AndAndEq ? this.nameGivenBy(n.a!) : "");
    } else if (n.kind === K.Object) {
      for (const p of n.list) {
        if (p.has(F.Computed)) return result || this.reaches(p.a, name, passes, "") || Reach.Stopped;
        if (p.kind === K.Spread) into(p.a);
        else into(p.b, this.keyOf(p));
      }
    } else if (n.kind === K.Cond) {
      into(n.a);
      const [yes, no] = result === Reach.Passed && passes ? [this.reaches(n.b, name, true, ""), this.reaches(n.c, name, true, "")] : [result, result];
      result = yes === Reach.Found || no === Reach.Found ? Reach.Found : yes || no;
    } else if (IN_ORDER.includes(n.kind) && n.op !== T.Delete) {
      into(n.a);
      if (passes || !n.has(F.Optional) || n.kind === K.Tagged) into(n.b);
      if (passes || (n.kind !== K.New && !n.has(F.Optional))) for (const e of n.list) into(e);
    }
    const isFixed = isPlainValue(n) || n.kind === K.Quasi || n.kind === K.Omitted;
    return result || (isFixed || (passes && this.isIdle(n)) ? Reach.Passed : Reach.Stopped);
  }

  /** What CommonJS puts around it */
  private isFile(): boolean {
    return this.f.runsOnce && this.f.outer?.func?.role === Role.Script;
  }

  /** Below the top of the file, and by the same function */
  private isUsedOnce(target: Node): boolean {
    const f = this.f, v = f.origin.isTranspiled() ? this.find(target.str).v : null;
    if (v === null || !v.used || v.isUsedAgain || v.captured) return false;
    return v.scope !== f.body || !this.isFile();
  }

  declarations(n: Node): void {
    for (const d of n.list) {
      const mark = this.next;
      const target = d.a!;
      const init = d.b;
      if (target.kind !== K.Ident) {
        this.keyword = n.pos;
        this.declaring(n.op, () => {
          if (!this.patternOfLiteral(target, init!, n.op !== T.Var)) this.bindDeclared(n.op, target, this.forPattern(init!));
        });
      } else if (n.op === T.Using) {
        const value = this.named(init!, target.str, ANY);
        this.mark(target.pos);
        this.addDisposable(value, n.has(F.Async));
        this.initialize(target.str, value);
      } else if (n.op !== T.Var) {
        this.noteLiteral(target, init);
        const value = init === null ? null : this.comesTo(init);
        if (value?.kind === K.Func && value.str === "") this.f.unit.funcs[value.id].code.mayBeMoved = this.isUsedOnce(target);
        if (this.strict && init !== null && this.isElsewhere(target)) this.atName(target);
        this.initializeName(target, dst => (init === null ? this.load(Op.LoadUndefined, dst) : this.valueFor(target.str, init, this.moved.get(d) ?? target.str, dst)), init !== null);
      } else if (init !== null) {
        this.noteLiteral(target, init);
        const assignment = new Node(K.Assign, d.pos);
        assignment.op = T.Assign;
        assignment.a = target;
        assignment.b = init;
        this.assignment(assignment, ANY, true);
      }
      this.next = mark;
    }
  }
}
