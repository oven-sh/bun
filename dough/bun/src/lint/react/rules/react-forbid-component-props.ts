"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, cut, isSame, kept } from "../../../../rust/bytes.ts";
import { defined } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters } from "dough";
import { containsChar, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { wtf8CodepointAt } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { OfBytes4 } from "../../../common/manuals.ts";
import { type Key, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import { type Cx, interpolateText } from "../../context.ts";
import { Minimatch } from "../../glob.ts";
import { objectArray, objectHas, optionsObject } from "../../options.ts";
import { isReactComponentName } from "../../oxlint/ast-util.ts";
import { globMatch } from "../../oxlint/text.ts";
import { getJsxElementName } from "../jsx.ts";
import { isJsx } from "../react.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isUpperCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr, jsonGet } from "../../../sema/json.ts";

/** A string from the options that can be a glob pattern. */
class Glob implements Value {
  constructor(
    readonly patternText: Bytes,
    readonly minimatch: Minimatch,
  ) {}

  static new(patternText: Bytes): Glob {
    "use inline";
    return new Glob(kept(patternText), Minimatch.new(patternText));
  }

  matches(name: Bytes, isOxlint: boolean): boolean {
    "use inline";
    // oxlint uses the `fast-glob` crate.
    if (isOxlint) return globMatch(this.patternText, name);
    return this.minimatch.matches(name);
  }
}

class ForbidOption implements Value {
  constructor(
    /** The prop's name, or a pattern for it. */
    public key: Glob,
    public isPattern: boolean,
    readonly allowedFor: Inline<Pinned<Vec<Bytes>>>,
    readonly allowedForPatterns: Inline<Pinned<Vec<Glob>>>,
    readonly disallowedFor: Inline<Pinned<Vec<Bytes>>>,
    readonly disallowedForPatterns: Inline<Pinned<Vec<Glob>>>,
    public message: Bytes | null,
  ) {}

  moved(): ForbidOption {
    return new ForbidOption(
      this.key,
      this.isPattern,
      this.allowedFor.moved(),
      this.allowedForPatterns.moved(),
      this.disallowedFor.moved(),
      this.disallowedForPatterns.moved(),
      this.message,
    );
  }

  become(this: Pinned<ForbidOption>, other: ForbidOption): void {
    this.key = other.key;
    this.isPattern = other.isPattern;
    this.allowedFor.become(other.allowedFor);
    this.allowedForPatterns.become(other.allowedForPatterns);
    this.disallowedFor.become(other.disallowedFor);
    this.disallowedForPatterns.become(other.disallowedForPatterns);
    this.message = other.message;
  }

  static new(key: Bytes, isPattern: boolean): ForbidOption {
    "use inline";
    return new ForbidOption(
      Glob.new(key),
      isPattern,
      /* allowedFor */ new Vec<Bytes>(),
      /* allowedForPatterns */ new Vec<Glob>(),
      /* disallowedFor */ new Vec<Bytes>(),
      /* disallowedForPatterns */ new Vec<Glob>(),
      /* message */ null,
    );
  }

  /** `tag` is `null` for a tag that can't equal any string. */
  isForbidden(this: Pinned<ForbidOption>, tag: Bytes | null, isOxlint: boolean): boolean {
    if (this.disallowedFor.length === 0 && this.disallowedForPatterns.length === 0) {
      const names = this.allowedFor;
      if (tag !== null && names.all().some(x => isSame(x, tag))) return false;
      const patterns = this.allowedForPatterns.all();
      return !(tag !== null && patterns.some(x => x.matches(tag, isOxlint)));
    }
    const names = this.disallowedFor;
    if (tag !== null && names.all().some(x => isSame(x, tag))) return true;
    const patterns = this.disallowedForPatterns.all();
    return tag !== null && patterns.some(x => x.matches(tag, isOxlint));
  }
}

/** Disallow certain props on components. */
export class ForbidComponentProps implements Value {
  constructor(
    readonly forbid: Pinned<Records<ForbidOption>>,
    /** Upstream's `Map`, as indices into `forbid`. A repeated key keeps its first position but takes the last value. */
    readonly map: Pinned<Vec<usize>>,
    /** `forbid: []` */
    readonly isEmptyList: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "forbid-component-props", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  /**
   * `{ forbid: ["a", { propName | propNamePattern, allowedFor, allowedForPatterns, disallowedFor,
   * disallowedForPatterns, message }] }`
   */
  static new(options: Lasting<Json[]>): ForbidComponentProps {
    const configuration = optionsObject(options, 0);
    const all = objectArray(configuration, "forbid");
    const forbid = pinned(new Records<ForbidOption>());
    for (const item of all) {
      const f = (json: Json): Pinned<ForbidOption> | null => {
        const name = jsonAsStr(json);
        if (name !== null) return ForbidOption.new(name, false);
        const json2 = jsonGet(json, letters("propName"));
        const propName = json2 !== null ? jsonAsStr(json2) : null;
        let bytes: Bytes | null;
        if (propName !== null) {
          bytes = propName;
        } else {
          const f = (): Bytes | null => {
            const json2 = jsonGet(json, letters("propNamePattern"));
            if (json2 === null) return null;
            return jsonAsStr(json2);
          };
          bytes = f();
        }
        if (bytes === null) return null;
        const json3 = jsonGet(json, letters("allowedFor"));
        const jsons = json3 !== null ? jsonAsArray(json3) : null;
        const jsons2: Lasting<Json[]> = jsons !== null ? jsons : [];
        const vec = pinned(new Vec<Bytes>());
        for (const item of jsons2) {
          const str = jsonAsStr(item);
          if (str === null) continue;
          vec.push(kept(str));
        }
        const json4 = jsonGet(json, letters("allowedForPatterns"));
        const jsons3 = json4 !== null ? jsonAsArray(json4) : null;
        const jsons4: Lasting<Json[]> = jsons3 !== null ? jsons3 : [];
        const vec2 = pinned(new Vec<Glob>());
        for (const item of jsons4) {
          const str = jsonAsStr(item);
          if (str === null) continue;
          vec2.push(Glob.new(str));
        }
        const json5 = jsonGet(json, letters("disallowedFor"));
        const jsons5 = json5 !== null ? jsonAsArray(json5) : null;
        const jsons6: Lasting<Json[]> = jsons5 !== null ? jsons5 : [];
        const vec3 = pinned(new Vec<Bytes>());
        for (const item of jsons6) {
          const str = jsonAsStr(item);
          if (str === null) continue;
          vec3.push(kept(str));
        }
        const json6 = jsonGet(json, letters("disallowedForPatterns"));
        const jsons7 = json6 !== null ? jsonAsArray(json6) : null;
        const jsons8: Lasting<Json[]> = jsons7 !== null ? jsons7 : [];
        const vec4 = pinned(new Vec<Glob>());
        for (const item of jsons8) {
          const str = jsonAsStr(item);
          if (str === null) continue;
          vec4.push(Glob.new(str));
        }
        const json7 = jsonGet(json, letters("message"));
        const bytes3 = json7 !== null ? jsonAsStr(json7) : null;
        const base = pinned(ForbidOption.new(bytes, propName === null));
        return new ForbidOption(
          base.key,
          base.isPattern,
          /* allowedFor */ vec.moved(),
          /* allowedForPatterns */ vec2.moved(),
          /* disallowedFor */ vec3.moved(),
          /* disallowedForPatterns */ vec4.moved(),
          /* message */ bytes3 !== null ? kept(bytes3) : null,
        );
      };
      const forbidOption = f(item);
      if (forbidOption === null) continue;
      forbid.push(forbidOption);
    }
    const isEmptyList = forbid.length === 0 && objectHas(configuration, "forbid");
    if (forbid.length === 0) {
      forbid.push(ForbidOption.new(letters("className"), false));
      forbid.push(ForbidOption.new(letters("style"), false));
    }
    const map = pinned(new Vec<usize>());
    const slotByKey = pinned(HashMap.default2<Bytes, usize, typeof OfBytes4>(OfBytes4));
    const forbidOptions = forbid.all();
    for (let at = 0; at < forbidOptions.length; at++) {
      const it = forbidOptions[at];
      const next = map.length;
      const slot = slotByKey.getOrInsert(it.key.patternText, next);
      if (slot < map.length) map.room[slot] = at;
      else map.push(at);
    }
    return new ForbidComponentProps(forbid, map, isEmptyList);
  }

  start(file: File): true | null {
    "use inline";
    // oxlint treats an empty list like a missing one.
    const hasWork = file.language.isOxlint ? isJsx(file) : !this.isEmptyList;
    return hasWork ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<ForbidComponentProps>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    if (jsx.attrs().isEmpty(Prop)) return;
    const name = jsx.tag();
    if (!(name !== null && isComponent(name, isOxlint))) return;
    let tag: Cow<Bytes, Pinned<Buf>> | null | undefined = undefined;
    for (const attribute of jsx.attrs().each(Prop)) {
      if (attribute.kind() === PropKind.Spread) continue;
      const attributeKey = attribute.key();
      if (attributeKey === null) continue;
      const f = (key: Key): [Key, Bytes] | null => {
        const name = key.getName();
        if (name === null) return null;
        return [key, name.bytes()];
      };
      const attributeKeyF = f(attributeKey);
      if (attributeKeyF === null) continue;
      const [key, name] = attributeKeyF;
      const it = splitOnceChar(name, ch(":"));
      let propName: Bytes;
      if (it === null) {
        propName = name;
      } else if (it !== null && isOxlint) {
        // For `a:b` oxlint uses `b`. Upstream gets no name there.
        propName = it[1];
      } else {
        continue;
      }
      const option = this.getPropOptions(propName, isOxlint);
      if (option === null) continue;
      if (tag === undefined) tag = tagOf(jsx, isOxlint);
      const cow = defined(tag);
      if (!option.isForbidden(cow !== null ? cowDeref_U8s(cow) : null, isOxlint)) continue;
      // oxlint reports the name.
      const span = isOxlint ? key.span(cx.base.file) : attribute.span();
      const message = option.message;
      if (message !== null && (isOxlint || message.length !== 0) && isOxlint) {
        cx.report(span, CUSTOM).data<Pinned<Buf>>("message", Buf.of(message)).drop();
      } else if (message !== null && (isOxlint || message.length !== 0)) {
        cx.report(span, CUSTOM).data<Pinned<Buf>>("message", customMessage(message, propName)).drop();
      } else if (!(message !== null && (isOxlint || message.length !== 0)) && isOxlint) {
        cx.report(span, FORBID_COMPONENT_PROPS).data<Bytes>("prop", propName).drop();
      } else {
        cx.report(span, PROP_IS_FORBIDDEN).data<Bytes>("prop", propName).drop();
      }
    }
  }

  getPropOptions(prop: Bytes, isOxlint: boolean): Pinned<ForbidOption> | null {
    // For oxlint the first match wins, whether it's a name or a pattern.
    if (isOxlint) {
      return (
        this.forbid
          .all()
          .find(item =>
            item.isPattern ? (item.isPattern as boolean) && item.key.matches(prop, isOxlint) : isSame(item.key.patternText, prop),
          ) ?? null
      );
    }
    const all = this.map.all();
    let found: Pinned<ForbidOption> | null = null;
    for (const item of all) {
      if (item >= this.forbid.length) continue;
      const it = this.forbid.room[item];
      if (isSame(it.key.patternText, prop)) {
        found = it;
        break;
      }
    }
    if (found !== null) return found;
    const all2 = this.map.all();
    let forbidOption: Pinned<ForbidOption> | null = null;
    for (const item of all2) {
      if (item >= this.forbid.length) continue;
      const it = this.forbid.room[item];
      if (it.isPattern && it.key.matches(prop, isOxlint)) {
        forbidOption = it;
        break;
      }
    }
    return forbidOption;
  }
}

const PROP_IS_FORBIDDEN: Message = Message.new("propIsForbidden", 'Prop "{{prop}}" is forbidden on Components');

const CUSTOM: Message = Message.new("", "{{message}}");

const FORBID_COMPONENT_PROPS: Message = Message.new("", 'Prop "{{prop}}" is forbidden on Components');

/** True if the element with that name is a component. */
function isComponent(name: Expr, isOxlint: boolean): boolean {
  // oxlint checks for an ASCII capital.
  if (isOxlint) {
    const componentName = getComponentName(name);
    return componentName !== null && isReactComponentName(componentName);
  }
  // Upstream gets no name there.
  const kind = name.kind();
  if (kind.kind === ExprKindTag.String) {
    const name = kind.value;
    if (containsChar(name.bytes(), ch(":"))) return true;
  }
  const name2 = getComponentName(name);
  if (name2 === null) return false;
  // `componentName[0] !== componentName[0].toUpperCase()`. Half of a surrogate pair has no case.
  const [first, size]: [u32, usize] = wtf8CodepointAt(name2, 0);
  return !(first <= 0xffff && size <= name2.length && !isUpperCase(cut(name2, 0, size)));
}

/** Returns the tag name that the options' lists are matched against. */
function tagOf(jsx: Jsx, isOxlint: boolean): Cow<Bytes, Pinned<Buf>> | null {
  // For `<a:b>` upstream has a node instead of a name,
  const tag = jsx.tag();
  if (tag === null) return null;
  const kind = tag.kind();
  if (kind.kind === ExprKindTag.String) {
    const name = kind.value;
    if (!isOxlint && containsChar(name.bytes(), ch(":"))) return null;
  }
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (!isOxlint && obj.tag() === ExprTag.Dot) {
      // and for `<a.b.c>` it reads the `name` of an `object` that has none.
      return { kind: CowKind.Owned, value: pinned(concat(letters("undefined."), name.bytes())) };
    }
  }
  return getJsxElementName(jsx);
}

/** ESLint interpolates `data` into a message from the options too. */
export function customMessage(message: Bytes, prop: Bytes): Buf {
  "use cold";
  if (isUtf8(message)) {
    const message2 = latin1(message);
    return interpolateText(message2, name => (name === "prop" ? prop : null));
  }
  return Buf.of(message);
}

/** Returns the last part of an element's name, which decides whether it's a component. */
function getComponentName(name: Expr): Bytes | null {
  const kind = name.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return kind.value.bytes();
    case ExprKindTag.String: {
      const name = kind.value;
      const parts = splitOnceChar(name.bytes(), ch(":"));
      return parts !== null ? parts[1] : name.bytes();
    }
    case ExprKindTag.Dot:
      return kind.name.bytes();
    default:
      return null;
  }
}
