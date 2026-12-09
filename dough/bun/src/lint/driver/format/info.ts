"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText, startsWithText } from "../../../../rust/bytes.ts";
import { USIZE_MAX } from "../../../../rust/core.ts";
import { pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { replaceOwned } from "../../../bun-core/index.ts";
import { indexOf, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { type Meta, displayPosition } from "./index.ts";
import { Offsets, isError as oxlintIsError, oxlintCode } from "./oxlint.ts";
import type { FileResult } from "../results.ts";
import { type LintMessage, RuleIdKind } from "../../linter/message.ts";
import { fromNative, inside } from "../../paths.ts";
import { Plugin } from "../../rule.ts";
import { LineStarts } from "../../source.ts";

/** A line and a column in bytes, both 1-based. */
class Position implements Value {
  constructor(
    readonly line: usize,
    readonly column: usize,
  ) {}

  static default(): Position {
    return new Position(0, 0);
  }
}

/**
 * A problem without a location has positions of 0. oxlint also drops its message and calls it a warning. Here it keeps
 * its message and severity.
 */
export class Info implements Value {
  constructor(
    readonly start: Position,
    /** Just past the last byte. */
    readonly end: Position,
    public filename: Bytes,
    readonly message: Bytes,
    readonly isError: boolean,
    /** `eslint(no-var)` */
    readonly code: Pinned<Buf> | null,
  ) {}
}

/** A file, for converting locations in it. */
export class Source implements Value {
  constructor(
    /** `Info.filename` */
    readonly name: Pinned<Buf>,
    /** True if the problems are about a file at all, even one without a name. */
    readonly isAboutAFile: boolean,
    readonly text: Bytes,
    readonly offsets: Pinned<Offsets>,
    /** Line starts where only `\n`, `\r\n` and `\r` end a line. `null` if they're the same as in `offsets`. */
    readonly lines: Pinned<LineStarts> | null,
    /** `Meta.isOxlint` */
    readonly isOxlint: boolean,
  ) {}

  static new(result: Pinned<FileResult>, meta: Pinned<Meta>): Source {
    const path = pinned(fromNative(result.path.bytes()));
    // A file outside the working directory keeps its absolute path. `\` is replaced on every system.
    const name = pinned(replaceOwned(inside(meta.cwd, path.bytes()) ?? path.bytes(), letters("\\"), letters("/")));
    const text2 = result.text;
    const text = text2 !== null ? text2.bytes() : NOTHING;
    const offsets = pinned(Offsets.new(text, result.lines()));
    let isAscii = !offsets.isAscii;
    if (isAscii) {
      block: {
        // U+2028 and U+2029 start with the same two bytes.
        let rest = text;
        for (;;) {
          const at = indexOf(rest, letters("\xe2\x80"));
          if (at === null) break;
          const at2 = at + 2;
          if (at2 < rest.length && (rest[at2] === 168 || rest[at2] === 169)) {
            isAscii = true;
            break block;
          }
          rest = cut(rest, at + 2);
        }
        isAscii = false;
      }
    }
    let lines: Pinned<LineStarts> | null;
    if (isAscii) {
      const lines2 = pinned(vecOf<u32>([0]));
      let at: usize = 0;
      for (;;) {
        const found = indexOfAny(cut(text, at), letters("\r\n"));
        if (found === null) break;
        at += found;
        at += 1 + bitOf(startsWithText(cut(text, at), "\r\n"));
        lines2.push(at >>> 0);
      }
      lines = LineStarts.at(lines2);
    } else {
      lines = null;
    }
    return new Source(name, /* isAboutAFile */ result.path.length !== 0 || result.text !== null, text, offsets, lines, meta.isOxlint);
  }

  /** `lineColumn` */
  position(offset: usize): Position {
    if (offset >= 1) {
      const before = offset - 1;
      const to = offset + 1;
      if (before <= to && to <= this.text.length && isText(cut(this.text, before, to), "\r\n")) offset = before;
    }
    const lines = this.lines ?? this.offsets.lines;
    const [line, start]: [u32, u32] = lines.lineAt(offset >>> 0);
    return new Position(line, offset - start + 1);
  }

  /** Converts the range from line and column `start` to `end` to byte offsets from the start of the file. */
  between(start: [u32, u32], end: [u32, u32]): [usize, usize] {
    "use inline";
    const start2 = this.offsets.at(start[0], start[1])[0];
    return [start2, Math.max(this.offsets.at(end[0], end[1])[0], start2)];
  }

  /**
   * Same, for a built-in rule's label. An empty label at the first character is about the whole file. oxlint puts it
   * at 0, before a byte order mark, where ESLint has no column.
   */
  label(start: [u32, u32], end: [u32, u32]): [usize, usize] {
    if (start[0] === 1 && start[1] === 1 && end[0] === 1 && end[1] === 1) return [0, 0];
    return this.between(start, end);
  }

  /** Returns the problem's start and end as byte offsets from the start of the file. `null` if it has no location. */
  span(message: Pinned<LintMessage>): [usize, usize] | null {
    const start = displayPosition(message, this.isOxlint);
    if (start[0] === 0) return null;
    const end = message.end ?? start;
    const ruleId = message.ruleId;
    if (
      ruleId !== null &&
      ruleId.kind === RuleIdKind.Known &&
      ruleId.value.plugin === Plugin.Unicorn &&
      ruleId.value.name === "no-empty-file"
    ) {
      // oxlint's rule labels the program, which starts before a byte order mark, and caps the label at 100 bytes.
      return [0, Math.min(this.between(start, end)[1], 100)];
    }
    if (ruleId !== null && (ruleId.kind === RuleIdKind.Known || ruleId.kind === RuleIdKind.Named)) return this.label(start, end);
    // A JavaScript plugin doesn't see the mark, so its offset 0 is after it.
    return this.between(start, end);
  }

  /** `Info.start` */
  start(message: Pinned<LintMessage>): Position {
    // Fast path. The line is ESLint's and the column comes with the offset, as long as the location is before the
    // end of its line and not in the first line, which may start with a byte order mark. A column can be past the
    // end of its line.
    if ((message.line | 0) > 1 && this.lines === null) {
      const [at, column]: [usize, usize] = this.offsets.at(message.line, message.column);
      const isInLine = at < (this.offsets.lines.startOf((message.line + 1) >>> 0) ?? USIZE_MAX);
      if (isInLine && at < this.text.length && this.text[at] !== 10) return new Position(message.line, column);
    }
    return this.startByOffset(message);
  }

  startByOffset(message: Pinned<LintMessage>): Position {
    "use cold";
    const span = this.span(message);
    return span !== null ? this.position(span[0]) : Position.default();
  }

  info(message: Pinned<LintMessage>): Info {
    const it = this.span(message);
    const [start, end]: [Position, Position] =
      it !== null ? [this.position(it[0]), this.position(it[1])] : [Position.default(), Position.default()];
    return new Info(start, end, this.name.bytes(), message.message.bytes(), oxlintIsError(message), oxlintCode(message));
  }
}
