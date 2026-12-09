"use on demand";
"use among threads";
import { Ref, unreachable } from "../../../rust/core.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, subarray } from "dough";
import {
  FLAT_FLAGS_ENDS_WITH_SPACE,
  FLAT_FLAGS_ENDS_WITH_SPACE_ELEMENT,
  FLAT_FLAGS_EXPANDS,
  FLAT_FLAGS_HAS_GROUP_IDS,
  FLAT_FLAGS_HAS_LINE_SUFFIX_BOUNDARY,
  FLAT_FLAGS_MEASURED,
  FLAT_FLAGS_STARTS_WITH_LINE,
  FLAT_FLAGS_STARTS_WITH_SPACE,
  Flat,
  type FlatFlags,
  type Group,
  GroupMode,
  type Interned,
  LineMode,
  PrintMode,
  TagKind,
  type Text,
  flatFlagsHas,
  flatFlagsWith,
  groupModeIsFlat,
  textWidthIsMultiline,
  textWidthIsOneString,
  textWidthValue,
} from "./element.ts";
import { type FormatElement, FormatElementKind, type Storage } from "./formatter.ts";

const enum FrameKind {
  Group,
  /** A reserved slot that may become a group's start tag. See `Formatter.reserveTag`. */
  Reserved,
  /** The content that a `FormatElement.Skip` skips. */
  Skipped,
  /** Content that's only printed if the enclosing group is flat. */
  IfFlat,
  /** Content that isn't printed when the enclosing content is flat. */
  IfExpanded,
  /** Content where only the printer knows whether, or where, it's printed. */
  Unknown,
}

/** A construct that's open at the current element. */
class Frame implements Value {
  constructor(
    readonly kind: FrameKind,
    /** `FlatFlags.STARTS_WITH_LINE`, `FlatFlags.STARTS_WITH_SPACE` */
    readonly startFlags: FlatFlags,
    /** The index of its first element: the start tag or the `FormatElement.Skip`. */
    readonly start: u32,
    /** `State.width` at the start of the first text in it. `NO_TEXT` until there is one. */
    readonly firstText: u32,
  ) {}

  withFirstText(value: u32): Frame {
    "use inline";
    return new Frame(this.kind, this.startFlags, this.start, /* firstText */ value);
  }

  withStartFlags(value: FlatFlags): Frame {
    "use inline";
    return new Frame(this.kind, /* startFlags */ value, this.start, this.firstText);
  }

  withKind(value: FrameKind): Frame {
    "use inline";
    return new Frame(/* kind */ value, this.startFlags, this.start, this.firstText);
  }
}

const NO_TEXT: u32 = 0xffffffff;

/**
 * Running totals for everything seen so far, as if printed on one line. Each `last_*` field is the index where
 * something was last seen, so a frame contains it if that index is after the frame's start. Index 0 is never part of a
 * document.
 */
class State implements Value {
  constructor(
    /** Total columns of all texts and the spaces between them. Wraps around on overflow. */
    readonly width: u32,
    /** A space will be printed before the next text. */
    readonly isSpacePending: boolean,
    /** A `FormatElement.Space` has been seen since the last text. */
    readonly isSpaceElementPending: boolean,
    readonly isInLineSuffix: boolean,
    /** Frames from this index on have no text yet. */
    readonly firstFrameWithoutText: u32,
    /** Something that forces the enclosing groups to break. */
    readonly lastBreak: u32,
    /** Something that makes `Storage.willBreak` true. */
    readonly lastWillBreak: u32,
    /** Something that keeps the enclosing groups from being `FlatFlags.MEASURED`. */
    readonly lastUnknown: u32,
    readonly lastBoundary: u32,
    readonly lastLine: u32,
    readonly lastSpace: u32,
    readonly lastGroupId: u32,
  ) {}

  withIsInLineSuffix(value: boolean): State {
    "use inline";
    return new State(
      this.width,
      this.isSpacePending,
      this.isSpaceElementPending,
      /* isInLineSuffix */ value,
      this.firstFrameWithoutText,
      this.lastBreak,
      this.lastWillBreak,
      this.lastUnknown,
      this.lastBoundary,
      this.lastLine,
      this.lastSpace,
      this.lastGroupId,
    );
  }

  withLastSpace(value: u32): State {
    "use inline";
    return new State(
      this.width,
      this.isSpacePending,
      this.isSpaceElementPending,
      this.isInLineSuffix,
      this.firstFrameWithoutText,
      this.lastBreak,
      this.lastWillBreak,
      this.lastUnknown,
      this.lastBoundary,
      this.lastLine,
      /* lastSpace */ value,
      this.lastGroupId,
    );
  }

  withIsSpacePending(value: boolean): State {
    "use inline";
    return new State(
      this.width,
      /* isSpacePending */ value,
      this.isSpaceElementPending,
      this.isInLineSuffix,
      this.firstFrameWithoutText,
      this.lastBreak,
      this.lastWillBreak,
      this.lastUnknown,
      this.lastBoundary,
      this.lastLine,
      this.lastSpace,
      this.lastGroupId,
    );
  }

  withIsSpaceElementPending(value: boolean): State {
    "use inline";
    return new State(
      this.width,
      this.isSpacePending,
      /* isSpaceElementPending */ value,
      this.isInLineSuffix,
      this.firstFrameWithoutText,
      this.lastBreak,
      this.lastWillBreak,
      this.lastUnknown,
      this.lastBoundary,
      this.lastLine,
      this.lastSpace,
      this.lastGroupId,
    );
  }

  withLastGroupId(value: u32): State {
    "use inline";
    return new State(
      this.width,
      this.isSpacePending,
      this.isSpaceElementPending,
      this.isInLineSuffix,
      this.firstFrameWithoutText,
      this.lastBreak,
      this.lastWillBreak,
      this.lastUnknown,
      this.lastBoundary,
      this.lastLine,
      this.lastSpace,
      /* lastGroupId */ value,
    );
  }

  withLastBoundary(value: u32): State {
    "use inline";
    return new State(
      this.width,
      this.isSpacePending,
      this.isSpaceElementPending,
      this.isInLineSuffix,
      this.firstFrameWithoutText,
      this.lastBreak,
      this.lastWillBreak,
      this.lastUnknown,
      /* lastBoundary */ value,
      this.lastLine,
      this.lastSpace,
      this.lastGroupId,
    );
  }

  withLastUnknown(value: u32): State {
    "use inline";
    return new State(
      this.width,
      this.isSpacePending,
      this.isSpaceElementPending,
      this.isInLineSuffix,
      this.firstFrameWithoutText,
      this.lastBreak,
      this.lastWillBreak,
      /* lastUnknown */ value,
      this.lastBoundary,
      this.lastLine,
      this.lastSpace,
      this.lastGroupId,
    );
  }

  withLastWillBreak(value: u32): State {
    "use inline";
    return new State(
      this.width,
      this.isSpacePending,
      this.isSpaceElementPending,
      this.isInLineSuffix,
      this.firstFrameWithoutText,
      this.lastBreak,
      /* lastWillBreak */ value,
      this.lastUnknown,
      this.lastBoundary,
      this.lastLine,
      this.lastSpace,
      this.lastGroupId,
    );
  }

  withFirstFrameWithoutText(value: u32): State {
    "use inline";
    return new State(
      this.width,
      this.isSpacePending,
      this.isSpaceElementPending,
      this.isInLineSuffix,
      /* firstFrameWithoutText */ value,
      this.lastBreak,
      this.lastWillBreak,
      this.lastUnknown,
      this.lastBoundary,
      this.lastLine,
      this.lastSpace,
      this.lastGroupId,
    );
  }

  withWidth(value: u32): State {
    "use inline";
    return new State(
      /* width */ value,
      this.isSpacePending,
      this.isSpaceElementPending,
      this.isInLineSuffix,
      this.firstFrameWithoutText,
      this.lastBreak,
      this.lastWillBreak,
      this.lastUnknown,
      this.lastBoundary,
      this.lastLine,
      this.lastSpace,
      this.lastGroupId,
    );
  }

  withLastLine(value: u32): State {
    "use inline";
    return new State(
      this.width,
      this.isSpacePending,
      this.isSpaceElementPending,
      this.isInLineSuffix,
      this.firstFrameWithoutText,
      this.lastBreak,
      this.lastWillBreak,
      this.lastUnknown,
      this.lastBoundary,
      /* lastLine */ value,
      this.lastSpace,
      this.lastGroupId,
    );
  }

  withLastBreak(value: u32): State {
    "use inline";
    return new State(
      this.width,
      this.isSpacePending,
      this.isSpaceElementPending,
      this.isInLineSuffix,
      this.firstFrameWithoutText,
      /* lastBreak */ value,
      this.lastWillBreak,
      this.lastUnknown,
      this.lastBoundary,
      this.lastLine,
      this.lastSpace,
      this.lastGroupId,
    );
  }

  static default(): State {
    return new State(
      /* width */ 0,
      /* isSpacePending */ false,
      /* isSpaceElementPending */ false,
      /* isInLineSuffix */ false,
      /* firstFrameWithoutText */ 0,
      /* lastBreak */ 0,
      /* lastWillBreak */ 0,
      /* lastUnknown */ 0,
      /* lastBoundary */ 0,
      /* lastLine */ 0,
      /* lastSpace */ 0,
      /* lastGroupId */ 0,
    );
  }
}

export class Tracker implements Value {
  constructor(
    public state: State,
    readonly frames: Inline<Pinned<Vec<Frame>>>,
    /** The state saved before each frame whose content is measured separately from the enclosing content. */
    readonly saved: Inline<Pinned<Vec<State>>>,
  ) {}

  moved(): Tracker {
    return new Tracker(this.state, this.frames.moved(), this.saved.moved());
  }

  become(this: Pinned<Tracker>, other: Tracker): void {
    this.state = other.state;
    this.frames.become(other.frames);
    this.saved.become(other.saved);
  }

  static default(): Tracker {
    "use inline";
    return new Tracker(State.default(), new Vec<Frame>(), new Vec<State>());
  }

  clear(this: Pinned<Tracker>): void {
    "use inline";
    this.state = State.default();
    this.frames.length = 0;
    this.saved.length = 0;
  }

  /** Records `element`, which was written at `index`. It must not be a `FormatElement.Skip`. */
  note(this: Pinned<Tracker>, element: FormatElement, index: u32, storage: Pinned<Storage>): void {
    "use inline";
    let text: Text;
    switch (element.kind) {
      case FormatElementKind.Token: {
        const token = element.value;
        this.text(token.len >>> 0, index);
        return;
      }
      case FormatElementKind.SourceText:
        text = element.value;
        break;
      case FormatElementKind.OwnedText:
        text = element.value;
        break;
      case FormatElementKind.Space:
        this.state = this.state.withLastSpace(index);
        this.state = this.state.withIsSpacePending(true);
        this.state = this.state.withIsSpaceElementPending(true);
        // These print nothing when the enclosing content is flat.
        return;
      case FormatElementKind.TokenIfBreaks:
      case FormatElementKind.Nop:
      case FormatElementKind.Cursor:
        return;
      case FormatElementKind.Line: {
        const mode = element.value;
        this.line(mode, index);
        return;
      }
      case FormatElementKind.IndentedLineGroup:
        this.line(LineMode.SoftOrSpace, index);
        this.state = this.state.withLastGroupId(index);
        return;
      case FormatElementKind.ExpandParent:
        this.forcedBreak(index);
        return;
      case FormatElementKind.LineSuffixBoundary:
        this.state = this.state.withLastBoundary(index);
        return;
      case FormatElementKind.Skip:
        this.state = this.state.withLastUnknown(index);
        return;
      case FormatElementKind.Interned: {
        const interned = element.value;
        this.interned(interned, index, storage);
        return;
      }
      case FormatElementKind.BestFitting: {
        const bestFitting = element.value;
        this.bestFitting(bestFitting.first, index, storage);
        return;
      }
      case FormatElementKind.Tag: {
        const tag = element.value;
        switch (tag.kind) {
          case TagKind.StartGroup: {
            const group = tag.value;
            if (group.mode === GroupMode.Expand && !this.state.isInLineSuffix) this.state = this.state.withLastWillBreak(index);
            this.open(FrameKind.Group, index);
            return;
          }
          case TagKind.EndGroup:
            this.endGroup(index, storage);
            return;
          case TagKind.StartConditionalContent: {
            const condition = tag.value;
            const { groupId: x, mode: x2 } = condition;
            if (x !== null) {
              this.openIsolated(FrameKind.Unknown, index);
              return;
            }
            if (x === null && x2 === PrintMode.Expanded) {
              this.openIsolated(FrameKind.IfExpanded, index);
              return;
            }
            this.open(FrameKind.IfFlat, index);
            return;
          }
          case TagKind.StartLineSuffix:
            this.openIsolated(FrameKind.Unknown, index);
            this.state = this.state.withIsInLineSuffix(true);
            return;
          case TagKind.EndConditionalContent:
          case TagKind.EndLineSuffix:
            this.endContent(index);
            return;
          case TagKind.StartIndentWithLine: {
            const mode = tag.value;
            this.line(mode, index);
            // These only affect indentation, or nothing at all.
            return;
          }
          case TagKind.EndIndentWithLine: {
            const mode = tag.value;
            this.line(mode, index);
            return;
          }
          case TagKind.StartIndent:
          case TagKind.EndIndent:
          case TagKind.StartAlign:
          case TagKind.EndAlign:
          case TagKind.StartDedent:
          case TagKind.EndDedent:
          case TagKind.StartIndentIfGroupBreaks:
          case TagKind.EndIndentIfGroupBreaks:
          case TagKind.StartFill:
          case TagKind.EndFill:
          case TagKind.StartEntry:
          case TagKind.EndEntry:
          case TagKind.StartLabelled:
          case TagKind.EndLabelled:
            return;
        }
        unreachable();
      }
    }
    if (textWidthIsMultiline(text.width) && !textWidthIsOneString(text.width)) this.forcedBreak(index);
    this.text(textWidthValue(text.width), index);
  }

  /**
   * True if `Storage.willBreak` is true for the elements written from `start` on. `start` must be inside the
   * capture that's currently being written.
   */
  willBreakFrom(this: Pinned<Tracker>, start: usize): boolean {
    return this.state.lastWillBreak >= start;
  }

  line(this: Pinned<Tracker>, mode: LineMode, index: u32): void {
    "use inline";
    switch (mode) {
      case LineMode.Soft:
      case LineMode.SoftEmpty:
        return;
      case LineMode.SoftOrSpace:
      case LineMode.SoftOrSpaceEmpty:
        this.state = this.state.withLastLine(index);
        this.state = this.state.withIsSpacePending(true);
        return;
      default:
        this.state = this.state.withLastBreak(index);
        this.state = this.state.withLastWillBreak(index);
        return;
    }
  }

  /** Records something other than a line break that forces the enclosing groups to break. */
  forcedBreak(this: Pinned<Tracker>, index: u32): void {
    "use inline";
    this.state = this.state.withLastBreak(index);
    if (!this.state.isInLineSuffix) this.state = this.state.withLastWillBreak(index);
  }

  open(this: Pinned<Tracker>, kind: FrameKind, start: u32): void {
    this.frames.push(new Frame(kind, /* startFlags */ 0, start, /* firstText */ NO_TEXT));
  }

  /** Opens a frame whose content doesn't count toward the enclosing content's flat width. */
  openIsolated(this: Pinned<Tracker>, kind: FrameKind, start: u32): void {
    "use inline";
    this.saved.push(this.state);
    this.open(kind, start);
    this.state = this.state.withFirstFrameWithoutText((this.frames.length - 1) >>> 0);
  }

  /** Pops the innermost frame if its kind is one of `kinds`. Unused reserved slots inside it are dropped. */
  close(this: Pinned<Tracker>, kinds: Lasting<FrameKind[]>): Frame | null {
    while (
      (this.frames.length > 0 && this.frames.room[this.frames.length - 1].kind === FrameKind.Reserved
        ? (() => this.frames.pop())()
        : null) !== null
    ) {}
    const frame =
      this.frames.length > 0 && kinds.includes(this.frames.room[this.frames.length - 1].kind) ? (() => this.frames.pop())() : null;
    if (frame === null) return null;
    this.state = this.state.withFirstFrameWithoutText(Math.min(this.state.firstFrameWithoutText, this.frames.length));
    return frame;
  }

  /** Records that a slot for a start tag was reserved at `index`. */
  reserve(this: Pinned<Tracker>, index: u32): void {
    this.open(FrameKind.Reserved, index);
  }

  /** Records that the slot reserved at `start` became a group's start tag. */
  useReserved(this: Pinned<Tracker>, start: u32, mode: GroupMode): void {
    while (
      (this.frames.length > 0 &&
      this.frames.room[this.frames.length - 1].kind === FrameKind.Reserved &&
      this.frames.room[this.frames.length - 1].start > start
        ? (() => this.frames.pop())()
        : null) !== null
    ) {}
    this.state = this.state.withFirstFrameWithoutText(Math.min(this.state.firstFrameWithoutText, this.frames.length));
    const last = this.frames.length - 1;
    if (this.frames.length > 0 && this.frames.room[last].kind === FrameKind.Reserved && this.frames.room[last].start === start)
      this.frames.room[last] = this.frames.room[last].withKind(FrameKind.Group);
    if (mode === GroupMode.Expand && !this.state.isInLineSuffix) {
      this.state = this.state.withLastWillBreak(Math.max(this.state.lastWillBreak, start));
    }
  }

  endGroup(this: Pinned<Tracker>, index: u32, storage: Pinned<Storage>): void {
    const frame = this.close([FrameKind.Group]);
    if (frame !== null) {
      const at = frame.start;
      const x = at < storage.pool.length ? storage.pool.room[at] : null;
      if (x !== null && x.kind === FormatElementKind.Tag && x.value.kind === TagKind.StartGroup) {
        let group = x.value.value;
        if (this.state.lastBreak > frame.start) {
          const ref = new Ref<Group>(group);
          ref.value = ref.value.propagateExpand();
          group = ref.value;
          storage.pool.room[at] = { kind: FormatElementKind.Tag, value: { kind: TagKind.StartGroup, value: group } } as FormatElement;
        }
        if (groupModeIsFlat(group.mode)) {
          const ref = new Ref<Group>(group);
          ref.value = ref.value.setFlat(this.flatOfFrame(frame), index);
          group = ref.value;
          storage.pool.room[at] = { kind: FormatElementKind.Tag, value: { kind: TagKind.StartGroup, value: group } } as FormatElement;
        } else {
          const ref = new Ref<Group>(group);
          ref.value = ref.value.setFlat(Flat.default(), index);
          group = ref.value;
          storage.pool.room[at] = { kind: FormatElementKind.Tag, value: { kind: TagKind.StartGroup, value: group } } as FormatElement;
          this.state = this.state.withLastBreak(index);
        }
        if (group.getId() !== null) this.state = this.state.withLastGroupId(index);
      }
    }
  }

  /** Ends conditional content or a line suffix. */
  endContent(this: Pinned<Tracker>, index: u32): void {
    const close = this.close([FrameKind.IfFlat, FrameKind.IfExpanded, FrameKind.Unknown]);
    if (close !== null && (close.kind === FrameKind.IfExpanded || close.kind === FrameKind.Unknown)) {
      const kind = close.kind;
      const saved = this.saved.length > 0 ? this.saved.pop() : null;
      if (saved !== null) {
        // A forced line break inside it still affects the enclosing content.
        this.state = new State(
          saved.width,
          saved.isSpacePending,
          saved.isSpaceElementPending,
          saved.isInLineSuffix,
          saved.firstFrameWithoutText,
          this.state.lastBreak,
          this.state.lastWillBreak,
          saved.lastUnknown,
          saved.lastBoundary,
          saved.lastLine,
          saved.lastSpace,
          saved.lastGroupId,
        );
        if (kind === FrameKind.Unknown) this.state = this.state.withLastUnknown(index);
      }
    }
  }

  /** Records that a `FormatElement.Skip` was written at `index`. The elements that follow are what it skips. */
  startSkipped(this: Pinned<Tracker>, index: u32): void {
    "use inline";
    this.openIsolated(FrameKind.Skipped, index);
    this.state = this.state.withIsInLineSuffix(false);
  }

  /**
   * Ends the content of a `FormatElement.Skip`. Returns the `Skip`'s index, the content's flat measurements, and
   * whether `Storage.willBreak` is true for it.
   */
  endSkipped(this: Pinned<Tracker>): [u32, Flat, boolean] | null {
    let isBalanced: boolean = true;
    for (;;) {
      done: {
        if (this.frames.length > 0) {
          const frame = this.frames.room[this.frames.length - 1];
          if (frame.kind !== FrameKind.Skipped) break done;
        }
        break;
      }
      // A start tag without an end tag, unless it's a reserved slot.
      const frame = this.frames.length > 0 ? this.frames.pop() : null;
      if (frame !== null && (frame.kind === FrameKind.IfExpanded || frame.kind === FrameKind.Unknown)) {
        if (this.saved.length > 0) this.saved.pop();
        isBalanced = false;
      } else if (!(frame !== null && frame.kind === FrameKind.Reserved)) {
        isBalanced = false;
      }
    }
    const frame = this.close([FrameKind.Skipped]);
    if (frame === null) return null;
    const flat =
      this.state.lastBreak > frame.start ? new Flat(0, FLAT_FLAGS_EXPANDS) : isBalanced ? this.flatOfFrame(frame) : Flat.default();
    const willBreak = this.state.lastWillBreak > frame.start;
    if (this.saved.length === 0) return null;
    const state = this.saved.pop();
    this.state = state;
    return [frame.start, flat, willBreak];
  }

  /** Records a text of `width` columns at `index`. */
  text(this: Pinned<Tracker>, width: u32, index: u32): void {
    "use inline";
    // Whether a space after a zero-width text counts depends on whether the line was empty before it.
    if (width === 0) this.state = this.state.withLastUnknown(index);
    const start = (this.state.width + bitOf(this.state.isSpacePending)) >>> 0;
    if (this.state.firstFrameWithoutText < this.frames.length) this.firstText(start);
    this.state = this.state.withWidth((start + width) >>> 0);
    this.state = this.state.withIsSpacePending(false);
    this.state = this.state.withIsSpaceElementPending(false);
  }

  /** Records that a text starts at width `start` and is the first text in some frames. */
  firstText(this: Pinned<Tracker>, start: u32): void {
    "use noinline";
    const state = this.state;
    const all: Lasting<Frame[]> =
      state.firstFrameWithoutText <= this.frames.length ? subarray(this.frames.room, state.firstFrameWithoutText, this.frames.length) : [];
    for (let i = 0; i < all.length; i++) {
      all[i] = all[i].withFirstText(start);
      all[i] = all[i].withStartFlags(
        flatFlagsWith(
          flatFlagsWith(0, FLAT_FLAGS_STARTS_WITH_LINE, state.lastLine > all[i].start),
          FLAT_FLAGS_STARTS_WITH_SPACE,
          state.lastSpace > all[i].start,
        ),
      );
    }
    this.state = this.state.withFirstFrameWithoutText(this.frames.length);
  }

  interned(this: Pinned<Tracker>, interned: Interned, index: u32, storage: Pinned<Storage>): void {
    "use noinline";
    const [flat, willBreak]: [Flat, boolean] = storage.summaryOf(interned);
    if (flatFlagsHas(flat.flags, FLAT_FLAGS_EXPANDS)) this.state = this.state.withLastBreak(index);
    if (willBreak && !this.state.isInLineSuffix) this.state = this.state.withLastWillBreak(index);
    this.content(flat, index);
  }

  /** When flat, a `BestFitting` prints as its flattest variant, which is at `first`. */
  bestFitting(this: Pinned<Tracker>, first: u32, index: u32, storage: Pinned<Storage>): void {
    "use noinline";
    if (first >= storage.variants.length) {
      this.state = this.state.withLastUnknown(index);
      return;
    }
    const flattest = storage.variants.room[first];
    const [flat, willBreak]: [Flat, boolean] = storage.summaryOf(flattest);
    if (willBreak && !this.state.isInLineSuffix) this.state = this.state.withLastWillBreak(index);
    this.content(flat, index);
  }

  /** Records already-measured content written at `index`. */
  content(this: Pinned<Tracker>, flat: Flat, index: u32): void {
    const flags = flat.flags;
    if (!flatFlagsHas(flags, FLAT_FLAGS_MEASURED)) {
      this.state = this.state.withLastUnknown(index);
      return;
    }
    if (flatFlagsHas(flags, FLAT_FLAGS_HAS_LINE_SUFFIX_BOUNDARY)) this.state = this.state.withLastBoundary(index);
    if (flatFlagsHas(flags, FLAT_FLAGS_HAS_GROUP_IDS)) this.state = this.state.withLastGroupId(index);
    if (flatFlagsHas(flags, FLAT_FLAGS_STARTS_WITH_LINE)) {
      this.state = this.state.withLastLine(index);
      this.state = this.state.withIsSpacePending(true);
    }
    if (flatFlagsHas(flags, FLAT_FLAGS_STARTS_WITH_SPACE)) {
      this.state = this.state.withLastSpace(index);
      this.state = this.state.withIsSpacePending(true);
      this.state = this.state.withIsSpaceElementPending(true);
    }
    if (flat.width > 0) {
      this.text(flat.width, index);
      this.state = this.state.withIsSpacePending(flatFlagsHas(flags, FLAT_FLAGS_ENDS_WITH_SPACE));
      this.state = this.state.withIsSpaceElementPending(flatFlagsHas(flags, FLAT_FLAGS_ENDS_WITH_SPACE_ELEMENT));
    }
  }

  /** Returns the measurements of `frame`, which ends here. */
  flatOfFrame(this: Pinned<Tracker>, frame: Frame): Flat {
    const state = this.state;
    if (state.lastUnknown > frame.start) return Flat.default();
    const flags = flatFlagsWith(
      flatFlagsWith(FLAT_FLAGS_MEASURED, FLAT_FLAGS_HAS_LINE_SUFFIX_BOUNDARY, state.lastBoundary > frame.start),
      FLAT_FLAGS_HAS_GROUP_IDS,
      state.lastGroupId > frame.start,
    );
    if (frame.firstText === NO_TEXT)
      return new Flat(
        0,
        flatFlagsWith(
          flatFlagsWith(flags, FLAT_FLAGS_STARTS_WITH_LINE, state.lastLine > frame.start),
          FLAT_FLAGS_STARTS_WITH_SPACE,
          state.lastSpace > frame.start,
        ),
      );
    const width = (state.width - frame.firstText) >>> 0;
    if (width <= 0xffff)
      return new Flat(
        width,
        flatFlagsWith(
          flatFlagsWith(flatFlagsWith(flags, frame.startFlags, true), FLAT_FLAGS_ENDS_WITH_SPACE, state.isSpacePending),
          FLAT_FLAGS_ENDS_WITH_SPACE_ELEMENT,
          state.isSpaceElementPending,
        ),
      );
    return Flat.default();
  }
}

/**
 * Prettier's `propagateBreaks`. Marks every group that contains a hard line break, a multiline text or a
 * `FormatElement.ExpandParent` as expanded. The variants of a `FormatElement.BestFitting` don't expand the
 * enclosing groups.
 *
 * It also measures the remaining groups and interned content. See `Flat`.
 *
 * This is a single loop over the elements. Interned content comes before every element that refers to it, so its
 * `FormatElement.Skip` already has its summary by then.
 */
export function propagateExpand(root: Interned, storage: Pinned<Storage>, tracker: Pinned<Tracker>): void {
  tracker.clear();
  // The ends of the enclosing skipped contents, innermost last.
  const ends = pinned(new Vec<u32>());
  let end: u32 = Math.min(saturatingAddU32(root.start, root.len), storage.pool.length);
  let index: u32 = root.start;
  for (;;) {
    while (index < end) {
      if (index >= storage.pool.length) return;
      const element = storage.pool.room[index];
      if (element.kind === FormatElementKind.Skip) {
        const skip = element.value;
        tracker.startSkipped(index);
        ends.push(end);
        end = Math.min(saturatingAddU32(saturatingAddU32(index, skip.len), 1), end);
      } else {
        tracker.note(element, index, storage);
      }
      index = (index + 1) >>> 0;
    }
    if (ends.length === 0) return;
    const outerEnd = ends.pop();
    end = outerEnd;
    const endSkipped = tracker.endSkipped();
    if (endSkipped !== null) {
      const [start, flat, willBreak] = endSkipped;
      const x = start < storage.pool.length ? storage.pool.room[start] : null;
      if (x !== null && x.kind === FormatElementKind.Skip) {
        let skip = x.value;
        skip = skip.withFlat(flat);
        storage.pool.room[start] = { kind: FormatElementKind.Skip, value: skip } as FormatElement;
        skip = skip.withWillBreak(willBreak);
        storage.pool.room[start] = { kind: FormatElementKind.Skip, value: skip } as FormatElement;
      }
    }
  }
}
