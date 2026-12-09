"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { NOTHING, bytesNear, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { Case, type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { getStaticPropertyName, isSpecificMemberAccess } from "../../utils/ast-utils.ts";
import { isGlobalByName } from "../../utils/oxlint.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { BinOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const NA_N_BIT: u32 = bitOfName("NaN");

/** Require calls to `isNaN()` when checking for `NaN`. */
export class UseIsnan implements Value {
  constructor(
    readonly enforceForSwitchCase: boolean,
    readonly enforceForIndexOf: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("use-isnan", Kind.Problem).getHasSuggestions().recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withBinaries([BinOp.Lt, BinOp.Le, BinOp.Gt, BinOp.Ge, BinOp.EqEq, BinOp.NotEq, BinOp.EqEqEq, BinOp.NotEqEq])
      .withStmts([StmtTag.Switch])
      .methodCalls(["indexOf", "lastIndexOf"]);
  }

  checkBinaryExpression(e: Expr, cx: Pinned<Cx<UseIsnan>>): void {
    const binary = e.asBinary();
    if (binary === null) return;
    const [op, left, right] = binary;
    // ESLint reports `NaN == NaN` once. oxlint reports each side.
    const isOxlint = cx.base.file.language.isOxlint;
    if (isComparedNan(left)) UseIsnan.reportComparison(e, op, left, right, cx);
    if (isComparedNan(right) && (isOxlint || !isComparedNan(left))) UseIsnan.reportComparison(e, op, right, left, cx);
  }

  static reportComparison(e: Expr, op: BinOp, nan: Expr, compared: Expr, cx: Pinned<Cx<UseIsnan>>): void {
    // oxlint points at the `NaN`, with its parentheses.
    const report = !cx.base.file.language.isOxlint
      ? pinned(cx.report(e, COMPARISON_WITH_NAN).hint("Nothing equals NaN, not even NaN."))
      : (cx.base.file.language.isOxlint as boolean) && (op === BinOp.NotEq || op === BinOp.NotEqEq)
        ? pinned(cx.report(nan.outerSpan(), INEQUALITY_WITH_NAN))
        : (cx.base.file.language.isOxlint as boolean) && (op === BinOp.EqEq || op === BinOp.EqEqEq)
          ? pinned(cx.report(nan.outerSpan(), EQUALITY_WITH_NAN))
          : pinned(cx.report(nan.outerSpan(), ORDER_WITH_NAN));
    let reportLives = true;
    try {
      const isFixable = op === BinOp.EqEq || op === BinOp.NotEq || op === BinOp.EqEqEq || op === BinOp.NotEqEq;
      if (!isFixable || isSequence(nan)) return;
      const negates = op === BinOp.NotEq || op === BinOp.NotEqEq;
      // oxlint has a fix instead of suggestions.
      if (cx.base.file.language.isOxlint as boolean) {
        reportLives = false;
        const gone = pinned(
          report.fix((fixer: File): Pinned<Fix> => {
            const call = negates ? letters("!isNaN(") : letters("isNaN(");
            return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(call, slice(fixer, compared.outerSpan()), letters(")")));
          }),
        );
        gone.drop();
        return;
      }
      reportLives = false;
      const report2 = pinned(
        report.suggest(REPLACE_WITH_IS_NAN, (fixer: File): Pinned<Fix> => fixComparison(fixer, e, compared, negates, false)),
      );
      let report2Lives = true;
      try {
        if (op === BinOp.EqEq || op === BinOp.NotEq) {
          report2Lives = false;
          report2
            .suggest(REPLACE_WITH_CASTING_AND_IS_NAN, (fixer: File): Pinned<Fix> => fixComparison(fixer, e, compared, negates, true))
            .drop();
          return;
        }
        return;
      } finally {
        if (report2Lives) report2.drop();
      }
    } finally {
      if (reportLives) report.drop();
    }
  }

  checkSwitchStatement(statement: Stmt, cx: Pinned<Cx<UseIsnan>>): void {
    const statementSwitch = statement.asSwitch();
    if (statementSwitch === null) return;
    const [expr, cases] = statementSwitch;
    if (isComparedNan(expr)) cx.report(cx.base.file.language.isOxlint ? expr.outerSpan() : statement.span(), SWITCH_NAN).drop();
    for (const case_ of cases.each(Case)) {
      const test = case_.test();
      if (test !== null && isComparedNan(test)) {
        cx.report(cx.base.file.language.isOxlint ? test.outerSpan() : case_.span(), CASE_NAN).drop();
      }
    }
  }

  checkCallExpression(e: Expr, cx: Pinned<Cx<UseIsnan>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    const kind = callee.kind();
    let property: Span;
    let isComputed: boolean;
    if (kind.kind === ExprKindTag.Dot) {
      property = kind.name.span();
      isComputed = false;
    } else if (kind.kind === ExprKindTag.Index) {
      property = kind.index.span();
      isComputed = true;
    } else {
      return;
    }
    const property22 = property;
    const isComputed2 = isComputed;
    const cow = getStaticPropertyName(callee);
    const bytes = cow !== null ? cowDeref_U8s(cow) : null;
    let methodName: string;
    let findIndexMethod: string;
    if (bytes !== null && isText(bytes, "indexOf")) {
      methodName = "indexOf";
      findIndexMethod = "findIndex";
    } else if (bytes !== null && isText(bytes, "lastIndexOf")) {
      methodName = "lastIndexOf";
      findIndexMethod = "findLastIndex";
    } else {
      return;
    }
    const findIndexMethod2 = findIndexMethod;
    const args = call.args();
    const first = args.first(Expr);
    if (first === null) return;
    if (args.getLen(Expr) > 2 || !isNanIdentifier(first)) return;
    // oxlint points at the `NaN`, without parentheses.
    const firstKind = first.kind();
    const location = !cx.base.file.language.isOxlint
      ? e.span()
      : firstKind.kind === ExprKindTag.Binary && firstKind.op === BinOp.Comma
        ? firstKind.right.span()
        : first.span();
    const report = pinned(cx.report(location, INDEX_OF_NAN).data("methodName", methodName));
    let reportLives = true;
    try {
      // `arr.findIndex(Number.isNaN)` would lose the side effects of what comes before the `NaN`.
      if (isSequence(first) || args.getLen(Expr) > 1 || cx.base.file.language.isOxlint) return;
      reportLives = false;
      const gone = pinned(
        report.suggestWith(REPLACE_WITH_FIND_INDEX, [["methodName", bytesNear(findIndexMethod2)]], (fixer): [Pinned<Fix>, Pinned<Fix>] => {
          const propertyName = isComputed2 ? `"${findIndexMethod2}"` : findIndexMethod2;
          return [pinned(fixerReplace(fixer, property22, propertyName)), pinned(fixerReplace(fixer, first, "Number.isNaN"))];
        }),
      );
      gone.drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  static new(options: Lasting<Json[]>): UseIsnan {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new UseIsnan(objectBoolOr(options2, "enforceForSwitchCase", true), objectBoolOr(options2, "enforceForIndexOf", false));
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new().withBinaries([
      BinOp.Lt,
      BinOp.Le,
      BinOp.Gt,
      BinOp.Ge,
      BinOp.EqEq,
      BinOp.NotEq,
      BinOp.EqEqEq,
      BinOp.NotEqEq,
    ]);
    if (this.enforceForSwitchCase) on = on.withStmts([StmtTag.Switch]);
    if (this.enforceForIndexOf) on = on.methodCalls(["indexOf", "lastIndexOf"]);
    return on.copy();
  }

  start(file: File): true | null {
    "use inline";
    if (!mentionsBit(file, NA_N_BIT)) return null;
    return true;
  }

  onBinary(e: Expr, cx: Pinned<Cx<UseIsnan>>): void {
    this.checkBinaryExpression(e, cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<UseIsnan>>): void {
    this.checkSwitchStatement(statement, cx);
  }

  onExpr(e: Expr, cx: Pinned<Cx<UseIsnan>>): void {
    this.checkCallExpression(e, cx);
  }
}

const COMPARISON_WITH_NAN: Message = Message.new("comparisonWithNaN", "Use the isNaN function to compare with NaN.");

/** oxlint's messages. */
const INEQUALITY_WITH_NAN: Message = Message.new("comparisonWithNaN", "Checking inequality with NaN will always return true");

const EQUALITY_WITH_NAN: Message = Message.new("comparisonWithNaN", "Checking equality with NaN will always return false");
const ORDER_WITH_NAN: Message = Message.new("comparisonWithNaN", "Comparison with NaN will always return false");

const SWITCH_NAN: Message = Message.new(
  "switchNaN",
  "'switch(NaN)' can never match a case clause. Use Number.isNaN instead of the switch.",
);

const CASE_NAN: Message = Message.new("caseNaN", "'case NaN' can never match. Use Number.isNaN before the switch.");
const INDEX_OF_NAN: Message = Message.new("indexOfNaN", "Array prototype method '{{ methodName }}' cannot find NaN.");
const REPLACE_WITH_IS_NAN: Message = Message.new("replaceWithIsNaN", "Replace with Number.isNaN.");

const REPLACE_WITH_CASTING_AND_IS_NAN: Message = Message.new(
  "replaceWithCastingAndIsNaN",
  "Replace with Number.isNaN and cast to a Number.",
);

const REPLACE_WITH_FIND_INDEX: Message = Message.new("replaceWithFindIndex", "Replace with Array.prototype.{{ methodName }}.");

function isSequence(e: Expr): boolean {
  return e.binaryOp() === BinOp.Comma;
}

/** ESLint's `isNaNIdentifier`: the global `NaN` or `Number.NaN`, or a sequence that ends with it. */
function isNanIdentifier(e: Expr): boolean {
  const kind = e.kind();
  const toCheck = kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma ? kind.right : e;
  const toCheckKind = toCheck.kind();
  if (toCheckKind.kind === ExprKindTag.Ident) {
    const name = toCheckKind.value;
    return name.is("NaN") && isGlobalByName(toCheck);
  }
  if (toCheckKind.kind === ExprKindTag.Dot || toCheckKind.kind === ExprKindTag.Index) {
    const obj = toCheckKind.obj;
    return isSpecificMemberAccess(toCheck, "Number", "NaN") && isGlobalByName(obj);
  }
  return false;
}

/** Replaces the comparison `e` with `Number.isNaN(compared)`. */
function fixComparison(fixer: File, e: Expr, compared: Expr, negates: boolean, casts: boolean): Fix {
  const wraps = isSequence(compared);
  const text = pinned(
    concat(
      negates ? letters("!") : NOTHING,
      casts ? letters("Number.isNaN(Number(") : letters("Number.isNaN("),
      wraps ? letters("(") : NOTHING,
      compared.text(),
      wraps ? letters(")") : NOTHING,
      casts ? letters("))") : letters(")"),
    ),
  );
  return fixerReplace<Expr, Pinned<Buf>>(fixer, e, text);
}

/** `isNanIdentifier` for an operand of a comparison, where oxlint doesn't look at the end of a sequence. */
function isComparedNan(e: Expr): boolean {
  "use inline";
  return isNanIdentifier(e) && !(isSequence(e) && e.file.language.isOxlint);
}
