"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isAsciiAlphanumeric, isText, startsWithText } from "../../../../rust/bytes.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectGet, objectStrings, optionsObject } from "../../options.ts";
import { isNullLiteral } from "../a11y.ts";
import {
  type AttributeValue,
  AttributeValueKind,
  asJsxElement,
  getAttributeNamesFromSettings,
  getElementType,
  getPropValue,
  hasJsxPropIgnoreCase,
  isIdentifierIgnoreCase,
  jsxIsUndefined,
} from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr } from "../../../sema/json.ts";

/** Enforce that anchors have a valid `href` and are not used in place of buttons for attaching click logic. */
export class AnchorIsValid implements Value {
  constructor(
    /** In addition to `a`. */
    readonly components: Pinned<Vec<string>>,
    /** In addition to `href`. */
    readonly specialLink: Pinned<Vec<string>>,
    readonly noHref: boolean,
    readonly invalidHref: boolean,
    readonly preferButton: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "anchor-is-valid", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): AnchorIsValid {
    const config = optionsObject(options, 0);
    const json = objectGet(config, "aspects");
    const aspects = json !== null ? jsonAsArray(json) : null;
    const components = mappedList<string, string>(objectStrings(config, "components").all(), item => item);
    return new AnchorIsValid(
      components,
      mappedList<string, string>(objectStrings(config, "specialLink").all(), item => item),
      /* noHref */ aspects === null ||
        aspects.some(x => {
          const str = jsonAsStr(x);
          return str !== null && isText(str, "noHref");
        }),
      /* invalidHref */ aspects === null ||
        aspects.some(x => {
          const str = jsonAsStr(x);
          return str !== null && isText(str, "invalidHref");
        }),
      /* preferButton */ aspects === null ||
        aspects.some(x => {
          const str = jsonAsStr(x);
          return str !== null && isText(str, "preferButton");
        }),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<AnchorIsValid>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const name = getElementType(cx.base.file, jsxEl);
    if (!isText(cowDeref_U8s(name), "a") && !this.components.all().some(x => isText(cowDeref_U8s(name), x))) return;
    const tag = jsxEl.tag();
    const span = tag !== null ? tag.span() : null;
    if (span === null) return;
    const namesOfSettings = getAttributeNamesFromSettings(cx.base.file, "href");
    let hasHref: boolean = false;
    let hasInvalidHref: boolean = false;
    let hasSpreadAttr: boolean = false;
    for (const attr of jsxEl.attrs().each(Prop)) {
      if (attr.kind() === PropKind.Spread) {
        hasSpreadAttr = true;
        continue;
      }
      let isKnown: boolean;
      if (namesOfSettings !== null) {
        let found: boolean = false;
        for (const namesOfSetting of namesOfSettings) {
          const name = jsonAsStr(namesOfSetting);
          if (name === null) continue;
          if (isIdentifierIgnoreCase(attr, name)) {
            found = true;
            break;
          }
        }
        isKnown = found;
      } else {
        isKnown = isIdentifierIgnoreCase(attr, letters("href"));
      }
      if (!(isKnown || this.specialLink.all().some(x => isIdentifierIgnoreCase(attr, bytesNear(x))))) continue;
      const propValue = getPropValue(attr);
      const kind = propValue !== null ? checkValue(propValue) : HrefValueKind.Nullish;
      hasHref ||= kind !== HrefValueKind.Nullish;
      hasInvalidHref ||= kind === HrefValueKind.Invalid;
    }
    const hasOnClick = hasJsxPropIgnoreCase(jsxEl, "onclick") !== null;
    const prefersButton = hasOnClick && this.preferButton;
    if (!hasHref) {
      if (!hasSpreadAttr && this.noHref && !prefersButton) {
        const gone = pinned(
          cx.report(span, MISSING_HREF_ATTRIBUTE).helpWith(() => {
            let bytess: Pinned<Vec<Bytes>> | null;
            if (namesOfSettings !== null) {
              const all = pinned(new Vec<Bytes>());
              for (const namesOfSetting of namesOfSettings) {
                const str = jsonAsStr(namesOfSetting);
                if (str === null) continue;
                all.push(str);
              }
              bytess = all;
            } else {
              bytess = null;
            }
            const validAttrs = bytess ?? pinned(vecOf([letters("href")]));
            for (const item of this.specialLink.all()) validAttrs.push(bytesNear(item));
            const buf = pinned(new Buf());
            let isFirst = true;
            for (const validAttr of validAttrs.all()) {
              if (!isFirst) buf.addShort(0x60202c60n, 4);
              isFirst = false;
              buf.add(validAttr);
            }
            const list = buf.bytes();
            if (validAttrs.length === 1) {
              return `Provide the \`${asUtf8(list)}\` attribute for the \`a\` element.`;
            }
            return `Provide one of these attributes for the \`a\` element: \`${asUtf8(list)}\``;
          }),
        );
        gone.drop();
      }
      if (!hasSpreadAttr && prefersButton) {
        cx.report(span, CANT_BE_ANCHOR).drop();
        return;
      }
      return;
    }
    if (hasInvalidHref) {
      if (prefersButton) {
        cx.report(span, CANT_BE_ANCHOR).drop();
        return;
      }
      if (this.invalidHref) cx.report(span, INCORRECT_HREF).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const MISSING_HREF_ATTRIBUTE: Message = Message.new("", "Missing `href` attribute for the `a` element.");
const INCORRECT_HREF: Message = Message.new("", "Use of incorrect `href` for the 'a' element.");
const CANT_BE_ANCHOR: Message = Message.new("", "The `a` element has `href` and `onClick`.");

const enum HrefValueKind {
  Nullish,
  Invalid,
  Valid,
}

function checkValue(value: AttributeValue): HrefValueKind {
  switch (value.kind) {
    case AttributeValueKind.Element:
      return HrefValueKind.Valid;
    case AttributeValueKind.Fragment:
      return HrefValueKind.Nullish;
    case AttributeValueKind.StringLiteral: {
      const literal = value.value;
      return hrefValueKindFromString(literal.value);
    }
    case AttributeValueKind.ExpressionContainer: {
      const e = value.value;
      if (jsxIsUndefined(e) || isNullLiteral(e)) return HrefValueKind.Nullish;
      if (value.value.isParenthesized()) return HrefValueKind.Valid;
      const kind = value.value.kind();
      if (kind.kind === ExprKindTag.String) return hrefValueKindFromString(kind.value.bytes());
      if (kind.kind === ExprKindTag.Template) {
        const template = kind.value;
        const templateStatic = template.asStatic();
        return templateStatic !== null ? hrefValueKindFromString(templateStatic.bytes()) : HrefValueKind.Valid;
      }
      return HrefValueKind.Valid;
    }
  }
}

function hrefValueKindFromString(href: Bytes): HrefValueKind {
  let count = 0;
  for (const item of href) {
    if (!!(isAsciiAlphanumeric(item) || item === ch("_"))) break;
    count++;
  }
  const isInvalid = href.length === 0 || isText(href, "#") || (count <= href.length && startsWithText(cut(href, count), "javascript:"));
  if (isInvalid) return HrefValueKind.Invalid;
  return HrefValueKind.Valid;
}
