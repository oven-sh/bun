// Uint8Array from and to base64 and hex, with the checks of JavaScriptCore in their order. Undefined leaves a call to the engine.

const { isUint8Array } = require("node:util/types");

/** As WTF::LastChunkHandling. */
const LAST_CHUNKS = { "__proto__": null, "loose": 0, "strict": 1, "stop-before-partial": 2 };
const VALID_BASE64 = "a valid base64 string";
const VALID_HEX = 'a string containing only "0123456789abcdefABCDEF"';

function demand(isMet, name, what, Class = TypeError) {
  if (!isMet) throw new Class(`Uint8Array.${name} requires ${what}`);
}
function isForURL(name, options) {
  if (options === undefined) return false;
  demand($isObject(options), name, "that options be an object");
  const { alphabet = "base64" } = options;
  demand(alphabet === "base64" || alphabet === "base64url", name, 'that alphabet be "base64" or "base64url"');
  return alphabet === "base64url";
}
function lastChunkIn(name, options) {
  const given = options?.lastChunkHandling;
  if (given === undefined) return LAST_CHUNKS.loose;
  const isKnown = typeof given === "string" && given in LAST_CHUNKS;
  demand(isKnown, name, 'that lastChunkHandling be "loose", "strict", or "stop-before-partial"');
  return LAST_CHUNKS[given];
}
function demandPairs(name, text) {
  demand(typeof text === "string", name, "a string");
  demand(text.length % 2 === 0, name, "a string of even length", SyntaxError);
}
const method = (name, f) => (self, a, b) => {
  if ($prelude.isHost(self)) return;
  demand(!$prelude.wordsOf(self) && isUint8Array(self), name, "that |this| be a Uint8Array");
  return f(name, self, a, b);
};

module.exports = {
  fromBase64(_, text, options) {
    const name = "fromBase64";
    demand(typeof text === "string", name, "a string");
    const bytes = $sys.bytesFromBase64(text, isForURL(name, options), lastChunkIn(name, options));
    demand(bytes, name, VALID_BASE64, SyntaxError);
    return new Uint8Array(bytes);
  },
  fromHex(_, text) {
    demandPairs("fromHex", text);
    const bytes = new Uint8Array(text.length / 2);
    demand($sys.setFromHex(bytes, text) >= 0, "prototype.fromHex", VALID_HEX, SyntaxError);
    return bytes;
  },
  setFromBase64: method("prototype.setFromBase64", (name, self, text, options) => {
    demand(typeof text === "string", name, "a string");
    const [isURL, lastChunk] = [isForURL(name, options), lastChunkIn(name, options)];
    const counts = $sys.setFromBase64($prelude.attachedView(self), text, isURL, lastChunk);
    demand(counts, name, VALID_BASE64, SyntaxError);
    return { read: counts[0], written: counts[1] };
  }),
  setFromHex: method("prototype.setFromHex", (name, self, text) => {
    $prelude.attachedView(self);
    demandPairs(name, text);
    const written = $sys.setFromHex(self, text);
    demand(written >= 0, name, VALID_HEX, SyntaxError);
    return { read: 2 * written, written };
  }),
  toBase64: method("prototype.toBase64", (name, self, options) =>
    $prelude.base64Of(self, isForURL(name, options), !options?.omitPadding),
  ),
  toHex: method("prototype.toHex", (_, self) => $prelude.hexOf(self)),
};
