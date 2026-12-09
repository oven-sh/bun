"use on demand";
"use among threads";
import { cut } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { NodeKind } from "../../../ahead.ts";
import { contains, indexOf } from "../../../bun-core/string/immutable.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce consistent style for escaping `${` in template literals. */
export class ConsistentTemplateLiteralEscape implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "consistent-template-literal-escape", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Template]);
  }

  static new(given: Lasting<Json[]>): ConsistentTemplateLiteralEscape {
    return new ConsistentTemplateLiteralEscape();
  }

  onExpr(e: Expr, cx: Pinned<Cx<ConsistentTemplateLiteralEscape>>): void {
    if (!contains(e.text(), letters("$\\{"))) return;
    const templateLiteral = e.asTemplate();
    if (templateLiteral === null) return;
    // Only its own quasis, because templates can nest.
    const end = templateLiteral.quasiCount();
    for (let i = 0; i < end; i++) {
      const value = templateLiteral.raw(i);
      const quasiStart = (templateLiteral.quasiSpan(i).start + 1) >>> 0;
      let from: usize = 0;
      while (from <= value.length) {
        const rest = cut(value, from);
        const index = indexOf(rest, letters("$\\{"));
        if (index === null) break;
        const parent = e.parent();
        if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.TaggedTemplate) return;
        const start = from + index;
        from = start + 3;
        // `\$\{`
        const count = Math.min(value.length, start);
        let count2 = 0;
        for (let i2 = count - 1; i2 >= 0; i2--) {
          if (value[i2] !== ch("\\")) break;
          count2++;
        }
        const start2 = (quasiStart + ((start - (count2 % 2)) >>> 0)) >>> 0;
        const errorSpan = Span.new(start2, (((start2 + 3) >>> 0) + (count2 % 2)) >>> 0);
        cx.report(errorSpan, CONSISTENT_TEMPLATE_LITERAL_ESCAPE)
          .fix(fixer => pinned(fixerReplace(fixer, errorSpan, "\\${")))
          .drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const CONSISTENT_TEMPLATE_LITERAL_ESCAPE: Message = Message.new("", "Invalid escape sequence in template literal.");
