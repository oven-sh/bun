// Calls node:crypto, crypto.subtle and Bun's hashers with arguments that are mostly right. It takes a seed and a count.
import crypto from "node:crypto";
import { attempt, bytes, describe, privateKeys, withCallback } from "../../crypto/common.js";

const { subtle } = crypto;
let state = 0;
function below(end) {
  state = (state + 0x6d2b79f5) | 0;
  let x = Math.imul(state ^ (state >>> 15), state | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) % end;
}
const pick = (...list) => list[below(list.length)];
const word = text => pick(...text.split(" "));

// Arguments

// prettier-ignore
const junk = () => pick(undefined, undefined, null, true, false, 0, -0, 1, -1, 1.5, 7, 8, 129, 300, NaN, Infinity, 2 ** 53, "", "8", "junk", "buffer", "\u212a", "a\0", 1n, {}, [], [8], function f() {}, Symbol.iterator, new String("hex"), bytes(3), new ArrayBuffer(2), new Date(8), secretObject, fixed[0].Ed25519);
/** It is sometimes wrong. */
function or(x) {
  if (below(25)) return x;
  const wrong =
    typeof x === "string" && below(3) === 0 ? pick(x.toUpperCase(), x.toLowerCase(), x + " ", x + "\0") : junk();
  console.log("  with", describe(wrong), "for", describe(x).slice(0, typeof x === "object" ? 6 : 40));
  return wrong;
}
const options = o =>
  or(Object.fromEntries(Object.entries(o).flatMap(([key, x]) => ((x = or(x)) === undefined ? [] : [[key, x]]))));
const maybe = x => pick(x, undefined, undefined);
const some = (...sizes) =>
  bytes(sizes.length && below(12) ? pick(...sizes) : pick(0, 1, 15, 16, 17, 32, 64, 200), below(4));

function inAnyForm(data) {
  const copy = new Uint8Array(data).buffer;
  const padded = new Uint8Array([9, 9, ...data, 9]).buffer;
  const form = below(24);
  if (form === 0) return copy;
  if (form === 1) return new DataView(padded, 2, data.length);
  if (form === 2 && data.length % 2 === 0) return new Uint16Array(padded, 2, data.length / 2);
  if (form === 3) return new Uint8Array(padded, 2, data.length);
  if (form !== 4) return data;
  const other = pick(new SharedArrayBuffer(data.length), new ArrayBuffer(data.length, { maxByteLength: 9999 }));
  new Uint8Array(other).set(data);
  return pick(other, new Uint8Array(other));
}
const source = (...sizes) => or(inAnyForm(some(...sizes)));
const input = () =>
  below(2) ? source() : or(pick("", "abc", "00ff10", "caf\xe9", "\u65e5\u672c", "a\ud800", "YWJj", "x".repeat(5000)));
const encoding = () => or(maybe(word("hex base64 base64url latin1 binary utf8 utf-8 ascii ucs2 utf16le buffer")));
const digest = () =>
  or(
    below(8)
      ? word("sha256 sha1 sha384 sha512 md5 SHA-256")
      : pick(...crypto.getHashes(), ...Bun.CryptoHasher.algorithms),
  );

/** It is sometimes damaged. This draws as many numbers whatever the length, which may be random. */
function risky(given) {
  const data = Buffer.from(new Uint8Array(given));
  const [how, at, bit] = [below(14), below(1e6) % data.length, below(8)];
  if (how === 0) data[at] ^= 1 << bit;
  return how === 1 ? data.subarray(0, at) : how === 2 ? Buffer.concat([data, bytes(1)]) : data;
}
function riskyWebKey(given) {
  const key = { ...given };
  while (below(3) === 0) {
    const name = pick(...Object.keys(key), word("alg use key_ops ext oth d crv"));
    const text = String(key[name]);
    const damaged = Buffer.from(text, "base64url").map((byte, n) => (n === 5 ? byte ^ 2 : byte));
    const usages = pick([], ["sign"], ["sign", "sign"], ["other"], USAGES.split(" "));
    key[name] = pick(
      undefined,
      junk(),
      text + "=",
      "AAAA" + text,
      damaged.toString("base64url", 3),
      damaged.toString("base64url"),
      usages,
      word("sig enc HS256 RS256 ES256 EdDSA P-256 X25519 oct"),
    );
    console.log("  with", name, describe(key[name]).slice(0, 40));
  }
  return key;
}

// node:crypto

const fixed = [privateKeys(0), privateKeys(1)];
const secretObject = crypto.createSecretKey(bytes(16));
const family = () => pick("RSA", "P-256", ...Object.keys(fixed[0]));
const halfOf = (key, isPrivate) => (isPrivate ? key : crypto.createPublicKey(key));
const secret = (...sizes) =>
  below(4) ? source(...sizes) : pick(crypto.createSecretKey(some(...sizes)), "k".repeat(sizes[0] ?? 5));

/** A key in any form that node:crypto takes, with other options if there are any. */
function keyArgument(name, wantsPrivate, others) {
  const isPrivate = below(10) ? wantsPrivate : !wantsPrivate;
  const key = halfOf(fixed[below(12) ? 0 : 1][name], isPrivate);
  const usual = isPrivate ? "pkcs8" : "spki";
  const type = pick(usual, name === "RSA" ? "pkcs1" : isPrivate && name.startsWith("P-") ? "sec1" : usual);
  const pem = key.export({ format: "pem", type });
  const form = word("object pem der jwk encrypted");
  console.log("  key", name, form, type, describe(others));
  if (form === "jwk") return options({ key: riskyWebKey(key.export({ format: form })), format: form, ...others });
  if (form === "der") {
    const der = risky(key.export({ format: form, type }));
    const data = pick({ key: inAnyForm(der) }, { key: der.toString("base64"), encoding: "base64" });
    return options({ ...data, format: form, type: below(9) ? type : word("pkcs1 pkcs8 spki sec1"), ...others });
  }
  if (form === "encrypted" && isPrivate) {
    const locked = key.export({ format: "pem", type, cipher: "aes-128-cbc", passphrase: "phrase" });
    return { key: locked, passphrase: pick("phrase", Buffer.from("phrase"), undefined), ...others };
  }
  const plain = form === "object" ? key : pick(pem, inAnyForm(risky(Buffer.from(pem))));
  return others
    ? options({ key: plain, format: undefined, type: undefined, passphrase: undefined, encoding: undefined, ...others })
    : or(plain);
}
const outputOptions = () =>
  options({
    format: word("pem der jwk pem der jwk raw-public raw-private"),
    type: pick("pkcs1", "pkcs8", "spki", "sec1", undefined),
    cipher: undefined,
    passphrase: undefined,
  });

/** Calls random methods. */
async function exercise(o, methods, count = 5) {
  for (let n = 0; o && n < count; n++) {
    const name = pick(...Object.keys(methods));
    const result = await attempt(
      name,
      () => methods[name](o),
      x => (x === o ? "itself" : name === "copy" ? typeof x : x),
    );
    if (name === "copy" && result) o = pick(o, result);
  }
}
const sizeOf = x => x?.byteLength ?? x?.length;

const SCENES = {
  async hash() {
    const settings = () => maybe(options({ outputLength: maybe(pick(16, 32)), encoding: encoding() }));
    const make = pick(
      () => crypto.createHash(digest(), settings()),
      () => crypto.createHmac(digest(), secret(), settings()),
    );
    await exercise(await attempt("create", make, x => typeof x), {
      update: o => o.update(input(), encoding()),
      more: o => o.update(input()),
      digest: o => o.digest(encoding()),
      copy: o => o.copy?.(settings()),
    });
    await attempt("hash", () =>
      crypto.hash(digest(), input(), below(5) ? encoding() : options({ outputEncoding: encoding() })),
    );
  },
  async cipher() {
    const name = pick(
      "aes-256-gcm",
      "aes-128-cbc",
      pick(...crypto.getCiphers(), "chacha20-poly1305", "aes128", "id-aes128-wrap", "aes-128-ccm"),
    );
    const info = await attempt(name, () => crypto.getCipherInfo(or(name), or(undefined)));
    const args = [
      or(name),
      secret(info?.keyLength ?? 32),
      info?.ivLength ? source(info.ivLength) : or(null),
      maybe(options({ authTagLength: maybe(pick(4, 11, 12, 16)), encoding: undefined })),
    ];
    const [associated, pads] = [info?.mode === "gcm" || !below(9) ? maybe(input()) : undefined, or(below(5) > 0)];
    const start = create => {
      const o = create(...args).setAutoPadding(pads);
      return associated === undefined ? o : o.setAAD(associated);
    };
    const made = await attempt("encrypt", () => {
      const o = start(crypto.createCipheriv);
      return [
        Buffer.concat([o.update(input(), encoding()), o.update(some()), o.final()]),
        info?.mode === "gcm" && o.getAuthTag(),
      ];
    });
    if (!made) return;
    await attempt("decrypt", () => {
      const [o, output] = [start(crypto.createDecipheriv), encoding()];
      if (made[1] && below(9)) o.setAuthTag(or(inAnyForm(risky(made[1]))));
      return [o.update(risky(made[0]), undefined, output), o.final(output)];
    });
    await exercise(start(pick(crypto.createCipheriv, crypto.createDecipheriv)), {
      update: o => o.update(input(), encoding(), encoding()),
      final: o => o.final(encoding()),
      setAAD: o => o.setAAD(input(), maybe(options({ encoding: encoding(), plaintextLength: maybe(3) }))),
      setAuthTag: o => o.setAuthTag?.(source(16, 12), encoding()),
      getAuthTag: o => o.getAuthTag?.(),
      setAutoPadding: o => o.setAutoPadding(or(false)),
    });
  },
  async keyObject() {
    const name = family();
    const make = pick(
      () => crypto.createPrivateKey(keyArgument(name, true)),
      () => crypto.createPublicKey(keyArgument(name, false, maybe({}))),
      () => crypto.createSecretKey(input(), encoding()),
    );
    await exercise(await attempt("create", make), {
      export: key => key.export(outputOptions()),
      usual: key => key.export(pick(undefined, { format: "jwk" })),
      locked: key =>
        sizeOf(key.export({ ...outputOptions(), cipher: or(pick(...crypto.getCiphers())), passphrase: input() })),
      equals: key => key.equals(or(pick(secretObject, halfOf(fixed[below(2)][pick(name, family())], below(2))))),
      toCryptoKey: key =>
        key.toCryptoKey(
          importParameters(algorithmFor(key.type === "secret" ? "secret" : name), name),
          or(true),
          anyUsages(),
        ),
    });
  },
  async generate() {
    const settings = options({
      modulusLength: pick(512, 100, 0),
      publicExponent: maybe(pick(3, 17, 4)),
      namedCurve: word("P-256 secp384r1 secp224r1 secp256k1"),
      paramEncoding: maybe("named"),
      publicKeyEncoding: maybe(outputOptions()),
      privateKeyEncoding: maybe(outputOptions()),
    });
    const type = or(word("rsa ec ed25519 x25519"));
    const shape = x =>
      x instanceof crypto.KeyObject || x instanceof Error || !x ? x : x.kty ? Object.keys(x) : x.constructor.name;
    await attempt(`pair ${describe([type, settings])}`, () =>
      Object.values(crypto.generateKeyPairSync(type, settings)).map(shape),
    );
    await attempt(
      "pair",
      () => withCallback(crypto.generateKeyPair, type, typeof settings === "function" ? 1 : settings),
      list => list.map(shape),
    );
    await bothWays("generateKey", or(word("aes hmac")), options({ length: pick(128, 256, 123, 7) }));
  },
  async signature() {
    const name = family();
    const settings = maybe({
      padding: maybe(pick(1, 6, 6, 3)),
      saltLength: maybe(pick(-1, -2, -3, 0, 20, 999)),
      dsaEncoding: maybe(word("der ieee-p1363")),
      context: undefined,
    });
    const [hash, data, isStream] = [name === "Ed25519" || !below(9) ? or(null) : digest(), input(), below(2)];
    const signer = keyArgument(name, true, settings);
    const sign = () => (isStream ? crypto.createSign(hash).update(data).sign(signer) : crypto.sign(hash, data, signer));
    const signature = risky((await attempt("sign", sign, Buffer.isBuffer)) ?? some(64));
    const key = keyArgument(name, false, settings);
    await attempt("verify", () => crypto.verify(hash, data, key, signature));
    await attempt("verify", () => withCallback(crypto.verify, hash, data, key, signature));
    await exercise(
      await attempt(
        "createVerify",
        () => crypto.createVerify(hash).update(data),
        x => typeof x,
      ),
      {
        verify: o => o.verify(key, signature),
        text: o => o.verify(key, signature.toString("hex"), "hex"),
        other: o => o.verify(key, input(), encoding()),
        update: o => o.update(input(), encoding()),
      },
      3,
    );
    await attempt("encoded", () => crypto.createSign(hash).update(data, encoding()).sign(fixed[0].RSA, encoding()));
  },
  async rsa() {
    const name = below(9) ? "RSA" : family();
    const settings = maybe({
      padding: maybe(pick(1, 3, 4, 6)),
      oaepHash: maybe(digest()),
      mgf1Hash: maybe(digest()),
      oaepLabel: maybe(input()),
    });
    const sealed = await attempt(
      "publicEncrypt",
      () => crypto.publicEncrypt(keyArgument(name, false, settings), input()),
      sizeOf,
    );
    // What a wrong key makes of random bytes is random.
    if (sealed && settings?.padding !== 3)
      await attempt("privateDecrypt", () => crypto.privateDecrypt({ key: fixed[0].RSA, ...settings }, sealed), sizeOf);
    await attempt("privateDecrypt", () => crypto.privateDecrypt(keyArgument(name, true, settings), source(256)));
    const signed = await attempt("privateEncrypt", () =>
      crypto.privateEncrypt(keyArgument(name, true, settings), input()),
    );
    await attempt("publicDecrypt", () =>
      crypto.publicDecrypt(keyArgument(name, false, settings), or(risky(signed ?? some(256)))),
    );
  },
  async agreement() {
    const name = family();
    const pair = options({
      privateKey: halfOf(fixed[0][name], below(9)),
      publicKey: halfOf(fixed[1][below(5) ? name : family()], below(2)),
    });
    await attempt("diffieHellman", () => crypto.diffieHellman(pair));
    await attempt("diffieHellman", () => withCallback(crypto.diffieHellman, pair));
    const curve = pick(...crypto.getCurves());
    const form = () => or(maybe(word("compressed uncompressed hybrid")));
    const point = () =>
      or(
        inAnyForm(
          risky(crypto.createECDH(curve).setPrivateKey(bytes(20)).getPublicKey(null, word("compressed uncompressed"))),
        ),
      );
    await attempt("convertKey", () => crypto.ECDH.convertKey(point(), or(curve), encoding(), encoding(), form()));
    await attempt("generateKeys", () => crypto.createECDH(curve).generateKeys(maybe("hex"), form()), sizeOf);
    await exercise(
      await attempt("createECDH", () => crypto.createECDH(or(curve)), String),
      {
        setPrivateKey: o => o.setPrivateKey(input(), encoding()),
        getPrivateKey: o => o.getPrivateKey(encoding()),
        getPublicKey: o => o.getPublicKey(encoding(), form()),
        computeSecret: o =>
          o.computeSecret(below(5) ? point() : pick(input(), Buffer.alloc(1)), encoding(), encoding()),
      },
      8,
    );
  },
  async derivation() {
    const length = () => or(pick(1, 16, 33, 100, 0));
    await bothWays("pbkdf2", input(), input(), or(pick(1, 3)), length(), digest());
    await bothWays("hkdf", digest(), secret(), input(), input(), below(9) ? length() : 255 * 32 + below(2));
    const costs = options({
      [word("N cost")]: pick(2, 16, 17, 0),
      r: maybe(1),
      blockSize: maybe(2),
      p: maybe(2),
      parallelization: undefined,
      maxmem: maybe(pick(0, 1000, 1e6)),
    });
    await bothWays("scrypt", input(), input(), length(), typeof costs === "function" ? 1 : costs);
    const parameters = {
      message: input(),
      nonce: source(16),
      parallelism: pick(1, 2),
      tagLength: length(),
      memory: pick(8, 64),
      passes: 1,
      secret: maybe(input()),
      associatedData: maybe(input()),
    };
    await bothWays("argon2", or(word("argon2d argon2i argon2id")), options(parameters));
  },
  async random() {
    await attempt("timingSafeEqual", () => pick(crypto, globalThis.crypto).timingSafeEqual(source(4), source(4)));
    const range = pick([or(1)], [or(-5), or(-4)], [3, 3], [0, 2 ** 48]).filter(x => typeof x !== "function");
    await attempt("randomInt", () => crypto.randomInt(...range), Number.isInteger);
    await attempt(
      "randomInt",
      () => withCallback(crypto.randomInt, ...range),
      list => list.map(x => typeof x),
    );
    const part = [or(below(9)), or(below(9))].slice(below(3)).filter(x => typeof x !== "function");
    await attempt(
      "randomFill",
      () => withCallback(crypto.randomFill, source(), ...part),
      list => list.map(sizeOf),
    );
    await attempt(
      "randomUUID",
      () => pick(crypto.randomUUID, crypto.randomUUIDv7)(maybe(options({ disableEntropyCache: true }))),
      sizeOf,
    );
    const form = () => or(maybe(word("hex buffer base64 base64url")));
    await attempt("version 7", () => Bun.randomUUIDv7(...[form(), or(pick(5, new Date(5)))].slice(below(3))), sizeOf);
    await attempt("version 5", () =>
      Bun.randomUUIDv5(input(), or(pick("dns", "URL", source(16), "6ba7b811-9dad-11d1-80b4-00c04fd430c8")), form()),
    );
  },

  // Bun

  async hasher() {
    const name = () => pick(digest(), or(pick(...Bun.CryptoHasher.algorithms)));
    const output = () => (below(4) ? encoding() : source(64));
    const data = () => (below(20) ? input() : new Blob([some()]));
    const One = pick(Bun.MD4, Bun.MD5, Bun.SHA1, Bun.SHA224, Bun.SHA256, Bun.SHA384, Bun.SHA512, Bun.SHA512_256);
    await attempt("hash", () => Bun.CryptoHasher.hash(name(), data(), output()));
    await attempt(One.name, () => pick(One.hash, Bun.sha)(data(), output()));
    await exercise(
      await attempt("new", () => (below(3) ? new Bun.CryptoHasher(name(), maybe(input())) : new One()), String),
      {
        update: o => o.update(data(), encoding()),
        more: o => o.update(data()),
        digest: o => o.digest(output()),
        copy: o => o.copy?.(),
        algorithm: o => o.algorithm,
        byteLength: o => o.byteLength,
      },
      7,
    );
  },
  async password() {
    const [password, algorithm] = [input(), word("bcrypt argon2id argon2i argon2d")];
    const costs = {
      algorithm: or(algorithm),
      cost: or(pick(4, 4, 3, 32)),
      timeCost: pick(1, 2, 0, 1.5, "1"),
      memoryCost: or(pick(8, 16, 7)),
    };
    const hash = await attempt(
      "hash",
      () => Bun.password[word("hash hashSync")](password, costs),
      text => text.split("$", text[1] === "2" ? 3 : 4),
    );
    const hashes = [
      hash,
      hash,
      hash?.slice(0, -3),
      hash?.replace("$", "#"),
      input(),
      "$2b$04$",
      "$argon2id$v=19$m=8,t=1,p=1$",
    ];
    await attempt("verify", () =>
      Bun.password[word("verify verifySync")](
        pick(password, input()),
        pick(...hashes),
        or(maybe(pick(algorithm, "bcrypt"))),
      ),
    );
  },
  async csrf() {
    const settings = {
      sessionId: maybe("session"),
      encoding: maybe(word("hex base64 base64url")),
      algorithm: maybe(digest()),
    };
    const token = await attempt(
      "generate",
      () =>
        Bun.CSRF.generate(or("secret"), { ...options(settings), expiresIn: pick(undefined, 1e6, 0, -1, "1", null) }),
      sizeOf,
    );
    await attempt("verify", () =>
      Bun.CSRF.verify(pick(token, token, input()), {
        ...options({ ...settings, secret: "secret" }),
        maxAge: pick(undefined, 1e6, 0, 1.5),
      }),
    );
  },

  // crypto.subtle

  async importKey() {
    const key = await importAnyKey();
    if (!key) return;
    for (let n = 0; n < 2; n++) await attempt("exportKey", () => subtle.exportKey(anyFormat(), or(key)));
    if (key.extractable) await attempt("from", () => crypto.KeyObject.from(or(key)).export({ format: "jwk" }));
  },
  async generateKey() {
    const name = pick(...Object.keys(ALGORITHMS));
    const parameters = options({
      name,
      hash: anyHash(),
      length: pick(128, 256, 100, 0, undefined),
      namedCurve: word("P-256 P-384 P-521 p-256"),
      modulusLength: pick(512, 1024, 100),
      publicExponent: pick(new Uint8Array([1, 0, 1]), Buffer.from([3]), new Uint8Array([4])),
    });
    const made = await attempt(`generateKey ${describe(parameters)}`, () =>
      subtle.generateKey(parameters, or(true), usagesFor(name)),
    );
    const key = made?.[word("privateKey publicKey")] ?? made;
    const format = anyFormat();
    const data =
      key && (await attempt(`exportKey ${describe(format)}`, () => subtle.exportKey(format, key), Object.keys));
    if (data) await attempt("importKey", () => subtle.importKey(format, data, parameters, true, key.usages));
    if (!made?.privateKey?.usages.includes("sign")) return;
    const settings = useParameters(name);
    const signature = await attempt("sign", () => subtle.sign(settings, made.privateKey, bytes(3)), sizeOf);
    await attempt("verify", () => subtle.verify(settings, made.publicKey, signature, bytes(3)));
  },
  async sign() {
    const name = word("HMAC ECDSA Ed25519 RSA-PSS RSASSA-PKCS1-v1_5");
    const [privateKey, publicKey] = await keysFor(name);
    const [parameters, data] = [useParameters(name), source()];
    const signature = await attempt(
      `sign ${name}`,
      () => subtle.sign(parameters, or(privateKey), data),
      /ECDSA|PSS/.test(name) ? sizeOf : undefined,
    );
    await attempt("verify", () => subtle.verify(parameters, or(publicKey), risky(signature ?? some()), data));
  },
  async encrypt() {
    const name = word("AES-GCM AES-CBC AES-CTR AES-CFB-8 ChaCha20-Poly1305 RSA-OAEP");
    const [privateKey, publicKey] = await keysFor(name);
    const parameters = useParameters(name);
    const sealed = await attempt(
      `encrypt ${describe(parameters)}`,
      () => subtle.encrypt(parameters, or(publicKey), source()),
      name === "RSA-OAEP" ? sizeOf : undefined,
    );
    await attempt("decrypt", () => subtle.decrypt(parameters, or(privateKey), risky(sealed ?? some())));
  },
  async derive() {
    const name = word("HKDF PBKDF2 ECDH X25519");
    const [[key], peers] = [await keysFor(name), await keysFor(name)];
    const parameters = useParameters(name, peers[below(9) ? 1 : 0]);
    await attempt(`deriveBits ${name}`, () =>
      subtle.deriveBits(parameters, or(key), or(pick(128, 256, 257, 100, 0, 1000, 1024, null))),
    );
    const target = below(9) ? algorithmFor("secret") : pick(...Object.keys(ALGORITHMS));
    const wanted = options({ name: target, hash: anyHash(), length: pick(128, 256, 100, 0, undefined) });
    const derived = await attempt(`deriveKey ${describe(wanted)}`, () =>
      subtle.deriveKey(parameters, key, wanted, or(true), usagesFor(target)),
    );
    if (derived) await attempt("exportKey", () => subtle.exportKey("raw-secret", derived));
  },
  async wrap() {
    const [name, target] = [
      word("AES-KW AES-GCM AES-CBC AES-CTR RSA-OAEP ChaCha20-Poly1305"),
      word("AES-GCM HMAC ECDSA Ed25519 HKDF"),
    ];
    const [[privateKey, publicKey], key] = [await keysFor(name), pick(...(await keysFor(target)))];
    const [parameters, format] = [useParameters(name), pick("jwk", anyFormat())];
    const wrapped = await attempt(
      `wrapKey ${describe([name, target, format])}`,
      () => subtle.wrapKey(format, or(key), or(publicKey), parameters),
      name === "RSA-OAEP" ? sizeOf : undefined,
    );
    await attempt("unwrapKey", () =>
      subtle.unwrapKey(
        format,
        risky(wrapped ?? some()),
        privateKey,
        parameters,
        options(key.algorithm),
        or(true),
        or(key.usages),
      ),
    );
  },
};
async function bothWays(name, ...args) {
  await attempt(name, () => crypto[name + "Sync"](...args));
  await attempt(name, () => withCallback(crypto[name], ...args));
}

const [SIGNS, ENCRYPTS, DERIVES] = ["sign verify", "decrypt encrypt unwrapKey wrapKey", "deriveKey deriveBits"];
const USAGES = `${SIGNS} ${ENCRYPTS} ${DERIVES}`;
/** The family of its keys, and their usages. */
const ALGORITHMS = {
  "HMAC": ["secret", SIGNS],
  "AES-GCM": ["secret", ENCRYPTS],
  "AES-CBC": ["secret", ENCRYPTS],
  "AES-CTR": ["secret", ENCRYPTS],
  "AES-CFB-8": ["secret", ENCRYPTS],
  "AES-KW": ["secret", "unwrapKey wrapKey"],
  "ChaCha20-Poly1305": ["secret", ENCRYPTS],
  "HKDF": ["secret", DERIVES],
  "PBKDF2": ["secret", DERIVES],
  "RSASSA-PKCS1-v1_5": ["RSA", SIGNS],
  "RSA-PSS": ["RSA", SIGNS],
  "RSA-OAEP": ["RSA", ENCRYPTS],
  "ECDSA": ["P-256 P-256 P-256 P-384 P-521", SIGNS],
  "ECDH": ["P-256 P-256 P-256 P-384 P-521", DERIVES],
  "Ed25519": ["Ed25519", SIGNS],
  "X25519": ["X25519", DERIVES],
  "ML-DSA-44": ["", SIGNS],
  "ML-KEM-768": ["", "decapsulateBits encapsulateBits"],
};
const algorithmFor = family => pick(...Object.keys(ALGORITHMS).filter(name => ALGORITHMS[name][0].includes(family)));
const anyHash = () => pick(or(word("SHA-1 SHA-256 sha-384 SHA-512 SHA-224 SHA3-256")), options({ name: "SHA-256" }));
const anyFormat = () => or(word("raw spki pkcs8 jwk jwk raw-secret raw-public raw-seed"));
const anyUsages = () => or(Array.from({ length: below(3) }, () => or(word(USAGES))));
const isPublicUsage = usage => /^(verify|enc|wrap)/.test(usage);
const allUsages = (name, type = "secret") =>
  ALGORITHMS[name][1].split(" ").filter(usage => type === "secret" || isPublicUsage(usage) === (type === "public"));
const usagesFor = (name, type) => (below(8) ? allUsages(name, type) : anyUsages());
const importParameters = (name, namedCurve) =>
  below(9)
    ? options({ name, hash: anyHash(), namedCurve, length: below(5) ? undefined : pick(0, 128, 250, 256) })
    : or(name);
const useParameters = (name, peer) =>
  below(15)
    ? options({
        name,
        hash: anyHash(),
        iv: source(/GCM|Cha/.test(name) ? 12 : 16),
        additionalData: maybe(source()),
        tagLength: maybe(pick(128, 96, 32, 33, 0)),
        counter: source(16),
        length: pick(64, 128, 1, 0, 129),
        label: maybe(source()),
        context: maybe(source(3, 256)),
        saltLength: pick(0, 32, 999),
        salt: source(),
        info: source(),
        iterations: pick(1, 2, 0),
        public: peer,
      })
    : or(name);

function exportOf(key, format) {
  if (format === "jwk") return key.export({ format });
  if (key.type === "secret") return key.export();
  const der = key.export({ format: "der", type: key.type === "private" ? "pkcs8" : "spki" });
  return format.startsWith("raw") ? der.subarray(-({ 91: 65, 120: 97, 158: 133 }[der.length] ?? 32)) : der;
}
function importAnyKey() {
  const from = pick("secret", family());
  const key = from === "secret" ? crypto.createSecretKey(some(16, 32)) : halfOf(fixed[0][from], below(2));
  const name = below(9) ? algorithmFor(from) : pick(...Object.keys(ALGORITHMS));
  const format = word(
    { secret: "jwk raw raw-secret", private: "jwk pkcs8", public: "jwk spki raw raw-public" }[key.type],
  );
  const data = format === "jwk" ? riskyWebKey(exportOf(key, format)) : inAnyForm(risky(exportOf(key, format)));
  const args = [
    below(9) ? format : anyFormat(),
    or(data),
    importParameters(name, below(9) ? from : family()),
    or(below(5) > 0),
    usagesFor(name, key.type),
  ];
  return attempt(`importKey ${describe([from, key.type, args[0], ...args.slice(2)])}`, () => subtle.importKey(...args));
}
/** A private and a public key, or a secret one twice. They sometimes do not fit. */
async function keysFor(wanted) {
  const name = below(15) ? wanted : algorithmFor(pick("secret", family()));
  const from = word(ALGORITHMS[name][0]);
  const parameters = { name, hash: word("SHA-1 SHA-256 SHA-512"), namedCurve: from };
  const pair = [];
  for (const isPrivate of [true, false]) {
    const key = from === "secret" ? crypto.createSecretKey(bytes(32)) : halfOf(fixed[0][from], isPrivate);
    const format = { secret: "raw-secret", private: "pkcs8", public: "spki" }[key.type];
    const usages = allUsages(name, key.type).slice(0, below(9) ? 4 : 1);
    pair.push(
      await subtle.importKey(format, exportOf(key, format), parameters, !/KDF/.test(name) && below(9) > 0, usages),
    );
  }
  return below(20) ? pair : pair.reverse();
}

for (let n = 0; n < Number(process.argv[3]); n++) {
  // Each scene has numbers of its own, so that one difference does not spread.
  state = Number(process.argv[2]) * 2654435761 + n * 40503;
  const name = pick(...Object.keys(SCENES));
  console.log(`# ${n} ${name}`);
  await SCENES[name]();
}
