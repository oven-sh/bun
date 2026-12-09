// Made by tools/from-rust/bun.sh.
import { copyOver, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import { Ptr } from "../rust/pointers.ts";
import { Flush, Group, Parser } from "./records-2.ts";
import { Pending, Sink, Strategy, WindowWindow } from "./records-3.ts";

export class Alphabet implements Value {
  constructor(
    readonly size: u32,
    /** Of a symbol in the description of a simple prefix code. */
    readonly symbolBits: u32,
  ) {}
}

export class BitStreamCodes implements Value {
  constructor(
    readonly commands: Lasting<u64[]>,
    readonly distances: Lasting<u64[]>,
    readonly distanceSymbols: usize,
    readonly distanceMap: Lasting<u32[]>,
  ) {}
}

export class BitWriter implements Value {
  constructor(
    /** Longer than what is written. The unused bits of the incomplete byte are zero. */
    readonly buffer: Inline<Pinned<Buf>>,
    public position: u32,
  ) {}

  become(this: Pinned<BitWriter>, other: BitWriter): void {
    this.buffer.become(other.buffer);
    this.position = other.position;
  }

  moved(): BitWriter {
    return new BitWriter(this.buffer.moved(), this.position);
  }
}

export class BitWriterBitWriter implements Value {
  constructor(
    readonly buffer: u64,
    /** At most 7 after a flush. */
    readonly count: u32,
    /** Where the lowest bits of `buffer` go. */
    readonly position: usize,
  ) {}

  withCount(value: u32): BitWriterBitWriter {
    return new BitWriterBitWriter(this.buffer, value, this.position);
  }

  withBuffer(value: u64): BitWriterBitWriter {
    return new BitWriterBitWriter(value, this.count, this.position);
  }

  withPosition(value: usize): BitWriterBitWriter {
    return new BitWriterBitWriter(this.buffer, this.count, value);
  }
}

/** The low `count` bits of `value`, whose other bits are zero. */
export class BitWriterBits implements Value {
  constructor(
    readonly count: u32,
    readonly value: u64,
  ) {}
}

export class Block implements Value {
  constructor(
    readonly kind: u8,
    readonly length: u32,
  ) {}

  withKind(value: u8): Block {
    return new Block(value, this.length);
  }
}

export class BlockBlock implements Value {
  constructor(
    /** Those of the block, then the latest if they are for the next. */
    readonly tokens: Inline<Pinned<Vec<u32>>>,
    public len: usize,
    /** Of the block, of short batches, and of the latest batch. */
    readonly frequencies: Inline<Pinned<Vec<u16>>>,
    /** If they are known. */
    public estimates: [u32 | null, u32 | null],
    /** Not all tokens have been looked at. */
    public areRough: [boolean, boolean],
    public isCounted: boolean,
    /** The one before it. */
    public wasCounted: boolean,
    public wasFixed: boolean,
  ) {}

  moved(): BlockBlock {
    return new BlockBlock(
      this.tokens.moved(),
      this.len,
      this.frequencies.moved(),
      this.estimates,
      this.areRough,
      this.isCounted,
      this.wasCounted,
      this.wasFixed,
    );
  }

  swapWith(this: Pinned<BlockBlock>, other: Pinned<BlockBlock>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  become(this: Pinned<BlockBlock>, other: BlockBlock): void {
    this.tokens.become(other.tokens);
    this.len = other.len;
    this.frequencies.become(other.frequencies);
    this.estimates = other.estimates;
    this.areRough = other.areRough;
    this.isCounted = other.isCounted;
    this.wasCounted = other.wasCounted;
    this.wasFixed = other.wasFixed;
  }
}

/** Follows the blocks of a split. */
export class BlockCursor implements Value {
  constructor(
    public rest: Lasting<Block[]>,
    public left: u32,
  ) {}

  moved(): BlockCursor {
    return new BlockCursor(this.rest, this.left);
  }

  become(this: Pinned<BlockCursor>, other: BlockCursor): void {
    this.rest = other.rest;
    this.left = other.left;
  }
}

export class BlockSplit implements Value {
  constructor(
    readonly typeCount: usize,
    readonly blocks: Pinned<Vec<Block>>,
  ) {}
}

/** The stream that blocks are added to. */
export class BlockStream implements Value {
  constructor(
    public sink: Pinned<Sink>,
    public writer: BitWriterBitWriter,
    readonly endsWithInput: boolean,
  ) {}
}

/** Writes the block switch commands of a category. */
export class BlockSwitcher implements Value {
  constructor(
    readonly cursor: Inline<Pinned<BlockCursor>>,
    public lastTypes: [usize, usize],
    readonly typeCodes: Inline<Pinned<Vec<u64>>>,
    readonly lengthCodes: Inline<Lasting<u64[]>, 26>,
  ) {}
}

export class BorrowedBufU8 implements Value {
  constructor(
    public buf: Bytes,
    public filled: usize,
  ) {}
}

/** Offsets refer to `bytes`. */
export class BrotliQuickInput implements Value {
  constructor(
    readonly bytes: Bytes,
    /** The first byte that may be copied. */
    readonly origin: usize,
    /** Zero unless a dictionary starts at the origin. */
    readonly dictionaryEnd: usize,
    /** What to add to an offset for the position in the stream. */
    readonly base: u64,
    readonly streamOffset: u32,
  ) {}
}

/** A meta-block that is ready. */
export class BrotliQuickReady implements Value {
  constructor(
    readonly end: usize,
    readonly isCompressible: boolean,
  ) {}
}

/** A table of the last two positions for each hash. */
export class BrotliRung implements Value {
  constructor(
    /** Of what is hashed. */
    public length: u32,
    /** From 0 to 4 for all positions, a third, a fifth, a ninth, and half of that. */
    public level: u32,
    /** Among the tables, the first number of which is for none. */
    public start: u32,
    public sizeBits: u32,
    /** The positions before it are in the table, or never will be. */
    public next: u32,
  ) {}

  copy(): BrotliRung {
    return new BrotliRung(this.length, this.level, this.start, this.sizeBits, this.next);
  }

  become(this: Pinned<BrotliRung>, other: BrotliRung): void {
    this.length = other.length;
    this.level = other.level;
    this.start = other.start;
    this.sizeBits = other.sizeBits;
    this.next = other.next;
  }
}

/** What the costs of histograms depend on. */
export class BrotliSums implements Value {
  constructor(
    readonly total: Inline<Lasting<u32[]>, 8>,
    readonly products: Inline<Lasting<u32[]>, 8>,
    readonly used: Inline<Lasting<u32[]>, 8>,
    readonly largest: Inline<Lasting<u32[]>, 8>,
    /** A bit for each eight literals, if there ever was one of them. */
    readonly eights: Inline<Lasting<u32[]>, 8>,
  ) {}

  copy(): BrotliSums {
    return new BrotliSums(this.total.slice(), this.products.slice(), this.used.slice(), this.largest.slice(), this.eights.slice());
  }

  moved(): BrotliSums {
    return new BrotliSums(this.total.slice(), this.products.slice(), this.used.slice(), this.largest.slice(), this.eights.slice());
  }

  become(this: Pinned<BrotliSums>, other: BrotliSums): void {
    copyOver(this.total, 0, other.total);
    copyOver(this.products, 0, other.products);
    copyOver(this.used, 0, other.used);
    copyOver(this.largest, 0, other.largest);
    copyOver(this.eights, 0, other.eights);
  }
}

/** What the trailer of a container is computed from. */
export const enum ChecksumKind {
  None,
  Adler32,
  /** `len` is modulo 2^32, like the field that holds it. */
  Crc32,
}
export type Checksum =
  | { readonly kind: ChecksumKind.None }
  | { readonly kind: ChecksumKind.Adler32; readonly value: u32 }
  | { readonly kind: ChecksumKind.Crc32; readonly crc: u32; readonly len: u32 };

export class Chunk implements Value {
  constructor(
    public ringMask: u32,
    readonly from: u32,
    readonly to: u32,
    /** Matches are between these two. */
    readonly floor: u32,
    readonly end: u32,
    /** What the ends of [`Matches`] are counted from. */
    readonly origin: u32,
    /** With 0, the positions are only noted. */
    readonly maxDistance: u32,
    /** What is left of 32 bits tells hashes apart. */
    readonly positionBits: u32,
    /** The largest distance of each but the last. */
    readonly classes: [i32, i32, i32],
  ) {}
}

export class Clusters implements Value {
  constructor(
    public alphabetSize: usize,
    public description: Description,
    public isSmall: boolean,
    /** For each group and symbol, and the products of [`tally`]. */
    readonly counts: Inline<Pinned<Vec<u32>>>,
    /** For each group and entry of the item that was tried. */
    readonly products: Inline<Pinned<Vec<u32>>>,
    readonly groups: Inline<Pinned<Vec<Pinned<Group>>>>,
    readonly added: Inline<Pinned<Vec<i32>>>,
    /** For each pair of clusters. */
    readonly gains: Inline<Pinned<Vec<i32>>>,
    readonly ofItem: Inline<Pinned<Vec<u32>>>,
    public count: usize,
  ) {}
}

/** A codeword with its first bit lowest, as it is in the stream. */
export class Codeword implements Value {
  constructor(
    readonly bits: u32,
    readonly len: u32,
  ) {}
}

/** Indexes into [`INSERT_LENGTH_CODES()`] and [`COPY_LENGTH_CODES()`]. */
export class CommandCodes implements Value {
  constructor(
    readonly insert: usize,
    readonly copy_: usize,
  ) {}
}

/** Literals, then a copy. */
export class CommandCommand implements Value {
  constructor(
    readonly insertLength: u32,
    /** The length in the low 25 bits, and above it what to add for the length in the stream. */
    readonly copyLength: u32,
    readonly distanceExtra: u32,
    readonly symbol: u16,
    readonly distancePrefix: u16,
  ) {}

  withCopyLength(value: u32): CommandCommand {
    return new CommandCommand(this.insertLength, value, this.distanceExtra, this.symbol, this.distancePrefix);
  }

  withSymbol(value: u16): CommandCommand {
    return new CommandCommand(this.insertLength, this.copyLength, this.distanceExtra, value, this.distancePrefix);
  }

  withDistancePrefix(value: u16): CommandCommand {
    return new CommandCommand(this.insertLength, this.copyLength, this.distanceExtra, this.symbol, value);
  }

  withDistanceExtra(value: u32): CommandCommand {
    return new CommandCommand(this.insertLength, this.copyLength, value, this.symbol, this.distancePrefix);
  }
}

/** The commands of the meta-block that is not written yet. */
export class Commands implements Value {
  constructor(
    readonly list: Inline<Pinned<Vec<CommandCommand>>>,
    public literalCount: usize,
    /** Literals after the last command. */
    public pendingLiterals: usize,
    /** The latest first. */
    public lastDistances: [i32, i32, i32, i32],
  ) {}

  moved(): Commands {
    return new Commands(this.list.moved(), this.literalCount, this.pendingLiterals, this.lastDistances);
  }
}

export class ContextLut implements Value {
  constructor(
    readonly last: Inline<Bytes, 256>,
    readonly secondLast: Inline<Bytes, 256>,
  ) {}
}

export const enum ContextMode {
  Lsb6,
  Msb6,
  Utf8,
  Signed,
}

/** What a match costs is the sum of three. */
export class Costs implements Value {
  constructor(
    /** By how many bits the distance less one takes, less one. */
    readonly distances: Inline<Bytes, 16>,
    /** By the length, up to 15. */
    readonly short: Inline<Bytes, 16>,
    /** By a sixteenth of the length. */
    readonly long: Inline<Bytes, 16>,
  ) {}
}

/** The codes of the current block types. */
export class CurrentCodes implements Value {
  constructor(
    public commands: Lasting<u64[]>,
    readonly distances: Inline<Lasting<Lasting<u64[]>[]>, 4>,
  ) {}
}

/** All positions are indices into `bytes`, of which those from [`FRONT`] on are input. */
export class DeflateBatch implements Value {
  constructor(
    public bytes: Bytes,
    /** Where matches are looked for. */
    public hashed: [u32, u32],
    /** What tokens are wanted for. */
    public parsed: [u32, u32],
    /** No match goes further. */
    public end: u32,
    /** If not, a long match that gets there is left to be continued. */
    public endsInput: boolean,
    readonly expectsFewMatches: boolean,
    /** Then links are followed however many candidates there are. */
    readonly wereTokensFew: boolean,
    /** Then a run goes on even if pieces of it have a shorter period. */
    readonly isHasty: boolean,
    /** Then twice as many samples are taken. */
    public isDense: boolean,
    readonly maxDistance: u32,
    /** Added to a position, it gives a number that stays the same when the bytes are moved. */
    readonly stamp: u32,
  ) {}
}

/** Those of a byte that is not full. The kernels take up to 15. */
export class DeflateBits implements Value {
  constructor(
    readonly value: u64,
    readonly count: usize,
  ) {}

  withValue(value: u64): DeflateBits {
    return new DeflateBits(value, this.count);
  }

  withCount(value: usize): DeflateBits {
    return new DeflateBits(this.value, value);
  }
}

/** Bits from the top, with the first of them lowest, and in the lowest five bits how many they are. */
export class DeflateCodes implements Value {
  constructor(
    /** Literals, then lengths from 3 on, with the extra bits. */
    public first: Lasting<u32[]>,
    /** Literals, then distances, with room for the extra bits at the top. The first two are swapped, and the last is empty. */
    readonly second: Lasting<u32[]>,
    public endOfBlock: u32,
  ) {}

  copy(): DeflateCodes {
    return new DeflateCodes(this.first.slice(), this.second.slice(), this.endOfBlock);
  }
}

/** What is put around the compressed data. */
export const enum DeflateContainer {
  Raw,
  Zlib,
  Gzip,
}

export const enum DeflateErrorErrorKind {
  InsufficientSpace,
  Alloc,
}
export type DeflateErrorError = { readonly kind: DeflateErrorErrorKind.InsufficientSpace } | { readonly kind: DeflateErrorErrorKind.Alloc };

export const enum DeflateFinderKind {
  Nothing,
  /** Only at a distance of 1. */
  Runs,
  /** The first that knows of a match is believed. */
  Tables,
  /** Only at a quarter of the positions. This and the next hash up to 8 bytes. */
  Samples,
  /** Only between matches. */
  Gaps,
  /** All lengths of all that the tables know are tried, at prices that follow from `known` and the pass before. */
  Everything,
}
export type DeflateFinder =
  | { readonly kind: DeflateFinderKind.Nothing }
  | { readonly kind: DeflateFinderKind.Runs }
  | { readonly kind: DeflateFinderKind.Tables; readonly value: Lasting<Pinned<DeflateTable>[]> }
  | { readonly kind: DeflateFinderKind.Samples; readonly value: Pinned<DeflateTable> }
  | { readonly kind: DeflateFinderKind.Gaps; readonly value: Pinned<DeflateTable> }
  | {
      readonly kind: DeflateFinderKind.Everything;
      readonly tables: Lasting<Pinned<DeflateTable>[]>;
      readonly known: Lasting<u16[]> | null;
      readonly pricePerByte: Ptr<u16>;
      readonly passes: u8;
      readonly ladder: Bytes;
    };

export const enum DeflatePhaseKind {
  Header,
  Blocks,
  /** The last block has been written. */
  Trailer,
  Done,
}
export type DeflatePhase =
  | { readonly kind: DeflatePhaseKind.Header; readonly dictionaryId: u32 | null }
  | { readonly kind: DeflatePhaseKind.Blocks }
  | { readonly kind: DeflatePhaseKind.Trailer }
  | { readonly kind: DeflatePhaseKind.Done };

/** How far a method has got. */
export const enum DeflateProgress {
  /** Input or room. */
  NeedsMore,
  BlockDone,
  /** Not all of it has been handed out. */
  LastBlockPending,
  LastBlockDone,
}

/** Why a call returned. */
export const enum DeflateStatus {
  /** All of the input has been consumed, and the flush is complete. */
  NeedsInput,
  /** The output is full. To be called again with the same flush. */
  NeedsOutput,
  StreamEnd,
}

export class DeflateSums implements Value {
  constructor(
    readonly symbols: u32,
    readonly different: u32,
    /** Of each frequency times its [`log2`]. */
    readonly timesLog: u32,
  ) {}
}

/** Has the last position of each hash of so many bytes. A copy of it behind its end makes one that is twice as long. */
export class DeflateTable implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<u32>>>,
    /** So many of them are used. */
    public len: u32,
    public gramLen: u8,
  ) {}
}

export class Deflater implements Value {
  constructor(
    readonly container: DeflateContainer,
    public level: u8,
    public strategy: Strategy,
    public phase: DeflatePhase,
    public hasStarted: boolean,
    /** `None` if it was not completed. */
    public lastFlush: Flush | null,
    public checksum: Checksum,
    readonly window: Inline<Pinned<WindowWindow>>,
    public parser: Pinned<Parser>,
    public block: Pinned<BlockBlock>,
    readonly pending: Inline<Pinned<Pending>>,
  ) {}
}

/** What the description of a prefix code costs, with 12 bits after the point. */
export class Description implements Value {
  constructor(
    readonly fixed: u32,
    readonly perSymbol: u32,
    /** Also per symbol, times the logarithms of the share of the alphabet and of the average count. */
    readonly sparse: u32,
    readonly uneven: u32,
    /** Plus 127, with 8 bits after the point. */
    readonly log2Size: u32,
    /** The alphabet counts as so much more than the eights that are in use. */
    readonly nearby: u32,
  ) {}
}

export class DistanceParams implements Value {
  constructor(
    readonly postfixBits: u32,
    readonly directCodes: u32,
    readonly alphabet: Alphabet,
    readonly maxDistance: usize,
  ) {}
}

export class DistancePrefix implements Value {
  constructor(
    /** The symbol in the low 10 bits, and above it the number of extra bits. */
    readonly packed: u16,
    /** At the top. */
    readonly extra: u32,
  ) {}
}

export const enum EffortKind {
  /** Few positions are hashed. */
  Lowest,
  /** Half of them in text. */
  Lower,
  /** The same, but like the next with anything else. */
  LowerInText,
  /** All are, once. */
  Low,
  /** With a second length where it pays most. */
  Medium,
  High,
  Highest,
  /** With up to so many passes, from 1 to 3. */
  Thorough,
}
export type Effort =
  | { readonly kind: EffortKind.Lowest }
  | { readonly kind: EffortKind.Lower }
  | { readonly kind: EffortKind.LowerInText }
  | { readonly kind: EffortKind.Low }
  | { readonly kind: EffortKind.Medium }
  | { readonly kind: EffortKind.High }
  | { readonly kind: EffortKind.Highest }
  | { readonly kind: EffortKind.Thorough; readonly value: u8 };
