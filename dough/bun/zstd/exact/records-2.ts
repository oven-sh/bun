// Made by tools/from-rust/bun.sh.
import { u64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import { Rungs } from "../../highway/ladder/rungs.ts";
import { Buf } from "../../rust/buf.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import {
  BlockWriter,
  Buffered,
  Candidates,
  CodesPlan,
  Content,
  Counts,
  Description,
  DictionaryDictionary,
  Effort,
  EntropyEntropy,
  EntropyHuffmanTable,
  Finder,
  FormatEncoding,
  HeaderFlags,
} from "./records.ts";
import { Tuning, Window, Workers } from "./records-3.ts";

/** The bytes of a window. Positions are those in `prefix`. */
export class History implements Value {
  constructor(
    /** Ends with what is being compressed. */
    public prefix: Bytes,
    /** Of the first byte of `prefix`. */
    public prefixIndex: u32,
    /** In terms of indices, `prefix` follows it. */
    public older: Bytes,
    /** Of what is being compressed. */
    public start: u32,
  ) {}

  copy(): History {
    return new History(this.prefix, this.prefixIndex, this.older, this.start);
  }

  moved(): History {
    return new History(this.prefix, this.prefixIndex, this.older, this.start);
  }

  become(this: Pinned<History>, other: History): void {
    this.prefix = other.prefix;
    this.prefixIndex = other.prefixIndex;
    this.older = other.older;
    this.start = other.start;
  }
}

/** What a tree description says. */
export class HuffmanWeights implements Value {
  constructor(
    /** By symbol. The first `symbol_count` count. */
    readonly weights: Inline<Bytes, 256>,
    /** By weight: how many symbols have it. */
    readonly rankCounts: Inline<Lasting<u32[]>, 16>,
    readonly symbolCount: usize,
    /** The length of the longest code. */
    readonly tableLog: u32,
    /** Of the description, in bytes. */
    readonly len: usize,
  ) {}
}

/** New input, and what came before it. */
export class Input implements Value {
  constructor(
    /** Ends with the new input. What precedes that is earlier input, if `follows_last`. */
    readonly segment: Bytes,
    readonly len: usize,
    readonly followsLast: boolean,
    /** The end of the segment before this one. */
    readonly older: Bytes,
  ) {}
}

export class LadderState implements Value {
  constructor(
    public ladder: Rungs,
    readonly rungs: Inline<Lasting<[u8, u8][]>, 16>,
    public rungCount: usize,
    public parser: Parser,
    public reachLog: u32,
    readonly counts: Inline<Pinned<Counts>>,
    public hasCounts: boolean,
    public hasSearched: boolean,
    /** What the tables have room for. */
    public seenLog: u32,
    readonly hints: Inline<Pinned<Vec<u32>>>,
    /** Added to an index of the window, makes it one of the tables, which does not depend on earlier frames. */
    public bias: u32,
    /** How many bytes the tables have got. */
    public seen: usize,
  ) {}
}

export class Leaf implements Value {
  constructor(
    readonly count: u32,
    readonly symbol: u8,
    readonly bits: u8,
  ) {}

  withCount(value: u32): Leaf {
    "use inline";
    return new Leaf(value, this.symbol, this.bits);
  }

  withBits(value: u8): Leaf {
    "use inline";
    return new Leaf(this.count, this.symbol, value);
  }
}

/** The table that a decoder has, and the one that may replace it. */
export class LiteralTables implements Value {
  constructor(
    public current: Pinned<EntropyHuffmanTable> | null,
    public candidate: Pinned<EntropyHuffmanTable> | null,
    public reuse: Reuse,
  ) {}

  moved(): LiteralTables {
    return new LiteralTables(
      this.current === null ? null : pinned(this.current.copy()),
      this.candidate === null ? null : pinned(this.candidate.copy()),
      this.reuse,
    );
  }
}

/** How literals are going to be encoded. */
export class LiteralsPlan implements Value {
  constructor(
    readonly encoding: FormatEncoding,
    readonly description: Pinned<Description>,
    /** Of the streams, if there are any. */
    readonly estimatedLen: usize,
  ) {}
}

export class LongDistance implements Value {
  constructor(
    readonly hashLog: u32,
    readonly bucketLog: u32,
    readonly minMatch: u32,
    readonly hashRateLog: u32,
  ) {}

  withHashRateLog(value: u32): LongDistance {
    "use inline";
    return new LongDistance(this.hashLog, this.bucketLog, this.minMatch, value);
  }

  withHashLog(value: u32): LongDistance {
    "use inline";
    return new LongDistance(value, this.bucketLog, this.minMatch, this.hashRateLog);
  }

  withMinMatch(value: u32): LongDistance {
    "use inline";
    return new LongDistance(this.hashLog, this.bucketLog, value, this.hashRateLog);
  }

  withBucketLog(value: u32): LongDistance {
    "use inline";
    return new LongDistance(this.hashLog, value, this.minMatch, this.hashRateLog);
  }
}

/** Sees all sections, and so finds matches between them. */
export class LongMatcher implements Value {
  constructor(
    readonly parameters: LongDistance,
    readonly finder: Inline<Pinned<Finder>>,
    /** Starts over at its end. */
    readonly buffer: Inline<Pinned<Buf>>,
    public filled: usize,
    public olderEnd: usize,
    readonly sectionLen: usize,
  ) {}
}

export const enum LongMatchesKind {
  None,
  /** Not yet [`completed`](LongDistance::completed): a dictionary has a say in the tuning. */
  Own,
  /** From a finder that sees more of the input. */
  Given,
}
export type LongMatches =
  | { readonly kind: LongMatchesKind.None }
  | { readonly kind: LongMatchesKind.Own; readonly value: LongDistance }
  | { readonly kind: LongMatchesKind.Given };

/** Where a block could end, by what comes before. */
export class Mark implements Value {
  constructor(
    public sequences: u32,
    readonly literals: u32,
    readonly bytes: u32,
    /** How many of the literals belong to the next sequence, which has more. */
    readonly borrowed: u32,
    readonly codes: Lasting<u32[]>,
    /** Left to those who need it. */
    public histogram: Lasting<u32[]>,
  ) {}
}

export class Match implements Value {
  constructor(
    readonly at: u32,
    readonly earlier: u32,
    /** How many bytes were compared. */
    readonly known: u32,
    readonly repeats: boolean,
  ) {}
}

export class MatchState implements Value {
  constructor(
    public tuning: Tuning,
    public window: Window,
    /** Of the byte after a dictionary that is within reach, or 0. */
    public dictionaryEnd: u32,
    /** From which on the tables are not up to date. */
    public nextToIndex: u32,
    readonly tables: Inline<Pinned<MatchesTables>>,
    /** For the strategies that do without `tables`. */
    public ladder: Pinned<LadderState> | null,
  ) {}

  moved(): MatchState {
    return new MatchState(this.tuning, this.window, this.dictionaryEnd, this.nextToIndex, this.tables.moved(), this.ladder);
  }
}

/** Where a search that knows two recent offsets has got to. */
export class MatchesProgress implements Value {
  constructor(
    public sequences: Pinned<Sequences>,
    /** The first byte that no sequence covers. */
    public anchor: u32,
    /** 0 stands for one that is out of reach. */
    public recent: u32,
    public second: u32,
  ) {}
}

export class MatchesTables implements Value {
  constructor(
    /** All are below the next index of the window, those that no table takes up as well. */
    readonly indices: Inline<Pinned<Vec<u32>>>,
    public hashLen: usize,
    public chainLen: usize,
  ) {}

  become(this: Pinned<MatchesTables>, other: MatchesTables): void {
    this.indices.become(other.indices);
    this.hashLen = other.hashLen;
    this.chainLen = other.chainLen;
  }

  moved(): MatchesTables {
    return new MatchesTables(this.indices.moved(), this.hashLen, this.chainLen);
  }
}

/** The end of the prefix that is within reach of the whole block. One comparison tells whether a candidate is in it. */
export class Near implements Value {
  constructor(
    /** Starts at the first position that has something before it. */
    readonly history: Inline<Pinned<History>>,
    /** Offsets from earlier blocks can reach further. */
    readonly all: Inline<Pinned<History>>,
    readonly start: u32,
  ) {}
}

/** Counts scaled to add up to a power of 2. -1 is a count of less than 1. */
export class Normalized implements Value {
  constructor(
    readonly counts: Inline<Lasting<i16[]>, 64>,
    readonly maxSymbol: usize,
    readonly tableLog: u32,
  ) {}

  copy(): Normalized {
    return new Normalized(this.counts.slice(), this.maxSymbol, this.tableLog);
  }
}

/** Where the segment before the current one is. */
export const enum OlderKind {
  InDictionary,
  InBuffer,
}
export type Older = { readonly kind: OlderKind.InDictionary } | { readonly kind: OlderKind.InBuffer; readonly end: usize };

export class Output implements Value {
  constructor(
    public bytes: Bytes,
    public position: usize,
  ) {}
}

/** From the quickest on. */
export const enum Parser {
  /** Takes the first match. For a few bytes. Does not look at the counts. */
  Brief,
  /** Chooses among a chain of matches that overlap. */
  Linked,
  /** Also sees where these go on after a few literals. */
  LinkedWithRepeats,
  /** Also has a price for each literal, and each number of them. */
  LinkedExactly,
  /** Finds the cheapest way to each position, given so many matches from each. */
  OptimalOfOne,
  OptimalOfTwo,
  OptimalOfThree,
}

/** Bits enter at the top. Only the lowest byte of `count` counts. */
export class Pending implements Value {
  constructor(
    readonly bits: u64,
    readonly count: u64,
  ) {}

  withBits(value: u64): Pending {
    "use inline";
    return new Pending(value, this.count);
  }

  withCount(value: u64): Pending {
    "use inline";
    return new Pending(this.bits, value);
  }
}

/** What a frame is compressed with. */
export class Plan implements Value {
  constructor(
    public tuning: Tuning,
    /** Replaces the search that the tuning asks for. */
    public stagedLevel: i8 | null,
    public longMatches: LongMatches,
    /** 0 for none. */
    public targetBlockLen: usize,
    public header: HeaderFlags,
  ) {}

  copy(): Plan {
    return new Plan(this.tuning, this.stagedLevel, this.longMatches, this.targetBlockLen, this.header);
  }

  become(this: Pinned<Plan>, other: Plan): void {
    this.tuning = other.tuning;
    this.stagedLevel = other.stagedLevel;
    this.longMatches = other.longMatches;
    this.targetBlockLen = other.targetBlockLen;
    this.header = other.header;
  }
}

export class Position implements Value {
  constructor(
    readonly index: usize,
    /** How many bytes of that candidate were passed. */
    readonly passed: u32,
  ) {}

  withPassed(value: u32): Position {
    "use inline";
    return new Position(this.index, value);
  }

  withIndex(value: usize): Position {
    "use inline";
    return new Position(value, this.passed);
  }
}

/** What a [`Tuning`] is chosen for. */
export const enum PurposeKind {
  /** A frame whose tables also index a dictionary of that size, if it has one. */
  Frame,
  /** The tables of a dictionary. */
  Dictionary,
}
export type Purpose =
  { readonly kind: PurposeKind.Frame; readonly dictionaryLen: usize } | { readonly kind: PurposeKind.Dictionary; readonly len: usize };

/** What a caller asks for. 0 leaves a value to the level. */
export class Request implements Value {
  constructor(
    public level: i32,
    public windowLog: u32,
    public chainLog: u32,
    public hashLog: u32,
    public searchLog: u32,
    public minMatch: u32,
    public targetLength: u32,
    public strategy: Strategy | null,
    public matchesLongDistance: boolean | null,
    public longDistance: LongDistance,
    public header: HeaderFlags,
    public targetBlockLen: usize,
    public workers: usize,
    public jobLen: usize,
    public overlapLog: u32,
  ) {}

  moved(): Request {
    return new Request(
      this.level,
      this.windowLog,
      this.chainLog,
      this.hashLog,
      this.searchLog,
      this.minMatch,
      this.targetLength,
      this.strategy,
      this.matchesLongDistance,
      this.longDistance,
      this.header,
      this.targetBlockLen,
      this.workers,
      this.jobLen,
      this.overlapLog,
    );
  }
}

/** Whether a block can use the table of an earlier one. */
export const enum Reuse {
  Never,
  /** If it has all symbols of the block. */
  IfComplete,
  Always,
}

export class Row implements Value {
  constructor(
    public weight: u8,
    public otherBucket: u8,
    /** Of what is added to the baseline. */
    public width: u8,
    public invertedWidth: u8,
    public baseline: u8,
  ) {}

  copy(): Row {
    return new Row(this.weight, this.otherBucket, this.width, this.invertedWidth, this.baseline);
  }

  become(this: Pinned<Row>, other: Row): void {
    this.weight = other.weight;
    this.otherBucket = other.otherBucket;
    this.width = other.width;
    this.invertedWidth = other.invertedWidth;
    this.baseline = other.baseline;
  }
}

/** What a search is given besides the state. */
export class Search implements Value {
  constructor(
    readonly history: Inline<Pinned<History>>,
    /** Its content has to be the older run of the history. */
    public attached: Pinned<MatchState> | null,
    /** Of the block before. */
    readonly entropy: Pinned<EntropyEntropy>,
    readonly longMatches: Pinned<Candidates> | null,
  ) {}
}

export class Sequences implements Value {
  constructor(
    /** Until they are [`finish`](Self::finish)ed, the fields hold the two lengths and the offset. */
    readonly list: Inline<Pinned<Vec<u32>>>,
    readonly literals: Inline<Pinned<Buf>>,
    public literalsEnd: usize,
    /** All that is missing are the last literals. */
    public areCoded: boolean,
    public counts: Lasting<u32[]>,
    readonly marks: Inline<Pinned<Vec<Pinned<Mark>>>>,
  ) {}

  moved(): Sequences {
    return new Sequences(
      this.list.moved(),
      this.literals.moved(),
      this.literalsEnd,
      this.areCoded,
      this.counts.slice(),
      this.marks.moved(),
    );
  }
}

/** Which part of [`Tables`] a table takes. */
export class Shape implements Value {
  constructor(
    readonly firstState: usize,
    readonly firstSymbol: usize,
    readonly log: u32,
    readonly maxSymbol: usize,
  ) {}
}

export class Split implements Value {
  constructor(
    readonly start: u32,
    readonly bucket: usize,
    readonly checksum: u32,
  ) {}
}

/** The symbols of the rows of a decoding table. `PADDED` is [`FILL`] more than there can be. */
export class Spread128 implements Value {
  constructor(
    /** Row `i` has that at `i * stride`, modulo the size of the table. */
    readonly symbols: Inline<Bytes, 128>,
    public stride: usize,
  ) {}
}

export class Staged implements Value {
  constructor(
    readonly level: i32,
    readonly windowLog: u32,
    /** Of the tables, which grow with the input if there is no telling how much is going to come. */
    public logs: [u32, u32],
    /** How many bytes have an index. */
    public seen: usize,
    readonly trend: Inline<Lasting<u32[]>, 12>,
  ) {}
}

/** What frames can pass on. */
export class StagedMemory implements Value {
  constructor(
    /** All indices are below `next`, also where no table is. */
    readonly entries: Inline<Pinned<Vec<u32>>>,
    readonly scratch: Inline<Pinned<Vec<u32>>>,
    /** The index of the next byte. */
    public next: usize,
  ) {}

  moved(): StagedMemory {
    return new StagedMemory(this.entries.moved(), this.scratch.moved(), this.next);
  }
}

export class Stages implements Value {
  unused: u8 = 0;

  constructor(
    /** The second one is for text. */
    readonly efforts: [Pinned<Effort>, Pinned<Effort>],
    /** Of the tables for long and for short matches. */
    readonly logs: [u32, u32],
  ) {}
}

/** What precedes the input. */
export const enum StartKind {
  Frame,
  /** The end of the input of an earlier part of the frame, which the first [`Input`] follows. */
  Part,
}
export type Start =
  | { readonly kind: StartKind.Frame; readonly value: Pinned<DictionaryDictionary> | null }
  | { readonly kind: StartKind.Part; readonly value: Bytes };

export const enum Status {
  /** A frame, or a flush, is over and all of it was written. */
  Complete,
  Pending,
}

export const enum Stop {
  Pending,
  Complete,
  WantsMore,
  WantsAll,
}

/** The values are those of `ZSTD_strategy`. */
export const enum Strategy {
  Fast = 1,
  DoubleFast,
  Greedy,
  Lazy,
  Lazy2,
  TreeLazy2,
  Optimal,
  Ultra,
  Ultra2,
}

export const enum StreamFrameKind {
  Buffered,
  Parallel,
}
export type StreamFrame =
  | { readonly kind: StreamFrameKind.Buffered; readonly value: Pinned<Buffered> }
  | { readonly kind: StreamFrameKind.Parallel; readonly value: Pinned<Workers> };

export class SubBlocks implements Value {
  constructor(
    readonly writer: Pinned<BlockWriter>,
    readonly literalsPlan: LiteralsPlan,
    readonly codesPlan: Inline<Pinned<CodesPlan>>,
    /** What is not yet written. */
    readonly left: Inline<Pinned<Content>>,
    public needsLiteralTable: boolean,
    public needsCodeTables: boolean,
    readonly out: Pinned<Output>,
  ) {}
}

/** What a table description says besides the counts. */
export class TableDescription implements Value {
  constructor(
    /** In bytes. */
    readonly len: usize,
    readonly maxSymbol: usize,
    readonly tableLog: u32,
  ) {}
}
