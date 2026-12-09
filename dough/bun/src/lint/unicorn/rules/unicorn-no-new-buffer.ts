"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { bytesNear } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { isGlobalReference } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { BUFFER_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows the deprecated `new Buffer()` constructor. */
export class NoNewBuffer implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-new-buffer", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoNewBuffer {
    return new NoNewBuffer();
  }

  start(file: File): true | null {
    return mentionsBit(file, BUFFER_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNewBuffer>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.New) return;
    const new_ = kind.value;
    const callee = new_.callee();
    if (!callee.isIdent("Buffer") || !isGlobalReference(callee)) return;
    const gone = pinned(
      cx.report(callee, NO_NEW_BUFFER).suggest(USE_ALLOC_OR_FROM, (fixer): Pinned<Fix> | null => {
        const method = determineBufferMethod(new_.args());
        if (method === null) return null;
        const replacement = pinned(concat(letters("Buffer."), bytesNear(method), letters("(")));
        let count = 0;
        for (const argument of new_.args().each(Expr)) {
          const i = count++;
          if (i !== 0) replacement.addShort(0x202cn, 2);
          replacement.add(slice(fixer, argument.outerSpan()));
        }
        replacement.push(ch(")"));
        return fixerReplace<Expr, Pinned<Buf>>(fixer, e, replacement);
      }),
    );
    gone.drop();
  }
}

const NO_NEW_BUFFER: Message = Message.new(
  "",
  "Use `Buffer.alloc()` or `Buffer.from()` instead of the deprecated `new Buffer()` constructor.",
);

const USE_ALLOC_OR_FROM: Message = Message.new("", "`new Buffer()` is deprecated, use `Buffer.alloc()` or `Buffer.from()` instead.");

/**
 * `alloc` for a number, `from` for an array or a string. `null` if the argument's type can't be
 * determined.
 */
function determineBufferMethod(args: List<Expr>): string | null {
  if (args.some(Expr, arg => arg.tag() === ExprTag.Spread)) return null;
  const expr = args.first(Expr);
  if (expr === null) return null;
  const tag = expr.tag();
  if (tag === ExprTag.Number) return "alloc";
  if (tag === ExprTag.String || tag === ExprTag.Template || tag === ExprTag.Array) return "from";
  return null;
}
