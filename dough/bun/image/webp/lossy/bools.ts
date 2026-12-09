"use dough";
// The arithmetic decoder, from webp/lossy/decoder/bool_reader.rs
import { either, either64, int, load64, rarely, rotl64, swap64, u64, wrapU64 } from "dough";

export class BoolReader {
  private at: usize = 0;
  /** The 8 bits that are compared with the range, and `spare` more. They start in the third byte and go on at the top. */
  private value: u64 = 0n;
  /** Less one, times 256 */
  private range: u32 = 254 << 8;
  /** So many are missing if it is negative. */
  private spare: i32 = -8;
  isPastEnd = false;

  /** The value is below the range at all times, so there is nothing to read from what starts with 255. */
  constructor(private readonly bytes: Lasting<Uint8Array>) {
    if (bytes.length > 0 && bytes[0] === 255) this.at = bytes.length;
    else if (bytes.length === 0) [this.isPastEnd, this.spare] = [true, 0];
  }

  /**
   * What it knows is in variables meanwhile. `probability` out of 256 is that of `false`. `read` is for what is branched on. `decide` does
   * not branch.
   */
  lend(use: (read: (probability: u8) => boolean, decide: (probability: u32, then: (isSet: boolean) => void) => void) => void): void {
    "use inline";
    const bytes = this.bytes;
    let value: u64 = this.value, range: u32 = this.range, spare: i32 = this.spare, at: usize = this.at;
    const refill = (): void => {
      "use inline";
      rarely();
      if (at + 8 <= bytes.length) {
        value |= rotl64(swap64(load64(bytes, at)) >> u64((spare + 8) & 63), 24);
        spare = (spare + 56) | 0;
        at += 7;
        return;
      }
      if (at < bytes.length) value |= rotl64(u64(bytes[at++]), (72 - spare) & 63);
      else this.isPastEnd = true;
      spare = (spare + 8) | 0;
    };
    // The size is above the lowest 16 bits, where the count of leading zeros is what brings it to its place.
    const resize = (size: u32): Int<0, 32> => {
      "use inline";
      const zeros = Math.clz32(size);
      range = (((size >>> 16) << zeros) - 256) >>> 0;
      return zeros;
    };
    const moveOn = (zeros: Int<0, 32>): void => {
      "use inline";
      value = rotl64(value, (zeros - 8) & 63);
      spare = (spare - (zeros - 8)) | 0;
    };
    const less = (product: u32): u64 => wrapU64(wrapU64(value - 0x10000n) - u64(product & 0xff0000));
    const read = (probability: u8): boolean => {
      "use inline";
      if (spare < 0) refill();
      const product = Math.imul(range, probability) >>> 0;
      if (product >= int(value & 0xff0000n)) return moveOn(resize((product + 0x10000) >>> 0)), false;
      value = less(product);
      return moveOn(resize((((range << 8) | 0xff00) - product) >>> 0)), true;
    };
    const decide = (probability: u32, then: (isSet: boolean) => void): void => {
      "use inline";
      if (spare < 0) refill();
      const product = Math.imul(range, probability) >>> 0, isSet = product < int(value & 0xff0000n);
      const zeros = resize(either(isSet, (((range << 8) | 0xff00) - product) >>> 0, (product + 0x10000) >>> 0));
      value = either64(isSet, less(product), value);
      then(isSet);
      moveOn(zeros);
    };
    use(read, decide);
    this.value = value;
    this.range = range;
    this.spare = spare;
    this.at = at;
  }

  read(probability: u8): Int<0, 1> {
    let found: Int<0, 1> = 0;
    this.lend((read, decide) => decide(probability, isSet => void (found = isSet ? 1 : 0)));
    return found;
  }

  flag(): boolean {
    return this.read(128) === 1;
  }

  unsigned(bits: Int<0, 8>): u8 {
    let value = 0;
    for (let i = 0; i < bits; i++) value = (value << 1) | this.read(128);
    return value & 255;
  }

  /** 0 if the flag in front of it is not set */
  optional(bits: Int<0, 8>): Int<-255, 255> {
    if (!this.flag()) return 0;
    const magnitude = this.unsigned(bits);
    return this.flag() ? 0 - magnitude : magnitude;
  }
}
