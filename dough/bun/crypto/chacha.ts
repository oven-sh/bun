"use dough";
"use on demand";
// RFC 8439.
import { add, as32, as64, as8, at256, block, check, declassify, evenBlocks, lane, load, load32, loadBlock, loadPart, oddBlocks, pick32, repeat, rotl32s } from "dough";
import { isArm64, shuffle, simd128, simd256, early512, store, storePart, u32x4, u64, withAvx3, xor, willWrite } from "dough";
import type { Cpu } from "dough";
import { isSame } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { Poly1305 } from "./poly1305.ts";

const STEPS = new Uint32Array([0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0]);

/** In memory, because clang makes slow code of shuffles that it knows. */
const TURNS = new Uint8Array(64);
for (let i = 0; i < 64; i++) TURNS[i] = (i & 12) | ((i - (i >> 5) - 1) & 3);

function turned<W extends Width>(d: Cpu<W>, turns: Uint8Array, x: U32<W>, by: 8 | 16): U32<W> {
  "use inline";
  return withAvx3(d) !== null ? rotl32s(x, by) : as32(shuffle(as8(x), load(d, turns, by * 4 - 32)));
}

/** The four rows of a state. Each block of the vectors belongs to another one. */
class Rows<W extends Width> implements Value {
  constructor(
    public a: Secret<U32<W>>,
    public b: Secret<U32<W>>,
    public c: Secret<U32<W>>,
    public e: Secret<U32<W>>,
  ) {}

  half(d: Cpu<W>, turns: Uint8Array, first: 8 | 16, second: 7 | 12): void {
    "use inline";
    this.a = add(this.a, this.b);
    this.e = turned(d, turns, xor(this.e, this.a), first);
    this.c = add(this.c, this.e);
    this.b = rotl32s(xor(this.b, this.c), second);
  }

  /** Makes columns of the diagonals, or goes back. */
  twist(d: Cpu<W>, isBack: boolean): void {
    "use inline";
    this.a = isBack ? pick32(this.a, 1, 2, 3, 0) : pick32(this.a, 3, 0, 1, 2);
    this.c = isBack ? pick32(this.c, 3, 0, 1, 2) : pick32(this.c, 1, 2, 3, 0);
    this.e = pick32(this.e, 2, 3, 0, 1);
  }

  /** The key stream, in order. */
  plus(d: Cpu<W>, start: Rows<W>): Rows<W> {
    "use inline";
    const a = add(this.a, start.a), b = add(this.b, start.b), c = add(this.c, start.c), e = add(this.e, start.e);
    if (d.bytes === 16) return new Rows(a, b, c, e);
    const p = evenBlocks(a, b), q = oddBlocks(a, b), r = evenBlocks(c, e), s = oddBlocks(c, e);
    return d.bytes === 32 ? new Rows(p, r, q, s) : new Rows(evenBlocks(p, r), evenBlocks(q, s), oddBlocks(p, r), oddBlocks(q, s));
  }

  apply(d: Cpu<W>, input: In, out: Uint8Array, from: int): void {
    "use inline";
    const whole = (at: int, stream: U32<W>): void => store(out, at, declassify(xor(load(d, input, at), as8(stream))));
    if (from + 4 * d.bytes <= input.length) {
      whole(from, this.a);
      whole(from + d.bytes, this.b);
      whole(from + 2 * d.bytes, this.c);
      whole(from + 3 * d.bytes, this.e);
      return;
    }
    let { a, b, c } = this;
    for (let at = from; at < input.length; at += d.bytes) {
      const n = Math.min(input.length - at, d.bytes);
      storePart(out, at, declassify(xor(loadPart(d, input, at, n), as8(a))), n);
      [a, b, c] = [b, c, this.e];
    }
  }
}

/** If `isKeyed`, the block before the first makes the result. */
function run<W extends Width>(d: Cpu<W>, key: In, last: Secret<u32x4>, isKeyed: boolean, input: In, out: Uint8Array): Poly1305 {
  const turns = TURNS.subarray(0, 64);
  check(key.length >= 32 && out.length >= input.length && turns.length >= 64);
  willWrite(out);
  const step = repeat(d, u32x4(d.bytes >> 4, 0, 0, 0));
  let counter = add(repeat(d, last), load(d, STEPS, 0));
  let before = add(counter, repeat(d, u32x4(0xffffffff, 0, 0, 0)));
  let mac = new Poly1305(0n, 0n, 0n, 0n);
  const from = (e: U32<W>): Rows<W> => new Rows(repeat(d, u32x4(0x61707865, 0x3320646e, 0x79622d32, 0x6b206574)), as32(loadBlock(d, key, 0)), as32(loadBlock(d, key, 16)), e);
  for (let at = 0, wantsKey = isKeyed; wantsKey || at < input.length; wantsKey = false) {
    const second = add(counter, step);
    const third = wantsKey ? before : add(second, step);
    const x = from(counter), y = from(second), z = from(third);
    for (let i = 0; i < 10; i++) {
      for (const isBack of [false, true]) {
        x.half(d, turns, 16, 12);
        y.half(d, turns, 16, 12);
        z.half(d, turns, 16, 12);
        x.half(d, turns, 8, 7);
        y.half(d, turns, 8, 7);
        z.half(d, turns, 8, 7);
        x.twist(d, isBack);
        y.twist(d, isBack);
        z.twist(d, isBack);
      }
    }
    x.plus(d, from(counter)).apply(d, input, out, at);
    y.plus(d, from(second)).apply(d, input, out, at + 4 * d.bytes);
    if (wantsKey) {
      const r = as64(block(add(z.a, from(third).a), 0)), s = as64(block(add(z.b, from(third).b), 0));
      mac = new Poly1305(lane(r, 0), lane(r, 1), lane(s, 0), lane(s, 1));
      counter = add(second, step);
      at += 8 * d.bytes;
    } else {
      z.plus(d, from(third)).apply(d, input, out, at + 8 * d.bytes);
      counter = add(third, step);
      at += 12 * d.bytes;
    }
  }
  return mac;
}

function start(key: In, counter: u32, nonce: In, isKeyed: boolean, input: In, out: Uint8Array): Poly1305 {
  const last = u32x4(counter, load32(nonce, 0), load32(nonce, 4), load32(nonce, 8));
  const most = early512();
  if (most !== null) return input.length > 8192 ? run(most, key, last, isKeyed, input, out) : run(at256(most), key, last, isKeyed, input, out);
  // Pairs of registers would be too many.
  const more = isArm64() ? null : simd256();
  return more !== null ? run(more, key, last, isKeyed, input, out) : run(simd128(), key, last, isKeyed, input, out);
}

export function chacha20(key: In, counter: u32, nonce: In, input: In, out: Uint8Array): void {
  start(key, counter, nonce, false, input, out);
}

export class ChaChaPoly implements Value {
  private readonly key: Hidden;
  private readonly tag: Hidden = new Uint8Array(16);

  constructor(key: In) {
    this.key = key.slice();
  }

  private authenticate(mac: Poly1305, extra: Uint8Array, text: Uint8Array): void {
    mac.padded(extra, this.tag);
    mac.padded(text, this.tag);
    mac.block(u64(extra.length), u64(text.length), 1n);
    mac.finish(this.tag);
  }

  /** As in `Gcm`. */
  seal(nonce: In, extra: Uint8Array, input: In, out: Uint8Array): void {
    this.authenticate(start(this.key, 1, nonce, true, input, out), extra, out.subarray(0, input.length));
    out.set(declassify(this.tag), input.length);
  }

  open(nonce: In, extra: Uint8Array, input: Uint8Array, out: Uint8Array): boolean {
    if (input.length < 16) return false;
    const text = input.subarray(0, input.length - 16);
    this.authenticate(start(this.key, 1, nonce, true, text.subarray(0, 0), out), extra, text);
    if (!declassify(isSame(this.tag, input.subarray(text.length)))) return false;
    start(this.key, 1, nonce, false, text, out);
    return true;
  }
}
