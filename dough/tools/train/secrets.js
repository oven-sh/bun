// Hashes, ciphers, keys and signatures
const crypto = require("node:crypto"), fs = require("node:fs"), util = require("node:util");
const { rounds } = require("./common.js");

const { subtle } = globalThis.crypto, bytes = crypto.randomBytes(40000), sizes = [5, 40, 130, 700, 5000, 40000], text = "some text, " + bytes.toString("hex", 0, 300);
const hashes = ["md5", "sha1", "sha224", "sha256", "sha384", "sha512", "sha512-256", "sha3-256", "sha3-512", "ripemd160", "blake2b512", "blake2s256"];
const ciphers = crypto.getCiphers().map(name => ({ ...crypto.getCipherInfo(name), name })).filter(it => ["cbc", "ctr", "gcm", "ecb", "cfb", "ofb", "stream"].includes(it.mode));
const pairs = [["rsa", { modulusLength: 2048 }], ["ec", { namedCurve: "P-256" }], ["ec", { namedCurve: "P-384" }], ["ec", { namedCurve: "P-521" }], ["ed25519"]];
const keys = pairs.map(([kind, options]) => crypto.generateKeyPairSync(kind, options)), certificate = fs.readFileSync(process.env.CERT);

function digests(i) {
  for (const name of hashes) for (const size of sizes) crypto.createHash(name).update(bytes.subarray(0, size)).digest(["hex", "base64", "buffer"][i % 3]);
  for (const name of ["sha1", "sha256", "sha512"]) {
    for (const size of sizes) crypto.createHmac(name, text).update(bytes.subarray(0, size)).digest("base64url"), crypto.hash(name, bytes.subarray(0, size));
    new Bun.CryptoHasher(name).update(text).update(bytes.subarray(0, 90)).digest("hex"), new Bun.CryptoHasher(name, "key").update(text).digest();
    crypto.pbkdf2Sync(text, "salt", 40, 32, name), crypto.hkdfSync(name, bytes.subarray(0, 32), "salt", "info", 50);
  }
  for (const name of Object.keys(Bun.hash)) for (const size of sizes) Bun.hash[name](bytes.subarray(0, size));
  Bun.hash(text), Bun.sha(text), Bun.randomUUIDv7(), crypto.randomUUID(), crypto.randomInt(1000), crypto.randomFillSync(Buffer.alloc(24));
  globalThis.crypto.getRandomValues(new Uint32Array(6)), Bun.CSRF.verify(Bun.CSRF.generate("s" + i), { secret: "s" + i });
}

function enciphering() {
  for (const { name, keyLength, ivLength, mode } of ciphers)
    for (const size of [48, 1500, 12000]) {
      const key = bytes.subarray(0, keyLength), iv = ivLength ? bytes.subarray(50, 50 + ivLength) : null, one = crypto.createCipheriv(name, key, iv);
      const sealed = Buffer.concat([one.update(bytes.subarray(0, size)), one.final()]), back = crypto.createDecipheriv(name, key, iv);
      if (mode === "gcm" || name.includes("poly")) back.setAuthTag(one.getAuthTag());
      back.update(sealed), back.final();
    }
}

function signing(i) {
  for (const { privateKey, publicKey } of keys) {
    const name = privateKey.asymmetricKeyType === "ed25519" ? null : "sha256";
    crypto.verify(name, bytes.subarray(0, 200), publicKey, crypto.sign(name, bytes.subarray(0, 200), privateKey));
    crypto.createPrivateKey(privateKey.export({ type: "pkcs8", format: "pem" })), crypto.createPublicKey(publicKey.export({ type: "spki", format: "pem" }));
    crypto.createPublicKey({ key: publicKey.export({ format: "jwk" }), format: "jwk" });
  }
  crypto.privateDecrypt(keys[0].privateKey, crypto.publicEncrypt(keys[0].publicKey, bytes.subarray(0, 40)));
  for (const curve of ["prime256v1", "secp384r1", "secp521r1"]) {
    const one = crypto.createECDH(curve);
    one.computeSecret(one.generateKeys());
  }
  crypto.diffieHellman(crypto.generateKeyPairSync("x25519")), new crypto.X509Certificate(certificate).toLegacyObject();
  if (i % 5) return;
  const group = crypto.getDiffieHellman("modp5");
  group.computeSecret(group.generateKeys()), crypto.generatePrimeSync(200), crypto.scryptSync(text, "salt", 32, { N: 512 });
  for (const options of [{ algorithm: "bcrypt", cost: 5 }, { algorithm: "argon2id", memoryCost: 512, timeCost: 2 }]) Bun.password.verifySync("a" + i, Bun.password.hashSync("a" + i, options));
}

async function meanwhile() {
  const mac = await subtle.importKey("raw", bytes.subarray(0, 32), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  const secret = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]), how = { name: "AES-GCM", iv: bytes.subarray(0, 12) };
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]), signs = { name: "ECDSA", hash: "SHA-256" };
  for (const size of sizes) {
    const part = bytes.subarray(0, size);
    await Promise.all([subtle.digest("SHA-256", part), subtle.digest("SHA-1", part), subtle.digest("SHA-512", part)]);
    await subtle.verify("HMAC", mac, await subtle.sign("HMAC", mac, part), part), await subtle.decrypt(how, secret, await subtle.encrypt(how, secret, part));
  }
  await subtle.verify(signs, pair.publicKey, await subtle.sign(signs, pair.privateKey, bytes), bytes), await subtle.exportKey("jwk", pair.publicKey);
  await util.promisify(crypto.pbkdf2)("a", "b", 300, 32, "sha256"), await util.promisify(crypto.randomBytes)(64);
}

rounds(120, digests).then(() => rounds(25, enciphering)).then(() => rounds(40, signing)).then(() => rounds(60, meanwhile));
