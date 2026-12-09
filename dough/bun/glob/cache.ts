import { ch, u64, validUtf8, wrapU64 } from "dough";
import { NOTHING, codePoints, isAllAscii } from "../rust/bytes.ts";
import { Err, Range, filled } from "../rust/core.ts";
import { Vec64, isSame64 } from "../rust/vectors.ts";
import { Dots } from "./matcher.ts";
import { Answer } from "./shortcuts.ts";
import { classEnd } from "./groups.ts";
import { isSeparator } from "./parsed.ts";
import { Program } from "./program.ts";
import { On } from "./walk.ts";

/**
 * Remembers the steps of [`Walk`]s over earlier paths. A state is a set of nodes. For an ASCII byte outside closed segments, the
 * set for an index follows from that byte and the set for the next index, so each such step is worked out once per pattern.
 * After that it's one lookup.
 *
 * The same holds for a well-formed character of several bytes and the set for the index after it. Its last bytes lead through
 * states that stand for no set, only for the state and the bytes that they come from.
 *
 * Threads share it without a lock. Each entry of `steps` is complete in itself, and a state is never changed or removed.
 * Two threads may add the same set as two states, which does no harm. When `states` is full, new steps are worked out each time.
 */
export class Cache {
  constructor(
    readonly isWindows: false,
    /** It has steps for characters that aren't ASCII. */
    readonly hasCharacters: boolean,
    /** For each byte, where its entry is in the part of `steps` that belongs to a state. */
    readonly columns: Inline<Uint8Array, 256>,
    /**
     * For each state: whether the pattern matches if the path starts here (`NO`, `YES`), then one entry per column:
     * the state before that byte. A state is written as the index of its first column. 0 means not known yet.
     * For a state inside a character, the first entry is `INSIDE` plus 4 times the state after the character plus the number of
     * bytes between the two.
     */
    readonly steps: Uint32Array,
    readonly states: (Vec64 | null)[],
    /** Number of states that are taken. */
    public taken: u32,
    public isFull: boolean,
    /** Number of entries per state. */
    readonly stride: u32,
    /** The state for the end of the path. */
    public end: u32,
  ) {}

  static of(program: Program, glob: Uint8Array, isWindows: false, states: u32): Cache | null {
    if (program.sequences.length !== 0 || program.masks.length > 4) return null;
    const on = program.on(glob, NOTHING, 0, isWindows, Dots.Match);
    // All characters that aren't ASCII are alike to a class or an escape that has none of them.
    let hasCharacters: boolean = true;
    for (let at = 0; at < on.pattern.length; at++) {
      const masks = program.masks[Math.trunc(at / 64)];
      const bit: u64 = wrapU64(1n << u64(at % 64));
      const end =
        (masks.classes & bit) !== 0n
          ? (classEnd(on.pattern, at) ?? at)
          : (masks.escapes & bit) !== 0n
            ? Math.min(at + 2, on.pattern.length)
            : at;
      if (!isAllAscii(on.pattern.subarray(at, end))) {
        hasCharacters = false;
        break;
      }
    }
    // Bytes that no node tells apart share a column.
    const columns: Inline<Uint8Array, 256> = new Uint8Array(256);
    columns.fill(CACHE_NOT_ASCII);
    columns.subarray(0, 128).fill(1);
    let count: u8 = 2;
    // These ranges are all that it takes to tell whether a sequence of bytes is well-formed.
    const items: Range[] = [
      new Range(0x80, 0x8f + 1),
      new Range(0x90, 0x9f + 1),
      new Range(0xa0, 0xbf + 1),
      new Range(0xc2, 0xdf + 1),
      new Range(0xe0, 0xe0 + 1),
      new Range(0xe1, 0xec + 1),
      new Range(0xed, 0xed + 1),
      new Range(0xee, 0xef + 1),
      new Range(0xf0, 0xf0 + 1),
      new Range(0xf1, 0xf3 + 1),
      new Range(0xf4, 0xf4 + 1),
    ];
    for (const range of items) {
      if (hasCharacters) {
        columns.subarray(range.start, range.end).fill(count);
        count++;
      }
    }
    const split = (isMember: (a: u8) => boolean): true | null => {
      // For each column, the new column of its members.
      const moved: Inline<Uint8Array, 256> = new Uint8Array(256);
      const hasOthers: boolean[] = filled<boolean>(256, false);
      for (let byte = 0; byte < 256; byte++) hasOthers[columns[byte]] ||= !isMember(byte);
      for (let byte = 0; byte < 256; byte++) {
        const column = columns[byte];
        if (column !== CACHE_NOT_ASCII && hasOthers[column] && isMember(byte)) {
          if (moved[column] === 0) {
            moved[column] = count;
            if (count + 1 > 255) return null;
            count = count + 1;
          }
          columns[byte] = moved[column];
        }
      }
      return true;
    };
    const found = split((byte: u8): boolean => byte === ch("/") || (isWindows && byte === ch("\\")));
    if (found === null) return null;
    const seen: boolean[] = filled<boolean>(256, false);
    for (let node = 0; node < on.pattern.length; node++) {
      const wanted = on.pattern[node];
      const masks = program.masks[Math.trunc(node / 64)];
      const bit: u64 = wrapU64(1n << u64(node % 64));
      if (((masks.classes | masks.escapes) & bit) !== 0n) {
        const found2 = split((byte: u8): boolean => byte < 128 && on.takes(node, byte, byte));
        if (found2 === null) return null;
      } else if ((masks.bytes & bit) !== 0n) {
        const old = seen[wanted];
        seen[wanted] = true;
        if (!old) {
          const found2 = split((byte: u8): boolean => byte === wanted);
          if (found2 === null) return null;
        }
      }
    }
    const stride = count + 1;
    const items2: u32[] = [];
    for (let i = 0; i < states * stride; i++) items2.push(0);
    const collect = new Uint32Array(items2);
    const items3: (Vec64 | null)[] = [];
    for (let i = 0; i < states; i++) items3.push(null);
    const cache = new Cache(isWindows, hasCharacters, columns, collect, items3, 0, false, stride, 0);
    const found2 = cache.stateOf(new BigUint64Array(4).subarray(0, program.masks.length));
    if (found2 === null) return null;
    const found3 = cache.leave(on, null, 0);
    if (found3 instanceof Err) return null;
    cache.end = found3[0];
    return cache;
  }

  /** Returns the state for `set`. Adds it if there's room. */
  stateOf(set: BigUint64Array): u32 | null {
    const name = (index: usize): u32 => (index >>> 0) * this.stride + 1;
    const taken = Math.min(this.states.length, this.taken);
    const isSet = (it: Vec64 | null): boolean => it !== null && isSame64(it.view(), set);
    const index = this.states.findIndex((it, i) => i < taken && isSet(it));
    if (index >= 0) return name(index);
    if (taken === this.states.length) {
      this.isFull = true;
      return null;
    }
    const index2 = this.taken;
    this.taken++;
    if (index2 >= this.states.length) return null;
    if (this.states[index2] === null) this.states[index2] = Vec64.of(set);
    const answer = (set[0] & 1n) !== 0n ? CACHE_YES : CACHE_NO;
    this.steps[name(index2) - 1] = answer;
    return name(index2);
  }

  /** Returns whether the first node matches at the start of `text`, if every step for that is known. */
  answer(text: Uint8Array): Answer {
    "use inline";
    let state: u32 = this.end;
    const { steps, columns } = this;
    for (let i = text.length - 1; i >= 0; i--) {
      const byte = text[i];
      state = steps[state + columns[byte]];
      if (state <= CACHE_NOTHING) {
        if (state === 1) return Answer.No;
        if (byte >= 128 && !this.hasCharacters) return Answer.NotAscii;
        return Answer.Unknown;
      }
    }
    const load = steps[state - 1];
    if (load === 2) return Answer.Yes;
    if (load === 1) return Answer.No;
    return Answer.Unknown;
  }

  /** [`Cache::answer`] for the other [`Dots`], which come to the same unless a segment from `first` on starts with a `.`. */
  answerWithoutDots(path: Uint8Array, first: usize): Answer {
    "use noinline";
    if (first > 0 && path[first - 1] === ch(".")) return Answer.Unknown;
    let state: u32 = this.end;
    for (let index = path.length - 1; index >= first; index--) {
      const byte = path[index];
      if (byte === ch(".") && (index === 0 || isSeparator(path[index - 1], this.isWindows))) return Answer.Unknown;
      state = this.steps[state + this.columns[byte]];
      if (state <= CACHE_NOTHING) {
        if (state === 1) return Answer.No;
        return Answer.Unknown;
      }
    }
    const load = this.steps[state - 1];
    if (load === 2) return Answer.Yes;
    if (load === 1) return Answer.No;
    return Answer.Unknown;
  }

  /**
   * `first` is the index of the path where the first node has to match. `dots` is `Dots::Match` unless the path has a closed
   * segment.
   */
  matches(program: Program, glob: Uint8Array, path: Uint8Array, first: usize, dots: Dots): boolean {
    "use inline";
    let index: usize = path.length;
    let state: u32 = this.end;
    if (dots === Dots.Match) {
      // This is where a pattern that's matched often spends its time.
      const { steps, columns } = this;
      const items = path.subarray(first);
      for (let i = items.length - 1; i >= 0; i--) {
        const byte = items[i];
        const entry = state + columns[byte];
        const next = steps[entry];
        if (next <= CACHE_NOTHING) {
          if (next === CACHE_NOTHING) return false;
          break;
        }
        state = next;
        index--;
      }
      const answer = this.steps[state - 1];
      if (index === first && (answer === 1 || answer === 2)) return answer === CACHE_YES;
    }
    return this.goOn(program.on(glob, path, first, this.isWindows, dots), state, index);
  }

  /** Goes on from `state` at `index`, also with steps that aren't in `steps`. */
  goOn(on: On, state: u32, index: usize): boolean {
    "use noinline";
    const path = on.path;
    if (index === path.length && on.isClosedAt(index)) {
      const leave = this.leave(on, null, index);
      if (!(leave instanceof Err)) {
        const [lhs, lhs2] = leave;
        state = lhs;
        index = lhs2;
      } else {
        const answer = leave.error;
        return answer;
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
        const [lhs, lhs2] = this.afterCharacter(state, index);
        state = lhs;
        index = lhs2;
        const leave = this.leave(on, state, index);
        if (!(leave instanceof Err)) {
          const [lhs3, lhs4] = leave;
          state = lhs3;
          index = lhs4;
        } else {
          const answer = leave.error;
          return answer;
        }
        continue;
      }
      if (next === CACHE_NOTHING) return false;
      state = next;
      index--;
    }
    const load = this.steps[state - 1];
    if (load === 2) return true;
    if (load === 1) return false;
    return on.walk();
  }

  /** For a state inside a character, returns the state and the index after the character. */
  afterCharacter(state: u32, index: usize): [u32, usize] {
    const it = this.steps[state - 1];
    if (it < 3) return [state, index];
    return [Math.trunc((it - CACHE_INSIDE) / 4), index + ((it - CACHE_INSIDE) % 4)];
  }

  /** Remembers that `character` leads from the state `after` to the state `before`. */
  addCharacter(after: u32, character: Uint8Array, before: u32): true | null {
    if (character.length <= 0) return null;
    const first = character[0];
    const others = character.subarray(1);
    let state: u32 = after;
    for (let at = others.length - 1; at >= 0; at--) {
      const count = others.length - 1 - at;
      const byte = others[at];
      const inside = this.steps[state + this.columns[byte]];
      if (inside === 0) {
        const index = this.taken;
        this.taken++;
        if (index >= this.states.length) {
          this.isFull = true;
          return null;
        }
        const inside2 = index * this.stride + 1;
        this.steps[inside2 - 1] = CACHE_INSIDE + after * 4 + (count >>> 0) + 1;
        this.steps[state + this.columns[byte]] = inside2;
        state = inside2;
      } else {
        state = inside;
      }
    }
    this.steps[state + this.columns[first]] = before;
    return true;
  }

  /** Takes a step that isn't in `steps` from `state` at `index`, or from the end of the path. */
  leave(on: On, state: u32 | null, index: usize): [u32, usize] | Err<boolean> {
    "use noinline";
    if (state === null) return on.go(null, this);
    // Another thread may have told us the state's name before its set has arrived here.
    const set = this.states[Math.trunc(state / this.stride)];
    if (set === null) return new Err<boolean>(on.walk());
    const found = on.go([index, set.view()], this);
    if (found instanceof Err) return found;
    const byte = on.path[index - 1];
    if (found[1] === index - 1 && byte < 128 && !on.isClosedAt(index - 1)) this.steps[state + this.columns[byte]] = found[0];
    const character = on.path.subarray(found[1], index);
    let it: string | null;
    if (byte >= 128 && this.hasCharacters && on.dots === Dots.Match && (it = validUtf8(character)) !== null) {
      let count: usize = 0;
      for (const c of codePoints(it)) count++;
      if (count === 1) this.addCharacter(state, character, found[0]);
    }
    return found;
  }
}

const CACHE_UNKNOWN = 0;

const CACHE_NO = 1;

const CACHE_YES = 2;

const CACHE_INSIDE = 3;

/** The state of the empty set, which is added first. */
export const CACHE_NOTHING = 1;

/** Column of the bytes that always need a `Walk`. Its entries stay `UNKNOWN`. */
const CACHE_NOT_ASCII = 0;
