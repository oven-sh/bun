// The functions of node:crypto that derive a key.
// Spelled: pbkdf2|scrypt|hkdf|\bargon2(Sync)?\b

// prettier-ignore
const { DONE, MAX_INT32, cryptoFunction, inputOf, isBetween, isRecord, passwordOf, startWithPasswords, wipeIfDecoded } = require("./cryptocommon");
const { kindOf } = require("./digests");

/** The engine has longer keys, for which memory may run out. */
const isLength = x => isBetween(x, 1, 2 ** 26);
const isInput = x => typeof x === "string" || x?.byteLength <= MAX_INT32;
const areInputs = (...list) => list.every(isInput);

/** "plan" has the arguments of the native. If it fails, the engine tries again with what "restate" makes of them, and reports that. */
function deriveLater(name, restate, native, plan, callback) {
  if (!plan) return;
  function retry() {
    try {
      $leaveToEngine(`node:crypto.${name}`, ...restate(...plan), callback);
    } catch (error) {
      callback(error);
    }
  }
  startWithPasswords(key => callback(null, key), native, plan, retry);
  return DONE;
}

function planPBKDF2(givenPassword, givenSalt, iterations, length, digest) {
  const [password, salt, kind] = [passwordOf(givenPassword), passwordOf(givenSalt), kindOf(digest)];
  if (isInput(password) && isInput(salt) && isBetween(iterations, 1, MAX_INT32) && isLength(length) && kind >= 0)
    return [password, salt, iterations, length, kind];
}
function pbkdf2Sync(...args) {
  const plan = planPBKDF2(...args);
  return plan && $sys.deriveWithPBKDF2(...plan);
}
const restatePBKDF2 = digest => (password, salt, iterations, length) => [password, salt, iterations, length, digest];
function pbkdf2(...args) {
  if (typeof args[5] === "function")
    return deriveLater("pbkdf2", restatePBKDF2(args[4]), $sys.deriveWithPBKDF2, planPBKDF2(...args), args[5]);
}
$provide("node:crypto.pbkdf2Sync", cryptoFunction(pbkdf2Sync, 5));
$provide("node:crypto.pbkdf2", cryptoFunction(pbkdf2, 6));

function planScrypt(password, salt, length, options = {}) {
  const inputs = [passwordOf(password), passwordOf(salt)];
  if (!areInputs(...inputs) || !isLength(length) || !isRecord(options)) return;
  const { N, cost, r, blockSize, p, parallelization, maxmem = 2 ** 25 } = $optionsIn(options);
  /** Each has two names, and having both is an error. */
  const either = (a, b, usual) => (a === undefined ? (b === undefined ? usual : b) : b === undefined ? a : NaN);
  const costs = [either(N, cost, 16384), either(r, blockSize, 8), either(p, parallelization, 1)];
  const areNumbers = costs.every(n => isBetween(n, 1, MAX_INT32)) && isBetween(maxmem, 1, 2 ** 52);
  if (areNumbers && $sys.scryptAllows(...costs, maxmem)) return [...inputs, length, ...costs, maxmem];
}
function scryptSync(...args) {
  const plan = planScrypt(...args);
  return plan && $sys.deriveWithScrypt(...plan);
}
const restateScrypt = (password, salt, length, N, r, p, maxmem) => [password, salt, length, { N, r, p, maxmem }];
function scrypt(...args) {
  const callback = args.at(-1);
  if (typeof callback === "function" && args.length <= 5)
    return deriveLater("scrypt", restateScrypt, $sys.deriveWithScrypt, planScrypt(...args.slice(0, -1)), callback);
}
$provide("node:crypto.scryptSync", cryptoFunction(scryptSync, 4));
$provide("node:crypto.scrypt", cryptoFunction(scrypt, 5));

function hkdfSync(digest, givenKey, givenSalt, givenInfo, length) {
  const key = inputOf(givenKey) ?? $optional("./keys")?.secretIn(givenKey);
  const [kind, salt, info] = [kindOf(digest), inputOf(givenSalt), inputOf(givenInfo)];
  const isUsual = kind >= 0 && isInput(key) && isInput(salt) && info?.byteLength <= 1024 && isLength(length);
  const derived = isUsual ? $sys.deriveWithHKDF(kind, key, salt, info, length) : undefined;
  wipeIfDecoded(key, givenKey);
  return derived?.buffer;
}
/** It takes less time than a thread would cost. */
function hkdf(digest, key, salt, info, length, callback) {
  const derived = typeof callback === "function" && hkdfSync(digest, key, salt, info, length);
  if (!derived) return;
  $prelude.soon($unlessDisposed(() => callback(null, derived)));
  return DONE;
}
$provide("node:crypto.hkdfSync", cryptoFunction(hkdfSync));
$provide("node:crypto.hkdf", cryptoFunction(hkdf));

const VARIANTS = ["argon2d", "argon2i", "argon2id"];
function planArgon2(algorithm, parameters) {
  const variant = VARIANTS.indexOf(algorithm);
  // Only the engine reads this limit.
  if (variant < 0 || !isRecord(parameters) || process.env.BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT) return;
  const { parallelism, tagLength, memory, passes, message, nonce, secret = "", associatedData = "" } = parameters;
  const inputs = [passwordOf(message), inputOf(nonce), passwordOf(secret), passwordOf(associatedData)];
  if (!areInputs(...inputs) || inputs[1].byteLength < 8 || !isLength(tagLength) || tagLength < 4) return;
  if (!isBetween(parallelism, 1, 2 ** 24 - 1) || !isBetween(memory, 8 * parallelism, MAX_INT32)) return;
  if (isBetween(passes, 1, MAX_INT32)) return [variant, ...inputs, parallelism, tagLength, memory, passes];
}
function argon2Sync(algorithm, parameters) {
  const plan = planArgon2(algorithm, parameters);
  return plan && $sys.deriveWithArgon2(...plan);
}
function restateArgon2(variant, message, nonce, secret, associatedData, parallelism, tagLength, memory, passes) {
  return [VARIANTS[variant], { message, nonce, secret, associatedData, parallelism, tagLength, memory, passes }];
}
function argon2(...args) {
  if (typeof args[2] === "function")
    return deriveLater("argon2", restateArgon2, $sys.deriveWithArgon2, planArgon2(...args), args[2]);
}
$provide("node:crypto.argon2Sync", cryptoFunction(argon2Sync));
$provide("node:crypto.argon2", cryptoFunction(argon2, 3));
