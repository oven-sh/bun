"use on demand";
"use among threads";
import { type Bytes, cut } from "../../../../rust/bytes.ts";
import { bitOf, ch } from "dough";
import { containsChar, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import type { Cx } from "../../context.ts";
import type { Literal } from "../../literal.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow octal escape sequences in string literals. */
export class NoOctalEscape implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-octal-escape", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().stringLiterals();
  }

  static new(given: Lasting<Json[]>): NoOctalEscape {
    return new NoOctalEscape();
  }

  start(file: File): true | null {
    "use inline";
    return containsChar(file.hir.text, ch("\\")) || null;
  }

  onStringLiteral(literal: Literal, cx: Pinned<Cx<NoOctalEscape>>): void {
    const sequence = octalEscape(literal.text());
    if (sequence !== null) cx.report(literal, OCTAL_ESCAPE_SEQUENCE).data("sequence", sequence).drop();
  }
}

const OCTAL_ESCAPE_SEQUENCE: Message = Message.new("octalEscapeSequence", "Don't use octal: '\\{{sequence}}'. Use '\\u....' instead.");

/** Returns the capture group of `/^(?:[^\\]|\\.)*?\\([0-3][0-7]{1,2}|[4-7][0-7]|0(?=[89])|[1-7])/su`. */
function octalEscape(raw: Bytes): Bytes | null {
  let at: usize = 0;
  for (;;) {
    if (at > raw.length) return null;
    const found = indexOfCharUsize(cut(raw, at), ch("\\"));
    if (found === null) break;
    const start = at + found + 1;
    if (start >= raw.length) return null;
    const item = raw[start];
    let len: usize;
    matched: {
      arm: {
        switch (item) {
          case ch("0"): {
            const i = 1 as usize;
            const at = start + i;
            if (at < raw.length && raw[at] >= 48 && raw[at] <= 55) break arm;
            const at2 = start + 1;
            if (at2 < raw.length && (raw[at2] === 56 || raw[at2] === 57)) {
              len = 1;
              break matched;
            }
            break;
          }
          case ch("1"):
          case ch("2"):
          case ch("3"): {
            const i = 1 as usize;
            const at = start + i;
            if (at < raw.length && raw[at] >= 48 && raw[at] <= 55) break arm;
            len = 1;
            break matched;
          }
          case ch("4"):
          case ch("5"):
          case ch("6"):
          case ch("7"): {
            const i = 1 as usize;
            const at = start + i;
            if (at < raw.length && raw[at] >= 48 && raw[at] <= 55) {
              len = 2;
              break matched;
            }
            len = 1;
            break matched;
          }
        }
        len = 0;
        break matched;
      }
      const i = 2 as usize;
      const at = start + i;
      len = 2 + bitOf(at < raw.length && raw[at] >= 48 && raw[at] <= 55);
    }
    if (len > 0) {
      const to = start + len;
      return start <= to && to <= raw.length ? cut(raw, start, to) : null;
    }
    at = start + 1;
  }
  return null;
}
