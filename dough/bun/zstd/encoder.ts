"use dough";
"use on demand";
// Frames the other way round
import { simd256, u64, soft } from "dough";
import type { D } from "../highway/lanes.ts";
import { gathered, roomFor, Side, stage, staged } from "../lz/staging.ts";
import { Ref } from "../rust/core.ts";
import * as T from "./exact/all.ts";
import { MOST_IN_BLOCK, Problem } from "./format.ts";
import { Directive, PlainEncoder, UNKNOWN } from "./plain-encoder.ts";

export { Directive, UNKNOWN };

type Bytes = Lasting<Uint8Array>;
const DIRECTIVES = [T.EndDirective.Continue, T.EndDirective.Flush, T.EndDirective.End];
const done = new Ref<[usize, usize]>([0, 0]);

class Spare {
  readonly memory = new Ref<Pinned<T.Buffered> | null>(null);
}
const spare = soft<Spare>(1);

class Translated implements Alone {
  read: usize = 0;
  written: usize = 0;
  problem: Problem = Problem.None;
  readonly it: Pinned<T.Encoder>;
  private hasBorrowed = false;

  constructor(
    readonly cpu: D,
    level: i32,
  ) {
    this.it = T.newZstdEncoder(cpu, level);
  }

  /** Whether it has been possible */
  tries(change: () => void): boolean {
    try {
      change();
      return true;
    } catch (thrown) {
      if (thrown instanceof T.ThrownZstdDecoderErrorError) return false;
      throw thrown;
    }
  }

  private swapMemory(): void {
    const held = spare[0] ?? new Spare();
    T.encoderSwapMemory(this.cpu, this.it, held.memory);
    spare[0] = held;
  }

  giveBack(): void {
    if (this.hasBorrowed) this.swapMemory();
    this.hasBorrowed = false;
  }

  /** After a frame */
  rest(): void {
    "use standstill";
    this.giveBack();
    this.it.finished = null;
  }

  /** Goes on from `read`. What is long is handed over in pieces, unless it can be compressed where it is. */
  run(input: Uint8Array, out: Bytes, directive: Directive): boolean {
    "use standstill";
    const { cpu, it } = this;
    this.written = 0;
    if (!this.hasBorrowed) this.swapMemory();
    this.hasBorrowed = true;
    const fits = directive === Directive.End && out.length >= T.worstCaseLen(cpu, input.length - this.read);
    for (let stop: i32 = fits ? T.Stop.WantsAll : T.Stop.WantsMore; ; ) {
      const end = stop === T.Stop.WantsAll ? input.length : Math.min(input.length, this.read + MOST_IN_BLOCK);
      const piece = input.subarray(this.read, end);
      stop = T.zstdStep(cpu, piece, it, stage(piece.length), input.length - end, out.subarray(this.written), DIRECTIVES[directive], done);
      this.read += done.value[0];
      this.written += done.value[1];
      if (stop < 0) this.problem = (0 - stop) as Problem;
      if (stop <= T.Stop.Complete) return stop === T.Stop.Complete;
    }
  }
}

export class Encoder implements Alone {
  /** How much of the input has been used, and where the output ends */
  read: usize = 0;
  written: usize = 0;
  problem: Problem = Problem.None;
  private readonly exact: Translated | null;
  private readonly plain: PlainEncoder | null;

  constructor(level: i32) {
    const cpu = simd256();
    this.exact = cpu === null ? null : new Translated(cpu, level);
    this.plain = cpu === null ? new PlainEncoder(level) : null;
  }

  /** Whether it may have one */
  setDictionary(dictionary: Uint8Array): boolean {
    "use standstill";
    const exact = this.exact;
    return exact?.tries(() => T.encoderLoadDictionary(exact.cpu, exact.it, staged(dictionary))) ?? this.plain!.setDictionary(dictionary);
  }

  /** `key` is a `ZSTD_cParameter`. Whether there is one like that, and it can have the value */
  set(key: u32, value: i32): boolean {
    "use standstill";
    const exact = this.exact;
    return exact?.tries(() => T.encoderSetParameter(exact.cpu, exact.it, key, value)) ?? this.plain!.set(key, value);
  }

  /** Or -1 between frames */
  get roomInBlock(): int {
    const frame = this.exact?.it.frame ?? null;
    if (frame === null) return this.plain?.roomInBlock ?? -1;
    if (frame.kind !== T.StreamFrameKind.Buffered) return 0;
    const { backlog, filled, target } = frame.value;
    return backlog.left[0] < backlog.left[1] ? 0 : target - filled;
  }

  /** How long the input of the next frame is going to be */
  pledge(length: int): void {
    "use standstill";
    const exact = this.exact;
    if (exact === null) this.plain!.pledged = length;
    else exact.tries(() => T.encoderSetPledgedLen(exact.cpu, exact.it, length === UNKNOWN ? null : u64(length)));
  }

  /** It forgets the frame in progress, and gives back its memory. */
  reset(): void {
    "use standstill";
    const exact = this.exact;
    this.problem = Problem.None;
    this.plain?.reset();
    if (exact === null) return;
    T.encoderResetSession(exact.cpu, exact.it);
    exact.problem = Problem.None;
    exact.giveBack();
  }

  get givesBackAtEnd(): boolean {
    return this.exact !== null;
  }

  /** A frame, which is good until the next time. Null if there is a problem */
  pack(input: Uint8Array): View<Uint8Array> | null {
    const exact = this.exact;
    return exact === null ? this.plain!.pack(input) : this.packExactly(exact, input);
  }

  private packExactly(exact: Translated, input: Uint8Array): Bytes | null {
    exact.read = 0;
    const all = gathered(T.worstCaseLen(exact.cpu, input.length), room => {
      const isDone = exact.run(input, room, Directive.End);
      return [exact.written, !isDone && exact.problem === Problem.None];
    });
    exact.giveBack();
    this.problem = exact.problem;
    return this.problem === Problem.None ? all : null;
  }

  /** As far as it gets. Whether nothing is left to do. */
  run(input: Uint8Array, out: Uint8Array, directive: Directive): boolean {
    const exact = this.exact;
    if (exact === null) return this.runPlainly(this.plain!, input, out, directive);
    // Only workers leave more behind.
    const most = T.worstCaseLen(exact.cpu, input.length + 3 * MOST_IN_BLOCK);
    exact.read = this.written = 0;
    for (;;) {
      const room = roomFor(Side.Output, Math.min(out.length - this.written, most));
      const isDone = exact.run(input, room, directive);
      out.set(room.subarray(0, exact.written), this.written);
      this.written += exact.written;
      this.read = exact.read;
      this.problem = exact.problem;
      if (this.problem !== Problem.None) this.read = this.written = 0;
      if (isDone && directive === Directive.End && this.problem === Problem.None) exact.rest();
      if (isDone || exact.written < most) return isDone;
    }
  }

  private runPlainly(plain: PlainEncoder, input: Uint8Array, out: Uint8Array, directive: Directive): boolean {
    const isDone = plain.run(input, out, directive);
    this.read = plain.read;
    this.written = plain.written;
    this.problem = plain.problem;
    return isDone;
  }
}
