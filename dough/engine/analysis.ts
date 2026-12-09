"use dough";
import { stackGuard } from "dough";
import { F, K, Node, SyntaxErr, T } from "../compiler/ast.ts";
import { eachName, fillIn, isTypeOnly } from "../compiler/parser.ts";
import { raiseConstants } from "../compiler/printed.ts";
import { Names, S, Syntax, Text, Uses } from "../compiler/text.ts";
import { BindingKind, constantOf, Contents, declaredName, dropDecorators, FuncInfo, hasExpression, isDecorated } from "./index.ts";
import { coverBody, covering, coverProgram, isDebugged, isErased, isField, isMovedUp, Kind, lateFields, literalOf, markRepeated, needsArguments, NO_UNIT, Origin, sought } from "./index.ts";
import { Parting, Ties } from "./index.ts";
import { pairUpDecorators, parametersOf, privateMethodName, Role, Scope, ScopeKind, StaticScope, Unit, unlabeled } from "./index.ts";
import { asCache, erased, unwrapExport, Variable } from "./index.ts";

function isEnum(s: Node): boolean {
  return unwrapExport(s).kind === K.Enum;
}

function usedAt(v: Variable, pos: i32): void {
  v.firstUse = Math.min(v.firstUse, pos);
  if (pos < v.readyAt || pos >= v.readyUntil) v.needsHole = true;
}

function mayBeObject(n: Node | null): boolean {
  return n === null || (n.kind > K.Template && n.kind !== K.Unary && n.kind !== K.Binary);
}

class Analyzer {
  private clock: i32 = 0;
  private waits: i32 = 0;
  /** The statements before which all that waiting begins at the latest, and how much of it is in them */
  private readonly waiting: Node[] = [];
  private placed: i32 = 0;
  private readonly waitingIn = new Map<Node, Node[]>();
  /** When, times 256, and in how many loops */
  private readonly begun = new Map<Node, int>();
  private loops: i32 = 0;
  /** It is being looked at before its turn. */
  private isAhead = false;
  private scope: StaticScope;
  private readonly unit: Unit;
  /** Those of the namespace whose body this is. */
  private members: Contents | null = null;
  /** The statement runs before those that precede it. */
  private isEarly = false;

  constructor(private func: FuncInfo) {
    this.scope = func.scope;
    this.unit = func.unit;
  }

  private readonly declared: FuncInfo[] = [];
  private exported: Node | null = null;

  private open(n: Node, kind: ScopeKind): StaticScope {
    const s = new StaticScope(kind, this.scope, this.func);
    s.allCaptured = isDebugged(this.func.origin.source);
    s.start = n.pos;
    n.id = this.unit.scopes.push(s) - 1;
    this.scope = s;
    return s;
  }

  private close(): void {
    this.scope = this.scope.parent!;
  }

  // ── declarations ──

  private lexical(name: string, kind: BindingKind, readyAt: i32): Variable {
    const v = this.scope.declare(name, kind);
    v.readyAt = readyAt;
    return v;
  }

  private declareVar(name: string): void {
    const f = this.func;
    if (f.declaresOutside()) f.outside.varNames.add(name);
    else if (!f.body.vars.has(name)) f.body.declare(name, BindingKind.Var);
  }

  /** The `var`s of a function, wherever in it they are. */
  private hoist(n: Node | null): void {
    if (n === null || n.kind < K.Program || n.kind === K.Expr || n.kind === K.FuncDecl || n.kind === K.ClassDecl || n.kind >= K.TypeAlias)
      return;
    if (n.kind === K.Var) {
      if (n.op === T.Var && !n.has(F.Declare)) eachName(n, name => this.declareVar(name.str));
      return;
    }
    stackGuard();
    let rest: Node | null = n;
    for (; rest !== null && rest.kind === K.If; rest = rest.c) this.hoist(rest.b);
    if (rest !== n) return this.hoist(rest);
    this.hoist(n.a);
    this.hoist(n.b);
    this.hoist(n.c);
    this.hoist(n.d);
    for (const s of n.list) this.hoist(s);
  }

  private mayHoistFromBlock(name: string): boolean {
    const f = this.func;
    for (let s = this.scope.parent!; ; s = s.parent!) {
      if (s.vars.get(name)?.isLexical() === true) return false;
      if (s === f.body) break;
    }
    return f.scope.vars.get(name)?.isParameter !== true;
  }

  /** Bun makes variables of the block out of its functions, unless something is evaluated there. */
  private keepsFunctions(list: Node[]): boolean {
    const origin = this.func.origin;
    if (this.func.isStrict || !origin.isTranspiled() || origin.source.isInternal) return false;
    return !origin.source.slice(list[0].pos, list[list.length - 1].end).includes("eval(");
  }

  private declareFunction(f: Node, top: boolean, stays: boolean): void {
    const name = declaredName(f);
    this.scope.more().functions.push(f);
    if (top && this.func.role !== Role.Module) return this.declareVar(name);
    if (this.isDeclaredHere(name)) return;
    const v = this.lexical(name, BindingKind.Let, 0);
    if (this.func.isStrict || stays || f.has(F.Async | F.Star) || !this.mayHoistFromBlock(name)) return;
    if (name === "arguments" && !this.func.declaresOutside() && !this.func.code.isArrow) return;
    v.hoistsToVar = true;
    if (this.func.declaresOutside()) this.func.outside.blockFunctionNames.add(name);
    else if (name !== "arguments" || this.needArguments()) this.declareLate(name);
  }

  /** The functions that have been looked at did not see it. */
  private declareLate(name: string): void {
    const body = this.func.body;
    if ((body.vars.get(name)?.kind ?? BindingKind.FunctionName) === BindingKind.FunctionName)
      body.declare(name, BindingKind.Var).captured = true;
  }

  /** False if the function has none of its own. */
  private needArguments(): boolean {
    const v = this.func.scope.vars.get("arguments") ?? this.implicit(this.func.scope, "arguments");
    if (v !== null) v.used = true;
    return v !== null;
  }

  /** An enum or a namespace, which adds to what has its name. `F.Prefix` marks the one that comes first. */
  private declareMergeable(s: Node): void {
    if (!this.isDeclaredHere(s.str)) {
      this.lexical(s.str, this.scope === this.func.body && this.func.role !== Role.Function ? BindingKind.Var : BindingKind.Let, s.pos);
      s.flags |= F.Prefix;
    }
    const v = this.scope.vars.get(s.str)!;
    const members = (v.members ??= s.raw === "" ? new Contents() : this.members!.of(s.str));
    for (const m of s.list) members.names.add(m.str);
    for (const m of s.list2) members.names.add(m.str);
  }

  /** In TypeScript it may be a type that has been imported. */
  private isDeclaredHere(name: string): boolean {
    return (this.scope.vars.get(name)?.kind ?? BindingKind.Import) !== BindingKind.Import;
  }

  /** What the parser lets pass because a namespace may add to a class, a function or an enum. */
  private refuseTwins(list: Node[]): void {
    const first = new Map<string, K>();
    for (const each of list) {
      const s = unwrapExport(each), isNamedBelow = s.kind === K.ClassDecl || s.kind === K.FuncDecl;
      if (s.has(F.Declare) || isTypeOnly(s) || !(isNamedBelow || s.kind === K.Enum || s.kind === K.Namespace)) continue;
      const name = isNamedBelow ? declaredName(s.a!) : s.str, was = first.get(name) ?? (this.scope.vars.has(name) ? K.Var : s.kind);
      const isFirst = !first.has(name) && was !== K.Var;
      const adds = s.kind === K.Namespace ? was !== K.Var : s.kind === K.Enum ? was >= K.Enum : s.kind === K.FuncDecl && (was === s.kind || was === K.Var);
      if (!isFirst && !adds) throw new SyntaxErr("Cannot declare a lexical variable twice: '" + name + "'.", s.pos);
      if (isFirst) first.set(name, s.kind);
    }
  }

  private declareAll(list: Node[], top: boolean): void {
    const isModule = top && this.func.role === Role.Module, imports = isModule ? list.filter(s => s.kind === K.Import && !s.has(F.TypeOnly)) : [];
    if (isModule && this.func.origin.isTypeScript()) this.refuseTwins(list);
    for (const each of list) {
      if (each.kind !== K.Import || each.has(F.TypeOnly)) continue;
      for (const spec of each.list) if (!spec.has(F.TypeOnly) && !this.isDeclaredHere(spec.raw)) this.lexical(spec.raw, BindingKind.Import, 0);
    }
    for (const each of list) {
      const s = unwrapExport(each);
      if (s.has(F.Declare)) continue;
      if (s.kind === K.Var && s.op !== T.Var) {
        for (const d of s.list) {
          eachName(d, name => void this.lexical(name.str, s.op === T.Let ? BindingKind.Let : BindingKind.Const, d.end));
          if (s.op === T.Const && d.a!.kind === K.Ident && d.b?.kind === K.Str) this.scope.vars.get(d.a!.str)!.text = d.b.str;
        }
      } else if (s.kind === K.ClassDecl) {
        this.lexical(declaredName(s.a!), BindingKind.Let, s.end);
      } else if (s.kind === K.ExportDefault) {
        this.lexical("*default*", BindingKind.Const, s.end);
      }
    }
    const stay = !top && list.some(each => unlabeled(each).kind === K.FuncDecl) && this.keepsFunctions(list);
    for (const each of list) {
      const s = unlabeled(unwrapExport(each));
      if (s.kind === K.FuncDecl && !isTypeOnly(s)) this.declareFunction(s.a!, top, stay);
    }
    for (const each of list) {
      const s = unwrapExport(each);
      if ((s.kind === K.Enum || s.kind === K.Namespace) && !s.has(F.Declare)) this.declareMergeable(s);
    }
    for (const each of imports) for (const spec of each.list) if (this.isDeclaredHere(spec.raw)) spec.flags |= F.TypeOnly;
  }

  // ── references ──

  /** `isInner`: it is a function in the current scope that uses it. */
  private use(name: string, pos: i32, isInner: boolean, by: FuncInfo | null = null): Variable | null {
    let madeAt = pos;
    let user: FuncInfo | null = by;
    let captures = isInner;
    let func: FuncInfo | null = this.func;
    const isSoughtAnyhow = sought.size === 0 ? undefined : sought.get(name);
    if (isSoughtAnyhow === true) this.func.origin.usesSought = true;
    for (let s: StaticScope | null = this.scope; s !== null; s = s.parent) {
      if (s.func !== func) {
        madeAt = func!.madeAt;
        user = func;
        func = s.func;
        captures = true;
      }
      const v = s.visible(name, this.func.origin) ?? this.implicit(s, name);
      if (v !== null && s.info?.origin === s) return v;
      if (v !== null) {
        v.isUsedAgain ||= v.used;
        v.used = true;
        if (v.mentions < 2) v.mentions++;
        v.lastUse = this.isAhead ? 2147483647 : Math.max(v.lastUse, this.clock);
        v.stays ||= captures || this.loops > 0;
        v.captured ||= captures;
        v.isShared ||= captures;
        if (user?.uses != null) user.uses.push(v);
        else usedAt(v, madeAt);
        if (v.memberOf !== "") this.use(v.memberOf, pos, isInner, by);
        return v;
      }
      captures ||= s.kind === ScopeKind.With;
    }
    if (isSoughtAnyhow === false) this.func.origin.usesSought = true;
    this.func.origin.missesModule ||= name === "module";
    this.func.origin.missesExports ||= name === "exports";
    return null;
  }

  /** What a function has without declaring it. */
  private implicit(s: StaticScope, name: string): Variable | null {
    const f = s.func;
    if (f === null || s !== f.scope || f.isArrow() || f.role === Role.Eval || f.origin !== this.func.origin) return null;
    if (name === "arguments") {
      if (f.role !== Role.Function) return null;
      const v = s.declare(name, BindingKind.Var);
      v.readyAt = -1;
      return v;
    }
    if (name !== "this" && name !== "%function" && name !== "new.target") return null;
    const unbound = name === "this" && f.role === Role.Function && f.node.has(F.Derived);
    const v = s.declare(name, unbound ? BindingKind.Let : BindingKind.Var);
    v.readyAt = unbound ? 2147483647 : -1;
    return v;
  }

  private isAtTopOfModule(): boolean {
    let s: StaticScope | null = this.scope;
    while (s?.func?.isArrow() === true) s = s.parent;
    return s?.func?.role === Role.Module;
  }

  private captureAll(): void {
    for (let s: StaticScope | null = this.scope; s !== null && !s.allCaptured; s = s.parent) s.allCaptured = true;
  }

  private directEval(pos: i32): void {
    for (const name of ["this", "%function", "new.target", "arguments"]) this.use(name, pos, false);
    this.captureAll();
    if (this.func.isStrict) return;
    let s: StaticScope | null = this.scope;
    while (s !== null && !s.isVarScope) s = s.parent;
    if (s !== null) s.kind = ScopeKind.EvalVars;
  }

  /** To a debugger */
  private showAll(pos: i32): void {
    this.func.scope.allCaptured = this.func.body.allCaptured = true;
    if (this.func.role !== Role.Function || this.func.isArrow()) return;
    for (const name of ["this", "%function", "new.target", "arguments"]) this.use(name, pos, false);
  }

  private usePrivate(name: string, pos: i32, isInner: boolean): void {
    if (this.use(name, 2147483647, isInner) === null) throw new SyntaxErr('Cannot reference undeclared private names: "' + name + '"', pos);
  }

  private identifier(n: Node): Variable | null {
    const v = this.use(n.str, n.pos, false);
    if (v === null || v.memberOf === "") return v;
    n.kind = K.Dot;
    n.a = new Node(K.Ident, n.pos);
    n.a.str = v.memberOf;
    const known = v.members?.constants.get(n.str);
    if (known !== undefined) literalOf(n, known);
    return null;
  }

  private member(n: Node): void {
    if (n.has(F.Private)) this.usePrivate(n.str, n.pos, false);
    if (n.str === "arguments" && !this.func.isStrict) this.func.code.notesArguments = this.func.code.isConstructor;
    const imported = this.unit.importedMembers, holder = erased(n.a!);
    if (holder.kind !== K.Ident) {
      this.walk(n.a);
      if (imported.at(-1) === n.a) imported.push(n);
      return;
    }
    const v = this.identifier(holder);
    if (v === null) return;
    if (v.kind === BindingKind.Import && !n.has(F.Optional | F.Private)) imported.push(n);
    this.foldMember(n, v, n.str);
  }

  private element(n: Node): void {
    const holder = erased(n.a!);
    if (holder.kind !== K.Ident || n.b!.kind !== K.Str) return this.children(n);
    const v = this.identifier(holder);
    if (v !== null) this.foldMember(n, v, n.b!.str);
  }

  private foldMember(n: Node, v: Variable, name: string): void {
    const members = v.members;
    if (members === null || n.has(F.Optional) || !this.func.origin.isTypeScript()) return;
    const known = v.kind !== BindingKind.Import || members.areFinal ? members.constants.get(name) : undefined;
    if (known !== undefined) literalOf(n, known);
  }

  /** What is assigned to, or declared if it is not `assigns`. */
  private target(n: Node, assigns: boolean): void {
    stackGuard();
    if (n.kind === K.Ident) {
      if (!assigns) return;
      this.unit.assigned.push(n);
      this.identifier(n);
    } else if (n.kind === K.Prop) {
      if (n.has(F.Computed)) this.walk(n.a);
      this.target(n.b!, assigns);
    } else if (n.kind === K.ArrayPat || n.kind === K.ObjectPat) {
      for (const e of n.list) this.target(e, assigns);
    } else if (n.kind === K.Dot && !n.has(F.Private)) {
      this.walk(n.a);
    } else if (n.kind === K.Index) {
      this.children(n);
    } else if (n.kind >= K.AssignPat || n.kind === K.As || n.kind === K.NonNull) {
      this.target(n.a!, assigns);
      if (n.kind !== K.As) this.walk(n.b);
    } else {
      this.walk(n);
    }
  }

  private declaredAgain(name: Node): void {
    if (this.use(name.str, name.pos, false)?.isParameter === true) this.unit.assigned.push(name);
  }

  // ── functions and classes ──

  private newFunction(n: Node, role: Role, name: string, madeAt: i32): FuncInfo {
    const f = new FuncInfo(n, role, this.func.origin, n.a === null && role === Role.Function ? NO_UNIT : this.unit, this.scope, name);
    f.madeAt = this.isEarly ? 0 : madeAt;
    f.isStrict = role !== Role.Function || n.has(F.Strict);
    f.scope.isVarScope = true;
    this.unit.funcs.push(f);
    return f;
  }

  /** Their members are known ahead of the declaration. */
  private enumsIn(list: Node[]): void {
    if (!this.func.origin.isTypeScript()) return;
    const was = this.isAhead;
    this.isAhead = true;
    for (const s of list) if (isEnum(s)) this.walk(s);
    this.isAhead = was;
  }

  private statements(list: Node[]): void {
    this.enumsIn(list);
    if (this.func.code.kind === Kind.Normal) for (const s of list) this.statement(s);
    else this.noteSpent(list, list.map<i32>(s => this.statement(s)));
    this.raise(list);
  }

  private raise(list: Node[]): void {
    const { origin } = this.func;
    if (origin.isTranspiled() && !origin.source.isInternal) raiseConstants(list, (from, to) => origin.source.slice(from, to));
  }

  /** When it has begun, or -1 if it does not wait */
  private statement(s: Node): i32 {
    const start = ++this.clock, { waits, placed } = this, before = this.waiting.length;
    if (!isEnum(s)) this.walk(s);
    if (this.waits === waits) return -1;
    if (this.placed - placed === this.waits - waits) this.waitingIn.set(s, this.waiting.slice(before));
    else {
      this.waiting.length = before;
      this.waiting.push(s);
      this.begun.set(s, start * 256 + Math.min(this.loops, 255));
      this.placed = placed + this.waits - waits;
    }
    return start;
  }

  private spend(all: Variable[], before: Node): void {
    const spent = (this.unit.spent ??= new Map<Node, Variable[]>());
    spent.set(before, all.concat(spent.get(before) ?? []));
  }

  /** Those that `s` uses for the last time, and then waits */
  private spendWithin(s: Node, start: i32, held: Variable[]): void {
    const places = this.waitingIn.get(s) ?? (start < 0 ? [] : [s]);
    for (let i = 0; i < places.length && places.length * held.length <= 64; i++) {
      const begun = this.begun.get(places[i])!, all = held.filter(v => v.lastUse >= start && v.lastUse * 256 + 255 < begun), e = places[i].a;
      if (begun % 256 !== this.loops || this.loops === 255) continue;
      if (all.length > 0) this.spend(all, places[i]);
      if (places[i].kind === K.Expr && e!.kind === K.Yield) this.spend(held.filter(v => v.lastUse * 256 + this.loops === begun), e!);
    }
  }

  private noteSpent(list: Node[], starts: i32[]): void {
    let held: Variable[] = [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i], start = starts[i];
      if (held.some(v => v.lastUse < start)) {
        const all = held.filter(v => v.lastUse < start), places = this.waitingIn.get(s) ?? [];
        const isAtOnce = places.length === 0 || places.length * all.length > 64;
        for (const place of isAtOnce ? [s] : places) this.spend(all, place);
        if (isAtOnce) held = held.filter(v => v.lastUse >= start);
      }
      if (held.length > 0) this.spendWithin(s, start, held);
      if (s.kind !== K.Var || (s.op !== T.Let && s.op !== T.Const) || s.has(F.Declare) || held.length > 256) continue;
      for (const d of s.list) if (d.a!.kind !== K.Ident || mayBeObject(d.b)) eachName(d, name => void held.push(this.scope.vars.get(name.str)!));
    }
  }

  private statementsOfFile(list: Node[]): void {
    const early = new Set<Node>(this.func.origin.source.slice(0, 7) === "// @bun" ? [] : list.filter(isMovedUp));
    this.enumsIn(list);
    const starts = list.map<i32>(s => {
      this.isEarly = early.has(s);
      return this.statement(s);
    });
    if (this.func.code.kind !== Kind.Normal) this.noteSpent(list, starts);
    this.isEarly = false;
    this.raise(list);
    if (early.size === 0) return;
    const rest = list.filter(s => !early.has(s));
    const directives = rest.findIndex(s => s.kind !== K.Expr || s.a!.kind !== K.Str);
    const all = [...rest.splice(0, Math.max(directives, 0)), ...early, ...rest];
    for (let i = 0; i < all.length; i++) list[i] = all[i];
  }

  private inside(f: FuncInfo, visit: () => void): void {
    const { func, scope, waits, placed } = this, before = this.waiting.length;
    this.func = f;
    this.scope = f.scope;
    visit();
    this.waits = waits;
    this.placed = placed;
    this.waiting.length = before;
    this.func = func;
    this.scope = scope;
  }

  private skipped(f: FuncInfo): void {
    const n = f.node, madeAt = f.madeAt;
    const text = this.func.origin.text;
    text.names.wake();
    for (let i = text.summaries[n.aux + S.FirstFree]; i < text.summaries[n.aux + S.EndOfFree]; i++) {
      const name = text.names.texts[text.free[i]];
      if (name.charCodeAt(0) === 35) this.usePrivate(name, n.pos, true);
      else this.use(name, madeAt, true, f);
    }
    const uses = text.summaries[n.aux + S.Uses];
    if ((uses & Uses.This) !== 0) this.use("this", madeAt, true);
    if ((uses & Uses.Super) !== 0) this.use("%function", madeAt, true);
    if ((uses & Uses.NewTarget) !== 0) this.use("new.target", madeAt, true);
    if ((uses & Uses.Eval) !== 0) this.captureAll();
  }

  private function(n: Node, isDeclaration: boolean): void {
    n.id = this.unit.funcs.length;
    const f = this.newFunction(n, Role.Function, n.str, isDeclaration ? this.scope.start : n.pos);
    f.isDeclaration = isDeclaration;
    const v = isDeclaration && n !== this.exported ? this.scope.vars.get(n.str) : undefined;
    if (v !== undefined && !v.isParameter && !v.hoistsToVar && v.memberOf === "") {
      f.uses = [];
      this.declared.push(f);
    }
    if (n.a === null) this.skipped(f);
    else this.inside(f, () => this.functionBody());
  }

  /** A function that is declared is not called before its name is used. */
  finish(): void {
    const nameOf = (f: FuncInfo): Variable => f.outer!.vars.get(f.node.str)!;
    for (const f of this.declared) if (f.outer!.allCaptured) nameOf(f).firstUse = f.madeAt;
    for (let changed = true; changed; ) {
      changed = false;
      for (const f of this.declared) {
        const at = (f.madeAt = nameOf(f).firstUse);
        for (const v of f.uses!) {
          changed ||= at < v.firstUse;
          v.firstUse = Math.min(v.firstUse, at);
        }
      }
    }
    for (const f of this.declared) {
      for (const v of f.uses!) usedAt(v, v.readyUntil === 2147483647 ? f.madeAt : v.readyUntil);
      f.uses = null;
    }
  }

  functionBody(): void {
    const f = this.func;
    const n = f.node;
    const params = parametersOf(n);
    const separate = !n.has(F.SimpleParams) && params.some(hasExpression);
    for (const p of params) {
      eachName(
        p,
        name => void (this.lexical(name.str, separate ? BindingKind.Let : BindingKind.Var, separate ? p.end : 0).isParameter = true),
      );
    }
    if (n.has(F.SimpleParams) && f.scope.vars.size < params.length) markRepeated(params);
    const hasOwnName = !f.isDeclaration && n.str !== "" && n.str !== "arguments";
    if (separate) {
      if (hasOwnName && !f.scope.vars.has(n.str)) f.scope.declare(n.str, BindingKind.FunctionName);
      f.scope.isParameters = true;
      for (const p of params) this.target(p, false);
      f.body = new StaticScope(ScopeKind.Block, f.scope, f);
      f.body.isVarScope = true;
      this.scope = f.body;
    }
    f.body.start = n.a!.pos;
    if (isDebugged(f.origin.source)) this.showAll(n.pos);
    if (!n.has(F.ExprBody)) {
      this.hoist(n.a);
      this.declareAll(n.a!.list, true);
    }
    if (hasOwnName && !f.scope.vars.has(n.str)) f.scope.declare(n.str, BindingKind.FunctionName);
    if (n.has(F.Derived) || (n.has(F.Ctor) && f.origin.mayAssignFields()) || params.some(p => p.has(F.ParamProp)))
      this.use("this", n.pos, false);
    if (n.raw !== "") this.declareMembers(this.members!, n.raw);
    if (n.has(F.ExprBody)) this.walk(n.a);
    else if (f.origin.isRelaxed() && f.origin.top!.role === Role.Script && f.outer === f.origin.top!.scope && !f.origin.source.hasResult)
      this.statementsOfFile(n.a!.list);
    else this.statements(n.a!.list);
    f.sparesArguments = this.canSpareArguments();
    this.spareRest();
    if (f.scope.vars.has("arguments") && !f.sparesArguments && !f.isStrict && n.has(F.SimpleParams))
      for (const v of f.scope.vars.values()) v.captured ||= v.isParameter;
  }

  private spareRest(): void {
    const f = this.func;
    const last = parametersOf(f.node).at(-1);
    if (last?.has(F.Rest) !== true || last.a!.kind !== K.Ident || f.code.kind !== Kind.Normal) return;
    const rest = f.scope.vars.get(last.a!.str)!;
    const isHidden = (f.body !== f.scope && f.body.vars.has(rest.name)) || f.body.functions.some(d => d.str === rest.name);
    rest.isLazy = !rest.inHeap() && !rest.needsHole && !isHidden && !this.unit.assigned.some(a => a.str === rest.name);
  }

  private canSpareArguments(): boolean {
    const f = this.func;
    const v = f.scope.vars.get("arguments");
    if (v === undefined || v.readyAt !== -1 || v.inHeap() || f.code.kind !== Kind.Normal) return false;
    if (!f.isStrict && !f.node.has(F.SimpleParams)) return false;
    const mayChange = (p: Variable | null): boolean => p !== null && (p.captured || this.unit.assigned.some(a => a.str === p.name));
    const isHidden = (name: string): boolean => f.body.functions.some(d => d.str === name);
    if (mayChange(v) || isHidden(v.name)) return false;
    f.showsArguments = needsArguments(f.node.a, false);
    const all = (f.isStrict ? [] : parametersOf(f.node)).map<Variable | null>(p =>
      p.has(F.Invalid) || isHidden(p.a!.str) ? null : f.scope.vars.get(p.a!.str)!,
    );
    if (all.length === 0) return (v.isLazy = true);
    const areCut = !all.some(p => p?.captured === true) && new Parting(f).holds(f.node.a);
    const changing = all.map<int>((_, k) => k).filter(k => mayChange(all[k]));
    if (changing.length > 8 || (!areCut && (f.showsArguments || all.length > 16))) return false;
    f.ties = new Ties(all, changing, areCut);
    return (v.isLazy = true);
  }

  private initializers(c: Node, f: FuncInfo): void {
    const isStatic = f.role === Role.StaticFields;
    const late = lateFields(c, f.origin);
    this.use("this", c.pos, false);
    this.use("%function", c.pos, false);
    for (const m of c.list) {
      if (late.includes(m) !== f.isLate) continue;
      if (m.kind === K.StaticBlock) {
        if (isStatic) this.function(m.b!, false);
      } else if (m.has(F.Static) === isStatic) {
        if (m.has(F.Private)) this.usePrivate(m.a!.str, m.pos, false);
        if (m.has(F.Accessor)) this.usePrivate(m.raw, m.pos, false);
        if (isField(m)) this.walk(m.b);
      }
    }
  }

  private declareMember(m: Node, i: int): void {
    const s = this.scope;
    if (m.has(F.Private) && !s.vars.has(m.a!.str)) s.declare(m.a!.str, BindingKind.Var);
    if (m.has(F.Private) && !isField(m) && !isErased(m)) s.declare(privateMethodName(m), BindingKind.Var).captured = true;
    if (isField(m) && m.has(F.Computed)) s.declare("%key" + i, BindingKind.Var).captured = true;
    if (!m.has(F.Accessor)) return;
    s.declare(m.raw, BindingKind.Var);
    if (m.has(F.Private)) for (const prefix of ["%", "%="]) s.declare(prefix + m.a!.str, BindingKind.Var).captured = true;
  }

  /** The scope of the body is the one after `c.id`. The functions for the fields are at `c.num` and after it. */
  private class(c: Node): void {
    const wasStrict = this.func.isStrict;
    const isOld = this.func.origin.hasOldDecorators();
    if (!isOld) this.walk(c.c);
    this.func.isStrict = true;
    const outer = this.open(c, ScopeKind.Block);
    const body = new StaticScope(ScopeKind.Block, outer, this.func);
    body.allCaptured = isDebugged(this.func.origin.source);
    this.unit.scopes.push(body);
    body.more().place = "@" + this.func.origin.source.path + ":" + c.pos;
    if (c.str !== "") this.lexical(c.str, BindingKind.Const, c.end);
    this.walk(c.a);
    this.scope = body;
    for (let i = 0; i < c.list.length; i++) if (!isErased(c.list[i])) this.declareMember(c.list[i], i);
    if (!isOld && isDecorated(c)) body.declare("%decorated", BindingKind.Var).captured = true;
    if (lateFields(c, this.func.origin).some(m => !m.has(F.Static))) body.declare("%fields", BindingKind.Var).captured = true;
    for (const m of c.list) {
      if (m.kind !== K.Member || (isErased(m) && (!isOld || m.list.length === 0))) continue;
      if (!isOld) for (const decorator of m.list) this.walk(decorator);
      if (m.has(F.Computed)) this.walk(m.a);
      if (isErased(m)) continue;
      if (!isField(m)) this.function(m.b!, false);
      if (m.has(F.Accessor)) for (const half of [m.c!, m.d!]) this.function(half, false);
    }
    c.num = this.unit.funcs.length;
    const roles = [Role.Fields, Role.StaticFields];
    const all = (this.func.origin.mayAssignFields() ? [...roles, ...roles] : roles).map(role => this.newFunction(c, role, "", c.pos));
    for (const f of all.slice(2)) f.isLate = true;
    for (const f of all) this.inside(f, () => this.initializers(c, f));
    this.scope = outer;
    this.close();
    this.func.isStrict = wasStrict;
  }

  // ── TypeScript ──

  private declarationWithOldDecorators(c: Node): void {
    pairUpDecorators(c, this.func.origin.has(Syntax.Metadata));
    this.class(c);
    for (const m of c.list) for (const decorator of m.list) this.walk(decorator);
    this.walk(c.c);
  }

  private declareMembers(members: Contents, object: string): void {
    for (const name of members.names) {
      if (this.scope.vars.has(name)) continue;
      const v = this.scope.declare(name, BindingKind.Var);
      v.memberOf = object;
      v.members = members;
    }
  }

  private enumeration(n: Node): void {
    const members = this.use(n.str, n.pos, false)!.members!;
    if (n.raw !== "") this.use(n.raw, n.pos, false);
    this.open(n, ScopeKind.Block).declare("%enum", BindingKind.Var);
    this.declareMembers(members, "%enum");
    members.areFinal = n.has(F.Readonly);
    let last: number | string | undefined = -1;
    for (const m of n.list) {
      this.walk(m.a);
      last = m.a !== null ? constantOf(m.a) : typeof last === "number" ? last + 1 : undefined;
      this.func.origin.text.hasWhatIsLowered ||= last === undefined;
      if (last === undefined) continue;
      members.constants.set(m.str, last);
      literalOf((m.a ??= new Node(K.Num, m.pos)), last);
    }
    this.close();
  }

  private namespace(n: Node): void {
    const around = this.members;
    this.members = this.use(n.str, n.pos, false)!.members;
    if (n.raw !== "") this.use(n.raw, n.pos, false);
    n.a!.raw = n.a!.list[0].a!.str;
    this.function(n.a!, false);
    this.members = around;
  }

  // ── the walk ──

  private loop(n: Node): void {
    const init = n.a;
    const lexical = init !== null && init.kind === K.Var && init.op !== T.Var;
    if (n.has(F.Async)) this.waits++, (this.func.waits = true);
    this.open(n, ScopeKind.Block);
    if (lexical) this.declareAll([init!], false);
    if (n.kind !== K.For) for (const v of this.scope.vars.values()) v.readyAt = n.b!.end;
    if (n.kind !== K.For && init!.kind !== K.Var) this.target(init!, true);
    else this.walk(init);
    if (n.kind !== K.For) this.walk(n.b);
    this.loops++;
    if (n.kind === K.For) this.walk(n.b);
    this.walk(n.c);
    this.walk(n.d);
    this.loops--;
    this.close();
  }

  private block(n: Node): void {
    this.open(n, ScopeKind.Block);
    this.declareAll(n.list, false);
    this.statements(n.list);
    this.close();
  }

  private tryStatement(n: Node): void {
    this.walk(n.a);
    if (n.c !== null) {
      this.open(n, ScopeKind.Block);
      const p = n.b;
      if (p !== null) {
        eachName(p, name => void this.lexical(name.str, p.kind === K.Ident ? BindingKind.CatchParameter : BindingKind.Let, p.end));
        this.target(p, false);
      }
      this.walk(n.c);
      this.close();
    }
    this.walk(n.d);
  }

  private switchStatement(n: Node): void {
    this.walk(n.a);
    this.open(n, ScopeKind.Block);
    const all: Node[] = [];
    for (const c of n.list) for (const s of c.list) all.push(s);
    this.declareAll(all, false);
    for (const v of this.scope.vars.values()) if (v.readyAt > 0) v.readyUntil = n.list.find(c => v.readyAt <= c.end)?.end ?? 0;
    for (const c of n.list) {
      this.walk(c.a);
      this.enumsIn(c.list);
      for (const s of c.list) this.statement(s);
    }
    this.close();
  }

  /** Long chains of operators nest to the left. */
  private chain(n: Node): void {
    if (n.a!.kind !== K.Binary && n.a!.kind !== K.Logical) return this.walk(n.a), this.rightOf(n);
    const spine: Node[] = [];
    let e = n;
    for (; e.kind === K.Binary || e.kind === K.Logical; e = e.a!) spine.push(e);
    this.walk(e);
    for (let i = spine.length - 1; i >= 0; i--) this.rightOf(spine[i]);
  }

  private rightOf(n: Node): void {
    this.walk(n.b);
    if (this.func.origin.missesModule && n.op >= T.EqEq && n.op <= T.NotEqEq && this.func.origin.has(Syntax.Module)) this.askForMain(n);
  }

  /** `require.main === module` is `import.meta.main`. */
  private askForMain(n: Node): void {
    const [main, name] = n.a!.kind === K.Dot ? [n.a!, n.b!] : [n.b!, n.a!];
    const isFree = (e: Node, as: string): boolean => e.kind === K.Ident && e.str === as && (this.use(as, e.pos, false)?.scope.func ?? null) === null;
    if (main.kind !== K.Dot || main.str !== "main" || !isFree(main.a!, "require") || !isFree(name, "module")) return;
    main.a!.kind = K.ImportMeta;
    name.kind = K.True;
  }

  private children(n: Node): void {
    this.walk(n.a);
    this.walk(n.b);
    for (const e of n.list) this.walk(e);
    this.walk(n.d);
    this.walk(n.c);
  }

  private walk(n: Node | null): void {
    if (n === null || n.kind <= K.Str) return;
    stackGuard();
    switch (n.kind) {
      case K.Ident:
        return void this.identifier(n);
      case K.This:
        this.use("this", n.pos, false);
        if (this.func.origin.isTranspiled() && this.isAtTopOfModule()) n.kind = K.Null;
        return;
      case K.NewTarget:
        return void this.use("new.target", n.pos, false);
      case K.Super:
        for (const name of ["this", "%function", "new.target"]) this.use(name, n.pos, false);
        return;
      case K.PrivateName:
        return this.usePrivate(n.str, n.pos, false);
      case K.Dot:
        return this.member(n);
      case K.Index:
        return this.element(n);
      case K.Await:
      case K.Yield:
        this.waits++;
        this.func.waits = true;
        return this.walk(n.a);
      case K.As:
        return this.walk(n.a);
      case K.Unary:
        return n.op === T.Delete && (erased(n.a!).kind === K.Dot || erased(n.a!).kind === K.Index) ? this.target(n.a!, false) : this.walk(n.a);
      case K.Binary:
      case K.Logical:
        return this.chain(n);
      case K.Assign:
      case K.Update:
        this.target(n.a!, true);
        return this.walk(n.b);
      case K.Prop:
        if (n.has(F.Computed)) this.walk(n.a);
        return this.walk(n.b);
      case K.Func:
        return this.function(n, false);
      case K.FuncDecl:
        if (!isTypeOnly(n)) this.function(n.a!, true);
        return;
      case K.Class:
        if (this.func.origin.hasOldDecorators()) dropDecorators(n);
        return this.class(n);
      case K.ClassDecl:
        if (n.has(F.Declare)) return;
        return this.func.origin.hasOldDecorators() ? this.declarationWithOldDecorators(n.a!) : this.class(n.a!);
      case K.Call:
        if (n.a!.kind === K.Ident && n.a!.str === "eval" && !n.has(F.Optional)) this.directEval(n.pos);
        return this.children(n);
      case K.Var:
        for (let i = 0; i < n.list.length && !n.has(F.Declare); i++) {
          if (n.op === T.Var) eachName(n.list[i], name => this.declaredAgain(name));
          this.target(n.list[i], false);
        }
        return;
      case K.If:
      case K.Cond: {
        let rest: Node | null = n;
        for (; rest !== null && rest.kind === n.kind; rest = rest.c) {
          this.walk(rest.a);
          this.walk(rest.b);
        }
        return this.walk(rest);
      }
      case K.Block:
        return this.block(n);
      case K.For:
      case K.ForIn:
      case K.ForOf:
        return this.loop(n);
      case K.While:
      case K.DoWhile:
        this.loops++;
        if (n.kind === K.While) this.walk(n.a);
        this.walk(n.d);
        if (n.kind === K.DoWhile) this.walk(n.a);
        return void this.loops--;
      case K.Switch:
        return this.switchStatement(n);
      case K.Try:
        return this.tryStatement(n);
      case K.With:
        this.walk(n.a);
        this.func.hasWith = true;
        this.open(n, ScopeKind.With);
        this.walk(n.d);
        return this.close();
      case K.Import:
      case K.ExportAll:
        return;
      case K.ExportNamed:
        for (const spec of n.list) {
          const v = n.has(F.From) ? undefined : this.scope.vars.get(spec.str);
          if (v !== undefined) (v.firstUse = 0), (v.stays = true);
        }
        return;
      default:
        if (n.kind === K.ExportDecl || n.kind === K.ExportDefault) this.exported = n.a!.a;
        if (n.has(F.Declare)) return;
        if (n.kind === K.Enum) this.enumeration(n);
        else if (n.kind === K.Namespace) this.namespace(n);
        else if (n.kind < K.TypeAlias) this.children(n);
    }
  }

  private exports(program: Node): void {
    const seen = new Set<string>();
    const isTypeScript = this.func.origin.isTypeScript();
    const listed = new Set<string>();
    const exported = (name: string, local: string, n: Node, isListed: boolean = false): void => {
      if (isTypeScript && (n.has(F.TypeOnly) || (local !== "" && !this.scope.vars.has(local)))) return;
      const isTwice = (isListed || !isTypeScript || name === "default" ? seen : listed).has(name);
      if (isListed) listed.add(name);
      if (isTwice) {
        if (n.kind === K.ExportDefault) throw new SyntaxErr("Only one 'default' export is allowed.", n.pos);
        throw new SyntaxErr("Cannot export a duplicate name '" + name + "'.", n.pos);
      }
      seen.add(name);
      const own = this.scope.vars.get(local || name);
      if (own !== undefined) own.isShared = true;
      if (local !== "" && !this.scope.vars.has(local))
        throw new SyntaxErr("Exported binding '" + local + "' needs to refer to a top-level declared variable.", n.pos);
    };
    for (const s of program.list) {
      if (isTypeOnly(s)) continue;
      if (s.kind === K.ExportDefault) exported("default", "", s);
      else if (s.kind === K.ExportAll && s.has(F.Shorthand)) exported(s.raw, "", s, true);
      else if (s.kind === K.ExportNamed) for (const spec of s.list) exported(spec.raw, s.has(F.From) ? "" : spec.str, spec, true);
      else if (s.kind === K.ExportDecl && s.a!.kind === K.Var) eachName(s.a!, name => exported(name.str, "", name));
      else if (s.kind === K.ExportDecl && !isTypeScript) exported(s.a!.a!.str, "", s);
    }
  }

  /** `export default T`, where `T` is a type. */
  private eraseExportedType(s: Node, program: Node): void {
    const name = s.a!.str;
    const namesType = program.list.map(unwrapExport).some(it => (it.kind >= K.TypeAlias || it.kind === K.Empty) && it.str === name);
    if (s.a!.kind === K.Ident && namesType && !this.scope.vars.has(name)) s.flags |= F.Declare | F.TypeOnly;
  }

  program(n: Node): void {
    const f = this.func;
    this.hoist(n);
    this.declareAll(n.list, true);
    if (f.role === Role.Module) {
      this.exports(n);
      const plain = new Set<string>();
      for (const s of n.list) {
        const it = s.kind === K.For ? s.a : s;
        if (it?.kind === K.Var && it.op !== T.Using && !it.has(F.Declare)) eachName(it, name => void plain.add(name.str));
      }
      for (const v of f.scope.vars.values()) v.captured ||= v.isShared || !plain.has(v.name) || f.scope.functions.some(fn => fn.str === v.name);
      if (f.origin.isTypeScript()) for (const s of n.list) if (s.kind === K.ExportDefault) this.eraseExportedType(s, n);
    }
    if (f.role === Role.Script) {
      for (const v of f.scope.vars.values()) if (v.members === null) f.outside.lexicals.push(v);
      for (const v of f.outside.lexicals) f.scope.vars.delete(v.name);
    }
    if (isDebugged(f.origin.source)) this.showAll(n.pos);
    if ((f.role === Role.Module || f.origin.source.hasResult) && f.origin.isRelaxed()) this.statementsOfFile(n.list);
    else this.statements(n.list);
    for (const v of f.outside.lexicals) {
      if (!f.outside.blockFunctionNames.delete(v.name)) continue;
      for (const s of this.unit.scopes) if (s.func === f && s.vars.has(v.name)) s.vars.get(v.name)!.hoistsToVar = false;
    }
  }
}

/** The scopes around a direct eval, as the compiler saw them. */
export function staticScopes(scope: Scope | null): StaticScope | null {
  stackGuard();
  if (scope === null || scope.info.kind === ScopeKind.Global) return null;
  if (scope.info.origin !== null) return scope.info.origin;
  const parent = staticScopes(scope.parent);
  const s = new StaticScope(scope.info.kind, parent, parent?.func ?? null);
  s.allCaptured = true;
  s.adopt(scope.info);
  for (let i = 0; i < scope.info.names.length; i++) {
    const v = s.declare(scope.info.names[i], scope.info.kinds[i]);
    v.index = i;
    v.readyAt = 2147483647;
  }
  s.mayBeSingle = (scope.info.aboutOrigin & 2) !== 0;
  s.isSingle = (scope.info.aboutOrigin & 4) !== 0;
  if (scope.info.aboutOrigin === 0) return s;
  s.more().place = scope.info.placeOfOrigin;
  return (scope.info.origin = s);
}

export function analyze(program: Node, role: Role, origin: Origin, outer: StaticScope | null): FuncInfo {
  const top = new FuncInfo(program, role, origin, new Unit(), outer, "");
  origin.top = top;
  top.isStrict = program.has(F.Strict);
  top.scope.isVarScope = !top.declaresOutside();
  if (covering.isOn || origin.source.coverage !== null) coverProgram(top, role === Role.Script && origin.isRelaxed());
  const analyzer = new Analyzer(top);
  analyzer.program(program);
  analyzer.finish();
  top.unit.putInOrder();
  noteRead(origin.text);
  return top;
}

/** Of the texts that have been read last. Those of others rest. */
const awake: Names[] = [];
let oldest = 0;
asCache(() => {
  for (const names of awake.splice(0)) names.rest();
});

function noteRead(text: Text): void {
  if (!text.isChecked || text.isPartlyKnown) return;
  text.trim();
  if (text.length > 65536) return text.names.startOver();
  if (awake.includes(text.names)) return;
  if (awake.length < 32) return void awake.push(text.names);
  awake[(oldest = (oldest + 1) & 31)].rest();
  awake[oldest] = text.names;
}

/** For a function whose body was skipped. */
export function analyzeBody(f: FuncInfo): void {
  fillIn(f.origin.text, f.node);
  f.unit = new Unit();
  f.body = f.scope = new StaticScope(ScopeKind.Block, f.outer, f);
  f.scope.isVarScope = true;
  if (f.origin.source.coverage !== null) coverBody(f, f.origin.source.coverage);
  const analyzer = new Analyzer(f);
  analyzer.functionBody();
  analyzer.finish();
  f.unit.putInOrder();
  noteRead(f.origin.text);
}
