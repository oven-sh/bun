"use strict";
// `Bun.CSRF`, `Bun.randomUUIDv5` and `Bun.randomUUIDv7`, from csrf/lib.rs, jsc/uuid.rs and runtime/webcore/Crypto.rs
const { digestNamed } = require("internal/crypto-basics");
const errors = require("internal/errors");
const { bytes: bytesOf, invalid, isBuffer, isText, member, text, withLengths } = require("internal/declared");
const { isDate } = require("internal/types");
const coded = (code, message) => binding.coded(new TypeError(message), code);

function random(length) {
  const bytes = Buffer.alloc(length);
  binding.fillRandomly(bytes);
  return bytes;
}

function expectEncoding(label) {
  if (label.toLowerCase() === "buffer" || Buffer.isEncoding(label)) return label.toLowerCase();
  throw coded("ERR_UNKNOWN_ENCODING", "Encoding must be one of base64, base64url, hex, or buffer");
}

function encoded(bytes, encoding) {
  if (encoding === "hex") return binding.textOfUuid(bytes);
  return encoding === "buffer" ? bytes : bytes.toString(encoding);
}

function textOrBuffer(v, name) {
  if (isText(v)) return `${v}`;
  if (isBuffer(v)) return v;
  throw invalid(name + " must be a string, ArrayBuffer or ArrayBufferView");
}

const NAMESPACES = { __proto__: null };
for (const [name, n] of [["dns", 0], ["url", 1], ["oid", 2], ["x500", 4]]) NAMESPACES[name] = Buffer.from(`6ba7b81${n}9dad11d180b400c04fd430c8`, "hex");
const SHA1 = digestNamed("sha1");

function namespaceOf(v) {
  if (typeof v !== "string") {
    if (v.byteLength !== 16) throw coded("ERR_INVALID_ARG_VALUE", "Namespace must be exactly 16 bytes");
    return bytesOf(v);
  }
  const known = NAMESPACES[v] ?? NAMESPACES[v.toLowerCase()];
  if (known) return known;
  if (!/^[\da-f]{8}(-[\da-f]{4}){4}[\da-f]{8}$/i.test(v)) throw coded("ERR_INVALID_ARG_VALUE", "Invalid UUID format for namespace");
  return Buffer.from(v.replaceAll("-", ""), "hex");
}

exports.randomUUIDv5 = function randomUUIDv5(name, namespace, encoding) {
  [name, namespace] = [textOrBuffer(name, "name"), textOrBuffer(namespace, "namespace")];
  encoding = isText(encoding) ? expectEncoding(`${encoding}`) : "hex";
  const hash = binding.newHash(SHA1);
  binding.feed(hash, namespaceOf(namespace));
  binding.feed(hash, typeof name === "string" ? name : bytesOf(name));
  const bytes = binding.finish(hash, -1);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return encoded(encoding === "hex" ? bytes : Buffer.from(bytes.subarray(0, 16)), encoding);
};

const LATEST = 2 ** 48 - 1;
const newCount = () => binding.randomNumber() & 0x7ff;
const byClock = { asked: -1, time: 0, count: 0 };
const asAsked = { asked: -1, time: 0, count: 0 };

exports.randomUUIDv7 = function randomUUIDv7(encoding, timestamp) {
  if (arguments.length < 2 && typeof encoding !== "string") timestamp = encoding;
  if (isDate(timestamp)) timestamp = Date.prototype.getTime.call(timestamp);
  if (timestamp !== undefined && typeof timestamp !== "number") throw invalid("timestamp must be a number or Date");
  encoding = typeof encoding === "string" ? expectEncoding(encoding) : "hex";
  if (timestamp !== undefined) {
    if (!(timestamp >= 0 && timestamp <= LATEST)) {
      const message = `The value of "timestamp" is out of range. It must be >= 0 and <= ${LATEST}. Received ${timestamp}`;
      throw binding.coded(new RangeError(message), "ERR_OUT_OF_RANGE");
    }
    if (!Number.isInteger(timestamp)) throw invalid('The "timestamp" property must be of type integer. Received number');
  }
  const last = timestamp === undefined ? byClock : asAsked;
  const time = timestamp ?? binding.wallClock();
  if (timestamp === undefined ? time > last.time : time !== last.asked) Object.assign(last, { asked: time, time, count: newCount() });
  else if (++last.count > 0xfff) Object.assign(last, { time: Math.min(last.time + 1, LATEST), count: newCount() });
  if (encoding === "hex") return binding.orderedUuid(last.time, last.count);
  const bytes = random(16);
  bytes.writeUIntBE(last.time, 0, 6);
  bytes.writeUInt16BE(0x7000 | last.count, 6);
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return encoded(bytes, encoding);
};

const DAY = 24 * 60 * 60 * 1000;
const defaultSecret = () => Buffer.from(binding.kept("secret") ?? binding.keep("secret", Buffer.from(random(16)).toString("hex")), "hex");

function nonEmpty(v, shown) {
  if (v === "") throw invalid(shown + " must be a non-empty string");
  return v;
}

const duration = (v = DAY, name) => errors.expectInteger(v, name, 0);
const nullable = (v, name) => (v == null ? undefined : text(v, name));
const optional = (v, name) => (v === undefined ? v : text(v, name));
const loose = v => (v === undefined ? v : `${v}`);
const DIGESTS = { __proto__: null };
for (const name of ["blake2b256", "blake2b512", "sha256", "sha384", "sha512", "sha512-256"]) DIGESTS[name] = digestNamed(name);

function formatOf(secret, sessionId, encoding) {
  nonEmpty(secret, "Secret");
  nonEmpty(sessionId, "sessionId");
  const format = encoding?.toLowerCase() || "base64url";
  if (format !== "base64url" && format !== "base64" && format !== "hex") throw invalid("Invalid format: must be 'base64', 'base64url', or 'hex'");
  return format;
}

function digestOf(algorithm = "sha256") {
  const digest = DIGESTS[algorithm] ?? DIGESTS[algorithm.toLowerCase().replace(/^sha-/, "sha").replace(/^sha512[-_/]?256$/, "sha512-256")];
  if (digest === undefined) throw invalid("Algorithm not supported");
  return digest;
}

function signed(payload, digest, secret, sessionId) {
  const mac = binding.newMac(digest, secret == null ? defaultSecret() : Buffer.from(secret));
  binding.feed(mac, payload);
  if (sessionId !== undefined) binding.feed(mac, sessionId);
  return binding.finish(mac, -1);
}

exports.CSRF = {
  generate(secret, options) {
    secret = optional(secret, "secret");
    const expiresIn = duration(member(options, "expiresIn"), "CSRFGenerateOptions.expiresIn");
    const sessionId = nullable(member(options, "sessionId"), "CSRFGenerateOptions.sessionId");
    const encoding = loose(member(options, "encoding"));
    const algorithm = optional(member(options, "algorithm"), "CSRFGenerateOptions.algorithm");
    const format = formatOf(secret, sessionId, encoding), digest = digestOf(algorithm);
    const payload = random(32);
    payload.writeBigUInt64BE(BigInt(binding.wallClock()), 0);
    payload.writeBigUInt64BE(BigInt(expiresIn), 24);
    return Buffer.concat([payload, signed(payload, digest, secret, sessionId)]).toString(format);
  },

  verify(token, options) {
    token = text(token, "token");
    const secret = nullable(member(options, "secret"), "CSRFVerifyOptions.secret");
    const sessionId = nullable(member(options, "sessionId"), "CSRFVerifyOptions.sessionId");
    const maxAge = duration(member(options, "maxAge"), "CSRFVerifyOptions.maxAge");
    const encoding = loose(member(options, "encoding"));
    const algorithm = optional(member(options, "algorithm"), "CSRFVerifyOptions.algorithm");
    nonEmpty(token, "Token");
    const format = formatOf(secret, sessionId, encoding), digest = digestOf(algorithm);
    if (token.endsWith("\0")) token = token.slice(0, -1);
    if (format !== "hex" && token.length > 128) token = token.replace(/^[\t-\v\r ]+|[\t-\v\r ]+$/g, "");
    return binding.verifyToken(token, format === "hex", digest, secret ?? defaultSecret(), sessionId, maxAge);
  },
};
withLengths(exports.CSRF, { generate: 0, verify: 1 });
