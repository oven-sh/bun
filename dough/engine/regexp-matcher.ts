"use dough";
import { atLeast, check, findInSet, fixed, isSpecialized, isWithThreads, Narrow, Wide } from "dough";
import { hurryOn } from "./index.ts";
import { At, backTo, backToPoint, bitsAt, bitsOf, fit, How, isIn, isInClass, isInClassAt, isInPair, isLineEnd } from "./index.ts";
import { isWord, findApart, lazily, nextLine, rank, REGISTERS, required, runOf, Rx, sameLetters, sameUnits, scanBoth, scanEither } from "./index.ts";
import { scanKinds } from "./index.ts";
import { MOST_NOTED, observing, passes, scanPlaces, throwRange, topOf, UNSET, untilNotIn, widthIn } from "./index.ts";
import type { Units } from "./index.ts";

const LAST = REGISTERS - 1;
const SMALL_STACK = 2048;
const LARGEST_STACK = 1 << 25;
const CLOSE = 48;
const NEAR = 1000;
const TOO_OFTEN = 12;
const MOST_ROUNDS = 100_000_000;

/** After a match: where each group starts and ends in the units of the subject. */
export const registers: PerThread<Uint32Array> = new Uint32Array(REGISTERS);

export const MOST_SPANS = 4096;
/** What `registers` has had for the groups, one match after the other. */
export const spans: PerThread<Uint32Array> = new Uint32Array(MOST_SPANS + MOST_NOTED);

class Noted implements Value {
  /** How much of `spans` is used. Nothing is noted from `MOST_SPANS` on. */
  count: u32 = UNSET;
}
export const noted: PerThread<Noted> = new Noted();

export const enum Outcome {
  Lost,
  Matched,
  /** For what begins at `registers[0]`. */
  NeedsRoom,
}

class Room {
  stack: Fixed<u32> = fixed<u32>(SMALL_STACK, 0);
}
const usual = new Room();
let own: PerThread<Room | null> = null;

function roomHere(): Room {
  "use inline";
  return !isSpecialized() && isWithThreads() ? (own ??= new Room()) : usual;
}

/** Where it ends, or `UNSET`. */
function afterBackref<S extends Units>(s: S, begin: u32, end: u32, pos: u32, r: u32, how: u32): u32 {
  "use noinline";
  const start = registers[r & LAST];
  if (start === UNSET) return pos;
  const count = registers[(r | 1) & LAST] - start;
  const isBackward = (how & How.Backward) !== 0;
  if (count > (isBackward ? pos - begin : end - pos)) return UNSET;
  const to = isBackward ? pos - count : pos + count;
  const from = isBackward ? to : pos;
  const isUnicode = (how & How.Unicode) !== 0;
  if (!((how & How.IgnoreCase) !== 0 ? sameLetters(s, start, from, count, isUnicode) : sameUnits(s, start, from, count))) return UNSET;
  return isUnicode && isInPair(s, begin, end, to) ? UNSET : to;
}

/** If this fails, the instruction at `again` goes on with the next place. */
function attempt(stack: Fixed<u32>, pos: u32, again: u32): u32 {
  "use inline";
  registers[0] = pos;
  stack[0] = (pos + 1) >>> 0;
  stack[1] = again;
  return 2;
}

/** So that the instruction at `restore` takes it back. */
function change(stack: Fixed<u32>, sp: u32, r: u32, value: u32, restore: u32): void {
  "use inline";
  stack[sp] = registers[r & LAST];
  stack[sp + 1] = restore;
  registers[r & LAST] = value;
}

function wipe(first: u32, end: u32, kept: u32, after: u32): void {
  "use noinline";
  registers.fill(UNSET, first, kept);
  registers.fill(UNSET, after, end);
}

/** A copy of the interpreter does not have to allow for what the operand rules out. */
function matters(operand: u32): boolean {
  "use inline";
  return !isSpecialized() || operand !== 0;
}

function run<S extends Units>(s: S, pos: u32, end: u32, pc: u32, begin: u32, code: Fixed<u32>): Outcome {
  "use threaded";
  const stack = atLeast(roomHere().stack, SMALL_STACK);
  const room = stack.length;
  check(end <= s.length);
  let sp: u32 = 0;
  /** How far back a run can be taken. */
  let low: u32 = 0;
  let rounds: u32 = 0;
  let outcome = Outcome.Lost;
  all: for (;;) {
    check(pc + 8 <= code.length);
    full: {
      switch (code[pc] & 127) {
        case Rx.Lose:
          outcome = Outcome.Lost;
          break all;
        case Rx.Match:
          registers[1] = pos;
          outcome = Outcome.Matched;
          break all;
        case Rx.MatchAtEnd:
          if (pos !== end) break;
          registers[1] = pos;
          outcome = Outcome.Matched;
          break all;
        case Rx.MatchMore: {
          registers[1] = pos;
          const count = noted.count;
          if (count >= MOST_SPANS) {
            outcome = Outcome.Matched;
            break all;
          }
          for (let r: u32 = 0, stop = Math.min(code[pc + 1], MOST_NOTED); r < stop; r++) spans[count + r] = registers[r];
          noted.count = fit(count + Math.min(code[pc + 1], MOST_NOTED));
          rounds = 0;
          if (matters(code[pc + 3]) && pos === registers[0]) {
            if (pos >= end) break all;
            pos += code[pc + 4] !== 0 && isInPair(s, begin, end, pos + 1) ? 2 : 1;
          }
          pc = code[pc + 2];
          continue;
        }
        case Rx.Restore:
          registers[code[pc + 1] & LAST] = pos;
          break;
        case Rx.RestoreAll:
          registers[(code[pc + 2] - 1) & LAST] = pos;
          for (let r = code[pc + 2] - 2, first = code[pc + 1]; r >= first; r--) {
            registers[r & LAST] = stack[sp - 1];
            sp -= 1;
          }
          break;
        case Rx.Try:
          sp = attempt(stack, pos, code[pc + 2]);
          pc = code[pc + 1];
          continue;
        case Rx.NearEnd:
          if (pos + code[pc + 1] < end) pos = fit(end - code[pc + 1]);
          pc += 2;
          continue;
        case Rx.Ends:
          if (end > begin && (bitsAt(s, code, code[pc + 1], fit(end - 1), end) & code[pc + 2]) === 0) break all;
          pc += 3;
          continue;
        case Rx.AtStart:
          if (pos !== begin) {
            pc = code[pc + 2];
            continue;
          }
          sp = attempt(stack, pos, code[pc + 2]);
          pc = code[pc + 1];
          continue;
        case Rx.ScanAny:
          if (pos + code[pc + 1] > end) break all;
          sp = attempt(stack, pos, pc);
          pc += 2;
          continue;
        case Rx.ScanSet: {
          const shortest = code[pc + 1];
          if (pos + shortest > end) break all;
          const top = topOf(s, code, code[pc + 2]);
          const bit = code[pc + 3];
          const offset = code[pc + 4];
          const stop = fit(end - shortest + offset + (shortest === 0 ? 0 : 1));
          check(stop <= s.length);
          let i: u32 = fit(pos + offset);
          const near: u32 = s instanceof Narrow && i + 64 <= stop && code[pc + 5] !== 0 ? fit(i + 24) : stop;
          check(near <= stop);
          while (i < near && (bitsOf(s, code, top, s.unit(i)) & bit) === 0) i++;
          if (s instanceof Narrow && i === near && near < stop) i = Math.min(findInSet(s, i, stop, code, code[pc + 5]), stop);
          if (i === stop && (shortest !== 0 || (code[top] & bit) === 0)) break all;
          pos = fit(i - offset);
          sp = attempt(stack, pos, pc);
          pc += 6;
          continue;
        }
        case Rx.ScanEither:
          pos = scanEither(s, code, pc, pos, end);
          if (pos === UNSET) break all;
          sp = attempt(stack, pos, code[pc + 5]);
          pc = code[pc + 6];
          continue;
        case Rx.ScanBoth:
          pos = scanBoth(s, code, pc, pos, end);
          if (pos === UNSET) break all;
          sp = attempt(stack, pos, code[pc + 6]);
          pc = code[pc + 7];
          continue;
        case Rx.ScanPlaces:
          pos = scanPlaces(s, code, pc, pos, end);
          if (pos === UNSET) break all;
          sp = attempt(stack, pos, pc);
          pc += 6;
          continue;
        case Rx.ScanKinds:
          pos = scanKinds(s, code, pc, pos, end);
          if (pos === UNSET) break all;
          sp = attempt(stack, pos, pc);
          pc += 5;
          continue;
        case Rx.Tire:
          if (code[At.Patience] > 1) code[At.Patience]--;
          pc += 1;
          continue;
        case Rx.Missed: {
          if (pos + CLOSE > end) {
            pc = code[pc + 1];
            continue;
          }
          const times = ((pos - code[pc + 3]) >>> 0 < CLOSE ? code[pc + 4] + 1 : code[pc + 4] >>> 1) >>> 0;
          code[pc + 3] = pos;
          code[pc + 4] = times;
          pc = times > TOO_OFTEN ? code[pc + 2] : code[pc + 1];
          continue;
        }
        case Rx.ScanSift:
          if (pos + CLOSE <= end) {
            pc += 7;
            continue;
          }
          while (pos + code[pc + 5] <= end && !passes(s, code, pc, pos, end)) pos = fit(pos + 1);
          if (pos + code[pc + 5] > end) break all;
          sp = attempt(stack, pos, pc);
          pc = code[pc + 6];
          continue;
        case Rx.ScanLine:
          if (pos > begin && pos <= end) pos = nextLine(s, pos - 1, end);
          if (pos + code[pc + 1] > end) break all;
          sp = attempt(stack, pos, pc);
          pc += 2;
          continue;
        case Rx.ScanEnd:
          if (pos > end) break all;
          pos = end;
          sp = attempt(stack, pos, pc);
          pc += 1;
          continue;
        case Rx.BackBy:
          pos = Math.max(low, pos - code[pc + 1]) >>> 0;
          sp = attempt(stack, pos, code[pc + 2]);
          pc += 3;
          continue;
        case Rx.AtLine:
          if (pos > end) break all;
          pc = pos === begin || isLineEnd(s.unit(pos - 1)) ? code[pc + 1] : (pc + 2) >>> 0;
          continue;
        case Rx.Ahead:
          if (pos + code[pc + 1] > end) break all;
          low = pos;
          pos = fit(pos + code[pc + 1]);
          pc += 2;
          continue;
        case Rx.BackOver: {
          const top = topOf(s, code, code[pc + 1]);
          const bit = code[pc + 2];
          const bitmap = code[pc + 3];
          const found = pos;
          check(pos <= s.length);
          while (pos > low && isIn(s, code, top, bit, bitmap, s.unit(pos - 1))) pos--;
          if (matters(code[pc + 4]) && pos + code[pc + 4] > found) {
            pc = code[pc + 5];
            continue;
          }
          sp = attempt(stack, pos, code[pc + 5]);
          pc += 6;
          continue;
        }
        case Rx.Behind:
          pos = (Math.max(pos, begin + code[pc + 1]) - code[pc + 1]) >>> 0;
          pc += 2;
          continue;
        case Rx.Beyond:
          pos = (pos + code[pc + 1]) >>> 0;
          sp = attempt(stack, pos, code[pc + 2]);
          pc += 3;
          continue;
        case Rx.Require:
          if (pos + code[pc + 2] >= registers[code[pc + 1] & LAST]) {
            const found = required(s, code, (pc + 2) >>> 0, pos + code[pc + 2], end);
            if (found === end) break all;
            registers[code[pc + 1] & LAST] = found + 1;
            if (found > pos + code[pc + 3]) {
              pos = (found - code[pc + 3]) >>> 0;
              pc = code[pc + 7];
              continue;
            }
          }
          pc += 8;
          continue;
        case Rx.RequireNear:
          if (pos + NEAR >= end && required(s, code, pc, pos + code[pc + 1], end) === end) break all;
          pc += 5;
          continue;
        case Rx.RequireLater: {
          const from = registers[0] + code[pc + 2];
          const known = registers[code[pc + 1] & LAST];
          if (known === 0) {
            registers[code[pc + 1] & LAST] = 1;
          } else if (from + 1 >= known && from + NEAR >= end) {
            const found = required(s, code, (pc + 1) >>> 0, from, end);
            if (found === end) break all;
            registers[code[pc + 1] & LAST] = (found + 2) >>> 0;
          }
          pc += 6;
          continue;
        }
        case Rx.NotInPair:
          if (isInPair(s, begin, end, pos)) break;
          pc += 1;
          continue;
        case Rx.SkipTo: {
          const next = (pos + 1 - code[pc + 1]) >>> 0;
          if (next > stack[0]) stack[0] = next;
          pc += 2;
          continue;
        }
        case Rx.Char:
          if (pos >= end || s.unit(pos) !== code[pc + 1]) break;
          pos++;
          pc += 2;
          continue;
        case Rx.Either:
          if (pos >= end || (s.unit(pos) !== code[pc + 1] && s.unit(pos) !== code[pc + 2])) break;
          pos++;
          pc += 3;
          continue;
        case Rx.Half:
          if (pos + 2 > end || !(s instanceof Narrow) || (s.half(pos) & code[pc + 1]) !== code[pc + 2]) break;
          pos += 2;
          pc += 3;
          continue;
        case Rx.Word:
          if (pos + (s instanceof Narrow ? 4 : 2) > end || (s.word(pos) & code[pc + 1]) !== (code[pc + 2] | 0)) break;
          pos += s instanceof Narrow ? 4 : 2;
          pc += 3;
          continue;
        case Rx.Class:
          if (pos >= end || !isInClass(s, code, pc, s.unit(pos))) break;
          pos++;
          pc += 4;
          continue;
        case Rx.Range:
          if (pos >= end || (s.unit(pos) - code[pc + 1]) >>> 0 > code[pc + 2]) break;
          pos++;
          pc += 3;
          continue;
        case Rx.Any:
          if (pos >= end) break;
          pos++;
          pc += 1;
          continue;
        case Rx.PointClass: {
          const width = pos < end ? widthIn(s, code, pc, pos, end) : 0;
          if (width === 0) break;
          pos = fit(pos + width);
          pc += 4;
          continue;
        }
        case Rx.EitherBack:
          if (pos <= begin || (s.unit(pos - 1) !== code[pc + 1] && s.unit(pos - 1) !== code[pc + 2])) break;
          pos--;
          pc += 3;
          continue;
        case Rx.ClassBack:
          if (pos <= begin || !isInClass(s, code, pc, s.unit(pos - 1))) break;
          pos--;
          pc += 4;
          continue;
        case Rx.PointClassBack: {
          if (pos <= begin) break;
          const at = (isInPair(s, begin, end, pos - 1) ? pos - 2 : pos - 1) >>> 0;
          if (widthIn(s, code, pc, at, pos) === 0) break;
          pos = at;
          pc += 4;
          continue;
        }
        case Rx.Star: {
          const after = runOf(s, code, pc, pos, end);
          low = (pos + code[pc + 4]) >>> 0;
          if (matters(code[pc + 4]) && after < low) break;
          pos = after;
          pc += 5;
          continue;
        }
        case Rx.Run: {
          const after = runOf(s, code, pc, pos, Math.min(pos + code[pc + 5], end));
          if (matters(code[pc + 4]) && after < pos + code[pc + 4]) break;
          low = (pos + code[pc + 4]) >>> 0;
          pos = after;
          pc += 6;
          continue;
        }
        case Rx.PointRun: {
          const min = code[pc + 4];
          let count: u32 = 0;
          low = pos;
          for (const max = code[pc + 5]; count < max && pos < end;) {
            const width = widthIn(s, code, pc, pos, end);
            if (width === 0) break;
            pos = fit(pos + width);
            if (++count === min) low = pos;
          }
          if (matters(min) && count < min) break;
          pc += 6;
          continue;
        }
        case Rx.Until: {
          const after = findApart(s, pos, end, code[pc + 2], code[pc + 3]);
          low = (pos + code[pc + 1]) >>> 0;
          if (matters(code[pc + 1]) && after < low) break;
          pos = after;
          pc += 4;
          continue;
        }
        case Rx.UntilNot: {
          const after = untilNotIn(s, code, pc, pos, end);
          low = (pos + code[pc + 4]) >>> 0;
          if (matters(code[pc + 4]) && after < low) break;
          pos = after;
          pc += 7;
          continue;
        }
        case Rx.Rest:
          low = (pos + code[pc + 1]) >>> 0;
          if (matters(code[pc + 1]) && end < low) break;
          pos = end;
          pc += 2;
          continue;
        case Rx.MaybeEither:
          if (pos < end && (s.unit(pos) === code[pc + 1] || s.unit(pos) === code[pc + 2])) pos++;
          pc += 3;
          continue;
        case Rx.MaybeClass:
          if (pos < end && isInClass(s, code, pc, s.unit(pos))) pos++;
          pc += 4;
          continue;
        case Rx.BackTo:
          if (sp + 3 > room) break full;
          if ((bitsAt(s, code, code[pc + 1], pos, end) & code[pc + 2]) === 0) {
            pos = backTo(s, code, code[pc + 1], code[pc + 2], low, pos);
            if (pos === UNSET) break;
          }
          if (pos > low) {
            stack[sp] = low;
            stack[sp + 1] = pos - 1;
            stack[sp + 2] = pc + 3;
            sp += 3;
          }
          pc += 4;
          continue;
        case Rx.PointBackTo:
          if (sp + 3 > room) break full;
          pos = backToPoint(s, code, code[pc + 1], code[pc + 2], low, end, pos);
          if (pos === UNSET) break;
          if (pos > low) {
            stack[sp] = low;
            stack[sp + 1] = pos - 1;
            stack[sp + 2] = pc + 3;
            sp += 3;
          }
          pc += 4;
          continue;
        case Rx.Retreat:
          low = stack[sp - 1];
          sp -= 1;
          pc -= 3;
          continue;
        case Rx.Hurry:
          pos = findApart(s, pos, end, code[pc + 1], code[pc + 2]);
          pc += 3;
          continue;
        case Rx.HurryOn:
          pos = hurryOn(s, code, pc, pos, end);
          pc += 4;
          continue;
        case Rx.Lazy:
          if (sp + 2 > room) break full;
          pos = lazily(s, code, pc, begin, end, pos);
          if (matters((code[pc + 7] + 1) >>> 0) && pos + 1 > stack[0] + code[pc + 7]) stack[0] = (pos + 1 - code[pc + 7]) >>> 0;
          if ((bitsAt(s, code, code[pc + 1], pos, end) & code[pc + 4]) === 0) break;
          if (pos < end && isInClassAt(s, code, pc, pos)) {
            stack[sp] = pos + 1;
            stack[sp + 1] = code[pc + 6];
            sp += 2;
          }
          pc += 8;
          continue;
        case Rx.Jump:
          pc = code[pc + 1];
          continue;
        case Rx.Round:
          if (matters(code[pc + 2]) && pos + code[pc + 2] > end) break;
          if (rounds === MOST_ROUNDS) break all;
          rounds = (rounds + 1) >>> 0;
          pc = code[pc + 1];
          continue;
        case Rx.Fork:
          if (sp + 2 > room) break full;
          stack[sp] = pos;
          stack[sp + 1] = code[pc + 2];
          sp += 2;
          pc = code[pc + 1];
          continue;
        case Rx.Choice: {
          const bits = bitsAt(s, code, code[pc + 1], pos, end);
          if ((bits & code[pc + 2]) === 0) {
            pc = code[pc + 5];
            continue;
          }
          if ((bits & code[pc + 3]) !== 0) {
            if (sp + 2 > room) break full;
            stack[sp] = pos;
            stack[sp + 1] = code[pc + 5];
            sp += 2;
          }
          pc = code[pc + 4];
          continue;
        }
        case Rx.IfEither:
          if (pos < end && (s.unit(pos) === code[pc + 1] || s.unit(pos) === code[pc + 2])) {
            pos++;
            pc = code[pc + 3];
          } else {
            pc = code[pc + 4];
          }
          continue;
        case Rx.Switch:
          pc = bitsAt(s, code, code[pc + 1], pos, end);
          continue;
        case Rx.SwitchNext:
          pc = bitsAt(s, code, code[pc + 1], fit(pos + 1), end);
          continue;
        case Rx.Sift:
          if (!passes(s, code, pc, pos, end)) break;
          pc += 5;
          continue;
        case Rx.Lookup: {
          const list = code[pc + 1];
          const place = pos < end ? rank(code, (list + 1) >>> 0, code[list], s.unit(pos)) : 0;
          if (place > 0 && code[list + place] === s.unit(pos)) pc = code[list + code[list] + Math.min(place, code[list])];
          else pc += 2;
          continue;
        }
        case Rx.Save:
          registers[code[pc + 1] & LAST] = pos;
          pc += 2;
          continue;
        case Rx.SaveTwice:
          registers[code[pc + 1] & LAST] = pos;
          registers[code[pc + 2] & LAST] = pos;
          pc += 3;
          continue;
        case Rx.SaveSpan:
          registers[code[pc + 1] & LAST] = pos - code[pc + 2];
          registers[(code[pc + 1] | 1) & LAST] = pos;
          pc += 3;
          continue;
        case Rx.SaveRun:
          registers[code[pc + 1] & LAST] = low - code[pc + 2];
          registers[(code[pc + 1] | 1) & LAST] = pos;
          pc += 3;
          continue;
        case Rx.Set:
          registers[code[pc + 1] & LAST] = code[pc + 2];
          pc += 3;
          continue;
        case Rx.Increment:
          registers[code[pc + 1] & LAST]++;
          pc += 2;
          continue;
        case Rx.SaveUndo:
          if (sp + 2 > room) break full;
          change(stack, sp, code[pc + 1], pos, pc + 2);
          sp += 2;
          pc += 4;
          continue;
        case Rx.SetUndo:
          if (sp + 2 > room) break full;
          change(stack, sp, code[pc + 1], code[pc + 2], pc + 3);
          sp += 2;
          pc += 5;
          continue;
        case Rx.IncrementUndo:
          if (sp + 2 > room) break full;
          change(stack, sp, code[pc + 1], (registers[code[pc + 1] & LAST] + 1) >>> 0, pc + 2);
          sp += 2;
          pc += 4;
          continue;
        case Rx.Clear:
          for (let r: u32 = code[pc + 1], stop = code[pc + 2]; r < stop; r = (r + 2) >>> 0) registers[r & LAST] = UNSET;
          pc += 3;
          continue;
        case Rx.Wipe:
          wipe(code[pc + 1], code[pc + 2], code[pc + 3], code[pc + 4]);
          pc += 5;
          continue;
        case Rx.Undo: {
          if (matters(code[pc + 4]) && pos + code[pc + 4] > end) break;
          const stop = code[pc + 2];
          if (sp + (stop - code[pc + 1] + 1) > room) break full;
          if (rounds === MOST_ROUNDS) break all;
          rounds = (rounds + 1) >>> 0;
          for (let r: u32 = code[pc + 1]; r < stop; r++) {
            stack[sp] = registers[r & LAST];
            sp += 1;
          }
          stack[sp] = pc + 5;
          sp += 1;
          pc = code[pc + 3];
          continue;
        }
        case Rx.Progressed:
          if (registers[code[pc + 1] & LAST] === pos) break;
          pc += 2;
          continue;
        case Rx.Count: {
          const count = registers[code[pc + 1] & LAST];
          if (count < code[pc + 2]) pc = code[pc + 4];
          else if (count >= code[pc + 3]) pc = code[pc + 5];
          else pc += 6;
          continue;
        }
        case Rx.Start:
          if (pos !== begin) break;
          pc += 1;
          continue;
        case Rx.End:
          if (pos !== end) break;
          pc += 1;
          continue;
        case Rx.LineStart:
          if (pos > begin && !isLineEnd(s.unit(pos - 1))) break;
          pc += 1;
          continue;
        case Rx.LineEnd:
          if (pos < end && !isLineEnd(s.unit(pos))) break;
          pc += 1;
          continue;
        case Rx.Boundary: {
          const before = pos > begin ? isWord(s.unit(pos - 1), code[pc + 2]) : 0;
          if ((before ^ (pos < end ? isWord(s.unit(pos), code[pc + 2]) : 0)) !== code[pc + 1]) break;
          pc += 3;
          continue;
        }
        case Rx.Peek:
          if ((bitsAt(s, code, code[pc + 1], pos, end) & code[pc + 2]) === 0) break;
          pc += 3;
          continue;
        case Rx.PeekBack:
          if ((bitsAt(s, code, code[pc + 1], pos > begin ? pos - 1 : end, end) & code[pc + 2]) === 0) break;
          pc += 3;
          continue;
        case Rx.LookStart:
          registers[code[pc + 1] & LAST] = sp;
          registers[(code[pc + 1] | 1) & LAST] = pos;
          pc += 2;
          continue;
        case Rx.LookEnd:
          sp = registers[code[pc + 1] & LAST];
          pos = registers[(code[pc + 1] | 1) & LAST];
          pc += 2;
          continue;
        case Rx.NotStart:
          if (sp + 2 > room) break full;
          registers[code[pc + 1] & LAST] = sp;
          stack[sp] = pos;
          stack[sp + 1] = code[pc + 2];
          sp += 2;
          pc += 3;
          continue;
        case Rx.NotEnd:
          sp = registers[code[pc + 1] & LAST];
          break;
        case Rx.Backref:
          pos = afterBackref(s, begin, end, pos, code[pc + 1], code[pc + 2]);
          if (pos === UNSET) break;
          pc += 3;
          continue;
      }
      if (!isSpecialized()) check(sp >= 2 && sp <= room);
      pos = stack[sp - 2];
      pc = stack[sp - 1];
      sp -= 2;
      continue;
    }
    outcome = Outcome.NeedsRoom;
    break;
  }
  return outcome;
}

/** The subject is what `s` has in `begin..end`. */
export type Matcher<S extends Units> = (s: S, from: u32, end: u32, begin: u32, code: Fixed<u32>) => Outcome;

/** What is quickly seen to fail, or to match, does not get to the interpreter. */
function follow<S extends Units>(s: S, from: u32, end: u32, begin: u32, code: Fixed<u32>): Outcome {
  "use inline";
  check(code.length >= At.Search + 8);
  const entry = code[At.Entry];
  if (isSpecialized()) return run(s, from, end, entry, begin, code);
  const outcome = tryQuickly(s, from, end, begin, code, entry);
  if (!observing.isOn) return outcome;
  const until = outcome === Outcome.Matched ? Math.max(registers[1], from) : entry === At.Once ? from : end;
  code[At.Uses] = Math.min(code[At.Uses] + 1 + ((until - from) >>> 5), 1 << 30);
  return outcome;
}

function tryQuickly<S extends Units>(s: S, from: u32, end: u32, begin: u32, code: Fixed<u32>, entry: u32): Outcome {
  "use inline";
  check(code.length >= At.Search + 8);
  const scan = entry === At.Search ? code[At.Search] : Rx.Try;
  if (scan === Rx.ScanEither || scan === Rx.ScanBoth) {
    const found = scan === Rx.ScanEither ? scanEither(s, code, At.Search, from, end) : scanBoth(s, code, At.Search, from, end);
    if (found === UNSET) return Outcome.Lost;
    if (code[At.Whole] === 0) return run(s, found, end, At.Found, begin, code);
    registers[0] = found;
    registers[1] = found + code[At.Whole];
    return Outcome.Matched;
  }
  if (entry === At.Once || (scan === Rx.AtStart && code[At.Search + 2] === At.Lose)) {
    const probe = code[At.FirstProbe];
    if (probe !== 0 && (from >= end || (s.unit(from) & probe & 0xffff) !== probe >>> 16)) return Outcome.Lost;
  }
  return run(s, from, end, entry, begin, code);
}

export function interpretNarrow(s: Narrow, from: u32, end: u32, begin: u32, code: Fixed<u32>): Outcome {
  return follow(s, from, end, begin, code);
}

export function staysAtStart(code: Fixed<u32>): boolean {
  return code[At.Entry] === At.Once || (code[At.Search] === Rx.AtStart && code[At.Search + 2] === At.Lose);
}

/** For what does so */
export function interpretAtStart(s: Narrow, from: u32, end: u32, begin: u32, code: Fixed<u32>): Outcome {
  if (observing.isOn) return interpretNarrow(s, from, end, begin, code);
  check(code.length >= At.Search + 8);
  return run(s, from, end, code[At.Entry], begin, code);
}

export function interpretWide(s: Wide, from: u32, end: u32, begin: u32, code: Fixed<u32>): Outcome {
  return follow(s, from, end, begin, code);
}

/** Whatever the flags say. */
export function narrowHere(s: Narrow, from: u32, end: u32, begin: u32, code: Fixed<u32>): Outcome {
  return run(s, from, end, At.Once, begin, code);
}

export function wideHere(s: Wide, from: u32, end: u32, begin: u32, code: Fixed<u32>): Outcome {
  return run(s, from, end, At.Once, begin, code);
}

function withMoreRoom(again: () => Outcome): boolean {
  "use cold";
  const state = roomHere();
  let kept = state.stack;
  let outcome = Outcome.NeedsRoom;
  while (outcome === Outcome.NeedsRoom && state.stack.length < LARGEST_STACK) {
    state.stack = fixed<u32>(state.stack.length * 4, 0);
    if (state.stack.length <= 1 << 17) kept = state.stack;
    outcome = again();
  }
  state.stack = kept;
  if (outcome !== Outcome.NeedsRoom) return outcome === Outcome.Matched;
  noted.count = UNSET;
  if (isWithThreads()) return false;
  throwRange("The regular expression has to backtrack too far");
}

export function matchUnits<S extends Units>(
  match: Matcher<S>,
  s: S,
  from: u32,
  end: u32,
  begin: u32,
  code: Fixed<u32>,
): boolean {
  "use inline";
  const outcome = match(s, from, end, begin, code);
  return outcome === Outcome.NeedsRoom ? withMoreRoom(() => match(s, registers[0], end, begin, code)) : outcome === Outcome.Matched;
}

/** For threads, which cannot call what may be compiled later */
export function interpretUnits(s: Units, start: u32, end: u32, begin: u32, code: Fixed<u32>): boolean {
  const match = (from: u32): Outcome => (s instanceof Narrow ? interpretNarrow(s, from, end, begin, code) : interpretWide(s, from, end, begin, code));
  const outcome = match(start);
  return outcome === Outcome.NeedsRoom ? withMoreRoom(() => match(registers[0])) : outcome === Outcome.Matched;
}
