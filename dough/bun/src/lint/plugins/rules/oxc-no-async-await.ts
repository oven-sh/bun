"use on demand";
"use among threads";
import { startsWithText } from "../../../../rust/bytes.ts";
import { letters } from "dough";
import { NodeKind } from "../../../ahead.ts";
import type { Func } from "../../ast/decl.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { findNextTokenWithin } from "../../oxlint/text.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows the use of `async`/`await`. */
export class NoAsyncAwait implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "no-async-await", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): NoAsyncAwait {
    return new NoAsyncAwait();
  }

  onFunc(func: Func, cx: Pinned<Cx<NoAsyncAwait>>): void {
    if (!func.isAsync()) return;
    const file = cx.base.file;
    const whole = func.estreeSpan();
    // oxlint searches an arrow function or a named function from its start, which is nearly always where the
    // keyword is.
    if ((func.isArrow() || func.getName() !== null) && startsWithText(slice(cx.base.file, whole), "async")) {
      cx.report(Span.new(whole.start, (whole.start + 5) >>> 0), NO_ASYNC)
        .calledWith(func)
        .drop();
      return;
    }
    // The span that oxlint searches for the keyword.
    const owner = func.owner();
    const id = func.getName();
    let asyncSpan: Span;
    if (owner.kind === NodeKind.Expr && func.isArrow()) {
      const start = whole.start;
      const paramsSpan = func.paramsSpan();
      asyncSpan = Span.new(start, paramsSpan !== null ? paramsSpan.start : whole.end);
    } else if (id !== null) {
      asyncSpan = whole.to(id.span());
    } else if (owner.kind === NodeKind.Member && id === null) {
      const method = owner.value;
      const start = method.span().start;
      const key = method.key();
      asyncSpan = Span.new(start, key !== null ? key.innerSpan(file).start : whole.start);
    } else if (owner.kind === NodeKind.Expr && id === null) {
      const e = owner.value;
      // oxlint searches before the key, even for `{ a: async function () {} }`, where it finds nothing.
      const parent = e.parent();
      if (parent.kind === NodeKind.Prop && !e.isParenthesized() && !parent.value.isJsxAttribute()) {
        const property = parent.value;
        const start = property.span().start;
        const key = property.key();
        asyncSpan = Span.new(start, key !== null ? key.innerSpan(file).start : whole.start);
      } else {
        asyncSpan = whole;
      }
    } else {
      asyncSpan = whole;
    }
    const start = findNextTokenWithin(file, asyncSpan, letters("async"));
    if (start !== null) {
      cx.report(Span.new(start, (start + 5) >>> 0), NO_ASYNC)
        .calledWith(func)
        .drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_ASYNC: Message = Message.new("", "async is not allowed");
