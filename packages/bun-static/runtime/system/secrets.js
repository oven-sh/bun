// Comparing secrets, the random numbers that the prelude lacks, and what node:crypto tells about itself.
// Spelled: timingSafeEqual|random(Int|Fill)\b|pseudoRandomBytes|get(Ciphers|Curves|CipherInfo|Fips)\b|\.fips\b

// prettier-ignore
const { DONE, LARGE, bytesOf, cryptoFunction, fail, inBackground, isBetween, writableBytesOf } = require("./cryptocommon");

function timingSafeEqual(first, second) {
  const [a, b] = [bytesOf(first), bytesOf(second)];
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

const drawn = Buffer.alloc(6);
function randomBelow(end) {
  for (;;) {
    $prelude.randomized(drawn);
    let x = 0;
    for (let n = 0; n < 6; n++) x = x * 256 + drawn[n];
    const start = x - (x % end);
    // The incomplete round at the top would favor the low results.
    if (start + end <= 2 ** 48) return x - start;
  }
}
function randomInt(...args) {
  const [least, end, callback] =
    args.length < 2 || args[1] === undefined || typeof args[1] === "function" ? [0, ...args] : args;
  const range = Number.isSafeInteger(least) && Number.isSafeInteger(end) ? end - least : 0;
  if (range <= 0 || range >= 2 ** 48 || (callback !== undefined && typeof callback !== "function")) return;
  const result = least + randomBelow(range);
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
  else $prelude.soon(deliver, $sys.randomBytes(size));
  return DONE;
}
$provide("node:crypto.randomFill", cryptoFunction(randomFill, 4));

$provideLazily("node:crypto.pseudoRandomBytes", () => {
  const { deprecate } = require("internal/util/deprecate");
  return deprecate(require("node:crypto").randomBytes, "crypto.pseudoRandomBytes is deprecated.", "DEP0115");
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
