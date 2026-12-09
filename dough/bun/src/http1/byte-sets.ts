"use on demand";
import { ch } from "dough";
import { newByteSet } from "../model/highway.ts";

/** RFC 9110 §5.6.2 `tchar`. */
export const TOKEN: Lasting<boolean[]> = newByteSet([
  [ch("!"), ch("!")],
  [ch("#"), ch("'")],
  [ch("*"), ch("+")],
  [ch("-"), ch(".")],
  [ch("0"), ch("9")],
  [ch("A"), ch("Z")],
  [ch("^"), ch("z")],
  [ch("|"), ch("|")],
  [ch("~"), ch("~")],
]);

/** All but the control characters other than HTAB. */
export const CONTENT: Lasting<boolean[]> = newByteSet([
  [9, 9],
  [ch(" "), ch("~")],
  [128, 255],
]);

/** RFC 9110 §5.6.4 `qdtext`. */
export const QUOTED_TEXT: Lasting<boolean[]> = newByteSet([
  [9, 9],
  [ch(" "), ch("!")],
  [ch("#"), ch("[")],
  [ch("]"), ch("~")],
  [128, 255],
]);
