"use dough";
// From brotli/decoder
import { clz64, hasRoomFor, int, simd256, staleBytes, store32, u64, widest, wrapU64 } from "dough";
import { History } from "../lz/history.ts";
import { bitsAt } from "../zstd/fse.ts";
import { averageLength, Entries, lookUp, pair, readCode, shareBeyond, Way } from "./codes.ts";
import { Blocks } from "./blocks.ts";
import { Category, Commands, LAST_DISTANCE, NEW, REPEATS, SAME, SLACK, Stop } from "./commands.ts";
import { COMMAND_SYMBOLS, copyCodeOf, EXTRA, insertCodeOf, LEAST, Lengths, MOST_DISTANCE, newContexts, Problem } from "./format.ts";
import { SHORT_AGES, SHORT_CODES, SHORT_DELTAS, WINDOW_GAP } from "./format.ts";
import { COMMANDS, DISTANCE_ROOT, FOREST, LITERAL_ROOT, PAIRS, shared } from "./work.ts";

const enum Part {
  StreamHeader,
  Header,
  Metadata,
  Uncompressed,
  TypeCount,
  TypeCode,
  LengthCode,
  FirstLength,
  DistanceParameters,
  Modes,
  TreeCount,
  MapCode,
  Map,
  MapTransform,
  Trees,
  Commands,
  MetaBlockDone,
  Done,
  Failed,
}

const GOES_ON = -1;
/** In place of the mode of a type that has one tree for all contexts */
const PLAIN = 4;
const MOST_KEPT = 1 << 22;
const AHEAD = 1 << 18;
/** What is no longer is copied, and what is made before the rest is guessed */
const SHORT = 8192;
const SAMPLE = 32768;
const MOST_AHEAD = 32 << 20;
const NOTHING = new Uint8Array(0);
/** In place of a number of bytes */
const UNTIL_FULL = -1;

/**
 * Entries without the length of the codeword. From the lowest byte, one for a command has how many bits it takes, where the extra bits of the insert length
 * end, how many they are, twice the context of the distance, and the least lengths. One for a distance has how many bits it takes, where the extra bits start,
 * all bits if it is the last distance again or else with `OLDER` to which it adds, how far the last one moves, and a number.
 */
class Templates {
  readonly contexts = newContexts();
  readonly symbols = new Uint8Array(1088);
  readonly literals = new Uint8Array(4 * 1088);
  readonly commands = new Uint8Array(8192);
  readonly distances = new Uint8Array(8192);
  private parameters: int = -1;

  constructor() {
    for (let i = 0; i < 272; i++) store32(this.symbols, 4 * i, i << 16);
    for (let i = 0; i < 1024; i++) {
      const mode = i >> 8,
        byte = i & 255;
      const last = this.contexts[512 * mode + byte];
      const apart = mode === 2 && byte >= 128 ? 64 + 4 * last : last;
      store32(this.literals, 1088 * mode + 4 * byte, ((byte << 8) | (this.contexts[512 * mode + 256 + byte] << 16) | (apart << 24)) >>> 0);
    }
    for (let i = 0; i < COMMAND_SYMBOLS; i++) {
      const insert = insertCodeOf(i),
        copy = Lengths.Copy + copyCodeOf(i);
      const context = 2 * (i < 128 ? LAST_DISTANCE : Math.min(LEAST[copy] - 2, 3));
      store32(this.commands, 8 * i, (EXTRA[insert] + EXTRA[copy]) | (EXTRA[insert] << 8) | (context << 16) | ((context + 1) << 24));
      const way = insert > 5 ? Way.Many : i < 128 ? Way.Repeats + insert : insert;
      store32(this.commands, 8 * i + 4, LEAST[copy] | (way << 16) | ((i < 128 ? insert | REPEATS : insert) << 24));
    }
    for (let i = 0; i < SHORT_CODES; i++) {
      store32(this.distances, 8 * i, (i === 0 ? SAME : 0) | ((NEW - 1 - SHORT_AGES[i]) << 16));
      store32(this.distances, 8 * i + 4, SHORT_DELTAS[i] >>> 0);
    }
  }

  forDistances(postfix: Int<0, 3>, direct: Int<0, 120>, size: int): View<Uint8Array> {
    const parameters = postfix | (direct << 2) | (size << 9);
    for (let symbol = SHORT_CODES; symbol < size && symbol < 1024 && parameters !== this.parameters; symbol++) {
      const code = symbol - SHORT_CODES - direct;
      const group = code >> postfix;
      const extra = code < 0 ? 0 : 1 + (group >> 1);
      const start = code < 0 ? 0 : (((2 + (group & 1)) << extra) - 4 - group) << postfix;
      store32(this.distances, 8 * symbol, extra | (NEW << 16));
      store32(this.distances, 8 * symbol + 4, (symbol - SHORT_CODES + 1 + start) >>> 0);
    }
    this.parameters = parameters;
    return this.distances;
  }
}

let templates: Templates | null = null;
const spareCommands: Commands[] = [];
const spareHistories: History[] = [];
const order: Inline<Uint8Array, 256> = new Uint8Array(256);

function undoMoveToFront(values: Uint8Array): void {
  for (let i = 0; i < 256; i++) order[i] = i;
  for (let i = 0; i < values.length; i++) {
    const index = values[i];
    const value = (values[i] = order[index]);
    for (let k = index; k > 0; k--) order[k] = order[k - 1];
    order[0] = value;
  }
}

export class Decoder {
  /** How much of the input has been used, and where the output ends */
  read: usize = 0;
  written: usize = 0;
  problem: Problem = Problem.None;
  allowsLargeWindow = false;
  hasWholeWindow = false;
  /** How much it holds until there is room for output, and how much of that is left */
  private size: int = 0;
  private free: int = 0;
  private part: Part = Part.StreamHeader;
  private category: Category = Category.Literal;
  private isLarge = false;
  private isLast = false;
  private window: int = 0;
  private direct: Int<0, 120> = 0;
  private next: int = 0;
  private readonly treeCounts: Inline<Uint16Array, 4> = new Uint16Array(4);
  private longestRun: int = 0;
  private mapTree: u32 = 0;
  private lent: Commands | null = null;
  private history: History | null = null;
  /** Input that was not enough for a step. The next bit is in its first byte. */
  private held: Uint8Array = new Uint8Array(0);
  private have: usize = 0;
  private firstBit: Int<0, 7> = 0;
  private hasAllInput = false;

  constructor(private readonly dictionary: Lasting<Uint8Array>) {}

  get hasBegun(): boolean {
    return this.part !== Part.StreamHeader || this.have > 0;
  }

  get waiting(): int {
    return this.history?.waiting ?? 0;
  }

  /** For another stream. It gives back its memory. */
  reset(): void {
    const { lent, history } = this;
    this.lent = this.history = null;
    this.part = Part.StreamHeader;
    this.problem = Problem.None;
    this.have = this.firstBit = 0;
    this.size = this.free = 0;
    this.hasAllInput = false;
    lent?.forest.leave();
    if (lent !== null && spareCommands.length < 2) spareCommands.push(lent);
    if (history !== null && spareHistories.length < 2 && history.bytes.length <= MOST_KEPT) spareHistories.push(history);
  }

  private fail(problem: Problem): Stop {
    this.problem = problem;
    this.part = Part.Failed;
    return Stop.Failed;
  }

  /** The step is done if the input goes as far as `end`, unless that is a problem. */
  private reach(c: Commands, input: Uint8Array, end: int, next: Part): int {
    if (end < 0) return this.fail(-end as Problem);
    if (end > 8 * input.length) return Stop.NeedsInput;
    c.at = end;
    this.part = next;
    return GOES_ON;
  }

  private streamHeader(c: Commands, input: Uint8Array): int {
    const bits = int(bitsAt(input, c.at) & 0xffffn);
    const n = (bits >> 1) & 7,
      m = (bits >> 4) & 7;
    this.isLarge = (bits & 0x7f) === 0x11;
    const log = (bits & 1) === 0 ? 16 : n !== 0 ? 17 + n : m === 0 ? 17 : m === 1 ? (bits >> 8) & 63 : 8 + m;
    if (input.length === 0 || (this.isLarge && this.allowsLargeWindow && (bits & 128) === 0 && input.length < 2)) return Stop.NeedsInput;
    if (this.isLarge && (!this.allowsLargeWindow || (bits & 128) !== 0 || log < 10 || log > 30)) return this.fail(Problem.WindowBits);
    this.window = 1 << log;
    c.farthest = this.window - WINDOW_GAP;
    return this.reach(c, input, c.at + ((bits & 1) === 0 ? 1 : n !== 0 ? 4 : this.isLarge ? 14 : 7), Part.Header);
  }

  /** Whether what is left of the byte is zero */
  private align(c: Commands, input: Uint8Array): boolean {
    const count = (0 - c.at) & 7;
    const bits = int(bitsAt(input, c.at) & 127n) & ((1 << count) - 1);
    c.at += count;
    return bits === 0;
  }

  private header(c: Commands, input: Uint8Array): int {
    const all = bitsAt(input, c.at);
    const isLast = (all & 1n) === 1n;
    const bits = all >> (isLast ? 2n : 1n);
    const at = c.at + (isLast ? 2 : 1);
    const there = 8 * input.length;
    const nibbles = int(bits & 3n) + 4;
    const isMetadata = nibbles === 7;
    const width = isMetadata ? 8 * int((bits >> 3n) & 3n) : 4 * nibbles;
    const length = int((bits >> (isMetadata ? 5n : 2n)) & 0xffffffn) & ((1 << width) - 1);
    const end = at + (isMetadata ? 5 : 2) + width;
    this.isLast = isLast;
    c.remaining = 0;
    if ((all & 3n) === 3n) return this.reach(c, input, at, Part.MetaBlockDone);
    if (isMetadata && (bits & 4n) !== 0n && at + 3 <= there) return this.fail(Problem.Reserved);
    if (end > there) return Stop.NeedsInput;
    if (isMetadata && width > 8 && length >> (width - 8) === 0) return this.fail(Problem.ExuberantMetaNibble);
    if (!isMetadata && width > 16 && length >> (width - 4) === 0) return this.fail(Problem.ExuberantNibble);
    const isStored = !isMetadata && !isLast && ((bits >> u64(2 + width)) & 1n) === 1n;
    const stop = this.reach(
      c,
      input,
      isMetadata || isLast ? end : end + 1,
      isMetadata ? Part.Metadata : isStored ? Part.Uncompressed : Part.TypeCount,
    );
    if (stop !== GOES_ON) return stop;
    c.remaining = width === 0 ? 0 : length + 1;
    c.forest.used = 0;
    this.category = Category.Literal;
    if (!isMetadata) this.resize(c.remaining);
    return (!isMetadata && !isStored) || this.align(c, input) ? GOES_ON : this.fail(Problem.Padding1);
  }

  private resize(more: int): void {
    const needed = Math.min(Math.max(this.size - this.free + more, this.size, 1024), this.window);
    const size = this.hasWholeWindow ? this.window : 1 << (32 - Math.clz32(needed - 1));
    this.free += size - this.size;
    this.size = size;
  }

  private whenFull(c: Commands, history: History): int {
    if (c.remaining < 0) return this.fail(Problem.BlockLength1);
    if (this.size < this.window) return GOES_ON;
    if (history.waiting + this.free > 0) return Stop.NeedsRoom;
    this.free += this.size;
    return GOES_ON;
  }

  private bytes(c: Commands, input: Uint8Array, out: Uint8Array, limit: int): int {
    const isKept = this.part === Part.Uncompressed;
    const part = input.subarray(c.at >> 3, (c.at >> 3) + (isKept ? Math.min(c.remaining, Math.max(limit - c.made, 0)) : c.remaining));
    if (isKept) out.set(part, c.made);
    if (isKept) c.made += part.length;
    c.at += 8 * part.length;
    if ((c.remaining -= part.length) > 0) return isKept && c.made >= limit ? Stop.NeedsRoom : Stop.NeedsInput;
    this.part = Part.MetaBlockDone;
    return GOES_ON;
  }

  /** From 1 to 256, and how many bits it takes */
  private count(bits: u64): [Int<1, 256>, Int<1, 11>] {
    const n = int((bits >> 1n) & 7n);
    return (bits & 1n) === 0n ? [1, 1] : [Math.min((1 << n) + (int((bits >> 4n) & 127n) & ((1 << n) - 1)) + 1, 256), 4 + n];
  }

  private afterBlocks(): Part {
    if (this.category === Category.Distance) return Part.DistanceParameters;
    this.category++;
    return Part.TypeCount;
  }

  /** It says where the tree is, if the part has changed. */
  private symbolCode(c: Commands, t: Templates, input: Uint8Array, size: Int<2, 272>, next: Part): int {
    const stop = this.reach(c, input, readCode(input, c.at, size, (32 - Math.clz32(size - 1)) & 15 || 1), next);
    if (stop === GOES_ON) this.mapTree = c.forest.add(Entries.Narrow, 8, t.symbols, 0);
    return stop;
  }

  private blocks(c: Commands, t: Templates, input: Uint8Array): int {
    const blocks = c.blocks[this.category];
    if (this.part === Part.TypeCount) {
      const [types, used] = this.count(bitsAt(input, c.at));
      if (c.at + used > 8 * input.length) return Stop.NeedsInput;
      c.blocks[this.category] = new Blocks();
      c.blocks[this.category].types = types;
      return this.reach(c, input, c.at + used, types === 1 ? this.afterBlocks() : Part.TypeCode);
    }
    if (this.part === Part.FirstLength) {
      const end = c.at + blocks.readLength(shared.bytes, bitsAt(input, c.at));
      return end > 8 * input.length ? Stop.NeedsInput : this.reach(c, input, end, this.afterBlocks());
    }
    const isForTypes = this.part === Part.TypeCode;
    const stop = this.symbolCode(c, t, input, isForTypes ? blocks.types + 2 : 26, isForTypes ? Part.LengthCode : Part.FirstLength);
    if (isForTypes) blocks.typeTree = this.mapTree;
    else blocks.lengthTree = this.mapTree;
    return stop;
  }

  private modes(c: Commands, input: Uint8Array): int {
    const types = c.blocks[Category.Literal].types;
    for (let i = 0; i < types; i++) c.modes[i] = int(bitsAt(input, c.at + 2 * i) & 3n);
    this.category = Category.Literal;
    return this.reach(c, input, c.at + 2 * types, Part.TreeCount);
  }

  private afterMap(c: Commands): Part {
    if (this.category === Category.Distance) {
      this.category = Category.Literal;
      this.treeCounts[Category.Command] = c.blocks[Category.Command].types;
      this.next = 0;
      return Part.Trees;
    }
    for (let type = c.blocks[Category.Literal].types - 1; type >= 0; type--) {
      const map = c.literalMap.subarray(64 * type, 64 * type + 64);
      if (!c.hasLiteralMap || map.every(tree => tree === map[0])) c.modes[type] = PLAIN;
      else c.modeInTrees = c.modes[type] & 3;
    }
    this.category = Category.Distance;
    return Part.TreeCount;
  }

  private treeCount(c: Commands, input: Uint8Array): int {
    const bits = bitsAt(input, c.at);
    const [trees, used] = this.count(bits);
    const runs = int((bits >> u64(used)) & 31n);
    const end = c.at + used + (trees === 1 ? 0 : (runs & 1) === 1 ? 5 : 1);
    if (end > 8 * input.length) return Stop.NeedsInput;
    const isForLiterals = this.category === Category.Literal;
    const size = c.blocks[this.category].types << (isForLiterals ? 6 : 2);
    this.treeCounts[this.category] = trees;
    this.longestRun = (runs & 1) === 1 ? (runs >> 1) + 1 : 0;
    this.next = 0;
    if (isForLiterals) c.hasLiteralMap = trees > 1;
    else c.hasDistanceMap = trees > 1;
    if (trees > 1 && isForLiterals && c.literalMap.length < size) c.literalMap = new Uint8Array(size);
    if (trees > 1 && !isForLiterals && c.distanceMap.length < size) c.distanceMap = new Uint8Array(size);
    return this.reach(c, input, end, trees === 1 ? this.afterMap(c) : Part.MapCode);
  }

  private map(c: Commands, input: Uint8Array): int {
    const types = c.blocks[this.category].types;
    const map = this.category === Category.Literal ? c.literalMap.subarray(0, 64 * types) : c.distanceMap.subarray(0, 4 * types);
    if (this.part === Part.MapTransform) {
      if (c.at >= 8 * input.length) return Stop.NeedsInput;
      if ((bitsAt(input, c.at) & 1n) === 1n) undoMoveToFront(map);
      return this.reach(c, input, c.at + 1, this.afterMap(c));
    }
    if (this.next === 0) map.fill(0);
    while (this.next < map.length) {
      const bits = bitsAt(input, c.at);
      const entry = lookUp(shared.bytes, this.mapTree, 8, bits);
      const code = entry >>> 16;
      const extra = code > this.longestRun ? 0 : code & 31;
      const end = c.at + (entry & 15) + extra;
      if (end > 8 * input.length) return Stop.NeedsInput;
      map[this.next] = Math.max(code - this.longestRun, 0) & 255;
      this.next += (1 << extra) + (int((bits >> u64(entry & 15)) & 0xffffn) & ((1 << extra) - 1));
      c.at = end;
    }
    this.part = Part.MapTransform;
    return this.next > map.length ? this.fail(Problem.ContextMapRepeat) : GOES_ON;
  }

  /** How many symbols for distances there are */
  private distanceSymbols(postfix: Int<0, 3>): int {
    if (!this.isLarge) return SHORT_CODES + this.direct + (48 << postfix);
    const offset = ((MOST_DISTANCE - this.direct) >> postfix) + 4;
    const bits = 30 - Math.clz32(offset);
    const group = (((bits - 1) << 1) | ((offset >> bits) & 1)) - 1;
    return ((group << postfix) | ((1 << postfix) - 1)) + this.direct + SHORT_CODES + 1;
  }

  private trees(c: Commands, t: Templates, input: Uint8Array): int {
    const category = this.category;
    const count = this.treeCounts[category];
    const size = category === Category.Literal ? 256 : category === Category.Command ? COMMAND_SYMBOLS : this.distanceSymbols(c.postfix);
    const nominal = category === Category.Distance && this.isLarge ? SHORT_CODES + this.direct + (124 << c.postfix) : size;
    // Larger tables save following links, but take longer to fill.
    const each = Math.trunc(c.remaining / count);
    for (; this.next < count; this.next++) {
      const stop = this.reach(c, input, readCode(input, c.at, size, Math.min(Math.max(32 - Math.clz32(nominal - 1), 1), 11)), Part.Trees);
      if (stop !== GOES_ON) return stop;
      const slot = 256 * category + (this.next & 255);
      if (category === Category.Distance) {
        const place = count === 1 && !this.isLarge ? DISTANCE_ROOT : 0;
        c.trees[slot] = c.forest.add(Entries.Distances, 8, t.forDistances(c.postfix, this.direct, size), place);
      } else if (category === Category.Command) {
        if (this.next === 0) c.commandRoot = each >= 6000 && shareBeyond(9) >= 1000 ? 10 : each >= 2000 && shareBeyond(8) >= 1000 ? 9 : 8;
        const needsNoContext = count === 1 && this.treeCounts[Category.Distance] === 1 && simd256() !== null;
        c.trees[slot] = c.forest.add(Entries.Commands, c.commandRoot, t.commands, needsNoContext ? COMMANDS : 0);
        c.commandsEnd = FOREST + c.forest.used;
      } else {
        const mayPair = each >= 16384 && count === 1 && averageLength() < 7 << 15;
        if (this.next === 0)
          c.literalRoot = mayPair ? 11 : each >= 2048 && shareBeyond(9) >= 650 ? 10 : each >= 512 && shareBeyond(8) >= 330 ? 9 : 8;
        const place = count === 1 ? LITERAL_ROOT : 0;
        c.trees[slot] = c.forest.add(Entries.Narrow, c.literalRoot, t.literals.subarray(1088 * c.modeInTrees), place);
        c.hasPairs = mayPair;
        if (mayPair) widest(d => pair(d, shared.bytes, c.trees[slot], c.literalRoot)), c.forest.fills(PAIRS, 8192);
      }
    }
    this.next = 0;
    if (category !== Category.Distance) return (this.category++, GOES_ON);
    c.startMetaBlock(t.literals.subarray(1088 * c.modeInTrees));
    this.part = Part.Commands;
    return GOES_ON;
  }

  private commands(c: Commands, input: Uint8Array, out: Uint8Array, limit: int): int {
    const stop = c.run(input, out, limit);
    if (stop === Stop.Failed) return this.fail(c.problem);
    if (stop !== Stop.Ended) return c.remaining < 0 && stop === Stop.NeedsInput ? this.fail(Problem.BlockLength1) : stop;
    this.part = Part.MetaBlockDone;
    return GOES_ON;
  }

  private endMetaBlock(c: Commands, input: Uint8Array): int {
    if (c.remaining < 0) return this.fail(Problem.BlockLength2);
    this.part = this.isLast ? Part.Done : Part.Header;
    return !this.isLast || this.align(c, input) ? GOES_ON : this.fail(Problem.Padding2);
  }

  private advance(c: Commands, t: Templates, history: History, input: Uint8Array, most: int): int {
    "use inline";
    switch (this.part) {
      case Part.StreamHeader:
        return this.streamHeader(c, input);
      case Part.Header:
        return this.header(c, input);
      case Part.Metadata:
        return this.bytes(c, input, NOTHING, 0);
      case Part.DistanceParameters: {
        const bits = int(bitsAt(input, c.at) & 63n);
        c.postfix = bits & 3;
        this.direct = Math.min((bits >> 2) << c.postfix, 120);
        return this.reach(c, input, c.at + 6, Part.Modes);
      }
      case Part.Modes:
        return this.modes(c, input);
      case Part.TreeCount:
        return this.treeCount(c, input);
      case Part.MapCode:
        return this.symbolCode(c, t, input, Math.min(Math.max(this.treeCounts[this.category] + this.longestRun, 2), 272), Part.Map);
      case Part.Map:
      case Part.MapTransform:
        return this.map(c, input);
      case Part.Trees:
        return this.trees(c, t, input);
      case Part.Uncompressed:
      case Part.Commands: {
        const full = most === UNTIL_FULL && this.free <= 0 ? this.whenFull(c, history) : GOES_ON;
        if (full !== GOES_ON) return full;
        const room = most === UNTIL_FULL ? this.free : most - history.waiting;
        if (room <= 0) return Stop.NeedsRoom;
        const likely = Math.min(room, this.part === Part.Commands ? AHEAD : input.length, Math.max(c.toCome, 0) + 1024);
        history.makeRoom(likely + SLACK, this.window, this.isLast ? history.made + AHEAD : 2 ** 46);
        c.made = history.made;
        const limit = Math.min(c.made + room, history.bytes.length - SLACK);
        const stop =
          this.part === Part.Commands ? this.commands(c, input, history.bytes, limit) : this.bytes(c, input, history.bytes, limit);
        this.free -= c.made - history.made;
        history.made = c.made;
        if (stop === Stop.NeedsRoom && most !== UNTIL_FULL && c.remaining < 0) return this.fail(Problem.BlockLength1);
        return stop === Stop.NeedsRoom && (most === UNTIL_FULL || history.waiting < most) ? GOES_ON : stop;
      }
      case Part.MetaBlockDone: {
        const full = most === UNTIL_FULL && this.free <= 0 && this.size > 0 ? this.whenFull(c, history) : GOES_ON;
        return full === GOES_ON ? this.endMetaBlock(c, input) : full;
      }
      case Part.Done:
        return Stop.Ended;
      case Part.Failed:
        return Stop.Failed;
      default:
        return this.blocks(c, t, input);
    }
  }

  private hold(bytes: Uint8Array): void {
    if (this.have + bytes.length > this.held.length) {
      const larger = new Uint8Array(2 * (this.have + bytes.length));
      larger.set(this.held.subarray(0, this.have));
      this.held = larger;
    }
    this.held.set(bytes, this.have);
    this.have += bytes.length;
  }

  private go(c: Commands, input: Uint8Array, most: int): Stop {
    const t = (templates ??= new Templates());
    const history = (this.history ??= spareHistories.pop() ?? new History());
    if (this.part === Part.StreamHeader) history.startWith(NOTHING);
    let stop = GOES_ON;
    while (stop === GOES_ON) stop = this.advance(c, t, history, input, most);
    return stop as Stop;
  }

  private borrow(): Commands {
    const c = (this.lent = spareCommands.pop() ?? new Commands((templates ??= new Templates()).contexts.slice()));
    c.forest.takeTurn();
    c.startStream();
    c.dictionary = this.dictionary;
    return c;
  }

  /** From `read` on, until about `most` bytes wait to be handed out */
  step(input: Uint8Array, most: int): Stop {
    "use first";
    const c = this.lent ?? this.borrow();
    c.forest.takeTurn();
    c.at = this.firstBit;
    c.hasAllInput = this.hasAllInput;
    for (let more = 64; this.have > 0; more *= 4) {
      const added = input.subarray(this.read, this.read + more);
      const before = this.have;
      this.hold(added);
      const stop = this.go(c, this.held.subarray(0, this.have), most);
      const used = c.at >> 3;
      this.firstBit = c.at = c.at & 7;
      if (used >= before + (stop === Stop.NeedsInput || c.at === 0 ? 0 : 1) || (stop !== Stop.NeedsInput && used >= before)) {
        this.read += used - before;
        this.have = 0;
        if (stop !== Stop.NeedsInput) return this.holdByte(input, stop);
      } else {
        if (stop !== Stop.NeedsInput) this.have = before;
        else this.read += added.length;
        this.held.copyWithin(0, used, this.have);
        this.have -= used;
        if (stop !== Stop.NeedsInput || this.read === input.length) return stop;
      }
    }
    const stop = this.go(c, input.subarray(this.read), most);
    this.read += c.at >> 3;
    this.firstBit = c.at & 7;
    if (stop !== Stop.NeedsInput) return this.holdByte(input, stop);
    this.hold(input.subarray(this.read));
    this.read = input.length;
    return stop;
  }

  /** One of which a part has been used */
  private holdByte(input: Uint8Array, stop: Stop): Stop {
    if (this.firstBit > 0) this.hold(input.subarray(this.read, ++this.read));
    return stop;
  }

  handOut(most: int): View<Uint8Array> {
    return this.history === null ? NOTHING : this.history.handOut(most);
  }

  /** As far as it gets, from `read` and `written` on */
  run(input: Uint8Array, out: Uint8Array): Stop {
    for (;;) {
      const stop = this.step(input, UNTIL_FULL);
      if (stop === Stop.Failed) return stop;
      this.written = this.history?.fill(out, this.written) ?? this.written;
      if (stop === Stop.NeedsInput) return stop;
      if (this.waiting + (stop === Stop.Ended ? 0 : this.free) > 0) return Stop.NeedsRoom;
      if (stop === Stop.Ended) return stop;
    }
  }

  /** With the input of the step before, which has the byte that is held */
  private goOn(input: Uint8Array, most: int): Stop {
    this.read -= this.have;
    this.have = 0;
    return this.step(input, most);
  }

  /** How long all of it is going to be, as far as the input can be believed */
  private guess(input: Uint8Array): int {
    const made = this.waiting,
      announced = made + Math.min(this.lent?.toCome ?? 0, Math.max(32 * input.length, 32 * made, this.window));
    if (this.isLast) return announced;
    const likely = Math.trunc(((input.length - this.read) * Math.min(made / Math.max(this.read, 1), 128) + made) * 1.1875);
    const least = Math.max(announced, Math.min(likely, MOST_AHEAD), made + Math.trunc(made / 4));
    // The heap hands out no less than that.
    const fine = u64(Math.max(61 - clz64(u64(least)), 0));
    return int(wrapU64(((u64(least) >> fine) + 1n) << fine) & 0xffffffffffn) - SLACK - 1;
  }

  /** What the stream at the start of the input stands for, if nothing is wrong with it and it is no more than `most`. `read` says where it ends. */
  all(input: Uint8Array, most: int): Uint8Array | null {
    "use first";
    this.read = 0;
    this.hasAllInput = true;
    let stop = this.step(input, 0);
    if (stop === Stop.NeedsRoom && !(this.isLast && this.guess(input) > SHORT)) stop = this.goOn(input, Math.min(most + 1, SAMPLE));
    const history = this.history;
    if (history === null) return null;
    if (stop !== Stop.NeedsRoom) return stop === Stop.Ended && history.made <= most ? this.handOut(most).slice() : null;
    let usual: Uint8Array | null = null;
    while (stop === Stop.NeedsRoom && history.made <= most) {
      const room = Math.max(Math.min(this.guess(input), most), history.made) + 1;
      if (!hasRoomFor(room)) throw new RangeError("Out of memory");
      const old = history.moveTo(staleBytes(room + SLACK));
      if (usual === null) usual = old;
      stop = this.goOn(input, room);
    }
    const isWhole = stop === Stop.Ended && history.made <= most;
    if (usual === null) return null;
    const all = history.trade(usual);
    return isWhole ? all : null;
  }
}
