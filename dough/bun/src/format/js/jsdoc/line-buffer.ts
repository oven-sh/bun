"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, startsWithText } from "../../../../rust/bytes.ts";
import { immutableCountChar, immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { trimUnicodeWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { listMarker } from "./markers.ts";

export class LineBuffer implements Value {
  constructor(
    readonly buf: Inline<Pinned<Buf>>,
    /** At least one line has been pushed. */
    public hasContent: boolean,
  ) {}

  static default(): LineBuffer {
    return new LineBuffer(new Buf(), false);
  }

  static new(): LineBuffer {
    return LineBuffer.default();
  }

  /** Pushes a line, or several if there are line breaks in it. */
  push(this: Pinned<LineBuffer>, line: Bytes): void {
    "use inline";
    this.beginLine().add(line);
  }

  /** Pushes a line, or several if there are line breaks in it. */
  pushBuf(this: Pinned<LineBuffer>, line: Pinned<Buf>): void {
    "use inline";
    this.beginLine().add(line.bytes());
  }

  pushEmpty(this: Pinned<LineBuffer>): void {
    "use inline";
    this.push(NOTHING);
  }

  /** Starts a line. Returns the buffer to write it to. */
  beginLine(this: Pinned<LineBuffer>): Pinned<Buf> {
    "use inline";
    if (this.hasContent) this.buf.push(10);
    this.hasContent = true;
    return this.buf;
  }

  lastIsEmpty(this: Pinned<LineBuffer>): boolean {
    "use inline";
    return this.hasContent && (this.buf.length === 0 || endsWithText(this.buf.bytes(), "\n"));
  }

  isEmpty(this: Pinned<LineBuffer>): boolean {
    return !this.hasContent;
  }

  byteLen(this: Pinned<LineBuffer>): usize {
    return this.buf.length;
  }

  /** Returns the number of line breaks after the first `fromByte` bytes. */
  lineCountSince(this: Pinned<LineBuffer>, fromByte: usize): usize {
    "use inline";
    return immutableCountChar(fromByte <= this.buf.length ? cut(this.buf.room, fromByte, this.buf.length) : NOTHING, 10);
  }

  /** True if the last non-empty line ends a list item or a code block. */
  lastLineIsBlockEnd(this: Pinned<LineBuffer>): boolean {
    let rest = this.buf.bytes();
    let last: Bytes;
    for (;;) {
      const at = immutableLastIndexOfChar(rest, 10);
      let before: Bytes | null;
      let line: Bytes;
      if (at !== null) {
        before = cut(rest, 0, at);
        line = cut(rest, at + 1);
      } else {
        before = null;
        line = rest;
      }
      if (before !== null && line.length === 0) {
        rest = before;
      } else {
        last = line;
        break;
      }
    }
    return listMarker(last) !== null || startsWithText(trimUnicodeWhitespaceStart(last), "```") || startsWithText(last, "    ");
  }
}
