"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isSame } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { wtf8CodepointAt } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectStr, objectStrings, optionsObject } from "../../options.ts";
import { isReactComponentName } from "../../oxlint/ast-util.ts";
import { getJsxElementName } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isUpperCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow JSX prop spreading */
export class JsxPropsNoSpreading implements Value {
  constructor(
    readonly ignoreHtmlTags: boolean,
    readonly ignoreCustomTags: boolean,
    readonly ignoreExplicitSpread: boolean,
    readonly exceptions: Pinned<Vec<Bytes>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-props-no-spreading", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxPropsNoSpreading {
    const options2 = optionsObject(options, 0);
    const ignoreHtmlTags = objectStr(options2, "html") === "ignore";
    const ignoreCustomTags = objectStr(options2, "custom") === "ignore";
    const ignoreExplicitSpread = objectStr(options2, "explicitSpread") === "ignore";
    return new JsxPropsNoSpreading(
      ignoreHtmlTags,
      ignoreCustomTags,
      ignoreExplicitSpread,
      /* exceptions */ mappedList<string, Bytes>(objectStrings(options2, "exceptions").all(), item => bytesNear(item)),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxPropsNoSpreading>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const all = pinned(new Vec<Prop>());
    for (const attr of jsx.attrs().each(Prop)) {
      if (attr.kind() !== PropKind.Spread) continue;
      all.push(attr);
    }
    const spreadAttrs = all.all();
    if (spreadAttrs.length === 0) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const tag = jsx.tag();
    const exprKind = tag !== null ? tag.kind() : null;
    let tagName: Cow<Bytes, Pinned<Buf>>;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Dot && !isOxlint && exprKind.obj.tag() === ExprTag.Dot) {
      const name = exprKind.name;
      // oxlint uses `a.b.c`. The plugin reads the object's `name`, and `a.b` has none.
      tagName = { kind: CowKind.Owned, value: pinned(concat(letters("undefined."), name.bytes())) };
    } else {
      tagName = getJsxElementName(jsx);
    }
    // oxlint checks for an ASCII capital.
    let isHtmlTag: boolean;
    if (isOxlint) {
      isHtmlTag = !isReactComponentName(cowDeref_U8s(tagName));
    } else {
      // `tagName[0]` of a character outside the BMP is half of a surrogate pair, which has no case.
      const [first, size]: [u32, usize] = wtf8CodepointAt(cowDeref_U8s(tagName), 0);
      isHtmlTag = first <= 0xffff && holdsFor(cowDeref_U8s(tagName), it => !(size <= it.length && isUpperCase(cut(it, 0, size))));
    }
    // `a.b` counts as both.
    const isCustomTag = !isHtmlTag || containsChar(cowDeref_U8s(tagName), ch("."));
    // oxlint treats `a:b` like any other name. For the plugin it's neither kind of tag.
    const hasName = isOxlint || !containsChar(cowDeref_U8s(tagName), ch(":"));
    const isException = this.exceptions.all().some(x => isSame(x, cowDeref_U8s(tagName)));
    if (hasName && ((isHtmlTag && this.ignoreHtmlTags !== isException) || (isCustomTag && this.ignoreCustomTags !== isException))) return;
    for (const spreadAttr of spreadAttrs) {
      // `{...{ a, b }}`
      // oxlint's AST has a node for the parentheses in `{...({ a })}`.
      if (this.ignoreExplicitSpread) {
        const argument = spreadAttr.value();
        if (argument !== null && (!isOxlint || !argument.isParenthesized())) {
          const kind = argument.kind();
          if (kind.kind === ExprKindTag.Object) {
            const properties = kind.value;
            if (properties.every(Prop, property => property.kind() !== PropKind.Spread)) continue;
          }
        }
      }
      cx.report(spreadAttr, isOxlint ? JSX_PROPS_NO_SPREADING : NO_SPREADING).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_SPREADING: Message = Message.new("noSpreading", "Prop spreading is forbidden");
const JSX_PROPS_NO_SPREADING: Message = Message.new("", "Prop spreading is forbidden");
