"use on demand";
"use among threads";
import { isAsciiLower, isText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx, JsxChildKind } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeParent } from "../../ast/node.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { isHiddenFromScreenReader, objectHasAccessibleChild } from "../a11y.ts";
import { type Child, ChildKind, asJsxElement, getElementType, getJsxAttributeName, hasJsxPropIgnoreCase } from "../jsx.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that anchors have content and that the content is accessible to screen readers. */
export class AnchorHasContent implements Value {
  constructor(
    /** In addition to `a`. */
    readonly components: Pinned<Vec<string>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "anchor-has-content", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): AnchorHasContent {
    return new AnchorHasContent(mappedList<string, string>(objectStrings(optionsObject(options, 0), "components").all(), item => item));
  }

  onExpr(e: Expr, cx: Pinned<Cx<AnchorHasContent>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const name = getElementType(cx.base.file, jsxEl);
    if (!isText(cowDeref_U8s(name), "a") && !this.components.all().some(x => isText(cowDeref_U8s(name), x))) return;
    if (
      isHiddenFromScreenReader(cx.base.file, jsxEl) ||
      objectHasAccessibleChild(cx.base.file, jsxEl) ||
      hasJsxPropIgnoreCase(jsxEl, "title") !== null ||
      hasJsxPropIgnoreCase(jsxEl, "aria-label") !== null ||
      isComponentProp(e)
    )
      return;
    const gone = pinned(
      cx.report(e, MISSING_CONTENT).fix((fixer: File): Pinned<Vec<Pinned<Fix>>> => {
        const iterator = pinned(jsxEl.childrenWithWhitespace());
        const all = pinned(new Vec<Child>());
        for (let child = iterator.next(); child !== null; child = iterator.next()) {
          let child2: Child;
          if (child.kind === JsxChildKind.Whitespace) {
            const span = child.value;
            child2 = { kind: ChildKind.Text, value: slice(fixer, span) };
          } else {
            const e = child.value;
            const kind = e.kind();
            matched: {
              switch (kind.kind) {
                case ExprKindTag.Spread:
                  if (e.jsxContainerSpan() !== null) {
                    child2 = { kind: ChildKind.Spread };
                    break matched;
                  }
                  break;
              }
              if (e.jsxContainerSpan() !== null) {
                child2 = { kind: ChildKind.ExpressionContainer, value: e };
                break matched;
              }
              switch (kind.kind) {
                case ExprKindTag.Jsx: {
                  const jsx = kind.value;
                  if (jsx.isFragment()) {
                    child2 = { kind: ChildKind.Fragment, value: jsx };
                    break matched;
                  }
                  const jsx2 = kind.value;
                  child2 = { kind: ChildKind.Element, value: jsx2 };
                  break matched;
                }
              }
              child2 = { kind: ChildKind.Text, value: e.text() };
            }
          }
          all.push(child2);
        }
        let childs = all.all();
        const left = childs;
        if (left.length > 0) childs = subarray(left, 1);
        const child = left.length > 0 ? left[0] : null;
        const left2 = childs;
        if (left2.length > 0) childs = subarray(left2, 1);
        if (child !== null && child.kind === ChildKind.Element && left2.length === 0) {
          const child2 = child.value;
          return removeHiddenAttributes(child2, fixer);
        }
        return new Vec<Pinned<Fix>>();
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const MISSING_CONTENT: Message = Message.new("", "Missing accessible content when using `a` elements.");

/**
 * True if it's the whole value of a component's attribute. The component can give it content: `<Button render={<a />}
 * />`.
 */
function isComponentProp(e: Expr): boolean {
  const parent2 = e.parent();
  if (parent2.kind !== NodeKind.Prop) return false;
  const attribute = parent2.value;
  if (!(e.jsxContainerSpan() !== null && attribute.kind() !== PropKind.Spread)) return false;
  const node = nodeParent(e.parent());
  if (node.kind === NodeKind.Expr) {
    const element = node.value;
    const jsxElement = asJsxElement(element);
    const tag = jsxElement !== null ? jsxElement.tag() : null;
    let holds: boolean;
    if (tag !== null) {
      const kind = tag.kind();
      if (kind.kind === ExprKindTag.Ident) {
        const name = kind.value;
        // oxc's `IdentifierReference` and `MemberExpression`
        const all = name.bytes();
        holds = !(all.length > 0 && isAsciiLower(all[0]));
      } else if (kind.kind === ExprKindTag.Dot) {
        holds = true;
      } else {
        holds = false;
      }
    } else {
      holds = false;
    }
    if (holds) return true;
  }
  return false;
}

function removeHiddenAttributes(element: Jsx, fixer: File): Vec<Pinned<Fix>> {
  const all = pinned(new Vec<Pinned<Fix>>());
  for (const attr of element.attrs().each(Prop)) {
    const name = getJsxAttributeName(attr);
    if (!(name !== null && (eqIgnoreAsciiCase(name, letters("aria-hidden")) || eqIgnoreAsciiCase(name, letters("hidden"))))) continue;
    all.push(pinned(fixerRemove(fixer, attr)));
  }
  return all.moved();
}
