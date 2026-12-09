"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, isText, startsWithText } from "../../rust/bytes.ts";
import { ch, letters } from "dough";
import { replaceChar } from "../bun-core/index.ts";
import { containsChar, splitAny } from "../bun-core/string/immutable.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import {
  OfStyleTrue,
  climbsOut as pathStyleClimbsOut,
  isAbsolute as pathStyleIsAbsolute,
  isSep as pathStyleIsSep,
  toPortableInPlace as pathStyleToPortableInPlace,
} from "./path-style.ts";

/** The text to save, hash or print for `path`. Its separators are `/`. */
export function toPortable(path: Bytes): Cow<Bytes, Pinned<Buf>> {
  return { kind: CowKind.Borrowed, value: path };
}

/** See `toPortable`. */
export function toPortableInPlace(path: Bytes): void {
  "use inline";
  pathStyleToPortableInPlace(path);
}

/** The path that `text` means here. On POSIX `\` is a separator unless `text` starts with `/`, and `\a` is `./a`. */
export function fromPortable(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  const path = fromPortableRooted(text);
  if (path.kind === CowKind.Owned) {
    const converted = path.value;
    if (startsWithText(converted.bytes(), "/")) converted.insert(0, ch("."));
  }
  return path;
}

/** `fromPortable`, but `\a` is `/a`. Not for text that has to stay inside a directory. */
export function fromPortableRooted(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (startsWithText(text, "/")) return { kind: CowKind.Borrowed, value: text };
  return replaceChar(text, ch("\\"), ch("/"));
}

/** `fromPortable` for `.\a`. `a\b` stays, since `a/b` would name a package, and `\\a` too: `//a` is a URL. */
export function fromPortableSpecifier(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (text.length >= 1 && text[0] === ch(".")) return fromPortable(text);
  return { kind: CowKind.Borrowed, value: text };
}

/** True for `/` and `\`. */
export function isSep(unit: u8): boolean {
  return pathStyleIsSep(unit, OfStyleTrue);
}

/** `isAbsolute`, or `\a` or `C:/a` on any platform. */
export function isAbsolute(text: Bytes): boolean {
  "use inline";
  return (
    pathStyleIsAbsolute(text) ||
    (text.length >= 1 && text[0] === ch("\\")) ||
    (text.length >= 3 && text[1] === ch(":") && (text[2] === ch("/") || text[2] === ch("\\")))
  );
}

/** `climbsOut` before or after `fromPortable`. True for a NUL too: the OS opens `..` for `..\0a`. */
export function climbsOut(text: Bytes): boolean {
  return pathStyleClimbsOut(text) || pathStyleClimbsOut(cowDeref_U8s(fromPortable(text))) || containsChar(text, 0);
}

/** Whether there is a `..` between separators, or after a drive on Windows. It does not test for a root. */
export function hasDotDot(text: Bytes): boolean {
  const iterator = splitAny(text, letters("/\\"));
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isText(next, "..")) {
      found = true;
      break;
    }
  }
  return found;
}
