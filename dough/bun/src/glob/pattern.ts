"use on demand";
import { Buf, concat, stripPrefix, stripSuffix } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWith, isAsciiAlphanumeric, isText, kept, startsWith, startsWithText } from "../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../rust/core.ts";
import { isAscii } from "../../rust/highway.ts";
import { allFrom } from "../../rust/lists.ts";
import { boxed } from "../../rust/pointers.ts";
import { reverseBytes } from "../../rust/rare.ts";
import { Pulled, Vec, filled, mappedList, pinned, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { contains, containsChar, immutableLastIndexOfChar, indexOfCharUsize, split } from "../bun-core/string/immutable.ts";
import {
  Dots,
  type MatchResult,
  Shape,
  type Token,
  TokenKind,
  classEnd,
  hasClosedSegment,
  matchOn,
  matchPrepared,
  negations,
  tokenAt,
} from "./matcher.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";

/** A path that is matched against many patterns. It uses `/` as its separator. */
export class Candidate implements Value {
  constructor(
    readonly path: Bytes,
    /** Index where the last segment starts. A trailing `/` belongs to that segment. */
    readonly nameAt: usize,
  ) {}

  static new(path: Bytes): Candidate {
    "use inline";
    const names = stripSuffix(path, "/") ?? path;
    const lastIndex = immutableLastIndexOfChar(names, ch("/"));
    return new Candidate(path, lastIndex !== null ? lastIndex + 1 : 0);
  }

  /** Builds the candidate for an entry of this directory. `path` is this path (empty or ending in `/`) plus one segment. */
  entry(path: Bytes): Candidate {
    "use inline";
    const nameAt = this.path.length;
    return new Candidate(path, nameAt);
  }

  /** The last segment. */
  getName(): Bytes {
    return cut(this.path, this.nameAt);
  }

  /** The same path without its trailing `/`, if it has one. */
  withoutSlash(): Candidate | null {
    "use inline";
    const path = stripSuffix(this.path, "/");
    if (path === null) return null;
    return new Candidate(path, this.nameAt);
  }
}

/** A compiled pattern. `Send + Sync`. */
export class Pattern implements Value {
  constructor(
    public pattern: Bytes,
    /** Shapes of the whole pattern and of the part after a leading `** /`. */
    public shapes: Gc<Ref<[Pinned<Shape>, Pinned<Shape>]>>,
    public dots: Dots,
    /** The pattern starts with an odd number of `!`. */
    public isNegated: boolean,
    /** Every match starts with one of these, followed by `/` or the end of the path. Empty if unknown. */
    public heads: Lasting<Bytes[]>,
    /** Every match starts with this many bytes of the pattern and ends with this many. */
    public startLen: u32,
    public tailLen: u32,
    /** Every match ends with one of these. Set instead of `tailLen` for a pattern that ends like `.{js,ts}`. */
    public tails: Lasting<Bytes[]>,
    /** The pattern is `** /*` followed by the tail, so a file name that ends with a tail is a match. */
    public isStarAndTail: boolean,
    /** Every match contains this range of the pattern. */
    public inner: [u32, u32],
    /** The pattern is `** /name`, so only the last segment of a path matters. */
    public isForName: boolean,
    /** The leading segments that each match exactly one path segment. */
    public names: Lasting<[u32, u32][]>,
    /** `names` covers the whole pattern. */
    public isNamesOnly: boolean,
  ) {}

  moved(): Pattern {
    return new Pattern(
      this.pattern,
      this.shapes,
      this.dots,
      this.isNegated,
      this.heads,
      this.startLen,
      this.tailLen,
      this.tails,
      this.isStarAndTail,
      this.inner,
      this.isForName,
      this.names,
      this.isNamesOnly,
    );
  }

  become(this: Pinned<Pattern>, other: Pattern): void {
    this.pattern = other.pattern;
    this.shapes = other.shapes;
    this.dots = other.dots;
    this.isNegated = other.isNegated;
    this.heads = other.heads;
    this.startLen = other.startLen;
    this.tailLen = other.tailLen;
    this.tails = other.tails;
    this.isStarAndTail = other.isStarAndTail;
    this.inner = other.inner;
    this.isForName = other.isForName;
    this.names = other.names;
    this.isNamesOnly = other.isNamesOnly;
  }

  /** Compiles `pattern` for `match(pattern, path)`. */
  static new(pattern: Bytes): Pattern {
    const read = pinned(
      new Pattern(
        kept(pattern),
        boxed([Shape.of(pattern), Shape.of(stripPrefix(pattern, "**/") ?? NOTHING)]),
        Dots.Match,
        /* isNegated */ false,
        /* heads */ [],
        /* startLen */ 0,
        /* tailLen */ 0,
        /* tails */ [],
        /* isStarAndTail */ false,
        /* inner */ [0, 0],
        /* isForName */ false,
        /* names */ [],
        /* isNamesOnly */ false,
      ),
    );
    const bangs = negations(pattern);
    if (bangs > 0) {
      read.isNegated = bangs % 2 === 1;
      return read.moved();
    }
    const shape = pinned(Shape.of(pattern));
    // Runs of literal bytes, and the start of each segment that is outside of all groups.
    const runs = pinned(new Vec<[usize, usize]>());
    const starts = pinned(vecOf<usize>([0]));
    let firstGroup: [usize, usize, usize] | null = null;
    let at: usize = 0;
    let isInRun: boolean = false;
    while (at < pattern.length) {
      const patternTokenAt = tokenAt(pattern, at, shape);
      const token = patternTokenAt[0];
      let end: usize = patternTokenAt[1];
      switch (token.kind) {
        case TokenKind.Literal: {
          const last = runs.length - 1;
          if (runs.length > 0 && isInRun) runs.room[last] = [runs.room[last][0], end];
          else runs.push([at, end]);
          if (pattern[at] === ch("/")) starts.push(end);
          break;
        }
        case TokenKind.Globstar:
          if (end < pattern.length && pattern[end] === ch("/")) {
            end++;
            starts.push(end);
            break;
          }
          break;
        case TokenKind.Group: {
          const first = token.first;
          if (firstGroup === null) firstGroup = [at, first, end];
          // So can the `/` after `{**,a}`.
          if (end < pattern.length && pattern[end] === ch("/")) {
            // The `/` after `**` can match nothing.
            end++;
            starts.push(end);
          }
          break;
        }
      }
      isInRun = token.kind === TokenKind.Literal;
      at = end;
    }
    if (isInRun && runs.length > 0) {
      const run = runs.room[runs.length - 1];
      read.tailLen = Math.max(run[1] - run[0], 0) >>> 0;
    }
    if (runs.length > 0 && runs.room[0][0] === 0) {
      const run = runs.room[0];
      read.startLen = run[1] >>> 0;
    }
    const all = runs.all();
    let best: [usize, usize] | null = null;
    let top: usize | null = null;
    for (const item of all) {
      if (!(item[0] > 0 && item[1] < pattern.length)) continue;
      const key = Math.max(item[1] - item[0], 0);
      if (top === null || orderOf(key, top) >= 0) {
        best = item;
        top = key;
      }
    }
    if (best !== null) read.inner = [best[0] >>> 0, best[1] >>> 0];
    read.heads = heads(pattern, runs.all(), firstGroup, shape);
    const startsAll = starts.all();
    const all2: Lasting<usize[]> = [pattern.length];
    const all3 = starts.all();
    const count = startsAll.length - 1;
    const count2 = count + 1;
    const count3 = Math.min(all3.length, count2);
    const vec = pinned(new Vec<[u32, u32]>());
    for (let i = 0; i < count3; i++) {
      const end = i < count ? startsAll[1 + i] - 1 : all2[i - count];
      const from = all3[i];
      if (!(!(from < pattern.length && pattern[from] === ch("!")) && staysInAName(pattern, [from, end], shape, false))) break;
      const from2 = all3[i];
      vec.push([from2 >>> 0, end >>> 0]);
    }
    read.names = vec.all();
    read.isNamesOnly = read.names.length === starts.length;
    read.isForName =
      startsWithText(pattern, "**/") &&
      holdsFor(pattern.length, to => !(3 < pattern.length && pattern[3] === ch("!")) && staysInAName(pattern, [3, to], shape, false));
    const [tails, tailStart]: [Pinned<Vec<Pinned<Buf>>>, usize] = patternTails(pattern, shape);
    let isStarAndTail: boolean = read.isForName && tailStart === 4 && isAscii(pattern);
    if (isStarAndTail) {
      const token = tokenAt(pattern, 3, shape);
      isStarAndTail = token[0].kind === TokenKind.Star && token[1] === 4;
    }
    read.isStarAndTail = isStarAndTail;
    if (tails.length > 1 || tails.room[0].length !== read.tailLen) {
      read.tailLen = 0;
      const bufs = tails.all();
      const vec = pinned(new Vec<Bytes>());
      vec.reserve(bufs.length);
      for (const buf of bufs) vec.push(buf.bytes());
      read.tails = vec.all();
    }
    return read.moved();
  }

  static withDots(pattern: Bytes, dots: Dots): Pattern {
    const base = pinned(Pattern.new(pattern));
    return new Pattern(
      base.pattern,
      base.shapes,
      dots,
      base.isNegated,
      base.heads,
      base.startLen,
      base.tailLen,
      base.tails,
      base.isStarAndTail,
      base.inner,
      base.isForName,
      base.names,
      base.isNamesOnly,
    );
  }

  /**
   * One element of oxc's `GlobSet::new`. A leading `./` is dropped, and a pattern without `/` matches in any directory.
   * oxc puts the `** /` in front of a leading `!` too, which makes the `!` a literal, so `!a.js` matches no `a.js` there.
   */
  static ofOxfmt(written: Bytes): Pattern {
    return Pattern.new(cowDeref_U8s(inAnyDirectory(cowDeref_U8s(ofFastGlob(written)))));
  }

  /**
   * The same for an oxlint config, where `@(a|b)` is a group. See `fastGlobMatchWithGroups`. The `!` of `!(a).js` isn't
   * at the start once the `** /` is in front, so it starts a group.
   */
  static ofOxlint(written: Bytes): Pattern {
    return Pattern.new(cowDeref_U8s(fromFastGlob(cowDeref_U8s(inAnyDirectory(written)), true)));
  }

  /**
   * A pattern from `overrides` in bunfig.toml. It has all of `Bun.Glob`'s syntax. A leading `./` is dropped, and a pattern
   * without `/` matches in any directory.
   */
  static ofBunfig(written: Bytes): Pattern {
    // Leading `!`s negate the whole pattern, so they stay in front.
    const at = negations(written);
    const bangs = cut(written, 0, at);
    const rest = cut(written, at);
    return Pattern.new(concat(bangs, cowDeref_U8s(inAnyDirectory(rest))).bytes());
  }

  asks(this: Pinned<Pattern>, pattern: Bytes, path: Bytes): MatchResult {
    "use inline";
    const x = this.pattern.length - pattern.length;
    let ofPart: Pinned<Shape>;
    let shape: Pinned<Shape>;
    if (x === 0) {
      shape = this.shapes.value[0];
    } else if (x === 3 && this.isForName) {
      shape = this.shapes.value[1];
    } else {
      ofPart = Shape.of(pattern);
      shape = ofPart;
    }
    return matchPrepared(pattern, shape, path, this.dots);
  }

  /** `path` uses `/` as its separator. */
  matches(this: Pinned<Pattern>, path: Bytes): boolean {
    if (this.isForName) return this.matchesCandidate(Candidate.new(path));
    return this.matchesCandidate(new Candidate(path, 0));
  }

  matchesCandidate(this: Pinned<Pattern>, candidate: Candidate): boolean {
    const path = candidate.path;
    // Most tails are a few bytes. Compare them inline.
    const all = this.pattern;
    const count = Math.min(all.length, this.tailLen);
    const holds =
      path.length >= this.tailLen &&
      holdsFor(Math.min(path.length, count), count2 => allFrom(0, count2, i => path[path.length - 1 - i] === all[all.length - 1 - i]));
    const endsWithTail = holds && (this.tails.length === 0 || this.tails.some(x => endsWith(path, x)));
    return endsWithTail && this.matchesWhole(candidate);
  }

  matchesWhole(this: Pinned<Pattern>, candidate: Candidate): boolean {
    const path = candidate.path;
    const inner = cut(this.pattern, this.inner[0], this.inner[1]);
    if (!startsWith(path, cut(this.pattern, 0, this.startLen)) || !(inner.length === 0 || contains(path, inner))) return false;
    if (path.length > 0) {
      const last = path[path.length - 1];
      if (this.isForName && last !== ch("/")) {
        // `**` can't cross some dot segments. Ask the full pattern if the directory has one.
        const at = candidate.nameAt;
        const before = cut(path, 0, at);
        const name = cut(path, at);
        let isNameMatch: boolean;
        if (this.isStarAndTail) {
          switch (this.dots) {
            case Dots.Match:
              isNameMatch = true;
              break;
            case Dots.SkipTraversal:
              isNameMatch = !((name.length === 1 && name[0] === ch(".")) || isText(name, ".."));
              break;
            default:
              isNameMatch = !startsWithText(name, ".");
              break;
          }
        } else {
          isNameMatch = this.asks(cut(this.pattern, 3), name).matches;
        }
        return isNameMatch && (this.dots === Dots.Match || !hasClosedSegment(before, this.dots) || this.asks(this.pattern, path).matches);
      }
    }
    return this.asks(this.pattern, path).matches;
  }

  /** Returns false only if nothing inside `directory` can match. */
  mayMatchInside(this: Pinned<Pattern>, directory: Bytes): boolean {
    if (this.isNegated || directory.length === 0) return true;
    let names = this.names;
    const iterator = split(directory, letters("/"));
    for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
      const left = names;
      if (left.length > 0) names = subarray(left, 1);
      if (left.length > 0) {
        const it = left[0];
        if (!this.asks(cut(this.pattern, it[0], it[1]), name).matches) return false;
      } else {
        return !this.isNamesOnly;
      }
    }
    // Anything inside has at least one more segment.
    if (!this.isNamesOnly) return true;
    const left = names;
    if (left.length > 0) names = subarray(left, 1);
    return left.length > 0;
  }

  /** Every match starts with one of these, followed by `/` or the end of the path. `null` if unknown. */
  getHeads(this: Pinned<Pattern>): Pinned<Vec<Bytes>> | null {
    const bytess = this.heads.length !== 0 ? mappedList<Bytes, Bytes>(this.heads, item => item) : null;
    return bytess;
  }
}

/** Returns true for a class of letters and digits like `[jt]` or `[a-z]`, which can't match `/`. */
function isPlainClass(class_: Bytes): boolean {
  const inside = cut(class_, 1, class_.length - 1);
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, inside.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  let found: boolean = true;
  for (let item = from; item < end; item++) {
    if (!(item < inside.length && isAsciiAlphanumeric(inside[item]))) {
      const holds = inside[item] === ch("-") && item > 0 && holdsFor(item - 1, at => at < inside.length && isAsciiAlphanumeric(inside[at]));
      if (!(holds && holdsFor(item + 1, at => at < inside.length && isAsciiAlphanumeric(inside[at])))) {
        found = false;
        break;
      }
    }
  }
  return found;
}

/** Returns true if `part` of `pattern` can only match within one path segment. With `isInGroup`, a nested group counts as unknown. */
function staysInAName(pattern: Bytes, part: [usize, usize], shape: Pinned<Shape>, isInGroup: boolean): boolean {
  let at: usize = part[0];
  while (at < part[1]) {
    const [token, end] = tokenAt(pattern, at, shape);
    switch (token.kind) {
      case TokenKind.Literal:
        if (pattern[at] === ch("/")) return false;
        break;
      case TokenKind.Star:
      case TokenKind.Any:
        break;
      case TokenKind.Class:
        if (!isPlainClass(cut(pattern, at, end))) return false;
        break;
      case TokenKind.Group: {
        const first = token.first;
        if (!isInGroup) {
          // `,` and `|` show up as literals here, which doesn't change the answer.
          if (!staysInAName(pattern, [first, end - 1], shape, true)) return false;
          break;
        }
        return false;
      }
      default:
        return false;
    }
    at = end;
  }
  return true;
}

/** Drops a leading `./`, or else puts `** /` in front of a pattern without `/` so that it matches in any directory. */
function inAnyDirectory(pattern: Bytes): Cow<Bytes, Pinned<Buf>> {
  const rest = stripPrefix(pattern, "./");
  if (rest !== null) return { kind: CowKind.Borrowed, value: rest };
  if (rest === null && containsChar(pattern, ch("/"))) return { kind: CowKind.Borrowed, value: pattern };
  return { kind: CowKind.Owned, value: pinned(concat(letters("**/"), pattern)) };
}

/** `globMatch` of the `fast-glob` crate. A pattern with an unclosed `[` or `{` or a trailing `\` never matches there. */
export function fastGlobMatch(pattern: Bytes, text: Bytes): boolean {
  "use inline";
  return unclosed(pattern) === null && matchOn(cowDeref_U8s(ofFastGlob(pattern)), text).matches;
}

/**
 * `fastGlobMatch`, except that `?(a)`, `*(a)`, `+(a)`, `@(a|b)` and `!(a)` are groups, as they are for ESLint. oxlint takes
 * the parentheses literally, so the patterns of a config that was migrated from ESLint match nothing there.
 */
export function fastGlobMatchWithGroups(pattern: Bytes, text: Bytes): boolean {
  "use inline";
  return unclosed(pattern) === null && matchOn(cowDeref_U8s(fromFastGlob(pattern, true)), text).matches;
}

/** Converts a pattern for the `fast-glob` crate, which oxlint and oxfmt use. It has no `@(a|b)` groups and no `{1..3}` sequences. */
export function ofFastGlob(written: Bytes): Cow<Bytes, Pinned<Buf>> {
  return fromFastGlob(written, false);
}

/** Marks the `(` of every group like `@(a|b)` that is closed, and closed before the braces around it are. */
function groupStarts(written: Bytes): Vec<boolean> {
  const isStart = pinned(vecOf(filled(written.length, false)));
  // Where the `{` and the `(` are that are open.
  const open = pinned(new Vec<usize>());
  let braces: usize = 0;
  // Every `!` at the start negates, for the crate and for ESLint, also the one of `!(a)`.
  let count = 0;
  for (const item of written) {
    if (item !== ch("!")) break;
    count++;
  }
  let at: usize = count;
  for (;;) {
    const at2 = at;
    if (at2 >= written.length) break;
    const byte = written[at2];
    switch (byte) {
      case ch("\\"):
        at++;
        break;
      case ch("["): {
        const end = classEnd(written, at);
        at = end !== null ? end - 1 : at;
        break;
      }
      case ch("{"):
        open.push(at);
        braces++;
        break;
      case ch("}"):
        if (braces > 0) {
          for (;;) {
            const x = open.length > 0 ? open.pop() : null;
            if (!(x !== null && written[x] === ch("("))) break;
          }
          braces--;
          break;
        }
        break;
      case ch("?"):
      case ch("*"):
      case ch("+"):
      case ch("@"):
      case ch("!"): {
        const at2 = at + 1;
        if (at2 < written.length && written[at2] === ch("(")) {
          at++;
          open.push(at);
          break;
        }
        break;
      }
      case ch(")"): {
        const start: usize | null = open.length > 0 && written[open.room[open.length - 1]] === ch("(") ? (() => open.pop())() : null;
        if (start !== null) isStart.room[start] = true;
        break;
      }
    }
    at++;
  }
  return isStart.moved();
}

function fromFastGlob(written: Bytes, hasGroups: boolean): Cow<Bytes, Pinned<Buf>> {
  if (indexOfCharUsize(written, ch("(")) === null && !contains(written, letters(".."))) return { kind: CowKind.Borrowed, value: written };
  const isGroupStart = hasGroups ? pinned(groupStarts(written)) : pinned(new Vec<boolean>());
  const pattern = pinned(new Buf(written.length + 2));
  let at: usize = 0;
  for (;;) {
    const at2 = at;
    if (at2 >= written.length) break;
    const byte = written[at2];
    let len: usize;
    if (byte === ch("\\")) {
      len = 2;
    } else if (byte === ch("[")) {
      const end = classEnd(written, at);
      len = end !== null ? end - at : 1;
    } else {
      len = 1;
    }
    // An escaped `.` still matches `.`, and `{1\..3}` no longer parses as a sequence.
    const holds = byte === ch("(") && holdsFor(at, at2 => !(at2 < isGroupStart.length && isGroupStart.room[at2] === true));
    if (holds || (byte === ch(".") && holdsFor(at + 1, at2 => at2 < written.length && written[at2] === ch(".")))) pattern.push(ch("\\"));
    pattern.add(cut(written, at, Math.min(at + len, written.length)));
    at += len;
  }
  return { kind: CowKind.Owned, value: pattern };
}

/**
 * Expands the literals and groups of literals at the end of the pattern, like `.d.{ts,mts}`. Every match ends with one of
 * the returned strings. Also returns the index where that part of the pattern starts.
 */
function patternTails(pattern: Bytes, shape: Pinned<Shape>): [Pinned<Vec<Pinned<Buf>>>, usize] {
  // More tails than this cost more to compare than they save.
  const tokens = pinned(new Vec<[Token, usize, usize]>());
  let at: usize = 0;
  while (at < pattern.length) {
    const [token, end] = tokenAt(pattern, at, shape);
    tokens.push([token, at, end]);
    at = end;
  }
  let reversed: Pinned<Vec<Pinned<Buf>>> = vecOf([new Buf()]);
  // Built back to front.
  let start: usize = pattern.length;
  const all = tokens.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const [token, at, end] = all[i];
    if (token.kind === TokenKind.Literal) {
      // The `/` after `**` or after a group like `{**,a}` can match nothing.
      const before = i >= 1 ? tokens.room[i - 1][0] : null;
      if (pattern[at] === ch("/") && before !== null && (before.kind === TokenKind.Globstar || before.kind === TokenKind.Group)) break;
      for (const tail of reversed.all()) tail.push(pattern[at]);
    } else {
      done2: {
        if (token.kind === TokenKind.Group) {
          const first = token.first;
          const item = pattern[at];
          if (item === 123 || item === 64) {
            const end2 = end - 1;
            const vec = pinned(new Vec<usize>());
            vec.reserve(Math.max(end2 - first, 0));
            for (let item = first; item < end2; item++) vec.push(item);
            const left = new Pulled<usize>(vec.all());
            if (shape.isSequenceAt(first)) break;
            let found: boolean = true;
            while (!!left.has()) {
              if (tokenAt(pattern, left.take(), shape)[0].kind !== TokenKind.Literal) {
                found = false;
                break;
              }
            }
            if (!found) break;
            const parsed = shape.parsedSoFar();
            const x: usize | null = parsed !== null ? parsed.groupAt(first >>> 0) : null;
            let next: usize | null = x;
            const next2 = (): [usize, usize] | null => {
              if (parsed === null) return null;
              const x = next;
              if (x === null) return null;
              if (x >= parsed.alternatives.length) return null;
              const it = parsed.alternatives.room[x];
              next = it.next;
              return [it.start, it.end];
            };
            let count = 0;
            while (next2() !== null) count++;
            if (count * reversed.length > MOST) break;
            const bufs = reversed.all();
            const vec2 = pinned(new Vec<Pinned<Buf>>());
            for (const part of bufs) {
              const parsed = shape.parsedSoFar();
              const x: usize | null = parsed !== null ? parsed.groupAt(first >>> 0) : null;
              let next: usize | null = x;
              const next2 = (): [usize, usize] | null => {
                if (parsed === null) return null;
                const x = next;
                if (x === null) return null;
                if (x >= parsed.alternatives.length) return null;
                const it = parsed.alternatives.room[x];
                next = it.next;
                return [it.start, it.end];
              };
              const vec = pinned(new Vec<Pinned<Buf>>());
              for (let item = next2(); item !== null; item = next2()) {
                const it = cut(pattern, item[0], item[1]);
                const buf = pinned(new Buf());
                for (const item of part.bytes()) buf.push(item);
                for (let i2 = it.length - 1; i2 >= 0; i2--) buf.push(it[i2]);
                vec.push(buf);
              }
              for (const item of vec.all()) vec2.push(item);
            }
            reversed = vec2;
            break done2;
          }
        }
        break;
      }
    }
    start = at;
  }
  for (const tail of reversed.all()) reverseBytes(tail.bytes());
  return [reversed, start];
}

const MOST: usize = 16;

/** Computes `Pattern.heads`. `runs` are the literal runs. `group` is the first group's start, first alternative and end. */
function heads(
  pattern: Bytes,
  runs: Lasting<[usize, usize][]>,
  group: [usize, usize, usize] | null,
  shape: Pinned<Shape>,
): Lasting<Bytes[]> {
  // A head is made of whole segments, so cut at the last `/` unless the pattern ends here.
  const at = 0 as usize;
  const start = runs.find(item => item[0] === at) ?? [at, at];
  const vec = pinned(new Vec<Pinned<Buf>>());
  done: {
    if (group !== null) {
      const [at, first, end] = group;
      if (at === start[1]) {
        const item = pattern[at];
        if (item === 123 || item === 64) {
          // `{a,b}/..`, `@(a|b)/..`
          const after = runs.find(item => item[0] === end) ?? [end, end];
          const end2 = end - 1;
          const all = pinned(new Vec<usize>());
          all.reserve(Math.max(end2 - first, 0));
          for (let item = first; item < end2; item++) all.push(item);
          const left = new Pulled<usize>(all.all());
          let isSequenceAt = shape.isSequenceAt(first);
          if (!isSequenceAt) {
            let holds: boolean = true;
            while (!!left.has()) {
              if (tokenAt(pattern, left.take(), shape)[0].kind !== TokenKind.Literal) {
                holds = false;
                break;
              }
            }
            isSequenceAt = !holds;
          }
          if (isSequenceAt) return [];
          const parsed = shape.parsedSoFar();
          const x: usize | null = parsed !== null ? parsed.groupAt(first >>> 0) : null;
          let next: usize | null = x;
          const next2 = (): [usize, usize] | null => {
            if (parsed === null) return null;
            const x = next;
            if (x === null) return null;
            if (x >= parsed.alternatives.length) return null;
            const it = parsed.alternatives.room[x];
            next = it.next;
            return [it.start, it.end];
          };
          for (let alternative = next2(); alternative !== null; alternative = next2()) {
            const alternative2 = cut(pattern, alternative[0], alternative[1]);
            const text = pinned(concat(cut(pattern, start[0], start[1]), alternative2, cut(pattern, after[0], after[1])));
            const isAll = after[1] === pattern.length;
            vec.push(isAll ? text : Buf.of(cut(text.room, 0, immutableLastIndexOfChar(text.bytes(), ch("/")) ?? 0)));
          }
          break done;
        }
      }
    }
    const text = pinned(Buf.of(cut(pattern, start[0], start[1])));
    const isAll = start[1] === pattern.length;
    vec.push(isAll ? text : Buf.of(cut(text.room, 0, immutableLastIndexOfChar(text.bytes(), ch("/")) ?? 0)));
  }
  if (vec.all().every(x => x.length !== 0)) {
    const bufs = vec.all();
    const vec2 = pinned(new Vec<Bytes>());
    vec2.reserve(bufs.length);
    for (const buf of bufs) vec2.push(buf.bytes());
    return vec2.all();
  }
  return [];
}

export const enum UnclosedKind {
  Class,
  Braces,
  /** A trailing `\`. */
  Escape,
}

/** The construct that starts at byte `at` isn't closed. */
export class Unclosed implements Value {
  constructor(
    readonly kind: UnclosedKind,
    readonly at: usize,
  ) {}
}

/** Port of `validate` from the `fast-glob` crate 1.1.1. oxlint and oxfmt reject a pattern that fails it. */
export function unclosed(pattern: Bytes): Unclosed | null {
  // Number of open groups, and the start of the outermost one.
  let depth: usize = 0;
  let outermost: usize = 0;
  let at: usize = 0;
  for (;;) {
    const at2 = at;
    if (at2 >= pattern.length) break;
    const byte = pattern[at2];
    switch (byte) {
      case ch("\\"):
        if (at + 1 === pattern.length) return new Unclosed(UnclosedKind.Escape, at);
        at++;
        break;
      case ch("["): {
        let end: usize = at + 1;
        end += bitOf(end < pattern.length && (pattern[end] === 33 || pattern[end] === 94));
        // A `]` here is a member of the class.
        end += bitOf(end < pattern.length && pattern[end] === ch("]"));
        for (;;) {
          if (end >= pattern.length) return new Unclosed(UnclosedKind.Class, at);
          if (end < pattern.length && pattern[end] === ch("]")) break;
          if (end < pattern.length && pattern[end] === ch("\\")) end += 2;
          else end++;
        }
        at = end;
        break;
      }
      case ch("{"):
        if (depth === 0) outermost = at;
        depth++;
        break;
      case ch("}"):
        depth = Math.max(depth - 1, 0);
        break;
    }
    at++;
  }
  return depth > 0 ? new Unclosed(UnclosedKind.Braces, outermost) : null;
}
