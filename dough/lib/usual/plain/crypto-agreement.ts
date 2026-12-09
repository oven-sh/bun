"use dough";
export const { checkPrime, checkPrimeSync, generatePrime, generatePrimeSync, DiffieHellman, DiffieHellmanGroup, diffieHellman, ECDH } = require("internal/crypto-agreement").natives;
export { DiffieHellmanGroup as createDiffieHellmanGroup, DiffieHellmanGroup as getDiffieHellman };

export function createDiffieHellman(sizeOrKey, keyEncoding, generator, generatorEncoding) {
  return new DiffieHellman(sizeOrKey, keyEncoding, generator, generatorEncoding);
}

export function createECDH(curve) {
  return new ECDH(curve);
}
