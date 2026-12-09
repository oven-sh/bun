import { ch, validUtf8 } from "dough";
import { Vec8, codePointWithReplacement, isSame, isText, startsWith, wtf8SequenceLength } from "../rust/bytes.ts";
import { Ref, USIZE_MAX, countWhile, countWhileBack, filled, search } from "../rust/core.ts";
import { indexOfAny } from "../rust/search.ts";
import { Dots } from "./matcher.ts";
import { Choice, classShape, negations } from "./groups.ts";
import { ALTERNATIVE_IS_SEQUENCE, Alternative, Sequence } from "./shape.ts";
import { Program } from "./program.ts";
import { IS_PLAIN, IS_TEXT } from "./tables.ts";

/**
 * A segment of a regular pattern that has a group which isn't a [`Choice`], and that can only match one whole segment of a path: it
 * has no `/` and no `**`, and no `!(a)`, whose meaning depends on what follows the segment. For the loop it's like a `Choice`
 * that takes the rest of a segment: it has a [`Program`] of its own, which says whether it matches the segment of the path.
 * It's read as a pattern of its own, which costs less than reading a long pattern.
 */
export class Segment {
  constructor(
    /** Indexes of the pattern where it starts and ends. */
    readonly start: u32,
    readonly end: u32,
    readonly program: Program,
  ) {}

  static of(glob: Uint8Array, index: usize): Segment | null {
    const start = index - countWhileBack(glob.subarray(negations(glob), index), it => it !== ch("/"));
    const end = index + countWhile(glob.subarray(index), it => it !== ch("/"));
    const pattern = glob.subarray(start, end);
    // A leading `!` would mean something else in a pattern of its own.
    if (pattern[0] === ch("!") || glob[index] === ch("!")) return null;
    const parsed = Parsed.create();
    parsed.read(pattern);
    if (!parsed.isRegular || !parsed.isOneSegment) return null;
    const it = new Segment(start >>> 0, end >>> 0, Program.create());
    it.program.read(pattern, parsed, 0);
    return it;
  }
}

/** The groups of a pattern. */
export class Parsed {
  constructor(
    /** The alternatives of every group, sorted by start index. */
    readonly alternatives: Alternative[],
    /**
     * The loop finds every match of each stretch of the pattern that has no groups. It doesn't if a class or an escape can match
     * a separator, if a class starts with `(`, if a `**` isn't a whole segment, or if a bracket isn't closed.
     */
    public isRegular: boolean,
    /**
     * All that keeps it from being regular are classes that can match a separator. It has neither `*` nor groups, so there's only
     * one way to match it, and the loop finds that.
     */
    public isFixed: boolean,
    /** It has only literal bytes that need no second look, which nothing compares faster than the loop. */
    public isPlainText: boolean,
    /** If all of it is literal, the one text that it matches. */
    public text: Uint8Array | null,
    /** The pattern has a group that isn't a [`Choice`]. */
    public hasGroup: boolean,
    public hasChoice: boolean,
    /** See [`Segment`]. */
    public isOneSegment: boolean,
    /** The loop has matched the pattern often enough to make up for the cost of a [`Cache`]. */
    public isMatchedOften: boolean,
    /** Number of `*`, `**`, `?` and classes, up to 2. */
    public wildcards: u8,
    /** All it has besides literal bytes is a `*` or `**` at the end, which the loop doesn't have to look at the path for. */
    public isDecidedAtOnce: boolean,
    /** Index after the leading `!`s. */
    public top: u32,
    /**
     * Index where the front of the pattern ends: the literal bytes and, in a regular pattern, the [`Choice`]s that it starts with.
     * What the front takes of a path doesn't depend on the rest of the pattern.
     */
    public frontEnd: u32,
    /** Index in `alternatives` of the group that starts there, if one does. */
    public firstGroup: u32,
    /** Made when it's first needed. */
    public program: Program | null,
  ) {}

  static create(): Parsed {
    return new Parsed([], false, false, false, null, false, false, false, false, 0, false, 0, 0, 0xffffffff, null);
  }

  textOf(glob: Uint8Array): Uint8Array | null {
    const isLiteral = this.isRegular && this.wildcards === 0 && this.alternatives.length === 0;
    if (!isLiteral || this.isPlainText || validUtf8(glob) === null) return null;
    const text = new Vec8(glob.length);
    const at = new Ref<u32>(this.top);
    while (at.value < glob.length) {
      const ch_ = glob[at.value];
      const ch2 = new Ref<u8>(ch_);
      unescape(ch2, glob, at);
      text.push(ch2.value);
      at.value++;
    }
    return text.view().slice();
  }

  /** Returns true if a [`Walk`] gives the same answers as the loop, and is faster once it has a [`Cache`]. */
  mayWalk(dots: Dots): boolean {
    return (this.isRegular || (this.isFixed && dots === Dots.Match)) && !this.isDecidedAtOnce && !this.isPlainText;
  }

  /** Finds all groups in one pass over `glob`. */
  read(glob: Uint8Array): void {
    const found = this.alternatives;
    // The innermost open group, if `depth` isn't 0, and the ones around it.
    let group: Open = new Open(false, false, false, 0, 0, 0, 0, false);
    let depth: usize = 0;
    const outer: Open[] = [];
    const top = negations(glob);
    let isRegular: boolean = true;
    let hasGroup: boolean = false;
    let hasChoice: boolean = false;
    let wildcards: u32 = 0;
    // Number of open parenthesis groups and open brace groups.
    const count: usize[] = filled<usize>(2, 0);
    // No `[` at or after this index is closed.
    let noClassFrom: usize = USIZE_MAX;
    let escaped: usize = USIZE_MAX;
    let i: usize = top;
    while (i < glob.length && (IS_PLAIN[glob[i]] || glob[i] === ch("/"))) i++;
    let frontEnd: usize = i;
    this.isPlainText = i === glob.length;
    let hasStar: boolean = false;
    let hasSeparatorClass: boolean = false;
    let isOneSegment: boolean = !glob.subarray(top, i).includes(ch("/"));
    while (i < glob.length) {
      const ch2 = glob[i];
      if (IS_TEXT[ch2]) {
        i++;
        continue;
      }
      // At the start of the pattern, after a `/`, or at the start of an alternative of a group that starts a segment.
      const startsSegment = (at: usize, group2: Open): boolean =>
        at <= top || (glob[at - 1] === ch("/") && escaped !== at - 1) || (depth > 0 && group2.startsSegment && group2.lastStart === at);
      const alternative = (): Alternative => new Alternative((i >>> 0) + 1, 0, 0xffffffff, 0, Choice.No);
      group.isPlain &&= IS_PLAIN[ch2];
      wildcards += ch2 === ch("*") || ch2 === ch("?") || ch2 === ch("[") ? 1 : 0;
      hasStar ||= ch2 === ch("*");
      switch (ch2) {
        case ch("/"):
          isOneSegment = false;
          break;
        case ch("?"):
        case ch("!"):
        case ch("+"):
        case ch("@"):
          break;
        case ch(","):
        case ch("|"):
          if (depth > 0 && group.isBrace === (ch2 === ch(","))) {
            const next = found.length >>> 0;
            const at = group.last;
            const lhs = i >>> 0;
            found[at] = new Alternative(found[at].start, lhs, found[at].next, found[at].close, found[at].choice);
            found[at] = new Alternative(found[at].start, found[at].end, next, found[at].close, found[at].choice);
            const len = (i >>> 0) - group.lastStart;
            const it = group.first === group.last;
            if (it) {
              group.firstLen = len;
            } else {
              group.hasOneLength &&= len === group.firstLen;
            }
            const lhs2 = (i >>> 0) + 1;
            group.last = next;
            group.lastStart = lhs2;
            found.push(alternative());
          }
          break;
        default:
          if (
            (ch2 === ch("{") || ch2 === ch("(")) &&
            (ch2 === ch("{") ||
              (i > 0 &&
                escaped !== i - 1 &&
                (glob[i - 1] === ch("?") ||
                  glob[i - 1] === ch("*") ||
                  glob[i - 1] === ch("+") ||
                  glob[i - 1] === ch("@") ||
                  glob[i - 1] === ch("!"))))
          ) {
            const at = ch2 === ch("(") ? i - 1 : i;
            isOneSegment &&= glob[at] !== ch("!");
            const inner = new Open(
              ch2 === ch("{"),
              ch2 === ch("{") || glob[i - 1] === ch("@") || glob[i - 1] === ch("?"),
              true,
              found.length >>> 0,
              found.length >>> 0,
              0,
              (i >>> 0) + 1,
              startsSegment(at, group),
            );
            if (depth > 0) {
              const old = group;
              group = inner;
              outer.push(old);
            } else {
              group = inner;
            }
            depth++;
            count[ch2 === ch("{") ? 1 : 0]++;
            found.push(alternative());
          } else if ((ch2 === ch("}") || ch2 === ch(")")) && count[ch2 === ch("}") ? 1 : 0] > 0) {
            // Groups of the other kind that are still open inside it stay unclosed.
            while (group.isBrace !== (ch2 === ch("}"))) {
              count[group.isBrace ? 1 : 0]--;
              isRegular = false;
              depth--;
              const it = outer.pop();
              if (it !== undefined) group = it;
            }
            count[group.isBrace ? 1 : 0]--;
            depth--;
            found[group.last] = new Alternative(
              found[group.last].start,
              i >>> 0,
              found[group.last].next,
              found[group.last].close,
              found[group.last].choice,
            );
            const isInnermost = group.first + 1 === found.length;
            const at = group.first;
            found[at] = new Alternative(found[at].start, found[at].end, found[at].next, i >>> 0, found[at].choice);
            const isOptional = found[at].isOptional(glob);
            if (group.isPlain && (group.first !== group.last || isOptional))
              found[at] = new Alternative(
                found[at].start,
                found[at].end,
                found[at].next,
                found[at].close,
                depth > 0
                  ? Choice.No
                  : i + 1 >= glob.length
                    ? Choice.RestOfPath
                    : i + 1 < glob.length && glob[i + 1] === ch("/")
                      ? Choice.RestOfSegment
                      : i + 1 < glob.length &&
                          !isOptional &&
                          group.hasOneLength &&
                          group.firstLen > 0 &&
                          group.firstLen === (i >>> 0) - group.lastStart
                        ? Choice.OneLength
                        : Choice.No,
              );
            hasGroup ||= found[at].choice === Choice.No;
            hasChoice ||= found[at].choice !== Choice.No;
            // A group inside it rules out a sequence. Not reading those keeps this pass linear.
            if (group.isBrace && isInnermost && Sequence.read(glob.subarray(found[at].start, i)) !== null)
              found[at] = new Alternative(found[at].start, found[at].end, ALTERNATIVE_IS_SEQUENCE, found[at].close, found[at].choice);
            const it = outer.pop();
            if (it !== undefined) {
              group = it;
              group.isPlain = false;
            }
          } else if (ch2 === ch("*") && i + 1 < glob.length && glob[i + 1] === ch("*")) {
            // Only a `**` that is a whole segment of the pattern.
            isRegular &&= (i + 2 >= glob.length || (i + 2 < glob.length && glob[i + 2] === ch("/"))) && startsSegment(i, group);
            isOneSegment = false;
            i++;
          } else if (ch2 === ch("\\")) {
            i++;
            escaped = i;
            // On Windows an escaped `\` matches a separator. At the end of the pattern it escapes nothing.
            isRegular &&= i < glob.length && glob[i] !== ch("\\");
            isOneSegment &&= i >= glob.length || glob[i] !== ch("/");
            if (i < glob.length) {
              const it2 = glob[i];
              i += wtf8SequenceLength(it2) - 1;
            }
          } else if (ch2 >= 0x80) {
            i += wtf8SequenceLength(ch2) - 1;
          } else if (ch2 === ch("[") && i < noClassFrom) {
            const end = classShape(glob, i);
            if (end !== null) {
              const [end2, mayBeSeparator] = end;
              // The rules for dot segments overlook `[(`, so it can match where a `**` can't go on.
              isRegular &&= glob[i + 1] !== ch("(");
              hasSeparatorClass ||= mayBeSeparator;
              i = end2 - 1;
            } else {
              noClassFrom = i;
              isRegular = false;
            }
          }
      }
      i++;
    }
    this.isFixed = isRegular && depth === 0 && !hasStar && found.length === 0;
    this.isRegular = isRegular && depth === 0 && !hasSeparatorClass;
    this.hasGroup = hasGroup || (hasChoice && !this.isRegular);
    this.isOneSegment = isOneSegment;
    this.hasChoice = hasChoice;
    this.wildcards = Math.min(wildcards, 2) & 0xff;
    const found2 = indexOfAny(glob, "*?[");
    const first = found2 >= 0 ? found2 : null;
    this.isDecidedAtOnce =
      !hasGroup &&
      !hasChoice &&
      first !== null &&
      ((first + 1 === glob.length && glob[first] === ch("*")) ||
        (first + 2 === glob.length && glob[first] === ch("*") && glob[first + 1] === ch("*")));
    let group2: usize = 0;
    while (
      group2 < found.length &&
      found[group2].close > 0 &&
      found[group2].start - (glob[found[group2].start - 1] === ch("{") ? 1 : 2) === frontEnd
    ) {
      const it = found[group2];
      if (it.choice === Choice.No || !this.isRegular) {
        this.firstGroup = group2 >>> 0;
        break;
      }
      frontEnd = it.close + 1;
      while (frontEnd < glob.length && (IS_PLAIN[glob[frontEnd]] || glob[frontEnd] === ch("/"))) frontEnd++;
      while (group2 < found.length && found[group2].start < frontEnd) group2++;
    }
    this.frontEnd = frontEnd >>> 0;
    this.top = top >>> 0;
  }

  /** Returns the index of the path after what the front of the pattern takes. */
  takeFront(glob: Uint8Array, globStart: u32, path: Uint8Array, isWindows: false): u32 | null {
    "use inline";
    const isSeparator = (it: u8): boolean => it === ch("/") || (isWindows && it === ch("\\"));
    let i: u32 = globStart;
    let pathIndex: u32 = 0;
    while (i < this.frontEnd) {
      const wanted = glob[i];
      if (!IS_PLAIN[wanted] && wanted !== ch("/")) {
        const start = i + (wanted === ch("{") ? 1 : 2);
        const first = this.groupAt(start);
        if (first === null) return null;
        const found2 = takeChoice(this.alternatives, first, glob, path, pathIndex, isWindows);
        if (found2 === null) return null;
        const [lhs, lhs2] = found2;
        i = lhs;
        pathIndex = lhs2;
        continue;
      }
      if (pathIndex >= path.length) return null;
      const found = path[pathIndex];
      if (wanted !== found && (wanted !== ch("/") || !isSeparator(found))) return null;
      i++;
      pathIndex++;
    }
    return pathIndex;
  }

  /**
   * Returns false if the next bytes of the path rule out every alternative of the group whose first alternative is number
   * `first`, and the group has to take one.
   */
  mayStartAt(first: u32, glob: Uint8Array, path: Uint8Array, pathIndex: u32): boolean {
    if (first >= this.alternatives.length) return true;
    const it = this.alternatives[first];
    if (
      it.next === ALTERNATIVE_IS_SEQUENCE ||
      (glob[it.start - 1] === ch("(") && glob[it.start - 2] !== ch("@") && glob[it.start - 2] !== ch("+"))
    )
      return true;
    let next: usize = first;
    while (next < this.alternatives.length) {
      const it2 = this.alternatives[next];
      if (it2.mayStartAt(glob, path, pathIndex) && it2.mayGoOnAt(glob, path, pathIndex)) return true;
      next = it2.next;
    }
    return false;
  }

  /**
   * Returns false if the group after the front has to take one alternative, and the path goes on with none of them. An alternative
   * without wildcards has to be followed by the literal bytes after the group.
   */
  mayPassFirstGroup(glob: Uint8Array, path: Uint8Array, pathIndex: u32): boolean {
    "use noinline";
    if (this.firstGroup >= this.alternatives.length) return true;
    const group = this.alternatives[this.firstGroup];
    if (group.next === ALTERNATIVE_IS_SEQUENCE || (glob[group.start - 1] === ch("(") && glob[group.start - 2] !== ch("@"))) return true;
    const literalAt = (text: Uint8Array): usize => countWhile(text, it => IS_PLAIN[it]);
    const after = glob.subarray(group.close + 1);
    const after2 = after.subarray(0, literalAt(after));
    let next: usize = this.firstGroup;
    while (next < this.alternatives.length) {
      const it = this.alternatives[next];
      const text = glob.subarray(it.start, it.end);
      const literal = literalAt(text);
      const it2 = text.subarray(0, literal);
      let rest: View<Uint8Array>;
      if (
        startsWith(path, it2, pathIndex) &&
        ((rest = path.subarray(pathIndex + it2.length)), literal < text.length || startsWith(rest, after2))
      )
        return true;
      next = it.next;
    }
    return false;
  }

  /** Returns the index in `self` of the group whose first alternative starts at `start`. */
  groupAt(start: u32): u32 | null {
    "use inline";
    const at = search(this.alternatives, x => x.start - start);
    if (at < 0) return null;
    return this.alternatives[at].close > 0 ? at >>> 0 : null;
  }
}

/** A group that [`Parsed::read`] hasn't seen the end of. */
class Open implements Value {
  constructor(
    readonly isBrace: boolean,
    /** All it has had so far are plain literals, and they have one length. */
    public isPlain: boolean,
    public hasOneLength: boolean,
    /** Indexes in `alternatives` of its first and latest alternative. */
    readonly first: u32,
    public last: u32,
    /** Length of the first one, and where the latest one starts. */
    public firstLen: u32,
    public lastStart: u32,
    /** A path segment of the pattern starts with the group. */
    readonly startsSegment: boolean,
  ) {}
}

/** Matches the [`Choice`] whose first alternative is number `first`. Returns the pattern index and the path index after it. */
export function takeChoice(
  alternatives: Alternative[],
  first: u32,
  glob: Uint8Array,
  path: Uint8Array,
  pathIndex: u32,
  isWindows: false,
): [u32, u32] | null {
  "use noinline";
  const isSeparator = (it: u8): boolean => it === ch("/") || (isWindows && it === ch("\\"));
  const group = alternatives[first];
  const rest = path.subarray(pathIndex);
  let taken: View<Uint8Array>;
  if (group.choice === Choice.RestOfSegment) {
    taken = rest.subarray(
      0,
      countWhile(rest, it => !isSeparator(it)),
    );
  } else if (group.choice === Choice.RestOfPath) {
    taken = rest;
  } else {
    if (group.end - group.start > rest.length) return null;
    taken = rest.subarray(0, group.end - group.start);
  }
  let next: usize = first;
  while (next < alternatives.length) {
    const it = alternatives[next];
    if (isSame(taken, glob.subarray(it.start, it.end))) return [group.close + 1, pathIndex + (taken.length >>> 0)];
    next = it.next;
  }
  return taken.length === 0 && group.isOptional(glob) ? [group.close + 1, pathIndex] : null;
}

/** Returns true if `c` is a path separator. */
export function isSeparator(c: u8, isWindows: false): boolean {
  "use inline";
  return c === ch("/") || (isWindows && c === ch("\\"));
}

export function unescape(c: Ref<u8>, glob: Uint8Array, globIndex: Ref<u32>): void {
  "use inline";
  if (c.value !== ch("\\") || globIndex.value + 1 >= glob.length) return;
  globIndex.value++;
  switch (glob[globIndex.value]) {
    case ch("a"):
      c.value = ch("a");
      break;
    case ch("b"):
      c.value = 0x08;
      break;
    case ch("n"):
      c.value = ch("\n");
      break;
    case ch("r"):
      c.value = ch("\r");
      break;
    case ch("t"):
      c.value = ch("\t");
      break;
    default: {
      const cc = glob[globIndex.value];
      c.value = cc;
    }
  }
}

/** Byte length of the codepoint at `bytes[idx]`; see [`decode_rune_at`]. */
export function runeLenAt(bytes: Uint8Array, idx: usize): u8 {
  "use inline";
  return decodeRuneAt(bytes, idx)[1];
}

/** `(codepoint, byte_len)` at `bytes[idx]`, which need not be valid UTF-8 (a directory entry). */
export function decodeRuneAt(bytes: Uint8Array, idx: usize): [u32, u8] {
  "use inline";
  // Runs per path character: ASCII must not pay for the out-of-line decoder.
  const lead = bytes[idx];
  if (lead < 0x80) return [lead, 1];
  const r = codePointWithReplacement(bytes.subarray(idx));
  return r;
}

/**
 * Unescapes the character if needed
 *
 * Then decodes and returns the character
 *
 * `c` must point to a u32 initialized to `glob[glob_index]`
 * `clen` must point to a u8 initialized to 1
 */
export function getUnicode(c: Ref<u32>, clen: Ref<u8>, glob: Uint8Array, globIndex: Ref<u32>): boolean {
  "use inline";
  if (c.value <= 91 || (c.value >= 93 && c.value <= 0x7f)) return true;
  if (c.value === 92) {
    globIndex.value++;
    if (globIndex.value >= glob.length) return false;
    switch (glob[globIndex.value]) {
      case ch("a"):
        c.value = ch("a");
        break;
      case ch("b"):
        c.value = 0x08;
        break;
      case ch("n"):
        c.value = ch("\n");
        break;
      case ch("r"):
        c.value = ch("\r");
        break;
      case ch("t"):
        c.value = ch("\t");
        break;
      default:
        brk: {
          const [cp, len] = decodeRuneAt(glob, globIndex.value);
          clen.value = len;
          c.value = cp;
          break brk;
        }
    }
  } else {
    const [cp, len] = decodeRuneAt(glob, globIndex.value);
    clen.value = len;
    c.value = cp;
  }
  return true;
}

export function skipGlobstars(glob: Uint8Array, globIndex: Ref<u32>): void {
  "use inline";
  globIndex.value += 2;
  while (globIndex.value + 4 <= glob.length && isText(glob.subarray(globIndex.value, globIndex.value + 4), "/**/")) globIndex.value += 3;
  if (globIndex.value + 3 === glob.length && isText(glob.subarray(globIndex.value, globIndex.value + 3), "/**")) globIndex.value += 3;
  globIndex.value -= 2;
}
