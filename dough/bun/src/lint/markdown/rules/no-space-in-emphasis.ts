"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiAlphanumeric, isSame } from "../../../../rust/bytes.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, i64, letters, wrapI64 } from "dough";
import { meta } from "../../../ahead.ts";
import { indexOfAny } from "../../../bun-core/string/immutable.ts";
import { vecSpanSpanDefault } from "../../../common/answers.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, Indices, type Node, ThrownOutOfRange } from "../document.ts";
import { type Context, KINDS_WITH_TEXT, Listener, Within, kindsOf, walk2 } from "../listen.ts";
import { pushAsSpaces } from "../util.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow spaces around emphasis markers */
export class NoSpaceInEmphasis implements Value {
  constructor(readonly checkStrikethrough: boolean) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return NO_SPACE_IN_EMPHASIS_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-space-in-emphasis").recommended().withFixable(Fixable.Whitespace);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoSpaceInEmphasis {
    "use inline";
    return new NoSpaceInEmphasis(objectBoolOr(optionsObject(options, 0), "checkStrikethrough", false));
  }

  on(listener: usize, node: Node, texts: Pinned<Vec<Span>>, cx: Pinned<Context>): true | ThrownOutOfRange {
    if (listener === 0) {
      texts.length = 0;
      return true;
    }
    if (listener === 1) {
      texts.push(node.span());
      return true;
    }
    const all = texts.all();
    let found: boolean = false;
    for (const item of all) {
      const result = cx.document.slice(item);
      const bytes = this.checkStrikethrough ? letters("*_~") : letters("*_");
      let from: usize = 0;
      const next = (): [usize, usize] | null => {
        for (;;) {
          const x = from;
          if (from > result.length) return null;
          const index = indexOfAny(cut(result, from), bytes);
          if (index === null) return null;
          const at = x + index;
          let count = 0;
          for (let i = at - 1; i >= 0; i--) {
            if (result[i] !== ch("\\")) break;
            count++;
          }
          if (count % 2 === 1) {
            from = at + 1;
            continue;
          }
          const longest = result[at] === ch("~") ? 2 : 3;
          const count2 = Math.min(result.length - at, longest);
          let count3 = 0;
          for (let i = 0; i < count2; i++) {
            if (result[at + i] !== result[at]) break;
            count3++;
          }
          from = at + count3;
          return [at, count3];
        }
      };
      const bytes2 = cx.document.slice(item);
      const bytes3 = this.checkStrikethrough ? letters("*_~") : letters("*_");
      let from2: usize = 0;
      const next2 = (): [usize, usize] | null => {
        for (;;) {
          const x = from2;
          if (from2 > bytes2.length) return null;
          const index = indexOfAny(cut(bytes2, from2), bytes3);
          if (index === null) return null;
          const at = x + index;
          let count = 0;
          for (let i = at - 1; i >= 0; i--) {
            if (bytes2[i] !== ch("\\")) break;
            count++;
          }
          if (count % 2 === 1) {
            from2 = at + 1;
            continue;
          }
          const longest = bytes2[at] === ch("~") ? 2 : 3;
          const count2 = Math.min(bytes2.length - at, longest);
          let count3 = 0;
          for (let i = 0; i < count2; i++) {
            if (bytes2[at + i] !== bytes2[at]) break;
            count3++;
          }
          from2 = at + count3;
          return [at, count3];
        }
      };
      let found2: [usize, usize] | null = null;
      for (let item = next2(); item !== null; item = next2()) {
        found2 = item;
        break;
      }
      if (found2 !== null) {
        found = true;
        break;
      }
    }
    if (!found) return true;
    // The text nodes are copied as is. Everything between them becomes one byte per UTF-16 code unit.
    const masked = pinned(new Buf(node.text().length));
    let from: u32 = node.span().start;
    for (const span of texts.all()) {
      const first = masked.length;
      const between = cx.document.slice(Span.before(from, span));
      pushAsSpaces(between, false, masked);
      if (!between.every(x => isWhitespace(x))) masked.room.fill(NOT_TEXT, first, masked.length);
      masked.add(cx.document.slice(span));
      from = span.end;
    }
    // The last unpaired marker for each marker string.
    const open = pinned(new Vec<[Bytes, Marker | null]>());
    const indices = pinned(Indices.new(masked.bytes(), node.startIndex()));
    const bytes = this.checkStrikethrough ? letters("*_~") : letters("*_");
    let from2: usize = 0;
    const next = (): [usize, usize] | null => {
      for (;;) {
        const x = from2;
        if (from2 > masked.length) return null;
        const index = indexOfAny(cut(masked.room, from2, masked.length), bytes);
        if (index === null) return null;
        const at = x + index;
        let count = 0;
        for (let i = at - 1; i >= 0; i--) {
          if (masked.room[i] !== ch("\\")) break;
          count++;
        }
        if (count % 2 === 1) {
          from2 = at + 1;
          continue;
        }
        const longest = masked.room[at] === ch("~") ? 2 : 3;
        const count2 = Math.min(masked.length - at, longest);
        let count3 = 0;
        for (let i = 0; i < count2; i++) {
          if (masked.room[at + i] !== masked.room[at]) break;
          count3++;
        }
        from2 = at + count3;
        return [at, count3];
      }
    };
    for (let i = next(); i !== null; i = next()) {
      const [start, len] = i;
      const end = start + len;
      const index = indices.at(start);
      const marker: Marker = new Marker(start, end, [index, wrapI64(index + i64(len))]);
      // A `*` or `~` with whitespace on both sides is plain text: `2 * 3`, `~ 5`. Upstream's fix turns `2 * 3 *
      // 4` into `2 *3* 4`.
      const x = cut(masked.room, start, end);
      if ((x.length === 1 && x[0] === ch("*")) || (x.length === 1 && x[0] === ch("~"))) {
        const at: usize | null = start >= 1 ? start - 1 : null;
        const byte: u8 | null = at !== null ? (at < masked.length ? masked.room[at] : null) : null;
        if (byte !== null && isWhitespace(byte)) {
          const at: usize | null = end;
          const x: u8 | null = at !== null ? (at < masked.length ? masked.room[at] : null) : null;
          if (x !== null && isWhitespace(x)) continue;
        }
      }
      const bytess = open.all();
      const at = positionFrom(0, bytess.length, i2 => isSame(bytess[i2][0], cut(masked.room, start, end)));
      let at2: usize;
      if (at !== null) {
        at2 = at;
      } else {
        open.push([cut(masked.room, start, end), null]);
        at2 = open.length - 1;
      }
      const opening = open.room[at2][1];
      open.room[at2] = [open.room[at2][0], null];
      if (opening !== null && isBrokenPair(masked.bytes(), opening, marker)) {
        const opening2 = opening.indexRange;
        const closing = marker.indexRange;
        const check_ = opening2[1];
        const start = opening2[0];
        const end = wrapI64(opening2[1] + 2n);
        const span = cx.span(check_, wrapI64(check_ + 1n));
        if (check_ >= 0n) {
          const bytes = cx.document.slice(span);
          if ((bytes.length === 1 && bytes[0] === ch(" ")) || (bytes.length === 1 && bytes[0] === 9)) {
            const locs = cx.locs(start, end);
            if (locs instanceof ThrownOutOfRange) return locs;
            cx.report(locs, SPACE_IN_EMPHASIS, []).withFix(span, NOTHING);
          }
        }
        const check = wrapI64(closing[0] - 1n);
        const start2 = wrapI64(closing[0] - 2n);
        const closingEnd = closing[1];
        const span2 = cx.span(check, wrapI64(check + 1n));
        if (check >= 0n) {
          const bytes = cx.document.slice(span2);
          if ((bytes.length === 1 && bytes[0] === ch(" ")) || (bytes.length === 1 && bytes[0] === 9)) {
            const locs = cx.locs(start2, closingEnd);
            if (locs instanceof ThrownOutOfRange) return locs;
            cx.report(locs, SPACE_IN_EMPHASIS, []).withFix(span2, NOTHING);
          }
        }
      } else {
        open.room[at2] = [open.room[at2][0], marker];
      }
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoSpaceInEmphasis, Pinned<Document>>>): void {
    "use inline";
    walk2(this, cx, NoSpaceInEmphasis, vecSpanSpanDefault);
  }
}

const SPACE_IN_EMPHASIS: Message = Message.new("spaceInEmphasis", "Unexpected space around emphasis marker.");

/** Placeholder byte in the masked text for a child node that isn't text: code, a link, HTML. */
const NOT_TEXT: u8 = 1;

/** A marker's byte range in the masked text, and its start and end indices in the file. */
class Marker implements Value {
  constructor(
    readonly start: usize,
    readonly end: usize,
    readonly indexRange: [i64, i64],
  ) {}
}

function isWhitespace(byte: u8): boolean {
  "use inline";
  if (byte === 32 || byte === 9 || byte === 10 || byte === 13) return true;
  return false;
}

/**
 * True if two identical markers would be emphasis if not for whitespace just inside them: `** a**`, `_a _`, `__ a __`.
 *
 * Upstream pairs a paragraph's first marker with its second, its third with its fourth, and so on, no matter what
 * surrounds them. So it reports `*.ts, *.tsx` and `char *a, *b`, and its fix joins the words.
 */
function isBrokenPair(text: Bytes, opening: Marker, closing: Marker): boolean {
  const at = opening.end;
  const first = at < text.length ? text[at] : null;
  let last: u8 | null;
  if (closing.start >= 1) {
    const at = closing.start - 1;
    last = at < text.length ? text[at] : null;
  } else {
    last = null;
  }
  if (!(first !== null && last !== null)) return false;
  const before = opening.start <= text.length ? cut(text, 0, opening.start) : NOTHING;
  const after = closing.end <= text.length ? cut(text, closing.end) : NOTHING;
  // A single `*` or `~` with whitespace inside on both ends isn't emphasis: `(* a comment in OCaml *)`.
  const isSingle = opening.end - opening.start === 1 && !(opening.start < text.length && text[opening.start] === ch("_"));
  const whitespace = isWhitespace(first);
  const lastIsWhitespace = isWhitespace(last);
  if (!whitespace && !lastIsWhitespace) return false;
  if (whitespace && lastIsWhitespace && isSingle) return false;
  // Skip `*.ts`, `*/` and `/*`.
  if (!(!(first === 46 || first === 47) && last !== ch("/"))) return false;
  let outward = before;
  let found: u8 | null = null;
  for (;;) {
    const left = outward;
    if (left.length === 0) break;
    outward = cut(left, 0, left.length - 1);
    const byte = left[left.length - 1];
    if (isWhitespace(byte) || isAsciiAlphanumeric(byte) || byte >= 128 || byte === 47 || byte === 92) {
      found = byte;
      break;
    }
  }
  const byte = found;
  if (!!(byte !== null && (isAsciiAlphanumeric(byte) || byte >= 128 || byte === 47 || byte === 92))) return false;
  let outward2 = after;
  let byte2: u8 | null = null;
  for (;;) {
    const left = outward2;
    if (left.length === 0) break;
    outward2 = cut(left, 1);
    const byte = left[0];
    if (isWhitespace(byte) || isAsciiAlphanumeric(byte) || byte >= 128 || byte === 47 || byte === 92) {
      byte2 = byte;
      break;
    }
  }
  return !(byte2 !== null && (isAsciiAlphanumeric(byte2) || byte2 >= 128 || byte2 === 47 || byte2 === 92));
}

const NO_SPACE_IN_EMPHASIS_LISTENERS: Lasting<Listener[]> = [
  Listener.new("heading, paragraph, tableCell", KINDS_WITH_TEXT),
  Listener.new(":matches(heading, paragraph, tableCell) > text", kindsOf([Kind.Text])).within2(Within.ChildOfNodeWithText),
  Listener.new(":matches(heading, paragraph, tableCell):exit", KINDS_WITH_TEXT),
];
