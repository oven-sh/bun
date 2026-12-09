"use on demand";
"use among threads";
import "../../../../model/format/ir/element.ts";
import { type Bytes, bytesNear, cut, isSame } from "../../../../../rust/bytes.ts";
import { pinned } from "../../../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar } from "../../../../bun-core/string/immutable.ts";
import { ifGroupBreaks, ifGroupFitsOnLine, written } from "../../../ir/builders.ts";
import {
  Condition,
  DedentMode,
  type Fallback,
  Group,
  type GroupId,
  GroupMode,
  type Interned,
  LineMode,
  PrintMode,
  type Tag,
  TagKind,
  groupIdIndex,
  groupModeIsFlat,
} from "../../../ir/element.ts";
import { type FormatElement, FormatElementKind } from "../../../ir/formatter.ts";
import type { Emitter } from "./call.ts";
import {
  Pending,
  closeGroup,
  followLine,
  followedText,
  forceBreak,
  isExpanded as followIsExpanded,
  noteWidth,
  onlyIfExpanded,
  onlyIfFlat,
  openGroup,
  stopMeasuring,
  takeIndentation,
} from "./follow.ts";
import { emitterNode, slice } from "./index.ts";
import { Span } from "../../../../lint/span.ts";

export const NO_BREAK: u32 = 0xffffffff;

/** The state of a comparison. */
export class Flat implements Value {
  constructor(
    public isOn: boolean,
    public matches: boolean,
    public pending: Pending,
    public hasGroup: boolean,
    /** The source can have line breaks. See `follow.rs`. */
    public isFollowing: boolean,
    /** A line break that only depends on the mode has been written. */
    public hasLine: boolean,
    /** Nothing depends on what's in the nodes that are certain to be printed as they are. */
    public skips: boolean,
    public cursor: u32,
    /** The number of open groups. */
    public depth: u32,
    /** The groups that are at least this deep are flat. */
    public flatFrom: u32,
    /** No line break can be printed before this offset. */
    public firstBreak: u32,
    /** Groups from this index on started during the comparison. */
    public firstGroup: usize,
  ) {}

  copy(): Flat {
    return new Flat(
      this.isOn,
      this.matches,
      this.pending,
      this.hasGroup,
      this.isFollowing,
      this.hasLine,
      this.skips,
      this.cursor,
      this.depth,
      this.flatFrom,
      this.firstBreak,
      this.firstGroup,
    );
  }

  become(this: Pinned<Flat>, other: Flat): void {
    this.isOn = other.isOn;
    this.matches = other.matches;
    this.pending = other.pending;
    this.hasGroup = other.hasGroup;
    this.isFollowing = other.isFollowing;
    this.hasLine = other.hasLine;
    this.skips = other.skips;
    this.cursor = other.cursor;
    this.depth = other.depth;
    this.flatFrom = other.flatFrom;
    this.firstBreak = other.firstBreak;
    this.firstGroup = other.firstGroup;
  }

  moved(): Flat {
    return new Flat(
      this.isOn,
      this.matches,
      this.pending,
      this.hasGroup,
      this.isFollowing,
      this.hasLine,
      this.skips,
      this.cursor,
      this.depth,
      this.flatFrom,
      this.firstBreak,
      this.firstGroup,
    );
  }

  leaveUnbreakable(this: Pinned<Flat>, before: Pinned<Flat>): void {
    "use inline";
    this.depth = before.depth;
    this.flatFrom = before.flatFrom;
    this.firstBreak = before.firstBreak;
    this.hasLine = before.hasLine;
  }

  /** `text`: what has been compared, which is at `start` */
  canStandIn(this: Pinned<Flat>, start: u32, text: Bytes): boolean {
    return this.matches && this.firstBreak !== start && this.firstBreak !== (start + (text.length >>> 0)) >>> 0 && !containsChar(text, 9);
  }
}

export const FLAT_OFF: Pinned<Flat> = new Flat(
  /* isOn */ false,
  /* matches */ true,
  Pending.Nothing,
  /* hasGroup */ false,
  /* isFollowing */ false,
  /* hasLine */ false,
  /* skips */ false,
  /* cursor */ 0,
  /* depth */ 0,
  /* flatFrom */ 0xffffffff,
  /* firstBreak */ NO_BREAK,
  /* firstGroup */ 0,
);

/** True if a group that starts here is flat, and is compared with the source. */
export function isFlat(self: Pinned<Emitter>): boolean {
  "use inline";
  return (self.flat.depth + 1) >>> 0 >= self.flat.flatFrom;
}

function isInFlatGroup(self: Pinned<Emitter>): boolean {
  return self.flat.depth >= self.flat.flatFrom;
}

/** Calls `write` to compare what it writes with `start..end`, which is on one line. Returns the final state. */
export function compare(self: Pinned<Emitter>, start: u32, end: u32, write: (a: Pinned<Emitter>) => void): Flat {
  const firstGroup = groupIdIndex(self.f.groupId(""));
  self.flat.become(
    new Flat(
      /* isOn */ true,
      /* matches */ true,
      Pending.Nothing,
      /* hasGroup */ false,
      /* isFollowing */ false,
      /* hasLine */ false,
      /* skips */ false,
      /* cursor */ start,
      /* depth */ 0,
      /* flatFrom */ 1,
      /* firstBreak */ NO_BREAK,
      firstGroup,
    ),
  );
  write(self);
  const flat = pinned(self.flat.moved());
  self.flat.become(FLAT_OFF);
  flat.matches &&= flat.cursor === end && flat.pending === Pending.Nothing;
  return flat.copy();
}

/**
 * Writes a stand-in for `start..end`, which `flat` found to match. It's as wide on one line, and it can break no
 * later. If it does break, the output differs from the source.
 */
export function writeStandIn(self: Pinned<Emitter>, start: u32, end: u32, flat: Pinned<Flat>): void {
  if (flat.hasGroup) {
    self.hasGroup = true;
    emitterTag(self, { kind: TagKind.StartGroup, value: Group.new() });
  }
  if (flat.firstBreak < end) {
    self.f.writeSourceLine(Span.new(start, flat.firstBreak));
    self.f.writeElement({ kind: FormatElementKind.Line, value: LineMode.Soft });
    self.f.writeSourceLine(Span.new(flat.firstBreak, end));
  } else {
    self.f.writeSourceLine(Span.new(start, end));
  }
  if (flat.hasGroup) emitterTag(self, { kind: TagKind.EndGroup });
}

export function emitterTag(self: Pinned<Emitter>, tag: Tag): void {
  "use inline";
  self.f.writeElement({ kind: FormatElementKind.Tag, value: tag });
}

/** What's being written can't be on one line. */
export function notFlat(self: Pinned<Emitter>): void {
  self.flat.matches = false;
}

function takePending(self: Pinned<Emitter>): void {
  "use inline";
  switch (self.flat.pending) {
    case Pending.Nothing:
      return;
    case Pending.Space: {
      self.flat.pending = Pending.Nothing;
      const at = self.flat.cursor;
      self.flat.matches &&= at < self.src.length && self.src[at] === ch(" ");
      self.flat.cursor = (self.flat.cursor + 1) >>> 0;
      return;
    }
    default:
      takeIndentation(self);
      return;
  }
}

function compareBytes(self: Pinned<Emitter>, text: Bytes): void {
  "use inline";
  takePending(self);
  const start = self.flat.cursor;
  const to = start + text.length;
  self.flat.matches &&= start <= to && to <= self.src.length && isSame(cut(self.src, start, to), text);
  self.flat.cursor = (self.flat.cursor + (text.length >>> 0)) >>> 0;
}

export function emitterToken(self: Pinned<Emitter>, token: string): void {
  "use inline";
  if (self.flat.isOn) {
    compareBytes(self, bytesNear(token));
    return;
  }
  self.f.writeToken(token);
}

/** Makes the printer print the pending indentation. */
export function emptyToken(self: Pinned<Emitter>): void {
  "use inline";
  if (self.flat.isOn) {
    self.flat.matches &&= self.flat.pending !== Pending.Indentation;
    return;
  }
  self.f.writeToken("");
}

export function tokenIf(self: Pinned<Emitter>, condition: boolean, token: string): void {
  "use inline";
  if (condition) emitterToken(self, token);
}

/** `word` and a space */
export function keyword(self: Pinned<Emitter>, word: string): void {
  "use inline";
  emitterToken(self, word);
  space(self);
}

export function keywordIf(self: Pinned<Emitter>, condition: boolean, word: string): void {
  "use inline";
  if (condition) keyword(self, word);
}

/** A token without a line break or tab. */
export function source(self: Pinned<Emitter>, start: u32, end: u32): void {
  if (self.flat.isOn) {
    takePending(self);
    self.flat.matches &&= self.flat.cursor === start;
    self.flat.cursor = end;
    return;
  }
  self.f.writeSourceLine(Span.new(start, end));
}

export function sourceOf(self: Pinned<Emitter>, id: u32): void {
  "use inline";
  const node = emitterNode(self, id);
  source(self, node.start, node.end);
}

/** Like `Emitter.source`, for a token that may have characters that aren't ASCII. */
export function wideSource(self: Pinned<Emitter>, start: u32, end: u32): void {
  "use inline";
  source(self, start, end);
  if (self.flat.isFollowing && !self.isAscii) noteWidth(self, slice(self, start, end));
}

/** Any text. */
export function emitterText(self: Pinned<Emitter>, text: Bytes): void {
  if (!self.flat.isOn) {
    self.f.writeText(text, null);
    return;
  }
  compareBytes(self, text);
  if (self.flat.isFollowing) followedText(self, text);
}

export function space(self: Pinned<Emitter>): void {
  if (!self.flat.isOn) {
    self.f.writeElement({ kind: FormatElementKind.Space });
    return;
  }
  if (self.flat.pending === Pending.Nothing) self.flat.pending = Pending.Space;
}

/** A layout that isn't written during a comparison has a line break here. */
export function mayBreak(self: Pinned<Emitter>): void {
  "use inline";
  self.flat.firstBreak = Math.min(self.flat.firstBreak, self.flat.cursor);
  self.flat.matches &&= self.flat.depth > 0 || self.flat.isFollowing;
  if (self.follow.isWaiting) stopMeasuring(self, false);
}

/** At the start of a group, before what's only printed if it's flat. A measurement takes it to be expanded. */
export function mayBreakUnlessFlat(self: Pinned<Emitter>): void {
  "use inline";
  if (self.flat.isOn && self.follow.isWaiting) stopMeasuring(self, false);
}

/** During a comparison, for content whose soft line breaks are removed. */
export function unbreakable(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): void {
  const before = pinned(self.flat.copy());
  const isWaiting = self.follow.isWaiting;
  self.follow.isWaiting = false;
  self.flat.depth = (self.flat.depth + 1) >>> 0;
  self.flat.flatFrom = Math.min(before.flatFrom, self.flat.depth);
  write(self);
  self.follow.isWaiting = isWaiting;
  self.flat.leaveUnbreakable(before);
}

function flatLine(self: Pinned<Emitter>, mode: LineMode): void {
  if (!isInFlatGroup(self)) {
    followLine(self, mode);
    return;
  }
  mayBreak(self);
  self.flat.hasLine = true;
  switch (mode) {
    case LineMode.Soft:
    case LineMode.SoftEmpty:
      return;
    case LineMode.SoftOrSpace:
    case LineMode.SoftOrSpaceEmpty:
      space(self);
      return;
    default:
      notFlat(self);
      return;
  }
}

export function lineOf(self: Pinned<Emitter>, mode: LineMode): void {
  if (self.flat.isOn) {
    flatLine(self, mode);
    return;
  }
  self.f.writeElement({ kind: FormatElementKind.Line, value: mode });
}

export function line(self: Pinned<Emitter>): void {
  lineOf(self, LineMode.SoftOrSpace);
}

export function softLine(self: Pinned<Emitter>): void {
  lineOf(self, LineMode.Soft);
}

export function hardLine(self: Pinned<Emitter>): void {
  lineOf(self, LineMode.Hard);
}

export function expandParent(self: Pinned<Emitter>): void {
  if (self.flat.isOn) {
    forceBreak(self);
    return;
  }
  self.f.writeElement({ kind: FormatElementKind.ExpandParent });
}

export function boundary(self: Pinned<Emitter>): void {
  if (!self.flat.isOn) self.f.writeElement({ kind: FormatElementKind.LineSuffixBoundary });
}

export function groupId(self: Pinned<Emitter>): GroupId {
  "use inline";
  return self.f.groupId("");
}

export function startGroupOf(self: Pinned<Emitter>, mode: GroupMode, id: GroupId | null): void {
  if (self.flat.isOn) {
    self.flat.depth = (self.flat.depth + 1) >>> 0;
    self.flat.hasGroup = true;
    if (isInFlatGroup(self)) {
      self.flat.matches &&= groupModeIsFlat(mode);
      return;
    }
    openGroup(self, mode, id);
    return;
  }
  self.hasGroup = true;
  emitterTag(self, { kind: TagKind.StartGroup, value: Group.new().withWithId(id).withWithMode(mode) });
}

function startGroup(self: Pinned<Emitter>): void {
  startGroupOf(self, GroupMode.Flat, null);
}

export function endGroup(self: Pinned<Emitter>): void {
  "use inline";
  if (!self.flat.isOn) {
    emitterTag(self, { kind: TagKind.EndGroup });
    return;
  }
  if (self.flat.depth === self.follow.open.length) closeGroup(self);
  self.flat.depth = (self.flat.depth - 1) >>> 0;
}

export function group(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  startGroup(self);
  write(self);
  endGroup(self);
}

export function groupIf(self: Pinned<Emitter>, condition: boolean, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  if (condition) startGroup(self);
  write(self);
  if (condition) endGroup(self);
}

export function groupWith(self: Pinned<Emitter>, shouldExpand: boolean, id: GroupId | null, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  const mode = shouldExpand ? GroupMode.Expand : GroupMode.Flat;
  startGroupOf(self, mode, id);
  write(self);
  endGroup(self);
}

/** `group(indent(line), { id })` */
export function indentedLineGroup(self: Pinned<Emitter>, id: GroupId): void {
  if (self.flat.isOn) {
    groupWith(self, false, id, e => {
      indent(e, line);
    });
    return;
  }
  self.f.writeElement({ kind: FormatElementKind.IndentedLineGroup, value: id });
}

function tagged(self: Pinned<Emitter>, start: Tag, end: Tag, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  if (!self.flat.isOn) emitterTag(self, start);
  write(self);
  if (!self.flat.isOn) emitterTag(self, end);
}

export function indent(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): void {
  const before = self.follow.indent();
  tagged(self, { kind: TagKind.StartIndent }, { kind: TagKind.EndIndent }, write);
  self.follow.indentation = before;
}

export function indentIf(self: Pinned<Emitter>, condition: boolean, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  if (condition) {
    indent(self, write);
    return;
  }
  write(self);
}

export function dedent(self: Pinned<Emitter>, mode: DedentMode, write: (a: Pinned<Emitter>) => void): void {
  const before = self.follow.dedent();
  self.flat.matches &&= !self.flat.isFollowing || mode === DedentMode.Level;
  tagged(self, { kind: TagKind.StartDedent, value: mode }, { kind: TagKind.EndDedent, value: mode }, write);
  self.follow.indentation = before;
}

export function align(self: Pinned<Emitter>, count: u32, write: (a: Pinned<Emitter>) => void): void {
  if (count === 0) {
    write(self);
    return;
  }
  const before = self.follow.align(count);
  tagged(self, { kind: TagKind.StartAlign, value: count }, { kind: TagKind.EndAlign }, write);
  self.follow.indentation = before;
}

export function memberChainLabel(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  tagged(self, { kind: TagKind.StartLabelled }, { kind: TagKind.EndLabelled }, write);
}

export function indentIfGroupBreaks(self: Pinned<Emitter>, id: GroupId, write: (a: Pinned<Emitter>) => void): void {
  if (self.flat.isOn) {
    indentIf(self, self.follow.isExpanded(id), write);
    return;
  }
  const start: Tag = { kind: TagKind.StartIndentIfGroupBreaks, value: id };
  const end: Tag = { kind: TagKind.EndIndentIfGroupBreaks, value: id };
  tagged(self, start, end, write);
}

/** During a comparison, the caller has to call `write` itself, at the end of the line. */
export function lineSuffix(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  if (!self.flat.isOn) tagged(self, { kind: TagKind.StartLineSuffix }, { kind: TagKind.EndLineSuffix }, write);
}

function indentBetween(self: Pinned<Emitter>, before: LineMode, after: LineMode | null, write: (a: Pinned<Emitter>) => void): void {
  const indentation = self.follow.indent();
  if (self.flat.isOn) flatLine(self, before);
  else emitterTag(self, { kind: TagKind.StartIndentWithLine, value: before });
  write(self);
  self.follow.indentation = indentation;
  endIndent(self, after);
}

function endIndent(self: Pinned<Emitter>, after: LineMode | null): void {
  "use inline";
  if (self.flat.isOn && after !== null) {
    flatLine(self, after);
    return;
  }
  if (self.flat.isOn && after === null) return;
  if (!self.flat.isOn && after !== null) {
    emitterTag(self, { kind: TagKind.EndIndentWithLine, value: after });
    return;
  }
  emitterTag(self, { kind: TagKind.EndIndent });
}

export function blockIndent(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  if (self.flat.isOn && (isInFlatGroup(self) || !self.flat.isFollowing)) {
    notFlat(self);
    return;
  }
  indentBetween(self, LineMode.Hard, LineMode.Hard, write);
}

export function softBlockIndent(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): void {
  indentBetween(self, LineMode.Soft, LineMode.Soft, write);
}

export function softBlockIndentWithSpace(self: Pinned<Emitter>, hasSpace: boolean, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  const mode = hasSpace ? LineMode.SoftOrSpace : LineMode.Soft;
  indentBetween(self, mode, mode, write);
}

export function softLineIndentOrSpace(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): void {
  indentBetween(self, LineMode.SoftOrSpace, null, write);
}

export function tokenIfBreaks(self: Pinned<Emitter>, token: string): void {
  if (!self.flat.isOn) {
    ifGroupBreaks(token).fmt(self.f);
    return;
  }
  if (!isInFlatGroup(self) && followIsExpanded(self, token)) {
    onlyIfExpanded(self, e => {
      emitterToken(e, token);
    });
    return;
  }
  if (self.follow.isWaiting) {
    const more = !self.follow.isMeasuringAsExpanded();
    self.flat.matches &&= more;
  }
}

export function tokenIfFits(self: Pinned<Emitter>, token: string): void {
  if (!self.flat.isOn) {
    ifGroupFitsOnLine(token).fmt(self.f);
    return;
  }
  self.flat.firstBreak = Math.min(self.flat.firstBreak, self.flat.cursor);
  if (!isInFlatGroup(self) && followIsExpanded(self, "")) {
    onlyIfFlat(self, token.length >>> 0);
    return;
  }
  if (self.follow.isWaiting) {
    const more = !self.follow.isMeasuringAsExpanded();
    self.flat.matches &&= more;
  }
  emitterToken(self, token);
}

function conditional(self: Pinned<Emitter>, mode: PrintMode, id: GroupId | null, write: (a: Pinned<Emitter>) => void): void {
  if (!self.flat.isOn) {
    const condition = Condition.new(mode).withWithGroupId(id);
    const start: Tag = { kind: TagKind.StartConditionalContent, value: condition };
    tagged(self, start, { kind: TagKind.EndConditionalContent }, write);
    return;
  }
  const conditionExpanded = isConditionExpanded(self, id);
  if (mode === PrintMode.Flat && !conditionExpanded) {
    write(self);
    return;
  }
  if (mode === PrintMode.Expanded && conditionExpanded) onlyIfExpanded(self, write);
}

function isConditionExpanded(self: Pinned<Emitter>, id: GroupId | null): boolean {
  self.flat.firstBreak = Math.min(self.flat.firstBreak, self.flat.cursor);
  let isExpanded: boolean;
  if (id !== null) {
    self.flat.matches &&= self.flat.isFollowing || groupIdIndex(id) > self.flat.firstGroup;
    isExpanded = self.follow.isExpanded(id);
  } else {
    isExpanded = !isInFlatGroup(self) && followIsExpanded(self, "(");
  }
  // To a measurement that started before it, a group is expanded.
  self.flat.matches &&= isExpanded || id !== null || !self.follow.isWaiting;
  return isExpanded;
}

export function ifBreaks(self: Pinned<Emitter>, id: GroupId | null, write: (a: Pinned<Emitter>) => void): void {
  conditional(self, PrintMode.Expanded, id, write);
}

export function ifFits(self: Pinned<Emitter>, id: GroupId | null, write: (a: Pinned<Emitter>) => void): void {
  conditional(self, PrintMode.Flat, id, write);
}

export function startFill(self: Pinned<Emitter>): void {
  "use inline";
  if (!self.flat.isOn) emitterTag(self, { kind: TagKind.StartFill });
}

export function endFill(self: Pinned<Emitter>): void {
  "use inline";
  if (!self.flat.isOn) emitterTag(self, { kind: TagKind.EndFill });
}

export function entry(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  tagged(self, { kind: TagKind.StartEntry }, { kind: TagKind.EndEntry }, write);
}

export function capture(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): Interned {
  const slot = self.f.startCapture();
  write(self);
  return self.f.endCapture(slot);
}

export function intern(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): FormatElement | null {
  const slot = self.f.startCapture();
  write(self);
  return self.f.endIntern(slot);
}

export function groupFrom(self: Pinned<Emitter>, reserved: usize, shouldExpand: boolean): void {
  "use inline";
  self.hasGroup = true;
  self.f.groupFrom(reserved, shouldExpand);
}

export function emitterElement(self: Pinned<Emitter>, element: FormatElement | null): void {
  if (element !== null) self.f.writeElement(element);
}

/** Like a `Memoized`. */
export function captured(self: Pinned<Emitter>, content: Interned): void {
  const interned = self.f.storage.interned(content);
  if (interned.length === 0) return;
  if (interned.length === 1) {
    const one = interned[0];
    self.f.writeElement(one);
    return;
  }
  self.f.writeElement({ kind: FormatElementKind.Interned, value: content });
}

export function willBreak(self: Pinned<Emitter>, content: Interned): boolean {
  "use inline";
  return self.f.interned(content).getWillBreak();
}

export function variant(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): Interned {
  return capture(self, e => {
    entry(e, write);
  });
}

export function bestFitting(self: Pinned<Emitter>, variants: Lasting<Interned[]>, fallback: Fallback): void {
  const element = self.f.bestFittingWith(variants, fallback);
  self.f.writeElement(element);
}

export function withoutSoftLines(self: Pinned<Emitter>, content: Interned): void {
  const content2 = written({ kind: FormatElementKind.Interned, value: content });
  self.f.writeWithoutSoftLines(self.f.capture(content2));
}
