"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { isListed, listOption } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { getBinaryOperatorPrecedence, getPrecedence } from "../../utils/ast-utils.ts";
import { BinOp, ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow an empty object as the fallback in `...(condition ? value : {})`. */
export class NoUselessSpreadFallback implements Value {
  constructor(readonly ignoreConditionsThatCall: Lasting<Bytes[]>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-useless-spread-fallback", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Cond]);
  }

  ignores(test: Expr): boolean {
    if (this.ignoreConditionsThatCall.length === 0) return false;
    const all = test.file.exprsOf(ExprTag.Call);
    let found: boolean = false;
    for (const item of all) {
      const it = groupedExpr(test.file, item);
      if (test.span().contains(it.span())) {
        const callee2 = it.callee();
        const callee = callee2 !== null ? callee2.asIdent() : null;
        if (callee !== null && isListed(this.ignoreConditionsThatCall, callee.bytes())) {
          found = true;
          break;
        }
      }
    }
    return found;
  }

  static new(options: Lasting<Json[]>): NoUselessSpreadFallback {
    return new NoUselessSpreadFallback(listOption(options, "ignoreConditionsThatCall", []));
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUselessSpreadFallback>>): void {
    // Only spreads into an object literal or JSX attributes. A value spread into an array has to be iterable.
    const parent = e.parent();
    if (!(parent.kind === NodeKind.Prop && parent.value.kind() === PropKind.Spread)) return;
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Cond) return;
    const { test, yes, no } = kind;
    let fallback: Expr | null = null;
    for (const item of [no, yes] as const) {
      if (isEmptyObject(item)) {
        fallback = item;
        break;
      }
    }
    if (fallback === null) return;
    if (this.ignores(test)) return;
    const report = pinned(cx.report(fallback, USELESS_FALLBACK));
    let reportLives = true;
    try {
      if (fallback.eq2(no)) {
        reportLives = false;
        const gone = pinned(
          report.suggest(USE_LOGICAL_AND, (fixer): Pinned<Fix> => {
            const buffer = pinned(operandText(test));
            return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(buffer.bytes(), letters(" && "), operandText(yes).bytes()));
          }),
        );
        gone.drop();
        return;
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

const USELESS_FALLBACK: Message = Message.new(
  "uselessFallback",
  "This empty object is not needed. Spreading `false`, `null` or `undefined` into an object does nothing.",
);

const USE_LOGICAL_AND: Message = Message.new("useLogicalAnd", "Replace the conditional expression with `&&`.");

function isEmptyObject(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Object) {
    const properties = kind.value;
    if (properties.isEmpty(Prop)) return true;
  }
  return false;
}

/** Returns `e`'s text, parenthesized if needed, for use as an operand of `&&`. */
function operandText(e: Expr): Buf {
  if (getPrecedence(e) < getBinaryOperatorPrecedence(BinOp.And)) return concat(letters("("), e.text(), letters(")"));
  return Buf.of(e.text());
}
