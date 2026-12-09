"use on demand";
"use among threads";
import { stripPrefix, trimAsciiStart } from "../../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../../rust/core.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { bitOf, ch } from "dough";
import {
  FLAT_OFF,
  Flat,
  NO_BREAK,
  emitterNode,
  emitterSpace as space,
  indentStyleIsTab,
  isOnLongLine,
  mayBreak,
  notFlat,
  statement,
} from "../../../../ahead.ts";
import { immutableLastIndexOfChar } from "../../../../bun-core/string/immutable.ts";
import {
  type GroupId,
  type GroupMode,
  LineMode,
  groupModeIsFlat,
  lineModeWillBreak,
  textWidthFromJavascript,
  textWidthIsMultiline,
  textWidthValue,
} from "../../../ir/element.ts";
import type { Emitter } from "./call.ts";
import type { FormatOptions } from "../../../options.ts";

export const enum Pending {
  Nothing,
  Space,
  /** Nothing has been printed on this line. */
  Indentation,
}

/** The printer's `Indention` */
class Indention implements Value {
  constructor(
    readonly tabs: u16,
    readonly spaces: u16,
    readonly aligns: u16,
  ) {}

  static default(): Indention {
    return new Indention(0, 0, 0);
  }
}

class Indentation implements Value {
  constructor(
    readonly current: Indention,
    /** The one below it on the stack, if it's known. */
    readonly outer: Indention | null,
  ) {}

  static default(): Indentation {
    return new Indentation(Indention.default(), null);
  }
}

class Position implements Value {
  constructor(
    readonly column: i32,
    /** See `Emitter.flatOffset`. */
    readonly flatOffset: i32,
  ) {}
}

const enum Kind {
  Group,
  /** A group that isn't measured, because it's in a `Kind.FlatVariant`. */
  GroupInFlatVariant,
  /** A variant of a `BestFitting` that's printed flat, except for its groups with forced breaks. */
  FlatVariant,
  /** Whoever starts it checks that it's expanded. */
  ExpandedVariant,
}

class Open implements Value {
  constructor(
    readonly kind: Kind,
    readonly isExpanded: boolean,
    readonly id: GroupId | null,
    readonly start: Position,
    readonly forcedBreaks: u32,
    readonly lines: u32,
  ) {}

  withIsExpanded(value: boolean): Open {
    "use inline";
    return new Open(this.kind, /* isExpanded */ value, this.id, this.start, this.forcedBreaks, this.lines);
  }
}

/** A measurement that ends at the next possible line break. */
class Measurement implements Value {
  constructor(
    /** The offset, less `Follow.notOnLine`, at which the line is full. */
    readonly limit: i32,
    readonly mustFit: boolean,
  ) {}
}

class Watch implements Value {
  constructor(
    public isOn: boolean,
    /** It's measured in flat mode. */
    public isFlat: boolean,
    /** The function whose signature can't break. */
    public function_: u32,
    public firstLine: i32 | null,
  ) {}

  copy(): Watch {
    return new Watch(this.isOn, this.isFlat, this.function_, this.firstLine);
  }

  become(this: Pinned<Watch>, other: Watch): void {
    this.isOn = other.isOn;
    this.isFlat = other.isFlat;
    this.function_ = other.function_;
    this.firstLine = other.firstLine;
  }

  moved(): Watch {
    return new Watch(this.isOn, this.isFlat, this.function_, this.firstLine);
  }

  static default(): Watch {
    return new Watch(/* isOn */ false, /* isFlat */ false, /* function_ */ 0, /* firstLine */ null);
  }
}

export class Follow implements Value {
  constructor(
    readonly open: Inline<Pinned<Vec<Open>>>,
    readonly measurements: Inline<Pinned<Vec<Measurement>>>,
    readonly expanded: Inline<Pinned<Vec<GroupId>>>,
    readonly watch: Inline<Pinned<Watch>>,
    /** There's a measurement or a watch. */
    public isWaiting: boolean,
    public indentation: Indentation,
    public pendingIndention: Indention,
    public forcedBreaks: u32,
    public lines: u32,
    /** The offset after the last empty line. */
    public afterEmptyLine: u32,
    /** The offset, less the column. */
    public origin: i32,
    /** The number of bytes in line breaks and indentation, and by which characters are narrower than their encoding. */
    public notOnLine: i32,
    /** The width of what's only printed in expanded groups, less that of what's only printed in flat ones. */
    public notFlat: i32,
    public lineWidth: i32,
    public indentWidth: u16,
    public usesTabs: boolean,
  ) {}

  moved(): Follow {
    return new Follow(
      this.open.moved(),
      this.measurements.moved(),
      this.expanded.moved(),
      this.watch.copy(),
      this.isWaiting,
      this.indentation,
      this.pendingIndention,
      this.forcedBreaks,
      this.lines,
      this.afterEmptyLine,
      this.origin,
      this.notOnLine,
      this.notFlat,
      this.lineWidth,
      this.indentWidth,
      this.usesTabs,
    );
  }

  become(this: Pinned<Follow>, other: Follow): void {
    this.open.become(other.open);
    this.measurements.become(other.measurements);
    this.expanded.become(other.expanded);
    this.watch.become(other.watch);
    this.isWaiting = other.isWaiting;
    this.indentation = other.indentation;
    this.pendingIndention = other.pendingIndention;
    this.forcedBreaks = other.forcedBreaks;
    this.lines = other.lines;
    this.afterEmptyLine = other.afterEmptyLine;
    this.origin = other.origin;
    this.notOnLine = other.notOnLine;
    this.notFlat = other.notFlat;
    this.lineWidth = other.lineWidth;
    this.indentWidth = other.indentWidth;
    this.usesTabs = other.usesTabs;
  }

  static default(): Follow {
    "use inline";
    return new Follow(
      new Vec<Open>(),
      new Vec<Measurement>(),
      /* expanded */ new Vec<u32>(),
      Watch.default(),
      /* isWaiting */ false,
      Indentation.default(),
      /* pendingIndention */ Indention.default(),
      /* forcedBreaks */ 0,
      /* lines */ 0,
      /* afterEmptyLine */ 0,
      /* origin */ 0,
      /* notOnLine */ 0,
      /* notFlat */ 0,
      /* lineWidth */ 0,
      /* indentWidth */ 0,
      /* usesTabs */ false,
    );
  }

  setOptions(this: Pinned<Follow>, options: Pinned<FormatOptions>): void {
    "use inline";
    this.lineWidth = options.lineWidth | 0;
    this.indentWidth = options.indentWidth & 0xffff;
    this.usesTabs = indentStyleIsTab(options.indentStyle);
  }

  push(this: Pinned<Follow>, next: Indention): Indentation {
    "use inline";
    const before = this.indentation;
    this.indentation = new Indentation(next, before.current);
    return before;
  }

  /** Returns what to restore. */
  indent(this: Pinned<Follow>): Indentation {
    "use inline";
    const current = this.indentation.current;
    return this.push(
      this.usesTabs
        ? new Indention((((current.tabs + current.aligns) & 0xffff) + 1) & 0xffff, 0, 0)
        : new Indention(current.tabs, (current.spaces + this.indentWidth) & 0xffff, current.aligns),
    );
  }

  align(this: Pinned<Follow>, count: u32): Indentation {
    const current = this.indentation.current;
    return this.push(new Indention(current.tabs, (current.spaces + (count & 0xffff)) & 0xffff, (current.aligns + 1) & 0xffff));
  }

  dedent(this: Pinned<Follow>): Indentation {
    "use inline";
    const before = this.indentation;
    const tooDeep = new Indention(0x7fff, 0, 0);
    this.indentation = new Indentation(before.outer ?? tooDeep, null);
    return before;
  }

  widthOf(this: Pinned<Follow>, indention: Indention): i32 {
    "use inline";
    return ((Math.imul(indention.tabs, this.indentWidth) | 0) + indention.spaces) | 0;
  }

  isExpanded(this: Pinned<Follow>, id: GroupId): boolean {
    return this.expanded.all().includes(id);
  }

  /** True if a measurement ends at the next possible line break, so that it sees what's printed in expanded groups. */
  isMeasuringAsExpanded(this: Pinned<Follow>): boolean {
    const kind = this.open.length > 0 ? this.open.room[this.open.length - 1].kind : null;
    const mayBeFlat = kind !== null && (kind === Kind.FlatVariant || kind === Kind.GroupInFlatVariant);
    return this.measurements.all().some(x => !x.mustFit || !mayBeFlat) || (this.watch.isOn && !this.watch.isFlat);
  }

  isInFlatVariant(this: Pinned<Follow>): boolean {
    "use inline";
    return this.open.length > 0 && this.open.room[this.open.length - 1].kind === Kind.FlatVariant;
  }
}

/** Returns whether the statement has a group, if it's certain to be printed as it is, apart from its holes. */
export function followStatement(self: Pinned<Emitter>, id: u32, indentation: Bytes): boolean | null {
  if (indentation.length > 0xffff) return null;
  const node = emitterNode(self, id);
  const len = indentation.length;
  const follow = self.follow;
  follow.open.length = 0;
  follow.measurements.length = 0;
  follow.expanded.length = 0;
  follow.watch.become(Watch.default());
  follow.isWaiting = false;
  let tabs: u16;
  let spaces: u16;
  if (follow.usesTabs) {
    tabs = len;
    spaces = 0;
  } else {
    tabs = 0;
    spaces = len;
  }
  const current = new Indention(tabs, spaces, 0);
  follow.indentation = new Indentation(current, null);
  follow.origin = ((node.start | 0) - follow.widthOf(current)) | 0;
  follow.notOnLine = 0;
  follow.notFlat = 0;
  self.hasGivenUp = false;
  self.flat.become(
    new Flat(
      /* isOn */ true,
      /* matches */ true,
      Pending.Nothing,
      /* hasGroup */ false,
      /* isFollowing */ true,
      /* hasLine */ false,
      /* skips */ true,
      /* cursor */ node.start,
      /* depth */ 0,
      /* flatFrom */ 0xffffffff,
      /* firstBreak */ NO_BREAK,
      /* firstGroup */ 0,
    ),
  );
  statement(self, id);
  stopMeasuring(self, true);
  const flat = pinned(self.flat.moved());
  self.flat.become(FLAT_OFF);
  self.follow.expanded.length = 0;
  self.follow.open.length = 0;
  self.follow.isWaiting = false;
  return flat.matches && flat.cursor === node.end && flat.pending === Pending.Nothing ? flat.hasGroup : null;
}

function offsetOnLine(self: Pinned<Emitter>): i32 {
  "use inline";
  return ((self.flat.cursor | 0) - self.follow.notOnLine) | 0;
}

/** Advances by the width of what's written, if it were on one line. */
function emitterFlatOffset(self: Pinned<Emitter>): i32 {
  "use inline";
  return (offsetOnLine(self) - self.follow.notFlat) | 0;
}

export function position(self: Pinned<Emitter>): Position {
  "use inline";
  const pending = self.flat.pending;
  return new Position(
    pending === Pending.Indentation ? self.follow.widthOf(self.follow.pendingIndention) : ((self.flat.cursor | 0) - self.follow.origin) | 0,
    emitterFlatOffset(self),
  );
}

export function takeIndentation(self: Pinned<Emitter>): void {
  "use noinline";
  const indention = self.follow.pendingIndention;
  const { tabs, spaces } = indention;
  const start = self.flat.cursor;
  self.flat.pending = Pending.Nothing;
  const to = start + tabs + spaces;
  if (!(start <= to && to <= self.src.length)) {
    notFlat(self);
    return;
  }
  const text = cut(self.src, start, to);
  const first = cut(text, 0, tabs);
  const second = cut(text, tabs);
  self.flat.matches &&= first.every(x => x === 9) && second.every(x => x === ch(" "));
  self.flat.cursor = (self.flat.cursor + (text.length >>> 0)) >>> 0;
  self.follow.notOnLine = (self.follow.notOnLine + (text.length | 0)) | 0;
  self.follow.origin = ((self.flat.cursor | 0) - self.follow.widthOf(indention)) | 0;
}

/** `text` has no line break, and ends at the cursor. */
export function noteWidth(self: Pinned<Emitter>, text: Bytes): void {
  "use cold";
  const excess = ((text.length | 0) - (self.f.stringWidth(text) | 0)) | 0;
  self.follow.notOnLine = (self.follow.notOnLine + excess) | 0;
  self.follow.origin = (self.follow.origin + excess) | 0;
}

/** `text` ends at the cursor. */
export function followedText(self: Pinned<Emitter>, text: Bytes): void {
  const options = self.f.options();
  const end = self.flat.cursor;
  const { flavor, indentWidth: tab } = options;
  const width = textWidthFromJavascript(text, flavor, tab);
  if (!textWidthIsMultiline(width)) {
    const excess = ((text.length | 0) - (textWidthValue(width) | 0)) | 0;
    self.follow.notOnLine = (self.follow.notOnLine + excess) | 0;
    self.follow.origin = (self.follow.origin + excess) | 0;
    return;
  }
  const excess = ((text.length | 0) - (textWidthValue(width) | 0)) | 0;
  self.follow.notOnLine = (self.follow.notOnLine + excess) | 0;
  stopMeasuring(self, true);
  forceBreak(self);
  const lastIndex = immutableLastIndexOfChar(text, 10);
  let last: Bytes | null;
  if (lastIndex !== null) {
    const from = lastIndex + 1;
    last = from <= text.length ? cut(text, from) : null;
  } else {
    last = null;
  }
  self.follow.origin = ((end | 0) - (textWidthValue(textWidthFromJavascript(last ?? NOTHING, flavor, tab)) | 0)) | 0;
  self.follow.lines = (self.follow.lines + 1) >>> 0;
}

export function forceBreak(self: Pinned<Emitter>): void {
  "use inline";
  self.follow.forcedBreaks = (self.follow.forcedBreaks + 1) >>> 0;
  self.flat.matches &&= self.flat.isFollowing && self.flat.depth < self.flat.flatFrom;
}

function pushOpen(self: Pinned<Emitter>, kind: Kind, isExpanded: boolean, id: GroupId | null): void {
  const open = new Open(kind, isExpanded, id, /* start */ position(self), self.follow.forcedBreaks, self.follow.lines);
  self.follow.open.push(open);
}

export function openGroup(self: Pinned<Emitter>, mode: GroupMode, id: GroupId | null): void {
  const kind = self.follow.isInFlatVariant() ? Kind.GroupInFlatVariant : Kind.Group;
  pushOpen(self, kind, !groupModeIsFlat(mode), id);
  self.follow.forcedBreaks = (self.follow.forcedBreaks + bitOf(!groupModeIsFlat(mode))) >>> 0;
}

/** Ends with `Emitter.endGroup`. */
export function startFlatVariant(self: Pinned<Emitter>): void {
  "use inline";
  self.flat.depth = (self.flat.depth + 1) >>> 0;
  self.flat.hasGroup = true;
  pushOpen(self, Kind.FlatVariant, false, null);
}

/** Ends with `Emitter.endGroup`. */
export function startExpandedVariant(self: Pinned<Emitter>): void {
  "use inline";
  self.flat.depth = (self.flat.depth + 1) >>> 0;
  self.flat.hasGroup = true;
  pushOpen(self, Kind.ExpandedVariant, true, null);
}

export function closeGroup(self: Pinned<Emitter>): void {
  if (self.follow.open.length === 0) return;
  const open = self.follow.open.pop();
  if (self.flat.flatFrom === self.flat.depth) {
    self.flat.flatFrom = 0xffffffff;
    if (open.kind === Kind.Group) mustFit(self);
    return;
  }
  const isForced = open.forcedBreaks !== self.follow.forcedBreaks;
  const hasLineBreak = open.lines !== self.follow.lines;
  const kind = open.kind;
  switch (kind) {
    case Kind.Group:
      if (isForced) break;
      if (open.isExpanded) {
        mustNotFit(self, open.start, null);
        break;
      }
      if (open.id !== null && !hasLineBreak) {
        mustFit(self);
        break;
      }
      break;
    case Kind.GroupInFlatVariant:
      self.flat.matches &&= isForced || !hasLineBreak;
      break;
  }
  const id = open.id;
  if (id !== null && (isForced || hasLineBreak)) self.follow.expanded.push(id);
}

/** The innermost group is flat. */
export function makeGroupFlat(self: Pinned<Emitter>): void {
  if (self.flat.depth >= self.flat.flatFrom) return;
  const follow = self.follow;
  let holds: boolean;
  if (follow.open.length > 0) {
    const it = follow.open.room[follow.open.length - 1];
    const kind = it.kind;
    holds =
      (kind === Kind.Group || kind === Kind.GroupInFlatVariant) &&
      !it.isExpanded &&
      it.forcedBreaks === follow.forcedBreaks &&
      it.lines === follow.lines;
  } else {
    holds = false;
  }
  self.flat.matches &&= holds;
  self.flat.flatFrom = self.flat.depth;
}

/**
 * The mode of the innermost group, which isn't known to be flat. If it's expanded, the source continues with a
 * line break, or with `token` and then a line break.
 */
export function isExpanded(self: Pinned<Emitter>, token: string): boolean {
  if (!self.flat.isFollowing) {
    notFlat(self);
    return false;
  }
  const follow = self.follow;
  const last = follow.open.length - 1;
  if (follow.open.length === 0) return true;
  if (follow.open.room[last].kind === Kind.FlatVariant) return false;
  if (!follow.open.room[last].isExpanded) {
    const rest = self.flat.cursor <= self.src.length ? cut(self.src, self.flat.cursor) : NOTHING;
    const holds =
      !(follow.open.room[last].forcedBreaks === follow.forcedBreaks && follow.open.room[last].lines === follow.lines) ||
      (rest.length > 0 && rest[0] === 10) ||
      (token !== "" &&
        holdsFor(trimAsciiStart(rest), rest2 =>
          isSomeAnd(stripPrefix(rest2, token), stripPrefix2 => token === "| " || (stripPrefix2.length > 0 && stripPrefix2[0] === 10)),
        ));
    follow.open.room[last] = follow.open.room[last].withIsExpanded(holds);
    if (!follow.open.room[last].isExpanded) self.flat.flatFrom = self.flat.depth;
  }
  return follow.open.room[last].isExpanded;
}

export function onlyIfExpanded(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): void {
  const before = (emitterFlatOffset(self) + bitOf(self.flat.pending === Pending.Space)) | 0;
  write(self);
  self.follow.notFlat = (self.follow.notFlat + Math.max((emitterFlatOffset(self) - before) | 0, 0)) | 0;
}

export function onlyIfFlat(self: Pinned<Emitter>, width: u32): void {
  "use inline";
  self.follow.notFlat = (self.follow.notFlat - (width | 0)) | 0;
}

export function followLine(self: Pinned<Emitter>, mode: LineMode): void {
  const isSpace = mode === LineMode.SoftOrSpace || mode === LineMode.SoftOrSpaceEmpty;
  if (lineModeWillBreak(mode)) {
    forceBreak(self);
    const more = !self.follow.isInFlatVariant();
    self.flat.matches &&= more;
  } else if (!isExpanded(self, "")) {
    mayBreak(self);
    if (isSpace) space(self);
    return;
  }
  if (self.follow.isWaiting) stopMeasuring(self, true);
  let cursor: u32 = self.flat.cursor;
  const follow = self.follow;
  if (self.flat.pending !== Pending.Indentation) {
    self.flat.matches &&= cursor < self.src.length && self.src[cursor] === 10;
    cursor = (cursor + 1) >>> 0;
    follow.notOnLine = (follow.notOnLine + bitOf(!isSpace && (self.flat.pending as Pending) !== Pending.Space)) | 0;
    follow.lines = (follow.lines + 1) >>> 0;
  }
  const isEmpty = mode === LineMode.Empty || mode === LineMode.SoftOrSpaceEmpty || mode === LineMode.SoftEmpty;
  if (isEmpty && follow.afterEmptyLine !== cursor) {
    self.flat.matches &&= cursor < self.src.length && self.src[cursor] === 10;
    cursor = (cursor + 1) >>> 0;
    follow.notOnLine = (follow.notOnLine + 1) | 0;
    follow.afterEmptyLine = cursor;
  }
  follow.pendingIndention = follow.indentation.current;
  self.flat.cursor = cursor;
  self.flat.pending = Pending.Indentation;
}

/** What's on this line has to fit, up to the next possible line break. */
export function mustFit(self: Pinned<Emitter>): void {
  if (isOnLongLine(self, Math.max(self.flat.cursor - 1, 0)) || isOnLongLine(self, self.flat.cursor)) {
    const space = (self.follow.lineWidth - position(self).column) | 0;
    measure(self, space, true);
  }
}

/**
 * What was written since `start` doesn't fit on that line: up to `firstLine`, or else all of it and what follows
 * up to the next possible line break.
 */
export function mustNotFit(self: Pinned<Emitter>, start: Position, firstLine: i32 | null): void {
  const end = firstLine ?? emitterFlatOffset(self);
  const space = (((self.follow.lineWidth - start.column) | 0) - ((end - start.flatOffset) | 0)) | 0;
  if (space >= 0) {
    self.flat.matches &&= firstLine === null;
    measure(self, space, false);
  }
}

function measure(self: Pinned<Emitter>, space: i32, mustFit: boolean): void {
  "use inline";
  const limit = (offsetOnLine(self) + space) | 0;
  self.follow.measurements.push(new Measurement(limit, mustFit));
  self.follow.isWaiting = true;
}

/** At a possible line break. Unless `isCertain`, it may be in flat content, where a measurement goes on. */
export function stopMeasuring(self: Pinned<Emitter>, isCertain2: boolean): void {
  "use cold";
  const offset = offsetOnLine(self);
  const flatOffset = emitterFlatOffset(self);
  const space = bitOf(self.flat.pending === Pending.Space);
  const follow = self.follow;
  const kind = follow.open.length > 0 ? follow.open.room[follow.open.length - 1].kind : null;
  const mayBeFlat = !isCertain2 && kind !== null && (kind === Kind.FlatVariant || kind === Kind.GroupInFlatVariant);
  let matches: boolean = true;
  follow.measurements.retain(it => {
    const goesOn = it.mustFit && mayBeFlat;
    matches &&= goesOn || it.mustFit === ((offset + space) | 0) <= it.limit;
    return goesOn;
  });
  self.flat.matches &&= matches;
  const watch = follow.watch;
  if (watch.isOn && !(watch.isFlat && mayBeFlat && kind === Kind.FlatVariant)) {
    watch.isOn = false;
    watch.firstLine = flatOffset as i32 | null;
  }
  follow.isWaiting = watch.isOn || follow.measurements.length !== 0;
}

/** Only the most expanded variant has a line break here. */
export function mayBreakInExpandedVariant(self: Pinned<Emitter>): void {
  const watch = pinned(self.follow.watch.copy());
  mayBreak(self);
  if (watch.isOn && watch.isFlat) {
    self.follow.watch.become(watch);
    self.follow.isWaiting = true;
  }
}

/** Calls `write`. Returns a lower bound for the flat offset of the first line break that a measurement stops at. */
export function findFirstLine(self: Pinned<Emitter>, function_: u32, isFlat: boolean, write: (a: Pinned<Emitter>) => void): i32 | null {
  const watch = pinned(new Watch(/* isOn */ true, isFlat, function_, /* firstLine */ null));
  const outer = pinned(self.follow.watch.moved());
  self.follow.watch.become(watch);
  self.follow.isWaiting = true;
  write(self);
  const old = pinned(self.follow.watch.moved());
  self.follow.watch.become(outer);
  return old.firstLine;
}

/** Calls `write`, which writes the signature of `function`. */
export function watchedSignature(self: Pinned<Emitter>, function_: u32, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  const watch = pinned(self.follow.watch.copy());
  write(self);
  if (watch.isOn && watch.function_ === function_) {
    self.follow.watch.become(watch);
    self.follow.isWaiting = true;
  }
}

/** True if `write` writes a line break. It has no other effect. */
export function hasLine(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): boolean {
  const flat = pinned(self.flat.copy());
  const follow = self.follow;
  const { isWaiting: before, origin: before2, notOnLine: before3 } = follow;
  follow.isWaiting = false;
  self.flat.hasLine = false;
  self.flat.skips = false;
  self.flat.depth = (self.flat.depth + 1) >>> 0;
  self.flat.flatFrom = self.flat.depth;
  write(self);
  const after = pinned(self.flat.moved());
  self.flat.become(flat);
  self.flat.matches = after.matches;
  self.follow.isWaiting = before;
  self.follow.origin = before2;
  self.follow.notOnLine = before3;
  return after.hasLine;
}
