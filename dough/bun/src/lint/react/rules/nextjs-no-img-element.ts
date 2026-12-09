"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import type { Cx } from "../../context.ts";
import { attributeValueAsStringLiteral, getJsxAttributeName, getPropValue } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const IMG_BIT: u32 = bitOfName("img");

/** Prevent the usage of the `<img>` element due to slower LCP and higher bandwidth. */
export class NoImgElement implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-img-element", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): NoImgElement {
    return new NoImgElement();
  }

  start(file: File): true | null {
    return mentionsBit(file, IMG_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoImgElement>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const name = jsx.tag();
    if (!(name !== null && name.isIdent("img"))) return;
    let isChildOfPicture = e.jsxContainerSpan() === null;
    if (isChildOfPicture) {
      const expr2 = nodeAsExpr(e.parent());
      const exprKind = expr2 !== null ? expr2.kind() : null;
      isChildOfPicture = exprKind !== null && exprKind.kind === ExprKindTag.Jsx && exprKind.value.tag()?.isIdent("picture") === true;
    }
    if (!isChildOfPicture) {
      const report = pinned(cx.report(name, NO_IMG_ELEMENT).firstLabel_2("Use `<Image />` from `next/image` instead."));
      const gone = pinned(
        report.labelsWith(labels => {
          let src: Span | null = null;
          for (const attr of jsx.attrs().each(Prop)) {
            const f = (it: Prop): Span | null => {
              const attributeValue2 = getPropValue(it);
              if (attributeValue2 === null) return null;
              const literal = attributeValueAsStringLiteral(attributeValue2);
              if (literal === null) return null;
              const jsxAttributeName = getJsxAttributeName(it);
              if (jsxAttributeName === null) return null;
              return isText(jsxAttributeName, "src") ? literal.span : null;
            };
            const span = f(attr);
            if (span !== null) {
              src = span;
              break;
            }
          }
          if (src !== null) {
            labels.push(src, "Use a static image import instead.");
            return;
          }
        }),
      );
      gone.drop();
    }
  }
}

const NO_IMG_ELEMENT: Message = Message.new("", "Using `<img>` could result in slower LCP and higher bandwidth.");
