// Private keys, signatures with their usual options, and scrypt. BoringSSL does the work. The engine gets any other option, and every failure.

const { ownBytes } = require("./contexts");
const { PublicKeyObject, derOfKey, parseKey } = require("./x509");

const crypto = require("node:crypto");
const original = name => $prelude.original(`node:crypto.${name}`);
const bytesOf = x => (typeof x === "string" ? Buffer.from(x) : ArrayBuffer.isView(x) ? ownBytes(x) : undefined);

let partsOf;
class PrivateKeyObject {
  /** As PKCS #8, and its public key. */
  #parts;
  constructor(parts) {
    this.#parts = parts;
    $prelude.crossesAs(this, this.#makeReal);
  }
  static {
    partsOf = x => ($isObject(x) && #parts in x ? x.#parts : undefined);
  }
  #makeReal() {
    return original("createPrivateKey")({ key: this.#parts[0], format: "der", type: "pkcs8" });
  }
  get type() {
    return "private";
  }
  get asymmetricKeyType() {
    return new PublicKeyObject(this.#parts[1]).asymmetricKeyType;
  }
  get asymmetricKeyDetails() {
    return new PublicKeyObject(this.#parts[1]).asymmetricKeyDetails;
  }
  export(options) {
    return $prelude.engine("get", this, "export").call(this, options);
  }
}
Object.setPrototypeOf(PrivateKeyObject.prototype, crypto.KeyObject.prototype);
Object.defineProperty(PrivateKeyObject.prototype, Symbol.toStringTag, { value: "KeyObject", configurable: true });
$provide("node:crypto.createPrivateKey", function createPrivateKey(given) {
  const parts = parseKey(given, true);
  if (parts === false)
    throw require("./interfaces").codedTypeError("ERR_MISSING_PASSPHRASE", "Passphrase required for encrypted key");
  return parts ? new PrivateKeyObject(parts) : original("createPrivateKey")(given);
});
$provide("node:crypto.generateKeyPairSync", function generateKeyPairSync(type, options) {
  const parts = type === "ed25519" && options === undefined && $sys.keyGenerate();
  if (!parts) return original("generateKeyPairSync")(type, options);
  return { publicKey: new PublicKeyObject(parts[1]), privateKey: new PrivateKeyObject(parts) };
});

/** Empty for none. */
const digestName = x =>
  x == null ? "" : typeof x === "string" ? /^(?:RSA-)?(sha(256|384|512))$/i.exec(x)?.[1].toLowerCase() : undefined;
/** The key, and whether a signature is to be two numbers of a fixed width. */
const withEncoding = given =>
  given?.dsaEncoding === "ieee-p1363" &&
  Object.getPrototypeOf(given) === Object.prototype &&
  Reflect.ownKeys(given).length === 2 &&
  (partsOf(given.key) || derOfKey(given.key))
    ? [given.key, true]
    : [given, false];
function signatureOf(algorithm, data, given) {
  const [key, isFixed] = withEncoding(given);
  const [name, bytes] = [digestName(algorithm), bytesOf(data)];
  const parts = name !== undefined && bytes && (partsOf(key) ?? parseKey(key, true));
  return parts && $sys.keySign(parts[0], name, bytes, isFixed);
}
$provide("node:crypto.sign", function sign(algorithm, data, key, callback) {
  return (
    (callback === undefined && signatureOf(algorithm, data, key)) || original("sign")(algorithm, data, key, callback)
  );
});
$provide("node:crypto.verify", function verify(algorithm, data, key, signature, callback) {
  const [name, bytes] = [digestName(algorithm), bytesOf(data)];
  const isUsual = name !== undefined && bytes && ArrayBuffer.isView(signature) && callback === undefined;
  const [plain, isFixed] = withEncoding(key);
  const der = isUsual && (derOfKey(plain) ?? parseKey(plain, false)?.[1]);
  return (
    (der && $sys.keyVerify(der, name, bytes, ownBytes(signature), isFixed)) ||
    original("verify")(algorithm, data, key, signature, callback)
  );
});
$provideLazily("node:crypto.createSign", () => {
  /** It keeps a short input until the end. */
  class Sign extends require("node:stream").Writable {
    #algorithm;
    #input = Buffer.alloc(0);
    #real;
    #isDone = false;
    constructor(algorithm) {
      super();
      this.#algorithm = algorithm;
    }
    get #inEngine() {
      return (this.#real ??= original("createSign")(this.#algorithm).update(this.#input));
    }
    #checkState() {
      if (this.#isDone) throw Object.assign(new Error("Not initialised"), { code: "ERR_CRYPTO_INVALID_STATE" });
    }
    _write(chunk, _, done) {
      (this.update(chunk), done());
    }
    update(data, encoding) {
      const bytes = (this.#checkState(), !this.#real && encoding === undefined && bytesOf(data));
      if (bytes && this.#input.length + bytes.length <= 65536) this.#input = Buffer.concat([this.#input, bytes]);
      else this.#inEngine.update(data, encoding);
      return this;
    }
    sign(key, encoding) {
      const isUsual = (this.#checkState(), !this.#real && [undefined, "hex", "base64", "base64url"].includes(encoding));
      const bytes = isUsual && signatureOf(this.#algorithm, this.#input, key);
      if (!bytes) return this.#inEngine.sign(key, encoding);
      return ((this.#isDone = true), encoding ? bytes.toString(encoding) : bytes);
    }
  }
  return function createSign(algorithm, options) {
    return digestName(algorithm) && options === undefined
      ? new Sign(algorithm)
      : original("createSign")(algorithm, options);
  };
});

function scryptArguments(password, salt, length, options = {}) {
  if (!$isObject(options) || Object.getPrototypeOf(options) !== Object.prototype) return;
  const { N = 16384, r = 8, p = 1, maxmem = 32 << 20, ...others } = $optionsIn(options);
  const [inputs, numbers] = [[password, salt].map(bytesOf), [length, N, r, p, maxmem]];
  if (
    Object.keys(others).length ||
    inputs.includes(undefined) ||
    !numbers.every(n => Number.isInteger(n) && n > 0 && n < 2 ** 29)
  )
    return;
  // Bun refuses bad parameters at once.
  if (N > 1 && !(N & (N - 1)) && r > 1 && 128 * r * (N + p + 2) <= maxmem)
    return [...inputs.map(x => Buffer.from(x)), ...numbers];
}
$provide("node:crypto.scryptSync", function scryptSync(...args) {
  const given = scryptArguments(...args);
  return (
    (given && $sys.keyScrypt(given[0], given[1], given[2], given[3], given[4], given[5], given[6])) ??
    original("scryptSync")(...args)
  );
});
$provide("node:crypto.scrypt", function scrypt(...args) {
  const callback = args.at(-1);
  const given = typeof callback === "function" && args.length <= 5 && scryptArguments(...args.slice(0, -1));
  if (!given) return original("scrypt")(...args);
  require("./loop").inThread(
    key => (key?.length ? callback(null, key) : original("scrypt")(...args)),
    $sys.keyScrypt,
    ...given,
  );
});

module.exports = { partsOf };
