import { ch } from "dough";
import { isText } from "../rust/bytes.ts";
import { Dots, MatchResult, Mode, Start, State } from "./matcher.ts";
import { Outcome, run } from "./run.ts";
import { At, Groups, Seen, TriedKind, tryGroup } from "./groups.ts";
import { AsciiClass } from "./skipping.ts";
import { Shape } from "./shape.ts";
import { Parsed } from "./parsed.ts";
import { PROGRAM_CACHES_AFTER, PROGRAM_IS_LONG, Program } from "./program.ts";
import { IS_TEXT } from "./tables.ts";

export function matchMore(glob: Uint8Array, shape: Shape | null, path: Uint8Array, start: Start): MatchResult {
  "use noinline";
  const globStart = start.globStart;
  const dots: Dots = start.mode.dots;
  const isWindows = start.mode.isWindows();
  const negated = globStart % 2 === 1;
  const found = (matched: boolean): MatchResult => new MatchResult(matched !== negated, negated);
  const state = State.at(start.globIndex, start.pathIndex, start.seen);
  if (path.length >= PROGRAM_IS_LONG) {
    const matched = matchAtOnce(glob, globStart, shape, path, dots, isWindows);
    if (matched !== null) return found(matched);
  }
  const outcome: Outcome = run(false, glob, globStart, path, dots, state, isWindows);
  let matched: boolean;
  if (outcome === Outcome.No) {
    matched = false;
  } else if (outcome === Outcome.Yes && dots === Dots.Match) {
    matched = true;
  } else {
    state.outcome = outcome;
    // A first match keeps nothing.
    const keeps = (it: Shape): boolean => it.uses > 1 || path.length >= PROGRAM_IS_LONG || it.known !== null;
    matched = matchSlowly(glob, globStart, shape !== null && keeps(shape) ? shape : null, path, start.mode, state);
  }
  return found(matched);
}

/**
 * Matches with a [`Walk`] if that's the faster way: the pattern has been matched often, or the path is long, so that a cache pays
 * off at once.
 */
export function matchAtOnce(
  glob: Uint8Array,
  globStart: u32,
  shape: Shape | null,
  path: Uint8Array,
  dots: Dots,
  isWindows: false,
): boolean | null {
  "use noinline";
  const groups = Groups.create(shape);
  const parsed = groups.parsed(glob);
  const walks = parsed.mayWalk(dots);
  return walks ? matchGroups(glob, globStart, path, parsed, dots, shape !== null, isWindows) : null;
}

/** Goes on where the loop has stopped. What's found out about the pattern is kept in `shape`. */
function matchSlowly(glob: Uint8Array, globStart: u32, shape: Shape | null, path: Uint8Array, mode: Mode, state: State): boolean {
  "use noinline";
  const dots: Dots = mode.dots;
  const isWindows = mode.isWindows();
  const groups = Groups.create(shape);
  let isStrict: boolean = false;
  loop: for (;;) {
    let goesOn: boolean;
    switch (state.outcome) {
      case Outcome.No:
        return false;
      case Outcome.Yes:
        if (isStrict || dots === Dots.Match || !hasClosedSegmentOn(path, dots, isWindows)) return true;
        isStrict = true;
        state.become(State.at(globStart, 0, state.seen));
        goesOn = true;
        break;
      case Outcome.Odd:
        if (!groups.parsed(glob).isRegular) break loop;
        state.seen = Seen.Odd;
        goesOn = true;
        break;
      case Outcome.Unclosed:
        state.noClassFrom = state.globIndex;
        goesOn = true;
        break;
      case Outcome.Group: {
        const at = new At(isStrict, state.seen);
        const { globIndex: index, pathIndex } = state;
        const tried = tryGroup(glob, index, path, pathIndex, at, groups, isWindows);
        // Once the pattern has been read, the loop doesn't take anything for a `Choice` by itself.
        if (groups.isParsed()) state.seen = Seen.Odd;
        if (tried === null) {
          state.notGroupAt = state.globIndex;
          goesOn = true;
        } else {
          if (tried !== null && tried.kind === TriedKind.IsGroup) break loop;
          if (tried !== null && tried.kind === TriedKind.Failed) {
            goesOn = state.goesBack(path);
          } else if (tried !== null && tried.kind === TriedKind.Took) {
            const { a: globIndex, b: pathIndex2 } = tried;
            state.globIndex = globIndex;
            state.pathIndex = pathIndex2;
            goesOn = true;
          } else if (tried !== null && tried.kind === TriedKind.TookSegment) {
            const { a: globIndex2, b: pathIndex3 } = tried;
            state.globIndex = globIndex2;
            state.pathIndex = pathIndex3;
            const lhs = state.globstar;
            const lhs2 = Seen.Choice;
            state.wildcard = lhs;
            state.seen = lhs2;
            goesOn = true;
          } else {
            const lhs = state.globstar;
            const lhs2 = Seen.Choice;
            state.wildcard = lhs;
            state.seen = lhs2;
            goesOn = state.goesBack(path);
          }
        }
        break;
      }
    }
    if (!goesOn) return false;
    if (isStrict) {
      state.outcome = runStrictly(glob, globStart, path, dots, state, isWindows);
    } else {
      state.outcome = run(false, glob, globStart, path, dots, state, isWindows);
    }
  }
  const isKept = groups.prepared !== null;
  return matchGroups(glob, globStart, path, groups.parsed(glob), dots, isKept, isWindows);
}

/** Matches with a [`Walk`] instead of the loop. With `is_kept`, what's found out about the pattern stays with `parsed`. */
function matchGroups(
  glob: Uint8Array,
  globStart: u32,
  path: Uint8Array,
  parsed: Parsed,
  dots: Dots,
  isKept: boolean,
  isWindows: false,
): boolean {
  "use noinline";
  // Most paths that don't match differ in their first bytes, which a walk from the end would see last.
  const afterFront = parsed.takeFront(glob, globStart, path, isWindows);
  if (afterFront === null) return false;
  if (parsed.firstGroup !== 0xffffffff && !parsed.mayStartAt(parsed.firstGroup, glob, path, afterFront)) return false;
  // Before a long walk, it's worth looking a little further.
  if (path.length >= PROGRAM_IS_LONG && !parsed.mayPassFirstGroup(glob, path, afterFront)) return false;
  let unkept: Program | null = null;
  let program: Program;
  if (isKept) {
    if (parsed.program === null) {
      const program2 = Program.create();
      program2.read(glob, parsed, parsed.frontEnd);
      if (!parsed.hasGroup || parsed.isMatchedOften) program2.walks = PROGRAM_CACHES_AFTER;
      parsed.program = program2;
    }
    program = parsed.program!;
  } else {
    unkept = Program.create();
    const program2 = unkept;
    program2.read(glob, parsed, parsed.frontEnd);
    program = program2;
  }
  const it = dots !== Dots.Match && hasClosedSegmentOn(path, dots, isWindows);
  const dots2: Dots = it ? dots : Dots.Match;
  const cache = program.cache(glob, isWindows, path.length);
  if (cache !== null) return cache.matches(program, glob, path, afterFront, dots2);
  return program.on(glob, path, afterFront, isWindows, dots2).walk();
}

function hasClosedSegmentOn(path: Uint8Array, dots: Dots, isWindows: false): boolean {
  "use noinline";
  let from: usize = 0;
  for (;;) {
    const dot = path.indexOf(ch("."), from);
    if (dot < 0) break;
    if (isClosedSegmentAt(path, dot >>> 0, dots, isWindows)) return true;
    from = dot + 1;
  }
  return false;
}

/**
 * Returns true if no wildcard may match at `index`. That's the case inside or right after a `.` or `..` segment and,
 * with [`Dots::Hide`], at the start of a segment that starts with `.`.
 */
export function isClosedSegmentAt(path: Uint8Array, index: u32, dots: Dots, isWindows: false): boolean {
  const index2 = index;
  const isSeparator = (c: u8): boolean => c === ch("/") || (isWindows && c === ch("\\"));
  const isStart = (at: usize): boolean => at === 0 || isSeparator(path[at - 1]);
  if (dots === Dots.Hide && index2 < path.length && path[index2] === ch(".") && isStart(index2)) return true;
  const items = path.subarray(0, index2);
  let count: usize = 0;
  for (let i = items.length - 1; i >= Math.max(0, items.length - 2); i--) {
    const it = items[i];
    if (it !== ch(".")) break;
    count++;
  }
  const start = index2 - count;
  const items2 = path.subarray(start);
  let dots2: usize = 0;
  for (let i = 0; i < Math.min(items2.length, 3); i++) {
    const it = items2[i];
    if (it !== ch(".")) break;
    dots2++;
  }
  return isStart(start) && (dots2 === 1 || dots2 === 2) && (start + dots2 >= path.length || isSeparator(path[start + dots2]));
}

function runStrictly(glob: Uint8Array, globStart: u32, path: Uint8Array, dots: Dots, state: State, isWindows: false): Outcome {
  "use noinline";
  return run(true, glob, globStart, path, dots, state, isWindows);
}

/**
 * After the last `** /` of a pattern, `tail` is what's left of the pattern and `rest` what's left of the path. If `tail` matches as
 * many segments as it has itself, returns where in `rest` it has to start, or `None` if `rest` has fewer segments.
 * Returns `Err` if it can't tell.
 */
export function lastSegments(tail: Uint8Array, rest: Uint8Array, isWindows: false): usize | null | null {
  "use noinline";
  // `**/*` has a rule of its own.
  if (isText(tail, "*")) return null;
  let slashes: i32 = 0;
  // How many `{` and `(` are open.
  let braces: u32 = 0;
  let parentheses: u32 = 0;
  let at: usize = 0;
  while (at < tail.length) {
    const ch_ = tail[at];
    at++;
    if (!IS_TEXT[ch_]) {
      if (ch_ === ch("/") && braces + parentheses > 0) return null;
      if (ch_ === ch("/")) {
        slashes++;
      } else if (ch_ === ch("{")) {
        braces++;
      } else if (ch_ === ch("(")) {
        parentheses++;
      } else if (ch_ === ch("}")) {
        braces = Math.max(braces - 1, 0);
      } else if (ch_ === ch(")")) {
        parentheses = Math.max(parentheses - 1, 0);
      } else {
        if (ch_ === ch("*") && at < tail.length && tail[at] === ch("*")) return null;
        if (ch_ === ch("[")) {
          const class_ = AsciiClass.read(tail, at - 1);
          if (class_ !== null && class_.isRegular(tail, at - 1)) {
            at = class_.end;
          } else {
            return null;
          }
        } else if (ch_ === ch("\\")) {
          if ((at < tail.length && (tail[at] === ch("/") || tail[at] === ch("\\") || tail[at] >= 0x80)) || at >= tail.length) return null;
          at++;
        } else if (ch_ >= 0x80) {
          return null;
        }
      }
    }
  }
  for (let index = rest.length - 1; index >= 0; index--) {
    const found = rest[index];
    if (found === ch("/") || (isWindows && found === ch("\\"))) {
      if (slashes === 0) return index + 1;
      slashes--;
    }
  }
  return slashes === 0 ? 0 : null;
}
