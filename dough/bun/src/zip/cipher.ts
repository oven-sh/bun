"use on demand";
import { repeated, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, kept } from "../../rust/bytes.ts";
import { Hashing } from "../../rust/calls.ts";
import { Ref, holdsFor, unreachable } from "../../rust/core.ts";
import { divCeil } from "../../rust/integers.ts";
import { constantTimeEq, pbkdf2Hmac } from "../model/boringssl-sys.ts";
import { sha1Final, sha1Init, sha1Update } from "../model/sha-hmac/sha/hashers.ts";
import { ProblemKind, ThrownErrorProblem, problemFrom } from "./error.ts";
import { Aes } from "../../crypto/aes.ts";
import { type int, store32 } from "dough";

const CRC32_TABLE: Lasting<u32[]> = [
  0, 0x77073096, 0xee0e612c, 0x990951ba, 0x76dc419, 0x706af48f, 0xe963a535, 0x9e6495a3, 0xedb8832, 0x79dcb8a4, 0xe0d5e91e, 0x97d2d988,
  0x9b64c2b, 0x7eb17cbd, 0xe7b82d07, 0x90bf1d91, 0x1db71064, 0x6ab020f2, 0xf3b97148, 0x84be41de, 0x1adad47d, 0x6ddde4eb, 0xf4d4b551,
  0x83d385c7, 0x136c9856, 0x646ba8c0, 0xfd62f97a, 0x8a65c9ec, 0x14015c4f, 0x63066cd9, 0xfa0f3d63, 0x8d080df5, 0x3b6e20c8, 0x4c69105e,
  0xd56041e4, 0xa2677172, 0x3c03e4d1, 0x4b04d447, 0xd20d85fd, 0xa50ab56b, 0x35b5a8fa, 0x42b2986c, 0xdbbbc9d6, 0xacbcf940, 0x32d86ce3,
  0x45df5c75, 0xdcd60dcf, 0xabd13d59, 0x26d930ac, 0x51de003a, 0xc8d75180, 0xbfd06116, 0x21b4f4b5, 0x56b3c423, 0xcfba9599, 0xb8bda50f,
  0x2802b89e, 0x5f058808, 0xc60cd9b2, 0xb10be924, 0x2f6f7c87, 0x58684c11, 0xc1611dab, 0xb6662d3d, 0x76dc4190, 0x1db7106, 0x98d220bc,
  0xefd5102a, 0x71b18589, 0x6b6b51f, 0x9fbfe4a5, 0xe8b8d433, 0x7807c9a2, 0xf00f934, 0x9609a88e, 0xe10e9818, 0x7f6a0dbb, 0x86d3d2d,
  0x91646c97, 0xe6635c01, 0x6b6b51f4, 0x1c6c6162, 0x856530d8, 0xf262004e, 0x6c0695ed, 0x1b01a57b, 0x8208f4c1, 0xf50fc457, 0x65b0d9c6,
  0x12b7e950, 0x8bbeb8ea, 0xfcb9887c, 0x62dd1ddf, 0x15da2d49, 0x8cd37cf3, 0xfbd44c65, 0x4db26158, 0x3ab551ce, 0xa3bc0074, 0xd4bb30e2,
  0x4adfa541, 0x3dd895d7, 0xa4d1c46d, 0xd3d6f4fb, 0x4369e96a, 0x346ed9fc, 0xad678846, 0xda60b8d0, 0x44042d73, 0x33031de5, 0xaa0a4c5f,
  0xdd0d7cc9, 0x5005713c, 0x270241aa, 0xbe0b1010, 0xc90c2086, 0x5768b525, 0x206f85b3, 0xb966d409, 0xce61e49f, 0x5edef90e, 0x29d9c998,
  0xb0d09822, 0xc7d7a8b4, 0x59b33d17, 0x2eb40d81, 0xb7bd5c3b, 0xc0ba6cad, 0xedb88320, 0x9abfb3b6, 0x3b6e20c, 0x74b1d29a, 0xead54739,
  0x9dd277af, 0x4db2615, 0x73dc1683, 0xe3630b12, 0x94643b84, 0xd6d6a3e, 0x7a6a5aa8, 0xe40ecf0b, 0x9309ff9d, 0xa00ae27, 0x7d079eb1,
  0xf00f9344, 0x8708a3d2, 0x1e01f268, 0x6906c2fe, 0xf762575d, 0x806567cb, 0x196c3671, 0x6e6b06e7, 0xfed41b76, 0x89d32be0, 0x10da7a5a,
  0x67dd4acc, 0xf9b9df6f, 0x8ebeeff9, 0x17b7be43, 0x60b08ed5, 0xd6d6a3e8, 0xa1d1937e, 0x38d8c2c4, 0x4fdff252, 0xd1bb67f1, 0xa6bc5767,
  0x3fb506dd, 0x48b2364b, 0xd80d2bda, 0xaf0a1b4c, 0x36034af6, 0x41047a60, 0xdf60efc3, 0xa867df55, 0x316e8eef, 0x4669be79, 0xcb61b38c,
  0xbc66831a, 0x256fd2a0, 0x5268e236, 0xcc0c7795, 0xbb0b4703, 0x220216b9, 0x5505262f, 0xc5ba3bbe, 0xb2bd0b28, 0x2bb45a92, 0x5cb36a04,
  0xc2d7ffa7, 0xb5d0cf31, 0x2cd99e8b, 0x5bdeae1d, 0x9b64c2b0, 0xec63f226, 0x756aa39c, 0x26d930a, 0x9c0906a9, 0xeb0e363f, 0x72076785,
  0x5005713, 0x95bf4a82, 0xe2b87a14, 0x7bb12bae, 0xcb61b38, 0x92d28e9b, 0xe5d5be0d, 0x7cdcefb7, 0xbdbdf21, 0x86d3d2d4, 0xf1d4e242,
  0x68ddb3f8, 0x1fda836e, 0x81be16cd, 0xf6b9265b, 0x6fb077e1, 0x18b74777, 0x88085ae6, 0xff0f6a70, 0x66063bca, 0x11010b5c, 0x8f659eff,
  0xf862ae69, 0x616bffd3, 0x166ccf45, 0xa00ae278, 0xd70dd2ee, 0x4e048354, 0x3903b3c2, 0xa7672661, 0xd06016f7, 0x4969474d, 0x3e6e77db,
  0xaed16a4a, 0xd9d65adc, 0x40df0b66, 0x37d83bf0, 0xa9bcae53, 0xdebb9ec5, 0x47b2cf7f, 0x30b5ffe9, 0xbdbdf21c, 0xcabac28a, 0x53b39330,
  0x24b4a3a6, 0xbad03605, 0xcdd70693, 0x54de5729, 0x23d967bf, 0xb3667a2e, 0xc4614ab8, 0x5d681b02, 0x2a6f2b94, 0xb40bbe37, 0xc30c8ea1,
  0x5a05df1b, 0x2d02ef8d,
];

const CRC32_TABLE_AT_HAND: Inline<Lasting<u32[]>, 256> = CRC32_TABLE.slice();

export function copyEncryption(encryption: Encryption): Encryption {
  switch (encryption.kind) {
    case EncryptionKind.Traditional:
      return { kind: EncryptionKind.Traditional, check_: kept(encryption.check_) };
    case EncryptionKind.Aes:
      return { kind: EncryptionKind.Aes, keyLen: encryption.keyLen, hasCrc32: encryption.hasCrc32 };
  }
}

function getValueOfCipher(cipher: Cipher): [u32, u32, u32] {
  switch (cipher.kind) {
    case CipherKind.Traditional:
      return cipher.value;
    default:
      unreachable();
  }
}

export const enum EncryptionKind {
  /** With the right password, the header ends with one of the two. */
  Traditional,
  Aes,
}
export type Encryption =
  | { readonly kind: EncryptionKind.Traditional; readonly check_: Bytes }
  | { readonly kind: EncryptionKind.Aes; readonly keyLen: u8; readonly hasCrc32: boolean };

const VERIFIER_LEN: usize = 2;

export const CODE_LEN: usize = 10;

/** What it puts in front of the compressed bytes. */
export function encryptionHeaderLen(self: Encryption): usize {
  "use inline";
  if (self.kind === EncryptionKind.Traditional) return 12;
  return 0 + Math.trunc(self.keyLen / 2) + VERIFIER_LEN;
}

/** And behind them. */
export function encryptionCodeLen(self: Encryption): usize {
  "use inline";
  if (self.kind === EncryptionKind.Traditional) return 0;
  return CODE_LEN;
}

export const enum CipherKind {
  Traditional,
  Aes,
}
export type Cipher =
  { readonly kind: CipherKind.Traditional; readonly value: Keys } | { readonly kind: CipherKind.Aes; readonly value: Pinned<Counter> };

export function newCipher(encryption: Encryption, password: Bytes, header: Bytes): Cipher {
  if (encryption.kind === EncryptionKind.Traditional) {
    const check_ = kept(encryption.check_);
    let keys: Keys = [0x12345678, 0x23456789, 0x34567890];
    for (const item of password) {
      const ref = new Ref<[u32, u32, u32]>(keys);
      ref.value = keysUpdate(ref.value, item);
      keys = ref.value;
    }
    const ref = new Ref<[u32, u32, u32]>(keys);
    ref.value = keysDecrypt(ref.value, header);
    keys = ref.value;
    if (!(header.length > 0 && holdsFor(header[header.length - 1], item => item === check_[0] || item === check_[1]))) {
      throw new ThrownErrorProblem({ kind: ProblemKind.WrongPassword });
    }
    return { kind: CipherKind.Traditional, value: keys };
  }
  return { kind: CipherKind.Aes, value: Counter.new(encryption.keyLen, password, header) };
}

/** Each byte once, and in order. */
export function cipherDecrypt(self: Ref<Cipher>, bytes: Bytes): void {
  const x = self.value;
  if (x.kind === CipherKind.Traditional) {
    const ref = new Ref<[u32, u32, u32]>(getValueOfCipher(self.value));
    ref.value = keysDecrypt(ref.value, bytes);
    self.value = { kind: CipherKind.Traditional, value: ref.value } as Cipher;
    return;
  }
  x.value.decrypt(bytes);
}

type Keys = [u32, u32, u32];

function crc32(crc: u32, byte: u8): u32 {
  "use inline";
  return (CRC32_TABLE_AT_HAND[(crc & 255) ^ byte] ^ (crc >>> 8)) >>> 0;
}

function keysUpdate(self: Keys, byte: u8): Keys {
  self = [crc32(self[0], byte), self[1], self[2]];
  self = [self[0], ((Math.imul((self[1] + (self[0] & 255)) >>> 0, 0x8088405) >>> 0) + 1) >>> 0, self[2]];
  self = [self[0], self[1], crc32(self[2], self[1] >>> 24)];
  return self;
}

function keysDecrypt(self: Keys, bytes: Bytes): Keys {
  let keys: Keys = self;
  for (let i = 0; i < bytes.length; i++) {
    const low = (keys[2] & 0xffff) | 2;
    bytes[i] ^= ((low * (low ^ 1)) & 0xffff) >> 8;
    keys = keysUpdate(keys, bytes[i]);
  }
  self = keys;
  return self;
}

function xor(bytes: Bytes, with_: Bytes): void {
  "use inline";
  const count = Math.min(bytes.length, with_.length);
  for (let i = 0; i < count; i++) {
    const with2 = with_[i];
    bytes[i] ^= with2;
  }
}

/** RFC 2104 */
class Hmac implements Value {
  constructor(
    public inner: Hashing,
    public outer: Hashing,
  ) {}

  moved(): Hmac {
    return new Hmac(this.inner, this.outer);
  }

  /** `key` is no longer than a block. */
  static new(key: Bytes): Pinned<Hmac> {
    const pad = 54 as u8;
    const block: Bytes = repeated(pad, 64);
    const hash = sha1Init();
    let hash2: Hashing = hash as Hashing;
    xor(block, key);
    hash2 = sha1Update(hash2, block);
    const inner = hash2;
    const pad2 = 92 as u8;
    const block2: Bytes = repeated(pad2, 64);
    const hash3 = sha1Init();
    let hash4: Hashing = hash3 as Hashing;
    xor(block2, key);
    hash4 = sha1Update(hash4, block2);
    const outer = hash4;
    return new Hmac(inner, outer);
  }

  finish(this: Pinned<Hmac>): Bytes {
    const digest = zeros(20);
    this.inner = sha1Final(this.inner, digest);
    this.outer = sha1Update(this.outer, digest);
    this.outer = sha1Final(this.outer, digest);
    return kept(digest);
  }
}

class Key {
  readonly aes: Aes;

  constructor(key: Bytes) {
    this.aes = new Aes(key, false);
  }
}

/** It is little-endian. */
class Counter implements Value {
  constructor(
    readonly key: Key,
    readonly hmac: Inline<Pinned<Hmac>>,
    public count: int,
    readonly last: Inline<Bytes, 16>,
    /** Of `last` */
    public used: usize,
  ) {}

  static new(keyLen: usize, password: Bytes, header: Bytes): Pinned<Counter> {
    const at = Math.max(header.length - VERIFIER_LEN, 0);
    const salt = header.subarray(0, at);
    const verifier = header.subarray(at);
    const derived = zeros(66);
    const to = 2 * keyLen + VERIFIER_LEN;
    const derived2: Bytes | null = to <= 66 ? derived.subarray(0, to) : null;
    const derived3: Bytes | null = derived2 !== null && (keyLen === 16 || keyLen === 24 || keyLen === 32) ? derived2 : null;
    if (derived3 === null) {
      throw new ThrownErrorProblem({ kind: ProblemKind.UnknownEncryption });
    }
    if (!pbkdf2Hmac(password, salt, ITERATIONS, "SHA1", derived3)) throw new ThrownErrorProblem(problemFrom());
    const key = derived3.subarray(0, keyLen);
    const rest = derived3.subarray(keyLen);
    const hmacKey = rest.subarray(0, keyLen);
    const expected = rest.subarray(keyLen);
    if (!isSame(expected, verifier)) {
      throw new ThrownErrorProblem({ kind: ProblemKind.WrongPassword });
    }
    const cipher = new Key(key);
    const hmac = Hmac.new(hmacKey);
    derived.fill(0);
    return new Counter(cipher, hmac.moved(), /* count */ 0, /* last */ new Uint8Array(16), /* used */ 16);
  }

  decrypt(this: Pinned<Counter>, bytes: Bytes): void {
    this.hmac.inner = sha1Update(this.hmac.inner, bytes);
    const at = this.used;
    const unused: Bytes = this.last.subarray(at, 16);
    const at2 = Math.min(unused.length, bytes.length);
    const start = bytes.subarray(0, at2);
    const rest = bytes.subarray(at2);
    xor(start, unused);
    this.used += start.length;
    const size = 16 * BLOCKS;
    const counts = zeros(size);
    const stream = zeros(size);
    for (let from = 0; from < rest.length; from += size) {
      const part = rest.subarray(from, Math.min(from + size, rest.length));
      const length = divCeil(part.length, 16) * 16;
      for (let at = 0; at < length; at += 16) {
        this.count++;
        store32(counts, at, this.count >>> 0);
        store32(counts, at + 4, Math.trunc(this.count / 2 ** 32));
      }
      this.key.aes.encrypt(NOTHING, counts.subarray(0, length), stream);
      xor(part, stream);
      this.last.set(stream.subarray(length - 16, length));
      this.used = part.length - (length - 16);
    }
  }

  /** `rest` is what has not been decrypted, and the authentication code. */
  finish(this: Pinned<Counter>, rest: Bytes): void {
    const at = Math.max(rest.length - CODE_LEN, 0);
    const rest2 = rest.subarray(0, at);
    const code = rest.subarray(at);
    this.key.aes.forget();
    this.hmac.inner = sha1Update(this.hmac.inner, rest2);
    if ((constantTimeEq(this.hmac.finish().subarray(0, CODE_LEN), code) || null) === null) {
      throw new ThrownErrorProblem({ kind: ProblemKind.DamagedOrWrongPassword });
    }
  }
}

const ITERATIONS: u32 = 1000;

const BLOCKS: usize = 32;
