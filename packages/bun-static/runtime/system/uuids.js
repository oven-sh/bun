// UUIDs of versions 5 and 7, as in Crypto.rs. The prelude has version 4.
// Spelled: randomUUIDv[57]

const { bytesOf, cryptoFunction, isBetween, isRecord, nativeFunction } = require("./cryptocommon");

const ENCODINGS = ["hex", "buffer", "base64", "base64url"];
function formatted(bytes, encoding) {
  if (encoding === "buffer") return bytes;
  const text = bytes.toString(encoding);
  if (encoding !== "hex") return text;
  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
}

const entropy = new Uint8Array(10);
const version7 = (time = NaN) => $sys.uuid7(time, $prelude.randomized(entropy));

function randomUUIDv7(...args) {
  const isTimeFirst = args.length === 1 && typeof args[0] !== "string";
  const [encoding = "hex", given] = isTimeFirst ? [undefined, args[0]] : args;
  const isDate = $isObject(given) && require("node:util/types").isDate(given);
  const time = isDate ? Date.prototype.getTime.call(given) : given;
  if (ENCODINGS.includes(encoding) && (time === undefined || isBetween(time, 0, 2 ** 48 - 1)))
    return formatted(version7(time), encoding);
}
$provide("Bun.randomUUIDv7", nativeFunction("Bun", randomUUIDv7, 2));

function randomUUIDv5(givenName, givenSpace, encoding = "hex") {
  const [name, space] = [givenName, givenSpace].map(x => (typeof x === "string" ? x : bytesOf(x)));
  if (name === undefined || space === undefined || !ENCODINGS.includes(encoding)) return;
  const bytes = $sys.uuid5(name, space, typeof space === "string");
  return bytes && formatted(bytes, encoding);
}
$provide("Bun.randomUUIDv5", nativeFunction("Bun", randomUUIDv5, 3));

const ofNode = cryptoFunction(function randomUUIDv7(options = {}) {
  if (isRecord(options) && [undefined, false, true].includes($optionsIn(options).disableEntropyCache))
    return formatted(version7(), "hex");
}, 1);
$provide("node:crypto.randomUUIDv7", ofNode);
