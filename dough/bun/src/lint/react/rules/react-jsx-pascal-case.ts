"use on demand";
"use among threads";
import { Buf, stripPrefix, zeros } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame, storeWtf8 } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { isAsciiCode } from "../../../../rust/formatting.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { lenUtf16Char } from "../../../../rust/rare.ts";
import { isAlphanumericChar, isLowercaseChar, isUppercaseChar } from "../../../../rust/texts.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { latin1, letters, subarray } from "dough";
import { split } from "../../../bun-core/string/immutable.ts";
import {
  type Wtf8Codepoints,
  wtf8CodepointCount,
  wtf8Codepoints,
  wtf8CodepointsNext,
  wtf8LenUtf16,
} from "../../../bun-core/string/immutable/wtf8-text.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Minimatch } from "../../glob.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { globMatch } from "../../oxlint/text.ts";
import { getJsxElementName } from "../jsx.ts";
import { isDomComponent } from "../util-jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isLowerCase, isUpperCase } from "../../utils/text.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce PascalCase for user-defined JSX components */
export class JsxPascalCase implements Value {
  constructor(
    readonly allowAllCaps: boolean,
    readonly allowNamespace: boolean,
    readonly allowLeadingUnderscore: boolean,
    readonly ignore: Pinned<Vec<Ignored>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-pascal-case", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxPascalCase {
    const options2 = optionsObject(options, 0);
    const allowAllCaps = objectBoolOr(options2, "allowAllCaps", false);
    const allowNamespace = objectBoolOr(options2, "allowNamespace", false);
    const allowLeadingUnderscore = objectBoolOr(options2, "allowLeadingUnderscore", false);
    const list = pinned(objectStrings(options2, "ignore"));
    return new JsxPascalCase(
      allowAllCaps,
      allowNamespace,
      allowLeadingUnderscore,
      mappedList<string, Ignored>(list.all(), item => new Ignored(bytesNear(item), Minimatch.new(bytesNear(item)))),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxPascalCase>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const tag = jsx.tag();
    const exprTag = tag !== null ? tag.tag() : null;
    let separator: Bytes;
    if (exprTag !== null && (exprTag === ExprTag.Ident || exprTag === ExprTag.String)) separator = letters(":");
    else if (exprTag !== null && exprTag === ExprTag.Dot) separator = letters(".");
    else return;
    const isOxlint = cx.base.file.language.isOxlint;
    const name = getJsxElementName(jsx);
    // For oxlint any lowercase first letter makes it a DOM tag.
    let isCompatTag: boolean;
    if (isOxlint) {
      const iterator = wtf8Codepoints(cowDeref_U8s(name));
      let iterator2 = wtf8Codepoints(cowDeref_U8s(name));
      let found: Character | null = null;
      for (;;) {
        const ref = new Ref<Wtf8Codepoints>(iterator2);
        const result = wtf8CodepointsNext(ref);
        iterator2 = ref.value;
        if (result === null) break;
        const codePoint = result[1];
        const c = fromU32(codePoint);
        if (c !== null && c >= 65 && c <= 90) {
          found = Character.UpperCase;
        } else if (c !== null && c >= 97 && c <= 122) {
          found = Character.LowerCase;
        } else if (c !== null && c >= 48 && c <= 57) {
          found = Character.Digit;
        } else if (c !== null && c === 95) {
          found = Character.Underscore;
        } else if (c !== null && isAsciiCode(c)) {
          found = Character.Other;
        } else if (c !== null && isOxlint && isUppercaseChar(c)) {
          found = Character.UpperCase;
        } else if (c !== null && isOxlint && isLowercaseChar(c)) {
          found = Character.LowerCase;
        } else if (c !== null && isOxlint && isAlphanumericChar(c)) {
          found = Character.Alphanumeric;
        } else if (c !== null && !isOxlint && lenUtf16Char(c) === 1) {
          const bytes = zeros(4);
          const length = storeWtf8(bytes, c);
          const character = bytesNear(latin1(bytes.subarray(0, length)));
          const upperCase = isUpperCase(character);
          const lowerCase = isLowerCase(character);
          if (upperCase && !lowerCase) found = Character.UpperCase;
          else if (!upperCase && lowerCase) found = Character.LowerCase;
          else if (!upperCase && !lowerCase) found = Character.Alphanumeric;
          else found = Character.Other;
        } else {
          found = Character.Other;
        }
        break;
      }
      isCompatTag = found === null || found === Character.LowerCase;
    } else {
      isCompatTag = isDomComponent(jsx);
    }
    // Fast path: most names are plain PascalCase.
    if (isCompatTag || (cowDeref_U8s(name).length > 1 && testPascalCase(cowDeref_U8s(name), isOxlint))) return;
    const iterator = split(cowDeref_U8s(name), separator);
    for (;;) {
      const splitName = iterator.iteratorNext();
      if (splitName === null) break;
      // oxlint counts bytes.
      const length = isOxlint ? splitName.length : wtf8LenUtf16(splitName);
      if (length === 1) return;
      const checkName = this.allowLeadingUnderscore ? (stripPrefix(splitName, "_") ?? splitName) : splitName;
      if (
        !testPascalCase(checkName, isOxlint) &&
        !(this.allowAllCaps && testAllCaps(checkName, isOxlint)) &&
        !this.ignore.all().some(x => x.matches(splitName, isOxlint))
      ) {
        const message =
          !isOxlint && !this.allowAllCaps
            ? USE_PASCAL_CASE
            : !isOxlint && this.allowAllCaps
              ? USE_PASCAL_OR_SNAKE_CASE
              : isOxlint && !this.allowAllCaps
                ? OXLINT_PASCAL_CASE
                : OXLINT_PASCAL_CASE_OR_ALL_CAPS;
        cx.report(jsx.openingSpan(), message).data<Pinned<Buf>>("name", Buf.of(splitName)).drop();
        // oxlint continues with the next part.
        if (!isOxlint) return;
      }
      // Only the first part is checked.
      if (this.allowNamespace) return;
    }
  }

  start(given: File): true | null {
    return true;
  }
}

class Ignored implements Value {
  constructor(
    readonly entry: Bytes,
    readonly minimatch: Minimatch,
  ) {}

  /** upstream's `ignoreCheck` */
  matches(name: Bytes, isOxlint: boolean): boolean {
    "use inline";
    // oxlint uses the `fast-glob` crate.
    return isSame(this.entry, name) || (isOxlint ? globMatch(this.entry, name) : this.minimatch.matches(name));
  }
}

const USE_PASCAL_CASE: Message = Message.new("usePascalCase", "Imported JSX component {{name}} must be in PascalCase");

const USE_PASCAL_OR_SNAKE_CASE: Message = Message.new(
  "usePascalOrSnakeCase",
  "Imported JSX component {{name}} must be in PascalCase or SCREAMING_SNAKE_CASE",
);

const OXLINT_PASCAL_CASE: Message = Message.new("", "JSX component {{name}} must be in PascalCase");
const OXLINT_PASCAL_CASE_OR_ALL_CAPS: Message = Message.new("", "JSX component {{name}} must be in PascalCase or SCREAMING_SNAKE_CASE");

const enum Character {
  UpperCase,
  LowerCase,
  Digit,
  /** Any other letter or number. */
  Alphanumeric,
  Underscore,
  Other,
}

function testAllCaps(name: Bytes, isOxlint: boolean): boolean {
  // oxlint uses the byte count as the character count.
  const length = isOxlint ? name.length : wtf8CodepointCount(name);
  let iterator = wtf8Codepoints(name);
  let found: boolean = true;
  let count = 0;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const codePoint = result[1];
    const c = fromU32(codePoint);
    let it: Character;
    if (c !== null && c >= 65 && c <= 90) {
      it = Character.UpperCase;
    } else if (c !== null && c >= 97 && c <= 122) {
      it = Character.LowerCase;
    } else if (c !== null && c >= 48 && c <= 57) {
      it = Character.Digit;
    } else if (c !== null && c === 95) {
      it = Character.Underscore;
    } else if (c !== null && isAsciiCode(c)) {
      it = Character.Other;
    } else if (c !== null && isOxlint && isUppercaseChar(c)) {
      it = Character.UpperCase;
    } else if (c !== null && isOxlint && isLowercaseChar(c)) {
      it = Character.LowerCase;
    } else if (c !== null && isOxlint && isAlphanumericChar(c)) {
      it = Character.Alphanumeric;
    } else if (c !== null && !isOxlint && lenUtf16Char(c) === 1) {
      const bytes = zeros(4);
      const length = storeWtf8(bytes, c);
      const character = bytesNear(latin1(bytes.subarray(0, length)));
      const upperCase = isUpperCase(character);
      const lowerCase = isLowerCase(character);
      if (upperCase && !lowerCase) it = Character.UpperCase;
      else if (!upperCase && lowerCase) it = Character.LowerCase;
      else if (!upperCase && !lowerCase) it = Character.Alphanumeric;
      else it = Character.Other;
    } else {
      it = Character.Other;
    }
    const i = count++;
    if (!(it === Character.UpperCase || it === Character.Digit || (it === Character.Underscore && i !== 0 && i + 1 !== length))) {
      found = false;
      break;
    }
  }
  return found;
}

function testPascalCase(name: Bytes, isOxlint: boolean): boolean {
  let iterator = wtf8Codepoints(name);
  const all = pinned(new Vec<Character>());
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const codePoint = result[1];
    const c = fromU32(codePoint);
    let character: Character;
    if (c !== null && c >= 65 && c <= 90) {
      character = Character.UpperCase;
    } else if (c !== null && c >= 97 && c <= 122) {
      character = Character.LowerCase;
    } else if (c !== null && c >= 48 && c <= 57) {
      character = Character.Digit;
    } else if (c !== null && c === 95) {
      character = Character.Underscore;
    } else if (c !== null && isAsciiCode(c)) {
      character = Character.Other;
    } else if (c !== null && isOxlint && isUppercaseChar(c)) {
      character = Character.UpperCase;
    } else if (c !== null && isOxlint && isLowercaseChar(c)) {
      character = Character.LowerCase;
    } else if (c !== null && isOxlint && isAlphanumericChar(c)) {
      character = Character.Alphanumeric;
    } else if (c !== null && !isOxlint && lenUtf16Char(c) === 1) {
      const bytes = zeros(4);
      const length = storeWtf8(bytes, c);
      const character2 = bytesNear(latin1(bytes.subarray(0, length)));
      const upperCase = isUpperCase(character2);
      const lowerCase = isLowerCase(character2);
      if (upperCase && !lowerCase) character = Character.UpperCase;
      else if (!upperCase && lowerCase) character = Character.LowerCase;
      else if (!upperCase && !lowerCase) character = Character.Alphanumeric;
      else character = Character.Other;
    } else {
      character = Character.Other;
    }
    all.push(character);
  }
  let characters = all.all();
  const left = characters;
  if (left.length > 0) characters = subarray(left, 1);
  if (!(left.length > 0 && left[0] === Character.UpperCase)) return false;
  let hasLowerCaseOrDigit: boolean = false;
  let found: boolean = true;
  for (;;) {
    const left = characters;
    if (left.length === 0) break;
    characters = subarray(left, 1);
    const character = left[0];
    hasLowerCaseOrDigit ||= character === Character.LowerCase || character === Character.Digit;
    if (!!(character === Character.Underscore || character === Character.Other)) {
      found = false;
      break;
    }
  }
  return found && hasLowerCaseOrDigit;
}
