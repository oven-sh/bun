"use dough";
// bcrypt, as Provos and Mazières describe it. Blowfish looks things up at places that depend on the key, so nothing here is secret.
import { big32, fromHex } from "./bytes.ts";
import { PI } from "./pi.ts";

const SUBKEYS = 18;

function fractionOfPi(): Uint32Array {
  const bytes = fromHex(PI), words = new Uint32Array(SUBKEYS + 4 * 256);
  for (let i = 0; i < words.length; i++) words[i] = big32(bytes, 4 * i);
  return words;
}

let initial: Uint32Array | null = null;

/** Over and over */
function wordsOf(bytes: Uint8Array): Uint32Array {
  const words = new Uint32Array(SUBKEYS);
  for (let i = 0; i < SUBKEYS * 4; i++) words[i >> 2] = (words[i >> 2] << 8) | bytes[i % bytes.length];
  return words;
}

export class Blowfish {
  private readonly p = new Uint32Array(SUBKEYS);
  private readonly s = new Uint32Array(1024);
  left: u32 = 0;
  right: u32 = 0;

  constructor(from: Uint32Array) {
    this.p.set(from.subarray(0, SUBKEYS));
    this.s.set(from.subarray(SUBKEYS));
  }

  /** The key has a byte at least. */
  static of(key: Uint8Array, toDecrypt: boolean): Blowfish {
    const made = new Blowfish((initial ??= fractionOfPi()));
    made.expand(wordsOf(key.subarray(0, 72)), new Uint32Array(4));
    const p = made.p;
    for (let i = 0; toDecrypt && i < SUBKEYS / 2; i++) [p[i], p[SUBKEYS - 1 - i]] = [p[SUBKEYS - 1 - i], p[i]];
    return made;
  }

  private f(x: u32): u32 {
    const s = this.s;
    return ((((s[x >>> 24] + s[256 + ((x >>> 16) & 255)]) >>> 0) ^ s[512 + ((x >>> 8) & 255)]) + s[768 + (x & 255)]) >>> 0;
  }

  encrypt(): void {
    let left = this.left;
    let right = this.right;
    for (let i = 0; i < 16; i += 2) {
      left = (left ^ this.p[i]) >>> 0;
      right = (right ^ this.f(left) ^ this.p[i + 1]) >>> 0;
      left = (left ^ this.f(right)) >>> 0;
    }
    this.left = (right ^ this.p[17]) >>> 0;
    this.right = (left ^ this.p[16]) >>> 0;
  }

  private refill(table: Uint32Array, salt: Uint32Array, from: int): void {
    for (let i = 0; i + 1 < table.length; i += 2) {
      this.left = (this.left ^ salt[(from + i) & 3]) >>> 0;
      this.right = (this.right ^ salt[(from + i + 1) & 3]) >>> 0;
      this.encrypt();
      table[i] = this.left;
      table[i + 1] = this.right;
    }
  }

  expand(key: Uint32Array, salt: Uint32Array): void {
    for (let i = 0; i < SUBKEYS; i++) this.p[i] ^= key[i];
    this.left = this.right = 0;
    this.refill(this.p, salt, 0);
    this.refill(this.s, salt, SUBKEYS);
  }
}

const MAGIC: u32[] = [0x4f727068, 0x65616e42, 0x65686f6c, 0x64657253, 0x63727944, 0x6f756274];

/** `salt` has 16 bytes, and `key` from 1 to 72. */
export function bcrypt(cost: Int<4, 31>, salt: Uint8Array, key: Uint8Array): Uint8Array {
  const state = new Blowfish((initial ??= fractionOfPi()));
  const keyWords = wordsOf(key);
  const saltWords = wordsOf(salt);
  const none = new Uint32Array(4);
  state.expand(keyWords, saltWords);
  for (let i = 2 ** cost; i > 0; i--) {
    state.expand(keyWords, none);
    state.expand(saltWords, none);
  }
  const out = new Uint8Array(24);
  for (let block = 0; block < 6; block += 2) {
    state.left = MAGIC[block];
    state.right = MAGIC[block + 1];
    for (let i = 0; i < 64; i++) state.encrypt();
    for (let i = 0; i < 8; i++) out[block * 4 + i] = (i < 4 ? state.left : state.right) >>> (24 - (i & 3) * 8);
  }
  keyWords.fill(0);
  state.expand(keyWords, none);
  return out;
}
