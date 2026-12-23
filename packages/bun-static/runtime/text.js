// Decoders of UTF-8, and the order of text.

/** The build makes these objects too, and must not list their slots. */
const setState = (o, state) => Object.defineProperty(o, "$$decoding", { value: state });
const markCopied = o => Object.defineProperty(o, "$$isCopied", { value: true });
__native(setState, (o, state) => ((o.$$decoding = state), o));
__native(markCopied, o => ((o.$$isCopied = true), o));
const stateOf = decoder => ($runtimeOnly(), decoder.$$decoding ?? badReceiver());
/** Holds back a character that is cut off. `isStrict` leaves out one that cannot turn out valid. */
function decodeChunk(state, chunk, isLast, isStrict) {
  const { held } = state;
  if (isLast) state.held = "";
  if (held && chunk.length > HUGE) needBuffer(held.length + chunk.length);
  const bytes = held ? filledWith($typed("Buffer", held.length + chunk.length), held) : chunk;
  if (held) $c_bytes_move(bytes, held.length, chunk, 0, chunk.length);
  let at = bytes.length - 1;
  while (at > 0 && at > bytes.length - 3 && bytes[at] >> 6 === 2) at--;
  const [first, second] = [bytes[at] | 0, bytes[at + 1] ?? NaN];
  const size = first < 0xc0 ? 0 : first < 0xe0 ? 2 : first < 0xf0 ? 3 : first < 0xf8 ? 4 : 0;
  const isInvalid =
    first < 0xc2 ||
    first > 0xf4 ||
    second < (first === 0xe0 ? 0xa0 : first === 0xf0 ? 0x90 : 0) ||
    second > (first === 0xed ? 0x9f : first === 0xf4 ? 0x8f : 255);
  const end = !isLast && at + size > bytes.length && !(isStrict && isInvalid) ? at | 0 : bytes.length;
  if (end > HUGE) needRoomToDecode(bytes, 0, end, "utf8");
  state.held = $c_bytes_text(bytes, end, bytes.length, 0);
  return $c_bytes_text(bytes, 0, end, 1);
}

/** For base64 and UTF-16. It holds back a group that is cut off, and half of a pair of surrogates. */
function decodeGroups(state, chunk, isLast) {
  "use rare";
  const [held, encoding] = [textOnly(state.held), textOnly(state.encoding)];
  if (isLast) state.held = "";
  if (held && chunk.length > HUGE) needBuffer(held.length + chunk.length);
  const bytes = held ? filledWith($typed("Buffer", held.length + chunk.length), held) : chunk;
  if (held) $c_bytes_move(bytes, held.length, chunk, 0, chunk.length);
  let end = isLast ? bytes.length : bytes.length - (bytes.length % (encoding === "utf16le" ? 2 : 3));
  if (encoding === "utf16le" && !isLast && bytes[end - 1] >> 2 === 0x36) end -= 2;
  state.held = $c_bytes_text(bytes, end | 0, bytes.length, 0);
  return textOfBytes(bytes, 0, end | 0, encoding);
}
/** A sum does not ask for room by itself. */
const withEnd = (text, end) => (text.length > HUGE && end ? [text, end].join("") : text + end);
const WINDOWS_1252 = "€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ";
function fromWindows1252(bytes) {
  "use rare";
  let [out, from] = ["", 0];
  const text = latin1Of(bytes);
  for (let at = 0; at < text.length; at++)
    if (text.charCodeAt(at) >> 5 === 4) {
      if (!from && text.length > HUGE) needRoom(2 * text.length);
      [out, from] = [out + text.slice(from, at) + WINDOWS_1252.charAt(text.charCodeAt(at) & 31), at + 1];
    }
  return out + text.slice(from);
}
function fromUTF16(state, bytes, isLast) {
  "use rare";
  const isCut = isLast && (state.held.length + bytes.length) & 1;
  const text = decodeGroups(state, bytes, isLast);
  return withEnd(text.toWellFormed(), isCut && text.charCodeAt(text.length - 1) >> 10 !== 0x36 ? "\ufffd" : "");
}
// prettier-ignore
const encodingOfLabel = label => isUTF8(label) || label === "UTF-8" ? "utf8" : label === "utf-16le" || label === "utf-16" ? "utf16le" : label === "latin1" || label === "ascii" || label === "iso-8859-1" || label === "windows-1252" ? "latin1" : "";
const labelOf = ({ encoding, other }) =>
  other ? textOnly(encoding) : encoding === "latin1" ? "windows-1252" : encoding === "utf16le" ? "utf-16le" : "utf-8";
const otherDecoder = (label, options) => hostOnly(engine("new", TextDecoder, label, options));

provideClass(
  "TextEncoder",
  function () {
    markCopied(this instanceof TextEncoder ? this : refuse("globalThis", "TextEncoder"));
  },
  {
    get encoding() {
      return "utf-8";
    },
    encode(given = "") {
      const text = `${given}`;
      if (__inParts && text.length > MAX_BYTES / 3 && isTooLongToEncode(text, "utf8"))
        return engine("new", Uint8Array, bufferOfText(text, "utf8").buffer);
      if (text.length > HUGE) return encodedInto(new Uint8Array(roomForUTF8(text)), text);
      const binary = utf8Of(text);
      return filledWith(new Uint8Array(binary.length), binary);
    },
    encodeInto(given, bytes) {
      const text = `${given}`;
      if (!$is(bytes, "typed") || !isBytes(bytes)) return fallBack(TextEncoder.prototype.encodeInto, this, text, bytes);
      let [read, written] = [0, 0];
      if (text.length > HUGE) ({ read, written } = encodeInPortions(text, bytes));
      else {
        const binary = $c_str_utf8(text.slice(0, bytes.length + 1));
        for (written = $min(binary.length, bytes.length); binary.charCodeAt(written) >> 6 === 2;) written--;
        $c_bytes_write(bytes, 0, binary.slice(0, written));
        read = written === binary.length ? text.length : $c_bytes_text(bytes, 0, written | 0, 1).length;
      }
      return { read, written };
    },
  },
);
/** Its bytes may be too many for a string. */
function encodeInPortions(text, bytes) {
  "use rare";
  let [read, written] = [0, 0];
  for (let fits = true; fits && read < text.length;) {
    const end = read + $min(bytes.length - written + 1, HUGE);
    const part = text.slice(
      read,
      text.charCodeAt(end - 1) >> 10 === 0x36 && text.charCodeAt(end) >> 10 === 0x37 ? end + 1 : end,
    );
    const binary = $c_str_utf8(part);
    let count = $min(binary.length, bytes.length - written) | 0;
    while (binary.charCodeAt(count) >> 6 === 2) count--;
    $c_bytes_write(bytes, written, binary.slice(0, count));
    fits = count === binary.length;
    read = (read + (fits ? part : $c_bytes_text(bytes, written, (written + count) >>> 0, 1)).length) | 0;
    written = (written + count) >>> 0;
  }
  return { read, written };
}
/** A worker could change shared bytes between two looks at them. */
function unshared(bytes) {
  if (!(__open && engineLeads && isSharedBuffer(bytes.$$buffer))) return bytes;
  if (bytes.length > HUGE) needRoomForBytes(bytes.length);
  const copy = $typed("Buffer", bytes.length);
  return ($c_bytes_move(copy, 0, bytes, 0, bytes.length), copy);
}
provideClass(
  "TextDecoder",
  function (label = "utf-8", options = undefined) {
    if (!(this instanceof TextDecoder)) return refuse("globalThis", "TextDecoder");
    const encoding = encodingOfLabel(label);
    const isOurs =
      encoding &&
      (options === undefined || (typeof options === "object" && !(encoding === "utf16le" && options?.fatal)));
    const other = isOurs ? undefined : __mixed ? otherDecoder(label, options) : $c_sys_trap("this encoding");
    setState(markCopied(this), {
      held: "",
      // It cannot be asked for while the decoder is being sent.
      encoding: other ? textOnly(other.encoding) : encoding,
      hasBegun: false,
      fatal: !!options?.fatal && !(__open && isAddition(options, "fatal")),
      ignoreBOM: !!options?.ignoreBOM && !(__open && isAddition(options, "ignoreBOM")),
      other,
    });
  },
  {
    get encoding() {
      return labelOf(stateOf(this));
    },
    get fatal() {
      return !!stateOf(this).fatal;
    },
    get ignoreBOM() {
      return !!stateOf(this).ignoreBOM;
    },
    decode: function decode(given, options) {
      if ($is(this, "host") || stateOf(this).other)
        return textOnly(forward(decode, this.$$decoding?.other ?? this, given, options));
      const [state, isLast] = [stateOf(this), !options?.stream || (__open && isAddition(options, "stream"))];
      const isLent =
        $is(given, "host") &&
        isWorthLending(given) &&
        !(__leavesBytes && $c_host_view_size(idOf(given) | 0, 3) > 2 ** 29);
      const input = isLent ? undefined : localBytes(given, true);
      if (input !== undefined && !$is(input, "object")) refuse("decoder", "decode", input);
      if (options != null && typeof options !== "object" && typeof options !== "function")
        refuse("decoder", "decode", undefined, options);
      if ($is(input, "host") && input.byteLength > (__leavesBytes ? 2 ** 29 : MAX_BYTES))
        throw new RangeError("Out of memory");
      const isBuffer = $is(input, "host")
        ? engine("isAnyArrayBuffer", input)
        : !ArrayBuffer.isView(input) && (input instanceof ArrayBuffer || isSharedBuffer(input));
      if (!isBuffer && $is(input, "object") && ($is(input, "host") || !ArrayBuffer.isView(input)))
        refuse("decoder", "decode", 0);
      const [bytes, { held }] = [
        unshared(
          borrowedBytes(isLent ? given : !isBuffer ? (input ?? "") : input.byteLength ? new Uint8Array(input) : ""),
        ),
        state,
      ];
      if (state.encoding === "latin1") return fromWindows1252(bytes);
      const { hasBegun } = state;
      if (isLast) state.hasBegun = false;
      const text =
        state.encoding === "utf16le" ? fromUTF16(state, bytes, isLast) : decodeChunk(state, bytes, isLast, true);
      const hasMark = !hasBegun && !state.ignoreBOM && text.charCodeAt(0) === 0xfeff;
      if (state.fatal && text.includes("\ufffd") && utf8Of(text) + state.held !== held + latin1Of(bytes)) {
        state.held = "";
        throw withCode(
          new TypeError("The encoded data was not valid for encoding utf-8"),
          "ERR_ENCODING_INVALID_ENCODED_DATA",
        );
      }
      if (!isLast && text) state.hasBegun = true;
      return hasMark ? text.slice(1) : text;
    },
  },
);
for (const name of ["TextEncoder", "TextDecoder"])
  addUnlisted(`${name}.prototype`, "$$send", function () {
    "use reserve";
    const state = this.$$decoding;
    sendCopy("coder", !!state && labelOf(state), !!state?.fatal, !!state?.ignoreBOM);
  });

const makeSlot = o => o;
function makeRealDecoder() {
  return decoderInEngine(this);
}
function decoderInEngine(decoder) {
  const state = stateOf(decoder);
  if (state.other) return state.other;
  const other = (state.other = hostOnly(engine("new", __module("node:string_decoder").StringDecoder, state.encoding)));
  return (other.write(bytesOf(state.held, "latin1")), other);
}
function stateOfDecoder(decoder) {
  if (__open && ($runtimeOnly(), !decoder?.$$decoding))
    throw new CodedTypeError('Value of "this" must be of type StringDecoder', "ERR_INVALID_THIS");
  return stateOf(decoder);
}
// Old code calls this constructor on an object of its own.
provideClass(
  "node:string_decoder.StringDecoder",
  function (given) {
    if (__open && !$is(this, "object")) return new (__module("node:string_decoder").StringDecoder)(given);
    const encoding = given == null || isUTF8(given) || given === "UTF-8" ? "utf8" : isLatin1(given) ? "latin1" : given;
    setState(this, { held: "", encoding, other: undefined });
    if (__open && this.constructor === __module("node:string_decoder").StringDecoder) makeSlot(this, makeRealDecoder);
    const isOurs =
      encoding === "utf8" ||
      encoding === "latin1" ||
      encoding === "hex" ||
      encoding === "ascii" ||
      encoding === "base64";
    this.encoding = isOurs
      ? encoding
      : __mixed
        ? textOnly(decoderInEngine(this).encoding)
        : $c_sys_trap("this encoding");
    if (__open) return this;
  },
  {
    write(data) {
      const state = stateOfDecoder(this);
      if (state.other) return textOnly(state.other.write(data));
      if (
        !$is(data, "typed") &&
        (!$is(data, "object") ||
          (__open && !$is(data, "host") && !ArrayBuffer.isView(data) && !(data instanceof ArrayBuffer)))
      )
        return typeof data === "string" ? data : refuse("string decoder", "write", data);
      const bytes = borrowedBytes(data);
      if (state.encoding === "base64") return decodeGroups(state, bytes, false);
      return state.encoding === "utf8"
        ? decodeChunk(state, bytes, false, false)
        : textOfBytes(bytes, 0, bytes.length, textOnly(state.encoding));
    },
    end(...args) {
      const [data] = args;
      const [state, text] = [stateOfDecoder(this), data === undefined ? "" : textOnly(this.write(data))];
      if (state.encoding === "base64" && !state.other) return withEnd(text, decodeGroups(state, bytesOf(""), true));
      return withEnd(text, state.other ? textOnly(state.other.end()) : decodeChunk(state, bytesOf(""), true, false));
    },
    text(bytes, offset) {
      return decoderInEngine(this).text(bytes, offset);
    },
    encoding: undefined,
  },
);
for (const name of ["lastChar", "lastNeed", "lastTotal"])
  addMembers("node:string_decoder.StringDecoder.prototype", {
    get [name]() {
      return decoderInEngine(this)[name];
    },
  });

/** The options of `str_collate`, or undefined. */
function collation(locale, options) {
  if (!isAmerican(locale)) return;
  if (options === undefined) return 0;
  const {
    usage,
    localeMatcher,
    collation,
    numeric,
    caseFirst,
    sensitivity: s = "variant",
    ignorePunctuation,
  } = options;
  const level = s === "variant" ? 0 : s === "base" ? 1 : s === "accent" ? 2 : s === "case" ? 3 : undefined;
  if (level !== undefined && (usage ?? localeMatcher ?? collation ?? caseFirst ?? ignorePunctuation) === undefined)
    return level | (numeric ? 4 : 0);
}
function collate(a, b, how) {
  const order = $c_str_collate(a, b, how | 0);
  return order < 2 ? order : $c_sys_trap("comparing text without ICU's data");
}
/** Adds those of at least so many code units, and returns where they end. */
function addGraphemes(segments, input, from, count) {
  "use shared";
  // Of Latin-1, only CR LF is more than one code unit.
  const ends =
    $c_str_is_wide(input) || count !== input.length || from || input.includes("\r")
      ? ($c_str_graphemes(input, from, count) ?? $c_sys_trap("segmenting text without ICU's data"))
      : "";
  const length = (ends || input).length;
  $reserve(segments, segments.length + length);
  for (let index = from & 0x7fffffff, n = 0; n < length; n++) {
    if (ends && !$c_str_code(ends, n)) continue;
    const end = (from + n + 1) & 0x7fffffff;
    const segment = end === index + 1 ? $c_str_unit($c_str_code(input, index)) : $c_str_slice(input, index, end);
    ($push(segments, { segment, index, input }), (index = end));
  }
  return (from + length) | 0;
}
/** Fills the list. For a long text, returns a function that adds some more instead, or gives a list that covers a position. */
const fillGraphemes = (segments, input) =>
  input.length < 2048 ? void addGraphemes(segments, input, 0, input.length) : graphemesOnDemand(segments, input);
function graphemesOnDemand(segments, input) {
  const state = { segments, input, end: 0, jumps: 0, searches: 0, searched: segments };
  return given => {
    const at = given === undefined ? state.end : numberOnly(given) | 0;
    if (at >= state.end) return at >= state.input.length ? state.segments : moreGraphemes(state, at);
    if ((state.searches = (state.searches + 1) | 0) === state.end) spreadSegments(state);
    return state.searched;
  };
}
/** After many searches among long segments, a list has each of them at all of its positions. */
function spreadSegments(state) {
  "use rare";
  const { segments, end } = state;
  if (end < state.input.length || end - segments.length < 16 || end > 16 * segments.length) return;
  const list = newSegments();
  $reserve(list, end);
  for (let n = 0; n < segments.length; n++) {
    const next = n + 1 < segments.length ? numberOnly($at(segments, n + 1).index) : end;
    while (list.length < next && list.length < end) $push(list, $at(segments, n));
  }
  state.searched = list;
}
function moreGraphemes(state, at) {
  "use rare";
  const { input, end } = state;
  const jumps = at > end && ++state.jumps < 5;
  const segments = jumps ? newSegments() : state.segments;
  if (jumps) addGraphemes(segments, input, $c_str_grapheme_start(input, at), 1);
  else state.end = addGraphemes(segments, input, end, $min(256 + 15 * at, input.length) | 0);
  return segments;
}
function newSegments() {
  "use shared";
  return [];
}
function segmentAt(known, more, given) {
  const at = indexOf(given);
  const segments = more ? more(at) : known;
  if (at < 0 || !$is(segments, "array") || !segments.length) return;
  let low = 0;
  let high = $min(at, segments.length - 1) | 0;
  // Most have one code unit and none has less, so the last that could be it tells the first.
  const excess = numberOnly($at(segments, high).index) - at;
  if (excess <= 0) low = high;
  else if (excess < high--) low = (high + 1 - excess) | 0;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    numberOnly($at(segments, middle).index) > at ? (high = middle - 1) : (low = middle);
  }
  const { segment, index, input } = $at(segments, low);
  if (at < textOnly(input).length) return { segment, index, input };
}
function askForMore(more) {
  "use rare";
  return more().length;
}
/** steps.h takes it for an IndexSteps while the list lasts. */
class SegmentSteps extends Steps {
  constructor(list, more) {
    super();
    this.$$list = list;
    this.$$kind = "values";
    this.$$index = -1;
    this.$$more = more;
  }
  $$step() {
    const next = (this.$$index + 1) & 536870911;
    if (next >= this.$$list.length && !(this.$$more && next < askForMore(this.$$more))) return false;
    return ((this.$$index = next), true);
  }
  $$current() {
    return __open ? this.$$list[this.$$index] : $at(this.$$list, this.$$index);
  }
}
tagged(SegmentSteps, "Segment String Iterator");
// The program may change what it gets. So each iterator has a list of its own, and `containing` gives copies from another.
function knownSegments(input) {
  const items = newSegments();
  return { items, more: fillGraphemes(items, textOnly(input)) };
}
class Segments {
  constructor(input) {
    this.$$input = input;
    this.$$known = undefined;
  }
  containing(at) {
    const { items, more } = (this.$$known ??= knownSegments(this.$$input));
    return segmentAt(items, more, at);
  }
  [Symbol.iterator]() {
    const items = newSegments();
    return new SegmentSteps(items, fillGraphemes(items, this.$$input));
  }
}
const segmentsGraphemes = (locales, options) =>
  (locales === undefined || isAmerican(locales)) &&
  (options === undefined ||
    (typeof options === "object" && options !== null && (options.granularity ?? "grapheme") === "grapheme"));
const OTHER_SEGMENTS = "this use of Intl.Segmenter";
HOST["Intl.Segmenter"] = function Segmenter(locales, options) {
  if (!(this instanceof Segmenter) || !segmentsGraphemes(locales, options)) $unsupported(OTHER_SEGMENTS);
};
HOST["Intl.Segmenter.prototype"] = {
  segment(given) {
    return ($runtimeOnly(), new Segments(`${given}`));
  },
  resolvedOptions: () => $unsupported(OTHER_SEGMENTS),
};

const isWellFormed = s => !$c_str_is_wide(s) || $c_str_is_well_formed(s);
implement(String.prototype, {
  localeCompare(other, locale, options) {
    const [a, b, how] = [textOf(this), `${other}`, collation(locale, options)];
    return how === undefined
      ? numberOnly(onBytes(String.prototype.localeCompare, a, b, locale, options))
      : collate(a, b, how);
  },
  isWellFormed() {
    return isWellFormed(textOf(this));
  },
  toWellFormed() {
    const s = textOf(this);
    if (isWellFormed(s)) return s;
    if (s.length > HUGE && !$c_str_fits(s.length, 1)) throwTooLong();
    return $c_str_well_formed(s);
  },
});
__native(escape, given => {
  const [text, start] = [`${given}`, $c_text_begin()];
  return $c_text_end(start, $c_text_escape(start, text, 0)) ?? throwTooLong();
});
implement(Number.prototype, {
  toLocaleString(locale, options) {
    if (options !== undefined || collation(locale) === undefined)
      return textOnly(onBytes(Number.prototype.toLocaleString, this, locale, options));
    if (!Number.isSafeInteger(this) || Object.is(this, -0))
      return ask("this method of a primitive", this, "toLocaleString");
    let out = `${this}`;
    for (let at = out.length - 3; at > +(this < 0); at -= 3) out = `${out.slice(0, at)},${out.slice(at)}`;
    return out;
  },
});
