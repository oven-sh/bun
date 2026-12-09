"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, filled, partitionPoint, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { FnBodyKind, type Func, type KeyKind, KeyKindTag, Member, Param } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { body, isDeclarationFile } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { nodeAncestors, nodeParent } from "../../ast/node.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getInnerExpression, isReactHook } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  OfSemanticScope,
  Reference,
  Scope,
  ScopeKind,
  type SemanticSymbol,
  declarationNameSpan,
  newDeclaration,
  nodeScope,
  referenceList,
  scopeTree,
  variables,
} from "../../semantic/index.ts";
import { findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { HAS_KEYWORD_IN_TABLE } from "../../tables.ts";
import { IdMap, IdSet } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { hasModuleSyntax } from "../../utils/oxlint.ts";
import "../../../model/rustc-hash.ts";
import { HashMap, ValuesMut } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, FnKind, PropKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

const OXLINT_ONLY_SCOPES_TABLE: Lasting<StmtTag[]> = [StmtTag.For, StmtTag.ForIn, StmtTag.ForOf, StmtTag.TypeAlias, StmtTag.Interface];

/** Disallow functions that are declared in a scope which does not capture any variables from the outer scope. */
export class ConsistentFunctionScoping implements Value {
  constructor(readonly checkArrowFunctions: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "consistent-function-scoping", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(options: Lasting<Json[]>): ConsistentFunctionScoping {
    "use inline";
    return new ConsistentFunctionScoping(objectBoolOr(optionsObject(options, 0), "checkArrowFunctions", true));
  }

  start(file: File): Pinned<State> | null {
    if (isDeclarationFile(file)) return null;
    return State.default();
  }

  onFunc(func: Func, cx: Pinned<Cx<ConsistentFunctionScoping, Pinned<State>>>): void {
    this.check(func, cx);
  }

  /**
   * Returns the variable `func` is assigned to and the function's expression. Returns `null` if the rule skips the
   * function because of its position or because it has no name.
   */
  bindingAndExpression(func: Func): [Pat | null, Expr | null] | null {
    if (!func.hasBody()) return null;
    const kind = func.kind();
    const owner = func.owner();
    let binding: Pat | null;
    let expression: Expr | null;
    if (kind === FnKind.Decl && owner.kind === NodeKind.Stmt) {
      const declaration = owner.value;
      const parent = declaration.parent();
      if (isTopLevel(parent) || (parent.kind === NodeKind.Func && isIife(parent.value))) return null;
      binding = null;
      expression = null;
    } else {
      if (kind === FnKind.Arrow && owner.kind === NodeKind.Expr && !this.checkArrowFunctions) return null;
      if ((kind === FnKind.Expr || kind === FnKind.Arrow) && owner.kind === NodeKind.Expr) {
        const e = owner.value;
        const parent2 = e.parent();
        matched: {
          switch (parent2.kind) {
            case NodeKind.VarDecl: {
              const declarator = parent2.value;
              if (declarator.pat().tag() === PatTag.Ident) {
                if (isTopLevel(nodeParent(declarator.parent()))) return null;
                binding = declarator.pat();
                expression = e;
                break matched;
              }
              break;
            }
            case NodeKind.Stmt: {
              const parent = parent2.value;
              if (parent.tag() === StmtTag.Return) return null;
              break;
            }
            case NodeKind.Expr: {
              const parent = parent2.value;
              if (!e.isParenthesized()) {
                const tag = parent.tag();
                if ((tag === ExprTag.Call || tag === ExprTag.New) && parent.callee()?.eq2(e) !== true) return null;
              }
              break;
            }
          }
          binding = null;
          expression = e;
        }
      } else {
        return null;
      }
    }
    return binding !== null || func.getName() !== null ? [binding, expression] : null;
  }

  check(func: Func, cx: Pinned<Cx<ConsistentFunctionScoping, Pinned<State>>>): void {
    const self = this;
    const bindingAndExpression = self.bindingAndExpression(func);
    if (bindingAndExpression === null) return;
    const [binding, expression] = bindingAndExpression;
    const ownName = func.getName();
    let name: Bytes;
    let reporterSpan: Span;
    if (binding !== null && func.isArrow()) {
      // The `function` keyword.
      name = binding.text();
      reporterSpan = binding.span();
    } else if (binding !== null && ownName !== null) {
      name = binding.text();
      reporterSpan = ownName.span();
    } else if (binding !== null && ownName === null && expression !== null) {
      name = binding.text();
      reporterSpan = Span.new(expression.span().start, (expression.span().start + 8) >>> 0);
    } else if (binding === null && ownName !== null) {
      name = ownName.bytes();
      reporterSpan = ownName.span();
    } else {
      return;
    }
    const reporterSpan2 = reporterSpan;
    const scope = func.scope();
    if (scope === null) return;
    const iterator = pinned(scope.chain());
    let parentScope: Scope | null = null;
    let count = 0;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!(count++ >= 1)) continue;
      if (next.kind() !== ScopeKind.FunctionExpressionName) {
        parentScope = next;
        break;
      }
    }
    if (parentScope === null) return;
    const symbol: SemanticSymbol | null = binding !== null ? binding.symbol() : func.symbol();
    if (symbol === null) return;
    const file = cx.base.file;
    const symbolScope = scopeOfSymbol(func, symbol, file, cx.state);
    if ((!func.isArrow() && isTopOrModuleBlock(parentScope)) || isTopOrModuleBlock(symbolScope) || isInReactHook(parentScope)) return;
    if (cx.state.captures === null) cx.state.captures = Captures.of(file, it => self.bindingAndExpression(it) !== null);
    const captures = cx.state.captures;
    // A variable declared outside the enclosing function doesn't keep `func` in that function.
    const isInPlainFunction =
      unicornConsistentFunctionScopingFunctionOf(parentScope) !== null &&
      !captures.withEval.contains(parentScope) &&
      !captures.isInOxlintOnlyScope(parentScope, scope.span().start);
    const mustStay = isInPlainFunction
      ? captures.capturesFromParent.contains(scope)
      : isSomeAnd(captures.outermost.get(scope), it => it.all().some(item => !item.eq(symbol) && func.symbol()?.eq(item) !== true));
    if (mustStay) return;
    if (cx.state.withPrivateNames === null) cx.state.withPrivateNames = functionsWithPrivateNames(file);
    if (cx.state.withPrivateNames.contains(scope)) return;
    if (func.isArrow()) {
      if (cx.state.arrowsWithLexicalCapture === null) cx.state.arrowsWithLexicalCapture = arrowsWithLexicalCapture(file);
      if (cx.state.arrowsWithLexicalCapture.contains(func)) return;
    }
    // oxlint puts a function expression's name in the function's own scope.
    const parentScopeSpan: [Span, string] | null =
      expression !== null && binding === null && isValueOfAssignmentOrProperty(expression)
        ? getShortSpanForFnScope(parentScope)
        : expression !== null && binding === null
          ? [reporterSpan2, "function"]
          : getShortSpanForFnScope(symbolScope);
    let report: Pinned<Report>;
    if (parentScopeSpan !== null) {
      const [parent, kind] = parentScopeSpan;
      report = cx
        .report(parent, CONSISTENT_FUNCTION_SCOPING)
        .commentsApplyAt(reporterSpan2)
        .labelsWith(labels => {
          labels.first("Outer scope where this function is defined");
          const text: string = ["This function does not use any variables from the parent ", kind].join("");
          labels.push_2(reporterSpan2, text);
        });
    } else {
      report = pinned(cx.report(reporterSpan2, CONSISTENT_FUNCTION_SCOPING));
    }
    report.data<Bytes>("name", name).drop();
  }
}

const CONSISTENT_FUNCTION_SCOPING: Message = Message.new("", "Function `{{name}}` does not capture any variables from its parent scope");

export class State implements Value {
  constructor(
    /** `arrowsWithLexicalCapture`, computed on first use. */
    public arrowsWithLexicalCapture: Pinned<IdSet<Func>> | null,
    /** True if oxc treats the file as a module. Computed on first use. */
    public isModule: boolean | null,
    /** Caches whether a scope is in strict mode for any other reason. */
    readonly isStrict: Inline<Pinned<IdMap<Scope, boolean>>>,
    /** `Captures.of`, computed on first use. */
    public captures: Pinned<Captures> | null,
    /** `functionsWithPrivateNames`, computed on first use. */
    public withPrivateNames: Pinned<IdSet<Scope>> | null,
  ) {}

  moved(): State {
    return new State(this.arrowsWithLexicalCapture, this.isModule, this.isStrict.moved(), this.captures, this.withPrivateNames);
  }

  static default(): State {
    "use inline";
    return new State(
      /* arrowsWithLexicalCapture */ null,
      /* isModule */ null,
      /* isStrict */ IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      /* captures */ null,
      /* withPrivateNames */ null,
    );
  }
}

/** True for the top level of the file or of a namespace. */
function isTopLevel(statementList: Node): boolean {
  if (statementList.kind === NodeKind.File) return true;
  if (statementList.kind === NodeKind.Stmt) {
    const parent = statementList.value;
    return parent.tag() === StmtTag.Module;
  }
  return false;
}

/** The same for a scope. */
function isTopOrModuleBlock(scope: Scope): boolean {
  const kind = scope.kind();
  if (kind === ScopeKind.Global || kind === ScopeKind.Module || kind === ScopeKind.TsModule) return true;
  if (kind === ScopeKind.Function) {
    if (scope.node().kind === NodeKind.File) return true;
    // CommonJS
    return false;
  }
  return false;
}

/** The function that `scope` belongs to. */
function unicornConsistentFunctionScopingFunctionOf(scope: Scope): Func | null {
  const kind = scope.kind();
  const node = scope.node();
  if (kind === ScopeKind.Function && node.kind === NodeKind.Func) return node.value;
  return null;
}

/** The variable the function is assigned to, and the function's own name. */
function ownSymbols(func: Func): [SemanticSymbol | null, SemanticSymbol | null] {
  const owner = func.owner();
  let variable: SemanticSymbol | null;
  if (owner.kind === NodeKind.Expr) {
    const parent = owner.value.parent();
    if (parent.kind === NodeKind.VarDecl) variable = parent.value.pat().symbol();
    else variable = null;
  } else {
    variable = null;
  }
  return [variable, func.symbol()];
}

/**
 * The part of a function where oxlint looks for references: its parameters and its body, but not its type parameters,
 * its `this` type or its return type.
 */
export class Region implements Value {
  constructor(
    readonly params: Span,
    readonly bodyStart: u32,
  ) {}

  static of(func: Func): Region {
    const first = func.params().first(Param);
    const last = func.params().last(Param);
    const params = first !== null && last !== null ? Span.new(first.span().start, last.span().end) : Span.new(0, 0);
    const body = func.body();
    let bodyStart: u32;
    if (body.kind === FnBodyKind.Expr) {
      bodyStart = body.value.outerSpan().start;
    } else {
      const bodySpan = func.bodySpan();
      bodyStart = bodySpan !== null ? bodySpan.start : 0;
    }
    return new Region(params, bodyStart);
  }

  contains(at: u32): boolean {
    "use inline";
    return at >= this.bodyStart || (at >= this.params.start && at < this.params.end);
  }
}

/** A scope that refers to a variable declared outside it. */
export class Direct implements Value {
  constructor(
    readonly scope: Scope,
    /** The child scope on the current path for which `note` has already recorded the reference. */
    readonly noted: Scope | null,
  ) {}

  withNoted(value: Scope | null): Direct {
    "use inline";
    return new Direct(this.scope, value);
  }
}

/** The outside variables referenced by the functions the rule checks and by the functions nested in them. */
class Captures implements Value {
  constructor(
    readonly regions: Inline<Pinned<IdMap<Scope, Region>>>,
    /** `oxlintOnlyScopes` */
    readonly oxlintOnlyScopes: Inline<Pinned<HashMap<Scope, Pinned<Vec<Span>>, typeof OfSemanticScope>>>,
    /** `outermostCaptures` */
    readonly outermost: Inline<Pinned<IdMap<Scope, Pinned<Vec<SemanticSymbol>>>>>,
    /**
     * The scopes of functions that refer to a variable tied to their parent scope: the variable is declared there, the
     * parent scope also refers to it, or it's the name of the function that owns the parent scope or of the class this
     * function is directly in.
     */
    readonly capturesFromParent: Inline<Pinned<IdSet<Scope>>>,
    /** `scopesWithEval` */
    readonly withEval: Inline<Pinned<IdSet<Scope>>>,
  ) {}

  moved(): Captures {
    return new Captures(
      this.regions.moved(),
      this.oxlintOnlyScopes.moved(),
      this.outermost.moved(),
      this.capturesFromParent.moved(),
      this.withEval.moved(),
    );
  }

  static of(file: File, isChecked: (a: Func) => boolean): Captures {
    const captures = pinned(
      new Captures(
        /* regions */ IdMap.default<Scope, Region>(() => HashMap.default2<u32, Region, typeof ManualsOfU32>(ManualsOfU32)),
        oxlintOnlyScopes(file),
        /* outermost */ IdMap.default<Scope, Pinned<Vec<SemanticSymbol>>>(() =>
          HashMap.default2<u32, Pinned<Vec<SemanticSymbol>>, typeof ManualsOfU32>(ManualsOfU32),
        ),
        /* capturesFromParent */ IdSet.new(),
        scopesWithEval(file),
      ),
    );
    // The scope chain from the global scope to the current one.
    const path = pinned(new Vec<Scope>());
    // `outermost` holds the scopes of checked functions that aren't nested in another checked function.
    // `containsCheckedFunction` marks the scopes that directly contain them.
    const outermost = pinned(new Vec<Scope>());
    const end = scopeTree(file).scopes.length;
    const end2 = scopeTree(file).scopes.length;
    const containsCheckedFunction = pinned(vecOf<boolean>(filled<boolean>(end2, false)));
    // `file.scopes()` lists a scope before the scopes nested in it.
    const end3 = scopeTree(file).scopes.length;
    for (let i = 0; i < end3; i++) {
      const scope = Scope.new(file, i);
      if (outermost.length > 0 && outermost.room[outermost.length - 1].contains(scope)) continue;
      while (path.length > 0 && !path.room[path.length - 1].contains(scope)) if (path.length > 0) path.pop();
      const func = unicornConsistentFunctionScopingFunctionOf(scope);
      if (!(func !== null && isChecked(func))) {
        path.push(scope);
        continue;
      }
      outermost.push(scope);
      const all = path.all();
      for (let i2 = all.length - 1; i2 >= 0; i2--) {
        const scope = all[i2];
        const at = scope.id;
        if (at < containsCheckedFunction.length) containsCheckedFunction.room[at] = true;
        if (isOxlintScope(scope)) break;
      }
    }
    path.length = 0;
    let outermost2 = vecOf<Scope>(outermost.all()).all();
    let current: Scope | null = null;
    // The scopes of those functions and every scope nested in them.
    const inside = pinned(new Vec<Scope>());
    // For each variable, the scopes in `path` that refer to it.
    const direct = pinned(
      IdMap.default<SemanticSymbol, Pinned<Vec<Direct>>>(() =>
        HashMap.default2<u32, Pinned<Vec<Direct>>, typeof ManualsOfU32>(ManualsOfU32),
      ),
    );
    const end4 = scopeTree(file).scopes.length;
    for (let i = 0; i < end4; i++) {
      const scope = Scope.new(file, i);
      while (path.length > 0 && !path.room[path.length - 1].contains(scope)) if (path.length > 0) path.pop();
      path.push(scope);
      const left = outermost2;
      let scope2: Scope | null;
      if (left.length > 0 && left[0].eq2(scope)) {
        outermost2 = subarray(left, 1);
        scope2 = left[0];
      } else {
        scope2 = null;
      }
      current = scope2 ?? current;
      const isInside = current !== null && current.contains(scope);
      if (isInside) {
        inside.push(scope);
        const func = unicornConsistentFunctionScopingFunctionOf(scope);
        if (func !== null) captures.regions.insert(scope, Region.of(func));
      } else {
        if (outermost2.length === 0) break;
        const at = scope.id;
        if (!(at < containsCheckedFunction.length && containsCheckedFunction.room[at] === true)) continue;
      }
      const inIt = referenceList(scope.file).inScopeAsVisited(scope.id);
      const list = referenceList(scope.file).all.all();
      for (const item of inIt) {
        const reference = new Reference(scope.file, list[item]);
        const it = reference.symbol();
        if (!(it !== null && !it.scope().eq2(scope) && isOxlintReference(reference, it))) continue;
        const at = reference.ident().start;
        const entries = direct.getOrInsertWith(it, () => {
          return new Vec<Direct>(64);
        });
        while (entries.length > 0 && !entries.room[entries.length - 1].scope.contains(scope)) if (entries.length > 0) entries.pop();
        if (isInside && !isJsxTagName(reference)) captures.noteReference(path.all(), entries.all(), it, at);
        const isNew = entries.length === 0 || !entries.room[entries.length - 1].scope.eq2(scope);
        if (isNew && !captures.isInOxlintOnlyScope(scope, at)) entries.push(new Direct(scope, null));
      }
    }
    captures.outermost.become(outermostCaptures(inside.all(), captures.regions));
    return captures.moved();
  }

  /** True if the position `at`, which is directly in `scope`, is in a nested scope that only oxlint has. */
  isInOxlintOnlyScope(this: Pinned<Captures>, scope: Scope, at: u32): boolean {
    const spans = this.oxlintOnlyScopes.lookUp(scope);
    if (spans === undefined) return false;
    const after = partitionPoint(spans.room, 0, spans.length, it => it.start <= at);
    let span: Span | null;
    if (after >= 1) {
      const at = after - 1;
      span = at < spans.length ? spans.room[at] : null;
    } else {
      span = null;
    }
    return span !== null && at < span.end;
  }

  /**
   * Records that `inner` refers at `at` to `symbol`, which is tied to `inner`'s parent scope. Returns true if it was
   * recorded, or if there's nothing to record because `inner` isn't the scope of a tracked function.
   */
  note(this: Pinned<Captures>, inner: Scope, symbol: SemanticSymbol, at: u32): boolean {
    const region = this.regions.get(inner);
    const func = unicornConsistentFunctionScopingFunctionOf(inner);
    if (!(region !== null && func !== null)) return true;
    if (!region.contains(at)) return false;
    const [partsSymbol, symbol2] = ownSymbols(func);
    if (
      (symbol === null || partsSymbol === null ? symbol === null && partsSymbol === null : symbol.eq(partsSymbol)) ||
      (symbol === null || symbol2 === null ? symbol === null && symbol2 === null : symbol.eq(symbol2))
    )
      return false;
    this.capturesFromParent.insert(inner);
    return true;
  }

  /** `entries` are the scopes in `path` that refer to `symbol`. The last scope in `path` refers to it at `at`. */
  noteReference(this: Pinned<Captures>, path: Lasting<Scope[]>, entries: Lasting<Direct[]>, symbol: SemanticSymbol, at: u32): void {
    const inScopeOfDeclaration = scopeIn(path, symbol.scope());
    const file = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const symbolFile = symbol.file;
    const symbolVariable = symbol.variable();
    const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
    let found: Declaration | null = null;
    for (const decl of decls) {
      found = newDeclaration(symbolFile, decl);
      break;
    }
    let inNamedScope: Scope | null;
    if (found !== null && found.kind === DeclarationTag.Fn) {
      const func = found.value;
      const outer = func.scope();
      inNamedScope = outer !== null ? scopeIn(path, outer) : null;
    } else if (found !== null && found.kind === DeclarationTag.Class) {
      const class_ = found.value;
      const outer = class_.scope();
      const scope = outer !== null ? scopeIn(path, outer) : null;
      inNamedScope = scope !== null ? scopeIn(path, scope) : null;
    } else {
      inNamedScope = null;
    }
    for (const inner of [inScopeOfDeclaration, inNamedScope] as const) {
      if (inner === null) continue;
      this.note(inner, symbol, at);
    }
    for (let i = entries.length - 1; i >= 0; i--) {
      // `null` means it's the last scope in `path`.
      const inner = scopeIn(path, entries[i].scope);
      if (inner === null) continue;
      // Then it's already recorded for the outer entries too.
      const noted = entries[i].noted;
      if (noted !== null && noted.eq2(inner)) break;
      if (this.note(inner, symbol, at)) entries[i] = entries[i].withNoted(inner);
    }
  }
}

/** oxlint has no scope for a function expression's name or a field's initializer. */
function isOxlintScope(scope: Scope): boolean {
  const kind = scope.kind();
  return !(kind === ScopeKind.FunctionExpressionName || kind === ScopeKind.ClassFieldInitializer);
}

/**
 * Returns the scope in `path` that's directly in `outer`, going by oxlint's scopes. `path` runs from the global scope
 * inwards.
 */
function scopeIn(path: Lasting<Scope[]>, outer: Scope): Scope | null {
  const after = partitionPoint(path, 0, path.length, it => it.contains(outer));
  let scope: Scope | null;
  if (after >= 1) {
    const at = after - 1;
    scope = at < path.length ? path[at] : null;
  } else {
    scope = null;
  }
  if (!(scope !== null && scope.eq2(outer))) return null;
  if (after > path.length) return null;
  let found: Scope | null = null;
  for (let i = after; i < path.length; i++) {
    const scope = path[i];
    if (isOxlintScope(scope)) {
      found = scope;
      break;
    }
  }
  return found;
}

/** The scopes that contain an `eval(..)`. */
function scopesWithEval(file: File): IdSet<Scope> {
  const found = pinned(IdSet.new<Scope>());
  const eval_ = findName(file, "eval");
  if (eval_ === null) return found.moved();
  const path = pinned(new Vec<Scope>());
  const end = scopeTree(file).scopes.length;
  for (let i = 0; i < end; i++) {
    const scope = Scope.new(file, i);
    while (path.length > 0 && !path.room[path.length - 1].contains(scope)) if (path.length > 0) path.pop();
    path.push(scope);
    const inIt = referenceList(scope.file).inScopeAsVisited(scope.id);
    const all = referenceList(scope.file).all.all();
    if (
      inIt.some(x => {
        const it = new Reference(scope.file, all[x]);
        return it.getName().eq2(eval_) && isCalled(it);
      })
    ) {
      const scopes = path.all();
      for (let i2 = scopes.length - 1; i2 >= 0; i2--) {
        // If a scope is already in the set, so are its ancestors.
        if (!found.insert(scopes[i2])) break;
      }
    }
  }
  return found.moved();
}

/** True for the `eval` in `eval(..)` or `(eval)(..)`. */
function isCalled(reference: Reference): boolean {
  const expr = reference.expr();
  if (expr === null) return false;
  const iterator = nodeAncestors({ kind: NodeKind.Expr, value: expr });
  const iterator2 = pinned(nodeAncestors({ kind: NodeKind.Expr, value: expr }));
  let found: Node | null = null;
  for (let it = iterator2.next(); it !== null; it = iterator2.next()) {
    if (it.kind === NodeKind.Expr) {
      switch (it.value.tag()) {
        case ExprTag.As:
        case ExprTag.AsConst:
        case ExprTag.Satisfies:
        case ExprTag.NonNull:
        case ExprTag.Instantiation:
          continue;
      }
    }
    found = it;
    break;
  }
  if (found !== null && found.kind === NodeKind.Expr) {
    const parent = found.value;
    const it = parent.asCall();
    if (it !== null && !it.isOptional() && getInnerExpression(it.callee()).eq2(expr)) return true;
  }
  return false;
}

/** True if oxlint has this reference and takes it into account. */
function isOxlintReference(reference: Reference, referenced: SemanticSymbol): boolean {
  return !referenced.isImplicitArguments() && !reference.isJsxPragma() && !isImport(referenced);
}

function isJsxTagName(reference: Reference): boolean {
  "use inline";
  const node = reference.node();
  if (node.kind === NodeKind.Expr && node.value.isJsxTagName()) return true;
  return false;
}

/** `for (let ..` or `for (const ..`, which has a scope here too. */
function declaresInHead(statement: Stmt): boolean {
  const kind = statement.kind();
  const head =
    kind.kind === StmtKindTag.For ? kind.init : kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf ? kind.left : null;
  const list = head !== null ? head.asVar() : null;
  const varDecl = list !== null ? list.first(VarDecl) : null;
  return varDecl !== null && varDecl.varKind() !== VarKind.Var;
}

/**
 * Maps a function's scope to the statements directly in it that have a scope only in oxlint, in source order.
 * Statements nested in another such statement are dropped.
 */
function oxlintOnlyScopes(file: File): HashMap<Scope, Pinned<Vec<Span>>, typeof OfSemanticScope> {
  const found = pinned(HashMap.default2<Scope, Pinned<Vec<Span>>, typeof OfSemanticScope>(OfSemanticScope));
  for (const tag of OXLINT_ONLY_SCOPES_TABLE) {
    for (const item of file.stmtsOf(tag)) {
      const statement = Stmt.fromRaw(file, item);
      if (statement.parent().kind === NodeKind.File || declaresInHead(statement)) continue;
      const scope = nodeScope({ kind: NodeKind.Stmt, value: statement });
      if (unicornConsistentFunctionScopingFunctionOf(scope) !== null) {
        const spans = found.getOrInsertWith(scope, () => new Vec<Span>());
        spans.push(statement.span());
      }
    }
  }
  const all = found.rows.values.all();
  const iterator: Pinned<ValuesMut<Scope, Pinned<Vec<Span>>, Pinned<Vec<Span>>>> = new ValuesMut<
    Scope,
    Pinned<Vec<Span>>,
    Pinned<Vec<Span>>
  >(all);
  for (;;) {
    const left = iterator.inner;
    if (left.length > 0) iterator.inner = subarray(left, 1);
    if (left.length === 0) break;
    const spans = left[0];
    sortSliceUnstableByKey(spans.all(), it => it.start, u32Cmp);
    let end: u32 = 0;
    spans.retain(it => {
      const isOutermost = it.start >= end;
      if (isOutermost) end = it.end;
      return isOutermost;
    });
  }
  return found.moved();
}

/** Maps a scope to the private names used in it and their positions. */
function privateReferences(file: File): IdMap<Scope, Pinned<Vec<[Name, u32]>>> {
  const found = pinned(
    IdMap.default<Scope, Pinned<Vec<[Name, u32]>>>(() =>
      HashMap.default2<u32, Pinned<Vec<[Name, u32]>>, typeof ManualsOfU32>(ManualsOfU32),
    ),
  );
  if (!file.hasClasses() || !containsChar(file.hir.text, ch("#"))) return found.moved();
  const all = file.exprsOf(ExprTag.Dot);
  const exprsOf = file.exprsOf(ExprTag.PrivateIdentifier);
  for (const item of all) {
    const usage = groupedExpr(file, item);
    if (!usage.isPrivateMember()) continue;
    const kind = usage.kind();
    let name: Name;
    if (kind.kind === ExprKindTag.Dot) name = kind.name.name;
    else if (kind.kind === ExprKindTag.PrivateIdentifier) name = kind.value;
    else continue;
    const scope = nodeScope({ kind: NodeKind.Expr, value: usage });
    const reference = usage.span().start;
    found
      .getOrInsertWith(scope, () => {
        return new Vec<[Name, u32]>();
      })
      .push([name, reference]);
  }
  for (const item of exprsOf) {
    const usage = groupedExpr(file, item);
    const kind = usage.kind();
    let name: Name;
    if (kind.kind === ExprKindTag.Dot) name = kind.name.name;
    else if (kind.kind === ExprKindTag.PrivateIdentifier) name = kind.value;
    else continue;
    const scope = nodeScope({ kind: NodeKind.Expr, value: usage });
    const reference = usage.span().start;
    found
      .getOrInsertWith(scope, () => {
        return new Vec<[Name, u32]>();
      })
      .push([name, reference]);
  }
  return found.moved();
}

/**
 * The scopes of functions that use a class's private name and are directly in that class, or directly in something
 * that's directly in it.
 */
function functionsWithPrivateNames(file: File): IdSet<Scope> {
  const found = pinned(IdSet.new<Scope>());
  const references = pinned(privateReferences(file));
  if (references.isEmpty()) return found.moved();
  // For each private name, the scopes of the classes in `path` that declare it, and where their bodies start.
  const declaring = pinned(HashMap.default2<Name, Pinned<Vec<[Scope, u32]>>, typeof OfNameName>(OfNameName));
  // The scope chain from the global scope to the current one.
  const path = pinned(new Vec<Scope>());
  const end = scopeTree(file).scopes.length;
  for (let i = 0; i < end; i++) {
    const scope = Scope.new(file, i);
    while (path.length > 0 && !path.room[path.length - 1].contains(scope)) if (path.length > 0) path.pop();
    path.push(scope);
    const node = scope.node();
    if (node.kind === NodeKind.Class) {
      const class_ = node.value;
      const bodyStart = class_.bodySpan().start;
      for (const member of class_.members().each(Member)) {
        const key = member.key();
        const keyKind: KeyKind | null = key !== null ? key.kind : null;
        if (keyKind !== null && keyKind.kind === KeyKindTag.Private) {
          const name = keyKind.value;
          const classes = declaring.getOrInsertWith(name, () => new Vec<[Scope, u32]>(64));
          while (classes.length > 0 && !classes.room[classes.length - 1][0].contains(scope)) if (classes.length > 0) classes.pop();
          classes.push([scope, bodyStart]);
        }
      }
    }
    const names = references.get(scope);
    const all: Lasting<Pinned<Vec<[Name, u32]>>[]> = names !== null ? [names] : [];
    for (const part of all) {
      const names = part.all();
      for (const [name, at] of names) {
        const classes = declaring.lookUp(name);
        if (classes === undefined) continue;
        while (classes.length > 0 && !classes.room[classes.length - 1][0].contains(scope)) if (classes.length > 0) classes.pop();
        // A class's heritage is in its scope but not in its body.
        const scopes = classes.all();
        let scope2: [Scope, u32] | null = null;
        for (let i2 = scopes.length - 1; i2 >= 0; i2--) {
          const scope = scopes[i2];
          if (scope[1] <= at) {
            scope2 = scope;
            break;
          }
        }
        if (scope2 === null) continue;
        const classScope = scope2[0];
        let outer = classScope;
        for (;;) {
          const inner = scopeIn(path.all(), outer);
          if (inner === null) break;
          const func = unicornConsistentFunctionScopingFunctionOf(inner);
          if (func !== null && Region.of(func).contains(at)) found.insert(inner);
          // A function would move out of its parent scope, and then further out of any class scopes.
          if (outer.kind() !== ScopeKind.Class) break;
          outer = inner;
        }
      }
    }
  }
  return found.moved();
}

function addOutermost(list: Pinned<Vec<SemanticSymbol>>, symbol: SemanticSymbol): void {
  if (!list.all().some(other => other.eq(symbol))) {
    const all = list.all();
    list.insert(
      positionFrom(0, all.length, i => {
        const it = all[i];
        return !it.scope().eq2(symbol.scope()) && symbol.scope().contains(it.scope());
      }) ?? list.length,
      symbol,
    );
    list.truncate(3);
  }
}

/**
 * Maps the scope of each function in `scopes` to the variables declared outside it that are referenced in its
 * `Region` or in a scope nested there. Three are enough to tell whether one of them isn't one of two given
 * variables, because if a variable is declared outside a scope, so is every variable declared further out. In
 * `scopes`, a scope comes before all the scopes nested in it.
 */
function outermostCaptures(scopes: Lasting<Scope[]>, regions: Pinned<IdMap<Scope, Region>>): IdMap<Scope, Pinned<Vec<SemanticSymbol>>> {
  const capturesByFunction = pinned(
    IdMap.default<Scope, Pinned<Vec<SemanticSymbol>>>(() =>
      HashMap.default2<u32, Pinned<Vec<SemanticSymbol>>, typeof ManualsOfU32>(ManualsOfU32),
    ),
  );
  // For a scope, the outside variables that its nested scopes refer to: all of them, and those in the function's
  // region.
  const fromInside = pinned(IdMap.default_2<Scope, [Pinned<Vec<SemanticSymbol>>, Pinned<Vec<SemanticSymbol>>]>());
  for (let i = scopes.length - 1; i >= 0; i--) {
    const scope = scopes[i];
    const [all, inRegion]: [Pinned<Vec<SemanticSymbol>>, Pinned<Vec<SemanticSymbol>>] = fromInside.removeScope(scope) ?? [
      pinned(new Vec<SemanticSymbol>(64)),
      pinned(new Vec<SemanticSymbol>(64)),
    ];
    const region = regions.get(scope);
    const inIt = referenceList(scope.file).inScopeAsVisited(scope.id);
    const list = referenceList(scope.file).all.all();
    for (const item of inIt) {
      const reference = new Reference(scope.file, list[item]);
      const it = reference.symbol();
      if (!(it !== null && !it.scope().eq2(scope) && isOxlintReference(reference, it) && !isJsxTagName(reference))) continue;
      addOutermost(all, it);
      if (region !== null && region.contains(reference.ident().start)) addOutermost(inRegion, it);
    }
    if (region !== null) capturesByFunction.insert(scope, inRegion);
    const parent = scope.parent();
    if (!(parent !== null && all.length !== 0)) continue;
    const isInRegion = regions.get(parent)?.contains(scope.span().start) === true;
    const to = fromInside.ids.getOrInsertWithVec(parent.id, (): [Pinned<Vec<SemanticSymbol>>, Pinned<Vec<SemanticSymbol>>] => {
      return [new Vec<SemanticSymbol>(64), new Vec<SemanticSymbol>(64)];
    });
    const [allOfParent, inRegionOfParent] = aimed<[Pinned<Vec<SemanticSymbol>>, Pinned<Vec<SemanticSymbol>>]>(to);
    for (const referenced of all.all()) {
      if (!!referenced.scope().eq2(parent)) continue;
      addOutermost(allOfParent, referenced);
      if (isInRegion) addOutermost(inRegionOfParent, referenced);
    }
  }
  return capturesByFunction.moved();
}

/**
 * The scope where oxc puts `symbol`, which is `func`'s name or the variable it's assigned to. In sloppy JavaScript a
 * plain function declared in a block is also a variable of the enclosing function (Annex B.3.2.1). oxc moves it there
 * unless an earlier declaration there has the same name.
 */
function scopeOfSymbol(func: Func, symbol: SemanticSymbol, file: File, state: Pinned<State>): Scope {
  const scope = symbol.scope();
  const varScope = scope.variableScope();
  const name = func.getName();
  if (!(name !== null && func.kind() === FnKind.Decl && !scope.eq2(varScope))) return scope;
  if (func.isAsync() || func.isGenerator() || !file.isJs || isStrictMode(scope, file, state)) return scope;
  const it = varScope.getName(name.name);
  let holds: boolean;
  if (it !== null) {
    const file = it.file;
    const variable = it.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    holds = all.some(x => {
      const it = newDeclaration(file, x);
      const span = declarationNameSpan(it);
      return span !== null && span.start < name.span().start;
    });
  } else {
    holds = false;
  }
  if (holds) return scope;
  return varScope;
}

function isStrictMode(scope: Scope, file: File, state: Pinned<State>): boolean {
  if (state.isModule === null) {
    const path = file.path;
    state.isModule =
      (path.length >= 4 &&
        path[path.length - 4] === ch(".") &&
        path[path.length - 3] === ch("m") &&
        path[path.length - 2] === ch("j") &&
        path[path.length - 1] === ch("s")) ||
      (!(
        path.length >= 4 &&
        path[path.length - 4] === ch(".") &&
        path[path.length - 3] === ch("c") &&
        path[path.length - 2] === ch("j") &&
        path[path.length - 1] === ch("s")
      ) &&
        hasModuleSyntax(file));
  }
  const isModule = state.isModule;
  if (isModule) return true;
  const visitedScopes = pinned(new Vec<Scope>(96));
  let answer: boolean = false;
  const iterator = pinned(scope.chain());
  for (let scope = iterator.iteratorNext(); scope !== null; scope = iterator.iteratorNext()) {
    const known = state.isStrict.getBoolean(scope);
    if (known !== null) {
      answer = known;
      break;
    }
    visitedScopes.push(scope);
    const kind = scope.kind();
    const node = scope.node();
    if (kind === ScopeKind.Class) {
      answer = true;
    } else if (node.kind === NodeKind.Func) {
      const func = node.value;
      const statements = func.bodyStatements();
      if (statements !== null) {
        let found: boolean = false;
        for (const stmt of statements.each(Stmt)) {
          const directive = stmt.directive();
          if (directive === null) break;
          if (isText(directive, "use strict")) {
            found = true;
            break;
          }
        }
        answer = found;
      } else {
        answer = false;
      }
    } else if (node.kind === NodeKind.File) {
      const file = node.value;
      const statements = body(file);
      let found: boolean = false;
      for (const statement of statements.each(Stmt)) {
        const directive = statement.directive();
        if (directive === null) break;
        if (isText(directive, "use strict")) {
          found = true;
          break;
        }
      }
      answer = found;
    } else {
      answer = false;
    }
    if (answer) break;
  }
  for (const visitedScope of visitedScopes.all()) state.isStrict.insert(visitedScope, answer);
  return answer;
}

/** `(function () { .. })()` */
function isIife(func: Func): boolean {
  const owner = func.owner();
  if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    const parent = e.parent();
    if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Call && parent.value.callee()?.eq2(e) === true) return true;
  }
  return false;
}

/**
 * `parentScope` is the scope that contains the function. True if it belongs to a function that's an argument of a
 * hook.
 */
function isInReactHook(parentScope: Scope): boolean {
  const kind = parentScope.kind();
  const node = parentScope.node();
  if (!(kind === ScopeKind.Function && node.kind === NodeKind.Func)) return false;
  const outer = node.value;
  const owner = outer.owner();
  if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    let isParenthesized = !e.isParenthesized();
    if (isParenthesized) {
      const parent = e.parent();
      done2: {
        if (parent.kind === NodeKind.Expr) {
          const call = parent.value;
          const call2 = call.asCall();
          if (call2 !== null && isReactHook(call2.callee())) {
            isParenthesized = true;
            break done2;
          }
        }
        isParenthesized = false;
      }
    }
    if (isParenthesized) return true;
  }
  return false;
}

function isImport(symbol: SemanticSymbol): boolean {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
  let found: Declaration | null = null;
  for (const decl of decls) {
    found = newDeclaration(symbolFile, decl);
    break;
  }
  if (
    found !== null &&
    (found.kind === DeclarationTag.ImportDefault ||
      found.kind === DeclarationTag.ImportNamespace ||
      found.kind === DeclarationTag.ImportSpec ||
      found.kind === DeclarationTag.ImportEquals)
  )
    return true;
  return false;
}

/** `a = e`, `{ a: e }` */
function isValueOfAssignmentOrProperty(e: Expr): boolean {
  if (!!e.isParenthesized()) return false;
  const parent = e.parent();
  const holds =
    parent.kind === NodeKind.Expr
      ? parent.value.tag() === ExprTag.Assign && !parent.value.isAssignmentTarget()
      : parent.kind === NodeKind.Prop
        ? !parent.value.isJsxAttribute() && parent.value.kind() !== PropKind.Spread
        : false;
  return holds;
}

/** The arrow functions that contain a `this`, `super` or `new.target` that refers to the enclosing context. */
function arrowsWithLexicalCapture(file: File): IdSet<Func> {
  const found = pinned(IdSet.new<Func>());
  // Maps a node to its enclosing function. `Some(None)` means it's in a field initializer, which has its own `this`.
  const owners = pinned(AncestorMemo.default<Func | null, Func | null | undefined>());
  for (const tag of HAS_KEYWORD_IN_TABLE) {
    for (const item of file.exprsOf(tag)) {
      const expr = groupedExpr(file, item);
      if (expr.isJsxTagName()) continue;
      const node: Node = { kind: NodeKind.Expr, value: expr };
      const owner = owners.find_2(node, (child, parent) => {
        if (parent.kind === NodeKind.Func) return parent.value;
        if (parent.kind === NodeKind.Member && child.kind === NodeKind.Expr) {
          const member = parent.value;
          const e = child.value;
          if (member.init()?.eq2(e) === true) return null;
        }
        return undefined;
      });
      let at: Func | null = owner !== undefined ? owner : null;
      // If an arrow is already in the set, so are the arrows around it.
      for (;;) {
        if (!(at !== null && at.isArrow() && found.insert(at))) break;
        const node = at.owner();
        const owner = owners.find_2(node, (child, parent) => {
          if (parent.kind === NodeKind.Func) return parent.value;
          if (parent.kind === NodeKind.Member && child.kind === NodeKind.Expr) {
            const member = parent.value;
            const e = child.value;
            if (member.init()?.eq2(e) === true) return null;
          }
          return undefined;
        });
        at = owner !== undefined ? owner : null;
      }
    }
  }
  return found.moved();
}

/**
 * A short span that represents `scope`: the function's or class's name, or the statement's keyword. Also returns what
 * oxlint calls it.
 */
function getShortSpanForFnScope(scope: Scope): [Span, string] | null {
  // oxlint has no scope for a field's initializer.
  let scope2: Scope;
  if (scope.kind() === ScopeKind.ClassFieldInitializer) {
    const parent = scope.parent();
    if (parent === null) return null;
    scope2 = parent;
  } else {
    scope2 = scope;
  }
  const kind2 = scope2.kind();
  const node = scope2.node();
  let span: Span | null;
  let kind: string;
  if (kind2 === ScopeKind.Function && node.kind === NodeKind.Func && node.value.isArrow()) {
    const func = node.value;
    const owner = func.owner();
    if (owner.kind !== NodeKind.Expr) return null;
    const arrow = owner.value;
    const parent = arrow.parent();
    if (arrow.isParenthesized()) {
      span = null;
    } else if (parent.kind === NodeKind.VarDecl) {
      span = parent.value.pat().span();
    } else if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Assign && !parent.value.isAssignmentTarget()) {
      const parent2 = parent.value;
      const left = parent2.left();
      span = left !== null ? left.span() : null;
    } else {
      span = null;
    }
    kind = "arrow function";
  } else if (kind2 === ScopeKind.Function && node.kind === NodeKind.Func) {
    const func = node.value;
    const name = func.getName();
    span = name !== null ? name.span() : null;
    kind = "function";
  } else if (kind2 === ScopeKind.Class && node.kind === NodeKind.Class) {
    const class_ = node.value;
    const name = class_.getName();
    span = name !== null ? name.span() : null;
    kind = "class";
  } else if (kind2 === ScopeKind.For) {
    span = Span.new(scope2.span().start, (scope2.span().start + 3) >>> 0);
    kind = "for loop";
  } else if (kind2 === ScopeKind.Switch) {
    span = Span.new(scope2.span().start, (scope2.span().start + 6) >>> 0);
    kind = "switch statement";
  } else {
    return null;
  }
  if (span === null) return null;
  return [span, kind];
}
