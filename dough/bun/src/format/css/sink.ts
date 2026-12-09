"use on demand";
"use among threads";
import { type Bytes, NOTHING, bytesNear, cut } from "../../../rust/bytes.ts";
import { Vec } from "../../../rust/vec.ts";
import { type Doc, Elements, Group, IndentCommandKind, Line, type Printer } from "./doc.ts";
import type { FormatError } from "../index.ts";
import { stringWidth } from "../ir/width.ts";

/** The separator between two items of a `fill`. */
export const enum Separator {
  Line,
  SoftLine,
  HardLine,
  /** `dedent(line)` */
  DedentedLine,
  /** `dedent(hardline)` */
  DedentedHardLine,
}

/** The sink's state at the start of a unit. */
export class Mark implements Value {
  constructor(
    readonly len: usize,
    readonly lineStart: usize,
    readonly lineStartColumn: usize,
    readonly indent: u32,
    readonly outerIndents: usize,
  ) {}
}

export class Sink implements Value {
  constructor(
    /** `null` if the caller only wants the document. */
    public printer: Pinned<Printer> | null,
    /** True if writes go to `elements` instead of straight to the output. */
    public isDocument: boolean,
    readonly elements: Inline<Pinned<Elements>>,
    /** Start positions of the open `removeLines` regions. */
    readonly withoutLines: Inline<Pinned<Vec<usize>>>,
    public indent: u32,
    /** Saved values of `indent`, restored by `endIndent`. */
    readonly outerIndents: Inline<Pinned<Vec<u32>>>,
    /** The number of open groups that are being written flat. */
    public flatGroups: u32,
    /**
     * The output offset just after the current line's indentation, or after the part of the line that the doc printer
     * wrote, and the column at that offset.
     */
    public lineStart: usize,
    public lineStartColumn: usize,
    /** True if a group has been written flat on the current line. */
    public hasGroupInLine: boolean,
    /** How many times something other than text has gone to the output. */
    public lineBreaks: u32,
    /** The unit needs a document. */
    public needsDocument: boolean,
    /** The style sheet is embedded in HTML, where Prettier runs `cleanDoc` on its document. */
    readonly isCleaned: boolean,
  ) {}

  moved(): Sink {
    return new Sink(
      this.printer,
      this.isDocument,
      this.elements.moved(),
      this.withoutLines.moved(),
      this.indent,
      this.outerIndents.moved(),
      this.flatGroups,
      this.lineStart,
      this.lineStartColumn,
      this.hasGroupInLine,
      this.lineBreaks,
      this.needsDocument,
      this.isCleaned,
    );
  }

  static toOutput(printer: Pinned<Printer>, isCleaned: boolean): Sink {
    "use inline";
    return new Sink(
      printer,
      /* isDocument */ false,
      Elements.default(),
      /* withoutLines */ new Vec<usize>(),
      /* indent */ 0,
      /* outerIndents */ new Vec<u32>(),
      /* flatGroups */ 0,
      /* lineStart */ printer.out.length,
      /* lineStartColumn */ 0,
      /* hasGroupInLine */ false,
      /* lineBreaks */ 0,
      /* needsDocument */ false,
      isCleaned,
    );
  }

  static toDocument(): Sink {
    "use inline";
    return new Sink(
      /* printer */ null,
      /* isDocument */ true,
      Elements.default(),
      /* withoutLines */ new Vec<usize>(),
      /* indent */ 0,
      /* outerIndents */ new Vec<u32>(),
      /* flatGroups */ 0,
      /* lineStart */ 0,
      /* lineStartColumn */ 0,
      /* hasGroupInLine */ false,
      /* lineBreaks */ 0,
      /* needsDocument */ false,
      /* isCleaned */ false,
    );
  }

  /** Returns everything written to a `Sink.toDocument()`. */
  intoDocument(this: Pinned<Sink>): Doc {
    return this.elements.toTree();
  }

  /** Not everything could be written, so the output is unusable. */
  fail(this: Pinned<Sink>, failure: FormatError): void {
    "use inline";
    const printer = this.printer;
    if (printer !== null) printer.fail(failure);
  }

  /** Returns the failure, if any, that made the output unusable. */
  result(this: Pinned<Sink>): void {
    "use inline";
    const printer = this.printer;
    if (printer !== null) printer.result();
  }

  /**
   * Starts a unit: output that isn't inside a group and is followed by a line break. Returns `null` if it's already
   * going to a document, or if it's part of something larger that would be rewritten as a whole.
   */
  startUnit(this: Pinned<Sink>): Mark | null {
    const printer = this.printer;
    if (printer === null) return null;
    if (this.isDocument || this.hasGroupInLine || this.needsDocument || this.flatGroups > 0) return null;
    return new Mark(printer.out.length, this.lineStart, this.lineStartColumn, this.indent, this.outerIndents.length);
  }

  /** Ends a unit. If it returns `false`, the unit must be written again between `startDocument` and `endDocument`. */
  endUnit(this: Pinned<Sink>): boolean {
    this.checkLine();
    this.hasGroupInLine = false;
    const old = this.needsDocument;
    this.needsDocument = false;
    return !old;
  }

  /** Rolls back the output of the unit that started at `mark`. From now on, writes go to a document. */
  startDocument(this: Pinned<Sink>, mark: Mark): void {
    const printer = this.printer;
    if (printer !== null) printer.out.truncate(mark.len);
    this.lineStart = mark.lineStart;
    this.lineStartColumn = mark.lineStartColumn;
    this.indent = mark.indent;
    this.outerIndents.truncate(mark.outerIndents);
    this.flatGroups = 0;
    this.elements.clear();
    this.isDocument = true;
  }

  /** True if a text of `len` characters fits on the line. */
  hasRoomFor(this: Pinned<Sink>, len: usize): boolean {
    "use inline";
    const printer = this.printer;
    return printer === null || this.lineStartColumn + (printer.out.length - this.lineStart) + len <= printer.width;
  }

  /** Prints the document that the unit was written to. */
  endDocument(this: Pinned<Sink>): void {
    this.isDocument = false;
    this.lineBreaks = (this.lineBreaks + 1) >>> 0;
    const column = this.column();
    const printer = this.printer;
    if (printer !== null) {
      this.lineStartColumn = printer.print(this.elements, this.indent, column);
      this.lineStart = printer.out.length;
    }
  }

  /** Writes `document`, which isn't inside a group and ends with a line break. */
  document(this: Pinned<Sink>, document: Doc): void {
    "use inline";
    if (!this.writesDirectly()) {
      this.elements.document(document);
      return;
    }
    this.elements.clear();
    this.elements.document(document);
    this.endDocument();
  }

  column(this: Pinned<Sink>): usize {
    const printer = this.printer;
    const bytes =
      printer !== null ? (this.lineStart <= printer.out.length ? cut(printer.out.room, this.lineStart, printer.out.length) : null) : null;
    const lineSoFar = bytes ?? NOTHING;
    return this.lineStartColumn + stringWidth(lineSoFar);
  }

  /** Called when the current line is complete. The unit fails if the line has a flat group on it and is too long. */
  checkLine(this: Pinned<Sink>): void {
    "use inline";
    if (this.hasGroupInLine) {
      const printer = this.printer;
      if (printer !== null && this.column() > printer.width) this.needsDocument = true;
    }
  }

  /** Returns the current output position for `writtenSince`, or `null` unless writes go straight to the output. */
  position(this: Pinned<Sink>): [usize, u32] | null {
    "use inline";
    const printer = this.printer;
    if (!(printer !== null && this.writesDirectly() && !this.needsDocument)) return null;
    return [printer.out.length, this.lineBreaks];
  }

  /** Returns the output since `position` if it's all on one line, and whether that line has a group on it. */
  writtenSince(this: Pinned<Sink>, given: [usize, u32]): [Bytes, boolean] | null {
    const [len, lineBreaks] = given;
    const printer = this.printer;
    if (!(printer !== null && this.writesDirectly() && !this.needsDocument && this.lineBreaks === lineBreaks)) return null;
    if (len > printer.out.length) return null;
    return [cut(printer.out.room, len, printer.out.length), this.hasGroupInLine];
  }

  /** Writes output that `writtenSince` returned earlier. */
  replayOutput(this: Pinned<Sink>, text: Bytes, hasGroup: boolean): void {
    this.text(text);
    this.hasGroupInLine ||= hasGroup;
  }

  writesDirectly(this: Pinned<Sink>): boolean {
    return !this.isDocument;
  }

  text(this: Pinned<Sink>, text: Bytes): void {
    "use inline";
    if (this.isDocument) {
      this.elements.text(text);
      return;
    }
    const printer = this.printer;
    if (printer !== null) printer.writeText(text);
  }

  token(this: Pinned<Sink>, text: string): void {
    "use inline";
    if (this.isDocument) {
      this.elements.token(text);
      return;
    }
    const printer = this.printer;
    if (printer !== null) {
      if (text.length === 1) {
        const byte = text.charCodeAt(0);
        printer.out.push(byte);
        return;
      }
      printer.out.addText(text);
    }
  }

  /** Writes a line break outside of any flat group. */
  writeLineBreak(this: Pinned<Sink>): void {
    this.checkLine();
    this.hasGroupInLine = false;
    this.lineBreaks = (this.lineBreaks + 1) >>> 0;
    const printer = this.printer;
    if (printer !== null) {
      this.lineStartColumn = printer.writeHardLine(this.indent);
      this.lineStart = printer.out.length;
    }
  }

  line(this: Pinned<Sink>): void {
    if (this.isDocument) {
      this.elements.line(Line.Space);
      return;
    }
    if (this.flatGroups > 0) {
      this.token(" ");
      return;
    }
    this.writeLineBreak();
  }

  /** `literallineWithoutBreakParent` */
  literalLine(this: Pinned<Sink>): void {
    "use inline";
    if (this.isDocument) {
      this.elements.line(Line.Literal);
      return;
    }
    this.needsDocument = true;
  }

  breakParent(this: Pinned<Sink>): void {
    "use inline";
    if (this.isDocument) {
      this.elements.breakParent();
      return;
    }
    if (this.flatGroups > 0) this.needsDocument = true;
  }

  lineSuffixBoundary(this: Pinned<Sink>): void {
    "use inline";
    // There's never a line suffix when writing straight to the output.
    if (this.isDocument) this.elements.lineSuffixBoundary();
  }

  /** `ifBreak(text)` */
  ifBreak(this: Pinned<Sink>, text: string): void {
    if (this.isDocument) {
      this.elements.startIfBreak(0);
      this.elements.text(bytesNear(text));
      this.elements.otherwise();
      this.elements.endIfBreak();
      return;
    }
    if (this.flatGroups === 0) this.token(text);
  }

  startGroup(this: Pinned<Sink>, shouldBreak: boolean): void {
    if (this.isDocument) {
      this.elements.startGroup(new Group(shouldBreak, 0, false));
      return;
    }
    if (this.flatGroups > 0) {
      this.needsDocument ||= shouldBreak;
      this.flatGroups = (this.flatGroups + 1) >>> 0;
      return;
    }
    if (!shouldBreak) {
      this.flatGroups = 1;
      this.hasGroupInLine = true;
    }
  }

  endGroup(this: Pinned<Sink>): void {
    "use inline";
    if (this.isDocument) {
      this.elements.endGroup();
      return;
    }
    this.flatGroups = Math.max(this.flatGroups - 1, 0);
  }

  startIndent(this: Pinned<Sink>): void {
    if (this.isDocument) {
      this.elements.startIndent({ kind: IndentCommandKind.Indent });
      return;
    }
    if (this.flatGroups === 0) {
      const printer = this.printer;
      if (printer !== null) {
        this.outerIndents.push(this.indent);
        this.indent = printer.indented(this.indent);
      }
    }
  }

  startDedent(this: Pinned<Sink>): void {
    if (this.isDocument) {
      this.elements.startIndent({ kind: IndentCommandKind.Dedent });
      return;
    }
    if (this.flatGroups === 0) {
      const printer = this.printer;
      if (printer !== null) {
        this.outerIndents.push(this.indent);
        this.indent = printer.dedented(this.indent);
      }
    }
  }

  /** Ends an `indent` or a `dedent`. */
  endIndent(this: Pinned<Sink>): void {
    if (this.isDocument) {
      this.elements.endIndent();
      return;
    }
    if (this.flatGroups === 0) {
      const x = this.outerIndents.length > 0 ? this.outerIndents.pop() : null;
      this.indent = x ?? 0;
    }
  }

  /** Starts a `fill` and its first item. */
  startFill(this: Pinned<Sink>): void {
    if (this.isDocument) {
      this.elements.startFill();
      this.elements.startItem();
      return;
    }
    if (this.flatGroups === 0) {
      // Only the doc printer can work out how much fits on each line.
      this.needsDocument = true;
    }
  }

  /** Ends an item, writes `separator` and starts the next item. */
  fillSeparator(this: Pinned<Sink>, separator: Separator): void {
    if (!this.isDocument) {
      switch (separator) {
        case Separator.Line:
        case Separator.DedentedLine:
          this.token(" ");
          return;
        case Separator.SoftLine:
          return;
        default:
          this.needsDocument = true;
          return;
      }
    }
    const elements = this.elements;
    elements.endItem();
    elements.startItem();
    const isDedented = separator === Separator.DedentedLine || separator === Separator.DedentedHardLine;
    if (isDedented) elements.startIndent({ kind: IndentCommandKind.Dedent });
    switch (separator) {
      case Separator.Line:
      case Separator.DedentedLine:
        elements.line(Line.Space);
        break;
      case Separator.SoftLine:
        elements.line(Line.Soft);
        break;
      default:
        elements.hardLine();
        break;
    }
    if (isDedented) elements.endIndent();
    elements.endItem();
    elements.startItem();
  }

  /** See `Elements.nestFill`. */
  nestFill(this: Pinned<Sink>): void {
    "use inline";
    if (this.isDocument) this.elements.nestFill();
  }

  /** Inserts an empty item and a `hardline` separator before the `fill`'s items. */
  startFillWithHardLine(this: Pinned<Sink>): void {
    "use inline";
    if (this.isDocument) this.elements.startFillWithHardLine();
  }

  endFill(this: Pinned<Sink>): void {
    "use inline";
    if (this.isDocument) {
      this.elements.endItem();
      if (this.isCleaned) {
        this.elements.endCleanedFill();
        return;
      }
      this.elements.endFill();
    }
  }

  /** Ends a `fill`, but turns it into a plain array of its items. */
  endFillAsArray(this: Pinned<Sink>): void {
    "use inline";
    if (this.isDocument) {
      this.elements.endItem();
      this.elements.endFillAsArray();
    }
  }

  startLineSuffix(this: Pinned<Sink>): void {
    if (this.isDocument) {
      this.elements.startLineSuffix();
      return;
    }
    this.needsDocument = true;
  }

  endLineSuffix(this: Pinned<Sink>): void {
    "use inline";
    if (this.isDocument) this.elements.endLineSuffix();
  }

  /** Starts a region that `removeLines` is applied to. */
  startWithoutLines(this: Pinned<Sink>): void {
    "use inline";
    if (this.isDocument) {
      this.withoutLines.push(this.elements.position());
      return;
    }
    this.needsDocument = true;
  }

  endWithoutLines(this: Pinned<Sink>): void {
    "use inline";
    if (this.isDocument) {
      const start = this.withoutLines.length > 0 ? this.withoutLines.pop() : null;
      if (start !== null) this.elements.removeLinesFrom(start);
    }
  }
}

export function sinkSoftLine(self: Pinned<Sink>): void {
  "use inline";
  if (self.isDocument) {
    self.elements.line(Line.Soft);
    return;
  }
  if (self.flatGroups === 0) self.writeLineBreak();
}

export function sinkHardLine(self: Pinned<Sink>): void {
  "use inline";
  if (self.isDocument) {
    self.elements.hardLine();
    return;
  }
  if (self.flatGroups > 0) {
    self.needsDocument = true;
    return;
  }
  self.writeLineBreak();
}
