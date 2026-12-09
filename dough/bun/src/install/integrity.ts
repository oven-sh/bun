"use on demand";
"use among threads";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, cut, isAsciiBlank, isSame, isText, kept } from "../../rust/bytes.ts";
import { Hashing } from "../../rust/calls.ts";
import { Ref, caught, failureOf } from "../../rust/core.ts";
import { Formatter, displayed } from "../../rust/formatting.ts";
import { addBits } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, latin1 } from "dough";
import { STANDARD_NO_PAD, ThrownZigBase64Error } from "../base64/index.ts";
import { bufPrintInfallible, hexPairValue } from "../bun-core/fmt.ts";
import { immutableIndexOfChar } from "../bun-core/string/immutable.ts";
import { ErrorKind, ThrownInstallErrorError } from "./error.ts";
import { decode } from "../model/base64/zig-base64.ts";
import { Split } from "../model/core/slice/iter.ts";
import {
  sha1Final,
  sha1Hash,
  sha1Init,
  sha1Update,
  sha256Final,
  sha256Hash,
  sha256Init,
  sha256Update,
  sha384Final,
  sha384Hash,
  sha384Init,
  sha384Update,
  sha512Final,
  sha512Hash,
  sha512Init,
  sha512Update,
} from "../model/sha-hmac/sha/evp.ts";

export function loadIntegrity(from: Bytes, at: usize): Integrity {
  return new Integrity(from[at], from.subarray(at + 1, at + 1 + 64).slice());
}

const SHA1_DIGEST_LEN: usize = 20;
const SHA256_DIGEST_LEN: usize = 32;
const SHA384_DIGEST_LEN: usize = 48;
const SHA512_DIGEST_LEN: usize = 64;

export class Integrity implements Value {
  constructor(
    public tag: Tag,
    /**
     * Possibly a [Subresource Integrity](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity) value initially
     * We transform it though.
     */
    readonly value: Inline<Bytes, 64>,
  ) {}

  copy(): Integrity {
    return new Integrity(this.tag, this.value.slice());
  }

  become(this: Pinned<Integrity>, other: Integrity): void {
    this.tag = other.tag;
    this.value.set(other.value);
  }

  moved(): Integrity {
    return new Integrity(this.tag, this.value.slice());
  }

  equals(this: Pinned<Integrity>, integrity: Pinned<Integrity>): boolean {
    return this.tag === integrity.tag && isSame(this.value, integrity.value);
  }

  store(this: Pinned<Integrity>, to: Bytes, at: usize): void {
    to[at] |= this.tag;
    addBits(to, at + 1, this.value);
  }

  static default(): Integrity {
    return new Integrity(TAG_UNKNOWN, EMPTY_DIGEST_BUF.slice());
  }

  static parseShaSum(buf: Bytes): Pinned<Integrity> | ThrownInstallErrorError {
    if (buf.length === 0) return new Integrity(TAG_UNKNOWN, EMPTY_DIGEST_BUF.slice());
    // e.g. "3cd0599b099384b815c10f7fa7df0092b62d534f"
    const integrity = pinned(new Integrity(TAG_SHA1, EMPTY_DIGEST_BUF.slice()));
    const end = Math.min(40, buf.length);
    if (!(end % 2 === 0)) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidCharacter });
    let outI: usize = 0;
    let i: usize = 0;
    while (i < end) {
      // npm sha1 strings are always [0-9a-f]; canonical hex_pair_value
      // narrows the original over-broad b'g'..=b'z' acceptance.
      const x = hexPairValue(buf[i], buf[i + 1]);
      if (x === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidCharacter });
      integrity.value[outI] = x;
      outI++;
      i += 2;
    }
    return integrity.copy();
  }

  static parse(buf: Bytes): Integrity {
    let strongest: Pinned<Integrity> = Integrity.default();
    const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(buf, c => isAsciiBlank(c), false);
    for (let entry = iterator.next_2(); entry !== null; entry = iterator.next_2()) {
      const parsed = pinned(Integrity.parseEntry(entry));
      if (parsed.tag > strongest.tag) strongest = parsed.copy();
    }
    return strongest.copy();
  }

  static parseEntry(buf: Bytes): Integrity {
    if (buf.length < 7) return new Integrity(TAG_UNKNOWN, EMPTY_DIGEST_BUF.slice());
    const out = kept(EMPTY_DIGEST_BUF);
    const [tag, offset]: [Tag, usize] = tagParse(buf);
    if (tag === TAG_UNKNOWN) return new Integrity(TAG_UNKNOWN, EMPTY_DIGEST_BUF.slice());
    const expectedLen = tagDigestLen(tag);
    if (expectedLen === 0) return new Integrity(TAG_UNKNOWN, EMPTY_DIGEST_BUF.slice());
    let s = cut(buf, offset);
    const i = immutableIndexOfChar(s, ch("?"));
    if (i !== null) s = cut(s, 0, i);
    // trim trailing '=' padding
    let end: usize = s.length;
    while (end > 0 && s[end - 1] === ch("=")) end--;
    const input = cut(s, 0, end);
    // Check if the base64 input would decode to more bytes than we can handle
    const result = caught(() => STANDARD_NO_PAD.decoder.calcSizeForSlice(input), ThrownZigBase64Error);
    if (!!(result instanceof ThrownZigBase64Error)) return new Integrity(TAG_UNKNOWN, EMPTY_DIGEST_BUF.slice());
    const decodedSize = result as usize;
    if (decodedSize > expectedLen) return new Integrity(TAG_UNKNOWN, EMPTY_DIGEST_BUF.slice());
    const result2 = failureOf(() => decode(STANDARD_NO_PAD.decoder, cut(out, 0, expectedLen), input), ThrownZigBase64Error);
    if (result2 instanceof ThrownZigBase64Error) return new Integrity(TAG_UNKNOWN, EMPTY_DIGEST_BUF.slice());
    return new Integrity(tag, out.slice());
  }

  getSlice(this: Pinned<Integrity>): Bytes {
    "use inline";
    return cut(this.value, 0, tagDigestLen(this.tag));
  }

  /** Compute a sha512 integrity hash from raw bytes (e.g. a downloaded tarball). */
  static forBytes(bytes: Bytes): Integrity {
    "use inline";
    const value = kept(EMPTY_DIGEST_BUF);
    sha512Hash(bytes, cut(value, 0, FOR_BYTES_LEN));
    return new Integrity(TAG_SHA512, value.slice());
  }

  /** Formats it the way bun.lock does. An extracted `file:` or URL tarball has it in `.bun-tag`. */
  sri(this: Pinned<Integrity>, buf: Bytes): Bytes {
    "use inline";
    return bufPrintInfallible(buf, displayed(this));
  }

  verify(this: Pinned<Integrity>, bytes: Bytes): boolean {
    return Integrity.verifyByTag(this.tag, bytes, this.value);
  }

  static verifyByTag(tag: Tag, bytes: Bytes, sum: Bytes): boolean {
    const digest = zeros(64);
    if (tag === TAG_SHA1) {
      const ptr = cut(digest, 0, VERIFY_BY_TAG_LEN);
      sha1Hash(bytes, ptr);
      return isSame(ptr, cut(sum, 0, VERIFY_BY_TAG_LEN));
    }
    if (tag === TAG_SHA512) {
      const ptr = cut(digest, 0, LEN_1);
      sha512Hash(bytes, ptr);
      return isSame(ptr, cut(sum, 0, LEN_1));
    }
    if (tag === TAG_SHA256) {
      const ptr = cut(digest, 0, LEN_2);
      sha256Hash(bytes, ptr);
      return isSame(ptr, cut(sum, 0, LEN_2));
    }
    if (tag === TAG_SHA384) {
      const ptr = cut(digest, 0, LEN_3);
      sha384Hash(bytes, ptr);
      return isSame(ptr, cut(sum, 0, LEN_3));
    }
    return false;
  }

  fmt(this: Pinned<Integrity>, f: Formatter): true | null {
    const algorithm = tagName(this.tag);
    if (algorithm === null) return true;
    f.add(algorithm);
    f.add("-");
    const base64Buf = zeros(512);
    const bytes = this.getSlice();
    f.add(latin1(STANDARD_NO_PAD.encoder.encode(base64Buf, bytes)));
    // consistentcy with yarn.lock
    if (this.tag === TAG_SHA1) {
      f.add("=");
      return true;
    }
    f.add("==");
    return true;
  }
}

export const EMPTY_DIGEST_BUF: Bytes = zeros(64);
const FOR_BYTES_LEN: usize = SHA512_DIGEST_LEN;
const VERIFY_BY_TAG_LEN: usize = SHA1_DIGEST_LEN;
const LEN_1: usize = SHA512_DIGEST_LEN;
const LEN_2: usize = SHA256_DIGEST_LEN;
const LEN_3: usize = SHA384_DIGEST_LEN;

type Tag = u8;

export const TAG_UNKNOWN: Tag = 0;

/** "shasum" in the metadata */
const TAG_SHA1: Tag = 1;

/** The value is a [Subresource Integrity](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity) value */
export const TAG_SHA256: Tag = 2;

/** The value is a [Subresource Integrity](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity) value */
const TAG_SHA384: Tag = 3;

/** The value is a [Subresource Integrity](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity) value */
export const TAG_SHA512: Tag = 4;

export function tagIsSupported(self: Tag): boolean {
  "use inline";
  return self >= TAG_SHA1 && self <= TAG_SHA512;
}

/**
 * Returns the algorithm part of the SRI string (`sha512` in `sha512-...`), or `null` for
 * `UNKNOWN`.
 */
export function tagName(self: Tag): string | null {
  if (self === TAG_SHA1) return "sha1";
  if (self === TAG_SHA256) return "sha256";
  if (self === TAG_SHA384) return "sha384";
  if (self === TAG_SHA512) return "sha512";
  return null;
}

function tagParse(buf: Bytes): [Tag, usize] {
  const i = immutableIndexOfChar(cut(buf, 0, Math.min(buf.length, 7)), ch("-"));
  if (i === null) return [TAG_UNKNOWN, 0];
  if (buf.length <= i + 1) return [TAG_UNKNOWN, 0];
  const x = cut(buf, 0, i);
  if (isText(x, "sha1")) return [TAG_SHA1, i + 1];
  if (isText(x, "sha256")) return [TAG_SHA256, i + 1];
  if (isText(x, "sha384")) return [TAG_SHA384, i + 1];
  if (isText(x, "sha512")) return [TAG_SHA512, i + 1];
  return [TAG_UNKNOWN, 0];
}

function tagDigestLen(self: Tag): usize {
  "use inline";
  switch (self) {
    case TAG_SHA1:
      return SHA1_DIGEST_LEN;
    case TAG_SHA512:
      return SHA512_DIGEST_LEN;
    case TAG_SHA256:
      return SHA256_DIGEST_LEN;
    case TAG_SHA384:
      return SHA384_DIGEST_LEN;
  }
  return 0;
}

/**
 * Incremental hasher used by the streaming tarball extractor. Bytes are
 * fed as they arrive from the network so integrity can be verified
 * without ever holding the full tarball in memory.
 *
 * When `expected.tag` is a supported algorithm we hash with that
 * algorithm so `verify()` can compare against the lockfile value. When
 * there is no expected value yet (first install of a GitHub/remote
 * tarball) we default to SHA-512 to match `forBytes`.
 */
export class Streaming implements Value {
  constructor(
    readonly expected: Inline<Pinned<Integrity>>,
    public hasher: Hasher,
  ) {}

  moved(): Streaming {
    return new Streaming(this.expected.moved(), this.hasher);
  }

  static init(expected: Pinned<Integrity>, computeIfMissing: boolean): Streaming {
    "use inline";
    return new Streaming(
      expected.copy(),
      expected.tag === TAG_SHA1
        ? { kind: HasherKind.Sha1, value: sha1Init() }
        : expected.tag === TAG_SHA256
          ? { kind: HasherKind.Sha256, value: sha256Init() }
          : expected.tag === TAG_SHA384
            ? { kind: HasherKind.Sha384, value: sha384Init() }
            : expected.tag === TAG_SHA512
              ? { kind: HasherKind.Sha512, value: sha512Init() }
              : computeIfMissing
                ? { kind: HasherKind.Sha512, value: sha512Init() }
                : { kind: HasherKind.None },
    );
  }

  update(this: Pinned<Streaming>, bytes: Bytes): void {
    if (bytes.length === 0) return;
    const hasher = this.hasher;
    switch (hasher.kind) {
      case HasherKind.None:
        return;
      case HasherKind.Sha1: {
        let h = hasher.value;
        const ref = new Ref<Hashing>(h);
        ref.value = sha1Update(ref.value, bytes);
        h = ref.value;
        this.hasher = { kind: HasherKind.Sha1, value: h } as Hasher;
        return;
      }
      case HasherKind.Sha256: {
        let h = hasher.value;
        const ref = new Ref<Hashing>(h);
        ref.value = sha256Update(ref.value, bytes);
        h = ref.value;
        this.hasher = { kind: HasherKind.Sha256, value: h } as Hasher;
        return;
      }
      case HasherKind.Sha384: {
        let h = hasher.value;
        const ref = new Ref<Hashing>(h);
        ref.value = sha384Update(ref.value, bytes);
        h = ref.value;
        this.hasher = { kind: HasherKind.Sha384, value: h } as Hasher;
        return;
      }
      case HasherKind.Sha512: {
        let h = hasher.value;
        const ref = new Ref<Hashing>(h);
        ref.value = sha512Update(ref.value, bytes);
        h = ref.value;
        this.hasher = { kind: HasherKind.Sha512, value: h } as Hasher;
        return;
      }
    }
  }

  final(this: Pinned<Streaming>): Integrity {
    const out = kept(EMPTY_DIGEST_BUF);
    const hasher = this.hasher;
    switch (hasher.kind) {
      case HasherKind.None:
        return Integrity.default();
      case HasherKind.Sha1: {
        let h = hasher.value;
        const ref = new Ref<Hashing>(h);
        ref.value = sha1Final(ref.value, cut(out, 0, SHA1_DIGEST_LEN));
        h = ref.value;
        this.hasher = { kind: HasherKind.Sha1, value: h } as Hasher;
        return new Integrity(TAG_SHA1, out.slice());
      }
      case HasherKind.Sha256: {
        let h = hasher.value;
        const ref = new Ref<Hashing>(h);
        ref.value = sha256Final(ref.value, cut(out, 0, SHA256_DIGEST_LEN));
        h = ref.value;
        this.hasher = { kind: HasherKind.Sha256, value: h } as Hasher;
        return new Integrity(TAG_SHA256, out.slice());
      }
      case HasherKind.Sha384: {
        let h = hasher.value;
        const ref = new Ref<Hashing>(h);
        ref.value = sha384Final(ref.value, cut(out, 0, SHA384_DIGEST_LEN));
        h = ref.value;
        this.hasher = { kind: HasherKind.Sha384, value: h } as Hasher;
        return new Integrity(TAG_SHA384, out.slice());
      }
      case HasherKind.Sha512: {
        let h = hasher.value;
        const ref = new Ref<Hashing>(h);
        ref.value = sha512Final(ref.value, cut(out, 0, SHA512_DIGEST_LEN));
        h = ref.value;
        this.hasher = { kind: HasherKind.Sha512, value: h } as Hasher;
        return new Integrity(TAG_SHA512, out.slice());
      }
    }
  }

  /**
   * Returns true if the computed digest matches `expected`, or if no
   * expected value was supplied. Callers that need to persist the
   * computed value should call `final_()` instead.
   */
  verify(this: Pinned<Streaming>): boolean {
    if (!tagIsSupported(this.expected.tag)) return true;
    const computed = pinned(this.final());
    if (computed.tag !== this.expected.tag) return false;
    const len = tagDigestLen(this.expected.tag);
    return isSame(cut(computed.value, 0, len), cut(this.expected.value, 0, len));
  }
}

export const enum HasherKind {
  None,
  Sha1,
  Sha256,
  Sha384,
  Sha512,
}
export type Hasher =
  | { readonly kind: HasherKind.None }
  | { readonly kind: HasherKind.Sha1; readonly value: Hashing }
  | { readonly kind: HasherKind.Sha256; readonly value: Hashing }
  | { readonly kind: HasherKind.Sha384; readonly value: Hashing }
  | { readonly kind: HasherKind.Sha512; readonly value: Hashing };
