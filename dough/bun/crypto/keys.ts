"use dough";
"use on demand";
// Keys as in RFC 5280, 5480, 5915, 5958, 8017 and 8410, and PEM (RFC 7468).
import { conceal, declassify, latin1 } from "dough";
import { decodeLoosely } from "../simd/base64.ts";
import { concat, fromHex, isEqual } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { ed25519Public, ed25519Sign, ed25519Verify, x25519, x25519Public } from "./curve25519.ts";
import { Digest, digestOf } from "./hash.ts";
import { DsaPrivateKey, DsaPublicKey } from "./mldsa.ts";
import type { Level } from "./mldsa.ts";
import { KemPrivateKey, KemPublicKey } from "./mlkem.ts";
import { NOTHING, Reader, Tag, arc, extent, malformed, only } from "./reader.ts";
import type { Bytes } from "./reader.ts";
import { generateRsa } from "./primes.ts";
import { RsaPrivateKey, RsaPublicKey } from "./rsa.ts";
import { Curve, curveOf } from "./weierstrass.ts";
import { wordAt } from "./words.ts";

const PKCS1 = fromHex("2a864886f70d0101");
const NIST_DIGEST = fromHex("6086480165030402");
const NIST_SIGNATURE = fromHex("6086480165030403");
const NIST_KEM = fromHex("6086480165030404");
const OIW = fromHex("2b0e0302");
const EC_FIELD = fromHex("2a8648ce3d01");
const EC_KEY = fromHex("2a8648ce3d02");
const ECDSA = fromHex("2a8648ce3d04");
const ECDSA_SHA2 = fromHex("2a8648ce3d0403");
const PRIME_CURVE = fromHex("2a8648ce3d0301");
const SECG_CURVE = fromHex("2b810400");
const EDWARDS = fromHex("2b65");
const ONE: Bytes = fromHex("01");

export const enum KeyKind {
  Unknown,
  Rsa,
  Ec,
  Ed25519,
  X25519,
  MlDsa44,
  MlDsa65,
  MlDsa87,
  MlKem768,
  MlKem1024,
}

function levelOf(kind: KeyKind): Level | null {
  return kind === KeyKind.MlDsa44 ? 44 : kind === KeyKind.MlDsa65 ? 65 : kind === KeyKind.MlDsa87 ? 87 : null;
}

function onLattice(id: Bytes): KeyKind {
  const signs = arc(id, NIST_SIGNATURE), kem = arc(id, NIST_KEM);
  if (signs >= 17 && signs <= 19) return signs === 17 ? KeyKind.MlDsa44 : signs === 18 ? KeyKind.MlDsa65 : KeyKind.MlDsa87;
  return kem === 2 ? KeyKind.MlKem768 : kem === 3 ? KeyKind.MlKem1024 : KeyKind.Unknown;
}

export class Scheme {
  constructor(
    readonly kind: KeyKind,
    readonly digest: Digest,
    readonly isPss: boolean = false,
    readonly maskDigest: Digest = digest,
    readonly saltLength: int = 0,
  ) {}
}

function isNullOrNothing(rest: Bytes): boolean {
  return rest.length === 0 || (rest.length === 2 && rest[0] === Tag.Null && rest[1] === 0);
}

function digestIn(algorithm: Reader): Digest | null {
  const id = algorithm.contents(Tag.Id);
  if (!isNullOrNothing(algorithm.rest)) malformed();
  const which = arc(id, NIST_DIGEST);
  return which === 1 ? Digest.Sha256 : which === 2 ? Digest.Sha384 : which === 3 ? Digest.Sha512 : which === 4 ? Digest.Sha224 : arc(id, OIW) === 26 ? Digest.Sha1 : null;
}

function pssIn(parameters: Reader): Scheme | null {
  const digest = parameters.tag() === Tag.Explicit ? digestIn(only(parameters.any(), Tag.Sequence)) : Digest.Sha1;
  let mask: Digest | null = Digest.Sha1;
  if (parameters.tag() === Tag.Explicit + 1) {
    const generator = only(parameters.any(), Tag.Sequence);
    if (arc(generator.contents(Tag.Id), PKCS1) !== 8) return null;
    mask = digestIn(only(generator.rest, Tag.Sequence));
  }
  const salt = parameters.tag() === Tag.Explicit + 2 ? parameters.inside(Tag.Explicit + 2).small() : 20;
  parameters.finish();
  return digest === null || mask === null ? null : new Scheme(KeyKind.Rsa, digest, true, mask, salt);
}

/** Of an AlgorithmIdentifier. Null if it is none that is known. */
export function schemeIn(identifier: Bytes): Scheme | null {
  "use total";
  const algorithm = only(identifier, Tag.Sequence);
  const id = algorithm.contents(Tag.Id);
  const rsa = arc(id, PKCS1), ecdsa = arc(id, ECDSA_SHA2);
  if (rsa === 10) return pssIn(only(algorithm.rest, Tag.Sequence));
  if (rsa >= 0 ? !isNullOrNothing(algorithm.rest) : !algorithm.isEmpty()) return null;
  if (arc(id, EDWARDS) === 112) return new Scheme(KeyKind.Ed25519, Digest.Sha512);
  if (levelOf(onLattice(id)) !== null) return new Scheme(onLattice(id), Digest.Sha512);
  const kind = rsa >= 0 ? KeyKind.Rsa : KeyKind.Ec;
  if (rsa === 5 || arc(id, ECDSA) === 1) return new Scheme(kind, Digest.Sha1);
  if (rsa === 14 || ecdsa === 1) return new Scheme(kind, Digest.Sha224);
  if (rsa === 11 || ecdsa === 2) return new Scheme(kind, Digest.Sha256);
  if (rsa === 12 || ecdsa === 3) return new Scheme(kind, Digest.Sha384);
  return rsa === 13 || ecdsa === 4 ? new Scheme(kind, Digest.Sha512) : null;
}

/** Its bits, or 0. */
function curveNamed(id: Bytes): u16 {
  return arc(id, PRIME_CURVE) === 7 ? 256 : arc(id, SECG_CURVE) === 34 ? 384 : arc(id, SECG_CURVE) === 35 ? 521 : arc(id, SECG_CURVE) === 33 ? 224 : 0;
}

function withoutZeros(n: Bytes): Bytes {
  let at = 0;
  while (at < n.length && n[at] === 0) at++;
  return n.subarray(at);
}

/** The same, of the contents of a SpecifiedECDomain (SEC 1, C.2). */
function curveSpelt(all: Reader): u16 {
  if (all.small() !== 1) malformed();
  const field = all.inside(Tag.Sequence);
  if (arc(field.contents(Tag.Id), EC_FIELD) !== 1) malformed();
  const p = field.unsigned();
  field.finish();
  const equation = all.inside(Tag.Sequence);
  const a = equation.contents(Tag.Octets), b = equation.contents(Tag.Octets);
  equation.optional(Tag.Bits);
  equation.finish();
  const base = all.contents(Tag.Octets), n = all.unsigned();
  const cofactor = all.isEmpty() ? ONE : all.contents(Tag.Integer);
  all.finish();
  if (!isEqual(cofactor, ONE)) return 0;
  if (base.length === 0 || base[0] !== 4) malformed("INVALID_FORM");
  if (base.length % 2 === 0) malformed();
  const middle = (base.length + 1) >> 1;
  const curve = curveOf(p.length === 66 ? 521 : p.length * 8);
  const given = [p, a, b, base.subarray(1, middle), base.subarray(middle), n];
  return curve !== null && given.every((one, i) => isEqual(withoutZeros(one), withoutZeros(curve.domain[i]))) ? curve.bits : 0;
}

function curveIn(parameters: Reader): u16 {
  return parameters.tag() === Tag.Id ? curveNamed(parameters.any()) : curveSpelt(parameters.inside(Tag.Sequence));
}

/** As BoringSSL would report what is no point. The first comes last. */
export function faultsOf(point: Bytes, curve: Curve): string {
  if (point.length === 0) return "BUFFER_TOO_SMALL";
  const size = curve.size, isWhole = point[0] === 4;
  if (isWhole ? point.length !== 1 + 2 * size : point.length !== 1 + size || (point[0] & 254) !== 2) return "INVALID_ENCODING";
  for (let at = 1; at < point.length; at += size) if (!isBefore(point.subarray(at, at + size), curve.domain[0])) return "DECODE_ERROR";
  return isWhole ? "POINT_IS_NOT_ON_CURVE" : "POINT_IS_NOT_ON_CURVE INVALID_COMPRESSED_POINT";
}

function isBefore(a: Uint8Array, b: Uint8Array): boolean {
  for (let i = 0; i < a.length && i < b.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

class Algorithm implements Value {
  readonly kind: KeyKind;
  readonly curveBits: u16;

  constructor(identifier: Reader) {
    const id = identifier.contents(Tag.Id);
    this.curveBits = arc(id, EC_KEY) === 1 && identifier.tag() === Tag.Id ? curveNamed(identifier.any()) : 0;
    if (arc(id, PKCS1) === 1) this.kind = !identifier.isEmpty() && isNullOrNothing(identifier.rest) ? KeyKind.Rsa : malformed();
    else if (!identifier.isEmpty()) this.kind = KeyKind.Unknown;
    else this.kind = this.curveBits > 0 ? KeyKind.Ec : arc(id, EDWARDS) === 112 ? KeyKind.Ed25519 : arc(id, EDWARDS) === 110 ? KeyKind.X25519 : onLattice(id);
  }
}

export function element(tag: u8, contents: Uint8Array): Uint8Array {
  const n = contents.length;
  return concat(n < 128 ? new Uint8Array([tag, n]) : n < 256 ? new Uint8Array([tag, 129, n]) : new Uint8Array([tag, 130, (n >> 8) & 255, n & 255]), contents);
}

export function integer(unsigned: Uint8Array): Uint8Array {
  let at = 0;
  while (at + 1 < unsigned.length && unsigned[at] === 0) at++;
  return element(Tag.Integer, concat(new Uint8Array(unsigned[at] >> 7), unsigned.subarray(at)));
}

/** r and s with `size` bytes each, or null. */
export function pairFrom(signature: Bytes, size: int): Uint8Array | null {
  try {
    const both = only(signature, Tag.Sequence);
    const r = both.unsigned(), s = both.unsigned();
    both.finish();
    if (r.length > size || s.length > size) return null;
    const pair = new Uint8Array(2 * size);
    pair.set(r, size - r.length);
    pair.set(s, 2 * size - s.length);
    return pair;
  } catch {
    return null;
  }
}

export function pairTo(pair: Uint8Array): Uint8Array {
  return element(Tag.Sequence, concat(integer(pair.subarray(0, pair.length >> 1)), integer(pair.subarray(pair.length >> 1))));
}

export class PublicKey {
  private made: RsaPublicKey | null = null;
  private madeDsa: DsaPublicKey | null = null;

  constructor(
    readonly kind: KeyKind,
    /** Of the curve, or 0. */
    readonly curveBits: u16,
    /** The point or the modulus. */
    readonly bytes: Bytes,
    readonly exponent: Bytes,
  ) {}

  static fromPkcs1(der: Bytes): PublicKey {
    const both = only(der, Tag.Sequence);
    const key = new PublicKey(KeyKind.Rsa, 0, both.unsigned(), both.unsigned());
    both.finish();
    return key;
  }

  /** Of a SubjectPublicKeyInfo. */
  static from(der: Bytes): PublicKey {
    "use total";
    const info = only(der, Tag.Sequence);
    const algorithm = new Algorithm(info.inside(Tag.Sequence));
    const bits = info.bits();
    info.finish();
    if (algorithm.kind === KeyKind.Rsa) return PublicKey.fromPkcs1(bits);
    if (algorithm.kind >= KeyKind.Ed25519 && bits.length !== [32, 32, 1312, 1952, 2592, 1184, 1568][algorithm.kind - KeyKind.Ed25519]) malformed();
    return new PublicKey(algorithm.kind, algorithm.curveBits, bits, NOTHING);
  }

  rsa(): RsaPublicKey | null {
    return (this.made ??= this.kind === KeyKind.Rsa ? RsaPublicKey.of(this.bytes, this.exponent) : null);
  }

  dsa(): DsaPublicKey | null {
    const level = levelOf(this.kind);
    return (this.madeDsa ??= level === null ? null : DsaPublicKey.of(level, this.bytes));
  }

  kem(): KemPublicKey | null {
    return this.kind >= KeyKind.MlKem768 ? KemPublicKey.of(this.bytes) : null;
  }

  equals(other: PublicKey): boolean {
    return this.kind === other.kind && this.curveBits === other.curveBits && isEqual(this.bytes, other.bytes) && isEqual(this.exponent, other.exponent);
  }

  verify(scheme: Scheme, message: Uint8Array, signature: Bytes): boolean {
    if (scheme.kind !== this.kind) return false;
    if (levelOf(this.kind) !== null) return this.dsa()?.verify(message, NOTHING, signature) === true;
    return this.kind === KeyKind.Ed25519 ? ed25519Verify(this.bytes, message, signature) : this.verifyDigest(scheme, digestOf(scheme.digest, message), signature);
  }

  /** Ed25519 wants the message, and the others its digest. */
  holds(scheme: Scheme, data: Uint8Array, signature: Bytes): boolean {
    return this.kind === KeyKind.Ed25519 ? this.verify(scheme, data, signature) : this.verifyDigest(scheme, data, signature);
  }

  verifyDigest(scheme: Scheme, digest: Uint8Array, signature: Bytes): boolean {
    const curve = curveOf(this.curveBits);
    if (curve !== null) {
      const pair = pairFrom(signature, curve.size);
      return pair !== null && curve.verify(this.bytes, digest, pair);
    }
    const rsa = this.rsa();
    if (rsa === null) return false;
    return scheme.isPss ? rsa.verifyPss(scheme.digest, scheme.maskDigest, scheme.saltLength, digest, signature) : rsa.verify(scheme.digest, digest, signature);
  }
}

/** Goes through the elements of what is partly secret. */
class Fields implements Value {
  private at: usize = 0;

  next(der: In, tag: u8): View<In> {
    const [start, end] = extent(der, this.at);
    if (declassify(der[this.at]) !== tag) malformed();
    this.at = end;
    return der.subarray(start, end);
  }

  rest(der: In): View<In> {
    return der.subarray(this.at);
  }

  /** How many bytes it takes is as public as the length of the file. */
  unsigned(der: In): View<In> {
    const n = this.next(der, Tag.Integer);
    return n.length > 0 && declassify(n[0] === 0) ? n.subarray(1) : n;
  }
}

/** It returns where it ends. */
function putInteger(der: Hidden, at: int, unsigned: In): int {
  let from = 0;
  while (from + 1 < unsigned.length && declassify(unsigned[from] === 0)) from++;
  const blank = element(Tag.Integer, new Uint8Array(unsigned.length - from + declassify(unsigned[from] >> 7)));
  der.set(blank, at);
  der.set(unsigned.subarray(from), at + blank.length - unsigned.length + from);
  return at + blank.length;
}

function scalarIn(secret: In, curve: Curve): Hidden {
  const over = Math.max(secret.length - curve.size, 0);
  let before = 0, all = 0;
  for (let i = 0; i < secret.length; i++) {
    if (i < over) before |= secret[i];
    all |= secret[i];
  }
  if (declassify(before !== 0)) malformed("INVALID_PRIVATE_KEY INVALID_SCALAR BIGNUM_TOO_LONG");
  const padded: Hidden = new Uint8Array(curve.size);
  padded.set(secret.subarray(over), curve.size - secret.length + over);
  if (!curve.isPrivateKey(padded)) malformed(declassify(all === 0) ? "INVALID_PRIVATE_KEY" : "INVALID_PRIVATE_KEY INVALID_SCALAR");
  return padded;
}

function opened(part: In): Bytes {
  return declassify(part).slice();
}

export class PrivateKey {
  private constructor(
    readonly publicKey: PublicKey,
    readonly rsa: RsaPrivateKey | null,
    /** For RSA, all of it as in PKCS #1. */
    readonly secret: Hidden,
    readonly dsa: DsaPrivateKey | null = null,
    readonly kem: KemPrivateKey | null = null,
  ) {}

  static fromPkcs1(der: In): PrivateKey {
    const all = new Fields().next(der, Tag.Sequence);
    const f = new Fields();
    if (f.unsigned(all).length !== 0) malformed();
    const known = new PublicKey(KeyKind.Rsa, 0, opened(f.unsigned(all)), opened(f.unsigned(all)));
    f.unsigned(all);
    const rsa = RsaPrivateKey.of(known.rsa() ?? malformed(), f.unsigned(all), f.unsigned(all), f.unsigned(all), f.unsigned(all), f.unsigned(all));
    return new PrivateKey(known, rsa ?? malformed(), der.slice());
  }

  static newRsa(bits: int, e: Uint8Array): PrivateKey {
    const parts = generateRsa(bits, wordAt(e, e.length - 8));
    const half = bits >> 4;
    const der: Hidden = new Uint8Array(parts.length + 64);
    let end = putInteger(der, putInteger(der, putInteger(der, 4, new Uint8Array(1)), parts.subarray(0, 2 * half)), e);
    for (let at = 2; at < 9; at += at === 2 ? 2 : 1) end = putInteger(der, end, parts.subarray(at * half, (at === 2 ? 4 : at + 1) * half));
    der.set(new Uint8Array([Tag.Sequence, 130, (end - 4) >> 8, (end - 4) & 255]));
    return PrivateKey.fromPkcs1(der.subarray(0, end));
  }

  static onCurve(curve: Curve, secret: In): PrivateKey {
    if (!curve.isPrivateKey(secret)) malformed();
    return new PrivateKey(new PublicKey(KeyKind.Ec, curve.bits, curve.publicKey(secret), NOTHING), null, secret.slice());
  }

  static fromSec1(der: In, known: Curve | null): PrivateKey {
    const all = new Fields().next(der, Tag.Sequence);
    const f = new Fields();
    if (!isEqual(opened(f.next(all, Tag.Integer)), ONE)) malformed();
    const secret = f.next(all, Tag.Octets);
    const rest = new Reader(opened(f.rest(all)));
    let named = known;
    if (rest.tag() === Tag.Explicit) {
      const parameters = rest.inside(Tag.Explicit);
      named = curveOf(curveIn(parameters));
      if (known !== null && named !== known) malformed("GROUP_MISMATCH");
      parameters.finish();
    }
    const curve = named ?? malformed();
    const key = PrivateKey.onCurve(curve, scalarIn(secret, curve));
    if (rest.tag() === Tag.Explicit + 1) {
      const around = rest.inside(Tag.Explicit + 1);
      const point = around.bits();
      around.finish();
      if (point.length === 0) malformed();
      const whole = curve.checked(point) ?? malformed("DECODE_ERROR " + faultsOf(point, curve));
      if (!isEqual(whole, key.publicKey.bytes)) malformed("INVALID_PRIVATE_KEY");
    }
    rest.finish();
    return key;
  }

  static on25519(kind: KeyKind, secret: In): PrivateKey {
    if (secret.length !== 32) malformed();
    const point: Bytes = new Uint8Array(32);
    if (kind === KeyKind.Ed25519) ed25519Public(secret, point);
    else x25519Public(secret, point);
    return new PrivateKey(new PublicKey(kind, 0, point, NOTHING), null, secret.slice());
  }

  static fromSeed(kind: KeyKind, seed: In): PrivateKey {
    const level = levelOf(kind);
    if (seed.length !== (level === null ? 64 : 32)) malformed();
    const dsa = level === null ? null : new DsaPrivateKey(level, seed);
    const kem = level === null ? new KemPrivateKey(kind === KeyKind.MlKem768 ? 3 : 4, seed) : null;
    const known: Bytes = (dsa?.publicKey.bytes ?? kem?.publicKey.bytes ?? malformed()).slice();
    return new PrivateKey(new PublicKey(kind, 0, known, NOTHING), null, seed.slice(), dsa, kem);
  }

  /** Of the parts of one that was not on a lattice */
  static again(known: PublicKey, secret: Own<Hidden>): PrivateKey {
    return known.kind === KeyKind.Rsa ? PrivateKey.fromPkcs1(secret) : new PrivateKey(known, null, secret);
  }

  static fromPkcs8(der: In): PrivateKey {
    const all = new Fields().next(der, Tag.Sequence);
    const f = new Fields();
    if (!isEqual(opened(f.next(all, Tag.Integer)), new Uint8Array(1))) malformed("around");
    const identifier = opened(f.next(all, Tag.Sequence));
    const inner = f.next(all, Tag.Octets);
    const parameters = new Reader(identifier);
    if (arc(parameters.contents(Tag.Id), EC_KEY) === 1) {
      const curve = curveOf(curveIn(parameters)) ?? malformed("unknown");
      parameters.finish();
      const key = PrivateKey.fromSec1(inner, curve);
      return extent(inner, 0)[1] === inner.length ? key : malformed("around");
    }
    const algorithm = new Algorithm(new Reader(identifier));
    if (algorithm.kind === KeyKind.Rsa) return PrivateKey.fromPkcs1(inner);
    if (algorithm.kind >= KeyKind.MlDsa44 && inner.length > 0 && declassify(inner[0]) !== 0x80) malformed("no seed");
    if (algorithm.kind >= KeyKind.MlDsa44) return PrivateKey.fromSeed(algorithm.kind, new Fields().next(inner, 0x80));
    if (algorithm.kind === KeyKind.Unknown) malformed("unknown");
    return PrivateKey.on25519(algorithm.kind, new Fields().next(inner, Tag.Octets));
  }

  /** What comes after the version tells the three forms apart. */
  static from(der: In): PrivateKey {
    const all = new Fields().next(der, Tag.Sequence);
    const second = all.subarray(extent(all, 0)[1]);
    const tag = second.length > 0 ? declassify(second[0]) : 0;
    return tag === Tag.Sequence ? PrivateKey.fromPkcs8(der) : tag === Tag.Octets ? PrivateKey.fromSec1(der, null) : PrivateKey.fromPkcs1(der);
  }

  /** There is one at least. */
  static allIn(pem: string): PrivateKey[] {
    const blocks = blocksIn(pem, "PRIVATE KEY");
    try {
      return blocks.all.length === 0 ? malformed() : blocks.all.map(b => PrivateKey.from(conceal(b.der)));
    } finally {
      blocks.wipe();
    }
  }

  /** Null if it cannot be done. */
  sign(scheme: Scheme, message: Uint8Array): Uint8Array | null {
    if (scheme.kind !== this.publicKey.kind) return null;
    if (this.dsa !== null) return this.dsa.sign(message, NOTHING);
    if (scheme.kind !== KeyKind.Ed25519) return this.signDigest(scheme, digestOf(scheme.digest, message));
    const signature = new Uint8Array(64);
    ed25519Sign(this.secret, this.publicKey.bytes, message, signature);
    return signature;
  }

  /** As for `holds` */
  signed(scheme: Scheme, data: Uint8Array): Uint8Array | null {
    return scheme.kind === KeyKind.Ed25519 ? this.sign(scheme, data) : this.signDigest(scheme, data);
  }

  agree(point: Uint8Array): Hidden | null {
    const curve = curveOf(this.publicKey.curveBits);
    if (curve !== null) return curve.agree(this.secret, point);
    if (this.publicKey.kind !== KeyKind.X25519 || point.length !== 32) return null;
    const out: Hidden = new Uint8Array(32);
    return x25519(this.secret, point, out) ? out : null;
  }

  signDigest(scheme: Scheme, digest: Uint8Array): Uint8Array | null {
    const curve = curveOf(this.publicKey.curveBits);
    if (curve !== null) return pairTo(curve.sign(this.secret, digest));
    const rsa = this.rsa;
    if (rsa === null) return null;
    return scheme.isPss ? rsa.signPss(scheme.digest, scheme.maskDigest, scheme.saltLength, digest) : rsa.sign(scheme.digest, digest);
  }
}

export class Block {
  constructor(
    readonly label: string,
    /** What comes before the first empty line */
    readonly head: string,
    readonly der: Bytes,
  ) {}
}

/** Those before the first that is damaged, and what is wrong with that one */
export class Blocks {
  readonly all: Block[] = [];
  trouble = "";

  wipe(): void {
    for (const block of this.all) block.der.fill(0);
  }
}

function troubleWith(digits: Uint8Array): string {
  let whole = digits.length;
  for (let i = 0; i < 2 && whole > 0 && digits[whole - 1] === 61; i++) whole--;
  const isDigit = (c: u8): boolean => (c >= 47 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 43;
  return digits.length % 4 !== 0 || !digits.subarray(0, whole).every(isDigit) ? "BAD_BASE64_DECODE" : digits.length === 0 ? "NO_DATA" : "";
}

function decoded(digits: Uint8Array): Bytes {
  const der: Bytes = new Uint8Array(digits.length), length = decodeLoosely(digits, der);
  return der.fill(0, length).subarray(0, length);
}

/** What is longer counts as several. */
const LONGEST_LINE = 253;

/** Those whose labels end so, and no more than `most` */
export function blocksOf(text: Uint8Array, ending: string, most: number = Infinity): Blocks {
  const found = new Blocks(), digits = new Uint8Array(text.length);
  let label: string | null = null, head: string | null = null, start = 0, count = 0;
  for (let at = 0, next = 0; at < text.length && found.trouble === "" && found.all.length < most; at = next) {
    const piece = text.subarray(at, at + LONGEST_LINE), stop = piece.indexOf(10);
    next = at + (stop < 0 ? piece.length : stop + 1);
    let end = next;
    while (end > at && (text[end - 1] <= 32 || text[end - 1] > 127)) end--;
    const mark = end > at && text[at] === 45 ? latin1(text.subarray(at, end)) : "";
    if (label === null) {
      if (mark.startsWith("-----BEGIN ") && mark.endsWith("-----")) label = mark.slice(11, -5);
      head = null;
      start = next;
      count = 0;
    } else if (mark.startsWith("-----END ")) {
      found.trouble = mark === "-----END " + label + "-----" ? troubleWith(digits.subarray(0, count)) : "BAD_END_LINE";
      if (found.trouble === "" && label.endsWith(ending)) found.all.push(new Block(label, head ?? "", decoded(digits.subarray(0, count))));
      label = null;
    } else if (end === at && head === null) {
      head = latin1(text.subarray(start, at));
      count = 0;
    } else {
      for (const c of text.subarray(at, end)) if (c !== 32 && c !== 9 && c !== 13) digits[count++] = c;
    }
  }
  if (label !== null) found.trouble = "BAD_END_LINE";
  digits.fill(0);
  return found;
}

export function blocksIn(pem: string, ending: string, most: number = Infinity): Blocks {
  const text = new TextEncoder().encode(pem), found = blocksOf(text, ending, most);
  text.fill(0);
  return found;
}

/** Null unless it comes first, and has nothing unusual in it */
export function plainBlockIn(pem: string, label: string): Bytes | null {
  const { all } = blocksIn(pem.startsWith("-----BEGIN " + label + "-----") ? pem : "", label, 1);
  return all.length === 1 && all[0].label === label && all[0].head === "" ? all[0].der : null;
}
