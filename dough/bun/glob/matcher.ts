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

import { ch } from "dough";
import { isAllAscii } from "../rust/bytes.ts";
import { asciiClass, matchChoices, matchEscapes, matchEscapesAtStart, matchNegated, matchWarm } from "./shortcuts.ts";
import { matchMore } from "./slowly.ts";
import { Outcome } from "./run.ts";
import { Seen } from "./groups.ts";
import { SHAPE_WALKS, Shape } from "./shape.ts";
import { isSeparator } from "./parsed.ts";
import { IS_PLAIN, IS_TEXT } from "./tables.ts";

/**
 * Result of [`match`](r#match). Two independent bits: whether the path matched
 * (after applying any leading `!` negation), and whether the pattern was negated.
 * Most callers only want [`matches()`](Self::matches); the negation bit is for
 * multi-pattern filter loops where a `!pattern` hit is a hard veto.
 */
export class MatchResult implements Value {
  constructor(
    readonly matches: boolean,
    readonly negated: boolean,
  ) {}
}

export const MATCH_RESULT_NO: MatchResult = new MatchResult(false, false);

export class State implements Value {
  constructor(
    public pathIndex: u32,
    public globIndex: u32,
    public wildcard: Wildcard,
    public globstar: Wildcard,
    public seen: Seen,
    /** No `[` at or after this index is closed. */
    public noClassFrom: u32,
    /** What looks like a group at this index isn't one. */
    public notGroupAt: u32,
    /** How the loop has ended. */
    public outcome: Outcome,
  ) {}

  static at(globIndex: u32, pathIndex: u32, seen: Seen): State {
    return new State(pathIndex, globIndex, Wildcard.initial(), Wildcard.initial(), seen, 0xffffffff, 0xffffffff, Outcome.No);
  }

  /** Goes back to the last `*` or `**`. Returns false if there's none that can take more. */
  goesBack(path: Uint8Array): boolean {
    "use inline";
    const can = this.wildcard.pathIndex > 0 && this.wildcard.pathIndex <= path.length;
    if (can) this.backtrack();
    return can;
  }

  backtrack(): void {
    "use inline";
    this.pathIndex = this.wildcard.pathIndex;
    this.globIndex = this.wildcard.globIndex;
  }

  skipToSeparator(path: Uint8Array, isEndInvalid: boolean, isWindows: false): void {
    "use inline";
    const isSeparator = (it: u8): boolean => it === ch("/") || (isWindows && it === ch("\\"));
    if (this.pathIndex === path.length) {
      this.wildcard = new Wildcard(this.wildcard.globIndex, this.wildcard.pathIndex + 1);
      this.globstar = this.wildcard;
      return;
    }
    let pathIndex: u32 = this.pathIndex;
    while (pathIndex < path.length && !isSeparator(path[pathIndex])) pathIndex++;
    if (isEndInvalid || pathIndex !== path.length) pathIndex++;
    this.wildcard = new Wildcard(this.wildcard.globIndex, pathIndex);
    this.globstar = this.wildcard;
  }

  copy(): State {
    "use inline";
    return new State(
      this.pathIndex,
      this.globIndex,
      this.wildcard,
      this.globstar,
      this.seen,
      this.noClassFrom,
      this.notGroupAt,
      this.outcome,
    );
  }

  become(other: Own<State>): void {
    "use inline";
    this.pathIndex = other.pathIndex;
    this.globIndex = other.globIndex;
    this.wildcard = other.wildcard;
    this.globstar = other.globstar;
    this.seen = other.seen;
    this.noClassFrom = other.noClassFrom;
    this.notGroupAt = other.notGroupAt;
    this.outcome = other.outcome;
  }
}

export class Wildcard implements Value {
  constructor(
    readonly globIndex: u32,
    readonly pathIndex: u32,
  ) {}

  static initial(): Wildcard {
    return new Wildcard(0, 0);
  }
}

/**
 * [`match`](r#match) with an explicit platform. With `WINDOWS`, `\` in `path` is also a separator.
 * Use `match_on::<false>` for text that isn't a file path and for paths already normalized to `/`.
 */
export function matchOn(glob: Uint8Array, path: Uint8Array): MatchResult {
  "use inline";
  return matchFromFirstByte(glob, null, path, Mode.create(Dots.Match));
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

/** [`match_on`] for a pattern that is matched against many paths. `shape` must be `Shape::of(glob)`. */
export function matchPrepared(glob: Uint8Array, shape: Shape, path: Uint8Array, dots: Dots): MatchResult {
  "use inline";
  return matchFromFirstByte(glob, shape, path, Mode.create(dots));
}

/** This is at the call site. Most paths that a pattern is asked about differ from it in the first byte. */
function matchFromFirstByte(glob: Uint8Array, shape: Shape | null, path: Uint8Array, mode: Mode): MatchResult {
  "use inline";
  if (glob.length <= 0) return new MatchResult(path.length === 0, false);
  const first = glob[0];
  const isPlain = IS_PLAIN[first];
  if (isPlain && (path.length <= 0 || path[0] !== first)) return MATCH_RESULT_NO;
  // An escaped character that stands for itself is as good as a literal.
  const differsAtOnce = (): boolean =>
    first === ch("\\") &&
    1 < glob.length &&
    (path.length <= 0 || path[0] !== glob[1]) &&
    glob[1] !== ch("b") &&
    glob[1] !== ch("n") &&
    glob[1] !== ch("r") &&
    glob[1] !== ch("t") &&
    glob[1] !== ch("/") &&
    glob[1] !== ch("\\") &&
    glob[1] < 0x80;
  if (shape !== null) {
    const uses = shape.uses;
    // From now on a `Walk` decides.
    if (uses === SHAPE_WALKS) {
      if (first === ch("\\") && differsAtOnce()) return MATCH_RESULT_NO;
      return matchWarm(glob, shape, path, mode);
    }
    shape.count(glob, uses);
  }
  if (isPlain) return matchLiteral(glob, shape, path, mode);
  if (first === ch("\\") && differsAtOnce()) return MATCH_RESULT_NO;
  if (first === ch("*")) {
    if (1 < glob.length && glob[1] === ch("*") && isGlobstarBeforeText(glob, 0, 0))
      return matchAfterGlobstar(glob, shape, path, Start.of(mode));
    if (1 < glob.length && (glob[1] === ch("?") || glob[1] === ch("[")) && isLastStar(glob, 0))
      return matchLastStar(glob, shape, path, Start.of(mode));
    return matchMore(glob, shape, path, Start.of(mode));
  }
  if (first === ch("!")) return matchNegated(glob, shape, path, mode);
  if (first === ch("\\") || first === ch("?") || first === ch("[") || first >= 0x80) return matchEscapesAtStart(glob, shape, path, mode);
  if (first === ch("{")) return matchChoices(glob, shape, path, Start.of(mode));
  return matchMore(glob, shape, path, Start.of(mode));
}

/** Matches a pattern that was written out for one alternative of a group. */
export function matchWritten(pattern: Uint8Array, text: Uint8Array, mode: Mode): boolean {
  "use noinline";
  return matchFromFirstByte(pattern, null, text, mode).matches;
}

/**
 * How a match is asked for. The platform is a value and not a type parameter, so that a build for Windows has everything once.
 * Elsewhere nothing asks for it, so it isn't there, and asking for it doesn't compile.
 */
export class Mode implements Value {
  constructor(readonly dots: Dots) {}

  static create(dots: Dots): Mode {
    return Mode.on(dots, false);
  }

  static on(dots: Dots, isWindows: false): Mode {
    return new Mode(dots);
  }

  isWindows(): false {
    return false;
  }
}

/** Where the loop starts. */
export class Start implements Value {
  constructor(
    /** Index of the pattern after the leading `!`s. */
    readonly globStart: u32,
    /** Indexes of the pattern and of the path after what has been taken. */
    readonly globIndex: u32,
    readonly pathIndex: u32,
    readonly seen: Seen,
    readonly mode: Mode,
  ) {}

  static of(mode: Mode): Start {
    return new Start(0, 0, 0, Seen.OnlyRegular, mode);
  }
}

/** Takes the literal bytes that the pattern starts with. They need nothing of what follows. */
function matchLiteral(glob: Uint8Array, shape: Shape | null, path: Uint8Array, mode: Mode): MatchResult {
  "use noinline";
  const isWindows = mode.isWindows();
  let taken: usize = 0;
  while (taken < glob.length) {
    const wanted = glob[taken];
    let isSame: boolean;
    if (taken < path.length && IS_PLAIN[wanted]) {
      const found = path[taken];
      isSame = found === wanted;
    } else if (taken < path.length && wanted === ch("/")) {
      const found2 = path[taken];
      isSame = isSeparator(found2, isWindows);
    } else if (taken >= path.length && (IS_PLAIN[wanted] || wanted === ch("/"))) {
      isSame = false;
    } else {
      break;
    }
    if (!isSame) return MATCH_RESULT_NO;
    taken++;
  }
  if (taken === glob.length) return new MatchResult(taken === path.length, false);
  const of = Start.of(mode);
  const start = new Start(of.globStart, taken >>> 0, taken >>> 0, of.seen, of.mode);
  if (isGlobstarBeforeText(glob, 0, taken)) return matchAfterGlobstar(glob, shape, path, start);
  if (glob[taken] === ch("{")) return matchChoices(glob, shape, path, start);
  if (isLastStar(glob, taken)) return matchLastStar(glob, shape, path, start);
  const it = glob[taken] === ch("\\") || glob[taken] === ch("?") || glob[taken] === ch("[") || glob[taken] >= 0x80;
  if (it) return matchEscapes(glob, shape, path, start);
  return matchMore(glob, shape, path, start);
}

/** There's a `** /` at `index` that is a whole segment, and a literal or a `{` after it. */
export function isGlobstarBeforeText(glob: Uint8Array, globStart: usize, index: usize): boolean {
  "use inline";
  return (
    index + 4 <= glob.length &&
    glob[index] === ch("*") &&
    glob[index + 1] === ch("*") &&
    glob[index + 2] === ch("/") &&
    (IS_TEXT[glob[index + 3]] || glob[index + 3] === ch("{")) &&
    (index === globStart || glob[index - 1] === ch("/"))
  );
}

/**
 * How far `tail` goes on with segments that are a literal, or a group like `{a,b}` of literals, and that end with a `/`.
 * Also returns where the literal after them ends, and whether there was a group.
 */
function plainSegments(tail: Uint8Array): [usize, usize, boolean] {
  "use inline";
  let end: usize = 0;
  let at: usize = 0;
  let hasGroup: boolean = false;
  for (;;) {
    if (at < tail.length && tail[at] === ch("{")) {
      let commas: i32 = 0;
      for (;;) {
        const first = at + 1;
        at = first;
        while (at < tail.length && IS_TEXT[tail[at]]) at++;
        if (at < tail.length && tail[at] === ch(",") && at > first) {
          commas++;
        } else {
          if (at < tail.length && tail[at] === ch("}") && at > first && commas > 0) break;
          return [end, end, hasGroup];
        }
      }
      at++;
      if (at >= tail.length || tail[at] !== ch("/")) return [end, end, hasGroup];
      hasGroup = true;
    } else {
      const first = at;
      while (at < tail.length && IS_TEXT[tail[at]]) at++;
      if (at === first || at >= tail.length || tail[at] !== ch("/")) return [end, at, hasGroup];
    }
    at++;
    end = at;
  }
}

/** Returns how much of `text` the [`plain_segments`] `wanted` take, if it starts with them. */
function takePlainSegments(wanted: Uint8Array, text: Uint8Array, isWindows: false): usize | null {
  "use inline";
  let at: usize = 0;
  let taken: usize = 0;
  while (at < wanted.length) {
    const ch_ = wanted[at];
    if (ch_ !== ch("{")) {
      if (taken >= text.length) return null;
      const found = text[taken];
      if (found !== ch_ && (ch_ !== ch("/") || !isSeparator(found, isWindows))) return null;
      at++;
      taken++;
      continue;
    }
    // The alternative that is the whole segment.
    for (;;) {
      at++;
      let len: usize = 0;
      while (IS_TEXT[wanted[at]] && taken + len < text.length && text[taken + len] === wanted[at]) {
        at++;
        len++;
      }
      const fits = !IS_TEXT[wanted[at]] && taken + len < text.length && isSeparator(text[taken + len], isWindows);
      while ((fits && wanted[at] !== ch("}")) || IS_TEXT[wanted[at]]) at++;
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
 * `start` is at a `** /`. As long as [`plain_segments`] and a `**` follow, like in `** /node_modules/**`, the first place in the path
 * where they are is as good as any other. Literals up to the end of the pattern are how the path has to end.
 */
export function matchAfterGlobstar(glob: Uint8Array, shape: Shape | null, path: Uint8Array, start: Start): MatchResult {
  "use noinline";
  const isWindows = start.mode.isWindows();
  let matched: boolean;
  for (;;) {
    const tail = glob.subarray(start.globIndex + 3);
    const rest = path.subarray(start.pathIndex);
    if (start.mode.dots !== Dots.Match) return matchMore(glob, shape, path, start);
    const [segments, literal, hasGroup] = plainSegments(tail);
    if (literal === tail.length && literal > segments && !hasGroup) {
      const before = rest.length >= literal ? rest.length - literal : null;
      matched =
        before !== null &&
        takePlainSegments(tail, rest.subarray(before), isWindows) !== null &&
        (before === 0 || isSeparator(rest[before - 1], isWindows));
      break;
    }
    if (
      segments === 0 ||
      ((segments + 2 !== tail.length || tail[segments] !== ch("*") || tail[segments + 1] !== ch("*")) &&
        (segments + 3 > tail.length || tail[segments] !== ch("*") || tail[segments + 1] !== ch("*") || tail[segments + 2] !== ch("/")))
    )
      return matchMore(glob, shape, path, start);
    let from: usize = 0;
    let taken: usize | null;
    for (;;) {
      const taken2 = takePlainSegments(tail.subarray(0, segments), rest.subarray(from), isWindows);
      if (taken2 !== null) {
        taken = from + taken2;
        break;
      }
      while (from < rest.length && !isSeparator(rest[from], isWindows)) from++;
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
    start = new Start(start.globStart, start.globIndex + (3 + (segments >>> 0)), start.pathIndex, start.seen, start.mode);
    start = new Start(start.globStart, start.globIndex, start.pathIndex + (taken >>> 0), start.seen, start.mode);
    if (hasGroup) start = new Start(start.globStart, start.globIndex, start.pathIndex, Seen.Choice, start.mode);
  }
  const negated = start.globStart % 2 === 1;
  const result = new MatchResult(matched !== negated, negated);
  return result;
}

/**
 * There's a `*` at `index` and no literal after it, which the loop would be fast with. The pattern doesn't end like one that has
 * another `*` or a group.
 */
export function isLastStar(glob: Uint8Array, index: usize): boolean {
  "use inline";
  if (index + 1 === glob.length && glob[index] === ch("*")) return true;
  if (index + 2 <= glob.length && glob[index] === ch("*") && (glob[index + 1] === ch("?") || glob[index + 1] === ch("[")))
    return glob[glob.length - 1] !== ch("}") && glob[glob.length - 1] !== ch(")") && glob[glob.length - 1] !== ch("*");
  return false;
}

/** `start` is at a `*`. If every token after it takes one character, they take the end of the path, and the `*` takes what's before. */
export function matchLastStar(glob: Uint8Array, shape: Shape | null, path: Uint8Array, start: Start): MatchResult {
  "use noinline";
  let at: usize = start.globIndex + 1;
  let width: usize = 0;
  let isFixed: boolean = start.mode.dots === Dots.Match && start.seen === Seen.OnlyRegular;
  while (isFixed && at < glob.length) {
    const ch_ = glob[at];
    if (IS_PLAIN[ch_]) {
      at = at + 1;
    } else if (ch_ === ch("?") && (at + 1 >= glob.length || glob[at + 1] !== ch("("))) {
      at = at + 1;
    } else if (ch_ === ch("\\") && at + 1 < glob.length && glob[at + 1] < 128 && glob[at + 1] !== ch("/")) {
      at = at + 2;
    } else {
      found: {
        if (ch_ === ch("[")) {
          const close = asciiClass(false, glob, at, 0);
          if (close !== null) {
            const close2 = close[1];
            at = close2 + 1;
            break found;
          }
        }
        isFixed = false;
      }
    }
    width++;
  }
  const rest = path.subarray(start.pathIndex);
  const before = Math.max(rest.length - width, 0);
  if (!isFixed || !isAllAscii(rest.subarray(before))) return matchMore(glob, shape, path, start);
  const isWindows = start.mode.isWindows();
  const fits = rest.length >= width && !rest.subarray(0, before).some(it => isSeparator(it, isWindows));
  let result: MatchResult;
  if (!fits || width === 0) {
    const negated = start.globStart % 2 === 1;
    result = new MatchResult(fits !== negated, negated);
  } else {
    start = new Start(start.globStart, start.globIndex + 1, start.pathIndex, start.seen, start.mode);
    start = new Start(start.globStart, start.globIndex, start.pathIndex + (before >>> 0), start.seen, start.mode);
    result = matchEscapes(glob, shape, path, start);
  }
  return result;
}
