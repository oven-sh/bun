"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { position } from "../../source.ts";
import { Span } from "../../span.ts";
import { commentsIn, lastToken, tokenAfter } from "../../tokens/index.ts";
import type { Type } from "../../types/ty.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isStartOfExpressionStatement } from "../../utils/ast-utils.ts";
import { needsPrecedingSemicolon } from "../../utils/ts-utils/statement-start.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow using the `delete` operator on array values. */
export class NoArrayDelete implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-array-delete", Kind.Problem)
      .getHasSuggestions()
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Unary]);
  }

  static new(given: Lasting<Json[]>): NoArrayDelete {
    return new NoArrayDelete();
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoArrayDelete>>): void {
    const kind = node.kind();
    if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete)) return;
    const argument = kind.operand;
    const argument2 = argument.withJsdocCast();
    const isOxlint = cx.base.file.language.isOxlint;
    const kind2 = argument2.kind();
    let object: Expr;
    let key: Span;
    let isSequence: boolean;
    switch (kind2.kind) {
      case ExprKindTag.Dot: {
        if (isOxlint) return;
        const { obj, name } = kind2;
        object = obj;
        key = name.span();
        isSequence = false;
        break;
      }
      case ExprKindTag.Index: {
        const { obj, index } = kind2;
        const kind = index.kind();
        const isSequence2 = kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma;
        // tsgolint's output keeps the parentheses of `a[(b, c)]`.
        object = obj;
        key = index.span();
        isSequence = isSequence2 && !(isOxlint && index.isParenthesized());
        break;
      }
      default:
        // tsgolint only looks at `a[b]`.
        return;
    }
    const object2 = object;
    const key2 = key;
    const isSequence22 = isSequence;
    // A `ChainExpression` for ESLint. tsgolint treats `a?.[b]` like `a[b]`.
    if (!isOxlint && argument2.isInOptionalChain()) return;
    if (!isUnderlyingTypeArray(getConstrainedTypeAtLocation(object2))) return;
    // oxlint points at the array.
    const keyword = Span.new(node.span().start, (node.span().start + ("delete".length >>> 0)) >>> 0);
    const report = pinned(
      cx
        .report(isOxlint ? object2.outerSpan() : node.span(), NO_ARRAY_DELETE)
        .commentsApplyAt(keyword)
        .labelsWith(labels => {
          labels.first("This expression evaluates to an array.");
          labels.push(keyword, "");
        }),
    );
    let reportLives = true;
    try {
      if (isOxlint) {
        reportLives = false;
        report.suggestBehaviorChange(USE_SPLICE, [], fixer => useSpliceAsTsgolint(fixer, node, keyword, object2, argument2)).drop();
      } else {
        reportLives = false;
        report
          .suggestBehaviorChange(USE_SPLICE, [], (fixer: File): Pinned<Fix> => useSplice(fixer, node, object2, key2, isSequence22))
          .drop();
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_ARRAY_DELETE: Message = Message.new("noArrayDelete", "Using the `delete` operator with an array expression is unsafe.");
const USE_SPLICE: Message = Message.new("useSplice", "Use `array.splice()` instead.");

function isUnderlyingTypeArray(ty: Type): boolean {
  if (ty.isUnion()) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = true;
    for (let t = iterator.next(); t !== null; t = iterator.next()) {
      if (!(t.isArrayType() || t.isTupleType())) {
        found = false;
        break;
      }
    }
    return found;
  }
  if (ty.isIntersection()) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = false;
    for (let t = iterator.next(); t !== null; t = iterator.next()) {
      if (t.isArrayType() || t.isTupleType()) {
        found = true;
        break;
      }
    }
    return found;
  }
  return ty.isArrayType() || ty.isTupleType();
}

function useSplice(fixer: File, node: Expr, object: Expr, key: Span, isSequence: boolean): Fix {
  const suggestion = pinned(new Buf());
  const indentation = position(fixer, node.span().start).column;
  const iterator = pinned(commentsIn(fixer, node));
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    suggestion.add(comment.text());
    suggestion.push(10);
    suggestion.resize(suggestion.length + indentation, ch(" "));
  }
  suggestion.add(object.text());
  suggestion.addText(isSequence ? ".splice((" : ".splice(");
  suggestion.add(slice(fixer, key));
  suggestion.addText(isSequence ? "), 1)" : ", 1)");
  return fixerReplace<Expr, Pinned<Buf>>(fixer, node, suggestion);
}

/**
 * tsgolint's suggestion: remove the `delete`, turn the `[` into `.splice(` and the `]` into `, 1)`. For `a?.[b]`
 * tsgolint overwrites the `?.` with `.splice(` and keeps the `[`, which doesn't parse. Here the `[` is removed and the
 * `?.` stays. tsgolint also doesn't add the `;` that stops a leading `(` or `[` from continuing the previous line.
 */
function useSpliceAsTsgolint(fixer: File, node: Expr, keyword: Span, object: Expr, argument: Expr): Pinned<Vec<Pinned<Fix>>> | null {
  const first = tokenAfter(fixer, keyword);
  if (first === null) return null;
  const addSemiColon =
    (first.isPunctuator("(") || first.isPunctuator("[")) && isStartOfExpressionStatement(node) && needsPrecedingSemicolon(node);
  const open = tokenAfter(fixer, object.outerSpan());
  if (open === null) return null;
  const close = lastToken(fixer, argument);
  if (close === null) return null;
  const isOptional = open.isPunctuator("?.");
  const call = isOptional ? "?.splice(" : ".splice(";
  const changes = pinned(
    vecOf([
      pinned(fixerReplace(fixer, keyword, addSemiColon ? ";" : "")),
      pinned(fixerReplace(fixer, open, call)),
      pinned(fixerReplace(fixer, close, ", 1)")),
    ]),
  );
  if (isOptional) {
    const at = tokenAfter(fixer, open);
    if (at === null) return null;
    changes.push(pinned(fixerRemove(fixer, at)));
  }
  return changes;
}
