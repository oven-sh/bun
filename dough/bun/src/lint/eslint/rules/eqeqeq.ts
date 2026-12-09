"use on demand";
"use among threads";
import { bytesNear } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { isCharBoundary } from "../../../../rust/texts.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag, binOpText } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectStr, optionsObject, optionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require the use of `===` and `!==`. */
export class Eqeqeq implements Value {
  constructor(
    readonly isSmart: boolean,
    readonly null_: Null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("eqeqeq", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.EqEq, BinOp.NotEq, BinOp.EqEqEq, BinOp.NotEqEq]).withBinaries(OTHERS);
  }

  check(e: Expr, cx: Pinned<Cx<Eqeqeq>>): void {
    const binary = e.asBinary();
    if (binary === null) return;
    const [op, left, right] = binary;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint doesn't look inside parentheses.
    const all: Lasting<Expr[]> = [left, right];
    const isNull = all.some(x => x.tag() === ExprTag.Null && !(isOxlint && x.isParenthesized()));
    const exprs: Lasting<Expr[]> = [left, right];
    const isTypeof2 = exprs.some(x => isTypeof(x) && !(isOxlint && x.isParenthesized()));
    const literalType2 = isOxlint ? oxlintLiteralType : literalType;
    const areLiteralsOfSameType = literalType2(left) !== null && literalType2(left) === literalType2(right);
    let expected: string;
    matched: {
      switch (op) {
        case BinOp.EqEq:
        case BinOp.NotEq:
          if ((this.isSmart && (isTypeof2 || areLiteralsOfSameType || isNull)) || (isNull && this.null_ !== Null.Always)) return;
          if ((op as BinOp) === BinOp.EqEq) expected = "===";
          else expected = "!==";
          break matched;
        case BinOp.EqEqEq:
        case BinOp.NotEqEq:
          if (isNull && this.null_ === Null.Never) {
            if ((op as BinOp) === BinOp.EqEqEq) expected = "==";
            else expected = "!=";
            break matched;
          }
          break;
      }
      if (isOxlint && isNull && this.null_ === Null.Never) {
        // oxlint reports this for every operator, and expects the operator minus its last character.
        const text = binOpText(op);
        const to = Math.max(text.length - 1, 0);
        expected = 0 <= to && isCharBoundary(text, 0) && isCharBoundary(text, to) ? text.slice(0, to) : "";
        break matched;
      }
      return;
    }
    const expected2 = expected;
    const operator = e.operatorSpan();
    if (operator === null) return;
    const actual = binOpText(op);
    // oxlint reports all of `a === null`, and offers no fix there.
    const isWhole = isOxlint && holdsFor(op, binOp => !(binOp === BinOp.EqEq || binOp === BinOp.NotEq));
    const report = pinned(
      cx
        .report(isWhole ? e.span() : operator, UNEXPECTED)
        .calledWith(e)
        .data("expectedOperator", expected2)
        .data("actualOperator", actual),
    );
    let reportLives = true;
    try {
      if (isWhole) return;
      // oxlint replaces everything between the operands.
      const change = (fixer: File): Pinned<Fix> => {
        if (isOxlint) return pinned(fixerReplace(fixer, left.outerSpan().between(right.outerSpan()), [" ", expected2, " "].join("")));
        return pinned(fixerReplace(fixer, operator, expected2));
      };
      // The change is safe if both sides are known to have the same type.
      if (isTypeof2 || areLiteralsOfSameType) {
        reportLives = false;
        report.fix(change).drop();
        return;
      }
      reportLives = false;
      report
        .suggestWith(
          REPLACE_OPERATOR,
          [
            ["expectedOperator", bytesNear(expected2)],
            ["actualOperator", bytesNear(actual)],
          ],
          change,
        )
        .drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  static new(options: Lasting<Json[]>): Eqeqeq {
    const mode = optionsStr(options, 0) ?? "always";
    const isSmart = mode === "smart";
    const str2 = objectStr(optionsObject(options, 1), "null");
    return new Eqeqeq(
      isSmart,
      mode !== "always"
        ? Null.Ignore
        : str2 !== null && str2 === "never"
          ? Null.Never
          : str2 !== null && str2 === "ignore"
            ? Null.Ignore
            : Null.Always,
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withBinaries([BinOp.EqEq, BinOp.NotEq]);
    if (this.null_ === Null.Never) on = on.withBinaries([BinOp.EqEqEq, BinOp.NotEqEq]);
    if (this.null_ === Null.Never && file.language.isOxlint) on = on.withBinaries(OTHERS);
    return on.copy();
  }

  onBinary(e: Expr, cx: Pinned<Cx<Eqeqeq>>): void {
    this.check(e, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const enum Null {
  Always,
  Never,
  Ignore,
}

const UNEXPECTED: Message = Message.new("unexpected", "Expected '{{expectedOperator}}' and instead saw '{{actualOperator}}'.");
const REPLACE_OPERATOR: Message = Message.new("replaceOperator", "Use '{{expectedOperator}}' instead of '{{actualOperator}}'.");

function isTypeof(e: Expr): boolean {
  return e.unaryOp() === UnOp.Typeof;
}

/** Returns `typeof node.value` for ESLint's `Literal`, and for a template without substitutions. */
function literalType(e: Expr): string | null {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.String:
      return "string";
    case ExprKindTag.Template: {
      const template = kind.value;
      if (template.getExprs().isEmpty(Expr)) return "string";
      break;
    }
    case ExprKindTag.Number:
      return "number";
    case ExprKindTag.True:
    case ExprKindTag.False:
      return "boolean";
    case ExprKindTag.BigInt:
      return "bigint";
    case ExprKindTag.Null:
    case ExprKindTag.Regex:
      return "object";
  }
  return null;
}

/** The kinds of literals that oxlint distinguishes, by syntax. A template can have substitutions. */
function oxlintLiteralType(e: Expr): string | null {
  const kind = e.kind();
  if (e.isParenthesized()) return null;
  switch (kind.kind) {
    case ExprKindTag.Template:
      return "template";
    case ExprKindTag.Null:
      return "null";
    case ExprKindTag.Regex:
      return "regex";
  }
  return literalType(e);
}

const OTHERS: Lasting<BinOp[]> = [
  BinOp.Add,
  BinOp.Sub,
  BinOp.Mul,
  BinOp.Div,
  BinOp.Rem,
  BinOp.Pow,
  BinOp.Shl,
  BinOp.Shr,
  BinOp.UShr,
  BinOp.BitAnd,
  BinOp.BitOr,
  BinOp.BitXor,
  BinOp.Lt,
  BinOp.Le,
  BinOp.Gt,
  BinOp.Ge,
  BinOp.In,
  BinOp.Instanceof,
];
