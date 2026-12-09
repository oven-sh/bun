"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isStringLiteral, isTokenOnSameLine } from "../../utils/ast-utils.ts";
import { BinOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary concatenation of literals or template literals. */
export class NoUselessConcat implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-useless-concat", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.Add]);
  }

  static new(given: Lasting<Json[]>): NoUselessConcat {
    return new NoUselessConcat();
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoUselessConcat>>): void {
    const concatenation = asConcatenation(e);
    if (concatenation === null) return;
    let left = concatenation[0];
    let right = concatenation[1];
    // oxlint doesn't look through parentheses.
    const isOxlint = cx.base.file.language.isOxlint;
    // `foo + "a" + "b"`
    for (;;) {
      const concatenation = asConcatenation(left);
      if (!(concatenation !== null && !(isOxlint && left.isParenthesized()))) break;
      const inner = concatenation[1];
      left = inner;
    }
    for (;;) {
      const concatenation = asConcatenation(right);
      if (!(concatenation !== null && !(isOxlint && right.isParenthesized()))) break;
      const inner = concatenation[0];
      right = inner;
    }
    if (
      isStringLiteral(left) &&
      isStringLiteral(right) &&
      !(isOxlint && left.isParenthesized()) &&
      !(isOxlint && right.isParenthesized()) &&
      isTokenOnSameLine(cx.base.file, left, right)
    ) {
      const operator = e.operatorSpan();
      if (operator !== null) {
        // oxlint points at the two strings.
        const both = Span.new(left.span().start, right.span().end);
        cx.report(isOxlint ? both : operator, UNEXPECTED_CONCAT).drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED_CONCAT: Message = Message.new("unexpectedConcat", "Unexpected string concatenation of literals.");

/** Returns the operands, if `e` is a `+`. */
function asConcatenation(e: Expr): [Expr, Expr] | null {
  "use inline";
  const binary = e.asBinary();
  if (binary !== null && binary[0] === BinOp.Add) {
    const [, left, right] = binary;
    return [left, right];
  }
  return null;
}
