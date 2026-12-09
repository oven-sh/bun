import { ch } from "dough";
import { wtf8SequenceLength } from "../rust/bytes.ts";
import { Ref, countWhile, countWhileBack } from "../rust/core.ts";
import { Dots, Mode, matchWritten } from "./matcher.ts";
import { mayEndWith } from "./skipping.ts";
import { Shape } from "./shape.ts";
import { Parsed, Segment, getUnicode, runeLenAt, takeChoice } from "./parsed.ts";
import { IS_PLAIN, IS_TEXT } from "./tables.ts";

/**
 * Matches `c` against the class that starts at `open`. Returns the result and the index after the `]`,
 * or `None` if the class isn't closed.
 */
function matchClass(glob: Uint8Array, open: u32, c: u32): [boolean, u32] | null {
  "use inline";
  const globIndex = new Ref<u32>(open + 1);
  let negated: boolean = false;
  if (globIndex.value < glob.length && (glob[globIndex.value] === ch("^") || glob[globIndex.value] === ch("!"))) {
    negated = true;
    globIndex.value++;
  }
  let first: boolean = true;
  let isMatch: boolean = false;
  while (globIndex.value < glob.length && (first || glob[globIndex.value] !== ch("]"))) {
    // Get low ( ͡° ͜ʖ ͡°), and unescape it
    const low = new Ref<u32>(glob[globIndex.value]);
    const lowLen = new Ref<u8>(1);
    if (!getUnicode(low, lowLen, glob, globIndex)) return null;
    // skip past the target char
    globIndex.value += lowLen.value;
    let high: u32;
    if (globIndex.value + 1 < glob.length && glob[globIndex.value] === ch("-") && glob[globIndex.value + 1] !== ch("]")) {
      globIndex.value++;
      const high2 = new Ref<u32>(glob[globIndex.value]);
      const highLen = new Ref<u8>(1);
      if (!getUnicode(high2, highLen, glob, globIndex)) return null;
      globIndex.value += highLen.value;
      high = high2.value;
    } else {
      high = low.value;
    }
    if (low.value <= c && c <= high) isMatch = true;
    first = false;
  }
  if (globIndex.value >= glob.length) return null;
  return [isMatch !== negated, globIndex.value + 1];
}

/**
 * Returns the index after the `]` of the class that starts at `open`, and whether the class can match `/` or `\`.
 * Returns `None` if it isn't closed.
 */
export function classShape(glob: Uint8Array, open: usize): [usize, boolean] | null {
  "use inline";
  // Most classes are a few letters.
  let at: usize = open + 1;
  while (
    at < glob.length &&
    glob[at] !== ch("^") &&
    glob[at] !== ch("!") &&
    glob[at] !== ch("\\") &&
    glob[at] !== ch("-") &&
    glob[at] !== ch("/") &&
    glob[at] < 0x80
  ) {
    const ch_ = glob[at];
    if (ch_ === ch("]") && at > open + 1) return [at + 1, false];
    at++;
  }
  return classShapeSlowly(glob, open);
}

function classShapeSlowly(glob: Uint8Array, open: usize): [usize, boolean] | null {
  "use noinline";
  const has = (it: u8): boolean => {
    const found = classHas(glob, open >>> 0, it);
    return found !== null && found === true;
  };
  const found = classEnd(glob, open);
  if (found === null) return null;
  return [found, has(ch("/")) || has(ch("\\"))];
}

export function classHasAt(glob: Uint8Array, open: u32, c: u32): [boolean, u32] | null {
  "use noinline";
  return matchClass(glob, open, c);
}

/** [`match_class`] for callers outside the loop. */
export function classHas(glob: Uint8Array, open: u32, c: u32): boolean | null {
  "use inline";
  const it = classHasAt(glob, open, c);
  return it !== null ? it[0] : null;
}

/** Counts the leading `!`s that negate the result. */
export function negations(glob: Uint8Array): usize {
  "use inline";
  const bangs = countWhile(glob, it => it === ch("!"));
  // The `!` of `!(a)` starts a group.
  return bangs - (bangs > 0 && bangs < glob.length && glob[bangs] === ch("(") ? 1 : 0);
}

/** Returns the index after the `]` of the class that starts at `open`, or `None` if it isn't closed. */
export function classEnd(glob: Uint8Array, open: usize): usize | null {
  let at: usize = open + 1;
  at += at < glob.length && (glob[at] === ch("^") || glob[at] === ch("!")) ? 1 : 0;
  const character = (at2: usize): usize | null => {
    const at3 = at2 + (at2 < glob.length && glob[at2] === ch("\\") ? 1 : 0);
    if (at3 >= glob.length) return null;
    return at3 + runeLenAt(glob, at3);
  };
  let isFirst: boolean = true;
  for (;;) {
    let holds2 = isFirst;
    if (!holds2) {
      let holds = false;
      if (at >= glob.length) return null;
      if (glob[at] !== ch("]")) holds = true;
      holds2 = holds;
    }
    if (!holds2) break;
    if (at >= glob.length) return null;
    const found = character(at);
    if (found === null) return null;
    at = found;
    if (at < glob.length && glob[at] === ch("-") && at + 1 < glob.length && glob[at + 1] !== ch("]")) {
      const found2 = character(at + 1);
      if (found2 === null) return null;
      at = found2;
    }
    isFirst = false;
  }
  return at + 1;
}

/** What the loop has seen of a pattern whose groups it hasn't read. See [`Groups::parsed`]. */
export const enum Seen {
  /** Only tokens that a regular pattern has. See [`Parsed::is_regular`]. */
  OnlyRegular,
  /** A class, an escape, or a `**` that isn't a whole segment: the pattern may not be regular. */
  Odd,
  /**
   * Only regular tokens, and a group that it took for a [`Choice`]. That's right if the pattern is regular. It's also right
   * if the loop fails or ends before it sees anything odd: what it hasn't seen doesn't matter then.
   */
  Choice,
  /** Only regular tokens, and [`take_plain_choice`] has already said that the group where the loop starts isn't for it. */
  NoPlainChoice,
}

/** What a match has found out about the groups of its pattern. */
export class Groups implements Value {
  constructor(
    /** What's found out about the pattern is kept here, if the caller passed a shape in and this isn't its first match. */
    readonly prepared: Shape | null,
    public unprepared: Parsed | null,
    public unpreparedSegment: Segment | null | undefined,
  ) {}

  static create(prepared: Shape | null): Groups {
    return new Groups(prepared, null, undefined);
  }

  isParsed(): boolean {
    let it: Shape | null;
    return this.unprepared !== null || ((it = this.prepared) !== null && it.parsedSoFar() !== null);
  }

  /**
   * Returns the segment of the pattern that `index` is in, read by itself, if it's a [`Segment`] as far as that shows without
   * reading the whole pattern. All the loop has seen before `index` are regular tokens and [`Choice`]s.
   * Only one such segment is kept per pattern.
   */
  segmentAt(glob: Uint8Array, index: u32): Segment | null {
    const read = (): Segment | null => Segment.of(glob, index);
    let it: Segment | null;
    const shape = this.prepared;
    if (shape !== null) {
      if (shape.getKnown().segment === undefined) shape.getKnown().segment = read();
      it = shape.getKnown().segment ?? null;
    } else {
      if (this.unpreparedSegment === undefined) this.unpreparedSegment = read();
      it = this.unpreparedSegment ?? null;
    }
    return it !== null && it.start <= index && index < it.end ? it : null;
  }

  /** The pattern's groups. They are read when the loop gets to something that it can't judge by itself. */
  parsed(glob: Uint8Array): Parsed {
    "use inline";
    let it: Parsed;
    const shape = this.prepared;
    if (shape !== null) {
      it = shape.parsed(glob);
    } else if (shape === null && this.unprepared !== null) {
      const parsed = this.unprepared;
      it = parsed;
    } else {
      this.unprepared = Parsed.create();
      const parsed2 = this.unprepared;
      parsed2.read(glob);
      it = parsed2;
    }
    return it;
  }
}

/** Result of [`try_group`]. */
export const enum TriedKind {
  /** It's a group that the loop can't handle. */
  IsGroup,
  Failed,
  /** The group is a [`Choice`] and matched. Go on at this pattern index and this path index. */
  Took,
  /** The same for the whole segment of the pattern that the group is in. See [`Segment`]. */
  TookSegment,
  FailedSegment,
}
export type Tried =
  | { readonly kind: TriedKind.IsGroup }
  | { readonly kind: TriedKind.Failed }
  | { readonly kind: TriedKind.Took; readonly a: u32; readonly b: u32 }
  | { readonly kind: TriedKind.TookSegment; readonly a: u32; readonly b: u32 }
  | { readonly kind: TriedKind.FailedSegment };

/**
 * Whether the loop can match a group like a literal. It can if the group is `{a,b}` or `@(a|b)`, has two or more alternatives,
 * all of them plain literals, and at any place in the path either fails or takes a number of bytes that is known beforehand.
 * `?(a)` counts as `@(a|)`.
 * The pattern has to be regular, see [`Parsed::is_regular`]. The loop for dot segments doesn't do this: `{.,a}` can start a
 * segment that a later `**` may not cross.
 */
export const enum Choice {
  No,
  /** All alternatives have the same length, which isn't 0. */
  OneLength,
  /** A `/` follows the group, so it takes the rest of the segment. */
  RestOfSegment,
  /** The pattern ends with the group, so it takes the rest of the path. */
  RestOfPath,
}

/** Where the loop is when it asks [`try_group`]. */
export class At implements Value {
  constructor(
    /** It applies the rules for dot segments. */
    readonly isStrict: boolean,
    readonly seen: Seen,
  ) {}
}

/**
 * Looks at the group that starts at `index`, which the loop hasn't taken for a [`Choice`].
 * Returns `None` if no group starts there.
 */
export function tryGroup(
  glob: Uint8Array,
  index: u32,
  path: Uint8Array,
  pathIndex: u32,
  at: At,
  groups: Groups,
  isWindows: false,
): Tried | null {
  "use noinline";
  const isSeparator = (it: u8): boolean => it === ch("/") || (isWindows && it === ch("\\"));
  // As long as the pattern looks regular, the loop goes on without reading all of it.
  if (!at.isStrict && at.seen !== Seen.Odd && !groups.isParsed()) {
    // The segment of the path that the loop is in.
    const isInside = (it: u8): boolean => !isSeparator(it);
    const before = path.subarray(0, pathIndex);
    const after = path.subarray(pathIndex);
    const from = before.length - countWhileBack(before, isInside);
    const to = before.length + countWhile(after, isInside);
    const walks = (it: Segment): boolean => {
      const pattern = glob.subarray(it.start, it.end);
      const on = it.program.on(pattern, path.subarray(0, to), from, isWindows, Dots.Match);
      return mayEndWith(pattern, path.subarray(from, to)) && on.walk();
    };
    const it = groups.segmentAt(glob, index);
    const found: [boolean, u32] | null = it !== null ? [walks(it), it.end] : null;
    if (found !== null) {
      const [isMatch, end] = found;
      return isMatch ? { kind: TriedKind.TookSegment, a: end, b: to >>> 0 } : { kind: TriedKind.FailedSegment };
    }
  }
  const start = index + (glob[index] === ch("{") ? 1 : 2);
  const shape = groups.parsed(glob);
  if (at.seen === Seen.Choice && !shape.isRegular) return { kind: TriedKind.IsGroup };
  const first = shape.groupAt(start);
  if (first === null) return null;
  if (at.isStrict || shape.hasGroup) {
    const mayStartAt = shape.mayStartAt(first, glob, path, pathIndex);
    return mayStartAt ? { kind: TriedKind.IsGroup } : { kind: TriedKind.Failed };
  }
  const globIndex = takeChoice(shape.alternatives, first, glob, path, pathIndex, isWindows);
  return globIndex !== null ? { kind: TriedKind.Took, a: globIndex[0], b: globIndex[1] } : { kind: TriedKind.Failed };
}

/** What [`match_written_out`] matches on. */
export class Text implements Value {
  constructor(
    readonly path: View<Uint8Array>,
    /** Where the loop is. */
    readonly pathIndex: usize,
    /** The loop has no `*` or `**` to go back to. */
    readonly isCommitted: boolean,
    readonly isWindows: false,
  ) {}
}

/**
 * Result of [`match_written_out`]: whether the segment of the pattern that the group is in matches the segment of the path that
 * the loop is in, and the indexes where the two end.
 */
class Written implements Value {
  constructor(
    readonly isMatch: boolean,
    readonly globIndex: u32,
    readonly pathIndex: u32,
  ) {}
}

/** What [`match_written_out`] has to know about the pattern. The loop keeps this for the last group that it has asked about. */
export class Layout implements Value {
  constructor(
    /** Index of the group. */
    public open: u32,
    /** Index of its `}`, or 0 if it can't be written out. */
    public close: u32,
    /** Where its alternatives end, and how many there are besides the last one. */
    public commas: Inline<Uint32Array, 4>,
    public count: u8,
    /** Index where what's written out ends. */
    public end: u32,
    /** The group has a `*`, so it's no [`Choice`]. */
    public hasStar: boolean,
  ) {}

  static read(glob: Uint8Array, open: usize): Layout | null {
    "use inline";
    if (glob[open] !== ch("{")) return null;
    const commas: Inline<Uint32Array, 4> = new Uint32Array(4);
    let count: usize = 0;
    let close: usize = 0;
    // How many groups are open, which of those have had a `,`, and how many groups there have been.
    let depth: i32 = 1;
    let hasComma: u32 = 0;
    let groups: i32 = 1;
    let hasStar: boolean = false;
    let end: usize = open + 1;
    while (end < glob.length) {
      const ch_ = glob[end];
      if (!IS_TEXT[ch_]) {
        if (ch_ >= 0x80) {
          const len = wtf8SequenceLength(ch_);
          if (end > end + len || end + len > glob.length) return null;
          if (glob.subarray(end, end + len).some(x => x < 0x80)) return null;
          end += len - 1;
        } else {
          if (ch_ === ch("/") && depth === 0) break;
          if (ch_ === ch("/")) return null;
          if (ch_ === ch(",") && depth > 0) {
            hasComma = (hasComma | ((1 << depth) >>> 0)) >>> 0;
            if (close === 0 && depth === 1) {
              const part = commas.subarray(0, 3);
              if (count >= part.length) return null;
              part[count] = end >>> 0;
              count++;
            }
          } else if (ch_ === ch("{") && groups < 3) {
            groups++;
            depth++;
            hasComma = (hasComma & (~((1 << depth) >>> 0) >>> 0)) >>> 0;
          } else if (ch_ === ch("}") && (hasComma & ((1 << depth) >>> 0)) >>> 0 !== 0) {
            depth--;
            if (close === 0 && depth === 0) close = end;
          } else if (ch_ === ch("*")) {
            hasStar ||= close === 0;
            if (end + 1 < glob.length && glob[end + 1] === ch("*")) return null;
          } else if (ch_ !== ch("?")) {
            if (ch_ === ch("[")) {
              const found = classShape(glob, end);
              if (found === null) return null;
              const [after, mayBeSeparator] = found;
              if (mayBeSeparator || glob[end + 1] === ch("(")) return null;
              end = after - 1;
            } else {
              return null;
            }
          }
        }
      }
      end++;
    }
    if (depth > 0) return null;
    commas[count] = close >>> 0;
    return new Layout(open >>> 0, close >>> 0, commas, count & 0xff, end >>> 0, hasStar);
  }

  copy(): Layout {
    return new Layout(this.open, this.close, this.commas.slice(), this.count, this.end, this.hasStar);
  }

  become(other: Own<Layout>): void {
    this.open = other.open;
    this.close = other.close;
    this.commas = other.commas;
    this.count = other.count;
    this.end = other.end;
    this.hasStar = other.hasStar;
  }
}

export function LAYOUT_NONE(): Layout {
  return new Layout(0xffffffff, 0, new Uint32Array(4), 0, 0, false);
}

/**
 * Matches without a [`Program`]: writes the pattern out once for each alternative of the group at `open`, and matches that.
 * It writes out the segment that the group is in, which has to be a [`Segment`]. Returns `None` unless that is short and has few
 * groups and alternatives, which makes this the cheaper way.
 */
export function matchWrittenOut(glob: Uint8Array, open: usize, text: Text, layout: Layout): Written | null {
  "use noinline";
  if (layout.open !== open >>> 0) {
    const it2 = LAYOUT_NONE();
    layout.become(Layout.read(glob, open) ?? new Layout(open >>> 0, it2.close, it2.commas.slice(), it2.count, it2.end, it2.hasStar));
  }
  const commas: Inline<Uint32Array, 4> = layout.commas.slice();
  const { count, close, end } = layout;
  if (close === 0) return null;
  // The segment of the path that the loop is in.
  const isInside = (it: u8): boolean => it !== ch("/") && (!text.isWindows || it !== ch("\\"));
  const left = text.path.subarray(0, text.pathIndex);
  const right = text.path.subarray(text.pathIndex);
  // What the loop has taken for good doesn't have to be matched again.
  const [start, pathStart] = text.isCommitted
    ? [open, left.length]
    : [open - countWhileBack(glob.subarray(negations(glob), open), it2 => it2 !== ch("/")), left.length - countWhileBack(left, isInside)];
  const pathEnd = left.length + countWhile(right, isInside);
  const path = text.path.subarray(pathStart, pathEnd);
  const found = (isMatch: boolean): Written => new Written(isMatch, end >>> 0, pathEnd >>> 0);
  const before = glob.subarray(start, open);
  const after = glob.subarray(close + 1, end);
  // An alternative with nothing around it is a pattern as it stands.
  const isWritten = end - start > close + 1 - open;
  const written: Inline<Uint8Array, 64> = new Uint8Array(64);
  if (isWritten && end - start > written.length) return null;
  if (after.length !== 0 && !mayEndWith(after, path)) return found(false);
  // What's after the group stays at the end of the buffer. The rest is written to the left of it.
  const seam = written.length - after.length;
  if (isWritten) written.subarray(seam).set(after);
  let from: usize = open + 1;
  const items = commas.subarray(0, count + 1);
  for (const to of items) {
    const alternative = glob.subarray(from, to);
    from = to + 1;
    // Most alternatives start with a literal that the path doesn't go on with.
    if (before.length === 0 && alternative.length > 0 && IS_PLAIN[alternative[0]] && (path.length <= 0 || path[0] !== alternative[0]))
      continue;
    // Or end with one that the path doesn't end with.
    if (
      after.length === 0 &&
      alternative.length > 0 &&
      IS_TEXT[alternative[alternative.length - 1]] &&
      alternative[alternative.length - 1] !== ch("]") &&
      (path.length <= 0 || path[path.length - 1] !== alternative[alternative.length - 1])
    )
      continue;
    let pattern: View<Uint8Array> = alternative;
    if (isWritten) {
      const otherSeam = seam - alternative.length;
      written.subarray(otherSeam, seam).set(alternative);
      const start2 = otherSeam - before.length;
      written.subarray(start2, otherSeam).set(before);
      // Two `*` that come to stand side by side would be a `**`.
      const isGlobstar = (at: usize): boolean =>
        at > start2 && written[at - 1] === ch("*") && at < written.length && written[at] === ch("*");
      if (isGlobstar(seam) || isGlobstar(otherSeam)) return null;
      pattern = written.subarray(start2);
    }
    // A leading `!` would mean something else in a pattern of its own.
    if (pattern.length > 0 && pattern[0] === ch("!")) return null;
    const mode = Mode.on(Dots.Match, text.isWindows);
    if (matchWritten(pattern, path, mode)) return found(true);
  }
  return found(false);
}
