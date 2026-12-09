"use on demand";
"use among threads";
import { type Bytes, cut, isText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { cowToAsciiLowercase, isValidAriaProperty } from "../a11y.ts";
import { getJsxAttributeName } from "../jsx.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces that elements do not use invalid ARIA attributes. */
export class AriaProps implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "aria-props", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): AriaProps {
    return new AriaProps();
  }

  onExpr(e: Expr, cx: Pinned<Cx<AriaProps>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    for (const attr of jsx.attrs().each(Prop)) {
      const name = getJsxAttributeName(attr);
      if (name === null) continue;
      if (!(5 <= name.length && eqIgnoreAsciiCase(cut(name, 0, 5), letters("aria-")))) continue;
      const name2 = cowToAsciiLowercase(name);
      if (isValidAriaProperty(cowDeref_U8s(name2))) continue;
      const suggestion = getCommonAriaPropTypo(cowDeref_U8s(name2));
      const report = pinned(cx.report(attr, ARIA_PROPS).data("prop_name", name2));
      let reportLives = true;
      try {
        let report2: Pinned<Report>;
        if (suggestion !== null) {
          reportLives = false;
          report2 = report.helpWith(() => `Did you mean '${suggestion}'?`);
        } else {
          reportLives = false;
          report2 = report.helpString("You can find a list of valid ARIA attributes at https://www.w3.org/TR/wai-aria-1.1/#state_prop_def");
        }
        const gone = pinned(
          report2.fix((fixer): Pinned<Fix> | null => {
            const key = attr.key();
            if (key === null) return null;
            const at = key.span(fixer);
            if (suggestion === null) return null;
            return pinned(fixerReplace(fixer, at, suggestion));
          }),
        );
        gone.drop();
      } finally {
        if (reportLives) report.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ARIA_PROPS: Message = Message.new("", "'{{prop_name}}' is not a valid ARIA attribute.");

function getCommonAriaPropTypo(propName: Bytes): string | null {
  if (isText(propName, "aria-labeledby")) return "aria-labelledby";
  if (isText(propName, "aria-role")) return "role";
  if (isText(propName, "aria-sorted")) return "aria-sort";
  if (isText(propName, "aria-lable")) return "aria-label";
  if (isText(propName, "aria-value")) return "aria-valuenow";
  return null;
}
