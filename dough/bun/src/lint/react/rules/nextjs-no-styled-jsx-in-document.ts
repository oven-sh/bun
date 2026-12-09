"use on demand";
"use among threads";
import { startsWithText } from "../../../../rust/bytes.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fileName } from "../../oxlint/text.ts";
import { hasJsxProp } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prevent usage of styled-jsx in `pages/_document.js`. */
export class NoStyledJsxInDocument implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-styled-jsx-in-document", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): NoStyledJsxInDocument {
    return new NoStyledJsxInDocument();
  }

  start(file: File): true | null {
    "use inline";
    return startsWithText(fileName(file.path), "_document.") || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoStyledJsxInDocument>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Jsx) {
      const jsx = kind.value;
      if (jsx.tag()?.isIdent("style") === true && hasJsxProp(jsx, "jsx") !== null) {
        cx.report(jsx.openingSpan(), NO_STYLED_JSX_IN_DOCUMENT).drop();
      }
    }
  }
}

const NO_STYLED_JSX_IN_DOCUMENT: Message = Message.new("", "`styled-jsx` should not be used in `pages/_document.js`");
