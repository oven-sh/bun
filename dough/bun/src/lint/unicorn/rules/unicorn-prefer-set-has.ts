"use on demand";
"use among threads";
import { isSomeAnd, unreachable } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { ExportSpec } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { body } from "../../ast/index.ts";
import { type Ident, type Name, OfNameName } from "../../ast/name.ts";
import { nodeAsExpr, nodeEq, nodeSpan } from "../../ast/node.ts";
import { Stmt, StmtKindTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerReplace, fixerReplace2 } from "../../fix.ts";
import { getInnerExpression, getMemberExpr, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { Chain, ExprTag, FnKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer `Set#has()` over `Array#includes()` when checking for existence or non-existence. */
export class PreferSetHas implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-set-has", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().varDecls();
  }

  static new(given: Lasting<Json[]>): PreferSetHas {
    return new PreferSetHas();
  }

  start(file: File): Pinned<State> | null {
    return findName(file, "includes") !== null ? State.default() : null;
  }

  onVarDecl(declarator: VarDecl, cx: Pinned<Cx<PreferSetHas, Pinned<State>>>): void {
    unicornPreferSetHasCheck(this, declarator, cx);
  }
}

const PREFER_SET_HAS: Message = Message.new("", "should be a `Set`, and use `.has()` to check existence or non-existence.");

const ARRAY_METHODS_RETURNS_ARRAY: Lasting<string[]> = [
  "concat",
  "copyWithin",
  "fill",
  "filter",
  "flat",
  "flatMap",
  "map",
  "reverse",
  "slice",
  "sort",
  "splice",
  "toReversed",
  "toSorted",
  "toSpliced",
  "with",
];

export class State implements Value {
  constructor(
    /** The names the module exports, computed on first use. */
    public exportedBindings: Pinned<HashSet<Name, typeof OfNameName>> | null,
    readonly nearestLoopOrFunction: Inline<Pinned<AncestorMemo<Node>>>,
  ) {}

  moved(): State {
    return new State(this.exportedBindings, this.nearestLoopOrFunction.moved());
  }

  static default(): State {
    return new State(null, AncestorMemo.default());
  }
}

function isKindOfArrayExpr(e: Expr): boolean {
  const tag = e.tag();
  if (!(tag === ExprTag.Array || tag === ExprTag.New || tag === ExprTag.Call) || e.isParenthesized() || e.isChainRoot()) return false;
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Array:
      return true;
    case ExprKindTag.New: {
      const new_ = kind.value;
      return getInnerExpression(new_.callee()).isIdent("Array");
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      const callee = getMemberExpr(call.callee());
      if (callee === null) return call.callee().isIdent("Array") && !call.callee().isParenthesized();
      if (!(callee.tag() === ExprTag.Dot && !callee.isOptional())) return false;
      const name = staticPropertyName(callee);
      return (
        name !== null &&
        (name.isAny(ARRAY_METHODS_RETURNS_ARRAY) ||
          (name.isAny(["of", "from"]) && isSomeAnd(callee.object(), object2 => getInnerExpression(object2).isIdent("Array"))))
      );
    }
    default:
      return false;
  }
}

/** The `includes` in `name.includes(a)`, if the reference to `name` is in such a call. */
function includesOfCall(reference: Reference, name: Name): Ident | null {
  const ident = reference.expr();
  if (!(ident !== null && !ident.isParenthesized())) return null;
  const it = nodeAsExpr(ident.parent());
  if (!(it !== null && !it.isParenthesized() && !it.isPrivateMember())) return null;
  const kind = it.kind();
  if (kind.kind !== ExprKindTag.Dot) return null;
  const { name: property, chain } = kind;
  const expr = nodeAsExpr(it.parent());
  if (expr === null) return null;
  const call = expr.asCall();
  if (call === null) return null;
  const callee = getMemberExpr(call.callee());
  if (callee === null) return null;
  let holds: boolean = chain !== Chain.Start && call.args().getLen(Expr) === 1 && !call.isOptional();
  if (holds) {
    const args = call.args().first(Expr);
    if (args === null) return null;
    holds = args.tag() !== ExprTag.Spread;
  }
  let holds2 = holds;
  if (holds2) {
    const calleeObject = callee.object();
    if (calleeObject === null) return null;
    const ident = getInnerExpression(calleeObject).asIdent();
    holds2 = ident !== null && ident.eq2(name);
  }
  let isIncludesCall = holds2;
  if (isIncludesCall) {
    const propertyName = staticPropertyName(callee);
    if (propertyName === null) return null;
    isIncludesCall = propertyName.is("includes");
  }
  return isIncludesCall ? property : null;
}

/** The names of `ModuleRecord.exportedBindings`. */
function exportedBindings(file: File): HashSet<Name, typeof OfNameName> {
  const names = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
  for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    switch (kind.kind) {
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        for (const item of export_.items().each(ExportSpec)) {
          const value = item.exported().name;
          names.insert(value);
        }
        continue;
      }
      case StmtKindTag.ExportStar: {
        const alias = kind.alias;
        names.extend2(alias !== null ? alias.name : null);
        continue;
      }
    }
    if (!stmt.isExported() || stmt.isDefaultExport()) continue;
    switch (kind.kind) {
      case StmtKindTag.Var: {
        const declarations = kind.value;
        for (const declaration of declarations.each(VarDecl)) {
          declaration.pat().forEachBinding(it => {
            names.extend2(it.asIdent());
          });
        }
        continue;
      }
      case StmtKindTag.Fn: {
        const func = kind.value;
        const name = func.getName();
        names.extend2(name !== null ? name.name : null);
        continue;
      }
      case StmtKindTag.Class: {
        const class_ = kind.value;
        const name = class_.getName();
        names.extend2(name !== null ? name.name : null);
        continue;
      }
    }
  }
  return names.moved();
}

function unicornPreferSetHasCheck(given: PreferSetHas, declarator: VarDecl, cx: Pinned<Cx<PreferSetHas, Pinned<State>>>): void {
  const init = declarator.init();
  if (!(init !== null && isKindOfArrayExpr(init))) return;
  const name = declarator.pat().asIdent();
  if (!(name !== null && declarator.varKind() !== VarKind.Var)) return;
  const symbol = declarator.pat().symbol();
  if (symbol === null) return;
  // oxlint doesn't count the name in the declaration as a reference.
  const all = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  const found = all.every(item => {
    const it = new Reference(symbol.file, list[item]);
    if (it.node().kind === NodeKind.Pat) return true;
    return includesOfCall(it, name) !== null;
  });
  if (!found) return;
  const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
  const rawReferences = referenceList(symbol.file).all.all();
  const vec = pinned(new Vec<Reference>());
  for (const item of ofVariable) {
    const it = new Reference(symbol.file, rawReferences[item]);
    if (it.node().kind === NodeKind.Pat) continue;
    vec.push(it);
  }
  let firstTwo = vec.all();
  const left = firstTwo;
  if (left.length > 0) firstTwo = subarray(left, 1);
  const only = left.length > 0 ? left[0] : null;
  const left2 = firstTwo;
  if (left2.length > 0) firstTwo = subarray(left2, 1);
  if (only === null) return;
  if (!(only !== null && left2.length > 0)) {
    if (!(only !== null && left2.length === 0)) unreachable();
    // A single use only counts if it can run several times per evaluation of the declaration.
    const repeated = cx.state.nearestLoopOrFunction.find(only.node(), (given, parent) => {
      if (parent.kind === NodeKind.Stmt) {
        const stmt = parent.value;
        if (stmt.isLoop()) return parent;
      }
      if (parent.kind === NodeKind.Func) {
        const func = parent.value;
        if (func.kind() !== FnKind.StaticBlock) return parent;
      }
      return null;
    });
    const root = symbol.scope();
    if (!(repeated !== null && !nodeEq(repeated, root.node()) && root.span().contains(nodeSpan(repeated)))) return;
  }
  const file = cx.base.file;
  if (cx.state.exportedBindings === null) cx.state.exportedBindings = exportedBindings(file);
  const state = fxBuildHasherBuildHasher();
  name.hash2(state);
  if (cx.state.exportedBindings.places.find(state.finish(), i => cx.state.exportedBindings!.all.room[i].eq2(name)) !== null) return;
  const gone = pinned(
    cx.report(declarator, PREFER_SET_HAS).fix(fixer => {
      const span = init.span();
      const last = Span.new(Math.max(span.end - 1, 0), span.end);
      const kind = init.kind();
      let fixes: Pinned<Vec<Pinned<Fix>>>;
      if (kind.kind === ExprKindTag.New) {
        // `new Array(`
        // `Array(`
        fixes = vecOf([
          pinned(fixerReplace(fixer, Span.new((span.start + 4) >>> 0, (span.start + 10) >>> 0), "Set([")),
          pinned(fixerReplace(fixer, last, "])")),
        ]);
      } else {
        if (kind.kind === ExprKindTag.Call && kind.value.callee().tag() === ExprTag.Ident) {
          fixes = vecOf([
            pinned(fixerReplace(fixer, Span.new(span.start, (span.start + 6) >>> 0), "new Set([")),
            pinned(fixerReplace(fixer, last, "])")),
          ]);
        } else {
          fixes = vecOf([pinned(fixerInsertBefore(fixer, span, "new Set(")), pinned(fixerInsertAfter(fixer, span, ")"))]);
        }
      }
      const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      for (const item of ofVariable) {
        const it = new Reference(symbol.file, list[item]);
        if (it.node().kind === NodeKind.Pat) continue;
        const f = (it: Reference): Pinned<Fix> | null => {
          const at = includesOfCall(it, name);
          if (at === null) return null;
          return pinned(fixerReplace2(fixer, at, "has"));
        };
        const fix = f(it);
        if (fix === null) continue;
        fixes.push(fix);
      }
      return fixes;
    }),
  );
  gone.drop();
}
