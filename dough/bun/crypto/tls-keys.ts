"use dough";
// RFC 8446, sections 5.2 to 5.3 and 7, RFC 5246, sections 5 and 6.2.3, and the exchange of keys.
import { as8, brief, choose, conceal, declassify, fillRandomly, load, load64, mask32, simd128, splat32, store, store64, storeLatin1, swap64, u64 } from "dough";
import { Aes } from "./aes.ts";
import { concat, isSame, putBig64 } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { ChaChaPoly } from "./chacha.ts";
import { x25519, x25519Public } from "./curve25519.ts";
import { Des } from "./des.ts";
import { Gcm } from "./gcm.ts";
import { Digest, Hash, Hmac, digestOf, expandWith, hkdfExtract, sizeOf } from "./hash.ts";
import { KemPrivateKey, KemPublicKey } from "./mlkem.ts";
import { randomSecret } from "./random.ts";
import { Group, Suite, Version, isOnlyForTls13 } from "./tls-suites.ts";
import { Curve, p256, p384, p521 } from "./weierstrass.ts";

/** The label has less than 250 bytes, and the context less than 256. */
export function expandLabel(how: Digest, secret: In, label: string, context: Uint8Array, length: u16): Hidden {
  return expandKeyed(how, new Hmac(how, secret), label, context, length);
}

function expandKeyed(how: Digest, keyed: Hmac, label: string, context: Uint8Array, length: u16): Hidden {
  const info = new Uint8Array(10 + label.length + context.length);
  info[0] = length >> 8;
  info[1] = length;
  info[2] = 6 + label.length;
  const end = storeLatin1(info, 3, brief(() => "tls13 " + label));
  info[end] = context.length;
  info.set(context, end + 1);
  const out: Hidden = new Uint8Array(length);
  expandWith(how, keyed, info, out);
  return out;
}

function addStream(how: Digest, secret: In, seed: Uint8Array, out: Hidden): void {
  const keyed = new Hmac(how, secret), mac = new Hmac(how, null);
  const last: Hidden = new Uint8Array(sizeOf(how));
  for (let at = 0; at < out.length; at += last.length) {
    mac.assign(keyed);
    if (at === 0) mac.update(seed);
    else mac.update(last);
    last.set(mac.finish());
    mac.assign(keyed);
    mac.update(last);
    mac.update(seed);
    const part = mac.finish();
    for (let i = 0; i < part.length && at + i < out.length; i++) out[at + i] ^= part[i];
  }
}

/** What there was in place of `expandLabel`. */
export function pseudoRandom(version: u16, suite: Suite, secret: In, label: string, seed: Uint8Array, length: int): Hidden {
  const all = new Uint8Array(label.length + seed.length), out: Hidden = new Uint8Array(length);
  all.set(seed, storeLatin1(all, 0, label));
  if (version < Version.Tls12) addStream(Digest.Md5, secret.subarray(0, (secret.length + 1) >> 1), all, out);
  addStream(version < Version.Tls12 ? Digest.Sha1 : suite.digest, secret.subarray(version < Version.Tls12 ? secret.length >> 1 : 0), all, out);
  return out;
}

const EMPTY = new Uint8Array(0);

function proof(how: Digest, secret: In, transcript: Uint8Array): Hidden {
  const mac = new Hmac(how, expandLabel(how, secret, "finished", EMPTY, sizeOf(how)));
  mac.update(transcript);
  return mac.finish().slice();
}

/** CBC of the text, its HMAC and padding. Time does not tell how much padding there was, or what was wrong. */
class Chained implements Value {
  private readonly cipher: Aes | Des;
  private readonly keyed: Hmac;
  private readonly mac: Hmac;
  private readonly chain: Uint8Array;
  private readonly size: Int<16, 64>;
  /** How much of a record is where the chain begins. */
  private readonly start: 0 | 8 | 16;

  constructor(
    how: Digest,
    private readonly block: 8 | 16,
    key: In,
    macKey: In,
    first: In,
    decrypts: boolean,
  ) {
    this.cipher = block === 8 ? new Des(key, decrypts) : new Aes(key, decrypts);
    this.chain = new Uint8Array(block);
    this.keyed = new Hmac(how, macKey);
    this.mac = new Hmac(how, null);
    this.size = sizeOf(how);
    this.start = first.length === 0 ? block : 0;
    this.chain.set(declassify(first));
  }

  sizeFor(length: int): int {
    return this.start + ((length + this.size + this.block) & -this.block);
  }

  seal(extra: Uint8Array, data: Uint8Array, out: Uint8Array): void {
    const whole = data.length & -this.block, body = out.subarray(this.start);
    const rest: Hidden = new Uint8Array(body.length - whole);
    if (this.start > 0) fillRandomly(this.chain), out.set(this.chain);
    this.mac.assign(this.keyed);
    this.mac.update(extra);
    this.mac.update(data);
    rest.fill(body.length - data.length - this.size - 1);
    rest.set(data.subarray(whole));
    rest.set(this.mac.finish(), data.length - whole);
    this.cipher.encrypt(this.chain, data.subarray(0, whole), body);
    this.cipher.encrypt(this.chain, rest, body.subarray(whole));
  }

  /** `extra` lacks the length. */
  open(extra: Uint8Array, input: Uint8Array, out: Uint8Array): int {
    const size = this.size, length = (input.length - this.start) & 0xffff;
    if (input.length < this.sizeFor(0) || (length & (this.block - 1)) !== 0) return -1;
    this.chain.set(input.subarray(0, this.start));
    this.cipher.decrypt(this.chain, input.subarray(this.start), out);
    const most = Math.min(length, 256 + size), known = length - most;
    const tail = conceal(out.subarray(known, length)), found: Hidden = new Uint8Array(640), count: Hidden = new Uint8Array(2);
    const padding = tail[most - 1];
    let wrong = mask32(padding > most - size - 1);
    for (let i = 0; i < Math.min(most, 256); i++) wrong |= mask32(i <= padding) & (tail[most - 1 - i] ^ padding);
    const more = (most - size - ((padding + 1) & mask32(wrong === 0))) & 0xffff, total = (known + more) & 0xffff;
    found.set(tail);
    for (let step = 256; step > 0; step >>= 1) {
      const moves = as8(splat32(simd128(), mask32((more & step) !== 0) >>> 0));
      for (let at = 0; at < size + step; at += 16) store(found, at, choose(moves, load(simd128(), found, at + step), load(simd128(), found, at)));
    }
    count[0] = total >> 8;
    count[1] = total;
    this.mac.assign(this.keyed);
    this.mac.update(extra);
    this.mac.update(count);
    this.mac.update(out.subarray(0, known));
    wrong |= ~mask32(isSame(this.mac.finishWith(tail.subarray(0, most - size), more), found.subarray(0, size)));
    if (declassify(wrong === 0)) return declassify(total);
    out.fill(0, 0, length);
    return -1;
  }
}

/** The keys for one direction. */
export class Protection implements Value {
  private readonly cipher: Gcm | ChaChaPoly | Box<Chained>;
  /** After it, what its last 8 bytes have been at first */
  private readonly nonce: Hidden = new Uint8Array(20);
  private readonly extra: Uint8Array;
  /** What the keys come from, or else that for HMAC. */
  private readonly secret: Hidden;
  sequence: int = 0;

  constructor(
    private readonly suite: Suite,
    key: In,
    iv: In,
    secret: In,
    decrypts: boolean,
  ) {
    const mac = suite.mac;
    this.cipher = mac !== null ? new Chained(mac, suite.blockSize, key, secret, iv, decrypts) : suite.isChaCha ? new ChaChaPoly(key) : new Gcm(key);
    this.nonce.set(iv.subarray(0, 12));
    this.nonce.copyWithin(12, 4, 12);
    this.extra = new Uint8Array(suite.since === Version.Tls13 ? 0 : 13);
    this.secret = secret.slice();
  }

  static from(suite: Suite, secret: In): Protection {
    const how = suite.digest, keyed = new Hmac(how, secret);
    return new Protection(suite, expandKeyed(how, keyed, "key", EMPTY, suite.keySize), expandKeyed(how, keyed, "iv", EMPTY, 12), secret, false);
  }

  next(): Protection {
    return Protection.from(this.suite, expandLabel(this.suite.digest, this.secret, "traffic upd", EMPTY, sizeOf(this.suite.digest)));
  }

  origin(): View<Hidden> {
    return this.secret;
  }

  /** What `Finished` has to say. */
  proof(transcript: Uint8Array): Hidden {
    return proof(this.suite.digest, this.secret, transcript);
  }

  private count(): void {
    store64(this.nonce, 4, load64(this.nonce, 12) ^ swap64(u64(this.sequence)));
  }

  /** Of a record, without its header. */
  sizeFor(length: int): int {
    const cipher = this.cipher;
    return cipher instanceof Chained ? cipher.sizeFor(length) : length + (this.suite.since === Version.Tls13 ? 17 : cipher instanceof Gcm ? 24 : 16);
  }

  private describe(record: Uint8Array, length: int): void {
    putBig64(this.extra, 0, u64(this.sequence));
    this.extra.set(record.subarray(0, 3), 8);
    this.extra[11] = length >> 8;
    this.extra[12] = length;
  }

  /** `record` has its header. */
  seal(type: u8, data: Uint8Array, record: Uint8Array): void {
    const header = record.subarray(0, 5), body = record.subarray(5);
    const cipher = this.cipher, nonce = this.nonce.subarray(0, 12);
    this.count();
    if (this.suite.since === Version.Tls13) {
      const direct = cipher instanceof Gcm ? data.length & -256 : 0;
      body.set(data.subarray(direct), direct);
      body[data.length] = type;
      if (cipher instanceof Gcm) cipher.seal(nonce, header, data.subarray(0, direct), body, data.length + 1);
      else if (cipher instanceof ChaChaPoly) cipher.seal(nonce, header, body.subarray(0, data.length + 1), body);
    } else {
      this.describe(record, data.length);
      if (cipher instanceof Gcm) body.set(this.extra.subarray(0, 8)), cipher.seal(nonce, this.extra, data, body.subarray(8));
      else if (cipher instanceof ChaChaPoly) cipher.seal(nonce, this.extra, data, body);
      else cipher.seal(this.extra, data, body);
    }
    this.sequence++;
  }

  /** How much it has written, or -1. */
  open(record: Uint8Array, out: Uint8Array): int {
    const cipher = this.cipher, nonce = this.nonce.subarray(0, 12), isNew = this.suite.since === Version.Tls13;
    const start = !isNew && cipher instanceof Gcm ? 13 : 5;
    let length = record.length - start - 16;
    if (length < 0) return -1;
    this.count();
    this.nonce.set(record.subarray(5, start), 4);
    if (!isNew) this.describe(record, length);
    if (cipher instanceof Chained) length = cipher.open(this.extra.subarray(0, 11), record.subarray(5), out);
    else if (!cipher.open(nonce, isNew ? record.subarray(0, 5) : this.extra, record.subarray(start), out)) length = -1;
    if (length >= 0) this.sequence++;
    return length;
  }
}

/** For digests of 32 and of 48 bytes, each after a byte that says whether it is there */
const firstSalts: PerThread<Inline<Uint8Array, 128>> = new Uint8Array(128);

export class Schedule implements Value {
  private readonly how: Digest;
  private readonly transcript: Hash;
  /** Empty in the first stage, if nothing is shared yet */
  private secret: Hidden = new Uint8Array(0);
  /** With that */
  private keyed: Hmac | null = null;

  constructor(readonly suite: Suite) {
    this.how = suite.digest;
    this.transcript = new Hash(this.how);
  }

  add(message: Uint8Array): void {
    this.transcript.update(message);
  }

  /** What stands for the first `ClientHello` if there is a second. */
  addDigestOf(message: Uint8Array): void {
    this.add(concat(new Uint8Array([254, 0, 0, sizeOf(this.how)]), digestOf(this.how, message)));
  }

  digest(more: Uint8Array = EMPTY): Uint8Array {
    const copy = this.transcript.copy();
    copy.update(more);
    return declassify(copy.finish()).slice();
  }

  private ofNothing(keyed: Hmac, label: string): Hidden {
    return expandKeyed(this.how, keyed, label, digestOf(this.how, EMPTY), sizeOf(this.how));
  }

  private early(shared: In): Hmac {
    return new Hmac(this.how, hkdfExtract(this.how, EMPTY, shared));
  }

  /** It is always the same. */
  private firstSalt(): Uint8Array {
    const size = sizeOf(this.how), at = size === 32 ? 0 : 64;
    if (firstSalts[at] === 0) firstSalts.set(declassify(this.ofNothing(this.early(new Uint8Array(size)), "derived")), at + 1);
    firstSalts[at] = 1;
    return firstSalts.slice(at + 1, at + 1 + size);
  }

  /** What ties the beginning of a `ClientHello` to a key of an earlier connection. */
  binder(shared: In, beginning: Uint8Array): Hidden {
    return proof(this.how, this.ofNothing(this.early(shared), "res binder"), this.digest(beginning));
  }

  resume(shared: In): void {
    this.secret = hkdfExtract(this.how, EMPTY, shared);
    this.keyed = null;
  }

  mix(material: In): void {
    const how = this.how;
    if (this.secret.length === 0) this.secret = hkdfExtract(how, this.firstSalt(), material);
    else this.secret = hkdfExtract(how, this.ofNothing((this.keyed ??= new Hmac(how, this.secret)), "derived"), material);
    this.keyed = null;
  }

  mixNothing(): void {
    this.mix(new Uint8Array(sizeOf(this.how)));
  }

  rest(): void {
    this.keyed = null;
  }

  derive(label: string): Hidden {
    return expandKeyed(this.how, (this.keyed ??= new Hmac(this.how, this.secret)), label, this.digest(), sizeOf(this.how));
  }
}

const KEM_KEY = 1184;
const KEM_TEXT = 1088;
const LARGE_KEM = 1568;

function joined(a: In, b: In): Hidden {
  const both: Hidden = new Uint8Array(a.length + b.length);
  both.set(a);
  both.set(b, a.length);
  return both;
}

export class KeyShare implements Value {
  private readonly curve: Curve | null;
  private readonly secret: Hidden;
  private readonly point: Uint8Array;
  private kem: KemPrivateKey | null = null;
  private text: Uint8Array = new Uint8Array(0);

  constructor(readonly group: u16) {
    const curve = group === Group.P256 ? p256() : group === Group.P384 ? p384() : group === Group.P521 ? p521() : null;
    this.curve = curve;
    this.secret = curve === null ? randomSecret(32) : curve.generate();
    this.point = curve === null ? new Uint8Array(32) : curve.publicKey(this.secret);
    if (curve === null) x25519Public(this.secret, this.point);
  }

  /** What is for both kinds of attacker has a part that can stand alone. */
  offer(group: u16): Uint8Array {
    if (group === Group.MlKem1024) return (this.kem ??= new KemPrivateKey(4, randomSecret(64))).publicKey.bytes.slice();
    if (group !== Group.X25519MlKem768) return this.point.slice();
    return concat((this.kem ??= new KemPrivateKey(3, randomSecret(64))).publicKey.bytes, this.point);
  }

  private onCurve(theirs: Uint8Array): Hidden | null {
    if (theirs.length !== this.point.length) return null;
    if (this.curve !== null) return this.curve.agree(this.secret, theirs);
    const shared: Hidden = new Uint8Array(32);
    return x25519(this.secret, theirs, shared) ? shared : null;
  }

  /** With the answer to an offer. Null if it is not acceptable. */
  conclude(group: u16, answer: Uint8Array): Hidden | null {
    if (group === Group.MlKem1024) return answer.length === LARGE_KEM ? this.kem!.decapsulate(answer) : null;
    if (group !== Group.X25519MlKem768) return this.onCurve(answer);
    const second = this.onCurve(answer.subarray(KEM_TEXT));
    return second === null ? null : joined(this.kem!.decapsulate(answer.subarray(0, KEM_TEXT)), second);
  }

  accept(offer: Uint8Array): Hidden | null {
    if (!isOnlyForTls13(this.group)) return this.onCurve(offer);
    const size = this.group === Group.MlKem1024 ? LARGE_KEM : KEM_KEY, key = offer.length < size ? null : KemPublicKey.of(offer.subarray(0, size));
    const second = size === KEM_KEY ? this.onCurve(offer.subarray(size)) : offer.length === size ? conceal(new Uint8Array(0)) : null;
    if (key === null || second === null) return null;
    const first: Hidden = new Uint8Array(32);
    this.text = key.encapsulate(randomSecret(32), first);
    return joined(first, second);
  }

  /** After `accept`. */
  answer(): Uint8Array {
    return this.group === Group.MlKem1024 ? this.text.slice() : concat(this.text, this.point);
  }
}
