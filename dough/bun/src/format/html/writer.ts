"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, endsWithText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { letters } from "dough";
import { containsChar, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { writeString } from "./js.ts";
import {
  Condition,
  type CursorMark,
  DedentMode,
  Group,
  type GroupId,
  GroupMode,
  type Interned,
  LineMode,
  PrintMode,
  type Tag,
  TagKind,
  Text,
  textWidthFromTextAs,
  textWidthMultiline,
} from "../ir/element.ts";
import { FormatElementKind, type IrFormatterFormatter } from "../ir/formatter.ts";
import { repeat } from "../../model/alloc/slice.ts";

/** Tracks whether the next element is printed on an empty line. */
const enum EmptyLineKind {
  No,
  /** Only if the preceding `line` breaks, which depends on the enclosing group. */
  IfGroupBreaks,
  /** Only if the preceding `line` broke, which depends on a group that has already ended. */
  IfGroupHasBroken,
  Yes,
}
type EmptyLine =
  | { readonly kind: EmptyLineKind.No }
  | { readonly kind: EmptyLineKind.IfGroupBreaks }
  | { readonly kind: EmptyLineKind.IfGroupHasBroken; readonly value: GroupId }
  | { readonly kind: EmptyLineKind.Yes };

export class Writer implements Value {
  constructor(
    public f: Pinned<IrFormatterFormatter>,
    /** Consecutive line breaks that haven't been written yet: their combined mode and their count. */
    public pendingLine: [LineMode, u32] | null,
    /** How many of them must each print a space when they don't break. See `Writer.lineOrLiteralSpace`. */
    public pendingSpaces: u32,
    public emptyLine: EmptyLine,
    /** Number of enclosing `indent`s, or `null` if something else also affects where lines start. */
    public indentLevel: u32 | null,
  ) {}

  moved(): Writer {
    return new Writer(this.f, this.pendingLine, this.pendingSpaces, this.emptyLine, this.indentLevel);
  }

  /** `indentLevel` is the number of enclosing `indent`s, if known. `isAtStart` means nothing has been written yet. */
  static new(f: Pinned<IrFormatterFormatter>, indentLevel: u32 | null, isAtStart: boolean): Writer {
    "use inline";
    return new Writer(
      f,
      /* pendingLine */ null,
      /* pendingSpaces */ 0,
      isAtStart ? { kind: EmptyLineKind.Yes } : { kind: EmptyLineKind.No },
      indentLevel,
    );
  }

  newGroupId(this: Pinned<Writer>): GroupId {
    "use inline";
    return this.f.groupId("html");
  }

  /** Returns the column where lines start, or `null` if it depends on how the document is printed. */
  indentationWidth(this: Pinned<Writer>): usize | null {
    "use inline";
    const indentLevel = this.indentLevel;
    if (indentLevel === null) return null;
    return indentLevel * this.f.options().indentWidth;
  }

  addLine(this: Pinned<Writer>, mode: LineMode): void {
    const pendingLine = this.pendingLine;
    let lineMode: [LineMode, u32];
    if (pendingLine === null) {
      lineMode = [mode, 1];
    } else if (pendingLine !== null && pendingLine[0] === LineMode.Hard) {
      const count = pendingLine[1];
      lineMode = [LineMode.Hard, (count + 1) >>> 0];
    } else {
      done3: {
        if (pendingLine !== null && pendingLine[0] === LineMode.SoftOrSpace) {
          const count = pendingLine[1];
          if (mode === LineMode.Soft) {
            lineMode = [LineMode.SoftOrSpace, (count + 1) >>> 0];
            break done3;
          }
        }
        if (pendingLine === null) unreachable();
        const count = pendingLine[1];
        lineMode = [mode, (count + 1) >>> 0];
      }
    }
    this.pendingLine = lineMode;
  }

  /** Writes the pending line breaks. */
  flush(this: Pinned<Writer>): void {
    const old = this.pendingLine;
    this.pendingLine = null;
    if (old === null) return;
    const [mode, count] = old;
    // `SoftOrSpace` prints the first space, except where the line may be empty, because the `ir` printer drops a
    // space there. The remaining spaces are written as text.
    let mode2: LineMode;
    const extraSpaces2 = this.pendingSpaces;
    this.pendingSpaces = 0;
    let extraSpaces: u32;
    if (mode === LineMode.SoftOrSpace && extraSpaces2 >= 1 && this.emptyLine.kind !== EmptyLineKind.No) {
      mode2 = LineMode.Soft;
      extraSpaces = extraSpaces2;
    } else if (mode === LineMode.SoftOrSpace && extraSpaces2 >= 1) {
      mode2 = mode;
      extraSpaces = (extraSpaces2 - 1) >>> 0;
    } else {
      mode2 = mode;
      extraSpaces = 0;
    }
    const emptyLine = this.emptyLine;
    if (emptyLine.kind === EmptyLineKind.IfGroupHasBroken) {
      const id = emptyLine.value;
      const all: Lasting<[PrintMode, boolean][]> = [
        [PrintMode.Expanded, true],
        [PrintMode.Flat, false],
      ];
      for (const [groupMode, isLineEmpty] of all) {
        this.f.writeElement({
          kind: FormatElementKind.Tag,
          value: { kind: TagKind.StartConditionalContent, value: Condition.new(groupMode).withWithGroupId(id) },
        });
        this.writeLines(mode2, count, isLineEmpty);
        this.f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndConditionalContent } });
      }
    } else {
      this.writeLines(mode2, count, (emptyLine as EmptyLine).kind !== EmptyLineKind.No);
    }
    if (extraSpaces > 0) {
      const condition = Condition.new(PrintMode.Flat);
      this.f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartConditionalContent, value: condition } });
      for (let i = 0; i < extraSpaces; i++) this.f.writeToken(" ");
      this.f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndConditionalContent } });
    }
    this.emptyLine = mode2 === LineMode.Hard ? { kind: EmptyLineKind.Yes } : { kind: EmptyLineKind.IfGroupBreaks };
  }

  /** `isLineEmpty` means the current line is empty, so the `ir` printer will skip the first line break. */
  writeLines(this: Pinned<Writer>, mode: LineMode, count: u32, isLineEmpty: boolean): void {
    const breaksPrintedByMode = isLineEmpty ? 0 : 1;
    if (mode === LineMode.Hard && isLineEmpty) {
      // The first `Hard` only resets the pending indentation, so it isn't printed on the empty lines.
      this.f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartDedent, value: DedentMode.Root } });
      this.f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Hard });
      this.f.writeText(repeat(letters("\n"), count).bytes(), textWidthMultiline(0));
      // The first one ends the current line and trims its trailing whitespace.
      this.f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndDedent, value: DedentMode.Root } });
      this.f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Hard });
      return;
    }
    if (mode === LineMode.Hard && count > 2) {
      this.f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Hard });
      this.writeLines(mode, (count - 1) >>> 0, true);
      return;
    }
    const withEmptyLine = count > breaksPrintedByMode;
    this.f.writeElement({
      kind: FormatElementKind.Line,
      value: !withEmptyLine
        ? mode
        : mode === LineMode.Soft && withEmptyLine
          ? LineMode.SoftEmpty
          : mode === LineMode.SoftOrSpace && withEmptyLine
            ? LineMode.SoftOrSpaceEmpty
            : LineMode.Empty,
    });
  }

  /** Call this right after the group `id` ends if the last thing in it is a line break. */
  noteLineAtEndOfGroup(this: Pinned<Writer>, id: GroupId): void {
    this.emptyLine = { kind: EmptyLineKind.IfGroupHasBroken, value: id } as EmptyLine;
  }

  /** Writes the start or end tag of a construct that decides for itself whether its line breaks break. */
  tag(this: Pinned<Writer>, tag: Tag): void {
    this.flush();
    // `IfGroupBreaks` survives entering a nested group, because a line break in there only breaks if the enclosing
    // group's do too.
    if (
      this.emptyLine.kind === EmptyLineKind.IfGroupBreaks &&
      !(tag.kind === TagKind.StartGroup || tag.kind === TagKind.StartFill || tag.kind === TagKind.StartEntry)
    ) {
      this.emptyLine = { kind: EmptyLineKind.No } as EmptyLine;
    }
    this.f.writeElement({ kind: FormatElementKind.Tag, value: tag });
  }

  /** Writes a start or end tag that only changes indentation. */
  indentTag(this: Pinned<Writer>, tag: Tag): void {
    this.flush();
    this.f.writeElement({ kind: FormatElementKind.Tag, value: tag });
  }

  line(this: Pinned<Writer>): void {
    this.addLine(LineMode.SoftOrSpace);
  }

  softline(this: Pinned<Writer>): void {
    this.addLine(LineMode.Soft);
  }

  hardline(this: Pinned<Writer>): void {
    this.addLine(LineMode.Hard);
  }

  /**
   * Prints a `hardline` after `line`, which is the output of another formatter. That formatter only prints trailing
   * spaces and tabs that must be kept, and a `hardline` would trim them. A line break printed as text doesn't, and
   * the `hardline` after it then only indents.
   */
  hardlineAfter(this: Pinned<Writer>, line: Bytes): void {
    if (!(line.length > 0 && (line[line.length - 1] === 32 || line[line.length - 1] === 9))) {
      this.hardline();
      return;
    }
    this.flush();
    this.f.writeText(letters("\n"), textWidthMultiline(0));
    this.f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Hard });
    this.emptyLine = { kind: EmptyLineKind.Yes } as EmptyLine;
  }

  breakParent(this: Pinned<Writer>): void {
    this.flush();
    this.f.writeElement({ kind: FormatElementKind.ExpandParent });
  }

  noteText(this: Pinned<Writer>, text: Bytes): void {
    "use inline";
    this.emptyLine = endsWithText(text, "\n") ? { kind: EmptyLineKind.Yes } : { kind: EmptyLineKind.No };
  }

  /** A keyword or punctuator. */
  token(this: Pinned<Writer>, text: string): void {
    this.flush();
    this.emptyLine = { kind: EmptyLineKind.No } as EmptyLine;
    this.f.writeToken(text);
  }

  /** `replaceEndOfLine(text)`: each line break in it becomes a `literalline`. */
  text(this: Pinned<Writer>, text: Bytes): void {
    "use inline";
    if (text.length === 0) return;
    this.flush();
    this.noteText(text);
    this.f.writeText(text, null);
  }

  /** A string that Prettier prints as is, so a line break in it is just a zero-width character. */
  string(this: Pinned<Writer>, text: Bytes): void {
    "use inline";
    if (text.length === 0) return;
    this.flush();
    this.noteText(text);
    writeString(text, this.f);
  }

  /** Like `Writer.text`, for whatever `build` appends to its vector. */
  builtText(this: Pinned<Writer>, build: (a: Pinned<Buf>) => void): void {
    "use inline";
    const start = this.f.storage.text.length;
    build(this.f.storage.text);
    this.textBuiltFrom(start);
  }

  /** Writes `storage.text[start..]` as one text. */
  textBuiltFrom(this: Pinned<Writer>, start: usize): void {
    if (!(start <= this.f.storage.text.length && start !== this.f.storage.text.length)) return;
    const text = cut(this.f.storage.text.room, start, this.f.storage.text.length);
    const len = text.length >>> 0;
    const endsWithLineBreak = endsWithText(text, "\n");
    const width = textWidthFromTextAs(text, this.f.options().flavor);
    this.flush();
    this.emptyLine = endsWithLineBreak ? { kind: EmptyLineKind.Yes } : { kind: EmptyLineKind.No };
    this.f.writeElement({ kind: FormatElementKind.OwnedText, value: new Text(start >>> 0, len, width) });
  }

  /** `replaceEndOfLine(text.replaceAll(byte, replacement))` */
  textReplacing(this: Pinned<Writer>, text: Bytes, byte: u8, replacement: Bytes): void {
    if (!containsChar(text, byte)) {
      this.text(text);
      return;
    }
    this.builtText(out => {
      let rest = text;
      for (;;) {
        const at = indexOfCharUsize(rest, byte);
        if (at === null) break;
        out.add(cut(rest, 0, at));
        out.add(replacement);
        rest = cut(rest, at + 1);
      }
      out.add(rest);
    });
  }

  /**
   * Writes the output of another formatter, whose lines get the current indentation. A line break inside one of its
   * texts is marked as `\r\n`. See `FormatOptions.isInMarkdown`.
   */
  printedText(this: Pinned<Writer>, text: Bytes): void {
    let rest = text;
    for (;;) {
      // Find the first line break that isn't part of a text.
      let end: usize = 0;
      let hasLineBreaks: boolean = false;
      for (;;) {
        const index = indexOfCharUsize(cut(rest, end), 10);
        if (index === null) break;
        const at = end + index;
        if (!endsWithText(cut(rest, 0, at), "\r")) break;
        end = at + 1;
        hasLineBreaks = true;
      }
      const index = indexOfCharUsize(cut(rest, end), 10);
      const end2 = index !== null ? end + index : rest.length;
      const line = cut(rest, 0, end2);
      if (!hasLineBreaks) {
        this.text(line);
      } else {
        this.builtText(out => {
          const iterator = split(line, letters("\r\n"));
          let count = 0;
          for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
            const i = count++;
            if (i > 0) out.push(10);
            out.add(part);
          }
        });
      }
      const from = end2 + 1;
      if (from > rest.length) return;
      const after = cut(rest, from);
      this.hardlineAfter(line);
      rest = after;
    }
  }

  startGroup(this: Pinned<Writer>): void {
    this.tag({ kind: TagKind.StartGroup, value: Group.new() });
  }

  startGroupWith(this: Pinned<Writer>, shouldBreak: boolean, id: GroupId | null): void {
    const mode = shouldBreak ? GroupMode.Expand : GroupMode.Flat;
    this.tag({ kind: TagKind.StartGroup, value: Group.new().withWithId(id).withWithMode(mode) });
  }

  endGroup(this: Pinned<Writer>): void {
    this.tag({ kind: TagKind.EndGroup });
  }

  startIndent(this: Pinned<Writer>): void {
    "use inline";
    this.indentTag({ kind: TagKind.StartIndent });
    const indentLevel = this.indentLevel;
    this.indentLevel = indentLevel !== null ? (indentLevel + 1) >>> 0 : null;
  }

  endIndent(this: Pinned<Writer>): void {
    "use inline";
    this.indentTag({ kind: TagKind.EndIndent });
    const indentLevel = this.indentLevel;
    this.indentLevel = indentLevel !== null ? Math.max(indentLevel - 1, 0) : null;
  }

  /** `dedent(..)` */
  startDedent(this: Pinned<Writer>): void {
    "use inline";
    this.indentTag({ kind: TagKind.StartDedent, value: DedentMode.Level });
    const indentLevel = this.indentLevel;
    this.indentLevel = indentLevel !== null ? Math.max(indentLevel - 1, 0) : null;
  }

  endDedent(this: Pinned<Writer>): void {
    "use inline";
    this.indentTag({ kind: TagKind.EndDedent, value: DedentMode.Level });
    const indentLevel = this.indentLevel;
    this.indentLevel = indentLevel !== null ? (indentLevel + 1) >>> 0 : null;
  }

  /**
   * Prettier's `line`, exactly. When it doesn't break it prints a space, even at the start of a line or after
   * another space, where the `ir` printer would drop it. `Writer.line` is enough for HTML, which never has two in
   * a row or one at the start of a line.
   */
  lineOrLiteralSpace(this: Pinned<Writer>): void {
    "use inline";
    this.addLine(LineMode.SoftOrSpace);
    this.pendingSpaces = (this.pendingSpaces + 1) >>> 0;
  }

  /** `lineSuffix(..)` */
  startLineSuffix(this: Pinned<Writer>): void {
    this.tag({ kind: TagKind.StartLineSuffix });
  }

  endLineSuffix(this: Pinned<Writer>): void {
    this.tag({ kind: TagKind.EndLineSuffix });
  }

  /** `lineSuffixBoundary` */
  lineSuffixBoundary(this: Pinned<Writer>): void {
    this.flush();
    this.f.writeElement({ kind: FormatElementKind.LineSuffixBoundary });
  }

  /** `dedentToRoot(softline)` */
  softlineDedentedToRoot(this: Pinned<Writer>): void {
    "use inline";
    this.indentTag({ kind: TagKind.StartDedent, value: DedentMode.Root });
    this.softline();
    this.indentTag({ kind: TagKind.EndDedent, value: DedentMode.Root });
  }

  /** `indentIfBreak(.., { groupId })`. Pass the returned value to `Writer.endIndentIfBreak`. */
  startIndentIfBreak(this: Pinned<Writer>, groupId: GroupId): u32 | null {
    "use inline";
    this.indentTag({ kind: TagKind.StartIndentIfGroupBreaks, value: groupId });
    const old = this.indentLevel;
    this.indentLevel = null;
    return old;
  }

  endIndentIfBreak(this: Pinned<Writer>, groupId: GroupId, indentLevel: u32 | null): void {
    "use inline";
    this.indentTag({ kind: TagKind.EndIndentIfGroupBreaks, value: groupId });
    this.indentLevel = indentLevel;
  }

  startFill(this: Pinned<Writer>): void {
    this.tag({ kind: TagKind.StartFill });
  }

  endFill(this: Pinned<Writer>): void {
    this.tag({ kind: TagKind.EndFill });
  }

  startItem(this: Pinned<Writer>): void {
    this.tag({ kind: TagKind.StartEntry });
  }

  endItem(this: Pinned<Writer>): void {
    this.tag({ kind: TagKind.EndEntry });
  }

  /**
   * Starts content that's only printed if the group `groupId` is broken (`isBroken`), or only if it isn't. `null`
   * means the enclosing group.
   */
  startIf(this: Pinned<Writer>, isBroken: boolean, groupId: GroupId | null): void {
    "use inline";
    const mode = isBroken ? PrintMode.Expanded : PrintMode.Flat;
    this.tag({ kind: TagKind.StartConditionalContent, value: Condition.new(mode).withWithGroupId(groupId) });
  }

  endIf(this: Pinned<Writer>): void {
    this.tag({ kind: TagKind.EndConditionalContent });
  }

  /** `ifBreak(softline, "", { groupId })` */
  softlineIfBreak(this: Pinned<Writer>, groupId: GroupId): void {
    this.startIf(true, groupId);
    this.softline();
    this.endIf();
  }

  /** `ifBreak(text)` */
  tokenIfBreak(this: Pinned<Writer>, text: string): void {
    this.startIf(true, null);
    this.token(text);
    this.endIf();
  }

  /** Calls `write` to write content that neither starts nor ends with a line break. */
  foreign<R>(this: Pinned<Writer>, write: (a: Pinned<IrFormatterFormatter>) => R): R {
    this.flush();
    const start = this.f.elements().length;
    const result = write(this.f);
    if (this.f.elements().length > start) this.emptyLine = { kind: EmptyLineKind.No } as EmptyLine;
    return result;
  }

  /** Calls `write` to write content that neither starts nor ends with a line break. */
  foreignAIrFormatterFormatterVoid(this: Pinned<Writer>, write: (a: Pinned<IrFormatterFormatter>) => void): void {
    this.flush();
    const start = this.f.elements().length;
    write(this.f);
    if (this.f.elements().length > start) this.emptyLine = { kind: EmptyLineKind.No } as EmptyLine;
  }

  /** Starts content that may end up being discarded. Pass the returned `Attempt` to `Writer.endAttempt`. */
  startAttempt(this: Pinned<Writer>): Attempt {
    this.flush();
    return new Attempt(this.f.startCapture(), this.emptyLine, this.indentLevel);
  }

  /** Marks the start or end of the text region that contains the cursor. */
  cursorMark(this: Pinned<Writer>, mark: CursorMark): void {
    this.flush();
    this.f.writeElement({ kind: FormatElementKind.Cursor, value: mark });
  }

  /** Like `Writer.startAttempt`, for content that goes after a string that hasn't been written yet. */
  startAttemptAfterText(this: Pinned<Writer>): Attempt {
    "use inline";
    const attempt = this.startAttempt();
    this.emptyLine = { kind: EmptyLineKind.No } as EmptyLine;
    return attempt;
  }

  /** Ends the attempt. Its content becomes part of the document if `isKept`, which is also the return value. */
  endAttempt(this: Pinned<Writer>, attempt: Attempt, isKept: boolean): boolean {
    if (isKept) {
      this.flush();
    } else {
      this.pendingLine = null;
      this.pendingSpaces = 0;
      this.emptyLine = attempt.emptyLine;
      this.indentLevel = attempt.indentLevel;
    }
    const captured = this.f.endCapture(attempt.slot);
    if (isKept && captured.len > 0) this.f.writeElement({ kind: FormatElementKind.Interned, value: captured });
    return isKept;
  }

  /**
   * Ends the attempt without adding its content to the document. Returns the content if `isKept` and it isn't
   * empty.
   */
  endAttemptAsContent(this: Pinned<Writer>, attempt: Attempt, isKept: boolean): Interned | null {
    if (isKept) {
      this.flush();
    } else {
      this.pendingLine = null;
      this.pendingSpaces = 0;
    }
    this.emptyLine = attempt.emptyLine;
    this.indentLevel = attempt.indentLevel;
    const endCapture = this.f.endCapture(attempt.slot);
    return isKept && endCapture.len > 0 ? endCapture : null;
  }

  /** Writes any pending line breaks. */
  finish(this: Pinned<Writer>): void {
    this.flush();
  }
}

/** See `Writer.startAttempt`. */
export class Attempt implements Value {
  constructor(
    readonly slot: usize,
    readonly emptyLine: EmptyLine,
    readonly indentLevel: u32 | null,
  ) {}
}
