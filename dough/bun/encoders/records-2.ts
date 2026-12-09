// Made by tools/from-rust/bun.sh.
import { copyOver, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Paths } from "../highway/optimal/parser.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import {
  BitWriter,
  Block,
  BlockBlock,
  BlockSplit,
  BorrowedBufU8,
  BrotliRung,
  BrotliSums,
  CommandCommand,
  Costs,
  DeflateTable,
  DistanceParams,
} from "./records.ts";
import type { Effort } from "./records.ts";
import { PreparedDictionary, Quick, Requested, Scratch, SpareMemory, Strategy, Window, WindowWindow, Windowed } from "./records-3.ts";

export const enum EncodeError {
  /** The state of the stream does not allow it. */
  InvalidOperation,
  OutOfMemory,
}

export const enum EncodeStatus {
  Done,
  /** Repeat the operation, with what is left of the input. */
  NeedsOutput,
}

export class Encoder implements Value {
  constructor(
    readonly requested: Inline<Pinned<Requested>>,
    /** Until the stream starts. */
    readonly dictionary: Inline<Pinned<Buf>>,
    readonly spare: Inline<Pinned<SpareMemory>>,
    public stream: Pinned<EncoderStream> | null,
  ) {}
}

/** The recent input. A copy of the start follows the end, so that a block can be read without wrapping. */
export class EncoderRingBufferRingBuffer implements Value {
  constructor(
    readonly bytes: Inline<Pinned<Buf>>,
    readonly size: usize,
    readonly tailSize: usize,
    public received: u64,
  ) {}

  moved(): EncoderRingBufferRingBuffer {
    return new EncoderRingBufferRingBuffer(this.bytes.moved(), this.size, this.tailSize, this.received);
  }
}

export const enum EncoderStateKind {
  Processing,
  Flushing,
  Finished,
  BeforeMetadata,
  InMetadata,
  OutOfMemory,
}
export type EncoderState =
  | { readonly kind: EncoderStateKind.Processing }
  | { readonly kind: EncoderStateKind.Flushing }
  | { readonly kind: EncoderStateKind.Finished }
  | { readonly kind: EncoderStateKind.BeforeMetadata; readonly size: usize }
  | { readonly kind: EncoderStateKind.InMetadata; readonly left: usize }
  | { readonly kind: EncoderStateKind.OutOfMemory };

export class EncoderStream implements Value {
  constructor(
    readonly params: Inline<Pinned<Params>>,
    public state: EncoderState,
    public method: Method,
    readonly writer: Inline<Pinned<BitWriter>>,
    /** How many of the bytes in `writer` the caller has. */
    public delivered: usize,
    /** Where the stream header ends. It waits until something follows it. */
    public loneHeader: usize | null,
  ) {}
}

export class Entry implements Value {
  constructor(
    readonly symbol: u32,
    readonly count: u32,
  ) {}

  withSymbol(value: u32): Entry {
    return new Entry(value, this.count);
  }

  withCount(value: u32): Entry {
    return new Entry(this.symbol, value);
  }
}

/** About what the symbols of a block take, in 256ths of a bit. */
export class Estimate implements Value {
  constructor(
    readonly literals: u32,
    readonly highBytes: u32,
    readonly matches: u32,
    readonly shortestMatches: u32,
    /** Short or near ones, which samples miss. */
    readonly elusiveMatches: u32,
    readonly literalCost: u32,
    /** Without the extra bits. */
    readonly matchCost: u32,
    readonly headerCost: u32,
  ) {}
}

export class Extent implements Value {
  constructor(
    readonly len: u32,
    readonly candidates: u32,
  ) {}

  withLen(value: u32): Extent {
    return new Extent(value, this.candidates);
  }

  withCandidates(value: u32): Extent {
    return new Extent(this.len, value);
  }
}

export class Finder implements Value {
  constructor(
    readonly rungs: Inline<Lasting<Pinned<BrotliRung>[]>, 7>,
    public count: usize,
    public lengthsForText: [u32, u32],
    public positionBits: u32,
    /** The tables are for two to the power of this many positions. */
    public roomBits: u32,
    public noted: usize,
    readonly tables: Inline<Pinned<Vec<u64>>>,
  ) {}

  moved(): Finder {
    return new Finder(
      this.rungs.map(x => pinned(x.copy())).slice(),
      this.count,
      this.lengthsForText,
      this.positionBits,
      this.roomBits,
      this.noted,
      this.tables.moved(),
    );
  }
}

/** From the weakest to the strongest. */
export const enum Flush {
  None,
  /** Ends the block. Up to 7 bits of it are held back. */
  Block,
  /** Adds an empty fixed block, which is enough for all of the input to be inflated. */
  Partial,
  /** Adds an empty stored block, which ends at a byte boundary with `00 00 ff ff`. */
  Sync,
  /** The same, and what follows does not refer to anything in front of it. */
  Full,
  Finish,
}

export class Grams implements Value {
  constructor(
    /** 0 until it has been chosen. */
    public shortest: u8,
    public needsLonger: boolean,
    public gotLonger: boolean,
    /** So many batches from the last change to the next, unless 3 has been tried in vain. */
    public patience: u8,
    public batches: u32,
    /** Since then, with more weight on the latest. */
    public candidates: u32,
    public matches: u32,
    public shortMatches: u32,
  ) {}

  become(this: Pinned<Grams>, other: Grams): void {
    this.shortest = other.shortest;
    this.needsLonger = other.needsLonger;
    this.gotLonger = other.gotLonger;
    this.patience = other.patience;
    this.batches = other.batches;
    this.candidates = other.candidates;
    this.matches = other.matches;
    this.shortMatches = other.shortMatches;
  }

  copy(): Grams {
    return new Grams(
      this.shortest,
      this.needsLonger,
      this.gotLonger,
      this.patience,
      this.batches,
      this.candidates,
      this.matches,
      this.shortMatches,
    );
  }

  moved(): Grams {
    return new Grams(
      this.shortest,
      this.needsLonger,
      this.gotLonger,
      this.patience,
      this.batches,
      this.candidates,
      this.matches,
      this.shortMatches,
    );
  }
}

export class Group implements Value {
  constructor(
    readonly sums: Inline<Pinned<BrotliSums>>,
    readonly costs: Inline<Lasting<i32[]>, 8>,
    readonly triedSums: Inline<Pinned<BrotliSums>>,
    readonly triedCosts: Inline<Lasting<i32[]>, 8>,
    readonly mostFrequent: Inline<Lasting<u32[]>, 8>,
  ) {}

  copy(): Group {
    return new Group(this.sums.copy(), this.costs.slice(), this.triedSums.copy(), this.triedCosts.slice(), this.mostFrequent.slice());
  }
}

/** How many of 1000 commands have each code. For another distance, and for the last one. */
export class Guess implements Value {
  constructor(
    readonly inserts: Inline<Lasting<u16[]>, 48>,
    readonly copies: Inline<Lasting<u16[]>, 48>,
    readonly shortCodes: Inline<Lasting<u16[]>, 16>,
  ) {}
}

/** The piece of input that is turned into commands in one go. */
export class InputBlock implements Value {
  constructor(
    readonly window: Window,
    public position: usize,
    readonly length: usize,
    readonly isLast: boolean,
    readonly params: Pinned<Params>,
    readonly dictionary: PreparedDictionary | null,
    readonly maxBackwardDistance: usize,
    readonly dictionarySize: usize,
  ) {}
}

/** The buffers of one call. */
export class Io implements Value {
  constructor(
    public input: Bytes,
    public out: Pinned<BorrowedBufU8>,
  ) {}
}

/** Histograms without their zeros. */
export class Items implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<Entry>>>,
    readonly ends: Inline<Pinned<Vec<u32>>>,
  ) {}
}

/** A symbol for the values in `base..base + (1 << extra_bits)`. */
export class LengthCode implements Value {
  constructor(
    readonly base: u16,
    readonly extraBits: u8,
  ) {}
}

/** The code lengths of an alphabet, and zeros after them. */
export class Lengths implements Value {
  constructor(
    readonly padded: Inline<Bytes, 705>,
    readonly symbols: usize,
  ) {}
}

/** For the number of clusters. */
export class Limit implements Value {
  constructor(
    readonly usual: usize,
    /** In sixteenths of what a cluster costs, for those above the usual number. */
    readonly surcharge: i32,
    readonly max: usize,
  ) {}
}

/** From each of the latest positions to what the tables had for it. */
export class Links implements Value {
  constructor(
    readonly ring: Inline<Pinned<Vec<u16>>>,
    /** With the stamp. */
    public end: u32,
    public len: u32,
    public didPay: boolean,
  ) {}

  moved(): Links {
    return new Links(this.ring.moved(), this.end, this.len, this.didPay);
  }

  become(this: Pinned<Links>, other: Links): void {
    this.ring.become(other.ring);
    this.end = other.end;
    this.len = other.len;
    this.didPay = other.didPay;
  }
}

/** The literals of a meta-block, each with a number above its 8 bits. */
export class Literals implements Value {
  constructor(readonly padded: Inline<Pinned<Vec<u16>>>) {}

  moved(): Literals {
    return new Literals(this.padded.moved());
  }
}

export class LocalKeyCellOptionBoxScratch implements Value {
  constructor(
    public value: Pinned<Scratch> | null | undefined,
    readonly init: () => Pinned<Scratch> | null,
  ) {}
}

export class Meaning implements Value {
  constructor(
    readonly insertBase: u16,
    readonly copyBase: u16,
    readonly insertExtraBits: u8,
    readonly copyExtraBits: u8,
    readonly distanceContext: u8,
  ) {}
}

export class MetaBlock implements Value {
  constructor(
    /** With the number of their histogram. */
    readonly literals: Inline<Pinned<Literals>>,
    readonly literalSplit: BlockSplit,
    readonly commandSplit: BlockSplit,
    readonly distanceSplit: BlockSplit,
    readonly literalContextMap: Inline<Pinned<Vec<u32>>>,
    readonly distanceContextMap: Inline<Pinned<Vec<u32>>>,
    readonly literalHistograms: Inline<Pinned<Vec<u32>>>,
    readonly commandHistograms: Inline<Pinned<Vec<u32>>>,
    readonly distanceHistograms: Inline<Pinned<Vec<u32>>>,
    readonly distanceParams: DistanceParams,
  ) {}
}

export const enum MetaBlockKind {
  Compressed,
  LastCompressed,
  Uncompressed,
}

/** The input that a meta-block covers. */
export class MetaBlockSource implements Value {
  constructor(
    readonly window: Window,
    readonly start: usize,
    readonly length: usize,
    readonly literalCount: usize,
    /** The bytes before the start, the last one first. */
    readonly before: Inline<Bytes, 2>,
  ) {}
}

export const enum MethodKind {
  Quick,
  Windowed,
}
export type Method =
  | { readonly kind: MethodKind.Quick; readonly value: Pinned<Quick> }
  | { readonly kind: MethodKind.Windowed; readonly value: Pinned<Windowed> };

/** Memory that is kept from one input to the next. */
export class OneShotCompressor implements Value {
  constructor(
    readonly window: Inline<Pinned<WindowWindow>>,
    readonly parser: Inline<Pinned<Parser>>,
    readonly block: Inline<Pinned<BlockBlock>>,
  ) {}
}

export const enum OneShotOutputOutputKind {
  /** What follows the result may be overwritten too. */
  Slice,
  /** Appends at most `limit` bytes, and none on failure. It only reallocates if they do not fit. */
  Vec,
}
export type OneShotOutputOutput =
  | { readonly kind: OneShotOutputOutputKind.Slice; readonly value: Bytes }
  | { readonly kind: OneShotOutputOutputKind.Vec; readonly vec: Pinned<Buf>; readonly limit: usize };

export const enum Operation {
  Process,
  /** Makes the output so far enough to decode the input so far. */
  Flush,
  Finish,
  /** The input is for decoders to skip. */
  EmitMetadata,
}

export class Optimal implements Value {
  constructor(
    readonly finder: Inline<Pinned<Finder>>,
    readonly paths: Paths,
    public isText: boolean,
    public lessons: u32,
    readonly room: Inline<Pinned<Vec<CommandCommand>>>,
  ) {}
}

export class Options implements Value {
  constructor(
    readonly level: u8,
    readonly strategy: Strategy,
    /** 9 to 15, or 8 in a zlib container, which is taken for 9. */
    readonly windowBits: u8,
    /** 1 to 9. Below 8, fewer batches of 8 KiB make a block, and stored blocks are shorter. */
    readonly memoryLevel: u8,
  ) {}
}

export class Params implements Value {
  constructor(
    public quality: u32,
    readonly windowBits: u32,
    readonly blockBits: u32,
    readonly streamOffset: usize,
    public sizeHint: usize,
    readonly disableLiteralContextModeling: boolean,
    readonly largeWindow: boolean,
    readonly distance: DistanceParams,
  ) {}

  copy(): Params {
    return new Params(
      this.quality,
      this.windowBits,
      this.blockBits,
      this.streamOffset,
      this.sizeHint,
      this.disableLiteralContextModeling,
      this.largeWindow,
      this.distance,
    );
  }

  moved(): Params {
    return new Params(
      this.quality,
      this.windowBits,
      this.blockBits,
      this.streamOffset,
      this.sizeHint,
      this.disableLiteralContextModeling,
      this.largeWindow,
      this.distance,
    );
  }
}

export class Parsed implements Value {
  constructor(
    /** Up to which there are tokens. */
    readonly position: u32,
    /** How many matches there were to choose from. */
    readonly candidates: u32,
    /** Of the match to be continued, or 0. */
    readonly runDistance: u32,
    readonly isLinked: boolean,
    readonly didLinksPay: boolean,
  ) {}
}

export class Parser implements Value {
  constructor(
    /** The last are used. */
    readonly tables: Inline<Lasting<Pinned<DeflateTable>[]>, 7>,
    /** Only has a capacity. */
    readonly ladder: Inline<Pinned<Buf>>,
    readonly links: Inline<Pinned<Links>>,
    readonly grams: Inline<Pinned<Grams>>,
    /** When the input ends there, it tells more about them. */
    public nextLook: u32,
    /** The length of the shortest gram that followed from the last look. */
    public looks: u8,
    public prices: ParserPrices,
    /** With what they were made from. */
    public costs: [ParserPrices, u8, Pinned<Costs>] | null,
    /** In the last batch. */
    public wereMatchesRare: boolean,
    public wereMatchesLong: boolean,
    public wereTokensRare: boolean,
    public wereTokensFew: boolean,
    public bytesPerToken: u32,
    /** So many batches from now on, and the last time. */
    public withoutLinks: [u8, u8],
    public wereLiteralsCommon: boolean,
    public wereLiteralsDear: boolean,
    /** Counts the batches that might have been sampled. */
    public hastyBatches: u8,
    /** In 256ths of the last batch that was. */
    public sampledLiterals: u32,
    /** There, samples miss little. */
    public isText: boolean,
    public wereMatchesShort: boolean,
    /** In the last batch that was not sampled. */
    public wouldSamplesDo: boolean,
    /** So much input has been in blocks that were too short to learn from. */
    public unlearned: u32,
    public pricePerByte: u16 | null,
    /** Of a match that went as far as there was input, or 0. */
    public runDistance: u32,
    /** The last batch, if it was a block of its own that ended with the input. */
    public flushed: Extent | null,
    public collected: Extent,
  ) {}

  moved(): Parser {
    return new Parser(
      this.tables.slice(),
      this.ladder.moved(),
      this.links.moved(),
      this.grams.copy(),
      this.nextLook,
      this.looks,
      this.prices,
      this.costs,
      this.wereMatchesRare,
      this.wereMatchesLong,
      this.wereTokensRare,
      this.wereTokensFew,
      this.bytesPerToken,
      this.withoutLinks,
      this.wereLiteralsCommon,
      this.wereLiteralsDear,
      this.hastyBatches,
      this.sampledLiterals,
      this.isText,
      this.wereMatchesShort,
      this.wouldSamplesDo,
      this.unlearned,
      this.pricePerByte,
      this.runDistance,
      this.flushed,
      this.collected,
    );
  }

  become(this: Pinned<Parser>, other: Parser): void {
    copyOver(this.tables, 0, other.tables);
    this.ladder.become(other.ladder);
    this.links.become(other.links);
    this.grams.become(other.grams);
    this.nextLook = other.nextLook;
    this.looks = other.looks;
    this.prices = other.prices;
    this.costs = other.costs;
    this.wereMatchesRare = other.wereMatchesRare;
    this.wereMatchesLong = other.wereMatchesLong;
    this.wereTokensRare = other.wereTokensRare;
    this.wereTokensFew = other.wereTokensFew;
    this.bytesPerToken = other.bytesPerToken;
    this.withoutLinks = other.withoutLinks;
    this.wereLiteralsCommon = other.wereLiteralsCommon;
    this.wereLiteralsDear = other.wereLiteralsDear;
    this.hastyBatches = other.hastyBatches;
    this.sampledLiterals = other.sampledLiterals;
    this.isText = other.isText;
    this.wereMatchesShort = other.wereMatchesShort;
    this.wouldSamplesDo = other.wouldSamplesDo;
    this.unlearned = other.unlearned;
    this.pricePerByte = other.pricePerByte;
    this.runDistance = other.runDistance;
    this.flushed = other.flushed;
    this.collected = other.collected;
  }

  swapWith(this: Pinned<Parser>, other: Pinned<Parser>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }
}

export const enum ParserMethodKind {
  Literals,
  /** Only matches at a distance of 1. */
  Runs,
  Matches,
}
export type ParserMethod =
  | { readonly kind: ParserMethodKind.Literals }
  | { readonly kind: ParserMethodKind.Runs }
  | { readonly kind: ParserMethodKind.Matches; readonly effort: Effort; readonly minLen: u8 };

/** In sixteenths of a bit. */
export class ParserPrices implements Value {
  constructor(
    readonly ofLiteral: u32,
    /** Without the extra bits. */
    readonly ofMatch: u32,
  ) {}

  withOfLiteral(value: u32): ParserPrices {
    return new ParserPrices(value, this.ofMatch);
  }
}
