"use on demand";
"use among threads";
import { pinned, roomy } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove } from "../../fix.ts";
import { couldBeAsiHazard, getInnerExpression, isMethodCall, isNewExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const RESPONSE_BIT: u32 = bitOfName("Response");
const STRINGIFY_BIT: u32 = bitOfName("stringify");

/** Enforces the use of `Response.json()` over `new Response(JSON.stringify())`. */
export class PreferResponseStaticJson implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-response-static-json", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): PreferResponseStaticJson {
    return new PreferResponseStaticJson();
  }

  start(file: File): true | null {
    return (mentionsBit(file, RESPONSE_BIT) && mentionsBit(file, STRINGIFY_BIT)) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferResponseStaticJson>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.New) return;
    const newExpr = kind.value;
    if (!isNewExpression(newExpr, ["Response"], 1, null)) return;
    const argumentExpr = newExpr.args().first(Expr);
    if (argumentExpr === null) return;
    const innerExpression = getInnerExpression(argumentExpr);
    const expr2 = !innerExpression.isChainRoot() ? innerExpression : null;
    const callExpr = expr2 !== null ? expr2.asCall() : null;
    if (callExpr === null) return;
    const dataExpr = callExpr.args().first(Expr);
    if (!(dataExpr !== null && dataExpr.tag() !== ExprTag.Spread)) return;
    if (!isMethodCall(callExpr, ["JSON"], ["stringify"], 1, 1)) return;
    const gone = pinned(
      cx.report(callExpr.callee().outerSpan(), PREFER_RESPONSE_STATIC_JSON).suggest(SUGGESTION, fixer => {
        const span = e.span();
        const callee = newExpr.callee();
        const fix = pinned(roomy<Pinned<Fix>>(7));
        fix.push(pinned(fixerInsertAfter(fixer, getInnerExpression(callee), ".json")));
        const newKeywordEnd = (span.start + 3) >>> 0;
        const calleeStart = callee.outerSpan().start;
        if (commentsIn(fixer, Span.new(newKeywordEnd, calleeStart)).sizeHint()[0] > 0) {
          fix.push(pinned(fixerInsertBefore(fixer, span, "( ")));
          fix.push(pinned(fixerRemove(fixer, Span.new(span.start, (newKeywordEnd + 1) >>> 0))));
          fix.push(pinned(fixerInsertAfter(fixer, span, ")")));
        } else {
          fix.push(pinned(fixerRemove(fixer, Span.new(span.start, calleeStart))));
        }
        const dataSpan = dataExpr.outerSpan();
        const stringifyCallSpan = argumentExpr.outerSpan();
        fix.push(pinned(fixerRemove(fixer, Span.new(stringifyCallSpan.start, dataSpan.start))));
        fix.push(pinned(fixerRemove(fixer, Span.new(dataSpan.end, stringifyCallSpan.end))));
        // `(Response)` could continue the previous line.
        if (!e.isParenthesized() && (callee.isParenthesized() || callee.tag() !== ExprTag.Ident) && couldBeAsiHazard(e))
          fix.push(pinned(fixerInsertBefore(fixer, span, ";")));
        return fix;
      }),
    );
    gone.drop();
  }
}

const PREFER_RESPONSE_STATIC_JSON: Message = Message.new("", "Prefer using `Response.json(\xe2\x80\xa6)` over `JSON.stringify()`.");
const SUGGESTION: Message = Message.new("", "Replace `new Response(JSON.stringify(...))` with `Response.json(...)`");
