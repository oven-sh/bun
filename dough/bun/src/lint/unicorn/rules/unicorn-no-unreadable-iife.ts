"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { FnBodyKind, type Func } from "../../ast/decl.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule disallows IIFEs with a parenthesized arrow function body. */
export class NoUnreadableIife implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-unreadable-iife", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): NoUnreadableIife {
    return new NoUnreadableIife();
  }

  onFunc(func: Func, cx: Pinned<Cx<NoUnreadableIife>>): void {
    const body = func.body();
    if (body.kind === FnBodyKind.Expr) {
      const expression = body.value;
      if (expression.isParenthesized()) {
        const owner = func.owner();
        if (owner.kind === NodeKind.Expr) {
          const callee = owner.value;
          const parent = callee.parent();
          if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Call && parent.value.callee()?.eq2(callee) === true) {
            const parenthesizedSpan = expression.outerSpan();
            const bodySpan = expression.span();
            const gone = pinned(
              cx.report(parenthesizedSpan, NO_UNREADABLE_IIFE).suggest(USE_BLOCK_STATEMENT_BODY, (fixer: File): Pinned<Fix> | null => {
                const room = pinned(commentsIn(fixer, Span.new(parenthesizedSpan.start, bodySpan.start)));
                const hasCommentsAroundBody =
                  room.next() !== null || commentsIn(fixer, Span.new(bodySpan.end, parenthesizedSpan.end)).next() !== null;
                if (hasCommentsAroundBody) return null;
                return fixerReplace<Span, Pinned<Buf>>(
                  fixer,
                  parenthesizedSpan,
                  concat(letters("{ return "), expression.text(), letters("; }")),
                );
              }),
            );
            gone.drop();
          }
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_UNREADABLE_IIFE: Message = Message.new("", "IIFE with parenthesized arrow function body is considered unreadable.");
const USE_BLOCK_STATEMENT_BODY: Message = Message.new("", "Use a block statement body.");
