// Made by tools/from-rust/bun.sh.
import { i64, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { QuickCompressor } from "../highway/quick/compressor.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import { BitWriter, BlockBlock, Commands, DeflateBits, DeflateCodes } from "./records.ts";
import type { DeflateErrorError } from "./records.ts";
import { EncodeError, EncoderRingBufferRingBuffer, Optimal, Parser } from "./records-2.ts";
import type { OneShotOutputOutput } from "./records-2.ts";

export class PathFinder implements Value {
  constructor(
    readonly data: Lasting<u16[]>,
    readonly alphabetSize: usize,
    readonly counts: Lasting<u32[]>,
    /** Added to each histogram. */
    readonly prior: Lasting<u32[]>,
    readonly priorTotal: u32,
    readonly switchCost: u16,
    readonly costs: Inline<Pinned<Vec<u16>>>,
    readonly bits: Inline<Pinned<Vec<u16>>>,
  ) {}
}

/** What is written goes to the output as far as it has room, so that it is full if there are bytes here. */
export class Pending implements Value {
  constructor(
    readonly bytes: Inline<Pinned<Buf>>,
    public start: usize,
    public bits: DeflateBits,
    readonly size: u32,
    public result: true | ThrownZlibErrorError,
  ) {}
}

export class Plan implements Value {
  constructor(
    /** Of the whole block, or a limit if it has been counted roughly. */
    readonly bits: u32,
    readonly dynamic: Pinned<Scratch> | null,
  ) {}
}

/** What came before the stream, and a hash table over it. */
export class PreparedDictionary implements Value {
  constructor(
    readonly bytes: Pinned<Buf>,
    readonly bucketBits: u32,
    readonly buckets: PreparedDictionaryBuckets,
    readonly offsets: Pinned<Vec<u32>>,
  ) {}
}

export class PreparedDictionaryBuckets implements Value {
  constructor(
    /** The low bits of where each one starts, and of where the last one ends. */
    readonly starts: Pinned<Vec<u16>>,
    readonly groupStarts: Pinned<Vec<u32>>,
  ) {}
}

export class Prices implements Value {
  constructor(
    /** For the description of a prefix code, in percent of what it takes. */
    readonly description: u32,
    /** The same, while the first clusters come together. */
    readonly firstDescription: u32,
    /** For neighbors in different clusters. */
    readonly change: i32,
    /** For more than one cluster. */
    readonly several: i32,
  ) {}
}

export class Query implements Value {
  constructor(
    readonly data: Bytes,
    /** The start of `data`, and what follows it if it is short. */
    readonly eightBytes: u64,
    readonly beforeRingEnd: usize,
    /** One less than the distance of the last byte of the dictionary. */
    readonly endDistance: usize,
    readonly maxDistance: usize,
  ) {}
}

export class Quick implements Value {
  constructor(
    public compressor: QuickCompressor,
    /** The recent input, with padding at both ends. At first, the dictionary comes before it. */
    readonly window: Inline<Pinned<Buf>>,
    public origin: usize,
    public dictionaryEnd: usize,
    public base: u64,
    readonly dictionarySize: usize,
    readonly streamOffset: u32,
    /** Up to which size of the stream the settings are good. */
    public configuredFor: usize,
    /** Offsets in the window. */
    public processed: usize,
    public written: usize,
    /** How much of what counts as written waits to be stored as is, along with what follows if that does not shrink either. */
    public deferred: usize,
    /** A stream that continues another one does not know the context of its first two bytes, and stores them as is. */
    public bytesWithoutContext: usize | null,
  ) {}
}

export class QuickSpare implements Value {
  constructor(
    readonly compressor: Bytes,
    readonly window: Pinned<Buf>,
  ) {}
}

export class Requested implements Value {
  constructor(
    public mode: u32,
    public quality: i32,
    public windowBits: i32,
    public blockBits: i32,
    public disableLiteralContextModeling: boolean,
    public sizeHint: u32,
    public largeWindow: boolean,
    public postfixBits: u32,
    public directCodes: u32,
    public streamOffset: u32,
  ) {}

  moved(): Requested {
    return new Requested(
      this.mode,
      this.quality,
      this.windowBits,
      this.blockBits,
      this.disableLiteralContextModeling,
      this.sizeHint,
      this.largeWindow,
      this.postfixBits,
      this.directCodes,
      this.streamOffset,
    );
  }
}

export class Scratch implements Value {
  constructor(
    /** Only has a capacity. */
    readonly parsing: Inline<Pinned<Buf>>,
    public dynamic: u8,
    readonly codes: Inline<Pinned<DeflateCodes>>,
    public forOneBatch: [Pinned<WindowWindow>, Pinned<Parser>, Pinned<BlockBlock>],
  ) {}
}

export class Settings implements Value {
  constructor(
    readonly tableBits: [u32, u32, u32],
    /** How many bytes each table hashes. */
    readonly grams: [u32, u32, u32],
    public tableCount: u32,
    /** Of the table for what is far back. Zero for none. */
    readonly landmarkBits: u32,
    /** Of the table of the places where matches have ended, or 0. */
    readonly seamBits: u32,
    /** To look only at the positions that stand out among so many on each side. */
    readonly radius: u32,
    /** With less in 4 KiB, it looks at few positions until it finds more. */
    readonly fewMatches: u32,
    /** How many tries of the last distances a success is worth. */
    readonly repeatGain: u32,
    /** The search for words ends if it finds less than one for 16 of these in 4 KiB. */
    readonly wordToll: u32,
    /** The quarters of a bit that an attempt to join matches has to save. */
    readonly joinToll: u32,
    /** Of the largest distance that can be found. */
    readonly positionBits: u32,
    readonly maxBackward: u32,
    /** How far the first word is past the window. */
    readonly firstWord: u32,
    /** For text, for binary data and for short meta-blocks. */
    readonly postfixBits: [u32, u32, u32],
    readonly directCodes: u32,
    readonly distanceSymbols: [u32, u32, u32],
    readonly distanceSymbolBits: [u32, u32, u32],
    /** For literals. */
    readonly maxTrees: u32,
    /** On average, for more than one tree. */
    readonly minInsert: u32,
    /** How many bits it is worth not to build a code. */
    readonly haste: u32,
    /** In hundredths of a bit for each byte, from which a meta-block is stored as is. */
    readonly maxSize: u32,
    /** From 1: short matches are taken as they come, and meta-blocks without contexts are not split. 2: little else is tried. */
    readonly shortcuts: u32,
  ) {}
}

export class Sink implements Value {
  constructor(
    public output: OneShotOutputOutput,
    /** Where the result starts in a `Vec`. */
    public start: usize,
  ) {}
}

/** The numbers from `base` on that `extra_bits` more bits tell apart. */
export class Slot implements Value {
  constructor(
    readonly base: u32,
    readonly extraBits: u32,
  ) {}
}

/** What one encoder leaves to the next, which is at most 3 MiB. The output does not depend on it. */
export class SpareMemory implements Value {
  constructor(
    public quick: QuickSpare,
    public optimal: Pinned<Optimal> | null,
    readonly writer: Inline<Pinned<BitWriter>>,
  ) {}

  moved(): SpareMemory {
    return new SpareMemory(this.quick, this.optimal, this.writer.moved());
  }

  swapWith(this: Pinned<SpareMemory>, other: Pinned<SpareMemory>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  become(this: Pinned<SpareMemory>, other: SpareMemory): void {
    this.quick = other.quick;
    this.optimal = other.optimal;
    this.writer.become(other.writer);
  }
}

export const enum Strategy {
  Default,
  /** No short matches, from level 7 on. */
  Filtered,
  HuffmanOnly,
  /** Only matches at a distance of 1. */
  Rle,
  /** No dynamic blocks. */
  Fixed,
}

/** Most of an alphabet is unused, so loops over the other symbols are short. */
export class SymbolSet implements Value {
  constructor(
    readonly words: Inline<Lasting<u64[]>, 11>,
    readonly wordCount: usize,
  ) {}
}

/** In ascending order. */
export class Symbols implements Value {
  constructor(
    public rest: Lasting<u64[]>,
    public bits: u64,
    public nextBase: usize,
  ) {}
}

/** Symbols of the alphabet of code lengths, with their extra bits at the top. */
export class Tokens implements Value {
  constructor(
    readonly padded: Inline<Bytes, 712>,
    public count: usize,
  ) {}
}

export class TreeBuilder implements Value {
  constructor(
    /** Leaves, then parents, with their counts in the high 32 bits. Low 16 bits of a leaf: `!symbol`. */
    readonly nodes: Inline<Pinned<Vec<u64>>>,
  ) {}

  moved(): TreeBuilder {
    return new TreeBuilder(this.nodes.moved());
  }
}

export class Tuning implements Value {
  constructor(
    readonly sampleLength: usize,
    /** For the samples, if they were all there is. See [`Prices`]. */
    readonly sampleDescription: u32,
    readonly description: u32,
    readonly switchCost: u16,
  ) {}
}

export class Window implements Value {
  constructor(
    readonly bytes: Bytes,
    readonly mask: u32,
  ) {}
}

export class WindowWindow implements Value {
  constructor(
    /** Only as long as it has had to be. */
    readonly bytes: Inline<Pinned<Buf>>,
    /** How far back matches go. */
    public size: u32,
    /** How much of that they leave alone. */
    public margin: u32,
    /** What is in front of it has been parsed. */
    public position: u32,
    /** Of the input. */
    public end: u32,
    /** Below [`Self::START`] once the start of the block has slid out. */
    public blockStart: i64,
    /** What is in front of it is in the tables, or need not be. */
    public hashed: u32,
    public stamp: u32,
  ) {}

  moved(): WindowWindow {
    return new WindowWindow(this.bytes.moved(), this.size, this.margin, this.position, this.end, this.blockStart, this.hashed, this.stamp);
  }

  become(this: Pinned<WindowWindow>, other: WindowWindow): void {
    this.bytes.become(other.bytes);
    this.size = other.size;
    this.margin = other.margin;
    this.position = other.position;
    this.end = other.end;
    this.blockStart = other.blockStart;
    this.hashed = other.hashed;
    this.stamp = other.stamp;
  }
}

export class Windowed implements Value {
  constructor(
    readonly ring: Inline<Pinned<EncoderRingBufferRingBuffer>>,
    readonly dictionary: PreparedDictionary | null,
    /** Once there is something to compress. */
    public optimal: Pinned<Optimal> | null,
    readonly commands: Inline<Pinned<Commands>>,
    readonly trees: Inline<Pinned<TreeBuilder>>,
    /** As they are after the meta-blocks that were written. */
    public writtenDistances: [i32, i32, i32, i32],
    /** How much of the input has commands. */
    public processed: u64,
    /** How much of the input is in meta-blocks. */
    public written: u64,
    /** The last one first. */
    readonly lastWrittenBytes: Inline<Bytes, 2>,
    public positionsWrapped: boolean,
    /** A stream that continues another one does not know the context of its first two bytes, and stores them as is. */
    public bytesWithoutContext: usize | null,
  ) {}
}

/** What the output so far is. */
export const enum Written {
  /** Memory was refused. */
  Nothing,
  Part,
  /** Enough for all of the input so far. */
  Flushed,
  Whole,
}

export const enum ZlibErrorErrorKind {
  Damaged,
  /** Not the one that the stream asks for. */
  WrongDictionary,
  InvalidParameter,
  /** The stream is not at a point where the call makes sense. */
  InvalidState,
  InputAfterFinish,
  /** For what the types allow and the code rules out. */
  Internal,
  Alloc,
}
export type ZlibErrorError =
  | { readonly kind: ZlibErrorErrorKind.Damaged }
  | { readonly kind: ZlibErrorErrorKind.WrongDictionary }
  | { readonly kind: ZlibErrorErrorKind.InvalidParameter }
  | { readonly kind: ZlibErrorErrorKind.InvalidState }
  | { readonly kind: ZlibErrorErrorKind.InputAfterFinish }
  | { readonly kind: ZlibErrorErrorKind.Internal }
  | { readonly kind: ZlibErrorErrorKind.Alloc };

export class ThrownAccessError {
  constructor(readonly error: true) {}
}

export class ThrownAllocError {
  constructor(readonly error: true) {}
}

export class ThrownAllocError_2 {
  constructor(readonly error: true) {}
}

export class ThrownDeflateErrorError {
  constructor(readonly error: DeflateErrorError) {}
}

export class ThrownEncodeError {
  constructor(readonly error: EncodeError) {}
}

export class ThrownVecU32 {
  constructor(readonly error: Pinned<Vec<u32>>) {}
}

export class ThrownZlibErrorError {
  constructor(readonly error: ZlibErrorError) {}
}
