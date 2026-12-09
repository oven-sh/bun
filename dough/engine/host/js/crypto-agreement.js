"use strict";
// Diffie and Hellman's agreement, and primes.
const errors = require("internal/errors");
const { elements, inside } = require("internal/certificates");
const { fail, reported, limited, withLength, bytesOf, viewOf, isBytes, strictlyEncoded: encoded, after, later, both, natives: basics } = require("internal/crypto-basics");
const K = require("internal/crypto-keys");
const { toBig, fromBig, stripped } = K;
const { maker, expectInteger, expectObject, expectString, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } = errors;

const missing = maker("ERR_CRYPTO_INVALID_STATE", Error, text => text);
const invalid = maker("ERR_INVALID_ARG_VALUE", TypeError, text => text);
const isTooLong = bytes => bytes.byteLength > 8 * (2 ** 23 - 1);

// -- primes --

function isSmallPrime(n) {
  if (n < 2n || n % 2n === 0n) return n === 2n;
  let [odd, twos] = [n - 1n, 0];
  for (; odd % 2n === 0n; twos++) odd /= 2n;
  return [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n].every(base => {
    let x = 1n;
    for (const bit of odd.toString(2)) x = (x * x * (bit === "1" ? base : 1n)) % n;
    let passes = base % n === 0n || x === 1n;
    for (let i = 0; i < twos && !passes; i++, x = (x * x) % n) passes = x === n - 1n;
    return passes;
  });
}

const isPrime = (n, checks, mayWait) => (n < 2n ** 64n || n % 2n === 0n ? isSmallPrime(n) : binding.isPrime(fromBig(n), checks || 64, mayWait));
const lacksSmallFactors = n => n < 2n ** 64n || (n % 2n === 1n && binding.isPrime(fromBig(n), 0));

function numberIn(v, name) {
  if (typeof v !== "bigint" && !isBytes(v)) throw ERR_INVALID_ARG_TYPE(name, "of type bigint or an instance of ArrayBuffer, TypedArray, Buffer, or DataView", v);
  if (v < 0n && typeof v === "bigint") throw errors.ERR_OUT_OF_RANGE(name, ">= 0", v);
  return typeof v === "bigint" ? v : toBig(v);
}

function checkWith(candidate, options = { __proto__: null }) {
  const n = numberIn(isBytes(candidate) ? stripped(viewOf(candidate)).subarray(0, 4097) : candidate, "candidate");
  if (n >= 2n ** 32768n) throw reported(3, 102, "BIGNUM_TOO_LONG");
  expectObject(options, "options");
  const { checks } = options;
  if (checks !== undefined) expectInteger(checks, "options.checks", 0, 2147483647);
  return mayWait => isPrime(n, checks, mayWait);
}

/** It asks whether a number is prime. */
function* search(size, isSafe, step, rest, top) {
  for (;;) {
    let n = BigInt.asUintN(size, toBig(basics.randomBytes((size + 7) >> 3))) | top << BigInt(size - 2);
    n += rest - (n % step);
    if (n >> BigInt(size - 1) !== 1n || !lacksSmallFactors(n) || (isSafe && !(lacksSmallFactors(n >> 1n) && (yield [n >> 1n, 1])))) continue;
    if ((yield [n, 27]) && (!isSafe || (yield [n >> 1n, 27]))) return n;
  }
}

function found(asking, mayWait, answer) {
  for (;;) {
    const { done, value } = asking.next(answer);
    if (done) return value;
    answer = isPrime(...value, mayWait);
    if (typeof answer !== "boolean") return after(answer, it => found(asking, true, it));
  }
}

function newPrime(size, isSafe, add, rem, mayWait) {
  if (size > 64 && !isSafe && !add) return after(binding.newPrime(size, mayWait), toBig);
  if (size < 2 || (isSafe && size < 6 && size !== 3)) throw reported(3, 103, "BITS_TOO_SMALL");
  const [step, rest] = add ? [add, rem ?? (isSafe ? 3n : 1n)] : size < 8 ? [1n, 0n] : isSafe ? [12n, 11n] : [2n, 1n];
  return found(search(size, isSafe, step, rest, add ? 2n : 3n), mayWait);
}

function primeWith(size, options = { __proto__: null }) {
  expectInteger(size, "size", 1, 2147483647);
  expectObject(options, "options");
  for (const name of ["safe", "bigint"]) if (options[name] !== undefined) errors.expectBoolean(options[name], "options." + name);
  const [add, rem] = ["add", "rem"].map(name => (options[name] === undefined ? undefined : numberIn(options[name], "options." + name)));
  if (add !== undefined && add >> BigInt(size) > 0n) throw fail.range("invalid options.add");
  if (add !== undefined && rem >= add) throw fail.range("invalid options.rem");
  return mayWait => after(newPrime(size, options.safe, add, rem, mayWait), n => (options.bigint ? n : new Uint8Array(fromBig(n)).buffer));
}

// -- modulo a prime --

/** 2^8062 pi */
const PI =
  "c90fdaa22168c234c4c6628b80dc1cd129024e088a67cc74020bbea63b139b22514a08798e3404ddef9519b3cd3a431b302b0a6df25f14374fe1356d6d51c245" +
  "e485b576625e7ec6f44c42e9a637ed6b0bff5cb6f406b7edee386bfb5a899fa5ae9f24117c4b1fe649286651ece45b3dc2007cb8a163bf0598da48361c55d39a" +
  "69163fa8fd24cf5f83655d23dca3ad961c62f356208552bb9ed529077096966d670c354e4abc9804f1746c08ca18217c32905e462e36ce3be39e772c180e8603" +
  "9b2783a2ec07a28fb5c55df06f4c52c9de2bcbf6955817183995497cea956ae515d2261898fa051015728e5a8aaac42dad33170d04507a33a85521abdf1cba64" +
  "ecfb850458dbef0a8aea71575d060c7db3970f85a6e1e4c7abf5ae8cdb0933d71e8c94e04a25619dcee3d2261ad2ee6bf12ffa06d98a0864d87602733ec86a64" +
  "521f2b18177b200cbbe117577a615d6c770988c0bad946e208e24fa074e5ab3143db5bfce0fd108e4b82d120a92108011a723c12a787e6d788719a10bdba5b26" +
  "99c327186af4e23c1a946834b6150bda2583e9ca2ad44ce8dbbbc2db04de8ef92e8efc141fbecaa6287c59474e6bc05d99b2964fa090c3a2233ba186515be7ed" +
  "1f612970cee2d7afb81bdd762170481cd0069127d5b05aa993b4ea988d8fddc186ffb7dc90a6c08f4df435c93402849236c3fab4d27c7026c1d4dcb2602646de" +
  "c9751e763dba37bdf8ff9406ad9e530ee5db382f413001aeb06a53ed9027d831179727b0865a8918da3edbebcf9b14ed44ce6cbaced4bb1bdb7f1447e6cc254b" +
  "332051512bd7af426fb8f401378cd2bf5983ca01c64b92ecf032ea15d1721d03f482d7ce6e74fef6d55e702f46980c82b5a84031900b1c9e59e7c97fbec7e8f3" +
  "23a97a7e36cc88be0f1d45b7ff585ac54bd407b22b4154aacc8f6d7ebf48e1d814cc5ed20f8037e0a79715eef29be32806a1d58bb7c5da76f550aa3d8a1fbff0" +
  "eb19ccb1a313d55cda56c9ec2ef29632387fe8d76e3c0468043e8f663f4860ee12bf2d5b0b7474d6e694f91e6dbe115974a3926f12fee5e438777cb6a932df8c" +
  "d8bec4d073b931ba3bc832b68d9dd300741fa7bf8afc47ed2576f6936ba424663aab639c5ae4f5683423b4742bf1c978238f16cbe39d652de3fdb8befc848ad9" +
  "22222e04a4037c0713eb57a81a23f0c73473fc646cea306b4bcbc8862f8385ddfa9d4b7fa2c087e879683303ed5bdd3a062b3cf5b3a278a66d2a13f83f44f82d" +
  "df310ee074ab6a364597e899a0255dc164f31cc50846851df9ab48195ded7ea1b1d510bd7ee74d73faf36bc31ecfa268359046f4eb879f924009438b481c6cd7" +
  "889a002ed5ee382bc9190da6fc026e479558e4475677e9aa9e3050e2765694dfc81f56e880b96e7160c980dd98a573ea";

/** RFC 3526 */
const GROUPS = { __proto__: null, modp5: [1536, 741804n], modp14: [2048, 124476n], modp15: [3072, 1690314n], modp16: [4096, 240904n], modp17: [6144, 929484n], modp18: [8192, 4743158n] };

const primes = { __proto__: null };

function primeOf(group) {
  const known = GROUPS[group] ?? GROUPS[group.toLowerCase()];
  if (!known) throw maker("ERR_CRYPTO_UNKNOWN_DH_GROUP", Error, "Unknown DH group")();
  const size = BigInt(known[0]);
  return (primes[size] ??= fromBig(2n ** size - 2n ** (size - 64n) - 1n + (((BigInt("0x" + PI) >> (8192n - size)) + known[1]) << 64n)));
}

function newExponent(prime) {
  return fromBig((toBig(basics.randomBytes(prime.length + 8)) % (toBig(prime) - 3n)) + 2n);
}

function expectPeer(prime, theirs) {
  const n = toBig(stripped(theirs).length > prime.length ? prime : theirs);
  if (n < 2n || n > toBig(prime) - 2n) throw maker("ERR_CRYPTO_INVALID_KEYLEN", RangeError, `Supplied key is too ${n < 2n ? "small" : "large"}`)();
  return fromBig(n);
}

const states = errors.hiddenField();

function stateOf(self, name, method) {
  const state = states.get(self);
  if (state?.name !== name) throw errors.withCode("ERR_INVALID_THIS", `Can only call ${name}.${method} on instances of ${name}`);
  return state;
}

function flawsIn({ prime, generator }) {
  const p = toBig(prime), g = toBig(generator);
  const ofGenerator = g === 2n ? (p % 24n === 11n ? 0 : 8) : g === 5n ? (p % 10n === 3n || p % 10n === 7n ? 0 : 8) : 4;
  return ofGenerator | (!isPrime(p) ? 1 : !isPrime(p >> 1n) ? 2 : 0);
}

/** SP 800-56A, 5.7.1.1 */
function isGuessed(shared, prime) {
  const [none, one, last] = [0n, 1n, toBig(prime) - 1n].map(n => binding.isSame(shared, fromBig(n, shared.length)));
  return none || one || last;
}

const FIXED = { __proto__: null, writable: false, configurable: false };

function agreement(name, length, start) {
  const c = function Agreement(...args) {
    if (!new.target) return new c(...args);
    states.set(this, { __proto__: null, name, ...start(...args) });
    Object.defineProperty(this, "verifyError", { __proto__: null, get: verifyError, enumerable: true, configurable: true });
  };
  Object.defineProperties(c, { name: { __proto__: null, value: name }, prototype: FIXED });
  function verifyError() {
    const state = states.get(this);
    if (state?.name !== name) throw name === "DiffieHellman" ? new TypeError("Type error") : fail.self(name);
    return (state.flaws ??= flawsIn(state));
  }
  const shown = (self, method, field, encoding) => {
    const value = stateOf(self, name, method)[field];
    if (!value) throw missing(`No ${field === "known" ? "public" : "private"} key - did you forget to generate one?`);
    return encoded(Buffer.from(value), encoding);
  };
  Object.defineProperty(c.prototype, Symbol.toStringTag, { __proto__: null, value: name, configurable: true });
  Object.assign(c.prototype, {
    generateKeys() {
      const s = stateOf(this, name, "generateKeys");
      if (s.prime.length === 0 || !(s.prime.at(-1) & 1) || toBig(s.prime) < 5n) throw fail.operation("Key generation failed");
      s.known = stripped(binding.power(fromBig(toBig(s.generator) % toBig(s.prime)), (s.secret ??= newExponent(s.prime)), s.prime));
      return encoded(Buffer.from(s.known), arguments[0]);
    },
    computeSecret(key) {
      const s = stateOf(this, name, "computeSecret");
      key = limited(bytesOf(key, "key", arguments[1]), "Public key");
      if (isTooLong(key)) throw invalid("Invalid public key");
      const n = expectPeer(s.prime, key);
      if (!s.secret || !(s.prime.at(-1) & 1)) throw fail.operation("Failed to compute shared secret");
      const shared = binding.power(n, s.secret, s.prime);
      if (isGuessed(shared, s.prime)) throw fail.operation("Failed to compute shared secret");
      return encoded(shared, arguments[2]);
    },
    getPrime() {
      return shown(this, "getPrime", "prime", arguments[0]);
    },
    getGenerator() {
      return shown(this, "getGenerator", "generator", arguments[0]);
    },
    getPublicKey() {
      return shown(this, "getPublicKey", "known", arguments[0]);
    },
    getPrivateKey() {
      return shown(this, "getPrivateKey", "secret", arguments[0]);
    },
  });
  return withLength(c, length);
}

const DiffieHellmanGroup = agreement("DiffieHellmanGroup", 1, name => (expectString(name, "group name"), { prime: primeOf(name), generator: Buffer.of(2), flaws: 0 }));
const DiffieHellman = agreement("DiffieHellman", 2, (sizeOrKey, encoding, generator, generatorEncoding) => {
  const kinds = "one of type number or string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView";
  const isSize = typeof sizeOrKey === "number";
  if (!isSize && typeof sizeOrKey !== "string" && !isBytes(sizeOrKey)) throw ERR_INVALID_ARG_TYPE("sizeOrKey", kinds, sizeOrKey);
  if (isSize) expectInteger(sizeOrKey, "sizeOrKey", -2147483648, 2147483647);
  if (encoding && !Buffer.isEncoding(encoding) && encoding !== "buffer") [encoding, generator, generatorEncoding] = [undefined, encoding, generator];
  generator ||= 2;
  if (typeof generator === "number") expectInteger(generator, "generator", -2147483648, 2147483647);
  else if (typeof generator !== "string" && !isBytes(generator)) throw ERR_INVALID_ARG_TYPE("generator", kinds, generator);
  if (isSize && sizeOrKey < 2) throw reported(3, 103, "BITS_TOO_SMALL");
  if (isSize && typeof generator !== "number") throw maker("ERR_INVALID_ARG_TYPE", TypeError, "Second argument must be an int32")();
  const number = (v, name, how) => {
    const bytes = limited(bytesOf(v, name === "prime" ? "sizeOrKey" : name, how), name);
    if (isTooLong(bytes)) throw invalid("Invalid " + name);
    return bytes;
  };
  const given = isSize ? undefined : Buffer.from(stripped(number(sizeOrKey, "prime", encoding)));
  const g = typeof generator === "number" ? BigInt(generator) : toBig(number(generator, "generator", generatorEncoding));
  if (g < 2n) throw reported(5, 100, "BAD_GENERATOR");
  if (sizeOrKey === 2) throw invalid("Invalid DH parameters");
  const prime = given ?? safePrime(sizeOrKey, g);
  if (!(prime.at(-1) & 1) || (!isSize && g >= toBig(prime))) throw fail.operation("Checking DH parameters failed");
  return { prime, generator: fromBig(g) };
});

function setKey(self, method, field, key, encoding) {
  const s = stateOf(self, "DiffieHellman", method);
  if (!Buffer.isBuffer(key)) key = bytesOf(key, "key", encoding);
  if (isTooLong(key)) throw invalid(`Invalid ${field === "known" ? "public" : "private"} key`);
  if (key[0] === 0) key = stripped(key);
  if (s[field]?.length === key.length) s[field].set(key);
  else s[field] = Buffer.from(key);
  return self;
}
Object.assign(DiffieHellman.prototype, {
  setPublicKey(key) {
    return setKey(this, "setPublicKey", "known", key, arguments[1]);
  },
  setPrivateKey(key) {
    return setKey(this, "setPrivateKey", "secret", key, arguments[1]);
  },
});

function safePrime(size, g, mayWait) {
  const [add, rem] = size <= 8 ? [] : g === 2n ? [24n, 11n] : g === 5n ? [10n, 3n] : [];
  return after(newPrime(Math.max(size, 6), true, add, rem, mayWait), fromBig);
}

exports.makerFor = ({ group, prime, primeLength, generator }) => {
  const alone = (a, others) => {
    for (const [b, v] of Object.entries(others)) if (v != null) throw maker("ERR_INCOMPATIBLE_OPTION_PAIR", TypeError, `Option "${a}" cannot be used in combination with option "${b}"`)();
  };
  if (group != null) alone("group", { prime, primeLength, generator }), expectString(group, "options.group"), (prime = primeOf(group));
  else if (prime != null) alone("prime", { primeLength });
  else if (primeLength != null) expectInteger(primeLength, "options.primeLength", 0, 2147483647);
  else throw maker("ERR_MISSING_OPTION", TypeError, "At least one of the group, prime, or primeLength options is required")();
  if (prime != null && !isBytes(prime)) throw ERR_INVALID_ARG_TYPE("options.prime", "an instance of Buffer, TypedArray, or DataView", prime);
  if (prime != null && isTooLong(prime)) throw fail.range("prime is too big");
  if (generator != null) expectInteger(generator, "options.generator", 0, 2147483647);
  const g = BigInt(generator ?? 2);
  const keyFor = p => ({ __proto__: null, type: "private", kind: "dh", parameters: elements(K.der(48, K.integer(p), K.integer(fromBig(g))))[0], value: newExponent(p) });
  return mayWait => after(prime ? stripped(viewOf(prime)) : safePrime(primeLength, g, mayWait), keyFor);
};

function agreed(mine, theirs, mayWait) {
  const failure = () => fail.operation("diffieHellman operation failed");
  if (mine.kind !== theirs.kind || mine.curve !== theirs.curve || !["dh", "ec", "x25519"].includes(mine.kind)) throw failure();
  if (mine.kind !== "dh") return after(binding.agree(mine.native, theirs.point, mayWait), shared => shared ?? (() => { throw failure(); })());
  const prime = stripped(inside(mine.parameters)[0].body), n = toBig(K.publicHalf(theirs).value);
  if (!mine.parameters.whole.equals(theirs.parameters.whole) || n < 2n || n > toBig(prime) - 2n) throw failure();
  return after(binding.power(fromBig(n), mine.value, prime, mayWait), shared => {
    if (isGuessed(shared, prime)) throw failure();
    return shared;
  });
}

function diffieHellman(options, done) {
  expectObject(options, "options");
  if (done !== undefined) errors.expectFunction(done, "callback");
  const { privateKey, publicKey } = options;
  if (privateKey == null) throw ERR_INVALID_ARG_VALUE("options.privateKey", privateKey);
  if (publicKey == null) throw ERR_INVALID_ARG_VALUE("options.publicKey", publicKey);
  const [a, b] = [K.keys.get(privateKey), K.keys.get(publicKey)];
  if (a && a.type !== "private") throw K.wrongType(a.type, "private");
  if (b?.type === "secret") throw K.wrongType(b.type, "private or public");
  if (a && b && (a.kind !== b.kind || !["dh", "ec", "x25519"].includes(a.kind))) {
    throw maker("ERR_CRYPTO_INCOMPATIBLE_KEY", Error, `Incompatible key types for Diffie-Hellman: ${a.kind} and ${b.kind}`)();
  }
  const [theirs, mine] = [K.asymmetric(publicKey, false, false, "options.publicKey"), K.asymmetric(privateKey, true, false, "options.privateKey")];
  return done === undefined ? agreed(mine, theirs) : later(done, () => agreed(mine, theirs, true));
}

// -- on a curve --

function expectForm(format) {
  if (format && !["compressed", "hybrid", "uncompressed"].includes(`${format}`)) throw maker("ERR_CRYPTO_ECDH_INVALID_FORMAT", TypeError, `Invalid ECDH format: ${format}`)();
}

function inForm(point, format, complaint) {
  if (`${format}` === "hybrid") throw fail.operation(complaint);
  return `${format}` === "compressed" ? K.compressed(point) : Buffer.from(point);
}

function curveFor(name, lacking) {
  if (Object.values(K.CURVES).some(c => c[0] === name)) return K.curveNamed(name);
  throw K.isOtherCurve(name) ? lacking() : K.badCurve();
}

function ECDH(curve, _) {
  if (!new.target) return new ECDH(curve);
  expectString(curve, "curve");
  states.set(this, { __proto__: null, name: "ECDH", curve: curveFor(curve, () => fail.operation("Failed to create key using named curve")) });
}
Object.defineProperty(ECDH, "prototype", FIXED);
Object.assign(ECDH, {
  convertKey(key, curve, encoding) {
    const [, , , output, format] = arguments;
    expectString(curve, "curve");
    key = bytesOf(key, "key", encoding);
    expectForm(format);
    if (key.length === 0) return "";
    const point = binding.checkedPoint(curveFor(curve, () => new Error("Failed to get EC_GROUP")), key);
    if (!point) throw fail.operation("Failed to convert Buffer to EC_POINT");
    return encoded(inForm(point, format, "Failed to get public key length"), output);
  },
});

function publicKeyOf(s, encoding, format) {
  expectForm(format);
  if (!s.point) throw missing("Failed to get ECDH public key");
  return encoded(inForm(s.point, format, "Failed to determine size for public key encoding"), encoding);
}

function keyFor(method, args) {
  if (args.length === 0) throw errors.withCode("ERR_MISSING_ARGS", `ECDH.prototype.${method} requires a key argument`);
  return bytesOf(args[0], "key", args.length > 1 ? args[1] : undefined);
}

Object.defineProperty(ECDH.prototype, Symbol.toStringTag, { __proto__: null, value: "ECDH", configurable: true });
Object.assign(ECDH.prototype, {
  getPublicKey(encoding, format) {
    return publicKeyOf(stateOf(this, "ECDH", "getPublicKey"), encoding, format);
  },
  getPrivateKey(encoding) {
    const s = stateOf(this, "ECDH", "getPrivateKey");
    if (!s.key) throw missing("Failed to get ECDH private key");
    return encoded(stripped(binding.secretPart(s.key.native)), encoding);
  },
  setPublicKey(key, encoding) {
    const s = stateOf(this, "ECDH", "setPublicKey");
    const point = binding.checkedPoint(s.curve, keyFor("setPublicKey", arguments));
    if (!point) throw fail.operation("Failed to set EC_POINT from buffer");
    s.point = point;
    return this;
  },
  setPrivateKey(key, encoding) {
    const s = stateOf(this, "ECDH", "setPrivateKey"), size = (s.curve + 7) >> 3;
    key = keyFor("setPrivateKey", arguments);
    if (isTooLong(key)) throw fail.operation("Failed to convert buffer to BIGNUM for private key");
    const made = stripped(key).length <= size && K.fromRaw("private", "ec", s.curve, fromBig(toBig(key), size));
    if (!made) throw maker("ERR_CRYPTO_INVALID_KEYTYPE", RangeError, "Private key is not valid for specified curve")();
    s.point = (s.key = made).point;
    return this;
  },
  generateKeys() {
    const s = stateOf(this, "ECDH", "generateKeys");
    s.point = (s.key = K.generated("ec", s.curve)).point;
    return publicKeyOf(s, arguments[0], arguments[1]);
  },
  computeSecret(key, encoding, output) {
    const s = stateOf(this, "ECDH", "computeSecret");
    key = keyFor("computeSecret", arguments);
    if (!s.key && s.point && binding.checkedPoint(s.curve, key)) throw fail.operation("Failed to compute ECDH key");
    if (!s.key && s.point) throw maker("ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY", Error, "Public key is not valid for specified curve")();
    if (!s.key?.point.equals(s.point)) throw maker("ERR_CRYPTO_INVALID_KEYPAIR", RangeError, "Invalid key pair")();
    const result = binding.agree(s.key.native, key);
    if (!result) throw maker("ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY", Error, "Public key is not valid for specified curve")();
    return encoded(result, output);
  },
});

exports.agreed = agreed;
exports.natives = { ECDH, DiffieHellman, DiffieHellmanGroup, diffieHellman, ...both("checkPrime", checkWith, 2, undefined), ...both("generatePrime", primeWith, 2, undefined) };
