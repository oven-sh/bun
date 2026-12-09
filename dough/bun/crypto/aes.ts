"use dough";
"use on demand";
// FIPS 197, and the modes ECB, CBC and CTR of SP 800-38A.
import { add, addSaturated, aesInverseLast, aesInverseRound, aesLast, aesRound, and, as32, as8, at128, blocksBefore, check, declassify, gtSigned, lane, load, willWrite } from "dough";
import { load32, loadBlock, loadPart, pick32, repeat, rotl32, rotl32s, shuffle, slide, splat32, splat8, store, store32, storePart, u32x4, u8x16, widestAes, withAes, xor, xor3 } from "dough";
import type { Cpu } from "dough";
import { big32, putBig32 } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";

export type Rounds = Int<10, 14>;
export const KEYS = 240;

/** The S-box and its inverse. Of each half, the last row, and then the difference of each row and the next. */
const BOXES = new Uint8Array(512);
{
  const plain = new Uint8Array(512);
  const times3 = (x: u8): u8 => (x ^ (x << 1) ^ (x >> 7) * 0x11b) & 255;
  const powers = new Uint8Array(255);
  for (let i = 0, x: u8 = 1; i < 255; i++, x = times3(x)) powers[i] = x;
  for (let i = -1; i < 255; i++) {
    const inverse = i < 0 ? 0 : powers[(255 - i) % 255] * 0x101;
    const s = (inverse ^ (inverse >> 7) ^ (inverse >> 6) ^ (inverse >> 5) ^ (inverse >> 4) ^ 0x63) & 255;
    plain[i < 0 ? 0 : powers[i]] = s;
    plain[256 + s] = i < 0 ? 0 : powers[i];
  }
  for (let i = 0; i < 512; i++) BOXES[i] = plain[i ^ 0x70] ^ ((i & 0x70) === 0 ? 0 : plain[(i ^ 0x70) + 16]);
}

function lookedUp<W extends Width>(d: Cpu<W>, x: U8<W>, box: 0 | 256): U8<W> {
  check(BOXES.length >= 512);
  let lower = x;
  let upper = xor(x, splat8(d, 128));
  let found = splat8(d, 0);
  for (let row = 0; row < 128; row += 16) {
    found = xor3(found, shuffle(loadBlock(d, BOXES, box + row), lower), shuffle(loadBlock(d, BOXES, box + 128 + row), upper));
    lower = addSaturated(lower, splat8(d, 16));
    upper = addSaturated(upper, splat8(d, 16));
  }
  return found;
}

function doubled<W extends Width>(d: Cpu<W>, x: U8<W>): U8<W> {
  return xor(add(x, x), and(gtSigned(splat8(d, 0), x), splat8(d, 0x1b)));
}

function mixed<W extends Width>(d: Cpu<W>, x: U8<W>): U8<W> {
  const next = as8(rotl32s(as32(x), 24));
  const pairs = xor(x, next);
  return xor3(doubled(d, pairs), next, as8(rotl32s(as32(pairs), 16)));
}

function round<W extends Width>(d: Cpu<W>, x: U8<W>, key: U8<W>, isLast: boolean): U8<W> {
  "use inline";
  const aes = withAes(d);
  if (aes !== null) return isLast ? aesLast(aes, x, key) : aesRound(aes, x, key);
  const y = lookedUp(d, shuffle(x, repeat(d, u8x16(0, 5, 10, 15, 4, 9, 14, 3, 8, 13, 2, 7, 12, 1, 6, 11))), 0);
  return xor(isLast ? y : mixed(d, y), key);
}

function inverseRound<W extends Width>(d: Cpu<W>, x: U8<W>, key: U8<W>, isLast: boolean): U8<W> {
  "use inline";
  const aes = withAes(d);
  if (aes !== null) return isLast ? aesInverseLast(aes, x, key) : aesInverseRound(aes, x, key);
  const y = lookedUp(d, shuffle(x, repeat(d, u8x16(0, 13, 10, 7, 4, 1, 14, 11, 8, 5, 2, 15, 12, 9, 6, 3))), 256);
  return xor(isLast ? y : mixed(d, xor(y, doubled(d, doubled(d, xor(y, as8(rotl32s(as32(y), 16))))))), key);
}

/** `key` has 16, 24 or 32 bytes. */
export function expand(key: In, keys: Hidden): Rounds {
  check(keys.length >= KEYS && (key.length === 16 || key.length === 24 || key.length === 32));
  const rounds = (key.length >> 2) + 6;
  keys.set(key);
  widestAes(wide => {
    const d = at128(wide);
    let constant: u8 = 1;
    for (let at = 24; key.length === 24 && at < 208; at += 4) {
      let word: u32 = load32(keys, at - 4);
      if (at % 24 === 0) {
        word = (rotl32(lane(as32(round(d, as8(splat32(d, word)), splat8(d, 0), true)), 0), 24) ^ constant) >>> 0;
        constant = (constant << 1) & 255;
      }
      store32(keys, at, (load32(keys, at - 24) ^ word) >>> 0);
    }
    let before = load(d, keys, 0), last = load(d, keys, key.length - 16);
    for (let at = key.length; key.length !== 24 && at <= rounds * 16; at += 16) {
      const isFirst = (at & (key.length - 1)) === 0, word = as8(pick32(as32(last), 3, 3, 3, 3));
      const more = round(d, isFirst ? as8(rotl32s(as32(word), 24)) : word, as8(splat32(d, isFirst ? constant : 0)), true);
      const pairs = xor(before, slide(splat8(d, 0), before, 12)), next = xor3(pairs, slide(splat8(d, 0), pairs, 8), more);
      store(keys, at, next);
      before = key.length === 16 ? next : last;
      last = next;
      if (isFirst) constant = ((constant << 1) ^ (constant >> 7) * 0x11b) & 255;
    }
  });
  return rounds;
}

function keyAt<W extends Width>(d: Cpu<W>, keys: In, i: Int<0, 14>): Secret<U8<W>> {
  "use inline";
  return loadBlock(d, keys, i * 16);
}

export function encrypted<W extends Width>(d: Cpu<W>, keys: In, rounds: Rounds, block: U8<W>): Secret<U8<W>> {
  "use inline";
  let x = xor(block, keyAt(d, keys, 0));
  for (let i = 1; i < rounds; i++) x = round(d, x, keyAt(d, keys, i), false);
  return round(d, x, keyAt(d, keys, rounds), true);
}

export function reversed<W extends Width>(d: Cpu<W>, x: U8<W>): U8<W> {
  "use inline";
  return shuffle(x, repeat(d, u8x16(15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0)));
}

const STEPS = new Uint32Array([0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0]);

/**
 * Hands `each` the key stream for what begins at `at`, four vectors at a time, and `rest` one. `during` is called eight times while the four are made.
 * `first` is the counter with its bytes reversed. Its 32 bits wrap.
 */
export function counting<W extends Width>(
  d: Cpu<W>,
  keys: In,
  rounds: Rounds,
  first: Secret<u32x4>,
  length: int,
  during: (at: int, step: u8) => void,
  each: (at: int, a: Secret<U8<W>>, b: Secret<U8<W>>, c: Secret<U8<W>>, e: Secret<U8<W>>) => void,
  between: () => void,
  rest: (at: int, count: Int<1, 64>, a: Secret<U8<W>>) => void,
): void {
  "use inline";
  const step = repeat(d, u32x4(d.bytes >> 4, 0, 0, 0));
  let counter = add(repeat(d, first), load(d, STEPS, 0));
  const next = (): U8<W> => {
    const block = reversed(d, as8(counter));
    counter = add(counter, step);
    return block;
  };
  let at = 0;
  for (; at + 4 * d.bytes <= length; at += 4 * d.bytes) {
    const start = keyAt(d, keys, 0);
    let a = xor(next(), start), b = xor(next(), start), c = xor(next(), start), e = xor(next(), start);
    const four = (i: Int<0, 14>, isLast: boolean): void => {
      const key = keyAt(d, keys, i);
      [a, b, c, e] = [round(d, a, key, isLast), round(d, b, key, isLast), round(d, c, key, isLast), round(d, e, key, isLast)];
    };
    for (const i of [1, 2, 3, 4, 5, 6, 7, 8]) {
      four(i, false);
      during(at, i);
    }
    for (let i = 9; i < rounds; i++) four(i, false);
    four(rounds, true);
    each(at, a, b, c, e);
  }
  if (at > 0) between();
  for (; at < length; at += d.bytes) rest(at, Math.min(length - at, d.bytes), encrypted(d, keys, rounds, next()));
}

/** What it writes is public from then on. `out` may be `input`. */
export class Aes implements Value {
  private readonly keys: Hidden = new Uint8Array(KEYS);
  private readonly rounds: Rounds;

  constructor(key: In, toDecrypt: boolean) {
    const rounds = (this.rounds = expand(key, this.keys));
    if (!toDecrypt) return;
    const forward = this.keys.slice();
    widestAes(wide => {
      const d = at128(wide);
      const zero = splat8(d, 0);
      for (let i = 0; i <= rounds; i++) {
        const k = load(d, forward, (rounds - i) * 16);
        store(this.keys, i * 16, i === 0 || i === rounds ? k : inverseRound(d, round(d, k, zero, true), zero, false));
      }
    });
  }

  /** To encrypt with another one that is as long. Nothing is left of the last. */
  rekey(key: In): void {
    check(expand(key, this.keys) === this.rounds);
  }

  forget(): void {
    this.keys.fill(0);
  }

  /** `counter` is public. It is left where the next call goes on. */
  count(counter: Uint8Array, input: In, out: Uint8Array): void {
    for (let from = 0; from < input.length; ) {
      const low = big32(counter, 12);
      const part = input.subarray(from, from + (2 ** 32 - low) * 16);
      widestAes(d => count(d, this.keys, this.rounds, counter, part, out.subarray(from)));
      from += part.length;
      let carry = (part.length + 15) >> 4;
      for (let at = 12; at >= 0; at -= 4) {
        const sum = big32(counter, at) + carry;
        putBig32(counter, at, sum >>> 0);
        carry = sum >= 2 ** 32 ? 1 : 0;
      }
    }
  }

  /** Encrypts one block, which stays secret. */
  again(block: Hidden): void {
    widestAes(d => store(block, 0, encrypted(at128(d), this.keys, this.rounds, load(at128(d), block, 0))));
  }

  back(block: Hidden): void {
    widestAes(d => store(block, 0, decrypted(at128(d), this.keys, this.rounds, load(at128(d), block, 0))));
  }

  /** Whole blocks in CBC, or in ECB if `chain` is empty. */
  encrypt(chain: Uint8Array, input: In, out: Uint8Array): void {
    if (chain.length >= 16) widestAes(d => encrypt(at128(d), this.keys, this.rounds, chain, input, out));
    else widestAes(d => encryptEach(d, this.keys, this.rounds, input, out));
  }

  /** Whole blocks in OFB */
  feedOn(stream: Hidden, input: Uint8Array, out: Uint8Array): void {
    widestAes(d => feedOn(at128(d), this.keys, this.rounds, stream, input, out));
  }

  /** Whole blocks in CFB. `out` is not `input`. */
  feedBack(chain: Uint8Array, input: Uint8Array, out: Uint8Array, decrypts: boolean): void {
    widestAes(d => feedBack(at128(d), this.keys, this.rounds, chain, input, out, decrypts));
  }

  decrypt(chain: Uint8Array, input: Uint8Array, out: Uint8Array): void {
    widestAes(d => decrypt(d, this.keys, this.rounds, chain, input, out));
  }
}

function count<W extends Width>(d: Cpu<W>, keys: In, rounds: Rounds, counter: Uint8Array, input: In, out: Uint8Array): void {
  check(keys.length >= KEYS && out.length >= input.length);
  willWrite(out);
  const one = (at: int, stream: U8<W>): void => store(out, at, declassify(xor(load(d, input, at), stream)));
  counting(
    d,
    keys,
    rounds,
    as32(reversed(at128(d), load(at128(d), counter, 0))),
    input.length,
    () => {},
    (at, a, b, c, e) => {
      one(at, a);
      one(at + d.bytes, b);
      one(at + 2 * d.bytes, c);
      one(at + 3 * d.bytes, e);
    },
    () => {},
    (at, n, a) => storePart(out, at, declassify(xor(loadPart(d, input, at, n), a)), n),
  );
}

function encrypt(d: Cpu<128>, keys: In, rounds: Rounds, chain: Uint8Array, input: In, out: Uint8Array): void {
  check(keys.length >= KEYS && out.length >= input.length);
  willWrite(out);
  let last = load(d, chain, 0);
  for (let at = 0; at + 16 <= input.length; at += 16) {
    last = declassify(encrypted(d, keys, rounds, xor(load(d, input, at), last)));
    store(out, at, last);
  }
  store(chain, 0, last);
}

type Four<W extends Width> = [U8<W>, U8<W>, U8<W>, U8<W>];

function fourAt<W extends Width>(d: Cpu<W>, bytes: In, at: int): Secret<Four<W>> {
  "use inline";
  return [load(d, bytes, at), load(d, bytes, at + d.bytes), load(d, bytes, at + 2 * d.bytes), load(d, bytes, at + 3 * d.bytes)];
}

function throughRounds<W extends Width>(d: Cpu<W>, keys: In, rounds: Rounds, four: Four<W>, isInverse: boolean): Secret<Four<W>> {
  "use inline";
  const first = keyAt(d, keys, 0);
  let all = four.map(x => xor(x, first)) as Four<W>;
  const step = (i: Int<0, 14>, isLast: boolean): void => {
    const key = keyAt(d, keys, i);
    all = all.map(x => (isInverse ? inverseRound(d, x, key, isLast) : round(d, x, key, isLast))) as Four<W>;
  };
  for (let i = 1; i < rounds; i++) step(i, false);
  step(rounds, true);
  return all;
}

function putFour<W extends Width>(d: Cpu<W>, out: Uint8Array, at: int, four: Secret<Four<W>>): void {
  "use inline";
  four.map((x, i) => store(out, at + i * d.bytes, declassify(x)));
}

function encryptEach<W extends Width>(d: Cpu<W>, keys: In, rounds: Rounds, input: In, out: Uint8Array): void {
  check(keys.length >= KEYS && out.length >= input.length);
  willWrite(out);
  let at = 0;
  for (; at + 4 * d.bytes <= input.length; at += 4 * d.bytes) putFour(d, out, at, throughRounds(d, keys, rounds, fourAt(d, input, at), false));
  for (; at + 16 <= input.length; at += 16) store(out, at, declassify(encrypted(at128(d), keys, rounds, load(at128(d), input, at))));
}

function feedOn(d: Cpu<128>, keys: In, rounds: Rounds, stream: Hidden, input: Uint8Array, out: Uint8Array): void {
  check(keys.length >= KEYS && out.length >= input.length);
  willWrite(out);
  let last = load(d, stream, 0);
  for (let at = 0; at + 16 <= input.length; at += 16) {
    last = encrypted(d, keys, rounds, last);
    store(out, at, declassify(xor(load(d, input, at), last)));
  }
  store(stream, 0, last);
}

function feedBack(d: Cpu<128>, keys: In, rounds: Rounds, chain: Uint8Array, input: Uint8Array, out: Uint8Array, decrypts: boolean): void {
  check(keys.length >= KEYS && out.length >= input.length);
  willWrite(out);
  let last = load(d, chain, 0);
  for (let at = 0; at + 16 <= input.length; at += 16) {
    const given = load(d, input, at), result = declassify(xor(given, encrypted(d, keys, rounds, last)));
    store(out, at, result);
    last = decrypts ? given : result;
  }
  store(chain, 0, last);
}

function decrypted<W extends Width>(d: Cpu<W>, keys: In, rounds: Rounds, blocks: U8<W>): Secret<U8<W>> {
  "use inline";
  check(keys.length >= KEYS);
  let x = xor(blocks, keyAt(d, keys, 0));
  for (let i = 1; i < rounds; i++) x = inverseRound(d, x, keyAt(d, keys, i), false);
  return inverseRound(d, x, keyAt(d, keys, rounds), true);
}

function decrypt<W extends Width>(d: Cpu<W>, keys: In, rounds: Rounds, chain: Uint8Array, input: Uint8Array, out: Uint8Array): void {
  check(keys.length >= KEYS && out.length >= input.length);
  willWrite(out);
  const isChained = chain.length >= 16;
  let last = isChained ? loadBlock(d, chain, 0) : splat8(d, 0);
  let at = 0;
  for (; at + 4 * d.bytes < input.length; at += 4 * d.bytes) {
    const given = fourAt(d, input, at), plain = throughRounds(d, keys, rounds, given, true);
    putFour(d, out, at, isChained ? (plain.map((x, i) => xor(x, blocksBefore(i === 0 ? last : given[i - 1], given[i]))) as Four<W>) : plain);
    last = declassify(given[3]);
  }
  for (; at < input.length; at += d.bytes) {
    const n = Math.min(input.length - at, d.bytes);
    const blocks = loadPart(d, input, at, n);
    let x = decrypted(d, keys, rounds, blocks);
    if (isChained) {
      x = xor(x, blocksBefore(last, blocks));
      last = blocks;
      if (at + n === input.length) store(chain, 0, load(at128(d), input, input.length - 16));
    }
    storePart(out, at, declassify(x), n);
  }
}
