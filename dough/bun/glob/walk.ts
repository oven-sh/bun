import { ch, clz64, ctz64, popcount64, u64, wrapU64 } from "dough";
import { Err, Ref, rotateRight } from "../rust/core.ts";
import { Dots } from "./matcher.ts";
import { isClosedSegmentAt } from "./slowly.ts";
import { classHas } from "./groups.ts";
import { decodeRuneAt, unescape } from "./parsed.ts";
import { Masks, NODES_IS_LAST, Nodes, Program } from "./program.ts";
import { CACHE_NOTHING, Cache } from "./cache.ts";

/** What rules nodes out at an index of the path. See [`Masks::wildcards`] and [`Masks::not_at_end`]. */
class Place implements Value {
  constructor(
    readonly isClosed: boolean,
    readonly isAtEnd: boolean,
  ) {}
}

/** What a [`Program`] is matched on. */
export class On implements Value {
  constructor(
    readonly program: Program,
    readonly masks: View<Masks[]>,
    readonly implied: View<BigUint64Array>,
    /** The pattern from the byte that the first node stands for. */
    readonly pattern: View<Uint8Array>,
    readonly path: View<Uint8Array>,
    /** The index of the path where the first node has to match. */
    readonly first: usize,
    readonly isWindows: false,
    /** `Dots::Match` unless the path has a closed segment. */
    readonly dots: Dots,
  ) {}

  isClosedAt(index: usize): boolean {
    "use inline";
    return this.dots !== Dots.Match && isClosedSegmentAt(this.path, index >>> 0, this.dots, this.isWindows);
  }

  /** Matches without a [`Cache`]. */
  walk(): boolean {
    "use inline";
    const result = this.go(null, null);
    return result instanceof Err && result.error;
  }

  /** See [`Walk::go`]. */
  go(from: [usize, View<BigUint64Array>] | null, cache: Cache | null): [u32, usize] | Err<boolean> {
    return Walk.go(this, from, cache);
  }

  /** Returns true if `node`, an escape, a class or a digit, takes `byte` or `character`. */
  takes(node: usize, byte: u8, character: u32): boolean {
    if (this.pattern[node] === ch("\\")) {
      const wanted = new Ref<u8>(ch("\\"));
      const at = new Ref<u32>(node >>> 0);
      unescape(wanted, this.pattern, at);
      return wanted.value === byte;
    }
    if (this.pattern[node] === ch("[")) {
      const found = classHas(this.pattern, node >>> 0, character);
      return found !== null && found === true;
    }
    if ((byte >= ch("0") && byte <= ch("9")) || byte === ch("-") || (byte >= ch("A") && byte <= ch("z"))) return true;
    return false;
  }

  /** Decides the sequence number `number` at `node`, which a later node has put into `set`. */
  hasSequence(index: usize, set: BigUint64Array, node: usize, number: u32): boolean {
    const has = (node2: usize): boolean => (set[Math.trunc(node2 / 64)] & wrapU64(1n << u64(node2 % 64))) !== 0n;
    const sequence = this.program.sequences[number];
    const it = this.pattern.indexOf(ch("}"), node);
    const close = it >= 0 ? it : node;
    const rest = this.path.subarray(index);
    let holds2 = sequence.hasNothing() && has(close + 1);
    if (!holds2) {
      let holds = false;
      let isAny: boolean = false;
      const end = Math.min(rest.length, sequence.longest()) + 1;
      for (let i = 1; i < end; i++) {
        if (has(close + 1 - i) && sequence.has(rest.subarray(0, i))) {
          isAny = true;
          break;
        }
      }
      if (isAny) holds = true;
      holds2 = holds;
    }
    return holds2;
  }

  /** Adds the nodes of the list that `list` starts with to `set`, except those that `place` rules out. */
  add(list: Nodes[], from: usize, place: Place, set: BigUint64Array): void {
    for (let at = from; at < list.length; at++) {
      const it = list[at];
      const masks = this.masks[it.getWord()];
      let mask: u64 = it.mask;
      if (place.isClosed) mask &= wrapU64(~masks.wildcards);
      if (place.isAtEnd) mask &= wrapU64(~masks.notAtEnd);
      set[it.getWord()] |= mask;
      if ((it.word & NODES_IS_LAST) >>> 0 !== 0) break;
    }
  }
}

/**
 * The steps of a [`Walk`] that most paths consist of, for a pattern of up to 64 nodes: an ASCII byte, and only literals, `?`, `*`,
 * `** /` and plain groups at work. It stops before any other step. Returns false if it arrives at an empty set.
 */
export function takeSimpleSteps(on: On, set: Ref<u64>, index: Ref<usize>): boolean {
  const masks = on.masks[0];
  if (on.implied.length !== 64) return true;
  const implied = on.implied;
  const pattern: Inline<Uint8Array, 64> = new Uint8Array(64);
  const len = Math.min(on.pattern.length, 64);
  pattern.subarray(0, len).set(on.pattern.subarray(0, len));
  const notSimple: u64 = masks.escapes | masks.digits | masks.classes;
  const notSimplySettled: u64 = masks.nots | masks.sequences | masks.listed;
  steps: while (index.value > on.first) {
    const byte = on.path[index.value - 1];
    const before: u64 = set.value >> 1n;
    if (byte >= 128 || (before & notSimple) !== 0n) break;
    const it = byte === ch("/") || (on.isWindows && byte === ch("\\"));
    let now: u64 = it
      ? (before & masks.separators) | (wrapU64(set.value << 1n) & masks.skips)
      : (before & masks.anys) | (set.value & (masks.skips | masks.loops));
    let bytes: u64 = before & masks.bytes;
    while (bytes !== 0n) {
      const node = ctz64(bytes);
      if (pattern[node % 64] === byte) now |= wrapU64(1n << u64(node));
      bytes &= bytes - 1n;
    }
    let todo: u64 = now & masks.unsettled;
    while (todo !== 0n) {
      const node = 63 - clz64(todo);
      if ((notSimplySettled & wrapU64(1n << u64(node))) !== 0n) break steps;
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

/** A walk over the path, from its end to its start. */
class Walk implements Value {
  constructor(
    /**
     * `sets[0]` is for `index`. While the bytes from `index` on aren't ASCII, `sets[n]` is for `index + n`: a character has up to
     * four bytes.
     */
    readonly sets: BigUint64Array[],
    /** See [`Program`]. */
    public idle: BigUint64Array,
    /** One more than the length of the path before the first step. */
    public index: usize,
  ) {}

  /** Turns `set`, which is for the index after an ASCII `byte`, into the nodes that take the byte. */
  static takeByte(on: On, byte: u8, isClosed: boolean, set: BigUint64Array): void {
    "use inline";
    const isSeparator = byte === ch("/") || (on.isWindows && byte === ch("\\"));
    let below: u64 = 0n;
    for (let word = 0; word < on.masks.length; word++) {
      const masks = on.masks[word];
      const after: u64 = set[word];
      const before: u64 = (after >> 1n) | (word + 1 < set.length ? wrapU64(set[word + 1] << 63n) : 0n);
      // In a long pattern, few nodes are at work at a time.
      if ((before | after | below) === 0n) continue;
      let found: u64 = isSeparator
        ? (before & masks.separators) | ((wrapU64(after << 1n) | below) & masks.skips)
        : (before & masks.anys) | (after & (masks.skips | masks.loops));
      below = after >> 63n;
      let bytes: u64 = before & masks.bytes;
      while (bytes !== 0n) {
        const node = ctz64(bytes);
        if (on.pattern[word * 64 + node] === byte) found |= wrapU64(1n << u64(node));
        bytes &= bytes - 1n;
      }
      let others: u64 = before & (masks.escapes | masks.digits | masks.classes);
      while (others !== 0n) {
        const node = ctz64(others);
        if (on.takes(word * 64 + node, byte, byte)) found |= wrapU64(1n << u64(node));
        others &= others - 1n;
      }
      if (isClosed) found &= wrapU64(~masks.wildcards);
      set[word] = found;
    }
  }

  /** Makes `sets[0]` the nodes that take the byte at `index`, which isn't ASCII, or the character there. */
  takeSimpleSteps(on: On): boolean {
    if (on.masks.length !== 1) return true;
    const set = new Ref<u64>(this.sets[0][0]);
    const index = new Ref<usize>(this.index);
    const goesOn = takeSimpleSteps(on, set, index);
    this.sets[0][0] = set.value;
    this.index = index.value;
    return goesOn;
  }

  takeCharacter(on: On, isClosed: boolean): void {
    rotateRight(this.sets);
    const byte = on.path[this.index];
    const [character, len] = decodeRuneAt(on.path, this.index);
    const sets: BigUint64Array[] = this.sets;
    const now = sets[0];
    const afterByte = sets[1];
    const afterCharacter = sets[len];
    for (let word = 0; word < on.masks.length; word++) {
      const masks = on.masks[word];
      const before = (set: BigUint64Array): u64 => (set[word] >> 1n) | (word + 1 < set.length ? wrapU64(set[word + 1] << 63n) : 0n);
      let found: u64 = (before(afterCharacter) & masks.anys) | (afterByte[word] & masks.skips) | (afterCharacter[word] & masks.loops);
      let others: u64 = (before(afterByte) & (masks.bytes | masks.escapes)) | (before(afterCharacter) & masks.classes);
      while (others !== 0n) {
        const node = ctz64(others);
        const it2 = (masks.bytes & wrapU64(1n << u64(node))) !== 0n;
        if (it2 ? on.pattern[word * 64 + node] === byte : on.takes(word * 64 + node, byte, character)) found |= wrapU64(1n << u64(node));
        others &= others - 1n;
      }
      if (isClosed) found &= wrapU64(~masks.wildcards);
      now[word] = found;
    }
  }

  /** Adds to `set` the nodes that match at `index` because another node of `set` does. */
  static settle(on: On, index: usize, isClosed: boolean, set: BigUint64Array): void {
    "use inline";
    const isAtEnd = index === on.path.length;
    for (let word = on.masks.length - 1; word >= 0; word--) {
      const masks = on.masks[word];
      if (set[word] === 0n) continue;
      let allowed: u64 = wrapU64(~0n);
      if (isClosed) allowed = wrapU64(~masks.wildcards);
      if (isAtEnd) allowed &= wrapU64(~masks.notAtEnd);
      let now: u64 = set[word];
      let todo: u64 = now & masks.unsettled;
      while (todo !== 0n) {
        const at = 63 - clz64(todo);
        const bit: u64 = wrapU64(1n << u64(at));
        todo ^= bit;
        if (((masks.nots | masks.sequences | masks.listed) & bit) !== 0n) {
          set[word] = now;
          const before = (mask: u64): u32 => popcount64(mask & (bit - 1n));
          if ((masks.nots & bit) !== 0n) {
            const any = on.pattern.length + 1 + (masks.notsBefore + before(masks.nots));
            if ((set[Math.trunc(any / 64)] & wrapU64(1n << u64(any % 64))) !== 0n) {
              now ^= bit;
              continue;
            }
          } else if ((masks.sequences & bit) !== 0n) {
            const number = masks.sequencesBefore + before(masks.sequences);
            if (!on.hasSequence(index, set, word * 64 + at, number)) {
              now ^= bit;
              continue;
            }
          }
          if ((masks.listed & bit) !== 0n) {
            const list = masks.listedBefore + before(masks.listed);
            const it = on.program.lists.view()[list];
            const place = new Place(isClosed, isAtEnd);
            on.add(on.program.far, it, place, set);
            now = set[word];
            todo |= now & masks.unsettled & (bit - 1n);
          }
        }
        const implied: u64 = on.implied[word * 64 + at] & allowed;
        now |= implied;
        todo |= implied & masks.unsettled;
      }
      set[word] = now;
    }
  }

  /** Settles the idle set, and adds what follows from it to the set for `index`. */
  settleIdle(on: On, isClosed: boolean): void {
    this.idle.set(this.sets[0]);
    Walk.settle(on, this.index, isClosed, this.idle);
    for (let word = 0; word < on.masks.length; word++) {
      const masks = on.masks[word];
      let repeated: u64 = this.idle[word] & masks.repeats;
      while (repeated !== 0n) {
        const bit: u64 = repeated & wrapU64(0n - repeated);
        repeated ^= bit;
        const number = masks.repeatsBefore + popcount64(masks.repeats & (bit - 1n));
        const it = on.program.repeats.view()[number];
        const anywhere = new Place(false, false);
        on.add(on.program.ends, it, anywhere, this.sets[0]);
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
  static go(on: On, from: [usize, View<BigUint64Array>] | null, cache: Cache | null): [u32, usize] | Err<boolean> {
    const walk = new Walk(
      [
        new BigUint64Array(on.masks.length),
        new BigUint64Array(on.masks.length),
        new BigUint64Array(on.masks.length),
        new BigUint64Array(on.masks.length),
        new BigUint64Array(on.masks.length),
      ],
      new BigUint64Array(on.masks.length),
      on.path.length + 1,
    );
    if (from !== null) {
      const [index, set] = from;
      walk.sets[0].set(set);
      walk.index = index;
    }
    const hasRepeats = on.program.repeats.length !== 0;
    const isSimple = !hasRepeats && cache === null && on.dots === Dots.Match;
    while (walk.index > on.first) {
      if (isSimple && walk.index <= on.path.length) {
        if (!walk.takeSimpleSteps(on)) return new Err<boolean>(false);
        if (walk.index === on.first) break;
      }
      walk.index--;
      const isClosed = on.isClosedAt(walk.index);
      const byte = walk.index < on.path.length ? on.path[walk.index] : null;
      if (byte !== null && byte < 0x80) {
        Walk.takeByte(on, byte, isClosed, walk.sets[0]);
      } else if (byte !== null) {
        walk.takeCharacter(on, isClosed);
      } else {
        const end = on.pattern.length;
        walk.sets[0][Math.trunc(end / 64)] |= wrapU64(1n << u64(end % 64));
      }
      if (hasRepeats) walk.settleIdle(on, isClosed);
      Walk.settle(on, walk.index, isClosed, walk.sets[0]);
      if (byte === null) {
        let carry: u64 = 0n;
        const end = Math.min(walk.sets[0].length, on.masks.length);
        for (let i = 0; i < end; i++) {
          const masks = on.masks[i];
          const globstars: u64 = wrapU64(walk.sets[0][i] << 1n) | carry;
          carry = walk.sets[0][i] >> 63n;
          walk.sets[0][i] |= globstars & masks.trailingSkips;
        }
      }
      // No character goes on over a byte that starts one. Inside one, a character that starts further ahead may still go on
      // with an earlier set.
      const startsCharacter = byte === null || byte < 0x80 || byte > 0xbf;
      const sets = startsCharacter ? 1 : 4;
      if (walk.sets.every((it, i) => i >= sets || it.every(it2 => it2 === 0n))) {
        if (cache !== null && sets === 1) return [CACHE_NOTHING, walk.index];
        return new Err<boolean>(false);
      }
      if (
        cache !== null &&
        (walk.index === on.first ||
          ((on.path[walk.index - 1] < 128 || (cache.hasCharacters && startsCharacter)) && !on.isClosedAt(walk.index - 1)))
      ) {
        const it: Cache = cache;
        const state = it.stateOf(walk.sets[0]);
        if (state !== null) return [state, walk.index];
        cache = null;
      }
    }
    return new Err<boolean>((walk.sets[0][0] & 1n) !== 0n);
  }
}
