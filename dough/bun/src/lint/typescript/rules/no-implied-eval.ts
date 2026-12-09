"use on demand";
"use among threads";
import { startsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { OfSemanticScopeAndNameName } from "../../../common/manuals.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isReferenceToGlobalFunction } from "../../index.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED, newNodeTags, nodeTagsExprs } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Scope, nodeScope } from "../../semantic/index.ts";
import { TsNode } from "../../types/node.ts";
import { isBuiltinSymbolLike } from "../../types/utils/builtin-symbol-likes.ts";
import { strIncludes } from "../../types/utils/index.ts";
import { query } from "../../../model/lint/ast.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { type NodeRef, SYMBOL_FLAGS_FUNCTION, SYMBOL_FLAGS_METHOD, TYPE_FLAGS_ANY } from "../../../sema/check/services/vocabulary.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const EVAL_LIKE_FUNCTIONS: [string, string, string, string] = ["execScript", "setImmediate", "setInterval", "setTimeout"];

const ENTER_TABLE: Lasting<string[]> = [EVAL_LIKE_FUNCTIONS[0], EVAL_LIKE_FUNCTIONS[1], EVAL_LIKE_FUNCTIONS[2], EVAL_LIKE_FUNCTIONS[3]];

const GLOBAL_CANDIDATES: [string, string, string] = ["global", "globalThis", "window"];

const IS_GLOBAL_CANDIDATE_TABLE: Lasting<string[]> = [GLOBAL_CANDIDATES[0], GLOBAL_CANDIDATES[1], GLOBAL_CANDIDATES[2]];

/** Disallow the use of `eval()`-like functions. */
export class NoImpliedEval implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-implied-eval", Kind.Suggestion)
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED)
      .getRequiresTypes()
      .withExtendsBaseRule("no-implied-eval");
  }

  static get ON(): Pinned<On> {
    return On.new().withEnter(nodeTagsExprs(newNodeTags(), [ExprTag.Call, ExprTag.New]));
  }

  static new(given: Lasting<Json[]>): NoImpliedEval {
    return new NoImpliedEval();
  }

  start(given: File): Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>> | null {
    return HashMap.default2(OfSemanticScopeAndNameName);
  }

  enter(node: Node, cx: Pinned<Cx<NoImpliedEval, Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>>>>): void {
    if (node.kind !== NodeKind.Expr) return;
    const node2 = node.value;
    const kind = node2.kind();
    if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return;
    const call = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    const calleeName = getCalleeName(call.callee(), isOxlint);
    if (calleeName === null) return;
    if (calleeName.is(FUNCTION_CONSTRUCTOR)) {
      const ty = call.callee().ty();
      if (!ty.isUnresolved() && (ty.getSymbol() === null || isBuiltinSymbolLike(ty, "FunctionConstructor", strIncludes))) {
        cx.report(node2, NO_FUNCTION_CONSTRUCTOR).drop();
      }
      return;
    }
    const handler = call.args().first(Expr);
    if (handler === null) return;
    if (!calleeName.isAny(ENTER_TABLE) || isFunction(handler, isOxlint)) return;
    if (isOxlint) {
      // tsgolint asks the checker for the callee's symbol. One that's declared in this file isn't the global.
      const callSymbol = call.callee().tsSymbol();
      let isDeclaredInFile: boolean;
      if (callSymbol !== null) {
        const file = callSymbol.file;
        const declarations = query<Lasting<NodeRef[]>>(file, q => q.declarations(callSymbol.id));
        isDeclaredInFile = declarations.some(x => TsNode.of(file, x).isInLintedFile());
      } else {
        isDeclaredInFile = false;
      }
      if (!isDeclaredInFile) {
        const report = handler.isParenthesized()
          ? pinned(cx.report(handler.outerSpan(), NO_IMPLIED_EVAL_ERROR))
          : pinned(cx.report(handler, NO_IMPLIED_EVAL_ERROR));
        report.claims(node2).drop();
      }
      return;
    }
    if (
      cx.state.getOrInsertWith([nodeScope({ kind: NodeKind.Expr, value: node2 }), calleeName], () =>
        isReferenceToGlobalFunction(calleeName, node2),
      )
    )
      cx.report(handler, NO_IMPLIED_EVAL_ERROR).drop();
  }
}

const NO_FUNCTION_CONSTRUCTOR: Message = Message.new(
  "noFunctionConstructor",
  "Implied eval. Do not use the Function constructor to create functions.",
);

const NO_IMPLIED_EVAL_ERROR: Message = Message.new("noImpliedEvalError", "Implied eval. Consider passing a function.");

const FUNCTION_CONSTRUCTOR: string = "Function";

function isGlobalCandidate(object: Expr): boolean {
  return object.asIdent()?.isAny(IS_GLOBAL_CANDIDATE_TABLE) === true;
}

function getCalleeName(node: Expr, isOxlint: boolean): Name | null {
  const node2 = node.withJsdocCast();
  const kind = node2.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return kind.value;
  }
  if (node2.isChainRoot()) return null;
  switch (kind.kind) {
    case ExprKindTag.Dot: {
      const { obj, name } = kind;
      if (isGlobalCandidate(obj) && !startsWithText(name.bytes(), "#")) return name.name;
      break;
    }
    case ExprKindTag.Index: {
      const { obj, index } = kind;
      if (isGlobalCandidate(obj)) {
        const kind = index.kind();
        if (kind.kind === ExprKindTag.String) {
          // tsgolint only takes a computed member's name from a string literal.
          return kind.value;
        }
        if (kind.kind === ExprKindTag.Ident) {
          const name = kind.value;
          if (!isOxlint) return name;
        }
        // A `ChainExpression` for ESLint.
        return null;
      }
      break;
    }
  }
  return null;
}

function isFunctionType(node: Expr): boolean {
  const ty = node.ty();
  // An `any` could be anything. Upstream treats it as a string.
  const holds =
    ty.isUnresolved() ||
    (node.file.language.hasNoForeignConfig && ty.hasFlags(TYPE_FLAGS_ANY)) ||
    isSomeAnd(ty.getSymbol(), symbol2 => symbol2.hasFlags(SYMBOL_FLAGS_FUNCTION | SYMBOL_FLAGS_METHOD));
  return holds || isBuiltinSymbolLike(ty, FUNCTION_CONSTRUCTOR, strIncludes) || !ty.getCallSignatures().isEmpty();
}

function isBind(node: Expr, isOxlint: boolean): boolean {
  const kind = node.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return kind.value.is("bind");
    case ExprKindTag.Dot: {
      const name = kind.name;
      if (!node.isChainRoot() || (isOxlint && !node.isParenthesized())) return name.name.is("bind");
      break;
    }
    case ExprKindTag.Index: {
      const index = kind.index;
      if (!isOxlint && !node.isChainRoot()) return isBind(index, isOxlint);
      break;
    }
  }
  return false;
}

function isFunction(node: Expr, isOxlint: boolean): boolean {
  const node2 = node.withJsdocCast();
  const kind = node2.kind();
  switch (kind.kind) {
    case ExprKindTag.Fn:
      return true;
    case ExprKindTag.String:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
    case ExprKindTag.Regex:
    case ExprKindTag.Template:
      return false;
    case ExprKindTag.Call: {
      const call = kind.value;
      if (isOxlint || !node2.isChainRoot()) return isBind(call.callee(), isOxlint) || isFunctionType(node2);
      break;
    }
  }
  return isFunctionType(node2);
}
