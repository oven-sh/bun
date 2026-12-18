// Hashes, random numbers, keys and certificates.

import crypto from "node:crypto";
import keys from "../../system/peers/network.json";
import {
  bytes,
  call,
  chance,
  cut,
  damage,
  data,
  encoding,
  int,
  isWild,
  junk,
  log,
  main,
  odd,
  one,
  pick,
  rarely,
  some,
  steps,
  text,
  times,
  view,
  wait,
} from "./kit.js";

const algorithm = () =>
  odd(
    pick("sha256", "sha256", "sha1", "md5", "sha512", "sha384", "SHA256"),
    "sha224",
    "sha-256",
    "RSA-SHA256",
    "sha3-256",
    "sha512-256",
    "ripemd160",
    "shake128",
    "nope",
  );
const derOf = pem => Buffer.from(pem.replace(/-.*-|\s/g, ""), "base64");
const spoil = b =>
  isWild && chance(0.5) ? pick(damage(b), Buffer.from(b).fill(int(256), ...(at => [at, at + 1])(int(b.length)))) : b;
const edwards = () => ({
  key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, int(256))]),
  format: "der",
  type: "pkcs8",
});
function use(h) {
  for (let k = h ? 1 + int(4) : 0; k--;)
    one([
      () => call("update", (...a) => h.update(...a) === h, junk(data())),
      () =>
        call(
          "update",
          (...a) => h.update(...a) === h,
          pick(text(), "0aF1", "QUJD-_+/", bytes()),
          junk(odd(pick("utf8", "latin1", "base64", "utf16le", "ascii"), "hex", encoding())),
        ),
      () => h.copy && call("copy", () => h.copy().update("x").digest("hex")),
      () => isWild && call("digest", () => h.digest("hex")),
    ]);
  if (h) call("digest", (...a) => h.digest(...a), ...cut(0, encoding()));
}
const quietly = (label, f, ...args) => {
  let made;
  return (call(label, (...a) => void (made = f(...a)), ...args), made);
};
main(async () => {
  for (const _ of steps(6))
    await one({
      hash: () => use(quietly("createHash", a => crypto.createHash(a), algorithm())),
      hmac: () => use(quietly("createHmac", (...a) => crypto.createHmac(...a), algorithm(), junk(data()))),
      hasher: () =>
        use(
          quietly("CryptoHasher", (...a) => new Bun.CryptoHasher(...a), algorithm(), ...(isWild ? cut(0, data()) : [])),
        ),
      once: () => call("hash", (...a) => crypto.hash(...a), ...cut(2, algorithm(), data(), encoding())),
      subtle: () =>
        wait(
          "subtle.digest",
          (...a) => crypto.subtle.digest(...a),
          junk(pick("SHA-256", "sha-1", { name: "SHA-512" })),
          junk(pick(view(), new Uint8Array(bytes()).buffer)),
        ),
      fast: (
        key = pick(
          "wyhash",
          "crc32",
          "xxHash64",
          "xxHash32",
          "xxHash3",
          "adler32",
          "cityHash64",
          "murmur32v3",
          "rapidhash",
        ),
      ) => call(key, (...a) => Bun.hash[key](...a), ...cut(1, data(), pick(0, 7, 2 ** 32 + 5, 2n ** 63n + 1n, -1))),
      usual: () =>
        call(
          "Bun.hash",
          (...a) => Bun.hash(...a),
          ...cut(1, pick(data(), new Uint8Array(bytes()).buffer), pick(7, 2 ** 53, 9n, -2n)),
        ),
      equal: (b = bytes(8)) =>
        call(
          "timingSafeEqual",
          (x, y) => crypto.timingSafeEqual(x, y),
          junk(view(b)),
          view(odd(pick(b, Buffer.alloc(b.length)), bytes(3))),
        ),
      random: () => call("randomBytes", n => crypto.randomBytes(n).length, junk(int(70000))),
      integer: (n = int(99) - 50) =>
        call(
          "randomInt",
          (a, b) => (x => x >= a && x < b)(crypto.randomInt(a, b)),
          junk(n),
          junk(n + odd(1 + int(3), 0, 2 ** 48)),
        ),
      fill: (b = new Uint8Array(64)) =>
        call(
          "randomFillSync",
          (C, ...a) => (
            crypto.randomFillSync(new C(b.buffer, 8, 48 / C.BYTES_PER_ELEMENT), ...a.map(n => n / C.BYTES_PER_ELEMENT)),
            times(8, k => +b.subarray(8 * k, 8 * k + 8).some(Boolean))
          ),
          pick(Uint8Array, Uint32Array),
          ...[8 * int(4), 8 * odd(int(3), 9)].slice(0, int(3)),
        ),
      values: () =>
        call(
          "getRandomValues",
          x => globalThis.crypto.getRandomValues(x) === x,
          odd(
            new Uint16Array(int(9)),
            new Float32Array(1),
            new Uint8Array(65537),
            new DataView(new ArrayBuffer(1)),
            [],
          ),
        ),
      scrypt: () =>
        call("scryptSync", (...a) => crypto.scryptSync(...a), junk(data()), junk(data()), odd(int(40), -1, 1.5), {
          N: odd(16, 3, 1),
          ...some({ r: 2, p: 2, maxmem: odd(1e6, 9) }),
        }),
      pbkdf2: () =>
        isWild &&
        call("pbkdf2Sync", (...a) => crypto.pbkdf2Sync(...a), data(), data(), odd(2, 0), int(40), algorithm()),
      sign(isRSA = chance(0.4), message = bytes()) {
        const key = quietly(
          "createPrivateKey",
          k => crypto.createPrivateKey(k),
          isRSA ? pick(keys.key, spoil(Buffer.from(keys.key))) : (k => ({ ...k, key: spoil(k.key) }))(edwards()),
        );
        const open = key && quietly("createPublicKey", () => crypto.createPublicKey(key));
        if (!open) return;
        log("key", key.type, open.type, open.asymmetricKeyType);
        call("export", o => open.export(o), {
          type: odd("spki", "pkcs1", "pkcs8"),
          format: odd(pick("pem", "der"), "jwk"),
        });
        const name = odd(isRSA ? pick("sha256", "RSA-SHA256", "sha512") : null, null, "sha1", "md5");
        const signature = quietly(
          "sign",
          (a, m) => crypto.sign(a, m, odd(key, open, { key, padding: 6 })),
          name,
          view(message),
        );
        if (signature)
          call("verify", () =>
            crypto.verify(
              name,
              view(spoil(message)),
              pick(open, key),
              view(odd(signature, signature.subarray(1), Buffer.concat([signature, Buffer.alloc(1)]))),
            ),
          );
      },
      certificate(pem = pick(keys.leaf, keys.middle, keys.root)) {
        const c = quietly(
          "X509Certificate",
          x => new crypto.X509Certificate(x),
          pick(pem, spoil(Buffer.from(pem)), spoil(derOf(pem)), spoil(derOf(pem))),
        );
        if (!c) return;
        for (const key of [
          "subject",
          "issuer",
          "subjectAltName",
          "validFrom",
          "validTo",
          "fingerprint256",
          "serialNumber",
          "ca",
          "raw",
          "keyUsage",
        ])
          call(key, () => c[key]);
        const other = new crypto.X509Certificate(pick(keys.middle, keys.root));
        call("issued", () => [c.checkIssued(other), c.verify(other.publicKey), `${c}`]);
      },
    });
});
