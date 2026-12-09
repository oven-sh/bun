"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, containsChar } from "../../../bun-core/string/immutable.ts";
import { isAllJsWhitespace, isAllUnicodeWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Expr, ExprKindTag, type Jsx, jsxChildTextValue } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getIdentifierName } from "../../oxlint/ast-util.ts";
import { containsName } from "../../oxlint/text.ts";
import { HTML_TAG } from "../a11y.ts";
import { asJsxElement } from "../jsx.ts";
import { isJsx } from "../react.ts";
import { isDomComponent } from "../util-jsx.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow extra closing tags for components without children */
export class SelfClosingComp implements Value {
  constructor(
    readonly component: boolean,
    readonly html: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "self-closing-comp", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): SelfClosingComp {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new SelfClosingComp(objectBoolOr(options2, "component", true), objectBoolOr(options2, "html", true));
  }

  start(file: File): true | null {
    "use inline";
    if (file.language.isOxlint && !isJsx(file)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<SelfClosingComp>>): void {
    const jsx = asJsxElement(e);
    if (jsx === null) return;
    const closing = jsx.closingSpan();
    if (closing === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const opening = jsx.openingSpan();
    // Empty means nothing between the tags, or only whitespace that includes a line break.
    const between = slice(cx.base.file, opening.between(closing));
    // oxlint checks the raw source text, and counts a no-break space as whitespace.
    const isEmpty =
      between.length === 0 ||
      (isOxlint ? isAllUnicodeWhitespace(between) && containsChar(between, 10) : childrenIsMultilineSpaces(jsx, cx.base.file));
    if (!isEmpty) return;
    let isWanted: boolean;
    if (isOxlint) {
      // oxlint recognizes HTML elements from a list, and treats everything else as a component.
      const identifierName = getIdentifierName(jsx);
      const isDomComp = identifierName !== null && containsName(HTML_TAG, identifierName.bytes());
      if (isDomComp) isWanted = this.html;
      else isWanted = this.component;
    } else if (isDomComponent(jsx)) {
      isWanted = this.html;
    } else {
      isWanted = this.component && !isNamespacedName(jsx);
    }
    if (isWanted) {
      // oxlint reports at the closing tag.
      let at: Span;
      let message: Message;
      if (isOxlint) {
        at = closing;
        message = SELF_CLOSING_COMP;
      } else {
        at = opening;
        message = NOT_SELF_CLOSING;
      }
      const gone = pinned(
        cx.report(at, message).fix(fixer => {
          const bracket = (opening.end - 1) >>> 0;
          return pinned(fixerReplace(fixer, Span.new(bracket, closing.end), " />"));
        }),
      );
      gone.drop();
    }
  }
}

const NOT_SELF_CLOSING: Message = Message.new("notSelfClosing", "Empty components are self-closing");
const SELF_CLOSING_COMP: Message = Message.new("", "Unnecessary closing tag");

/** `<A:b>` */
function isNamespacedName(jsx: Jsx): boolean {
  const tag = jsx.tag();
  const exprKind = tag !== null ? tag.kind() : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.String) {
    const name = exprKind.value;
    if (containsChar(name.bytes(), ch(":"))) return true;
  }
  return false;
}

function childrenIsMultilineSpaces(jsx: Jsx, file: File): boolean {
  const children = pinned(jsx.childrenWithWhitespace());
  const child = children.next();
  const jsxChild = children.next();
  if (!(child !== null && jsxChild === null)) return false;
  const value = jsxChildTextValue(child, file);
  return (
    value !== null &&
    containsChar(cowDeref_U8s(value), 10) &&
    isAllJsWhitespace(cowDeref_U8s(value)) &&
    !contains(cowDeref_U8s(value), letters("\xc2\xa0"))
  );
}
