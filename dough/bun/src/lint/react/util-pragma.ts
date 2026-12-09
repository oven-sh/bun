"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiDigit, isAsciiLetter } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { contains, indexOf, split } from "../../bun-core/string/immutable.ts";
import { jsWhitespaceLen, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { settings } from "../ast/index.ts";
import type { File } from "../runner.ts";
import { mentionsBit } from "../source.ts";
import { comments } from "../tokens/index.ts";
import { mentionBit } from "../../sema/hir.ts";
import { jsonAsStr, jsonGet } from "../../sema/json.ts";

/** `JS_IDENTIFIER_REGEX` */
function isJsIdentifier(name: Bytes): boolean {
  if (name.length >= 1) {
    const first = name[0];
    const rest = cut(name, 1);
    return (
      (isAsciiLetter(first) || first === 95 || first === 36) && rest.every(x => isAsciiLetter(x) || x === 95 || x === 36 || isAsciiDigit(x))
    );
  }
  return false;
}

/** `settings.react[key]`, if it's a non-empty string. */
function setting(file: File, key: Bytes): Bytes | null {
  const json = jsonGet(settings(file), letters("react"));
  if (json === null) return null;
  const json2 = jsonGet(json, key);
  if (json2 === null) return null;
  const value = jsonAsStr(json2);
  if (value === null) return null;
  return value.length !== 0 ? value : null;
}

/** `JSX_ANNOTATION_REGEX`'s capture in `comment`: the `a.b` in `@jsx a.b`. */
function jsxAnnotation(comment: Bytes): Bytes | null {
  for (;;) {
    const at = indexOf(comment, letters("@jsx"));
    if (at === null) return null;
    const from = at + 4;
    if (from > comment.length) return null;
    comment = cut(comment, from);
    const name = trimJsWhitespaceStart(comment);
    if (name.length === comment.length || name.length === 0) continue;
    let end: usize = 0;
    while (end <= name.length) {
      const text = cut(name, end);
      if (!(text.length !== 0 && jsWhitespaceLen(text) === 0)) break;
      end++;
    }
    return end <= name.length ? cut(name, 0, end) : null;
  }
}

/** `getFromContext`: `React`, or the replacement set by the file or the settings. */
export function getFromContext(file: File): Bytes {
  const hasAnnotation = contains(file.hir.text, letters("@jsx"));
  let bytes: Bytes | null | undefined;
  if (hasAnnotation) {
    const f = (): Bytes | null => {
      const left = pinned(comments(file));
      let name: Bytes | null = null;
      for (let next = left.next(); next !== null; next = left.next()) {
        const annotation = jsxAnnotation(next.commentValue());
        if (annotation !== null) {
          name = annotation;
          break;
        }
      }
      if (name === null) return null;
      return split(name, letters(".")).next();
    };
    bytes = f();
  } else {
    bytes = undefined;
  }
  const pragma = bytes !== undefined ? bytes : null;
  const pragma2 = pragma ?? setting(file, letters("pragma"));
  const bytes2 = pragma2 !== null && isJsIdentifier(pragma2) ? pragma2 : null;
  return bytes2 ?? letters("React");
}

/** `getCreateClassFromContext`. Returns the default where upstream throws. */
export function getCreateClassFromContext(file: File): Bytes {
  "use inline";
  const pragma = setting(file, letters("createClass"));
  const bytes = pragma !== null && isJsIdentifier(pragma) ? pragma : null;
  return bytes ?? letters("createReactClass");
}

/** True if the file may contain a `createClass` call. Upstream counts `pragma.#createClass` as one. */
export function mentionsCreateClass(file: File, createClass: Bytes): boolean {
  const private_ = pinned(Buf.ofText("#"));
  private_.add(createClass);
  return mentionsBit(file, mentionBit(createClass)) || mentionsBit(file, mentionBit(private_.bytes()));
}

/** `getFragmentFromContext`. Returns the default where upstream throws. */
export function getFragmentFromContext(file: File): Bytes {
  "use inline";
  const pragma = setting(file, letters("fragment"));
  const bytes = pragma !== null && isJsIdentifier(pragma) ? pragma : null;
  return bytes ?? letters("Fragment");
}
