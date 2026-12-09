"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { saturatingAddU32 } from "../../../../rust/integers.ts";
import { either } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, copyOver, letters, subarray } from "dough";
import { split } from "../../../bun-core/string/immutable.ts";
import type { StackCheck } from "../../../bun-core/util.ts";
import { type FormatError, FormatErrorKind } from "../../index.ts";
import {
  type BestFitting,
  CursorMark,
  DedentMode,
  FLAT_FLAGS_ENDS_WITH_SPACE,
  FLAT_FLAGS_ENDS_WITH_SPACE_ELEMENT,
  FLAT_FLAGS_HAS_GROUP_IDS,
  FLAT_FLAGS_HAS_LINE_SUFFIX_BOUNDARY,
  FLAT_FLAGS_MEASURED,
  FLAT_FLAGS_STARTS_WITH_LINE,
  FLAT_FLAGS_STARTS_WITH_SPACE,
  Fallback,
  Flat,
  type Group,
  type GroupId,
  GroupMode,
  Interned,
  LineMode,
  PrintMode,
  TagKind,
  type Text,
  type TextWidth,
  flatFlagsHas,
  groupIdIndex,
  groupModeIsFlat,
  printModeIsFlat,
  textWidthFromJavascript,
  textWidthIsMultiline,
  textWidthIsOneString,
  textWidthSingle,
  textWidthValue,
} from "../element.ts";
import {
  END_LINE_SUFFIX,
  type FormatElement,
  FormatElementKind,
  REST_OF_INDENTED_LINE_GROUP,
  type Storage,
  lineBreak as formatterLineBreak,
} from "../formatter.ts";
import { AllPredicate, Fits, Measure, SingleEntryPredicate } from "./measure.ts";
import {
  type Flavor,
  type FormatOptions,
  IndentStyle,
  LineEnding,
  flavorIsOxfmt,
  indentStyleIsTab,
  lineEndingAsBytes,
  lineEndingResolve,
} from "../../options.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import type { Token } from "../../../model/format/ir/element.ts";
import { Out } from "../../../model/format/ir/printer/output.ts";

export const enum PrintError {
  /** Start and end tags don't match, which is a bug in the code that writes the document. */
  InvalidDocument,
  /**
   * The content being measured depends on a group that was skipped using its `Flat`. It has to be measured again,
   * element by element. Never escapes the printer.
   */
  MeasureAgain,
  /** A `GroupMode.StaysExpanded` group breaks in a variant that's being tried. Never escapes the printer. */
  StaysExpanded,
  /** Fills or variants are nested so deeply that printing them would overflow the stack. */
  NestedTooDeeply,
  /** See `isTooLong`. */
  TooLong,
}

export function formatErrorFrom(error: PrintError): FormatError {
  "use inline";
  switch (error) {
    case PrintError.InvalidDocument:
    case PrintError.MeasureAgain:
    case PrintError.StaysExpanded:
      return { kind: FormatErrorKind.InvalidDocument };
    case PrintError.NestedTooDeeply:
      return { kind: FormatErrorKind.NestedTooDeeply };
    default:
      return { kind: FormatErrorKind.TooLong };
  }
}

export class PrinterOptions implements Value {
  constructor(
    readonly indentWidth: u32,
    readonly printWidth: usize,
    readonly lineEnding: LineEnding,
    readonly indentStyle: IndentStyle,
    readonly flavor: Flavor,
    /** See `FormatOptions.isInMarkdown`. */
    readonly marksLineBreaksInTexts: boolean,
  ) {}

  static new(options: Pinned<FormatOptions>, source: Bytes): PrinterOptions {
    "use inline";
    return new PrinterOptions(
      options.indentWidth,
      /* printWidth */ options.lineWidth,
      lineEndingResolve(options.lineEnding, source),
      options.indentStyle,
      options.flavor,
      /* marksLineBreaksInTexts */ options.isInMarkdown,
    );
  }
}

/** A contiguous range of the pool: `at..end`. */
class Run implements Value {
  constructor(
    readonly at: u32,
    readonly end: u32,
  ) {}

  static of(interned: Interned): Run {
    "use inline";
    return new Run(interned.start, saturatingAddU32(interned.start, interned.len));
  }
}

/** An iterator over a `Run`. */
export class Elements implements Value {
  constructor(
    readonly rest: Lasting<FormatElement[]>,
    /** `Run.end` */
    readonly end: u32,
  ) {}

  withRest(value: Lasting<FormatElement[]>): Elements {
    "use inline";
    return new Elements(value, this.end);
  }

  static new(run: Run, pool: Lasting<FormatElement[]>): Elements {
    const rest: Lasting<FormatElement[]> = run.at <= run.end && run.end <= pool.length ? subarray(pool, run.at, run.end) : [];
    return new Elements(rest, (run.at + rest.length) >>> 0);
  }

  /** Returns the next element's index. */
  at(): u32 {
    "use inline";
    return (this.end - (this.rest.length >>> 0)) >>> 0;
  }

  /** Returns the remaining elements. */
  run(): Run {
    return new Run(this.at(), this.end);
  }

  isEmpty(): boolean {
    return this.rest.length === 0;
  }

  skip(count: u32): Elements {
    "use inline";
    let self: Elements = this;
    const all: Lasting<FormatElement[]> = count <= self.rest.length ? subarray(self.rest, count) : [];
    self = self.withRest(all);
    return self;
  }
}

function elementsNext(self: Ref<Elements>): FormatElement | null {
  "use inline";
  const left = self.value.rest;
  if (left.length > 0) self.value = self.value.withRest(subarray(left, 1));
  return left.length > 0 ? left[0] : null;
}

/** Moves forward so the element at `index` is next. `index` must not be before the current position. */
function elementsMoveTo(self: Ref<Elements>, index: u32): void {
  "use inline";
  self.value = self.value.skip(Math.max(index - self.value.at(), 0));
}

/** The tags that set the mode of their content. */
const enum FrameKind {
  Root,
  Group,
  Fill,
  /** No tag corresponds to this. See `Printer.printFillItem`. */
  FillSeparator,
  Entry,
  LineSuffix,
}

/** Pushed for a start tag and popped for its end tag. */
class Frame implements Value {
  constructor(
    readonly kind: FrameKind,
    readonly mode: PrintMode,
  ) {}
}

/** A `Printer`'s vectors, reused across files to keep their capacity. */
export class PrinterBuffers implements Value {
  constructor(
    /** Runs to print after the current one. The last entry is printed first. */
    readonly queue: Inline<Pinned<Vec<Run>>>,
    readonly frames: Inline<Pinned<Vec<Frame>>>,
    /**
     * The indentation of every enclosing indent and align. A dedent moves the top to `history`
     * and its end moves it back.
     */
    readonly indentions: Inline<Pinned<Vec<Indention>>>,
    readonly history: Inline<Pinned<Vec<Indention>>>,
    /** The indentation at each pending line suffix. */
    readonly suffixIndentions: Inline<Pinned<Vec<Indention>>>,
    readonly lineSuffixes: Inline<Pinned<Vec<[Interned, PrintMode]>>>,
    /** Indexed by `GroupId.index`. */
    readonly groupModes: Inline<Pinned<Vec<PrintMode | null>>>,
    /** A `Measure` layers these on top of `queue` and `frames`, which it doesn't modify. */
    readonly measureQueue: Inline<Pinned<Vec<Run>>>,
    readonly measureFrames: Inline<Pinned<Vec<Frame>>>,
    /** The state that `Printer.tryExpanded` restores. */
    readonly beforeTry: Inline<Pinned<BeforeTry>>,
    /** Output offsets of the last document's `FormatElement.Cursor`s. */
    readonly marks: Inline<Lasting<(u32 | null)[]>, 2>,
    public outcome: Outcome,
  ) {}

  moved(): PrinterBuffers {
    return new PrinterBuffers(
      this.queue.moved(),
      this.frames.moved(),
      this.indentions.moved(),
      this.history.moved(),
      this.suffixIndentions.moved(),
      this.lineSuffixes.moved(),
      this.groupModes.moved(),
      this.measureQueue.moved(),
      this.measureFrames.moved(),
      this.beforeTry.moved(),
      this.marks.slice(),
      this.outcome,
    );
  }

  become(this: Pinned<PrinterBuffers>, other: PrinterBuffers): void {
    this.queue.become(other.queue);
    this.frames.become(other.frames);
    this.indentions.become(other.indentions);
    this.history.become(other.history);
    this.suffixIndentions.become(other.suffixIndentions);
    this.lineSuffixes.become(other.lineSuffixes);
    this.groupModes.become(other.groupModes);
    this.measureQueue.become(other.measureQueue);
    this.measureFrames.become(other.measureFrames);
    this.beforeTry.become(other.beforeTry);
    copyOver(this.marks, 0, other.marks);
    this.outcome = other.outcome;
  }

  static default(): PrinterBuffers {
    const pair: [u32 | null, u32 | null] = [null, null];
    return new PrinterBuffers(
      /* queue */ new Vec<Run>(),
      /* frames */ new Vec<Frame>(),
      /* indentions */ new Vec<Indention>(),
      /* history */ new Vec<Indention>(),
      /* suffixIndentions */ new Vec<Indention>(),
      /* lineSuffixes */ new Vec<[Interned, PrintMode]>(),
      /* groupModes */ new Vec<PrintMode | null>(),
      /* measureQueue */ new Vec<Run>(),
      /* measureFrames */ new Vec<Frame>(),
      BeforeTry.default(),
      /* marks */ [pair[0], pair[1]],
      Outcome.default(),
    );
  }
}

/** Printed in place of statements that are printed on their own, as a `FormatElement.TokenIfBreaks`. */
export const PLACEHOLDER: string = "debugger";

/** What the statements behind a `PLACEHOLDER`, and those after the document, need to know about the printer's state. */
export class Outcome implements Value {
  constructor(
    /** The last value of `Printer.measuredGroupFits`. */
    readonly measuredGroupFits: boolean,
    readonly placeholders: u32,
    /** `Printer.measuredGroupFits` was false at one of them. */
    readonly hasPlaceholderAfterFlatLineBreak: boolean,
    /** `Printer.isTrying` was true at one of them. */
    readonly hasPlaceholderInTry: boolean,
  ) {}

  withMeasuredGroupFits(value: boolean): Outcome {
    "use inline";
    return new Outcome(/* measuredGroupFits */ value, this.placeholders, this.hasPlaceholderAfterFlatLineBreak, this.hasPlaceholderInTry);
  }

  withPlaceholders(value: u32): Outcome {
    "use inline";
    return new Outcome(this.measuredGroupFits, /* placeholders */ value, this.hasPlaceholderAfterFlatLineBreak, this.hasPlaceholderInTry);
  }

  withHasPlaceholderAfterFlatLineBreak(value: boolean): Outcome {
    "use inline";
    return new Outcome(this.measuredGroupFits, this.placeholders, /* hasPlaceholderAfterFlatLineBreak */ value, this.hasPlaceholderInTry);
  }

  withHasPlaceholderInTry(value: boolean): Outcome {
    "use inline";
    return new Outcome(this.measuredGroupFits, this.placeholders, this.hasPlaceholderAfterFlatLineBreak, /* hasPlaceholderInTry */ value);
  }

  static default(): Outcome {
    return new Outcome(
      /* measuredGroupFits */ false,
      /* placeholders */ 0,
      /* hasPlaceholderAfterFlatLineBreak */ false,
      /* hasPlaceholderInTry */ false,
    );
  }
}

/**
 * Copies of the vectors that printing does more than append to, taken before the try. The others are just truncated to
 * their old length.
 */
class BeforeTry implements Value {
  constructor(
    readonly indentions: Inline<Pinned<Vec<Indention>>>,
    readonly history: Inline<Pinned<Vec<Indention>>>,
    readonly suffixIndentions: Inline<Pinned<Vec<Indention>>>,
    readonly lineSuffixes: Inline<Pinned<Vec<[Interned, PrintMode]>>>,
    /** Groups whose mode has been recorded since the try started. */
    readonly notedGroups: Inline<Pinned<Vec<GroupId>>>,
    /**
     * `BestFitting.first` of each `Fallback.FlattestIfStable` currently being printed inside the one being
     * tried.
     */
    readonly inner: Inline<Pinned<Vec<u32>>>,
    /**
     * The ones that were being printed when a try was aborted, innermost first. Trying each one separately would abort
     * the same way, because from its first line break on, its output doesn't depend on what's before it on the line.
     */
    readonly unstable: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): BeforeTry {
    return new BeforeTry(
      this.indentions.moved(),
      this.history.moved(),
      this.suffixIndentions.moved(),
      this.lineSuffixes.moved(),
      this.notedGroups.moved(),
      this.inner.moved(),
      this.unstable.moved(),
    );
  }

  become(this: Pinned<BeforeTry>, other: BeforeTry): void {
    this.indentions.become(other.indentions);
    this.history.become(other.history);
    this.suffixIndentions.become(other.suffixIndentions);
    this.lineSuffixes.become(other.lineSuffixes);
    this.notedGroups.become(other.notedGroups);
    this.inner.become(other.inner);
    this.unstable.become(other.unstable);
  }

  static default(): BeforeTry {
    "use inline";
    return new BeforeTry(
      /* indentions */ new Vec<Indention>(),
      /* history */ new Vec<Indention>(),
      /* suffixIndentions */ new Vec<Indention>(),
      /* lineSuffixes */ new Vec<[Interned, PrintMode]>(),
      /* notedGroups */ new Vec<u32>(),
      /* inner */ new Vec<u32>(),
      /* unstable */ new Vec<u32>(),
    );
  }
}

export class Printer implements Value {
  constructor(
    readonly options: PrinterOptions,
    readonly pool: Lasting<FormatElement[]>,
    readonly variants: Lasting<Interned[]>,
    readonly source: Bytes,
    readonly text: Bytes,
    readonly out: Inline<Pinned<Out>>,
    public pendingIndent: Indention,
    public pendingSpace: boolean,
    /** An enclosing group is known to fit, so its content doesn't need to be measured. */
    public measuredGroupFits: boolean,
    /** See `Printer.tryExpanded`. */
    public isTrying: boolean,
    /**
     * Index of the group that aborted a try. It breaks in the variant printed instead, and so do its enclosing groups,
     * just as they will when the output is formatted again.
     */
    public expandedGroup: u32,
    public hasEmptyLine: boolean,
    public lineWidth: usize,
    /** The run being printed. */
    public elements: Elements,
    /** The mode of the last frame in `buffers.frames`. */
    public mode: PrintMode,
    /** `buffers.marks[i]` must move past the pending indentation and space once those are printed. */
    readonly isMarkPending: Inline<Lasting<boolean[]>, 2>,
    /** The length of `out` before anything is printed. */
    readonly start: usize,
    readonly stackCheck: StackCheck,
    readonly buffers: Pinned<PrinterBuffers>,
  ) {}

  /**
   * True if `group`, whose start tag has just been taken from the queue, fits on the line together with what follows
   * it up to the next possible line break.
   */
  groupFits(this: Pinned<Printer>, group: Group): boolean | ThrownPrintError {
    const flat = group.flat();
    if (flatFlagsHas(flat.flags, FLAT_FLAGS_MEASURED) && group.getEnd() < this.elements.end) {
      const measure = pinned(Measure.new(this, true));
      if (this.flatFits(measure, flat) === Fits.No) return false;
      const ref = new Ref<Elements>(measure.elements);
      elementsMoveTo(ref, (group.getEnd() + 1) >>> 0);
      measure.elements = ref.value;
      const fits = this.fits(measure, pinned(new AllPredicate()));
      if (!(fits instanceof ThrownPrintError && fits.error === PrintError.MeasureAgain)) {
        if (fits instanceof ThrownPrintError) return fits;
        return fits;
      }
      const groupFitsByElements = this.groupFitsByElements(false);
      if (groupFitsByElements instanceof ThrownPrintError) return groupFitsByElements;
      return groupFitsByElements;
    }
    const fits = this.groupFitsByElements(true);
    if (fits instanceof ThrownPrintError && fits.error === PrintError.MeasureAgain) {
      const groupFitsByElements = this.groupFitsByElements(false);
      if (groupFitsByElements instanceof ThrownPrintError) return groupFitsByElements;
      return groupFitsByElements;
    }
    if (fits instanceof ThrownPrintError) return fits;
    return fits;
  }

  /** Same, for a `FormatElement.IndentedLineGroup`. */
  indentedLineGroupFits(this: Pinned<Printer>): boolean | ThrownPrintError {
    const measure = pinned(Measure.new(this, true));
    measure.pendingSpace = true;
    const fits = this.fits(measure, pinned(new AllPredicate()));
    if (!(fits instanceof ThrownPrintError && fits.error === PrintError.MeasureAgain)) {
      if (fits instanceof ThrownPrintError) return fits;
      return fits;
    }
    const measure2 = pinned(Measure.new(this, false));
    measure2.pendingSpace = true;
    const fits2 = this.fits(measure2, pinned(new AllPredicate()));
    if (fits2 instanceof ThrownPrintError) return fits2;
    return fits2;
  }

  groupFitsByElements(this: Pinned<Printer>, usesFlat: boolean): boolean | ThrownPrintError {
    const measure = pinned(Measure.new(this, usesFlat));
    this.measurePush(measure, FrameKind.Group, PrintMode.Flat);
    const result = this.fits(measure, pinned(new AllPredicate()));
    if (result instanceof ThrownPrintError) return result;
    return result;
  }

  /** True if `variant` of a `FormatElement.BestFitting` fits in its place. */
  variantFits(this: Pinned<Printer>, variant: Interned): boolean | ThrownPrintError {
    const flat = this.flatOf(variant);
    if (flatFlagsHas(flat.flags, FLAT_FLAGS_MEASURED)) {
      const measure = pinned(Measure.new(this, true));
      if (this.flatFits(measure, flat) === Fits.No) return false;
      const fits = this.fits(measure, pinned(new AllPredicate()));
      if (!(fits instanceof ThrownPrintError && fits.error === PrintError.MeasureAgain)) {
        if (fits instanceof ThrownPrintError) return fits;
        return fits;
      }
      const variantFitsByElements = this.variantFitsByElements(variant, false);
      if (variantFitsByElements instanceof ThrownPrintError) return variantFitsByElements;
      return variantFitsByElements;
    }
    const fits = this.variantFitsByElements(variant, true);
    if (fits instanceof ThrownPrintError && fits.error === PrintError.MeasureAgain) {
      const variantFitsByElements = this.variantFitsByElements(variant, false);
      if (variantFitsByElements instanceof ThrownPrintError) return variantFitsByElements;
      return variantFitsByElements;
    }
    if (fits instanceof ThrownPrintError) return fits;
    return fits;
  }

  variantFitsByElements(this: Pinned<Printer>, variant: Interned, usesFlat: boolean): boolean | ThrownPrintError {
    const measure = pinned(Measure.new(this, usesFlat));
    measure.queueLen++;
    // Skip the start tag, since the frame pushed below already sets its mode.
    measure.elements = Elements.new(Run.of(variant), this.pool);
    measure.elements = measure.elements.skip(1);
    this.measurePush(measure, FrameKind.Entry, PrintMode.Flat);
    const result = this.fits(measure, pinned(new AllPredicate()));
    if (result instanceof ThrownPrintError) return result;
    return result;
  }

  /** True if the next fill item or separator fits on the line. */
  fillEntryFits(this: Pinned<Printer>, measure: Pinned<Measure>): boolean | ThrownPrintError {
    if (!this.isMeasureAtStartEntry(measure)) return new ThrownPrintError(PrintError.InvalidDocument);
    this.measurePush(measure, FrameKind.Fill, PrintMode.Flat);
    const predicate = pinned(SingleEntryPredicate.default());
    const fits = this.fits(measure, predicate);
    if (fits instanceof ThrownPrintError) return fits;
    if (predicate.isDone) {
      const measurePop = this.measurePop(measure, FrameKind.Fill);
      if (measurePop instanceof ThrownPrintError) return measurePop;
    }
    return fits;
  }

  isMeasureAtStartEntry(this: Pinned<Printer>, measure: Pinned<Measure>): boolean {
    const queue = this.buffers.queue;
    const all: Lasting<Run[]> = [measure.elements.run()];
    const runs = this.buffers.measureQueue.all();
    const end = measure.queueLen;
    let first: FormatElement | null = null;
    outer: {
      for (const item of all) {
        const formatElement = firstOf(item, this.pool);
        if (formatElement !== null) {
          first = formatElement;
          break outer;
        }
      }
      for (let i = runs.length - 1; i >= 0; i--) {
        const formatElement = firstOf(runs[i], this.pool);
        if (formatElement !== null) {
          first = formatElement;
          break outer;
        }
      }
      for (let i = end - 1; i >= 0; i--) {
        const formatElement = firstOf(i < queue.length ? queue.room[i] : this.elements.run(), this.pool);
        if (formatElement !== null) {
          first = formatElement;
          break outer;
        }
      }
    }
    if (first !== null && first.kind === FormatElementKind.Tag && first.value.kind === TagKind.StartEntry) return true;
    return false;
  }

  measureNext(this: Pinned<Printer>, measure: Pinned<Measure>): FormatElement | null {
    for (;;) {
      const ref = new Ref<Elements>(measure.elements);
      const element = elementsNext(ref);
      measure.elements = ref.value;
      if (element !== null) return element;
      const run2 = this.buffers.measureQueue.length > 0 ? this.buffers.measureQueue.pop() : null;
      let run: Run;
      if (run2 !== null) {
        run = run2;
      } else {
        if (measure.queueLen < 1) return null;
        measure.queueLen -= 1;
        const at = measure.queueLen;
        run = at < this.buffers.queue.length ? this.buffers.queue.room[at] : this.elements.run();
      }
      measure.elements = Elements.new(run, this.pool);
    }
  }

  measureContent(this: Pinned<Printer>, measure: Pinned<Measure>, content: Interned): void {
    "use inline";
    if (!measure.elements.isEmpty()) this.buffers.measureQueue.push(measure.elements.run());
    measure.elements = Elements.new(Run.of(content), this.pool);
  }

  measurePush(this: Pinned<Printer>, measure: Pinned<Measure>, kind: FrameKind, mode: PrintMode): void {
    "use inline";
    this.buffers.measureFrames.push(new Frame(kind, mode));
    measure.mode = mode;
  }

  /** Fails without changing anything unless the innermost frame's kind is `kind`. */
  measurePop(this: Pinned<Printer>, measure: Pinned<Measure>, kind: FrameKind): true | ThrownPrintError {
    const { measureFrames: own, frames: printerFrames } = this.buffers;
    done: {
      if (own.length > 0) {
        const top = own.room[own.length - 1];
        if (top.kind === kind) {
          if (own.length > 0) own.pop();
          break done;
        }
      }
      done2: {
        if (own.length === 0) {
          if (measure.framesLen > 1) {
            const at = measure.framesLen - 1;
            if (at < printerFrames.length && printerFrames.room[at].kind === kind) {
              measure.framesLen--;
              break done2;
            }
          }
        }
        return new ThrownPrintError(PrintError.InvalidDocument);
      }
    }
    let top: Frame | null;
    if (own.length > 0) {
      top = own.room[own.length - 1];
    } else {
      const at = measure.framesLen - 1;
      top = at < printerFrames.length ? printerFrames.room[at] : null;
    }
    measure.mode = top !== null ? top.mode : PrintMode.Expanded;
    return true;
  }

  /**
   * True if what comes next fits on the line, up to the first line break, the end of the document, or where
   * `predicate` stops.
   */
  fits<U extends { isEnd(element: FormatElement): boolean | ThrownPrintError }>(
    this: Pinned<Printer>,
    measure: Pinned<Measure>,
    predicate: U,
  ): boolean | ThrownPrintError {
    outer: for (let element: FormatElement | null = this.measureNext(measure); element !== null; element = this.measureNext(measure)) {
      const result = this.fitsElement(measure, element);
      if (result instanceof ThrownPrintError) return result;
      switch (result) {
        case Fits.Yes:
          return true;
        case Fits.No:
          return false;
        default: {
          const isEnd = predicate.isEnd(element);
          if (isEnd instanceof ThrownPrintError) return isEnd;
          if (isEnd) break outer;
          break;
        }
      }
    }
    return true;
  }

  fitsElement(this: Pinned<Printer>, measure: Pinned<Measure>, element: FormatElement): Fits | ThrownPrintError {
    "use inline";
    const mode = measure.mode;
    matched: {
      let lineMode: LineMode;
      let text: Text;
      arm2: {
        switch (element.kind) {
          case FormatElementKind.Nop:
          case FormatElementKind.Cursor:
            break matched;
          case FormatElementKind.Skip: {
            const skip = element.value;
            const ref = new Ref<Elements>(measure.elements);
            ref.value = ref.value.skip(skip.len);
            measure.elements = ref.value;
            break matched;
          }
          case FormatElementKind.Space:
            if (measure.lineWidth > 0) {
              measure.pendingSpace = true;
              measure.isSpaceElementPending = true;
            }
            break matched;
          case FormatElementKind.Line:
            lineMode = element.value;
            break;
          case FormatElementKind.Tag: {
            if (element.value.kind === TagKind.StartIndentWithLine || element.value.kind === TagKind.EndIndentWithLine) {
              lineMode = element.value.value;
              break;
            }
            const tag = element.value;
            // Indentation doesn't matter, because measuring stops at the next line.
            switch (tag.kind) {
              case TagKind.StartGroup: {
                const group = tag.value;
                if (measure.mustBeFlat && !groupModeIsFlat(group.mode)) return Fits.No;
                const groupMode = groupModeIsFlat(group.mode) ? mode : PrintMode.Expanded;
                const flat = group.flat();
                if (
                  measure.usesFlat &&
                  printModeIsFlat(groupMode) &&
                  flatFlagsHas(flat.flags, FLAT_FLAGS_MEASURED) &&
                  group.getEnd() < measure.elements.end
                ) {
                  const ref = new Ref<Elements>(measure.elements);
                  elementsMoveTo(ref, (group.getEnd() + 1) >>> 0);
                  measure.elements = ref.value;
                  return this.flatFits(measure, flat);
                }
                this.measurePush(measure, FrameKind.Group, groupMode);
                break;
              }
              case TagKind.EndGroup: {
                const result = this.measurePop(measure, FrameKind.Group);
                if (result instanceof ThrownPrintError) return result;
                break;
              }
              case TagKind.StartConditionalContent: {
                const condition = tag.value;
                const id = condition.groupId;
                let groupMode: PrintMode;
                if (id === null) {
                  groupMode = mode;
                } else {
                  if (id !== null && measure.hasSkippedGroupIds) return new ThrownPrintError(PrintError.MeasureAgain);
                  if (id === null) unreachable();
                  // As in Prettier, this is the mode the group was printed in. A group that has only been
                  // measured counts as flat.
                  groupMode = this.groupMode(id) ?? PrintMode.Flat;
                }
                if (groupMode !== condition.mode) {
                  const ref = new Ref<Elements>(measure.elements);
                  const result = skipConditionalContent(ref);
                  measure.elements = ref.value;
                  if (result instanceof ThrownPrintError) return result;
                }
                break;
              }
              case TagKind.StartLineSuffix: {
                const ref = new Ref<Elements>(measure.elements);
                const result = takeLineSuffix(ref);
                measure.elements = ref.value;
                if (result instanceof ThrownPrintError) return result;
                measure.hasLineSuffix = true;
                break;
              }
              case TagKind.EndLineSuffix: {
                // The end of a line suffix that's being printed.
                const result = this.measurePop(measure, FrameKind.LineSuffix);
                if (result instanceof ThrownPrintError) return result;
                break;
              }
              case TagKind.StartFill:
                this.measurePush(measure, FrameKind.Fill, mode);
                break;
              case TagKind.StartEntry:
                // After an item that's being printed, `mode` is the separator's mode.
                this.measurePop(measure, FrameKind.FillSeparator);
                this.measurePush(measure, FrameKind.Entry, mode);
                break;
              case TagKind.EndEntry: {
                const result = this.measurePop(measure, FrameKind.Entry);
                if (result instanceof ThrownPrintError) return result;
                break;
              }
              case TagKind.EndFill: {
                this.measurePop(measure, FrameKind.FillSeparator);
                const measurePop = this.measurePop(measure, FrameKind.Fill);
                if (measurePop instanceof ThrownPrintError) return measurePop;
                break;
              }
              case TagKind.StartIndent:
              case TagKind.EndIndent:
              case TagKind.StartAlign:
              case TagKind.EndAlign:
              case TagKind.StartDedent:
              case TagKind.EndDedent:
              case TagKind.StartIndentIfGroupBreaks:
              case TagKind.EndIndentIfGroupBreaks:
              case TagKind.StartLabelled:
              case TagKind.EndLabelled:
              case TagKind.EndConditionalContent:
                break;
            }
            break matched;
          }
          case FormatElementKind.IndentedLineGroup:
            if (!printModeIsFlat(mode)) {
              const width = measure.lineWidth + bitOf(measure.isSpaceElementPending);
              return width > this.options.printWidth ? Fits.No : Fits.Yes;
            }
            measure.pendingSpace = true;
            break matched;
          case FormatElementKind.TokenIfBreaks: {
            const token = element.value;
            if (!printModeIsFlat(mode)) return this.fitsText(measure, textWidthSingle(token.len >>> 0));
            break matched;
          }
          case FormatElementKind.Token: {
            const token = element.value;
            return this.fitsText(measure, textWidthSingle(token.len >>> 0));
          }
          case FormatElementKind.SourceText:
            text = element.value;
            break arm2;
          case FormatElementKind.OwnedText:
            text = element.value;
            break arm2;
          case FormatElementKind.LineSuffixBoundary:
            if (measure.hasLineSuffix) return Fits.No;
            break matched;
          case FormatElementKind.ExpandParent:
            if (measure.mustBeFlat) return Fits.No;
            break matched;
          case FormatElementKind.BestFitting: {
            const bestFitting = element.value;
            const variants = this.variantsOf(bestFitting);
            const variant =
              mode === PrintMode.Flat
                ? variants.length > 0
                  ? variants[0]
                  : null
                : variants.length > 0
                  ? variants[variants.length - 1]
                  : null;
            if (variant === null) return new ThrownPrintError(PrintError.InvalidDocument);
            this.measureContent(measure, variant);
            break matched;
          }
          case FormatElementKind.Interned: {
            const content = element.value;
            this.measureContent(measure, content);
            break matched;
          }
        }
        if (printModeIsFlat(mode)) {
          switch (lineMode) {
            case LineMode.SoftOrSpace:
            case LineMode.SoftOrSpaceEmpty:
              measure.pendingSpace = true;
              break;
            case LineMode.Soft:
            case LineMode.SoftEmpty:
              break;
            default:
              // The break happens in any mode, and everything up to it fits. So in a fill, an item preceded
              // by a comment on its own line doesn't have to get a line to itself. If the content is in a
              // group, that group is already known to break, so this isn't reached.
              return Fits.Yes;
          }
        } else {
          // This is past the end of the measured content, in content that's expanded.
          const width = measure.lineWidth + bitOf(measure.isSpaceElementPending);
          return width > this.options.printWidth ? Fits.No : Fits.Yes;
        }
        break matched;
      }
      return this.fitsText(measure, text.width);
    }
    return Fits.Maybe;
  }

  printAll(this: Pinned<Printer>): true | ThrownPrintError {
    "use inline";
    for (;;) {
      const result = this.printElements(PrintMode.Expanded, false);
      if (result instanceof ThrownPrintError) return result;
      if (this.buffers.lineSuffixes.length === 0) return true;
      this.flushLineSuffixes(null);
    }
  }

  /** Pops the next element off the queue. */
  next(this: Pinned<Printer>): FormatElement | null {
    "use inline";
    for (;;) {
      const ref = new Ref<Elements>(this.elements);
      const element = elementsNext(ref);
      this.elements = ref.value;
      if (element !== null) return element;
      if (this.buffers.queue.length === 0) return null;
      const run = this.buffers.queue.pop();
      this.elements = Elements.new(run, this.pool);
    }
  }

  /** Puts `elements` at the front of the queue. */
  printNext(this: Pinned<Printer>, elements: Interned): void {
    "use inline";
    if (!this.elements.isEmpty()) this.buffers.queue.push(this.elements.run());
    this.elements = Elements.new(Run.of(elements), this.pool);
  }

  /** Returns the next real element, looking through `Nop`, `Cursor`, `Skip` and `Interned`. */
  peek(this: Pinned<Printer>): FormatElement | null {
    const formatElement = firstOf(this.elements.run(), this.pool);
    if (formatElement !== null) return formatElement;
    const all = this.buffers.queue.all();
    let found: FormatElement | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const formatElement = firstOf(all[i], this.pool);
      if (formatElement !== null) {
        found = formatElement;
        break;
      }
    }
    return found;
  }

  isAtStartEntry(this: Pinned<Printer>): boolean {
    "use inline";
    const peek = this.peek();
    if (peek !== null && peek.kind === FormatElementKind.Tag && peek.value.kind === TagKind.StartEntry) return true;
    return false;
  }

  push(this: Pinned<Printer>, kind: FrameKind, mode: PrintMode): void {
    "use inline";
    this.buffers.frames.push(new Frame(kind, mode));
    this.mode = mode;
  }

  /** Fails unless the innermost frame's kind is `kind`. */
  pop(this: Pinned<Printer>, kind: FrameKind): true | ThrownPrintError {
    "use inline";
    if (this.buffers.frames.length >= 2) {
      const below = this.buffers.frames.room[this.buffers.frames.length - 2];
      const top = this.buffers.frames.room[this.buffers.frames.length - 1];
      if (top.kind === kind) {
        if (this.buffers.frames.length > 0) this.buffers.frames.pop();
        this.mode = below.mode;
        return true;
      }
    }
    return new ThrownPrintError(PrintError.InvalidDocument);
  }

  insertGroupMode(this: Pinned<Printer>, id: GroupId, mode: PrintMode): void {
    const index = groupIdIndex(id);
    const modes = this.buffers.groupModes;
    if (modes.length <= index) modes.resize(Math.max(Math.max(index + 1, modes.length * 2), 64), null);
    modes.room[index] = mode;
    if (this.isTrying) this.buffers.beforeTry.notedGroups.push(id);
  }

  groupMode(this: Pinned<Printer>, id: GroupId): PrintMode | null {
    "use inline";
    const at = groupIdIndex(id);
    return at < this.buffers.groupModes.length ? this.buffers.groupModes.room[at] : null;
  }

  variantsOf(this: Pinned<Printer>, bestFitting: BestFitting): Lasting<Interned[]> {
    const [from, to]: [usize, usize] = bestFitting.range();
    return from <= to && to <= this.variants.length ? subarray(this.variants, from, to) : [];
  }

  /** Returns the measurements recorded for `interned`. */
  flatOf(this: Pinned<Printer>, interned: Interned): Flat {
    "use inline";
    let formatElement: FormatElement | null;
    if (interned.start >= 1) {
      const at = interned.start - 1;
      formatElement = at < this.pool.length ? this.pool[at] : null;
    } else {
      formatElement = null;
    }
    if (formatElement !== null && formatElement.kind === FormatElementKind.Skip) {
      const skip = formatElement.value;
      if (skip.len === interned.len) return skip.flat;
    }
    return Flat.default();
  }

  /** True if `Printer.printFlat` can print content with these measurements. */
  canPrintFlat(this: Pinned<Printer>, flat: Flat): boolean {
    "use inline";
    return (
      flatFlagsHas(flat.flags, FLAT_FLAGS_MEASURED) &&
      (!flatFlagsHas(flat.flags, FLAT_FLAGS_HAS_LINE_SUFFIX_BOUNDARY) || this.buffers.lineSuffixes.length === 0)
    );
  }

  indention(this: Pinned<Printer>): Indention {
    "use inline";
    return this.buffers.indentions.length > 0 ? this.buffers.indentions.room[this.buffers.indentions.length - 1] : indentionDefault();
  }

  indent(this: Pinned<Printer>): void {
    "use inline";
    const next = indentionIncrementLevel(this.indention(), this.options.indentStyle);
    this.buffers.indentions.push(next);
  }

  /**
   * Prints the queue.
   *
   * With `ENTRY`, it only prints from the `Tag.StartEntry` that's next in the queue to its `Tag.EndEntry`, in
   * `entryMode`.
   */
  printElements<ENTRY extends Exact<boolean>>(this: Pinned<Printer>, entryMode: PrintMode, entry: ENTRY): true | ThrownPrintError {
    let depth: usize = 0;
    for (;;) {
      const element = this.next();
      if (element === null) {
        if (entry) return new ThrownPrintError(PrintError.InvalidDocument);
        return true;
      }
      switch (element.kind) {
        case FormatElementKind.Nop:
          break;
        case FormatElementKind.Cursor: {
          const mark = element.value;
          this.noteMark(mark);
          break;
        }
        case FormatElementKind.Skip: {
          const skip = element.value;
          const ref = new Ref<Elements>(this.elements);
          ref.value = ref.value.skip(skip.len);
          this.elements = ref.value;
          break;
        }
        case FormatElementKind.Space:
          if (this.isInLine()) this.pendingSpace = true;
          break;
        case FormatElementKind.Token: {
          const token = element.value;
          this.printPending();
          this.out.token(token);
          this.lineWidth += token.len;
          this.hasEmptyLine = false;
          break;
        }
        case FormatElementKind.TokenIfBreaks: {
          const token = element.value;
          if (!printModeIsFlat(this.mode)) {
            if (token.len === PLACEHOLDER.length) this.notePlaceholder(token);
            this.printPending();
            this.out.token(token);
            this.lineWidth += token.len;
            this.hasEmptyLine = false;
          }
          break;
        }
        case FormatElementKind.SourceText: {
          const text = element.value;
          this.printText(this.source, text.range(), text.width);
          break;
        }
        case FormatElementKind.OwnedText: {
          const text = element.value;
          this.printText(this.text, text.range(), text.width);
          break;
        }
        case FormatElementKind.Line: {
          const lineMode = element.value;
          this.printLine(lineMode);
          break;
        }
        case FormatElementKind.IndentedLineGroup: {
          const id = element.value;
          let fits: boolean;
          if (printModeIsFlat(this.mode) && this.measuredGroupFits) {
            fits = true;
          } else {
            this.measuredGroupFits = true;
            this.insertGroupMode(id, PrintMode.Flat);
            const result = this.indentedLineGroupFits();
            if (result instanceof ThrownPrintError) return result;
            fits = result;
          }
          if (fits) {
            this.insertGroupMode(id, PrintMode.Flat);
            if (this.isInLine()) this.pendingSpace = true;
          } else {
            this.insertGroupMode(id, PrintMode.Expanded);
            this.push(FrameKind.Group, PrintMode.Expanded);
            this.printNext(REST_OF_INDENTED_LINE_GROUP);
          }
          break;
        }
        case FormatElementKind.ExpandParent:
          break;
        case FormatElementKind.LineSuffixBoundary:
          // `document::Tracker` already handled it.
          this.flushLineSuffixes(formatterLineBreak(LineMode.Hard));
          break;
        case FormatElementKind.BestFitting: {
          const bestFitting = element.value;
          const result = this.printBestFitting(bestFitting);
          if (result instanceof ThrownPrintError) return result;
          break;
        }
        case FormatElementKind.Interned: {
          const content = element.value;
          this.printNext(content);
          break;
        }
        case FormatElementKind.Tag: {
          const tag = element.value;
          matched2: {
            switch (tag.kind) {
              case TagKind.StartGroup: {
                const group = tag.value;
                let groupMode: PrintMode;
                if (!groupModeIsFlat(group.mode)) {
                  this.measuredGroupFits = true;
                  groupMode = PrintMode.Expanded;
                } else if (printModeIsFlat(this.mode) && this.measuredGroupFits) {
                  // An enclosing group fits, so this one does too.
                  groupMode = PrintMode.Flat;
                } else {
                  this.measuredGroupFits = true;
                  const id = group.getId();
                  if (id !== null) this.insertGroupMode(id, PrintMode.Flat);
                  const hasExpandedGroup = this.expandedGroup < group.getEnd() && this.expandedGroup >= Math.max(this.elements.at() - 1, 0);
                  let holds = !hasExpandedGroup;
                  if (holds) {
                    const result = this.groupFits(group);
                    if (result instanceof ThrownPrintError) return result;
                    holds = result;
                  }
                  if (holds) {
                    groupMode = PrintMode.Flat;
                  } else {
                    if (this.isTrying && group.mode === GroupMode.StaysExpanded) {
                      this.expandedGroup = Math.max(this.elements.at() - 1, 0);
                      return new ThrownPrintError(PrintError.StaysExpanded);
                    }
                    groupMode = PrintMode.Expanded;
                  }
                }
                const id = group.getId();
                if (id !== null) this.insertGroupMode(id, groupMode);
                if (printModeIsFlat(groupMode) && this.canPrintFlat(group.flat()) && group.getEnd() < this.elements.end) {
                  const content: Run = new Run(this.elements.at(), group.getEnd());
                  const ref = new Ref<Elements>(this.elements);
                  elementsMoveTo(ref, (group.getEnd() + 1) >>> 0);
                  this.elements = ref.value;
                  const result = this.printFlat(content);
                  if (result instanceof ThrownPrintError) return result;
                } else {
                  this.push(FrameKind.Group, groupMode);
                }
                break matched2;
              }
              case TagKind.EndGroup: {
                const result = this.pop(FrameKind.Group);
                if (result instanceof ThrownPrintError) return result;
                break matched2;
              }
              case TagKind.StartFill: {
                const result = this.printFillEntries();
                if (result instanceof ThrownPrintError) return result;
                break matched2;
              }
              case TagKind.EndFill: {
                const result = this.pop(FrameKind.Fill);
                if (result instanceof ThrownPrintError) return result;
                break matched2;
              }
              case TagKind.StartEntry:
                if (entry) {
                  depth++;
                  if (depth === 1) {
                    this.push(FrameKind.Entry, entryMode);
                    continue;
                  }
                }
                this.push(FrameKind.Entry, this.mode);
                break matched2;
              case TagKind.EndEntry: {
                const result = this.pop(FrameKind.Entry);
                if (result instanceof ThrownPrintError) return result;
                if (entry) {
                  depth = Math.max(depth - 1, 0);
                  if (depth === 0) return true;
                }
                break matched2;
              }
              case TagKind.StartIndent:
                this.indent();
                break matched2;
              case TagKind.StartIndentWithLine: {
                const lineMode = tag.value;
                this.indent();
                this.printLine(lineMode);
                break matched2;
              }
              case TagKind.EndIndentWithLine: {
                const lineMode = tag.value;
                if (this.buffers.indentions.length > 0) this.buffers.indentions.pop();
                this.printLine(lineMode);
                break matched2;
              }
              case TagKind.StartDedent:
                if (tag.value === DedentMode.Level) {
                  const indention = this.buffers.indentions.length > 0 ? this.buffers.indentions.pop() : null;
                  if (indention !== null) this.buffers.history.push(indention);
                  break matched2;
                }
                if (tag.value === DedentMode.Root) {
                  this.buffers.indentions.push(indentionDefault());
                  break matched2;
                }
                unreachable();
              case TagKind.StartAlign: {
                const align = tag.value;
                const next = indentionSetAlign(this.indention(), align);
                this.buffers.indentions.push(next);
                break matched2;
              }
              case TagKind.StartConditionalContent: {
                const { mode: requiredMode, groupId } = tag.value;
                let groupMode: PrintMode;
                if (groupId === null) {
                  groupMode = this.mode;
                } else {
                  const groupMode2 = this.groupMode(groupId);
                  if (groupMode2 === null) return new ThrownPrintError(PrintError.InvalidDocument);
                  groupMode = groupMode2;
                }
                if (groupMode !== requiredMode) {
                  const ref = new Ref<Elements>(this.elements);
                  const result = skipConditionalContent(ref);
                  this.elements = ref.value;
                  if (result instanceof ThrownPrintError) return result;
                }
                break matched2;
              }
              case TagKind.StartIndentIfGroupBreaks: {
                const groupMode = this.groupMode(tag.value);
                if (groupMode === null) return new ThrownPrintError(PrintError.InvalidDocument);
                if (groupMode === PrintMode.Expanded) this.indent();
                break matched2;
              }
              case TagKind.EndIndentIfGroupBreaks:
                if (this.groupMode(tag.value) === PrintMode.Expanded)
                  this.buffers.indentions.length > 0 ? this.buffers.indentions.pop() : null;
                break matched2;
              case TagKind.StartLineSuffix: {
                const indention = this.indention();
                this.buffers.suffixIndentions.push(indention);
                const ref = new Ref<Elements>(this.elements);
                const content = takeLineSuffix(ref);
                this.elements = ref.value;
                if (content instanceof ThrownPrintError) return content;
                this.buffers.lineSuffixes.push([content, this.mode]);
                break matched2;
              }
              case TagKind.EndLineSuffix: {
                const result = this.pop(FrameKind.LineSuffix);
                if (result instanceof ThrownPrintError) return result;
                if (this.buffers.indentions.length > 0) this.buffers.indentions.pop();
                break matched2;
              }
              case TagKind.EndIndent:
              case TagKind.EndAlign:
                break;
              case TagKind.EndDedent:
                if (tag.value === DedentMode.Root) break;
                if (tag.value === DedentMode.Level) {
                  const indention = this.buffers.history.length > 0 ? this.buffers.history.pop() : null;
                  if (indention !== null) this.buffers.indentions.push(indention);
                  break matched2;
                }
                unreachable();
              case TagKind.StartLabelled:
              case TagKind.EndLabelled:
              case TagKind.EndConditionalContent:
                break matched2;
            }
            if (this.buffers.indentions.length > 0) this.buffers.indentions.pop();
          }
          break;
        }
      }
    }
  }

  fitsText(this: Pinned<Printer>, measure: Pinned<Measure>, width: TextWidth): Fits {
    // Prettier ignores an empty text.
    if (width === textWidthSingle(0)) return Fits.Maybe;
    const printWidth = this.options.printWidth;
    measure.lineWidth += measure.pendingIndent + bitOf(measure.pendingSpace) + textWidthValue(width);
    measure.pendingIndent = 0;
    // The line break happens in any mode, so only the text before it counts.
    if (textWidthIsMultiline(width) && !textWidthIsOneString(width)) {
      if (measure.lineWidth > printWidth) return Fits.No;
      return Fits.Yes;
    }
    if (measure.lineWidth > printWidth) return Fits.No;
    measure.pendingSpace = false;
    measure.isSpaceElementPending = false;
    return Fits.Maybe;
  }

  /** Same, for measured content in flat mode. */
  flatFits(this: Pinned<Printer>, measure: Pinned<Measure>, flat: Flat): Fits {
    const flags = flat.flags;
    if (flatFlagsHas(flags, FLAT_FLAGS_HAS_LINE_SUFFIX_BOUNDARY) && measure.hasLineSuffix) return Fits.No;
    measure.hasSkippedGroupIds ||= flatFlagsHas(flags, FLAT_FLAGS_HAS_GROUP_IDS);
    const startsWithSpace = flatFlagsHas(flags, FLAT_FLAGS_STARTS_WITH_SPACE) && measure.lineWidth > 0;
    measure.pendingSpace ||= startsWithSpace || flatFlagsHas(flags, FLAT_FLAGS_STARTS_WITH_LINE);
    measure.isSpaceElementPending ||= startsWithSpace;
    if (flat.width === 0) return Fits.Maybe;
    measure.lineWidth += measure.pendingIndent + bitOf(measure.pendingSpace) + flat.width;
    measure.pendingIndent = 0;
    if (measure.lineWidth > this.options.printWidth) return Fits.No;
    measure.pendingSpace = flatFlagsHas(flags, FLAT_FLAGS_ENDS_WITH_SPACE);
    measure.isSpaceElementPending = flatFlagsHas(flags, FLAT_FLAGS_ENDS_WITH_SPACE_ELEMENT);
    return Fits.Maybe;
  }

  printLine(this: Pinned<Printer>, lineMode: LineMode): void {
    if (printModeIsFlat(this.mode)) {
      switch (lineMode) {
        case LineMode.Soft:
        case LineMode.SoftEmpty:
          return;
        case LineMode.SoftOrSpace:
        case LineMode.SoftOrSpaceEmpty:
          if (this.isInLine()) this.pendingSpace = true;
          return;
        default:
          this.measuredGroupFits = false;
          break;
      }
    }
    // Print the line suffixes first, then come back to this line break.
    if (this.buffers.lineSuffixes.length !== 0) {
      this.flushLineSuffixes(formatterLineBreak(lineMode));
      return;
    }
    // Skip the line break if the current line is empty.
    if (this.isInLine()) {
      this.out.trimTrailingWhitespace();
      this.pullMarksBack();
      this.printLineBreak();
      this.hasEmptyLine = false;
    }
    const isEmptyLine = lineMode === LineMode.Empty || lineMode === LineMode.SoftOrSpaceEmpty || lineMode === LineMode.SoftEmpty;
    if (isEmptyLine && !this.hasEmptyLine) {
      this.printLineBreak();
      this.hasEmptyLine = true;
    }
    this.pendingSpace = false;
    this.pendingIndent = this.indention();
  }

  /** Prints everything from the `Tag.StartEntry` that's next in the queue to its `Tag.EndEntry`, in `mode`. */
  printEntry(this: Pinned<Printer>, mode: PrintMode): true | ThrownPrintError {
    if (!isSafeToRecurse(this.stackCheck)) return new ThrownPrintError(PrintError.NestedTooDeeply);
    if (this.isAtStartEntry()) return this.printElements(mode, true);
    return new ThrownPrintError(PrintError.InvalidDocument);
  }

  /**
   * Prints `FlatFlags.MEASURED` content on one line. Nothing in it can break the line or depends on anything
   * outside it.
   */
  printFlat(this: Pinned<Printer>, content: Run): true | ThrownPrintError {
    const queue = pinned(new Vec<Elements>(160));
    let elements = Elements.new(content, this.pool);
    for (;;) {
      for (;;) {
        const ref = new Ref<Elements>(elements);
        const element = elementsNext(ref);
        elements = ref.value;
        if (element === null) break;
        const formatElement = element;
        matched: {
          arm: {
            switch (formatElement.kind) {
              case FormatElementKind.Token: {
                const token = formatElement.value;
                this.printPending();
                this.out.token(token);
                this.lineWidth += token.len;
                break matched;
              }
              case FormatElementKind.SourceText: {
                const text = formatElement.value;
                this.printText(this.source, text.range(), text.width);
                break matched;
              }
              case FormatElementKind.OwnedText: {
                const text = formatElement.value;
                this.printText(this.text, text.range(), text.width);
                break matched;
              }
              case FormatElementKind.Space:
                break arm;
              case FormatElementKind.Line:
                switch (formatElement.value) {
                  case LineMode.SoftOrSpace:
                  case LineMode.SoftOrSpaceEmpty:
                    break arm;
                  case LineMode.Hard:
                  case LineMode.Empty:
                    return new ThrownPrintError(PrintError.InvalidDocument);
                  default:
                    break matched;
                }
                unreachable();
              case FormatElementKind.Tag: {
                const x = formatElement.value;
                switch (x.kind) {
                  case TagKind.StartIndentWithLine:
                    if (x.value === LineMode.SoftOrSpace || x.value === LineMode.SoftOrSpaceEmpty) break arm;
                    if (x.value === LineMode.Hard || x.value === LineMode.Empty) return new ThrownPrintError(PrintError.InvalidDocument);
                    break;
                  case TagKind.EndIndentWithLine:
                    if (x.value === LineMode.SoftOrSpace || x.value === LineMode.SoftOrSpaceEmpty) break arm;
                    if (x.value === LineMode.Hard || x.value === LineMode.Empty) return new ThrownPrintError(PrintError.InvalidDocument);
                    break;
                  case TagKind.StartGroup: {
                    const group = x.value;
                    const id = group.getId();
                    if (id !== null) this.insertGroupMode(id, PrintMode.Flat);
                    break matched;
                  }
                  case TagKind.StartConditionalContent: {
                    const condition = x.value;
                    if (condition.mode !== PrintMode.Flat) {
                      const ref = new Ref<Elements>(elements);
                      const conditionalContent = skipConditionalContent(ref);
                      elements = ref.value;
                      if (conditionalContent instanceof ThrownPrintError) return conditionalContent;
                    }
                    break matched;
                  }
                  case TagKind.StartLineSuffix:
                    return new ThrownPrintError(PrintError.InvalidDocument);
                }
                break matched;
              }
              case FormatElementKind.IndentedLineGroup: {
                const id = formatElement.value;
                this.insertGroupMode(id, PrintMode.Flat);
                if (this.isInLine()) this.pendingSpace = true as boolean;
                break matched;
              }
              case FormatElementKind.Skip: {
                const skip = formatElement.value;
                const ref = new Ref<Elements>(elements);
                ref.value = ref.value.skip(skip.len);
                elements = ref.value;
                break matched;
              }
              case FormatElementKind.Interned: {
                const interned = formatElement.value;
                const old = elements;
                elements = Elements.new(Run.of(interned), this.pool);
                queue.push(old);
                break matched;
              }
              case FormatElementKind.BestFitting: {
                const bestFitting = formatElement.value;
                const all = this.variantsOf(bestFitting);
                if (all.length === 0) return new ThrownPrintError(PrintError.InvalidDocument);
                const flattest = all[0];
                const old = elements;
                elements = Elements.new(Run.of(flattest), this.pool);
                queue.push(old);
                break matched;
              }
              case FormatElementKind.Cursor: {
                const mark = formatElement.value;
                this.noteMark(mark);
                break matched;
              }
              case FormatElementKind.Nop:
              case FormatElementKind.TokenIfBreaks:
              case FormatElementKind.ExpandParent:
              case FormatElementKind.LineSuffixBoundary:
                break matched;
            }
            unreachable();
          }
          if (this.isInLine()) this.pendingSpace = true as boolean;
        }
      }
      const rest = queue.length > 0 ? queue.pop() : null;
      if (rest !== null) elements = rest;
      else break;
    }
    this.hasEmptyLine &&= this.lineWidth === 0;
    return true;
  }

  /** Queues the pending line suffixes, followed by `lineBreak`. */
  flushLineSuffixes(this: Pinned<Printer>, lineBreak: Interned | null): void {
    if (this.buffers.lineSuffixes.length === 0) return;
    if (lineBreak !== null) this.printNext(lineBreak);
    const buffers = this.buffers;
    const all = buffers.suffixIndentions.drainFrom(0);
    for (let i = all.length - 1; i >= 0; i--) buffers.indentions.push(all[i]);
    while (this.buffers.lineSuffixes.length > 0) {
      const [content, mode] = this.buffers.lineSuffixes.pop();
      this.push(FrameKind.LineSuffix, mode);
      this.printNext(END_LINE_SUFFIX);
      this.printNext(content);
    }
  }

  printBestFitting(this: Pinned<Printer>, bestFitting: BestFitting): true | ThrownPrintError {
    const mode = this.mode;
    const all = this.variantsOf(bestFitting);
    if (all.length === 0) return new ThrownPrintError(PrintError.InvalidDocument);
    const mostExpanded = all[all.length - 1];
    const flatter = subarray(all, 0, all.length - 1);
    if (printModeIsFlat(mode) && this.measuredGroupFits) return this.printVariant(flatter.length > 0 ? flatter[0] : mostExpanded, mode);
    this.measuredGroupFits = true;
    for (const variant of flatter) {
      const at = variant.start;
      const formatElement = at < this.pool.length ? this.pool[at] : null;
      if (!(formatElement !== null && formatElement.kind === FormatElementKind.Tag && formatElement.value.kind === TagKind.StartEntry))
        return new ThrownPrintError(PrintError.InvalidDocument);
      const result = this.variantFits(variant);
      if (result instanceof ThrownPrintError) return result;
      if (result) return this.printVariant(variant, PrintMode.Flat);
    }
    if (bestFitting.fallback === Fallback.FlattestIfStable && flatter.length > 0) {
      const flattest = flatter[0];
      return this.printFlattestIfStable(bestFitting.first, flattest, mostExpanded);
    }
    return this.printVariant(mostExpanded, PrintMode.Expanded);
  }

  /** `id` is the `BestFitting.first`. */
  printFlattestIfStable(this: Pinned<Printer>, id: u32, flattest: Interned, mostExpanded: Interned): true | ThrownPrintError {
    "use noinline";
    // No nested try. A group that would abort this one aborts the outer try.
    if (this.isTrying) {
      this.buffers.beforeTry.inner.push(id);
      const result = this.printVariant(flattest, PrintMode.Expanded);
      if (result instanceof ThrownPrintError) return result;
      if (this.buffers.beforeTry.inner.length > 0) this.buffers.beforeTry.inner.pop();
      return true;
    }
    if (
      (this.buffers.beforeTry.unstable.length > 0 && this.buffers.beforeTry.unstable.room[this.buffers.beforeTry.unstable.length - 1] === id
        ? (() => this.buffers.beforeTry.unstable.pop())()
        : null) !== null
    ) {
      return this.printVariant(mostExpanded, PrintMode.Expanded);
    }
    const unstable = this.buffers.beforeTry.unstable.length;
    const expandedGroup = this.expandedGroup;
    const result = this.tryExpanded(flattest);
    if (result instanceof ThrownPrintError) return result;
    if (result) return true;
    const printVariant = this.printVariant(mostExpanded, PrintMode.Expanded);
    if (printVariant instanceof ThrownPrintError) return printVariant;
    this.buffers.beforeTry.unstable.truncate(unstable);
    this.expandedGroup = expandedGroup;
    return true;
  }

  /**
   * Prints `variant` expanded. If a `GroupMode.StaysExpanded` group breaks in it, this restores the printer's
   * state and returns false.
   */
  tryExpanded(this: Pinned<Printer>, variant: Interned): boolean | ThrownPrintError {
    "use noinline";
    const outLen = this.out.len;
    const pending = this.pendingIndent;
    const { pendingSpace: pending2, measuredGroupFits, hasEmptyLine, lineWidth, elements, mode } = this;
    const marks: [u32 | null, u32 | null] = [this.buffers.marks[0], this.buffers.marks[1]];
    const marks2: [boolean, boolean] = [this.isMarkPending[0], this.isMarkPending[1]];
    const buffers = this.buffers;
    const queueLen = buffers.queue.length;
    const framesLen = buffers.frames.length;
    const before = buffers.beforeTry;
    before.indentions.become(buffers.indentions.clone());
    before.history.become(buffers.history.clone());
    before.suffixIndentions.become(buffers.suffixIndentions.clone());
    before.lineSuffixes.become(buffers.lineSuffixes.clone());
    before.notedGroups.length = 0;
    before.inner.length = 0;
    this.isTrying = true;
    const result = this.printVariant(variant, PrintMode.Expanded);
    this.isTrying = false;
    const thrownPrintError = new ThrownPrintError(PrintError.StaysExpanded) as true | ThrownPrintError;
    if (
      !(result instanceof ThrownPrintError
        ? thrownPrintError instanceof ThrownPrintError && result.error === thrownPrintError.error
        : !(thrownPrintError instanceof ThrownPrintError))
    ) {
      if (result instanceof ThrownPrintError) return result;
      return true;
    }
    this.out.truncate(outLen);
    this.pendingIndent = pending;
    this.pendingSpace = pending2;
    this.measuredGroupFits = measuredGroupFits;
    this.hasEmptyLine = hasEmptyLine;
    this.lineWidth = lineWidth;
    this.elements = elements;
    this.mode = mode;
    this.buffers.marks[0] = marks[0];
    this.buffers.marks[1] = marks[1];
    this.isMarkPending[0] = marks2[0];
    this.isMarkPending[1] = marks2[1];
    const buffers2 = this.buffers;
    buffers2.queue.truncate(queueLen);
    buffers2.frames.truncate(framesLen);
    const before2 = buffers2.beforeTry;
    buffers2.indentions.become(before2.indentions.clone());
    buffers2.history.become(before2.history.clone());
    buffers2.suffixIndentions.become(before2.suffixIndentions.clone());
    buffers2.lineSuffixes.become(before2.lineSuffixes.clone());
    for (const id of before2.notedGroups.drainFrom(0)) {
      const at = groupIdIndex(id);
      if (at < buffers2.groupModes.length) buffers2.groupModes.room[at] = null as PrintMode | null;
    }
    const drainFrom = before2.inner.drainFrom(0);
    for (let i = drainFrom.length - 1; i >= 0; i--) before2.unstable.push(drainFrom[i]);
    return false;
  }

  printVariant(this: Pinned<Printer>, variant: Interned, mode: PrintMode): true | ThrownPrintError {
    if (printModeIsFlat(mode) && this.canPrintFlat(this.flatOf(variant))) return this.printFlat(Run.of(variant));
    this.printNext(variant);
    return this.printEntry(mode);
  }

  /**
   * Puts as many items of a fill on each line as fit.
   *
   * For each item, its separator and the next item:
   * - All three fit: the item and the separator are printed flat.
   * - The item fits, the separator or the next item doesn't: the item is printed flat and the separator expanded.
   * - The item doesn't fit: both are printed expanded.
   */
  printFillEntries(this: Pinned<Printer>): true | ThrownPrintError {
    const mode = this.mode;
    if (this.measuredGroupFits && printModeIsFlat(mode)) {
      this.push(FrameKind.Fill, PrintMode.Flat);
      return true;
    }
    this.push(FrameKind.Fill, mode);
    outer: while (this.isAtStartEntry()) {
      const measured = this.measureFill(true);
      let flatPairs: usize;
      let lastPairLayout: FillPairLayout;
      if (measured instanceof ThrownPrintError && measured.error === PrintError.MeasureAgain) {
        const measureFill = this.measureFill(false);
        if (measureFill instanceof ThrownPrintError) return measureFill;
        flatPairs = measureFill[0];
        lastPairLayout = measureFill[1];
      } else {
        if (measured instanceof ThrownPrintError) return measured;
        flatPairs = measured[0];
        lastPairLayout = measured[1];
      }
      for (let i = 0; i < flatPairs; i++) {
        // A group in the item is measured again and may break, which invalidates the measurements from here on.
        // oxfmt keeps using them anyway.
        const mayBreak = !this.measuredGroupFits && !flavorIsOxfmt(this.options.flavor);
        const printFillItem = this.printFillItem(PrintMode.Flat, PrintMode.Flat);
        if (printFillItem instanceof ThrownPrintError) return printFillItem;
        const printEntry = this.printEntry(PrintMode.Flat);
        if (printEntry instanceof ThrownPrintError) return printEntry;
        if (mayBreak) continue outer;
      }
      let itemMode: PrintMode;
      let separatorMode: PrintMode;
      switch (lastPairLayout) {
        case FillPairLayout.Flat:
          itemMode = PrintMode.Flat;
          separatorMode = PrintMode.Flat;
          break;
        case FillPairLayout.ItemFlatSeparatorExpanded:
          itemMode = PrintMode.Flat;
          separatorMode = PrintMode.Expanded;
          break;
        default:
          itemMode = PrintMode.Expanded;
          separatorMode = PrintMode.Expanded;
          break;
      }
      const printFillItem = this.printFillItem(itemMode, separatorMode);
      if (printFillItem instanceof ThrownPrintError) return printFillItem;
      if (this.isAtStartEntry()) {
        // A group in an expanded separator is measured with what follows it flat.
        this.push(FrameKind.Fill, PrintMode.Flat);
        const printEntry = this.printEntry(separatorMode);
        if (printEntry instanceof ThrownPrintError) return printEntry;
        const result = this.pop(FrameKind.Fill);
        if (result instanceof ThrownPrintError) return result;
      }
    }
    const peek = this.peek();
    if (peek !== null && peek.kind === FormatElementKind.Tag && peek.value.kind === TagKind.EndFill) return true;
    return new ThrownPrintError(PrintError.InvalidDocument);
  }

  /** Returns how many item/separator pairs fit on the line, and how to print the pair after them. */
  measureFill(this: Pinned<Printer>, usesFlat: boolean): [usize, FillPairLayout] | ThrownPrintError {
    const measure = pinned(Measure.new(this, usesFlat));
    measure.mustBeFlat = true;
    let flatPairs: usize = 0;
    // On a line that's already too long, Prettier's `fits` rejects everything, even an empty item or a line break.
    // That matters for `prettier-plugin-svelte`, where a text that starts with whitespace is a fill whose items are
    // the line breaks.
    const isTooLong = !flavorIsOxfmt(this.options.flavor) && measure.isPast(this.options.printWidth);
    let holds = isTooLong;
    if (!holds) {
      const result = this.fillEntryFits(measure);
      if (result instanceof ThrownPrintError) return result;
      holds = !result;
    }
    if (holds) return [0, FillPairLayout.Expanded];
    // Continue to the first item or separator that doesn't fit, so no item is measured twice.
    for (;;) {
      if (!this.isMeasureAtStartEntry(measure)) return [flatPairs, FillPairLayout.Flat];
      const result = this.fillEntryFits(measure);
      if (result instanceof ThrownPrintError) return result;
      if (!result) return [flatPairs, FillPairLayout.ItemFlatSeparatorExpanded];
      if (!this.isMeasureAtStartEntry(measure)) return [flatPairs, FillPairLayout.Flat];
      const fillEntryFits = this.fillEntryFits(measure);
      if (fillEntryFits instanceof ThrownPrintError) return fillEntryFits;
      if (!fillEntryFits) return [flatPairs, FillPairLayout.ItemFlatSeparatorExpanded];
      flatPairs++;
    }
  }

  /**
   * Prints a fill item. While it prints, the mode chosen for the separator after it is on the frame stack, for any
   * measurement that runs past the item's end.
   */
  printFillItem(this: Pinned<Printer>, mode: PrintMode, separatorMode: PrintMode): true | ThrownPrintError {
    this.push(FrameKind.FillSeparator, separatorMode);
    const result = this.printEntry(mode);
    if (result instanceof ThrownPrintError) return result;
    return this.pop(FrameKind.FillSeparator);
  }

  notePlaceholder(this: Pinned<Printer>, token: Token): void {
    if (isText(token.asBytes(), PLACEHOLDER)) {
      this.buffers.outcome = this.buffers.outcome.withPlaceholders((this.buffers.outcome.placeholders + 1) >>> 0);
      this.buffers.outcome = this.buffers.outcome.withHasPlaceholderAfterFlatLineBreak(
        either(this.buffers.outcome.hasPlaceholderAfterFlatLineBreak, !this.measuredGroupFits),
      );
      this.buffers.outcome = this.buffers.outcome.withHasPlaceholderInTry(either(this.buffers.outcome.hasPlaceholderInTry, this.isTrying));
    }
  }

  /** Prints the pending indentation and space before the next text. */
  printPending(this: Pinned<Printer>): void {
    "use inline";
    if (!indentionIsEmpty(this.pendingIndent)) this.printPendingIndent();
    if (this.pendingSpace) {
      this.out.byte(ch(" "));
      this.pendingSpace = false;
      this.lineWidth++;
      const pair: [boolean, boolean] = [this.isMarkPending[0], this.isMarkPending[1]];
      if (!(pair[0] === false && pair[1] === false)) this.movePendingMarks();
    }
  }

  /** Returns the current end offset of the document's output. */
  position(this: Pinned<Printer>): u32 {
    "use inline";
    return Math.max(this.out.len - this.start, 0) >>> 0;
  }

  noteMark(this: Pinned<Printer>, mark: CursorMark): void {
    "use cold";
    let index: usize;
    switch (mark) {
      case CursorMark.RegionStart:
        index = 0;
        break;
      default:
        if (this.buffers.marks[1] !== null) return;
        index = 1;
        break;
    }
    this.buffers.marks[index] = this.position();
    this.isMarkPending[index] = this.pendingSpace || !indentionIsEmpty(this.pendingIndent);
  }

  /** Called once the pending indentation and space have been printed. */
  movePendingMarks(this: Pinned<Printer>): void {
    "use cold";
    for (let index = 0; index < 2; index++) {
      const old = this.isMarkPending[index];
      this.isMarkPending[index] = false;
      if (old) this.buffers.marks[index] = this.position();
    }
  }

  /**
   * Prettier's `trim`. Pending or trailing whitespace ended up not being printed, so marks past the end are clamped
   * to it.
   */
  pullMarksBack(this: Pinned<Printer>): void {
    const pair: [u32 | null, u32 | null] = [this.buffers.marks[0], this.buffers.marks[1]];
    if (!(pair[0] === null && pair[1] === null)) {
      const end = this.position();
      const all: [u32 | null, u32 | null] = [this.buffers.marks[0], this.buffers.marks[1]];
      const mark = all[0];
      const x = mark !== null ? Math.min(mark, end) : null;
      const allMark = all[1];
      const x2 = allMark !== null ? Math.min(allMark, end) : null;
      const group: [u32 | null, u32 | null] = [x, x2];
      this.buffers.marks[0] = group[0];
      this.buffers.marks[1] = group[1];
      const group2: [boolean, boolean] = [false, false];
      this.isMarkPending[0] = group2[0];
      this.isMarkPending[1] = group2[1];
    }
  }

  printPendingIndent(this: Pinned<Printer>): void {
    "use noinline";
    const indent = this.pendingIndent;
    this.pendingIndent = indentionDefault();
    const level = indentionLevel(indent);
    const align = indentionAlign(indent);
    const width = level * this.options.indentWidth;
    if (this.options.indentStyle === IndentStyle.Tab) this.out.repeat(9, level);
    else this.out.repeat(ch(" "), width);
    if (align > 0) this.out.repeat(ch(" "), align);
    this.lineWidth += width + align;
    if (!this.pendingSpace) this.movePendingMarks();
  }

  /** Prints `text[range]`. */
  printText(this: Pinned<Printer>, text: Bytes, range: [usize, usize], width: TextWidth): void {
    "use inline";
    this.printPending();
    this.hasEmptyLine = false;
    if (textWidthIsMultiline(width)) {
      const lineWidth = this.lineWidth + textWidthValue(width);
      const [from, to] = range;
      this.printLines(from <= to && to <= text.length ? cut(text, from, to) : NOTHING);
      // Prettier adds the whole string's width, counting a line break like any other character.
      if (textWidthIsOneString(width)) this.lineWidth = lineWidth;
      return;
    }
    this.out.part(text, range);
    this.lineWidth += textWidthValue(width);
  }

  printLines(this: Pinned<Printer>, text: Bytes): void {
    "use cold";
    const lines = split(text, letters("\n"));
    const first = lines.next();
    if (first !== null) this.out.bytes(first);
    let last: Bytes | null = null;
    for (let line = lines.iteratorNext(); line !== null; line = lines.iteratorNext()) {
      if (this.options.marksLineBreaksInTexts) this.out.bytes(letters("\r"));
      this.printLineBreak();
      this.out.bytes(line);
      last = line as Bytes | null;
    }
    if (last !== null) {
      const width = textWidthFromJavascript(last, this.options.flavor, this.options.indentWidth);
      this.lineWidth = textWidthValue(width);
    }
  }

  printLineBreak(this: Pinned<Printer>): void {
    const lineEnding = this.options.lineEnding;
    if (lineEnding === LineEnding.Lf || lineEnding === LineEnding.Auto) this.out.byte(10);
    else this.out.bytes(lineEndingAsBytes(lineEnding));
    this.lineWidth = 0;
  }

  /**
   * True if something has been printed on this line. A nonzero width shows that, unless everything on the line is
   * zero-width text such as control characters or combining marks.
   */
  isInLine(this: Pinned<Printer>): boolean {
    "use inline";
    return this.lineWidth > 0 || this.hasTextWithoutWidth();
  }

  /** The byte order mark doesn't count as text on the first line, because Prettier strips it before formatting. */
  hasTextWithoutWidth(this: Pinned<Printer>): boolean {
    "use noinline";
    const printed = this.out.since(this.start);
    return (
      !(printed.length === 0 || (printed.length > 0 && (printed[printed.length - 1] === 10 || printed[printed.length - 1] === 13))) &&
      !isText(printed, "\xef\xbb\xbf")
    );
  }
}

/** Prints the document `root` and appends the text to `out`. */
export function print(
  root: Interned,
  storage: Pinned<Storage>,
  source: Bytes,
  options: PrinterOptions,
  buffers: Pinned<PrinterBuffers>,
  out: Pinned<Buf>,
): true | ThrownPrintError {
  buffers.queue.length = 0;
  buffers.frames.length = 0;
  buffers.frames.push(new Frame(FrameKind.Root, PrintMode.Expanded));
  buffers.indentions.length = 0;
  buffers.indentions.push(indentionDefault());
  buffers.history.length = 0;
  buffers.suffixIndentions.length = 0;
  buffers.lineSuffixes.length = 0;
  buffers.groupModes.length = 0;
  buffers.beforeTry.unstable.length = 0;
  const group: [u32 | null, u32 | null] = [null, null];
  buffers.marks[0] = group[0];
  buffers.marks[1] = group[1];
  buffers.outcome = Outcome.default();
  const start = out.length;
  // The document may cover only a small part of a large source file.
  const printer = pinned(
    new Printer(
      options,
      storage.pool.all(),
      storage.variants.all(),
      source,
      storage.text.bytes(),
      Out.new(out, Math.min(source.length + Math.trunc(source.length / 8), root.len * 16) + 64),
      /* pendingIndent */ indentionDefault(),
      /* pendingSpace */ false,
      /* measuredGroupFits */ true,
      /* isTrying */ false,
      /* expandedGroup */ 0xffffffff,
      /* hasEmptyLine */ false,
      /* lineWidth */ 0,
      Elements.new(Run.of(root), storage.pool.all()),
      PrintMode.Expanded,
      /* isMarkPending */ [false, false],
      start,
      init(),
      buffers,
    ),
  );
  const result = printer.printAll();
  printer.buffers.outcome = printer.buffers.outcome.withMeasuredGroupFits(printer.measuredGroupFits);
  printer.pullMarksBack();
  printer.out.finish();
  if (printer.out.getIsTooLong()) return new ThrownPrintError(PrintError.TooLong);
  if (result instanceof ThrownPrintError) return result;
  return true;
}

/** Returns the first real element of `run`, looking through `Nop`, `Cursor`, `Skip` and `Interned`. */
function firstOf(run: Run, pool: Lasting<FormatElement[]>): FormatElement | null {
  let elements = Elements.new(run, pool);
  // The rest of each run that encloses the current interned content.
  const outer = pinned(new Vec<Elements>(80));
  for (;;) {
    const ref = new Ref<Elements>(elements);
    const element = elementsNext(ref);
    elements = ref.value;
    if (!(element !== null && (element.kind === FormatElementKind.Nop || element.kind === FormatElementKind.Cursor))) {
      if (element !== null && element.kind === FormatElementKind.Skip) {
        const skip = element.value;
        elements = elements.skip(skip.len);
      } else if (element !== null && element.kind === FormatElementKind.Interned) {
        const interned = element.value;
        const old = elements;
        elements = Elements.new(Run.of(interned), pool);
        outer.push(old);
      } else {
        if (element !== null) return element;
        if (outer.length === 0) return null;
        const outerElements = outer.pop();
        elements = outerElements;
      }
    }
  }
}

/**
 * Skips the rest of conditional content, including its end tag. Its start tag has just been taken from `elements`.
 * Both tags must be in the same run, which is always true when a builder writes them.
 */
function skipConditionalContent(elements: Ref<Elements>): true | ThrownPrintError {
  let depth: usize = 1;
  for (let element = elementsNext(elements); element !== null; element = elementsNext(elements)) {
    switch (element.kind) {
      case FormatElementKind.Skip: {
        const skip = element.value;
        elements.value = elements.value.skip(skip.len);
        continue;
      }
      case FormatElementKind.Tag:
        if (element.value.kind === TagKind.StartConditionalContent) {
          depth++;
          continue;
        }
        if (element.value.kind === TagKind.EndConditionalContent) {
          depth--;
          if (depth === 0) return true;
          continue;
        }
        break;
    }
  }
  return new ThrownPrintError(PrintError.InvalidDocument);
}

/** Same, for a `Tag.StartLineSuffix`. Returns the content between the tags. */
function takeLineSuffix(elements: Ref<Elements>): Interned | ThrownPrintError {
  const start = elements.value.at();
  let depth: usize = 1;
  for (let element = elementsNext(elements); element !== null; element = elementsNext(elements)) {
    if (element.kind === FormatElementKind.Tag && element.value.kind === TagKind.StartLineSuffix) {
      depth++;
    } else if (element.kind === FormatElementKind.Tag && element.value.kind === TagKind.EndLineSuffix) {
      depth--;
      if (depth === 0) return new Interned(start, (((elements.value.at() - 1) >>> 0) - start) >>> 0);
    }
  }
  return new ThrownPrintError(PrintError.InvalidDocument);
}

const enum FillPairLayout {
  /** The item, the separator and the next item fit. */
  Flat,
  /** The item fits. The separator or the next item doesn't. */
  ItemFlatSeparatorExpanded,
  /** The item doesn't fit. */
  Expanded,
}

const enum IndentionKind {
  /** A number of levels. */
  Level,
  /** A number of levels plus `align` spaces, which are the sum of `alignCount` aligns. */
  Align,
}
type Indention =
  | { readonly kind: IndentionKind.Level; readonly value: u32 }
  | { readonly kind: IndentionKind.Align; readonly level: u32; readonly align: u32; readonly alignCount: u32 };

function indentionDefault(): Indention {
  return { kind: IndentionKind.Level, value: 0 };
}

function indentionIsEmpty(self: Indention): boolean {
  "use inline";
  if (self.kind === IndentionKind.Level && self.value === 0) return true;
  return false;
}

export function indentionLevel(self: Indention): u32 {
  "use inline";
  const level = self.kind === IndentionKind.Level ? self.value : self.kind === IndentionKind.Align ? self.level : unreachable();
  return level;
}

export function indentionAlign(self: Indention): u32 {
  "use inline";
  if (self.kind === IndentionKind.Level) return 0;
  return self.align;
}

/** Adds one level. With tabs, every align becomes a level too. */
function indentionIncrementLevel(self: Indention, indentStyle: IndentStyle): Indention {
  switch (self.kind) {
    case IndentionKind.Level: {
      const level = self.value;
      return { kind: IndentionKind.Level, value: saturatingAddU32(level, 1) };
    }
    case IndentionKind.Align: {
      const { level, alignCount } = self;
      if (indentStyleIsTab(indentStyle)) {
        return { kind: IndentionKind.Level, value: saturatingAddU32(saturatingAddU32(level, alignCount), 1) };
      }
      const { level: level2, align, alignCount: alignCount2 } = self;
      return { kind: IndentionKind.Align, level: saturatingAddU32(level2, 1), align, alignCount: alignCount2 };
    }
  }
}

/** Adds `count` spaces. */
function indentionSetAlign(self: Indention, count: u32): Indention {
  if (self.kind === IndentionKind.Level) {
    const level = self.value;
    return { kind: IndentionKind.Align, level, align: count, alignCount: 1 };
  }
  const { level, align, alignCount } = self;
  return { kind: IndentionKind.Align, level, align: saturatingAddU32(align, count), alignCount: saturatingAddU32(alignCount, 1) };
}

export class ThrownPrintError implements Value {
  constructor(readonly error: PrintError) {}
}
