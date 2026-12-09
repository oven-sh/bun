"use on demand";
"use among threads";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { hasJsxProp } from "../jsx.ts";
import { SCRIPT_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prevent the use of synchronous `<script>` tags in Next.js applications. */
export class NoSyncScripts implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-sync-scripts", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): NoSyncScripts {
    return new NoSyncScripts();
  }

  start(file: File): true | null {
    return mentionsBit(file, SCRIPT_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoSyncScripts>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Jsx) {
      const jsx = kind.value;
      const name = jsx.tag();
      if (
        name !== null &&
        name.isIdent("script") &&
        hasJsxProp(jsx, "src") !== null &&
        hasJsxProp(jsx, "async") === null &&
        hasJsxProp(jsx, "defer") === null
      ) {
        cx.report(name, NO_SYNC_SCRIPTS).drop();
      }
    }
  }
}

const NO_SYNC_SCRIPTS: Message = Message.new("", "Prevent synchronous scripts.");
