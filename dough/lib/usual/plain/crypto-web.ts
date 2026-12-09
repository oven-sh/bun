"use dough";
export const { CryptoKey, SubtleCrypto, subtle } = require("internal/webcrypto");
export const { Crypto, crypto } = require("internal/crypto-global");
export { crypto as webcrypto };

export function getRandomValues(array) {
  return crypto.getRandomValues(array);
}
