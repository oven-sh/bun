"use dough";
// From brotli/encoder/{mod,params}.rs
import { u64 } from "dough";
import { Effort } from "../lz/habits.ts";
import { Output } from "../lz/output.ts";
import { WINDOW_GAP } from "./format.ts";
import { BrotliPacker } from "./packer.ts";

export const enum Operation {
  Process,
  Flush,
  Finish,
  EmitMetadata,
}

const enum State {
  Idle,
  Processing,
  Flushing,
  Finished,
  BeforeMetadata,
  InMetadata,
}

const enum Key {
  Quality = 1,
  WindowBits = 2,
  DisableContexts = 4,
  LargeWindow = 6,
  StreamOffset = 9,
}

const EFFORTS = [
  Effort.Lowest,
  Effort.Lowest,
  Effort.Lower,
  Effort.Hasty,
  Effort.Hasty,
  Effort.Medium,
  Effort.Medium,
  Effort.High,
  Effort.High,
];
const CHUNK = 1 << 18;
/** Matches are not looked for further back. */
const MOST_REACH = 1 << 23;
const MOST_KEPT = 1 << 20;
const UNKNOWN_DISTANCE = (1 << 25) - 1;
let scratch = new Output();

export class Encoder implements Alone {
  /** How much of the input has been used, and where the output ends */
  read: usize = 0;
  written: usize = 0;
  private quality: int = 11;
  private windowBits: int = 22;
  private hasContexts = true;
  private isLarge = false;
  private offset: u32 = 0;
  private state: State = State.Idle;
  private metadata: int = 0;
  /** A stream that continues another one does not know the context of its first bytes. */
  private unknown: int = 0;
  private readonly packer = new BrotliPacker();
  private readonly pending = new Output();
  private handedOut: usize = 0;
  private hasOnlyHeader = false;

  constructor(private readonly dictionary: Uint8Array) {}

  /** `key` is a `BROTLI_PARAM_*`. */
  set(key: u32, value: u32): boolean {
    if (this.state !== State.Idle || key > Key.StreamOffset) return false;
    if (key === Key.Quality) this.quality = Math.min(Math.max(value | 0, 0), 11);
    if (key === Key.WindowBits) this.windowBits = value | 0;
    if (key === Key.DisableContexts) this.hasContexts = value === 0;
    if (key === Key.LargeWindow) this.isLarge = value !== 0;
    if (key === Key.StreamOffset) this.offset = value;
    return key === Key.DisableContexts ? value <= 1 : key !== Key.StreamOffset || value <= 1 << 30;
  }

  /** It gives back its memory. */
  free(): void {
    this.packer.reset();
  }

  /** `size` is at least that of the input. */
  private begin(out: Output, size: int): void {
    const { packer, quality } = this;
    const isLarge = this.isLarge && quality > 2;
    const asked = Math.min(Math.max(this.windowBits, 10), isLarge ? 30 : 24);
    const bits = quality < 2 && this.offset === 0 ? Math.max(asked, 18) : asked;
    const dictionary = this.dictionary.subarray(0, quality < 2 ? 0 : this.dictionary.length);
    packer.reach = 1 << bits;
    packer.window.size =
      Math.max(Math.min(packer.reach - WINDOW_GAP + dictionary.length, MOST_REACH, size + dictionary.length + 2), 256) >>> 0;
    packer.effort = quality < 9 ? EFFORTS[quality] : quality < 10 ? Effort.Highest : Effort.Thorough;
    packer.mostTrees = !this.hasContexts || quality < 4 ? 1 : quality < 10 ? 8 : 16;
    packer.depth = quality > 10 ? 1 : 0;
    packer.usesWords = !isLarge && this.offset === 0;
    packer.distanceWidth = isLarge ? 8 : 6;
    packer.repeats = this.offset === 0 ? [4, 11, 15, 16] : [UNKNOWN_DISTANCE, UNKNOWN_DISTANCE, UNKNOWN_DISTANCE, 0];
    if (dictionary.length > 0 && this.offset === 0) packer.startWith(dictionary);
    this.unknown = this.offset === 0 ? 0 : 2;
    this.state = State.Processing;
    if (this.offset !== 0) return;
    if (isLarge) packer.put(out, u64((bits << 8) | 0x11), 14);
    else if (bits === 16) packer.put(out, 0n, 1);
    else if (bits > 17) packer.put(out, u64(((bits - 17) << 1) | 1), 4);
    else packer.put(out, bits === 17 ? 1n : u64(((bits - 8) << 4) | 1), 7);
  }

  private get room(): int {
    return (this.unknown || CHUNK) - this.packer.window.ahead;
  }

  private take(input: Uint8Array): usize {
    const window = this.packer.window;
    if (window.room === 0 && window.ahead === 0) this.packer.slide();
    return window.add(input.subarray(0, this.room));
  }

  private get isFull(): boolean {
    return this.room === 0 || this.packer.window.room === 0;
  }

  private putBlocks(out: Output, isLast: boolean): void {
    const packer = this.packer;
    const { bytes, position, end } = packer.window;
    if (end > position && this.unknown === 0) packer.pack(out, isLast);
    else {
      if (end > position) packer.store(out, bytes.subarray(position, end));
      if (isLast) packer.putEnd(out);
      this.unknown = Math.max(this.unknown - (end - position), 0);
      packer.start = packer.window.position = end;
    }
    if (!isLast) return;
    packer.align(out);
    packer.reset();
    this.state = State.Finished;
  }

  /** Adds a whole stream */
  packInto(input: Uint8Array, out: Output): void {
    this.begin(out, input.length);
    for (let read = 0; this.state !== State.Finished; this.putBlocks(out, read === input.length)) read += this.take(input.subarray(read));
  }

  /** The same, which is good until the next time */
  pack(input: Uint8Array): View<Uint8Array> {
    if (scratch.bytes.length > MOST_KEPT) scratch = new Output();
    scratch.length = 0;
    this.packInto(input, scratch);
    return scratch.bytes.subarray(0, scratch.length);
  }

  private putMetadataHeader(length: int): void {
    const bytes = length === 0 ? 0 : length <= 1 << 8 ? 1 : length <= 1 << 16 ? 2 : 3;
    this.packer.put(this.pending, u64(6 | (bytes << 4) | (Math.max(length - 1, 0) << 6)), 6 + 8 * bytes);
    this.packer.align(this.pending);
  }

  /** Whether nothing is left */
  private handOut(out: Uint8Array): boolean {
    if (this.hasOnlyHeader) return true;
    const part = this.pending.bytes.subarray(this.handedOut, Math.min(this.pending.length, this.handedOut + out.length - this.written));
    out.set(part, this.written);
    this.written += part.length;
    this.handedOut += part.length;
    if (this.handedOut < this.pending.length) return false;
    this.pending.length = this.handedOut = 0;
    return true;
  }

  private allows(operation: Operation, length: int): boolean {
    if (operation !== Operation.EmitMetadata) return this.state === State.Processing || (this.state < State.BeforeMetadata && length === 0);
    if (this.state !== State.Processing) return this.state >= State.BeforeMetadata && this.metadata === length;
    if (length > 1 << 24) return false;
    this.state = State.BeforeMetadata;
    this.metadata = length;
    return true;
  }

  /** As far as it gets. Whether the operation is allowed */
  run(input: Uint8Array, out: Uint8Array, operation: Operation): boolean {
    this.read = this.written = 0;
    if (this.state === State.Idle) {
      this.begin(this.pending, operation === Operation.Finish ? input.length : MOST_REACH);
      this.hasOnlyHeader = true;
    }
    if (!this.allows(operation, input.length)) return false;
    for (;;) {
      if (this.state === State.Processing) this.read += this.take(input.subarray(this.read));
      if (!this.handOut(out) || this.state === State.Finished) return true;
      if (this.state === State.Processing) {
        const waits = this.quality < 2 ? this.packer.window.ahead === 0 : !this.isFull;
        if (waits && operation === Operation.Process) return true;
        const isAll = this.read === input.length;
        this.hasOnlyHeader &&= this.packer.window.ahead === 0 && operation === Operation.Flush && this.packer.isAligned;
        this.putBlocks(this.pending, isAll && operation === Operation.Finish);
        if (isAll && operation === Operation.Flush) this.state = State.Flushing;
      } else if (this.state === State.Flushing) {
        if (!this.packer.isAligned) this.putMetadataHeader(0);
        else {
          this.state = State.Processing;
          if (operation === Operation.Flush) return true;
        }
      } else if (this.state === State.BeforeMetadata) {
        this.hasOnlyHeader = false;
        this.putBlocks(this.pending, false);
        this.putMetadataHeader(this.metadata);
        this.state = State.InMetadata;
      } else {
        const part = input.subarray(0, out.length - this.written);
        out.set(part, this.written);
        this.written += this.read = part.length;
        if ((this.metadata -= part.length) === 0) this.state = State.Processing;
        return true;
      }
    }
  }
}
