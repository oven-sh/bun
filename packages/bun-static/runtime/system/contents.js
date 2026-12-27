// What a Blob or a body holds, as Blob in src/jsc/webcore_types.rs. What is only true of files is in bunfile.js.

const { decodeText, copyOf, newInEngine, readInEngine } = require("./interfaces");

/** What is known about the bytes of a body. They were a string, or they come through a stream that the program has not made. */
const [WAS_TEXT, NATIVE_STREAM] = [1, 2];
/** Or "fetch" has taken a coding off. */
const DECODED_FROM = { "__proto__": null, "gzip": 4, "x-gzip": 4, "deflate": 8, "br": 16, "zstd": 32 };
const DECODED = 60;

/** "given" is what the program sees. A slice inherits the type unless it is "custom", which is none that Bun knows. */
const newType = (given, header = given, isCustom = false) => ({ given, header, isCustom: !!isCustom });
const [NO_TYPE, TEXT_TYPE] = [newType(""), newType("text/plain;charset=utf-8")];
const [typesOfScripts, typesOfHeaders] = [new Map(), new Map()];
/** No type that Bun knows is nearly so long. A longer one needs one copy at most. */
const LONG_TYPE = 1024;
function longTypeOfHeader(text) {
  // Only the start of each half counts.
  const slash = text.indexOf("/") >>> 0;
  const known = typeOfHeader(text.slice(0, Math.min(slash, 64)) + text.slice(slash, slash + 64));
  return known.isCustom ? newType($prelude.withoutOwner(text.toWellFormed()), undefined, true) : known;
}
function longTypeOfScript(text) {
  const lower = $sys.typeInLowerCase(text);
  if (!lower) throw new RangeError("Out of memory");
  return newType(lower, lower, true);
}
function typeIn(recent, text) {
  if (text.length > LONG_TYPE) return recent === typesOfHeaders ? longTypeOfHeader(text) : longTypeOfScript(text);
  let type = recent.get(text);
  if (type) return type;
  type = newType(...$sys.typeOfText(text, recent === typesOfHeaders));
  if (recent.size > 63) recent.clear();
  return (text.length < 64 && recent.set(text, type), type);
}
/** Undefined if it is not valid. */
const typeOfScript = text => (!text ? NO_TYPE : /[^ -~]/.test(text) ? undefined : typeIn(typesOfScripts, text));
const typeOfHeader = text => typeIn(typesOfHeaders, text);
const isString = x => typeof x === "string" || x instanceof String;

const NO_BYTES = new Uint8Array(0);
class Part {
  /** Never changed, and perhaps shared. Undefined for a file, and the engine's if they are huge. */
  bytes;
  /** The Range of a file. */
  range;
  mime = NO_TYPE;
  typeWasSet = false;
  /** It is of the interface File. */
  isFile = false;
  /** It was made of texts, or read as one, and those were ASCII. A server then names it a text. */
  isAscii = false;
  facts = 0;
  lastModified = 0;
  /** That of the file of the executable that its bytes are from. */
  embeddedSize;
  /** One that has been given to it. */
  name;
  constructor(bytes, range) {
    this.bytes = bytes;
    this.range = range;
  }
  copy() {
    const out = new Part(this.bytes, this.range?.copy());
    [out.mime, out.typeWasSet, out.isFile, out.isAscii] = [this.mime, this.typeWasSet, this.isFile, this.isAscii];
    [out.facts, out.lastModified, out.name] = [this.facts, this.lastModified, this.name];
    out.embeddedSize = this.embeddedSize;
    return out;
  }
  typed(mime, wasSet = true) {
    return ((this.mime = mime), (this.typeWasSet = wasSet), this);
  }
  get type() {
    return this.mime.header;
  }
  /** Whether a request names the type. */
  get hasOwnType() {
    return !!this.type && (this.typeWasSet || !!this.range);
  }
  get shownName() {
    return this.name ?? this.range?.store.path;
  }
  /** The path or the descriptor, with "from", "limit" and "isSlice". */
  get file() {
    return this.range?.describe();
  }
  /** A promise of all of it. */
  read(how, convert = valueOfBlobBytes) {
    if (how === "blob") return Promise.resolve(require("./blobs").blobOf(this));
    if (this.range) return this.range.read(bytes => valueOfBlobBytes(bytes, how, true), how === "text");
    try {
      const value = convert(this.bytes, how, false);
      if (how === "text") this.isAscii ||= value.length === this.bytes.length && !!value && !value.includes("\ufffd");
      return Promise.resolve(value);
    } catch (error) {
      return Promise.reject(error);
    }
  }
  /** The state of a new stream. */
  source(chunkSize = 0, range = this.range) {
    const { lazySource, emptySource } = require("./readable");
    if (this.bytes === NO_BYTES) return emptySource();
    return lazySource(range ? range.feed() : new MemoryFeed(this, chunkSize), this.facts | NATIVE_STREAM);
  }
}
/** Takes the bytes for good. */
const partOfBytes = bytes => new Part(bytes.length ? bytes : NO_BYTES);

const [FIRST_CHUNK, USUAL_CHUNK, LARGEST_CHUNK] = [2 ** 14, 2 ** 18, 2 ** 21];
/** As ByteBlobLoader.rs. */
class MemoryFeed {
  #part;
  #chunkSize;
  /** Nothing else has them. */
  ownsBytes = false;
  constructor(part, chunkSize) {
    this.#part = new Part(part.bytes);
    if (part.typeWasSet && part.type) this.#part.typed(part.mime);
    this.#chunkSize = chunkSize;
  }
  open(source) {
    const [{ bytes }, { DONE, upon }] = [this.#part, require("./readable")];
    const size = Math.max(Math.min(this.#chunkSize || Infinity, bytes.length, LARGEST_CHUNK), USUAL_CHUNK);
    let at = 0;
    const give = count => source.enqueue(copyOf(bytes.subarray(at, (at += count))));
    source.onPull = () => {
      if (at < bytes.length) give(at === FIRST_CHUNK ? size : Math.min(2 * size, LARGEST_CHUNK));
      if (at >= bytes.length) upon(DONE, () => source.close());
      return DONE;
    };
    source.start();
    bytes.length ? give(FIRST_CHUNK) : source.close();
  }
  cancel() {}
  /** Without taking it. */
  get part() {
    return this.#part;
  }
  lift() {
    return this.ownsBytes ? this.#part.bytes : this.#part;
  }
  read(how) {
    return this.#part.read(how, this.ownsBytes ? valueOfBytes : valueOfBlobBytes);
  }
  makeReal() {
    if (this.ownsBytes) return readInEngine("Response", "body", newInEngine("Response", this.#part.bytes));
    return require("./blobs").realBlobOf(this.#part).stream(this.#chunkSize);
  }
}

function jsonOf(text, wasEmpty = !text) {
  if (wasEmpty) throw new SyntaxError("Unexpected end of JSON input");
  return $prelude.parseJSON(text);
}
/** A Uint8Array that has all of its buffer. Bytes that are "own" are given away, and so need no copy. */
function arrayOf(bytes, isOwn) {
  if (!isOwn || bytes.buffer.byteLength !== bytes.length || !bytes.length) return copyOf(bytes);
  return Object.getPrototypeOf(bytes) === Uint8Array.prototype ? bytes : new Uint8Array(bytes.buffer);
}
const hasMark = bytes => bytes.length > 2 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
/** "how" is the name of the method that reads them. */
function valueOfBytes(bytes, how, isOwn) {
  if (how === "bytes") return arrayOf(bytes, isOwn);
  if (how === "arrayBuffer") return arrayOf(bytes, isOwn).buffer;
  if (how === "blob") return require("./blobs").blobOf(partOfBytes(bytes));
  const from = hasMark(bytes) ? 3 : 0;
  const value =
    how === "text"
      ? (isOwn && bytes.length > FIRST_CHUNK && $sys.joinAscii([bytes], true)) || decodeText(bytes, from)
      : ($prelude.parseBytes(bytes, from, bytes.length) ?? jsonOf(decodeText(bytes, from), !bytes.length));
  return (isOwn && $sys.freeBytes(bytes), value);
}
/** Unlike a body, a Blob heeds the mark of UTF-16. */
function valueOfBlobBytes(bytes, how, isOwn) {
  if (how === "json" && bytes.length === 3 && hasMark(bytes)) return jsonOf("");
  if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xfe || (how !== "text" && how !== "json"))
    return valueOfBytes(bytes, how, isOwn);
  const text = Buffer.from(bytes).toString("utf16le", 2);
  return how === "text" ? text : $prelude.parseJSON(text);
}

// prettier-ignore
module.exports = { WAS_TEXT, NATIVE_STREAM, DECODED_FROM, DECODED, NO_TYPE, TEXT_TYPE, NO_BYTES, newType, typeOfScript, typeOfHeader, isString,
  Part, partOfBytes, jsonOf, valueOfBytes };
