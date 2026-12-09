"use on demand";
"use among threads";
import { type Bytes, bytesNear, bytesOf, cut, isAsciiAlphanumeric, isText, lower } from "../../../../rust/bytes.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { latin1 } from "dough";
import { indexOf } from "../../../bun-core/string/immutable.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { cowToAsciiLowercase, isHiddenFromScreenReader } from "../a11y.ts";
import { AttributeValueKind, asJsxElement, getElementType, getPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that `img` alt attributes do not contain redundant words like "image", "picture", or "photo". */
export class ImgRedundantAlt implements Value {
  constructor(
    readonly components: Pinned<Vec<string>>,
    /** With ASCII letters lowercased. */
    readonly words: Pinned<Vec<string>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "img-redundant-alt", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): ImgRedundantAlt {
    const config = optionsObject(options, 0);
    const all = objectStrings(config, "components").all();
    const components = pinned(new Vec<string>());
    for (const item of all) components.push(item);
    for (const item of ["img"] as const) components.push(item);
    const configStrings = objectStrings(config, "words").all();
    const words = pinned(new Vec<string>());
    for (const configString of configStrings) words.push(latin1(mappedBytes(bytesOf(configString), lower).bytes()));
    for (const item of ["image", "photo", "picture"] as const) words.push(latin1(mappedBytes(bytesOf(item), lower).bytes()));
    return new ImgRedundantAlt(components, words);
  }

  onExpr(e: Expr, cx: Pinned<Cx<ImgRedundantAlt>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const elementType = getElementType(cx.base.file, jsxEl);
    if (!this.components.all().some(x => isText(cowDeref_U8s(elementType), x)) || isHiddenFromScreenReader(cx.base.file, jsxEl)) return;
    const altProp = hasJsxPropIgnoreCase(jsxEl, "alt");
    if (altProp === null) return;
    const altAttribute = getPropValue(altProp);
    const name = altProp.key();
    if (!(altAttribute !== null && name !== null)) return;
    if (altAttribute.kind === AttributeValueKind.StringLiteral) {
      const literal = altAttribute.value;
      if (this.isRedundantAltText(literal.value)) cx.report(name.span(cx.base.file), IMG_REDUNDANT_ALT).drop();
      return;
    }
    if (altAttribute.kind === AttributeValueKind.ExpressionContainer) {
      const e = altAttribute.value;
      if (!e.isParenthesized()) {
        const kind = e.kind();
        if (kind.kind === ExprKindTag.String) {
          const altText = kind.value.bytes();
          if (this.isRedundantAltText(altText)) cx.report(name.span(cx.base.file), IMG_REDUNDANT_ALT).drop();
          return;
        }
        if (kind.kind === ExprKindTag.Template) {
          const template = kind.value;
          const end = template.quasiCount();
          for (let item = 0; item < end; item++) {
            const altText = template.raw(item);
            if (this.isRedundantAltText(altText)) cx.report(name.span(cx.base.file), IMG_REDUNDANT_ALT).drop();
          }
        }
      }
    }
  }

  isRedundantAltText(altText: Bytes): boolean {
    const altText2 = cowToAsciiLowercase(altText);
    return this.words.all().some(x => hasWord(cowDeref_U8s(altText2), bytesNear(x)));
  }

  start(given: File): true | null {
    return true;
  }
}

const IMG_REDUNDANT_ALT: Message = Message.new("", "Redundant `alt` attribute.");

/** True if `text` contains `word` with no ASCII letter or digit right before or after it. */
function hasWord(text: Bytes, word: Bytes): boolean {
  if (word.length === 0) {
    const end = text.length + 1;
    let found: boolean = false;
    for (let item = 0; item < end; item++) {
      if (!(item < text.length && text[item] >= 128 && text[item] <= 191)) {
        let holds = item === 0;
        if (!holds) {
          const at = item - 1;
          holds = !(at < text.length && isAsciiAlphanumeric(text[at]));
        }
        if (holds && !(item < text.length && isAsciiAlphanumeric(text[item]))) {
          found = true;
          break;
        }
      }
    }
    return found;
  }
  let from: usize = 0;
  while (from <= text.length) {
    const rest = cut(text, from);
    const index = indexOf(rest, word);
    if (index === null) break;
    const start = from + index;
    from = start + word.length;
    let holds = start === 0;
    if (!holds) {
      const at = start - 1;
      holds = !(at < text.length && isAsciiAlphanumeric(text[at]));
    }
    if (holds && !(from < text.length && isAsciiAlphanumeric(text[from]))) return true;
  }
  return false;
}
