// Made by tools/from-rust/bun.sh.
import { copyOver, u64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import { Buf } from "../../rust/buf.ts";
import { Vec } from "../../rust/vec.ts";
import {
  History,
  LiteralTables,
  LongDistance,
  MatchState,
  Normalized,
  Plan,
  Position,
  Request,
  Reuse,
  Sequences,
  Staged,
  StagedMemory,
} from "./records-2.ts";
import type { Older, StreamFrame } from "./records-2.ts";
import { TableSet, Transform, Tuning, Window, WordWriter, XxHash64, ZstdDecoderErrorError } from "./records-3.ts";

export class Alphabet implements Value {
  constructor(
    readonly tableLogMax: u32,
    readonly predefined: Inline<Pinned<Normalized>>,
    /** In 256ths of a bit. */
    readonly predefinedCosts: Inline<Lasting<u32[]>, 64>,
    readonly extraBits: Inline<Bytes, 64>,
  ) {}
}

/** At least `N` bytes. The compiler sees their number as `last + N`, and compares positions with `last`. */
export class AtLeast10 implements Value {
  constructor(readonly bytes: Bytes) {}
}

/** At least `N` bytes. The compiler sees their number as `last + N`, and compares positions with `last`. */
export class AtLeast8 implements Value {
  constructor(readonly bytes: Bytes) {}
}

/** The tables of a dictionary, whose content is the older run of a [`History`]. */
export class Attached implements Value {
  constructor(
    public hash: Lasting<u32[]>,
    public chain: Lasting<u32[]>,
    readonly tuning: Tuning,
    /** Added to an index of these tables, makes it one of the history. */
    readonly delta: u32,
  ) {}

  copy(): Attached {
    return new Attached(this.hash, this.chain, this.tuning, this.delta);
  }
}

/** The output that there was no room for. */
export class Backlog implements Value {
  constructor(
    readonly bytes: Inline<Pinned<Buf>>,
    public left: [usize, usize],
  ) {}

  moved(): Backlog {
    return new Backlog(this.bytes.moved(), this.left);
  }
}

/** Writes bits from the lowest up. */
export class BitWriter implements Value {
  constructor(
    readonly words: Inline<Pinned<WordWriter>>,
    public bits: u64,
    public count: u32,
  ) {}
}

export const enum BlockType {
  Raw,
  Rle,
  Compressed,
}

/** What blocks take over from one another. */
export class BlockWriter implements Value {
  constructor(
    readonly entropy: Inline<Pinned<EntropyEntropy>>,
    readonly repeats: Inline<Lasting<u32[]>, 3>,
    /** Up to 1.4.3, zstd's command fails on a frame that starts with a block of one byte. */
    public isAtStart: boolean,
  ) {}

  moved(): BlockWriter {
    return new BlockWriter(this.entropy.moved(), this.repeats.slice(), this.isAtStart);
  }
}

/** How far back a match can start. */
export class Bounds implements Value {
  constructor(
    readonly prefixStart: u32,
    readonly olderStart: u32,
    /** Unlimited as long as a dictionary is within reach. */
    readonly maxDistance: u32,
  ) {}
}

export class Buckets implements Value {
  constructor(
    readonly weights: Inline<Bytes, 256>,
    /** By weight. Those without are only counted. */
    readonly symbols: Bytes,
    /** Any byte is an index. */
    readonly ends: Lasting<u16[]>,
  ) {}
}

export class Budget implements Value {
  constructor(
    readonly perBlock: usize,
    readonly perLiteral: usize,
    readonly perSequence: usize,
  ) {}
}

/** Collects input into blocks. At the end of its buffer, it starts over behind what it keeps. */
export class Buffered implements Value {
  constructor(
    readonly writer: Inline<Pinned<FrameWriter>>,
    readonly buffer: Inline<Pinned<Buf>>,
    public capacity: usize,
    public keptLen: usize,
    public older: Older,
    /** Of the block that is being filled. */
    public start: usize,
    public filled: usize,
    public target: usize,
    readonly backlog: Inline<Pinned<Backlog>>,
    public hasEnded: boolean,
    /** How many in a row would have done with much less memory. */
    public smallFrames: u32,
  ) {}
}

export class Candidate implements Value {
  constructor(
    readonly offset: u32,
    readonly literalLen: u32,
    readonly matchLen: u32,
  ) {}

  withLiteralLen(value: u32): Candidate {
    "use inline";
    return new Candidate(this.offset, value, this.matchLen);
  }

  withMatchLen(value: u32): Candidate {
    "use inline";
    return new Candidate(this.offset, this.literalLen, value);
  }
}

/** Matches that do not overlap, in order. */
export class Candidates implements Value {
  constructor(
    readonly list: Inline<Pinned<Vec<Candidate>>>,
    public limit: usize,
    public position: Position,
  ) {}

  moved(): Candidates {
    return new Candidates(this.list.moved(), this.limit, this.position);
  }
}

/** What a block changes about the tables once it is part of the frame. */
export class Changes implements Value {
  constructor(
    readonly hasNewLiteralTable: boolean,
    readonly codes: [FormatEncoding, FormatEncoding, FormatEncoding] | null,
  ) {}

  withCodes(value: [FormatEncoding, FormatEncoding, FormatEncoding] | null): Changes {
    "use inline";
    return new Changes(this.hasNewLiteralTable, value);
  }
}

export class Chosen implements Value {
  constructor(
    public choice: [FormatEncoding, FormatEncoding, FormatEncoding],
    /** Of the descriptions of the tables. */
    public len: usize,
    /** Of the description of the last compressed table. */
    public lastCompressedLen: usize,
  ) {}

  moved(): Chosen {
    return new Chosen(this.choice, this.len, this.lastCompressedLen);
  }
}

/** In the order of their tables in a block. */
export const enum CodeKind {
  LiteralLength,
  Offset,
  MatchLength,
}

/** The tables that a decoder has, and those for the next block. */
export class CodeTables implements Value {
  constructor(
    public current: Pinned<TableSet> | null,
    public next: Pinned<TableSet> | null,
    readonly reuse: Inline<Lasting<Reuse[]>, 3>,
  ) {}

  moved(): CodeTables {
    return new CodeTables(this.current, this.next, this.reuse.slice());
  }
}

/** How sequences are going to be encoded. */
export class CodesPlan implements Value {
  constructor(
    readonly chosen: Inline<Pinned<Chosen>>,
    readonly descriptions: Inline<Bytes, 160>,
  ) {}

  moved(): CodesPlan {
    return new CodesPlan(this.chosen.moved(), this.descriptions.slice());
  }
}

/** Input, and what it is made of. */
export class Content implements Value {
  constructor(
    public bytes: Bytes,
    public sequences: Lasting<u32[]>,
    public literals: Bytes,
    public counts: Lasting<u32[]>,
    /** The recent offsets that a decoder has after the sequences. */
    readonly repeats: Inline<Lasting<u32[]>, 3>,
  ) {}

  copy(): Content {
    return new Content(this.bytes, this.sequences, this.literals, this.counts, this.repeats.slice());
  }

  become(this: Pinned<Content>, other: Content): void {
    this.bytes = other.bytes;
    this.sequences = other.sequences;
    this.literals = other.literals;
    this.counts = other.counts;
    copyOver(this.repeats, 0, other.repeats);
  }
}

/** How often symbols are expected, relative to one another. */
export class Counts implements Value {
  constructor(
    public literals: Lasting<u32[]>,
    readonly literalLens: Inline<Lasting<u32[]>, 40>,
    readonly matchLens: Inline<Lasting<u32[]>, 56>,
    readonly offsets: Inline<Lasting<u32[]>, 32>,
  ) {}
}

/** The description of a table that is yet to be written. */
export class Description implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 128>,
    public len: usize,
  ) {}
}

/** Ready for frames to start from. */
export class DictionaryDictionary implements Value {
  constructor(
    readonly bytes: Pinned<Buf>,
    readonly content: [usize, usize],
    readonly id: u32,
    readonly state: Inline<Pinned<MatchState>>,
    readonly entropy: Inline<Pinned<EntropyEntropy>>,
    readonly repeats: Inline<Lasting<u32[]>, 3>,
  ) {}
}

/** A predefined distribution. -1 is a probability of less than 1. */
export class Distribution implements Value {
  constructor(
    readonly counts: Lasting<i16[]>,
    readonly tableLog: u32,
  ) {}
}

export class DoubleFastSearcher implements Value {
  constructor(
    readonly history: Inline<Pinned<History>>,
    readonly longTable: Lasting<u32[]>,
    readonly shortTable: Lasting<u32[]>,
    readonly longHasher: Hasher,
    readonly shortHasher: Hasher,
  ) {}
}

/** The end of the input so far, as far as it has next to nothing new. */
export class Echo implements Value {
  constructor(
    public len: usize,
    /** No offset in it is larger. */
    public reach: usize,
  ) {}

  become(this: Pinned<Echo>, other: Echo): void {
    this.len = other.len;
    this.reach = other.reach;
  }

  moved(): Echo {
    return new Echo(this.len, this.reach);
  }
}

/** Shares are in 256ths. */
export class Effort implements Value {
  constructor(
    /** Does without the round for long matches, and tries a third of the positions for short ones. */
    public isSingle: boolean,
    /** Also tries fewer where little is left open, and sooner goes from match to match. */
    readonly isHasty: boolean,
    /** The first round tries one in 3 positions instead of one in 7. */
    readonly isNarrow: boolean,
    /** 4 to 8. */
    public shortLen: u8,
    /** How many positions before a match are not worth trying. */
    public cut: u8,
    /** If less is open, a hasty round tries one in 7 positions, and one in 5 up to `narrow_from`. */
    readonly wideBelow: u8,
    /** How much has to be open between short sequences for the first round to get narrow. */
    readonly narrowFrom: u16,
    /** If so much is open, all of it is tried for short matches, not a half. */
    public allFrom: u16,
    /** How many 16ths of a byte have to be open per match for a second round. */
    public secondFrom: u16,
    /** How many sequences have to repeat an offset for it to be worth looking for more. */
    readonly repeatsFrom: u16,
    /** With so many, there is a second round in any case. */
    readonly recordsFrom: u16,
  ) {}

  copy(): Effort {
    return new Effort(
      this.isSingle,
      this.isHasty,
      this.isNarrow,
      this.shortLen,
      this.cut,
      this.wideBelow,
      this.narrowFrom,
      this.allFrom,
      this.secondFrom,
      this.repeatsFrom,
      this.recordsFrom,
    );
  }
}

/** Writes one frame after the other. */
export class Encoder implements Value {
  constructor(
    readonly request: Inline<Pinned<Request>>,
    /** Of the next frame. */
    public pledgedLen: u64 | null,
    public dictionaryBytes: Pinned<Buf> | null,
    /** From when the first frame starts, as the parameters are known then. */
    public dictionary: Pinned<DictionaryDictionary> | null,
    public frame: StreamFrame | null,
    /** The next one takes over its memory. */
    public finished: Pinned<Buffered> | null,
    public error: ZstdDecoderErrorError | null,
  ) {}
}

/** The values are those of `ZSTD_EndDirective`. */
export const enum EndDirective {
  Continue,
  /** Makes all input so far decodable. */
  Flush,
  /** Ends the frame. */
  End,
}

export class EntropyEntropy implements Value {
  constructor(
    readonly literals: Inline<Pinned<LiteralTables>>,
    readonly codes: Inline<Pinned<CodeTables>>,
  ) {}

  moved(): EntropyEntropy {
    return new EntropyEntropy(this.literals.moved(), this.codes.moved());
  }
}

export class EntropyHuffmanTable implements Value {
  constructor(
    /** See [`Code`]. */
    public codes: Lasting<u64[]>,
    /** 0 for symbols without a code. */
    readonly lens: Inline<Bytes, 256>,
    /** How many codes have that length. */
    readonly perLen: Inline<Lasting<u16[]>, 16>,
    public log: u32,
    public maxSymbol: usize,
  ) {}

  copy(): EntropyHuffmanTable {
    return new EntropyHuffmanTable(this.codes.slice(), this.lens.slice(), this.perLen.slice(), this.log, this.maxSymbol);
  }

  become(this: Pinned<EntropyHuffmanTable>, other: EntropyHuffmanTable): void {
    this.codes = other.codes.slice();
    this.lens.set(other.lens);
    copyOver(this.perLen, 0, other.perLen);
    this.log = other.log;
    this.maxSymbol = other.maxSymbol;
  }
}

export class FastSearcher implements Value {
  constructor(
    readonly history: Inline<Pinned<History>>,
    readonly table: Lasting<u32[]>,
    readonly hasher: Hasher,
    readonly step: u32,
  ) {}
}

export class Finder implements Value {
  constructor(
    readonly parameters: LongDistance,
    readonly windowLog: u32,
    public window: Window,
    /** Indices and checksums. */
    readonly entries: Inline<Pinned<Vec<u32>>>,
    /** For each bucket of entries, which one is replaced next. */
    readonly oldest: Inline<Pinned<Buf>>,
  ) {}

  moved(): Finder {
    return new Finder(this.parameters, this.windowLog, this.window, this.entries.moved(), this.oldest.moved());
  }
}

/** How literals, or one kind of sequence codes, are encoded. */
export const enum FormatEncoding {
  /** Raw literals, or the predefined distribution. */
  Basic,
  Rle,
  Compressed,
  Repeat,
}

/** What a search adds to. A sequence has its extra bits in 8 bytes, the symbols for literals, offset and match, and the number of bits. */
export class FoundSequence implements Value {
  constructor(
    public sequences: Pinned<Vec<u32>>,
    readonly literals: Pinned<Buf>,
    /** They add up, and tell which symbols occur. The rest is an estimate. */
    readonly counts: Lasting<u32[]>,
    readonly repeats: Lasting<u32[]>,
    readonly trend: Lasting<u32[]>,
  ) {}
}

export const enum FrameStage {
  BeforeHeader,
  InBlocks,
  AfterLastBlock,
}

export class FrameWriter implements Value {
  constructor(
    readonly plan: Inline<Pinned<Plan>>,
    public inputLen: u64 | null,
    public dictionaryId: u32,
    public isDictionaryAttached: boolean,
    public blockLenMax: usize,
    public stage: FrameStage,
    public consumed: u64,
    public produced: u64,
    readonly echo: Inline<Pinned<Echo>>,
    readonly hash: Inline<Pinned<XxHash64>>,
    readonly state: Inline<Pinned<MatchState>>,
    public staged: Pinned<Staged> | null,
    /** In a row, and after how many the search in stages is left. */
    public smallBlocks: u64,
    public smallBlocksMax: u64,
    readonly memory: Inline<Pinned<StagedMemory>>,
    readonly sequences: Inline<Pinned<Sequences>>,
    readonly blocks: Inline<Pinned<BlockWriter>>,
    public longFinder: Pinned<Finder> | null,
    /** Without a finder, they can come from elsewhere. */
    readonly longMatches: Inline<Pinned<Candidates>>,
  ) {}

  moved(): FrameWriter {
    return new FrameWriter(
      this.plan.copy(),
      this.inputLen,
      this.dictionaryId,
      this.isDictionaryAttached,
      this.blockLenMax,
      this.stage,
      this.consumed,
      this.produced,
      this.echo.moved(),
      this.hash.moved(),
      this.state.moved(),
      this.staged,
      this.smallBlocks,
      this.smallBlocksMax,
      this.memory.moved(),
      this.sequences.moved(),
      this.blocks.moved(),
      this.longFinder,
      this.longMatches.moved(),
    );
  }
}

/** Room for tables side by side. Where no [`Shape`] is given, symbols count from the first table on. */
export class FseTables2048256 implements Value {
  constructor(
    public nextStates: Lasting<u16[]>,
    readonly transforms: Lasting<Transform[]>,
  ) {}

  moved(): FseTables2048256 {
    return new FseTables2048256(this.nextStates.slice(), this.transforms.slice());
  }
}

/** Room for tables side by side. Where no [`Shape`] is given, symbols count from the first table on. */
export class FseTables6416 implements Value {
  constructor(
    readonly nextStates: Inline<Lasting<u16[]>, 64>,
    readonly transforms: Inline<Lasting<Transform[]>, 16>,
  ) {}
}

/** Picks the positions to index by their content. */
export class GearHash implements Value {
  constructor(
    readonly state: u64,
    readonly mask: u64,
  ) {}

  withState(value: u64): GearHash {
    "use inline";
    return new GearHash(value, this.mask);
  }
}

/** Hashes the lowest bytes of a word. */
export class Hasher implements Value {
  constructor(
    /** Shifted up, so that the other bytes of the word overflow. */
    readonly multiplier: u64,
    readonly shift: u32,
  ) {}
}

export class HeaderFlags implements Value {
  constructor(
    readonly hasMagic: boolean,
    readonly hasContentSize: boolean,
    readonly hasChecksum: boolean,
    readonly hasDictionaryId: boolean,
  ) {}

  withHasMagic(value: boolean): HeaderFlags {
    "use inline";
    return new HeaderFlags(value, this.hasContentSize, this.hasChecksum, this.hasDictionaryId);
  }

  withHasChecksum(value: boolean): HeaderFlags {
    "use inline";
    return new HeaderFlags(this.hasMagic, this.hasContentSize, value, this.hasDictionaryId);
  }

  withHasContentSize(value: boolean): HeaderFlags {
    "use inline";
    return new HeaderFlags(this.hasMagic, value, this.hasChecksum, this.hasDictionaryId);
  }

  withHasDictionaryId(value: boolean): HeaderFlags {
    "use inline";
    return new HeaderFlags(this.hasMagic, this.hasContentSize, this.hasChecksum, value);
  }
}

/** How often each of `N` symbols occurs. */
export class Histogram16 implements Value {
  constructor(
    readonly counts: Inline<Lasting<u32[]>, 16>,
    /** The last symbol that occurs. */
    readonly maxSymbol: usize,
    readonly largestCount: usize,
  ) {}
}

/** How often each of `N` symbols occurs. */
export class Histogram256 implements Value {
  constructor(
    public counts: Lasting<u32[]>,
    /** The last symbol that occurs. */
    readonly maxSymbol: usize,
    readonly largestCount: usize,
  ) {}
}

/** How often each of `N` symbols occurs. */
export class Histogram64 implements Value {
  constructor(
    public counts: Lasting<u32[]>,
    /** The last symbol that occurs. */
    readonly maxSymbol: usize,
    readonly largestCount: usize,
  ) {}

  copy(): Histogram64 {
    return new Histogram64(this.counts.slice(), this.maxSymbol, this.largestCount);
  }
}
