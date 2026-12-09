"use strict";
// KeyObject, and the forms that keys come in. A key is { type, kind, native } or, if it is only kept, { type, kind, parameters, value }. A secret key is { type, bytes }.
const errors = require("internal/errors");
const { elements, inside, idOf, blocksOf, badPem, holdsCertificate, isForPem, lockIn, withoutMark } = require("internal/certificates");
const { fail, reported, stacked, limited, bytesOf, viewOf, isBytes, after, later, cipherNamed, digestNamed, natives: basics } = require("internal/crypto-basics");
const { maker, expectFunction, expectInteger, expectObject, expectString, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } = errors;

const incompatible = maker("ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS", Error, (what, why) => (what ? `The selected key encoding ${what} ${why}.` : "The selected key encoding is incompatible with the key type"));
const wrongType = maker("ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE", TypeError, (type, wanted) => `Invalid key object type ${type}, expected ${wanted}.`);
const badJwk = maker("ERR_CRYPTO_INVALID_JWK", TypeError, text => text);
const badCurve = maker("ERR_CRYPTO_INVALID_CURVE", TypeError, "Invalid EC curve name");
const unsupported = () => reported(6, 128, "UNSUPPORTED_ALGORITHM");
const unreadable = () => reported(6, 102, "DECODE_ERROR");
const FAULTS = { __proto__: null, BUFFER_TOO_SMALL: 100, INVALID_COMPRESSED_POINT: 107, INVALID_ENCODING: 109, INVALID_FORM: 111, INVALID_PRIVATE_KEY: 113 };
Object.assign(FAULTS, { POINT_IS_NOT_ON_CURVE: 120, DECODE_ERROR: 128, GROUP_MISMATCH: 130, INVALID_SCALAR: 133 });
/** The last has been reported first. */
const piled = (...all) => Object.assign(all.pop(), { later: all });
const laterThan = e => binding.option(e, "later") ?? [];

function refused(form, kind) {
  const why = binding.faultOfKey();
  if (why === "unknown") return unsupported();
  const badEncoding = () => reported(4, 100, "BAD_ENCODING");
  if (form === "PRIVATE KEY" && kind === "rsa" && why !== "around") return piled(unreadable(), badEncoding(), badEncoding());
  if (kind !== "ec" || why === "around" || (why === "malformed" && form === "PUBLIC KEY")) return unreadable();
  const faults = why.replace("malformed", "DECODE_ERROR").split(" ");
  const all = faults.map(one => (one in FAULTS ? reported(15, FAULTS[one], one) : reported(3, 102, one)));
  return form === "PUBLIC KEY" ? piled(...all) : piled(unreadable(), ...all);
}

let scraps;
const scrap = bytes => (scraps?.push(bytes), bytes);

/** What `work` makes on its way is wiped. */
const tidy = work => (a, b, c, d) => {
  const outer = scraps;
  let made;
  scraps = [];
  try {
    return (made = work(a, b, c, d));
  } finally {
    for (const it of scraps) if (it !== made) it.fill(0);
    scraps = outer;
  }
};

// -- DER --

const ZEROS = [0, 1, 2, 3, 4].map(n => Buffer.alloc(n));

function der(tag, ...parts) {
  let n = 0;
  for (const part of parts) n += part.length;
  const more = n < 128 ? 0 : n < 256 ? 1 : 2, all = scrap(Buffer.concat([ZEROS[2 + more], ...parts]));
  all[0] = tag;
  all[1] = 128 + more;
  if (more === 2) all[2] = n >> 8;
  all[1 + more] = n;
  return all;
}
const first = bytes => elements(bytes, 1)[0];

function stripped(bytes) {
  let at = 0;
  while (at + 1 < bytes.length && bytes[at] === 0) at++;
  return bytes.subarray(at);
}
const integer = bytes => (n => der(2, ZEROS[n[0] >> 7], n))(stripped(bytes));
const small = n => integer(Buffer.from([n >>> 24, n >> 16, n >> 8, n]));
const id = text => der(6, Buffer.from(text, "hex"));
const bits = bytes => der(3, ZEROS[1], bytes);
const toBig = bytes => BigInt("0x0" + viewOf(bytes).toString("hex"));
const fromBig = (n, size = Math.ceil(n.toString(16).length / 2)) => Buffer.from(n.toString(16).padStart(2 * size, "0"), "hex");
const bitsIn = bytes => (n => Math.max(n.length * 8 + 24 - Math.clz32(n[0]), 1))(stripped(bytes));

const KINDS = [undefined, "rsa", "ec", "ed25519", "x25519", "ml-dsa-44", "ml-dsa-65", "ml-dsa-87", "ml-kem-768", "ml-kem-1024"];
const hasSeed = kind => KINDS.indexOf(kind) > 4;
const IDS = { __proto__: null, rsa: "2a864886f70d010101", ec: "2a8648ce3d0201", ed25519: "2b6570", x25519: "2b656e", dsa: "2a8648ce380401", dh: "2a864886f70d010301" };
for (const [i, end] of ["0311", "0312", "0313", "0402", "0403"].entries()) IDS[KINDS[5 + i]] = "60864801650304" + end;
const KINDS_BY_ID = new Map(Object.entries(IDS).map(([kind, hex]) => [hex, kind]));
const CURVES = { __proto__: null, 224: ["secp224r1", "2b81040021"], 256: ["prime256v1", "2a8648ce3d030107"], 384: ["secp384r1", "2b81040022"], 521: ["secp521r1", "2b81040023"] };
const CURVES_BY_NAME = new Map(Object.entries(CURVES).flatMap(([size, [name]]) => [[name, +size], [`P-${size}`, +size]]));
const curveNamed = name => CURVES_BY_NAME.get(name);

/** It has a number, but nothing is done on it. */
const isOtherCurve = name => /^(sec[pt]\d{3}[kr][12]|prime(192|239)v[1-3]|c2[ptno]nb\d{3}[vwr]\d|brainpoolP\d{3}[rt]1|wap-wsg-idm-ecid-wtls\d+|Oakley-EC2N-[34])$/.test(name);

class Native {
  lacksPoint = false;
  pointAsRead;
  bytes;
  parameters;
  #parts;

  constructor(type, native) {
    const both = binding.kindAndCurve(native);
    this.type = type;
    this.kind = KINDS[both & 255];
    this.curve = both >> 8;
    this.native = native;
  }

  get point() {
    return (this.#parts ??= binding.publicParts(this.native))[0];
  }

  get exponent() {
    return (this.#parts ??= binding.publicParts(this.native))[1];
  }
}
const fromNative = (type, native) => new Native(type, native);
const secretKey = bytes => ({ __proto__: null, type: "secret", bytes });

function publicHalf(key) {
  if (key.type === "public") return key;
  if (key.native) return fromNative("public", binding.publicHalf(key.native));
  const numbers = inside(key.parameters).map(e => stripped(e.body));
  return { __proto__: null, ...key, type: "public", value: stripped(binding.power(numbers[key.kind === "dsa" ? 2 : 1], key.value, numbers[0])) };
}

const algorithms = { __proto__: null };

function algorithmOf({ kind, curve, parameters }) {
  if (kind === "rsa") return (algorithms.rsa ??= new Uint8Array(der(48, id(IDS.rsa), der(5))));
  if (kind === "ec") return (algorithms[curve] ??= new Uint8Array(der(48, id(IDS.ec), id(CURVES[curve][1]))));
  return parameters ? der(48, id(IDS[kind]), parameters.whole) : (algorithms[kind] ??= new Uint8Array(der(48, id(IDS[kind]))));
}

const derOf = tidy((key, type) => {
  if (key.type === "public") {
    const inner = key.kind === "rsa" ? der(48, integer(key.point), integer(key.exponent)) : key.native ? key.point : integer(key.value);
    return type === "pkcs1" ? inner : der(48, algorithmOf(key), bits(inner));
  }
  const secret = key.native ? scrap(binding.secretPart(key.native)) : integer(key.value);
  const point = () => (key.lacksPoint ? Buffer.alloc(0) : der(0xa1, bits(key.pointAsRead ?? key.point)));
  const sec1 = named => der(48, small(1), der(4, secret), named, point());
  if (type === "sec1") return sec1(der(0xa0, id(CURVES[key.curve][1])));
  if (type === "pkcs1") return secret;
  return der(48, small(0), algorithmOf(key), der(4, key.kind === "ec" ? sec1(Buffer.alloc(0)) : key.kind.endsWith("25519") ? der(4, secret) : hasSeed(key.kind) ? der(0x80, secret) : secret));
});

const onlyKept = (type, kind, parameters, value) => ({ __proto__: null, type, kind, parameters: parameters && elements(Buffer.from(parameters))[0], value: Buffer.from(stripped(value)) });

/** `form` is as in the labels of PEM. */
function fromDer(form, bytes) {
  const known = form.endsWith("PUBLIC KEY") && binding.readPublicKey(bytes, form === "RSA PUBLIC KEY");
  if (known) return fromNative("public", known);
  const type = form.endsWith("PRIVATE KEY") ? "private" : "public";
  const { whole } = first(bytes), parts = inside(first(whole));
  let kind;
  if (form === "CERTIFICATE") return fromDer("PUBLIC KEY", inside(parts[0])[inside(parts[0])[0].tag === 0xa0 ? 6 : 5].whole);
  if (form === "DSA PRIVATE KEY") return onlyKept(type, "dsa", der(48, ...parts.slice(1, 4).map(e => e.whole)), parts[5].body);
  if (form === "PRIVATE KEY" || form === "PUBLIC KEY") {
    const [which, parameters, more] = inside(parts[type === "private" ? 1 : 0]);
    if (type === "private" && more) throw reported(12, 109, "DECODE_ERROR");
    const isLong = type === "private" && parts.length > (parts.at(3)?.tag === 0xa0 ? 4 : 3) && parts[0].body[0] === 0;
    if (isLong) throw reported(12, 168, "SEQUENCE_LENGTH_MISMATCH");
    kind = KINDS_BY_ID.get(which.body.hexSlice());
    const isOther = kind === "ec" && parameters?.tag === 6 && !Object.values(CURVES).some(c => c[1] === parameters.body.hexSlice());
    if (!kind || isOther || kind === "dh") throw unsupported();
    if (kind === "ec" && type === "public" && parameters?.tag !== 6) throw piled(unreadable(), reported(15, 128, "DECODE_ERROR"));
    if (type === "private" && hasSeed(kind) && parts[2].body[0] !== 0x80) throw reported(6, 139, "PRIVATE_KEY_WAS_NOT_SEED");
    if (kind === "dsa") return onlyKept(type, kind, parameters?.whole, elements(type === "private" ? parts[2].body : parts[1].body.subarray(1))[0].body);
  }
  const native = type === "private" ? binding.readPrivateKey(whole) : binding.readPublicKey(whole, form === "RSA PUBLIC KEY");
  if (!native) throw refused(form, kind);
  const key = fromNative(type, native);
  if (key.kind !== "ec" || type === "public") return key;
  const point = (form === "PRIVATE KEY" ? inside(first(parts[2].body)) : parts).find(e => e.tag === 0xa1);
  key.lacksPoint = !point;
  key.pointAsRead = point && Buffer.from(first(point.body).body.subarray(1));
  return key;
}

// -- under a passphrase --

const PBES2 = "2a864886f70d01050d", PBKDF2 = "2a864886f70d01050c";
const MACS = { "1.2.840.113549.2.7": "sha1", "1.2.840.113549.2.8": "sha224", "1.2.840.113549.2.9": "sha256", "1.2.840.113549.2.10": "sha384", "1.2.840.113549.2.11": "sha512" };
const WRAPPERS = { __proto__: null, "aes-128-cbc": "608648016503040102", "aes-192-cbc": "608648016503040116", "aes-256-cbc": "60864801650304012a", "des-ede3-cbc": "2a864886f70d0307", "rc2-cbc": "2a864886f70d0302", "des-cbc": "2b0e030207" };

function ciphered(decrypts, name, key, iv, data) {
  const c = new basics.Cipher(decrypts, name, scrap(key), iv);
  return scrap(Buffer.concat([scrap(c.update(data)), scrap(c.final())]));
}

function required(passphrase) {
  if (passphrase === undefined) throw maker("ERR_MISSING_PASSPHRASE", TypeError, "Passphrase required for encrypted key")();
  return passphrase;
}

function unlockPkcs8(bytes, passphrase) {
  const [algorithm, text] = inside(elements(bytes)[0]);
  const [scheme, parameters] = inside(algorithm);
  required(passphrase);
  if (scheme.body.toString("hex") !== PBES2) throw unsupported();
  const [[stretch, how], [cipher, iv]] = inside(parameters).map(inside);
  const name = Object.keys(WRAPPERS).find(n => WRAPPERS[n] === cipher.body.toString("hex"));
  const [salt, count, ...rest] = inside(how);
  const mac = rest.at(-1)?.tag === 48 ? MACS[idOf(inside(rest.at(-1))[0])] : "sha1";
  if (stretch.body.toString("hex") !== PBKDF2 || !name || !mac) throw unsupported();
  return ciphered(true, name, basics.pbkdf2Sync(passphrase, salt.body, Number(toBig(count.body)), cipherNamed(name).keyLength, mac), iv.body, text.body);
}

function lockPkcs8(bytes, { name, keyLength, ivLength }, passphrase) {
  if (!WRAPPERS[name] || name === "des-cbc") throw reported(19, 127, "UNSUPPORTED_CIPHER");
  const [salt, iv] = [basics.randomBytes(16), basics.randomBytes(ivLength)];
  const stretch = der(48, id(PBKDF2), der(48, der(4, salt), small(2048), name === "rc2-cbc" ? small(keyLength) : Buffer.alloc(0), der(48, id("2a864886f70d0209"), der(5))));
  const text = ciphered(false, name, basics.pbkdf2Sync(passphrase, salt, 2048, keyLength, "sha256"), iv, bytes);
  return der(48, der(48, id(PBES2), der(48, stretch, der(48, id(WRAPPERS[name]), der(4, iv)))), der(4, text));
}

function oldKeyFrom(passphrase, iv, length) {
  const parts = [Buffer.alloc(0)];
  while (16 * (parts.length - 1) < length) parts.push(scrap(binding.digest(digestNamed("md5"), scrap(Buffer.concat([parts.at(-1), passphrase, iv.subarray(0, 8)])), -1)));
  return Buffer.concat(parts, length);
}

// -- PEM --

function inLines(text) {
  let all = "";
  for (let at = 0; at < text.length; at += 64) all += text.slice(at, at + 64) + "\n";
  return all;
}
const pem = (label, bytes, head = "") => `-----BEGIN ${label}-----\n${head}${inLines(bytes.base64Slice())}-----END ${label}-----\n`;

const laterInPkcs8 = e => (binding.option(e, "later") || binding.option(e, "library") === "public key routines" ? [reported(19, 104, "DECODE_ERROR"), ...laterThan(e)] : []);

/** What is wrong inside PEM is followed by a report of what has read it. */
function wrapped(label, work) {
  try {
    return work();
  } catch (e) {
    if (binding.option(e, "code") === "ERR_MISSING_PASSPHRASE") throw e;
    const isTold = binding.option(e, "library") && (label === "PRIVATE KEY" || binding.option(e, "library") !== "ASN.1 encoding routines");
    const inner = isTold ? e : label === "PRIVATE KEY" ? reported(12, 109, "DECODE_ERROR") : unreadable();
    if (!label.endsWith("PRIVATE KEY")) throw stacked(inner, reported(9, 110, "NO_START_LINE"), ...laterThan(inner));
    throw stacked(inner, reported(9, 12, "ASN.1 encoding routines"), ...(label === "PRIVATE KEY" ? laterInPkcs8(inner) : laterThan(inner)));
  }
}

function fromPem(text, isPrivate, passphrase) {
  const { all, trouble } = blocksOf(withoutMark(text), isPrivate ? "PRIVATE KEY" : "");
  for (const block of all) scrap(block.bytes);
  const open = [b => b.label === "PUBLIC KEY", b => b.label === "RSA PUBLIC KEY", holdsCertificate].map(is => all.find(is)).find(b => b?.head === "");
  const found = open ?? all.find(b => /^(ENCRYPTED |RSA |EC |DSA )?PRIVATE KEY$/.test(b.label));
  if (!found) throw badPem(trouble || "NO_START_LINE");
  const { label, head } = found, lock = head && lockIn(head);
  let { bytes } = found;
  if (passphrase?.length > 1024 && (head || label.startsWith("ENC"))) throw badPem("BAD_PASSWORD_READ");
  if (label === "ENCRYPTED PRIVATE KEY") return wrapped(label, () => fromDer("PRIVATE KEY", unlockPkcs8(bytes, passphrase)));
  try {
    if (lock) bytes = ciphered(true, lock.name, oldKeyFrom(required(passphrase), lock.iv, lock.keyLength), lock.iv, bytes);
  } catch (e) {
    throw binding.option(e, "library") ? stacked(e, reported(9, 101, "BAD_DECRYPT")) : e;
  }
  return wrapped(label, () => fromDer(label.replace(/.* (?=CERTIFICATE)/, ""), bytes));
}

const read = tidy((given, encoding, isPrivate, { format, type, passphrase, ownsPassphrase }) => {
  const known = !isPrivate && format === "pem" && typeof given === "string" && encoding === undefined && binding.readPublicPem(given);
  if (known) return fromNative("public", known);
  const bytes = bytesOf(given, "key", encoding);
  if (typeof given === "string") scrap(bytes);
  if (ownsPassphrase) scrap(passphrase);
  try {
    if (format === "pem") return fromPem(bytes, isPrivate, passphrase);
    if (type !== "pkcs1" && type !== "pkcs8") return fromDer(type === "sec1" ? "EC PRIVATE KEY" : "PUBLIC KEY", bytes);
    const parts = inside(first(bytes));
    if (type === "pkcs1") return fromDer(isPrivate || parts.length > 2 ? "RSA PRIVATE KEY" : "RSA PUBLIC KEY", bytes);
    return fromDer("PRIVATE KEY", parts[0].tag === 48 ? unlockPkcs8(bytes, passphrase) : bytes);
  } catch (e) {
    if (Object.hasOwn(e, "opensslErrorStack") || binding.option(e, "code") === "ERR_MISSING_PASSPHRASE") throw e;
    if (type === "pkcs8" && format === "der" && binding.option(e, "library")) throw stacked(e, ...laterInPkcs8(e));
    if (isPrivate || format === "pem" || /pkcs8|sec1/.test(type)) throw stacked(binding.option(e, "library") ? e : reported(12, 109, "DECODE_ERROR"));
    const inner = binding.option(e, "later") || binding.option(e, "library") === "public key routines" ? e : type === "pkcs1" ? reported(4, 100, "BAD_ENCODING") : unreadable();
    throw Object.assign(stacked(inner, ...laterThan(inner)), { message: "Failed to read asymmetric key" });
  }
});

const written = tidy((key, { format, type, cipher, passphrase, ownsPassphrase, form }) => {
  if (ownsPassphrase) scrap(passphrase);
  if (format === "jwk") return jwkOf(key);
  if (format.startsWith("raw")) return rawOf(key, format, form);
  if (key.kind === "dh") throw unsupported();
  let bytes = scrap(derOf(key, type));
  const label = { pkcs1: "RSA ", sec1: "EC ", pkcs8: cipher ? "ENCRYPTED " : "", spki: "" }[type] + key.type.toUpperCase() + " KEY";
  if (cipher && type === "pkcs8") bytes = lockPkcs8(bytes, cipher, passphrase);
  if (format === "der") return bytes;
  if (!cipher || type === "pkcs8") return pem(label, bytes);
  if (!isForPem(cipher)) throw reported(9, 113, "UNSUPPORTED_CIPHER");
  const iv = basics.randomBytes(cipher.ivLength);
  const head = `Proc-Type: 4,ENCRYPTED\nDEK-Info: ${cipher.name.toUpperCase()},${iv.toString("hex").toUpperCase()}\n\n`;
  return pem(label, ciphered(false, cipher.name, oldKeyFrom(passphrase, iv, cipher.keyLength), iv, bytes), head);
});

// -- JWK, and bare keys --

const url = bytes => bytes.toString("base64url");
const RSA_PARTS = ["n", "e", "d", "p", "q", "dp", "dq", "qi"];

const jwkOf = tidy(key => {
  if (key.type === "secret") return { kty: "oct", k: url(key.bytes) };
  if (!key.native) throw maker("ERR_CRYPTO_JWK_UNSUPPORTED_KEY_TYPE", Error, "Unsupported JWK Key Type.")();
  const secret = key.type === "private" && scrap(binding.secretPart(key.native));
  if (key.kind === "rsa") {
    const numbers = secret ? inside(elements(secret)[0]).slice(1, 9).map(e => stripped(e.body)) : [key.point, key.exponent];
    return { kty: "RSA", ...Object.fromEntries(numbers.map((n, i) => [RSA_PARTS[i], url(n)])) };
  }
  if (hasSeed(key.kind)) return { kty: "AKP", alg: key.kind.toUpperCase(), pub: url(key.point), ...(secret && { priv: url(secret) }) };
  if (key.kind !== "ec") return { kty: "OKP", crv: key.kind === "x25519" ? "X25519" : "Ed25519", x: url(key.point), ...(secret && { d: url(secret) }) };
  if (key.curve === 224) throw maker("ERR_CRYPTO_JWK_UNSUPPORTED_CURVE", Error, "Unsupported JWK EC curve: secp224r1.")();
  const size = key.point.length >> 1;
  return { kty: "EC", x: url(key.point.subarray(1, 1 + size)), y: url(key.point.subarray(1 + size)), crv: `P-${key.curve}`, ...(secret && { d: url(secret) }) };
});

exports.fromWholeDer = (type, bytes) => {
  const key = fromDer(type.toUpperCase() + " KEY", bytes);
  if (key.kind !== "rsa" && first(bytes).whole.length !== bytes.length) throw unreadable();
  return key;
};
exports.hasOnlyExpandedKey = pkcs8 => inside(elements(pkcs8)[0])[2].body[0] === 4;

const compressed = point => Buffer.concat([Buffer.of(2 + (point.at(-1) & 1)), point.subarray(1, 1 + (point.length >> 1))]);

function rawOf(key, format, form) {
  const isSecret = format !== "raw-public";
  if (!key.native || key.kind === "rsa" || (isSecret && (key.type !== "private" || hasSeed(key.kind) !== (format === "raw-seed")))) throw incompatible();
  return isSecret ? binding.secretPart(key.native) : form === "compressed" ? compressed(key.point) : Buffer.from(key.point);
}

/** Null if it is none */
const fromRaw = tidy((type, kind, curve, bytes) => {
  const algorithm = algorithmOf({ kind, curve, parameters: undefined });
  if (type === "private" && kind === "ec") return (native => native && fromNative(type, native))(binding.keyOnCurve(curve, bytes));
  const native = type === "private" ? binding.readPrivateKey(der(48, small(0), algorithm, der(4, der(hasSeed(kind) ? 0x80 : 4, bytes)))) : binding.readPublicKey(der(48, algorithm, bits(bytes)), false);
  return native && fromNative(type, native);
});

const fromJwk = tidy((jwk, isPrivate) => {
  if (typeof jwk.kty !== "string") throw badJwk("Invalid JWK format");
  errors.expectOneOf(jwk.kty, "key.kty", ["RSA", "EC", "OKP", "AKP"]);
  const invalid = () => badJwk(`Invalid JWK ${jwk.kty} key`);
  const part = name => {
    if (typeof jwk[name] !== "string") throw invalid();
    return scrap(Buffer.from(jwk[name], "base64url"));
  };
  const type = (jwk.kty === "AKP" ? jwk.priv : jwk.d) === undefined ? "public" : "private";
  const checked = key => {
    if (!key) throw invalid();
    if (isPrivate && type === "public") throw badJwk("JWK does not contain private key material");
    return key;
  };
  if (jwk.kty === "AKP") {
    const kind = KINDS.slice(5).find(k => k.toUpperCase() === jwk.alg);
    if (!kind) throw badJwk('Unsupported JWK AKP "alg"');
    const point = part("pub"), key = fromRaw(type, kind, undefined, type === "private" ? part("priv") : point);
    return checked(key?.point.equals(point) && key);
  }
  if (jwk.kty === "RSA") {
    if (jwk.oth !== undefined) throw invalid();
    const numbers = RSA_PARTS.slice(0, type === "private" ? 8 : 2).map(name => integer(part(name)));
    const native = type === "private" ? binding.readPrivateKey(der(48, small(0), ...numbers)) : binding.readPublicKey(der(48, ...numbers), true);
    return checked(native && fromNative(type, native));
  }
  if (typeof jwk.crv !== "string") throw invalid();
  const curve = curveNamed(jwk.crv), size = (curve + 7) >> 3;
  if (jwk.kty === "EC" && !curve) throw badCurve();
  const kind = jwk.kty === "EC" ? "ec" : { __proto__: null, Ed25519: "ed25519", X25519: "x25519" }[jwk.crv];
  if (!kind) throw invalid();
  const sized = name => {
    const bytes = part(name), over = bytes.length - size;
    if (kind !== "ec" || over === 0) return bytes;
    if (over < 0) return scrap(Buffer.concat([Buffer.alloc(-over), bytes]));
    return bytes.subarray(0, over).equals(Buffer.alloc(over)) ? bytes.subarray(over) : bytes;
  };
  const point = kind === "ec" ? Buffer.concat([Buffer.of(4), sized("x"), sized("y")]) : part("x");
  const key = fromRaw(type, kind, curve, type === "private" ? sized("d") : point);
  return checked(key?.point.equals(point) && key);
});

// -- options --

function encodingIn(options, kind, isPublic, name) {
  const isInput = kind === undefined;
  const called = what => (name ? `options.${name}.${what}` : `options.${what}`);
  const { format = isInput ? "pem" : undefined, type } = options;
  if (!["pem", "der", "jwk", isPublic === false ? "raw-private" : "raw-public", isPublic ? "pem" : "raw-seed"].includes(format)) throw ERR_INVALID_ARG_VALUE(called("format"), format);
  if (format.startsWith("raw")) {
    if (type !== undefined && (format !== "raw-public" || (type !== "compressed" && type !== "uncompressed"))) throw ERR_INVALID_ARG_VALUE(called("type"), type);
  } else if (type !== undefined || ((!isInput || format === "der") && format !== "jwk")) {
    if (type === "pkcs1" && !isInput && kind !== "rsa") throw incompatible(type, "can only be used for RSA keys");
    if (type === "sec1" && !isPublic && !isInput && kind !== "ec") throw incompatible(type, "can only be used for EC keys");
    if (type !== "pkcs1" && !(type === "spki" && isPublic !== false) && !((type === "pkcs8" || type === "sec1") && !isPublic)) throw ERR_INVALID_ARG_VALUE(called("type"), type);
  }
  if (isPublic) return { __proto__: null, format, type, form: type };
  const { cipher, passphrase, encoding } = options;
  if (!isInput && format.startsWith("raw") && (cipher != null || passphrase !== undefined)) throw incompatible("raw format", "does not support encryption");
  if (!isInput && cipher != null) {
    if (typeof cipher !== "string") throw ERR_INVALID_ARG_VALUE(called("cipher"), cipher);
    if (format === "der" && (type === "pkcs1" || type === "sec1")) throw incompatible(type, "does not support encryption");
  } else if (!isInput && passphrase !== undefined) {
    throw ERR_INVALID_ARG_VALUE(called("cipher"), cipher);
  }
  if ((isInput ? passphrase !== undefined : cipher != null) && typeof passphrase !== "string" && !isBytes(passphrase)) throw ERR_INVALID_ARG_VALUE(called("passphrase"), passphrase);
  const info = !isInput && cipher != null ? cipherNamed(cipher) : undefined;
  if (!isInput && cipher != null && !info) throw maker("ERR_CRYPTO_UNKNOWN_CIPHER", Error, "Unknown cipher")();
  return { __proto__: null, format, type, cipher: info, ownsPassphrase: typeof passphrase === "string", passphrase: passphrase === undefined ? undefined : limited(bytesOf(passphrase, "key.passphrase", encoding), "passphrase") };
}

const keys = errors.hiddenField();
const ofCryptoKeys = errors.hiddenField();
let hasWarned = false, hasWarnedOfSecrets = false;

function held(v) {
  if (!ofCryptoKeys.has(v)) return keys.get(v);
  if (!hasWarned) binding.warn("Passing a CryptoKey to node:crypto functions is deprecated.", "DeprecationWarning", "DEP0203");
  hasWarned = true;
  return ofCryptoKeys.get(v);
}

const ANY = "of type string or an instance of ArrayBuffer, Buffer, TypedArray, DataView, KeyObject, or CryptoKey";
const PLAIN = "of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView";

const NOTHING = { __proto__: null };
const NO_START = (e => ({ ...e, message: e.message }))(reported(9, 110, "NO_START_LINE"));

function asymmetric(given, isPrivate, creates = false, name = "key") {
  if (typeof given === "string" && !given.includes("-----BEGIN ")) throw stacked(NO_START);
  const itself = held(given), hasOptions = !itself && Object(given) === given && !isBytes(given);
  const { key: data, encoding, format } = hasOptions ? given : NOTHING;
  const key = itself ?? held(data);
  if (key && creates && isPrivate) throw ERR_INVALID_ARG_TYPE("key", PLAIN, data ?? given);
  if (key && key.type !== "private" && (isPrivate || creates || key.type !== "public")) throw wrongType(key.type, isPrivate || creates ? "private" : "private or public");
  if (key) return key;
  if (typeof given === "string" || isBytes(given)) return read(given, undefined, isPrivate, { __proto__: null, format: "pem" });
  if (Object(given) !== given) throw ERR_INVALID_ARG_TYPE(name, creates && isPrivate ? PLAIN : ANY, given);
  if (format === "jwk") return expectObject(data, name + ".key"), fromJwk(data, isPrivate);
  if (format === "raw-public" || format === "raw-private" || format === "raw-seed") {
    if (isPrivate && format === "raw-public") throw ERR_INVALID_ARG_VALUE(name + ".format", format);
    if (!isBytes(data)) throw ERR_INVALID_ARG_TYPE(name + ".key", "an instance of ArrayBuffer, Buffer, TypedArray, or DataView", data);
    const kind = given.asymmetricKeyType;
    expectString(kind, name + ".asymmetricKeyType");
    const namedCurve = kind === "ec" ? given.namedCurve : undefined;
    if (kind === "ec") expectString(namedCurve, name + ".namedCurve");
    const isPlain = ["ec", "ed25519", "x25519", "ed448", "x448"].includes(kind);
    if (!isPlain && !hasSeed(kind) && /^(ml-dsa|ml-kem|slh-dsa)-/.test(kind)) throw ERR_INVALID_ARG_VALUE("key", undefined, "Unsupported key type");
    if (["rsa", "rsa-pss", "dsa", "dh"].includes(kind) || format === (isPlain ? "raw-seed" : hasSeed(kind) && "raw-private")) throw incompatible();
    if (!isPlain && !hasSeed(kind)) throw maker("ERR_INVALID_ARG_VALUE", TypeError, `Invalid asymmetricKeyType: ${kind}`)();
    if (kind === "ec" && !curveNamed(namedCurve)) throw badCurve();
    const made = kind in IDS && fromRaw(format === "raw-public" ? "public" : "private", kind, curveNamed(namedCurve), viewOf(data));
    if (!made) throw ERR_INVALID_ARG_VALUE("key", undefined, "Invalid key data");
    return made;
  }
  if (typeof data !== "string" && !isBytes(data)) throw ERR_INVALID_ARG_TYPE(name + ".key", creates && isPrivate ? PLAIN : ANY, data);
  return read(data, encoding, isPrivate, encodingIn(given, undefined, isPrivate ? false : undefined));
}

function secretOf(given, encoding, name = "key") {
  if (typeof given === "string" || isBytes(given)) return limited(bytesOf(given, name, encoding), "key");
  const key = name === "key" ? held(given) : keys.get(given);
  if (!key) throw ERR_INVALID_ARG_TYPE(name, name === "key" ? ANY : "of type string or an instance of SecretKeyObject, ArrayBuffer, TypedArray, DataView, or Buffer", given);
  if (key.type !== "secret") throw wrongType(key.type, "secret");
  return key.bytes;
}

// -- the classes --

function own(self, name) {
  if (!keys.has(self)) throw fail.self("KeyObject");
  if (name && (name === "SecretKeyObject") !== (keys.get(self).type === "secret")) throw fail.self(name);
  return keys.get(self);
}

function called(self, name, type, of) {
  const key = keys.get(self);
  if (key === undefined || (type !== undefined && key.type !== type)) throw errors.canOnlyCall(of, name);
  return key;
}

const toCryptoKey = (key, algorithm, extractable, usages) => require("internal/webcrypto").fromKeyObject(key, algorithm, extractable, usages);

class KeyObject {
  constructor(type, key) {
    if (type !== "secret" && type !== "public" && type !== "private") throw ERR_INVALID_ARG_VALUE("type", type);
    if (!keys.has(key)) throw ERR_INVALID_ARG_TYPE("handle", "of type object", key);
    keys.set(this, keys.get(key));
  }

  static from(key) {
    if (!ofCryptoKeys.has(key)) throw ERR_INVALID_ARG_TYPE("key", "an instance of CryptoKey", key);
    if (!key.extractable && !hasWarnedOfSecrets) binding.warn("Passing a non-extractable CryptoKey to KeyObject.from() is deprecated.", "DeprecationWarning", "DEP0204");
    hasWarnedOfSecrets ||= !key.extractable;
    return objectFor(ofCryptoKeys.get(key));
  }

  get type() {
    return own(this).type;
  }

  equals(other) {
    const [a, b] = [called(this, "equals", undefined, "KeyObject"), keys.get(other)];
    if (!b) throw ERR_INVALID_ARG_TYPE("otherKeyObject", "an instance of KeyObject", other);
    if (a.type !== b.type || a.kind !== b.kind) return false;
    return a.type === "secret" ? a.bytes.length === b.bytes.length && binding.isSame(a.bytes, b.bytes) : derOf(publicHalf(a)).equals(derOf(publicHalf(b)));
  }

  [binding.comparesAs](other) {
    return keys.has(this) && keys.has(other) ? equals.call(this, other) : keys.has(this) === keys.has(other);
  }

  [binding.cloneAs]() {
    return keys.has(this) && keys.get(this).kind !== "dh" ? objectFor(keys.get(this)) : undefined;
  }

  [binding.privateName("carryAs")]() {
    return keys.has(this) && keys.get(this).kind !== "dh" ? ["crypto-keys", ...exports.carried(keys.get(this))] : undefined;
  }
}
const { equals } = KeyObject.prototype;
Object.defineProperty(KeyObject.prototype, Symbol.toStringTag, { __proto__: null, value: "KeyObject", configurable: true });

class SecretKeyObject extends KeyObject {
  get symmetricKeySize() {
    return own(this, "SecretKeyObject").bytes.length;
  }

  export(options) {
    const key = called(this, "export", "secret", "SecretKeyObject");
    if (options !== undefined) expectObject(options, "options"), errors.expectOneOf(options.format, "options.format", [undefined, "buffer", "jwk"]);
    return options?.format === "jwk" ? jwkOf(key) : Buffer.from(key.bytes);
  }

  toCryptoKey(algorithm, extractable, usages) {
    return toCryptoKey(called(this, "toCryptoKey", "secret", "SecretKeyObject"), algorithm, extractable, usages);
  }
}

class AsymmetricKeyObject extends KeyObject {
  get asymmetricKeyType() {
    return own(this, "AsymmetricKeyObject").kind;
  }

  get asymmetricKeyDetails() {
    const { kind, curve, point, exponent, parameters } = own(this, "AsymmetricKeyObject");
    if (kind === "rsa") return { modulusLength: bitsIn(point), publicExponent: toBig(exponent) };
    if (kind === "dsa") return { modulusLength: bitsIn(inside(parameters)[0].body), divisorLength: bitsIn(inside(parameters)[1].body) };
    return kind === "ec" ? { namedCurve: CURVES[curve][0] } : {};
  }
}

function exported(key, options) {
  if (Object(options) !== options) throw ERR_INVALID_ARG_TYPE("options", "of type object", options);
  if (key.type === "private" && typeof options.format === "string" && /^(jwk|raw-)/.test(options.format) && options.passphrase !== undefined) throw incompatible(options.format, "does not support encryption");
  if (options.format === "raw-public" && key.kind === "ec" && key.type === "public" && options.type !== undefined) errors.expectOneOf(options.type, "options.type", ["compressed", "uncompressed"]);
  if (key.type === "public" ? options.format === "raw-public" : options.format === "raw-private" || options.format === "raw-seed") return rawOf(key, options.format, key.kind === "ec" ? options.type : undefined);
  return options.format === "jwk" ? jwkOf(key) : written(key, encodingIn(options, key.kind, key.type === "public"));
}

class PublicKeyObject extends AsymmetricKeyObject {
  export(options) {
    return exported(called(this, "export", "public", "PublicKeyObject"), options);
  }

  toCryptoKey(algorithm, extractable, usages) {
    return toCryptoKey(called(this, "toCryptoKey", "public", "PublicKeyObject"), algorithm, extractable, usages);
  }
}

class PrivateKeyObject extends AsymmetricKeyObject {
  export(options) {
    return exported(called(this, "export", "private", "PrivateKeyObject"), options);
  }

  toCryptoKey(algorithm, extractable, usages) {
    return toCryptoKey(called(this, "toCryptoKey", "private", "PrivateKeyObject"), algorithm, extractable, usages);
  }
}

for (const [c, names] of [
  [KeyObject, "equals type"],
  [SecretKeyObject, "export symmetricKeySize toCryptoKey"],
  [AsymmetricKeyObject, "asymmetricKeyType asymmetricKeyDetails"],
  [PublicKeyObject, "export toCryptoKey"],
  [PrivateKeyObject, "export toCryptoKey"],
]) {
  errors.arrange(c.prototype, [...names.split(" "), "constructor"]);
  for (const name of names.split(" ")) if (/ype$|Size$|Details$/.test(name)) Object.defineProperty(c.prototype, name, { __proto__: null, enumerable: true });
}

function objectFor(key) {
  const made = Object.create((key.type === "secret" ? SecretKeyObject : key.type === "public" ? PublicKeyObject : PrivateKeyObject).prototype);
  keys.set(made, key);
  return made;
}

exports.carried = key => [key.type, new Uint8Array(key.bytes ?? derOf(key))];
exports.arrived = (type, bytes) => (type === "secret" ? secretKey(Buffer.from(bytes)) : fromDer(type === "public" ? "PUBLIC KEY" : "PRIVATE KEY", Buffer.from(bytes)));
exports.revive = (type, bytes) => objectFor(exports.arrived(type, bytes));

// -- new keys --

function keyWith(type, options) {
  expectString(type, "type");
  expectObject(options, "options");
  if (type !== "hmac" && type !== "aes") throw ERR_INVALID_ARG_VALUE("type", type, "must be a supported key type");
  if (type === "hmac") expectInteger(options.length, "options.length", 8, 2 ** 31 - 1);
  else if (![128, 192, 256].includes(options.length)) throw errors.withCode("ERR_INVALID_ARG_VALUE", "The property 'options.length' must be one of: 128, 192, 256");
  return () => objectFor(secretKey(basics.randomBytes(options.length >> 3)));
}

function generated(kind, size, exponent, mayWait) {
  if (kind === "rsa" && size < 512) throw size < 256 ? reported(6, 112, "INVALID_KEYBITS") : reported(4, 126, "KEY_SIZE_TOO_SMALL");
  if (kind === "rsa" && (exponent < 3n || exponent % 2n === 0n || exponent >= 2n ** 33n)) throw reported(4, 101, "BAD_E_VALUE");
  return after(binding.newKey(KINDS.indexOf(kind), size, kind === "rsa" ? fromBig(exponent) : undefined, mayWait), key => fromNative("private", key));
}

function expectPssOptions(options) {
  const { hashAlgorithm, mgf1HashAlgorithm, saltLength } = options;
  if (saltLength !== undefined) expectInteger(saltLength, "options.saltLength", 0, 2147483647);
  if (hashAlgorithm !== undefined) expectString(hashAlgorithm, "options.hashAlgorithm");
  if (mgf1HashAlgorithm !== undefined) expectString(mgf1HashAlgorithm, "options.mgf1HashAlgorithm");
  for (const name of ["hash", "mgf1Hash"]) if (options[name] !== undefined) throw ERR_INVALID_ARG_VALUE("options." + name, options[name], "is no longer supported");
  if (hashAlgorithm !== undefined && digestNamed(hashAlgorithm) === undefined) throw fail.digest(hashAlgorithm);
  if (mgf1HashAlgorithm !== undefined && digestNamed(mgf1HashAlgorithm) === undefined) throw fail.digest(mgf1HashAlgorithm, "Invalid MGF1 digest: ");
}

function makerFor(type, options) {
  const number = (name, most) => options[name] == null || expectInteger(options[name], "options." + name, 0, most);
  if (type === "ed25519" || type === "x25519" || hasSeed(type)) return () => generated(type);
  if (type === "ed448" || type === "x448") throw unsupported();
  if (!["rsa", "rsa-pss", "dsa", "ec", "dh"].includes(type)) throw ERR_INVALID_ARG_VALUE("type", type, "must be a supported key type");
  expectObject(options, "options");
  if (type === "dh") return require("internal/crypto-agreement").makerFor(options);
  if (type === "ec") {
    expectString(options.namedCurve, "options.namedCurve");
    if (options.paramEncoding != null && options.paramEncoding !== "named" && options.paramEncoding !== "explicit") throw ERR_INVALID_ARG_VALUE("options.paramEncoding", options.paramEncoding);
    if (!curveNamed(options.namedCurve) && !isOtherCurve(options.namedCurve)) throw badCurve();
    return () => {
      if (!curveNamed(options.namedCurve)) throw reported(15, 123, "UNKNOWN_GROUP");
      if (options.paramEncoding === "explicit") throw reported(6, 133, "INVALID_PARAMETERS");
      return generated(type, curveNamed(options.namedCurve));
    };
  }
  expectInteger(options.modulusLength, "options.modulusLength", 0, 4294967295);
  if (type === "dsa") number("divisorLength", 2147483647);
  else number("publicExponent", 4294967295);
  const exponent = options.publicExponent ?? 65537;
  if (type !== "dsa" && (exponent < 3 || exponent % 2 === 0)) throw fail.range("publicExponent is invalid");
  if (type === "rsa-pss") expectPssOptions(options);
  return mayWait => {
    if (type !== "rsa") throw unsupported();
    return generated(type, options.modulusLength, BigInt(exponent), mayWait);
  };
}

function pairWith(type, options) {
  expectString(type, "type");
  if (options !== undefined) expectObject(options, "options");
  const [shown, kept] = ["publicKeyEncoding", "privateKeyEncoding"].map((name, i) => {
    if (options?.[name] == null) return undefined;
    if (Object(options[name]) !== options[name]) throw ERR_INVALID_ARG_VALUE("options." + name, options[name]);
    return encodingIn(options[name], type, i === 0, name);
  });
  const make = makerFor(type, options);
  return mayWait => after(make(mayWait), key => [shown ? written(publicHalf(key), shown) : objectFor(publicHalf(key)), kept ? written(key, kept) : objectFor(key)]);
}

Object.assign(exports, { asymmetric, secretOf, secretKey, publicHalf, objectFor, keys, ofCryptoKeys, generated, fromNative, fromRaw, fromJwk, fromDer, jwkOf, derOf, curveNamed, compressed });
Object.assign(exports, { der, integer, toBig, fromBig, stripped, bitsIn, pem, wrongType, badCurve, unsupported, CURVES, hasSeed, isOtherCurve });
exports.natives = {
  KeyObject,
  getCurves: () => Object.values(CURVES).map(c => c[0]).sort(),
  createSecretKey(key, encoding) {
    if (typeof key !== "string" && !isBytes(key)) throw ERR_INVALID_ARG_TYPE("key", "an instance of ArrayBuffer, Buffer, TypedArray, or DataView", key);
    return objectFor(secretKey(Buffer.from(limited(bytesOf(key, "key", encoding), "key"))));
  },
  createPublicKey: key => objectFor(publicHalf(asymmetric(key, false, true))),
  createPrivateKey: key => objectFor(asymmetric(key, true, true)),
  generateKeySync: (type, options) => keyWith(type, options)(),
  generateKey(type, options, done) {
    if (typeof options === "function") [options, done] = [undefined, options];
    expectFunction(done, "callback");
    later(done, keyWith(type, options));
  },
  generateKeyPairSync: (type, options) => (([publicKey, privateKey]) => ({ publicKey, privateKey }))(pairWith(type, options)()),
  generateKeyPair(type, options, done) {
    if (typeof options === "function") [options, done] = [undefined, options];
    expectFunction(done, "callback");
    later((failure, pair) => (pair ? done(null, ...pair) : done(failure)), pairWith(type, options));
  },
};
