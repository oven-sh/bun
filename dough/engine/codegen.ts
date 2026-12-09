"use dough";
import { abandoned, atom, ch, stackGuard } from "dough";
import { firstPlaceIn } from "./first-place.ts";
import { F, K, Node, SyntaxErr, T } from "../compiler/ast.ts";
import { eachName } from "../compiler/parser.ts";
import { Syntax, Text } from "../compiler/text.ts";
import { adoptNative, analyzeBody, ANY, BindingKind, C, Code, Control, FlowGen, foldImports, FuncInfo, isWhole } from "./index.ts";
import { INNER, keyOfString, Kind, Label, marksLoops, mayPlait, Mode, Op, parametersOf, Pending, Role, ScopeKind, StaticScope, Kept } from "./index.ts";
import { conventions, endBeforeOperator, erased, expectEnd, Skipped, spotOfLoop, startAfterOperator } from "./index.ts";
import { debugging, FEWEST_CASES, Halt, haltBefore, MOST_CASES, noteBreak, noteProgram, syntaxError, unwrapExport, Variable } from "./index.ts";

function usings(list: Node[]): Node[] {
  return list.filter(s => s.kind === K.Var && s.op === T.Using);
}

const IN_KEYS = [K.Num, K.Str, K.Template, K.Quasi, K.This, K.Null, K.True, K.False, K.Array, K.Unary, K.Binary, K.Logical];
IN_KEYS.push(K.Cond, K.Call, K.New, K.Dot, K.Index, K.OptChain);

/** `y` is what `x` is, with `q` for `p`. */
function mirrors(x: Node | null, y: Node | null, p: string, q: string): boolean {
  if (x === null || y === null) return x === y;
  if (x.kind !== y.kind || x.op !== y.op || (x.kind === K.Num && x.num !== y.num) || x.list.length !== y.list.length) return false;
  if (x.kind === K.Ident) return x.str === p ? y.str === q : x.str === y.str && x.str !== q && x.str !== "arguments" && x.str !== "eval";
  if (!IN_KEYS.includes(x.kind) || x.op === T.Delete || x.str !== y.str || ((x.flags ^ y.flags) & (F.Optional | F.Private)) !== 0) return false;
  stackGuard();
  if (!mirrors(x.a, y.a, p, q) || !mirrors(x.b, y.b, p, q) || !mirrors(x.c, y.c, p, q)) return false;
  return x.list.every((e, i) => mirrors(e, y.list[i], p, q));
}

function takesLong(n: Node | null): boolean {
  if (n === null) return false;
  stackGuard();
  if (n.kind === K.Call || n.kind === K.New || ((n.kind === K.Dot || n.kind === K.Index) && n.a!.kind !== K.Ident)) return true;
  return takesLong(n.a) || takesLong(n.b) || takesLong(n.c);
}

class Generator extends FlowGen {
  // ── loops ──

  private inLoop(write: () => void): void {
    this.loops++;
    write();
    this.loops--;
  }

  private plainLoop(n: Node): void {
    const out = new Label();
    const again = new Label();
    const test = new Label();
    const condition = n.kind === K.For ? n.b : n.a;
    const copies = n.kind === K.For && n.a?.op === T.Let && n.a.kind === K.Var && this.scope.info !== null;
    if (copies) this.copyScope();
    const startsWithTest = n.kind !== K.DoWhile && condition !== null;
    const body = new Label();
    if (startsWithTest) this.jump(test);
    if (startsWithTest) this.place(body);
    else this.placeLoop(body);
    const round = (): void => {
      this.pushTarget(out, again);
      this.statement(n.d!);
      this.control.pop();
      this.place(again);
      if (copies) this.copyScope();
      if (n.kind === K.For && n.c !== null) this.effect(n.c);
      if (startsWithTest) this.placeLoop(test);
    };
    const decide = (): void => {
      this.mayHalt(Halt.Statement, condition?.pos ?? -1);
      if (condition === null) this.jump(body);
      else this.cond(condition, body, true);
    };
    if (startsWithTest) this.testedFirst(round, decide);
    else round(), decide();
    this.place(out);
  }

  private forStatement(n: Node): void {
    const labels = this.labels;
    this.labels = [];
    const init = n.a;
    const rest = (): void => {
      if (init !== null && init.kind === K.Var) this.declarations(init);
      else if (init !== null) this.effect(init);
      this.labels = labels.slice();
      this.plainLoop(n);
    };
    this.scoped(this.f.unit.scopes[n.id], () => this.disposing(usings(init === null ? [] : [init]), rest));
  }

  /** The names in `for (const [a, b] of c)`, or none. */
  private pairOf(n: Node): Node[] {
    const left = n.a!;
    const isLexical = left.kind === K.Var && (left.op === T.Let || left.op === T.Const);
    const p = n.kind === K.ForOf && !n.has(F.Async) && isLexical ? left.list[0].a! : left;
    const fits = p !== left && p.kind === K.ArrayPat && p.list.length <= 2 && p.list.every(e => e.kind === K.Ident || e.kind === K.Omitted);
    return fits ? p.list.slice() : [];
  }

  private round(n: Node, value: i32): void {
    const left = n.a!;
    const pair = this.pairOf(n);
    this.scoped(this.f.unit.scopes[n.id], () => {
      if (left.kind === K.Var && left.op === T.Using) {
        return this.disposing([left], () => {
          this.exactly(left.list[0].pos);
          this.addDisposable(value, left.has(F.Async));
          this.initialize(left.list[0].a!.str, value);
          this.statement(n.d!);
        });
      }
      for (let i = 0; i < pair.length; i++) if (pair[i].kind === K.Ident) this.initialize(pair[i].str, value + i);
      if (left.kind !== K.Var) this.element(left, () => value, false, this.isExact ? spotOfLoop(n, this.f.origin.text.bytes) : 0);
      else if (pair.length === 0) this.bindDeclared(left.op, left.list[0].a!, value);
      this.statement(n.d!);
    });
  }

  private forEach(n: Node): void {
    const labels = this.labels;
    this.labels = [];
    const mark = this.next;
    const left = n.a!;
    if (left.kind === K.Var && left.list[0].b !== null) this.declarations(left);
    const it = this.temp();
    const scope = this.f.unit.scopes[n.id];
    this.scoped(scope, () => this.into(n.b!, it));
    for (const v of scope.vars.values()) if (!v.inHeap()) v.index = -1;
    const out = new Label();
    const again = new Label();
    const simple =
      left.kind === K.Var && left.op !== T.Var && left.list[0].a!.kind === K.Ident ? scope.vars.get(left.list[0].a!.str)! : null;
    const pair = this.pairOf(n);
    const value = this.temps(pair.length > 0 ? 2 : 1);
    if (simple !== null && !simple.inHeap() && !simple.needsHole) simple.index = value;
    for (let i = 0; i < pair.length; i++) {
      const v = scope.vars.get(pair[i].str);
      if (v !== undefined && !v.inHeap() && !v.needsHole) v.index = value + i;
    }
    const start = left.kind === K.Var && left.list[0].a!.kind === K.Ident ? left.list[0].pos : left.pos;
    const spot = this.isExact ? spotOfLoop(n, this.f.origin.text.bytes) : left.kind === K.Var ? left.list[0].pos : start;
    const atHead = (): void => this.quote(spot, start, erased(n.b!).end);
    if (!this.isExact || n.kind === K.ForOf) atHead();
    this.op(n.kind === K.ForIn ? Op.ForIn : n.has(F.Async) ? Op.GetAsyncIter : Op.GetIter, it, it);
    this.labels = labels.slice();
    if (n.kind === K.ForIn) {
      this.placeLoop(again);
      this.jumpIf2(Op.ForInNext, value, it, out);
      this.pushTarget(out, again);
      if (conventions.goesByBun) this.catching++;
      this.round(n, value);
      if (conventions.goesByBun) this.catching--;
      this.control.pop();
      this.jump(again);
    } else {
      this.pushTarget(out, null);
      const rounds = (): void => {
        const done = new Label();
        this.labels = labels.slice();
        this.placeLoop(again);
        if (n.has(F.Async)) this.stepByHand(value, it, done, true);
        else if (pair.length === 0) this.step(value, it, done);
        else this.stepInPairs(left.list[0].a!, value, it, pair.length);
        if (pair.length > 0) this.to(done);
        this.pushTarget(out, again);
        this.control[this.control.length - 1].out = null;
        this.round(n, value);
        this.control.pop();
        this.jump(again);
        this.place(done);
      };
      this.whileIterating(it, n.has(F.Async), rounds, atHead);
      this.control.pop();
    }
    this.place(out);
    this.next = mark;
  }

  private stepInPairs(pattern: Node, value: i32, it: i32, count: int): void {
    this.sayWhere();
    this.exactly(pattern.pos, pattern.pos, pattern.end);
    this.op(Op.IterNextPair, value, it, count);
  }

  private step(value: i32, it: i32, done: Label): void {
    const got = new Label();
    this.jumpIf2(Op.IterNext, value, it, done);
    this.to(got);
    if (marksLoops() || mayPlait()) this.stepByHand(value, it, done, false);
    this.place(got);
  }

  private stepByHand(value: i32, it: i32, done: Label, isAsync: boolean): void {
    const parts = this.temps(2);
    this.op(Op.IterSetDone, it, 1);
    this.op(Op.IterParts, parts, it);
    if (isAsync) this.awaits(parts + 1);
    this.op(Op.CallMethod, parts, parts + 1, parts, this.next, 0);
    if (isAsync) this.await(parts, parts);
    this.op(Op.RequireObject, parts);
    this.getProp(parts + 1, parts, "done");
    this.jumpIf(Op.JTrue, parts + 1, done);
    this.getProp(value, parts, "value");
    this.op(Op.IterSetDone, it, 0);
    this.next = parts;
  }

  /** `yield*` */
  delegate(n: Node, dst: i32): i32 {
    const isAsync = this.code.kind === Kind.AsyncGenerator;
    const r = this.target(dst);
    const end = new Label();
    const hasRun = this.load(Op.LoadFalse, this.temp());
    this.delegated = isAsync || this.code.source.isWatched ? null : n.a;
    this.hasRun = hasRun;
    const it = this.intoTemp(n.a!);
    const ran = new Label();
    if (!isAsync) this.jumpIf(Op.JTrue, hasRun, ran);
    const spot = this.isExact ? startAfterOperator(n.a!, this.f.origin.text.bytes) : n.a!.pos;
    this.quote(spot, n.pos, n.end);
    this.op(isAsync ? Op.GetAsyncIter : Op.GetIter, it, it);
    const parts = this.temps(2);
    this.op(Op.IterExpose, it);
    this.op(Op.IterParts, parts, it);
    const step = this.temps(2);
    const sent = this.temps(2);
    const argument = this.temp();
    const done = new Label();
    const thrown = new Label();
    const returned = new Label();
    const look = new Label();
    const pass = new Label();
    const call = (method: i32): void => {
      this.move(argument, sent);
      if (isAsync) this.awaits(method);
      this.op(Op.CallMethod, step, method, parts, argument, 1);
      if (isAsync) this.await(step, step);
      this.op(Op.RequireObject, step);
      this.getProp(step + 1, step, "done");
    };
    this.op(Op.LoadUndefined, sent);
    const quick = this.here();
    const finished = new Label();
    const yields = new Label();
    const resumed = new Label();
    if (!isAsync) this.op(Op.StepInner, step, it, sent);
    if (!isAsync) this.to(finished);
    if (!isAsync) this.to(yields);
    const next = new Label();
    if (isAsync) this.placeLoop(next);
    else this.place(next);
    call(parts + 1);
    this.place(look);
    this.jumpIf(Op.JTrue, step + 1, done);
    this.place(pass);
    const unwraps = isAsync || conventions.goesByBun;
    if (unwraps) this.quoting(0, 0, () => this.getProp(step, step, "value"));
    this.op(unwraps ? Op.Yield : Op.YieldResult, sent, step);
    this.place(resumed);
    this.jumpIf2(Op.JStrictEqI, sent + 1, Mode.Next, next);
    this.jumpIf2(Op.JStrictEqI, sent + 1, Mode.Throw, thrown);
    if (isAsync) {
      this.op(Op.Await, sent, sent);
      this.jumpIf2(Op.JStrictEqI, sent + 1, Mode.Throw, thrown);
    }
    this.op(Op.GetMethod, step, parts, this.string("return"));
    this.jumpIf(Op.JUndefined, step, returned);
    call(step);
    this.jumpIf(Op.JFalse, step + 1, pass);
    this.getProp(sent, step, "value");
    this.returnValue(sent);
    this.place(returned);
    this.returnValue(isAsync ? this.await(sent, ANY) : sent);
    this.place(thrown);
    const cannot = new Label();
    this.op(Op.GetMethod, step, parts, this.string("throw"));
    this.jumpIf(Op.JUndefined, step, cannot);
    call(step);
    this.jump(look);
    this.place(cannot);
    this.closeIterator(it, isAsync);
    this.throwError(0, "The iterator, to which yield* delegated iteration, does not have a 'throw' method.");
    if (!isAsync) {
      const passed = new Label();
      this.place(yields);
      this.jumpIf(Op.JTrue, step + 1, passed);
      this.op(Op.Yield, sent, step);
      this.jumpIf2(Op.JStrictEqI, sent + 1, Mode.Next, quick);
      this.jump(resumed);
      this.place(passed);
      this.getProp(step + 1, step, "done");
      this.jump(look);
      this.place(ran);
      this.move(step, it);
      this.place(finished);
      this.move(r, step);
      this.jump(end);
    }
    this.place(done);
    this.getProp(r, step, "value");
    this.place(end);
    return r;
  }

  // ── the rest ──

  /** Returns how many of the clauses that takes care of. */
  private pickAmong(value: i32, clauses: Node[]): int {
    const texts: string[] = [];
    let end = 0;
    for (; end < clauses.length; end++) {
      const test = clauses[end].a;
      if (test !== null && (test.kind !== K.Str || test.str.includes("\n") || test.str.length > 64)) break;
      if (test !== null) texts.push(test.str);
    }
    if (texts.length >= FEWEST_CASES && this.hasRoomFor(texts.length)) this.op(Op.Pick, value, this.cache(atom("\n" + texts.join("\n"))), texts.length);
    return end;
  }

  private switchStatement(n: Node): void {
    const mark = this.next;
    const value = this.intoTemp(n.a!);
    const out = new Label();
    this.scoped(this.f.unit.scopes[n.id], () => {
      const bodies = n.list.map(() => new Label());
      const fallback = n.list.findIndex(c => c.a === null);
      const otherwise = fallback < 0 ? out : bodies[fallback];
      const leaves = new Label();
      let picked = 0;
      for (let i = 0; i < n.list.length; i++) {
        const test = n.list[i].a;
        if (test === null) continue;
        const inner = this.next;
        if (isWhole(test)) {
          const none = new Label();
          const from = i;
          while (i + 1 < n.list.length && n.list[i + 1].a !== null && isWhole(n.list[i + 1].a!)) i++;
          this.choose(value, n.list.slice(from, i + 1).map(c => c.a!), bodies.slice(from, i + 1), none);
          this.place(none);
        } else if (test.kind === K.Str && !this.isCrowded()) {
          if (i >= picked) picked = i + this.pickAmong(value, n.list.slice(i, i + MOST_CASES));
          this.jumpIf2(Op.JStrictEqK, value, this.string(test.str), bodies[i]);
        } else {
          this.jumpIf2(Op.JStrictEq, value, this.expr(test, ANY), bodies[i]);
        }
        this.next = inner;
      }
      this.jump(fallback < 0 ? leaves : otherwise);
      this.pushTarget(leaves, null);
      for (let i = 0; i < n.list.length; i++) {
        this.place(bodies[i]);
        for (let k = 0; k < n.list[i].list.length; k++) this.statementAt(n.list[i].list, k);
      }
      this.control.pop();
      this.place(leaves);
    });
    this.place(out);
    this.next = mark;
  }

  private tryCatch(n: Node): void {
    const handler = n.c;
    if (handler === null) return this.statement(n.a!);
    const v = n.b?.kind === K.Ident ? this.f.unit.scopes[n.id].vars.get(n.b.str) : undefined;
    this.caught(
      () => this.statement(n.a!),
      thrown =>
        this.scoped(this.f.unit.scopes[n.id], () => {
          if (n.b !== null) this.bindDeclared(T.Let, n.b, thrown);
          this.clearCompletion();
          this.statement(handler);
        }),
      n.b === null || (v !== undefined && !v.used && !v.captured && !v.scope.allCaptured),
    );
  }

  private clearCompletion(): void {
    if (this.completion !== ANY) this.op(Op.LoadUndefined, this.completion);
  }

  private tryStatement(n: Node): void {
    const last = n.d;
    if (last === null) return this.tryCatch(n);
    this.protectedBy(
      () => this.tryCatch(n),
      () => {
        if (this.completion === ANY) return this.statement(last);
        const kept = this.move(this.temp(), this.completion);
        this.clearCompletion();
        this.statement(last);
        this.move(this.completion, kept);
      },
    );
  }

  /** What an enum or a namespace adds to. */
  private merged(n: Node): i32 {
    const object = this.temp();
    const there = new Label();
    const parent = n.raw === "" ? ANY : this.loadName(n.raw, n.pos, ANY, false);
    if (parent !== ANY) this.getProp(object, parent, n.str);
    else if (!n.has(F.Prefix)) this.loadName(n.str, n.pos, object, false);
    if (parent !== ANY || !n.has(F.Prefix)) this.jumpIf(Op.JTrue, object, there);
    this.op(Op.NewObject, object, 8, 0);
    if (parent !== ANY) this.define(parent, n.str, object);
    this.place(there);
    this.initialize(n.str, object);
    return object;
  }

  private enumeration(n: Node): void {
    const object = this.merged(n);
    this.scoped(this.f.unit.scopes[n.id], () => {
      this.initialize("%enum", object);
      for (const m of n.list) {
        const mark = this.next;
        const init = m.a;
        const value = init === null ? this.load(Op.LoadUndefined, ANY) : this.expr(init, ANY);
        const name = this.loadString(ANY, m.str);
        const done = new Label();
        this.op(Op.SetElem, object, name, value, 1);
        if (init?.kind !== K.Num) this.jumpIf2(Op.JTypeOf, value, this.string("string"), done);
        this.op(Op.SetElem, object, value, name, 1);
        this.place(done);
        this.next = mark;
      }
    });
  }

  private statements(list: Node[]): void {
    const all = (): void => {
      for (let i = 0; i < list.length; i++) {
        if (this.f.unit.spent !== null) this.letGoBefore(list[i]);
        this.statementAt(list, i);
      }
    };
    this.disposing(usings(list), all);
  }

  private statementAt(list: Node[], i: int): void {
    if (list[i].kind === K.Var) this.lookAhead(list, i);
    this.statement(list[i]);
  }

  private letGoBefore(s: Node): void {
    for (const v of this.f.unit.spent?.get(s)?.slice() ?? []) this.letGoOf(v);
  }

  private letGoOf(v: Variable): void {
    if (v.memberOf !== "" || (v.inHeap() && (v.stays || v.scope.allCaptured))) return;
    if (!v.inHeap()) return this.op(Op.LoadUndefined, v.index);
    if (this.find(v.name).v !== v) return;
    const mark = this.next;
    this.initialize(v.name, this.load(Op.LoadUndefined, ANY));
    this.next = mark;
  }

  private hoistFromBlock(fn: Node): void {
    const found = this.find(fn.str);
    if (found.v === null || !found.v.hoistsToVar) return;
    const value = this.read(found, ANY);
    if (this.f.declaresOutside()) return this.op(Op.SetVar, this.string(fn.str), value, 1);
    let hops = 0;
    for (let s = this.scope; s !== this.f.body; s = s.parent!) if (s.layOut() !== null) hops++;
    found.v = this.f.body.vars.get(fn.str) ?? null;
    found.hops = hops;
    if (found.v !== null) this.write(found, value);
  }

  statement(n: Node): void {
    stackGuard();
    this.beforeStatement();
    if (n.kind === K.Debugger && n.aux >= 0) return this.count(n.aux);
    if (debugging.by !== null) this.mayHalt(n.kind === K.Debugger ? Halt.Debugger : Halt.Statement, haltBefore(n));
    const mark = this.next;
    this.plainFrom = n.kind === K.Expr || n.kind === K.Var || n.kind === K.Return || n.kind === K.Throw ? this.ops.length : -1;
    this.plainMark = mark;
    const isLoop = n.kind >= K.For && n.kind <= K.DoWhile;
    if (isLoop || n.kind === K.If || n.kind === K.Try || n.kind === K.Switch || n.kind === K.With) this.clearCompletion();
    switch (n.kind) {
      case K.Expr:
        if (this.completion === ANY) this.unused(n.a!);
        else this.move(this.completion, this.expr(n.a!, ANY));
        break;
      case K.Var:
        if (!n.has(F.Declare) && !(n.has(F.Optional) && !this.find(n.list[0].a!.str).v!.used)) this.declarations(n);
        break;
      case K.FuncDecl:
        this.hoistFromBlock(n.a!);
        break;
      case K.ClassDecl:
        if (!n.has(F.Declare)) this.declareClass(n.a!);
        break;
      case K.Return: {
        if (n.a === null) this.returnValue(this.load(Op.LoadUndefined, ANY));
        else if (this.code.kind === Kind.AsyncGenerator) this.returnValue(this.await(this.expr(n.a, ANY), ANY));
        else this.returnOutcome(n.a);
        break;
      }
      case K.If: {
        if (n.c === null && this.completion === ANY && (n.b!.kind === K.Empty || (n.b!.kind === K.Block && n.b!.list.length === 0))) {
          this.unused(n.a!);
          break;
        }
        const done = new Label();
        let rest: Node | null = n;
        for (; rest !== null && rest.kind === K.If; rest = rest.c) {
          const otherwise = new Label();
          if (rest !== n) this.mayHalt(Halt.Statement, rest.a!.pos);
          this.cond(rest.a!, otherwise, false);
          this.statement(rest.b!);
          if (rest.c !== null) this.jump(done);
          this.place(otherwise);
        }
        if (rest !== null) this.statement(rest);
        this.place(done);
        break;
      }
      case K.For:
        this.inLoop(() => this.forStatement(n));
        break;
      case K.ForIn:
      case K.ForOf:
        this.inLoop(() => this.forEach(n));
        break;
      case K.While:
      case K.DoWhile:
        this.inLoop(() => this.plainLoop(n));
        break;
      case K.Break:
      case K.Continue:
        this.jumpOut(n);
        break;
      case K.Throw: {
        if (this.jumpToCatch(n.a!)) break;
        const value = this.expr(n.a!, ANY);
        if (this.f.origin.isTranspiled()) this.after(n.a!, n);
        else this.quote(endBeforeOperator(n.a!, this.f.origin.text.bytes), n.pos, n.end);
        this.op(Op.Throw, value);
        break;
      }
      case K.Try:
        this.tryStatement(n);
        break;
      case K.Switch:
        this.switchStatement(n);
        break;
      case K.Labeled: {
        this.labels.push(n.str);
        const inner = n.a!.kind;
        if (inner === K.Labeled || (inner >= K.For && inner <= K.DoWhile)) {
          this.statement(n.a!);
          break;
        }
        const out = new Label();
        this.pushTarget(out, null);
        this.control[this.control.length - 1].isPlainLabel = true;
        this.statement(n.a!);
        this.control.pop();
        this.place(out);
        break;
      }
      case K.Block:
        this.scoped(this.f.unit.scopes[n.id], () => this.statements(n.list));
        break;
      case K.With: {
        const object = this.intoTemp(n.a!);
        const s = this.f.unit.scopes[n.id];
        this.quote(this.isExact ? n.a!.end : n.a!.pos, n.a!.pos, n.a!.end);
        this.op(Op.PushWith, this.constant(s.layOut()), object);
        this.control.push(new Control(C.Scope));
        this.scope = s;
        this.statement(n.d!);
        this.scope = s.parent!;
        this.control.pop();
        this.op(Op.PopScope);
        break;
      }
      case K.Enum:
        if (!n.has(F.Declare)) this.enumeration(n);
        break;
      case K.Namespace: {
        const f = this.expr(n.a!, ANY);
        this.op(Op.Call, f, f, this.merged(n), 1);
        break;
      }
      case K.ExportDecl:
        this.statement(n.a!);
        break;
      case K.ExportDefault:
        if (unwrapExport(n) !== n) this.statement(n.a!);
        else if (!n.has(F.Declare)) {
          this.mark(n.a!.pos + (this.isExact ? 10 : 0));
          this.initialize("*default*", this.named(n.a!, "default", ANY));
        }
        break;
      default:
        break;
    }
    this.plainFrom = -1;
    this.next = mark;
  }

  // ── functions ──

  assignParameterProperties(): void {
    if (this.f.role !== Role.Function) return;
    const fieldsFirst = !this.f.origin.has(Syntax.AssignsFields);
    if (fieldsFirst) this.assignLateFields();
    for (const p of this.f.node.list.filter(p => p.has(F.ParamProp))) {
      const mark = this.next;
      this.op(
        Op.SetProp,
        this.self(2147483647, ANY),
        this.cache(keyOfString(p.a!.str)),
        this.loadName(p.a!.str, 2147483647, ANY, false),
        1,
      );
      this.next = mark;
    }
    if (!fieldsFirst) this.assignLateFields();
  }

  private assignLateFields(): void {
    let f = this.f;
    while (f.isArrow() && f.outer!.func !== null) f = f.outer!.func!;
    if (!f.node.has(F.Ctor) || !f.outer!.vars.has("%fields")) return;
    const mark = this.next;
    const fields = this.loadName("%fields", 0, this.temp(), false);
    this.op(Op.CallMethod, fields, fields, this.self(2147483647, ANY), this.next, 0);
    this.next = mark;
  }

  private implicit(name: string, op: Op): void {
    const v = this.f.scope.vars.get(name);
    if (v === undefined || v.readyAt >= 0 || v.isParameter) return;
    const mark = this.next;
    this.initialize(name, this.load(op, v.inHeap() ? ANY : v.index));
    this.next = mark;
  }

  private enterFunctionScope(s: StaticScope): void {
    this.enterScope(s);
    this.code.locals = this.next;
  }

  private startOfParameters(): i32 {
    return Math.max(this.f.origin.text.bytes.indexOf(ch("("), this.f.node.pos), 0) | 0;
  }

  private startOfFunction(): i32 {
    return this.f.role !== Role.Function ? 0 : this.f.isArrow() ? this.f.node.pos : this.startOfParameters();
  }

  private hasBodyApart(): boolean {
    return this.code.kind === Kind.Generator || this.code.kind === Kind.AsyncGenerator || (this.code.kind === Kind.Async && this.f.waits);
  }

  private initializeFields(): void {
    const mark = this.next;
    if (!this.isExact || !this.code.hasOnlyBrand) this.mark(this.startOfParameters());
    this.op(Op.InitFields, this.load(Op.Callee, this.temp()), this.load(Op.StrictThis, this.temp()));
    this.next = mark;
  }

  /** There is one way back to it, so that it overlaps no other loop. */
  private readonly beginning = new Label();

  private mayBeginAnew(): boolean {
    const code = this.code, { node, scope } = this.f;
    if (!this.strict || code.name === "" || code.isResumable || code.isClass || code.notesArguments || !conventions.makesTailCalls) return false;
    if (this.f.runsOnce || marksLoops() || debugging.by !== null || code.source.coverage !== null || code.source.isTwin) return false;
    if (scope.vars.has("arguments") || scope.vars.has("new.target") || scope.allCaptured) return false;
    return node.has(F.ExprBody) ? this.comesToItself(node.a!) : this.endsInItself(node.a);
  }

  private parameters(): void {
    const f = this.f;
    const params = parametersOf(f.node);
    const itself = f.scope.vars.get(f.node.str);
    if ((itself?.kind === BindingKind.FunctionName && (itself.used || f.scope.allCaptured)) || (f.scope.vars.has("arguments") && !f.isStrict))
      f.runsOnce = false;
    const count = params.filter(p => !p.has(F.Rest)).length;
    this.code.parameters = count;
    this.temps(count);
    if (this.code.kind === Kind.Async) this.op(Op.Async, (this.promise = this.temps(2)));
    for (let i = 0; i < count; i++) {
      const v = params[i].a!.kind === K.Ident ? f.scope.vars.get(params[i].a!.str)! : null;
      if (v !== null && !v.inHeap() && !v.needsHole) v.index = i;
    }
    this.count(this.code.source.coverage?.functions.get(f.node.pos)?.block ?? -1);
    if (count === params.length && this.mayBeginAnew()) {
      this.loops++;
      this.placeLoop(this.beginning);
      this.anew = new Label();
    }
    this.enterFunctionScope(f.scope);
    const separate = f.body !== f.scope;
    const args = f.scope.vars.get("arguments");
    const declared = f.scope.functions.some(fn => fn.str === "arguments");
    const wantsArguments = args !== undefined && !f.isArrow() && !args.isParameter && !args.isLexical() && !declared && args.used;
    const mapped = wantsArguments && !f.isStrict && f.node.has(F.SimpleParams);
    this.code.needsArguments = wantsArguments || count < params.length || this.code.notesArguments;
    if (this.code.notesArguments) this.op(Op.NoteArguments);
    this.code.usesThis = f.scope.vars.has("this");
    this.implicit("this", f.isStrict ? Op.StrictThis : Op.This);
    this.implicit("%function", Op.Callee);
    this.implicit("new.target", Op.NewTarget);
    if (this.code.isDerived) f.ready = this.load(Op.StrictThis, this.temp());
    else if (this.code.hasFields) this.initializeFields();
    const own = f.scope.vars.get(f.node.str);
    if (own?.kind === BindingKind.FunctionName && (own.used || own.inHeap())) this.initialize(f.node.str, this.load(Op.Callee, ANY));
    if (wantsArguments && f.sparesArguments) {
      this.op(Op.LoadUndefined, this.lazyArguments());
    } else if (wantsArguments) {
      for (let i = 0; mapped && i < count; i++) {
        const v = f.scope.vars.get(params[i].a!.str)!;
        v.isElusive = true;
        this.code.more().argumentMap.push(params[i].has(F.Invalid) || f.scope.functions.some(fn => fn.str === v.name) ? -1 : v.index);
      }
      this.initialize("arguments", this.load(mapped ? Op.MappedArguments : Op.Arguments, ANY));
    }
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      const mark = this.next;
      const lazy = p.has(F.Rest) ? this.lazyRest(p.a!) : ANY;
      if (lazy !== ANY) {
        this.op(Op.LoadUndefined, lazy);
        continue;
      }
      const value = p.has(F.Rest) ? this.temp() : i;
      if (p.has(F.Rest)) this.op(Op.Rest, value, i);
      if (p.b !== null) {
        const there = new Label();
        this.jumpIf(Op.JNotUndefined, value, there);
        this.move(value, this.named(p.b!, p.a!.kind === K.Ident ? p.a!.str : "", ANY));
        this.place(there);
      }
      if (f.node.has(F.SimpleParams) && !p.has(F.Invalid)) this.initializeName(p.a!, () => value, false);
      else if (!p.has(F.Invalid)) this.bindDeclared(T.Let, p.a!, value);
      this.next = mark;
    }
    if (!separate) return;
    const inherited = [...f.body.vars.values()].filter(v => v.kind === BindingKind.Var && f.scope.vars.has(v.name));
    const values = inherited.map(v => this.loadName(v.name, 2147483647, this.temp(), false));
    this.enterFunctionScope(f.body);
    for (const v of f.body.vars.values()) if (v.kind === BindingKind.Var && !v.inHeap()) this.op(Op.LoadUndefined, v.index);
    for (let i = 0; i < inherited.length; i++) this.initialize(inherited[i].name, values[i]);
  }

  private asyncBody(): void {
    const start = this.here();
    this.functionBody();
    this.returnValue(this.load(Op.LoadUndefined, ANY));
    const thrown = this.temp();
    this.protect(start, this.here(), this.here(), thrown);
    this.op(Op.Fail, this.promise, thrown);
  }

  /** `(a, b) => key(a) - key(b)` leaves the keys for `sort`. */
  private subtractsKeys(n: Node): boolean {
    if (n.list.length !== 2 || !n.has(F.SimpleParams) || this.code.kind !== Kind.Normal || this.code.isClass) return false;
    const e = n.has(F.ExprBody) ? n.a : n.a!.list.length === 1 && n.a!.list[0].kind === K.Return ? n.a!.list[0].a : null;
    const p = n.list[0].a!.str, q = n.list[1].a!.str;
    if (e === null || e.kind !== K.Binary || e.op !== T.Minus || p === q || !takesLong(e.a) || mirrors(e.a, e.b, "", "")) return false;
    this.code.keySign = mirrors(e.a, e.b, p, q) ? 1 : mirrors(e.a, e.b, q, p) ? -1 : 0;
    if (this.code.keySign === 0) return false;
    const left = this.intoTemp(e.a!), right = this.intoTemp(e.b!), result = this.temp();
    this.markOnce(e.pos);
    this.op(Op.ToNumeric, left, left);
    this.op(Op.ToNumeric, right, right);
    this.op(Op.Inner, result, INNER.indexOf("$noteKeys"), left, right, left);
    this.op(Op.Sub, result, left, right);
    this.returnValue(result);
    return true;
  }

  private functionBody(): void {
    const n = this.f.node;
    this.code.neverYields = this.code.kind === Kind.Generator && n.has(F.SimpleParams);
    this.parameters();
    this.result = this.temp();
    this.instantiate(this.f.body);
    if (this.code.kind === Kind.Generator || this.code.kind === Kind.AsyncGenerator) this.op(Op.InitialYield);
    if (this.hasBodyApart()) this.placeAnew(this.startOfFunction());
    if (n.has(F.Ctor) && !this.code.isDerived) this.assignParameterProperties();
    if (n.has(F.ExprBody)) this.mayHalt(Halt.Statement, n.a!.pos);
    if (this.subtractsKeys(n)) return;
    if (n.has(F.ExprBody)) return this.returnOutcome(n.a!);
    this.statements(n.a!.list);
    this.mayHalt(Halt.Leaving, n.end - 1);
    if (this.code.isDerived) this.returnValue(this.load(Op.LoadUndefined, ANY));
  }

  private program(): void {
    const f = this.f;
    if (f.role === Role.Module) {
      this.result = this.temp();
      f.scope.isSingle = f.scope.mayBeSingle = true;
      this.instantiate(f.scope);
      this.op(Op.InitialYield);
      const self = f.scope.vars.get("this");
      if (self !== undefined && !self.inHeap()) self.index = this.temp();
      for (const v of f.scope.vars.values()) {
        if (v.inHeap() || v.index >= 0 || v.memberOf !== "") continue;
        v.index = this.temp();
        if (!v.isLexical() || v.needsHole) this.op(v.isLexical() ? Op.LoadTDZ : Op.LoadUndefined, v.index);
      }
      this.code.locals = this.next;
      this.implicit("this", Op.LoadUndefined);
      if (!f.origin.source.hasResult) return this.statements(f.node.list);
      this.completion = this.load(Op.LoadUndefined, ANY);
      this.statements(f.node.list);
      return this.op(Op.Return, this.completion);
    }
    this.enterFunctionScope(f.scope);
    this.result = this.temp();
    this.completion = this.load(Op.LoadUndefined, ANY);
    this.implicit("this", Op.StrictThis);
    this.instantiate(f.scope);
    this.statements(f.node.list);
    this.op(Op.Return, this.completion);
  }

  run(): void {
    if (this.f.role === Role.Function) {
      if (this.code.kind === Kind.Async) this.asyncBody();
      else this.functionBody();
      if (this.anew !== null) this.op(Op.ReturnUndefined), this.place(this.anew), this.jump(this.beginning);
    } else if (this.f.role < Role.Fields) {
      this.program();
    } else {
      this.enterFunctionScope(this.f.scope);
      this.implicit("this", Op.StrictThis);
      this.implicit("%function", Op.Callee);
      this.implicit("new.target", Op.NewTarget);
      this.fields(this.f.node, this.f.role === Role.StaticFields);
    }
    const { isInternal, isNative } = this.code.source;
    this.placeEarly(this.f.role === Role.Function && this.hasBodyApart() ? this.f.node.a!.pos : this.startOfFunction());
    if (!isInternal || isNative || this.f.role !== Role.Function) return this.finish();
    if (this.code.hasFields && !this.code.isDerived) return this.finish(this.startOfParameters());
    const first = firstPlaceIn(this.f);
    this.finish(first?.pos ?? -1, first?.kind === K.Object ? first.pos : (first?.end ?? -1));
  }
}

/** The nodes of the functions in it stay. */
function reportTree(code: Code, text: Text): void {
  const nodes = Math.min(code.functions.reduce<int>((n, inner) => n - (inner.end - inner.start), code.end - code.start) >> 2, text.nodes);
  text.nodes -= nodes;
  abandoned(nodes * 128);
}

function fillIn(code: Code, from: Kept): void {
  const isNew = code.ops.length === 0;
  from.fill(code);
  if (isNew && !code.isResumable) expectEnd(code, code.runsOnce);
}

export function compile(code: Code, from: Pending): void {
  "use noinline";
  noteBreak();
  if (from instanceof Kept) return fillIn(code, from);
  const f = from instanceof Skipped ? from.wake(code) : (from as FuncInfo);
  code.isResumable = code.kind !== Kind.Normal || f.role === Role.Module;
  code.functions.length = code.handlers.length = code.argumentMap.length = 0;
  try {
    if (f.role === Role.Function && f.node.a === null) analyzeBody(f);
    foldImports(f);
    new Generator(f, code).run();
  } catch (e) {
    if (f.node.aux >= 0) f.forgetBody();
    else for (const s of [f.scope, f.body, ...f.unit.scopes]) s.forgetRegisters();
    throw e instanceof SyntaxErr ? syntaxError(e, code.source) : e;
  }
  code.runsOnce = f.runsOnce;
  code.isProgram = f.role === Role.Script || f.role === Role.Module;
  if (code.isProgram || f.role === Role.Eval) noteProgram(f);
  const isOnce = f.runsOnce || f.wrapsModule();
  if (f.role < Role.Fields) f.forgetBody();
  if (code.end - code.start > 65536) reportTree(code, f.origin.text);
  adoptNative(code, f.role);
  if (!code.isResumable) expectEnd(code, isOnce);
}

export function namesIn(n: Node): string[] {
  const names: string[] = [];
  eachName(n, name => void names.push(name.str));
  return names;
}

export function isDynamic(kind: ScopeKind): boolean {
  return kind !== ScopeKind.Block;
}
