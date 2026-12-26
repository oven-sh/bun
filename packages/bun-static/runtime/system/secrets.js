// Comparing secrets, the random numbers that the prelude lacks, and what node:crypto tells about itself.
// Spelled: timingSafeEqual|random(Int|Fill)\b|pseudoRandomBytes|get(Ciphers|Curves|CipherInfo|Fips)\b|\.fips\b

// prettier-ignore
const { DONE, LARGE, bytesOf, cryptoFunction, fail, inBackground, isBetween, writableBytesOf } = require("./cryptocommon");

function timingSafeEqual(first, second) {
  const a = bytesOf(first);
  const b = bytesOf(second);
  if (!a || !b) return;
  return (
    $sys.secretsAreEqual(a, b) ??
    fail(RangeError, "ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH", "Input buffers must have the same byte length")
  );
}
$provide("node:crypto.timingSafeEqual", cryptoFunction(timingSafeEqual));

const { timingSafeEqual: method } = {
  timingSafeEqual(first, second) {
    const result = this === crypto ? timingSafeEqual(first, second) : undefined;
    return result ?? $prelude.original("Crypto.prototype.timingSafeEqual").apply(this, arguments);
  },
};
$provide("Crypto.prototype.timingSafeEqual", method);

const randomInt = (a, b, c) =>
  b === undefined || typeof b === "function" ? randomBetween(0, a, b) : randomBetween(a, b, c);
function randomBetween(least, end, callback) {
  const range = Number.isSafeInteger(least) && Number.isSafeInteger(end) ? end - least : 0;
  if (range <= 0 || range >= 2 ** 48 || (callback !== undefined && typeof callback !== "function")) return;
  const result = least + $prelude.randomBelow(range);
  if (!callback) return result;
  process.nextTick(callback, undefined, result);
  return DONE;
}
$provide("node:crypto.randomInt", cryptoFunction(randomInt, 2));

const sizeOf = x => $prelude.sizeOfView(bytesOf(x));
function randomFill(target, ...rest) {
  const callback = rest.pop();
  if (typeof callback !== "function" || rest.length > 2 || $prelude.isHost(target)) return;
  const room = sizeOf(target);
  if (!rest.every(n => isBetween(n, 0, 2 ** 26)) || !room || room > 2 ** 26) return;
  const unit = rest.length && require("node:util/types").isTypedArray(target) ? target.BYTES_PER_ELEMENT : 1;
  const offset = rest.length ? rest[0] * unit : 0;
  const size = rest.length === 2 ? rest[1] * unit : room - offset;
  if (!isBetween(size, 1, room - offset)) return;
  const follow = $prelude.followWasmBytes(writableBytesOf(target));
  function deliver(bytes) {
    if (!follow && offset + size > sizeOf(target)) {
      const message = "The buffer was detached or resized before it was filled";
      return callback(require("./errors").codedError(Error, "ERR_CRYPTO_OPERATION_FAILED", message), undefined);
    }
    (follow ? follow() : writableBytesOf(target)).set(bytes, offset);
    callback(null, target);
  }
  if (size > LARGE) inBackground(deliver, $sys.randomBytes, size);
  else $prelude.soon($unlessDisposed(deliver), $sys.randomBytes(size));
  return DONE;
}
$provide("node:crypto.randomFill", cryptoFunction(randomFill, 4));

$provideLazily("node:crypto.pseudoRandomBytes", () => {
  const { deprecate } = require("internal/util/deprecate");
  const randomBytes = $prelude.unlessReplaced(require("node:crypto").randomBytes, "node:crypto.randomBytes");
  return deprecate(randomBytes, "crypto.pseudoRandomBytes is deprecated.", "DEP0115");
});

function getCipherInfo(name, options) {
  if (typeof name !== "string" || options !== undefined) return;
  const facts = $sys.cipherFacts(name);
  if (!facts) return DONE;
  const info = { __proto__: null };
  for (const [n, key] of ["mode", "name", "nid", "keyLength", "blockSize", "ivLength"].entries())
    info[key] = facts[n] || undefined;
  return info;
}
$provide("node:crypto.getCipherInfo", cryptoFunction(getCipherInfo, 1));
$provide("node:crypto.getCiphers", function getCiphers() {
  return $data.cipherNames.split(" ");
});
$provide("node:crypto.getCurves", function getCurves() {
  return $data.curveNames.split(" ");
});
const getFips = () => 0;
const setFips = () => {};
$provide("node:crypto.getFips", getFips);
$provideAccessor("node:crypto.fips", getFips, setFips);
