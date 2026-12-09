"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { defined } from "../../../../rust/pointers.ts";
import { EMPTY } from "dough";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { asJsxElement, getStringLiteralPropValue, hasJsxProp } from "../jsx.ts";
import { getNextScriptImportLocalName, isDocumentPage, isInAppDir } from "../nextjs.ts";
import { NEXT_SCRIPT_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const BEFORE_INTERACTIVE_BIT: u32 = bitOfName("beforeInteractive");

/** Prevent the usage of `next/script`'s `beforeInteractive` strategy outside of `pages/_document.js`. */
export class NoBeforeInteractiveScriptOutsideDocument implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-before-interactive-script-outside-document", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): NoBeforeInteractiveScriptOutsideDocument {
    return new NoBeforeInteractiveScriptOutsideDocument();
  }

  start(file: File): Name | null | undefined | Empty {
    if (
      !mentionsBit(file, BEFORE_INTERACTIVE_BIT) ||
      !mentionsBit(file, NEXT_SCRIPT_BIT) ||
      isInAppDir(file.path) ||
      isDocumentPage(file.path)
    )
      return EMPTY;
    return undefined;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoBeforeInteractiveScriptOutsideDocument, Name | null | undefined>>): void {
    const jsx = asJsxElement(e);
    if (jsx === null) return;
    const tag = jsx.tag();
    const tagName = tag !== null ? tag.asIdent() : null;
    const strategy = hasJsxProp(jsx, "strategy");
    if (!(tagName !== null && strategy !== null)) return;
    const stringLiteralPropValue = getStringLiteralPropValue(strategy);
    if (stringLiteralPropValue !== null && isText(stringLiteralPropValue, "beforeInteractive")) {
      if (cx.state === undefined) cx.state = getNextScriptImportLocalName(cx.base.file);
      if (defined(cx.state)?.eq2(tagName) === true) cx.report(strategy, NO_BEFORE_INTERACTIVE_SCRIPT_OUTSIDE_DOCUMENT).drop();
    }
  }
}

const NO_BEFORE_INTERACTIVE_SCRIPT_OUTSIDE_DOCUMENT: Message = Message.new(
  "",
  "next/script's `beforeInteractive` strategy should not be used outside of `pages/_document.js`",
);
