"use dough";
// A private key stays here, as a secret, unless it is exported.
import { conceal, declassify } from "dough";
import type { Hidden } from "../../bun/crypto/bytes.ts";
import { Digest } from "../../bun/crypto/hash.ts";
import { blocksOf, faultsOf, KeyKind, pairFrom, pairTo, plainBlockIn, PrivateKey, PublicKey, Scheme } from "../../bun/crypto/keys.ts";
import { Labour } from "../../bun/crypto/labours.ts";
import { randomSecret } from "../../bun/crypto/random.ts";
import { malformed, Malformed, NOTHING } from "../../bun/crypto/reader.ts";
import type { Bytes } from "../../bun/crypto/reader.ts";
import { bitsOf } from "../../bun/crypto/rsa.ts";
import { checkCertificate, checkExtension } from "../../bun/crypto/shapes.ts";
import { Curve, curveOf } from "../../bun/crypto/weierstrass.ts";
import { Certificate } from "../../bun/crypto/x509.ts";
import * as E from "../index.ts";
import { JSObject, Loose } from "../index.ts";
import type { JS } from "../index.ts";
import { digestOf } from "./crypto.ts";
import { buffer, elsewhere, isSo, whereItPays, withSecret } from "./labours.ts";
import { bytesOf, expose, integer } from "./system.ts";

class Key extends Loose {
  constructor(
    readonly known: PublicKey,
    readonly whole: PrivateKey | null,
  ) {
    super(E.rootShape(null));
  }
}

function publicIn(v: JS): PublicKey {
  if (!(v instanceof Key)) E.throwType("Not a key");
  return v.known;
}

function privateIn(v: JS): PrivateKey {
  return (v instanceof Key ? v.whole : null) ?? E.throwType("Not a private key");
}

function held(key: PrivateKey): Key {
  return new Key(key.publicKey, key);
}

let fault = "";

function orNull(read: () => JS): JS {
  try {
    fault = "malformed";
    return read();
  } catch (e) {
    if (!(e instanceof Malformed)) throw e;
    fault = e.message;
    return null;
  }
}

function curveIn(v: JS): Curve {
  return curveOf(integer(v, "curve", 0, 521)) ?? E.throwType("Invalid curve");
}

function opened(secret: Own<Hidden | null>): JS {
  return secret === null ? null : buffer(declassify(secret));
}

function usable(key: PublicKey): JS {
  if (key.kind === KeyKind.Unknown || (key.kind === KeyKind.Rsa && key.rsa() === null)) return null;
  if (key.kind >= KeyKind.MlKem768 && key.kem() === null) return null;
  const curve = curveOf(key.curveBits);
  if (curve === null) return new Key(key, null);
  return new Key(new PublicKey(KeyKind.Ec, curve.bits, curve.checked(key.bytes) ?? malformed(faultsOf(key.bytes, curve)), NOTHING), null);
}

/** As OpenSSL numbers them. */
const enum Padding {
  Pkcs1 = 1,
  None = 3,
  Oaep = 4,
}

function generated(kind: KeyKind, bits: JS): PrivateKey {
  if (kind === KeyKind.Ec) return PrivateKey.onCurve(curveIn(bits), curveIn(bits).generate());
  if (kind >= KeyKind.MlDsa44) return PrivateKey.fromSeed(kind, randomSecret(kind >= KeyKind.MlKem768 ? 64 : 32));
  return PrivateKey.on25519(kind, randomSecret(32));
}

function carried(carrier: Own<Uint8Array | null>): JS {
  if (carrier === null) return null;
  const secret = conceal(carrier.subarray(0, 4 + ((carrier[2] << 8) | carrier[3])));
  carrier.fill(0);
  return held(PrivateKey.fromPkcs1(secret));
}

function newRsa(bits: JS, exponent: JS, mayLeave: boolean): JS {
  const e = bytesOf(exponent, "publicExponent");
  if (bitsOf(e) < 2 || bitsOf(e) > 33 || e[0] === 0 || (e[e.length - 1] & 1) === 0) E.throwRange("Invalid exponent");
  const size = integer(bits, "modulusLength", 512, 16384) & -128;
  return mayLeave ? elsewhere(Labour.NewRsa, [size], [e.slice()], carried) : held(PrivateKey.newRsa(size, e));
}

function elsewhereWith(key: PublicKey, whole: PrivateKey | null, what: Labour, how: Digest, number: int, data: Uint8Array, more: Uint8Array): JS {
  const numbers = [key.kind, key.curveBits, how, number], parts = [key.bytes.slice(), key.exponent.slice(), data.slice(), more.slice()];
  if (whole !== null) return withSecret(what, whole.secret, numbers, parts);
  parts.unshift(new Uint8Array(0));
  return elsewhere(what, numbers, parts, isSo);
}

function saltOf(scheme: Scheme): int {
  return scheme.isPss ? scheme.saltLength : -3;
}

function agree(key: PrivateKey, point: JS, mayLeave: boolean): JS {
  const bytes = bytesOf(point, "key");
  return mayLeave ? elsewhereWith(key.publicKey, key, Labour.Agree, Digest.Sha256, 0, bytes, NOTHING) : opened(key.agree(bytes));
}

function sign(key: PrivateKey, scheme: Scheme, data: JS, mayLeave: boolean): JS {
  const bytes = bytesOf(data, "data");
  return mayLeave ? elsewhereWith(key.publicKey, key, Labour.Sign, scheme.digest, saltOf(scheme), bytes, NOTHING) : buffer(key.signed(scheme, bytes));
}

function verify(key: PublicKey, scheme: Scheme, data: JS, signature: JS, mayLeave: boolean): JS {
  const bytes = bytesOf(data, "data"), claimed: Bytes = bytesOf(signature, "signature").slice();
  return mayLeave ? elsewhereWith(key, null, Labour.Verify, scheme.digest, saltOf(scheme), bytes, claimed) : key.holds(scheme, bytes, claimed);
}

function decrypt(key: PrivateKey, how: Digest, maskHow: Digest, label: JS, data: JS, mayLeave: boolean): JS {
  const bytes = bytesOf(data, "buffer"), name = bytesOf(label, "label");
  if (mayLeave) return elsewhereWith(key.publicKey, key, Labour.Decrypt, how, maskHow, bytes, name);
  return opened(key.rsa?.decryptOaep(how, maskHow, name, bytes) ?? null);
}

/** The length of the salt is null unless it is PSS. */
function schemeFor(key: PublicKey, digest: JS, salt: JS): Scheme {
  const how = digestOf(digest);
  if (key.kind === KeyKind.Rsa && salt === null && (how === Digest.Md4 || how >= Digest.Shake128)) E.throwType("Invalid digest");
  return new Scheme(key.kind, how, salt !== null, how, salt === null ? 0 : integer(salt, "saltLength", -2, 65535));
}

export function exposeKeys(b: JSObject): void {
  expose(b, "readPrivateKey", 1, (self, args) => orNull(() => held(PrivateKey.from(conceal(bytesOf(args.at(0), "key"))))));
  expose(b, "readPublicKey", 2, (self, args) => {
    const der: Bytes = bytesOf(args.at(0), "key").slice();
    return orNull(() => usable(args.at(1) === true ? PublicKey.fromPkcs1(der) : PublicKey.from(der)));
  });
  expose(b, "readPublicPem", 1, (self, args) => {
    const der = plainBlockIn(E.toStr(args.at(0)), "PUBLIC KEY");
    return der === null ? null : orNull(() => usable(PublicKey.from(der)));
  });
  expose(b, "blocksOfPem", 2, (self, args) => {
    const ending = E.toStr(args.at(1)), found = blocksOf(bytesOf(args.at(0), "pem"), ending), parts: JS[] = [found.trouble];
    for (const { label, head, der } of found.all) parts.push(label, head, buffer(der.slice()));
    found.wipe();
    return E.arrayOf(parts);
  });
  expose(b, "faultOfKey", 0, (self, args) => fault);
  expose(b, "keyOnCurve", 2, (self, args) => orNull(() => held(PrivateKey.onCurve(curveIn(args.at(0)), conceal(bytesOf(args.at(1), "key"))))));
  expose(b, "newKey", 4, (self, args) => {
    const kind = integer(args.at(0), "kind", KeyKind.Rsa, KeyKind.MlKem1024) as KeyKind;
    return kind === KeyKind.Rsa ? newRsa(args.at(1), args.at(2), args.at(3) === true) : held(generated(kind, args.at(1)));
  });
  expose(b, "publicHalf", 1, (self, args) => new Key(publicIn(args.at(0)), null));
  expose(b, "kindAndCurve", 1, (self, args) => publicIn(args.at(0)).kind | (publicIn(args.at(0)).curveBits << 8));
  expose(b, "publicParts", 1, (self, args) => E.arrayOf([buffer(publicIn(args.at(0)).bytes.slice()), buffer(publicIn(args.at(0)).exponent.slice())]));
  expose(b, "secretPart", 1, (self, args) => buffer(declassify(privateIn(args.at(0)).secret).slice()));
  expose(b, "checkedPoint", 2, (self, args) => buffer(curveIn(args.at(0)).checked(bytesOf(args.at(1), "key"))));
  expose(b, "agree", 3, (self, args) => {
    const key = privateIn(args.at(0)), point = args.at(1);
    return args.at(2) === true ? whereItPays(mayLeave => agree(key, point, mayLeave)) : agree(key, point, false);
  });
  expose(b, "sign", 5, (self, args) => {
    const key = privateIn(args.at(0)), scheme = schemeFor(key.publicKey, args.at(1), args.at(2)), data = args.at(3);
    return args.at(4) === true ? whereItPays(mayLeave => sign(key, scheme, data, mayLeave)) : sign(key, scheme, data, false);
  });
  expose(b, "verify", 6, (self, args) => {
    const key = publicIn(args.at(0)), scheme = schemeFor(key, args.at(1), args.at(2)), data = args.at(3), signature = args.at(4);
    if (args.at(5) === true) return whereItPays(mayLeave => verify(key, scheme, data, signature, mayLeave));
    return verify(key, scheme, data, signature, false);
  });
  expose(b, "signOnLattice", 3, (self, args) => {
    const key = privateIn(args.at(0)).dsa ?? E.throwType("Not an ML-DSA key");
    return buffer(key.sign(bytesOf(args.at(1), "data"), bytesOf(args.at(2), "context").subarray(0, 255)));
  });
  expose(b, "verifyOnLattice", 4, (self, args) => {
    const key = publicIn(args.at(0)).dsa() ?? E.throwType("Not an ML-DSA key");
    return key.verify(bytesOf(args.at(1), "data"), bytesOf(args.at(2), "context").subarray(0, 255), bytesOf(args.at(3), "signature").slice());
  });
  expose(b, "encapsulate", 1, (self, args) => {
    const key = publicIn(args.at(0)).kem() ?? E.throwType("Not an ML-KEM key");
    const shared: Hidden = new Uint8Array(32);
    const text = buffer(key.encapsulate(randomSecret(32), shared));
    return E.arrayOf([opened(shared), text]);
  });
  expose(b, "decapsulate", 2, (self, args) => {
    const key = privateIn(args.at(0)).kem ?? E.throwType("Not an ML-KEM key"), text = bytesOf(args.at(1), "ciphertext").slice();
    return text.length === key.publicKey.textLength ? opened(key.decapsulate(text)) : null;
  });
  expose(b, "pairFrom", 2, (self, args) => buffer(pairFrom(bytesOf(args.at(0), "signature").slice(), integer(args.at(1), "size", 1, 66))));
  expose(b, "pairTo", 1, (self, args) => buffer(bytesOf(args.at(0), "signature").length < 2 ? null : pairTo(bytesOf(args.at(0), "signature"))));
  expose(b, "withPublicRsa", 7, (self, args) => {
    const key = publicIn(args.at(0)).rsa() ?? E.throwType("Not an RSA key");
    const padding = args.at(1), data = bytesOf(args.at(5), "buffer");
    if (padding === Padding.Oaep) return buffer(key.encryptOaep(digestOf(args.at(2)), digestOf(args.at(3)), bytesOf(args.at(4), "label"), data));
    if (padding === Padding.Pkcs1 && args.at(6) === true) return buffer(key.encryptPkcs1(data));
    if (!key.fits(data)) return null;
    return padding === Padding.None ? opened(key.apply(data)) : buffer(key.recover(data));
  });
  expose(b, "withPrivateRsa", 7, (self, args) => {
    const whole = privateIn(args.at(0)), key = whole.rsa ?? E.throwType("Not an RSA key");
    const padding = args.at(1), label = args.at(4), data = args.at(5);
    if (padding === Padding.None) return opened(key.apply(bytesOf(data, "buffer")));
    if (padding !== Padding.Oaep) return buffer(key.signPlainly(bytesOf(data, "buffer")));
    const how = digestOf(args.at(2)), maskHow = digestOf(args.at(3));
    if (args.at(6) === true) return whereItPays(mayLeave => decrypt(whole, how, maskHow, label, data, mayLeave));
    return decrypt(whole, how, maskHow, label, data, false);
  });
  expose(b, "isCertificate", 1, (self, args) => orNull(() => (checkCertificate(bytesOf(args.at(0), "certificate").slice()), true)) === true);
  expose(b, "isExtension", 2, (self, args) => orNull(() => (checkExtension(integer(args.at(0), "id", 0, 255), bytesOf(args.at(1), "value").slice()), true)) === true);
  expose(b, "isSignedWith", 2, (self, args) => orNull(() => new Certificate(bytesOf(args.at(0), "certificate").slice()).isSignedWith(publicIn(args.at(1)))) === true);
}
