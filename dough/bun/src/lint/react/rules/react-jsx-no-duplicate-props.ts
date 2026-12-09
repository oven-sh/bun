"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { type Key, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { isJsx } from "../react.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { toLowerCase } from "../../utils/text.ts";
import { type Cow, OfCowU8s, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow duplicate properties in JSX */
export class JsxNoDuplicateProps implements Value {
  constructor(readonly ignoreCase: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-no-duplicate-props", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxNoDuplicateProps {
    "use inline";
    return new JsxNoDuplicateProps(objectBoolOr(optionsObject(options, 0), "ignoreCase", false));
  }

  start(file: File): true | null {
    "use inline";
    return !file.language.isOxlint || isJsx(file) ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxNoDuplicateProps>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const attributes = jsx.attrs();
    const count = attributes.getLen(Prop);
    if (count < 2) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint doesn't have this option.
    if (this.ignoreCase && !isOxlint) {
      const props = pinned(HashSet.default2<Cow<Bytes, Pinned<Buf>>, typeof OfCowU8s>(OfCowU8s));
      for (const attribute of attributes.each(Prop)) {
        const new_ = identifier(attribute);
        if (new_ === null) continue;
        const name = toLowerCase(new_.name.bytes());
        if (isOwnProperty(cowDeref_U8s(name)) && !props.insert(name)) {
          cx.report(new_.prop, NO_DUPLICATE_PROPS).listenedOn(jsx.openingSpan()).drop();
        }
      }
      return;
    }
    if (count <= FEW) {
      const names = pinned(new Vec<Attribute>(384));
      for (const attribute of attributes.each(Prop)) {
        const new_ = identifier(attribute);
        if (new_ === null) continue;
        names.push(new_);
      }
      const namesAttributes = names.all();
      for (let i = 0; i < namesAttributes.length; i++) {
        const new_ = namesAttributes[i];
        const attributes = names.all();
        const count = Math.min(attributes.length, i);
        let old: Attribute | null = null;
        for (let i2 = count - 1; i2 >= 0; i2--) {
          const attribute = attributes[i2];
          if (attribute.name.eq2(new_.name)) {
            old = attribute;
            break;
          }
        }
        if (old !== null) {
          if (isOxlint) {
            const first = old.key.span(cx.base.file);
            const second = new_.key.span(cx.base.file);
            cx.report(first, JSX_NO_DUPLICATE_PROPS).data("prop_name", new_.name).label(second, "").drop();
          } else if (isOwnProperty(new_.name.bytes())) {
            cx.report(new_.prop, NO_DUPLICATE_PROPS).listenedOn(jsx.openingSpan()).drop();
          }
        }
      }
      return;
    }
    const props = pinned(HashMap.default2<Name, Attribute, typeof OfNameName>(OfNameName));
    for (const attribute of attributes.each(Prop)) {
      const new_ = identifier(attribute);
      if (new_ === null) continue;
      const old = props.insert(new_.name, new_);
      if (old !== null) {
        if (isOxlint) {
          // oxlint reports the name of the earlier attribute with the same name.
          const first = old.key.span(cx.base.file);
          const second = new_.key.span(cx.base.file);
          cx.report(first, JSX_NO_DUPLICATE_PROPS).data("prop_name", new_.name).label(second, "").drop();
        } else if (isOwnProperty(new_.name.bytes())) {
          cx.report(new_.prop, NO_DUPLICATE_PROPS).listenedOn(jsx.openingSpan()).drop();
        }
      }
    }
  }
}

const NO_DUPLICATE_PROPS: Message = Message.new("noDuplicateProps", "No duplicate props allowed");
const JSX_NO_DUPLICATE_PROPS: Message = Message.new("", 'No duplicate props allowed. The prop "{{prop_name}}" is duplicated.');

/** With more attributes than this, the names go into a hash set. */
const FEW: usize = 8;

class Attribute implements Value {
  constructor(
    readonly name: Name,
    readonly key: Key,
    readonly prop: Prop,
  ) {}
}

/** Returns an attribute's name, unless it's namespaced. */
function identifier(prop: Prop): Attribute | null {
  const key = prop.key();
  if (key === null) return null;
  const name = key.getName();
  if (name === null) return null;
  return !containsChar(name.bytes(), ch(":")) ? new Attribute(name, key, prop) : null;
}

/** Upstream stores the names as an object's properties, and assigning to `__proto__` doesn't create one. */
function isOwnProperty(name: Bytes): boolean {
  return !isText(name, "__proto__");
}
