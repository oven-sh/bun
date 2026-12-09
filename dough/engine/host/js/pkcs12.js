"use strict";
// PKCS #12 (RFC 7292)
const { Cipher, pbkdf2Sync } = require("internal/crypto-basics").natives;
const { createHash, createHmac, createPrivateKey, timingSafeEqual } = require("crypto");
const { idOf, X509Certificate } = require("internal/certificates");

const PKCS = "1.2.840.113549.1.", NIST = "2.16.840.1.101.3.4.";
const DIGESTS = { "1.3.14.3.2.26": "sha1", [NIST + "2.1"]: "sha256", [NIST + "2.2"]: "sha384", [NIST + "2.3"]: "sha512", [NIST + "2.4"]: "sha224" };
const MACS = { 7: "sha1", 8: "sha224", 9: "sha256", 10: "sha384", 11: "sha512" };
const OLD_SCHEMES = { __proto__: null, 1: ["rc4", 16, 0], 3: ["des-ede3-cbc", 24, 8], 6: ["rc2-40-cbc", 5, 8] };
const CIPHERS = {
  __proto__: null,
  [NIST + "1.2"]: ["aes-128-cbc", 16], [NIST + "1.22"]: ["aes-192-cbc", 24], [NIST + "1.42"]: ["aes-256-cbc", 32],
  "1.2.840.113549.3.7": ["des-ede3-cbc", 24], "1.3.14.3.2.7": ["des-cbc", 8], "1.2.840.113549.3.2": ["rc2-cbc", 16],
};
const MOST_ROUNDS = 100_000_000;

function check(holds) {
  if (!holds) throw new Error();
}

/** The elements of BER that follow each other, up to the mark of the end if there is to be one */
function elements(bytes, depth = 0, isMarked = false) {
  check(depth < 64);
  const all = [];
  let at = 0;
  while (isMarked ? bytes[at] !== 0 || bytes[at + 1] !== 0 : at < bytes.length) {
    const [tag, first] = [bytes[at], bytes[at + 1]], extra = first > 128 ? first - 128 : 0, start = at + 2 + extra;
    check(extra <= 4 && start <= bytes.length && (first !== 128 || tag & 32));
    const length = first === 128 ? elements(bytes.subarray(start), depth + 1, true).length : extra ? bytes.readUIntBE(at + 2, extra) : first;
    check(start + length <= bytes.length);
    all.push({ tag, body: bytes.subarray(start, start + length), depth });
    at = start + length + (first === 128 ? 2 : 0);
  }
  return isMarked ? bytes.subarray(0, at) : all;
}
const inside = e => elements(e.body, e.depth + 1);
const octets = e => (e.tag & 32 ? Buffer.concat(inside(e).map(octets)) : e.body);
const listIn = bytes => inside(elements(bytes)[0]);

function rounds(e) {
  check(e.tag === 2 && e.body.length <= 4);
  const n = e.body.readUIntBE(0, e.body.length);
  check(n > 0 && n <= MOST_ROUNDS);
  return n;
}

/** Appendix B.2 */
function stretched(digest, password, salt, purpose, count, length) {
  const block = digest === "sha384" || digest === "sha512" ? 128 : 64;
  const filled = bytes => Buffer.alloc(Math.ceil(bytes.length / block) * block, bytes.length ? bytes : 0);
  const input = Buffer.concat([filled(salt), filled(password)]), parts = [];
  for (let made = 0; made < length; made += parts.at(-1).length) {
    let part = createHash(digest).update(Buffer.alloc(block, purpose)).update(input).digest();
    for (let i = 1; i < count; i++) part = createHash(digest).update(part).digest();
    parts.push(part);
    const step = Buffer.alloc(block, part);
    for (let at = 0; at < input.length; at += block) {
      for (let i = block - 1, carry = 1; i >= 0; i--) {
        carry += input[at + i] + step[i];
        input[at + i] = carry;
        carry >>= 8;
      }
    }
  }
  return Buffer.concat(parts).subarray(0, length);
}

function decrypted(algorithm, text, password) {
  const [scheme, parameters] = inside(algorithm), id = idOf(scheme);
  let name, key, iv;
  if (id === PKCS + "5.13") {
    const [[stretch, how], [cipher, start]] = inside(parameters).map(inside), [salt, count, ...rest] = inside(how);
    check(idOf(stretch) === PKCS + "5.12");
    const mac = rest.at(-1)?.tag === 48 ? MACS[idOf(inside(rest.at(-1))[0]).replace("1.2.840.113549.2.", "")] : "sha1";
    [name, key] = CIPHERS[idOf(cipher)];
    key = pbkdf2Sync(password.plain, salt.body, rounds(count), key, mac);
    iv = start.tag === 48 ? inside(start).at(-1).body : start.body;
  } else {
    const [salt, count] = inside(parameters);
    [name, key, iv] = OLD_SCHEMES[id.replace(PKCS + "12.1.", "")];
    key = stretched("sha1", password.wide, salt.body, 1, rounds(count), key);
    iv = stretched("sha1", password.wide, salt.body, 2, rounds(count), iv);
  }
  const c = new Cipher(true, name, key, iv);
  return Buffer.concat([c.update(text), c.final()]);
}

function read(bytes, passphrase) {
  const [version, safe, seal] = listIn(bytes), [type, wrapped] = inside(safe);
  check(version.tag === 2 && version.body.at(-1) >= 3 && idOf(type) === PKCS + "7.1");
  const contents = octets(inside(wrapped)[0]);
  const [[algorithm, expected], salt, count] = [inside(inside(seal)[0]), ...inside(seal).slice(1)], digest = DIGESTS[idOf(inside(algorithm)[0])];
  const isSealedWith = wide =>
    timingSafeEqual(createHmac(digest, stretched(digest, wide, salt.body, 3, count ? rounds(count) : 1, expected.body.length)).update(contents).digest(), expected.body);
  const wide = [Buffer.from(passphrase + "\0", "utf16le").swap16(), ...(passphrase ? [] : [Buffer.alloc(0)])].find(isSealedWith);
  check(wide);
  const password = { wide, plain: Buffer.from(passphrase) }, found = { key: undefined, certificates: [] };
  for (const [kind, holder] of listIn(contents).map(inside)) {
    const isPlain = idOf(kind) === PKCS + "7.1";
    if (!isPlain && idOf(kind) !== PKCS + "7.6") continue;
    const inner = inside(holder)[0], sealed = isPlain ? [] : inside(inside(inner)[1]);
    for (const [bag, value] of listIn(isPlain ? octets(inner) : decrypted(sealed[1], octets(sealed[2]), password)).map(inside)) {
      const what = idOf(bag).replace(PKCS + "12.10.1.", ""), parts = inside(inside(value)[0]);
      if (what === "1" || what === "2") {
        check(!found.key);
        found.key = createPrivateKey({ __proto__: null, key: what === "1" ? value.body : decrypted(parts[0], octets(parts[1]), password), format: "der", type: "pkcs8" });
      } else if (what === "3" && idOf(parts[0]) === PKCS + "9.22.1") found.certificates.push(new X509Certificate(octets(inside(parts[1])[0])));
    }
  }
  return found;
}

exports.parse = (pfx, passphrase) => {
  if (pfx === undefined || pfx?.byteLength === 0) throw new Error("PFX certificate argument is mandatory");
  passphrase = `${passphrase ?? ""}`.split("\0")[0];
  const bytes = ArrayBuffer.isView(pfx) ? Buffer.from(pfx.buffer, pfx.byteOffset, pfx.byteLength) : Buffer.from(require("util").types.isAnyArrayBuffer(pfx) ? pfx : `${pfx}`);
  if (bytes.length === 0) throw new Error("PFX certificate argument is mandatory");
  if (bytes.length > 256 * 1024) throw new Error("Unable to load PFX certificate");
  let found;
  try {
    found = read(bytes, passphrase);
  } catch {
    throw new Error("PFX MAC verification failed - is the passphrase correct?");
  }
  const { key, certificates } = found;
  if (!key) throw new Error("Unable to load private key from PFX data");
  const own = certificates.findLast(c => c.checkPrivateKey(key)), others = certificates.filter(c => c !== own);
  if (!own) throw new Error("Unable to load certificate from PFX data");
  const result = { key: key.export({ __proto__: null, format: "pem", type: "pkcs8" }), cert: own.toString() };
  if (others.length) result.ca = others.join("");
  return result;
};
