// UUIDs of versions 5 and 7, as in Crypto.rs. The prelude has version 4.
// Spelled: randomUUIDv[57]

const { bytesOf, cryptoFunction, encoded, isBetween, isRecord, nativeFunction } = require("./cryptocommon");

const ENCODINGS = ["hex", "buffer", "base64", "base64url"];
const text = new Uint8Array(36);
const roomFor = encoding => encoding === "hex" && text;
const formatted = (result, encoding) => (result === true ? encoded(text, "latin1") : encoded(result, encoding));

const entropy = new Uint8Array(10);
const version7 = (encoding, time = NaN) =>
  formatted($sys.uuid7(time, $prelude.randomized(entropy), roomFor(encoding)), encoding);

function randomUUIDv7(encoding = "hex", given) {
  if (encoding === "hex" && given === undefined) return version7(encoding);
  if (arguments.length === 1 && typeof encoding !== "string") return randomUUIDv7("hex", encoding);
  const isDate = $isObject(given) && require("node:util/types").isDate(given);
  const time = isDate ? Date.prototype.getTime.call(given) : given;
  if (ENCODINGS.includes(encoding) && (time === undefined || isBetween(time, 0, 2 ** 48 - 1)))
    return version7(encoding, time);
}
$provide("Bun.randomUUIDv7", nativeFunction("Bun", randomUUIDv7, 2));

const textOrBytes = x => (typeof x === "string" ? x : bytesOf(x));
function randomUUIDv5(givenName, givenSpace, encoding = "hex") {
  const [name, space] = [textOrBytes(givenName), textOrBytes(givenSpace)];
  if (name === undefined || space === undefined || !ENCODINGS.includes(encoding)) return;
  const result = $sys.uuid5(name, space, typeof space === "string", roomFor(encoding));
  return result && formatted(result, encoding);
}
$provide("Bun.randomUUIDv5", nativeFunction("Bun", randomUUIDv5, 3));

const ofNode = cryptoFunction(function randomUUIDv7(options = {}) {
  if (isRecord(options) && [undefined, false, true].includes($optionsIn(options).disableEntropyCache))
    return version7("hex");
}, 1);
$provide("node:crypto.randomUUIDv7", ofNode);
