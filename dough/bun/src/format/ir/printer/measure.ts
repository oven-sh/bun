"use on demand";
"use among threads";
import { bitOf } from "dough";
import { type PrintMode, TagKind } from "../element.ts";
import { type FormatElement, FormatElementKind } from "../formatter.ts";
import { type Elements, PrintError, type Printer, ThrownPrintError, indentionAlign, indentionLevel } from "./index.ts";

export const enum Fits {
  Yes,
  No,
  /** It depends on what follows. */
  Maybe,
}

/**
 * The state of a measurement. It doesn't modify the printer's queue and frames. It only tracks how many of them are
 * left, and puts what it adds in `measureQueue` and `measureFrames`. So only one measurement can run at a time.
 */
export class Measure implements Value {
  constructor(
    public lineWidth: usize,
    /** Width of the indentation pending before the next text. */
    public pendingIndent: usize,
    public pendingSpace: boolean,
    /**
     * The space is pending because of a `FormatElement.Space`. That's a text to Prettier, so it counts even if no
     * text follows it on the line.
     */
    public isSpaceElementPending: boolean,
    public hasLineSuffix: boolean,
    public mustBeFlat: boolean,
    /** If true, measured groups are skipped using their `Flat`. */
    readonly usesFlat: boolean,
    /** Content that contains a group with an id has been skipped, so that group's mode hasn't been recorded. */
    public hasSkippedGroupIds: boolean,
    public elements: Elements,
    /**
     * Number of runs left in the printer's queue. If it's one more than the queue's length, the extra one is the
     * printer's current run, which comes first.
     */
    public queueLen: usize,
    /** Number of the printer's frames that are left. */
    public framesLen: usize,
    public mode: PrintMode,
  ) {}

  /** Starts at the printer's current position. */
  static new(printer: Pinned<Printer>, usesFlat: boolean): Measure {
    printer.buffers.measureQueue.length = 0;
    printer.buffers.measureFrames.length = 0;
    const indent = printer.pendingIndent;
    return new Measure(
      printer.lineWidth,
      indentionLevel(indent) * printer.options.indentWidth + indentionAlign(indent),
      printer.pendingSpace,
      /* isSpaceElementPending */ printer.pendingSpace,
      /* hasLineSuffix */ printer.buffers.lineSuffixes.length !== 0,
      /* mustBeFlat */ false,
      usesFlat,
      /* hasSkippedGroupIds */ false,
      printer.elements,
      printer.buffers.queue.length,
      printer.buffers.frames.length,
      printer.mode,
    );
  }

  /** True if the line is already wider than `printWidth`. */
  isPast(this: Pinned<Measure>, printWidth: usize): boolean {
    "use inline";
    return this.lineWidth + this.pendingIndent + bitOf(this.pendingSpace) > printWidth;
  }
}

/** Measures to the end of the document, which in practice means to the first line break. */
export class AllPredicate implements Value {
  unused: u8 = 0;

  isEnd(this: Pinned<AllPredicate>, element: FormatElement): boolean | ThrownPrintError {
    return false;
  }
}

/** Measures from a `Tag.StartEntry` to its `Tag.EndEntry`. */
export class SingleEntryPredicate implements Value {
  constructor(
    public depth: usize,
    public isDone: boolean,
  ) {}

  static default(): SingleEntryPredicate {
    return new SingleEntryPredicate(0, false);
  }

  isEnd(this: Pinned<SingleEntryPredicate>, element: FormatElement): boolean | ThrownPrintError {
    if (this.isDone) return true;
    matched: {
      switch (element.kind) {
        case FormatElementKind.Tag:
          if (element.value.kind === TagKind.StartEntry) {
            this.depth++;
            break matched;
          }
          if (element.value.kind === TagKind.EndEntry) {
            if (this.depth < 1) return new ThrownPrintError(PrintError.InvalidDocument);
            this.depth -= 1;
            this.isDone = this.depth === 0;
            break matched;
          }
          break;
        case FormatElementKind.Interned:
        case FormatElementKind.Skip:
        case FormatElementKind.Nop:
        case FormatElementKind.Cursor:
          break matched;
      }
      if (this.depth === 0) return new ThrownPrintError(PrintError.InvalidDocument);
    }
    return this.isDone;
  }
}
