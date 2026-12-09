"use dough";
// From runtime/node/zlib/NativeZstd.rs
import { Context } from "../lz/context.ts";
import { declaredSize, Decoder, Status } from "./decoder.ts";
import { Directive, Encoder, UNKNOWN } from "./encoder.ts";
import { codeOf, messageOf, Problem } from "./format.ts";

abstract class ZstdContext extends Context {
  get mostFlush(): int {
    return Directive.End;
  }

  start(): boolean {
    return true;
  }

  announcedLength(input: Uint8Array): int {
    return Math.max(declaredSize(input), 0);
  }

  protected failWith(problem: Problem): false {
    return this.fail(messageOf(problem), problem, codeOf(problem));
  }
}

export class ZstdPacking extends ZstdContext {
  private encoder: Encoder | null = null;
  private pledged: int = UNKNOWN;
  /** The encoder goes by the length of the input instead if its first step ends the frame. */
  private left: int = UNKNOWN;
  private isPledged = false;
  private hasBrokenPledge = false;
  private hasEndedFrame = false;
  private hasEmitted = false;
  private mayBeSlow = false;
  private hasDictionary = false;

  get isEncoder(): boolean {
    return true;
  }

  get quickLength(): int {
    return this.mayBeSlow ? 0 : 4096;
  }

  get roomAside(): int {
    const room = this.encoder?.roomInBlock ?? 0;
    return room >= 0 ? room - 1 : this.mayBeSlow ? 0 : 131071;
  }

  get isInFrame(): boolean {
    return this.hasEmitted;
  }

  get isSpent(): boolean {
    return this.hasEndedFrame && !this.hasDictionary && this.encoder?.givesBackAtEnd === true;
  }

  init(dictionary: Uint8Array): boolean {
    this.free();
    this.encoder = new Encoder(3);
    this.hasBrokenPledge = this.hasEndedFrame = this.hasEmitted = false;
    this.mayBeSlow = this.hasDictionary = dictionary.length > 0;
    this.pledge(UNKNOWN);
    return dictionary.length === 0 || this.encoder.setDictionary(dictionary);
  }

  pledge(length: int): void {
    this.left = this.pledged = length;
    this.isPledged = length !== UNKNOWN;
    this.encoder?.pledge(length);
  }

  set(key: u32, value: i32): boolean {
    this.mayBeSlow ||= key === 100 ? value > 4 : key < 200 || key > 202;
    return this.encoder?.set(key, value) ?? false;
  }

  work(input: Uint8Array, out: Uint8Array, flush: int): boolean {
    const encoder = this.encoder;
    this.read = this.written = 0;
    if (encoder === null) return true;
    // Ending it again would append an empty frame.
    if (!this.hasEndedFrame || input.length > 0) {
      this.hasEndedFrame = encoder.run(input, out, flush as Directive) && flush === Directive.End;
      this.read = encoder.read;
      this.written = encoder.written;
      this.left -= this.read;
      this.hasEmitted = !this.hasEndedFrame && (this.hasEmitted || this.written > 0);
      this.hasBrokenPledge ||= this.hasEndedFrame && this.isPledged && this.left !== 0;
      this.isPledged &&= !this.hasEndedFrame;
      if (encoder.problem !== Problem.None) return this.failWith(encoder.problem);
    }
    return !this.hasBrokenPledge || this.failWith(Problem.SourceSizeWrong);
  }

  canDoAll(length: int): boolean {
    return length <= 2048 * (this.quickLength || 256) && (this.pledged === UNKNOWN || this.pledged === length);
  }

  all(input: Uint8Array, most: int): Uint8Array | null {
    this.read = input.length;
    const all = this.encoder?.pack(input)?.slice() ?? null;
    if (all === null) this.reset();
    return all;
  }

  failToReset(): void {
    const message = "Cannot reset a zstd stream with an incomplete frame; end the frame or discard the output produced so far";
    this.fail(message, Problem.StageWrong, "ERR_ZLIB_INCOMPLETE_FRAME");
  }

  reset(): boolean {
    if (this.hasEmitted) return (this.failToReset(), false);
    this.encoder?.reset();
    this.hasBrokenPledge = this.hasEndedFrame = false;
    this.pledge(this.pledged);
    return true;
  }

  free(): void {
    this.encoder?.reset();
    this.encoder = null;
  }
}

export class ZstdUnpacking extends ZstdContext {
  private decoder: Decoder | null = null;
  /** How much has been read since the end of the last frame, or -1 if there was none */
  private since: int = -1;

  get isEncoder(): boolean {
    return false;
  }

  get quickLength(): int {
    return 6144;
  }

  onlyCopies(length: int, room: int, flush: int): boolean {
    return this.decoder?.onlyCopies(length, room) ?? false;
  }

  init(dictionary: Uint8Array): boolean {
    this.free();
    this.decoder = new Decoder();
    this.decoder.withholds = true;
    this.since = -1;
    return dictionary.length === 0 || this.decoder.setDictionary(dictionary);
  }

  set(key: u32, value: i32): boolean {
    return key === 100 && (this.decoder?.setMostWindow(value) ?? false);
  }

  work(input: Uint8Array, out: Uint8Array, flush: int): boolean {
    const decoder = this.decoder;
    this.read = this.written = 0;
    if (decoder === null) return true;
    decoder.read = decoder.written = 0;
    for (let status = Status.Complete; status === Status.Complete;) {
      status = decoder.run(input, out);
      if (status === Status.Complete) this.since = 0;
      else if (status === Status.Pending && this.since >= 0) this.since += decoder.read - this.read;
      this.read = decoder.read;
      this.written = decoder.written;
      // The decoder repeats that, so whatever comes later is ignored as well.
      if (status === Status.Failed) return (decoder.problem === Problem.PrefixUnknown && this.since >= 0) || this.failWith(decoder.problem);
      if (this.read === input.length || this.written === out.length) break;
    }
    const isFull = this.written === out.length;
    if (decoder.idle >= 16 && (isFull || input.length === 0))
      return this.failWith(isFull ? Problem.NoProgressDestinationFull : Problem.NoProgressInputEmpty);
    const isInFrame = this.since < 0 || this.since >= 4;
    return flush !== Directive.End || !isInFrame || this.read < input.length || isFull || this.endsEarly();
  }

  leavesJunk(input: Uint8Array, isLast: boolean): boolean {
    return this.decoder?.problem === Problem.PrefixUnknown || (isLast && this.since > 0);
  }

  canDoAll(length: int): boolean {
    return true;
  }

  all(input: Uint8Array, most: int): Uint8Array | null {
    if (this.decoder !== null) this.decoder.sticksToWindow = true;
    const all = this.decoder?.all(input, most) ?? null;
    this.read = input.length;
    this.reset();
    return all;
  }

  reset(): boolean {
    this.decoder?.reset();
    this.since = -1;
    return true;
  }

  free(): void {
    this.decoder?.reset();
    this.decoder = null;
  }
}
