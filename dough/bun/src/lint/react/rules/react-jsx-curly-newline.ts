"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertAfter, fixerInsertBefore, fixerRemove } from "../../fix.ts";
import { objectStr, optionsObject, optionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isOnOneLine } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce consistent linebreaks in curly braces in JSX attributes and expressions. */
export class JsxCurlyNewline implements Value {
  constructor(
    readonly multiline: Newlines,
    readonly singleline: Newlines,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-curly-newline", Kind.Layout).withFixable(Fixable.Whitespace);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxCurlyNewline {
    if (optionsStr(options, 0) === "never") return new JsxCurlyNewline(Newlines.Forbid, Newlines.Forbid);
    const rawOption = optionsObject(options, 0);
    const key = "multiline";
    const rawOptionStr = objectStr(rawOption, key);
    const multiline =
      rawOptionStr !== null && rawOptionStr === "require"
        ? Newlines.Require
        : rawOptionStr !== null && rawOptionStr === "forbid"
          ? Newlines.Forbid
          : Newlines.Consistent;
    const key2 = "singleline";
    const str2 = objectStr(rawOption, key2);
    return new JsxCurlyNewline(
      multiline,
      str2 !== null && str2 === "require" ? Newlines.Require : str2 !== null && str2 === "forbid" ? Newlines.Forbid : Newlines.Consistent,
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxCurlyNewline>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const iterator: Pinned<Iter<Prop>> = jsx.attrs().iter();
    const jsxIterator: Pinned<Iter<Expr>> = jsx.children().intoIter();
    for (let next: Prop | null = iterator.next(Prop); next !== null; next = iterator.next(Prop)) {
      const expression: Expr | null = next.value();
      if (expression === null) continue;
      if (expression.tag() !== ExprTag.Spread) {
        const container = expression.jsxContainerSpan();
        if (container !== null) this.validateCurlys(container, expression, cx);
      }
    }
    for (let expression: Expr | null = jsxIterator.next(Expr); expression !== null; expression = jsxIterator.next(Expr)) {
      // A `{...a}` child is a `JSXSpreadChild`.
      if (expression.tag() !== ExprTag.Spread) {
        const container = expression.jsxContainerSpan();
        if (container !== null) this.validateCurlys(container, expression, cx);
      }
    }
  }

  validateCurlys(container: Span, expression: Expr, cx: Pinned<Cx<JsxCurlyNewline>>): void {
    const file = cx.base.file;
    if (this.singleline !== Newlines.Require && isOnOneLine(file, container)) return;
    const leftCurly = Span.new(container.start, (container.start + 1) >>> 0);
    const rightCurly = Span.new(Math.max(container.end - 1, 0), container.end);
    const inside = leftCurly.between(rightCurly);
    // The tokens between the braces belong to the expression and the parentheses around it.
    const tokens = !expression.isMissing() ? expression.outerSpan() : null;
    const afterLeftCurly = tokens !== null ? leftCurly.between(tokens) : inside;
    const beforeRightCurly = tokens !== null ? tokens.between(rightCurly) : inside;
    const hasLeftNewline = !isOnOneLine(file, afterLeftCurly);
    const hasRightNewline = !isOnOneLine(file, beforeRightCurly);
    // A `JSXEmptyExpression` spans everything between the braces.
    const isMultiline = !isOnOneLine(file, tokens !== null ? expression.span() : inside);
    const x = isMultiline ? this.multiline : this.singleline;
    let needsNewlines: boolean;
    switch (x) {
      case Newlines.Forbid:
        needsNewlines = false;
        break;
      case Newlines.Require:
        needsNewlines = true;
        break;
      default:
        needsNewlines = hasLeftNewline;
        break;
    }
    // No fix if there's a comment.
    if (hasLeftNewline && !needsNewlines) {
      const gone = pinned(
        cx
          .report(leftCurly, UNEXPECTED_AFTER)
          .fix(fixer => (trimJsWhitespace(slice(file, afterLeftCurly)).length === 0 ? pinned(fixerRemove(fixer, afterLeftCurly)) : null)),
      );
      gone.drop();
    } else if (!hasLeftNewline && needsNewlines) {
      cx.report(leftCurly, EXPECTED_AFTER)
        .fix(fixer => pinned(fixerInsertAfter(fixer, leftCurly, "\n")))
        .drop();
    }
    if (hasRightNewline && !needsNewlines) {
      const gone = pinned(
        cx
          .report(rightCurly, UNEXPECTED_BEFORE)
          .fix(fixer =>
            trimJsWhitespace(slice(file, beforeRightCurly)).length === 0 ? pinned(fixerRemove(fixer, beforeRightCurly)) : null,
          ),
      );
      gone.drop();
      return;
    }
    if (!hasRightNewline && needsNewlines) {
      cx.report(rightCurly, EXPECTED_BEFORE)
        .fix(fixer => pinned(fixerInsertBefore(fixer, rightCurly, "\n")))
        .drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const enum Newlines {
  Consistent,
  Require,
  Forbid,
}

const EXPECTED_BEFORE: Message = Message.new("expectedBefore", "Expected newline before '}'.");
const EXPECTED_AFTER: Message = Message.new("expectedAfter", "Expected newline after '{'.");
const UNEXPECTED_BEFORE: Message = Message.new("unexpectedBefore", "Unexpected newline before '}'.");
const UNEXPECTED_AFTER: Message = Message.new("unexpectedAfter", "Unexpected newline after '{'.");
