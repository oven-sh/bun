"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { ExprKindTag } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require `Array.isArray()` instead of `instanceof Array`. */
export class NoInstanceofArray implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-instanceof-array", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.Instanceof]);
  }

  static new(given: Lasting<Json[]>): NoInstanceofArray {
    return new NoInstanceofArray();
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoInstanceofArray>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Binary) {
      const left = kind.left;
      if (kind.right.isIdent("Array")) {
        const gone = pinned(
          cx.report(e, NO_INSTANCEOF_ARRAY).fix((fixer): Pinned<Fix> => {
            const argument = slice(fixer, left.outerSpan());
            return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(letters("Array.isArray("), argument, letters(")")));
          }),
        );
        gone.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_INSTANCEOF_ARRAY: Message = Message.new("", "Use `Array.isArray()` instead of `instanceof Array`.");
