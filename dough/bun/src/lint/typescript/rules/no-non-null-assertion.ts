"use on demand";
"use among threads";
import { Vec, partitionPoint, pinned, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerInsertBefore, fixerRemove, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On, PRESETS_STRICT } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { isAssignee } from "../../utils/ts-utils/nodes.ts";
import { type ExprId, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow non-null assertions using the `!` postfix operator. */
export class NoNonNullAssertion implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-non-null-assertion", Kind.Problem).getHasSuggestions().withPresets(PRESETS_STRICT);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.NonNull]);
  }

  static new(given: Lasting<Json[]>): NoNonNullAssertion {
    return new NoNonNullAssertion();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNonNullAssertion>>): void {
    // All but the last `!` of `x!!!`. Each one's parent is another assertion, so there's nothing to suggest.
    const all = e.file.hir.nonNullEnds;
    const x = all.length === 0;
    let ends: Lasting<[ExprId, u32][]>;
    if (x) {
      ends = all;
    } else {
      const first = partitionPoint(all, 0, all.length, (it: [ExprId, u32]): boolean => it[0] < e.id);
      const count = partitionPoint(all, first, all.length, (it: [ExprId, u32]): boolean => it[0] === e.id);
      ends = subarray(all, first, first + count);
    }
    const start = e.span().start;
    for (const end of ends) {
      const inner = Span.new(start, end[1]);
      cx.report(inner, NO_NON_NULL).drop();
    }
    const report = pinned(cx.report(e, NO_NON_NULL));
    let reportLives = true;
    try {
      let isInMember = !e.isParenthesized();
      if (isInMember) {
        const expr2 = nodeAsExpr(e.parent());
        const exprKind = expr2 !== null ? expr2.kind() : null;
        isInMember = exprKind !== null && (exprKind.kind === ExprKindTag.Dot || exprKind.kind === ExprKindTag.Index);
      }
      const x = cx.base.file.language.isOxlint && isInMember;
      let report2: Pinned<Report>;
      if (x) {
        reportLives = false;
        report2 = report.helpString(
          "Consider using the optional chain operator `?.` instead. `x!.y` is equivalent to `x.y` at runtime and will throw if `x` is `null` or `undefined`, but `x?.y` will return `undefined`.",
        );
      } else {
        reportLives = false;
        report2 = report;
      }
      let report2Lives = true;
      try {
        const suggestion = noNonNullAssertionSuggestion(e);
        if (suggestion === null) return;
        const end = e.span().end;
        const operator = Span.new(Math.max(end - 1, 0), end);
        report2Lives = false;
        const gone = pinned(
          report2.suggest(SUGGEST_OPTIONAL_CHAIN, (fixer: File): Pinned<Vec<Pinned<Fix>>> => {
            switch (suggestion) {
              case Suggestion.ReplaceWithOptional:
                return vecOf<Pinned<Fix>>([pinned(fixerReplace(fixer, operator, "?."))]);
              case Suggestion.Remove:
                return vecOf<Pinned<Fix>>([pinned(fixerRemove(fixer, operator))]);
              default: {
                const punctuator = skipTrivia(fixer.hir.text, end);
                return vecOf<Pinned<Fix>>([
                  pinned(fixerRemove(fixer, operator)),
                  pinned(fixerInsertBefore(fixer, Span.empty(punctuator), "?")),
                ]);
              }
            }
          }),
        );
        gone.drop();
        return;
      } finally {
        if (report2Lives) report2.drop();
      }
    } finally {
      if (reportLives) report.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_NON_NULL: Message = Message.new("noNonNull", "Forbidden non-null assertion.");

const SUGGEST_OPTIONAL_CHAIN: Message = Message.new(
  "suggestOptionalChain",
  "Consider using the optional chain operator `?.` instead. This operator includes runtime checks, so it is safer than the compile-only non-null assertion operator.",
);

const enum Suggestion {
  /** `x![y]`, `x!()` */
  ReplaceWithOptional,
  /** `x!.y` */
  MoveBeforeDot,
  /** `x!?.y`, `x!?.[y]`, `x!?.()` */
  Remove,
}

function noNonNullAssertionSuggestion(e: Expr): Suggestion | null {
  const parent = nodeAsExpr(e.parent());
  if (parent === null) return null;
  const kind = parent.kind();
  let isComputed: boolean;
  switch (kind.kind) {
    case ExprKindTag.Dot:
      if (kind.obj.eq2(e) && !isAssignee(parent)) {
        isComputed = false;
        break;
      }
      return null;
    case ExprKindTag.Index:
      if (kind.obj.eq2(e) && !isAssignee(parent)) {
        isComputed = true;
        break;
      }
      return null;
    case ExprKindTag.Call: {
      const call = kind.value;
      if (call.callee().eq2(e)) {
        isComputed = true;
        break;
      }
      return null;
    }
    default:
      return null;
  }
  const isOptional = parent.isOptional();
  return isOptional ? Suggestion.Remove : !isOptional && isComputed ? Suggestion.ReplaceWithOptional : Suggestion.MoveBeforeDot;
}
