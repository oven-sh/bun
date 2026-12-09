"use on demand";
import { Buf, listed, repeated, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { Ref, failureOf } from "../../rust/core.ts";
import { divCeil, nextMultipleOf, reverseBitsU16, usizeOf } from "../../rust/integers.ts";
import { filled, pinned } from "../../rust/vec.ts";
import { int, load64, u64, wrapU64 } from "dough";
import { takeFirstMut } from "../model/core/slice.ts";
import { type Problem, ProblemKind, ThrownErrorProblem } from "./error.ts";
import { append } from "./index.ts";
import { Damage, ErrorKind } from "../zlib/error.ts";

const ORDER_TABLE: Bytes = listed([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
const ORDER: Bytes = ORDER_TABLE;
const ORDER_AT_HAND: Inline<Bytes, 19> = ORDER.slice();

function filled16U16u16(x: [u16, u16]): Lasting<[u16, u16][]> {
  "use inline";
  return pinned(new Room16U16u16(new Array<[u16, u16]>(16).fill(x))).all;
}

const WINDOW_LEN: usize = 1 << 16;
const LONGEST_MATCH: usize = 3 + 0xffff;

/** How much is decoded before the window slides. */
const ROUND_LEN: usize = 4 * WINDOW_LEN;

const LONGEST_CODE: usize = 15;
const END_OF_BLOCK: u16 = 0x100;
const MAX_LENGTH_SYMBOLS: usize = 0x120;
const DISTANCE_SYMBOLS: usize = 32;

/** In bytes, of the header of a block: 7 bits at most for each length that it lists. */
const LONGEST_HEADER: usize = divCeil(81 + 7 * (MAX_LENGTH_SYMBOLS + DISTANCE_SYMBOLS), 8);

/** In bytes, of a length and a distance. */
const LONGEST_SYMBOL: usize = divCeil(7 + LONGEST_CODE + 16 + LONGEST_CODE + 14, 8);

/** So much input is enough to get on. */
export const LOOKAHEAD: usize = LONGEST_HEADER;

function damaged(damage: Damage): Problem {
  "use inline";
  return { kind: ProblemKind.Inflate, value: { kind: ErrorKind.Damaged, value: damage } };
}

class Deflate64Bits implements Value {
  constructor(
    public input: Bytes,
    public position: usize,
  ) {}

  rest(this: Pinned<Deflate64Bits>): Bytes {
    "use inline";
    const from = Math.trunc(this.position / 8);
    return from <= this.input.length ? this.input.subarray(from) : NOTHING;
  }

  /** At least 57 bits, with zeros behind the input. */
  peek(this: Pinned<Deflate64Bits>): u64 {
    const rest = this.rest();
    let word: u64;
    if (rest.length >= 8) {
      const restWord = rest.subarray(0, 8);
      word = load64(restWord, 0);
    } else {
      let sum: u64 = 0n;
      for (let i = rest.length - 1; i >= 0; i--) sum = wrapU64(sum << 8n) | u64(rest[i]);
      word = sum;
    }
    return word >> u64(this.position % 8);
  }

  take(this: Pinned<Deflate64Bits>, count: usize): usize {
    "use inline";
    const value: u64 = this.peek() & wrapU64(wrapU64(1n << u64(count)) - 1n);
    this.position += count;
    return usizeOf(value);
  }

  /** Whether all that was taken was there. */
  check(this: Pinned<Deflate64Bits>): void {
    "use inline";
    if (this.position <= 8 * this.input.length) return;
    throw new ThrownErrorProblem({ kind: ProblemKind.IncompleteStream });
  }
}

const FAST_BITS: usize = 10;
const LEN_BITS: usize = 4;

class Code implements Value {
  constructor(
    /** By the next bits: a symbol and below it the length of its code, or 0 if that is longer. */
    readonly fast: Lasting<u16[]>,
    /** How many codes there are of each length. */
    readonly counts: Inline<Lasting<u16[]>, 16>,
    /** In the order of their codes. */
    readonly symbols: Inline<Lasting<u16[]>, 512>,
  ) {}

  moved(): Code {
    return new Code(this.fast.slice(), this.counts.slice(), this.symbols.slice());
  }

  static EMPTY(): Pinned<Code> {
    return new Code(filled(1024, 0), new Array<u16>(16).fill(0), new Array<u16>(512).fill(0));
  }

  /** Returns how many codes of the greatest length are unused, or `null` if there are too few. */
  set(this: Pinned<Code>, lens: Bytes): u32 | null {
    "use noinline";
    this.counts.fill(0);
    for (const len of lens) {
      const at = len % 16;
      this.counts[at] = (this.counts[at] + 1) & 0xffff;
    }
    this.counts[0] = 0;
    let unused: u32 = 1;
    let code: u16 = 0;
    let index: u16 = 0;
    const next = filled16U16u16([0, 0]);
    for (let i = 1; i < 16; i++) {
      const count = this.counts[i];
      const imul = Math.imul(2, unused) >>> 0;
      if (imul < count) return null;
      unused = imul - count;
      next[i] = [code, index];
      code = (((code + count) & 0xffff) << 1) & 0xffff;
      index = (index + count) & 0xffff;
    }
    this.fast.fill(0);
    const count = lens.length;
    for (let i = 0; i < count; i++) {
      const len = lens[i];
      if (len === 0) continue;
      const at = len % 16;
      const item = next[at];
      const nextAt = next[at][1] % 0x200;
      this.symbols[nextAt] = i;
      if (len <= FAST_BITS) {
        const first = reverseBitsU16(next[at][0]) >> ((16 - len) & 255);
        const all = this.fast;
        const step = int(wrapU64(1n << u64(len)));
        for (let i2 = first; i2 < 1024; i2 += step) all[i2] = ((i << LEN_BITS) & 0xffff) | len;
      }
      const next2 = (next[at][1] + 1) & 0xffff;
      next[at] = [(next[at][0] + 1) & 0xffff, next[at][1]];
      next[at] = [next[at][0], next2];
    }
    return unused;
  }

  decode(this: Pinned<Code>, bits: Pinned<Deflate64Bits>): u16 | null {
    "use inline";
    const next = bits.peek();
    const at = int(next & 0x3ffn);
    const entry = this.fast[at];
    let symbol: u16;
    let len: usize;
    if (entry === 0) {
      const decodeLong = this.decodeLong(next);
      if (decodeLong === null) return null;
      symbol = decodeLong[0];
      len = decodeLong[1];
    } else {
      symbol = entry >> LEN_BITS;
      len = entry % (1 << LEN_BITS);
    }
    bits.position += len;
    return symbol;
  }

  decodeLong(this: Pinned<Code>, next: u64): [u16, usize] | null {
    "use noinline";
    let code: u32 = 0;
    let first: u32 = 0;
    let index: u32 = 0;
    const all = this.counts;
    for (let i = 1; i < 16; i++) {
      const count = all[i];
      code = (code | (int((next >> u64(i - 1)) & 0xffffffffn) & 1)) >>> 0;
      if ((code - first) >>> 0 < count) {
        const at = ((((index + code) >>> 0) - first) >>> 0) % 0x200;
        return [this.symbols[at], i];
      }
      index = (index + count) >>> 0;
      code = (code << 1) >>> 0;
      first = ((first + count) << 1) >>> 0;
    }
    return null;
  }
}

/** The least value of a symbol that is `index` places into groups of `1 << groupBits`, and its extra bits. */
function baseAndExtraBits(index: usize, groupBits: usize): [usize, usize] {
  const group = int(u64(index) >> u64(groupBits));
  const place = index % int(wrapU64(1n << u64(groupBits)));
  if (group < 1) return [place, 0];
  const extraBits = group - 1;
  return [int(wrapU64(u64(int(wrapU64(1n << u64(groupBits))) + place) << u64(extraBits))), extraBits];
}

const enum StateKind {
  BlockHeader,
  Stored,
  Symbols,
  Done,
}
type State =
  | { readonly kind: StateKind.BlockHeader }
  | { readonly kind: StateKind.Stored; readonly left: usize }
  | { readonly kind: StateKind.Symbols }
  | { readonly kind: StateKind.Done };

export class Deflate64 {
  constructor(
    /** What matches copy from, and behind it what is new. */
    readonly window: Inline<Pinned<Buf>>,
    public handedOut: usize,
    /** Of the first byte of the next input. */
    public takenBits: usize,
    public state: State,
    public isLastBlock: boolean,
    /** A block that uses them takes 10 bits, and to set them takes as long as thousands of those. */
    public hasFixedCodes: boolean,
    readonly lengths: Inline<Pinned<Code>>,
    readonly distances: Inline<Pinned<Code>>,
  ) {}

  static new(): Deflate64 {
    "use inline";
    const window = pinned(new Buf());
    window.reserveExactly(WINDOW_LEN + ROUND_LEN + LONGEST_MATCH);
    const inflater = new Deflate64(
      window.moved(),
      /* handedOut */ 0,
      /* takenBits */ 0,
      { kind: StateKind.BlockHeader },
      /* isLastBlock */ false,
      /* hasFixedCodes */ false,
      /* lengths */ Code.EMPTY().moved(),
      /* distances */ Code.EMPTY().moved(),
    );
    return inflater;
  }

  /** Appends up to `max` bytes, and can leave less than `LOOKAHEAD` of `input` for want of more. Returns whether the stream has ended. */
  inflate(input: Ref<Bytes>, isLast: boolean, out: Pinned<Buf>, max: usize): boolean {
    const bits = pinned(new Deflate64Bits(input.value, this.takenBits));
    let wantsInput: boolean = false;
    let hasEnded: boolean;
    for (;;) {
      const at = this.handedOut;
      const new_ = this.window.room.subarray(at, this.window.length);
      const at2 = Math.min(new_.length, max);
      const now = new_.subarray(0, at2);
      const later = new_.subarray(at2);
      append(out, now);
      this.handedOut += now.length;
      max -= now.length;
      if (this.state.kind === StateKind.Done || wantsInput || max === 0) {
        hasEnded = this.state.kind === StateKind.Done && later.length === 0;
        break;
      }
      this.window.cut(0, Math.max(this.window.length - WINDOW_LEN, 0));
      this.handedOut = this.window.length;
      wantsInput = this.decode(bits, isLast, this.handedOut + Math.min(max, ROUND_LEN));
    }
    this.takenBits = bits.position % 8;
    const at = Math.trunc(bits.position / 8);
    input.value = input.value.subarray(at);
    return hasEnded;
  }

  /** Until the window is `len` long, or up to one match longer. Returns whether it stopped for want of input. */
  decode(bits: Pinned<Deflate64Bits>, isLast: boolean, len: usize): boolean {
    outer: while (this.window.length < len) {
      const state = this.state;
      switch (state.kind) {
        case StateKind.BlockHeader: {
          if (!isLast && bits.rest().length < LONGEST_HEADER) return true;
          const read = failureOf(() => this.readBlockHeader(bits), ThrownErrorProblem);
          bits.check();
          if (read instanceof ThrownErrorProblem) throw read;
          break;
        }
        case StateKind.Stored: {
          if (state.left === 0) {
            this.endBlock(bits);
            break;
          }
          const left = state.left;
          const count = Math.min(left, bits.rest().length);
          if (count === 0) {
            if (!!isLast) throw new ThrownErrorProblem({ kind: ProblemKind.IncompleteStream });
            return true;
          }
          const all = bits.rest();
          this.window.add(all.subarray(0, count));
          bits.position += 8 * count;
          this.state = { kind: StateKind.Stored, left: left - count } as State;
          break;
        }
        case StateKind.Symbols: {
          if (!isLast && bits.rest().length < LONGEST_SYMBOL) return true;
          const read = failureOf(() => this.readSymbol(bits), ThrownErrorProblem);
          bits.check();
          if (read instanceof ThrownErrorProblem) throw read;
          break;
        }
        case StateKind.Done:
          break outer;
      }
    }
    return false;
  }

  endBlock(bits: Pinned<Deflate64Bits>): void {
    "use inline";
    this.state = { kind: StateKind.BlockHeader } as State;
    if (this.isLastBlock) {
      this.state = { kind: StateKind.Done } as State;
      bits.position = nextMultipleOf(bits.position, 8);
    }
  }

  readBlockHeader(bits: Pinned<Deflate64Bits>): void {
    "use noinline";
    this.isLastBlock = bits.take(1) === 1;
    this.state = { kind: StateKind.Symbols } as State;
    switch (bits.take(2)) {
      case 0: {
        bits.position = nextMultipleOf(bits.position, 8);
        const left = bits.take(16);
        const complement = bits.take(16);
        this.state = { kind: StateKind.Stored, left } as State;
        if (int(u64(left) ^ u64(complement)) !== 0xffff) throw new ThrownErrorProblem(damaged(Damage.StoredLengths));
        return;
      }
      case 1: {
        if (this.hasFixedCodes) return;
        this.hasFixedCodes = true;
        const all = pinned(new Buf());
        all.reserve(288);
        for (let i = 0; i < 288; i++) {
          let x: u8;
          matched2: {
            if (i >= 144 && i < 0x100) {
              x = 9;
              break matched2;
            }
            switch (i) {
              case 0x100:
              case 0x101:
              case 0x102:
              case 259:
              case 0x104:
              case 261:
              case 262:
              case 263:
              case 0x108:
              case 265:
              case 266:
              case 267:
              case 268:
              case 269:
              case 270:
              case 271:
              case 0x110:
              case 273:
              case 274:
              case 275:
              case 276:
              case 277:
              case 278:
              case 279:
                x = 7;
                break matched2;
            }
            x = 8;
          }
          all.push(x);
        }
        const lens = all.bytes();
        this.lengths.set(lens);
        this.distances.set(repeated(5, 32));
        return;
      }
      case 2:
        this.readCodes(bits);
        return;
      default:
        throw new ThrownErrorProblem(damaged(Damage.BlockType));
    }
  }

  readCodes(bits: Pinned<Deflate64Bits>): void {
    this.hasFixedCodes = false;
    const lengths = 0x101 + bits.take(5);
    const distances = 1 + bits.take(5);
    const lens = zeros(19);
    const count = Math.min(19, 4 + bits.take(4));
    for (let i = 0; i < count; i++) {
      const symbol = ORDER_AT_HAND[i];
      const next = bits.take(3) & 255;
      lens[symbol % 19] = next;
    }
    const code = this.distances;
    if (code.set(lens) !== 0) throw new ThrownErrorProblem(damaged(Damage.CodeLengthsSet));
    const lens2 = zeros(320);
    const lens3 = lens2.subarray(0, lengths + distances);
    let unset = lens3;
    let previous: u8 | null = null;
    while (unset.length !== 0) {
      const codeLen = code.decode(bits);
      let len: u8 | null;
      let count: usize;
      if (codeLen !== null && codeLen === 16) {
        len = previous;
        count = 3 + bits.take(2);
      } else if (codeLen !== null && codeLen === 17) {
        len = 0;
        count = 3 + bits.take(3);
      } else if (codeLen !== null && codeLen === 18) {
        len = 0;
        count = 11 + bits.take(7);
      } else {
        len = codeLen !== null ? codeLen & 255 : null;
        count = 1;
      }
      const ref = new Ref<Bytes>(unset);
      const run = takeFirstMut(ref, count);
      unset = ref.value;
      if (!(len !== null && run !== null)) throw new ThrownErrorProblem(damaged(Damage.BitLengthRepeat));
      run.fill(len);
      previous = len;
    }
    const lengths2 = lens3.subarray(0, lengths);
    const distances2 = lens3.subarray(lengths);
    if (END_OF_BLOCK < lengths2.length && lengths2[END_OF_BLOCK] === 0) throw new ThrownErrorProblem(damaged(Damage.MissingEndOfBlock));
    const set2 = this.lengths.set(lengths2);
    if (!(set2 !== null && set2 === 0) && !(set2 !== null && lengths2.every(x => x <= 1)))
      throw new ThrownErrorProblem(damaged(Damage.LiteralLengthsSet));
    // As for Info-ZIP and 7-Zip, it need not be complete.
    const unused = this.distances.set(distances2);
    if ((unused !== null || null) === null) throw new ThrownErrorProblem(damaged(Damage.DistancesSet));
  }

  readSymbol(bits: Pinned<Deflate64Bits>): void {
    const literal = this.lengths.decode(bits);
    if (literal !== null && literal < 0x100) {
      this.window.push(literal & 255);
      return;
    }
    if (literal !== null && literal === END_OF_BLOCK) {
      this.endBlock(bits);
      return;
    }
    let base: usize;
    let extraBits: usize;
    if (literal !== null && literal < 285) {
      const pair = baseAndExtraBits((literal - 0x101) & 0xffff, 2);
      base = pair[0];
      extraBits = pair[1];
    } else if (literal !== null && literal === 285) {
      base = 0;
      extraBits = 16;
    } else {
      throw new ThrownErrorProblem(damaged(Damage.LiteralLengthCode));
    }
    let len: usize = 3 + base + bits.take(extraBits);
    const symbol = this.distances.decode(bits);
    if (symbol === null) throw new ThrownErrorProblem(damaged(Damage.DistanceCode));
    const [base2, extraBits2]: [usize, usize] = baseAndExtraBits(symbol, 1);
    const distance = 1 + base2 + bits.take(extraBits2);
    const from: usize | null = this.window.length >= distance ? this.window.length - distance : null;
    if (from === null) throw new ThrownErrorProblem(damaged(Damage.DistanceTooFarBack));
    while (len !== 0) {
      const count = Math.min(len, this.window.length - from);
      this.window.addFromWithin(from, from + count);
      len -= count;
    }
  }
}

class Room16U16u16 implements Value {
  constructor(readonly all: Inline<Lasting<[u16, u16][]>, 16>) {}
}
