"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, cut, isSame, kept } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { wtf8CodepointAt } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { type Key, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectArray, optionsObject } from "../../options.ts";
import { getIdentifierName, isReactComponentName } from "../../oxlint/ast-util.ts";
import { type AttributeValue, AttributeValueKind, getPropValue } from "../jsx.ts";
import { isJsx } from "../react.ts";
import { customMessage } from "./react-forbid-component-props.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isUpperCase } from "../../utils/text.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr, jsonGet } from "../../../sema/json.ts";

class ForbidPropOptions implements Value {
  constructor(
    readonly propName: Bytes,
    readonly disallowedFor: Pinned<Vec<Bytes>> | null,
    /** oxlint only. */
    readonly disallowedValues: Pinned<Vec<Bytes>> | null,
    readonly message: Bytes | null,
  ) {}
}

/** Disallow certain props on DOM Nodes. */
export class ForbidDomProps implements Value {
  constructor(
    /** If a name is repeated, the last entry counts. */
    readonly forbid: Pinned<Vec<ForbidPropOptions>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "forbid-dom-props", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  /** `{ forbid: ["a", { propName: "b", disallowedFor, disallowedValues, message }] }` */
  static new(options: Lasting<Json[]>): ForbidDomProps {
    const all = objectArray(optionsObject(options, 0), "forbid");
    const forbid = pinned(new Vec<ForbidPropOptions>());
    for (const item of all) {
      const f = (json: Json): ForbidPropOptions | null => {
        const str = jsonAsStr(json);
        let bytes: Bytes | null;
        if (str !== null) {
          bytes = str;
        } else {
          const f = (): Bytes | null => {
            const json2 = jsonGet(json, letters("propName"));
            if (json2 === null) return null;
            return jsonAsStr(json2);
          };
          bytes = f();
        }
        if (bytes === null) return null;
        const propName = kept(bytes);
        const value = jsonGet(json, letters("disallowedFor"));
        let bytess: Pinned<Vec<Bytes>> | null;
        if (value !== null) {
          const jsons = jsonAsArray(value);
          if (jsons !== null) {
            const vec = pinned(new Vec<Bytes>());
            for (const json of jsons) {
              const str = jsonAsStr(json);
              if (str === null) continue;
              vec.push(kept(str));
            }
            bytess = vec;
          } else {
            bytess = null;
          }
        } else {
          bytess = null;
        }
        const value2 = jsonGet(json, letters("disallowedValues"));
        let disallowedValues: Pinned<Vec<Bytes>> | null;
        if (value2 !== null) {
          const jsons = jsonAsArray(value2);
          if (jsons !== null) {
            const vec = pinned(new Vec<Bytes>());
            for (const json of jsons) {
              const str = jsonAsStr(json);
              if (str === null) continue;
              vec.push(kept(str));
            }
            disallowedValues = vec;
          } else {
            disallowedValues = null;
          }
        } else {
          disallowedValues = null;
        }
        const json2 = jsonGet(json, letters("message"));
        const bytes3 = json2 !== null ? jsonAsStr(json2) : null;
        return new ForbidPropOptions(propName, bytess, disallowedValues, /* message */ bytes3 !== null ? kept(bytes3) : null);
      };
      const forbidPropOptions = f(item);
      if (forbidPropOptions === null) continue;
      forbid.push(forbidPropOptions);
    }
    return new ForbidDomProps(forbid);
  }

  start(file: File): true | null {
    "use inline";
    return (!file.language.isOxlint || isJsx(file)) && this.forbid.length !== 0 ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<ForbidDomProps>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    const tagName = domTagName(jsx, isOxlint);
    if (tagName === null) return;
    for (const attribute of jsx.attrs().each(Prop)) {
      const attributeKey = attribute.key();
      if (attributeKey === null) continue;
      const f = (key: Key): [Key, Bytes] | null => {
        const name = key.getName();
        if (name === null) return null;
        return [key, name.bytes()];
      };
      const attributeKeyF = f(attributeKey);
      if (attributeKeyF === null) continue;
      const [key, propName] = attributeKeyF;
      if (containsChar(propName, ch(":"))) continue;
      const all = this.forbid.all();
      let options: ForbidPropOptions | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        const item = all[i];
        if (isSame(item.propName, propName)) {
          options = item;
          break;
        }
      }
      if (options === null) continue;
      // oxlint treats an empty list like a missing one.
      const optionsDisallowedFor = options.disallowedFor;
      const disallowedFor =
        optionsDisallowedFor !== null && (!isOxlint || optionsDisallowedFor.length !== 0) ? optionsDisallowedFor.all() : null;
      if (disallowedFor !== null && !disallowedFor.some(x => isSame(x, tagName))) continue;
      // oxlint reports the name, and has its own messages.
      if (!isOxlint) {
        const message = options.message;
        if (message !== null && message.length !== 0) {
          cx.report(attribute, CUSTOM).data<Pinned<Buf>>("message", customMessage(message, propName)).drop();
        } else {
          cx.report(attribute, PROP_IS_FORBIDDEN).data<Bytes>("prop", propName).drop();
        }
        continue;
      }
      let propValue: Bytes | null = null;
      const disallowedValues = options.disallowedValues;
      if (disallowedValues !== null) {
        const attributeValue = getPropValue(attribute);
        propValue = attributeValue !== null ? staticJsxStringValue(attributeValue) : null;
        const value = propValue;
        if (!(value !== null && disallowedValues.all().some(x => isSame(x, value)))) continue;
      }
      const span = key.span(cx.base.file);
      const message = options.message;
      if (message !== null) {
        cx.report(span, CUSTOM).data<Pinned<Buf>>("message", Buf.of(message)).drop();
      } else if (message === null && propValue !== null) {
        cx.report(span, FORBIDDEN_VALUE).data<Bytes>("property", propName).data<Bytes>("property_value", propValue).drop();
      } else {
        cx.report(span, FORBIDDEN).data<Bytes>("property", propName).drop();
      }
    }
  }
}

const PROP_IS_FORBIDDEN: Message = Message.new("propIsForbidden", 'Prop "{{prop}}" is forbidden on DOM Nodes');
const CUSTOM: Message = Message.new("", "{{message}}");
const FORBIDDEN_VALUE: Message = Message.new("", 'Prop "{{property}}" with value "{{property_value}}" is forbidden on DOM Nodes');
const FORBIDDEN: Message = Message.new("", 'Prop "{{property}}" is forbidden on DOM Nodes');

/** Returns the element's name, unless it's a component. */
function domTagName(jsx: Jsx, isOxlint: boolean): Bytes | null {
  const tag = jsx.tag();
  if (tag === null) return null;
  const tag2 = tag.tag();
  let name: Bytes;
  if (tag2 === ExprTag.This && !isOxlint) {
    // oxlint has no name for `<this>`.
    name = letters("this");
  } else {
    const identifierName = getIdentifierName(jsx);
    if (identifierName === null) return null;
    name = identifierName.bytes();
  }
  // oxlint checks for an ASCII capital.
  if (isOxlint) return !isReactComponentName(name) ? name : null;
  // `tag[0] !== tag[0].toUpperCase()`. Half of a surrogate pair has no case.
  const [first, size]: [u32, usize] = wtf8CodepointAt(name, 0);
  let holds = first <= 0xffff;
  if (holds) {
    if (size > name.length) return null;
    holds = !isUpperCase(cut(name, 0, size));
  }
  return holds ? name : null;
}

function staticJsxStringValue(value: AttributeValue): Bytes | null {
  if (value.kind === AttributeValueKind.StringLiteral) return value.value.value;
  if (value.kind === AttributeValueKind.ExpressionContainer) {
    const e = value.value;
    if (!e.isParenthesized()) {
      const kind = e.kind();
      if (kind.kind === ExprKindTag.String) return kind.value.bytes();
      if (kind.kind === ExprKindTag.Template) {
        const template = kind.value;
        const templateStatic = template.asStatic();
        return templateStatic !== null ? templateStatic.bytes() : null;
      }
      return null;
    }
  }
  return null;
}
