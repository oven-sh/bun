"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { couldBeAsiHazard } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { ARRAY_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `new Array()`. */
export class NoNewArray implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-new-array", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoNewArray {
    return new NoNewArray();
  }

  start(file: File): true | null {
    return mentionsBit(file, ARRAY_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNewArray>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.New) return;
    const new_ = kind.value;
    const callee = new_.callee();
    const args = new_.args();
    const argument = args.first(Expr);
    if (!(argument !== null && args.getLen(Expr) === 1)) return;
    if (!callee.isIdent("Array") || callee.isParenthesized()) return;
    const before = Span.before(e.span().start, argument.outerSpan());
    const after = Span.after(argument.outerSpan(), e.span().end);
    const gone = pinned(
      cx
        .report(e, NO_NEW_ARRAY)
        .suggestDangerously(REPLACE_WITH_ARRAY_FROM, (fixer: File): [Pinned<Fix>, Pinned<Fix>] | null =>
          argument.tag() !== ExprTag.Spread
            ? [pinned(fixerReplace(fixer, before, "Array.from({length: ")), pinned(fixerReplace(fixer, after, "})"))]
            : null,
        )
        .suggestDangerously(REPLACE_WITH_ARRAY, (fixer2: File): [Pinned<Fix>, Pinned<Fix>] => {
          const open = couldBeAsiHazard(e) ? ";[" : "[";
          return [pinned(fixerReplace(fixer2, before, open)), pinned(fixerReplace(fixer2, after, "]"))];
        }),
    );
    gone.drop();
  }
}

const NO_NEW_ARRAY: Message = Message.new("", "Do not use `new Array(singleArgument)`.");
const REPLACE_WITH_ARRAY_FROM: Message = Message.new("", "Replace with Array.from({ length: argument })");
const REPLACE_WITH_ARRAY: Message = Message.new("", "Replace with [argument]");
