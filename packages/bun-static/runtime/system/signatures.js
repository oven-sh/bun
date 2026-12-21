// crypto.sign, crypto.verify, and the native halves of Sign and Verify.
// Spelled: ^(?=[^]*?crypto["'`])[^]*?([sS]ign|[vV]erify)\b

// prettier-ignore
const { DONE, MAX_INT32, checked, cryptoFunction, encoded, engineBinding, errorOf, fail, inBackground, inputOf, isBetween, isFailure, isOutputEncoding, isRecord, viewOrText } = require("./cryptocommon");
const { addTo, kindOf } = require("./digests");
const { tag } = require("./interfaces");
const { asymmetricKeyOf } = require("./keys");

/** The first arguments of both natives. */
function settingsOf(given, verifies) {
  if (!given || !(typeof given === "string" || ArrayBuffer.isView(given) || isRecord(given))) return;
  const { padding, saltLength } = given;
  const dsaEncoding = typeof given === "object" ? given.dsaEncoding : undefined;
  const isNumber = x => x === undefined || isBetween(x, -MAX_INT32, MAX_INT32);
  if (!isNumber(padding) || !isNumber(saltLength) || ![undefined, "der", "ieee-p1363"].includes(dsaEncoding)) return;
  const key = asymmetricKeyOf(given, verifies ? "public" : "private");
  return key && [verifies, key.bytes, padding ?? NaN, saltLength ?? NaN, dsaEncoding === "ieee-p1363"];
}

function atOnce(verifies, algorithm, givenData, key, signature, callback) {
  const data = inputOf(givenData);
  if (!data || data.byteLength > MAX_INT32 / 2 || (callback !== undefined && typeof callback !== "function")) return;
  if ((algorithm != null && kindOf(algorithm) === undefined) || key?.context !== undefined) return;
  const settings = settingsOf(key, verifies);
  if (!settings) return;
  if (!callback) return checked($sys.signatureOfData(...settings, algorithm, data, signature));
  const deliver = result => (isFailure(result) ? callback(errorOf(result)) : callback(null, result));
  inBackground(deliver, $sys.signatureOfData, ...settings, algorithm, data, signature);
  return DONE;
}
function sign(algorithm, data, key, callback) {
  return atOnce(false, algorithm, data, key, undefined, callback);
}
$provide("node:crypto.sign", cryptoFunction(sign));

function verify(algorithm, data, key, givenSignature, callback) {
  const signature = inputOf(givenSignature);
  return signature && atOnce(true, algorithm, data, key, signature, callback);
}
$provide("node:crypto.verify", cryptoFunction(verify, 4));

/** An unusual call moves its state to the engine for good. */
class Signature {
  #verifies;
  #kind;
  /** There is none after the end or the move. */
  #state;
  #real;
  constructor(verifies) {
    this.#verifies = verifies;
  }
  #inEngine() {
    this.#real ??= $prelude.engine("offered", $sys.signatureOffer(this.#verifies, this.#kind, this.#state));
    this.#state = undefined;
    return this.#real;
  }
  #finish(key, signature) {
    const settings = this.#state && settingsOf(key, this.#verifies);
    // A getter may have ended it.
    const result =
      settings &&
      this.#state &&
      $sys.signatureOfDigest(...$prelude.elementsOf(settings), this.#kind, this.#state, signature);
    if (typeof result === "string") fail(Error, "ERR_CRYPTO_OPERATION_FAILED", result);
    if (result !== undefined) this.#state = undefined;
    return result;
  }
  init(algorithm) {
    this.#kind = kindOf(algorithm);
    if (this.#kind !== undefined) this.#state = $sys.digestStart(this.#kind);
    else (this.#real = new (engineBinding()[this.#verifies ? "Verify" : "Sign"])()).init(algorithm);
  }
  update(wrapper, data, encoding) {
    if (this.#state && addTo(this.#state, this.#kind, data, encoding)) return wrapper;
    return this.#inEngine().update(wrapper, data, encoding);
  }
  sign(key, encoding) {
    const signature = isOutputEncoding(encoding) && this.#finish(key);
    return signature ? encoded(signature, encoding) : this.#inEngine().sign(key, encoding);
  }
  verify(key, given, encoding) {
    const signature = viewOrText(given, encoding);
    return (signature && this.#finish(key, signature)) ?? this.#inEngine().verify(key, given, encoding);
  }
}
class Sign extends Signature {
  constructor() {
    super(false);
  }
}
class Verify extends Signature {
  constructor() {
    super(true);
  }
}
tag(Sign.prototype, "Sign");
tag(Verify.prototype, "Verify");

module.exports = { Sign, Verify };
