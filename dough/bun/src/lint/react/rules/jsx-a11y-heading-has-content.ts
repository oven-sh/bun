"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { Vec, mappedList } from "../../../../rust/vec.ts";
import { ch } from "dough";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { isHiddenFromScreenReader, objectHasAccessibleChild } from "../a11y.ts";
import { asJsxElement, getElementType } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that heading elements have content that is accessible to screen readers. */
export class HeadingHasContent implements Value {
  constructor(
    /** In addition to `h1` to `h6`. */
    readonly components: Pinned<Vec<string>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "heading-has-content", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): HeadingHasContent {
    return new HeadingHasContent(mappedList<string, string>(objectStrings(optionsObject(options, 0), "components").all(), item => item));
  }

  onExpr(e: Expr, cx: Pinned<Cx<HeadingHasContent>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const name = getElementType(cx.base.file, jsxEl);
    const x = cowDeref_U8s(name);
    if (
      !(x.length === 2 && x[0] === ch("h") && x[1] >= ch("1") && x[1] <= ch("6")) &&
      !this.components.all().some(x => isText(cowDeref_U8s(name), x))
    )
      return;
    if (!objectHasAccessibleChild(cx.base.file, jsxEl) && !isHiddenFromScreenReader(cx.base.file, jsxEl)) {
      cx.report(jsxEl.openingSpan(), HEADING_HAS_CONTENT).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const HEADING_HAS_CONTENT: Message = Message.new("", "Headings must have content and the content must be accessible by a screen reader.");
