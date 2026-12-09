"use on demand";
import { Buf, charIn, indexOfChar, repeated, stripPrefix, stripPrefixBytes, zeros } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWith,
  endsWithText,
  isAsciiDigit,
  isAsciiLetter,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
} from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, orderOf, unreachable } from "../../rust/core.ts";
import { isAsciiCode } from "../../rust/formatting.ts";
import { isAscii } from "../../rust/highway.ts";
import { divCeil, maxI64, minI64, nextMultipleOf } from "../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, at2, both, positionFrom, with2 } from "../../rust/lists.ts";
import { boxed, defined } from "../../rust/pointers.ts";
import { checkedAbsI64, checkedAddU8, checkedShlU64, isolateLowestOneU64, parseI64 } from "../../rust/rare.ts";
import { Records, searchRecords } from "../../rust/records.ts";
import { beginOnce, endOnce, makeOnce } from "../../rust/threads.ts";
import { Vec, filled, isSameList, pinned, rotate, vecCopied, vecOf } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import {
  Relaxed,
  addressOfElement,
  bitOf,
  catchUp,
  ch,
  clz64,
  copyOver,
  ctz64,
  i64,
  latin1,
  letters,
  popcount64,
  subarray,
  u64,
  wrapU64,
} from "dough";
import { wtf8ByteSequenceLength } from "../bun-core/index.ts";
import { containsChar, indexOfAny, indexOfCharPos, split } from "../bun-core/string/immutable.ts";
import { utf8CodepointWithFffd } from "../bun-core/string/immutable/unicode.ts";
import { filled256Boolean, put8 } from "../common/members.ts";
import { ThrownBool } from "../common/records.ts";
import { newOnce, newOnce2 } from "../model/core/util.ts";

/** Bytes that are always literal in a pattern. */
const IS_PLAIN: Lasting<boolean[]> = [
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  true,
  true,
  true,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  true,
  true,
  true,
  true,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
];

const IS_PLAIN_AT_HAND: Inline<Lasting<boolean[]>, 256> = IS_PLAIN.slice();

/** Bytes that are always literal in a pattern and never end anything. */
const IS_TEXT: Lasting<boolean[]> = [
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  false,
  false,
  false,
  true,
  true,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  false,
  true,
  true,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
];

const IS_TEXT_AT_HAND: Inline<Lasting<boolean[]>, 256> = IS_TEXT.slice();

function smallVecU64s4Masks(self: Pinned<On>): Lasting<Masks[]> {
  return self.masks;
}

/**
 * Result of [`match`](r#match). Two independent bits: whether the path matched
 * (after applying any leading `!` negation), and whether the pattern was negated.
 * Most callers only want `matches()`; the negation bit is for
 * multi-pattern filter loops where a `!pattern` hit is a hard veto.
 */
export class MatchResult implements Value {
  constructor(
    readonly matches: boolean,
    readonly negated: boolean,
  ) {}
}

const MATCH_RESULT_NO: MatchResult = new MatchResult(false, false);

class State implements Value {
  constructor(
    public pathIndex: u32,
    public globIndex: u32,
    readonly wildcard: Inline<Pinned<Wildcard>>,
    readonly globstar: Inline<Pinned<Wildcard>>,
    public seen: Seen,
    /** No `[` at or after this index is closed. */
    public noClassFrom: u32,
    /** What looks like a group at this index isn't one. */
    public notGroupAt: u32,
    /** How the loop has ended. */
    public outcome: Outcome,
  ) {}

  copy(): State {
    return new State(
      this.pathIndex,
      this.globIndex,
      this.wildcard.copy(),
      this.globstar.copy(),
      this.seen,
      this.noClassFrom,
      this.notGroupAt,
      this.outcome,
    );
  }

  become(this: Pinned<State>, other: State): void {
    this.pathIndex = other.pathIndex;
    this.globIndex = other.globIndex;
    this.wildcard.become(other.wildcard);
    this.globstar.become(other.globstar);
    this.seen = other.seen;
    this.noClassFrom = other.noClassFrom;
    this.notGroupAt = other.notGroupAt;
    this.outcome = other.outcome;
  }

  static at(globIndex: u32, pathIndex: u32, seen: Seen): State {
    "use inline";
    return new State(
      pathIndex,
      globIndex,
      Wildcard.default(),
      /* globstar */ Wildcard.default(),
      seen,
      /* noClassFrom */ 0xffffffff,
      /* notGroupAt */ 0xffffffff,
      Outcome.No,
    );
  }

  /** Goes back to the last `*` or `**`. Returns false if there's none that can take more. */
  goesBack(this: Pinned<State>, path: Bytes): boolean {
    "use inline";
    const can = this.wildcard.pathIndex > 0 && this.wildcard.pathIndex <= path.length;
    if (can) this.backtrack();
    return can;
  }

  backtrack(this: Pinned<State>): void {
    "use inline";
    this.pathIndex = this.wildcard.pathIndex;
    this.globIndex = this.wildcard.globIndex;
  }

  skipToSeparator(this: Pinned<State>, path: Bytes, isEndInvalid: boolean, isWindows: boolean): void {
    "use inline";
    if (this.pathIndex === path.length) {
      this.wildcard.pathIndex = (this.wildcard.pathIndex + 1) >>> 0;
      this.globstar.become(this.wildcard);
      return;
    }
    let pathIndex: u32 = this.pathIndex;
    while (pathIndex < path.length) {
      const it = path[pathIndex];
      if (!!(it === ch("/") || (isWindows && it === ch("\\")))) break;
      pathIndex = (pathIndex + 1) >>> 0;
    }
    if (isEndInvalid || pathIndex !== path.length) pathIndex = (pathIndex + 1) >>> 0;
    this.wildcard.pathIndex = pathIndex;
    this.globstar.become(this.wildcard);
  }
}

class Wildcard implements Value {
  constructor(
    public globIndex: u32,
    public pathIndex: u32,
  ) {}

  copy(): Wildcard {
    return new Wildcard(this.globIndex, this.pathIndex);
  }

  become(this: Pinned<Wildcard>, other: Wildcard): void {
    this.globIndex = other.globIndex;
    this.pathIndex = other.pathIndex;
  }

  static default(): Wildcard {
    return new Wildcard(0, 0);
  }
}

/**
 * This function checks returns a boolean value if the pathname `path` matches
 * the pattern `glob`.
 *
 * The supported pattern syntax for `glob` is:
 *
 * "?"
 *     Matches any single character.
 * "*"
 *     Matches zero or more characters, except for path separators ('/' or '\').
 * "**"
 *     Matches zero or more characters, including path separators.
 *     Must match a complete path segment, i.e. followed by a path separator or
 *     at the end of the pattern.
 * "[ab]"
 *     Matches one of the characters contained in the brackets.
 *     Character ranges (e.g. "[a-z]") are also supported.
 *     Use "[!ab]" or "[^ab]" to match any character *except* those contained
 *     in the brackets.
 * "{a,b}"
 *     Match one of the patterns contained in the braces.
 *     Any of the wildcards listed above can be used in the sub patterns.
 * "{1..3}", "{a..e}", "{1..9..2}", "{01..10}"
 *     Matches any number or letter in the range. A third value is the step.
 *     If either bound has a leading zero, every number is zero-padded to the
 *     width of the longer bound.
 * "?(a|b)"
 *     Matches zero or one of the patterns.
 * "*(a|b)"
 *     Matches zero or more of the patterns.
 * "+(a|b)"
 *     Matches one or more of the patterns.
 * "@(a|b)"
 *     Matches exactly one of the patterns.
 * "!(a|b)"
 *     Matches anything within a path segment except the patterns.
 * "!"
 *     Negates the result when at the start of the pattern, unless a "(" follows.
 *     Multiple "!" characters negate the pattern multiple times.
 * "\"
 *     Used to escape any of the special characters above.
 *
 * Parentheses without a "?*+@!" prefix are literal, and so is an unclosed "[",
 * "{" or "(".
 *
 * Groups can nest to any depth. Matching takes `O(glob.len() * path.len())` time and
 * a constant amount of stack. See `Program`.
 */
export function match(glob: Bytes, path: Bytes): MatchResult {
  return matchOn(glob, path);
}

/**
 * [`match`](r#match) with an explicit platform. With `WINDOWS`, `\` in `path` is also a separator.
 * Use `matchOn::<false>` for text that isn't a file path and for paths already normalized to `/`.
 */
export function matchOn(glob: Bytes, path: Bytes): MatchResult {
  return matchFromFirstByte(glob, null, path, newMode(Dots.Match));
}

/** How wildcards treat path segments that start with `.`. */
export const enum Dots {
  /** Like any other segment. */
  Match,
  /** Wildcards don't match the segments `.` and `..`. This is `dot: true` in minimatch and picomatch. */
  SkipTraversal,
  /** Wildcards also don't match a `.` at the start of a segment. This is `dot: false` in minimatch and picomatch. */
  Hide,
}

/** `matchOn` for a pattern that is matched against many paths. `shape` must be `Shape.of(glob)`. */
export function matchPrepared(glob: Bytes, shape: Pinned<Shape>, path: Bytes, dots: Dots): MatchResult {
  return matchFromFirstByte(glob, shape, path, newMode(dots));
}

/** This is at the call site. Most paths that a pattern is asked about differ from it in the first byte. */
function matchFromFirstByte(glob: Bytes, shape: Pinned<Shape> | null, path: Bytes, mode: Dots): MatchResult {
  "use inline";
  if (glob.length === 0) return new MatchResult(path.length === 0, false);
  const first = glob[0];
  const isPlain2 = IS_PLAIN_AT_HAND[first];
  if (isPlain2 && !(path.length > 0 && path[0] === first)) return MATCH_RESULT_NO;
  // An escaped character that stands for itself is as good as a literal.
  if (shape !== null) {
    const uses = shape.usesAt[0];
    // From now on a `Walk` decides.
    if (uses === SHAPE_WALKS) {
      if (first === ch("\\")) {
        let ch2 = first === ch("\\");
        if (ch2) {
          if (1 < glob.length) {
            const it = glob[1];
            ch2 =
              !(path.length > 0 && path[0] === it) &&
              !(it === 98 || it === 110 || it === 114 || it === 116 || it === 47 || it === 92 || it >= 128);
          } else {
            ch2 = false;
          }
        }
        if (ch2) return MATCH_RESULT_NO;
      }
      return matchWarm(glob, shape, path, mode);
    }
    shape.count(glob, uses);
  }
  if (isPlain2) return matchLiteral(glob, shape, path, mode);
  switch (first) {
    case ch("\\"): {
      let ch2 = first === ch("\\");
      if (ch2) {
        if (1 < glob.length) {
          const it = glob[1];
          ch2 =
            !(path.length > 0 && path[0] === it) &&
            !(it === 98 || it === 110 || it === 114 || it === 116 || it === 47 || it === 92 || it >= 128);
        } else {
          ch2 = false;
        }
      }
      if (ch2) return MATCH_RESULT_NO;
      break;
    }
    case ch("*"):
      if (1 < glob.length && glob[1] === ch("*") && isGlobstarBeforeText(glob, 0, 0))
        return matchAfterGlobstar(glob, shape, path, Start.of(mode));
      if (1 < glob.length && (glob[1] === ch("?") || glob[1] === ch("[")) && isLastStar(glob, 0))
        return matchLastStar(glob, shape, path, Start.of(mode));
      return matchMore(glob, shape, path, Start.of(mode), null);
    case ch("!"):
      return matchNegated(glob, shape, path, mode);
  }
  if (first === ch("\\") || first === ch("?") || first === ch("[") || first >= 128) return matchEscapesAtStart(glob, shape, path, mode);
  switch (first) {
    case ch("{"):
      return matchChoices(glob, shape, path, Start.of(mode));
  }
  return matchMore(glob, shape, path, Start.of(mode), null);
}

/** Matches a pattern that was written out for one alternative of a group. */
function matchWritten(pattern: Bytes, text: Bytes, mode: Dots): boolean {
  "use noinline";
  return matchFromFirstByte(pattern, null, text, mode).matches;
}

function newMode(dots: Dots): Dots {
  return modeOn(dots, false);
}

function modeOn(dots: Dots, isWindows: boolean): Dots {
  return dots;
}

function modeIsWindows(self: Dots): boolean {
  return false;
}

/** Where the loop starts. */
class Start implements Value {
  constructor(
    /** Index of the pattern after the leading `!`s. */
    readonly globStart: u32,
    /** Indexes of the pattern and of the path after what has been taken. */
    readonly globIndex: u32,
    readonly pathIndex: u32,
    readonly seen: Seen,
    readonly mode: Dots,
  ) {}

  withGlobIndex(value: u32): Start {
    "use inline";
    return new Start(this.globStart, /* globIndex */ value, this.pathIndex, this.seen, this.mode);
  }

  withPathIndex(value: u32): Start {
    "use inline";
    return new Start(this.globStart, this.globIndex, /* pathIndex */ value, this.seen, this.mode);
  }

  withSeen(value: Seen): Start {
    "use inline";
    return new Start(this.globStart, this.globIndex, this.pathIndex, /* seen */ value, this.mode);
  }

  static of(mode: Dots): Start {
    "use inline";
    return new Start(/* globStart */ 0, /* globIndex */ 0, /* pathIndex */ 0, Seen.OnlyRegular, mode);
  }
}

/** Takes the literal bytes that the pattern starts with. They need nothing of what follows. */
function matchLiteral(glob: Bytes, shape: Pinned<Shape> | null, path: Bytes, mode: Dots): MatchResult {
  "use noinline";
  const isWindows = modeIsWindows(mode);
  let taken: usize = 0;
  for (;;) {
    if (taken >= glob.length) break;
    const wanted = glob[taken];
    done: {
      if (taken < path.length) {
        const found = path[taken];
        if (IS_PLAIN_AT_HAND[wanted]) {
          if (found !== wanted) return MATCH_RESULT_NO;
          break done;
        }
      }
      done2: {
        if (taken < path.length) {
          const found = path[taken];
          if (wanted === ch("/")) {
            if (!isSeparator(found, isWindows)) return MATCH_RESULT_NO;
            break done2;
          }
        }
        if (taken >= path.length && (IS_PLAIN_AT_HAND[wanted] || wanted === ch("/"))) return MATCH_RESULT_NO;
        break;
      }
    }
    taken++;
  }
  if (taken === glob.length) return new MatchResult(taken === path.length, false);
  const base = Start.of(mode);
  const start = new Start(base.globStart, /* globIndex */ taken >>> 0, /* pathIndex */ taken >>> 0, base.seen, base.mode);
  if (isGlobstarBeforeText(glob, 0, taken)) return matchAfterGlobstar(glob, shape, path, start);
  if (glob[taken] === ch("{")) return matchChoices(glob, shape, path, start);
  if (isLastStar(glob, taken)) return matchLastStar(glob, shape, path, start);
  const item = glob[taken];
  if (item === 92 || item === 63 || item === 91 || item >= 128) return matchEscapes(glob, shape, path, start);
  return matchMore(glob, shape, path, start, null);
}

/** There's a `** /` at `index` that is a whole segment, and a literal or a `{` after it. */
function isGlobstarBeforeText(glob: Bytes, globStart: usize, index: usize): boolean {
  "use inline";
  const x = cut(glob, index);
  const x2 = x.length >= 4 && x[0] === ch("*") && x[1] === ch("*") && x[2] === ch("/") && (IS_TEXT_AT_HAND[x[3]] || x[3] === ch("{"));
  return x2 && (index === globStart || glob[index - 1] === ch("/"));
}

/**
 * How far `tail` goes on with segments that are a literal, or a group like `{a,b}` of literals, and that end with a `/`.
 * Also returns where the literal after them ends, and whether there was a group.
 */
function plainSegments(tail: Bytes): [usize, usize, boolean] {
  "use inline";
  let end: usize = 0;
  let at: usize = 0;
  let hasGroup: boolean = false;
  for (;;) {
    const at2 = at;
    if (at2 < tail.length && tail[at2] === ch("{")) {
      let commas: i32 = 0;
      for (;;) {
        const first = at + 1;
        at = first;
        for (;;) {
          if (!(at < tail.length && IS_TEXT_AT_HAND[tail[at]])) break;
          at++;
        }
        if (at < tail.length && tail[at] === ch(",") && at > first) {
          commas = (commas + 1) | 0;
        } else {
          if (at < tail.length && tail[at] === ch("}") && at > first && commas > 0) break;
          return [end, end, hasGroup];
        }
      }
      at++;
      if (!(at < tail.length && tail[at] === ch("/"))) return [end, end, hasGroup];
      hasGroup = true;
    } else {
      const first = at;
      for (;;) {
        if (!(at < tail.length && IS_TEXT_AT_HAND[tail[at]])) break;
        at++;
      }
      if (at === first || holdsFor(at, at2 => !(at2 < tail.length && tail[at2] === ch("/")))) return [end, at, hasGroup];
    }
    at++;
    end = at;
  }
}

/** Returns how much of `text` the `plainSegments` `wanted` take, if it starts with them. */
function takePlainSegments(wanted: Bytes, text: Bytes, isWindows: boolean): usize | null {
  "use inline";
  let at: usize = 0;
  let taken: usize = 0;
  for (;;) {
    const at2 = at;
    if (at2 >= wanted.length) break;
    const ch_ = wanted[at2];
    if (ch_ !== ch("{")) {
      if (taken >= text.length) return null;
      const found = text[taken];
      if (found !== ch_ && !(ch_ === ch("/") && isSeparator(found, isWindows))) return null;
      at++;
      taken++;
      continue;
    }
    // The alternative that is the whole segment.
    for (;;) {
      at++;
      let len: usize = 0;
      while (IS_TEXT_AT_HAND[wanted[at]]) {
        const at2 = taken + len;
        if (!(at2 < text.length && text[at2] === wanted[at])) break;
        at++;
        len++;
      }
      const fits = !IS_TEXT_AT_HAND[wanted[at]] && holdsFor(taken + len, at => at < text.length && isSeparator(text[at], isWindows));
      while ((fits && wanted[at] !== ch("}")) || IS_TEXT_AT_HAND[wanted[at]]) at++;
      if (fits) {
        taken += len;
        break;
      }
      if (wanted[at] === ch("}")) return null;
    }
    at++;
  }
  return taken;
}

/**
 * `start` is at a `** /`. As long as `plainSegments` and a `**` follow, like in `** /node_modules/**`, the first place in the path
 * where they are is as good as any other. Literals up to the end of the pattern are how the path has to end.
 */
function matchAfterGlobstar(glob: Bytes, shape: Pinned<Shape> | null, path: Bytes, start: Start): MatchResult {
  "use noinline";
  const isWindows = modeIsWindows(start.mode);
  let matched: boolean;
  for (;;) {
    const tail = cut(glob, start.globIndex + 3);
    const rest = cut(path, start.pathIndex);
    if (start.mode !== Dots.Match) return matchMore(glob, shape, path, start, null);
    const [segments, literal, hasGroup]: [usize, usize, boolean] = plainSegments(tail);
    if (literal === tail.length && literal > segments && !hasGroup) {
      const before: usize | null = rest.length >= literal ? rest.length - literal : null;
      matched =
        before !== null &&
        takePlainSegments(tail, cut(rest, before), isWindows) !== null &&
        (before === 0 || isSeparator(rest[before - 1], isWindows));
      break;
    }
    const holds =
      segments === 0 ||
      holdsFor(
        cut(tail, segments),
        it => !(isText(it, "**") || (it.length >= 3 && it[0] === ch("*") && it[1] === ch("*") && it[2] === ch("/"))),
      );
    if (holds) return matchMore(glob, shape, path, start, null);
    let from: usize = 0;
    let taken: usize | null;
    for (;;) {
      const taken2 = takePlainSegments(cut(tail, 0, segments), cut(rest, from), isWindows);
      if (taken2 !== null) {
        taken = from + taken2;
        break;
      }
      for (;;) {
        if (from >= rest.length) break;
        if (isSeparator(rest[from], isWindows)) break;
        from++;
      }
      if (from === rest.length) {
        taken = null;
        break;
      }
      from++;
    }
    if (taken === null) {
      matched = false;
      break;
    }
    if (tail.length === segments + 2) {
      matched = true;
      break;
    }
    start = start.withGlobIndex((start.globIndex + ((3 + (segments >>> 0)) >>> 0)) >>> 0);
    start = start.withPathIndex((start.pathIndex + (taken >>> 0)) >>> 0);
    if (hasGroup) start = start.withSeen(Seen.Choice);
  }
  const negated = start.globStart % 2 === 1;
  return new MatchResult(matched !== negated, negated);
}

/**
 * There's a `*` at `index` and no literal after it, which the loop would be fast with. The pattern doesn't end like one that has
 * another `*` or a group.
 */
function isLastStar(glob: Bytes, index: usize): boolean {
  "use inline";
  const x = cut(glob, index);
  if (x.length === 1 && x[0] === ch("*")) return true;
  if (x.length >= 2 && x[0] === ch("*") && (x[1] === ch("?") || x[1] === ch("["))) {
    const item = glob[glob.length - 1];
    return !(item === 125 || item === 41 || item === 42);
  }
  return false;
}

/** `start` is at a `*`. If every token after it takes one character, they take the end of the path, and the `*` takes what's before. */
function matchLastStar(glob: Bytes, shape: Pinned<Shape> | null, path: Bytes, start: Start): MatchResult {
  "use noinline";
  let at: usize = start.globIndex + 1;
  let width: usize = 0;
  let isFixed: boolean = start.mode === Dots.Match && start.seen === Seen.OnlyRegular;
  while (isFixed) {
    const at2 = at;
    if (at2 >= glob.length) break;
    const ch_ = glob[at2];
    let x: usize;
    matched: {
      if (IS_PLAIN_AT_HAND[ch_]) {
        x = at + 1;
        break matched;
      }
      switch (ch_) {
        case ch("?"): {
          const at2 = at + 1;
          if (!(at2 < glob.length && glob[at2] === ch("("))) {
            x = at + 1;
            break matched;
          }
          break;
        }
        case ch("\\"): {
          const at2 = at + 1;
          if (at2 < glob.length) {
            const it = glob[at2];
            if (it < 128 && it !== ch("/")) {
              x = at + 2;
              break matched;
            }
          }
          break;
        }
        case ch("["): {
          const globAsciiClass = asciiClass(glob, at, 0, false);
          if (globAsciiClass !== null) {
            const close = globAsciiClass[1];
            x = close + 1;
            break matched;
          }
          break;
        }
      }
      isFixed = false;
      x = at;
    }
    at = x;
    width++;
  }
  const rest = cut(path, start.pathIndex);
  const before = Math.max(rest.length - width, 0);
  if (!isFixed || !isAscii(cut(rest, before))) return matchMore(glob, shape, path, start, null);
  const isWindows = modeIsWindows(start.mode);
  const fits = rest.length >= width && !anyFrom(0, before, i => isSeparator(rest[i], isWindows));
  if (!fits || width === 0) {
    const negated = start.globStart % 2 === 1;
    return new MatchResult(fits !== negated, negated);
  }
  start = start.withGlobIndex((start.globIndex + 1) >>> 0);
  start = start.withPathIndex((start.pathIndex + (before >>> 0)) >>> 0);
  return matchEscapes(glob, shape, path, start);
}

/**
 * `start` is at a `{`. If all that the pattern has from there on is that group, literals, `*` and `**`, each alternative with
 * what follows the group is a pattern of its own. Returns whether one of them matches the rest of the path.
 */
function matchBranches(glob: Bytes, path: Bytes, start: Start): boolean | null {
  "use noinline";
  const open = start.globIndex;
  const startsSegment = open === start.globStart || glob[open - 1] === ch("/");
  // Where the alternatives end.
  const ends: Lasting<usize[]> = [0, 0, 0, 0];
  let count: usize = 0;
  let close: usize = 0;
  let endsWithGlobstar: boolean = false;
  let at: usize = open + 1;
  for (;;) {
    const at2 = at;
    if (at2 >= glob.length) break;
    const ch_ = glob[at2];
    if (!IS_TEXT_AT_HAND[ch_] && ch_ !== ch("/")) {
      const isInside = close === 0;
      matched: {
        switch (ch_) {
          case ch(","):
          case ch("}"):
            if (isInside) {
              if (count >= 4) return null;
              ends[count] = at;
              count++;
              if (ch_ === ch("}")) close = at;
              break matched;
            }
            break;
          case ch("*"): {
            const at2 = at + 1;
            if (at2 < glob.length && glob[at2] === ch("*")) {
              // It has to be a whole segment once it's written out.
              const before = glob[at - 1];
              const isFirst = isInside && (at - 1 === open || before === ch(","));
              if (before !== ch("/") && !(isFirst && startsSegment)) return null;
              at++;
              const at3 = at + 1;
              if (!(at3 >= glob.length || (at3 < glob.length && glob[at3] === ch("/")))) {
                if (at3 < glob.length && (glob[at3] === ch(",") || glob[at3] === ch("}")) && isInside) endsWithGlobstar = true;
                else return null;
              }
              break matched;
            }
            break matched;
          }
        }
        return null;
      }
    }
    at++;
  }
  const after = cut(glob, close + 1);
  if (
    count < 2 ||
    close === 0 ||
    (after.length > 0 && after[0] === ch("*")) ||
    (endsWithGlobstar && !(after.length === 0 || (after.length > 0 && after[0] === 47)))
  )
    return null;
  const rest = cut(path, start.pathIndex);
  const mode = modeOn(Dots.Match, modeIsWindows(start.mode));
  const written = zeros(64);
  let from: usize = open + 1;
  let matched: boolean = false;
  const to = count;
  for (let i = 0; i < to; i++) {
    const toEnd = ends[i];
    const alternative = cut(glob, from, toEnd);
    from = toEnd + 1;
    // Most alternatives start with a literal that the path doesn't go on with.
    if (alternative.length > 0) {
      const first = alternative[0];
      if (IS_PLAIN_AT_HAND[first] && !(rest.length > 0 && rest[0] === first)) continue;
    }
    let pattern = alternative;
    if (after.length !== 0) {
      const to = alternative.length + after.length;
      if (to > 64) return null;
      const it = cut(written, 0, to);
      const count = alternative.length;
      const count2 = count + after.length;
      const count3 = Math.min(it.length, count2);
      for (let i2 = 0; i2 < count3; i2++) {
        const from2 = i2 < count ? alternative[i2] : after[i2 - count];
        it[i2] = from2;
      }
      pattern = it;
    }
    // That has a rule of its own.
    if (endsWithText(pattern, "**/*")) return null;
    if (matchWritten(pattern, rest, mode)) {
      matched = true;
      break;
    }
  }
  return matched;
}

/** `start` is at a `{`. Takes groups that are for `takePlainChoice`, and the literals between them. */
function matchChoices(glob: Bytes, shape: Pinned<Shape> | null, path: Bytes, start: Start): MatchResult {
  "use noinline";
  const isWindows = modeIsWindows(start.mode);
  const negated = start.globStart % 2 === 1;
  if (start.mode !== Dots.Match) return matchMore(glob, shape, path, start, null);
  for (;;) {
    // One like `{src/**,lib/**}` isn't for that.
    const taken = endsWithText(glob, "*}")
      ? null
      : takePlainChoice(glob, start.globIndex, path, start.pathIndex, isWindows, Pending.Nothing);
    if (taken !== null && taken.kind === TakenKind.To) {
      const { first: globIndex, second: pathIndex } = taken;
      start = start.withGlobIndex(globIndex);
      start = start.withPathIndex(pathIndex);
      start = start.withSeen(Seen.Choice);
    } else {
      if (taken !== null && taken.kind === TakenKind.Nothing) return new MatchResult(false !== negated, negated);
      const matched = matchBranches(glob, path, start);
      if (matched !== null) return new MatchResult(matched !== negated, negated);
      if (start.seen === Seen.OnlyRegular) start = start.withSeen(Seen.NoPlainChoice);
      return matchMore(glob, shape, path, start, null);
    }
    const index = start.globIndex;
    const pathIndex = start.pathIndex;
    let at: usize = index;
    let pathIndex2: usize = pathIndex;
    for (;;) {
      if (at >= glob.length) break;
      const wanted = glob[at];
      let isSame: boolean;
      done: {
        if (pathIndex2 < path.length) {
          const found = path[pathIndex2];
          if (IS_PLAIN_AT_HAND[wanted]) {
            isSame = found === wanted;
            break done;
          }
        }
        done2: {
          if (pathIndex2 < path.length) {
            const found = path[pathIndex2];
            if (wanted === ch("/")) {
              isSame = isSeparator(found, isWindows);
              break done2;
            }
          }
          if (pathIndex2 >= path.length && (IS_PLAIN_AT_HAND[wanted] || wanted === ch("/"))) isSame = false;
          else break;
        }
      }
      if (!isSame) return new MatchResult(false !== negated, negated);
      at++;
      pathIndex2++;
    }
    if (at === glob.length) return new MatchResult((pathIndex2 === path.length) !== negated, negated);
    start = start.withGlobIndex(at >>> 0);
    start = start.withPathIndex(pathIndex2 >>> 0);
    if (glob[at] !== ch("{")) {
      if (isGlobstarBeforeText(glob, start.globStart, at)) return matchAfterGlobstar(glob, shape, path, start);
      return matchMore(glob, shape, path, start, null);
    }
  }
}

/** `matchLiteral` for a pattern that starts with `!`. */
function matchNegated(glob: Bytes, shape: Pinned<Shape> | null, path: Bytes, mode: Dots): MatchResult {
  "use noinline";
  const isWindows = modeIsWindows(mode);
  const globStart = negations(glob);
  const negated = globStart % 2 === 1;
  let taken: usize = 0;
  for (;;) {
    const at = globStart + taken;
    if (at >= glob.length) break;
    const wanted = glob[at];
    let isSame: boolean;
    done: {
      if (taken < path.length) {
        const found = path[taken];
        if (IS_PLAIN_AT_HAND[wanted]) {
          isSame = found === wanted;
          break done;
        }
      }
      done2: {
        if (taken < path.length) {
          const found = path[taken];
          if (wanted === ch("/")) {
            isSame = isSeparator(found, isWindows);
            break done2;
          }
        }
        if (taken >= path.length && (IS_PLAIN_AT_HAND[wanted] || wanted === ch("/"))) isSame = false;
        else break;
      }
    }
    if (!isSame) return new MatchResult(negated, negated);
    taken++;
  }
  const at = globStart + taken;
  if (at >= glob.length) return new MatchResult((taken === path.length) !== negated, negated);
  const next = glob[at];
  const base = Start.of(mode);
  const start = new Start(globStart >>> 0, /* globIndex */ (globStart + taken) >>> 0, /* pathIndex */ taken >>> 0, base.seen, base.mode);
  if (isGlobstarBeforeText(glob, globStart, globStart + taken)) return matchAfterGlobstar(glob, shape, path, start);
  if (next === ch("{")) return matchChoices(glob, shape, path, start);
  if (isLastStar(glob, globStart + taken)) return matchLastStar(glob, shape, path, start);
  if (next === 92 || next === 63 || next === 91 || next >= 128) return matchEscapes(glob, shape, path, start);
  return matchMore(glob, shape, path, start, null);
}

/**
 * The same for a pattern that starts with `!`, or has other tokens among those bytes that take one character whatever follows:
 * escapes, `?` and classes.
 */
function matchEscapes(glob: Bytes, shape: Pinned<Shape> | null, path: Bytes, start: Start): MatchResult {
  "use noinline";
  return matchEscapesFrom(glob, shape, path, start, false);
}

/** The same from the start of the pattern, which saves a little. */
function matchEscapesAtStart(glob: Bytes, shape: Pinned<Shape> | null, path: Bytes, mode: Dots): MatchResult {
  "use noinline";
  return matchEscapesFrom(glob, shape, path, Start.of(mode), true);
}

function matchEscapesFrom<IS_AT_START extends Exact<boolean>>(
  glob: Bytes,
  shape: Pinned<Shape> | null,
  path: Bytes,
  start: Start,
  isAtStart: IS_AT_START,
): MatchResult {
  "use inline";
  const isWindows = modeIsWindows(start.mode);
  const dots = start.mode;
  const globStart = glob[0] === ch("!") && !isAtStart ? negations(glob) : 0;
  const negated = globStart % 2 === 1;
  const index = Math.max(globStart, start.globIndex);
  const pathIndex = start.pathIndex;
  let index2: usize = index;
  let pathIndex2: usize = pathIndex;
  let seen = Seen.OnlyRegular;
  let firstClass: usize = USIZE_MAX;
  for (;;) {
    const at = index2;
    if (at >= glob.length) break;
    const wanted = glob[at];
    const at2 = pathIndex2;
    const found: u8 | null = at2 < path.length ? path[at2] : null;
    let isSame2: boolean;
    if (IS_PLAIN_AT_HAND[wanted]) {
      isSame2 = found === wanted;
    } else if (wanted === ch("/")) {
      isSame2 = found !== null && isSeparator(found, isWindows);
    } else if (wanted >= 128) {
      // The loop compares as many bytes as the first one announces. That's the same unless they go on into something else.
      const len = wtf8ByteSequenceLength(wanted);
      const to = index2 + len;
      const bytes: Bytes | null =
        index2 <= to && to <= glob.length ? (!cut(glob, index2, to).some(x => isAsciiCode(x)) ? cut(glob, index2, to) : null) : null;
      if (bytes === null) break;
      index2 += len - 1;
      pathIndex2 += len - 1;
      const from = pathIndex2 + 1 - len;
      const to2 = pathIndex2 + 1;
      isSame2 = from <= to2 && to2 <= path.length && isSame(cut(path, from, to2), bytes);
    } else {
      if (wanted === ch("\\") && holdsFor(index2 + 1, at => at < glob.length && holdsFor(glob[at], it => it < 128 && it !== ch("/")))) {
        const at2 = index2 >>> 0;
        let escaped: u8 = wanted;
        let at3: u32 = at2;
        const ref = new Ref<u8>(escaped);
        const ref2 = new Ref<u32>(at3);
        unescape(ref, glob, ref2);
        escaped = ref.value;
        at3 = ref2.value;
        index2++;
        if (glob[index2] === ch("\\")) seen = Seen.Odd as Seen;
        isSame2 = found === escaped;
      } else {
        if (dots !== Dots.Match || (found !== null && found >= 128)) break;
        if (wanted === ch("?") && holdsFor(index2 + 1, at => !(at < glob.length && glob[at] === ch("(")))) {
          isSame2 = found !== null && !isSeparator(found, isWindows);
        } else {
          done6: {
            if (wanted === ch("[")) {
              const globAsciiClass = asciiClass(glob, index2, found ?? 0, false);
              if (globAsciiClass !== null) {
                const [has, close] = globAsciiClass;
                firstClass = Math.min(firstClass, index2);
                index2 = close;
                isSame2 = has && found !== null;
                break done6;
              }
            }
            break;
          }
        }
      }
    }
    if (!isSame2) return new MatchResult(negated, negated);
    index2++;
    pathIndex2++;
  }
  if (index2 === glob.length) return new MatchResult((pathIndex2 === path.length) !== negated, negated);
  if (firstClass !== USIZE_MAX && !hasRegularClasses(cut(glob, firstClass, index2))) seen = Seen.Odd as Seen;
  const start2 = new Start(globStart >>> 0, index2 >>> 0, pathIndex2 >>> 0, seen, start.mode);
  if (isLastStar(glob, index2)) return matchLastStar(glob, shape, path, start2);
  return matchMore(glob, shape, path, start2, null);
}

/**
 * `matchClass` for an ASCII character and a class that has neither escapes nor characters that aren't ASCII.
 * Returns the result, the index of the `]`, and whether a regular pattern may have the class. Returns `null` for any other class.
 */
function asciiClass<ASKS_IF_REGULAR extends Exact<boolean>>(
  glob: Bytes,
  open: usize,
  c: u8,
  asksIfRegular: ASKS_IF_REGULAR,
): [boolean, usize, boolean] | null {
  "use inline";
  let at: usize = open + 1;
  const at2 = at;
  const negated = at2 < glob.length && (glob[at2] === 94 || glob[at2] === 33);
  at += bitOf(negated);
  const first = at;
  let has: boolean = false;
  let holds = !negated;
  if (holds) holds = !(at < glob.length && glob[at] === ch("("));
  let isRegular = holds;
  for (;;) {
    const at2 = at;
    if (at2 >= glob.length) return null;
    const low = glob[at2];
    if (low === ch("]") && at > first) return [has !== negated, at, isRegular];
    if (low === ch("\\") || low >= 128) return null;
    {
      const at2 = at + 1;
      if (at2 < glob.length && glob[at2] === ch("-")) {
        const at3 = at + 2;
        if (at3 < glob.length) {
          const high = glob[at3];
          if (high !== ch("]")) {
            if (high === ch("\\") || high >= 128) return null;
            has ||= low <= c && c <= high;
            if (asksIfRegular) isRegular &&= !(low <= ch("/") && ch("/") <= high) && !(low <= ch("\\") && ch("\\") <= high);
            at += 3;
            continue;
          }
        }
      }
      has ||= low === c;
      if (asksIfRegular) isRegular &&= low !== ch("/");
      at++;
    }
  }
}

/** `tokens` are tokens that `matchEscapes` has taken. Returns whether a regular pattern may have the classes among them. */
function hasRegularClasses(tokens: Bytes): boolean {
  "use noinline";
  let at: usize = 0;
  for (;;) {
    if (at >= tokens.length) break;
    const ch_ = tokens[at];
    let x: usize;
    if (ch_ === ch("\\")) {
      x = at + 2;
    } else if (ch_ === ch("[")) {
      const tokensAsciiClass = asciiClass(tokens, at, 0, true);
      if (tokensAsciiClass !== null && tokensAsciiClass[2]) {
        const close = tokensAsciiClass[1];
        x = close + 1;
      } else {
        return false;
      }
    } else {
      x = at + 1;
    }
    at = x;
  }
  return true;
}

/** Result of `Cache.answer`. */
const enum Answer {
  Yes,
  No,
  /** A step is missing. */
  Unknown,
  /** The cache has no steps for bytes that aren't ASCII. */
  NotAscii,
}

/** Matches a pattern that has been matched often. This is where such a pattern spends its time. */
function matchWarm(glob: Bytes, shape: Pinned<Shape>, path: Bytes, mode: Dots): MatchResult {
  "use noinline";
  const isWindows = modeIsWindows(mode);
  const parsed = shape.parsed(glob);
  const negated = parsed.top % 2 === 1;
  const text = parsed.text;
  if (text !== null) {
    let isSame2: boolean;
    if (isWindows) {
      let holds = text.length === path.length;
      if (holds) {
        const count = Math.min(text.length, path.length);
        holds = allFrom(0, count, i => {
          const wanted = text[i];
          const found = path[i];
          return wanted === found || (wanted === ch("/") && found === ch("\\"));
        });
      }
      isSame2 = holds;
    } else {
      isSame2 = isSame(text, path);
    }
    return new MatchResult(isSame2 !== negated, negated);
  }
  let isAscii2: boolean = true;
  const first = parsed.takeFront(glob, parsed.top, path, isWindows);
  if (first === null) return new MatchResult(false !== negated, negated);
  const program = parsed.programAt[0];
  const cache = program !== null ? program.warmCache(isWindows) : null;
  if (cache !== null) {
    const answer = mode === Dots.Match ? cache.answer(cut(path, first)) : cache.answerWithoutDots(path, first);
    switch (answer) {
      case Answer.Yes:
        return new MatchResult(true !== negated, negated);
      case Answer.No:
        return new MatchResult(false !== negated, negated);
      case Answer.Unknown:
        break;
      default:
        isAscii2 = false;
        break;
    }
  }
  const walked = isAscii2 || path.length >= PROGRAM_IS_LONG ? matchAtOnce(glob, parsed.top, shape, path, mode, isWindows) : null;
  if (walked !== null) return new MatchResult(walked !== negated, negated);
  // On those bytes the loop is faster.
  const base = Start.of(mode);
  const start = new Start(/* globStart */ parsed.top, /* globIndex */ parsed.top, base.pathIndex, base.seen, base.mode);
  return matchMore(glob, shape, path, start, null);
}

/** With `resumed`, only runs the loop from that state on, and leaves the state and the outcome there. See `matchSlowly`. */
function matchMore(glob: Bytes, shape: Pinned<Shape> | null, path: Bytes, start: Start, resumed: Pinned<State> | null): MatchResult {
  "use noinline";
  const globStart = start.globStart;
  const isWindows = modeIsWindows(start.mode);
  const dots = start.mode;
  const negated = globStart % 2 === 1;
  let state: Pinned<State> = State.at(start.globIndex, start.pathIndex, start.seen);
  if (resumed !== null) {
    state = resumed.copy();
  } else if (path.length >= PROGRAM_IS_LONG) {
    const matched = matchAtOnce(glob, globStart, shape, path, dots, isWindows);
    if (matched !== null) return new MatchResult(matched !== negated, negated);
  }
  const outcome = run(glob, globStart, path, dots, state, isWindows, false);
  if (resumed !== null) {
    state.outcome = outcome;
    resumed.become(state);
    return MATCH_RESULT_NO;
  }
  let matched: boolean;
  if (outcome === Outcome.No) {
    matched = false;
  } else if (outcome === Outcome.Yes && dots === Dots.Match) {
    matched = true;
  } else {
    state.outcome = outcome as Outcome;
    // A first match keeps nothing.
    matched = matchSlowly(
      glob,
      globStart,
      shape !== null && (shape.usesAt[0] > 1 || path.length >= PROGRAM_IS_LONG || shape.knownAt[0] !== null) ? shape : null,
      path,
      start.mode,
      state,
    );
  }
  // The loop and a walk have to agree wherever the loop finds every match.
  return new MatchResult(matched !== negated, negated);
}

/**
 * Matches with a `Walk` if that's the faster way: the pattern has been matched often, or the path is long, so that a cache pays
 * off at once.
 */
function matchAtOnce(
  glob: Bytes,
  globStart: u32,
  shape: Pinned<Shape> | null,
  path: Bytes,
  dots: Dots,
  isWindows: boolean,
): boolean | null {
  "use noinline";
  const groups = pinned(Groups.new(shape));
  const parsed = groups.parsed(glob);
  const walks = parsed.mayWalk(dots);
  return walks ? matchGroups(glob, globStart, path, parsed, dots, shape !== null, isWindows) : null;
}

/** Goes on where the loop has stopped. What's found out about the pattern is kept in `shape`. */
function matchSlowly(glob: Bytes, globStart: u32, shape: Pinned<Shape> | null, path: Bytes, mode: Dots, state: Pinned<State>): boolean {
  "use cold";
  let state2: Pinned<State> = state.copy();
  const isWindows = modeIsWindows(mode);
  const groups = pinned(Groups.new(shape));
  let isStrict: boolean = false;
  const base = Start.of(mode);
  const start = new Start(globStart, base.globIndex, base.pathIndex, base.seen, base.mode);
  outer: for (;;) {
    switch (state2.outcome) {
      case Outcome.No:
        return false;
      case Outcome.Yes:
        // The loop ignores the rules for dot segments. Rerun with them only if the path has such a segment.
        if (isStrict || mode === Dots.Match || !hasClosedSegmentOn(path, mode, isWindows)) return true;
        isStrict = true;
        state2 = State.at(globStart, 0, state2.seen);
        break;
      case Outcome.Odd:
        if (!groups.parsed(glob).isRegular) break outer;
        state2.seen = Seen.Odd;
        break;
      case Outcome.Unclosed:
        state2.noClassFrom = state2.globIndex;
        break;
      default: {
        const at: At = new At(isStrict, state2.seen);
        const index = state2.globIndex;
        const pathIndex = state2.pathIndex;
        const tried = tryGroup(glob, index, path, pathIndex, at, groups, isWindows);
        // Once the pattern has been read, the loop doesn't take anything for a `Choice` by itself.
        if (groups.isParsed()) state2.seen = Seen.Odd as Seen;
        if (tried === null) {
          state2.notGroupAt = state2.globIndex;
        } else {
          if (tried !== null && tried.kind === TriedKind.IsGroup) break outer;
          if (tried !== null && tried.kind === TriedKind.Failed) {
            if (!state2.goesBack(path)) return false;
          } else if (tried !== null && tried.kind === TriedKind.Took) {
            const { first: globIndex, second: pathIndex } = tried;
            state2.globIndex = globIndex;
            state2.pathIndex = pathIndex;
          } else if (tried !== null && tried.kind === TriedKind.TookSegment) {
            const { first: globIndex, second: pathIndex } = tried;
            // A `*` before the group was part of the segment.
            state2.globIndex = globIndex;
            state2.pathIndex = pathIndex;
            state2.wildcard.become(state2.globstar);
            state2.seen = Seen.Choice;
          } else {
            state2.wildcard.become(state2.globstar);
            state2.seen = Seen.Choice;
            if (!state2.goesBack(path)) return false;
          }
        }
        break;
      }
    }
    if (isStrict) state2.outcome = runStrictly(glob, globStart, path, mode, state2, isWindows);
    else matchMore(glob, null, path, start, state2);
  }
  const isKept = groups.prepared !== null;
  return matchGroups(glob, globStart, path, groups.parsed(glob), mode, isKept, isWindows);
}

/** Matches with a `Walk` instead of the loop. With `isKept`, what's found out about the pattern stays with `parsed`. */
function matchGroups(
  glob: Bytes,
  globStart: u32,
  path: Bytes,
  parsed: Pinned<Parsed>,
  dots: Dots,
  isKept: boolean,
  isWindows: boolean,
): boolean {
  "use noinline";
  // Most paths that don't match differ in their first bytes, which a walk from the end would see last.
  const afterFront = parsed.takeFront(glob, globStart, path, isWindows);
  if (afterFront === null) return false;
  if (parsed.firstGroup !== 0xffffffff && !parsed.mayStartAt(parsed.firstGroup, glob, path, afterFront)) return false;
  // Before a long walk, it's worth looking a little further.
  if (path.length >= PROGRAM_IS_LONG && !parsed.mayPassFirstGroup(glob, path, afterFront)) return false;
  let unkept: Pinned<Program> | null = null;
  let program: Pinned<Program>;
  if (isKept) {
    makeOnce(parsed.programAt, 0, () => {
      const program = pinned(Program.new());
      program.read(glob, parsed, parsed.frontEnd);
      if (!parsed.hasGroup || parsed.isMatchedOften) program.walksAt[0] = PROGRAM_CACHES_AFTER;
      return program;
    });
    program = parsed.programAt[0]!;
  } else {
    unkept = Program.new();
    unkept.read(glob, parsed, parsed.frontEnd);
    program = unkept;
  }
  const dots2 = dots !== Dots.Match && hasClosedSegmentOn(path, dots, isWindows) ? dots : Dots.Match;
  const cache = program.cache(glob, isWindows, path.length);
  if (cache !== null) return cache.matches(program, glob, path, afterFront, dots2);
  return program.on(glob, path, afterFront, isWindows, dots2).walk();
}

/** Returns true if `path` has a `.` or `..` segment or, with `Dots.Hide`, a segment that starts with `.`. */
export function hasClosedSegment(path: Bytes, dots: Dots): boolean {
  return hasClosedSegmentOn(path, dots, false);
}

function hasClosedSegmentOn(path: Bytes, dots: Dots, isWindows: boolean): boolean {
  "use noinline";
  let from: usize = 0;
  for (;;) {
    const dot = indexOfCharPos(path, ch("."), from);
    if (dot === null) break;
    if (isClosedSegmentAt(path, dot >>> 0, dots, isWindows)) return true;
    from = dot + 1;
  }
  return false;
}

/**
 * Returns true if no wildcard may match at `index`. That's the case inside or right after a `.` or `..` segment and,
 * with `Dots.Hide`, at the start of a segment that starts with `.`.
 */
function isClosedSegmentAt(path: Bytes, index: u32, dots: Dots, isWindows: boolean): boolean {
  const holds =
    dots === Dots.Hide &&
    index < path.length &&
    path[index] === ch(".") &&
    (index === 0 || holdsFor(path[index - 1], c => c === ch("/") || (isWindows && c === ch("\\"))));
  if (holds) return true;
  const count = Math.min(index, 2);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    if (path[index - 1 - i] !== ch(".")) break;
    count2++;
  }
  const start = index - count2;
  const count3 = Math.min(path.length - start, 3);
  let count4 = 0;
  for (let i = 0; i < count3; i++) {
    if (path[start + i] !== ch(".")) break;
    count4++;
  }
  if (!((start === 0 || holdsFor(path[start - 1], c => c === ch("/") || (isWindows && c === ch("\\")))) && (count4 === 1 || count4 === 2)))
    return false;
  const at = start + count4;
  return at >= path.length || holdsFor(path[at], c => c === ch("/") || (isWindows && c === ch("\\")));
}

function runStrictly(glob: Bytes, globStart: u32, path: Bytes, dots: Dots, state: Pinned<State>, isWindows: boolean): Outcome {
  "use cold";
  return run(glob, globStart, path, dots, state, isWindows, true);
}

/**
 * After the last `** /` of a pattern, `tail` is what's left of the pattern and `rest` what's left of the path. If `tail` matches as
 * many segments as it has itself, returns where in `rest` it has to start, or `null` if `rest` has fewer segments.
 * Returns `Err` if it can't tell.
 */
function lastSegments(tail: Bytes, rest: Bytes, isWindows: boolean): usize | null | undefined {
  "use noinline";
  // `**/*` has a rule of its own.
  if (isText(tail, "*")) return undefined;
  let slashes: i32 = 0;
  // How many `{` and `(` are open.
  let braces: u32 = 0;
  let parentheses: u32 = 0;
  let at: usize = 0;
  for (;;) {
    if (at >= tail.length) break;
    const ch_ = tail[at];
    at++;
    if (IS_TEXT_AT_HAND[ch_]) continue;
    switch (ch_) {
      case ch("/"):
        if ((braces + parentheses) >>> 0 > 0) return undefined;
        slashes = (slashes + 1) | 0;
        continue;
      case ch("{"):
        braces = (braces + 1) >>> 0;
        continue;
      case ch("("):
        parentheses = (parentheses + 1) >>> 0;
        continue;
      case ch("}"):
        braces = Math.max(braces - 1, 0);
        continue;
      case ch(")"):
        parentheses = Math.max(parentheses - 1, 0);
        continue;
      case ch("*"):
        if (at < tail.length && tail[at] === ch("*")) return undefined;
        break;
      case ch("["): {
        const class_ = AsciiClass.read(tail, at - 1);
        if (class_ !== null && class_.isRegular(tail, at - 1)) at = class_.end;
        else return undefined;
        continue;
      }
      case ch("\\"):
        if ((at < tail.length && (tail[at] === ch("/") || tail[at] === ch("\\") || tail[at] >= 128)) || at >= tail.length) return undefined;
        at++;
        continue;
    }
    if (ch_ >= 128) return undefined;
  }
  for (let i = rest.length - 1; i >= 0; i--) {
    const found = rest[i];
    if (found === ch("/") || (isWindows && found === ch("\\"))) {
      if (slashes === 0) return i + 1;
      slashes = (slashes - 1) | 0;
    }
  }
  return slashes === 0 ? 0 : null;
}

/** How `run` ends. */
const enum Outcome {
  No,
  Yes,
  /** It's at a group that isn't a `Choice`. */
  Group,
  /** It has taken a `Choice`, and is at a token that a regular pattern may not have. */
  Odd,
  /** It's at a `[` that isn't closed. */
  Unclosed,
}

/**
 * The loop for patterns without groups, and for groups that are a `Choice`. It keeps one `*` and one `**` to go back to.
 * `globStart` is the index where the pattern starts. `STRICT` applies the rules for dot segments (see `matchSlowly`).
 */
function run<STRICT extends Exact<boolean>>(
  glob: Bytes,
  globStart: u32,
  path: Bytes,
  dots: Dots,
  state: Pinned<State>,
  isWindows: boolean,
  strict: STRICT,
): Outcome {
  "use inline";
  const { noClassFrom, notGroupAt } = state;
  // Stops at the current token.
  const kept = Kept.NOTHING();
  while (state.globIndex < glob.length || state.pathIndex < path.length) {
    if (state.globIndex < glob.length) {
      block: {
        const ch_ = glob[state.globIndex];
        if (IS_PLAIN_AT_HAND[ch_]) {
          // All the literal bytes that follow, in a loop of their own.
          const index = state.globIndex;
          const pathIndex = state.pathIndex;
          let at: usize = index as usize;
          let pathIndex2: usize = pathIndex as usize;
          for (;;) {
            if (at >= glob.length) break;
            const wanted = glob[at];
            if (!IS_PLAIN_AT_HAND[wanted]) break;
            if (!(pathIndex2 < path.length && path[pathIndex2] === wanted)) break block;
            at++;
            pathIndex2++;
          }
          state.globIndex = at >>> 0;
          state.pathIndex = pathIndex2 >>> 0;
          continue;
        }
        // A `*` before a literal goes to the next place in this segment where that occurs, and takes it.
        if (!strict && ch_ === ch("*")) {
          const at = state.globIndex + 1;
          if (at < glob.length) {
            const wanted = glob[at];
            if (IS_TEXT_AT_HAND[wanted]) {
              let index: usize = state.pathIndex;
              for (;;) {
                if (index >= path.length) break;
                const found = path[index];
                if (found === wanted) break;
                if (!!(found === ch("/") || (isWindows && found === ch("\\")))) break;
                index++;
              }
              if (index < path.length) {
                if (path[index] === wanted) {
                  state.wildcard.globIndex = state.globIndex;
                  state.wildcard.pathIndex = ((index >>> 0) + 1) >>> 0;
                  state.globIndex = (state.globIndex + 2) >>> 0;
                  state.pathIndex = ((index >>> 0) + 1) >>> 0;
                  continue;
                }
              }
              if (index < path.length) {
                state.wildcard.become(state.globstar);
                break block;
              }
              return Outcome.No;
            }
          }
        }
        // A `*` before a `/` or at the end of the pattern takes the rest of the segment.
        if (!strict && ch_ === ch("*")) {
          const at = state.globIndex + 1;
          if (at >= glob.length || glob[at] === ch("/")) {
            let index: usize = state.pathIndex;
            for (;;) {
              if (index >= path.length) break;
              const found = path[index];
              if (!!(found === ch("/") || (isWindows && found === ch("\\")))) break;
              index++;
            }
            const isLast = state.globIndex + 1 === glob.length;
            if (index === path.length) {
              if (isLast) return Outcome.Yes;
              return Outcome.No;
            }
            state.wildcard.become(state.globstar);
            if (isLast) break block;
            state.globIndex = (state.globIndex + 2) >>> 0;
            state.pathIndex = ((index >>> 0) + 1) >>> 0;
            continue;
          }
        }
        // Back at a `**/`: on to the next segment, or to the next one that starts with the literal after it.
        if (
          !strict &&
          ch_ === ch("*") &&
          state.globstar.globIndex === state.globIndex &&
          state.globstar.pathIndex === state.pathIndex &&
          state.pathIndex > 0 &&
          state.pathIndex < path.length
        ) {
          const at = state.globIndex + 3;
          if (at < glob.length) {
            const wanted = glob[at];
            const isLiteral = IS_PLAIN_AT_HAND[wanted] || wanted >= 128;
            let start: usize = state.pathIndex;
            let next: usize;
            for (;;) {
              let end: usize = start;
              for (;;) {
                if (end >= path.length) break;
                const found = path[end];
                if (!!(found === ch("/") || (isWindows && found === ch("\\")))) break;
                end++;
              }
              if (!isLiteral || end >= path.length || path[start] === wanted) {
                next = end + 1;
                break;
              }
              start = end + 1;
            }
            state.globIndex = (state.globIndex + 3) >>> 0;
            state.pathIndex = start >>> 0;
            state.globstar.pathIndex = next >>> 0;
            state.wildcard.become(state.globstar);
            continue;
          }
        }
        // `**` can still match nothing, so it's handled below.
        if (
          strict &&
          (ch_ === 42 || ch_ === 63 || ch_ === 91) &&
          isClosedSegmentAt(path, state.pathIndex, dots, isWindows) &&
          !startsWithText(cut(glob, state.globIndex), "**")
        ) {
          const at = state.globIndex + 1;
          if (!(at < glob.length && glob[at] === ch("("))) break block;
        }
        block2: {
          switch (ch_) {
            case ch("*"): {
              let ch2 = ch_ === ch("{");
              if (!ch2) {
                const at = state.globIndex + 1;
                ch2 = at < glob.length && glob[at] === ch("(");
              }
              if (ch2 && state.globIndex !== notGroupAt) break;
              // `**(a)` is `*` followed by `*(a)`.
              let isGlobstar: boolean = state.globIndex + 1 < glob.length && glob[state.globIndex + 1] === ch("*");
              if (isGlobstar) {
                const at = state.globIndex + 2;
                isGlobstar = !(at < glob.length && glob[at] === ch("("));
              }
              // It's a whole segment of the pattern.
              let isWhole: boolean = false;
              if (isGlobstar) {
                const at = state.globIndex as usize;
                isWhole = at <= globStart || glob[at - 1] === ch("/");
                if (isWhole) {
                  const at2 = at + 2;
                  isWhole = at2 >= glob.length || (at2 < glob.length && glob[at2] === 47);
                }
                if (!isWhole) {
                  if (state.seen === Seen.Choice) return Outcome.Odd;
                  state.seen = Seen.Odd;
                }
                // After this it's the last `**` of `**/**`, which is a whole segment as well.
                const at2 = at + 3;
                if (at2 < glob.length && glob[at2] === ch("*")) {
                  const ref = new Ref<u32>(state.globIndex);
                  skipGlobstars(glob, ref);
                  state.globIndex = ref.value;
                }
                // When the loop gets here for the first time. After an odd token it may have missed a way to get
                // here, and has to go on to the next group as it always did, where a walk takes over.
                if (
                  !strict &&
                  isWhole &&
                  (state.seen as Seen) !== Seen.Odd &&
                  ((state.globstar.pathIndex as u32) === 0 || (state.globstar.globIndex as u32) !== state.globIndex) &&
                  !endsWithText(glob, "**")
                ) {
                  const from = state.globIndex + 3;
                  if (from <= glob.length) {
                    const tail = cut(glob, from);
                    const start = lastSegments(tail, cut(path, state.pathIndex), isWindows);
                    if (start !== undefined) {
                      if (start === null) return Outcome.No;
                      state.globIndex = (state.globIndex + 3) >>> 0;
                      state.pathIndex = (state.pathIndex + (start >>> 0)) >>> 0;
                      state.wildcard.become(Wildcard.default());
                      state.globstar.become(Wildcard.default());
                      continue;
                    }
                  }
                }
              }
              const isClosed = strict && isClosedSegmentAt(path, state.pathIndex, dots, isWindows);
              const before = pinned(state.wildcard.copy());
              // False if the group after the wildcard can't start where the wildcard stops.
              let canStart: boolean = true;
              // Skip ahead to the next place in this segment where the literal after the `*` occurs.
              // A `**` that isn't a whole segment is like a `*`.
              done2: {
                if (!isGlobstar || !isWhole) {
                  const at = state.globIndex + 1 + bitOf(isGlobstar);
                  if (at < glob.length) {
                    const wanted = glob[at];
                    if (IS_PLAIN_AT_HAND[wanted]) {
                      for (;;) {
                        const at = state.pathIndex;
                        if (at >= path.length) break;
                        const found = path[at];
                        if (found === wanted) break;
                        if (!!(found === ch("/") || (isWindows && found === ch("\\")))) break;
                        state.pathIndex = (state.pathIndex + 1) >>> 0;
                      }
                      break done2;
                    }
                  }
                }
                let holds = !isGlobstar;
                if (holds) {
                  const at = state.globIndex + 1;
                  holds = at >= glob.length || (glob[at] === ch("/") && dots === Dots.Match);
                }
                if (holds) {
                  // A `*` at the end of the pattern or before a `/` takes the rest of the segment.
                  for (;;) {
                    const at = state.pathIndex;
                    if (at >= path.length) break;
                    const found = path[at];
                    if (!!(found === ch("/") || (isWindows && found === ch("\\")))) break;
                    state.pathIndex = (state.pathIndex + 1) >>> 0;
                  }
                } else if (!isGlobstar) {
                  const skipped = skipAhead(
                    glob,
                    (state.globIndex + 1) >>> 0,
                    path,
                    state.pathIndex,
                    (dots as Dots) === Dots.Match,
                    before.pathIndex === 0 || before.globIndex !== state.globIndex,
                    state.seen === Seen.Odd,
                    kept,
                    isWindows,
                  );
                  state.pathIndex = skipped.pathIndex;
                  canStart = skipped.canStart;
                }
              }
              state.wildcard.globIndex = state.globIndex;
              state.wildcard.pathIndex = (state.pathIndex + (state.pathIndex < path.length ? runeLenAt(path, state.pathIndex) : 1)) >>> 0;
              let inGlobstar: boolean = false;
              if (isGlobstar) {
                state.globIndex = (state.globIndex + 2) >>> 0;
                const isEndInvalid = state.globIndex < glob.length;
                // FIXME: explain this bug fix
                if (isEndInvalid && state.pathIndex === path.length && glob.length - state.globIndex === 2) {
                  const it = glob[state.globIndex];
                  if ((it === ch("/") || (isWindows && it === ch("\\"))) && glob[state.globIndex + 1] === ch("*")) continue;
                }
                if (
                  isWhole ||
                  ((Math.max(state.globIndex - globStart, 0) < 3 || glob[state.globIndex - 3] === ch("/")) &&
                    (!isEndInvalid || glob[state.globIndex] === ch("/")))
                ) {
                  if (isEndInvalid) state.globIndex = (state.globIndex + 1) >>> 0;
                  // A trailing `**` matches the rest of the path.
                  if (!strict && !isEndInvalid) return Outcome.Yes;
                  // skip to separator
                  state.skipToSeparator(path, isEndInvalid, isWindows);
                  inGlobstar = true;
                  // Skip segments that don't start with the literal after `**/`.
                  if (!strict) {
                    const at = state.globIndex;
                    if (at < glob.length) {
                      const wanted = glob[at];
                      if (IS_PLAIN_AT_HAND[wanted] || wanted >= 128) {
                        for (;;) {
                          const at = state.pathIndex;
                          if (at >= path.length) break;
                          if (path[at] === wanted) break;
                          if (state.wildcard.pathIndex > path.length) break;
                          state.pathIndex = state.wildcard.pathIndex;
                          state.wildcard.pathIndex = (state.wildcard.pathIndex + 1) >>> 0;
                          state.skipToSeparator(path, isEndInvalid, isWindows);
                        }
                      }
                    }
                  }
                  if (isClosed) {
                    state.wildcard.pathIndex = 0;
                    state.globstar.become(state.wildcard);
                  }
                }
              } else {
                state.globIndex = (state.globIndex + 1) >>> 0;
              }
              if (isClosed && !inGlobstar) {
                state.wildcard.become(before);
                break block;
              }
              if (!inGlobstar && state.pathIndex < path.length) {
                const it = path[state.pathIndex];
                if (it === ch("/") || (isWindows && it === ch("\\"))) state.wildcard.become(state.globstar);
              }
              if (!canStart) break block;
              continue;
            }
            case ch("?"): {
              let ch2 = ch_ === ch("{");
              if (!ch2) {
                const at = state.globIndex + 1;
                ch2 = at < glob.length && glob[at] === ch("(");
              }
              if (ch2 && state.globIndex !== notGroupAt) break;
              if (state.pathIndex < path.length) {
                const it = path[state.pathIndex];
                if (!(it === ch("/") || (isWindows && it === ch("\\")))) {
                  state.globIndex = (state.globIndex + 1) >>> 0;
                  state.pathIndex = (state.pathIndex + runeLenAt(path, state.pathIndex)) >>> 0;
                  continue;
                }
                break block;
              }
              break block2;
            }
            case ch("+"):
            case ch("@"):
            case ch("!"):
            case ch("{"): {
              let ch2 = ch_ === ch("{");
              if (!ch2) {
                const at = state.globIndex + 1;
                ch2 = at < glob.length && glob[at] === ch("(");
              }
              if (ch2 && state.globIndex !== notGroupAt) break;
              break block2;
            }
            case ch("["):
              if (state.globIndex < noClassFrom) {
                if (state.pathIndex < path.length) {
                  // source unicode char to match against the target + its byte length in `path`
                  const [c, len]: [u32, u8] = decodeRuneAt(path, state.pathIndex);
                  // The first time, it isn't worth it to keep anything.
                  let class_: [boolean, u32] | null;
                  let isRegular: boolean;
                  done4: {
                    if (kept.classSeenAt !== state.globIndex && c < 128) {
                      const globAsciiClass = asciiClass(glob, state.globIndex, c & 255, true);
                      if (globAsciiClass !== null) {
                        const [has, close, globAsciiClassIsRegular] = globAsciiClass;
                        kept.classSeenAt = state.globIndex;
                        class_ = [has, ((close >>> 0) + 1) >>> 0];
                        isRegular = globAsciiClassIsRegular;
                        break done4;
                      }
                    }
                    const keptClass = kept.classAt(glob, state.globIndex);
                    const class2: [boolean, u32] | null =
                      keptClass !== null ? [keptClass.has(c), keptClass.end] : classHasAt(glob, state.globIndex, c);
                    const isKept = kept.classIndex === state.globIndex;
                    class_ = class2;
                    isRegular = isKept && kept.isRegularClass;
                  }
                  if (class_ === null) {
                    // The loop is at a token that a regular pattern may not have.
                    if (state.seen === Seen.Choice) return Outcome.Odd;
                    state.seen = Seen.Odd;
                    return Outcome.Unclosed;
                  }
                  const [has, end] = class_;
                  // An unclosed `[` is literal.
                  if (!isRegular) {
                    if (state.seen === Seen.Choice) return Outcome.Odd;
                    state.seen = Seen.Odd;
                  }
                  if (!has) break block;
                  state.globIndex = end;
                  state.pathIndex = (state.pathIndex + len) >>> 0;
                  continue;
                }
                if (state.seen === Seen.Choice) return Outcome.Odd;
                state.seen = Seen.Odd;
                break block2;
              }
              break block2;
            default:
              break block2;
          }
          if (!strict) {
            const seen = state.seen;
            if (!(seen === Seen.Odd || seen === Seen.NoPlainChoice) && !(kept.layout.open === state.globIndex && kept.layout.hasStar)) {
              const taken = takePlainChoice(
                glob,
                state.globIndex,
                path,
                state.pathIndex,
                isWindows,
                state.wildcard.pathIndex === 0
                  ? Pending.Nothing
                  : state.wildcard.pathIndex === state.globstar.pathIndex
                    ? Pending.Globstar
                    : (state.wildcard.globIndex + 1) >>> 0 === state.globIndex
                      ? Pending.StarBefore
                      : Pending.Star,
              );
              if (taken !== null) {
                state.seen = Seen.Choice;
                if (taken.kind === TakenKind.To) {
                  const { first: globIndex, second: pathIndex } = taken;
                  state.globIndex = globIndex;
                  state.pathIndex = pathIndex;
                  continue;
                }
                break block;
              }
            }
          }
          if (state.seen === Seen.NoPlainChoice) state.seen = Seen.OnlyRegular as Seen;
          if (!strict && (state.seen as Seen) !== Seen.Odd) {
            const ref = new Ref<Layout>(kept.layout);
            const written = matchWrittenOut(
              glob,
              state.globIndex,
              new Text(path, state.pathIndex, /* isCommitted */ (state.wildcard.pathIndex as u32) === 0, isWindows),
              ref,
            );
            kept.layout = ref.value;
            if (written !== null) {
              state.seen = Seen.Choice;
              // A `*` before the group was part of the segment.
              state.wildcard.become(state.globstar);
              if (!written.isMatch) break block;
              state.globIndex = written.globIndex;
              state.pathIndex = written.pathIndex;
              continue;
            }
          }
          return Outcome.Group;
        }
        if (state.pathIndex < path.length) {
          if (ch_ === ch("\\")) {
            const at = state.globIndex + 1;
            if (at >= glob.length || glob[at] === ch("\\")) {
              if ((state.seen as Seen) === Seen.Choice) return Outcome.Odd;
              state.seen = Seen.Odd;
            }
          }
          let cc: u8 = ch_ as u8;
          const ref = new Ref<u8>(cc);
          const ref2 = new Ref<u32>(state.globIndex);
          unescape(ref, glob, ref2);
          cc = ref.value;
          state.globIndex = ref2.value;
          const ccLen = wtf8ByteSequenceLength(cc);
          let isMatch: boolean;
          if (cc === ch("/")) {
            const it = path[state.pathIndex];
            isMatch = it === ch("/") || (isWindows && it === ch("\\"));
          } else if (ccLen > 1) {
            const pi = state.pathIndex as usize;
            const gi = state.globIndex as usize;
            isMatch =
              pi + ccLen <= path.length && gi + ccLen <= glob.length && isSame(cut(path, pi, pi + ccLen), cut(glob, gi, gi + ccLen));
          } else {
            isMatch = path[state.pathIndex] === cc;
          }
          if (isMatch) {
            state.globIndex = (state.globIndex + ccLen) >>> 0;
            state.pathIndex = (state.pathIndex + ccLen) >>> 0;
            if (cc === ch("/")) state.wildcard.become(state.globstar);
            continue;
          }
        }
      }
    }
    if (state.goesBack(path)) continue;
    return Outcome.No;
  }
  return Outcome.Yes;
}

/**
 * Matches `c` against the class that starts at `open`. Returns the result and the index after the `]`,
 * or `null` if the class isn't closed.
 */
function matchClass(glob: Bytes, open: u32, c: u32): [boolean, u32] | null {
  "use inline";
  let globIndex: u32 = (open + 1) >>> 0;
  let negated: boolean = false;
  if (globIndex < glob.length && (glob[globIndex] === ch("^") || glob[globIndex] === ch("!"))) {
    negated = true;
    globIndex = (globIndex + 1) >>> 0;
  }
  let first: boolean = true;
  let isMatch: boolean = false;
  while (globIndex < glob.length && (first || glob[globIndex] !== ch("]"))) {
    // Get low ( ͡° ͜ʖ ͡°), and unescape it
    let low: u32 = glob[globIndex];
    let lowLen: u8 = 1;
    const ref = new Ref<u32>(low);
    const ref2 = new Ref<u8>(lowLen);
    const ref3 = new Ref<u32>(globIndex);
    const result = getUnicode(ref, ref2, glob, ref3);
    low = ref.value;
    lowLen = ref2.value;
    globIndex = ref3.value;
    if (!result) return null;
    // skip past the target char
    globIndex = (globIndex + lowLen) >>> 0;
    let high: u32;
    if (globIndex + 1 < glob.length && glob[globIndex] === ch("-") && glob[globIndex + 1] !== ch("]")) {
      globIndex = (globIndex + 1) >>> 0;
      let globHigh: u32 = glob[globIndex];
      let highLen: u8 = 1;
      const ref = new Ref<u32>(globHigh);
      const ref2 = new Ref<u8>(highLen);
      const ref3 = new Ref<u32>(globIndex);
      const unicode = getUnicode(ref, ref2, glob, ref3);
      globHigh = ref.value;
      highLen = ref2.value;
      globIndex = ref3.value;
      if (!unicode) return null;
      globIndex = (globIndex + highLen) >>> 0;
      high = globHigh;
    } else {
      high = low;
    }
    if (low <= c && c <= high) isMatch = true;
    first = false;
  }
  if (globIndex >= glob.length) return null;
  return [isMatch !== negated, (globIndex + 1) >>> 0];
}

/**
 * Returns the index after the `]` of the class that starts at `open`, and whether the class can match `/` or `\`.
 * Returns `null` if it isn't closed.
 */
function classShape(glob: Bytes, open: usize): [usize, boolean] | null {
  "use inline";
  // Most classes are a few letters.
  let at: usize = open + 1;
  for (;;) {
    if (at >= glob.length) break;
    const ch_ = glob[at];
    if (!!(ch_ === 94 || ch_ === 33 || ch_ === 92 || ch_ === 45 || ch_ === 47 || ch_ >= 128)) break;
    if (ch_ === ch("]") && at > open + 1) return [at + 1, false];
    at++;
  }
  return classShapeSlowly(glob, open);
}

function classShapeSlowly(glob: Bytes, open: usize): [usize, boolean] | null {
  "use cold";
  const end = classEnd(glob, open);
  if (end === null) return null;
  return [end, classHas(glob, open >>> 0, ch("/")) === true || classHas(glob, open >>> 0, ch("\\")) === true];
}

function classHasAt(glob: Bytes, open: u32, c: u32): [boolean, u32] | null {
  "use noinline";
  return matchClass(glob, open, c);
}

/** `matchClass` for callers outside the loop. */
function classHas(glob: Bytes, open: u32, c: u32): boolean | null {
  "use inline";
  const hasAt = classHasAt(glob, open, c);
  return hasAt !== null ? hasAt[0] : null;
}

/** Counts the leading `!`s that negate the result. */
export function negations(glob: Bytes): usize {
  "use inline";
  let count = 0;
  for (const item of glob) {
    if (item !== ch("!")) break;
    count++;
  }
  // The `!` of `!(a)` starts a group.
  return count - bitOf(count > 0 && count < glob.length && glob[count] === ch("("));
}

/** One token of a pattern. */
export const enum TokenKind {
  /** A literal byte. */
  Literal,
  /** `\` and the escaped byte. */
  Escape,
  /** `?` */
  Any,
  /** `*` */
  Star,
  /** `**`, even where it isn't a whole segment. */
  Globstar,
  /** `[ab]` */
  Class,
  /** `{a,b}` or `@(a|b)`. `first` is the index where its first alternative starts. */
  Group,
}
export type Token =
  | { readonly kind: TokenKind.Literal }
  | { readonly kind: TokenKind.Escape }
  | { readonly kind: TokenKind.Any }
  | { readonly kind: TokenKind.Star }
  | { readonly kind: TokenKind.Globstar }
  | { readonly kind: TokenKind.Class }
  | { readonly kind: TokenKind.Group; readonly first: usize };

/** Returns the token that starts at `at` and the index after it. `shape` must be `Shape.of(glob)`. */
export function tokenAt(glob: Bytes, at: usize, shape: Pinned<Shape>): [Token, usize] {
  const at2 = at + 1;
  const next = at2 < glob.length ? glob[at2] : null;
  const item = glob[at];
  switch (item) {
    case ch("?"):
    case ch("*"):
    case ch("+"):
    case ch("@"):
    case ch("!"):
      if (next === ch("(")) {
        const f = (first: usize): [Token, usize] | null => {
          const shape2 = shape.parsed(glob);
          const groupAt = shape2.groupAt(first >>> 0);
          if (groupAt === null) return null;
          const close = shape2.alternatives.room[groupAt].close;
          return [{ kind: TokenKind.Group, first }, close + 1];
        };
        const group = f(at + 2);
        if (group !== null) return group;
        break;
      }
      break;
  }
  switch (glob[at]) {
    case ch("\\"):
      if (at + 1 < glob.length) return [{ kind: TokenKind.Escape }, at + 2];
      break;
    case ch("?"):
      return [{ kind: TokenKind.Any }, at + 1];
    case ch("*"):
      if (next === ch("*")) {
        const at2 = at + 2;
        if (!(at2 < glob.length && glob[at2] === ch("("))) return [{ kind: TokenKind.Globstar }, at + 2];
      }
      return [{ kind: TokenKind.Star }, at + 1];
    case ch("["): {
      const end = classEnd(glob, at);
      if (end !== null) return [{ kind: TokenKind.Class }, end];
      return [{ kind: TokenKind.Literal }, at + 1];
    }
    case ch("{"): {
      const f = (first: usize): [Token, usize] | null => {
        const shape2 = shape.parsed(glob);
        const groupAt = shape2.groupAt(first >>> 0);
        if (groupAt === null) return null;
        const close = shape2.alternatives.room[groupAt].close;
        return [{ kind: TokenKind.Group, first }, close + 1];
      };
      return f(at + 1) ?? [{ kind: TokenKind.Literal }, at + 1];
    }
  }
  return [{ kind: TokenKind.Literal }, at + 1];
}

/** Returns the index after the `]` of the class that starts at `open`, or `null` if it isn't closed. */
export function classEnd(glob: Bytes, open: usize): usize | null {
  let at: usize = open + 1;
  const at2 = at;
  at += bitOf(at2 < glob.length && (glob[at2] === 94 || glob[at2] === 33));
  let isFirst: boolean = true;
  for (;;) {
    if (!isFirst) {
      const at2 = at;
      if (at2 >= glob.length) return null;
      if (glob[at2] === ch("]")) break;
    }
    if (at >= glob.length) return null;
    const f = (at: usize): usize | null => {
      const at2 = at + bitOf(at < glob.length && glob[at] === ch("\\"));
      if (at2 >= glob.length) return null;
      return at2 + runeLenAt(glob, at2);
    };
    const atF = f(at);
    if (atF === null) return null;
    at = atF;
    const at2 = at;
    if (at2 < glob.length && glob[at2] === ch("-")) {
      const at3 = at + 1;
      if (at3 < glob.length && glob[at3] !== ch("]")) {
        const f2 = (at: usize): usize | null => {
          const at10 = at + bitOf(at < glob.length && glob[at] === ch("\\"));
          if (at10 >= glob.length) return null;
          return at10 + runeLenAt(glob, at10);
        };
        const x = f2(at + 1);
        if (x === null) return null;
        at = x;
      }
    }
    isFirst = false;
  }
  return at + 1;
}

/** What the loop has seen of a pattern whose groups it hasn't read. See `Groups.parsed`. */
const enum Seen {
  /** Only tokens that a regular pattern has. See `Parsed.isRegular`. */
  OnlyRegular,
  /** A class, an escape, or a `**` that isn't a whole segment: the pattern may not be regular. */
  Odd,
  /**
   * Only regular tokens, and a group that it took for a `Choice`. That's right if the pattern is regular. It's also right
   * if the loop fails or ends before it sees anything odd: what it hasn't seen doesn't matter then.
   */
  Choice,
  /** Only regular tokens, and `takePlainChoice` has already said that the group where the loop starts isn't for it. */
  NoPlainChoice,
}

/** What a match has found out about the groups of its pattern. */
class Groups implements Value {
  constructor(
    /** What's found out about the pattern is kept here, if the caller passed a shape in and this isn't its first match. */
    public prepared: Pinned<Shape> | null,
    public unprepared: Pinned<Parsed> | null,
    public unpreparedSegment: Gc<Ref<Segment>> | null | undefined,
  ) {}

  static new(prepared: Pinned<Shape> | null): Groups {
    return new Groups(prepared, null, undefined);
  }

  isParsed(this: Pinned<Groups>): boolean {
    return this.unprepared !== null || (this.prepared !== null && this.prepared.parsedSoFar() !== null);
  }

  /**
   * Returns the segment of the pattern that `index` is in, read by itself, if it's a `Segment` as far as that shows without
   * reading the whole pattern. All the loop has seen before `index` are regular tokens and `Choice`s.
   * Only one such segment is kept per pattern.
   */
  segmentAt(this: Pinned<Groups>, glob: Bytes, index: u32): Segment | null {
    const read = (): Gc<Ref<Segment>> | null => Segment.of(glob, index);
    const shape = this.prepared;
    let it: Gc<Ref<Segment>> | null;
    if (shape !== null) {
      const known = shape.getKnown();
      if (known.segmentAt[0] === undefined) {
        const turn = beginOnce(addressOfElement(known.segmentAt, 0));
        try {
          if (known.segmentAt[0] === undefined) {
            known.segmentAt[0] = undefined as Gc<Ref<Segment>> | null | undefined;
            known.segmentAt[0] = read();
          }
        } finally {
          endOnce(turn);
        }
      }
      catchUp();
      it = defined(known.segmentAt[0]);
    } else {
      if (this.unpreparedSegment === undefined) this.unpreparedSegment = read();
      it = defined(this.unpreparedSegment);
    }
    if (it !== null) {
      const it2 = it.value;
      return it2.start <= index && index < it2.end ? it.value : null;
    }
    return null;
  }

  /** The pattern's groups. They are read when the loop gets to something that it can't judge by itself. */
  parsed(this: Pinned<Groups>, glob: Bytes): Pinned<Parsed> {
    "use inline";
    const { prepared: shape, unprepared: parsed } = this;
    if (shape !== null) return shape.parsed(glob);
    if (shape === null && parsed !== null) return parsed;
    if (shape !== null) unreachable();
    this.unprepared = Parsed.new();
    const parsed2 = this.unprepared;
    parsed2.read(glob);
    return parsed2;
  }
}

/** Result of `tryGroup`. */
const enum TriedKind {
  /** It's a group that the loop can't handle. */
  IsGroup,
  Failed,
  /** The group is a `Choice` and matched. Go on at this pattern index and this path index. */
  Took,
  /** The same for the whole segment of the pattern that the group is in. See `Segment`. */
  TookSegment,
  FailedSegment,
}
type Tried =
  | { readonly kind: TriedKind.IsGroup }
  | { readonly kind: TriedKind.Failed }
  | { readonly kind: TriedKind.Took; readonly first: u32; readonly second: u32 }
  | { readonly kind: TriedKind.TookSegment; readonly first: u32; readonly second: u32 }
  | { readonly kind: TriedKind.FailedSegment };

/**
 * Whether the loop can match a group like a literal. It can if the group is `{a,b}` or `@(a|b)`, has two or more alternatives,
 * all of them plain literals, and at any place in the path either fails or takes a number of bytes that is known beforehand.
 * `?(a)` counts as `@(a|)`.
 * The pattern has to be regular, see `Parsed.isRegular`. The loop for dot segments doesn't do this: `{.,a}` can start a
 * segment that a later `**` may not cross.
 */
const enum Choice {
  No,
  /** All alternatives have the same length, which isn't 0. */
  OneLength,
  /** A `/` follows the group, so it takes the rest of the segment. */
  RestOfSegment,
  /** The pattern ends with the group, so it takes the rest of the path. */
  RestOfPath,
}

/** Where the loop is when it asks `tryGroup`. */
class At implements Value {
  constructor(
    /** It applies the rules for dot segments. */
    readonly isStrict: boolean,
    readonly seen: Seen,
  ) {}
}

/**
 * Looks at the group that starts at `index`, which the loop hasn't taken for a `Choice`.
 * Returns `null` if no group starts there.
 */
function tryGroup(glob: Bytes, index: u32, path: Bytes, pathIndex: u32, at: At, groups: Pinned<Groups>, isWindows: boolean): Tried | null {
  "use cold";
  // As long as the pattern looks regular, the loop goes on without reading all of it.
  if (!at.isStrict && at.seen !== Seen.Odd && !groups.isParsed()) {
    // The segment of the path that the loop is in.
    const before = cut(path, 0, pathIndex);
    const after = cut(path, pathIndex);
    const x = before.length;
    let count = 0;
    for (let i = before.length - 1; i >= 0; i--) {
      const it = before[i];
      if (!!(it === ch("/") || (isWindows && it === ch("\\")))) break;
      count++;
    }
    const from = x - count;
    const beforeX = before.length;
    let count2 = 0;
    for (const item of after) {
      if (!!(item === ch("/") || (isWindows && item === ch("\\")))) break;
      count2++;
    }
    const to = beforeX + count2;
    const it = groups.segmentAt(glob, index);
    if (it !== null) {
      const pattern = cut(glob, it.start, it.end);
      const on = pinned(it.program.on(pattern, cut(path, 0, to), from, isWindows, Dots.Match));
      const found: [boolean, u32] | null = [mayEndWith(pattern, cut(path, from, to)) && on.walk(), it.end];
      if (found !== null) {
        const [isMatch, end] = found;
        return isMatch ? { kind: TriedKind.TookSegment, first: end, second: to >>> 0 } : { kind: TriedKind.FailedSegment };
      }
    }
  }
  const start = (index + (glob[index] === ch("{") ? 1 : 2)) >>> 0;
  const shape = groups.parsed(glob);
  if (at.seen === Seen.Choice && !shape.isRegular) return { kind: TriedKind.IsGroup };
  const first = shape.groupAt(start);
  if (first === null) return null;
  if (at.isStrict || shape.hasGroup) {
    return shape.mayStartAt(first, glob, path, pathIndex) ? { kind: TriedKind.IsGroup } : { kind: TriedKind.Failed };
  }
  const choice = takeChoice(shape.alternatives.all(), first, glob, path, pathIndex, isWindows);
  const tried: Tried = choice !== null ? { kind: TriedKind.Took, first: choice[0], second: choice[1] } : { kind: TriedKind.Failed };
  return tried;
}

/** What `matchWrittenOut` matches on. */
class Text implements Value {
  constructor(
    readonly path: Bytes,
    /** Where the loop is. */
    readonly pathIndex: usize,
    /** The loop has no `*` or `**` to go back to. */
    readonly isCommitted: boolean,
    readonly isWindows: boolean,
  ) {}
}

/**
 * Result of [`matchWrittenOut`]: whether the segment of the pattern that the group is in matches the segment of the path that
 * the loop is in, and the indexes where the two end.
 */
class Written implements Value {
  constructor(
    readonly isMatch: boolean,
    readonly globIndex: u32,
    readonly pathIndex: u32,
  ) {}
}

/** What `matchWrittenOut` has to know about the pattern. The loop keeps this for the last group that it has asked about. */
class Layout implements Value {
  constructor(
    /** Index of the group. */
    readonly open: u32,
    /** Index of its `}`, or 0 if it can't be written out. */
    readonly close: u32,
    /** Where its alternatives end, and how many there are besides the last one. */
    readonly commas: [u32, u32, u32, u32],
    readonly count: u8,
    /** Index where what's written out ends. */
    readonly end: u32,
    /** The group has a `*`, so it's no `Choice`. */
    readonly hasStar: boolean,
  ) {}

  static read(glob: Bytes, open: usize): Layout | null {
    "use inline";
    if (glob[open] !== ch("{")) return null;
    const commas: Lasting<u32[]> = [0, 0, 0, 0];
    let count: usize = 0;
    let close: usize = 0;
    // How many groups are open, which of those have had a `,`, and how many groups there have been.
    let depth: i32 = 1;
    let hasComma: u32 = 0;
    let groups: i32 = 1;
    let hasStar: boolean = false;
    let end: usize = open + 1;
    outer: for (;;) {
      const at = end;
      if (at >= glob.length) break;
      const ch_ = glob[at];
      matched: {
        if (IS_TEXT_AT_HAND[ch_]) break matched;
        if (ch_ >= 128) {
          // The loop compares as many bytes as the first one announces. They must not go on into something else.
          const len = wtf8ByteSequenceLength(ch_);
          const to = end + len;
          if (!(end <= to && to <= glob.length)) return null;
          if (anyFrom(end, to, i => isAsciiCode(glob[i]))) return null;
          end += len - 1;
          break matched;
        }
        switch (ch_) {
          case ch("/"):
            if (depth === 0) break outer;
            return null;
          case ch(","):
            if (depth > 0) {
              hasComma = (hasComma | (1 << depth)) >>> 0;
              if (close === 0 && depth === 1) {
                if (count >= 3) return null;
                commas[count] = end >>> 0;
                count++;
              }
              break matched;
            }
            break;
          case ch("{"):
            if (groups < 3) {
              groups = (groups + 1) | 0;
              depth = (depth + 1) | 0;
              hasComma = (hasComma & ~(1 << depth)) >>> 0;
              break matched;
            }
            break;
          case ch("}"):
            if ((hasComma & (1 << depth)) !== 0) {
              // With one alternative it may be a sequence like `{1..3}`.
              depth = (depth - 1) | 0;
              if (close === 0 && depth === 0) close = end;
              break matched;
            }
            break;
          case ch("*"): {
            hasStar ||= close === 0;
            const at = end + 1;
            if (at < glob.length && glob[at] === ch("*")) return null;
            break matched;
          }
          case ch("?"):
            break matched;
          case ch("["): {
            const shape = classShape(glob, end);
            if (shape === null) return null;
            const [after, mayBeSeparator] = shape;
            if (mayBeSeparator || glob[end + 1] === ch("(")) return null;
            end = after - 1;
            break matched;
          }
        }
        return null;
      }
      end++;
    }
    if (depth > 0) return null;
    commas[count] = close >>> 0;
    return new Layout(open >>> 0, close >>> 0, [commas[0], commas[1], commas[2], commas[3]], count & 255, end >>> 0, hasStar);
  }
}

const LAYOUT_NONE: Layout = new Layout(
  /* open */ 0xffffffff,
  /* close */ 0,
  /* commas */ [0, 0, 0, 0],
  /* count */ 0,
  /* end */ 0,
  /* hasStar */ false,
);

/**
 * Matches without a [`Program`]: writes the pattern out once for each alternative of the group at `open`, and matches that.
 * It writes out the segment that the group is in, which has to be a `Segment`. Returns `null` unless that is short and has few
 * groups and alternatives, which makes this the cheaper way.
 */
function matchWrittenOut(glob: Bytes, open: usize, text: Text, layout: Ref<Layout>): Written | null {
  "use noinline";
  if (layout.value.open !== open >>> 0)
    layout.value =
      Layout.read(glob, open) ??
      new Layout(open >>> 0, /* close */ 0, /* commas */ [0, 0, 0, 0], /* count */ 0, /* end */ 0, /* hasStar */ false);
  const x = layout.value;
  const { commas, count } = x;
  const { close, end } = layout.value;
  if (close === 0) return null;
  // The segment of the path that the loop is in.
  const at = text.pathIndex;
  const left = cut(text.path, 0, at);
  const right = cut(text.path, at);
  // What the loop has taken for good doesn't have to be matched again.
  let start: usize;
  let pathStart: usize;
  if (text.isCommitted) {
    start = open;
    pathStart = left.length;
  } else {
    const from = negations(glob);
    let count = 0;
    for (let i = open - 1; i >= from; i--) {
      if (glob[i] === ch("/")) break;
      count++;
    }
    const x = open - count;
    const leftX = left.length;
    let count2 = 0;
    for (let i = left.length - 1; i >= 0; i--) {
      const it = left[i];
      if (!(it !== ch("/") && !(text.isWindows && it === ch("\\")))) break;
      count2++;
    }
    start = x;
    pathStart = leftX - count2;
  }
  const leftX = left.length;
  let count2 = 0;
  for (const item of right) {
    if (!(item !== ch("/") && !(text.isWindows && item === ch("\\")))) break;
    count2++;
  }
  const pathEnd = leftX + count2;
  const path = cut(text.path, pathStart, pathEnd);
  const before = cut(glob, start, open);
  const after = cut(glob, close + 1, end);
  // An alternative with nothing around it is a pattern as it stands.
  const isWritten = end - start > close + 1 - open;
  const written = zeros(64);
  if (isWritten && end - start > 64) return null;
  if (after.length !== 0 && !mayEndWith(after, path)) return new Written(false, end >>> 0, pathEnd >>> 0);
  // What's after the group stays at the end of the buffer. The rest is written to the left of it.
  const seam = 64 - after.length;
  if (isWritten) written.set(after, seam);
  let from: usize = open + 1;
  const all: Lasting<u32[]> = [commas[0], commas[1], commas[2], commas[3]];
  const to = count + 1;
  for (let i = 0; i < to; i++) {
    const allTo = all[i];
    const alternative = cut(glob, from, allTo);
    from = allTo + 1;
    // Most alternatives start with a literal that the path doesn't go on with.
    if (before.length === 0 && alternative.length > 0) {
      const first = alternative[0];
      if (IS_PLAIN_AT_HAND[first] && !(path.length > 0 && path[0] === first)) continue;
    }
    // Or end with one that the path doesn't end with.
    if (after.length === 0 && alternative.length > 0) {
      const last = alternative[alternative.length - 1];
      if (IS_TEXT_AT_HAND[last] && last !== ch("]") && !(path.length > 0 && path[path.length - 1] === last)) continue;
    }
    let pattern = alternative;
    if (isWritten) {
      const otherSeam = seam - alternative.length;
      written.set(alternative, otherSeam);
      const start = otherSeam - before.length;
      written.set(before, start);
      // Two `*` that come to stand side by side would be a `**`.
      if (
        (seam > start && written[seam - 1] === ch("*") && seam < 64 && written[seam] === ch("*")) ||
        (otherSeam > start && written[otherSeam - 1] === ch("*") && otherSeam < 64 && written[otherSeam] === ch("*"))
      )
        return null;
      pattern = cut(written, start, 64);
    }
    // A leading `!` would mean something else in a pattern of its own.
    if (pattern.length > 0 && pattern[0] === ch("!")) return null;
    const mode = modeOn(Dots.Match, text.isWindows);
    if (matchWritten(pattern, path, mode)) return new Written(true, end >>> 0, pathEnd >>> 0);
  }
  return new Written(false, end >>> 0, pathEnd >>> 0);
}

/** Returns false if `pattern` ends with literal bytes that `text` doesn't end with. */
function mayEndWith(pattern: Bytes, text: Bytes): boolean {
  let count = 0;
  for (let i = pattern.length - 1; i >= 0; i--) {
    const it = pattern[i];
    if (!(IS_TEXT_AT_HAND[it] && it !== ch("]"))) break;
    count++;
  }
  const at = pattern.length - count;
  const before = cut(pattern, 0, at);
  const literal = cut(pattern, at);
  let literal2 = literal;
  // After a `\` the first one stands for something else.
  if (before.length > 0 && before[before.length - 1] === ch("\\") && literal2.length !== 0) literal2 = cut(literal2, 1);
  // A byte that isn't ASCII may stand for a character together with the bytes that follow it.
  if (endsWith(text, literal2)) return true;
  const count2 = Math.min(before.length, 3);
  return anyFrom(0, count2, i => before[before.length - 1 - i] >= 128);
}

/** What tells where a group of literals can start. The loop keeps this for the last group that it has asked about. */
class Firsts implements Value {
  constructor(
    /** Index of the group. */
    public index: u32,
    /** The first byte of each alternative, and how many there are. 0 if there are too many, or if one is empty. */
    public count: u8,
    readonly bytes: Inline<Bytes, 8>,
    /** The length of the longest alternative, if the group ends a segment of the pattern. */
    public longestAtEnd: u32 | null,
  ) {}

  moved(): Firsts {
    return new Firsts(this.index, this.count, this.bytes.slice(), this.longestAtEnd);
  }

  become(this: Pinned<Firsts>, other: Firsts): void {
    this.index = other.index;
    this.count = other.count;
    put8(this.bytes, 0, other.bytes);
    this.longestAtEnd = other.longestAtEnd;
  }

  static NONE(): Pinned<Firsts> {
    return new Firsts(/* index */ 0xffffffff, /* count */ 0, /* bytes */ new Uint8Array(8), /* longestAtEnd */ null);
  }

  read(this: Pinned<Firsts>, glob: Bytes, index: u32): void {
    this.become(new Firsts(index, /* count */ 0, /* bytes */ new Uint8Array(8), /* longestAtEnd */ null));
    // A `{` or `@(` that's followed by plain literals and its closing bracket is a group, whatever the rest of the pattern is.
    const brackets = bracketsAt(glob, index);
    if (brackets === null) return;
    const { first, separator, closer } = brackets;
    if (glob[index] === ch("?")) return;
    let count: usize = 0;
    let hasFirsts: boolean = true;
    let start: usize = first;
    let longest: usize = 0;
    let at: usize = first;
    for (;;) {
      if (at >= glob.length) return;
      const ch_ = glob[at];
      if (ch_ === separator || ch_ === closer) {
        hasFirsts &&= at > start;
        longest = Math.max(longest, at - start);
        if (ch_ === closer) break;
        start = at + 1;
      } else {
        if (!IS_PLAIN_AT_HAND[ch_]) return;
        if (at === start) {
          if (count < 8 && IS_TEXT_AT_HAND[ch_]) this.bytes[count] = ch_;
          else hasFirsts = false;
          count++;
        }
      }
      at++;
    }
    // With one alternative it may be a sequence like `{1..3}`.
    if (start === first) return;
    if (hasFirsts) this.count = count & 255;
    const at2 = at + 1;
    if (at2 >= glob.length || (at2 < glob.length && glob[at2] === 47)) this.longestAtEnd = longest >>> 0;
  }
}

/** After a `*`: returns the first index at or after `pathIndex` where the token at `index` could match, or the end of the segment. */
function skipAhead(
  glob: Bytes,
  index: u32,
  path: Bytes,
  pathIndex: u32,
  ignoresDots: boolean,
  isFirstTime: boolean,
  hasSeenOddToken: boolean,
  kept: Pinned<Kept>,
  isWindows: boolean,
): Skipped {
  "use noinline";
  const next = glob[index];
  if (next === 123 || next === 64 || next === 43) {
    // The loop may have missed a way to get here. It has to get to the group, where a walk takes over.
    if (hasSeenOddToken) return new Skipped(pathIndex, true);
    return skipToStart(glob, index, path, pathIndex, kept.firsts, isWindows);
  }
  let at: usize = pathIndex;
  if (ignoresDots) {
    done2: {
      if (isFirstTime) {
        const width = fixedWidth(cut(glob, index));
        if (width !== null) {
          const [width2, mayTakeSeparator] = width;
          // The `*` takes all but that much of the segment.
          const rest = cut(path, at);
          const len =
            positionFrom(0, rest.length, i => {
              const it = rest[i];
              return it === ch("/") || (isWindows && it === ch("\\"));
            }) ?? rest.length;
          if (isAscii(cut(rest, 0, len)) && (!mayTakeSeparator || len === rest.length)) at += len - Math.min(width2, len);
          break done2;
        }
      }
      if (next >= 128) {
        for (;;) {
          if (at >= path.length) break;
          const found = path[at];
          if (found === next) break;
          if (!!(found === ch("/") || (isWindows && found === ch("\\")))) break;
          at += runeLenAt(path, at);
        }
      } else if (next === ch("[")) {
        const class_ = kept.classAt(glob, index);
        for (;;) {
          if (at >= path.length) break;
          const found = path[at];
          if (!!(found === ch("/") || (isWindows && found === ch("\\")))) break;
          const [c, len]: [u32, u8] = decodeRuneAt(path, at);
          const has = class_ !== null ? class_.has(c) : classHas(glob, index, c);
          if (has !== false) break;
          at += len;
        }
      } else if (next === ch("?")) {
        // The `?`s take as many characters. What's after them says where they can be.
        const rest = cut(glob, index);
        let count = 0;
        for (const item of rest) {
          if (item !== ch("?")) break;
          count++;
        }
        let count2: usize = count;
        const at2 = count2;
        count2 -= bitOf(at2 < rest.length && rest[at2] === ch("("));
        const wanted = count2 < rest.length ? rest[count2] : null;
        if (wanted === null || wanted === ch("/") || IS_PLAIN_AT_HAND[wanted]) {
          for (;;) {
            const to = at + count2;
            if (!(at <= to && to <= path.length)) break;
            const window = cut(path, at, to);
            if (!isAscii(window)) break;
            const it = path[at];
            if (!!(it === ch("/") || (isWindows && it === ch("\\")))) break;
            const at2 = at + count2;
            const found = at2 < path.length ? path[at2] : null;
            const fits =
              (wanted !== null && wanted === ch("/")) || wanted === null
                ? found === null || found === ch("/") || (isWindows && found === ch("\\"))
                : found === wanted;
            if (fits || (found !== null && found >= 128)) break;
            at++;
          }
        }
      }
    }
  }
  return new Skipped(at >>> 0, true);
}

/**
 * If `tokens` has only tokens that take one character up to the end of the segment, returns how many there are, and whether one of
 * them can take a separator.
 */
function fixedWidth(tokens: Bytes): [usize, boolean] | null {
  "use inline";
  // Most of the time another `*` or a group follows.
  let isEscaped: boolean = false;
  for (const ch_ of tokens) {
    if (ch_ === ch("/")) break;
    if ((ch_ === 42 || ch_ === 123 || ch_ >= 128) && !isEscaped) return null;
    isEscaped = ch_ === ch("\\") && !isEscaped;
  }
  let at: usize = 0;
  let width: usize = 0;
  let mayTakeSeparator: boolean = false;
  for (;;) {
    const at2 = at;
    if (at2 >= tokens.length) break;
    const ch_ = tokens[at2];
    if (ch_ === ch("/")) break;
    let x: usize;
    matched: {
      switch (ch_) {
        case ch("?"):
        case ch("+"):
        case ch("@"):
        case ch("!"): {
          const at2 = at + 1;
          if (at2 < tokens.length && tokens[at2] === ch("(")) return null;
          break;
        }
      }
      if (ch_ === ch("*") || ch_ === ch("{") || ch_ >= 128) return null;
      switch (ch_) {
        case ch("["): {
          const class_ = AsciiClass.read(tokens, at);
          if (class_ === null) return null;
          mayTakeSeparator ||= !class_.isRegular(tokens, at);
          x = class_.end;
          break matched;
        }
        case ch("\\"): {
          const at2 = at + 1;
          if ((at2 < tokens.length && (tokens[at2] === ch("/") || tokens[at2] === ch("\\") || tokens[at2] >= 128)) || at2 >= tokens.length)
            return null;
          x = at + 2;
          break matched;
        }
      }
      x = at + 1;
    }
    at = x;
    width++;
  }
  return !mayTakeSeparator || at === tokens.length ? [width, mayTakeSeparator] : null;
}

/** A class that has neither escapes nor characters that aren't ASCII. */
class AsciiClass implements Value {
  constructor(
    /** One bit for each ASCII character that it matches. */
    readonly members: Wide,
    /** It starts with `!` or `^`, so it matches every character that isn't ASCII. */
    readonly negated: boolean,
    /** Index after the `]`. */
    readonly end: u32,
  ) {}

  /** Returns `null` for any other class, and for one that isn't closed. */
  static read(glob: Bytes, open: usize): AsciiClass | null {
    "use inline";
    let at: usize = open + 1;
    const at2 = at;
    const negated = at2 < glob.length && (glob[at2] === 94 || glob[at2] === 33);
    at += bitOf(negated);
    const first = at;
    let members: Wide = new Wide(0n, 0n);
    for (;;) {
      const at2 = at;
      if (at2 >= glob.length) return null;
      const low = glob[at2];
      if (low === ch("]") && at > first) break;
      if (low === ch("\\") || low >= 128) return null;
      {
        const at2 = at + 1;
        if (at2 < glob.length && glob[at2] === ch("-")) {
          const at3 = at + 2;
          if (at3 < glob.length) {
            const high = glob[at3];
            if (high !== ch("]")) {
              if (high === ch("\\") || high >= 128) return null;
              if (low <= high)
                members = members.or(new Wide(0xffffffffffffffffn, 0xffffffffffffffffn).shr((127 - ((high - low) & 255)) & 255).shl(low));
              at += 3;
              continue;
            }
          }
        }
        members = members.or(new Wide(1n, 0n).shl(low));
        at++;
      }
    }
    return new AsciiClass(negated ? members.not() : members, negated, ((at >>> 0) + 1) >>> 0);
  }

  has(c: u32): boolean {
    "use inline";
    if (c < 128) return this.members.shr(c).and(new Wide(1n, 0n)).equals(new Wide(1n, 0n));
    return this.negated;
  }

  /** See `Parsed.isRegular`. */
  isRegular(glob: Bytes, open: usize): boolean {
    "use inline";
    return this.members.and(new Wide(0x800000000000n, 0x10000000n)).isZero() && glob[open + 1] !== ch("(");
  }
}

/** What the loop keeps about the tokens that it has looked at last, because it often comes back to them. */
class Kept implements Value {
  constructor(
    readonly firsts: Inline<Pinned<Firsts>>,
    public layout: Layout,
    /** Index of the last class that the loop has been at. */
    public classSeenAt: u32,
    /** Index of `class`. */
    public classIndex: u32,
    public class_: AsciiClass,
    /** See `AsciiClass.isRegular`. */
    public isRegularClass: boolean,
  ) {}

  static NOTHING(): Pinned<Kept> {
    return new Kept(
      Firsts.NONE().moved(),
      LAYOUT_NONE,
      /* classSeenAt */ 0xffffffff,
      /* classIndex */ 0xffffffff,
      new AsciiClass(new Wide(0n, 0n), false, 0),
      /* isRegularClass */ false,
    );
  }

  /** Returns the class at `open`, if it's an `AsciiClass`. */
  classAt(this: Pinned<Kept>, glob: Bytes, open: u32): AsciiClass | null {
    "use inline";
    if (this.classIndex !== open) {
      if (this.readClass(glob, open) === null) return null;
    }
    return this.class_;
  }

  readClass(this: Pinned<Kept>, glob: Bytes, open: u32): true | null {
    "use noinline";
    const class_ = AsciiClass.read(glob, open);
    if (class_ === null) return null;
    this.class_ = class_;
    this.isRegularClass = this.class_.isRegular(glob, open);
    this.classIndex = open;
    return true;
  }
}

/** Result of `skipToStart`. */
class Skipped implements Value {
  constructor(
    readonly pathIndex: u32,
    /** False if no alternative can start at `pathIndex`. */
    readonly canStart: boolean,
  ) {}
}

/**
 * Returns the first index at or after `pathIndex` where an alternative of the group at `index` could start,
 * or the end of the segment.
 */
function skipToStart(glob: Bytes, index: u32, path: Bytes, pathIndex: u32, firsts: Pinned<Firsts>, isWindows: boolean): Skipped {
  "use noinline";
  if (firsts.index !== index) firsts.read(glob, index);
  // A group that ends a segment of the pattern ends one of the path.
  const longest = firsts.longestAtEnd;
  if (longest !== null) {
    const rest = cut(path, pathIndex);
    const len =
      positionFrom(0, rest.length, i => {
        const it = rest[i];
        return it === ch("/") || (isWindows && it === ch("\\"));
      }) ?? rest.length;
    pathIndex = (pathIndex + Math.max((len >>> 0) - longest, 0)) >>> 0;
  }
  if (firsts.count === 0) return new Skipped(pathIndex, true);
  const firsts2 = cut(firsts.bytes, 0, firsts.count);
  for (;;) {
    if (pathIndex >= path.length) break;
    const found = path[pathIndex];
    if (!!(found === ch("/") || (isWindows && found === ch("\\")))) break;
    if (indexOfChar(firsts2, found) !== null) break;
    pathIndex = (pathIndex + runeLenAt(path, pathIndex)) >>> 0;
  }
  const canStart = pathIndex < path.length && indexOfChar(firsts2, path[pathIndex]) !== null;
  return new Skipped(pathIndex, canStart);
}

/** One alternative of a group. */
class Alternative implements Value {
  constructor(
    public start: u32,
    /** Index of the `,`, `|`, `}` or `)` after it. */
    public end: u32,
    /** Index in `Parsed.alternatives` of the group's next alternative. Out of range for the last one. */
    public next: u32,
    /** On a group's first alternative, the index of the closing `}` or `)`. 0 means the group is unclosed and therefore literal. */
    public close: u32,
    /** On a group's first alternative. */
    public choice: Choice,
  ) {}

  moved(): Alternative {
    return new Alternative(this.start, this.end, this.next, this.close, this.choice);
  }

  become(this: Pinned<Alternative>, other: Alternative): void {
    this.start = other.start;
    this.end = other.end;
    this.next = other.next;
    this.close = other.close;
    this.choice = other.choice;
  }

  copy(): Alternative {
    return new Alternative(this.start, this.end, this.next, this.close, this.choice);
  }

  /** Cheap check on the first character. Most alternatives start with a literal that the path doesn't continue with. */
  mayStartAt(this: Pinned<Alternative>, glob: Bytes, path: Bytes, pathIndex: u32): boolean {
    "use inline";
    const first = glob[this.start];
    if (this.start === this.end) return true;
    if (pathIndex < path.length) {
      const found = path[pathIndex];
      if (IS_PLAIN_AT_HAND[first]) return found === first;
    }
    if (pathIndex < path.length && first === ch("[")) {
      const c = decodeRuneAt(path, pathIndex)[0];
      return classHas(glob, this.start, c) !== false;
    }
    if (pathIndex < path.length) return true;
    return !IS_PLAIN_AT_HAND[first];
  }

  /** The same check on the literal bytes that the alternative starts with. */
  mayGoOnAt(this: Pinned<Alternative>, glob: Bytes, path: Bytes, pathIndex: u32): boolean {
    "use inline";
    const text = cut(glob, this.start, this.end);
    let count = 0;
    for (const item of text) {
      if (!IS_PLAIN_AT_HAND[item]) break;
      count++;
    }
    return startsWith(cut(path, pathIndex), cut(text, 0, count));
  }

  /** On a group's first alternative: whether the group is a `?(a)`. */
  isOptional(this: Pinned<Alternative>, glob: Bytes): boolean {
    "use inline";
    return glob[this.start - 1] === ch("(") && glob[this.start - 2] === ch("?");
  }
}

/** Value of `next` that marks the inside of a sequence like `{1..3}`. */
const ALTERNATIVE_IS_SEQUENCE: u32 = 0xffffffff - 1;

/** The inside of a brace sequence as in bash: `1..3`, `01..10`, `9..1..2`, `a..e`. */
class Sequence implements Value {
  constructor(
    readonly from: i64,
    readonly to: i64,
    /** At least 1. */
    readonly step: i64,
    readonly of: SequenceOf,
  ) {}

  /** No number or letter of the sequence is written with more bytes. */
  longest(): u32 {
    "use inline";
    const x = this.of;
    if (x.kind === SequenceOfKind.Letters) return 1;
    return x.longest;
  }

  static read(written: Bytes): Sequence | null {
    const parts = split(written, letters(".."));
    const partsFrom = parts.next();
    if (partsFrom === null) return null;
    const to = parts.next();
    if (to === null) return null;
    const step = parts.next();
    if (parts.next() !== null) return null;
    let step2: i64;
    if (step !== null) {
      const f = (text: Bytes): i64 | null => {
        const digits = stripPrefix(text, "-") ?? text;
        const isNumber = digits.length !== 0 && digits.every(x => isAsciiDigit(x));
        if (!(isUtf8(text) && isNumber)) return null;
        return parseI64(latin1(text), 10);
      };
      const stepF = f(step);
      if (stepF === null) return null;
      const checkedAbsI642 = checkedAbsI64(stepF);
      if (checkedAbsI642 === null) return null;
      step2 = maxI64(checkedAbsI642, 1n);
    } else {
      step2 = 1n;
    }
    if (partsFrom.length === 1 && to.length === 1) {
      const from = partsFrom[0];
      const to2 = to[0];
      if (isAsciiLetter(from) && isAsciiLetter(to2)) return new Sequence(i64(from), i64(to2), step2, { kind: SequenceOfKind.Letters });
    }
    const f = (text: Bytes): i64 | null => {
      const digits = stripPrefix(text, "-") ?? text;
      const isNumber = digits.length !== 0 && digits.every(x => isAsciiDigit(x));
      if (!(isUtf8(text) && isNumber)) return null;
      return parseI64(latin1(text), 10);
    };
    const partsFromF = f(partsFrom);
    if (partsFromF === null) return null;
    const f2 = (text: Bytes): i64 | null => {
      const digits = stripPrefix(text, "-") ?? text;
      const isNumber = digits.length !== 0 && digits.every(x => isAsciiDigit(x));
      if (!(isUtf8(text) && isNumber)) return null;
      return parseI64(latin1(text), 10);
    };
    const f22 = f2(to);
    if (f22 === null) return null;
    const rest = stripPrefix(partsFrom, "-") ?? partsFrom;
    let x8: boolean = rest.length >= 2 && rest[0] === ch("0") && isAsciiDigit(rest[1]);
    if (!x8) {
      const rest = stripPrefix(to, "-") ?? to;
      x8 = rest.length >= 2 && rest[0] === ch("0") && isAsciiDigit(rest[1]);
    }
    return new Sequence(partsFromF, /* to */ f22, step2, {
      kind: SequenceOfKind.Numbers,
      width: x8 ? Math.max(partsFrom.length, to.length) : 0,
      longest: Math.max(partsFrom.length, to.length) >>> 0,
    });
  }

  hasValue(value: i64): boolean {
    return (
      value >= minI64(this.from, this.to) &&
      value <= maxI64(this.from, this.to) &&
      Wide.signed(value).absDiff(Wide.signed(this.from)).urem(Wide.signed(this.step)).isZero()
    );
  }

  /** bash expands the `\` in a range like `{A..z}` to nothing. */
  hasNothing(): boolean {
    "use inline";
    return this.of.kind === SequenceOfKind.Letters && this.hasValue(92n);
  }

  /** Returns true if `text` is spelled exactly like one of the sequence's values. */
  has(text: Bytes): boolean {
    const x = this.of;
    if (x.kind !== SequenceOfKind.Numbers) return text[0] !== ch("\\") && this.hasValue(i64(text[0]));
    const width = x.width;
    const digits = stripPrefix(text, "-") ?? text;
    // The second check only saves time: what follows would come to the same.
    if (digits.length === 0 || (digits[0] === ch("0") && digits.length > 1 && text.length !== width)) return false;
    let count = 0;
    for (const digit of digits) {
      if (digit !== ch("0")) break;
      count++;
    }
    const zeros = Math.min(count, digits.length - 1);
    const value = isUtf8(text) ? parseI64(latin1(text), 10) : null;
    if (value === null) return false;
    return (
      this.hasValue(value) && !(value === 0n && digits.length < text.length) && (zeros === 0 ? text.length >= width : text.length === width)
    );
  }
}

const enum SequenceOfKind {
  Letters,
  /**
   * `width` is the zero-padded length if either bound has a leading zero, otherwise 0.
   * `longest` is the length of the longer bound as written.
   */
  Numbers,
}
type SequenceOf =
  { readonly kind: SequenceOfKind.Letters } | { readonly kind: SequenceOfKind.Numbers; readonly width: usize; readonly longest: u32 };

/** Whether `written` is the inside of a sequence like `{1..3}`. */
export function isSequence(written: Bytes): boolean {
  return Sequence.read(written) !== null;
}

/** What `matchPrepared` knows about a pattern. It's found out when a match first needs it, and kept. */
export class Shape implements Value {
  readonly knownAt: Inline<Lasting<(Pinned<Known> | null)[]>, 1>;

  get known(): Pinned<Known> | null {
    return this.knownAt[0];
  }

  set known(x: Pinned<Known> | null) {
    this.knownAt[0] = x;
  }

  readonly usesAt: Inline<Bytes, 1> = new Uint8Array(1);

  get uses(): u8 {
    return this.usesAt[0];
  }

  set uses(x: u8) {
    this.usesAt[0] = x;
  }

  constructor(
    /** Empty until a match needs it, so that a shape costs next to nothing to make and to drop. */
    known: Pinned<Known> | null,
    /** How many matches the loop has decided, or one of the two constants. */
    uses: u8,
  ) {
    this.knownAt = [known];
    this.usesAt[0] = uses;
  }

  moved(): Shape {
    return new Shape(this.known, this.uses);
  }

  become(this: Pinned<Shape>, other: Shape): void {
    this.known = other.known;
    this.uses = other.uses;
  }

  /** `glob` is the pattern that the shape will be used with. */
  static of(glob: Bytes): Shape {
    return new Shape(newOnce<Pinned<Known>>(), 0);
  }

  getKnown(this: Pinned<Shape>): Pinned<Known> {
    makeOnce(this.knownAt, 0, () => pinned(new Known(newOnce<Pinned<Parsed>>(), newOnce2<Gc<Ref<Segment>> | null>())));
    return this.knownAt[0]!;
  }

  /** The pattern's groups, if they have been read. */
  parsedSoFar(this: Pinned<Shape>): Pinned<Parsed> | null {
    "use inline";
    const known = this.knownAt[0];
    if (known === null) return null;
    return known.parsedAt[0];
  }

  /** Counts a match that is left to the loop. `uses` is the count so far. */
  count(this: Pinned<Shape>, glob: Bytes, uses: u8): void {
    "use inline";
    if (uses < SHAPE_WALKS_AFTER) {
      const given = (uses + 1) & 255;
      this.usesAt[0] = given;
      return;
    }
    if (uses === SHAPE_WALKS_AFTER) this.parse(glob);
  }

  parsed(this: Pinned<Shape>, glob: Bytes): Pinned<Parsed> {
    "use inline";
    const parsed = this.parsedSoFar();
    if (parsed !== null) return parsed;
    return this.parse(glob);
  }

  parse(this: Pinned<Shape>, glob: Bytes): Pinned<Parsed> {
    "use cold";
    const uses = this.usesAt[0];
    const known = this.getKnown();
    makeOnce(known.parsedAt, 0, () => {
      const parsed = pinned(Parsed.new());
      parsed.read(glob);
      parsed.isMatchedOften = uses === SHAPE_WALKS_AFTER;
      parsed.text = parsed.textOf(glob);
      return parsed;
    });
    const parsed = known.parsedAt[0]!;
    if (!parsed.mayWalk(Dots.Match)) this.usesAt[0] = SHAPE_NEVER_WALKS;
    else if (parsed.hasGroup || uses === SHAPE_WALKS_AFTER) this.usesAt[0] = SHAPE_WALKS;
    return parsed;
  }

  /**
   * Returns true if the group whose first alternative starts at `start` is a sequence like `{1..3}`.
   * `tokenAt` must have found the group.
   */
  isSequenceAt(this: Pinned<Shape>, start: usize): boolean {
    const parsed = this.parsedSoFar();
    if (parsed === null) return false;
    const first = parsed.groupAt(start >>> 0);
    return first !== null && parsed.alternatives.room[first].next === ALTERNATIVE_IS_SEQUENCE;
  }
}

class Known implements Value {
  readonly parsedAt: Inline<Lasting<(Pinned<Parsed> | null)[]>, 1>;

  get parsed(): Pinned<Parsed> | null {
    return this.parsedAt[0];
  }

  set parsed(x: Pinned<Parsed> | null) {
    this.parsedAt[0] = x;
  }

  readonly segmentAt: Inline<Lasting<(Gc<Ref<Segment>> | null | undefined)[]>, 1>;

  get segment(): Gc<Ref<Segment>> | null | undefined {
    return this.segmentAt[0];
  }

  set segment(x: Gc<Ref<Segment>> | null | undefined) {
    this.segmentAt[0] = x;
  }

  constructor(
    parsed: Pinned<Parsed> | null,
    /** See `Groups.segmentAt`. */
    segment: Gc<Ref<Segment>> | null | undefined,
  ) {
    this.parsedAt = [parsed];
    this.segmentAt = [segment];
  }
}

/**
 * From now on a `Walk` decides. That's the case if the loop can't, or if the pattern is regular, so that both give the same
 * answers, and has been matched often enough to make up for the cost of a `Program` and a `Cache`.
 */
const SHAPE_WALKS: u8 = 255;

/** The pattern isn't regular, or it's so plain that the loop is as fast. */
const SHAPE_NEVER_WALKS: u8 = 255 - 1;

const SHAPE_WALKS_AFTER: u8 = 32;

/** Where the first alternative of a group starts, what separates its alternatives, and what closes it. */
class Brackets implements Value {
  constructor(
    readonly first: usize,
    readonly separator: u8,
    readonly closer: u8,
  ) {}
}

/** For a `{`, `@(` or `?(` at `open`. */
function bracketsAt(glob: Bytes, open: usize): Brackets | null {
  "use inline";
  const item = glob[open];
  if (item === ch("{")) return new Brackets(open + 1, ch(","), ch("}"));
  if (item === ch("@") || item === ch("?")) {
    const at = open + 1;
    if (at < glob.length && glob[at] === ch("(")) return new Brackets(open + 2, ch("|"), ch(")"));
  }
  return null;
}

/** What the loop can go back to when it gets to a group. */
const enum Pending {
  Nothing,
  /** Only a `**`, so in this segment the group can only start where the loop is. */
  Globstar,
  /** A `*` right before the group. */
  StarBefore,
  /** A `*` further to the left in this segment. */
  Star,
}

/** Result of `takePlainChoice`. */
const enum TakenKind {
  /** The pattern index and the path index after the group. */
  To,
  /** It doesn't match here. */
  Nothing,
}
type Taken = { readonly kind: TakenKind.To; readonly first: u32; readonly second: u32 } | { readonly kind: TakenKind.Nothing };

/**
 * Matches the group that starts at `open` if it's a `Choice` of a regular pattern, as far as that shows without reading the whole
 * pattern. Other groups of literals will do as well if the group can only start here, and what follows it in the pattern leaves
 * only one alternative.
 */
function takePlainChoice(glob: Bytes, open: u32, path: Bytes, pathIndex: u32, isWindows: boolean, pending: Pending): Taken | null {
  "use noinline";
  const brackets = bracketsAt(glob, open);
  if (brackets === null) return null;
  const { first, separator, closer } = brackets;
  const isOptional = glob[open] === ch("?");
  const rest = cut(path, pathIndex);
  // The lengths of the alternatives that `rest` starts with, one bit for each. `?(a)` has an empty one.
  let lens = u64(bitOf(isOptional));
  let hasSlash: boolean = false;
  const shortest = isOptional ? 0 : USIZE_MAX;
  let shortest2: usize = shortest;
  let longest: usize = 0;
  // Where the alternative being read starts.
  let start: usize = first;
  let at: usize = first;
  outer: for (;;) {
    // As far as `rest` goes along.
    for (;;) {
      if (at >= glob.length) break;
      const ch_ = glob[at];
      if (!IS_TEXT_AT_HAND[ch_]) break;
      const at3 = at - start;
      if (!(at3 < rest.length && rest[at3] === ch_)) break;
      at++;
    }
    let isStart: boolean = true;
    for (;;) {
      const at2 = at;
      if (at2 >= glob.length) return null;
      const ch_ = glob[at2];
      if (ch_ === separator || ch_ === closer) {
        shortest2 = Math.min(shortest2, at - start);
        longest = Math.max(longest, at - start);
        if (isStart) {
          const x = checkedShlU64(1n, (at - start) >>> 0);
          if (x === null) return null;
          lens |= x;
        }
        at++;
        if (ch_ === closer) break outer;
        start = at;
        continue outer;
      }
      if (IS_PLAIN_AT_HAND[ch_]) {
        isStart = isStart && holdsFor(at - start, at2 => at2 < rest.length && rest[at2] === ch_);
      } else if (ch_ === ch("/") && pending === Pending.Nothing) {
        hasSlash = true;
        isStart =
          isStart &&
          holdsFor(at - start, at2 => at2 < rest.length && holdsFor(rest[at2], it => it === ch("/") || (isWindows && it === ch("\\"))));
      } else {
        if ((ch_ === 63 || ch_ === 91 || ch_ === 123) && (pending === Pending.Nothing || pending === Pending.Globstar)) {
          const isCommitted = (pending as Pending) === Pending.Nothing;
          return takeFixedChoice(glob, open, path, pathIndex, isWindows, isCommitted);
        }
        // What looks for the start of a segment of the pattern later on must not find that `/`.
        return null;
      }
      at++;
      // The rest of an alternative that differs.
      while (!isStart) {
        if (at >= glob.length) break;
        const globCh = glob[at];
        if (!IS_TEXT_AT_HAND[globCh]) break;
        at++;
      }
    }
  }
  // With one alternative it may be a sequence like `{1..3}`.
  if (!isOptional && start === first) return null;
  const after = at;
  let taken: usize | null = null;
  if (after >= glob.length) {
    if (rest.length < 64 && ((lens >> u64(rest.length)) & 1n) === 1n) taken = rest.length;
  } else if (after < glob.length && glob[after] === ch("/")) {
    while (lens !== 0n) {
      const len = ctz64(lens);
      lens &= wrapU64(lens - 1n);
      if (len >= rest.length || holdsFor(rest[len], it => it === ch("/") || (isWindows && it === ch("\\")))) {
        if (taken !== null) return null;
        taken = len;
      }
    }
  } else {
    if (after < glob.length && hasSlash) return null;
    if (after < glob.length && shortest2 === longest && shortest2 > 0) {
      taken = lens !== 0n ? shortest2 : null;
    } else {
      if (after < glob.length && pending === Pending.Star) return null;
      done4: {
        if (after < glob.length && glob[after] === ch("*")) {
          const at = after + 1;
          if (!(at < glob.length && (glob[at] === 42 || glob[at] === 40))) {
            // The `*` makes up for what a shorter alternative leaves.
            taken = lens !== 0n ? ctz64(lens) : null;
            // After a `*`, an alternative that starts further to the right may end further to the left.
            if (pending === Pending.StarBefore) {
              if (taken !== null && taken > shortest2 + 1) return null;
            }
            break done4;
          }
        }
        if (after < glob.length && pending === Pending.StarBefore) return null;
        while (lens !== 0n) {
          const len = ctz64(lens);
          lens &= wrapU64(lens - 1n);
          let index: usize = 0;
          for (;;) {
            const at = after + index;
            if (at < glob.length) {
              const wanted = glob[at];
              if (IS_PLAIN_AT_HAND[wanted] || wanted >= 128) {
                const at = len + index;
                if (!(at < rest.length && rest[at] === wanted)) break;
                index++;
                continue;
              }
            }
            if (taken !== null) return null;
            taken = len as usize | null;
            break;
          }
        }
      }
    }
  }
  return taken !== null
    ? { kind: TakenKind.To, first: after >>> 0, second: (pathIndex + (taken >>> 0)) >>> 0 }
    : { kind: TakenKind.Nothing };
}

/** A group that `takeFixedChoice` is in. */
class Level implements Value {
  constructor(
    /** Where its alternatives can start, and where the ones that have been read can end: one bit for each number of bytes. */
    readonly starts: u64,
    readonly ends: u64,
    /** The least and the most that its alternative of the group around it takes before it. */
    readonly before: [u32, u32],
    /** The least and the most that the alternatives which have been read take. */
    readonly widths: [u32, u32],
    readonly hasSeparator: boolean,
  ) {}

  withEnds(value: u64): Level {
    "use inline";
    return new Level(this.starts, /* ends */ value, this.before, this.widths, this.hasSeparator);
  }

  withWidths(value: [u32, u32]): Level {
    "use inline";
    return new Level(this.starts, this.ends, this.before, /* widths */ value, this.hasSeparator);
  }

  withHasSeparator(value: boolean): Level {
    "use inline";
    return new Level(this.starts, this.ends, this.before, this.widths, /* hasSeparator */ value);
  }

  static default(): Level {
    return new Level(/* starts */ 0n, /* ends */ 0n, /* before */ [0, 0], /* widths */ [0, 0], /* hasSeparator */ false);
  }
}

/**
 * `takePlainChoice` for a group whose alternatives have other tokens that take one character, or groups of such alternatives.
 * The group can only start here.
 */
function takeFixedChoice(glob: Bytes, open: u32, path: Bytes, pathIndex: u32, isWindows: boolean, isCommitted: boolean): Taken | null {
  "use noinline";
  const brackets = bracketsAt(glob, open);
  if (brackets === null) return null;
  const { first, separator, closer } = brackets;
  const rest = cut(path, pathIndex);
  // Each set is a u64 with one bit per byte offset from 0 to 63, so a token can only match within the first 63 bytes.
  const window = cut(rest, 0, Math.min(rest.length, 63));
  const x = Level.default();
  const levels: Lasting<Level[]> = [x, x, x, x];
  let depth: usize = 0;
  levels[0] = new Level(/* starts */ 1n, /* ends */ 0n, /* before */ [0, 0], /* widths */ [0xffffffff, 0], /* hasSeparator */ false);
  // `?(a)` has an empty alternative.
  if (glob[open] === ch("?")) {
    levels[0] = levels[0].withEnds(1n);
    levels[0] = levels[0].withWidths([0, 0]);
    levels[0] = levels[0].withHasSeparator(true);
  }
  // Where what has been read of the alternative can end, and the least and the most that it takes.
  let ends: u64 = 1n;
  let widths: [u32, u32] = [0, 0];
  let hasSlash: boolean = false;
  let at: usize = first;
  for (;;) {
    if (at >= glob.length) return null;
    const ch_ = glob[at];
    at++;
    if (IS_TEXT_AT_HAND[ch_] || ch_ === ch("/") || ch_ === ch("?") || ch_ === ch("[")) {
      let classEnd: usize = 0;
      switch (ch_) {
        case ch("/"):
          if (!isCommitted || depth > 0) return null;
          hasSlash = true;
          break;
        case ch("?"):
          if (at < glob.length && glob[at] === ch("(")) return null;
          break;
        case ch("["): {
          const x = asciiClass(glob, at - 1, 0, true);
          if (x === null) return null;
          const [, close, isRegular] = x;
          if (!isRegular) return null;
          classEnd = close + 1;
          break;
        }
      }
      let from = ends;
      let to: u64 = 0n;
      while (from !== 0n) {
        const len = ctz64(from);
        from &= wrapU64(from - 1n);
        if (len >= window.length) {
          if (len < rest.length) return null;
          continue;
        }
        const found = window[len];
        let isSame: boolean;
        switch (ch_) {
          case ch("/"):
            isSame = found === ch("/") || (isWindows && found === ch("\\"));
            break;
          case ch("?"):
            if (found >= 128) return null;
            isSame = !(found === ch("/") || (isWindows && found === ch("\\")));
            break;
          case ch("["): {
            if (found >= 128) return null;
            const x = asciiClass(glob, at - 1, found, false);
            if (x === null) return null;
            isSame = x[0];
            break;
          }
          default:
            isSame = found === ch_;
        }
        if (isSame) to |= wrapU64(2n << u64(len));
      }
      ends = to;
      widths = [(widths[0] + 1) >>> 0, (widths[1] + 1) >>> 0];
      if (ch_ === ch("[")) at = classEnd;
      continue;
    }
    let separator2: u8;
    let closer2: u8;
    if (depth === 0) {
      separator2 = separator;
      closer2 = closer;
    } else {
      separator2 = ch(",");
      closer2 = ch("}");
    }
    if (ch_ === separator2 || ch_ === closer2) {
      levels[depth] = levels[depth].withEnds(levels[depth].ends | ends);
      levels[depth] = levels[depth].withWidths([
        Math.min(levels[depth].widths[0], widths[0]),
        Math.max(levels[depth].widths[1], widths[1]),
      ]);
      if (ch_ === separator2) {
        levels[depth] = levels[depth].withHasSeparator(true);
        ends = levels[depth].starts;
        widths = [0, 0];
        continue;
      }
      // With one alternative it may be a sequence like `{1..3}`.
      if (!levels[depth].hasSeparator) return null;
      ends = levels[depth].ends;
      widths = [(levels[depth].before[0] + levels[depth].widths[0]) >>> 0, (levels[depth].before[1] + levels[depth].widths[1]) >>> 0];
      if (depth === 0) break;
      depth--;
    } else if (ch_ === ch("{") && closer2 === ch("}")) {
      depth++;
      if (depth >= 4) return null;
      levels[depth] = new Level(
        /* starts */ ends,
        /* ends */ 0n,
        /* before */ widths,
        /* widths */ [0xffffffff, 0],
        /* hasSeparator */ false,
      );
      widths = [0, 0];
    } else {
      // What looks for the start of a segment of the pattern later on must not find that `/`.
      return null;
    }
  }
  const after = at;
  const shortest = widths[0];
  let taken: usize | null = null;
  let lens = ends;
  if (after >= glob.length) {
    if (rest.length < 64 && ((ends >> u64(rest.length)) & 1n) === 1n) taken = rest.length;
  } else if (after < glob.length && glob[after] === ch("/")) {
    while (lens !== 0n) {
      const len = ctz64(lens);
      lens &= wrapU64(lens - 1n);
      if (len >= rest.length || holdsFor(rest[len], it => it === ch("/") || (isWindows && it === ch("\\")))) {
        if (taken !== null) return null;
        taken = len;
      }
    }
  } else {
    if (after < glob.length && hasSlash) return null;
    if (after < glob.length && widths[0] === widths[1] && widths[0] > 0) {
      taken = ends !== 0n ? shortest : null;
    } else {
      done4: {
        if (after < glob.length && glob[after] === ch("*")) {
          const at = after + 1;
          if (!(at < glob.length && (glob[at] === 42 || glob[at] === 40))) {
            // The `*` makes up for what a shorter alternative leaves.
            taken = ends !== 0n ? ctz64(ends) : null;
            break done4;
          }
        }
        while (lens !== 0n) {
          const len = ctz64(lens);
          lens &= wrapU64(lens - 1n);
          let index: usize = 0;
          for (;;) {
            const at = after + index;
            if (at < glob.length) {
              const wanted = glob[at];
              if (IS_PLAIN_AT_HAND[wanted] || wanted >= 128) {
                const at = len + index;
                if (!(at < rest.length && rest[at] === wanted)) break;
                index++;
                continue;
              }
            }
            if (taken !== null) return null;
            taken = len;
            break;
          }
        }
      }
    }
  }
  return taken !== null
    ? { kind: TakenKind.To, first: after >>> 0, second: (pathIndex + (taken >>> 0)) >>> 0 }
    : { kind: TakenKind.Nothing };
}

/**
 * A segment of a regular pattern that has a group which isn't a `Choice`, and that can only match one whole segment of a path: it
 * has no `/` and no `**`, and no `!(a)`, whose meaning depends on what follows the segment. For the loop it's like a `Choice`
 * that takes the rest of a segment: it has a `Program` of its own, which says whether it matches the segment of the path.
 * It's read as a pattern of its own, which costs less than reading a long pattern.
 */
class Segment implements Value {
  constructor(
    /** Indexes of the pattern where it starts and ends. */
    readonly start: u32,
    readonly end: u32,
    readonly program: Pinned<Program>,
  ) {}

  static of(glob: Bytes, index: usize): Gc<Ref<Segment>> | null {
    "use cold";
    const from = negations(glob);
    let count = 0;
    for (let i = index - 1; i >= from; i--) {
      if (glob[i] === ch("/")) break;
      count++;
    }
    const start = index - count;
    let count2 = 0;
    for (let i = index; i < glob.length; i++) {
      if (glob[i] === ch("/")) break;
      count2++;
    }
    const end = index + count2;
    const pattern = cut(glob, start, end);
    // A leading `!` would mean something else in a pattern of its own.
    if (pattern[0] === ch("!") || glob[index] === ch("!")) return null;
    const parsed = pinned(Parsed.new());
    parsed.read(pattern);
    if (!parsed.isRegular || !parsed.isOneSegment) return null;
    const it = boxed(new Segment(start >>> 0, end >>> 0, Program.new()));
    it.value.program.read(pattern, parsed, 0);
    return it;
  }
}

/** The groups of a pattern. */
export class Parsed implements Value {
  readonly programAt: Inline<Lasting<(Pinned<Program> | null)[]>, 1>;

  get program(): Pinned<Program> | null {
    return this.programAt[0];
  }

  set program(x: Pinned<Program> | null) {
    this.programAt[0] = x;
  }

  constructor(
    /** The alternatives of every group, sorted by start index. */
    readonly alternatives: Inline<Pinned<Records<Alternative>>>,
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
    public text: Bytes | null,
    /** The pattern has a group that isn't a `Choice`. */
    public hasGroup: boolean,
    /** See `Segment`. */
    public isOneSegment: boolean,
    /** The loop has matched the pattern often enough to make up for the cost of a `Cache`. */
    public isMatchedOften: boolean,
    /** Number of `*`, `**`, `?` and classes, up to 2. */
    public wildcards: u8,
    /** All it has besides literal bytes is a `*` or `**` at the end, which the loop doesn't have to look at the path for. */
    public isDecidedAtOnce: boolean,
    /** Index after the leading `!`s. */
    public top: u32,
    /**
     * Index where the front of the pattern ends: the literal bytes and, in a regular pattern, the `Choice`s that it starts with.
     * What the front takes of a path doesn't depend on the rest of the pattern.
     */
    public frontEnd: u32,
    /** Index in `alternatives` of the group that starts there, if one does. */
    public firstGroup: u32,
    /** Made when it's first needed. */
    program: Pinned<Program> | null,
  ) {
    this.programAt = [program];
  }

  static new(): Parsed {
    "use inline";
    return new Parsed(
      new Records<Alternative>(320),
      /* isRegular */ false,
      /* isFixed */ false,
      /* isPlainText */ false,
      /* text */ null,
      /* hasGroup */ false,
      /* isOneSegment */ false,
      /* isMatchedOften */ false,
      /* wildcards */ 0,
      /* isDecidedAtOnce */ false,
      /* top */ 0,
      /* frontEnd */ 0,
      /* firstGroup */ 0xffffffff,
      newOnce<Pinned<Program>>(),
    );
  }

  textOf(this: Pinned<Parsed>, glob: Bytes): Bytes | null {
    const isLiteral = this.isRegular && this.wildcards === 0 && this.alternatives.length === 0;
    if (!isLiteral || this.isPlainText || !isUtf8(glob)) return null;
    const text = pinned(new Buf(glob.length));
    let at: u32 = this.top;
    for (;;) {
      if (at >= glob.length) break;
      const ch_ = glob[at];
      let ch: u8 = ch_;
      const ref = new Ref<u8>(ch);
      const ref2 = new Ref<u32>(at);
      unescape(ref, glob, ref2);
      ch = ref.value;
      at = ref2.value;
      text.push(ch);
      at = (at + 1) >>> 0;
    }
    return text.bytes();
  }

  /** Returns true if a `Walk` gives the same answers as the loop, and is faster once it has a `Cache`. */
  mayWalk(this: Pinned<Parsed>, dots: Dots): boolean {
    "use inline";
    return (this.isRegular || (this.isFixed && dots === Dots.Match)) && !this.isDecidedAtOnce && !this.isPlainText;
  }

  /** Finds all groups in one pass over `glob`. */
  read(this: Pinned<Parsed>, glob: Bytes): void {
    "use noinline";
    const found = this.alternatives;
    // The innermost open group, if `depth` isn't 0, and the ones around it.
    let group: Open = new Open(
      /* isBrace */ false,
      /* isPlain */ false,
      /* hasOneLength */ false,
      0,
      /* last */ 0,
      /* firstLen */ 0,
      /* lastStart */ 0,
      /* startsSegment */ false,
    );
    let depth: usize = 0;
    const outer = pinned(new Vec<Open>(80));
    const top = negations(glob);
    let isRegular: boolean = true;
    let hasGroup: boolean = false;
    let hasChoice: boolean = false;
    let wildcards: u32 = 0;
    // Number of open parenthesis groups and open brace groups.
    let count: [usize, usize] = [0, 0];
    // No `[` at or after this index is closed.
    let noClassFrom: usize = USIZE_MAX;
    let escaped: usize = USIZE_MAX;
    let i: usize = top;
    for (;;) {
      const at = i;
      if (at >= glob.length) break;
      const ch_ = glob[at];
      if (!(IS_PLAIN_AT_HAND[ch_] || ch_ === ch("/"))) break;
      i++;
    }
    let frontEnd: usize = i;
    this.isPlainText = i === glob.length;
    let hasStar: boolean = false;
    let hasSeparatorClass: boolean = false;
    let isOneSegment: boolean = !containsChar(cut(glob, top, i), ch("/"));
    for (;;) {
      const at = i;
      if (at >= glob.length) break;
      const ch_ = glob[at];
      if (IS_TEXT_AT_HAND[ch_]) {
        i++;
        continue;
      }
      // At the start of the pattern, after a `/`, or at the start of an alternative of a group that starts a segment.
      group = group.withIsPlain(both(group.isPlain, IS_PLAIN_AT_HAND[ch_]));
      wildcards = (wildcards + bitOf(ch_ === 42 || ch_ === 63 || ch_ === 91)) >>> 0;
      hasStar ||= ch_ === ch("*");
      matched: {
        switch (ch_) {
          case ch("/"):
            isOneSegment = false;
            break matched;
          case ch("?"):
          case ch("!"):
          case ch("+"):
          case ch("@"):
            break matched;
          case ch(","):
          case ch("|"):
            if (depth > 0 && group.isBrace === (ch_ === ch(","))) {
              const next = found.length;
              const at = group.last;
              const ended = found.room[at];
              ended.end = i >>> 0;
              ended.next = next;
              const len = ((i >>> 0) - group.lastStart) >>> 0;
              if (group.first === group.last) group = group.withFirstLen(len);
              else group = group.withHasOneLength(both(group.hasOneLength, len === group.firstLen));
              group = group.withLast(next);
              group = group.withLastStart(((i >>> 0) + 1) >>> 0);
              found.push(new Alternative(/* start */ ((i >>> 0) + 1) >>> 0, /* end */ 0, /* next */ 0xffffffff, /* close */ 0, Choice.No));
            }
            break matched;
          case ch("{"):
          case ch("("): {
            let ch2: boolean = ch_ === ch("{");
            if (!ch2) {
              let holds: boolean = i > 0 && escaped !== i - 1;
              if (holds) {
                switch (glob[i - 1]) {
                  case 63:
                  case 42:
                  case 43:
                  case 64:
                  case 33:
                    holds = true;
                    break;
                  default:
                    holds = false;
                }
              }
              ch2 = holds;
            }
            if (ch2) {
              const at = ch_ === ch("(") ? i - 1 : i;
              isOneSegment &&= glob[at] !== ch("!");
              const isBrace = ch_ === ch("{");
              const isPlain = ch_ === ch("{") || holdsFor(glob[i - 1], item => item === 64 || item === 63);
              const group2 = group;
              const inner: Open = new Open(
                isBrace,
                isPlain,
                /* hasOneLength */ true,
                found.length,
                /* last */ found.length,
                /* firstLen */ 0,
                /* lastStart */ ((i >>> 0) + 1) >>> 0,
                at <= top ||
                  (glob[at - 1] === ch("/") && escaped !== at - 1) ||
                  (depth > 0 && group2.startsSegment && group2.lastStart === at),
              );
              if (depth > 0) {
                const old = group;
                group = inner;
                outer.push(old);
              } else {
                group = inner;
              }
              depth++;
              const at3 = bitOf(ch_ === ch("{"));
              count = with2(count, at3, at2(count, at3) + 1);
              found.push(new Alternative(/* start */ ((i >>> 0) + 1) >>> 0, /* end */ 0, /* next */ 0xffffffff, /* close */ 0, Choice.No));
              break matched;
            }
            break;
          }
          case ch("}"):
          case ch(")"):
            if (at2(count, bitOf(ch_ === ch("}"))) > 0) {
              // Groups of the other kind that are still open inside it stay unclosed.
              while (group.isBrace !== (ch_ === ch("}"))) {
                const at = bitOf(group.isBrace);
                count = with2(count, at, at2(count, at) - 1);
                isRegular = false;
                depth--;
                const it: Open | null = outer.length > 0 ? outer.pop() : null;
                if (it !== null) group = it;
              }
              const at = bitOf(group.isBrace);
              count = with2(count, at, at2(count, at) - 1);
              depth--;
              found.room[group.last].end = i >>> 0;
              const isInnermost = group.first + 1 === found.length;
              const groupAt = group.first;
              const it = found.room[groupAt];
              it.close = i >>> 0;
              const isOptional = it.isOptional(glob);
              if (group.isPlain && (group.first !== group.last || isOptional)) {
                const at = i + 1;
                it.choice =
                  depth > 0
                    ? Choice.No
                    : !(at < glob.length)
                      ? Choice.RestOfPath
                      : at < glob.length && glob[at] === ch("/")
                        ? Choice.RestOfSegment
                        : at < glob.length &&
                            !isOptional &&
                            group.hasOneLength &&
                            group.firstLen > 0 &&
                            group.firstLen === ((i >>> 0) - group.lastStart) >>> 0
                          ? Choice.OneLength
                          : Choice.No;
              }
              hasGroup ||= it.choice === Choice.No;
              hasChoice ||= it.choice !== Choice.No;
              // A group inside it rules out a sequence. Not reading those keeps this pass linear.
              if (group.isBrace && isInnermost && Sequence.read(cut(glob, it.start, i)) !== null) it.next = ALTERNATIVE_IS_SEQUENCE;
              const outerIt = outer.length > 0 ? outer.pop() : null;
              if (outerIt !== null) {
                group = outerIt;
                group = group.withIsPlain(false);
              }
              break matched;
            }
            break;
          case ch("*"): {
            const at = i + 1;
            if (at < glob.length && glob[at] === ch("*")) {
              // Only a `**` that is a whole segment of the pattern.
              const at3 = i + 2;
              let holds: boolean = at3 >= glob.length || (at3 < glob.length && glob[at3] === 47);
              if (holds) {
                const at = i;
                const group2 = group;
                holds =
                  at <= top ||
                  (glob[at - 1] === ch("/") && escaped !== at - 1) ||
                  (depth > 0 && group2.startsSegment && (group2.lastStart as usize) === at);
              }
              isRegular &&= holds;
              isOneSegment = false;
              i++;
              break matched;
            }
            break;
          }
          case ch("\\"): {
            i++;
            escaped = i;
            // On Windows an escaped `\` matches a separator. At the end of the pattern it escapes nothing.
            isRegular &&= i < glob.length && glob[i] !== ch("\\");
            isOneSegment &&= !(i < glob.length && glob[i] === ch("/"));
            if (i < glob.length) {
              const firstByte = glob[i];
              i += wtf8ByteSequenceLength(firstByte) - 1;
            }
            break matched;
          }
        }
        if (ch_ >= 128) {
          // The matcher compares as many bytes as the first one announces, whatever they are.
          i += wtf8ByteSequenceLength(ch_) - 1;
          break matched;
        }
        switch (ch_) {
          case ch("["):
            if (i < noClassFrom) {
              const shape = classShape(glob, i);
              if (shape !== null) {
                const [end, mayBeSeparator] = shape;
                // The rules for dot segments overlook `[(`, so it can match where a `**` can't go on.
                isRegular &&= glob[i + 1] !== ch("(");
                hasSeparatorClass ||= mayBeSeparator;
                i = end - 1;
              } else {
                noClassFrom = i;
                isRegular = false;
              }
              break matched;
            }
            break;
        }
      }
      i++;
    }
    this.isFixed = isRegular && depth === 0 && !hasStar && found.length === 0;
    this.isRegular = isRegular && depth === 0 && !hasSeparatorClass;
    this.hasGroup = hasGroup || (hasChoice && !this.isRegular);
    this.isOneSegment = isOneSegment;
    this.wildcards = Math.min(wildcards, 2);
    const first = indexOfAny(glob, letters("*?["));
    this.isDecidedAtOnce =
      !hasGroup &&
      !hasChoice &&
      first !== null &&
      holdsFor(cut(glob, first), it => (it.length === 1 && it[0] === ch("*")) || isText(it, "**"));
    let group2: usize = 0;
    for (;;) {
      const at = group2;
      if (at >= found.length) break;
      const it = found.room[at];
      if (it.close <= 0) break;
      if (it.start - (glob[it.start - 1] === ch("{") ? 1 : 2) !== frontEnd) break;
      if (it.choice === Choice.No || !this.isRegular) {
        this.firstGroup = group2 >>> 0;
        break;
      }
      frontEnd = it.close + 1;
      for (;;) {
        if (frontEnd >= glob.length) break;
        const ch_ = glob[frontEnd];
        if (!(IS_PLAIN_AT_HAND[ch_] || ch_ === ch("/"))) break;
        frontEnd++;
      }
      for (;;) {
        if (!(group2 < found.length && found.room[group2].start < frontEnd)) break;
        group2++;
      }
    }
    this.frontEnd = frontEnd >>> 0;
    this.top = top >>> 0;
  }

  /** Returns the index of the path after what the front of the pattern takes. */
  takeFront(this: Pinned<Parsed>, glob: Bytes, globStart: u32, path: Bytes, isWindows: boolean): u32 | null {
    "use inline";
    let i: u32 = globStart;
    let pathIndex: u32 = 0;
    while (i < this.frontEnd) {
      const wanted = glob[i];
      if (!IS_PLAIN_AT_HAND[wanted] && wanted !== ch("/")) {
        const start = (i + (wanted === ch("{") ? 1 : 2)) >>> 0;
        const first = this.groupAt(start);
        if (first === null) return null;
        const choice = takeChoice(this.alternatives.all(), first, glob, path, pathIndex, isWindows);
        if (choice === null) return null;
        const [lhs, choiceLhs] = choice;
        i = lhs;
        pathIndex = choiceLhs;
        continue;
      }
      if (pathIndex >= path.length) return null;
      const found = path[pathIndex];
      if (wanted !== found && !(wanted === ch("/") && (found === ch("/") || (isWindows && found === ch("\\"))))) return null;
      i = (i + 1) >>> 0;
      pathIndex = (pathIndex + 1) >>> 0;
    }
    return pathIndex;
  }

  /**
   * Returns false if the next bytes of the path rule out every alternative of the group whose first alternative is number
   * `first`, and the group has to take one.
   */
  mayStartAt(this: Pinned<Parsed>, first: u32, glob: Bytes, path: Bytes, pathIndex: u32): boolean {
    if (first >= this.alternatives.length) return true;
    const it = this.alternatives.room[first];
    if (
      it.next === ALTERNATIVE_IS_SEQUENCE ||
      (glob[it.start - 1] === ch("(") && holdsFor(glob[it.start - 2], item => !(item === 64 || item === 43)))
    )
      return true;
    let next: usize = first;
    for (;;) {
      if (next >= this.alternatives.length) break;
      const it = this.alternatives.room[next];
      if (it.mayStartAt(glob, path, pathIndex) && it.mayGoOnAt(glob, path, pathIndex)) return true;
      next = it.next;
    }
    return false;
  }

  /**
   * Returns false if the group after the front has to take one alternative, and the path goes on with none of them. An alternative
   * without wildcards has to be followed by the literal bytes after the group.
   */
  mayPassFirstGroup(this: Pinned<Parsed>, glob: Bytes, path: Bytes, pathIndex: u32): boolean {
    "use cold";
    const at = this.firstGroup;
    if (at >= this.alternatives.length) return true;
    const group = this.alternatives.room[at];
    if (group.next === ALTERNATIVE_IS_SEQUENCE || (glob[group.start - 1] === ch("(") && glob[group.start - 2] !== ch("@"))) return true;
    const after = cut(glob, group.close + 1);
    let count = 0;
    for (const item of after) {
      if (!IS_PLAIN_AT_HAND[item]) break;
      count++;
    }
    const after2 = cut(after, 0, count);
    let next: usize = this.firstGroup;
    for (;;) {
      if (next >= this.alternatives.length) break;
      const it = this.alternatives.room[next];
      const text = cut(glob, it.start, it.end);
      let count = 0;
      for (const item of text) {
        if (!IS_PLAIN_AT_HAND[item]) break;
        count++;
      }
      const rest = stripPrefixBytes(cut(path, pathIndex), cut(text, 0, count));
      if (rest !== null && (count < text.length || startsWith(rest, after2))) return true;
      next = it.next;
    }
    return false;
  }

  /** Returns the index in `self` of the group whose first alternative starts at `start`. */
  groupAt(this: Pinned<Parsed>, start: u32): u32 | null {
    "use inline";
    const at = searchRecords(this.alternatives.all(), x => orderOf(x.start, start));
    if (!!(at instanceof ThrownUsize)) return null;
    return this.alternatives.room[at].close > 0 ? at >>> 0 : null;
  }
}

/** A group that `Parsed.read` hasn't seen the end of. */
class Open implements Value {
  constructor(
    readonly isBrace: boolean,
    /** All it has had so far are plain literals, and they have one length. */
    readonly isPlain: boolean,
    readonly hasOneLength: boolean,
    /** Indexes in `alternatives` of its first and latest alternative. */
    readonly first: u32,
    readonly last: u32,
    /** Length of the first one, and where the latest one starts. */
    readonly firstLen: u32,
    readonly lastStart: u32,
    /** A path segment of the pattern starts with the group. */
    readonly startsSegment: boolean,
  ) {}

  withIsPlain(value: boolean): Open {
    "use inline";
    return new Open(
      this.isBrace,
      /* isPlain */ value,
      this.hasOneLength,
      this.first,
      this.last,
      this.firstLen,
      this.lastStart,
      this.startsSegment,
    );
  }

  withFirstLen(value: u32): Open {
    "use inline";
    return new Open(
      this.isBrace,
      this.isPlain,
      this.hasOneLength,
      this.first,
      this.last,
      /* firstLen */ value,
      this.lastStart,
      this.startsSegment,
    );
  }

  withHasOneLength(value: boolean): Open {
    "use inline";
    return new Open(
      this.isBrace,
      this.isPlain,
      /* hasOneLength */ value,
      this.first,
      this.last,
      this.firstLen,
      this.lastStart,
      this.startsSegment,
    );
  }

  withLast(value: u32): Open {
    "use inline";
    return new Open(
      this.isBrace,
      this.isPlain,
      this.hasOneLength,
      this.first,
      /* last */ value,
      this.firstLen,
      this.lastStart,
      this.startsSegment,
    );
  }

  withLastStart(value: u32): Open {
    "use inline";
    return new Open(
      this.isBrace,
      this.isPlain,
      this.hasOneLength,
      this.first,
      this.last,
      this.firstLen,
      /* lastStart */ value,
      this.startsSegment,
    );
  }
}

/** Matches the `Choice` whose first alternative is number `first`. Returns the pattern index and the path index after it. */
function takeChoice(
  alternatives: Lasting<Alternative[]>,
  first: u32,
  glob: Bytes,
  path: Bytes,
  pathIndex: u32,
  isWindows: boolean,
): [u32, u32] | null {
  "use noinline";
  const group = pinned(alternatives[first].copy());
  const rest = cut(path, pathIndex);
  const choice = group.choice;
  let taken: Bytes;
  if (choice === Choice.RestOfSegment) {
    let count = 0;
    for (const item of rest) {
      if (!!(item === ch("/") || (isWindows && item === ch("\\")))) break;
      count++;
    }
    taken = cut(rest, 0, count);
  } else if (choice === Choice.RestOfPath) {
    taken = rest;
  } else {
    const to = (group.end - group.start) >>> 0;
    if (to > rest.length) return null;
    taken = cut(rest, 0, to);
  }
  let next: usize = first;
  for (;;) {
    if (next >= alternatives.length) break;
    const it = alternatives[next];
    if (isSame(taken, cut(glob, it.start, it.end))) return [(group.close + 1) >>> 0, (pathIndex + (taken.length >>> 0)) >>> 0];
    next = it.next;
  }
  return taken.length === 0 && group.isOptional(glob) ? [(group.close + 1) >>> 0, pathIndex] : null;
}

/** Returns true if `c` is a path separator. */
function isSeparator(c: u8, isWindows: boolean): boolean {
  "use inline";
  return c === ch("/") || (isWindows && c === ch("\\"));
}

function unescape(c: Ref<u8>, glob: Bytes, globIndex: Ref<u32>): void {
  "use inline";
  // A trailing `\` is literal.
  if (c.value === ch("\\") && globIndex.value + 1 < glob.length) {
    globIndex.value = (globIndex.value + 1) >>> 0;
    const cc = glob[globIndex.value];
    let x: u8;
    switch (cc) {
      case ch("a"):
        x = ch("a");
        break;
      case ch("b"):
        x = 8;
        break;
      case ch("n"):
        x = 10;
        break;
      case ch("r"):
        x = 13;
        break;
      case ch("t"):
        x = 9;
        break;
      default:
        x = cc;
    }
    c.value = x;
  }
}

/** Byte length of the codepoint at `bytes[idx]`; see `decodeRuneAt`. */
function runeLenAt(bytes: Bytes, idx: usize): u8 {
  "use inline";
  return decodeRuneAt(bytes, idx)[1];
}

/** `(codepoint, byteLen)` at `bytes[idx]`, which need not be valid UTF-8 (a directory entry). */
function decodeRuneAt(bytes: Bytes, idx: usize): [u32, u8] {
  "use inline";
  // Runs per path character: ASCII must not pay for the out-of-line decoder.
  const lead = bytes[idx];
  if (lead < 128) return [lead, 1];
  const r = utf8CodepointWithFffd(cut(bytes, idx));
  return [r.codePoint, r.len];
}

/**
 * Unescapes the character if needed
 *
 * Then decodes and returns the character
 *
 * `c` must point to a u32 initialized to `glob[glob_index]`
 * `clen` must point to a u8 initialized to 1
 */
function getUnicode(c: Ref<u32>, clen: Ref<u8>, glob: Bytes, globIndex: Ref<u32>): boolean {
  "use inline";
  if (c.value <= 91 || (c.value >= 93 && c.value <= 127)) return true;
  if (c.value === BACKSLASH) {
    globIndex.value = (globIndex.value + 1) >>> 0;
    // Invalid pattern!
    if (globIndex.value >= glob.length) return false;
    const item = glob[globIndex.value];
    let x: u32;
    switch (item) {
      case ch("a"):
        x = 97;
        break;
      case ch("b"):
        x = 8;
        break;
      case ch("n"):
        x = 10;
        break;
      case ch("r"):
        x = 13;
        break;
      case ch("t"):
        x = 9;
        break;
      default: {
        const [cp, len]: [u32, u8] = decodeRuneAt(glob, globIndex.value);
        clen.value = len;
        x = cp;
      }
    }
    c.value = x;
  } else {
    // multi-byte sequences
    const [cp, len]: [u32, u8] = decodeRuneAt(glob, globIndex.value);
    clen.value = len;
    c.value = cp;
  }
  // ascii range excluding backslash (0x5C)
  return true;
}

const BACKSLASH: u32 = 92;

function skipGlobstars(glob: Bytes, globIndex: Ref<u32>): void {
  "use inline";
  globIndex.value = (globIndex.value + 2) >>> 0;
  while (globIndex.value + 4 <= glob.length && isText(cut(glob, globIndex.value, globIndex.value + 4), "/**/")) {
    globIndex.value = (globIndex.value + 3) >>> 0;
  }
  if (globIndex.value + 3 === glob.length && isText(cut(glob, globIndex.value, globIndex.value + 3), "/**"))
    globIndex.value = (globIndex.value + 3) >>> 0;
  globIndex.value = (globIndex.value - 2) >>> 0;
}

/**
 * Sets of nodes of a `Program`, for 64 nodes each. "Goes on" means: the rest of the pattern, from that node, has to match the
 * rest of the path. A node that takes something goes on with the next node.
 */
class Masks implements Value {
  constructor(
    /** Takes the byte of the pattern that it stands for. */
    public bytes: u64,
    /** `\`: takes the byte that the next byte of the pattern stands for. */
    public escapes: u64,
    /** Takes a separator. */
    public separators: u64,
    /** Takes one byte of a number or letter of a sequence like `{1..3}`. */
    public digits: u64,
    /** `?`: takes a character that isn't a separator. */
    public anys: u64,
    /** `[`: takes a character of the class. */
    public classes: u64,
    /**
     * `*`, and the `(` of `!(a)`, which stands for the `*` that is part of its meaning: takes a character that isn't a separator
     * and goes on with itself.
     */
    public loops: u64,
    /** The second `*` of a globstar: takes a byte. Goes on with itself, or after a separator with the globstar. */
    public skips: u64,
    /** The skip of a globstar that ends the pattern. It also takes a last segment without a separator. */
    public trailingSkips: u64,
    /** The globstar of a pattern that ends with `** /*`. It doesn't match at the end of the path. */
    public notAtEnd: u64,
    /** Nodes that can't match in a closed segment. See `isClosedSegmentAt`. */
    public wildcards: u64,
    /** Nodes that other nodes follow from, or that have a condition. See `Program.implied`. */
    public unsettled: u64,
    /** The `!` of `!(a)`: matches if the `(` does and none of the alternatives do. */
    public nots: u64,
    /** The `{` of `{1..3}`. */
    public sequences: u64,
    /** Where the alternatives of `*(a)` and `+(a)` start. */
    public repeats: u64,
    /** Nodes with a list in `Program.lists`. */
    public listed: u64,
    /** How many there are of each of the last four before these 64 nodes. */
    public notsBefore: u32,
    public sequencesBefore: u32,
    public repeatsBefore: u32,
    public listedBefore: u32,
  ) {}

  moved(): Masks {
    return new Masks(
      this.bytes,
      this.escapes,
      this.separators,
      this.digits,
      this.anys,
      this.classes,
      this.loops,
      this.skips,
      this.trailingSkips,
      this.notAtEnd,
      this.wildcards,
      this.unsettled,
      this.nots,
      this.sequences,
      this.repeats,
      this.listed,
      this.notsBefore,
      this.sequencesBefore,
      this.repeatsBefore,
      this.listedBefore,
    );
  }

  become(this: Pinned<Masks>, other: Masks): void {
    this.bytes = other.bytes;
    this.escapes = other.escapes;
    this.separators = other.separators;
    this.digits = other.digits;
    this.anys = other.anys;
    this.classes = other.classes;
    this.loops = other.loops;
    this.skips = other.skips;
    this.trailingSkips = other.trailingSkips;
    this.notAtEnd = other.notAtEnd;
    this.wildcards = other.wildcards;
    this.unsettled = other.unsettled;
    this.nots = other.nots;
    this.sequences = other.sequences;
    this.repeats = other.repeats;
    this.listed = other.listed;
    this.notsBefore = other.notsBefore;
    this.sequencesBefore = other.sequencesBefore;
    this.repeatsBefore = other.repeatsBefore;
    this.listedBefore = other.listedBefore;
  }

  copy(): Masks {
    return new Masks(
      this.bytes,
      this.escapes,
      this.separators,
      this.digits,
      this.anys,
      this.classes,
      this.loops,
      this.skips,
      this.trailingSkips,
      this.notAtEnd,
      this.wildcards,
      this.unsettled,
      this.nots,
      this.sequences,
      this.repeats,
      this.listed,
      this.notsBefore,
      this.sequencesBefore,
      this.repeatsBefore,
      this.listedBefore,
    );
  }

  static default(): Masks {
    "use inline";
    return new Masks(
      /* bytes */ 0n,
      /* escapes */ 0n,
      /* separators */ 0n,
      /* digits */ 0n,
      /* anys */ 0n,
      /* classes */ 0n,
      /* loops */ 0n,
      /* skips */ 0n,
      /* trailingSkips */ 0n,
      /* notAtEnd */ 0n,
      /* wildcards */ 0n,
      /* unsettled */ 0n,
      /* nots */ 0n,
      /* sequences */ 0n,
      /* repeats */ 0n,
      /* listed */ 0n,
      /* notsBefore */ 0,
      /* sequencesBefore */ 0,
      /* repeatsBefore */ 0,
      /* listedBefore */ 0,
    );
  }
}

/** Some nodes among the 64 nodes number `word`. */
class Nodes implements Value {
  constructor(
    /** With `IS_LAST` if a list ends here. */
    readonly word: u32,
    readonly mask: u64,
  ) {}

  withMask(value: u64): Nodes {
    "use inline";
    return new Nodes(this.word, value);
  }

  getWord(): usize {
    return this.word & ~NODES_IS_LAST;
  }
}

const NODES_IS_LAST: u32 = (1 << 31) >>> 0;

/**
 * A pattern, prepared for a `Walk`.
 *
 * There's a node for each byte of the pattern from `start` on, then one for the end of the pattern, then one for each `!(a)`
 * group ("one of its alternatives matches"). A token of several bytes uses the nodes it needs. What a node does is in `Masks`.
 *
 * A walk goes over the path from its end to its start. At each index it computes the set of nodes from which the rest of the
 * pattern matches the rest of the path. A node that takes a byte or a character looks at the set of a later index.
 * Any other node looks at nodes of the same index that come later in the pattern, so one pass from the last node to the first
 * settles them. That includes `!(a)`: whether its alternatives, followed by the rest of the pattern, match the rest of the
 * path is a bit of the same set.
 *
 * The one step back in the pattern is from the end of an alternative of `*(a)` or `+(a)` to its start. It goes to a second
 * set, "idle", for which no group repeats until a byte is taken. That set is settled first.
 *
 * So the time is `O(glob.len() * path.len())`, the memory is six sets, and nothing recurses.
 */
class Program implements Value {
  readonly walksAt: Inline<Bytes, 1> = new Uint8Array(1);

  get walks(): u8 {
    return this.walksAt[0];
  }

  set walks(x: u8) {
    this.walksAt[0] = x;
  }

  constructor(
    readonly masks: Inline<Pinned<Records<Masks>>>,
    /** For each node, the nodes among the same 64 that match wherever it does. */
    readonly implied: Inline<Pinned<Vec<u64>>>,
    /** The same for nodes among other 64s: for each listed node, where its list starts in `far`. */
    readonly lists: Inline<Pinned<Vec<u32>>>,
    readonly far: Inline<Pinned<Vec<Nodes>>>,
    /** For each group that repeats, where the list of the ends of its alternatives starts in `ends`. */
    readonly repeats: Inline<Pinned<Vec<u32>>>,
    readonly ends: Inline<Pinned<Vec<Nodes>>>,
    readonly sequences: Inline<Pinned<Vec<Sequence>>>,
    /** Index of the pattern that the first node stands for. See `Parsed.frontEnd`. */
    public start: u32,
    /** How many walks it has been through without a cache. */
    walks: u8,
    /** A small cache, and a large one for when that is full. */
    readonly caches: Inline<Lasting<(Pinned<MatcherCache> | null | undefined)[]>, 2>,
  ) {
    this.walksAt[0] = walks;
  }

  static new(): Program {
    "use inline";
    return new Program(
      new Records<Masks>(160),
      /* implied */ new Vec<u64>(512),
      /* lists */ new Vec<u32>(64),
      /* far */ new Vec<Nodes>(64),
      /* repeats */ new Vec<u32>(64),
      /* ends */ new Vec<Nodes>(64),
      new Vec<Sequence>(),
      /* start */ 0,
      /* walks */ 0,
      /* caches */ [newOnce2<Pinned<MatcherCache> | null>(), newOnce2<Pinned<MatcherCache> | null>()],
    );
  }

  /** Fills a new program. */
  read(this: Pinned<Program>, glob: Bytes, parsed: Pinned<Parsed>, start: usize): void {
    "use noinline";
    const alternatives = parsed.alternatives.all();
    // Where the loop would have started its current run: after the leading `!`s, at the start of an alternative, or at
    // the end of a group.
    let partStart: usize =
      start >= 1 && (glob[start - 1] === ch("}") || glob[start - 1] === ch(")")) && parsed.isRegular ? start - 1 : negations(glob);
    this.start = start >>> 0;
    let i: usize = start;
    this.implied.add(filled(64, 0n));
    const to = pinned(new Reader(/* program */ this, Masks.default(), /* word */ 0, /* nextImplies */ new Nodes(0, 0n), /* listed */ 0));
    const open = pinned(new Records<Unfinished>(384));
    // Where the alternative being read ends.
    let alternativeEnd: usize = USIZE_MAX;
    // Ends of alternatives of the open groups that aren't among the same 64 nodes as the latest ones.
    const earlierEnds = pinned(new Vec<Nodes>(64));
    // `{**,a}/` globstars whose `/` hasn't been reached: the index of the `/`, and the node.
    const waiting = pinned(new Vec<[u32, u32]>(64));
    let noClassFrom: usize = USIZE_MAX;
    // Every group before this index in `alternatives` starts before `i`.
    let nextGroup: usize = 0;
    // The node after the one for the end of the pattern, and after those for the `!(a)` groups so far.
    let nextExtra: u32 = (glob.length - start + 1) >>> 0;
    for (;;) {
      if (i === alternativeEnd) {
        const last = open.length - 1;
        if (open.length > 0) {
          const group = open.room[last];
          const it = pinned(alternatives[group.alternative].copy());
          // One empty alternative is enough.
          const isEmpty = it.start === it.end;
          let holds = isEmpty;
          if (holds) {
            const old = group.hasEmptyAlternative;
            group.hasEmptyAlternative = true;
            holds = old;
          }
          if (holds) {
            to.leaveOut(i - start, i - start + 1);
          } else {
            // Says what the node for index `$at` of the pattern is, other than a byte.
            const node = i - start;
            to.notByteAt(node);
            const end = node >>> 0;
            if (group.ends.word !== Math.trunc(end / 64)) {
              if (group.ends.mask !== 0n) earlierEnds.push(group.ends);
              group.ends = new Nodes(Math.trunc(end / 64), 0n);
            }
            group.ends = group.ends.withMask(group.ends.mask | wrapU64(1n << u64(end % 64)));
          }
          if (i >>> 0 !== group.close) {
            to.implyNode(group.any_);
            group.alternative = it.next;
            alternativeEnd = alternatives[it.next].end;
            i++;
            partStart = i;
            continue;
          }
          const earlier = subarray(earlierEnds.room, group.earlierEnds, earlierEnds.length);
          if (group.kind === 42 || group.kind === 43) {
            to.program.repeats.room[group.repeat] = to.program.ends.length;
            to.program.ends.add(earlier);
            to.program.ends.push(new Nodes((group.ends.word | NODES_IS_LAST) >>> 0, group.ends.mask));
          }
          to.imply(group.ends);
          for (const item of earlier) to.imply(item);
          earlierEnds.truncate(group.earlierEnds);
          if (group.kind === ch("?") || group.kind === ch("*")) to.implyNode(group.node);
          else if (group.kind === ch("!")) to.implyNode((group.node + 1) >>> 0);
          open.length > 0 ? pinned(open.pop()) : null;
          alternativeEnd = open.length > 0 ? alternatives[open.room[open.length - 1].alternative].end : USIZE_MAX;
          partStart = i;
          i++;
          continue;
        }
      }
      const at = i;
      if (at >= glob.length) break;
      const ch_ = glob[at];
      if (IS_PLAIN_AT_HAND[ch_]) {
        to.at(i - start);
        const end = Math.min(alternativeEnd, glob.length);
        i++;
        while (i < end && IS_PLAIN_AT_HAND[glob[i]]) i++;
        continue;
      }
      const at2 = i + 1;
      const next = at2 < glob.length ? glob[at2] : null;
      let ch2 = ch_ === ch("{");
      if (!ch2) {
        let ch3 = next === ch("(");
        if (ch3) {
          switch (ch_) {
            case 42:
            case 63:
            case 43:
            case 64:
            case 33:
              ch3 = true;
              break;
            default:
              ch3 = false;
          }
        }
        ch2 = ch3;
      }
      if (ch2) {
        const first = i + (ch_ === ch("{") ? 1 : 2);
        for (;;) {
          if (!(nextGroup < alternatives.length && alternatives[nextGroup].start < first)) break;
          nextGroup++;
        }
        if (nextGroup < alternatives.length) {
          const it = pinned(alternatives[nextGroup].copy());
          if ((it.start as usize) === first && it.close > 0) {
            if (it.next === ALTERNATIVE_IS_SEQUENCE) {
              const bit = to.at(i - start);
              partStart = it.close;
              i = partStart + 1;
              to.sequence(bit, cut(glob, first, partStart), i - start);
              continue;
            }
            let startsSegment: boolean;
            done3: {
              if (open.length > 0) {
                const group = open.room[open.length - 1];
                if (i === partStart) {
                  // The start of an alternative only counts if the group itself starts a segment.
                  startsSegment = group.startsSegment;
                  break done3;
                }
              }
              startsSegment = i <= partStart || glob[i - 1] === ch("/");
            }
            const node = i - start;
            const bit = to.notByteAt(node);
            const node2 = node >>> 0;
            let any_: u32 = node2;
            switch (ch_) {
              case ch("{"):
                break;
              case ch("*"): {
                to.implyNode(node2);
                const node = i + 1 - start;
                const bit = to.notByteAt(node);
                to.masks.repeats |= bit;
                any_ = node >>> 0;
                break;
              }
              case ch("!"): {
                const bit = wrapU64(1n << u64(node2 % 64));
                to.masks.unsettled |= bit;
                to.masks.nots |= bit;
                to.masks.wildcards |= bit;
                to.implyNode(node2);
                const node = i + 1 - start;
                const toBit = to.notByteAt(node);
                to.masks.loops |= toBit;
                any_ = nextExtra;
                nextExtra = (nextExtra + 1) >>> 0;
                break;
              }
              default:
                if (ch_ === ch("+")) to.masks.repeats |= wrapU64(1n << u64(node2 % 64));
                to.leaveOut(i + 1 - start, i + 2 - start);
            }
            if (ch_ === 42 || ch_ === 43) to.program.repeats.push(0);
            to.implyNode(any_);
            let outside: u32;
            done4: {
              if (open.length > 0) {
                const outer = open.room[open.length - 1];
                if (alternativeEnd >>> 0 === (it.close + 1) >>> 0) {
                  outside = outer.outside;
                  break done4;
                }
              }
              outside = (it.close + 1) >>> 0;
            }
            open.push(
              new Unfinished(
                /* kind */ ch_,
                startsSegment,
                /* hasEmptyAlternative */ false,
                node2,
                any_,
                (to.program.repeats.length - 1) >>> 0,
                /* ends */ new Nodes(0, 0n),
                earlierEnds.length,
                /* alternative */ nextGroup >>> 0,
                it.close,
                outside,
              ),
            );
            alternativeEnd = it.end;
            i = first;
            partStart = first;
            continue;
          }
        }
      }
      {
        switch (ch_) {
          case ch("*"): {
            if (next === ch("*")) {
              const at = i + 2;
              if (!(at < glob.length && glob[at] === ch("("))) {
                // `**(a)` is `*` followed by `*(a)`.
                let at2: u32 = i >>> 0;
                const ref = new Ref<u32>(at2);
                skipGlobstars(glob, ref);
                at2 = ref.value;
                const after = at2 + 2;
                let startsSegment: boolean = open.length !== 0;
                if (startsSegment) {
                  done2: {
                    if (open.length > 0) {
                      const group = open.room[open.length - 1];
                      if (at2 === partStart) {
                        startsSegment = group.startsSegment;
                        break done2;
                      }
                    }
                    startsSegment = at2 <= partStart || glob[at2 - 1] === ch("/");
                  }
                }
                let outside: usize;
                done2: {
                  if (open.length > 0) {
                    const group = open.room[open.length - 1];
                    if (alternativeEnd === after) {
                      outside = group.outside;
                      break done2;
                    }
                  }
                  outside = after;
                }
                // `**/**` is the last `**`.
                if (at2 > i) {
                  const node = i - start;
                  to.notByteAt(node);
                  const first = node >>> 0;
                  to.leaveOut(i + 1 - start, at2 - start);
                  to.implyNode(first);
                }
                i = after;
                // `{**,a}/b`: the `/` that makes this a globstar comes after the group.
                if (startsSegment && outside > after && outside < glob.length && glob[outside] === ch("/")) {
                  const node = at2 - start;
                  to.notByteAt(node);
                  waiting.push([outside >>> 0, node]);
                  to.implyNode(node);
                  const node2 = at2 + 1 - start;
                  const toBit = to.notByteAt(node2);
                  to.masks.skips |= toBit;
                  to.masks.wildcards |= toBit;
                  continue;
                }
                // `{a,b/**}`: the pattern ends right after the group.
                const isLast = after === glob.length || (startsSegment && outside === glob.length);
                if ((Math.max(after - partStart, 0) < 3 || glob[after - 3] === ch("/")) && (isLast || glob[after] === ch("/"))) {
                  const x = !isLast && isText(cut(glob, after), "/*");
                  let node: u32;
                  if (x) {
                    const node2 = at2 - start;
                    const bit = to.notByteAt(node2);
                    to.masks.notAtEnd |= bit;
                    node = node2;
                  } else {
                    const node2 = at2 - start;
                    to.notByteAt(node2);
                    node = node2;
                  }
                  to.implyNode(node);
                  if (isLast) {
                    const node = at2 + 1 - start;
                    const bit = to.notByteAt(node);
                    to.masks.skips |= bit;
                    to.masks.wildcards |= bit;
                    to.masks.trailingSkips |= bit;
                  } else {
                    i++;
                    const node = at2 + 1 - start;
                    const bit = to.notByteAt(node);
                    to.masks.skips |= bit;
                    to.masks.wildcards |= bit;
                    const node2 = at2 + 2 - start;
                    to.notByteAt(node2);
                  }
                  to.implyNode(node);
                } else {
                  const node = at2 - start;
                  const bit = to.notByteAt(node);
                  to.masks.loops |= bit;
                  to.masks.wildcards |= bit;
                  to.leaveOut(at2 + 1 - start, at2 + 2 - start);
                  to.implyNode(node);
                }
                continue;
              }
            }
            const node = i - start;
            const bit = to.notByteAt(node);
            to.masks.loops |= bit;
            to.masks.wildcards |= bit;
            const node2 = node >>> 0;
            to.implyNode(node2);
            i++;
            continue;
          }
          case ch("?"):
            // The rules for dot segments overlook `?(` and `[(`.
            if (next === ch("(")) {
              const node = i - start;
              const bit = to.notByteAt(node);
              to.masks.anys |= bit;
            } else {
              const node = i - start;
              const bit = to.notByteAt(node);
              to.masks.anys |= bit;
              to.masks.wildcards |= bit;
            }
            i++;
            continue;
          case ch("["):
            if (i < noClassFrom) {
              const shape = classShape(glob, i);
              if (shape !== null) {
                const end = shape[0];
                if (next === ch("(")) {
                  const node = i - start;
                  const bit = to.notByteAt(node);
                  to.masks.classes |= bit;
                } else {
                  const node = i - start;
                  const bit = to.notByteAt(node);
                  to.masks.classes |= bit;
                  to.masks.wildcards |= bit;
                }
                // The node after it matches wherever the node after the class does.
                to.leaveOut(i + 1 - start, end - start);
                to.implyNode((i + 1 - start) >>> 0);
                i = end;
                continue;
              }
            }
            break;
          case ch("/"): {
            const node = i - start;
            const bit = to.notByteAt(node);
            to.masks.separators |= bit;
            while (waiting.length > 0 && waiting.room[waiting.length - 1][0] === i) {
              to.implyNode(waiting.room[waiting.length - 1][1]);
              if (waiting.length > 0) waiting.pop();
            }
            i++;
            continue;
          }
          case ch("\\"):
            if (i + 1 < glob.length) {
              const len = wtf8ByteSequenceLength(glob[i + 1]);
              if (i + 1 + len > glob.length) {
                to.at(i - start);
                to.leaveOut(i - start, glob.length - start);
              } else {
                if (glob[i + 1] === ch("/")) {
                  const node = i - start;
                  const bit = to.notByteAt(node);
                  to.masks.separators |= bit;
                } else {
                  const node = i - start;
                  const bit = to.notByteAt(node);
                  to.masks.escapes |= bit;
                }
                // The node after it matches wherever the node after the escaped byte does.
                to.leaveOut(i + 1 - start, i + 2 - start);
                to.implyNode((i + 1 - start) >>> 0);
                if (len > 1) to.at(i + 2 - start);
              }
              i += 1 + len;
              continue;
            }
            break;
        }
        if (ch_ === ch("[")) noClassFrom = Math.min(noClassFrom, i);
        // The matcher compares as many bytes as the first one announces, whatever they are.
        to.at(i - start);
        const end = i + wtf8ByteSequenceLength(ch_);
        if (end > glob.length) to.leaveOut(i - start, glob.length - start);
        i = end;
      }
    }
    const end = glob.length - start;
    to.at(end);
    to.leaveOutMany(end, nextMultipleOf(nextExtra, 64));
    to.store(divCeil(nextExtra, 64), true);
  }

  /** `dots` is `Dots.Match` unless the path has a closed segment. */
  on(this: Pinned<Program>, glob: Bytes, path: Bytes, first: usize, isWindows: boolean, dots: Dots): On {
    "use inline";
    return new On(
      /* program */ this,
      this.masks.all(),
      this.implied.all(),
      /* pattern */ cut(glob, this.start),
      path,
      first,
      isWindows,
      dots,
    );
  }

  /** Returns the cache in use, if there's one. */
  warmCache(this: Pinned<Program>, isWindows: boolean): Pinned<MatcherCache> | null {
    "use inline";
    const isSet = this.caches[0] !== undefined;
    catchUp();
    const small: Pinned<MatcherCache> | null | undefined = isSet ? defined(this.caches[0]) : undefined;
    const isSet2 = this.caches[1] !== undefined;
    catchUp();
    let cache: Pinned<MatcherCache> | null;
    if (isSet2) {
      const large = defined(this.caches[1]);
      cache = large;
    } else if (small !== undefined && !isSet2) {
      cache = small !== null && !small.isFullAt[0] ? small : null;
    } else {
      cache = null;
    }
    return cache !== null && cache.isWindows === isWindows ? cache : null;
  }

  /** A pattern gets a cache when it has been matched often enough to make up for the cost, or on a long path. */
  cache(this: Pinned<Program>, glob: Bytes, isWindows: boolean, pathLen: usize): Pinned<MatcherCache> | null {
    "use inline";
    const isSet = this.caches[0] !== undefined;
    catchUp();
    const small: Pinned<MatcherCache> | null | undefined = isSet ? defined(this.caches[0]) : undefined;
    const isSet2 = this.caches[1] !== undefined;
    catchUp();
    let cache: Pinned<MatcherCache> | null;
    if (isSet2) {
      const large = defined(this.caches[1]);
      cache = large;
    } else {
      if (small !== undefined && small !== null && !isSet2 && !small.isFullAt[0]) return small.isWindows === isWindows ? small : null;
      if (isSet2) unreachable();
      const addCache = this.addCache(glob, isWindows, pathLen, small !== undefined);
      if (addCache === undefined) return null;
      cache = addCache;
    }
    return cache !== null && cache.isWindows === isWindows ? cache : null;
  }

  addCache(
    this: Pinned<Program>,
    glob: Bytes,
    isWindows: boolean,
    pathLen: usize,
    isLarge: boolean,
  ): Pinned<MatcherCache> | null | undefined {
    "use cold";
    const walks = this.walksAt[0];
    if (walks < PROGRAM_CACHES_AFTER && pathLen < PROGRAM_IS_LONG) {
      const given = (walks + 1) & 255;
      this.walksAt[0] = given;
      return undefined;
    }
    // Few patterns get to more than 40 states on the paths of a real tree. A small cache is about 4 KB, a large one 35.
    const states = isLarge ? 0x140 : 40;
    const at = bitOf(isLarge);
    if (this.caches[at] === undefined) {
      const turn = beginOnce(addressOfElement(this.caches, at));
      try {
        if (this.caches[at] === undefined) {
          this.caches[at] = undefined as Pinned<MatcherCache> | null | undefined;
          this.caches[at] = MatcherCache.of(this, glob, isWindows, states);
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return defined(this.caches[at]);
  }
}

/** A group that `Program.read` hasn't seen the end of. */
class Unfinished implements Value {
  constructor(
    /** `{`, or the character before the `(`. */
    public kind: u8,
    /** A path segment of the pattern starts with the group. It doesn't in `a{b,c}`. */
    public startsSegment: boolean,
    public hasEmptyAlternative: boolean,
    /** Its first node. */
    public node: u32,
    /** The node that matches if an alternative does. */
    public any_: u32,
    /** Its index in `Program.repeats`. */
    public repeat: u32,
    /** The ends of its alternatives: the latest ones, and where the ones before those start in the list of them. */
    public ends: Nodes,
    public earlierEnds: u32,
    /** Index in `Parsed` of the alternative being read. */
    public alternative: u32,
    /** Index of the closing `}` or `)`. */
    public close: u32,
    /** Index after it and after every group that ends right there as well. */
    public outside: u32,
  ) {}

  moved(): Unfinished {
    return new Unfinished(
      this.kind,
      this.startsSegment,
      this.hasEmptyAlternative,
      this.node,
      this.any_,
      this.repeat,
      this.ends,
      this.earlierEnds,
      this.alternative,
      this.close,
      this.outside,
    );
  }

  become(this: Pinned<Unfinished>, other: Unfinished): void {
    this.kind = other.kind;
    this.startsSegment = other.startsSegment;
    this.hasEmptyAlternative = other.hasEmptyAlternative;
    this.node = other.node;
    this.any_ = other.any_;
    this.repeat = other.repeat;
    this.ends = other.ends;
    this.earlierEnds = other.earlierEnds;
    this.alternative = other.alternative;
    this.close = other.close;
    this.outside = other.outside;
  }
}

/** What `Program.read` has in its hands. */
class Reader implements Value {
  constructor(
    readonly program: Pinned<Program>,
    /** For the 64 nodes being read. `bytes` has the nodes that are NOT bytes until they are stored. */
    readonly masks: Inline<Pinned<Masks>>,
    /** Which 64 nodes those are. */
    public word: usize,
    /** The nodes that match wherever the next node does. More of them are in `far` from `listed` on. */
    public nextImplies: Nodes,
    public listed: usize,
  ) {}

  /**
   * Returns the bit of `node` in `this.masks`. Every `imply` since the last call was about it.
   * Nodes have to come in ascending order.
   */
  at(this: Pinned<Reader>, node: usize): u64 {
    "use inline";
    if (Math.trunc(node / 64) !== this.word) this.store(Math.trunc(node / 64), false);
    const bit = wrapU64(1n << u64(node % 64));
    if (this.nextImplies.mask !== 0n) {
      this.masks.unsettled |= bit;
      if (this.nextImplies.word === this.word && this.listed === this.program.far.length) {
        this.program.implied.room[node] = this.nextImplies.mask;
      } else {
        this.list(bit);
      }
      this.nextImplies = this.nextImplies.withMask(0n);
    }
    return bit;
  }

  /** `Reader.at` for a node that isn't a byte. */
  notByteAt(this: Pinned<Reader>, node: usize): u64 {
    "use noinline";
    const bit = this.at(node);
    this.masks.bytes |= bit;
    return bit;
  }

  /** Some of what follows from the node of `bit` isn't among the same 64 nodes. */
  list(this: Pinned<Reader>, bit: u64): void {
    "use cold";
    this.masks.listed |= bit;
    this.program.far.push(new Nodes((this.nextImplies.word | NODES_IS_LAST) >>> 0, this.nextImplies.mask));
    this.program.lists.push(this.listed >>> 0);
    this.listed = this.program.far.length;
  }

  /** Stores what has been read, and goes on to the 64 nodes number `word`. */
  store(this: Pinned<Reader>, word: usize, isLast: boolean): void {
    "use cold";
    while (this.word < word) {
      const it = pinned(this.masks.copy());
      this.program.masks.push(
        new Masks(
          wrapU64(~it.bytes),
          it.escapes,
          it.separators,
          it.digits,
          it.anys,
          it.classes,
          it.loops,
          it.skips,
          it.trailingSkips,
          it.notAtEnd,
          it.wildcards,
          it.unsettled,
          it.nots,
          it.sequences,
          it.repeats,
          it.listed,
          it.notsBefore,
          it.sequencesBefore,
          it.repeatsBefore,
          it.listedBefore,
        ),
      );
      if (isLast && this.word + 1 === word) return;
      this.program.implied.add(filled(64, 0n));
      this.masks.become(
        new Masks(
          /* bytes */ 0n,
          /* escapes */ 0n,
          /* separators */ 0n,
          /* digits */ 0n,
          /* anys */ 0n,
          /* classes */ 0n,
          /* loops */ 0n,
          /* skips */ 0n,
          /* trailingSkips */ 0n,
          /* notAtEnd */ 0n,
          /* wildcards */ 0n,
          /* unsettled */ 0n,
          /* nots */ 0n,
          /* sequences */ 0n,
          /* repeats */ 0n,
          /* listed */ 0n,
          (it.notsBefore + popcount64(it.nots)) >>> 0,
          (it.sequencesBefore + popcount64(it.sequences)) >>> 0,
          (it.repeatsBefore + popcount64(it.repeats)) >>> 0,
          (it.listedBefore + popcount64(it.listed)) >>> 0,
        ),
      );
      this.word++;
    }
  }

  /** `nodes` match wherever the next node that `at` is asked for does. */
  imply(this: Pinned<Reader>, nodes: Nodes): void {
    "use inline";
    if (this.nextImplies.mask === 0n) {
      this.nextImplies = nodes;
      return;
    }
    if (this.nextImplies.word === nodes.word) {
      this.nextImplies = this.nextImplies.withMask(this.nextImplies.mask | nodes.mask);
      return;
    }
    this.program.far.push(nodes);
  }

  implyNode(this: Pinned<Reader>, node: u32): void {
    "use noinline";
    this.imply(new Nodes(Math.trunc(node / 64), wrapU64(1n << u64(node % 64))));
  }

  /** The nodes in `from..to` take nothing. */
  leaveOut(this: Pinned<Reader>, from: usize, to: usize): void {
    "use noinline";
    if (to - from === 1 && 0 + Math.trunc(from / 64) === this.word) {
      this.masks.bytes |= wrapU64(1n << u64(from % 64));
      return;
    }
    this.leaveOutMany(from, to);
  }

  leaveOutMany(this: Pinned<Reader>, from: usize, to: usize): void {
    "use cold";
    while (from < to) {
      this.store(Math.trunc(from / 64), false);
      const end = Math.min(to, (Math.trunc(from / 64) + 1) * 64);
      this.masks.bytes |= wrapU64((0xffffffffffffffffn >> u64(64 - (end - from))) << u64(from % 64));
      from = end;
    }
  }

  /** Reads a sequence like `{1..3}`. `bit` is for its `{`, and `after` is the node after its `}`. */
  sequence(this: Pinned<Reader>, bit: u64, written: Bytes, after: usize): void {
    "use cold";
    this.masks.bytes |= bit;
    const first = after - written.length - 2;
    const sequence = Sequence.read(written);
    if (sequence === null) {
      this.leaveOutMany(first, after);
      return;
    }
    this.masks.sequences |= bit;
    this.masks.unsettled |= bit;
    // Its digits are the last nodes, so that the last digit goes on after the sequence.
    const digits = after - sequence.longest();
    this.program.sequences.push(sequence);
    this.leaveOutMany(first + 1, digits);
    for (let digit = digits; digit < after; digit++) {
      this.implyNode(first >>> 0);
      const bit = this.at(digit);
      this.masks.bytes |= bit;
      this.masks.digits |= bit;
    }
    this.implyNode(first >>> 0);
  }
}

/** Filling a cache costs about as much as this many walks over ordinary paths. */
const PROGRAM_CACHES_AFTER: u8 = 16;

/** A path of this length makes up for it by itself. */
const PROGRAM_IS_LONG: usize = 0x200;

/** What rules nodes out at an index of the path. See `Masks.wildcards` and `Masks.notAtEnd`. */
class Place implements Value {
  constructor(
    readonly isClosed: boolean,
    readonly isAtEnd: boolean,
  ) {}
}

/** What a `Program` is matched on. */
class On implements Value {
  constructor(
    public program: Pinned<Program>,
    readonly masks: Lasting<Masks[]>,
    readonly implied: Lasting<u64[]>,
    /** The pattern from the byte that the first node stands for. */
    readonly pattern: Bytes,
    readonly path: Bytes,
    /** The index of the path where the first node has to match. */
    readonly first: usize,
    readonly isWindows: boolean,
    /** `Dots.Match` unless the path has a closed segment. */
    readonly dots: Dots,
  ) {}

  isClosedAt(this: Pinned<On>, index: usize): boolean {
    "use inline";
    return this.dots !== Dots.Match && isClosedSegmentAt(this.path, index >>> 0, this.dots, this.isWindows);
  }

  /** Matches without a `Cache`. */
  walk(this: Pinned<On>): boolean {
    "use inline";
    const go = this.go(null, null);
    if (!(go instanceof ThrownBool)) return false;
    return go.error;
  }

  /** See `Walk.go`. */
  go(this: Pinned<On>, from: [usize, Lasting<u64[]>] | null, cache: Pinned<MatcherCache> | null): [u32, usize] | ThrownBool {
    "use inline";
    if (this.masks.length === 1) {
      const result = WalkU64s1.go(this, from, cache);
      if (result instanceof ThrownBool) return result;
      return result;
    }
    const result = WalkSmallVecU64s4.go(this, from, cache);
    if (result instanceof ThrownBool) return result;
    return result;
  }

  /** Returns true if `node`, an escape, a class or a digit, takes `byte` or `character`. */
  takes(this: Pinned<On>, node: usize, byte: u8, character: u32): boolean {
    "use cold";
    // Only to rule out most bytes. `Sequence.has` decides.
    const item = this.pattern[node];
    if (item === ch("\\")) {
      const at = node >>> 0;
      let wanted: u8 = ch("\\");
      let at2: u32 = at;
      const ref = new Ref<u8>(wanted);
      const ref2 = new Ref<u32>(at2);
      unescape(ref, this.pattern, ref2);
      wanted = ref.value;
      at2 = ref2.value;
      return wanted === byte;
    }
    if (item === ch("[")) return classHas(this.pattern, node >>> 0, character) === true;
    if ((byte >= 48 && byte <= 57) || byte === 45 || (byte >= 65 && byte <= 122)) return true;
    return false;
  }

  /** Decides the sequence number `number` at `node`, which a later node has put into `set`. */
  hasSequence(this: Pinned<On>, index: usize, set: Lasting<u64[]>, node: usize, number: u32): boolean {
    "use cold";
    const sequence = this.program.sequences.room[number];
    const close = indexOfCharPos(this.pattern, ch("}"), node) ?? node;
    const rest = cut(this.path, index);
    let holds: boolean =
      sequence.hasNothing() && holdsFor(close + 1, node => (set[Math.trunc(node / 64)] & wrapU64(1n << u64(node % 64))) !== 0n);
    if (!holds) {
      const end = Math.min(rest.length, sequence.longest()) + 1;
      holds = anyFrom(1, end, i => {
        const node = close + 1 - i;
        return (set[Math.trunc(node / 64)] & wrapU64(1n << u64(node % 64))) !== 0n && sequence.has(cut(rest, 0, i));
      });
    }
    return holds;
  }

  /** Adds the nodes of the list that `list` starts with to `set`, except those that `place` rules out. */
  add(this: Pinned<On>, list: Lasting<Nodes[]>, place: Place, set: Lasting<u64[]>): void {
    "use cold";
    for (const it of list) {
      const masks = this.masks[it.getWord()];
      let mask = it.mask;
      if (place.isClosed) mask &= wrapU64(~masks.wildcards);
      if (place.isAtEnd) mask &= wrapU64(~masks.notAtEnd);
      set[it.getWord()] |= mask;
      if ((it.word & NODES_IS_LAST) !== 0) break;
    }
  }
}

/** Takes the steps before `index` that are simple enough for it. See `takeSimpleSteps`. */
function SetTakeSimpleSteps(self: Pinned<Vec<u64>>, on: Pinned<On>, index: Ref<usize>): boolean {
  return true;
}

/**
 * The steps of a `Walk` that most paths consist of, for a pattern of up to 64 nodes: an ASCII byte, and only literals, `?`, `*`,
 * `** /` and plain groups at work. It stops before any other step. Returns false if it arrives at an empty set.
 */
function takeSimpleSteps(on: Pinned<On>, set: Ref<u64>, index: Ref<usize>): boolean {
  "use inline";
  if (on.implied.length !== 64) return true;
  const masks = on.masks[0];
  const implied = on.implied;
  const pattern = zeros(64);
  const len = Math.min(on.pattern.length, 64);
  pattern.set(cut(on.pattern, 0, len));
  const notSimple: u64 = masks.escapes | masks.digits | masks.classes;
  const notSimplySettled: u64 = masks.nots | masks.sequences | masks.listed;
  outer: while (index.value > on.first) {
    const byte = on.path[index.value - 1];
    const before: u64 = set.value >> 1n;
    if (byte >= 128 || (before & notSimple) !== 0n) break;
    const x = byte === ch("/") || (on.isWindows && byte === ch("\\"));
    let now = x
      ? (before & masks.separators) | (wrapU64(set.value << 1n) & masks.skips)
      : (before & masks.anys) | (set.value & (masks.skips | masks.loops));
    let bytes: u64 = before & masks.bytes;
    while (bytes !== 0n) {
      const node = ctz64(bytes);
      if (pattern[node % 64] === byte) now |= wrapU64(1n << u64(node));
      bytes &= wrapU64(bytes - 1n);
    }
    let todo: u64 = now & masks.unsettled;
    while (todo !== 0n) {
      const node = (63 - clz64(todo)) >>> 0;
      if ((notSimplySettled & wrapU64(1n << u64(node))) !== 0n) break outer;
      todo ^= wrapU64(1n << u64(node));
      now |= implied[node % 64];
      todo |= implied[node % 64] & masks.unsettled;
    }
    set.value = now;
    index.value--;
    if (now === 0n) return false;
  }
  return true;
}

function empty(given: usize): Lasting<u64[]> {
  return [0n];
}

function words(self: Lasting<u64[]>): Lasting<u64[]> {
  return self;
}

function SetMasks(on: Pinned<On>): Lasting<Masks[]> {
  return subarray(on.masks, 0, 1);
}

function u64s1TakeSimpleSteps(self: Lasting<u64[]>, on: Pinned<On>, index: Ref<usize>): boolean {
  "use inline";
  const ref = new Ref<u64>(self[0]);
  const result = takeSimpleSteps(on, ref, index);
  self[0] = ref.value;
  return result;
}

function smallVecEmpty(words: usize): Vec<u64> {
  return vecOf<u64>(filled(words, 0n));
}

function smallVecWords(self: Pinned<Vec<u64>>): Lasting<u64[]> {
  return self.all();
}

function smallVecWordsMut(self: Pinned<Vec<u64>>): Lasting<u64[]> {
  return self.all();
}

/** A walk over the path, from its end to its start. */
class WalkSmallVecU64s4 implements Value {
  constructor(
    /**
     * `sets[0]` is for `index`. While the bytes from `index` on aren't ASCII, `sets[n]` is for `index + n`: a character has up to
     * four bytes.
     */
    readonly sets: Inline<Lasting<Pinned<Vec<u64>>[]>, 5>,
    /** See `Program`. */
    readonly idle: Inline<Pinned<Vec<u64>>>,
    /** One more than the length of the path before the first step. */
    public index: usize,
  ) {}

  /** Makes `sets[0]` the nodes that take the byte at `index`, which isn't ASCII, or the character there. */
  takeCharacter(this: Pinned<WalkSmallVecU64s4>, on: Pinned<On>, isClosed: boolean): void {
    "use cold";
    rotate(this.sets, 0, 5, 5 - 1);
    const byte = on.path[this.index];
    const [character, len]: [u32, u8] = decodeRuneAt(on.path, this.index);
    const now = this.sets[0];
    const later = this.sets[1];
    const later2 = this.sets[2];
    const later3 = this.sets[3];
    const later4 = this.sets[4];
    const afterByte = smallVecWords(later);
    const afterCharacter = smallVecWords([later, later2, later3, later4][len - 1]);
    const all = smallVecU64s4Masks(on);
    for (let word = 0; word < all.length; word++) {
      const masks = all[word];
      const at = word + 1;
      let next: u64 =
        (((afterCharacter[word] >> 1n) | (at < afterCharacter.length ? wrapU64(afterCharacter[at] << 63n) : 0n)) & masks.anys) |
        (afterByte[word] & masks.skips) |
        (afterCharacter[word] & masks.loops);
      const at2 = word + 1;
      const at3 = word + 1;
      let others: u64 =
        (((afterByte[word] >> 1n) | (at2 < afterByte.length ? wrapU64(afterByte[at2] << 63n) : 0n)) & (masks.bytes | masks.escapes)) |
        (((afterCharacter[word] >> 1n) | (at3 < afterCharacter.length ? wrapU64(afterCharacter[at3] << 63n) : 0n)) & masks.classes);
      while (others !== 0n) {
        const node = ctz64(others);
        if (
          (masks.bytes & wrapU64(1n << u64(node))) !== 0n
            ? on.pattern[word * 64 + node] === byte
            : on.takes(word * 64 + node, byte, character)
        )
          next |= wrapU64(1n << u64(node));
        others &= wrapU64(others - 1n);
      }
      if (isClosed) next &= wrapU64(~masks.wildcards);
      smallVecWordsMut(now)[word] = next;
    }
  }

  /** Settles the idle set, and adds what follows from it to the set for `index`. */
  settleIdle(this: Pinned<WalkSmallVecU64s4>, on: Pinned<On>, isClosed: boolean): void {
    "use noinline";
    copyOver(smallVecWordsMut(this.idle), 0, smallVecWords(this.sets[0]));
    walkSettle(on, this.index, isClosed, smallVecWordsMut(this.idle), smallVecU64s4Masks);
    const all = smallVecU64s4Masks(on);
    for (let word = 0; word < all.length; word++) {
      const masks = all[word];
      let repeated: u64 = smallVecWords(this.idle)[word] & masks.repeats;
      while (repeated !== 0n) {
        const bit = isolateLowestOneU64(repeated);
        repeated ^= bit;
        const number = (masks.repeatsBefore + popcount64(masks.repeats & wrapU64(bit - 1n))) >>> 0;
        const list = subarray(on.program.ends.room, on.program.repeats.room[number], on.program.ends.length);
        const anywhere: Place = new Place(false, false);
        on.add(list, anywhere, smallVecWordsMut(this.sets[0]));
      }
    }
  }

  /**
   * Walks from the end of the path or, with `from`, from the index for which that is the set.
   *
   * Walks to the start of the path and returns the answer as an error. With a cache, takes at least one step, and stops when
   * the next step may be in the cache. Then it returns the state and the index.
   *
   * How a step settles its set: a value is (node, idle or not, index). In the idle set, every value depends only on later
   * nodes of the idle set, since it has no steps back. In the other set, every value depends on later nodes of that set or
   * on the idle set. So "the idle set from the last node to the first, then the other one from the last node to the
   * first" visits every value after the ones it depends on, and a `!(` only reads values that are final.
   */
  static go(on: Pinned<On>, from: [usize, Lasting<u64[]>] | null, cache: Pinned<MatcherCache> | null): [u32, usize] | ThrownBool {
    "use noinline";
    const walk = pinned(
      new WalkSmallVecU64s4(
        [
          smallVecEmpty(on.masks.length),
          smallVecEmpty(on.masks.length),
          smallVecEmpty(on.masks.length),
          smallVecEmpty(on.masks.length),
          smallVecEmpty(on.masks.length),
        ],
        smallVecEmpty(on.masks.length),
        on.path.length + 1,
      ),
    );
    if (from !== null) {
      const [index, set] = from;
      copyOver(smallVecWordsMut(walk.sets[0]), 0, set);
      walk.index = index;
    }
    const hasRepeats = on.program.repeats.length !== 0;
    const isSimple = !hasRepeats && cache === null && on.dots === Dots.Match;
    while (walk.index > on.first) {
      if (isSimple && walk.index <= on.path.length) {
        const ref = new Ref<usize>(walk.index);
        const result = SetTakeSimpleSteps(walk.sets[0], on, ref);
        walk.index = ref.value;
        if (!result) return new ThrownBool(false);
        if (walk.index === on.first) break;
      }
      walk.index--;
      const isClosed = on.isClosedAt(walk.index);
      const at = walk.index;
      const byte = at < on.path.length ? on.path[at] : null;
      if (byte !== null && byte < 128) {
        walkTakeByte(on, byte, isClosed, smallVecWordsMut(walk.sets[0]), smallVecU64s4Masks);
      } else if (byte !== null) {
        walk.takeCharacter(on, isClosed);
      } else {
        const end = on.pattern.length;
        smallVecWordsMut(walk.sets[0])[Math.trunc(end / 64)] |= wrapU64(1n << u64(end % 64));
      }
      if (hasRepeats) walk.settleIdle(on, isClosed);
      walkSettle(on, walk.index, isClosed, smallVecWordsMut(walk.sets[0]), smallVecU64s4Masks);
      if (byte === null) {
        let carry: u64 = 0n;
        const all = smallVecWordsMut(walk.sets[0]);
        const maskss = smallVecU64s4Masks(on);
        const count = Math.min(all.length, maskss.length);
        for (let i = 0; i < count; i++) {
          const masks = maskss[i];
          const globstars: u64 = wrapU64(all[i] << 1n) | carry;
          carry = all[i] >> 63n;
          all[i] |= globstars & masks.trailingSkips;
        }
      }
      // No character goes on over a byte that starts one. Inside one, a character that starts further ahead may still go on
      // with an earlier set.
      const startsCharacter = !(byte !== null && byte >= 128 && byte <= 191);
      const sets = startsCharacter ? 1 : 4;
      const all = walk.sets;
      if (
        allFrom(0, sets, i => {
          return smallVecWords(all[i]).every(x => x === 0n);
        })
      ) {
        if (cache !== null && sets === 1) return [CACHE_NO, walk.index];
        return new ThrownBool(false);
      }
      if (
        cache !== null &&
        (walk.index === on.first ||
          ((on.path[walk.index - 1] < 128 || (cache.hasCharacters && startsCharacter)) && !on.isClosedAt(walk.index - 1)))
      ) {
        const state = cache.stateOf(smallVecWords(walk.sets[0]));
        if (state !== null) return [state, walk.index];
        cache = null;
      }
    }
    return new ThrownBool((smallVecWords(walk.sets[0])[0] & 1n) !== 0n);
  }
}

/** A walk over the path, from its end to its start. */
class WalkU64s1 implements Value {
  constructor(
    /**
     * `sets[0]` is for `index`. While the bytes from `index` on aren't ASCII, `sets[n]` is for `index + n`: a character has up to
     * four bytes.
     */
    readonly sets: Inline<Lasting<Lasting<u64[]>[]>, 5>,
    /** See `Program`. */
    readonly idle: Inline<Lasting<u64[]>, 1>,
    /** One more than the length of the path before the first step. */
    public index: usize,
  ) {}

  /** Makes `sets[0]` the nodes that take the byte at `index`, which isn't ASCII, or the character there. */
  takeCharacter(this: Pinned<WalkU64s1>, on: Pinned<On>, isClosed: boolean): void {
    "use cold";
    rotate(this.sets, 0, 5, 5 - 1);
    const byte = on.path[this.index];
    const [character, len]: [u32, u8] = decodeRuneAt(on.path, this.index);
    const now = this.sets[0];
    const later: Lasting<u64[]> = this.sets[1].slice();
    const later2: Lasting<u64[]> = this.sets[2].slice();
    const later3: Lasting<u64[]> = this.sets[3].slice();
    const later4: Lasting<u64[]> = this.sets[4].slice();
    const afterCharacter: Lasting<u64[]> = words([later, later2, later3, later4][len - 1]);
    const all = SetMasks(on);
    for (let word = 0; word < all.length; word++) {
      const masks = all[word];
      const at = word + 1;
      let found: u64 =
        (((afterCharacter[word] >> 1n) | (at < afterCharacter.length ? wrapU64(afterCharacter[at] << 63n) : 0n)) & masks.anys) |
        (later[word] & masks.skips) |
        (afterCharacter[word] & masks.loops);
      const at2 = word + 1;
      const at3 = word + 1;
      let others: u64 =
        (((later[word] >> 1n) | (at2 < later.length ? wrapU64(later[at2] << 63n) : 0n)) & (masks.bytes | masks.escapes)) |
        (((afterCharacter[word] >> 1n) | (at3 < afterCharacter.length ? wrapU64(afterCharacter[at3] << 63n) : 0n)) & masks.classes);
      while (others !== 0n) {
        const node = ctz64(others);
        if (
          (masks.bytes & wrapU64(1n << u64(node))) !== 0n
            ? on.pattern[word * 64 + node] === byte
            : on.takes(word * 64 + node, byte, character)
        )
          found |= wrapU64(1n << u64(node));
        others &= wrapU64(others - 1n);
      }
      if (isClosed) found &= wrapU64(~masks.wildcards);
      now[word] = found;
    }
  }

  /** Settles the idle set, and adds what follows from it to the set for `index`. */
  settleIdle(this: Pinned<WalkU64s1>, on: Pinned<On>, isClosed: boolean): void {
    "use noinline";
    copyOver(this.idle, 0, this.sets[0]);
    walkSettle(on, this.index, isClosed, this.idle, SetMasks);
    const all = SetMasks(on);
    for (let word = 0; word < all.length; word++) {
      const masks = all[word];
      let repeated: u64 = this.idle[word] & masks.repeats;
      while (repeated !== 0n) {
        const bit = isolateLowestOneU64(repeated);
        repeated ^= bit;
        const number = (masks.repeatsBefore + popcount64(masks.repeats & wrapU64(bit - 1n))) >>> 0;
        const list = subarray(on.program.ends.room, on.program.repeats.room[number], on.program.ends.length);
        const anywhere: Place = new Place(false, false);
        on.add(list, anywhere, this.sets[0]);
      }
    }
  }

  /**
   * Walks from the end of the path or, with `from`, from the index for which that is the set.
   *
   * Walks to the start of the path and returns the answer as an error. With a cache, takes at least one step, and stops when
   * the next step may be in the cache. Then it returns the state and the index.
   *
   * How a step settles its set: a value is (node, idle or not, index). In the idle set, every value depends only on later
   * nodes of the idle set, since it has no steps back. In the other set, every value depends on later nodes of that set or
   * on the idle set. So "the idle set from the last node to the first, then the other one from the last node to the
   * first" visits every value after the ones it depends on, and a `!(` only reads values that are final.
   */
  static go(on: Pinned<On>, from: [usize, Lasting<u64[]>] | null, cache: Pinned<MatcherCache> | null): [u32, usize] | ThrownBool {
    "use noinline";
    const walk = pinned(
      new WalkU64s1(
        [empty(on.masks.length), empty(on.masks.length), empty(on.masks.length), empty(on.masks.length), empty(on.masks.length)],
        empty(on.masks.length).slice(),
        on.path.length + 1,
      ),
    );
    if (from !== null) {
      const [index, set] = from;
      copyOver(walk.sets[0], 0, set);
      walk.index = index;
    }
    const hasRepeats = on.program.repeats.length !== 0;
    const isSimple = !hasRepeats && cache === null && on.dots === Dots.Match;
    while (walk.index > on.first) {
      if (isSimple && walk.index <= on.path.length) {
        const ref = new Ref<usize>(walk.index);
        const result = u64s1TakeSimpleSteps(walk.sets[0], on, ref);
        walk.index = ref.value;
        if (!result) return new ThrownBool(false);
        if (walk.index === on.first) break;
      }
      walk.index--;
      const isClosed = on.isClosedAt(walk.index);
      const at = walk.index;
      const byte = at < on.path.length ? on.path[at] : null;
      if (byte !== null && byte < 128) {
        walkTakeByte(on, byte, isClosed, walk.sets[0], SetMasks);
      } else if (byte !== null) {
        walk.takeCharacter(on, isClosed);
      } else {
        const end = on.pattern.length;
        walk.sets[0][Math.trunc(end / 64)] |= wrapU64(1n << u64(end % 64));
      }
      if (hasRepeats) walk.settleIdle(on, isClosed);
      walkSettle(on, walk.index, isClosed, walk.sets[0], SetMasks);
      if (byte === null) {
        let carry: u64 = 0n;
        const all = walk.sets[0];
        const maskss = SetMasks(on);
        const count = Math.min(all.length, maskss.length);
        for (let i = 0; i < count; i++) {
          const masks = maskss[i];
          const globstars: u64 = wrapU64(all[i] << 1n) | carry;
          carry = all[i] >> 63n;
          all[i] |= globstars & masks.trailingSkips;
        }
      }
      // No character goes on over a byte that starts one. Inside one, a character that starts further ahead may still go on
      // with an earlier set.
      const startsCharacter = !(byte !== null && byte >= 128 && byte <= 191);
      const sets = startsCharacter ? 1 : 4;
      const all = walk.sets;
      if (
        allFrom(0, sets, i => {
          return all[i].every(x => x === 0n);
        })
      ) {
        if (cache !== null && sets === 1) return [CACHE_NO, walk.index];
        return new ThrownBool(false);
      }
      if (
        cache !== null &&
        (walk.index === on.first ||
          ((on.path[walk.index - 1] < 128 || (cache.hasCharacters && startsCharacter)) && !on.isClosedAt(walk.index - 1)))
      ) {
        const state = cache.stateOf(walk.sets[0]);
        if (state !== null) return [state, walk.index];
        cache = null;
      }
    }
    return new ThrownBool((walk.sets[0][0] & 1n) !== 0n);
  }
}

/** Turns `set`, which is for the index after an ASCII `byte`, into the nodes that take the byte. */
function walkTakeByte(
  on: Pinned<On>,
  byte: u8,
  isClosed: boolean,
  set: Lasting<u64[]>,
  masks: (self: Pinned<On>) => Lasting<Masks[]>,
): void {
  "use inline";
  const isSeparator = byte === ch("/") || (on.isWindows && byte === ch("\\"));
  let below: u64 = 0n;
  const all = masks(on);
  for (let word = 0; word < all.length; word++) {
    const masks = all[word];
    const after = set[word];
    const at = word + 1;
    const before: u64 = (after >> 1n) | (at < set.length ? wrapU64(set[at] << 63n) : 0n);
    // In a long pattern, few nodes are at work at a time.
    if ((before | after | below) === 0n) continue;
    let found = isSeparator
      ? (before & masks.separators) | ((wrapU64(after << 1n) | below) & masks.skips)
      : (before & masks.anys) | (after & (masks.skips | masks.loops));
    below = after >> 63n;
    let bytes: u64 = before & masks.bytes;
    while (bytes !== 0n) {
      const node = ctz64(bytes);
      if (on.pattern[word * 64 + node] === byte) found |= wrapU64(1n << u64(node));
      bytes &= wrapU64(bytes - 1n);
    }
    let others: u64 = before & (masks.escapes | masks.digits | masks.classes);
    while (others !== 0n) {
      const node = ctz64(others);
      if (on.takes(word * 64 + node, byte, byte)) found |= wrapU64(1n << u64(node));
      others &= wrapU64(others - 1n);
    }
    if (isClosed) found &= wrapU64(~masks.wildcards);
    set[word] = found;
  }
}

/** Adds to `set` the nodes that match at `index` because another node of `set` does. */
function walkSettle(
  on: Pinned<On>,
  index: usize,
  isClosed: boolean,
  set: Lasting<u64[]>,
  masks: (self: Pinned<On>) => Lasting<Masks[]>,
): void {
  "use inline";
  const isAtEnd = index === on.path.length;
  const all = masks(on);
  for (let i = all.length - 1; i >= 0; i--) {
    const masks = all[i];
    if (set[i] === 0n) continue;
    let allowed: u64 = 0xffffffffffffffffn;
    if (isClosed) allowed = wrapU64(~masks.wildcards);
    if (isAtEnd) allowed &= wrapU64(~masks.notAtEnd);
    let now = set[i];
    let todo: u64 = now & masks.unsettled;
    while (todo !== 0n) {
      const at = 63 - clz64(todo);
      const bit = wrapU64(1n << u64(at));
      todo ^= bit;
      if (((masks.nots | masks.sequences | masks.listed) & bit) !== 0n) {
        set[i] = now;
        if ((masks.nots & bit) !== 0n) {
          const any_ = on.pattern.length + 1 + ((masks.notsBefore + popcount64(masks.nots & wrapU64(bit - 1n))) >>> 0);
          if ((set[Math.trunc(any_ / 64)] & wrapU64(1n << u64(any_ % 64))) !== 0n) {
            now ^= bit;
            continue;
          }
        } else if ((masks.sequences & bit) !== 0n) {
          const number = (masks.sequencesBefore + popcount64(masks.sequences & wrapU64(bit - 1n))) >>> 0;
          if (!on.hasSequence(index, set, i * 64 + at, number)) {
            now ^= bit;
            continue;
          }
        }
        if ((masks.listed & bit) !== 0n) {
          const list = (masks.listedBefore + popcount64(masks.listed & wrapU64(bit - 1n))) >>> 0;
          const list2 = subarray(on.program.far.room, on.program.lists.room[list], on.program.far.length);
          const place: Place = new Place(isClosed, isAtEnd);
          on.add(list2, place, set);
          now = set[i];
          todo |= now & masks.unsettled & wrapU64(bit - 1n);
        }
      }
      const implied: u64 = on.implied[i * 64 + at] & allowed;
      now |= implied;
      todo |= implied & masks.unsettled;
    }
    set[i] = now;
  }
}

/**
 * Remembers the steps of `Walk`s over earlier paths. A state is a set of nodes. For an ASCII byte outside closed segments, the
 * set for an index follows from that byte and the set for the next index, so each such step is worked out once per pattern.
 * After that it's one lookup.
 *
 * The same holds for a well-formed character of several bytes and the set for the index after it. Its last bytes lead through
 * states that stand for no set, only for the state and the bytes that they come from.
 *
 * Threads share it without a lock. Each entry of `steps` is complete in itself, and a state is never changed or removed.
 * Two threads may add the same set as two states, which does no harm. When `states` is full, new steps are worked out each time.
 */
class MatcherCache implements Value {
  readonly takenAt: Inline<Lasting<u32[]>, 1>;

  get taken(): u32 {
    return this.takenAt[0];
  }

  set taken(x: u32) {
    this.takenAt[0] = x;
  }

  readonly isFullAt: Inline<Lasting<boolean[]>, 1>;

  get isFull(): boolean {
    return this.isFullAt[0];
  }

  set isFull(x: boolean) {
    this.isFullAt[0] = x;
  }

  constructor(
    readonly isWindows: boolean,
    /** It has steps for characters that aren't ASCII. */
    readonly hasCharacters: boolean,
    /** For each byte, where its entry is in the part of `steps` that belongs to a state. */
    readonly columns: Inline<Bytes, 256>,
    /**
     * For each state: whether the pattern matches if the path starts here (`NO`, `YES`), then one entry per column:
     * the state before that byte. A state is written as the index of its first column. 0 means not known yet.
     * For a state inside a character, the first entry is `INSIDE` plus 4 times the state after the character plus the number of
     * bytes between the two.
     */
    readonly steps: Lasting<u32[]>,
    readonly states: Lasting<(Pinned<Vec<u64>> | null)[]>,
    /** Number of states that are taken. */
    taken: u32,
    isFull: boolean,
    /** Number of entries per state. */
    readonly stride: u32,
    /** The state for the end of the path. */
    public end: u32,
  ) {
    this.takenAt = [taken];
    this.isFullAt = [isFull];
  }

  static of(program: Pinned<Program>, glob: Bytes, isWindows: boolean, states: u32): Pinned<MatcherCache> | null {
    "use cold";
    if (program.sequences.length !== 0 || program.masks.length > 4) return null;
    const on = pinned(program.on(glob, NOTHING, 0, isWindows, Dots.Match));
    // All characters that aren't ASCII are alike to a class or an escape that has none of them.
    const hasCharacters = allFrom(0, on.pattern.length, i => {
      const bit = wrapU64(1n << u64(i % 64));
      const masks = program.masks.room[Math.trunc(i / 64)];
      const end =
        (masks.classes & bit) !== 0n
          ? (classEnd(on.pattern, i) ?? i)
          : (masks.escapes & bit) !== 0n
            ? Math.min(i + 2, on.pattern.length)
            : i;
      return isAscii(cut(on.pattern, i, end));
    });
    // Bytes that no node tells apart share a column.
    const columns = repeated(CACHE_NOT_ASCII, 256);
    columns.fill(1, 0, 128);
    let count: u8 = 2;
    // These ranges are all that it takes to tell whether a sequence of bytes is well-formed.
    const all: Lasting<[usize, usize][]> = [
      [128, 143],
      [144, 159],
      [160, 191],
      [194, 223],
      [224, 224],
      [225, 236],
      [237, 237],
      [238, 239],
      [240, 240],
      [241, 243],
      [244, 244],
    ];
    for (const range of all) {
      if (hasCharacters) {
        const from = range[0];
        const to = range[1] + 1;
        columns.fill(count, from, to);
        count = (count + 1) & 255;
      }
    }
    const split = (isMember: (a: u8) => boolean): true | null => {
      // For each column, the new column of its members.
      const moved = zeros(256);
      const hasOthers = filled256Boolean(false);
      for (let byte = 0; byte < 256; byte++) {
        const more = !isMember(byte);
        hasOthers[columns[byte]] ||= more;
      }
      for (let byte = 0; byte < 256; byte++) {
        const column = columns[byte];
        if (column !== CACHE_NOT_ASCII && hasOthers[column] && isMember(byte)) {
          if (moved[column] === 0) {
            moved[column] = count;
            const checkedAddU82 = checkedAddU8(count, 1);
            if (checkedAddU82 === null) return null;
            count = checkedAddU82;
          }
          columns[byte] = moved[column];
        }
      }
      return true;
    };
    if (split(byte => byte === ch("/") || (isWindows && byte === ch("\\"))) === null) return null;
    const seen = filled256Boolean(false);
    const pattern = on.pattern;
    for (let node = 0; node < pattern.length; node++) {
      const wanted = pattern[node];
      const bit = wrapU64(1n << u64(node % 64));
      const masks = program.masks.room[Math.trunc(node / 64)];
      if (((masks.classes | masks.escapes) & bit) !== 0n) {
        if (split(byte => byte < 128 && on.takes(node, byte, byte)) === null) return null;
      } else {
        if ((masks.bytes & bit) !== 0n) {
          const old = seen[wanted];
          seen[wanted] = true;
          if (!old) {
            if (split(byte => byte === wanted) === null) return null;
          }
        }
      }
    }
    const stride = count + 1;
    const bytes = kept(columns);
    const end = Math.imul(states, stride) >>> 0;
    const vec = pinned(new Vec<u32>());
    vec.reserve(end);
    for (let i = 0; i < end; i++) vec.push(0);
    const steps = vec.all();
    const vec2 = pinned(new Vec<Pinned<Vec<u64>> | null>());
    vec2.reserve(states);
    for (let i = 0; i < states; i++) vec2.push(newOnce<Pinned<Vec<u64>>>());
    const cache = pinned(
      new MatcherCache(
        isWindows,
        hasCharacters,
        /* columns */ bytes.slice(),
        steps,
        /* states */ vec2.all(),
        /* taken */ 0,
        /* isFull */ false,
        stride,
        /* end */ 0,
      ),
    );
    if (cache.stateOf(subarray([0n, 0n, 0n, 0n], 0, program.masks.length)) === null) return null;
    const leave = cache.leave(on, null, 0);
    const result = leave instanceof ThrownBool ? null : leave;
    if (result === null) return null;
    cache.end = result[0];
    return cache;
  }

  /** Returns the state for `set`. Adds it if there's room. */
  stateOf(this: Pinned<MatcherCache>, set: Lasting<u64[]>): u32 | null {
    const taken = Math.min(this.states.length, this.takenAt[0]);
    const all = this.states;
    const index = positionFrom(0, taken, i => {
      const item = all[i];
      return item !== null && isSameList(item.all(), set, (x, y) => x === y);
    });
    if (index !== null) return ((Math.imul(index >>> 0, this.stride) >>> 0) + 1) >>> 0;
    if (taken === this.states.length) {
      this.isFullAt[0] = true;
      return null;
    }
    const index2 = Relaxed.add(this.takenAt, 0, 1);
    if (index2 >= this.states.length) return null;
    if (this.states[index2] === null) {
      const turn = beginOnce(addressOfElement(this.states, index2));
      try {
        if (this.states[index2] === null) {
          this.states[index2] = null;
          this.states[index2] = pinned(vecCopied(set, 64));
        }
      } finally {
        endOnce(turn);
      }
    }
    const answer = (set[0] & 1n) !== 0n ? CACHE_YES : CACHE_NO;
    const at = (((Math.imul(index2 >>> 0, this.stride) >>> 0) + 1) >>> 0) - 1;
    this.steps[at] = answer;
    return ((Math.imul(index2 >>> 0, this.stride) >>> 0) + 1) >>> 0;
  }

  /** Returns whether the first node matches at the start of `text`, if every step for that is known. */
  answer(this: Pinned<MatcherCache>, text: Bytes): Answer {
    "use inline";
    let state: u32 = this.end;
    const steps = this.steps;
    const columns = this.columns;
    for (let i = text.length - 1; i >= 0; i--) {
      const byte = text[i];
      state = steps[state + columns[byte]];
      if (state <= CACHE_NO) {
        if (state === 1) return Answer.No;
        if (byte >= 128 && !this.hasCharacters) return Answer.NotAscii;
        return Answer.Unknown;
      }
    }
    const step = steps[state - 1];
    if (step === 2) return Answer.Yes;
    if (step === 1) return Answer.No;
    return Answer.Unknown;
  }

  /** `Cache.answer` for the other `Dots`, which come to the same unless a segment from `first` on starts with a `.`. */
  answerWithoutDots(this: Pinned<MatcherCache>, path: Bytes, first: usize): Answer {
    "use noinline";
    if (first > 0 && path[first - 1] === ch(".")) return Answer.Unknown;
    let state: u32 = this.end;
    const end = path.length;
    for (let index = end - 1; index >= first; index--) {
      const byte = path[index];
      if (byte === ch(".") && (index === 0 || isSeparator(path[index - 1], this.isWindows))) return Answer.Unknown;
      const at = state + this.columns[byte];
      state = this.steps[at];
      if (state <= CACHE_NO) {
        if (state === 1) return Answer.No;
        return Answer.Unknown;
      }
    }
    const at = state - 1;
    const step = this.steps[at];
    if (step === 2) return Answer.Yes;
    if (step === 1) return Answer.No;
    return Answer.Unknown;
  }

  /**
   * `first` is the index of the path where the first node has to match. `dots` is `Dots.Match` unless the path has a closed
   * segment.
   */
  matches(this: Pinned<MatcherCache>, program: Pinned<Program>, glob: Bytes, path: Bytes, first: usize, dots: Dots): boolean {
    "use inline";
    let index: usize = path.length;
    let state: u32 = this.end;
    if (dots === Dots.Match) {
      // This is where a pattern that's matched often spends its time.
      const steps = this.steps;
      const columns = this.columns;
      for (let i = path.length - 1; i >= first; i--) {
        const byte = path[i];
        const entry = state + columns[byte];
        const next = steps[entry];
        if (next <= CACHE_NO) {
          if (next === CACHE_NO) return false;
          break;
        }
        state = next;
        index--;
      }
      const at = state - 1;
      const answer = this.steps[at];
      if (index === first && (answer === 1 || answer === 2)) return answer === CACHE_YES;
    }
    return this.goOn(program.on(glob, path, first, this.isWindows, dots), state, index);
  }

  /** Goes on from `state` at `index`, also with steps that aren't in `steps`. */
  goOn(this: Pinned<MatcherCache>, on: Pinned<On>, state: u32, index: usize): boolean {
    "use cold";
    const path = on.path;
    if (index === path.length && on.isClosedAt(index)) {
      const result = this.leave(on, null, index);
      if (!(result instanceof ThrownBool)) {
        const [lhs, foundLhs] = result;
        state = lhs;
        index = foundLhs;
      } else {
        return result.error;
      }
    }
    while (index > on.first) {
      const byte = path[index - 1];
      const entry = state + this.columns[byte];
      const next = this.steps[entry];
      // Only an index beside a `.` can be closed.
      if (
        next === CACHE_UNKNOWN ||
        (on.dots !== Dots.Match && (byte === ch(".") || (index > 1 && path[index - 2] === ch("."))) && on.isClosedAt(index - 1))
      ) {
        const [lhs, lhs2]: [u32, usize] = this.afterCharacter(state, index);
        state = lhs;
        index = lhs2;
        const result = this.leave(on, state, index);
        if (!(result instanceof ThrownBool)) {
          const [lhs, foundLhs] = result;
          state = lhs;
          index = foundLhs;
        } else {
          return result.error;
        }
        continue;
      }
      if (next === CACHE_NO) return false;
      state = next;
      index--;
    }
    const at = state - 1;
    const step = this.steps[at];
    if (step === 2) return true;
    if (step === 1) return false;
    return on.walk();
  }

  /** For a state inside a character, returns the state and the index after the character. */
  afterCharacter(this: Pinned<MatcherCache>, state: u32, index: usize): [u32, usize] {
    "use inline";
    const at = state - 1;
    const it = this.steps[at];
    if (it < 3) return [state, index];
    return [Math.trunc(((it - CACHE_INSIDE) >>> 0) / 4), index + (((it - CACHE_INSIDE) >>> 0) % 4)];
  }

  /** Remembers that `character` leads from the state `after` to the state `before`. */
  addCharacter(this: Pinned<MatcherCache>, after: u32, character: Bytes, before: u32): true | null {
    if (character.length === 0) return null;
    const others = cut(character, 1);
    const first = character[0];
    let state: u32 = after;
    const count = others.length;
    for (let count2 = 0; count2 < count; count2++) {
      const byte = others[others.length - 1 - count2];
      const at = state + this.columns[byte];
      const inside = this.steps[at];
      if (inside === 0) {
        const index = Relaxed.add(this.takenAt, 0, 1);
        if (index >= this.states.length) {
          this.isFullAt[0] = true;
          return null;
        }
        const inside2 = ((Math.imul(index, this.stride) >>> 0) + 1) >>> 0;
        const at2 = inside2 - 1;
        const given = (((((CACHE_INSIDE + (Math.imul(after, 4) >>> 0)) >>> 0) + (count2 >>> 0)) >>> 0) + 1) >>> 0;
        this.steps[at2] = given;
        this.steps[at] = inside2;
        state = inside2;
      } else {
        state = inside;
      }
    }
    const at = state + this.columns[first];
    this.steps[at] = before;
    return true;
  }

  /** Takes a step that isn't in `steps` from `state` at `index`, or from the end of the path. */
  leave(this: Pinned<MatcherCache>, on: Pinned<On>, state: u32 | null, index: usize): [u32, usize] | ThrownBool {
    "use cold";
    if (state === null) {
      const result = on.go(null, this);
      if (result instanceof ThrownBool) return result;
      return result;
    }
    // Another thread may have told us the state's name before its set has arrived here.
    const at = Math.trunc(state / this.stride);
    const set = this.states[at];
    if (set === null) return new ThrownBool(on.walk());
    const found = on.go([index, set.all()], this);
    if (found instanceof ThrownBool) return found;
    const byte = on.path[index - 1];
    if (found[1] === index - 1 && byte < 128 && !on.isClosedAt(index - 1)) {
      const at = state + this.columns[byte];
      const given = found[0];
      this.steps[at] = given;
    }
    const character = cut(on.path, found[1], index);
    let holds: boolean = byte >= 128 && this.hasCharacters && on.dots === Dots.Match;
    if (holds) {
      if (isUtf8(character)) {
        const text = latin1(character);
        let count = 0;
        for (let next: usize = 0; next < text.length;) {
          next = next + charIn(text, next)[1];
          count++;
        }
        holds = count === 1;
      } else {
        holds = false;
      }
    }
    if (holds) this.addCharacter(state, character, found[0]);
    return found;
  }
}

const CACHE_UNKNOWN: u32 = 0;

const CACHE_NO: u32 = 1;

const CACHE_YES: u32 = 2;

const CACHE_INSIDE: u32 = 3;

/** Column of the bytes that always need a `Walk`. Its entries stay `UNKNOWN`. */
const CACHE_NOT_ASCII: u8 = 0;

// From src/glob/matcher.rs:
// Portions of this file are derived from works under the MIT License:
//
// Copyright (c) 2023 Devon Govett
// Copyright (c) 2023 Stephen Gregoratto
// Copyright (c) 2024 shulaoda
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.
