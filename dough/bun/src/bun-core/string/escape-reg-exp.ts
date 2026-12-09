"use on demand";
import { Buf, oneByte, twoBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { ch, letters } from "dough";
import { indexOfAny } from "./immutable.ts";
import { vecU8WriteAll } from "../../common/answers.ts";

const SPECIAL_CHARACTERS: Bytes = bytesOf("|\\{}()[]^$+*?.-");

export function escapeRegExp(input: Bytes, writer: Pinned<Buf>): true | null {
  let remain = input;
  for (;;) {
    const i = indexOfAny(remain, SPECIAL_CHARACTERS);
    if (i === null) break;
    if (vecU8WriteAll(writer, remain.subarray(0, i)) === null) return null;
    const c = remain[i];
    switch (c) {
      case ch("|"):
      case ch("\\"):
      case ch("{"):
      case ch("}"):
      case ch("("):
      case ch(")"):
      case ch("["):
      case ch("]"):
      case ch("^"):
      case ch("$"):
      case ch("+"):
      case ch("*"):
      case ch("?"):
      case ch("."):
        if (vecU8WriteAll(writer, twoBytes(ch("\\"), c)) === null) return null;
        break;
      case ch("-"):
        if (vecU8WriteAll(writer, letters("\\x2d")) === null) return null;
        break;
      default:
        if (vecU8WriteAll(writer, oneByte(c)) === null) return null;
    }
    remain = remain.subarray(i + 1);
  }
  return vecU8WriteAll(writer, remain);
}

/** '*' becomes '.*' instead of '\\*' */
export function escapeRegExpForPackageNameMatching(input: Bytes, writer: Pinned<Buf>): true | null {
  let remain = input;
  for (;;) {
    const i = indexOfAny(remain, SPECIAL_CHARACTERS);
    if (i === null) break;
    if (vecU8WriteAll(writer, remain.subarray(0, i)) === null) return null;
    const c = remain[i];
    switch (c) {
      case ch("|"):
      case ch("\\"):
      case ch("{"):
      case ch("}"):
      case ch("("):
      case ch(")"):
      case ch("["):
      case ch("]"):
      case ch("^"):
      case ch("$"):
      case ch("+"):
      case ch("?"):
      case ch("."):
        if (vecU8WriteAll(writer, twoBytes(ch("\\"), c)) === null) return null;
        break;
      case ch("*"):
        if (vecU8WriteAll(writer, letters(".*")) === null) return null;
        break;
      case ch("-"):
        if (vecU8WriteAll(writer, letters("\\x2d")) === null) return null;
        break;
      default:
        if (vecU8WriteAll(writer, oneByte(c)) === null) return null;
    }
    remain = remain.subarray(i + 1);
  }
  return vecU8WriteAll(writer, remain);
}
