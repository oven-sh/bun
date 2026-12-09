"use on demand";
"use among threads";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { letters, u64 } from "dough";
import { Flavor, flavorIsOxfmt, isAllPrintable, stringWidthAs } from "../../ahead.ts";
import { indexOfAny } from "../../bun-core/string/immutable.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";

export function equalsTag(tag: Tag, tag2: Tag): boolean {
  switch (tag.kind) {
    case TagKind.StartIndent:
      return tag2.kind === TagKind.StartIndent;
    case TagKind.EndIndent:
      return tag2.kind === TagKind.EndIndent;
    case TagKind.StartIndentWithLine:
      return tag2.kind === TagKind.StartIndentWithLine && tag.value === tag2.value;
    case TagKind.EndIndentWithLine:
      return tag2.kind === TagKind.EndIndentWithLine && tag.value === tag2.value;
    case TagKind.StartAlign:
      return tag2.kind === TagKind.StartAlign && tag.value === tag2.value;
    case TagKind.EndAlign:
      return tag2.kind === TagKind.EndAlign;
    case TagKind.StartDedent:
      return tag2.kind === TagKind.StartDedent && tag.value === tag2.value;
    case TagKind.EndDedent:
      return tag2.kind === TagKind.EndDedent && tag.value === tag2.value;
    case TagKind.StartGroup:
      return tag2.kind === TagKind.StartGroup && tag.value.equals(tag2.value);
    case TagKind.EndGroup:
      return tag2.kind === TagKind.EndGroup;
    case TagKind.StartConditionalContent:
      return tag2.kind === TagKind.StartConditionalContent && tag.value.equals(tag2.value);
    case TagKind.EndConditionalContent:
      return tag2.kind === TagKind.EndConditionalContent;
    case TagKind.StartIndentIfGroupBreaks:
      return tag2.kind === TagKind.StartIndentIfGroupBreaks && tag.value === tag2.value;
    case TagKind.EndIndentIfGroupBreaks:
      return tag2.kind === TagKind.EndIndentIfGroupBreaks && tag.value === tag2.value;
    case TagKind.StartFill:
      return tag2.kind === TagKind.StartFill;
    case TagKind.EndFill:
      return tag2.kind === TagKind.EndFill;
    case TagKind.StartEntry:
      return tag2.kind === TagKind.StartEntry;
    case TagKind.EndEntry:
      return tag2.kind === TagKind.EndEntry;
    case TagKind.StartLineSuffix:
      return tag2.kind === TagKind.StartLineSuffix;
    case TagKind.EndLineSuffix:
      return tag2.kind === TagKind.EndLineSuffix;
    case TagKind.StartLabelled:
      return tag2.kind === TagKind.StartLabelled;
    case TagKind.EndLabelled:
      return tag2.kind === TagKind.EndLabelled;
  }
}

/** One end of the text region that contains the cursor. See `cursor.rs`. */
export const enum CursorMark {
  /** If several are printed, the last one wins. */
  RegionStart,
  /** If several are printed, the first one wins. */
  RegionEnd,
}

/** See `FormatElement.Skip`. */
export class Skip implements Value {
  constructor(
    /** Number of elements to skip. */
    readonly len: u32,
    /** Their flat (one-line) measurements. */
    readonly flat: Flat,
    /** The cached result of `Storage.willBreak` for them. */
    readonly willBreak: boolean,
  ) {}

  withFlat(value: Flat): Skip {
    "use inline";
    return new Skip(this.len, value, this.willBreak);
  }

  withWillBreak(value: boolean): Skip {
    "use inline";
    return new Skip(this.len, this.flat, value);
  }

  equals(skip: Skip): boolean {
    return this.len === skip.len && this.flat.equals(skip.flat) && this.willBreak === skip.willBreak;
  }

  static new(len: u32): Skip {
    return new Skip(len, Flat.default(), false);
  }
}

/**
 * Measurements of a group's content, or of interned content, computed by `document::Tracker`. They're all the printer
 * needs to decide whether the content fits on the rest of a line.
 *
 * A space is pending until text follows it, and two in a row collapse into one. So the spaces before the first text
 * and after the last aren't part of the width.
 */
export class Flat implements Value {
  constructor(
    /**
     * Columns from the start of the first text to the end of the last. 0 means there's no text, because content that
     * has a zero-width text isn't measured.
     */
    readonly width: u16,
    readonly flags: FlatFlags,
  ) {}

  equals(flat: Flat): boolean {
    return this.width === flat.width && this.flags === flat.flags;
  }

  static default(): Flat {
    return new Flat(0, 0);
  }
}

export type FlatFlags = u8;

/**
 * The other fields are valid, and printing the content flat just means writing its texts. Not set if the result
 * depends on earlier printer state, which is the case when the content refers to a group by id, has a line suffix,
 * or has a forced line break in a variant.
 */
export const FLAT_FLAGS_MEASURED: FlatFlags = 1;

/** A `FormatElement.Space` comes after the last text. */
export const FLAT_FLAGS_ENDS_WITH_SPACE_ELEMENT: FlatFlags = 1 << 1;

/** A line break that prints as a space when flat comes before the first text. */
export const FLAT_FLAGS_STARTS_WITH_LINE: FlatFlags = 1 << 2;

/** A `FormatElement.Space` comes before the first text. It counts unless the line is empty. */
export const FLAT_FLAGS_STARTS_WITH_SPACE: FlatFlags = 1 << 3;

/** A space is pending after the last text, from either a line break or a `FormatElement.Space`. */
export const FLAT_FLAGS_ENDS_WITH_SPACE: FlatFlags = 1 << 4;

export const FLAT_FLAGS_HAS_LINE_SUFFIX_BOUNDARY: FlatFlags = 1 << 5;

/** Contains a group with an id. */
export const FLAT_FLAGS_HAS_GROUP_IDS: FlatFlags = 1 << 6;

/** Contains a forced line break. Only set for interned content, since a group records this in its mode. */
export const FLAT_FLAGS_EXPANDS: FlatFlags = 1 << 7;

export function flatFlagsHas(self: FlatFlags, flag: FlatFlags): boolean {
  return (self & flag) !== 0;
}

export function flatFlagsWith(self: FlatFlags, flag: FlatFlags, isSet: boolean): FlatFlags {
  return self | (isSet ? flag : 0);
}

/** A range of the source text or of the formatter's text buffer, plus its width. */
export class Text implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
    readonly width: TextWidth,
  ) {}

  withStart(value: u32): Text {
    "use inline";
    return new Text(value, this.len, this.width);
  }

  equals(text: Text): boolean {
    return this.start === text.start && this.len === text.len && this.width === text.width;
  }

  range(): [usize, usize] {
    return [this.start, this.start + this.len];
  }
}

/** A text's width in columns up to its first line break, plus whether it has one. */
export type TextWidth = u32;

const TEXT_WIDTH_MULTILINE: u32 = (1 << 31) >>> 0;
const TEXT_WIDTH_ONE_STRING: u32 = 1 << 30;
const TEXT_WIDTH_FLAGS: u32 = (TEXT_WIDTH_MULTILINE | TEXT_WIDTH_ONE_STRING) >>> 0;

export function textWidthSingle(width: u32): TextWidth {
  return width & ~TEXT_WIDTH_FLAGS;
}

/** `width` is measured up to the first line break. Prettier sees the lines as strings joined by `literalline`. */
export function textWidthMultiline(width: u32): TextWidth {
  "use inline";
  return ((width & ~TEXT_WIDTH_FLAGS) | TEXT_WIDTH_MULTILINE) >>> 0;
}

/**
 * `width` is the total of all lines. Prettier sees one string in which a line break is just another zero-width
 * character, so the fit check covers the whole string and what follows it.
 */
export function textWidthMultilineString(width: u32): TextWidth {
  "use inline";
  return ((width & ~TEXT_WIDTH_FLAGS) | TEXT_WIDTH_FLAGS) >>> 0;
}

export function textWidthValue(self: TextWidth): u32 {
  return self & ~TEXT_WIDTH_FLAGS;
}

/** See `TextWidth.multiline_string`. */
export function textWidthIsOneString(self: TextWidth): boolean {
  return (self & TEXT_WIDTH_ONE_STRING) !== 0;
}

export function textWidthIsMultiline(self: TextWidth): boolean {
  return (self & TEXT_WIDTH_MULTILINE) !== 0;
}

/**
 * `text` may contain tabs, `\n` and anything else. A tab has zero width like any control character, as in
 * Prettier's `getStringWidth`.
 */
export function textWidthFromText(text: Bytes, indentWidth: u32): TextWidth {
  return textWidthFromTextAs(text, Flavor.Prettier);
}

/** Same, with `flavor`'s width rules. */
export function textWidthFromTextAs(text: Bytes, flavor: Flavor): TextWidth {
  return textWidthFromTextWithTabs(text, flavor, 0);
}

/** Same, for JavaScript, where oxfmt counts a tab as one indentation level wide. */
export function textWidthFromJavascript(text: Bytes, flavor: Flavor, indentWidth: u32): TextWidth {
  "use inline";
  const tabWidth = flavorIsOxfmt(flavor) ? indentWidth : 0;
  return textWidthFromTextWithTabs(text, flavor, tabWidth);
}

function textWidthFromTextWithTabs(text: Bytes, flavor: Flavor, tabWidth: u32): TextWidth {
  if (isAllPrintable(text)) return textWidthSingle(text.length >>> 0);
  let width: u32 = 0;
  let rest = text;
  for (;;) {
    const at = indexOfAny(rest, letters("\t\n"));
    if (at === null) return textWidthSingle((width + stringWidthAs(rest, flavor)) >>> 0);
    const more = stringWidthAs(cut(rest, 0, at), flavor);
    width = (width + more) >>> 0;
    if (rest[at] === 10) return textWidthMultiline(width);
    width = (width + tabWidth) >>> 0;
    rest = cut(rest, at + 1);
  }
}

/** A range of the formatter's pool. */
export class Interned implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
  ) {}

  eq(other: Interned): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  equals(interned: Interned): boolean {
    return this.start === interned.start && this.len === interned.len;
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    state.writeU32(this.start);
    state.writeU32(this.len);
  }

  range(): [usize, usize] {
    return [this.start, this.start + this.len];
  }
}

/**
 * A range of the formatter's table of variants, from the flattest to the most expanded. There
 * are at least two. Each is a `Tag.StartEntry`, the content and a `Tag.EndEntry`.
 */
export class BestFitting implements Value {
  constructor(
    readonly first: u32,
    readonly count: u32,
    readonly fallback: Fallback,
  ) {}

  equals(bestFitting: BestFitting): boolean {
    return this.first === bestFitting.first && this.count === bestFitting.count && this.fallback === bestFitting.fallback;
  }

  range(): [usize, usize] {
    return [this.first, this.first + this.count];
  }
}

/** The printer's choice when no variant before the last one fits. */
export const enum Fallback {
  MostExpanded,
  /**
   * The flattest variant, printed expanded, unless a `GroupMode.StaysExpanded` group breaks in it. In that case
   * it's the most expanded variant, with that group broken. Use it for two variants where the writer picks the
   * second outright if `willBreak()` is true, because that's what `willBreak()` returns when the output is
   * formatted again.
   *
   * When expanded, the flattest variant has a line break before the first such group.
   */
  FlattestIfStable,
}

export const enum LineMode {
  /** A space if the enclosing group fits on a line, otherwise a line break. */
  SoftOrSpace,
  /** Nothing if the enclosing group fits on a line, otherwise a line break. */
  Soft,
  /** A line break. */
  Hard,
  /** A line break and an empty line. */
  Empty,
  /** A space if the enclosing group fits on a line, otherwise a line break and an empty line. */
  SoftOrSpaceEmpty,
  /** Nothing if the enclosing group fits on a line, otherwise a line break and an empty line. */
  SoftEmpty,
}

/** In declaration order, so `mode as usize` is its index. */
export const LINE_MODE_ALL: Lasting<LineMode[]> = [
  LineMode.SoftOrSpace,
  LineMode.Soft,
  LineMode.Hard,
  LineMode.Empty,
  LineMode.SoftOrSpaceEmpty,
  LineMode.SoftEmpty,
];

export function lineModeWillBreak(self: LineMode): boolean {
  "use inline";
  if (self === LineMode.Hard || self === LineMode.Empty) return true;
  return false;
}

export const enum PrintMode {
  /** On one line. */
  Flat,
  /** Every soft line break is printed as a line break. */
  Expanded,
}

export function printModeIsFlat(self: PrintMode): boolean {
  "use inline";
  if (self === PrintMode.Flat) return true;
  return false;
}

/** Marks the start or end of content that gets special treatment. */
export const enum TagKind {
  StartIndent,
  EndIndent,
  /** Shorthand for a `Tag.StartIndent` followed by a `FormatElement.Line`. */
  StartIndentWithLine,
  /** Shorthand for a `Tag.EndIndent` followed by a `FormatElement.Line`. */
  EndIndentWithLine,
  /** Indents by a number of spaces. */
  StartAlign,
  EndAlign,
  StartDedent,
  EndDedent,
  /** Content that's printed on one line if it fits, and otherwise with all of its direct line breaks broken. */
  StartGroup,
  EndGroup,
  /** Content that's only printed if a group breaks, or only if it doesn't. */
  StartConditionalContent,
  EndConditionalContent,
  StartIndentIfGroupBreaks,
  EndIndentIfGroupBreaks,
  /**
   * Alternating items and separators, each a `Tag.StartEntry` .. `Tag.EndEntry`. Each line gets as many as
   * fit.
   */
  StartFill,
  EndFill,
  StartEntry,
  EndEntry,
  /** Content that's printed at the end of the line. */
  StartLineSuffix,
  EndLineSuffix,
  /** Has no effect on the printer. It lets the code that writes the parent tell what the content is. */
  StartLabelled,
  EndLabelled,
}
export type Tag =
  | { readonly kind: TagKind.StartIndent }
  | { readonly kind: TagKind.EndIndent }
  | { readonly kind: TagKind.StartIndentWithLine; readonly value: LineMode }
  | { readonly kind: TagKind.EndIndentWithLine; readonly value: LineMode }
  | { readonly kind: TagKind.StartAlign; readonly value: Align }
  | { readonly kind: TagKind.EndAlign }
  | { readonly kind: TagKind.StartDedent; readonly value: DedentMode }
  | { readonly kind: TagKind.EndDedent; readonly value: DedentMode }
  | { readonly kind: TagKind.StartGroup; readonly value: Group }
  | { readonly kind: TagKind.EndGroup }
  | { readonly kind: TagKind.StartConditionalContent; readonly value: Condition }
  | { readonly kind: TagKind.EndConditionalContent }
  | { readonly kind: TagKind.StartIndentIfGroupBreaks; readonly value: GroupId }
  | { readonly kind: TagKind.EndIndentIfGroupBreaks; readonly value: GroupId }
  | { readonly kind: TagKind.StartFill }
  | { readonly kind: TagKind.EndFill }
  | { readonly kind: TagKind.StartEntry }
  | { readonly kind: TagKind.EndEntry }
  | { readonly kind: TagKind.StartLineSuffix }
  | { readonly kind: TagKind.EndLineSuffix }
  | { readonly kind: TagKind.StartLabelled }
  | { readonly kind: TagKind.EndLabelled };

export function tagIsStart(self: Tag): boolean {
  switch (self.kind) {
    case TagKind.StartIndent:
    case TagKind.StartIndentWithLine:
    case TagKind.StartAlign:
    case TagKind.StartDedent:
    case TagKind.StartGroup:
    case TagKind.StartConditionalContent:
    case TagKind.StartIndentIfGroupBreaks:
    case TagKind.StartFill:
    case TagKind.StartEntry:
    case TagKind.StartLineSuffix:
    case TagKind.StartLabelled:
      return true;
    default:
      return false;
  }
}

export const enum GroupMode {
  Flat,
  /**
   * Like `Flat`, but the writer uses `GroupMode.Expand` instead when the group is broken in the source. So if
   * this group breaks because it doesn't fit, it'll be `Expand` when the output is formatted again.
   */
  StaysExpanded,
  /** The writer forces it to break. */
  Expand,
  /** It breaks because something inside it forces a break. */
  Propagated,
}

export function groupModeIsFlat(self: GroupMode): boolean {
  "use inline";
  if (self === GroupMode.Flat || self === GroupMode.StaysExpanded) return true;
  return false;
}

/** The `u32`s are stored as `u16` halves so the struct is 2-byte aligned, which keeps `FormatElement` at 16 bytes. */
export class Group implements Value {
  constructor(
    /** 0 means no id. */
    readonly id: [u16, u16],
    /** The end tag's index in the pool. Only valid once `flat` is measured. */
    readonly end: [u16, u16],
    /** `width` and `flags` are the fields of a `Flat`. */
    readonly width: u16,
    readonly flags: FlatFlags,
    readonly mode: GroupMode,
  ) {}

  withId(value: [u16, u16]): Group {
    "use inline";
    return new Group(/* id */ value, this.end, this.width, this.flags, this.mode);
  }

  withMode(value: GroupMode): Group {
    "use inline";
    return new Group(this.id, this.end, this.width, this.flags, /* mode */ value);
  }

  withWidth(value: u16): Group {
    "use inline";
    return new Group(this.id, this.end, /* width */ value, this.flags, this.mode);
  }

  withFlags(value: FlatFlags): Group {
    "use inline";
    return new Group(this.id, this.end, this.width, /* flags */ value, this.mode);
  }

  withEnd(value: [u16, u16]): Group {
    "use inline";
    return new Group(this.id, /* end */ value, this.width, this.flags, this.mode);
  }

  equals(group: Group): boolean {
    return (
      this.id[0] === group.id[0] &&
      this.id[1] === group.id[1] &&
      this.end[0] === group.end[0] &&
      this.end[1] === group.end[1] &&
      this.width === group.width &&
      this.flags === group.flags &&
      this.mode === group.mode
    );
  }

  static default(): Group {
    return new Group(/* id */ [0, 0], /* end */ [0, 0], /* width */ 0, /* flags */ 0, GroupMode.Flat);
  }

  static new(): Group {
    return Group.default();
  }

  withWithId(id: GroupId | null): Group {
    "use inline";
    let self: Group = this;
    const id2 = id ?? 0;
    self = self.withId([id2 & 0xffff, id2 >>> 16]);
    return self;
  }

  withWithMode(mode: GroupMode): Group {
    "use inline";
    let self: Group = this;
    self = self.withMode(mode);
    return self;
  }

  propagateExpand(): Group {
    "use inline";
    let self: Group = this;
    if (groupModeIsFlat(self.mode)) {
      self = self.withMode(GroupMode.Propagated);
      return self;
    }
    return self;
  }

  getId(): GroupId | null {
    "use inline";
    const x = (this.id[0] | (this.id[1] << 16)) >>> 0;
    return x !== 0 ? x : null;
  }

  /** Returns the content's flat measurements. */
  flat(): Flat {
    return new Flat(this.width, this.flags);
  }

  /** Returns the end tag's index. Only valid if `Group.flat` is measured. */
  getEnd(): u32 {
    "use inline";
    return (this.end[0] | (this.end[1] << 16)) >>> 0;
  }

  setFlat(flat: Flat, end: u32): Group {
    "use inline";
    let self: Group = this;
    self = self.withWidth(flat.width);
    self = self.withFlags(flat.flags);
    self = self.withEnd([end & 0xffff, end >>> 16]);
    return self;
  }
}

export const enum DedentMode {
  /** By one level. */
  Level,
  /** To the first column. */
  Root,
}

export class Condition implements Value {
  constructor(
    /** The content is printed only if the group is printed in this mode. */
    readonly mode: PrintMode,
    /** The group, which must come before the content in the document. `null` means the enclosing group. */
    readonly groupId: GroupId | null,
  ) {}

  withGroupId(value: GroupId | null): Condition {
    "use inline";
    return new Condition(this.mode, value);
  }

  equals(condition: Condition): boolean {
    return this.mode === condition.mode && this.groupId === condition.groupId;
  }

  static new(mode: PrintMode): Condition {
    return new Condition(mode, null);
  }

  withWithGroupId(id: GroupId | null): Condition {
    "use inline";
    let self: Condition = this;
    self = self.withGroupId(id);
    return self;
  }
}

type Align = u32;

/** Identifies a group, so content elsewhere can depend on whether it breaks. */
export type GroupId = u32;

export function newGroupId(value: u32): GroupId {
  return value;
}

export function groupIdIndex(self: GroupId): usize {
  return self;
}

export class OfElementInterned {
  static hashOne(self: Interned): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: Interned, other: Interned): boolean {
    "use inline";
    return self.eq(other);
  }
}
