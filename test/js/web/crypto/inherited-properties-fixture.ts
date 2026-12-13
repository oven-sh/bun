// Prints, for each method of SubtleCrypto, what script got to see of it through a prototype.
const { subtle } = crypto as any;
const bytes = (length: number) => new Uint8Array(length).fill(1);
const gcm = { name: "AES-GCM", iv: bytes(12) };
const hkdf = { name: "HKDF", hash: "SHA-256", salt: bytes(1), info: bytes(1) };
const usages = ["encrypt", "decrypt", "wrapKey", "unwrapKey"];
const aes = await subtle.importKey("raw", bytes(16), "AES-GCM", true, usages);
const kw = await subtle.importKey("raw", bytes(16), "AES-KW", true, ["wrapKey", "unwrapKey"]);
const hmac = await subtle.importKey("raw", bytes(16), { name: "HMAC", hash: "SHA-256" }, true, ["sign", "verify"]);
const base = await subtle.importKey("raw", bytes(16), "HKDF", false, ["deriveBits", "deriveKey"]);
const x25519 = await subtle.generateKey("X25519", true, ["deriveBits"]);
const kem = await subtle.generateKey("ML-KEM-768", true, [
  "encapsulateBits",
  "encapsulateKey",
  "decapsulateBits",
  "decapsulateKey",
]);
const { ciphertext } = await subtle.encapsulateBits("ML-KEM-768", kem.publicKey);
const sealed = await subtle.encrypt(gcm, aes, bytes(16));
const wrappedByGcm = await subtle.wrapKey("jwk", aes, aes, gcm);
const wrappedByKw = await subtle.wrapKey("jwk", aes, kw, "AES-KW");

const calls: Record<string, () => Promise<unknown>> = {
  // Shows that a read, a write and the resolution of a promise are seen.
  "script": async () => Object.assign({}, { kty: JSON.stringify({}) }),
  "digest, short": () => subtle.digest("SHA-256", bytes(4)),
  "digest, long": () => subtle.digest("SHA-256", bytes(1000)),
  "encrypt": () => subtle.encrypt(gcm, aes, bytes(4)),
  "decrypt": () => subtle.decrypt(gcm, aes, sealed),
  "sign": () => subtle.sign("HMAC", hmac, bytes(4)),
  "verify": () => subtle.verify("HMAC", hmac, bytes(32), bytes(4)),
  "generateKey, secret": () => subtle.generateKey({ __proto__: null, name: "AES-GCM", length: 128 }, false, usages),
  "generateKey, pair": () => subtle.generateKey("Ed25519", false, ["sign"]),
  "importKey": () => subtle.importKey("raw", bytes(16), "AES-GCM", false, usages),
  "exportKey, raw": () => subtle.exportKey("raw", aes),
  "exportKey, jwk": () => subtle.exportKey("jwk", aes),
  "exportKey, pkcs8": () => subtle.exportKey("pkcs8", x25519.privateKey),
  "deriveBits": () => subtle.deriveBits(hkdf, base, 64),
  "deriveKey": () => subtle.deriveKey(hkdf, base, { name: "AES-GCM", length: 128 }, false, usages),
  "wrapKey, AES-GCM": () => subtle.wrapKey("jwk", aes, aes, gcm),
  "wrapKey, AES-KW": () => subtle.wrapKey("jwk", aes, kw, "AES-KW"),
  "unwrapKey, raw": () => subtle.unwrapKey("raw", sealed, aes, gcm, "AES-GCM", false, usages),
  "unwrapKey, AES-GCM": () => subtle.unwrapKey("jwk", wrappedByGcm, aes, gcm, "AES-GCM", false, new Set(usages)),
  "unwrapKey, AES-KW": () => subtle.unwrapKey("jwk", wrappedByKw, kw, "AES-KW", "AES-GCM", false, new Set(usages)),
  "getPublicKey": () => subtle.getPublicKey(x25519.privateKey, []),
  "encapsulateBits": () => subtle.encapsulateBits("ML-KEM-768", kem.publicKey),
  "encapsulateKey": () => subtle.encapsulateKey("ML-KEM-768", kem.publicKey, "HKDF", false, ["deriveBits"]),
  "decapsulateBits": () => subtle.decapsulateBits("ML-KEM-768", kem.privateKey, ciphertext),
  "decapsulateKey": () =>
    subtle.decapsulateKey("ML-KEM-768", kem.privateKey, ciphertext, "HKDF", false, ["deriveBits"]),
};

const names = "then toJSON alg crv d dp dq e ext k key_ops kty n oth p priv pub q qi use x y".split(" ");
for (const [label, call] of Object.entries(calls)) {
  let accessed = "";
  for (const name of names) {
    const record = () => void (accessed += ` ${name}`);
    Object.defineProperty(Object.prototype, name, {
      __proto__: null,
      configurable: true,
      get: record,
      set: record,
    } as any);
  }
  try {
    await call();
  } finally {
    for (const name of names) delete (Object.prototype as any)[name];
  }
  console.log(`${label}:${accessed}`);
}
