"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectGet, optionsObject } from "../../options.ts";
import { asJsxElement, getElementType } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr } from "../../../sema/json.ts";

/** Enforces that no distracting elements are used. */
export class NoDistractingElements implements Value {
  constructor(
    readonly checkMarquee: boolean,
    readonly checkBlink: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "no-distracting-elements", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): NoDistractingElements {
    const json = objectGet(optionsObject(options, 0), "elements");
    const elements = json !== null ? jsonAsArray(json) : null;
    return new NoDistractingElements(
      elements === null ||
        elements.some(x => {
          const str = jsonAsStr(x);
          return str !== null && isText(str, "marquee");
        }),
      elements === null ||
        elements.some(x => {
          const str = jsonAsStr(x);
          return str !== null && isText(str, "blink");
        }),
    );
  }

  start(given: File): true | null {
    "use inline";
    if (!this.checkMarquee && !this.checkBlink) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoDistractingElements>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const x = cowDeref_U8s(getElementType(cx.base.file, jsxEl));
    let element: string;
    if (isText(x, "marquee") && this.checkMarquee) element = "marquee";
    else if (isText(x, "blink") && this.checkBlink) element = "blink";
    else return;
    const name = jsxEl.tag();
    if (name !== null) cx.report(name, NO_DISTRACTING_ELEMENTS).data("element", element).drop();
  }
}

const NO_DISTRACTING_ELEMENTS: Message = Message.new(
  "",
  "Do not use `<{{element}}>` elements as they can create visual accessibility issues and are deprecated.",
);
