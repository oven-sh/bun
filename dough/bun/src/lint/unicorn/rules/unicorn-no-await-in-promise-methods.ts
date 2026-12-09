"use on demand";
"use among threads";
import { NOTHING, cut } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { getMemberExpr, isComputed, isMethodCall, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { PROMISE_BIT } from "../../tables.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string, string, string] = ["all", "allSettled", "any", "race"];
const ON_TABLE_12: Lasting<string[]> = [METHODS[0], METHODS[1], METHODS[2], METHODS[3]];
const ON_TABLE_12_BITS: Lasting<u32[]> = bitsOfNames(ON_TABLE_12);

/** Disallow using `await` in `Promise` method parameters. */
export class NoAwaitInPromiseMethods implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-await-in-promise-methods", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return NO_AWAIT_IN_PROMISE_METHODS_ON;
  }

  static new(given: Lasting<Json[]>): NoAwaitInPromiseMethods {
    return new NoAwaitInPromiseMethods();
  }

  narrow(file: File): On {
    if (mentionsBit(file, PROMISE_BIT) && ON_TABLE_12_BITS.some(x => mentionsBit(file, x)) && file.hasExprs([ExprTag.Await]))
      return NO_AWAIT_IN_PROMISE_METHODS_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoAwaitInPromiseMethods>>): void {
    const call = e.asCall();
    if (call === null) return;
    if (!isMethodCall(call, ["Promise"], ON_TABLE_12, 1, 1) || call.isOptional()) return;
    const it = getMemberExpr(call.callee());
    if (!(it !== null && !it.isOptional() && !isComputed(it))) return;
    const methodName = staticPropertyName(it);
    const args = call.args().first(Expr);
    const exprKind = args !== null ? args.kind() : null;
    if (!(methodName !== null && exprKind !== null && exprKind.kind === ExprKindTag.Array)) return;
    const elements = exprKind.value;
    for (const element of elements.each(Expr)) {
      if (element.tag() !== ExprTag.Await) continue;
      const start = element.span().start;
      const keyword = Span.new(start, (start + 5) >>> 0);
      const gone = pinned(
        cx
          .report(keyword, NO_AWAIT_IN_PROMISE_METHODS)
          .data("method_name", methodName)
          .suggest(REMOVE_AWAIT, fixer => {
            const after = keyword.end <= fixer.hir.text.length ? cut(fixer.hir.text, keyword.end) : NOTHING;
            const spaces = after.length - trimJsWhitespaceStart(after).length;
            return pinned(fixerRemove(fixer, Span.new(start, (keyword.end + (spaces >>> 0)) >>> 0)));
          }),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_AWAIT_IN_PROMISE_METHODS: Message = Message.new("", "Promise in `Promise.{{method_name}}()` should not be awaited.");
const REMOVE_AWAIT: Message = Message.new("", "Remove the `await`");
const NO_AWAIT_IN_PROMISE_METHODS_ON: Pinned<On> = On.new().methodCalls(ON_TABLE_12);
