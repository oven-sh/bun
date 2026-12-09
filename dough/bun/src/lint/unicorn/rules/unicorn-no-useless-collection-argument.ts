"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { NOTHING, bytesNear, cut, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { trimUnicodeWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { getInnerExpression, isNewExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const SET_OR_MAP_ETC_BITS: Lasting<u32[]> = bitsOfNames(["Set", "Map", "WeakSet", "WeakMap"]);

/** Disallow useless values or fallbacks in `Set`, `Map`, `WeakSet`, or `WeakMap`. */
export class NoUselessCollectionArgument implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-useless-collection-argument", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoUselessCollectionArgument {
    return new NoUselessCollectionArgument();
  }

  start(file: File): true | null {
    "use inline";
    return SET_OR_MAP_ETC_BITS.some(x => mentionsBit(file, x)) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUselessCollectionArgument>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.New) return;
    const newExpr = kind.value;
    if (!isNewExpression(newExpr, ["Set", "Map", "WeakSet", "WeakMap"], 1, 1)) return;
    const firstArgExpr = newExpr.args().first(Expr);
    if (!(firstArgExpr !== null && firstArgExpr.tag() !== ExprTag.Spread)) return;
    const firstArgExprInner = getInnerExpression(firstArgExpr);
    // `a ?? []`
    let uselessExpr: Expr;
    const firstArgExprInnerKind = firstArgExprInner.kind();
    let leftOfLogicalExpr: Expr | null;
    if (firstArgExprInnerKind.kind === ExprKindTag.Binary && firstArgExprInnerKind.op === BinOp.Nullish) {
      const left = firstArgExprInnerKind.left;
      uselessExpr = getInnerExpression(firstArgExprInnerKind.right);
      leftOfLogicalExpr = left;
    } else {
      uselessExpr = firstArgExprInner;
      leftOfLogicalExpr = null;
    }
    const leftOfLogicalExpr2 = leftOfLogicalExpr;
    const uselessExprKind = uselessExpr.kind();
    let description: string;
    switch (uselessExprKind.kind) {
      case ExprKindTag.Array: {
        const elements = uselessExprKind.value;
        if (elements.isEmpty(Expr)) {
          description = "empty array";
          break;
        }
        return;
      }
      case ExprKindTag.String:
        if (uselessExprKind.value.bytes().length === 0) {
          description = "empty string";
          break;
        }
        return;
      case ExprKindTag.Null:
        description = "null";
        break;
      case ExprKindTag.Ident: {
        const name = uselessExprKind.value;
        if (name.is("undefined")) {
          description = "undefined";
          break;
        }
        return;
      }
      default:
        return;
    }
    const gone = pinned(
      cx
        .report(uselessExpr, NO_USELESS_COLLECTION_ARGUMENT)
        .data("expr_type", description)
        .suggestWith(NO_USELESS_COLLECTION_ARGUMENT, [["expr_type", bytesNear(description)]], (fixer): Pinned<Fix> => {
          if (leftOfLogicalExpr2 !== null) return removeFallback(fixer, firstArgExpr, firstArgExprInner, leftOfLogicalExpr2);
          return removeArgument(fixer, firstArgExpr);
        }),
    );
    gone.drop();
  }
}

const NO_USELESS_COLLECTION_ARGUMENT: Message = Message.new("", "The {{expr_type}} is useless");

/** Also removes the comma after it. */
function removeArgument(fixer: File, firstArg: Expr): Fix {
  const span = firstArg.outerSpan();
  const afterArg = span.end <= fixer.hir.text.length ? cut(fixer.hir.text, span.end) : NOTHING;
  const trimmed = trimUnicodeWhitespaceStart(afterArg);
  const deleteEnd = startsWithText(trimmed, ",") ? (((span.end + ((afterArg.length - trimmed.length) >>> 0)) >>> 0) + 1) >>> 0 : span.end;
  return fixerRemove(fixer, Span.new(span.start, deleteEnd));
}

function removeFallback(fixer: File, argExpr: Expr, logicalExpr: Expr, left: Expr): Fix {
  const arg = argExpr.outerSpan();
  const logical = logicalExpr.span();
  if (arg.equals(logical)) return fixerRemove(fixer, Span.new(left.outerSpan().end, logical.end));
  // Also remove the parentheses around it.
  const beforeLogical = slice(fixer, Span.new(arg.start, logical.start));
  const afterLogical = slice(fixer, Span.new(logical.end, arg.end));
  let count = 0;
  for (const item of beforeLogical) {
    if (item !== ch("(")) break;
    count++;
  }
  let count2 = 0;
  for (let i = afterLogical.length - 1; i >= 0; i--) {
    if (afterLogical[i] !== ch(")")) break;
    count2++;
  }
  const beforeCleaned = count <= beforeLogical.length ? cut(beforeLogical, count) : NOTHING;
  const to = afterLogical.length - count2;
  const afterCleaned = to <= afterLogical.length ? cut(afterLogical, 0, to) : NOTHING;
  return fixerReplace<Span, Pinned<Buf>>(fixer, arg, concat(beforeCleaned, slice(fixer, left.outerSpan()), afterCleaned));
}
