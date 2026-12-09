// Made by tools/from-rust/bun.sh.
import { u64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import { Rungs } from "../../highway/ladder/rungs.ts";
import { Buf } from "../../rust/buf.ts";
import { Candidate, DictionaryDictionary, Effort, FrameWriter, FseTables2048256 } from "./records.ts";
import { Leaf, LongMatcher, Parser, Plan, Shape, Strategy } from "./records-2.ts";
import { put32 } from "./members.ts";

/** A table for each [`CodeKind`]. */
export class TableSet implements Value {
  constructor(
    readonly tables: Inline<Pinned<FseTables2048256>>,
    readonly shapes: Inline<Lasting<Shape[]>, 3>,
  ) {}
}

export class TablesMut implements Value {
  constructor(
    public hash: Lasting<u32[]>,
    public chain: Lasting<u32[]>,
  ) {}
}

export class Transform implements Value {
  constructor(
    /** From the state, once its bits are out, to where the next state is. */
    readonly stateDelta: i32,
    /** Added to the state, the highest bits are the number of bits to write. */
    readonly bitsDelta: u32,
  ) {}
}

/** The symbols that occur, with the lengths that their codes have without a limit. */
export class Tree implements Value {
  constructor(
    public leaves: Lasting<Leaf[]>,
    public lastLeaf: usize,
  ) {}
}

/** How matches are searched for. */
export class Tuning implements Value {
  constructor(
    readonly windowLog: u32,
    readonly chainLog: u32,
    readonly hashLog: u32,
    readonly searchLog: u32,
    readonly minMatch: u32,
    readonly targetLength: u32,
    readonly strategy: Strategy,
  ) {}

  withWindowLog(value: u32): Tuning {
    "use inline";
    return new Tuning(value, this.chainLog, this.hashLog, this.searchLog, this.minMatch, this.targetLength, this.strategy);
  }

  withHashLog(value: u32): Tuning {
    "use inline";
    return new Tuning(this.windowLog, this.chainLog, value, this.searchLog, this.minMatch, this.targetLength, this.strategy);
  }

  withChainLog(value: u32): Tuning {
    "use inline";
    return new Tuning(this.windowLog, value, this.hashLog, this.searchLog, this.minMatch, this.targetLength, this.strategy);
  }
}

/** Up to two runs of bytes: the prefix, which is adjacent to what is being compressed, and an older one. */
export class Window implements Value {
  constructor(
    /** Of the next byte to compress. */
    readonly next: u32,
    readonly prefixStart: u32,
    readonly olderStart: u32,
  ) {}

  withNext(value: u32): Window {
    "use inline";
    return new Window(value, this.prefixStart, this.olderStart);
  }

  withOlderStart(value: u32): Window {
    "use inline";
    return new Window(this.next, this.prefixStart, value);
  }

  withPrefixStart(value: u32): Window {
    "use inline";
    return new Window(this.next, value, this.olderStart);
  }
}

/** Takes a word at a time, of which some bytes count. `None` means that there is no room. */
export class WordWriter implements Value {
  constructor(
    /** The compiler sees its length as `last + WORD_LEN`, and compares the position with `last`. */
    public out: Bytes,
    readonly last: usize,
    public position: usize,
  ) {}

  moved(): WordWriter {
    return new WordWriter(this.out, this.last, this.position);
  }
}

export class Workers implements Value {
  constructor(
    readonly plan: Inline<Pinned<Plan>>,
    public isFirst: boolean,
    readonly inputLen: u64 | null,
    readonly dictionary: Pinned<DictionaryDictionary> | null,
    public inputLeft: u64 | null,
    readonly sectionLen: usize,
    readonly overlapLen: usize,
    readonly input: Inline<Pinned<Buf>>,
    public start: usize,
    readonly hash: Inline<Pinned<XxHash64>>,
    public longMatcher: Pinned<LongMatcher> | null,
    readonly writer: Inline<Pinned<FrameWriter>>,
    readonly room: Inline<Pinned<Buf>>,
    readonly out: Inline<Pinned<Buf>>,
    public handedOut: usize,
    public isFollowed: boolean,
    public hasPostedLast: boolean,
  ) {}
}

/** With seed 0. */
export class XxHash64 implements Value {
  constructor(
    public lanes: [u64, u64, u64, u64],
    public totalLen: u64,
    /** The first `total_len % STRIPE_LEN` bytes count. */
    readonly partial: Inline<Bytes, 32>,
  ) {}

  moved(): XxHash64 {
    return new XxHash64(this.lanes, this.totalLen, this.partial.slice());
  }

  become(this: Pinned<XxHash64>, other: XxHash64): void {
    this.lanes = other.lanes;
    this.totalLen = other.totalLen;
    put32(this.partial, 0, other.partial);
  }
}

/** The values are those of `ZSTD_ErrorCode`, which `node:zlib` exposes. */
export const enum ZstdDecoderErrorError {
  /** For what the types allow and the code rules out. */
  Internal = 1,
  PrefixUnknown = 10,
  FrameParameterUnsupported = 14,
  WindowTooLarge = 16,
  CorruptionDetected = 20,
  ChecksumWrong = 22,
  LiteralsHeaderWrong = 24,
  DictionaryCorrupted = 30,
  DictionaryWrong = 32,
  ParameterUnsupported = 40,
  ParameterOutOfBound = 42,
  StageWrong = 60,
  MemoryAllocation = 64,
  DstSizeTooSmall = 70,
  SrcSizeWrong = 72,
  NoForwardProgressDestFull = 80,
  NoForwardProgressInputEmpty = 82,
}

export class ZstdLadderSearch implements Value {
  constructor(
    /** Ends with what is searched. */
    public prefix: Bytes,
    readonly start: usize,
    /** Of the first byte of `prefix`. */
    readonly index: u32,
    /** What precedes `prefix`. */
    readonly older: Bytes,
    /** The tables for `older`, and what `index` is to them. */
    readonly attached: [Rungs, u32] | null,
    /** The start, end and offset of matches that are known, in order. Only for the optimal parsers. */
    readonly hints: Lasting<u32[]>,
    readonly maxDistance: u32,
    /** From which on the optimal parsers take a match right away. */
    readonly niceLen: u32,
    /** How far before the end of a match they consider changing to a longer one. */
    readonly caution: u32,
    /** After how many bytes without a match the search gets superficial. */
    readonly patience: u32,
    readonly parser: Parser,
  ) {}
}

export class ZstdStagesProgress implements Value {
  constructor(
    public position: usize,
    public bits: u64,
    /** Up to 7. */
    public bitCount: u32,
    readonly states: Inline<Lasting<u32[]>, 3>,
  ) {}
}

export class ZstdStagesSearcher implements Value {
  constructor(
    public bytes: Bytes,
    /** Of the first byte. That of the last one has to fit in [`INDEX_BITS`]. */
    readonly index: u32,
    readonly maxDistance: u32,
    /** The second one is for text. */
    readonly efforts: [Pinned<Effort>, Pinned<Effort>],
    /** For long and for short matches. Their lengths are powers of 2. */
    readonly tables: [Lasting<u32[]>, Lasting<u32[]>],
  ) {}
}

/** For literal lengths, offsets and match lengths. */
export class ZstdStagesTables implements Value {
  constructor(
    readonly nextStates: Lasting<u16[]>,
    /** Where the next states of each code start, and how many there are. */
    readonly ranges: Lasting<u16[]>,
    readonly logs: Inline<Lasting<u32[]>, 3>,
  ) {}
}

export class ThrownAllocError {
  constructor(readonly error: true) {}
}

export class ThrownCandidate {
  constructor(readonly error: Candidate) {}
}

export class ThrownU32s3 {
  constructor(readonly error: Lasting<u32[]>) {}
}

export class ThrownZstdDecoderErrorError {
  constructor(readonly error: ZstdDecoderErrorError) {}
}
