// KeyObject, and the forms in which node:crypto takes and gives keys, as in KeyObject.cpp.
// Spelled: KeyObject|create(Secret|Public|Private)Key|generateKey

// prettier-ignore
const { DONE, checked, cryptoFunction, fail, inBackground, inputOf, isBetween, isRecord, keyInputOf, nativeClass, wipeIfDecoded } = require("./cryptocommon");
const { constructInEngine, tag, withOwnProperties } = require("./interfaces");

/** As in EVPKeyPointer. */
const FORMATS = ["der", "pem"];
const TYPES = ["pkcs1", "pkcs8", "spki", "sec1"];
const [DER, PEM] = FORMATS.keys();
const [PKCS1, PKCS8, SPKI, SEC1] = TYPES.keys();

const OURS = Symbol();

/** The "type" and the "bytes" of a key, which are sealed unless it is secret. An asymmetric one has a "family" too. */
let stateOf;
class KeyObject {
  #state;
  static {
    stateOf = x => ($isObject(x) && #state in x ? x.#state : undefined);
  }
  constructor(type, handle) {
    if (type !== OURS) return constructInEngine(KeyObject, new.target, [type, handle], "node:crypto.KeyObject");
    this.#state = handle;
    $prelude.crossesAs(this, makeReal);
  }
  static from(key) {
    const state = $optional("./subtle")?.contentsOf(key);
    const found = state && (state.type === "secret" ? state : parsed(state.bytes, state.type, DER, usualType(state)));
    if (found !== state) $sys.secretWipe(state.bytes);
    return found ? newKey(found) : $inEngine("node:crypto.KeyObject").from(key);
  }
  equals(other) {
    const [a, b] = [this.#state, stateOf(other)];
    if (!b) return;
    if (a.type !== b.type) return false;
    return a.type === "secret" ? !!$sys.secretsAreEqual(a.bytes, b.bytes) : $sys.keysAreEqual(a.bytes, b.bytes);
  }
  get type() {
    return this.#state.type;
  }
}
function makeReal() {
  const { type, bytes } = stateOf(this);
  const offer = type === "secret" ? $sys.secretOffer(bytes) : $sys.keyOffer(bytes, type === "private");
  return withOwnProperties($prelude.engine("offered", offer), this);
}
makeReal.brand = "KeyObject";

const usualType = ({ type }) => (type === "private" ? PKCS8 : SPKI);
/** As PKCS #8 or SPKI. */
const derOf = state => written(state, [DER, usualType(state)]);

function toCryptoKey(state, algorithm, isExtractable, usages) {
  const [format, bytes] =
    state.type === "secret" ? ["raw-secret", state.bytes] : [TYPES[usualType(state)], derOf(state)];
  try {
    return $optional("./subtle")?.cryptoKeyOf(format, bytes, algorithm, isExtractable, usages);
  } finally {
    if (state.type !== "secret") $sys.secretWipe(bytes);
  }
}

class SecretKeyObject extends KeyObject {
  constructor(handle, state = undefined) {
    if (handle === OURS) super(OURS, state);
    else super("secret", handle);
  }
  export(options) {
    if (options !== undefined && !isRecord(options)) return;
    const format = options?.format;
    if (format === "jwk") return { kty: "oct", k: stateOf(this).bytes.toString("base64url") };
    if (format === undefined || format === "buffer") return $prelude.copyOfKey(stateOf(this).bytes);
  }
  get symmetricKeySize() {
    return stateOf(this).bytes.length;
  }
  toCryptoKey(algorithm, isExtractable, usages) {
    return toCryptoKey(stateOf(this), algorithm, isExtractable, usages);
  }
}
class AsymmetricKeyObject extends KeyObject {
  get asymmetricKeyType() {
    return stateOf(this).family;
  }
  get asymmetricKeyDetails() {
    const { family, bytes } = stateOf(this);
    if (family === "ec") return { namedCurve: $sys.keyDetails(bytes)[0] };
    if (family !== "rsa") return {};
    const [modulusLength, exponent] = $sys.keyDetails(bytes);
    return { modulusLength, publicExponent: BigInt(`0x${exponent.toString("hex")}`) };
  }
}
delete AsymmetricKeyObject.prototype.constructor;
function halfOfPair(type) {
  const C = class KeyObject extends AsymmetricKeyObject {
    export(options) {
      const state = stateOf(this);
      const encoding = outputEncodingOf(options, type, state.family);
      return encoding && written(state, encoding);
    }
    toCryptoKey(algorithm, isExtractable, usages) {
      return toCryptoKey(stateOf(this), algorithm, isExtractable, usages);
    }
  };
  const sample = () => $leaveToEngine("node:crypto.generateKeyPairSync", "ed25519")[`${type}Key`];
  return nativeClass(C, x => stateOf(x)?.type === type, sample, false);
}
const sampleSecret = () => $leaveToEngine("node:crypto.createSecretKey", "");
const samplePublicKey = () => $leaveToEngine("node:crypto.generateKeyPairSync", "ed25519").publicKey;
function secretIn(x) {
  const state = stateOf(x);
  if (state?.type === "secret") return state.bytes;
}
$prelude.hooks.secretIn = secretIn;
nativeClass(AsymmetricKeyObject, x => stateOf(x)?.family, samplePublicKey, false);
nativeClass(KeyObject, stateOf, sampleSecret, false);
tag(KeyObject.prototype, "KeyObject");
$provide("node:crypto.KeyObject", $standsFor(KeyObject, "node:crypto.KeyObject"));

const CLASSES = {
  secret: nativeClass(SecretKeyObject, secretIn, sampleSecret, false),
  public: halfOfPair("public"),
  private: halfOfPair("private"),
};
$prelude.addUnexported("SecretKeyObject", CLASSES.secret.prototype);
$prelude.addUnexported("PublicKeyObject", CLASSES.public.prototype);
$prelude.addUnexported("PrivateKeyObject", CLASSES.private.prototype);
const newKey = state => state && new CLASSES[state.type](OURS, state);
const newSecret = bytes => newKey({ type: "secret", bytes, family: undefined });
/** Takes what "describe" returns in C++. */
const stateFrom = (described, type) => described && { type, bytes: described[0], family: described[1] };
/** As in Bun, it shares the private key, and only its type limits what may be done with it. */
const publicHalf = ({ bytes, family }) => ({ type: "public", bytes, family });

// JWKs

/** Those of a public key, and those that a private one has besides. */
const NUMBERS = {
  __proto__: null,
  RSA: [
    ["n", "e"],
    ["d", "p", "q", "dp", "dq", "qi"],
  ],
  EC: [["x", "y"], ["d"]],
  OKP: [["x"], ["d"]],
};
const CURVES = {
  EC: { __proto__: null, prime256v1: "P-256", secp384r1: "P-384", secp521r1: "P-521" },
  OKP: { __proto__: null, ed25519: "Ed25519", x25519: "X25519" },
};

function webKeyOf({ type, bytes, family }) {
  const texts = $sys.keyNumbers(bytes, type === "private").map(number => number.toString("base64url"));
  const kty = family === "rsa" ? "RSA" : family === "ec" ? "EC" : "OKP";
  const names = NUMBERS[kty].flat();
  const members = texts.map((text, n) => [names[n], text]);
  if (kty !== "RSA") {
    const curve = CURVES[kty][kty === "EC" ? $sys.keyDetails(bytes)[0] : family];
    if (!curve) return;
    members.splice(kty === "EC" ? 2 : 0, 0, ["crv", curve]);
  }
  return Object.fromEntries([["kty", kty], ...members]);
}

function fromWebKey(key, type) {
  const kty = isRecord(key) && key.kty;
  if (typeof kty !== "string" || !NUMBERS[kty]) return;
  const curve = kty === "RSA" ? undefined : key.crv;
  if (kty === "RSA" ? key.oth !== undefined : !Object.values(CURVES[kty]).includes(curve)) return;
  const names = type === "private" || key.d !== undefined ? NUMBERS[kty].flat() : NUMBERS[kty][0];
  const texts = names.map(name => key[name]);
  if (!texts.every(text => typeof text === "string")) return;
  const numbers = texts.map(text => $prelude.decodeKey(text, "base64"));
  const made = $sys.keyOfNumbers(type === "private", kty, curve, ...numbers);
  for (const number of numbers) $sys.secretWipe(number);
  if (made === false) fail(TypeError, "ERR_CRYPTO_INVALID_JWK", `Invalid JWK ${kty} key`);
  return stateFrom(made, type);
}

// Reading a key

function parsed(bytes, type, format, structure, passphrase) {
  const made = checked($sys.keyParse(bytes, type === "private", format, structure, !!passphrase, passphrase));
  if (made === false) fail(TypeError, "ERR_MISSING_PASSPHRASE", "Passphrase required for encrypted key");
  return stateFrom(made, type);
}

/** The state of a "public" or "private" key in any of its forms, or undefined. A private KeyObject may stand for a public one. */
function asymmetricKeyOf(given, type) {
  const fitting = state => (state.type === type || state.type === "private" ? state : undefined);
  if (stateOf(given)) return fitting(stateOf(given));
  const text = inputOf(given);
  try {
    if (text) return parsed(text, type, PEM, PKCS1);
  } finally {
    wipeIfDecoded(text, given);
  }
  if (ArrayBuffer.isView(given) || !isRecord(given)) return;
  if (require("node:util/types").isKeyObject(given) || require("node:util/types").isCryptoKey(given)) return;

  const { key, encoding, format: formatName = "pem" } = given;
  if (stateOf(key)) return fitting(stateOf(key));
  if (formatName === "jwk") return fromWebKey(key, type);
  const [bytes, format] = [keyInputOf(key, encoding), FORMATS.indexOf(formatName)];
  if (!bytes || format < 0) return;
  const { type: structureName = format === PEM ? "pkcs8" : undefined, passphrase: secret } = given;
  const [structure, passphrase] = [TYPES.indexOf(structureName), keyInputOf(secret, encoding)];
  try {
    if (structure < 0 || (structure === SPKI && type === "private") || (secret !== undefined && !passphrase)) return;
    return parsed(bytes, type, format, structure, passphrase);
  } finally {
    wipeIfDecoded(bytes, key);
    wipeIfDecoded(passphrase, secret);
  }
}
const keyObjectIn = given => stateOf(given) ?? ($isObject(given) ? stateOf(given.key) : undefined);

function createSecretKey(key, encoding) {
  const bytes = keyInputOf(key, encoding);
  return bytes && newSecret(typeof key === "string" ? bytes : $prelude.copyOfKey(bytes));
}
$provide("node:crypto.createSecretKey", cryptoFunction(createSecretKey));

function createPublicKey(given) {
  const state = keyObjectIn(given)?.type === "public" ? undefined : asymmetricKeyOf(given, "public");
  return newKey(state?.type === "private" ? publicHalf(state) : state);
}
$provide("node:crypto.createPublicKey", cryptoFunction(createPublicKey));

function createPrivateKey(given) {
  if (!keyObjectIn(given)) return newKey(asymmetricKeyOf(given, "private"));
}
$provide("node:crypto.createPrivateKey", cryptoFunction(createPrivateKey));

// Writing a key

const JWK = [];
/** JWK, or the format, the type, the passphrase and the cipher. Undefined if they do not fit the key. */
function outputEncodingOf(options, type, family) {
  if (!$isObject(options)) return;
  const { format: formatName, type: structureName } = options;
  const { cipher, passphrase: secret, encoding } = type === "private" ? options : { __proto__: null };
  const isPlain = cipher == null && secret === undefined;
  if (formatName === "jwk") return isPlain && structureName === undefined ? JWK : undefined;

  const [format, structure] = [FORMATS.indexOf(formatName), TYPES.indexOf(structureName)];
  const fits =
    structure === usualType({ type }) ||
    (structure === PKCS1 && family === "rsa") ||
    (structure === SEC1 && family === "ec" && type === "private");
  if (format < 0 || !fits) return;
  if (isPlain) return [format, structure];
  const passphrase = keyInputOf(secret, encoding);
  if (passphrase && typeof cipher === "string" && $sys.cipherFacts(cipher) && (format === PEM || structure === PKCS8))
    return [format, structure, typeof secret === "string" ? passphrase : $prelude.copyOfKey(passphrase), cipher];
}
function written(state, encoding) {
  if (encoding === JWK) return webKeyOf(state);
  const [format, structure, passphrase, cipher] = encoding;
  const isPrivate = state.type === "private";
  const result = $sys.keyWrite(state.bytes, isPrivate, format, structure, !!passphrase, passphrase, cipher);
  $sys.secretWipe(passphrase);
  const bytes = checked(result);
  return format === PEM ? bytes.toString() : bytes;
}

// Generating keys

function generateKeySync(type, options) {
  const length = isRecord(options) && options.length;
  if (type === "aes" ? [128, 192, 256].includes(length) : type === "hmac" && isBetween(length, 8, 2 ** 20))
    return newSecret($sys.randomBytes(length >> 3));
}
$provide("node:crypto.generateKeySync", cryptoFunction(generateKeySync));

function generateKey(type, options, callback) {
  const key = typeof callback === "function" && generateKeySync(type, options);
  if (!key) return;
  $prelude.soon($unlessDisposed(() => callback(null, key)));
  return DONE;
}
$provide("node:crypto.generateKey", cryptoFunction(generateKey));

/** The arguments of "keyGenerate". */
function recipeOf(family, options) {
  if (family === "ed25519" || family === "x25519") return [family];
  if (family === "ec") {
    const { namedCurve, paramEncoding } = options;
    const isUsual = typeof namedCurve === "string" && (paramEncoding ?? "named") === "named";
    if (isUsual && $sys.curveExists(namedCurve)) return [family, namedCurve];
  } else if (family === "rsa") {
    const [bits, exponent] = [options.modulusLength, options.publicExponent ?? 0x10001];
    if (isBetween(bits, 0, 2 ** 16) && isBetween(exponent, 3, 2 ** 32 - 1) && exponent % 2)
      return [family, bits, exponent];
  }
}
/** The recipe, and a function that turns its result into the public and the private key. */
function planPair(family, options = { __proto__: null }) {
  if (!isRecord(options)) return;
  const AS_OBJECT = [];
  const encodings = ["public", "private"].map(type => {
    const given = options[`${type}KeyEncoding`];
    return given == null ? AS_OBJECT : outputEncodingOf(given, type, family);
  });
  const recipe = !encodings.includes(undefined) && recipeOf(family, options);
  const present = (state, encoding) =>
    encoding === AS_OBJECT ? newKey(state) : (written(state, encoding) ?? newKey(state).export({ format: "jwk" }));
  function finish(made) {
    const state = stateFrom(checked(made), "private");
    return [present(publicHalf(state), encodings[0]), present(state, encodings[1])];
  }
  if (recipe) return { recipe, finish };
}

function generateKeyPairSync(family, options) {
  const plan = planPair(family, options);
  if (!plan) return;
  const [publicKey, privateKey] = plan.finish($sys.keyGenerate(...plan.recipe));
  return { publicKey, privateKey };
}
$provide("node:crypto.generateKeyPairSync", cryptoFunction(generateKeyPairSync));

function generateKeyPair(family, options, callback) {
  if (typeof options === "function") [options, callback] = [undefined, options];
  const plan = typeof callback === "function" && planPair(family, options);
  if (!plan) return;
  function deliver(made) {
    let pair;
    try {
      pair = plan.finish(made);
    } catch (error) {
      return callback(error);
    }
    callback(null, ...pair);
  }
  inBackground(deliver, $sys.keyGenerate, ...plan.recipe);
  return DONE;
}
$provideLazily("node:crypto.generateKeyPair", () => {
  const f = cryptoFunction(generateKeyPair);
  require("internal/promisify").defineCustomPromisifyArgs(f, ["publicKey", "privateKey"]);
  return f;
});

const publicKeyOfDER = der => newKey(stateFrom(checked($sys.keyParse(der, false, DER, SPKI)), "public"));

module.exports = { asymmetricKeyOf, derOf, publicKeyOfDER, secretIn, stateOf };
