// Uses a key that it only has as hexadecimal text, and waits for the test to search its memory.
import crypto from "node:crypto";

const [use, hex] = process.argv.slice(2);
const uses = {
  "a Buffer": () => Buffer.from(hex, "hex"),
  "ECDH": () => crypto.createECDH("secp521r1").setPrivateKey(hex, "hex"),
  "a passphrase"() {
    const options = { type: "pkcs8", format: "der", cipher: "aes-128-cbc", passphrase: hex, encoding: "hex" };
    return crypto.createPrivateKey({
      ...options,
      key: crypto.generateKeyPairSync("ed25519").privateKey.export(options),
    });
  },
};
globalThis.kept = await Promise.all(Array.from({ length: 16 }, uses[use]));
console.log("ready");
process.stdin.resume();
