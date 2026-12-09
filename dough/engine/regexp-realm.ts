"use dough";
import { NO_SHAPE, Shape } from "./index.ts";
import type { JS, Pattern } from "./index.ts";

/** What counts is the last of the matches from there on. */
export const TO_THE_LAST = 0x80000000;
/** The first of all, wherever it is */
export const THE_FIRST = 0xffffffff;

/** What a realm has for its regular expressions. */
export class RegExpRealm {
  shape: Shape = NO_SHAPE;
  matchShape: Shape = NO_SHAPE;
  indicesShape: Shape = NO_SHAPE;
  exec: JS = undefined;
  /** The last match, which `RegExp.$1` and the like find again when they are asked. */
  lastPattern: Pattern | null = null;
  lastSubject = "";
  /** See `TO_THE_LAST`. */
  lastStart: u32 = 0;
  /** What was assigned to `RegExp.input` since. */
  input: string | null = null;
  /** `RegExp.multiline`, which means nothing */
  isMultiline = false;
}
