"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { Expr } from "../../ast/expr.ts";
import { mayHaveMissingExprs } from "../../ast/reach.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow sparse arrays. */
export class NoSparseArrays implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-sparse-arrays", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Array]);
  }

  static new(given: Lasting<Json[]>): NoSparseArrays {
    return new NoSparseArrays();
  }

  start(file: File): true | null {
    return mayHaveMissingExprs(file) || null;
  }

  onExpr(array: Expr, cx: Pinned<Cx<NoSparseArrays>>): void {
    const elements = array.asArray();
    if (elements === null) return;
    if (!elements.some(Expr, element => element.isMissing()) || isAssignmentTarget(array)) return;
    // oxlint reports an array once, at the first hole's comma. With ten or more holes it reports the whole array,
    // or just the array's start if the array is long.
    const isOxlint = cx.base.file.language.isOxlint;
    let count = 0;
    for (const element of elements.each(Expr)) {
      if (!element.isMissing()) continue;
      count++;
    }
    if (isOxlint && count >= 10) {
      const span = array.span();
      let location: Span;
      let label: string;
      if (span.len() < 50) {
        location = span;
        label = "the array here";
      } else {
        location = Span.empty(span.start);
        label = "the array starting here";
      }
      cx.report(location, UNEXPECTED_COMMAS).data<usize>("count", count).firstLabel_2(label).drop();
      return;
    }
    const text = cx.base.file.hir.text;
    // After the `[` or the previous comma.
    let at: u32 = (array.span().start + 1) >>> 0;
    const all = pinned(new Vec<u32>());
    for (const element of elements.each(Expr)) {
      const isHole = element.isMissing();
      const comma = skipTrivia(text, isHole ? at : element.outerSpan().end);
      at = (comma + 1) >>> 0;
      if (!isHole) continue;
      all.push(comma);
    }
    let commasOfHoles = all.all();
    if (isOxlint) {
      const left = commasOfHoles;
      if (left.length > 0) commasOfHoles = subarray(left, 1);
      if (left.length > 0) {
        const first = left[0];
        const gone = pinned(
          cx.report(Span.empty(first), UNEXPECTED_COMMA).labelsWith(labels => {
            labels.first("unexpected comma");
            for (const comma of commasOfHoles) labels.push(Span.empty(comma), "unexpected comma");
          }),
        );
        gone.drop();
      }
      return;
    }
    for (const comma of commasOfHoles) {
      cx.report(Span.new(comma, (comma + 1) >>> 0), UNEXPECTED_SPARSE_ARRAY)
        .hint("The extra comma leaves a hole. Remove it, or write undefined.")
        .drop();
    }
  }
}

const UNEXPECTED_SPARSE_ARRAY: Message = Message.new("unexpectedSparseArray", "Unexpected comma in middle of array.");

/** oxlint's messages. */
const UNEXPECTED_COMMA: Message = Message.new("unexpectedSparseArray", "Unexpected comma in middle of array");

const UNEXPECTED_COMMAS: Message = Message.new("unexpectedSparseArray", "{{count}} unexpected commas in middle of array");
