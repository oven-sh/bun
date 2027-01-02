// What a TextDecoder uses for an encoding that the prelude lacks.
// Spelled: TextDecoder

const { anyBytesIn, piecesOf, decodeText, isDictionary, codedError, codedTypeError } = require("./interfaces");

const closer = id => () => $sys.decoderClose(id);
const lackOfMemory = () => codedError(RangeError, "ERR_MEMORY_ALLOCATION_FAILED", "Failed to allocate memory");
class Decoder {
  #isFatal;
  #removesMark;
  #hasBegun = false;
  /** Only in the middle of a stream. */
  #id = 0;
  #token;
  #isOdd = false;
  constructor(encoding, options) {
    this.encoding = encoding;
    [this.#isFatal, this.#removesMark] = [!!options?.fatal, !options?.ignoreBOM && encoding.startsWith("utf-")];
  }
  decode(given = new Uint8Array(0), options) {
    const bytes = anyBytesIn(given instanceof SharedArrayBuffer ? new Uint8Array(given) : given);
    // This throws.
    if (!bytes || !isDictionary(options)) new ($inEngine("TextDecoder"))().decode(given, options);
    const isLast = !options?.stream;
    if ($prelude.isHost(bytes)) {
      let text = "";
      for (const piece of piecesOf(bytes)) text += this.decode(piece, { stream: true });
      return isLast ? text + this.decode() : text;
    }
    if (isLast && !this.#id && !this.#isFatal && this.encoding === "utf-8" && bytes[0] !== 0xef)
      return decodeText(bytes);
    const id = (this.#id ||= $sys.decoderOpen(this.encoding));
    const result = $sys.decoderStep(id, bytes, this.#isFatal, isLast);
    const lacksRoom = typeof result === "number";
    // The stream goes on as if it had not been given these bytes.
    if (lacksRoom && !isLast) {
      $sys.decoderUndo(id);
      this.#token ??= $prelude.whenUnused(closer(id));
      throw lackOfMemory();
    }
    const [text] = lacksRoom ? [] : result;
    const hasMark = this.#removesMark && !this.#hasBegun && text?.charCodeAt(0) === 0xfeff;
    this.#hasBegun = !isLast && (this.#hasBegun || !!text);
    if (isLast || text === undefined) {
      if (this.#token) this.#token = this.#token.release = undefined;
      ($sys.decoderClose(id), (this.#id = 0));
    } else this.#token ??= $prelude.whenUnused(closer(id));
    const isOdd = !isLast && this.#isOdd !== !!(bytes.length & 1);
    this.#isOdd = isOdd && text !== undefined;
    if (lacksRoom) throw lackOfMemory();
    // An error does not lose the first half of the next unit.
    if (isOdd && text === undefined && this.encoding.startsWith("utf-16"))
      this.decode(bytes.subarray(-1), { stream: true });
    if (text === undefined)
      throw codedTypeError(
        "ERR_ENCODING_INVALID_ENCODED_DATA",
        `The encoded data was not valid for encoding ${this.encoding}`,
      );
    return hasMark ? text.slice(1) : text;
  }
}
function newDecoder(label, options) {
  if (typeof label !== "string" || (options !== undefined && typeof options !== "object")) return;
  const [encoding] = $sys.encodingOfLabel(label);
  if (encoding) return new Decoder(encoding, options);
  if ($sys.encodingOfLabel("utf-8").length)
    throw codedError(RangeError, "ERR_ENCODING_NOT_SUPPORTED", `Unsupported encoding label "${label.toWellFormed()}"`);
}

module.exports = {
  newDecoder,
  decodeWith: (o, input, options) => (o instanceof Decoder ? o.decode(input, options) : undefined),
};
