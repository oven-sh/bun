"use on demand";
"use among threads";
import { type Bytes, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec, pinned, reversePart } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import type { Func } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { type FromFrom, astNodeNodeFrom, nodeAncestors, nodeAsFunc, nodeFromTyTypeNode } from "../../ast/node.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import type { TypeNode } from "../../ast/ty.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../ast/walk.ts";
import type { CxBase, Report } from "../../context.ts";
import type { IntoFixFirstFix, IntoFixIntoFix } from "../../fix.ts";
import type { Message } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, DeclarationTag } from "../../semantic/index.ts";
import { Position, Span } from "../../span.ts";
import { type TokensToken, tokensAfter } from "../../tokens/index.ts";
import { asFunction } from "../ast-utils.ts";
import { isSequenceRoot } from "../estree-compat.ts";
import { graphemes } from "../string-utils.ts";
import { isPattern } from "./estree.ts";
import { BinOp, FLAGS_TYPE_ONLY, PropKind, UnOp } from "../../../sema/hir.ts";

/**
 * typescript-eslint's `getThisExpression`: the `this` that a chain of member accesses and calls
 * starts with, as in `this.a[b]().c`.
 */
export function getThisExpression(e: Expr): Expr | null {
  let at = e;
  for (;;) {
    const kind = at.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Call:
        expr = kind.value.callee();
        break;
      case ExprKindTag.This:
        return at;
      case ExprKindTag.Dot:
        expr = kind.obj;
        break;
      case ExprKindTag.Index:
        expr = kind.obj;
        break;
      default:
        return null;
    }
    at = expr;
  }
}

/**
 * typescript-eslint's `getStringLength`: the number of characters as a reader counts them, which is the number of
 * grapheme clusters.
 */
export function getStringLength(value: Bytes): usize {
  if (value.every(x => x >= 32 && x <= 127)) return value.length;
  const iterator = pinned(graphemes(value));
  let count = 0;
  while (iterator.next() !== null) count++;
  return count;
}

/** typescript-eslint's `isUndefinedIdentifier`. */
export function isUndefinedIdentifier(e: Expr): boolean {
  return e.isIdent("undefined");
}

/**
 * typescript-eslint's `isNodeEqual`: both are `this`, the same identifier, literals with the same
 * value, or member accesses whose objects and properties are equal in this sense.
 *
 * As upstream, `a.b` equals `a[b]`, and `a.b` equals `a?.b` where neither is its whole chain. Two regular expressions
 * are never equal, and neither are two `a.#b` or two `ChainExpression`s, which is what a whole optional chain is.
 */
export function isNodeEqual(a: Expr, b: Expr): boolean {
  let a2 = a;
  let b2 = b;
  for (;;) {
    if (a2.isChainRoot() || b2.isChainRoot()) return false;
    const kind = a2.kind();
    const kind2 = b2.kind();
    let lhs: Expr;
    let lhs2: Expr;
    matched: {
      let a: Expr;
      let name: Ident;
      let b: Expr;
      let index: Expr;
      arm: {
        switch (kind.kind) {
          case ExprKindTag.This:
            if (kind2.kind === ExprKindTag.This) return true;
            break;
          case ExprKindTag.Null:
            if (kind2.kind === ExprKindTag.Null) return true;
            break;
          case ExprKindTag.True:
            if (kind2.kind === ExprKindTag.True) return true;
            break;
          case ExprKindTag.False:
            if (kind2.kind === ExprKindTag.False) return true;
            break;
          case ExprKindTag.Ident:
            if (kind2.kind === ExprKindTag.Ident) return kind.value.eq2(kind2.value);
            break;
          case ExprKindTag.String:
            if (kind2.kind === ExprKindTag.String) return kind.value.eq2(kind2.value);
            break;
          case ExprKindTag.BigInt:
            if (kind2.kind === ExprKindTag.BigInt) return kind.value.eq2(kind2.value);
            break;
          case ExprKindTag.Number:
            if (kind2.kind === ExprKindTag.Number) {
              const a = kind.value;
              const b = kind2.value;
              return a === b;
            }
            break;
          case ExprKindTag.Dot:
            if (kind2.kind === ExprKindTag.Dot) {
              const { obj: a, name } = kind;
              const { obj: b, name: other } = kind2;
              if (startsWithText(name.bytes(), "#") || startsWithText(other.bytes(), "#") || !name.name.eq2(other.name)) return false;
              lhs = a;
              lhs2 = b;
              break matched;
            }
            if (kind2.kind === ExprKindTag.Index) {
              const { obj: a2, name: name2 } = kind;
              const { obj: b2, index: index2 } = kind2;
              a = a2;
              name = name2;
              b = b2;
              index = index2;
              break arm;
            }
            break;
          case ExprKindTag.Index:
            if (kind2.kind === ExprKindTag.Index) {
              const { obj: a, index } = kind;
              const b = kind2.obj;
              if (!isNodeEqual(index, kind2.index)) return false;
              lhs = a;
              lhs2 = b;
              break matched;
            }
            if (kind2.kind === ExprKindTag.Dot) {
              const { obj: a2, index: index2 } = kind;
              const { obj: b2, name: name2 } = kind2;
              a = a2;
              name = name2;
              b = b2;
              index = index2;
              break arm;
            }
            break;
        }
        return false;
      }
      if (index.asIdent()?.eq2(name.name) !== true) return false;
      lhs = a;
      lhs2 = b;
    }
    a2 = lhs;
    b2 = lhs2;
  }
}

/**
 * typescript-eslint's `isTypeImport`: true if the declaration is `import type { A }`, `import type A`,
 * `import type * as A`, `import { type A }` or `import type A = require()`.
 */
export function isTypeImport(declaration: Declaration): boolean {
  switch (declaration.kind) {
    case DeclarationTag.ImportDefault:
      return declaration.value.isTypeOnly();
    case DeclarationTag.ImportNamespace:
      return declaration.value.isTypeOnly();
    case DeclarationTag.ImportSpec: {
      const specifier = declaration.value;
      return specifier.isTypeOnly() || specifier.import().isTypeOnly();
    }
    case DeclarationTag.ImportEquals: {
      const import_ = declaration.value;
      return (import_.flags() & FLAGS_TYPE_ONLY) !== 0;
    }
    default:
      return false;
  }
}

/**
 * typescript-eslint's `isAssignee`: true if `e` is written to or deleted. It's the left side of an assignment, the
 * operand of `delete`, `++` or `--`, an element or the rest of an array pattern, or inside `!`, `as`, `<T>` or
 * `satisfies` in one of these positions.
 *
 * As upstream, a value in an object pattern isn't an assignee, except in `({ a: e }) = b`, where the parentheses make
 * it an `ObjectExpression`. Neither is the left side of a default in a pattern, or of a `for`-`in` or `for`-`of`.
 * Upstream receives a `MemberExpression`, so for a whole optional chain, whose parent is the `ChainExpression`, the
 * answer is `false`.
 */
export function isAssignee(e: Expr): boolean {
  let node = e;
  for (;;) {
    if (node.isChainRoot()) return false;
    const parent = node.parent();
    let expr: Expr;
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      switch (kind.kind) {
        case ExprKindTag.Assign:
          return kind.target.eq2(node) && !isPattern(parent2);
        case ExprKindTag.Unary:
          switch (kind.op) {
            case UnOp.Delete:
            case UnOp.PreInc:
            case UnOp.PreDec:
            case UnOp.PostInc:
            case UnOp.PostDec:
              return true;
            default:
              return false;
          }
          break;
        case ExprKindTag.Array:
        case ExprKindTag.Spread:
          return isPattern(parent2);
        case ExprKindTag.NonNull:
        case ExprKindTag.As:
        case ExprKindTag.AsConst:
        case ExprKindTag.Satisfies:
          expr = parent2;
          break;
        default:
          return false;
      }
    } else if (parent.kind === NodeKind.Prop) {
      const prop = parent.value;
      const propParent = prop.parent();
      if (propParent.kind !== NodeKind.Expr) return false;
      const object = propParent.value;
      if (prop.isJsxAttribute() || prop.value()?.eq2(node) !== true) return false;
      // A `RestElement` or a `SpreadElement`.
      const kind = prop.kind() === PropKind.Spread;
      const isRest = isPattern(object);
      if (kind) return isRest;
      if (!kind && isRest) return false;
      expr = object;
    } else {
      // A `Property` of an `ObjectPattern`.
      return false;
    }
    node = expr;
  }
}

/**
 * typescript-eslint's `isConditionalTest`: true if only `e`'s truthiness matters. It's the test of an `if`, a loop or
 * a conditional expression, possibly through `&&`, `||`, `??`, `!`, a branch of a conditional expression or the last
 * operand of a comma.
 */
export function isConditionalTest(e: Expr): boolean {
  let node = e;
  for (;;) {
    const parent = node.parent();
    let expr: Expr;
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      switch (kind.kind) {
        case ExprKindTag.Binary:
          if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
            expr = parent2;
            break;
          }
          if (kind.op === BinOp.Comma) {
            if (kind.right.eq2(node) && isSequenceRoot(parent2)) {
              expr = parent2;
              break;
            }
          }
          return false;
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Not) {
            expr = parent2;
            break;
          }
          return false;
        case ExprKindTag.Cond:
          if (kind.test.eq2(node)) return true;
          expr = parent2;
          break;
        default:
          return false;
      }
    } else {
      if (parent.kind === NodeKind.Stmt) {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === StmtKindTag.DoWhile || kind.kind === StmtKindTag.If || kind.kind === StmtKindTag.While) {
          return kind.test.eq2(node);
        }
        if (kind.kind === StmtKindTag.For) {
          const test = kind.test;
          return test !== null && test.eq2(node);
        }
        return false;
      }
      return false;
    }
    node = expr;
  }
}

/**
 * typescript-eslint's `getParentFunctionNode`: the innermost function around the node, not the node itself. Static
 * blocks, signatures and function types don't count.
 */
export function getParentFunctionNode<U extends FromFrom>(node: U): Func | null {
  const iterator = pinned(nodeAncestors(astNodeNodeFrom(node)));
  let found: Func | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const node = nodeAsFunc(next);
    const func = node !== null ? asFunction(node) : null;
    if (func !== null) {
      found = func;
      break;
    }
  }
  return found;
}

/**
 * typescript-eslint's `getTextWithParentheses`: `e`'s text with the innermost pair of parentheses around it, if there
 * is one.
 */
export function getTextWithParentheses(e: Expr): Bytes {
  const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(e.parens());
  const left = ref.value;
  if (left.length > 0) ref.value = subarray(left, 1);
  return slice(e.file, left.length > 0 ? left[0] : e.span());
}

/**
 * typescript-eslint's `getAwaitTokenRemovalRange`: from the start of the `await` token to the
 * start of the token or the comment after it.
 */
export function getAwaitTokenRemovalRange_SpanSpan(file: File, awaitToken: Span): Span {
  const token = awaitToken.span();
  const next = tokensAfter(file, token).withComments().next();
  return Span.new(token.start, next !== null ? next.raw.start : token.end);
}

/**
 * typescript-eslint's `getAwaitTokenRemovalRange`: from the start of the `await` token to the
 * start of the token or the comment after it.
 */
export function getAwaitTokenRemovalRange(file: File, awaitToken: TokensToken): Span {
  const token = awaitToken.span();
  const next = tokensAfter(file, token).withComments().next();
  return Span.new(token.start, next !== null ? next.raw.start : token.end);
}

/** The `fixOrSuggest` of typescript-eslint's `getFixOrSuggest`. */
export const enum FixOrSuggest {
  Fix,
  None,
  Suggest,
}

/**
 * typescript-eslint's `getFixOrSuggest`: adds `fix` to `report` as its fix, as a suggestion with
 * the message `message`, or not at all.
 *
 * ```ignore
 * let report = cx.report(node, PREFER_RECORD);
 * get_fix_or_suggest(report, FixOrSuggest::Suggest, PREFER_RECORD_SUGGESTION, |fixer| ..);
 * ```
 */
export function getFixOrSuggest<F extends IntoFixIntoFix & IntoFixFirstFix>(
  report: Pinned<Report>,
  fixOrSuggest: FixOrSuggest,
  message: Message,
  fix: (a: File) => F,
): Report {
  "use inline";
  return getFixOrSuggestWith(report, fixOrSuggest, message, [], fix);
}

/** typescript-eslint's `getFixOrSuggest`, for a suggestion whose message has `{{placeholders}}`. */
function getFixOrSuggestWith<F extends IntoFixIntoFix & IntoFixFirstFix>(
  report: Pinned<Report>,
  fixOrSuggest: FixOrSuggest,
  message: Message,
  data: Lasting<[string, Bytes][]>,
  fix: (a: File) => F,
): Report {
  let reportLives = true;
  try {
    switch (fixOrSuggest) {
      case FixOrSuggest.Fix:
        reportLives = false;
        return report.fix(fix);
      case FixOrSuggest.None:
        reportLives = false;
        return report.moved();
      default:
        reportLives = false;
        return report.suggestWith(message, data, fix);
    }
  } finally {
    if (reportLives) report.drop();
  }
}

/**
 * `context.report({ loc: { start: { line: 0, column: 0 }, end: { line: 0, column: 0 } }, messageId })`. tsgolint
 * reports the start of the file.
 */
export function reportAtLineZero<U extends { report(at: Span, message: Message): Report; readonly base: Pinned<CxBase> }>(
  cx: Pinned<U>,
  message: Message,
): void {
  const report = pinned(cx.report(Span.empty(0), message));
  let reportLives = true;
  try {
    if (!cx.base.file.language.isOxlint) {
      const lineZero = new Position(0, 0);
      reportLives = false;
      report.startAt(lineZero).endAt(lineZero).drop();
      return;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

/**
 * typescript-eslint's `forEachChildESTree`: calls `callback` with the node and then with all its descendants, in
 * source order, until it returns `Some`, which becomes the result.
 *
 * The nodes are this AST's nodes. One ESTree node can be two here: an `Expr` or a `Stmt`, and the `Func` or the
 * `Class` in it.
 */
export function forEachChildEstree(node: TypeNode, callback: (a: Node) => true | null): true | null {
  const stack = pinned(new Vec<Node>(256));
  stack.push(nodeFromTyTypeNode(node));
  while (stack.length > 0) {
    const current = stack.pop();
    if (callback(current) !== null) return true;
    const first = stack.length;
    nodeForEachChild(current, child => {
      stack.push(child);
    });
    reversePart(stack.room, first, stack.length);
  }
  return null;
}
