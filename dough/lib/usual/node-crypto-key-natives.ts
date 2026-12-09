// The same for keys. A private key stays here, as a secret, unless it is exported.
import type { Hidden } from "../../bun/crypto/bytes.ts";
import { Digest } from "../../bun/crypto/hash.ts";
import * as keys from "../../bun/crypto/keys.ts";
import { KeyKind, PrivateKey, PublicKey, Scheme } from "../../bun/crypto/keys.ts";
import { randomSecret } from "../../bun/crypto/random.ts";
import { malformed, Malformed, NOTHING } from "../../bun/crypto/reader.ts";
import type { Bytes } from "../../bun/crypto/reader.ts";
import { bitsOf } from "../../bun/crypto/rsa.ts";
import { checkCertificate, checkExtension } from "../../bun/crypto/shapes.ts";
import { Curve, curveOf } from "../../bun/crypto/weierstrass.ts";
import { Certificate } from "../../bun/crypto/x509.ts";
import { $bytesFrom } from "./digests.ts";
import { $buffer, $digestIn, $revealed, $whole } from "./node-crypto-natives.ts";

class Key {
  constructor(
    readonly $known: PublicKey,
    private readonly secret: PrivateKey | null,
  ) {}

  get $whole(): PrivateKey {
    if (this.secret === null) throw new TypeError("Not a private key");
    return this.secret;
  }
}

function held(key: PrivateKey): Key {
  return new Key(key.publicKey, key);
}

let fault = "";

function orNull(read: () => unknown): unknown {
  try {
    fault = "malformed";
    return read();
  } catch (e) {
    if (!(e instanceof Malformed)) throw e;
    fault = e.message;
    return null;
  }
}

function curveIn(bits: unknown): Curve {
  return curveOf($whole(bits, 0, 521))!;
}

function usable(key: PublicKey): unknown {
  if (key.kind === KeyKind.Unknown || (key.kind === KeyKind.Rsa && key.rsa() === null)) return null;
  if (key.kind >= KeyKind.MlKem768 && key.kem() === null) return null;
  const curve = curveOf(key.curveBits);
  if (curve === null) return new Key(key, null);
  return new Key(new PublicKey(KeyKind.Ec, curve.bits, curve.checked(key.bytes) ?? malformed(keys.faultsOf(key.bytes, curve)), NOTHING), null);
}

export function readPrivateKey(der: unknown): unknown {
  return orNull(() => held(PrivateKey.from(conceal($bytesFrom(der)))));
}

export function readPublicKey(given: unknown, isPkcs1: unknown): unknown {
  const der: Bytes = $bytesFrom(given);
  return orNull(() => usable(isPkcs1 === true ? PublicKey.fromPkcs1(der) : PublicKey.from(der)));
}

export function readPublicPem(text: string): unknown {
  const der = keys.plainBlockIn(text, "PUBLIC KEY");
  return der === null ? null : orNull(() => usable(PublicKey.from(der)));
}

export function blocksOfPem(pem: unknown, ending: string): unknown[] {
  const found = keys.blocksOf($bytesFrom(pem), ending, Infinity), parts: unknown[] = [found.trouble];
  for (const { label, head, der } of found.all) parts.push(label, head, $buffer(der.slice()));
  found.wipe();
  return parts;
}

export function faultOfKey(): string {
  return fault;
}

export function keyOnCurve(curve: unknown, secret: unknown): unknown {
  return orNull(() => held(PrivateKey.onCurve(curveIn(curve), conceal($bytesFrom(secret)))));
}

export function newKey(what: unknown, bits: unknown, exponent: unknown): unknown {
  const kind = $whole(what, KeyKind.Rsa, KeyKind.MlKem1024) as KeyKind;
  if (kind === KeyKind.Ec) return held(PrivateKey.onCurve(curveIn(bits), curveIn(bits).generate()));
  if (kind >= KeyKind.MlDsa44) return held(PrivateKey.fromSeed(kind, randomSecret(kind >= KeyKind.MlKem768 ? 64 : 32)));
  if (kind !== KeyKind.Rsa) return held(PrivateKey.on25519(kind, randomSecret(32)));
  const e = $bytesFrom(exponent);
  if (bitsOf(e) < 2 || bitsOf(e) > 33 || e[0] === 0 || (e[e.length - 1] & 1) === 0) throw new RangeError("Invalid exponent");
  return held(PrivateKey.newRsa($whole(bits, 512, 16384) & -128, e));
}

export function publicHalf(key: Key): unknown {
  return new Key(key.$known, null);
}

export function kindAndCurve(key: Key): number {
  return key.$known.kind | (key.$known.curveBits << 8);
}

export function publicParts(key: Key): unknown[] {
  return [$buffer(key.$known.bytes.slice()), $buffer(key.$known.exponent.slice())];
}

export function secretPart(key: Key): unknown {
  return $buffer(declassify(key.$whole.secret).slice());
}

export function checkedPoint(curve: unknown, point: unknown): unknown {
  return $buffer(curveIn(curve).checked($bytesFrom(point)));
}

export function agree(key: Key, point: unknown): unknown {
  return $revealed(key.$whole.agree($bytesFrom(point)));
}

/** The length of the salt is null unless it is PSS. */
function schemeFor(key: PublicKey, digest: unknown, salt: unknown): Scheme {
  const how = $digestIn(digest);
  if (key.kind === KeyKind.Rsa && salt === null && (how === Digest.Md4 || how >= Digest.Shake128)) throw new TypeError("Invalid digest");
  return new Scheme(key.kind, how, salt !== null, how, salt === null ? 0 : $whole(salt, -2, 65535));
}

export function sign(key: Key, digest: unknown, salt: unknown, data: unknown): unknown {
  return $buffer(key.$whole.signed(schemeFor(key.$known, digest, salt), $bytesFrom(data)));
}

export function verify(key: Key, digest: unknown, salt: unknown, data: unknown, signature: unknown): boolean {
  const claimed: Bytes = $bytesFrom(signature);
  return key.$known.holds(schemeFor(key.$known, digest, salt), $bytesFrom(data), claimed);
}

export function signOnLattice(key: Key, data: unknown, context: unknown): unknown {
  return $buffer(key.$whole.dsa!.sign($bytesFrom(data), $bytesFrom(context).subarray(0, 255)));
}

export function verifyOnLattice(key: Key, data: unknown, context: unknown, signature: unknown): boolean {
  return key.$known.dsa()!.verify($bytesFrom(data), $bytesFrom(context).subarray(0, 255), $bytesFrom(signature));
}

export function encapsulate(key: Key): unknown[] {
  const shared: Hidden = new Uint8Array(32), text = $buffer(key.$known.kem()!.encapsulate(randomSecret(32), shared));
  return [$revealed(shared), text];
}

export function decapsulate(key: Key, given: unknown): unknown {
  const kem = key.$whole.kem!, text = $bytesFrom(given);
  return text.length === kem.publicKey.textLength ? $revealed(kem.decapsulate(text)) : null;
}

export function pairFrom(signature: unknown, size: unknown): unknown {
  return $buffer(keys.pairFrom($bytesFrom(signature), $whole(size, 1, 66)));
}

export function pairTo(signature: unknown): unknown {
  const pair = $bytesFrom(signature);
  return pair.length < 2 ? null : $buffer(keys.pairTo(pair));
}

/** As OpenSSL numbers them. */
const enum Padding {
  Pkcs1 = 1,
  None = 3,
  Oaep = 4,
}

export function withPublicRsa(of: Key, padding: number, how: unknown, maskHow: unknown, label: unknown, given: unknown, encrypts: unknown): unknown {
  const key = of.$known.rsa()!, data = $bytesFrom(given);
  if (padding === Padding.Oaep) return $buffer(key.encryptOaep($digestIn(how), $digestIn(maskHow), $bytesFrom(label), data));
  if (padding === Padding.Pkcs1 && encrypts === true) return $buffer(key.encryptPkcs1(data));
  if (!key.fits(data)) return null;
  return padding === Padding.None ? $revealed(key.apply(data)) : $buffer(key.recover(data));
}

export function withPrivateRsa(of: Key, padding: number, how: unknown, maskHow: unknown, label: unknown, given: unknown): unknown {
  const key = of.$whole.rsa!, data = $bytesFrom(given);
  if (padding === Padding.None) return $revealed(key.apply(data));
  return padding === Padding.Oaep ? $revealed(key.decryptOaep($digestIn(how), $digestIn(maskHow), $bytesFrom(label), data)) : $buffer(key.signPlainly(data));
}

export function isCertificate(der: unknown): boolean {
  return orNull(() => (checkCertificate($bytesFrom(der)), true)) === true;
}

export function isExtension(id: unknown, value: unknown): boolean {
  return orNull(() => (checkExtension($whole(id, 0, 255), $bytesFrom(value)), true)) === true;
}

export function isSignedWith(certificate: unknown, key: Key): boolean {
  return orNull(() => new Certificate($bytesFrom(certificate)).isSignedWith(key.$known)) === true;
}
