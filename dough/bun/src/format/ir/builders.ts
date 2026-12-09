"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import {
  Condition,
  DedentMode,
  Fallback,
  Group as IrElementGroup,
  type GroupId,
  GroupMode,
  type Interned as IrElementInterned,
  LineMode,
  PrintMode,
  type Tag,
  TagKind,
  textWidthSingle,
} from "./element.ts";
import {
  Format,
  type FormatAsIndentedLine,
  type FormatAsLine,
  type FormatAsToken,
  type FormatElement,
  FormatElementKind,
  type FormatFmt,
  type IrFormatterFormatter,
  asIndentedLine,
  asLine,
  formatAsIndentedLine,
  formatAsLine,
  formatAsToken,
  formatFmt,
} from "./formatter.ts";
import { FormatSeparatedIter2 } from "../js/builders.ts";
import type { TrailingSeparator } from "../options.ts";
import type { File } from "../../lint/runner.ts";
import type { Span } from "../../lint/span.ts";
import { Token } from "../../model/format/ir/element.ts";

export class FormatWithAsFormat extends Format {
  constructor(readonly it: Gc<Ref<FormatWith>>) {
    super();
  }

  fmt(a: Pinned<IrFormatterFormatter>): void {
    this.it.value.fmt(a);
  }

  asIndentedLine(): LineMode | null {
    return asIndentedLine<FormatWith>(this.it.value);
  }
}

/** Nothing if the enclosing group fits on a line, otherwise a line break. */
export function softLineBreak(): Line {
  return new Line(LineMode.Soft);
}

/**
 * Nothing if the enclosing group fits on a line, otherwise a line break and an empty line. That's what Prettier prints
 * for a `softline` right after another group's line break.
 */
export function softEmptyLine(): Line {
  return new Line(LineMode.SoftEmpty);
}

/** A line break, which also forces the enclosing groups to break. */
export function hardLineBreak(): Line {
  return new Line(LineMode.Hard);
}

/** A line break and an empty line. */
export function emptyLine(): Line {
  return new Line(LineMode.Empty);
}

/** A space if the enclosing group fits on a line, otherwise a line break. */
export function softLineBreakOrSpace(): Line {
  return new Line(LineMode.SoftOrSpace);
}

/**
 * A space if the enclosing group fits on a line, otherwise a line break and an empty line.
 * Prettier's `[line, softline]`.
 */
export function softEmptyLineOrSpace(): Line {
  return new Line(LineMode.SoftOrSpaceEmpty);
}

export class Line implements Value {
  constructor(readonly value: LineMode) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    f.writeElement({ kind: FormatElementKind.Line, value: this.value });
  }

  asLine(): LineMode | null {
    return this.value;
  }
}

/** Content written by a closure that can be called more than once. */
export function formatWith(formatter: (a: Pinned<IrFormatterFormatter>) => void): FormatWith {
  return new FormatWith(formatter);
}

export class FormatWith implements Value {
  constructor(readonly value: (a: Pinned<IrFormatterFormatter>) => void) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    this.value(f);
  }
}

/** A keyword or punctuator: ASCII, no line breaks or tabs. A plain string literal works the same way. */
export function token(text: string): string {
  return text;
}

/** Any text without `\r`. It's copied unless it's a slice of the source text. */
export function buildersText(text: Bytes): Text {
  return new Text(text, true);
}

/** Text without any whitespace. */
export function textWithoutWhitespace(text: Bytes): Text {
  return new Text(text, false);
}

export class Text implements Value {
  constructor(
    readonly text: Bytes,
    readonly hasWhitespace: boolean,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    const width = !this.hasWhitespace ? textWidthSingle(f.stringWidth(this.text)) : null;
    f.writeText(this.text, width);
  }
}

/**
 * The source text of `span`, which must be a single token without a line break or tab, such as an identifier, a number
 * or a regular expression. This is the cheapest way to write text.
 */
export function sourceText(span: Span): SourceToken {
  return new SourceToken(span);
}

class SourceToken implements Value {
  constructor(readonly value: Span) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    f.writeSourceToken(this.value);
  }
}

export function space(): Space {
  return new Space();
}

export function maybeSpace(shouldInsert: boolean): Space | null {
  return shouldInsert ? new Space() : null;
}

export class Space implements Value {
  fmt(f: Pinned<IrFormatterFormatter>): void {
    f.writeElement({ kind: FormatElementKind.Space });
  }
}

/** Undoes one level of indentation. */
export function dedent<Content_ extends { fmt(f: Pinned<IrFormatterFormatter>): void }>(content: Content_): Dedent<Content_> {
  return new Dedent<Content_>(content);
}

/** Adds one level of indentation after each line break in the content. */
export function indent<Content_ extends FormatFmt>(content: Content_): Indent<Content_> {
  return new Indent<Content_>(content);
}

/** Content that's printed at the end of the line, right before the next line break. Used for comments. */
export function lineSuffix<Content_ extends FormatFmt>(content: Content_): LineSuffix<Content_> {
  return new LineSuffix<Content_>(content);
}

export class Indent<Content_ extends FormatFmt> implements Value {
  constructor(readonly content: Content_) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndent } });
    formatFmt(this.content, f);
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndent } });
  }

  asIndentedLine<Content_ extends FormatAsLine & FormatFmt>(this: Indent<Content_>): LineMode | null {
    "use inline";
    const tag: Tag = { kind: TagKind.StartIndent };
    if (tag.kind === TagKind.StartIndent) return formatAsLine(this.content);
    return null;
  }
}

class Dedent<Content_ extends { fmt(f: Pinned<IrFormatterFormatter>): void }> implements Value {
  constructor(readonly content: Content_) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartDedent, value: DedentMode.Level } });
    this.content.fmt(f);
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndDedent, value: DedentMode.Level } });
  }
}

class LineSuffix<Content_ extends FormatFmt> implements Value {
  constructor(readonly content: Content_) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartLineSuffix } });
    formatFmt(this.content, f);
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndLineSuffix } });
  }
}

/** Pending line suffixes are printed here at the latest, followed by a line break. */
export function lineSuffixBoundary(): LineSuffixBoundary {
  return new LineSuffixBoundary();
}

export class LineSuffixBoundary implements Value {
  fmt(f: Pinned<IrFormatterFormatter>): void {
    f.writeElement({ kind: FormatElementKind.LineSuffixBoundary });
  }
}

/** Labels the content so the code that writes the parent can check `elements.hasLabel(..)`. */
export function labelled(content: FormatWith): FormatLabelled {
  return new FormatLabelled(content);
}

class FormatLabelled implements Value {
  constructor(readonly content: FormatWith) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartLabelled } });
    this.content.fmt(f);
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndLabelled } });
  }
}

/** Adds `count` spaces of indentation after each line break in the content. A `count` of 0 is a no-op. */
export function align<Content_ extends FormatFmt>(count: u32, content: Content_): Align<Content_> {
  return new Align<Content_>(count, content);
}

export class Align<Content_ extends FormatFmt> implements Value {
  constructor(
    readonly count: u32,
    readonly content: Content_,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    if (this.count === 0) {
      formatFmt(this.content, f);
      return;
    }
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartAlign, value: this.count } });
    formatFmt(this.content, f);
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndAlign } });
  }
}

/** Puts the content on its own lines, indented. */
export function blockIndent<Content_ extends FormatFmt>(content: Content_): BlockIndent<Content_> {
  return new BlockIndent<Content_>(content, IndentMode.Block);
}

/** Puts the content on its own lines, indented, if the enclosing group breaks. */
export function softBlockIndent<Content_ extends FormatFmt>(content: Content_): BlockIndent<Content_> {
  return new BlockIndent<Content_>(content, IndentMode.Soft);
}

/** `softSpaceOrBlockIndent` or `softBlockIndent`. */
export function softBlockIndentWithMaybeSpace(content: FormatWith, shouldAddSpace: boolean): BlockIndent<FormatWith> {
  "use inline";
  if (shouldAddSpace) return softSpaceOrBlockIndent(content);
  return softBlockIndent(content);
}

/**
 * If the enclosing group breaks, puts the content on the next line, indented. Otherwise writes a space and the
 * content.
 */
export function softLineIndentOrSpace<Content_ extends FormatFmt>(content: Content_): BlockIndent<Content_> {
  return new BlockIndent<Content_>(content, IndentMode.SoftLineOrSpace);
}

/**
 * If the enclosing group breaks, puts the content on its own lines, indented. Otherwise writes the content between
 * spaces.
 */
function softSpaceOrBlockIndent(content: FormatWith): BlockIndent<FormatWith> {
  return new BlockIndent<FormatWith>(content, IndentMode.SoftSpace);
}

export class BlockIndent<Content_ extends FormatFmt> implements Value {
  constructor(
    readonly content: Content_,
    readonly mode: IndentMode,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    let before: LineMode;
    let after: LineMode | null;
    switch (this.mode) {
      case IndentMode.Soft:
        before = LineMode.Soft;
        after = LineMode.Soft;
        break;
      case IndentMode.Block:
        before = LineMode.Hard;
        after = LineMode.Hard;
        break;
      case IndentMode.SoftSpace:
        before = LineMode.SoftOrSpace;
        after = LineMode.SoftOrSpace;
        break;
      default:
        before = LineMode.SoftOrSpace;
        after = null;
        break;
    }
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndentWithLine, value: before } });
    formatFmt(this.content, f);
    f.writeElement({
      kind: FormatElementKind.Tag,
      value: after !== null ? { kind: TagKind.EndIndentWithLine, value: after } : { kind: TagKind.EndIndent },
    });
  }
}

const enum IndentMode {
  Soft,
  Block,
  SoftSpace,
  SoftLineOrSpace,
}

/** Content that's printed on one line if it fits, and otherwise with all of its direct line breaks broken. */
export function group<Content_ extends FormatAsIndentedLine & FormatFmt>(content: Content_): Group<Content_> {
  return new Group<Content_>(content, /* groupId */ null, /* shouldExpand */ false, /* staysExpanded */ false);
}

/** Content that's printed on one line if it fits, and otherwise with all of its direct line breaks broken. */
export function group_Unit(content: true): GroupUnit {
  return new GroupUnit(content, /* groupId */ null, /* shouldExpand */ false, /* staysExpanded */ false);
}

export class Group<Content_ extends FormatAsIndentedLine & FormatFmt> implements Value {
  constructor(
    readonly content: Content_,
    readonly groupId: GroupId | null,
    readonly shouldExpand: boolean,
    readonly staysExpanded: boolean,
  ) {}

  withGroupId(groupId: GroupId | null): Group<Content_> {
    "use inline";
    return new Group<Content_>(this.content, groupId, this.shouldExpand, this.staysExpanded);
  }

  /** If true, the group breaks even if it fits. */
  withShouldExpand(shouldExpand2: boolean): Group<Content_> {
    "use inline";
    return new Group<Content_>(this.content, this.groupId, shouldExpand2, this.staysExpanded);
  }

  /**
   * Set this if the `Group.shouldExpand` argument depends on how the source is laid out. See
   * `GroupMode.StaysExpanded`.
   */
  withStaysExpanded(staysExpanded: boolean): Group<Content_> {
    "use inline";
    return new Group<Content_>(this.content, this.groupId, this.shouldExpand, staysExpanded);
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    const indentedLine = formatAsIndentedLine(this.content);
    const id = this.groupId;
    if (indentedLine !== null && indentedLine === LineMode.SoftOrSpace && id !== null && !this.shouldExpand) {
      f.writeElement({ kind: FormatElementKind.IndentedLineGroup, value: id });
      return;
    }
    const mode = (this.shouldExpand as boolean)
      ? GroupMode.Expand
      : !(this.shouldExpand as boolean) && (this.staysExpanded as boolean)
        ? GroupMode.StaysExpanded
        : GroupMode.Flat;
    const group = IrElementGroup.new().withWithId(this.groupId).withWithMode(mode);
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartGroup, value: group } });
    formatFmt(this.content, f);
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndGroup } });
  }
}

class GroupUnit implements Value {
  constructor(
    readonly content: true,
    readonly groupId: GroupId | null,
    readonly shouldExpand: boolean,
    readonly staysExpanded: boolean,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const indentedLine = asIndentedLine<true>(true);
    const id = this.groupId;
    if (indentedLine !== null && indentedLine === LineMode.SoftOrSpace && id !== null && !this.shouldExpand) {
      f.writeElement({ kind: FormatElementKind.IndentedLineGroup, value: id });
      return;
    }
    const mode = (this.shouldExpand as boolean)
      ? GroupMode.Expand
      : !(this.shouldExpand as boolean) && (this.staysExpanded as boolean)
        ? GroupMode.StaysExpanded
        : GroupMode.Flat;
    const group = IrElementGroup.new().withWithId(this.groupId).withWithMode(mode);
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartGroup, value: group } });
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndGroup } });
  }
}

/** Forces the enclosing groups to break. */
export function expandParent(): ExpandParent {
  return new ExpandParent();
}

export class ExpandParent implements Value {
  fmt(f: Pinned<IrFormatterFormatter>): void {
    f.writeElement({ kind: FormatElementKind.ExpandParent });
  }
}

/** Content that's only printed if the enclosing group breaks, or the group set with `IfGroupBreaks.withGroupId`. */
export function ifGroupBreaks<Content_ extends FormatFmt>(content: Content_): IfGroupBreaks<Content_> {
  return new IfGroupBreaks<Content_>(content, null, PrintMode.Expanded);
}

/** Content that's only printed if the group fits on a line. */
export function ifGroupFitsOnLine<Content_ extends FormatFmt>(content: Content_): IfGroupBreaks<Content_> {
  return new IfGroupBreaks<Content_>(content, null, PrintMode.Flat);
}

export class IfGroupBreaks<Content_ extends FormatAsToken & FormatFmt> implements Value {
  constructor(
    readonly content: Content_,
    readonly groupId: GroupId | null,
    readonly mode: PrintMode,
  ) {}

  /** The group has to come before this in the document. */
  withWithGroupId(groupId: GroupId | null): IfGroupBreaks<Content_> {
    "use inline";
    return new IfGroupBreaks<Content_>(this.content, groupId, this.mode);
  }

  /**
   * Every call, array and object writes a trailing comma this way. Once inlined, that's a single write of a constant
   * element.
   */
  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    const text = formatAsToken(this.content);
    const { groupId: x, mode: x2 } = this;
    if (text !== null && x === null && x2 === PrintMode.Expanded) {
      const token = Token.new(text);
      if (token !== null) {
        f.writeElement({ kind: FormatElementKind.TokenIfBreaks, value: token });
        return;
      }
    }
    this.writeConditionalContent(f);
  }

  writeConditionalContent(f: Pinned<IrFormatterFormatter>): void {
    "use noinline";
    const condition = Condition.new(this.mode).withWithGroupId(this.groupId);
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartConditionalContent, value: condition } });
    formatFmt(this.content, f);
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndConditionalContent } });
  }
}

/** Indents the content if the group `groupId` breaks. That group has to come before this in the document. */
export function indentIfGroupBreaks<Content_ extends FormatFmt>(content: Content_, groupId: GroupId): IndentIfGroupBreaks<Content_> {
  return new IndentIfGroupBreaks<Content_>(content, groupId);
}

export class IndentIfGroupBreaks<Content_ extends FormatFmt> implements Value {
  constructor(
    readonly content: Content_,
    readonly groupId: GroupId,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndentIfGroupBreaks, value: this.groupId } });
    formatFmt(this.content, f);
    f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndentIfGroupBreaks, value: this.groupId } });
  }
}

/** One of the ways among which the printer chooses. */
export function captureVariant(f: Pinned<IrFormatterFormatter>, content: Writes): IrElementInterned {
  "use inline";
  return f.captureWith(f2 => {
    f2.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartEntry } });
    content(f2);
    f2.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndEntry } });
  });
}

/** `variants` go from the flattest to the most expanded. There must be at least two. */
export function writeBestFitting(
  f: Pinned<IrFormatterFormatter>,
  variants: Lasting<IrElementInterned[]>,
  fallback = Fallback.MostExpanded,
): void {
  f.writeElement(f.bestFittingWith(variants, fallback));
}

export function written(element: FormatElement): Written {
  return new Written(element);
}

/** An element that has been made already. */
class Written implements Value {
  constructor(readonly element: FormatElement) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    f.writeElement(this.element);
  }
}

/** Writes entries with a separator between them. */
export class JoinBuilder<Separator> implements Value {
  constructor(
    public fmt: Pinned<IrFormatterFormatter>,
    readonly with_: Separator | null,
    public hasElements: boolean,
  ) {}

  /** Writes `separator` after each entry. `trailingSeparator` decides whether it's written after the last one. */
  entriesWithTrailingSeparator<
    Separator extends { fmt(f: Pinned<IrFormatterFormatter>): void },
    F extends FormatFmt,
    U extends { copy(): U; next(more: TClass): F | null },
    TClass extends { fromRaw(file: File, id: u32): F },
  >(
    this: Pinned<JoinBuilder<Separator>>,
    entries: U,
    separator: string,
    trailingSeparator: TrailingSeparator,
    classOfT: TClass,
  ): Pinned<JoinBuilder<Separator>> {
    const iterator = pinned(FormatSeparatedIter2.new<U, F>(entries, separator).withTrailingSeparator(trailingSeparator));
    for (let entry = iterator.iteratorNext(classOfT); entry !== null; entry = iterator.iteratorNext(classOfT)) this.entry(entry);
    return this;
  }

  entry<Separator extends { fmt(f: Pinned<IrFormatterFormatter>): void }, U extends { fmt(f: Pinned<IrFormatterFormatter>): void }>(
    this: Pinned<JoinBuilder<Separator>>,
    entry: U,
  ): Pinned<JoinBuilder<Separator>> {
    "use inline";
    const with_ = this.with_;
    if (with_ !== null && this.hasElements) with_.fmt(this.fmt);
    this.hasElements = true;
    entry.fmt(this.fmt);
    return this;
  }

  entryWith<Separator extends FormatFmt>(this: Pinned<JoinBuilder<Separator>>, content: Writes): Pinned<JoinBuilder<Separator>> {
    "use inline";
    const with_ = this.with_;
    if (with_ !== null && this.hasElements) formatFmt(with_, this.fmt);
    this.hasElements = true;
    content(this.fmt);
    return this;
  }

  entry_2<Separator extends FormatFmt, U extends FormatFmt>(
    this: Pinned<JoinBuilder<Separator>>,
    entry: U,
  ): Pinned<JoinBuilder<Separator>> {
    const with_ = this.with_;
    if (with_ !== null && this.hasElements) formatFmt(with_, this.fmt);
    this.hasElements = true;
    formatFmt(entry, this.fmt);
    return this;
  }

  entries<F extends { fmt(f: Pinned<IrFormatterFormatter>): void }, U>(
    this: Pinned<JoinBuilder<Line>>,
    entries: U,
    nextU: (formatSeparatedIter: U) => F | null,
  ): Pinned<JoinBuilder<Line>> {
    for (let entry = nextU(entries); entry !== null; entry = nextU(entries)) this.entry(entry);
    return this;
  }

  entriesIter<
    Separator extends FormatFmt,
    F extends FormatFmt,
    U extends { next(more: TClass): F | null; copy(): U },
    TClass extends { fromRaw(file: File, id: u32): F },
  >(this: Pinned<JoinBuilder<Separator>>, entries: U, classOfT: TClass): Pinned<JoinBuilder<Separator>> {
    "use inline";
    const iterator: U = entries.copy();
    for (let entry: F | null = iterator.next(classOfT); entry !== null; entry = iterator.next(classOfT)) this.entry_2(entry);
    return this;
  }
}

/** Writes items with separators between them, as many on each line as fit. */
export class FillBuilder implements Value {
  constructor(
    public fmt: Pinned<IrFormatterFormatter>,
    public empty: boolean,
  ) {}

  /** `separator` is written before `entry`, unless `entry` is the first one. */
  entry(this: Pinned<FillBuilder>, separator: Writes, entry: Writes): Pinned<FillBuilder> {
    "use inline";
    if (this.empty) {
      this.empty = false;
    } else {
      this.fmt.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartEntry } });
      separator(this.fmt);
      this.fmt.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndEntry } });
    }
    this.fmt.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartEntry } });
    entry(this.fmt);
    this.fmt.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndEntry } });
    return this;
  }

  finish(this: Pinned<FillBuilder>): void {
    this.fmt.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndFill } });
  }
}

/** The `in...` functions below write what the builders of these names write, without an object for the content. */
export type Writes = (f: Pinned<IrFormatterFormatter>) => void;

export function inIndent(f: Pinned<IrFormatterFormatter>, content: Writes): void {
  "use inline";
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndent } });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndent } });
}

export function inSoftBlockIndent(f: Pinned<IrFormatterFormatter>, content: Writes): void {
  "use inline";
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndentWithLine, value: LineMode.Soft } });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndentWithLine, value: LineMode.Soft } });
}

export function inBlockIndent(f: Pinned<IrFormatterFormatter>, content: Writes): void {
  "use inline";
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndentWithLine, value: LineMode.Hard } });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndentWithLine, value: LineMode.Hard } });
}

export function inSoftLineIndentOrSpace(f: Pinned<IrFormatterFormatter>, content: Writes): void {
  "use inline";
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndentWithLine, value: LineMode.SoftOrSpace } });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndent } });
}

export function inSoftBlockIndentWithMaybeSpace(f: Pinned<IrFormatterFormatter>, content: Writes, shouldAddSpace: boolean): void {
  "use inline";
  const line = shouldAddSpace ? LineMode.SoftOrSpace : LineMode.Soft;
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndentWithLine, value: line } });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndentWithLine, value: line } });
}

export function inLineSuffix(f: Pinned<IrFormatterFormatter>, content: Writes): void {
  "use inline";
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartLineSuffix } });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndLineSuffix } });
}

export function inLabelled(f: Pinned<IrFormatterFormatter>, content: Writes): void {
  "use inline";
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartLabelled } });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndLabelled } });
}

export function inDedent(f: Pinned<IrFormatterFormatter>, content: Writes): void {
  "use inline";
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartDedent, value: DedentMode.Level } });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndDedent, value: DedentMode.Level } });
}

export function inAlign(f: Pinned<IrFormatterFormatter>, content: Writes, count: u32): void {
  "use inline";
  if (count !== 0) f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartAlign, value: count } });
  content(f);
  if (count !== 0) f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndAlign } });
}

export function inIndentIfGroupBreaks(f: Pinned<IrFormatterFormatter>, content: Writes, groupId: GroupId): void {
  "use inline";
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndentIfGroupBreaks, value: groupId } });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndentIfGroupBreaks, value: groupId } });
}

export function inIfGroupBreaks(f: Pinned<IrFormatterFormatter>, content: Writes, groupId: GroupId | null = null): void {
  "use inline";
  f.writeElement({
    kind: FormatElementKind.Tag,
    value: { kind: TagKind.StartConditionalContent, value: Condition.new(PrintMode.Expanded).withWithGroupId(groupId) },
  });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndConditionalContent } });
}

export function inIfGroupFits(f: Pinned<IrFormatterFormatter>, content: Writes, groupId: GroupId | null = null): void {
  "use inline";
  f.writeElement({
    kind: FormatElementKind.Tag,
    value: { kind: TagKind.StartConditionalContent, value: Condition.new(PrintMode.Flat).withWithGroupId(groupId) },
  });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndConditionalContent } });
}

export function inGroup(
  f: Pinned<IrFormatterFormatter>,
  content: Writes,
  groupId: GroupId | null = null,
  shouldExpand = false,
  staysExpanded = false,
): void {
  "use inline";
  const mode = shouldExpand ? GroupMode.Expand : staysExpanded ? GroupMode.StaysExpanded : GroupMode.Flat;
  const group = IrElementGroup.new().withWithId(groupId).withWithMode(mode);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartGroup, value: group } });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndGroup } });
}

export function writeWith(f: Pinned<IrFormatterFormatter>, content: Writes): void {
  "use inline";
  content(f);
}

export function inDedentToRoot(f: Pinned<IrFormatterFormatter>, content: Writes): void {
  "use inline";
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartDedent, value: DedentMode.Root } });
  content(f);
  f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndDedent, value: DedentMode.Root } });
}
