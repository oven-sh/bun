"use on demand";
"use among threads";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { type Expr, binOpText } from "../../ast/expr.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove } from "../../fix.ts";
import { Kind, Message, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow non-null assertion in locations that may be confusing. */
export class NoConfusingNonNullAssertion implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-confusing-non-null-assertion", Kind.Problem).getHasSuggestions().withPresets(PRESETS_STYLISTIC);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.EqEq, BinOp.EqEqEq, BinOp.In, BinOp.Instanceof]).withExprs([ExprTag.Assign]);
  }

  static new(given: Lasting<Json[]>): NoConfusingNonNullAssertion {
    return new NoConfusingNonNullAssertion();
  }

  start(file: File): true | null {
    "use inline";
    return (!file.isJs && file.hasExprs([ExprTag.NonNull])) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoConfusingNonNullAssertion>>): void {
    "use inline";
    const assign = e.asAssign();
    if (assign !== null && assign[0] === null) {
      const target = assign[1];
      noConfusingNonNullAssertionCheck(e, target, "=", cx);
    }
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoConfusingNonNullAssertion>>): void {
    "use inline";
    const binary2 = e.asBinary();
    if (binary2 !== null) {
      const op = binary2[0];
      noConfusingNonNullAssertionCheck(e, binary2[1], binOpText(op), cx);
    }
  }
}

const CONFUSING_ASSIGN: Message = Message.new(
  "confusingAssign",
  "Confusing combination of non-null assertion and assignment like `a! = b`, which looks very similar to `a != b`.",
);

const CONFUSING_EQUAL: Message = Message.new(
  "confusingEqual",
  "Confusing combination of non-null assertion and equality test like `a! == b`, which looks very similar to `a !== b`.",
);

const CONFUSING_OPERATOR: Message = Message.new(
  "confusingOperator",
  "Confusing combination of non-null assertion and `{{operator}}` operator like `a! {{operator}} b`, which might be misinterpreted as `!(a {{operator}} b)`.",
);

const NOT_NEED_IN_ASSIGN: Message = Message.new(
  "notNeedInAssign",
  "Remove unnecessary non-null assertion (!) in assignment left-hand side.",
);

const NOT_NEED_IN_EQUAL_TEST: Message = Message.new("notNeedInEqualTest", "Remove unnecessary non-null assertion (!) in equality test.");

const NOT_NEED_IN_OPERATOR: Message = Message.new(
  "notNeedInOperator",
  "Remove possibly unnecessary non-null assertion (!) in the left operand of the `{{operator}}` operator.",
);

const WRAP_UP_LEFT: Message = Message.new(
  "wrapUpLeft",
  'Wrap the left-hand side in parentheses to avoid confusion with "{{operator}}" operator.',
);

/** `e`: `left operator ..` */
function noConfusingNonNullAssertionCheck(e: Expr, left: Expr, operator: string, cx: Pinned<Cx<NoConfusingNonNullAssertion>>): void {
  // Only a non-null assertion ends with a `!`. This also finds the one in `1 + two! === 3`.
  const end = left.span().end;
  const at = (end - 1) >>> 0;
  if (!(at < cx.base.file.hir.text.length && cx.base.file.hir.text[at] === ch("!")) || left.isParenthesized()) return;
  // A default value in a destructuring assignment is an `AssignmentPattern`.
  if (operator === "=" && isAssignmentTarget(e)) return;
  const bang = Span.new((end - 1) >>> 0, end);
  const data: [[string, Bytes]] = [["operator", bytesNear(operator)]];
  const wrapUpLeft = (fixer: File): [Pinned<Fix>, Pinned<Fix>] => [
    pinned(fixerInsertBefore(fixer, left, "(")),
    pinned(fixerInsertAfter(fixer, left, ")")),
  ];
  const message = operator === "=" ? CONFUSING_ASSIGN : operator === "==" || operator === "===" ? CONFUSING_EQUAL : CONFUSING_OPERATOR;
  const report = pinned(cx.report(e, message).data("operator", operator));
  let reportLives = true;
  try {
    // `a?.b!` is a `ChainExpression`.
    if (left.tag() !== ExprTag.NonNull || left.isInOptionalChain()) {
      const x = cx.base.file.language.isOxlint && message.id === CONFUSING_EQUAL.id;
      let report2: Pinned<Report>;
      if (x) {
        reportLives = false;
        report2 = report.helpString("Wrap left-hand side in parentheses to avoid putting non-null assertion `!` and `=` together.");
      } else {
        reportLives = false;
        report2 = report;
      }
      report2.suggestWith(WRAP_UP_LEFT, [data[0]], wrapUpLeft).drop();
      return;
    }
    if (operator === "=") {
      reportLives = false;
      report.suggest(NOT_NEED_IN_ASSIGN, fixer => pinned(fixerRemove(fixer, bang))).drop();
    } else if (operator === "==" || operator === "===") {
      reportLives = false;
      report.suggest(NOT_NEED_IN_EQUAL_TEST, fixer => pinned(fixerRemove(fixer, bang))).drop();
    } else {
      reportLives = false;
      const gone = pinned(
        report
          .suggestWith(NOT_NEED_IN_OPERATOR, [data[0]], fixer => pinned(fixerRemove(fixer, bang)))
          .suggestWith(WRAP_UP_LEFT, [data[0]], wrapUpLeft),
      );
      gone.drop();
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}
