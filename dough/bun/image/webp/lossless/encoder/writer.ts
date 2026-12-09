"use dough";
// Bits and prefix codes, from webp/lossless/encoder/{bit_writer,huffman}.rs
import { store64, u64, wrapU64 } from "dough";
import { newBytes } from "../../../picture.ts";
import { CODE_LENGTH_ORDER, LITERALS } from "../shared.ts";

export class BitWriter {
  bytes: Uint8Array = new Uint8Array(0);
  whole: usize = 0;
  /** Those that do not make a byte yet */
  pending: u64 = 0n;
  count: Int<0, 7> = 0;

  copy(): BitWriter {
    const made = new BitWriter();
    made.bytes = this.bytes.slice();
    made.whole = this.whole;
    made.pending = this.pending;
    made.count = this.count;
    return made;
  }

  makeRoom(bits: int): void {
    const needed = this.whole + Math.trunc(bits / 8) + 9;
    if (needed <= this.bytes.length) return;
    const larger = newBytes(Math.max(needed, 2 * this.bytes.length, 256));
    larger.set(this.bytes.subarray(0, this.whole));
    this.bytes = larger;
  }

  /** There is room, and nothing above the lowest `length` bits. */
  put(bits: u64, length: Int<0, 56>): void {
    "use inline";
    const all = this.pending | wrapU64(bits << u64(this.count)), count = this.count + length;
    store64(this.bytes, this.whole, all);
    this.whole += count >> 3;
    this.pending = all >> u64(count & 56);
    this.count = count & 7;
  }

  append(bits: u32, length: Int<0, 32>): void {
    this.makeRoom(length);
    this.put(u64(bits), length);
  }

  flag(isSet: boolean): void {
    this.append(isSet ? 1 : 0, 1);
  }

  /** In bytes, if so many more bits were written */
  lengthWith(more: int): int {
    return this.whole + Math.trunc((this.count + more + 7) / 8);
  }

  finish(): Uint8Array {
    this.append(0, 0);
    return this.bytes.slice(0, this.lengthWith(0));
  }
}

/** Calls `found` with what occurs, after making counts that are close to each other equal, so that more code lengths repeat */
function evenOut(all: Uint32Array, found: (symbol: int, count: int) => void): void {
  const counts = all.subarray(0, all.findLastIndex(count => count !== 0) + 1);
  const average = (sum: int, length: int): int => Math.trunc((sum + (length >> 1)) / Math.max(length, 1));
  let start = 0, sum = 0, at = 0, typical: int = counts.length > 0 ? counts[0] : 0, followsLongRun = false;
  const finish = (): void => {
    for (let i = start; i < at && sum > 0; i++) {
      if (at - start >= 4) found(i, Math.max(average(sum, at - start), 1));
      else if (counts[i] !== 0) found(i, counts[i]);
    }
    start = at;
  };
  while (at < counts.length) {
    const count = counts[at];
    let run = 1;
    while (at + run < counts.length && counts[at + run] === count) run++;
    if (run >= (count === 0 ? 5 : 7)) {
      finish();
      sum = count * run;
      at += run;
      followsLongRun = true;
      continue;
    }
    for (; run > 0; run--) {
      if (followsLongRun || Math.abs(count - typical) >= 4) {
        finish();
        sum = 0;
        typical = at + 4 <= counts.length ? average(count + counts[at + 1] + counts[at + 2] + counts[at + 3], 4) : count;
        followsLongRun = false;
      }
      sum += count;
      if (++at - start >= 4) typical = average(sum, at - start);
    }
  }
  finish();
}

/** A word is the length of the code of a symbol, and in the 16 bits below that its bits, the first one lowest. */
export class CodeWriter {
  private readonly symbols: Inline<Uint16Array, 2048> = new Uint16Array(2048);
  private readonly lengths: Inline<Uint8Array, 2048> = new Uint8Array(2048);
  private used: u16 = 0;
  private readonly leafParents: Inline<Uint16Array, 2048> = new Uint16Array(2048);
  private readonly counts: Inline<Uint32Array, 2048> = new Uint32Array(2048);
  /** Of inner nodes, and once the tree stands their depths */
  private readonly parents: Inline<Uint16Array, 2048> = new Uint16Array(2048);
  /** A code length or several: the symbol, and above it the extra bits */
  private readonly tokens: Inline<Uint16Array, 2048> = new Uint16Array(2048);
  private tokenCount: u16 = 0;

  /** Joins the two rarest nodes over and over. Among equals leaves go first, then the older inner nodes. */
  private buildTree(byCount: int[]): void {
    const { counts, parents } = this;
    let leaf = 0, orphan = 0;
    for (let parent = 0; parent + 1 < byCount.length; parent++) {
      let count = 0;
      for (let i = 0; i < 2; i++) {
        if (orphan < parent && (leaf === byCount.length || Math.trunc(byCount[leaf] / 65536) > counts[orphan])) {
          count += counts[orphan];
          parents[orphan++] = parent;
        } else {
          count += Math.trunc(byCount[leaf] / 65536);
          this.leafParents[leaf++] = parent;
        }
      }
      counts[parent] = count;
      parents[parent] = 0;
    }
    for (let i = orphan - 1; i >= 0; i--) parents[i] = parents[parents[i]] + 1;
  }

  /** The rarest symbols are taken to be less and less rare until the tree is flat enough. */
  private setLengths(counts: Uint32Array, most: u8): void {
    // The count, above the number of the leaf with its bits inverted
    const byCount: int[] = [];
    evenOut(counts, (symbol, count) => {
      this.symbols[byCount.length] = symbol;
      byCount.push(count * 65536 + 65535 - byCount.length);
    });
    this.used = byCount.length & 0xffff;
    this.lengths[0] = 1;
    if (byCount.length <= 1) return;
    for (let least = 2; ; least *= 2) {
      byCount.sort((a, b) => a - b);
      this.buildTree(byCount);
      if (this.parents[0] < most) break;
      for (const [i, leaf] of byCount.entries()) byCount[i] = Math.max(leaf, least * 65536 + (leaf % 65536));
    }
    for (const [i, leaf] of byCount.entries()) this.lengths[65535 - (leaf % 65536)] = this.parents[this.leafParents[i]] + 1;
  }

  /** How many bits the symbols take. One that is alone takes none at all. */
  private setWords(countsThenWords: Uint32Array): int {
    if (this.used <= 1) return countsThenWords.fill(0), 0;
    const next: Inline<Uint32Array, 16> = new Uint32Array(16);
    let total = 0;
    for (const length of this.lengths.subarray(0, this.used)) next[length & 15]++;
    for (let length = 1, first = 0; length < 16; length++) [next[length], first] = [2 * first, 2 * first + next[length]];
    for (let i = 0; i < this.used; i++) {
      const symbol = this.symbols[i], length = this.lengths[i] & 15;
      let turned = 0;
      for (let bit = 0, code = next[length]++; bit < length; bit++) turned = (turned << 1) | ((code >>> bit) & 1);
      total += countsThenWords[symbol] * length;
      countsThenWords[symbol] = (length << 16) | turned;
    }
    return total;
  }

  private setTokens(alphabet: int): void {
    let previous = 8, end = 0;
    const push = (length: u8, count: int): void => {
      let left = count;
      if (length !== 0 && length !== previous) {
        this.tokens[this.tokenCount++] = previous = length;
        left--;
      }
      while (left > 0) {
        const symbol = left < 3 ? length : length !== 0 ? 16 : left < 11 ? 17 : 18;
        const repeats = Math.min(left, left < 3 ? 1 : symbol === 16 ? 6 : 138);
        this.tokens[this.tokenCount++] = symbol | ((repeats - (left < 3 ? 1 : symbol === 18 ? 11 : 3)) << 8);
        left -= repeats;
      }
    };
    this.tokenCount = 0;
    for (let i = 0; i < this.used; ) {
      const start = this.symbols[i], length = this.lengths[i], first = i;
      for (i++; i < this.used && this.symbols[i] === start + i - first && this.lengths[i] === length; ) i++;
      push(0, start - end);
      push(length, i - first);
      end = start + i - first;
    }
    push(0, alphabet - end);
  }

  private writeNormal(alphabet: int, w: BitWriter): void {
    const words = new Uint32Array(19), lengths = new Uint8Array(19), tokens = this.tokens;
    const extraIn = (token: u16): Int<0, 7> => ((token & 255) < 16 ? 0 : (token & 255) === 16 ? 2 : (token & 255) === 17 ? 3 : 7);
    this.setTokens(alphabet);
    for (const token of tokens.subarray(0, this.tokenCount)) words[token & 255]++;
    this.setLengths(words, 7);
    for (let i = 0; i < this.used; i++) lengths[this.symbols[i]] = this.lengths[i];
    const stored = Math.max(CODE_LENGTH_ORDER.findLastIndex(symbol => lengths[symbol] > 0) + 1, 4);
    w.append((stored - 4) << 1, 5);
    for (const symbol of CODE_LENGTH_ORDER.subarray(0, stored)) w.append(lengths[symbol], 3);
    this.setWords(words);
    let trimmed: int = this.tokenCount, trailing = 0;
    for (; trimmed > 0 && [0, 17, 18].includes(tokens[trimmed - 1] & 255); trimmed--)
      trailing += (words[tokens[trimmed - 1] & 255] >>> 16) + extraIn(tokens[trimmed - 1]);
    w.flag(trailing > 12);
    if (trailing > 12) {
      const count = Math.max(trimmed - 2, 0) & 0xffff, pairs = ((31 - Math.clz32(count | 1)) >> 1) & 7;
      w.append(pairs, 3);
      w.append(count, 2 + 2 * pairs);
    }
    for (const token of tokens.subarray(0, trailing > 12 ? trimmed : this.tokenCount)) {
      const word = words[token & 255], length = (word >>> 16) & 7;
      w.append(((word & 0xffff) | ((token >> 8) << length)) >>> 0, length + extraIn(token));
    }
  }

  /** Makes the code for an alphabet, and stores it. How many bits the symbols take */
  write(countsThenWords: Uint32Array, w: BitWriter): int {
    this.setLengths(countsThenWords, 15);
    const bits = this.setWords(countsThenWords), used = this.used, first = used > 0 ? this.symbols[0] : 0;
    if (used > 2 || (used > 0 && this.symbols[used - 1] >= LITERALS)) return this.writeNormal(countsThenWords.length, w), bits;
    w.append(1 | (used === 2 ? 2 : 0) | (first > 1 ? 4 : 0), 3);
    w.append(first, first > 1 ? 8 : 1);
    if (used === 2) w.append(this.symbols[1], 8);
    return bits;
  }
}
