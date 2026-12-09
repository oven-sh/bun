"use dough";
// From runtime/node/zlib/NativeZlib.rs
import { widenedBytes } from "dough";
import { Context, Mode } from "../lz/context.ts";
import { NOTHING } from "../lz/staging.ts";
import { Container, Deflater, Flush, Status, Strategy } from "./deflater.ts";
import { announcedSize, Members, Result, Unpacker, Wrapping } from "./unpack.ts";

export const enum Setting {
  WindowBits,
  Level,
  MemoryLevel,
  Strategy,
}

export class ZlibContext extends Context {
  private readonly settings: Inline<Int32Array, 4> = new Int32Array(4);
  private deflater: Deflater | null = null;
  private unpacker: Unpacker | null = null;
  private dictionary: Uint8Array = new Uint8Array(0);
  private idBytes: int = 0;
  /** Small writes are compressed together. */
  private aside: Lasting<Uint8Array> = NOTHING;
  private putAside: usize = 0;
  private readAside: usize = 0;
  private takesNext = false;
  private wasInterrupted = false;
  private hasEnded = false;

  constructor(private mode: Mode) {
    super();
  }

  get isEncoder(): boolean {
    return this.mode === Mode.Deflate || this.mode === Mode.Gzip || this.mode === Mode.DeflateRaw;
  }

  get quickLength(): int {
    return !this.isEncoder ? 6144 : this.settings[Setting.Level] >= 7 ? 2048 : 4096;
  }

  get isSpent(): boolean {
    return this.hasEnded && this.dictionary.length === 0 && this.deflater?.givesBackAtEnd !== false;
  }

  stepAside(): void {
    this.unpacker?.wait();
  }

  get mostFlush(): int {
    return Flush.Block;
  }

  get lastFlush(): int {
    return Flush.Finish;
  }

  set(key: u32, value: i32): boolean {
    this.settings[key & 3] = value;
    return true;
  }

  init(dictionary: Uint8Array): boolean {
    this.free();
    if (dictionary.length > 0) this.dictionary = dictionary.slice();
    return true;
  }

  start(): boolean {
    const mode = this.mode;
    const [bits, level, memoryLevel, strategy] = [this.settings[0], this.settings[1], this.settings[2], this.settings[3]];
    if (!this.isEncoder) {
      if (bits !== 0 && (bits < 8 || bits > 15)) return false;
      const wrapping = mode === Mode.Inflate ? Wrapping.Zlib : mode === Mode.Gunzip ? Wrapping.Gzip : Wrapping.Either;
      this.unpacker = new Unpacker(
        mode === Mode.InflateRaw && bits !== 0 ? Wrapping.Raw : mode === Mode.InflateRaw ? Wrapping.Zlib : wrapping,
        bits,
      );
      this.unpacker.isExact = true;
    } else {
      const windowBits = bits === 8 && mode === Mode.Deflate ? 9 : bits;
      if (windowBits < 9 || windowBits > 15 || level < -1 || level > 9 || memoryLevel < 1 || memoryLevel > 9) return false;
      if (strategy < 0 || strategy > Strategy.Fixed) return false;
      const container = mode === Mode.Deflate ? Container.Zlib : mode === Mode.Gzip ? Container.Gzip : Container.Raw;
      this.deflater = new Deflater(container, windowBits, memoryLevel, level < 0 ? 6 : level, strategy as Strategy);
    }
    this.useDictionary();
    return true;
  }

  private useDictionary(): void {
    if (this.dictionary.length === 0) return;
    if (this.mode !== Mode.Gzip) this.deflater?.setDictionary(this.dictionary);
    if (this.mode === Mode.InflateRaw) this.unpacker?.setDictionary(this.dictionary);
  }

  private streamError(message: string): false {
    return this.fail(message, -2, "Z_STREAM_ERROR");
  }

  allows(level: i32, strategy: i32): boolean {
    if (this.mode !== Mode.Deflate && this.mode !== Mode.DeflateRaw) return true;
    return (level >= -1 && level <= 9 && strategy >= 0 && strategy <= Strategy.Fixed) || this.streamError("Failed to set parameters");
  }

  change(level: i32, strategy: i32): boolean {
    if (this.mode !== Mode.Deflate && this.mode !== Mode.DeflateRaw) return true;
    const deflater = this.deflater;
    if (deflater === null) return this.streamError("Failed to set parameters");
    if (!this.allows(level, strategy)) return false;
    if (this.putAside > 0 && deflater.changesMethod(level < 0 ? 6 : level, strategy as Strategy)) return true;
    const status = deflater.setParameters(level < 0 ? 6 : level, strategy as Strategy);
    if (status === Status.NeedsInput) this.settings[Setting.Level] = level;
    return status !== Status.InvalidState || this.streamError("stream error");
  }

  private detectGzip(input: Uint8Array): void {
    for (let i = 0; i < input.length && this.mode === Mode.Unzip; i++) {
      if (input[i] !== (this.idBytes++ === 0 ? 31 : 139)) this.mode = Mode.Inflate;
      else if (this.idBytes === 2) this.mode = Mode.Gunzip;
    }
  }

  private inflate(unpacker: Unpacker, input: Uint8Array, out: Uint8Array, flush: int): boolean {
    unpacker.read = unpacker.written = 0;
    unpacker.members = this.mode === Mode.Gunzip ? Members.AllButPadding : Members.None;
    for (let givesDictionary = this.mode !== Mode.InflateRaw; ;) {
      const result = unpacker.run(input, out, flush === Flush.Block);
      this.read = unpacker.read;
      this.written = unpacker.written;
      if (result === Result.BadData) return this.fail(unpacker.problem, -3, "Z_DATA_ERROR");
      if (result === Result.NeedsDictionary) {
        if (this.dictionary.length === 0) return this.fail("Missing dictionary", 2, "Z_NEED_DICT");
        if (!givesDictionary || !unpacker.setDictionary(this.dictionary)) return this.fail("Bad dictionary", 2, "Z_NEED_DICT");
      } else if (result === Result.Ended && unpacker.hasMember(input)) {
        unpacker.reset();
        givesDictionary = false;
      } else {
        this.hasEnded = result === Result.Ended;
        if (this.hasEnded) unpacker.letGo();
        return result !== Result.NeedsInput || flush !== Flush.Finish || this.written === out.length || this.endsEarly();
      }
    }
  }

  private get mostAside(): u16 {
    return 1 << Math.min(this.settings[Setting.WindowBits], this.settings[Setting.MemoryLevel] + 7, 15);
  }

  get roomAside(): int {
    return this.deflater !== null && this.canDoAll(0) && this.readAside === 0 && !this.wasInterrupted ? this.mostAside - this.putAside : 0;
  }

  mayPutAside(length: int, flush: int): void {
    this.takesNext = flush === 0 && length !== 0 && length <= this.roomAside;
  }

  private forgetAside(): void {
    this.putAside = this.readAside = 0;
    this.hasEnded = false;
  }

  private deflate(deflater: Deflater, input: Uint8Array, out: Uint8Array, flush: Flush): Status {
    const takes = this.takesNext;
    this.takesNext = false;
    this.read = this.written = 0;
    if (takes) {
      const status = deflater.run(input.subarray(0, 0), out, flush);
      this.written = deflater.written;
      if (status !== Status.NeedsInput) return status;
      const end = this.putAside + input.length;
      if (this.aside.length < end) this.aside = widenedBytes(this.aside.subarray(0, this.putAside), Math.min(2 * end, this.mostAside));
      this.aside.set(input, this.putAside);
      this.putAside += input.length;
      this.read = input.length;
      return status;
    }
    if (this.putAside > 0) {
      const left = this.aside.subarray(this.readAside, this.putAside);
      const status = deflater.run(left, out, input.length === 0 ? flush : Flush.None);
      this.written = deflater.written;
      this.readAside += deflater.read;
      if (status > Status.Ended || this.readAside < this.putAside) return status;
      this.forgetAside();
      if (input.length === 0) return status;
    }
    const status = deflater.run(input, out.subarray(this.written), flush);
    this.read = deflater.read;
    this.written += deflater.written;
    return status;
  }

  work(input: Uint8Array, out: Uint8Array, flush: int): boolean {
    const { deflater, unpacker } = this;
    this.hasEnded = false;
    this.detectGzip(input);
    if (unpacker !== null) return this.inflate(unpacker, input, out, flush);
    if (deflater === null) return this.streamError("Zlib error");
    const status = this.deflate(deflater, input, out, flush as Flush);
    this.wasInterrupted = this.written === out.length && this.read < input.length;
    this.hasEnded = status === Status.Ended;
    if (this.hasEnded) this.aside = NOTHING;
    if (status === Status.InvalidState) return this.streamError("stream error");
    return status !== Status.InputAfterFinish || this.fail("buffer error", -5, "Z_BUF_ERROR");
  }

  canDoAll(length: int): boolean {
    const bits = this.settings[Setting.WindowBits];
    return this.isEncoder ? this.settings[Setting.Level] !== 0 : bits === 0 || bits === 15;
  }

  announcedLength(input: Uint8Array): int {
    return this.mode === Mode.Gunzip || this.mode === Mode.Unzip ? announcedSize(input) : 0;
  }

  all(input: Uint8Array, most: int): Uint8Array | null {
    const { deflater, unpacker } = this;
    this.read = input.length;
    if (deflater !== null) return deflater.pack(input, Flush.Finish).slice();
    if (unpacker === null) return null;
    const isGzip = (this.mode === Mode.Gunzip || this.mode === Mode.Unzip) && input.length > 1 && input[0] === 31 && input[1] === 139;
    unpacker.members = isGzip ? Members.AllButPadding : Members.None;
    unpacker.keepsToWindow = this.settings[Setting.WindowBits] === 0;
    const all = unpacker.all(input, most, this.dictionary);
    this.read = unpacker.read;
    unpacker.keepsToWindow = false;
    unpacker.reset();
    if (typeof all !== "number") return all;
    this.useDictionary();
    return null;
  }

  reset(): boolean {
    this.forgetAside();
    if (this.mode === Mode.Unzip) return true;
    if (this.deflater === null && this.unpacker === null) return this.streamError("Failed to reset stream");
    this.deflater?.reset();
    this.unpacker?.reset();
    this.useDictionary();
    return true;
  }

  free(): void {
    this.forgetAside();
    this.aside = NOTHING;
    this.deflater?.free();
    this.unpacker?.free();
    this.deflater = this.unpacker = null;
    if (this.dictionary.length > 0) this.dictionary = new Uint8Array(0);
  }
}
