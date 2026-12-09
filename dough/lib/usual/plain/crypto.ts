"use dough";
// For programs that take the module for a value. `modules.txt` has the rest.
const natives = require("internal/crypto-basics").natives, errors = require("internal/errors");

export const { pbkdf2, pbkdf2Sync, timingSafeEqual, randomInt, randomFillSync, randomBytes, randomUUID, scrypt, scryptSync } = natives;

export function hash(algorithm, input, options) {
  errors.expectString(algorithm, "algorithm");
  if (options !== undefined && typeof options !== "string") errors.expectObject(options, "options");
  const { outputEncoding = "hex", outputLength, ...rest } = typeof options === "string" ? { outputEncoding: options } : (options ?? {});
  errors.expectString(outputEncoding, "outputEncoding");
  if (outputEncoding.toLowerCase() !== "buffer" && !Buffer.isEncoding(outputEncoding)) throw errors.ERR_INVALID_ARG_VALUE("outputEncoding", outputEncoding);
  if (outputLength !== undefined) errors.expectInteger(outputLength, "outputLength", 0, 4294967295);
  $$check(Object.keys(rest).length === 0);
  return natives.oneShotDigest(algorithm, input, outputEncoding.toLowerCase(), outputLength, false);
}
