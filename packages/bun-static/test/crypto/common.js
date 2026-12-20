// Keys that are the same in every run, and a way to print results.
import crypto from "node:crypto";

export const bytes = (size, seed = 0) => Buffer.from(Array.from({ length: size }, (_, n) => n * 37 + seed * 101 + 1));

const inverse = (a, m) => (a === 1n ? 1n : (1n + m * (a - inverse(m % a, a))) / a);
const base64 = n => Buffer.from(n.toString(16).replace(/^.(..)*$/, "0$&"), "hex").toString("base64url");
function rsaKey(p, q, e) {
  const d = inverse(e, (p - 1n) * (q - 1n));
  const numbers = { n: p * q, e, d, p, q, dp: d % (p - 1n), dq: d % (q - 1n), qi: inverse(q, p) };
  const key = { kty: "RSA", ...Object.fromEntries(Object.entries(numbers).map(([name, n]) => [name, base64(n)])) };
  return crypto.createPrivateKey({ key, format: "jwk" });
}
function ecKey(crv, curve, size, seed) {
  const d = Buffer.concat([Buffer.alloc(size - 30), bytes(30, seed)]);
  const point = crypto.createECDH(curve).setPrivateKey(d).getPublicKey();
  const [x, y] = [1, 1 + size].map(at => point.toString("base64url", at, at + size));
  return crypto.createPrivateKey({ key: { kty: "EC", crv, x, y, d: d.toString("base64url") }, format: "jwk" });
}
function octetKey(identifier, seed) {
  const key = Buffer.concat([Buffer.from(`302e020100300506032b65${identifier}04220420`, "hex"), bytes(32, seed)]);
  return crypto.createPrivateKey({ key, format: "der", type: "pkcs8" });
}
/** The seed is 0 or 1. */
export const privateKeys = seed => ({
  "RSA": rsaKey((7n << 1021n) + 309n, (3n << 1022n) + 1037n, seed ? 65539n : 65537n),
  "P-256": ecKey("P-256", "prime256v1", 32, seed),
  "P-384": ecKey("P-384", "secp384r1", 48, seed),
  "P-521": ecKey("P-521", "secp521r1", 66, seed),
  "Ed25519": octetKey("70", seed),
  "X25519": octetKey("6e", seed),
});

export function describe(x) {
  if (typeof x === "string") return JSON.stringify(x);
  if (typeof x === "function") return "function";
  if (typeof x !== "object" || x === null) return String(x);
  if (x instanceof Error) {
    const { name, code, message, library, reason, opensslErrorStack, cause } = x;
    return describe([x.constructor.name, name, code, message, library, x.function, reason, opensslErrorStack, cause]);
  }
  if (x instanceof ArrayBuffer || x instanceof SharedArrayBuffer) return `buffer ${Buffer.from(x).toString("hex")}`;
  if (ArrayBuffer.isView(x))
    return `${x.constructor.name} ${Buffer.from(x.buffer, x.byteOffset, x.byteLength).toString("hex")}`;
  if (x instanceof CryptoKey) return `CryptoKey ${describe([x.type, x.extractable, x.algorithm, x.usages])}`;
  if (x instanceof crypto.KeyObject)
    return `KeyObject ${describe([x.type, x.symmetricKeySize, x.asymmetricKeyType, x.asymmetricKeyDetails])}`;
  if (Array.isArray(x)) return `[${x.map(describe)}]`;
  return `{${Object.entries(x).map(([key, value]) => `${key}: ${describe(value)}`)}}`;
}

/** Prints what the function returns or throws, and returns that or undefined. "view" hides what is random. */
export async function attempt(label, run, view = x => x) {
  let outcome = "throws";
  let result;
  try {
    result = run();
    outcome = "rejects";
    if (result instanceof Promise) [label, result] = [`${label} later`, await result];
  } catch (error) {
    return console.log(label, outcome, describe(error));
  }
  console.log(label, describe(view(result)));
  return result;
}
/** Promises the arguments of the callback. What the function throws is thrown at once. */
export function withCallback(f, ...args) {
  const { promise, resolve } = Promise.withResolvers();
  f(...args, (...results) => resolve(results));
  return promise;
}
