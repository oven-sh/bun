"use strict";
// `Bun.password`, from runtime/crypto/PasswordObject.rs and pwhash.rs
const { after, orElse, digestNamed } = require("internal/crypto-basics");
const { bytes: bytesIn, invalid, isBuffer, isText, member, text: textOf, withLengths } = require("internal/declared");
const KINDS = ["argon2d", "argon2i", "argon2id"];
const STANDARD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const OF_BCRYPT = "./" + STANDARD.slice(0, 62);
const NOTHING = new Uint8Array(0);
const badType = (field, type, caller) => invalid(`Expected ${field} to be a ${type} for '${caller}'.`);
const respelled = (text, from, to) => text.replace(/./gs, c => to[from.indexOf(c)] ?? "?");
const unpadded = bytes => bytes.base64Slice().replace(/=+$/, "");

/** The name of an error, which is thrown as it is */
class Failure {
  constructor(name) {
    this.name = name;
  }
}

function decoded(text) {
  const bytes = Buffer.from(text, "base64");
  if (unpadded(bytes) !== text) throw new Failure("InvalidEncoding");
  return bytes;
}

function random(length) {
  const bytes = Buffer.alloc(length);
  binding.fillRandomly(bytes);
  return bytes;
}

function textOrBuffer(v, name) {
  if (isText(v)) return `${v}`;
  if (isBuffer(v)) return v;
  throw invalid(name + " must be a string, ArrayBuffer or ArrayBufferView");
}

const copyOf = v => Buffer.from(typeof v === "string" ? v : bytesIn(v));
const nullable = (v, name) => (v == null ? undefined : textOf(v, name));

function expectLabel(label, caller) {
  if (label === "bcrypt" || KINDS.includes(label)) return label;
  throw badType("algorithm", 'unknown algorithm, expected one of: "bcrypt", "argon2id", "argon2d", "argon2i" (default is "argon2id")', caller);
}

function costOf(v, name, otherwise) {
  if (v == null || v === "") return otherwise;
  if (typeof v !== "number") throw badType(name, "number", "hash");
  return v;
}

function settingsOf(how) {
  if (how == null || typeof how === "string") return settingsIn(how ?? "argon2id");
  if (Object(how) !== how) throw invalid("PasswordHashOptions must be an object");
  const algorithm = nullable(member(how, "algorithm"), "PasswordHashOptions.algorithm");
  const costs = ["cost", "timeCost", "memoryCost"].map(name => member(how, name));
  if (!algorithm) throw badType("options.algorithm", "string", "hash");
  return settingsIn(algorithm, ...costs);
}

function settingsIn(algorithm, cost, timeCost, memoryCost) {
  if (expectLabel(algorithm, "hash") === "bcrypt") {
    const rounds = costOf(cost, "cost", 10);
    if (!Number.isInteger(rounds) || rounds < 4 || rounds > 31) throw invalid("Rounds must be an integer between 4 and 31");
    return { algorithm, rounds };
  }
  const time = costOf(timeCost, "timeCost", 2);
  if (!(time >= 1)) throw invalid("Time cost must be greater than 0");
  if (!Number.isInteger(time) || time > 4294967295) throw invalid("Time cost must be an integer between 1 and 4294967295");
  const memory = costOf(memoryCost, "memoryCost", 65536);
  if (!(memory >= 8)) throw invalid("Memory cost must be at least 8");
  if (!Number.isInteger(memory) || memory > 4294967295) throw invalid("Memory cost must be an integer between 8 and 4294967295");
  return { algorithm, time, memory };
}

function bcrypt(rounds, salt, password, mayWait) {
  if (rounds < 4 || rounds > 31) throw new Failure("WeakParameters");
  const key = password.length > 72 ? binding.digest(digestNamed("sha512"), password, -1) : password;
  const ended = Buffer.concat([key, Buffer.alloc(1)]), made = binding.bcrypt(rounds, salt, ended.subarray(0, 72), mayWait);
  for (const it of [key, ended]) it.fill(0);
  return after(made, all => all.subarray(0, 23));
}

function argon2(kind, password, salt, lanes, length, memory, time, mayWait) {
  return orElse(() => binding.argon2(password, salt, lanes, length, memory, time, NOTHING, NOTHING, KINDS.indexOf(kind), mayWait), () => {
    throw new Failure("OutOfMemory");
  });
}

function hashed(password, { algorithm, rounds, time, memory }, mayWait) {
  if (algorithm !== "bcrypt") {
    const salt = random(32);
    return after(argon2(algorithm, password, salt, 1, 32, memory, time, mayWait), it => `$${algorithm}$v=19$m=${memory},t=${time},p=1$${unpadded(salt)}$${unpadded(it)}`);
  }
  const salt = random(16);
  return after(bcrypt(rounds, salt, password, mayWait), it => `$2b$${`${rounds}`.padStart(2, "0")}$${respelled(unpadded(salt) + unpadded(it), STANDARD, OF_BCRYPT)}`);
}

function fitsArgon2(password, hash, mayWait) {
  const [, kind, ...numbers] = /^\$(argon2(?:d|i|id))\$(?:v=19\$)?m=(\+?\d+),t=(\+?\d+),p=(\+?\d+)\$([^$]*)\$([^$]*)$/.exec(hash) ?? [];
  const [memory, time, lanes] = numbers.map(Number);
  if (!kind || Math.max(memory, time, lanes) > 4294967295) throw new Failure("InvalidEncoding");
  if (memory > 1 << 22 || time > 1 << 16 || lanes > 64) throw new Failure("WeakParameters");
  const [salt, expected] = numbers.slice(3).map(decoded);
  if (lanes < 1 || time < 1 || salt.length < 8 || expected.length < 4) throw new Failure("WeakParameters");
  return after(argon2(kind, password, salt, lanes, expected.length, memory, time, mayWait), it => binding.isSame(it, expected));
}

function fitsBcrypt(password, hash, mayWait) {
  const isPlain = hash.startsWith("$2");
  if (!isPlain && /^\$(?!bcrypt\$)[^$]*\$/.test(hash)) return false;
  const [, rounds, ...parts] = (isPlain ? /^\$2[abxy]\$(\d\d)\$(.{22})(.{31})$/ : /^\$bcrypt\$r=(\d+)\$([^$]{22})\$(.{31})$/).exec(hash) ?? [];
  if (rounds === undefined || (!isPlain && rounds > 63)) throw new Failure("InvalidEncoding");
  const [salt, expected] = parts.map(part => decoded(isPlain ? respelled(part, OF_BCRYPT, STANDARD) : part));
  return after(bcrypt(+rounds, salt, password, mayWait), it => binding.isSame(it, expected));
}

function fits(password, hash, algorithm, mayWait) {
  const text = hash.latin1Slice();
  algorithm ??= /^\$(argon2(d|i|id))\$/.exec(text)?.[1] ?? (/^\$(bcrypt|2)/.test(text) ? "bcrypt" : undefined);
  if (algorithm === undefined) throw new Failure("UnsupportedAlgorithm");
  if (/[^\0-\x7f]/.test(text)) throw new Failure("InvalidEncoding");
  return algorithm === "bcrypt" ? fitsBcrypt(password, text, mayWait) : fitsArgon2(password, text, mayWait);
}

function attempt(verb, password, act) {
  const made = orElse(act, e => {
    password.fill(0);
    if (!(e instanceof Failure)) throw e;
    const code = "PASSWORD" + e.name.replace(/[A-Z]/g, "_$&").toUpperCase();
    throw Object.assign(new Error(`Password ${verb} failed with error "${e.name}"`), { code });
  });
  password.fill(0);
  return made;
}

function toHash(password, algorithm) {
  password = textOrBuffer(password, "password");
  const settings = settingsOf(algorithm);
  const bytes = copyOf(password);
  if (bytes.length === 0) throw invalid("password must not be empty");
  return mayWait => attempt("hashing", bytes, () => hashed(bytes, settings, mayWait));
}

function toVerify(password, hash, algorithm) {
  [password, hash, algorithm] = [textOrBuffer(password, "password"), textOrBuffer(hash, "hash"), nullable(algorithm, "algorithm")];
  const both = [password, hash].map(copyOf);
  if (algorithm !== undefined) expectLabel(algorithm, "verify");
  return mayWait => both.every(bytes => bytes.length > 0) && attempt("verification", both[0], () => fits(...both, algorithm, mayWait));
}

function later(act) {
  return new Promise((resolve, reject) => orElse(() => after(act(true), v => binding.deliver(resolve, v)), e => binding.deliver(reject, e)));
}

module.exports = {
  hash: (password, algorithm) => later(toHash(password, algorithm)),
  hashSync: (password, algorithm) => toHash(password, algorithm)(),
  verify: (password, hash, algorithm) => later(toVerify(password, hash, algorithm)),
  verifySync: (password, hash, algorithm) => toVerify(password, hash, algorithm)(),
};
withLengths(module.exports, { verify: 2, verifySync: 2 });
