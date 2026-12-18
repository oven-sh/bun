// X509Certificate and public keys, as far as checking a list of authorities needs them. The rest is inherited from the engine's classes.

const { ownBytes } = require("./contexts");

const crypto = require("node:crypto");
const [Original, originalKey] = ["X509Certificate", "createPublicKey"].map(name =>
  $prelude.original(`node:crypto.${name}`),
);
const ofReal = (o, key) => $prelude.engine("get", o, key);
const onReal = (o, name, ...args) => ofReal(o, name).call(o, ...args);
const CURVE_SIZES = { __proto__: null, "P-256": 32, "P-384": 48, "P-521": 66 };

let derOfKey;
class PublicKeyObject {
  #der;
  constructor(der) {
    this.#der = der;
    $prelude.crossesAs(this, this.#makeReal);
  }
  static {
    derOfKey = x => ($isObject(x) && #der in x ? x.#der : undefined);
  }
  #makeReal() {
    return originalKey({ key: this.#der, format: "der", type: "spki" });
  }
  get type() {
    return "public";
  }
  get asymmetricKeyType() {
    return $sys.publicKeyParts(this.#der)?.[0] ?? ofReal(this, "asymmetricKeyType");
  }
  get asymmetricKeyDetails() {
    const [type, modulusLength, , exponent, namedCurve] = $sys.publicKeyParts(this.#der) ?? [];
    if (type === "ed25519") return {};
    if (type === "rsa") return { modulusLength, publicExponent: BigInt(`0x${exponent.toString("hex")}`) };
    return type ? { namedCurve } : ofReal(this, "asymmetricKeyDetails");
  }
  export(options) {
    if (options?.format === "der" && options.type === "spki") return Buffer.from(this.#der);
    const [type, , a, b, , crv] = (options?.format === "jwk" && $sys.publicKeyParts(this.#der)) || [];
    if (type === "rsa") return { kty: "RSA", n: a.toString("base64url"), e: b.toString("base64url") };
    return CURVE_SIZES[crv]
      ? { kty: "EC", x: a.toString("base64url"), y: b.toString("base64url"), crv }
      : onReal(this, "export", options);
  }
}
Object.setPrototypeOf(PublicKeyObject.prototype, crypto.KeyObject.prototype);
Object.defineProperty(PublicKeyObject.prototype, Symbol.toStringTag, { value: "KeyObject", configurable: true });

function derOfJWK({ kty, n, e, x, y, crv, d }) {
  const texts = kty === "RSA" ? [n, e] : [x, y];
  if (d !== undefined || !texts.every(text => typeof text === "string" && /^[\w-]+$/.test(text))) return;
  const [a, b] = texts.map(text => Buffer.from(text, "base64url"));
  if (kty === "RSA") return $sys.publicKeyOfParts(a, b);
  if (kty === "EC" && typeof crv === "string" && a.length === CURVE_SIZES[crv] && b.length === a.length)
    return $sys.publicKeyOfParts(a, b, crv);
}
/** The DER of a private key, and that of its public key. False if it needs a passphrase, and undefined for any other option or type. */
function parseKey(given, isPrivate) {
  const isBytes = x => typeof x === "string" || ArrayBuffer.isView(x);
  if (!isBytes(given) && !($isObject(given) && Object.getPrototypeOf(given) === Object.prototype)) return;
  const { key, format = "pem", type, passphrase, ...others } = isBytes(given) ? { key: given } : given;
  const isUsual = format === "pem" ? type === undefined : format === "der" && type === (isPrivate ? "pkcs8" : "spki");
  if (!isUsual || !isBytes(key) || Object.keys(others).length) return;
  if (passphrase === undefined || (typeof passphrase === "string" && passphrase))
    return $sys.keyParse(typeof key === "string" ? key : ownBytes(key), format === "pem", isPrivate, passphrase);
}
$provide("node:crypto.createPublicKey", function createPublicKey(given) {
  const der =
    given?.format === "jwk"
      ? $isObject(given.key) && derOfJWK(given.key)
      : (require("./keys").partsOf(given) ?? parseKey(given, false))?.[1];
  return der ? new PublicKeyObject(der) : originalKey(given);
});

class X509Certificate {
  #der;
  #raw;
  #key;
  constructor(given) {
    const bytes = typeof given === "string" ? Buffer.from(given) : ArrayBuffer.isView(given) && ownBytes(given);
    this.#der = (bytes && $sys.certificateAsk(bytes, "raw")) || ownBytes(new Original(given).raw);
    $prelude.crossesAs(this, this.#makeReal);
  }
  #makeReal() {
    return new Original(this.#der);
  }
  static {
    const questions = { fingerprint: "sha1", fingerprint256: "sha256", fingerprint512: "sha512" };
    for (const name of [
      ..."subject issuer subjectAltName validFrom validTo serialNumber keyUsage ca".split(" "),
      ...Object.keys(questions),
    ])
      Object.defineProperty(this.prototype, name, {
        get() {
          return $sys.certificateAsk(this.#der, questions[name] ?? name);
        },
        configurable: true,
      });
  }
  get raw() {
    return (this.#raw ??= Buffer.from(this.#der));
  }
  get publicKey() {
    const der = !this.#key && $sys.certificateAsk(this.#der, "key");
    return (this.#key ??= der ? new PublicKeyObject(der) : ofReal(this, "publicKey"));
  }
  checkIssued(other) {
    if (!($isObject(other) && #der in other)) return onReal(this, "checkIssued", other);
    return $sys.certificateAsk(this.#der, "isIssuedBy", other.#der);
  }
  checkPrivateKey(key) {
    const parts = require("./keys").partsOf(key);
    return parts ? $sys.certificateAsk(this.#der, "hasPrivateKey", parts[0]) : onReal(this, "checkPrivateKey", key);
  }
  verify(key) {
    return derOfKey(key) ? $sys.certificateAsk(this.#der, "isSignedBy", derOfKey(key)) : onReal(this, "verify", key);
  }
  toString() {
    return $sys.certificateAsk(this.#der, "pem");
  }
  toJSON() {
    return this.toString();
  }
  toLegacyObject() {
    return require("./certificates").legacyObject(Buffer.from(this.#der));
  }
}
Object.setPrototypeOf(X509Certificate.prototype, Original.prototype);
$provide("node:crypto.X509Certificate", $standsFor(X509Certificate, "node:crypto.X509Certificate"));

module.exports = { PublicKeyObject, derOfKey, parseKey };
