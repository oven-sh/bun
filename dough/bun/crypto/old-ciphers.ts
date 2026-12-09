"use dough";
// RC2 (RFC 2268), RC4 and Blowfish. They look things up at places that depend on the key, so nothing here is secret.
import { load16 } from "dough";
import { Blowfish } from "./bcrypt.ts";
import { big32, fromHex, putBig32 } from "./bytes.ts";
import { Cipher, OfEight } from "./cipher.ts";

export class Rc4 extends Cipher {
  private readonly s = new Uint8Array(256);
  private i: u8 = 0;
  private j: u8 = 0;

  /** The key has a byte at least. */
  constructor(key: Uint8Array) {
    super();
    const s = this.s;
    for (let i = 0; i < 256; i++) s[i] = i;
    for (let i = 0, j = 0; i < 256; i++) {
      j = (j + s[i] + key[i % key.length]) & 255;
      [s[i], s[j]] = [s[j], s[i]];
    }
  }

  update(input: Uint8Array, out: Uint8Array): int {
    const s = this.s;
    let { i, j } = this;
    for (let at = 0; at < input.length; at++) {
      i = (i + 1) & 255;
      j = (j + s[i]) & 255;
      [s[i], s[j]] = [s[j], s[i]];
      out[at] = input[at] ^ s[(s[i] + s[j]) & 255];
    }
    this.i = i;
    this.j = j;
    return input.length;
  }
}

const PI =
  "d978f9c419ddb5ed28e9fd794aa0d89dc67e37832b76538e624c6488448bfba2179a59f587b34f1361456d8d09817d32bd8f40eb86b77b0bf09521225c6b4e82" +
  "54d66593ce60b21c7356c014a78cf1dc1275ca1f3bbee4d1423dd430a33cb6266fbf0eda4669075727f21d9bbc944303f811c7f690ef3ee706c3d52fc8661ed7" +
  "08e8eade8052eef784aa72ac354d6a2a961ad2715a1549744b9fd05e0418a4ecc2e0416e0f51cbcc2491af50a1f47039997c3a8523b8b47afc02365b25559731" +
  "2d5dfa98e38a92ae05df2910676cbac9d300e6cfe19ea82c6316013f58e289a90d38341bab33ffb0bb480c5fb9b1cd2ec5f3db47e5a59c770aa62068fe7fc1ad";
const TURNS = new Uint8Array([1, 2, 3, 5]);

export class Rc2 extends OfEight {
  private readonly keys = new Uint8Array(128);
  private readonly r = new Uint16Array(4);

  /** The key has a byte at least. */
  constructor(given: Uint8Array, effectiveBytes: 5 | 16, private readonly decrypts: boolean) {
    super();
    const key = given.subarray(0, 128), l = this.keys, table = fromHex(PI);
    l.set(key);
    for (let i = key.length; i < 128; i++) l[i] = table[(l[i - 1] + l[i - key.length]) & 255];
    l[128 - effectiveBytes] = table[l[128 - effectiveBytes]];
    for (let i = 127 - effectiveBytes; i >= 0; i--) l[i] = table[l[i + 1] ^ l[i + effectiveBytes]];
  }

  private term(i: int, j: int): i32 {
    const r = this.r, before = r[(i + 3) & 3];
    return load16(this.keys, 2 * j) + (before & r[(i + 2) & 3]) + (~before & r[(i + 1) & 3]);
  }

  private mash(): void {
    const r = this.r;
    for (let n = 0; n < 4; n++) {
      const i = this.decrypts ? 3 - n : n, key = load16(this.keys, 2 * (r[(i + 3) & 3] & 63));
      r[i] += this.decrypts ? 0 - key : key;
    }
  }

  block(eight: Uint8Array): void {
    const r = this.r;
    for (let i = 0; i < 4; i++) r[i] = load16(eight, 2 * i);
    for (let n = 0; n < 64; n++) {
      if (n === 20 || n === 44) this.mash();
      const j = this.decrypts ? 63 - n : n, i = j & 3, by = TURNS[i];
      if (this.decrypts) r[i] = (((r[i] >> by) | (r[i] << (16 - by))) & 65535) - this.term(i, j);
      else {
        r[i] += this.term(i, j);
        r[i] = (r[i] << by) | (r[i] >> (16 - by));
      }
    }
    for (let i = 0; i < 8; i++) eight[i] = r[i >> 1] >> (8 * (i & 1));
  }
}

export class Fish extends OfEight {
  private readonly fish: Blowfish;

  constructor(key: Uint8Array, decrypts: boolean) {
    super();
    this.fish = Blowfish.of(key, decrypts);
  }

  block(eight: Uint8Array): void {
    const fish = this.fish;
    fish.left = big32(eight, 0);
    fish.right = big32(eight, 4);
    fish.encrypt();
    putBig32(eight, 0, fish.left);
    putBig32(eight, 4, fish.right);
  }
}

/** CFB */
export class FishInStream extends Cipher {
  private readonly fish: Fish;
  private readonly chain: Uint8Array;
  private used: int = 8;

  constructor(key: Uint8Array, iv: Uint8Array, private readonly decrypts: boolean) {
    super();
    this.fish = new Fish(key, false);
    this.chain = iv.slice();
  }

  update(input: Uint8Array, out: Uint8Array): int {
    for (let i = 0; i < input.length; i++) {
      if (this.used === 8) this.fish.block(this.chain), (this.used = 0);
      out[i] = input[i] ^ this.chain[this.used];
      this.chain[this.used++] = this.decrypts ? input[i] : out[i];
    }
    return input.length;
  }
}
