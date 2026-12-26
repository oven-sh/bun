// X509Certificate, as in JSX509CertificatePrototype.cpp.
// Spelled: X509Certificate

const { DONE, nativeClass, viewOrText } = require("./cryptocommon");
const { tag, withOwnProperties } = require("./interfaces");
const { derOf, publicKeyOfDER, stateOf } = require("./keys");

const KEY = "node:crypto.X509Certificate";

let bytesIn;
const ask = (certificate, ...question) => $sys.certificateAsk(bytesIn(certificate), ...question);
function checkName(certificate, method, name, options) {
  if (typeof name !== "string" || !/^[ -~]+$/.test(name) || options !== undefined) return;
  const matched = ask(certificate, method, Buffer.from(name));
  return matched === false ? DONE : matched;
}

class X509Certificate {
  #der;
  #raw;
  #key;
  static {
    bytesIn = x => ($isObject(x) && #der in x ? x.#der : undefined);
  }
  constructor(given) {
    const bytes = viewOrText(given);
    this.#der = (bytes && $sys.certificateAsk(bytes, "raw")) || $typedArrayOf(new ($inEngine(KEY))(...arguments).raw);
    $prelude.crossesAs(this, this.#makeReal);
  }
  #makeReal() {
    return withOwnProperties(new ($inEngine(KEY))(this.#der), this);
  }
  get issuerCertificate() {
    return DONE;
  }
  get subjectAltName() {
    return ask(this, "subjectAltName") ?? DONE;
  }
  get ca() {
    return ask(this, "ca");
  }
  get raw() {
    return (this.#raw ??= Buffer.from(this.#der));
  }
  get publicKey() {
    const der = this.#key ? undefined : ask(this, "key");
    return (this.#key ??= der && publicKeyOfDER(der));
  }
  get validFromDate() {
    return new Date(ask(this, "validFromDate"));
  }
  get validToDate() {
    return new Date(ask(this, "validToDate"));
  }
  checkEmail(email, options) {
    return checkName(this, "checkEmail", email, options);
  }
  checkHost(name, options) {
    return checkName(this, "checkHost", name, options);
  }
  checkIP(address, options) {
    return checkName(this, "checkIP", address, options);
  }
  checkIssued(other) {
    return bytesIn(other) && ask(this, "isIssuedBy", bytesIn(other));
  }
  checkPrivateKey(key) {
    if (stateOf(key)?.type === "private") return ask(this, "hasPrivateKey", derOf(stateOf(key)));
  }
  verify(key) {
    if (stateOf(key)?.type === "public") return ask(this, "isSignedBy", derOf(stateOf(key)));
  }
  toString() {
    return ask(this, "pem");
  }
  toJSON() {
    return ask(this, "pem");
  }
  toLegacyObject() {
    return require("./certificates").legacyObject(Buffer.from(this.#der));
  }
}
const DIGESTS = { __proto__: null, fingerprint: "sha1", fingerprint256: "sha256", fingerprint512: "sha512" };
const FACTS =
  "infoAccess issuer keyUsage serialNumber signatureAlgorithm signatureAlgorithmOid subject validFrom validTo";
for (const name of [...Object.keys(DIGESTS), ...FACTS.split(" ")])
  Object.defineProperty(X509Certificate.prototype, name, {
    get() {
      return ask(this, DIGESTS[name] ?? name) || DONE;
    },
    configurable: true,
  });
nativeClass(X509Certificate, bytesIn, () => $inEngine(KEY).prototype, true);
tag(X509Certificate.prototype, "X509Certificate");
$provide("node:crypto.X509Certificate", $standsFor(X509Certificate, KEY));
