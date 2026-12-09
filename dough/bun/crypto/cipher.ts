"use dough";
// Ciphers for messages that come in parts (SP 800-38A), and the wrapping of keys (RFC 3394).
import { conceal, declassify, mask32, u64 } from "dough";
import { Aes } from "./aes.ts";
import { big64, putBig64 } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { Des } from "./des.ts";
import { GcmStream } from "./gcm.ts";

export const enum Mode {
  Ecb,
  Cbc,
  Ctr,
  Ofb,
  Cfb,
  Gcm,
  Cfb8,
}

export abstract class Cipher {
  /** `out` has room for what is ready, and is not `input`. It returns how much it has written. */
  abstract update(input: Uint8Array, out: Uint8Array): int;
}

export abstract class OfEight {
  /** In place */
  abstract block(eight: Uint8Array): void;

  /** Whole blocks in CBC, or in ECB if `chain` is empty. */
  run(chain: Uint8Array, input: Uint8Array, out: Uint8Array, isBack: boolean): void {
    for (let at = 0; at + 8 <= input.length; at += 8) {
      const eight = out.subarray(at, at + 8);
      eight.set(input.subarray(at, at + 8));
      if (isBack) this.block(eight);
      for (let i = 0; i < chain.length; i++) eight[i] ^= chain[i];
      if (!isBack) this.block(eight);
      chain.set((isBack ? input : out).subarray(at, at + chain.length));
    }
  }
}

/** ECB and CBC */
export class InBlocks extends Cipher {
  private readonly aes: Aes | null;
  private readonly des: Des | null;
  readonly size: 8 | 16;
  private readonly chain: Uint8Array;
  private readonly pending: Hidden = new Uint8Array(16);
  /** How much is pending. */
  count: int = 0;
  pads = true;

  constructor(isAes: boolean, key: In, iv: Uint8Array, readonly decrypts: boolean, private readonly other: OfEight | null = null) {
    super();
    this.aes = isAes ? new Aes(key, this.decrypts) : null;
    this.des = isAes || this.other !== null ? null : new Des(key, this.decrypts);
    this.size = isAes ? 16 : 8;
    this.chain = iv.slice();
  }

  private run(input: In, out: Uint8Array): void {
    if (this.aes !== null && this.decrypts) this.aes.decrypt(this.chain, declassify(input), out);
    else if (this.aes !== null) this.aes.encrypt(this.chain, input, out);
    else if (this.des !== null && this.decrypts) this.des.decrypt(this.chain, declassify(input), out);
    else if (this.des !== null) this.des.encrypt(this.chain, input, out);
    else this.other?.run(this.chain, declassify(input), out, this.decrypts);
  }

  readyAfter(more: int): int {
    const total = this.count + more;
    return total - (this.decrypts && this.pads && total > 0 && total % this.size === 0 ? this.size : total % this.size);
  }

  update(input: Uint8Array, out: Uint8Array): int {
    const size = this.size;
    const total = this.count + input.length;
    const ready = this.readyAfter(input.length);
    const head = this.count > 0 && ready > 0 ? size - this.count : 0;
    const used = Math.max(ready - this.count, 0);
    if (this.count > 0 && ready > 0) {
      this.pending.set(input.subarray(0, head), this.count);
      this.run(this.pending.subarray(0, size), out);
      this.count = 0;
    }
    if (used > head) this.run(input.subarray(head, used), out.subarray(ready - (used - head)));
    this.pending.set(input.subarray(used), this.count);
    this.count = total - ready;
    return ready;
  }

  /** What is pending is less than a block to encrypt, and just that to decrypt. -1 if the padding is wrong. */
  finish(out: Uint8Array): int {
    const size = this.size;
    if (!this.decrypts) this.pending.fill(size - this.count, this.count);
    this.run(this.pending.subarray(0, size), out);
    if (!this.decrypts || !this.pads) return size;
    const last = conceal(out.subarray(0, size));
    const padding = last[size - 1];
    let wrong = mask32(padding === 0) | mask32(padding > size);
    for (let i = 0; i < size; i++) wrong |= mask32(padding >= size - i) & (last[i] ^ padding);
    return declassify(wrong === 0) ? size - declassify(padding) : -1;
  }
}

/** CTR, OFB and CFB, of AES */
export class InStream extends Cipher {
  private readonly aes: Aes;
  private readonly chain: Uint8Array;
  private readonly stream: Hidden = new Uint8Array(16);
  private used: int = 16;

  constructor(private readonly mode: Mode, key: In, iv: Uint8Array, private readonly decrypts: boolean) {
    super();
    this.aes = new Aes(key, false);
    this.chain = iv.slice();
    if (this.mode === Mode.Ofb) this.stream.set(iv);
  }

  private refill(): void {
    this.used = 0;
    if (this.mode === Mode.Ofb) return this.aes.again(this.stream);
    this.stream.set(this.chain);
    this.aes.again(this.stream);
    if (this.mode === Mode.Ctr) for (let i = 15; i >= 0 && (i === 15 || this.chain[i + 1] === 0); i--) this.chain[i]++;
  }

  update(input: Uint8Array, out: Uint8Array): int {
    for (let i = 0; i < input.length; i++) {
      if (this.used === 16 && input.length - i >= 16) {
        const end = input.length - ((input.length - i) & 15);
        if (this.mode === Mode.Ctr) this.aes.count(this.chain, input.subarray(i, end), out.subarray(i));
        else if (this.mode === Mode.Ofb) this.aes.feedOn(this.stream, input.subarray(i, end), out.subarray(i));
        else this.aes.feedBack(this.chain, input.subarray(i, end), out.subarray(i), this.decrypts);
        i = end - 1;
        continue;
      }
      if (this.used === 16) this.refill();
      out[i] = declassify(input[i] ^ this.stream[this.used]);
      if (this.mode === Mode.Cfb) this.chain[this.used] = this.decrypts ? input[i] : out[i];
      this.used++;
    }
    return input.length;
  }
}

/** CFB-8 */
export class ByBytes extends Cipher {
  private readonly aes: Aes;
  private readonly chain: Uint8Array;
  private readonly stream: Hidden = new Uint8Array(16);

  constructor(key: In, iv: Uint8Array, private readonly decrypts: boolean) {
    super();
    this.aes = new Aes(key, false);
    this.chain = iv.slice();
  }

  update(input: Uint8Array, out: Uint8Array): int {
    for (let i = 0; i < input.length; i++) {
      this.stream.set(this.chain);
      this.aes.again(this.stream);
      out[i] = declassify(input[i] ^ this.stream[0]);
      this.chain.copyWithin(0, 1);
      this.chain[15] = this.decrypts ? input[i] : out[i];
    }
    return input.length;
  }
}

export class Authenticated extends Cipher {
  readonly gcm: GcmStream;

  constructor(key: In, nonce: Uint8Array, decrypts: boolean) {
    super();
    this.gcm = new GcmStream(key, nonce, !decrypts);
  }

  update(input: Uint8Array, out: Uint8Array): int {
    this.gcm.update(input, out);
    return input.length;
  }
}

const EXPECTED: u64 = 0xa6a6a6a6a6a6a6a6n;

/** `secret` has at least two groups of eight bytes. */
export function wrap(key: In, secret: In): Uint8Array {
  const aes = new Aes(key, false);
  const all: Hidden = new Uint8Array(secret.length + 8), block: Hidden = new Uint8Array(16);
  all.set(secret, 8);
  putBig64(block, 0, EXPECTED);
  for (let step = 1, at = 8; step <= (secret.length >> 3) * 6; step++, at = at + 8 < all.length ? at + 8 : 8) {
    block.set(all.subarray(at, at + 8), 8);
    aes.again(block);
    putBig64(block, 0, big64(block, 0) ^ u64(step));
    all.set(block.subarray(8), at);
  }
  all.set(block.subarray(0, 8));
  return declassify(all);
}

/** Null if it is not authentic. */
export function unwrap(key: In, wrapped: Uint8Array): Hidden | null {
  const aes = new Aes(key, true);
  const all = conceal(wrapped), block = all.slice(0, 16);
  for (let step = ((wrapped.length >> 3) - 1) * 6, at = all.length - 8; step >= 1; step--, at = at > 8 ? at - 8 : all.length - 8) {
    putBig64(block, 0, big64(block, 0) ^ u64(step));
    block.set(all.subarray(at, at + 8), 8);
    aes.back(block);
    all.set(block.subarray(8), at);
  }
  return declassify(big64(block, 0) === EXPECTED) ? all.slice(8) : null;
}
