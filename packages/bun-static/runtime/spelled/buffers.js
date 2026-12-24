// The rarer members of Buffer and node:buffer, and the encodings of Uint8Array.
// Spelled: Buffer\d*\(|"(node:)?buffer"|\b(copyBytesFrom|swap\d\d|(utf8|latin1|ascii|hex|base64|base64url|ucs2)(Slice|Write)|(to|from)(Base64|Hex))\b|Buffer\d*\.of\(

const { from, alloc, allocUnsafeSlow } = HOST.Buffer;
HOST.Buffer = Object.assign(
  function Buffer(source, ...rest) {
    "use factory";
    if (!arguments.length) return alloc(0);
    if (__open && new.target && new.target !== Buffer) return engine("construct", new.target, Buffer, source, ...rest);
    if (typeof source !== "string" && !$is(source, "object")) {
      // The engine throws for most of these.
      if (!(typeof source === "number" && source >= 0 && source <= 2 ** 32) || rest.length)
        askModule("globalThis", "Buffer", source, ...rest);
      return alloc(numberOnly(source) || 0);
    }
    if (!__open || typeof source === "string" || $is(source, "typed") || isAnyBuffer(source))
      return from(source, ...rest);
    if ($is(source, "host") || ArrayBuffer.isView(source)) return engine("new", Buffer, source, ...rest);
    if (typeof primitiveIn(source) === "string") return from(`${source}`, ...rest);
    // Unlike "from", it takes any other object for a list.
    return from($is(source, "array") && source.valueOf === Object.prototype.valueOf ? source : new Uint8Array(source));
  },
  HOST.Buffer,
  {
    of: (...items) => from(items),
    copyBytesFrom: function copyBytesFrom(view, offset, length) {
      const [at, count] = [offset === undefined ? 0 : offset, length === undefined ? MAX_BUFFER : length];
      return ($runtimeOnly(), $is(view, "typed")) &&
        isBytes(view) &&
        isOffset(at, MAX_BUFFER) &&
        (length === undefined || isOffset(count, MAX_BUFFER))
        ? from($call(Uint8Array.prototype.subarray, view, numberOnly(at), numberOnly(at) + numberOnly(count)))
        : ownBytes(onBytes(copyBytesFrom, Buffer, view, offset, length));
    },
  },
);
HOST["Buffer.prototype"].toLocaleString = HOST["Buffer.prototype"].toString;
provide("node:buffer", {
  SlowBuffer: function (size) {
    "use factory";
    return allocUnsafeSlow(size);
  },
  atob: text => atob(text),
  btoa: text => btoa(text),
  isUtf8: function test(x) {
    return isBytes(x) && x.length ? !!nativeNumber(Native.bytesAreText, x, false) : !!onBytes(test, undefined, x);
  },
  isAscii: function test(x) {
    return isBytes(x) && x.length ? !!nativeNumber(Native.bytesAreText, x, true) : !!onBytes(test, undefined, x);
  },
});

for (const size of [2, 4, 8])
  HOST[`Buffer.prototype.swap${8 * size}`] = function swap() {
    if (!$is(this, "typed") || !isBytes(this) || this.length % size) return (fallBack(swap, this), this);
    for (let at = 0; at < this.length; at += size) reverseRange(this, at, at + size);
    return this;
  };
for (const encoding of ["utf8", "latin1", "ascii", "hex", "base64", "base64url", "ucs2"]) {
  const code = codeOfEncoding(encoding);
  provide("Buffer.prototype", {
    [`${encoding}Slice`]: function slice(start = 0, end) {
      const to = end === undefined && $is(this, "typed") ? this.length : end;
      return $is(this, "typed") && isBytes(this) && isOffset(to, this.length) && isOffset(start, to)
        ? textOfBytes(this, numberOnly(start) >>> 0, numberOnly(to) >>> 0, encoding)
        : textOnly(onBytes(slice, this, start, end));
    },
    [`${encoding}Write`]: function write(text, at = 0, most) {
      return $is(this, "typed") &&
        isBytes(this) &&
        typeof text === "string" &&
        isOffset(at, this.length) &&
        (most === undefined || isOffset(most, this.length - numberOnly(at)))
        ? $c_bytes_encode(this, numberOnly(at) >>> 0, numberOnly(most ?? this.length) >>> 0, text, code)
        : numberOnly(onBytes(write, this, text, at, most));
    },
  });
}

const { toBase64, toHex } = Uint8Array.prototype;
const { fromBase64, fromHex } = Uint8Array;
const hasBytes = x => isBytes(x) && (x.length > 0 || !__mentions.transfer);
function alphabetIn(options, name) {
  if ($is(options, "object")) return options.alphabet;
  if (options !== undefined) throwTypeError(`Uint8Array.${name} requires that options be an object`);
}
const isAlphabet = name => name === undefined || name === "base64" || name === "base64url";
const arrayOf = binary => filledWith(new Uint8Array(binary.length), binary);
/** The library or the engine has made them. */
const decoded = bytes => new Uint8Array(__open && $is(bytes, "typed") ? bytes : bytesOf(hostOnly(bytes)));
implement(Uint8Array.prototype, {
  toHex() {
    if ($is(this, "typed") && this.length > HUGE && hasBytes(this)) needRoomToDecode(this, 0, this.length, "hex", true);
    return $is(this, "typed") && hasBytes(this)
      ? textOfBytes(this, 0, this.length, "hex")
      : textOnly(onBytes(toHex, this));
  },
  toBase64(options) {
    if (!$is(this, "typed") || !isBytes(this)) return textOnly(onBytes(toBase64, this, options));
    const alphabet = alphabetIn(options, "prototype.toBase64");
    const pads = isAlphabet(alphabet) && !options?.omitPadding;
    if (this.length > HUGE) needRoomToDecode(this, 0, this.length, "base64", true);
    return isAlphabet(alphabet) && hasBytes(this)
      ? $c_bytes_digits(this, 0, this.length, alphabet === "base64url" ? BASE64_URL : BASE64, +pads)
      : textOnly(onBytes(toBase64, this, { alphabet }));
  },
});
implement(Uint8Array, {
  fromHex(text) {
    const binary = typeof text === "string" ? unpackDigits(text, 4) : undefined;
    if (binary !== undefined && 2 * binary.length === text.length) return arrayOf(binary);
    return decoded(onBytes(fromHex, undefined, text));
  },
  fromBase64(text, options) {
    const alphabet = typeof text === "string" ? alphabetIn(options, "fromBase64") : "";
    const lastChunkHandling = isAlphabet(alphabet) ? options?.lastChunkHandling : undefined;
    if (typeof text === "string" && isAlphabet(alphabet) && lastChunkHandling === undefined) {
      const others = alphabet === "base64url" ? "+/" : "-_";
      const isWhole = text.length & 3 ? (text.length & 3) > 1 && !text.endsWith("=") : !text.endsWith("===");
      const binary =
        isWhole && !text.includes(others[0]) && !text.includes(others[1]) ? unpackDigits(text, 6) : undefined;
      if (binary !== undefined) return arrayOf(binary);
    }
    return decoded(onBytes(fromBase64, undefined, text, { alphabet, lastChunkHandling }));
  },
});
