// The methods of crypto.subtle. They check what subtle_crypto.rs does, in the same order.
// Spelled: [sS]ubtle|toCryptoKey

// prettier-ignore
const { ABSENT, DERIVE, ENCRYPT, GENERATE, IMPORT, KEY_LENGTH, SIGN, WRAP, algorithmOf, bitsOfUsages, bytes, hash, long, parametersOf, textOfWebKey, webKeyOf } = require("./algorithms");
const { USAGE_BITS, namesOfUsages, newKey, stateOf } = require("./cryptokey");
const { LARGE, MAX_INPUT, startJob, withCopies } = require("./cryptocommon");
const { subtle } = require("./webcrypto");

/** What "run" throws is a rejection. If it returns no promise, the engine gets the call. */
function subtleMethod(name, run) {
  const { length } = run;
  const { [name]: method } = {
    [name](...args) {
      try {
        const promise = this === subtle && args.length >= length && run.apply(undefined, args);
        if (promise) return promise;
      } catch (error) {
        return Promise.reject(error);
      }
      return $prelude.original(`SubtleCrypto.prototype.${name}`).apply(this, args);
    },
  };
  return Object.defineProperty(method, "length", { value: length });
}

function digest(algorithm, source) {
  const data = bytes(source);
  const name = data && hash(algorithm);
  if (!name) return;
  // The copy that a thread would need takes about as long.
  const result = $sys.digestOf($sys.digestNamed(name), data).buffer;
  return new Promise(resolve => $prelude.soon($unlessDisposed(resolve), result));
}
$provide("SubtleCrypto.prototype.digest", subtleMethod("digest", digest));

// Failures

const MESSAGES = {
  DataError: "Data provided to an operation does not meet requirements",
  InvalidAccessError: "The requested operation is not valid for the provided key",
  NotSupportedError: "The algorithm is not supported",
  OperationError: "The operation failed for an operation-specific reason",
  SyntaxError: "A required parameter was missing or out-of-range",
};
/** Unlike one that a program makes, it has a stack. That is empty if it comes from a thread. */
function fail(message, name) {
  const error = new DOMException(message, name);
  throw Object.defineProperty(error, "stack", { __proto__: null, value: "", writable: true, configurable: true });
}
/** Throws a result of static_tier_webcrypto.rs that is a failure. */
function checked(result) {
  if (typeof result !== "string") return result;
  const name = result.slice(0, result.indexOf(":"));
  fail(result.slice(name.length + 1) || MESSAGES[name], name);
}
function deny(message) {
  fail(message, "InvalidAccessError");
}
const nameIn = parameters => parameters[1];
const allows = (key, usage) => key.usages & USAGE_BITS[usage];
function checkUse(key, parameters, usage) {
  if (key.name !== nameIn(parameters)) deny("Key algorithm mismatch");
  if (!allows(key, usage)) deny(`Unable to use this key to ${usage}`);
}
function checkDerivation(key, parameters, usage) {
  if (!allows(key, usage)) deny(`baseKey does not have ${usage} usage`);
  if (key.name !== nameIn(parameters)) deny("Key algorithm mismatch");
}

// Using a key

const bufferOf = result => result.buffer;
/** Promises what "finish" makes of the result. */
function use(operation, key, parameters, finish, data, signature) {
  return new Promise((resolve, reject) => {
    function settle(result) {
      try {
        resolve(finish(checked(result)));
      } catch (error) {
        reject(error);
      }
    }
    const rest = $prelude.elementsOf(parameters);
    const isLarge = $prelude.sizeOfView(data) > LARGE;
    if (key.type !== "secret" || key.name === "PBKDF2" || isLarge) {
      const args = withCopies([operation, key.sealed, isLarge ? 0 : data, signature, ...rest]);
      // Only the job frees this, so it comes after the copies, which may throw.
      if (isLarge) args[2] = $sys.subtleKeep(data);
      return startJob(settle, $sys.subtleUse, args);
    }
    const result = $sys.subtleUse(operation, key.sealed, data, signature, ...rest);
    if (key.name === "AES-KW") settle(result);
    else $prelude.soon($unlessDisposed(settle), result);
  });
}
function transformer(operation, algorithms) {
  return subtleMethod(operation, (algorithm, given, source) => {
    const key = stateOf(given);
    const data = bytes(source);
    const parameters = key && data && parametersOf(algorithm, algorithms);
    if (!parameters || $prelude.sizeOfView(data) > MAX_INPUT) return;
    checkUse(key, parameters, operation);
    return use(operation, key, parameters, bufferOf, data);
  });
}
$provide("SubtleCrypto.prototype.encrypt", transformer("encrypt", ENCRYPT));
$provide("SubtleCrypto.prototype.decrypt", transformer("decrypt", ENCRYPT));
$provide("SubtleCrypto.prototype.sign", transformer("sign", SIGN));

function verify(algorithm, given, signatureSource, source) {
  const key = stateOf(given);
  const [signature, data] = [bytes(signatureSource), bytes(source)];
  const parameters = key && signature && data && parametersOf(algorithm, SIGN);
  if (!parameters) return;
  checkUse(key, parameters, "verify");
  return use("verify", key, parameters, isValid => isValid === true, data, signature);
}
$provide("SubtleCrypto.prototype.verify", subtleMethod("verify", verify));

// Making a key

function generateKey(algorithm, isExtractable, usageNames) {
  const usages = bitsOfUsages(usageNames);
  const parameters = usages !== undefined && parametersOf(algorithm, GENERATE);
  const made = parameters && checked($sys.subtleGenerate(!!isExtractable, usages, ...parameters));
  if (!made) return;
  const key = newKey(made[0], nameIn(parameters));
  return Promise.resolve(made.length > 1 ? { privateKey: key, publicKey: newKey(made[1], nameIn(parameters)) } : key);
}
$provide("SubtleCrypto.prototype.generateKey", subtleMethod("generateKey", generateKey));

/** As in static_tier_webcrypto.rs. */
const FORMATS = { __proto__: null, raw: 0, spki: 1, pkcs8: 2, jwk: 3, "raw-secret": 4, "raw-public": 5, "raw-seed": 6 };
const isFormat = x => typeof x === "string" && FORMATS[x] !== undefined;
const isPostQuantum = name => name.startsWith("ML-");
const onlyDerives = name => name === "HKDF" || name === "PBKDF2";
/** What the algorithm calls a format. Of the newer names, this only takes those that fit it. */
function formatFor(format, name) {
  if (!isFormat(format)) return;
  if (FORMATS[format] <= FORMATS.jwk || isPostQuantum(name)) return format;
  if (format === "raw-public") return /^(EC|Ed|X25519)/.test(name) ? "raw" : undefined;
  if (format === "raw-secret") return onlyDerives(name) ? "raw" : /^(AES|HMAC|ChaCha)/.test(name) ? format : undefined;
}

function callImport(format, data, p, isExtractable, usages, isSealed = false) {
  const number = FORMATS[format];
  const result = $sys.subtleImport(number, data, !!isExtractable, usages, isSealed, p[0], p[1], p[2], p[3], p[4]);
  // This failure is the same for every caller.
  return typeof result === "string" && result.startsWith("SyntaxError:Usages") ? checked(result) : result;
}
function imported(format, source, parameters, isExtractable, usages, isSealed) {
  const data = format === "jwk" && !isSealed ? textOfWebKey(source) : bytes(source);
  const result = data && callImport(format, data, parameters, isExtractable, usages, isSealed);
  // These failures may have a cause.
  if (!result || (typeof result === "string" && isPostQuantum(nameIn(parameters)))) return;
  return newKey(checked(result), nameIn(parameters));
}
/** For the second step of a method. Only that may still go to the engine. Takes sealed bytes. */
function importedAnyway(format, source, parameters, isExtractable, usages) {
  const key = imported(format, source, parameters, isExtractable, usages, true);
  if (key) return key;
  const algorithm = algorithmOf(parameters);
  if (format !== "jwk")
    return $prelude
      .original("SubtleCrypto.prototype.importKey")
      .call(subtle, format, checked($sys.subtleUnseal(source)), algorithm, isExtractable, namesOfUsages(usages));
  // Only "unwrapKey" reads JSON, and with this algorithm it does so at once.
  const name = "AES-KW";
  const wrapper = checked($sys.subtleGenerate(false, USAGE_BITS.unwrapKey, "AesKey", name, 256, ABSENT, ABSENT))[0];
  const wrapped = checked($sys.subtleUse("wrapJSON", wrapper[0], source, 0, "None", name, ABSENT, ABSENT, ABSENT));
  return $prelude
    .original("SubtleCrypto.prototype.unwrapKey")
    .call(subtle, format, wrapped, newKey(wrapper, name), name, algorithm, isExtractable, namesOfUsages(usages));
}
function importKey(formatName, source, algorithm, isExtractable, usageNames) {
  const usages = bitsOfUsages(usageNames);
  const parameters = usages !== undefined && parametersOf(algorithm, IMPORT);
  const format = parameters && formatFor(formatName, nameIn(parameters));
  const key = format && imported(format, source, parameters, isExtractable, usages);
  if (key) return Promise.resolve(key);
}
$provide("SubtleCrypto.prototype.importKey", subtleMethod("importKey", importKey));

function deriveBits(algorithm, given, length = null) {
  const key = stateOf(given);
  const bits = length === null ? ABSENT : long(length);
  const parameters = key && bits !== undefined && parametersOf(algorithm, DERIVE);
  if (!parameters) return;
  checkDerivation(key, parameters, "deriveBits");
  return use("deriveBits", key, parameters, bufferOf, bits);
}
$provide("SubtleCrypto.prototype.deriveBits", subtleMethod("deriveBits", deriveBits));

function deriveKey(algorithm, given, derivedAlgorithm, isExtractable, usageNames) {
  const key = stateOf(given);
  const usages = bitsOfUsages(usageNames);
  const parameters = key && usages !== undefined && parametersOf(algorithm, DERIVE);
  const ofImport = parameters && parametersOf(derivedAlgorithm, IMPORT);
  const ofLength = ofImport && parametersOf(derivedAlgorithm, KEY_LENGTH);
  if (!ofLength) return;
  checkDerivation(key, parameters, "deriveKey");
  const bits = $sys.subtleKeyLength(...ofLength);
  if (bits === undefined || bits > 8 * MAX_INPUT) return;
  const format = formatFor("raw-secret", nameIn(ofImport));
  const finish = secret => importedAnyway(format, secret, ofImport, isExtractable, usages);
  return use("deriveKey", key, parameters, finish, bits);
}
$provide("SubtleCrypto.prototype.deriveKey", subtleMethod("deriveKey", deriveKey));

// Moving a key

function exported(formatName, key, seals = false) {
  const format = formatFor(formatName, key.name);
  if (!format || onlyDerives(key.name) || (formatName === "raw-public" && key.type !== "public")) return;
  if (!key.isExtractable) deny("key is not extractable");
  const result = checked($sys.subtleExport(FORMATS[format], key.sealed, seals));
  return result && (seals ? result : format === "jwk" ? webKeyOf(result) : result.buffer);
}
function exportKey(format, given) {
  const result = stateOf(given) && exported(format, stateOf(given));
  if (result) return Promise.resolve(result);
}
$provide("SubtleCrypto.prototype.exportKey", subtleMethod("exportKey", exportKey));

function wrapKey(format, givenKey, givenWrapper, algorithm) {
  const key = stateOf(givenKey);
  const wrapper = stateOf(givenWrapper);
  const parameters = isFormat(format) && key && wrapper && parametersOf(algorithm, WRAP);
  if (!parameters) return;
  checkUse(wrapper, parameters, "wrapKey");
  const contents = exported(format, key, true);
  if (contents) return use(format === "jwk" ? "wrapJSON" : "wrapKey", wrapper, parameters, bufferOf, contents);
}
$provide("SubtleCrypto.prototype.wrapKey", subtleMethod("wrapKey", wrapKey));

function unwrapKey(formatName, source, given, algorithm, keyAlgorithm, isExtractable, usageNames) {
  const wrapper = stateOf(given);
  const [data, usages] = [bytes(source), bitsOfUsages(usageNames)];
  const parameters = data && wrapper && usages !== undefined && parametersOf(algorithm, WRAP);
  const ofImport = parameters && parametersOf(keyAlgorithm, IMPORT);
  const format = ofImport && formatFor(formatName, nameIn(ofImport));
  if (!format || $prelude.sizeOfView(data) > MAX_INPUT) return;
  checkUse(wrapper, parameters, "unwrapKey");
  const finish = contents => importedAnyway(format, contents, ofImport, isExtractable, usages);
  return use("unwrapKey", wrapper, parameters, finish, data);
}
$provide("SubtleCrypto.prototype.unwrapKey", subtleMethod("unwrapKey", unwrapKey));

// Between a CryptoKey and a KeyObject. The engine has every failure.

/** Its type, and its bytes as they are or as PKCS #8 or SPKI. */
function contentsOf(given) {
  const key = stateOf(given);
  const contents = key?.isExtractable && $sys.subtleContents(key.sealed);
  if (contents) return { type: key.type, bytes: contents, family: undefined };
}
function cryptoKeyOf(formatName, data, algorithm, isExtractable, usageNames) {
  const usages = bitsOfUsages(usageNames);
  const parameters = usages !== undefined && parametersOf(algorithm, IMPORT);
  const format = parameters && nameIn(parameters) !== "AES-CFB-8" && formatFor(formatName, nameIn(parameters));
  const made = format && callImport(format, data, parameters, isExtractable, usages);
  if ($isObject(made)) return newKey(made, nameIn(parameters));
}

module.exports = { contentsOf, cryptoKeyOf };
