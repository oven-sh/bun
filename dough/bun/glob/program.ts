import { ch, popcount64, u64, wrapU64 } from "dough";
import { isText, wtf8SequenceLength } from "../rust/bytes.ts";
import { Ref, USIZE_MAX, append, truncate } from "../rust/core.ts";
import { Vec32, Vec64 } from "../rust/vectors.ts";
import { Dots } from "./matcher.ts";
import { classShape, negations } from "./groups.ts";
import { ALTERNATIVE_IS_SEQUENCE, Sequence } from "./shape.ts";
import { Parsed, skipGlobstars } from "./parsed.ts";
import { On } from "./walk.ts";
import { Cache } from "./cache.ts";
import { IS_PLAIN } from "./tables.ts";

/**
 * Sets of nodes of a [`Program`], for 64 nodes each. "Goes on" means: the rest of the pattern, from that node, has to match the
 * rest of the path. A node that takes something goes on with the next node.
 */
export class Masks implements Value {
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
    /** Nodes that can't match in a closed segment. See `is_closed_segment_at`. */
    public wildcards: u64,
    /** Nodes that other nodes follow from, or that have a condition. See `Program::implied`. */
    public unsettled: u64,
    /** The `!` of `!(a)`: matches if the `(` does and none of the alternatives do. */
    public nots: u64,
    /** The `{` of `{1..3}`. */
    public sequences: u64,
    /** Where the alternatives of `*(a)` and `+(a)` start. */
    public repeats: u64,
    /** Nodes with a list in `Program::lists`. */
    public listed: u64,
    /** How many there are of each of the last four before these 64 nodes. */
    readonly notsBefore: u32,
    readonly sequencesBefore: u32,
    readonly repeatsBefore: u32,
    readonly listedBefore: u32,
  ) {}

  static initial(): Masks {
    return new Masks(0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0, 0, 0, 0);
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
}

/** Some nodes among the 64 nodes number `word`. */
export class Nodes implements Value {
  constructor(
    /** With `IS_LAST` if a list ends here. */
    readonly word: u32,
    readonly mask: u64,
  ) {}

  getWord(): usize {
    return (this.word & (~NODES_IS_LAST >>> 0)) >>> 0;
  }
}

export const NODES_IS_LAST = (1 << 31) >>> 0;

/**
 * A pattern, prepared for a [`Walk`].
 *
 * There's a node for each byte of the pattern from `start` on, then one for the end of the pattern, then one for each `!(a)`
 * group ("one of its alternatives matches"). A token of several bytes uses the nodes it needs. What a node does is in [`Masks`].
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
export class Program {
  constructor(
    readonly masks: Masks[],
    /** For each node, the nodes among the same 64 that match wherever it does. */
    readonly implied: Vec64,
    /** The same for nodes among other 64s: for each listed node, where its list starts in `far`. */
    readonly lists: Vec32,
    readonly far: Nodes[],
    /** For each group that repeats, where the list of the ends of its alternatives starts in `ends`. */
    readonly repeats: Vec32,
    readonly ends: Nodes[],
    readonly sequences: Sequence[],
    /** Index of the pattern that the first node stands for. See [`Parsed::front_end`]. */
    public start: u32,
    /** How many walks it has been through without a cache. */
    public walks: u8,
    /** A small cache, and a large one for when that is full. */
    readonly caches: (Cache | null | undefined)[],
  ) {}

  static create(): Program {
    return new Program([], new Vec64(), new Vec32(), [], new Vec32(), [], [], 0, 0, [undefined, undefined]);
  }

  /** Fills a new program. */
  read(glob: Uint8Array, parsed: Parsed, start: usize): void {
    const alternatives = parsed.alternatives;
    // Where the loop would have started its current run: after the leading `!`s, at the start of an alternative, or at
    // the end of a group.
    let partStart: usize =
      start >= 1 && (glob[start - 1] === ch("}") || glob[start - 1] === ch(")")) && parsed.isRegular ? start - 1 : negations(glob);
    this.start = start >>> 0;
    let i: usize = start;
    this.implied.add(new BigUint64Array(64));
    const to = new Reader(this, Masks.initial(), 0, new Nodes(0, 0n), 0);
    const open: Unfinished[] = [];
    // Where the alternative being read ends.
    let alternativeEnd: usize = USIZE_MAX;
    // Ends of alternatives of the open groups that aren't among the same 64 nodes as the latest ones.
    const earlierEnds: Nodes[] = [];
    // `{**,a}/` globstars whose `/` hasn't been reached: the index of the `/`, and the node.
    const waiting: [u32, u32][] = [];
    let noClassFrom: usize = USIZE_MAX;
    // Every group before this index in `alternatives` starts before `i`.
    let nextGroup: usize = 0;
    // The node after the one for the end of the pattern, and after those for the `!(a)` groups so far.
    let nextExtra: u32 = (glob.length - start + 1) >>> 0;
    for (;;) {
      if (i === alternativeEnd && open.length > 0) {
        const group = open[open.length - 1];
        const it2 = alternatives[group.alternative];
        // One empty alternative is enough.
        const isEmpty = it2.start === it2.end;
        found: {
          if (isEmpty) {
            const old = group.hasEmptyAlternative;
            group.hasEmptyAlternative = true;
            if (old) {
              to.leaveOut(i - start, i - start + 1);
              break found;
            }
          }
          const node = i - start;
          const bit: u64 = to.notByteAt(node);
          const end = node >>> 0;
          if (group.ends.word !== Math.trunc(end / 64)) {
            if (group.ends.mask !== 0n) earlierEnds.push(group.ends);
            group.ends = new Nodes(Math.trunc(end / 64), 0n);
          }
          group.ends = new Nodes(group.ends.word, group.ends.mask | wrapU64(1n << u64(end % 64)));
        }
        if (i >>> 0 !== group.close) {
          to.implyNode(group.any);
          group.alternative = it2.next;
          alternativeEnd = alternatives[it2.next].end;
          i++;
          partStart = i;
          continue;
        }
        const earlierStart = group.earlierEnds;
        if (group.kind === ch("*") || group.kind === ch("+")) {
          to.program.repeats.view()[group.repeat] = to.program.ends.length >>> 0;
          append(to.program.ends, earlierEnds.slice(earlierStart, earlierEnds.length));
          to.program.ends.push(new Nodes((group.ends.word | NODES_IS_LAST) >>> 0, group.ends.mask));
        }
        to.imply(group.ends);
        for (let i2 = earlierStart; i2 < earlierEnds.length; i2++) {
          const it3 = earlierEnds[i2];
          to.imply(it3);
        }
        truncate(earlierEnds, group.earlierEnds);
        if (group.kind === ch("?") || group.kind === ch("*")) {
          to.implyNode(group.node);
        } else if (group.kind === ch("!")) {
          to.implyNode(group.node + 1);
        }
        const found2 = open.pop();
        alternativeEnd = open.length > 0 ? alternatives[open[open.length - 1].alternative].end : USIZE_MAX;
        partStart = i;
        i++;
        continue;
      }
      if (i >= glob.length) break;
      const ch_ = glob[i];
      if (IS_PLAIN[ch_]) {
        to.at(i - start);
        const end = Math.min(alternativeEnd, glob.length);
        i++;
        while (i < end && IS_PLAIN[glob[i]]) i++;
        continue;
      }
      // The start of an alternative only counts if the group itself starts a segment.
      const startsSegmentAt = (index: usize): boolean => {
        if (open.length > 0 && index === partStart) {
          const group2 = open[open.length - 1];
          return group2.startsSegment;
        }
        return index <= partStart || glob[index - 1] === ch("/");
      };
      const next = i + 1 < glob.length ? glob[i + 1] : null;
      if (
        ch_ === ch("{") ||
        (next !== null && next === ch("(") && (ch_ === ch("*") || ch_ === ch("?") || ch_ === ch("+") || ch_ === ch("@") || ch_ === ch("!")))
      ) {
        const first = i + (ch_ === ch("{") ? 1 : 2);
        while (nextGroup < alternatives.length && alternatives[nextGroup].start < first) nextGroup++;
        if (nextGroup < alternatives.length && alternatives[nextGroup].start === first && alternatives[nextGroup].close > 0) {
          const it3 = alternatives[nextGroup];
          if (it3.next === ALTERNATIVE_IS_SEQUENCE) {
            const bit: u64 = to.at(i - start);
            partStart = it3.close;
            i = partStart + 1;
            to.sequence(bit, glob.subarray(first, partStart), i - start);
            continue;
          }
          const startsSegment = startsSegmentAt(i);
          const node2 = i - start;
          const bit: u64 = to.notByteAt(node2);
          const node = node2 >>> 0;
          let any: u32 = node;
          switch (ch_) {
            case ch("{"):
              break;
            case ch("*"): {
              to.implyNode(node);
              const node3 = i + 1 - start;
              const bit2: u64 = to.notByteAt(node3);
              to.masks.repeats |= bit2;
              any = node3 >>> 0;
              break;
            }
            case ch("!"): {
              const bit2: u64 = wrapU64(1n << u64(node % 64));
              to.masks.unsettled |= bit2;
              to.masks.nots |= bit2;
              to.masks.wildcards |= bit2;
              to.implyNode(node);
              const node3 = i + 1 - start;
              const bit3: u64 = to.notByteAt(node3);
              to.masks.loops |= bit3;
              any = nextExtra;
              nextExtra++;
              break;
            }
            default:
              if (ch_ === ch("+")) to.masks.repeats |= wrapU64(1n << u64(node % 64));
              to.leaveOut(i + 1 - start, i + 2 - start);
          }
          if (ch_ === ch("*") || ch_ === ch("+")) to.program.repeats.push(0);
          to.implyNode(any);
          const outside = open.length > 0 && alternativeEnd >>> 0 === it3.close + 1 ? open[open.length - 1].outside : it3.close + 1;
          open.push(
            new Unfinished(
              ch_,
              startsSegment,
              false,
              node,
              any,
              ((to.program.repeats.length >>> 0) - 1) >>> 0,
              new Nodes(0, 0n),
              earlierEnds.length >>> 0,
              nextGroup >>> 0,
              it3.close,
              outside,
            ),
          );
          alternativeEnd = it3.end;
          i = first;
          partStart = first;
          continue;
        }
      }
      if (ch_ === ch("*") && next !== null && next === ch("*") && (i + 2 >= glob.length || glob[i + 2] !== ch("("))) {
        const at = new Ref<u32>(i >>> 0);
        skipGlobstars(glob, at);
        const at2 = at.value;
        const after = at2 + 2;
        const startsSegment = open.length !== 0 && startsSegmentAt(at2);
        const outside = open.length > 0 && alternativeEnd === after ? open[open.length - 1].outside : after;
        // `**/**` is the last `**`.
        if (at2 > i) {
          const node = i - start;
          const bit: u64 = to.notByteAt(node);
          const first = node >>> 0;
          to.leaveOut(i + 1 - start, at2 - start);
          to.implyNode(first);
        }
        i = after;
        // `{**,a}/b`: the `/` that makes this a globstar comes after the group.
        if (startsSegment && outside > after && outside < glob.length && glob[outside] === ch("/")) {
          const node2 = at2 - start;
          const bit: u64 = to.notByteAt(node2);
          const node = node2 >>> 0;
          waiting.push([outside >>> 0, node]);
          to.implyNode(node);
          const node3 = at2 + 1 - start;
          const bit2: u64 = to.notByteAt(node3);
          to.masks.skips |= bit2;
          to.masks.wildcards |= bit2;
          continue;
        }
        // `{a,b/**}`: the pattern ends right after the group.
        const isLast = after === glob.length || (startsSegment && outside === glob.length);
        if ((Math.max(after - partStart, 0) < 3 || glob[after - 3] === ch("/")) && (isLast || glob[after] === ch("/"))) {
          let node: u32;
          const it2 = !isLast && isText(glob.subarray(after), "/*");
          if (it2) {
            const node2 = at2 - start;
            const bit: u64 = to.notByteAt(node2);
            to.masks.notAtEnd |= bit;
            node = node2 >>> 0;
          } else {
            const node2 = at2 - start;
            const bit: u64 = to.notByteAt(node2);
            node = node2 >>> 0;
          }
          to.implyNode(node);
          if (isLast) {
            const node2 = at2 + 1 - start;
            const bit: u64 = to.notByteAt(node2);
            to.masks.skips |= bit;
            to.masks.wildcards |= bit;
            to.masks.trailingSkips |= bit;
          } else {
            i++;
            const node2 = at2 + 1 - start;
            const bit: u64 = to.notByteAt(node2);
            to.masks.skips |= bit;
            to.masks.wildcards |= bit;
            const node3 = at2 + 2 - start;
            const bit2: u64 = to.notByteAt(node3);
          }
          to.implyNode(node);
        } else {
          const node2 = at2 - start;
          const bit: u64 = to.notByteAt(node2);
          to.masks.loops |= bit;
          to.masks.wildcards |= bit;
          const node = node2 >>> 0;
          to.leaveOut(at2 + 1 - start, at2 + 2 - start);
          to.implyNode(node);
        }
      } else if (ch_ === ch("*")) {
        const node2 = i - start;
        const bit: u64 = to.notByteAt(node2);
        to.masks.loops |= bit;
        to.masks.wildcards |= bit;
        const node = node2 >>> 0;
        to.implyNode(node);
        i++;
      } else if (ch_ === ch("?")) {
        const eq = next !== null && next === ch("(");
        if (eq) {
          const node = i - start;
          const bit: u64 = to.notByteAt(node);
          to.masks.anys |= bit;
        } else {
          const node = i - start;
          const bit: u64 = to.notByteAt(node);
          to.masks.anys |= bit;
          to.masks.wildcards |= bit;
        }
        i++;
      } else {
        found: {
          if (ch_ === ch("[") && i < noClassFrom) {
            const end = classShape(glob, i);
            if (end !== null) {
              const end2 = end[0];
              const eq = next !== null && next === ch("(");
              if (eq) {
                const node = i - start;
                const bit: u64 = to.notByteAt(node);
                to.masks.classes |= bit;
              } else {
                const node = i - start;
                const bit: u64 = to.notByteAt(node);
                to.masks.classes |= bit;
                to.masks.wildcards |= bit;
              }
              // The node after it matches wherever the node after the class does.
              to.leaveOut(i + 1 - start, end2 - start);
              to.implyNode((i + 1 - start) >>> 0);
              i = end2;
              break found;
            }
          }
          if (ch_ === ch("/")) {
            const node = i - start;
            const bit: u64 = to.notByteAt(node);
            to.masks.separators |= bit;
            while (waiting.length > 0 && waiting[waiting.length - 1][0] === i) {
              const it3 = waiting[waiting.length - 1];
              to.implyNode(it3[1]);
              const found2 = waiting.pop();
            }
            i++;
          } else if (ch_ === ch("\\") && i + 1 < glob.length) {
            const len = wtf8SequenceLength(glob[i + 1]);
            if (i + 1 + len > glob.length) {
              to.at(i - start);
              to.leaveOut(i - start, glob.length - start);
            } else {
              const it2 = glob[i + 1] === ch("/");
              if (it2) {
                const node = i - start;
                const bit: u64 = to.notByteAt(node);
                to.masks.separators |= bit;
              } else {
                const node = i - start;
                const bit: u64 = to.notByteAt(node);
                to.masks.escapes |= bit;
              }
              // The node after it matches wherever the node after the escaped byte does.
              to.leaveOut(i + 1 - start, i + 2 - start);
              to.implyNode((i + 1 - start) >>> 0);
              if (len > 1) to.at(i + 2 - start);
            }
            i += 1 + len;
          } else {
            if (ch_ === ch("[")) noClassFrom = Math.min(noClassFrom, i);
            // The matcher compares as many bytes as the first one announces, whatever they are.
            to.at(i - start);
            const end3 = i + wtf8SequenceLength(ch_);
            if (end3 > glob.length) to.leaveOut(i - start, glob.length - start);
            i = end3;
          }
        }
      }
    }
    const end = glob.length - start;
    to.at(end);
    const nodes = nextExtra;
    to.leaveOutMany(end, Math.trunc((nodes + 64 - 1) / 64) * 64);
    to.store(Math.trunc((nodes + 64 - 1) / 64), true);
  }

  /** `dots` is `Dots::Match` unless the path has a closed segment. */
  on(glob: Uint8Array, path: Uint8Array, first: usize, isWindows: false, dots: Dots): On {
    "use inline";
    return new On(this, this.masks, this.implied.view(), glob.subarray(this.start), path, first, isWindows, dots);
  }

  /** Returns the cache in use, if there's one. */
  warmCache(isWindows: false): Cache | null {
    "use inline";
    const small = this.caches[0];
    const large = this.caches[1];
    const cache =
      large !== undefined ? large : small !== undefined && large === undefined ? (small !== null && !small.isFull ? small : null) : null;
    return cache !== null && cache.isWindows === isWindows ? cache : null;
  }

  /** A pattern gets a cache when it has been matched often enough to make up for the cost, or on a long path. */
  cache(glob: Uint8Array, isWindows: false, pathLen: usize): Cache | null {
    "use inline";
    let cache: Cache | null;
    const get = this.caches[0];
    const large = this.caches[1];
    if (large !== undefined) {
      cache = large;
    } else {
      if (get !== undefined && get !== null && large === undefined && !get.isFull) return get.isWindows === isWindows ? get : null;
      const found2 = this.addCache(glob, isWindows, pathLen, get !== undefined);
      if (found2 === undefined) return null;
      cache = found2;
    }
    return cache !== null && cache.isWindows === isWindows ? cache : null;
  }

  addCache(glob: Uint8Array, isWindows: false, pathLen: usize, isLarge: boolean): Cache | null | undefined {
    const walks = this.walks;
    if (walks < PROGRAM_CACHES_AFTER && pathLen < PROGRAM_IS_LONG) {
      this.walks = walks + 1;
      return undefined;
    }
    // Few patterns get to more than 40 states on the paths of a real tree. A small cache is about 4 KB, a large one 35.
    const states = isLarge ? 320 : 40;
    if (this.caches[isLarge ? 1 : 0] === undefined) this.caches[isLarge ? 1 : 0] = Cache.of(this, glob, isWindows, states);
    return this.caches[isLarge ? 1 : 0] ?? null;
  }
}

/** A group that [`Program::read`] hasn't seen the end of. */
class Unfinished implements Value {
  constructor(
    /** `{`, or the character before the `(`. */
    readonly kind: u8,
    /** A path segment of the pattern starts with the group. It doesn't in `a{b,c}`. */
    readonly startsSegment: boolean,
    public hasEmptyAlternative: boolean,
    /** Its first node. */
    readonly node: u32,
    /** The node that matches if an alternative does. */
    readonly any: u32,
    /** Its index in `Program::repeats`. */
    readonly repeat: u32,
    /** The ends of its alternatives: the latest ones, and where the ones before those start in the list of them. */
    public ends: Nodes,
    readonly earlierEnds: u32,
    /** Index in [`Parsed`] of the alternative being read. */
    public alternative: u32,
    /** Index of the closing `}` or `)`. */
    readonly close: u32,
    /** Index after it and after every group that ends right there as well. */
    readonly outside: u32,
  ) {}
}

/** What [`Program::read`] has in its hands. */
class Reader implements Value {
  constructor(
    readonly program: Program,
    /** For the 64 nodes being read. `bytes` has the nodes that are NOT bytes until they are stored. */
    public masks: Masks,
    /** Which 64 nodes those are. */
    public word: usize,
    /** The nodes that match wherever the next node does. More of them are in `far` from `listed` on. */
    public nextImplies: Nodes,
    public listed: usize,
  ) {}

  /**
   * Returns the bit of `node` in `self.masks`. Every `imply` since the last call was about it.
   * Nodes have to come in ascending order.
   */
  at(node: usize): u64 {
    "use inline";
    if (Math.trunc(node / 64) !== this.word) this.store(Math.trunc(node / 64), false);
    const bit: u64 = wrapU64(1n << u64(node % 64));
    if (this.nextImplies.mask !== 0n) {
      this.masks.unsettled |= bit;
      if (this.nextImplies.word === this.word && this.listed === this.program.far.length) {
        this.program.implied.view()[node] = this.nextImplies.mask;
      } else {
        this.list(bit);
      }
      this.nextImplies = new Nodes(this.nextImplies.word, 0n);
    }
    return bit;
  }

  /** [`Reader::at`] for a node that isn't a byte. */
  notByteAt(node: usize): u64 {
    const bit: u64 = this.at(node);
    this.masks.bytes |= bit;
    return bit;
  }

  /** Some of what follows from the node of `bit` isn't among the same 64 nodes. */
  list(bit: u64): void {
    this.masks.listed |= bit;
    this.program.far.push(new Nodes((this.nextImplies.word | NODES_IS_LAST) >>> 0, this.nextImplies.mask));
    this.program.lists.push(this.listed >>> 0);
    this.listed = this.program.far.length;
  }

  /** Stores what has been read, and goes on to the 64 nodes number `word`. */
  store(word: usize, isLast: boolean): void {
    while (this.word < word) {
      const it = this.masks.copy();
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
      this.program.implied.add(new BigUint64Array(64));
      this.masks = new Masks(
        0n,
        0n,
        0n,
        0n,
        0n,
        0n,
        0n,
        0n,
        0n,
        0n,
        0n,
        0n,
        0n,
        0n,
        0n,
        0n,
        it.notsBefore + popcount64(it.nots),
        it.sequencesBefore + popcount64(it.sequences),
        it.repeatsBefore + popcount64(it.repeats),
        it.listedBefore + popcount64(it.listed),
      );
      this.word++;
    }
  }

  /** `nodes` match wherever the next node that `at` is asked for does. */
  imply(nodes: Nodes): void {
    "use inline";
    if (this.nextImplies.mask === 0n) {
      this.nextImplies = nodes;
      return;
    }
    if (this.nextImplies.word === nodes.word) {
      this.nextImplies = new Nodes(this.nextImplies.word, this.nextImplies.mask | nodes.mask);
      return;
    }
    this.program.far.push(nodes);
  }

  implyNode(node: u32): void {
    this.imply(new Nodes(Math.trunc(node / 64), wrapU64(1n << u64(node % 64))));
  }

  /** The nodes in `from..to` take nothing. */
  leaveOut(from: usize, to: usize): void {
    if (to - from === 1 && Math.trunc(from / 64) === this.word) {
      this.masks.bytes |= wrapU64(1n << u64(from % 64));
      return;
    }
    this.leaveOutMany(from, to);
  }

  leaveOutMany(from: usize, to: usize): void {
    while (from < to) {
      this.store(Math.trunc(from / 64), false);
      const end = Math.min(to, (Math.trunc(from / 64) + 1) * 64);
      this.masks.bytes |= wrapU64((wrapU64(~0n) >> u64(64 - (end - from))) << u64(from % 64));
      from = end;
    }
  }

  /** Reads a sequence like `{1..3}`. `bit` is for its `{`, and `after` is the node after its `}`. */
  sequence(bit: u64, written: Uint8Array, after: usize): void {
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
      const bit2: u64 = this.at(digit);
      this.masks.bytes |= bit2;
      this.masks.digits |= bit2;
    }
    this.implyNode(first >>> 0);
  }
}

/** Filling a cache costs about as much as this many walks over ordinary paths. */
export const PROGRAM_CACHES_AFTER = 16;

/** A path of this length makes up for it by itself. */
export const PROGRAM_IS_LONG = 512;
