"use dough";
// The data of a compressed meta-block
import {
  check, int, isInside, load, load16, load32, load64, partOf, simd128, simd256, store, store16, store32, store64, u64, wrapU64, willWrite,
} from "dough";
import { opaque, prefetch, rotl64, widest, withLatin1 } from "dough";
import type { Cpu } from "dough";
import { copyMatch, OVERRUN } from "../lz/copy.ts";
import { bitsAt } from "../zstd/fse.ts";
import { below, Blocks, copyCommands, prepareWords, putPlainWord, seldom } from "./blocks.ts";
import { Forest, LINK, lookUp, lookUpWide, Way } from "./codes.ts";
import type { Root } from "./codes.ts";
import { putWord, WORDS } from "./dictionary.ts";
import { EXTRA, LEAST, MOST_DISTANCE, Problem } from "./format.ts";
import { readMany, Run, WORTH_LANES } from "./lanes.ts";
import {
  COMMANDS, DISTANCE_TREES, DISTANCE_ROOT, DISTANCES, LITERAL_ROOT, FOREST, LITERAL_TREES, NEAR, PAIRS, PARTS, RECENT, SCRAP, shared,
  STAGE, WORK,
} from "./work.ts";

export const enum Category {
  Literal,
  Command,
  Distance,
}

export const enum Stop {
  NeedsInput,
  NeedsRoom,
  Ended,
  Failed,
}

const enum Phase {
  Lengths,
  Literals,
  Distance,
  /** It has been read. */
  Aim,
  Copy,
  CopyFromDictionary,
  Word,
}

const LAST_TURN = SCRAP + 32;
const WITHOUT_DISTANCE = SCRAP + 36;
const LITERALS_LEFT = SCRAP + 40;
const COMMAND_MASK = SCRAP + 44;
const LITERAL_MASK = SCRAP + 46;
const STEP = SCRAP + 48;
const COPIES = SCRAP + 52;
/** Up to which position the window grows, and what is to be taken from a distance beside that to get the address of a word */
const GROWS_UNTIL = SCRAP + 56;
const BEFORE_WORDS = SCRAP + 60;

/** How literals are looked up */
const enum Kind {
  InContext,
  Plain,
  Pairs,
}

const enum Haste {
  GoesOn,
  Pauses,
  Ends,
}

/** So much is there behind the room for output */
export const SLACK = 128;
/** In place of the context of a distance */
export const LAST_DISTANCE = 4;
/** In the highest byte of the entry for such a command */
export const REPEATS = 32;
/** In the lowest byte of the entry for the first short code */
export const SAME = 0x40;
/** In the third byte of the entry for a distance that is not added to another. Less for those that are. */
export const NEW = 4;
const MOST_STAGED = 32000;
const GOES_ON = -1;
const MOST_IN_DISTANCE = 29;
const MOST_TURNS = 511;

export class Commands {
  readonly forest = new Forest();
  readonly blocks: Blocks[] = [new Blocks(), new Blocks(), new Blocks()];
  /** By type and context */
  literalMap: Uint8Array = new Uint8Array(0);
  distanceMap: Uint8Array = new Uint8Array(0);
  hasLiteralMap = false;
  hasDistanceMap = false;
  readonly modes: Inline<Uint8Array, 256> = new Uint8Array(256);
  /** The mode for which entries tell the parts of contexts */
  modeInTrees: Int<0, 3> = 0;
  /** By category: where they start */
  readonly trees: Inline<Uint32Array, 768> = new Uint32Array(768);
  /** Where the last tree for commands ends */
  commandsEnd: u32 = 0;
  hasPairs = false;
  /** From so many on they are read apart */
  private mostInserts: i32 = WORTH_LANES;
  literalRoot: Root = 8;
  commandRoot: Root = 8;
  postfix: Int<0, 3> = 0;
  farthest: int = 0;
  dictionary: Lasting<Uint8Array> = new Uint8Array(0);
  problem: Problem = Problem.None;
  /** The next bit of the input, and where the output ends */
  at: int = 0;
  made: usize = 0;
  /** Of the meta-block, less all literals of the current command */
  remaining: int = 0;
  private phase: Phase = Phase.Lengths;
  private inserts: int = 0;
  private copies: int = 0;
  private context: Int<0, 7> = 0;
  private distance: int = 0;
  /** Where the last distance is */
  private latest: u8 = 3;
  private isPlain = true;
  private hasOneDistanceTree = true;
  private stagedFrom: int = 0;
  private staged: int = -1;
  hasAllInput = false;
  /** That what has been staged is enough */
  private hopes = false;

  constructor(private readonly contexts: Uint8Array) {}

  startStream(): void {
    store64(shared.bytes, RECENT, 16n | (15n << 32n));
    store64(shared.bytes, RECENT + 8, 11n | (4n << 32n));
    this.latest = 3;
    this.problem = Problem.None;
  }

  startMetaBlock(literals: Uint8Array): void {
    this.phase = Phase.Lengths;
    this.inserts = 0;
    if (this.hasLiteralMap) for (let i = 0; i < 256; i++) store16(shared.bytes, PARTS + 2 * i, load16(literals, 4 * i + 2));
    this.choose(Category.Literal);
    this.choose(Category.Command);
  }

  private fail(problem: Problem): Stop {
    this.problem = problem;
    return Stop.Failed;
  }

  private copyTree(place: u32, tree: u32, bytes: u32): void {
    shared.bytes.copyWithin(place, tree, tree + bytes);
    this.forest.fills(place, bytes);
  }

  private choose(category: Category): void {
    const trees = this.trees;
    const type = this.blocks[category].current;
    const work = shared.bytes.subarray(0);
    check(work.length >= WORK);
    const note = (at: Int<0, 2047>, tree: u32): void => store16(work, at, (tree >> 3) & 0xffff);
    if (category !== Category.Literal) {
      const { current, types } = this.blocks[Category.Command];
      for (let i = 0; i < 4; i++) note(DISTANCE_TREES + 2 * i, this.distanceTree(i));
      const two = load32(work, DISTANCE_TREES),
        first = this.distanceTree(0);
      this.hasOneDistanceTree = two === load32(work, DISTANCE_TREES + 2) && two === load32(work, DISTANCE_TREES + 4);
      if (this.hasOneDistanceTree && first !== DISTANCE_ROOT) this.copyTree(DISTANCE_ROOT, first, 2048);
      const from = trees[256 + current],
        to = current + 1 === types ? this.commandsEnd : trees[257 + current];
      if (from === COMMANDS) return;
      widest(d => copyCommands(d, work, from, to));
      return this.forest.fills(COMMANDS, Math.min(Math.max(to - from, 0), 16384));
    }
    this.isPlain = this.modes[type] > 3;
    this.mostInserts = WORTH_LANES;
    if (this.isPlain) {
      const tree = this.literalTree(0);
      if (tree !== LITERAL_ROOT) this.copyTree(LITERAL_ROOT, tree, 4 << this.literalRoot);
      return note(LITERAL_TREES, tree);
    }
    const map = this.literalMap.subarray(64 * type);
    check(map.length >= 64);
    for (let i = 0; i < 64; i++) note(LITERAL_TREES + 2 * i, trees[map[i]]);
    for (let i = 0; i < 16; i++) note(LITERAL_TREES + 128 + 2 * i, trees[map[(i >> 2) | (i & 3)]]);
  }

  private get isNear(): boolean {
    return FOREST + this.forest.used <= NEAR;
  }

  private get suitsTrees(): boolean {
    return this.isPlain || this.modes[this.blocks[Category.Literal].current] === this.modeInTrees;
  }

  private literalTree(context: Int<0, 63>): u32 {
    "use inline";
    return this.trees[this.hasLiteralMap ? this.literalMap[64 * this.blocks[Category.Literal].current + context] : 0];
  }

  private distanceTree(context: Int<0, 7>): u32 {
    return this.trees[512 + (this.hasDistanceMap ? this.distanceMap[4 * this.blocks[Category.Distance].current + context] : 0)];
  }

  private switchBlock(input: Uint8Array, category: Category): int {
    const blocks = this.blocks[category];
    if (blocks.types === 1) return this.fail(Problem.BlockSwitch);
    const bits = bitsAt(input, this.at);
    const entry = lookUp(shared.bytes, blocks.typeTree, 8, bits);
    const end = this.at + (entry & 15) + blocks.readLength(shared.bytes, bits >> u64(entry & 15));
    if (end > 8 * input.length) {
      blocks.left = 0;
      return Stop.NeedsInput;
    }
    const symbol = entry >>> 16;
    const next = symbol === 0 ? blocks.previous : symbol === 1 ? blocks.current + 1 : symbol - 2;
    blocks.previous = blocks.current;
    blocks.current = (next >= blocks.types ? next - blocks.types : next) & 255;
    this.at = end;
    this.choose(category);
    return GOES_ON;
  }

  private readLengths(input: Uint8Array): int {
    const blocks = this.blocks[Category.Command];
    const stop = blocks.left === 0 ? this.switchBlock(input, Category.Command) : GOES_ON;
    if (stop !== GOES_ON) return stop;
    const bits = bitsAt(input, this.at);
    const entry = lookUpWide(shared.bytes, this.trees[256 + blocks.current], this.commandRoot, bits);
    const total = int(entry & 63n),
      middle = int((entry >> 8n) & 63n);
    if (this.at + total > 8 * input.length) return Stop.NeedsInput;
    const code = int((entry >> 56n) & 31n);
    this.inserts = LEAST[code] + int((below(bits, u64(middle)) >> u64((middle - EXTRA[code]) & 63)) & 0xffffffn);
    this.copies = int((entry >> 32n) & 0xffffn) + int(below(bitsAt(input, this.at + middle), u64(total - middle)) & 0xffffffn);
    this.context = int((entry >> 17n) & 7n);
    this.at += total;
    this.remaining -= this.inserts;
    blocks.left--;
    this.phase = Phase.Literals;
    return GOES_ON;
  }

  private readMany(input: Uint8Array, out: Uint8Array): void {
    "use noinline";
    const run = new Run(this.at, this.made), work = shared.bytes.subarray(0), clever = this.mostInserts === WORTH_LANES;
    const pays = this.isPlain ? readMany(false, clever, work, this.literalRoot, input, out, run) : readMany(true, clever, work, this.literalRoot, input, out, run);
    this.mostInserts = pays ? WORTH_LANES : 1 << 25;
    this.at = run.at;
    this.made = run.made;
  }

  private readLiterals(input: Uint8Array, out: Uint8Array, limit: int): int {
    const blocks = this.blocks[Category.Literal];
    const forest = shared.bytes.subarray(0);
    while (this.inserts > 0) {
      if (this.made >= limit) return Stop.NeedsRoom;
      const stop = blocks.left === 0 ? this.switchBlock(input, Category.Literal) : GOES_ON;
      if (stop !== GOES_ON) return stop;
      const start = this.made;
      const end = Math.min(start < 2 ? 2 : start + this.inserts, start + Math.min(this.inserts, blocks.left), limit, out.length);
      const parts = 512 * (this.modes[blocks.current] & 3);
      if (end - start >= 16 && this.isNear && this.suitsTrees) this.readMany(input, out.subarray(0, end));
      let { at, made } = this;
      let last = made > 0 ? out[made - 1] : 0,
        before = made > 1 ? out[made - 2] : 0;
      while (made < end && at <= 8 * input.length) {
        let bits = bitsAt(input, at);
        for (let i = 0; i < 3 && made < end; i++) {
          const tree = this.literalTree(this.isPlain ? 0 : (this.contexts[parts + last] | this.contexts[parts + 256 + before]) & 63);
          const entry = lookUp(forest, tree, this.literalRoot, bits);
          at += entry & 15;
          if (at > 8 * input.length) break;
          this.at = at;
          bits >>= u64(entry & 15);
          before = last;
          out[made++] = last = (entry >> 8) & 255;
        }
      }
      this.made = made;
      this.inserts -= made - start;
      blocks.left -= made - start;
      if (made < end) return Stop.NeedsInput;
    }
    this.phase = this.remaining <= 0 ? Phase.Lengths : Phase.Distance;
    return this.remaining <= 0 ? Stop.Ended : this.made >= limit ? Stop.NeedsRoom : GOES_ON;
  }

  private readDistance(input: Uint8Array): int {
    const blocks = this.blocks[Category.Distance];
    if (this.context === LAST_DISTANCE) return this.aim(load32(shared.bytes, RECENT + 4 * this.latest), 0);
    const stop = blocks.left === 0 ? this.switchBlock(input, Category.Distance) : GOES_ON;
    if (stop !== GOES_ON) return stop;
    const bits = bitsAt(input, this.at);
    const entry = lookUpWide(shared.bytes, this.distanceTree(this.context), 8, bits);
    if (this.at + int(entry & 63n) > 8 * input.length) return Stop.NeedsInput;
    this.at += int(entry & 63n);
    blocks.left--;
    const extra = (below(bits, entry) >> ((entry >> 8n) & 63n)) << u64(this.postfix);
    const which = int((entry >> 16n) & 7n);
    const base = which === NEW ? 0 : load32(shared.bytes, RECENT + 4 * ((this.latest + which + 1 - NEW) & 255));
    return this.aim((base + int(entry >> 32n) + int(extra & 0xffffffffn)) >>> 0, (entry & u64(SAME)) === 0n ? 1 : 0);
  }

  private aim(distance: u32, moves: Int<0, 1>): int {
    const farthest = Math.min(this.made, this.farthest);
    const beyond = distance - farthest;
    if (distance === 0 || distance > MOST_DISTANCE) return this.fail(Problem.Distance);
    if (beyond > this.dictionary.length) {
      this.distance = beyond - this.dictionary.length - 1;
      this.phase = Phase.Word;
      return GOES_ON;
    }
    if (beyond > 0 && this.copies > beyond) return this.fail(Problem.CompoundDictionary);
    this.latest = (this.latest + moves) & 255;
    store32(shared.bytes, RECENT + 4 * this.latest, distance);
    this.phase = beyond > 0 ? Phase.CopyFromDictionary : Phase.Copy;
    this.distance = beyond > 0 ? this.dictionary.length - beyond : distance;
    this.remaining -= this.copies;
    return GOES_ON;
  }

  /** `remaining` is without what the command under way has yet to write. */
  get toCome(): int {
    if (this.phase === Phase.Copy || this.phase === Phase.CopyFromDictionary) return this.remaining + this.copies;
    return this.phase === Phase.Literals ? this.remaining + this.inserts : this.remaining;
  }

  private putWord(out: Uint8Array): int {
    const written = putWord(out.subarray(this.made), this.copies, this.distance);
    if (written < 0) return this.fail(this.copies < 4 || this.copies > 24 ? Problem.Dictionary : Problem.Transform);
    this.made += written;
    this.remaining -= written;
    this.phase = Phase.Lengths;
    return this.remaining <= 0 ? Stop.Ended : GOES_ON;
  }

  private copy(out: Uint8Array, limit: int): int {
    const { made, distance } = this;
    const count = Math.max(Math.min(this.copies, limit - made), 0);
    if (this.phase === Phase.CopyFromDictionary) {
      out.set(this.dictionary.subarray(distance, distance + count), made);
      this.distance += count;
    } else {
      check(distance > 0 && distance <= made && made + count + OVERRUN <= out.length);
      const wide = simd256();
      if (wide === null) copyMatch(simd128(), out, made - distance, made, made + count);
      else copyMatch(wide, out, made - distance, made, made + count);
    }
    this.made += count;
    if ((this.copies -= count) > 0) return Stop.NeedsRoom;
    this.phase = Phase.Lengths;
    return this.remaining <= 0 ? Stop.Ended : GOES_ON;
  }

  private stage(work: Uint8Array, input: Uint8Array): void {
    const part = input.subarray(this.at >> 3, (this.at >> 3) + MOST_STAGED);
    work.set(part, STAGE);
    work.fill(0, STAGE + part.length, STAGE + part.length + 48);
    this.stagedFrom = this.at >> 3;
    this.staged = part.length;
    this.hopes = this.hasAllInput && part.length < MOST_STAGED;
  }

  /** While nothing is out of the ordinary. If the input was not enough for what it has done, that does not count. `out` starts at `origin`, and all of it is within the window. */
  private quickly<W extends Width, K extends Exact<int>, O extends Exact<boolean>>(
    d: Cpu<W>,
    kind: K,
    isOne: O,
    work: Uint8Array,
    out: Uint8Array,
    origin: int,
    words: Uint8Array,
  ): Haste {
    "use noinline";
    const literals = this.blocks[0],
      commands = this.blocks[1],
      distances = this.blocks[2];
    const { commandRoot, literalRoot, farthest } = this;
    // Positions are less by that, so that a context is in front of each byte.
    const ahead = kind === Kind.InContext ? 2 : 0;
    const first = ((this.at >> 3) - this.stagedFrom) & 0xffff;
    const lastRead: int = (this.hopes || first + 32 >= this.staged ? this.staged + 9 : this.staged - 24) & 0x7fff;
    const start = this.made - origin - ahead;
    if (work.length < WORK || out.length < SLACK + ahead + 5 || words.length < 32) return Haste.Pauses;
    const end = out.length - ahead - SLACK;
    const soon = end - 5;
    if (!isInside(start, soon)) return Haste.Pauses;
    willWrite(out);
    const turns = 12 + 4 * (Math.min(commands.left, distances.left, MOST_TURNS, soon - start) & 511);
    store32(work, DISTANCES + 16, 0);
    for (let i = 0; i < 4; i++) store32(work, DISTANCES + 4 * i, load32(work, RECENT + 4 * ((this.latest - 3 + i) & 255)));
    let latest: int = 12;
    store32(work, LAST_TURN, turns);
    store16(work, COMMAND_MASK, ((1 << commandRoot) - 1) & 2047);
    store16(work, LITERAL_MASK, ((1 << literalRoot) - 1) & 2047);
    store32(work, STEP, 1 << this.postfix);
    store32(work, WITHOUT_DISTANCE, 0);
    store32(work, GROWS_UNTIL, Math.max(farthest - origin - ahead, 0) >>> 0);
    store32(work, BEFORE_WORDS, (Math.min(origin + ahead, farthest) + this.dictionary.length + 1) >>> 0);
    store32(work, LITERALS_LEFT, Math.min(Math.max(literals.left, 0), 1 << 24));
    let at: int = start;
    let read: int = first + 7;
    let count = u64(56 - (this.at & 7));
    let bits = load64(work, STAGE + first) >> u64(this.at & 7);
    let tree = load16(work, LITERAL_TREES);
    let later: u8 = 0;
    let next: u32 = 0;
    let apart: u8 = 0;
    let haste = Haste.GoesOn;
    // All 64 bits are good after that, so that what is looked up next does not have to wait for it.
    const refill = (): void => {
      "use inline";
      bits |= wrapU64(load64(work, STAGE + read) << (count & 63n));
      read += int(((count & 63n) ^ 63n) >> 3n);
      count |= 56n;
    };
    const drop = (some: u64): void => {
      "use inline";
      bits >>= some & 63n;
      count = wrapU64(count - some);
    };
    const beyond = (root: Root, more: u8): Int<0, 127> => {
      "use inline";
      return int(below(bits >> u64(root & 15), u64(more)) & 127n);
    };
    const change = (which: Int<0, 16384>, by: int): void => {
      "use inline";
      store32(work, which, (load32(work, which) + by) >>> 0);
    };
    const select = (after: int): void => {
      "use inline";
      if (kind !== Kind.InContext) return;
      later = out[after + ahead - 1];
      tree = load16(partOf(work, LITERAL_TREES + 2 * work[PARTS + 2 * out[after + ahead - 2]], 512), 2 * work[PARTS + 2 * later + 1]);
    };
    const peek = (selects: boolean): void => {
      "use inline";
      const index = int(bits & 0xffffffffn) & load16(work, LITERAL_MASK);
      if (kind !== Kind.InContext) return void (next = load32(work, LITERAL_ROOT + 4 * index));
      const entries = partOf(work, 4 * index, NEAR + 8);
      next = load32(entries, int(u64(tree) << 3n));
      if (selects) apart = entries[int(opaque(u64(tree)) & 0xffffn) * 8 + 3];
    };
    const one = (to: int, isPeeked: boolean, isFollowed: boolean, refills: boolean): void => {
      "use inline";
      const selects = kind === Kind.InContext && isFollowed;
      if (!isPeeked) peek(selects);
      else apart = next >>> 24;
      if (refills) refill();
      if ((next & LINK) !== 0) {
        seldom();
        const ofLink = kind === Kind.InContext ? tree : load16(work, LITERAL_TREES);
        next = load32(work, 8 * ofLink + 4 * (((next >>> 16) + beyond(literalRoot, (next >> 8) & 255)) & 8191));
        apart = next >>> 24;
      }
      if (selects) tree = load16(partOf(work, LITERAL_TREES + 2 * later, 512), 2 * apart);
      drop(u64(next));
      out[to + ahead] = (next >> 8) & 255;
      if (selects) later = (next >>> 16) & 255;
    };
    const few = (here: int, some: Int<1, 5>): boolean => {
      "use inline";
      const left = (load32(work, LITERALS_LEFT) - some) | 0;
      store32(work, LITERALS_LEFT, left >>> 0);
      if (left < 0) return false;
      if (kind === Kind.InContext && some > 1) later = work[PARTS + 2 * later];
      for (const i of [0, 1, 2, 3, 4] as const) if (i < some) one(here + i, i === 0, i + 1 < some, i === 2);
      return true;
    };
    let chosen: u16 = 0;
    let way = 0;
    const take = (entry: u16): void => {
      "use inline";
      chosen = entry;
      way = work[COMMANDS + 8 * entry + 6] & 15;
    };
    const peekCommand = (): void => take(int(bits & 0xffffffffn) & load16(work, COMMAND_MASK));
    peekCommand();
    select(start);
    turns: while (isInside(read, lastRead)) {
      const here = at, command = COMMANDS + 8 * chosen;
      refill();
      if (!isInside(latest, load16(work, LAST_TURN)) || !isInside(here, soon)) break;
      let distance: u32 = 0;
      aimed: {
        repeats: {
          let entry = 0n;
          const forDistance = partOf(work, isOne ? DISTANCE_ROOT : 8 * load16(work, command + 2), 16384);
          const peekDistance = (refills: boolean): void => {
            "use inline";
            entry = load64(forDistance, 8 * int(bits & 255n));
            if (refills) refill();
          };
          {
            const total = u64(work[command]),
              middle = u64(work[command + 1]);
            const before = bits;
            drop(total);
            const all = before ^ wrapU64(bits << (total & 63n));
            const copies = (load16(work, command + 4) + int((all >> (middle & 63n)) & 0xffffffffn)) >>> 0;
            // What comes next is there sooner if the jump has been guessed wrong. The store keeps it from being loaded later.
            peekDistance(false);
            peek(false);
            store32(work, COPIES, copies);
            let inserts = 0;
            stalls: {
              switch (way) {
                case 0:
                  break;
                case 1:
                  if (!few(here, (inserts = 1))) break stalls;
                  at = here + 1;
                  peekDistance(true);
                  break;
                case 2:
                  if (!few(here, (inserts = 2))) break stalls;
                  at = here + 2;
                  peekDistance(true);
                  break;
                case 3:
                  if (!few(here, (inserts = 3))) break stalls;
                  at = here + 3;
                  peekDistance(false);
                  break;
                case 4:
                  if (!few(here, (inserts = 4))) break stalls;
                  at = here + 4;
                  peekDistance(true);
                  break;
                case 5:
                  if (!few(here, (inserts = 5))) break stalls;
                  at = here + 5;
                  peekDistance(true);
                  break;
                case 6:
                  change(WITHOUT_DISTANCE, 1);
                  break repeats;
                case 7:
                  if (!few(here, (inserts = 1))) break stalls;
                  at = here + 1;
                  change(WITHOUT_DISTANCE, 1);
                  break repeats;
                case 8:
                  if (!few(here, (inserts = 2))) break stalls;
                  at = here + 2;
                  change(WITHOUT_DISTANCE, 1);
                  break repeats;
                case 9:
                  if (!few(here, (inserts = 3))) break stalls;
                  at = here + 3;
                  change(WITHOUT_DISTANCE, 1);
                  break repeats;
                case 10:
                  if (!few(here, (inserts = 4))) break stalls;
                  at = here + 4;
                  change(WITHOUT_DISTANCE, 1);
                  break repeats;
                case 11:
                  if (!few(here, (inserts = 5))) break stalls;
                  at = here + 5;
                  change(WITHOUT_DISTANCE, 1);
                  break repeats;
                case Way.Many: {
                  const code = work[command + 7] & 31,
                    upTo = u64(work[command + 1]);
                  inserts =
                    LEAST[code] + int((below(all, upTo) >> (wrapU64(upTo - u64(EXTRA[code])) & 63n)) & 0xffffffn);
                  const stop = here + inserts;
                  change(LITERALS_LEFT, -inserts);
                  if ((load32(work, LITERALS_LEFT) | 0) < 0 || inserts >= this.mostInserts || !isInside(stop, end)) break stalls;
                  if (kind === Kind.InContext) later = work[PARTS + 2 * later];
                  while (at < stop && isInside(read, lastRead) && isInside(at, end)) {
                    if (kind === Kind.Pairs && stop - at >= 9) {
                      refill();
                      for (const i of [0, 1, 2, 3] as const) {
                        const two = load32(work, PAIRS + 4 * int(bits & 2047n));
                        store16(out, at + ahead, two >>> 16);
                        drop(u64(two));
                        at += (two >> 8) & 3;
                      }
                    }
                    one(at++, false, true, true);
                    if (at === stop) break;
                    one(at++, false, true, false);
                    if (at === stop) break;
                    one(at++, false, true, false);
                  }
                  inserts = stop - at;
                  if (inserts !== 0 || !isInside(read, lastRead + 32) || !isInside(at, end)) break stalls;
                  peekDistance(true);
                  if ((work[command + 7] & REPEATS) === 0) break;
                  change(WITHOUT_DISTANCE, 1);
                  break repeats;
                }
                case Way.Link:
                  take((load16(work, command + 2) + beyond(commandRoot, work[command + 1])) & 2047);
                  if (way !== Way.Link) continue turns;
                  haste = Haste.Pauses;
                  break turns;
                case 14:
                  haste = Haste.Ends;
                  break turns;
                case Way.Slowly:
                  // Loaded again, or else it takes a register
                  count = wrapU64(count + u64(work[COMMANDS + 8 * int(opaque(u64(chosen)) & 2047n)]));
                  haste = Haste.Pauses;
                  break turns;
                default:
                  check(false);
              }
              const aim = (width: u64): void => {
                "use inline";
                const extra = int(((bits & ((1n << width) - 1n)) >> (rotl64(entry, 56) & 63n)) & 0xffffffffn);
                const base = load32(partOf(work, DISTANCES - 12 + latest, 1024), 4 * int(rotl64(entry, 48) & 255n));
                drop(entry);
                peekCommand();
                distance = (base + int(entry >> 32n) + Math.imul(extra, load32(work, STEP))) >>> 0;
              };
              const width = entry & 255n;
              if (width <= u64(MOST_IN_DISTANCE)) {
                aim(width);
                break aimed;
              }
              seldom();
              refill();
              const tree = isOne ? partOf(work, 8 * load16(work, DISTANCE_TREES), 16384) : forDistance;
              if (width === u64(LINK))
                entry = load64(tree, 8 * ((int((entry >> 16n) & 0xffffn) + beyond(8, int((entry >> 8n) & 255n))) & 2047));
              if ((entry & u64(SAME)) !== 0n) {
                drop(entry & 63n);
                break repeats;
              }
              aim(entry & 63n);
              break aimed;
            }
            seldom();
            this.interrupt(Phase.Literals, inserts, load32(work, COPIES), (work[command + 7] & REPEATS) !== 0);
            break turns;
          }
        }
        peekCommand();
        // It is taken back, to be appended again.
        distance = load32(work, DISTANCES + latest);
        latest -= 4;
        change(LAST_TURN, -4);
      }
      const stop = at,
        copies = load32(work, COPIES);
      const from = stop - distance;
      check(isInside(stop, end));
      if (!isInside(from, stop)) {
        seldom();
        const address = (distance - Math.min(stop, load32(work, GROWS_UNTIL)) - load32(work, BEFORE_WORDS)) | 0,
          room = partOf(out, stop + ahead, SLACK);
        let written: Int<-1, 600> = putPlainWord(d, work, words, room, copies, address >>> 0);
        if (written < 0) written = putWord(room, copies, address);
        if (written >= 0) {
          at = stop + written;
          // The last distance can lead here at the start of a stream.
          if (load32(work, DISTANCES + latest + 4) !== 0) latest += 4;
          else change(LAST_TURN, -4);
          select(stop + written);
          continue;
        }
        const further = distance - Math.min(origin + stop + ahead, farthest);
        if (further > this.dictionary.length || further < copies || !isInside(stop + copies, end)) {
          this.distance = distance;
          this.interrupt(Phase.Aim, 0, copies, false);
          break;
        }
        out.set(this.dictionary.subarray(-further, this.dictionary.length - further + copies), stop + ahead);
        select(stop + copies);
        store64(work, DISTANCES + latest + 4, u64(distance));
        latest += 4;
        at = stop + copies;
        continue;
      }
      prefetch(d, out, stop + 384);
      if (copies <= 2 * d.bytes && copies <= distance) {
        select(from + copies);
        const more = load(d, out, from + ahead + d.bytes);
        store(out, stop + ahead, load(d, out, from + ahead));
        store(out, stop + ahead + d.bytes, more);
      } else if (isInside(stop + copies, end)) {
        copyMatch(d, out, from + ahead, stop + ahead, stop + copies + ahead);
        select(stop + copies);
      } else {
        seldom();
        this.distance = distance;
        this.interrupt(Phase.Aim, 0, copies, false);
        break;
      }
      store64(work, DISTANCES + latest + 4, u64(distance));
      latest += 4;
      at = stop + copies;
    }
    if (8 * read - int(count & 63n) > 8 * this.staged) {
      const hasHoped = this.hopes;
      this.hopes = false;
      this.interrupt(Phase.Lengths, 0, 0, false);
      return hasHoped ? Haste.GoesOn : Haste.Ends;
    }
    const done = (latest - 12 + turns - load16(work, LAST_TURN)) >> 2;
    for (let i = 0; i < 4; i++) store32(work, RECENT + 4 * i, load32(work, DISTANCES + latest - 12 + 4 * i));
    this.latest = 3;
    this.at = 8 * (this.stagedFrom + read) - int(count & 63n);
    this.made = Math.max(origin + at + ahead, 0);
    this.remaining -= at - start + this.inserts;
    literals.left = (load32(work, LITERALS_LEFT) | 0) + this.inserts;
    commands.left -= done + (this.phase === Phase.Lengths ? 0 : 1);
    distances.left -= done - load32(work, WITHOUT_DISTANCE) + (this.phase === Phase.Aim ? 1 : 0);
    return at === start ? Haste.Pauses : haste;
  }

  private interrupt(phase: Phase, inserts: int, copies: int, repeats: boolean): void {
    "use inline";
    this.phase = phase;
    this.inserts = inserts;
    this.copies = copies;
    this.context = repeats ? LAST_DISTANCE : Math.min(Math.max(copies - 2, 0), 3);
  }

  private hurry(work: Uint8Array, out: Uint8Array, origin: int, words: Uint8Array): Haste {
    const wide = simd256();
    if (wide === null)
      return this.isPlain
        ? this.quickly(simd128(), Kind.Plain, false, work, out, origin, words)
        : this.quickly(simd128(), Kind.InContext, false, work, out, origin, words);
    if (!this.hasOneDistanceTree)
      return this.isPlain
        ? this.quickly(wide, Kind.Plain, false, work, out, origin, words)
        : this.quickly(wide, Kind.InContext, false, work, out, origin, words);
    if (!this.isPlain) return this.quickly(wide, Kind.InContext, true, work, out, origin, words);
    return this.hasPairs
      ? this.quickly(wide, Kind.Pairs, true, work, out, origin, words)
      : this.quickly(wide, Kind.Plain, true, work, out, origin, words);
  }

  /** Until the output ends at `limit`, or a little later */
  run(input: Uint8Array, out: Uint8Array, limit: int): Stop {
    const work = shared.bytes.subarray(0);
    let haste = this.isNear ? Haste.Pauses : Haste.Ends;
    check(work.length >= WORK);
    if (this.isNear && !shared.hasWords) prepareWords(work);
    this.staged = -1;
    for (let stop = GOES_ON; ;) {
      if (this.phase === Phase.Lengths) {
        if (this.made >= limit) return Stop.NeedsRoom;
        if (haste !== Haste.Ends && this.suitsTrees) {
          if (this.staged < 0 || (this.staged === MOST_STAGED && (this.at >> 3) + 64 > this.stagedFrom + MOST_STAGED))
            this.stage(work, input);
          const end = Math.min(limit, this.made + this.remaining, Math.max(this.made + Math.trunc(this.farthest / 8), this.farthest));
          const origin = Math.max(end - this.farthest, 0);
          const room = out.subarray(origin, end + SLACK);
          haste = withLatin1(WORDS, words => this.hurry(work, room, origin, words)) ?? Haste.Ends;
          if (this.phase === Phase.Lengths && this.remaining <= 0) return Stop.Ended;
          if (haste === Haste.GoesOn) continue;
        }
        if (this.phase === Phase.Lengths) stop = this.readLengths(input);
      } else if (this.phase === Phase.Literals) stop = this.readLiterals(input, out, limit);
      else if (this.phase === Phase.Distance) stop = this.readDistance(input);
      else if (this.phase === Phase.Aim) stop = this.aim(this.distance >>> 0, 1);
      else stop = this.phase === Phase.Word ? this.putWord(out) : this.copy(out, limit);
      if (stop !== GOES_ON) return stop as Stop;
    }
  }
}
