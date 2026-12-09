"use on demand";
"use among threads";
import { type Bytes, cut, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, mappedList } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { containsName } from "../../oxlint/text.ts";
import { HTML_TAG, isNullLiteral, isValidAriaRole } from "../a11y.ts";
import { AttributeValueKind, asJsxElement, getElementType, getPropValue, hasJsxProp, jsxIsUndefined } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const ROLE_BIT: u32 = bitOfName("role");

/** Enforce that elements with ARIA roles use a valid, non-abstract ARIA role. */
export class AriaRole implements Value {
  constructor(
    readonly ignoreNonDom: boolean,
    readonly allowedInvalidRoles: Pinned<Vec<string>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "aria-role", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): AriaRole {
    const config = optionsObject(options, 0);
    return new AriaRole(
      objectBoolOr(config, "ignoreNonDOM", false),
      mappedList<string, string>(objectStrings(config, "allowedInvalidRoles").all(), item => item),
    );
  }

  start(file: File): true | null {
    return mentionsBit(file, ROLE_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<AriaRole>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const attr = hasJsxProp(jsxEl, "role");
    if (attr === null) return;
    if (this.ignoreNonDom && !containsName(HTML_TAG, cowDeref_U8s(getElementType(cx.base.file, jsxEl)))) return;
    const propValue = getPropValue(attr);
    if (propValue !== null && propValue.kind === AttributeValueKind.ExpressionContainer) {
      const jsexp = propValue.value;
      if (isNullLiteral(jsexp) || jsxIsUndefined(jsexp)) {
        cx.report(attr, ARIA_ROLE).helpString(HELP).drop();
        return;
      }
      return;
    }
    if (propValue !== null && propValue.kind === AttributeValueKind.StringLiteral) {
      const literal = propValue.value;
      let rest = literal.value;
      const next = (): Bytes | null => {
        rest = trimUnicodeWhitespaceStart(rest);
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest.length]);
        const from = ref.value[0];
        const end = ref.value[1];
        let found: usize | null = null;
        for (let item = from; item < end; item++) {
          if (unicodeWhitespaceLen(cut(rest, item)) > 0) {
            found = item;
            break;
          }
        }
        const len = found ?? rest.length;
        const word = cut(rest, 0, len);
        const after = cut(rest, len);
        rest = after;
        return word.length !== 0 ? word : null;
      };
      const all: Pinned<Vec<Bytes>> = new Vec<Bytes>();
      for (let item = next(); item !== null; item = next()) all.push(item);
      let words = all.all();
      if (words.length === 0) {
        cx.report(literal.span, ARIA_ROLE).helpString(HELP).drop();
        return;
      }
      let found: Bytes | null = null;
      for (;;) {
        const left = words;
        if (left.length === 0) break;
        words = subarray(left, 1);
        const word = left[0];
        if (!(isValidAriaRole(word) || this.allowedInvalidRoles.all().some(x => isText(word, x)))) {
          found = word;
          break;
        }
      }
      const errorProp = found;
      if (errorProp !== null) {
        cx.report(literal.span, ARIA_ROLE)
          .helpWith(() => `${HELP}, \`${asUtf8(errorProp)}\` is an invalid aria role`)
          .drop();
        return;
      }
      return;
    }
    cx.report(attr, ARIA_ROLE).helpString(HELP).drop();
  }
}

const ARIA_ROLE: Message = Message.new("", "Elements with ARIA roles must use a valid, non-abstract ARIA role.");
const HELP: string = "Set a valid, non-abstract ARIA role for element with ARIA";
