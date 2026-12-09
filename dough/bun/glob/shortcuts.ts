import { ch } from "dough";
import { endsWithText, isSame, wtf8SequenceLength } from "../rust/bytes.ts";
import { Ref, USIZE_MAX, filled } from "../rust/core.ts";
import {
  Dots,
  MatchResult,
  Mode,
  Start,
  isGlobstarBeforeText,
  isLastStar,
  matchAfterGlobstar,
  matchLastStar,
  matchWritten,
} from "./matcher.ts";
import { matchAtOnce, matchMore } from "./slowly.ts";
import { Seen, negations } from "./groups.ts";
import { Shape } from "./shape.ts";
import { Pending, TakenKind, takePlainChoice } from "./choices.ts";
import { isSeparator, unescape } from "./parsed.ts";
import { PROGRAM_IS_LONG } from "./program.ts";
import { Cache } from "./cache.ts";
import { IS_PLAIN, IS_TEXT } from "./tables.ts";

/**
 * `start` is at a `{`. If all that the pattern has from there on is that group, literals, `*` and `**`, each alternative with
 * what follows the group is a pattern of its own. Returns whether one of them matches the rest of the path.
 */
function matchBranches(glob: Uint8Array, path: Uint8Array, start: Start): boolean | null {
  "use noinline";
  const open = start.globIndex;
  const startsSegment = open === start.globStart || glob[open - 1] === ch("/");
  // Where the alternatives end.
  const ends: usize[] = filled<usize>(4, 0);
  let count: usize = 0;
  let close: usize = 0;
  let endsWithGlobstar: boolean = false;
  let at: usize = open + 1;
  while (at < glob.length) {
    const ch_ = glob[at];
    if (!IS_TEXT[ch_] && ch_ !== ch("/")) {
      const isInside = close === 0;
      if ((ch_ === ch(",") || ch_ === ch("}")) && isInside) {
        if (count >= ends.length) return null;
        ends[count] = at;
        count++;
        if (ch_ === ch("}")) close = at;
      } else if (ch_ === ch("*") && at + 1 < glob.length && glob[at + 1] === ch("*")) {
        // It has to be a whole segment once it's written out.
        const before = glob[at - 1];
        const isFirst = isInside && (at - 1 === open || before === ch(","));
        if (before !== ch("/") && (!isFirst || !startsSegment)) return null;
        at++;
        if (at + 1 < glob.length && (at + 1 >= glob.length || glob[at + 1] !== ch("/"))) {
          if (at + 1 < glob.length && (glob[at + 1] === ch(",") || glob[at + 1] === ch("}")) && isInside) {
            endsWithGlobstar = true;
          } else {
            return null;
          }
        }
      } else if (ch_ !== ch("*")) {
        return null;
      }
    }
    at++;
  }
  const after = glob.subarray(close + 1);
  if (
    count < 2 ||
    close === 0 ||
    (after.length > 0 && after[0] === ch("*")) ||
    (endsWithGlobstar && after.length > 0 && (after.length <= 0 || after[0] !== ch("/")))
  )
    return null;
  const rest = path.subarray(start.pathIndex);
  const mode = Mode.on(Dots.Match, start.mode.isWindows());
  const written: Inline<Uint8Array, 64> = new Uint8Array(64);
  let from: usize = open + 1;
  let matched: boolean = false;
  const end = count;
  for (let i = 0; i < end; i++) {
    const to = ends[i];
    const alternative = glob.subarray(from, to);
    from = to + 1;
    // Most alternatives start with a literal that the path doesn't go on with.
    if (alternative.length > 0 && IS_PLAIN[alternative[0]] && (rest.length <= 0 || rest[0] !== alternative[0])) continue;
    let pattern: View<Uint8Array> = alternative;
    if (after.length !== 0) {
      if (alternative.length + after.length > written.length) return null;
      const it = written.subarray(0, alternative.length + after.length);
      let n = 0;
      for (const x of alternative) {
        if (n >= it.length) break;
        it[n] = x;
        n++;
      }
      for (const x of after) {
        if (n >= it.length) break;
        it[n] = x;
        n++;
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

/** `start` is at a `{`. Takes groups that are for [`take_plain_choice`], and the literals between them. */
export function matchChoices(glob: Uint8Array, shape: Shape | null, path: Uint8Array, start: Start): MatchResult {
  "use noinline";
  const isWindows = start.mode.isWindows();
  const negated = start.globStart % 2 === 1;
  const found = (matched: boolean): MatchResult => new MatchResult(matched !== negated, negated);
  if (start.mode.dots !== Dots.Match) return matchMore(glob, shape, path, start);
  for (;;) {
    // One like `{src/**,lib/**}` isn't for that.
    const endsWith = endsWithText(glob, "*}");
    const taken = endsWith ? null : takePlainChoice(glob, start.globIndex, path, start.pathIndex, isWindows, Pending.Nothing);
    if (taken !== null && taken.kind === TakenKind.To) {
      const { a: globIndex, b: pathIndex } = taken;
      start = new Start(start.globStart, globIndex, start.pathIndex, start.seen, start.mode);
      start = new Start(start.globStart, start.globIndex, pathIndex, start.seen, start.mode);
      start = new Start(start.globStart, start.globIndex, start.pathIndex, Seen.Choice, start.mode);
    } else {
      if (taken !== null && taken.kind === TakenKind.Nothing) return found(false);
      const matched = matchBranches(glob, path, start);
      if (matched !== null) return found(matched);
      if (start.seen === Seen.OnlyRegular)
        start = new Start(start.globStart, start.globIndex, start.pathIndex, Seen.NoPlainChoice, start.mode);
      return matchMore(glob, shape, path, start);
    }
    let index: usize = start.globIndex;
    let pathIndex2: usize = start.pathIndex;
    while (index < glob.length) {
      const wanted = glob[index];
      let isSame: boolean;
      if (pathIndex2 < path.length && IS_PLAIN[wanted]) {
        const found2 = path[pathIndex2];
        isSame = found2 === wanted;
      } else if (pathIndex2 < path.length && wanted === ch("/")) {
        const found3 = path[pathIndex2];
        isSame = isSeparator(found3, isWindows);
      } else if (pathIndex2 >= path.length && (IS_PLAIN[wanted] || wanted === ch("/"))) {
        isSame = false;
      } else {
        break;
      }
      if (!isSame) return found(false);
      index++;
      pathIndex2++;
    }
    if (index === glob.length) return found(pathIndex2 === path.length);
    const lhs = index >>> 0;
    const lhs2 = pathIndex2 >>> 0;
    start = new Start(start.globStart, lhs, start.pathIndex, start.seen, start.mode);
    start = new Start(start.globStart, start.globIndex, lhs2, start.seen, start.mode);
    if (glob[index] !== ch("{")) {
      const isGlobstarBeforeText2 = isGlobstarBeforeText(glob, start.globStart, index);
      if (isGlobstarBeforeText2) return matchAfterGlobstar(glob, shape, path, start);
      return matchMore(glob, shape, path, start);
    }
  }
}

/** [`match_literal`] for a pattern that starts with `!`. */
export function matchNegated(glob: Uint8Array, shape: Shape | null, path: Uint8Array, mode: Mode): MatchResult {
  "use noinline";
  const isWindows = mode.isWindows();
  const globStart = negations(glob);
  const negated = globStart % 2 === 1;
  let taken: usize = 0;
  while (globStart + taken < glob.length) {
    const wanted = glob[globStart + taken];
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
    if (!isSame) return new MatchResult(negated, negated);
    taken++;
  }
  if (globStart + taken >= glob.length) return new MatchResult((taken === path.length) !== negated, negated);
  const next = glob[globStart + taken];
  const of = Start.of(mode);
  const start = new Start(globStart >>> 0, (globStart + taken) >>> 0, taken >>> 0, of.seen, of.mode);
  if (isGlobstarBeforeText(glob, globStart, globStart + taken)) return matchAfterGlobstar(glob, shape, path, start);
  if (next === ch("{")) return matchChoices(glob, shape, path, start);
  if (isLastStar(glob, globStart + taken)) return matchLastStar(glob, shape, path, start);
  const it = next === ch("\\") || next === ch("?") || next === ch("[") || next >= 0x80;
  if (it) return matchEscapes(glob, shape, path, start);
  return matchMore(glob, shape, path, start);
}

/**
 * The same for a pattern that starts with `!`, or has other tokens among those bytes that take one character whatever follows:
 * escapes, `?` and classes.
 */
export function matchEscapes(glob: Uint8Array, shape: Shape | null, path: Uint8Array, start: Start): MatchResult {
  "use noinline";
  return matchEscapesFrom(false, glob, shape, path, start);
}

/** The same from the start of the pattern, which saves a little. */
export function matchEscapesAtStart(glob: Uint8Array, shape: Shape | null, path: Uint8Array, mode: Mode): MatchResult {
  "use noinline";
  return matchEscapesFrom(true, glob, shape, path, Start.of(mode));
}

function matchEscapesFrom<IS_AT_START extends Exact<boolean>>(
  isAtStart: IS_AT_START,
  glob: Uint8Array,
  shape: Shape | null,
  path: Uint8Array,
  start: Start,
): MatchResult {
  "use inline";
  const dots: Dots = start.mode.dots;
  const isWindows = start.mode.isWindows();
  const globStart = glob[0] === ch("!") && !isAtStart ? negations(glob) : 0;
  const negated = globStart % 2 === 1;
  let index: usize = Math.max(globStart, start.globIndex);
  let pathIndex: usize = start.pathIndex;
  let seen: Seen = Seen.OnlyRegular;
  let firstClass: usize = USIZE_MAX;
  while (index < glob.length) {
    const wanted = glob[index];
    const found = pathIndex < path.length ? path[pathIndex] : null;
    let isSame2: boolean;
    if (IS_PLAIN[wanted]) {
      isSame2 = found !== null && found === wanted;
    } else if (wanted === ch("/")) {
      isSame2 = found !== null && isSeparator(found, isWindows);
    } else if (wanted >= 128) {
      // The loop compares as many bytes as the first one announces. That's the same unless they go on into something else.
      const len = wtf8SequenceLength(wanted);
      if (index > index + len || index + len > glob.length) break;
      const bytes = glob.subarray(index, index + len);
      if (bytes.some(x => x < 0x80)) break;
      index += len - 1;
      pathIndex += len - 1;
      isSame2 =
        pathIndex + 1 - len <= pathIndex + 1 &&
        pathIndex + 1 <= path.length &&
        isSame(path.subarray(pathIndex + 1 - len, pathIndex + 1), bytes);
    } else if (wanted === ch("\\") && index + 1 < glob.length && glob[index + 1] < 128 && glob[index + 1] !== ch("/")) {
      const escaped = new Ref<u8>(wanted);
      const at = new Ref<u32>(index >>> 0);
      unescape(escaped, glob, at);
      index++;
      if (glob[index] === ch("\\")) seen = Seen.Odd;
      isSame2 = found !== null && found === escaped.value;
    } else {
      if (dots !== Dots.Match || (found !== null && found >= 128)) break;
      if (wanted === ch("?") && (index + 1 >= glob.length || glob[index + 1] !== ch("("))) {
        isSame2 = found !== null && !isSeparator(found, isWindows);
      } else {
        found2: {
          if (wanted === ch("[")) {
            const has = asciiClass(false, glob, index, found !== null ? found : 0);
            if (has !== null) {
              const [has2, close] = has;
              firstClass = Math.min(firstClass, index);
              index = close;
              isSame2 = has2 && found !== null;
              break found2;
            }
          }
          break;
        }
      }
    }
    if (!isSame2) return new MatchResult(negated, negated);
    index++;
    pathIndex++;
  }
  if (index === glob.length) return new MatchResult((pathIndex === path.length) !== negated, negated);
  if (firstClass !== USIZE_MAX && !hasRegularClasses(glob.subarray(firstClass, index))) seen = Seen.Odd;
  const start2 = new Start(globStart >>> 0, index >>> 0, pathIndex >>> 0, seen, start.mode);
  const isLastStar2 = isLastStar(glob, index);
  if (isLastStar2) return matchLastStar(glob, shape, path, start2);
  return matchMore(glob, shape, path, start2);
}

/**
 * [`match_class`] for an ASCII character and a class that has neither escapes nor characters that aren't ASCII.
 * Returns the result, the index of the `]`, and whether a regular pattern may have the class. Returns `None` for any other class.
 */
export function asciiClass<ASKS_IF_REGULAR extends Exact<boolean>>(
  asksIfRegular: ASKS_IF_REGULAR,
  glob: Uint8Array,
  open: usize,
  c: u8,
): [boolean, usize, boolean] | null {
  "use inline";
  let at: usize = open + 1;
  const negated = at < glob.length && (glob[at] === ch("^") || glob[at] === ch("!"));
  at += negated ? 1 : 0;
  const first = at;
  let has: boolean = false;
  let isRegular: boolean = !negated && (at >= glob.length || glob[at] !== ch("("));
  for (;;) {
    if (at >= glob.length) return null;
    const low = glob[at];
    if (low === ch("]") && at > first) return [has !== negated, at, isRegular];
    if (low === ch("\\") || low >= 128) return null;
    if (at + 1 < glob.length && glob[at + 1] === ch("-") && at + 2 < glob.length && glob[at + 2] !== ch("]")) {
      const high = glob[at + 2];
      if (high === ch("\\") || high >= 128) return null;
      has ||= low <= c && c <= high;
      if (asksIfRegular) isRegular &&= (low > ch("/") || ch("/") > high) && (low > ch("\\") || ch("\\") > high);
      at += 3;
    } else {
      has ||= low === c;
      if (asksIfRegular) isRegular &&= low !== ch("/");
      at++;
    }
  }
}

/** `tokens` are tokens that [`match_escapes`] has taken. Returns whether a regular pattern may have the classes among them. */
function hasRegularClasses(tokens: Uint8Array): boolean {
  "use noinline";
  let at: usize = 0;
  while (at < tokens.length) {
    const ch_ = tokens[at];
    if (ch_ === ch("\\")) {
      at = at + 2;
    } else if (ch_ === ch("[")) {
      const close = asciiClass(true, tokens, at, 0);
      if (close !== null && close[2]) {
        const close2 = close[1];
        at = close2 + 1;
      } else {
        return false;
      }
    } else {
      at = at + 1;
    }
  }
  return true;
}

/** Result of [`Cache::answer`]. */
export const enum Answer {
  Yes,
  No,
  /** A step is missing. */
  Unknown,
  /** The cache has no steps for bytes that aren't ASCII. */
  NotAscii,
}

/** Matches a pattern that has been matched often. This is where such a pattern spends its time. */
export function matchWarm(glob: Uint8Array, shape: Shape, path: Uint8Array, mode: Mode): MatchResult {
  "use noinline";
  const dots: Dots = mode.dots;
  const isWindows = mode.isWindows();
  const parsed = shape.parsed(glob);
  const negated = parsed.top % 2 === 1;
  const found = (matched: boolean): MatchResult => new MatchResult(matched !== negated, negated);
  const text = parsed.text;
  if (text !== null) {
    let isSame2: boolean;
    if (isWindows) {
      let holds = false;
      if (text.length === path.length) {
        let areAll: boolean = true;
        for (let i = 0; i < Math.min(text.length, path.length); i++) {
          const wanted = text[i];
          const found2 = path[i];
          if (wanted !== found2 && (wanted !== ch("/") || found2 !== ch("\\"))) {
            areAll = false;
            break;
          }
        }
        if (areAll) holds = true;
      }
      isSame2 = holds;
    } else {
      isSame2 = isSame(text, path);
    }
    return found(isSame2);
  }
  let isAscii: boolean = true;
  const first = parsed.takeFront(glob, parsed.top, path, isWindows);
  if (first === null) return found(false);
  let found2: Cache | null;
  if (parsed.program !== null && (found2 = parsed.program.warmCache(isWindows)) !== null) {
    const answer: Answer = dots === Dots.Match ? found2.answer(path.subarray(first)) : found2.answerWithoutDots(path, first);
    switch (answer) {
      case Answer.Yes:
        return found(true);
      case Answer.No:
        return found(false);
      case Answer.Unknown:
        break;
      case Answer.NotAscii:
        isAscii = false;
        break;
    }
  }
  const it2 = isAscii || path.length >= PROGRAM_IS_LONG;
  const walked = it2 ? matchAtOnce(glob, parsed.top, shape, path, dots, isWindows) : null;
  if (walked !== null) return found(walked);
  const of = Start.of(mode);
  const start = new Start(parsed.top, parsed.top, of.pathIndex, of.seen, of.mode);
  return matchMore(glob, shape, path, start);
}
