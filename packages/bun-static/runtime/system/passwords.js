// Bun.password, as in PasswordObject.rs.
// Spelled: ^(?=[^]*?\b[Bb]un\b)[^]*?\bpassword\b

const { isBetween, isRecord, nativeFunction, passwordOf, startWithPasswords } = require("./cryptocommon");

/** In the order of static_tier_crypto.rs. */
const ALGORITHMS = [undefined, "argon2id", "argon2i", "argon2d", "bcrypt"];
const MAX_UINT32 = 2 ** 32 - 1;
const isEmpty = x => !(typeof x === "string" ? x : $prelude.sizeOfView(x));

function checked(result, verb) {
  if (!Array.isArray(result)) return result;
  const error = new Error(`Password ${verb} failed with error "${result[0]}"`);
  error.code = `PASSWORD${result[0].replace(/[A-Z]/g, "_$&").toUpperCase()}`;
  throw error;
}
function later(native, plan, verb) {
  const { promise, resolve, reject } = Promise.withResolvers();
  function settle(result) {
    try {
      resolve(checked(result, verb));
    } catch (error) {
      reject(error);
    }
  }
  startWithPasswords(settle, native, plan);
  return promise;
}

/** The arguments of "passwordHash". */
function planHash(given, options) {
  const password = passwordOf(given);
  if (isEmpty(password)) return;
  if (ALGORITHMS.includes(options ?? undefined)) return [ALGORITHMS.indexOf(options ?? undefined), password];
  if (!isRecord(options)) return;
  const { algorithm, cost, timeCost, memoryCost } = $optionsIn(options);
  const number = ALGORITHMS.indexOf(algorithm);
  const isCost = (x, least, most) => x == null || isBetween(x, least, most);
  // A getter may have detached the password.
  if (number < 1 || isEmpty(password)) return;
  if (algorithm === "bcrypt") return isCost(cost, 4, 31) ? [number, password, cost ?? 0] : undefined;
  if (isCost(timeCost, 1, MAX_UINT32) && isCost(memoryCost, 8, MAX_UINT32))
    return [number, password, timeCost ?? 0, memoryCost ?? 0];
}
function hashSync(password, options) {
  const plan = planHash(password, options);
  return plan && checked($sys.passwordHash(...plan), "hashing");
}
function hash(password, options) {
  const plan = planHash(password, options);
  return plan && later($sys.passwordHash, plan, "hashing");
}

/** The arguments of "passwordVerify", or false if there is nothing to compare. */
function planVerify(password, hashed, algorithm) {
  const [number, inputs] = [ALGORITHMS.indexOf(algorithm ?? undefined), [passwordOf(password), passwordOf(hashed)]];
  if (number < 0 || inputs.includes(undefined)) return;
  return !inputs.some(isEmpty) && [number, ...inputs];
}
function verifySync(...args) {
  const plan = planVerify(...args);
  // The hash is checked first, and then parsed.
  if (plan && $isObject(plan[2])) plan[2] = $steadyBytes(plan[2]);
  return plan && checked($sys.passwordVerify(...plan), "verification");
}
function verify(...args) {
  const plan = planVerify(...args);
  return plan === false ? Promise.resolve(false) : plan && later($sys.passwordVerify, plan, "verification");
}

const members = [hash, hashSync, verify, verifySync].map(run => [run.name, nativeFunction("Bun.password", run, 2)]);
$provide("Bun.password", Object.fromEntries(members));
