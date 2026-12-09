"use dough";
"use on demand";
// From jpeg/huffman.rs
import * as V from "dough";
import { ctz64, either, int } from "dough";
import { fail } from "../picture.ts";

export class Spec {
  /** How many codes there are of 1 to 16 bits */
  readonly counts: Inline<Uint8Array, 16> = new Uint8Array(16);
  readonly symbols: Inline<Uint8Array, 256> = new Uint8Array(256);

  static of(hex: string): Spec {
    const spec = new Spec();
    for (let i = 0; 2 * i < hex.length; i++) {
      const byte = parseInt(hex.slice(2 * i, 2 * i + 2), 16) & 255;
      if (i < 16) spec.counts[i] = byte;
      else spec.symbols[i - 16] = byte;
    }
    return spec;
  }

  get length(): u16 {
    let sum = 0;
    for (const count of this.counts) sum += count;
    return sum;
  }

  /** False, and perhaps not for all, if there are more codes than fit */
  forEachCode(visit: (symbol: u8, code: u32, length: Int<1, 16>) => void): boolean {
    let code: u32 = 0, at = 0, fits = true;
    for (let length = 1; length <= 16; length++) {
      for (let left = this.counts[length - 1]; left > 0; left--) visit(this.symbols[at++ & 255], code++, length);
      fits &&= code < 1 << length;
      code = (code << 1) >>> 0;
    }
    return fits;
  }

  /** The shortest codes of at most 16 bits. It breaks ties like `jpeg_gen_optimal_table()`. */
  static optimal(frequencies: Float64Array): Spec {
    const symbols = new Uint8Array(512), weights = new Float64Array(512), lengths = new Uint16Array(512), next = new Uint16Array(512);
    let last = 1;
    for (let symbol = 0; symbol < frequencies.length; symbol++) {
      if (frequencies[symbol] === 0) continue;
      symbols[last] = symbol;
      weights[last++] = frequencies[symbol];
    }
    weights[last] = 1;
    const lengthen = (first: u16, append: u16): void => {
      let leaf = first;
      for (lengths[leaf]++; next[leaf] !== 0; lengths[leaf]++) leaf = next[leaf];
      next[leaf] = append;
    };
    for (;;) {
      let first: u16 = 0, second: u16 = 0, least = Number.MAX_VALUE, nextLeast = Number.MAX_VALUE;
      for (let leaf = 1; leaf <= last; leaf++) {
        const weight = weights[leaf];
        if (weight <= least) {
          second = first;
          nextLeast = least;
          first = leaf;
          least = weight;
        } else if (weight <= nextLeast) {
          second = leaf;
          nextLeast = weight;
        }
      }
      if (second === 0) break;
      weights[first] += nextLeast;
      weights[second] = Infinity;
      lengthen(second, 0);
      lengthen(first, second);
    }
    const counts = new Uint16Array(512), starts = new Uint16Array(512);
    let longest = 0;
    for (let leaf = 1; leaf <= last; leaf++) {
      counts[lengths[leaf]]++;
      longest = Math.max(longest, lengths[leaf]);
    }
    for (let length = 1; length < longest; length++) starts[length + 1] = starts[length] + counts[length];
    const spec = new Spec();
    for (let leaf = 1; leaf < last; leaf++) spec.symbols[starts[lengths[leaf]]++ & 255] = symbols[leaf];
    for (let length = longest; length > 16; length--) {
      while (counts[length] !== 0) {
        let shorter = length - 2;
        while (shorter > 0 && counts[shorter] === 0) shorter--;
        counts[length] -= 2;
        counts[length - 1]++;
        counts[shorter + 1] += 2;
        counts[shorter]--;
      }
    }
    counts[Math.min(longest, 16)]--;
    for (let i = 0; i < 16; i++) spec.counts[i] = counts[i + 1];
    return spec;
  }
}

const standard: (Spec | null)[] = [null, null, null, null];

/** For luma, then chroma */
export function standardDc(number: int): Spec {
  return (standard[number & 1] ??= makeStandardDc(number));
}

export function standardAc(number: int): Spec {
  return (standard[2 + (number & 1)] ??= makeStandardAc(number));
}

function makeStandardDc(number: int): Spec {
  return Spec.of((number === 0 ? "00010501010101010100000000000000" : "00030101010101010101010000000000") + "000102030405060708090a0b");
}

const AC_REST =
  "434445464748494a535455565758595a636465666768696a737475767778797a" + "|838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aa" +
  "b2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9da";

function makeStandardAc(number: int): Spec {
  return Spec.of(
    number === 0
      ? "0002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a" +
          "25262728292a3435363738393a" + AC_REST.replace("|", "") + "e1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa"
      : "00020102040403040705040400010277000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f1" +
          "1718191a262728292a35363738393a" + AC_REST.replace("|", "82") + "e2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa",
  );
}

export const enum Alphabet {
  Dc,
  Lossless,
  Ac,
  AcFirst,
  AcRefine,
}

/** Both are large enough to leave any block. */
export const enum Run {
  OfZrl = 64,
  OfEob = 128,
}

/** From the low byte up: the length with the extra bits, how many zeros come first, and 16 bits that cover the extra bits */
export type Code = u32;

export const lengthOf = (code: Code): u8 => code & 255;
export const runOf = (code: Code): u8 => (code >> 8) & 255;
export const maskOf = (code: Code): u16 => code >>> 16;

function codeFor(alphabet: Alphabet, symbol: u8, length: Int<1, 17>): Code {
  const high = symbol >> 4, low = symbol & 15;
  const of = (run: u8, extra: Int<0, 15>): Code => ((length + extra) | (run << 8) | (((1 << extra) - 1) << 16)) >>> 0;
  if (alphabet === Alphabet.Lossless && symbol === 16) return (length | (0x8000 << 16)) >>> 0;
  if (alphabet <= Alphabet.Lossless) return of(0, low);
  if (symbol === 0xf0) return of(alphabet === Alphabet.AcRefine ? 15 : Run.OfZrl, 0);
  if (low === 0) return of(Run.OfEob, alphabet === Alphabet.Ac ? 0 : high);
  return of(high, alphabet === Alphabet.AcRefine ? 1 : low);
}

/** `EXTEND` of the bits under `mask` */
export function extend(bits: u32, mask: u16): Int<-65535, 65535> {
  "use inline";
  const kept = bits & mask & 0xffff;
  return kept - (either(2 * kept > mask, 0, mask) & 0xffff);
}

export class Codes {
  /** For each length: the first 16 bits that need a longer code, and what to add to a code to get its index */
  private readonly limits: Inline<Uint16Array, 17> = new Uint16Array(17);
  private readonly offsets: Inline<Uint16Array, 17> = new Uint16Array(17);
  private readonly codes: Inline<Uint32Array, 256> = new Uint32Array(256);
  private readonly noCode: Code;

  constructor(spec: Spec, alphabet: Alphabet) {
    const highest = alphabet === Alphabet.Dc ? 15 : alphabet === Alphabet.Lossless ? 16 : 255;
    let count = 0;
    const fits = spec.forEachCode((symbol, code, length) => {
      if (symbol > highest) fail();
      this.offsets[length] = count - code;
      this.limits[length] = (code + 1) << (16 - length);
      this.codes[count++ & 255] = codeFor(alphabet, symbol, length);
    });
    if (!fits) fail();
    this.noCode = codeFor(alphabet, 0, 17);
  }

  /** With each code that fits in so many bits, and the numbers that start with it */
  forEachPrefix(bits: Int<1, 10>, visit: (code: Code, from: u16, to: u16) => void): void {
    let from: u16 = 0;
    for (const code of this.codes) {
      const mask = maskOf(code);
      const after = bits - lengthOf(code) + (mask === 0x8000 ? 0 : 32 - Math.clz32(mask));
      if (code === 0 || after < 0) return;
      visit(code, from, (from += 1 << after));
    }
  }

  /** Where none matches, libjpeg takes 17 bits and goes on with symbol 0. */
  search(bits: u64): Code {
    "use noinline";
    const next = int(bits >> 48n), d = V.simd128();
    const passed = (at: 1 | 9): u16x8 => V.eq(V.subSaturated16(V.load(d, this.limits, at), V.splat16(d, next)), V.splat16(d, 0));
    const length = ctz64(V.topBits(V.packSigned16(passed(1), passed(9))) ^ 0x1ffffn) + 1;
    return length <= 16 ? this.codes[((next >> (16 - length)) + this.offsets[length]) & 255] : this.noCode;
  }
}

export const MOST_QUICK_LENGTH = 15;
/** After these, enough bits are left to look up the next code. */
export const QUICK_CODES_IN_REFILL = 3;

export class DecodeTable {
  /** By the next 10 bits. Long codes and those that need special care are 0. */
  readonly quick: Inline<Uint32Array, 1024> = new Uint32Array(1024);
  readonly codes: Codes;

  constructor(spec: Spec, alphabet: Alphabet, shift: Int<0, 15>) {
    this.codes = new Codes(spec, alphabet);
    const longest = alphabet <= Alphabet.Lossless ? 32 : MOST_QUICK_LENGTH;
    this.codes.forEachPrefix(10, (code, from, to) => {
      if (lengthOf(code) <= longest && (runOf(code) === Run.OfEob || maskOf(code) << shift <= 0xffff)) this.quick.fill(code, from, to);
    });
  }

  find(bits: u64): Code {
    "use inline";
    return this.quick[int(bits >> 54n)] || this.codes.search(bits);
  }
}

/** One for each number */
export function decodeTables(numbers: u8[], specs: (Spec | null)[], alphabet: Alphabet, shift: Int<0, 15> = 0): DecodeTable[] {
  const tables: DecodeTable[] = [];
  for (const [i, number] of numbers.entries()) {
    const same = numbers.indexOf(number);
    tables.push(same < i ? tables[same] : new DecodeTable(specs.at(number) ?? fail(), alphabet, shift));
  }
  return tables;
}
