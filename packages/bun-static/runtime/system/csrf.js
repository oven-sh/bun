// Bun.CSRF, as in csrf_jsc.rs. The default secret is the engine's.
// Spelled: \bCSRF\b

const { isBetween, isRecord, nativeFunction } = require("./cryptocommon");

/** In the order of static_tier_crypto.rs. */
const ENCODINGS = ["base64url", "base64", "hex"];
const DAY = 24 * 60 * 60 * 1000;
const isText = x => typeof x === "string" && x !== "";

/** The encoding, and the first arguments of both natives. */
function settingsOf(secret, duration = DAY, { sessionId, encoding = "base64url", algorithm = "sha256" }) {
  const areTexts = isText(secret) && (sessionId == null || isText(sessionId)) && isText(algorithm);
  if (areTexts && isBetween(duration, 0, Number.MAX_SAFE_INTEGER) && ENCODINGS.includes(encoding))
    return { encoding, args: [secret, sessionId ?? "", duration, algorithm] };
}

function generate(secret, given = {}) {
  if (!isRecord(given)) return;
  const options = $optionsIn(given);
  const settings = settingsOf(secret, options.expiresIn, options);
  return settings && $sys.csrfGenerate(...settings.args)?.toString(settings.encoding);
}
function verify(token, given) {
  if (!isText(token) || !isRecord(given)) return;
  const options = $optionsIn(given);
  const settings = settingsOf(options.secret, options.maxAge, options);
  return settings && $sys.csrfVerify(...settings.args, token, ENCODINGS.indexOf(settings.encoding));
}

$provide("Bun.CSRF", {
  generate: nativeFunction("Bun.CSRF", generate, 0),
  verify: nativeFunction("Bun.CSRF", verify, 1),
});
