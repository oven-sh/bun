// ECDH and crypto.diffieHellman.
// Spelled: ECDH\b|\bdiffieHellman\b

// prettier-ignore
const { DONE, cryptoFunction, encoded, fail, inBackground, isOutputEncoding, isRecord, keyInputOf, nativeClass, viewOrText, wipeIfDecoded } = require("./cryptocommon");
const { constructInEngine, tag, withOwnProperties } = require("./interfaces");
const { stateOf } = require("./keys");

function diffieHellman(options, callback) {
  if (!isRecord(options) || (callback !== undefined && typeof callback !== "function")) return;
  const [own, other] = [stateOf(options.privateKey), stateOf(options.publicKey)];
  if (own?.type !== "private" || own.family !== other?.family || !["ec", "x25519"].includes(own.family)) return;
  const checked = secret => secret ?? fail(Error, "ERR_CRYPTO_OPERATION_FAILED", "diffieHellman operation failed");
  if (!callback) return checked($sys.keysAgree(own.bytes, other.bytes));
  function deliver(secret) {
    try {
      checked(secret);
    } catch (error) {
      return callback(error);
    }
    callback(null, secret);
  }
  inBackground(deliver, $sys.keysAgree, own.bytes, other.bytes);
  return DONE;
}
$provide("node:crypto.diffieHellman", cryptoFunction(diffieHellman));

const KEY = "node:crypto.ECDH";
const CURVES = $data.curveNames.split(" ");
/** As a point_conversion_form_t. */
const formOf = format => (!format || format === "uncompressed" ? 4 : format === "compressed" ? 2 : undefined);

function encodedSecret(bytes, encoding) {
  const result = encoded(bytes, encoding);
  if (result !== bytes) $sys.secretWipe(bytes);
  return result;
}

let isOurs;
class Exchange {
  #curve;
  /** It is sealed. */
  #key;
  #real;
  static {
    isOurs = x => $isObject(x) && #curve in x && !x.#real;
  }
  constructor(curve) {
    this.#curve = curve;
    $prelude.crossesAs(this, this.#makeReal);
  }
  #makeReal() {
    const real = $leaveToEngine(KEY, this.#curve);
    const number = this.#key && $sys.ecdhNumber(this.#key);
    if (number) (real.setPrivateKey(number), $sys.secretWipe(number));
    return (this.#real = withOwnProperties(real, this));
  }
  #point(encoding, format) {
    if (this.#key && formOf(format) && isOutputEncoding(encoding))
      return encoded($sys.ecdhPoint(this.#key, formOf(format)), encoding);
  }
  getPublicKey(encoding, format) {
    return this.#point(encoding, format);
  }
  getPrivateKey(encoding) {
    if (this.#key && isOutputEncoding(encoding)) return encodedSecret($sys.ecdhNumber(this.#key), encoding);
  }
  /** It is deprecated. */
  setPublicKey(key, encoding) {}
  setPrivateKey(key, encoding) {
    const bytes = typeof key === "string" ? keyInputOf(key, encoding) : viewOrText(key);
    const made = bytes && $sys.ecdhKeyOf(this.#curve, bytes);
    wipeIfDecoded(bytes, key);
    if (!made) return;
    [this.#key] = made;
    return this;
  }
  generateKeys(encoding = undefined, format) {
    if (!formOf(format) || !isOutputEncoding(encoding)) return;
    [this.#key] = $sys.keyGenerate("ec", this.#curve);
    return this.#point(encoding, format);
  }
  computeSecret(key, inputEncoding, encoding) {
    const point = this.#key && isOutputEncoding(encoding) && viewOrText(key, inputEncoding);
    if (!point) return;
    const secret = $sys.ecdhSecret(this.#key, point);
    if (secret === false)
      fail(Error, "ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY", "Public key is not valid for specified curve");
    return secret && encodedSecret(secret, encoding);
  }
}
nativeClass(Exchange, isOurs, () => $inEngine(KEY).prototype, true);
Object.defineProperty(Exchange.prototype.setPublicKey, "name", { value: "deprecated" });
tag(Exchange.prototype, "ECDH");

/** It needs no "new". */
function ECDH(curve) {
  const target = new.target ?? ECDH;
  if (!CURVES.includes(curve)) return constructInEngine(ECDH, target, [curve], KEY);
  return Reflect.construct(Exchange, [curve], target);
}
Object.defineProperties(ECDH, { length: { value: 2 }, prototype: { value: Exchange.prototype, writable: false } });
ECDH.prototype.constructor = ECDH;
ECDH.convertKey = function convertKey(key, curve, inputEncoding, encoding = undefined, format) {
  const isUsual = CURVES.includes(curve) && formOf(format) && isOutputEncoding(encoding);
  const point = isUsual && viewOrText(key, inputEncoding);
  const converted = point && $sys.ecdhConvertPoint(curve, point, formOf(format));
  return converted
    ? encoded(converted, encoding)
    : $inEngine(KEY).convertKey(key, curve, inputEncoding, encoding, format);
};
$provide("node:crypto.ECDH", $standsFor(ECDH, KEY));
$provide("node:crypto.createECDH", function createECDH(curve) {
  return new ECDH(curve);
});
