"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { isSameLetter } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { indexOfAny, rsplitOnceChar } from "../../../bun-core/string/immutable.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsFirstObject } from "../../options.ts";
import { getIdentifierName } from "../../oxlint/ast-util.ts";
import { attributeValueAsStringLiteral, getPropValue } from "../jsx.ts";
import { componentAttrsContains, getComponentAttrsByName, isJsx, linkComponents } from "../react.ts";
import { getLinkComponent } from "../util-link-components.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr, jsonGet } from "../../../sema/json.ts";

/** Disallow usage of `javascript:` URLs */
export class JsxNoScriptUrl implements Value {
  constructor(
    readonly includeFromSettings: boolean,
    /** Each component's name and its props that are URLs. If a name is repeated, the last entry counts. */
    readonly components: Pinned<Vec<[Bytes, Pinned<Vec<Bytes>>]>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-no-script-url", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  /** `[components, options]`, or one of the two. */
  static new(options: Lasting<Json[]>): JsxNoScriptUrl {
    let found: Lasting<Json[]> | null = null;
    for (const option of options) {
      const array = jsonAsArray(option);
      if (array !== null) {
        found = array;
        break;
      }
    }
    const components: Lasting<Json[]> = found !== null ? found : [];
    const includeFromSettings = objectBoolOr(optionsFirstObject(options), "includeFromSettings", false);
    const all = pinned(new Vec<[Bytes, Pinned<Vec<Bytes>>]>());
    for (const component of components) {
      const f = (it: Json): [Bytes, Pinned<Vec<Bytes>>] | null => {
        const json = jsonGet(it, letters("props"));
        if (json === null) return null;
        const array = jsonAsArray(json);
        if (array === null) return null;
        const props = pinned(new Vec<Bytes>());
        for (const item of array) {
          const str = jsonAsStr(item);
          if (str === null) continue;
          props.push(kept(str));
        }
        const json2 = jsonGet(it, letters("name"));
        if (json2 === null) return null;
        const str = jsonAsStr(json2);
        if (str === null) return null;
        return [kept(str), props];
      };
      const bytess = f(component);
      if (bytess === null) continue;
      all.push(bytess);
    }
    return new JsxNoScriptUrl(includeFromSettings, all);
  }

  start(file: File): Lasting<Json[]> | null {
    "use inline";
    if (file.language.isOxlint && !isJsx(file)) return null;
    return linkComponents(file);
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxNoScriptUrl, Lasting<Json[]>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    const tag = jsx.tag();
    const exprTag = tag !== null ? tag.tag() : null;
    let componentName: Bytes | null;
    if (exprTag !== null && exprTag === ExprTag.This && !isOxlint) {
      // oxlint has no name for `<this>`.
      componentName = letters("this");
    } else {
      const identifierName = getIdentifierName(jsx);
      componentName = identifierName !== null ? identifierName.bytes() : null;
    }
    if (componentName === null) return;
    const all = this.components.all();
    let found: [Bytes, Pinned<Vec<Bytes>>] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (isSame(item[0], componentName)) {
        found = item;
        break;
      }
    }
    const linkProps = found !== null ? found[1] : null;
    const includeFromSettings = this.includeFromSettings && linkProps === null;
    // oxlint reads the components from `settings.react`, and always checks `<a>`.
    const settingsProps = includeFromSettings && !isOxlint ? getLinkComponent(cx.base.file, componentName) : null;
    const isA = isText(componentName, "a") && (isOxlint || !includeFromSettings);
    if (
      linkProps === null &&
      !isA &&
      settingsProps === null &&
      !(getComponentAttrsByName(cx.state, componentName) !== null && includeFromSettings && isOxlint)
    )
      return;
    for (const attribute of jsx.attrs().each(Prop)) {
      if (attribute.kind() === PropKind.Spread) continue;
      const propValue = getPropValue(attribute);
      if (propValue === null) {
        // oxlint stops at the first attribute without a value.
        if (isOxlint) return;
        continue;
      }
      const key = attribute.key();
      const name2 = key !== null ? key.getName() : null;
      const name = name2 !== null ? name2.bytes() : null;
      if (name === null) continue;
      const literal = attributeValueAsStringLiteral(propValue);
      if (literal === null) continue;
      // oxlint keeps `&#58;` as written.
      const attributeExpr = attribute.value();
      const name3 = attributeExpr !== null ? attributeExpr.asString() : null;
      const decoded = name3 !== null && !isOxlint ? name3 : null;
      if (!isScriptUrl(decoded !== null ? decoded.bytes() : literal.value, isOxlint)) continue;
      const parts = rsplitOnceChar(name, ch(":"));
      let name4: Bytes;
      done: {
        if (parts !== null) {
          const local = parts[1];
          if (isOxlint) {
            // For `a:b` oxlint uses `b`.
            name4 = local;
            break done;
          }
        }
        if (parts !== null) continue;
        name4 = name;
      }
      let isLinkAttribute: boolean;
      if (linkProps !== null) {
        isLinkAttribute = linkProps.all().some(x => isSame(x, name4));
      } else if (linkProps === null && settingsProps !== null) {
        isLinkAttribute = settingsProps.all().some(other => isSame(other, name4));
      } else if (linkProps === null && settingsProps === null && isA) {
        // oxlint checks every attribute of `<a>`.
        isLinkAttribute = isOxlint || isText(name4, "href");
      } else {
        const componentAttrs = getComponentAttrsByName(cx.state, componentName);
        isLinkAttribute = componentAttrs !== null && includeFromSettings && isOxlint && componentAttrsContains(componentAttrs, name4);
      }
      if (isLinkAttribute) cx.report(attribute, isOxlint ? JSX_NO_SCRIPT_URL : NO_SCRIPT_URL).drop();
    }
  }
}

const NO_SCRIPT_URL: Message = Message.new(
  "noScriptURL",
  "A future version of React will block javascript: URLs as a security precaution. Use event handlers instead if you can. If you need to generate unsafe HTML, try using dangerouslySetInnerHTML instead.",
);

const JSX_NO_SCRIPT_URL: Message = Message.new("", "React 19 disallows `javascript:` URLs as a security precaution.");

/**
 * `/^[\u0000-\u001F ]*j[\r\n\t]*a[\r\n\t]*v[\r\n\t]*a[\r\n\t]*s[\r\n\t]*c[\r\n\t]*r[\r\n\t]*i[\r\n\t]*p[\r\n\t]*t[\r\n\t]*:/i`
 * oxlint's regex starts at the `j`, which can be anywhere.
 */
function isScriptUrl(value: Bytes, isOxlint: boolean): boolean {
  if (!isOxlint) {
    let count = 0;
    for (const item of value) {
      if (!(item <= ch(" "))) break;
      count++;
    }
    if (count <= value.length && value.length - count >= 1 && (value[count] === ch("j") || value[count] === ch("J"))) {
      const rest = cut(value, count + 1);
      const all = pinned(new Vec<u8>());
      for (const item of rest) {
        if (!!(item === 13 || item === 10 || item === 9)) continue;
        all.push(item);
      }
      let allLetters = all.all();
      const all2 = "avascript:";
      let found: boolean = true;
      for (let i = 0; i < 10; i++) {
        const letter = all2.charCodeAt(i);
        const left = allLetters;
        if (left.length > 0) allLetters = subarray(left, 1);
        if (!(left.length > 0 && isSameLetter(left[0], letter))) {
          found = false;
          break;
        }
      }
      if (found) return true;
    }
    return false;
  }
  let rest = value;
  for (;;) {
    const start = indexOfAny(rest, letters("jJ"));
    if (start === null) break;
    const from = start + 1;
    rest = from <= rest.length ? cut(rest, from) : NOTHING;
    const all = pinned(new Vec<u8>());
    for (const item of rest) {
      if (!!(item === 13 || item === 10 || item === 9)) continue;
      all.push(item);
    }
    let allLetters = all.all();
    const all2 = "avascript:";
    let found: boolean = true;
    for (let i = 0; i < 10; i++) {
      const letter = all2.charCodeAt(i);
      const left = allLetters;
      if (left.length > 0) allLetters = subarray(left, 1);
      if (!(left.length > 0 && isSameLetter(left[0], letter))) {
        found = false;
        break;
      }
    }
    if (found) return true;
  }
  return false;
}
