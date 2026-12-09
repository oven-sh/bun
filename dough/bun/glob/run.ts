import { ch } from "dough";
import { endsWithText, isSame, startsWithText, wtf8SequenceLength } from "../rust/bytes.ts";
import { Ref } from "../rust/core.ts";
import { Dots, State, Wildcard } from "./matcher.ts";
import { asciiClass } from "./shortcuts.ts";
import { isClosedSegmentAt, lastSegments } from "./slowly.ts";
import { Seen, Text, classHasAt, matchWrittenOut } from "./groups.ts";
import { KEPT_NOTHING, skipAhead } from "./skipping.ts";
import { Pending, TakenKind, takePlainChoice } from "./choices.ts";
import { decodeRuneAt, runeLenAt, skipGlobstars, unescape } from "./parsed.ts";
import { IS_PLAIN, IS_TEXT } from "./tables.ts";

/** How [`run`] ends. */
export const enum Outcome {
  No,
  Yes,
  /** It's at a group that isn't a [`Choice`]. */
  Group,
  /** It has taken a [`Choice`], and is at a token that a regular pattern may not have. */
  Odd,
  /** It's at a `[` that isn't closed. */
  Unclosed,
}

/**
 * The loop for patterns without groups, and for groups that are a [`Choice`]. It keeps one `*` and one `**` to go back to.
 * `glob_start` is the index where the pattern starts. `STRICT` applies the rules for dot segments (see `match_slowly`).
 */
export function run<STRICT extends Exact<boolean>>(
  strict: STRICT,
  glob: Uint8Array,
  globStart: u32,
  path: Uint8Array,
  dots: Dots,
  given: State,
  isWindows: false,
): Outcome {
  const state = given.copy();
  const outcome = runInRegisters(strict, glob, globStart, path, dots, state, isWindows);
  given.become(state);
  return outcome;
}

function runInRegisters<STRICT extends Exact<boolean>>(
  strict: STRICT,
  glob: Uint8Array,
  globStart: u32,
  path: Uint8Array,
  dots: Dots,
  state: State,
  isWindows: false,
): Outcome {
  "use inline";
  const isSeparator = (it: u8): boolean => it === ch("/") || (isWindows && it === ch("\\"));
  const { noClassFrom, notGroupAt } = state;
  const kept = KEPT_NOTHING();
  while (state.globIndex < glob.length || state.pathIndex < path.length) {
    if (state.globIndex < glob.length) {
      fallthrough: {
        const ch_ = glob[state.globIndex];
        if (IS_PLAIN[ch_]) {
          // All the literal bytes that follow, in a loop of their own.
          let index: usize = state.globIndex;
          let pathIndex: usize = state.pathIndex;
          while (index < glob.length && IS_PLAIN[glob[index]]) {
            const wanted = glob[index];
            if (pathIndex >= path.length || path[pathIndex] !== wanted) break fallthrough;
            index++;
            pathIndex++;
          }
          state.globIndex = index >>> 0;
          state.pathIndex = pathIndex >>> 0;
          continue;
        }
        // A `*` before a literal goes to the next place in this segment where that occurs, and takes it.
        if (!strict && ch_ === ch("*") && state.globIndex + 1 < glob.length && IS_TEXT[glob[state.globIndex + 1]]) {
          const wanted = glob[state.globIndex + 1];
          let index: usize = state.pathIndex;
          while (index < path.length && path[index] !== wanted && !isSeparator(path[index])) index++;
          if (index < path.length && path[index] === wanted) {
            state.wildcard = new Wildcard(state.globIndex, state.wildcard.pathIndex);
            state.wildcard = new Wildcard(state.wildcard.globIndex, (index >>> 0) + 1);
            state.globIndex += 2;
            state.pathIndex = (index >>> 0) + 1;
            continue;
          }
          if (index < path.length) {
            state.wildcard = state.globstar;
            break fallthrough;
          }
          return Outcome.No;
        }
        // A `*` before a `/` or at the end of the pattern takes the rest of the segment.
        if (!strict && ch_ === ch("*") && (state.globIndex + 1 >= glob.length || glob[state.globIndex + 1] === ch("/"))) {
          let index: usize = state.pathIndex;
          while (index < path.length && !isSeparator(path[index])) index++;
          const isLast = state.globIndex + 1 === glob.length;
          if (index === path.length) {
            if (isLast) return Outcome.Yes;
            return Outcome.No;
          }
          state.wildcard = state.globstar;
          if (isLast) break fallthrough;
          state.globIndex += 2;
          state.pathIndex = (index >>> 0) + 1;
          continue;
        }
        // Back at a `**/`: on to the next segment, or to the next one that starts with the literal after it.
        if (
          !strict &&
          ch_ === ch("*") &&
          state.globstar.globIndex === state.globIndex &&
          state.globstar.pathIndex === state.pathIndex &&
          state.pathIndex > 0 &&
          state.pathIndex < path.length &&
          state.globIndex + 3 < glob.length
        ) {
          const wanted2 = glob[state.globIndex + 3];
          const isLiteral = IS_PLAIN[wanted2] || wanted2 >= 128;
          let start: usize = state.pathIndex;
          let next: usize;
          for (;;) {
            let end: usize = start;
            while (end < path.length && !isSeparator(path[end])) end++;
            if (!isLiteral || end >= path.length || path[start] === wanted2) {
              next = end + 1;
              break;
            }
            start = end + 1;
          }
          state.globIndex += 3;
          state.pathIndex = start >>> 0;
          state.globstar = new Wildcard(state.globstar.globIndex, next >>> 0);
          state.wildcard = state.globstar;
          continue;
        }
        // `**` can still match nothing, so it's handled below.
        if (
          strict &&
          (ch_ === ch("*") || ch_ === ch("?") || ch_ === ch("[")) &&
          isClosedSegmentAt(path, state.pathIndex, dots, isWindows) &&
          !startsWithText(glob, "**", state.globIndex) &&
          (state.globIndex + 1 >= glob.length || glob[state.globIndex + 1] !== ch("("))
        )
          break fallthrough;
        toElse: {
          if (
            (ch_ === ch("*") || ch_ === ch("?") || ch_ === ch("+") || ch_ === ch("@") || ch_ === ch("!") || ch_ === ch("{")) &&
            (ch_ === ch("{") || (state.globIndex + 1 < glob.length && glob[state.globIndex + 1] === ch("("))) &&
            state.globIndex !== notGroupAt
          ) {
            if (
              !strict &&
              state.seen !== Seen.Odd &&
              state.seen !== Seen.NoPlainChoice &&
              (kept.layout.open !== state.globIndex || !kept.layout.hasStar)
            ) {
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
                    : state.wildcard.globIndex + 1 === state.globIndex
                      ? Pending.StarBefore
                      : Pending.Star,
              );
              if (taken !== null) {
                state.seen = Seen.Choice;
                if (taken.kind === TakenKind.To) {
                  const { a: globIndex, b: pathIndex } = taken;
                  state.globIndex = globIndex;
                  state.pathIndex = pathIndex;
                  continue;
                }
                break fallthrough;
              }
            }
            if (state.seen === Seen.NoPlainChoice) state.seen = Seen.OnlyRegular;
            if (!strict && state.seen !== Seen.Odd) {
              const written = matchWrittenOut(
                glob,
                state.globIndex,
                new Text(path, state.pathIndex, state.wildcard.pathIndex === 0, isWindows),
                kept.layout,
              );
              if (written !== null) {
                state.seen = Seen.Choice;
                // A `*` before the group was part of the segment.
                state.wildcard = state.globstar;
                if (!written.isMatch) break fallthrough;
                state.globIndex = written.globIndex;
                state.pathIndex = written.pathIndex;
                continue;
              }
            }
            return Outcome.Group;
          }
          if (ch_ === ch("*")) {
            // `**(a)` is `*` followed by `*(a)`.
            const isGlobstar =
              state.globIndex + 1 < glob.length &&
              glob[state.globIndex + 1] === ch("*") &&
              (state.globIndex + 2 >= glob.length || glob[state.globIndex + 2] !== ch("("));
            // It's a whole segment of the pattern.
            let isWhole: boolean = false;
            if (isGlobstar) {
              const at = state.globIndex;
              isWhole =
                (at <= globStart || glob[at - 1] === ch("/")) &&
                (at + 2 >= glob.length || (at + 2 < glob.length && glob[at + 2] === ch("/")));
              if (!isWhole) {
                if (state.seen === Seen.Choice) return Outcome.Odd;
                state.seen = Seen.Odd;
              }
              // After this it's the last `**` of `**/**`, which is a whole segment as well.
              if (at + 3 < glob.length && glob[at + 3] === ch("*")) {
                const globIndex = new Ref<u32>(state.globIndex);
                skipGlobstars(glob, globIndex);
                state.globIndex = globIndex.value;
              }
              // When the loop gets here for the first time. After an odd token it may have missed a way to get
              // here, and has to go on to the next group as it always did, where a walk takes over.
              let tail: View<Uint8Array>;
              if (
                !strict &&
                isWhole &&
                state.seen !== Seen.Odd &&
                (state.globstar.pathIndex === 0 || state.globstar.globIndex !== state.globIndex) &&
                !endsWithText(glob, "**") &&
                state.globIndex + 3 <= glob.length
              ) {
                tail = glob.subarray(state.globIndex + 3);
                const lastSegments2 = lastSegments(tail, path.subarray(state.pathIndex), isWindows);
                if (lastSegments2 !== null) {
                  if (lastSegments2 === null) return Outcome.No;
                  state.globIndex += 3;
                  state.pathIndex += lastSegments2 >>> 0;
                  state.wildcard = Wildcard.initial();
                  state.globstar = Wildcard.initial();
                  continue;
                }
              }
            }
            const isClosed = strict && isClosedSegmentAt(path, state.pathIndex, dots, isWindows);
            const before = state.wildcard;
            // False if the group after the wildcard can't start where the wildcard stops.
            let canStart: boolean = true;
            // Skip ahead to the next place in this segment where the literal after the `*` occurs.
            // A `**` that isn't a whole segment is like a `*`.
            if (
              (!isGlobstar || !isWhole) &&
              state.globIndex + 1 + (isGlobstar ? 1 : 0) < glob.length &&
              IS_PLAIN[glob[state.globIndex + 1 + (isGlobstar ? 1 : 0)]]
            ) {
              const wanted3 = glob[state.globIndex + 1 + (isGlobstar ? 1 : 0)];
              while (state.pathIndex < path.length && path[state.pathIndex] !== wanted3 && !isSeparator(path[state.pathIndex]))
                state.pathIndex++;
            } else if (
              !isGlobstar &&
              (state.globIndex + 1 >= glob.length || (glob[state.globIndex + 1] === ch("/") && dots === Dots.Match))
            ) {
              while (state.pathIndex < path.length && !isSeparator(path[state.pathIndex])) state.pathIndex++;
            } else if (!isGlobstar) {
              const skipped = skipAhead(
                glob,
                state.globIndex + 1,
                path,
                state.pathIndex,
                dots === Dots.Match,
                before.pathIndex === 0 || before.globIndex !== state.globIndex,
                state.seen === Seen.Odd,
                kept,
                isWindows,
              );
              state.pathIndex = skipped.pathIndex;
              canStart = skipped.canStart;
            }
            state.wildcard = new Wildcard(state.globIndex, state.wildcard.pathIndex);
            state.wildcard = new Wildcard(
              state.wildcard.globIndex,
              state.pathIndex + (state.pathIndex < path.length ? runeLenAt(path, state.pathIndex) : 1),
            );
            let inGlobstar: boolean = false;
            if (isGlobstar) {
              state.globIndex += 2;
              const isEndInvalid = state.globIndex < glob.length;
              // FIXME: explain this bug fix
              if (
                isEndInvalid &&
                state.pathIndex === path.length &&
                glob.length - state.globIndex === 2 &&
                isSeparator(glob[state.globIndex]) &&
                glob[state.globIndex + 1] === ch("*")
              )
                continue;
              if (
                isWhole ||
                ((Math.max(state.globIndex - globStart, 0) < 3 || glob[state.globIndex - 3] === ch("/")) &&
                  (!isEndInvalid || glob[state.globIndex] === ch("/")))
              ) {
                if (isEndInvalid) state.globIndex++;
                // A trailing `**` matches the rest of the path.
                if (!strict && !isEndInvalid) return Outcome.Yes;
                // skip to separator
                state.skipToSeparator(path, isEndInvalid, isWindows);
                inGlobstar = true;
                // Skip segments that don't start with the literal after `**/`.
                if (!strict && state.globIndex < glob.length && (IS_PLAIN[glob[state.globIndex]] || glob[state.globIndex] >= 128)) {
                  const wanted4 = glob[state.globIndex];
                  while (state.pathIndex < path.length && path[state.pathIndex] !== wanted4 && state.wildcard.pathIndex <= path.length) {
                    state.pathIndex = state.wildcard.pathIndex;
                    state.wildcard = new Wildcard(state.wildcard.globIndex, state.wildcard.pathIndex + 1);
                    state.skipToSeparator(path, isEndInvalid, isWindows);
                  }
                }
                if (isClosed) {
                  state.wildcard = new Wildcard(state.wildcard.globIndex, 0);
                  state.globstar = state.wildcard;
                }
              }
            } else {
              state.globIndex++;
            }
            if (isClosed && !inGlobstar) {
              state.wildcard = before;
              break fallthrough;
            }
            if (!inGlobstar && state.pathIndex < path.length && isSeparator(path[state.pathIndex])) state.wildcard = state.globstar;
            if (!canStart) break fallthrough;
            continue;
          }
          if (ch_ === ch("?")) {
            if (state.pathIndex < path.length) {
              if (!isSeparator(path[state.pathIndex])) {
                state.globIndex++;
                state.pathIndex += runeLenAt(path, state.pathIndex);
                continue;
              }
              break fallthrough;
            }
            break toElse;
          }
          if (ch_ !== ch("[") || state.globIndex >= noClassFrom) break toElse;
          if (state.pathIndex < path.length) {
            // source unicode char to match against the target + its byte length in `path`
            const [c, len] = decodeRuneAt(path, state.pathIndex);
            // The first time, it isn't worth it to keep anything.
            let it2: [[boolean, u32] | null, boolean];
            found: {
              if (kept.classSeenAt !== state.globIndex && c < 128) {
                const has = asciiClass(true, glob, state.globIndex, c & 0xff);
                if (has !== null) {
                  const [has2, close, isRegular] = has;
                  kept.classSeenAt = state.globIndex;
                  it2 = [[has2, (close >>> 0) + 1], isRegular];
                  break found;
                }
              }
              const class2 = kept.classAt(glob, state.globIndex);
              const class_: [boolean, u32] | null = class2 !== null ? [class2.has(c), class2.end] : classHasAt(glob, state.globIndex, c);
              const isKept = kept.classIndex === state.globIndex;
              it2 = [class_, isKept && kept.isRegularClass];
            }
            const [class_, isRegular2] = it2;
            if (class_ === null) {
              if (state.seen === Seen.Choice) return Outcome.Odd;
              state.seen = Seen.Odd;
              return Outcome.Unclosed;
            }
            const [has3, end] = class_;
            if (!isRegular2) {
              if (state.seen === Seen.Choice) return Outcome.Odd;
              state.seen = Seen.Odd;
            }
            if (!has3) break fallthrough;
            state.globIndex = end;
            state.pathIndex += len;
            continue;
          }
          if (state.seen === Seen.Choice) return Outcome.Odd;
          state.seen = Seen.Odd;
          break toElse;
        }
        if (state.pathIndex < path.length) {
          if (ch_ === ch("\\") && (state.globIndex + 1 >= glob.length || glob[state.globIndex + 1] === ch("\\"))) {
            if (state.seen === Seen.Choice) return Outcome.Odd;
            state.seen = Seen.Odd;
          }
          const cc = new Ref<u8>(ch_);
          const globIndex = new Ref<u32>(state.globIndex);
          unescape(cc, glob, globIndex);
          state.globIndex = globIndex.value;
          const ccLen = wtf8SequenceLength(cc.value);
          const isMatch =
            cc.value === ch("/")
              ? isSeparator(path[state.pathIndex])
              : ccLen > 1
                ? state.pathIndex + ccLen <= path.length &&
                  state.globIndex + ccLen <= glob.length &&
                  isSame(path.subarray(state.pathIndex, state.pathIndex + ccLen), glob.subarray(state.globIndex, state.globIndex + ccLen))
                : path[state.pathIndex] === cc.value;
          if (isMatch) {
            state.globIndex += ccLen;
            state.pathIndex += ccLen;
            if (cc.value === ch("/")) state.wildcard = state.globstar;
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
