// Blob and File, as src/runtime/webcore/Blob.rs. The engine gets a copy of one.
// Spelled: Blob\b|\bFile\b|stream/consumers

// prettier-ignore
const { IN_ENGINE, OURS, newInEngine, readInEngine, callInEngine, constructInEngine, withOwnProperties, asInterface, hide, codedTypeError, bytesIn, copyOf, decodeText, encodeText, joinBytes } = require("./interfaces");
const { NO_TYPE, NO_BYTES, typeOfScript, isString, Part, partOfBytes } = require("./contents");

/** Also the time of what has none. */
const UNKNOWN = 2 ** 52 - 1;

/** Before a getter or a conversion, which may change those buffers. */
function copyChunks(chunks, from) {
  for (let n = from; n < chunks.length; n++)
    if (typeof chunks[n] !== "string" && !$prelude.isHost(chunks[n])) chunks[n] = copyOf(chunks[n]);
  return chunks.length;
}

/** A Part, or else what to give to the engine instead of the list. */
function joined(list) {
  if (list == null) return new Part(NO_BYTES);
  const whole = bytesIn(list);
  if (whole) return partOfBytes(copyOf(whole));
  if (!Array.isArray(list) || $prelude.partsOfProxy(list)) return list;
  const [{ length }, chunks] = [list, []];
  let [isForEngine, copied, characters, size] = [false, 0, 0, 0];
  let isRegular = $prelude.isRegularArray(list) || ($prelude.isHost(list) && $prelude.engine("isRegularArray", list));
  for (let n = 0; n < length; n++) {
    if (!isRegular) copied = copyChunks(chunks, copied);
    const item = list[n];
    const part = typeof item === "object" && partOf(item);
    if (part && length === 1) return part.copy();
    const known =
      typeof item === "string" ? item : part ? (part.bytes ?? "") : item == null && length > 1 ? "" : bytesIn(item);
    if (known !== undefined) chunks.push(known);
    else if ($prelude.isHost(item)) (chunks.push(item), (isForEngine = true));
    else {
      if ($isObject(item)) copied = copyChunks(chunks, copied);
      chunks.push(`${item}`);
      if ($isObject(item)) isRegular &&= $prelude.isRegularArray(list);
    }
    characters += (part ? part.isAscii : typeof chunks[n] === "string") ? chunks[n].length : NaN;
    if (!isForEngine) size += chunks[n].length;
  }
  if (isForEngine || size >= 2 ** 31) return chunks;
  const out = partOfBytes(length === 1 && typeof chunks[0] === "string" ? encodeText(chunks[0]) : joinBytes(chunks));
  out.isAscii = length > 0 && characters === out.bytes.length;
  return out;
}
function withType(part, type) {
  const mime = isString(type) && typeOfScript(`${type}`);
  if (mime) part.typed(mime);
  return part.type ? part : part.typed(NO_TYPE, false);
}

/** By their bytes, so that a large Blob is only copied once, however many bodies have it. */
const realBlobs = new WeakMap();
function realBytesOf({ bytes, isAscii }) {
  // Unlike an empty Blob, an empty slice has a store.
  if (!bytes.length && bytes !== NO_BYTES)
    return callInEngine("Blob", "slice", newInEngine("Blob", [new Uint8Array(1)]), [0, 0]);
  const known = realBlobs.get(bytes);
  if (known?.isAscii === isAscii) return newInEngine("Blob", [known.real]);
  const real = newInEngine("Blob", [isAscii && !$prelude.isHost(bytes) ? decodeText(bytes) : bytes]);
  if (bytes.length < 2 ** 15) return real;
  // Most cross only once.
  realBlobs.set(bytes, realBlobs.has(bytes) ? { isAscii, real: newInEngine("Blob", [real]) } : undefined);
  return real;
}
function amendedBlob(real, part) {
  const { range, mime } = part;
  const extent = range
    ? [
        range.from,
        range.size,
        range.isSlice,
        range.endsLikeStream,
        range.askedSize,
        ...range.store.amendments(range.isSlice),
      ]
    : [];
  const type = [mime.given, mime.given === mime.header, mime.isCustom, part.typeWasSet];
  if ($prelude.engine("amend", real, ...type, part.facts, ...extent)) range.store.real ??= real;
  else if (range) range.store.isInMemory = true;
  return real;
}
function realBlobOf(part, file) {
  const { range, name, lastModified } = part;
  const real = amendedBlob(range ? (file ?? $inEngine("Bun.file")(range.store.target)) : realBytesOf(part), part);
  if (part.isFile) {
    const made = constructInEngine(File, File, [[real], part.shownName ?? "", { lastModified }]);
    // That of a form may have no name.
    if (part.shownName === undefined) made.name = undefined;
    return made;
  }
  if (name !== undefined) real.name = name;
  return real;
}
const isInput = blob => storedPartOf(blob).range?.store.target === 0 && blob === require("./standardInput").blob;
/** The stream only crosses if the engine asks that Blob for it. */
const lendStream = (real, stream) => $prelude.engine("lendStream", real, () => stream);
function makeRealBlob() {
  const part = storedPartOf(this);
  const isFirst = part.range && !part.range.store.real;
  const real = realBlobOf(part, isInput(this) ? $prelude.original("Bun.stdin") : undefined);
  if (isFirst) part.range.store.giveAway();
  if (onlyStreamOf(this)) lendStream(real, onlyStreamOf(this));
  return withOwnProperties(real, this);
}
/** Once the engine has a Blob of a file, it alone remembers the size. */
const realFileOf = (blob, { range }) =>
  range && !range.store.isEmbedded && !range.store.isInMemory && $prelude.crossed(blob);
function currentPartOf(o) {
  const part = storedPartOf(o);
  const real = part?.range && realFileOf(o, part);
  return (real && part.range.follow(real), part);
}
/** The program writes to its file, so the size that was asked for is out of date. */
function forgetSize(blob) {
  const part = storedPartOf(blob);
  part?.range?.forgetSize(realFileOf(blob, part));
}

const wholeNumber = x => Math.trunc(x) || 0;
function sliceOf(part, start, end, type) {
  const { bytes, range } = part;
  if (range ? range.isEmptyForGood() : !bytes.length) return new Part(NO_BYTES);
  if (isString(start)) [start, end, type] = [undefined, undefined, start];
  else if (isString(end)) [end, type] = [undefined, end];
  const first = typeof start === "number" ? wholeNumber(start) : 0;
  const last = typeof end === "number" ? wholeNumber(end) : undefined;
  const known = range ? range.size || UNKNOWN : bytes.length;
  const onDisk = first < 0 || last < 0 ? range?.sizeOnDisk() : undefined;
  const size = onDisk ?? known;
  const clamped = n => (n < 0 ? Math.max(n + size, 0) : Math.min(n, size));
  const from = clamped(first);
  // More from the end than there is: that is the whole file, which can grow.
  const isWhole = !from && last === undefined && known === UNKNOWN;
  if (isWhole && onDisk !== undefined) range.store.measure();
  const count = isWhole ? UNKNOWN : Math.max(clamped(last ?? size) - from, 0);
  const mime = (isString(type) && typeOfScript(`${type}`)) || NO_TYPE;
  const out = part.copy().typed(mime.header || part.mime.isCustom ? mime : part.mime, part.typeWasSet || mime.isCustom);
  range
    ? out.range.narrow(from, count, from > 0 || last !== undefined)
    : (out.bytes = bytes.subarray(from, from + count));
  return out;
}

let storedPartOf, onlyStreamOf;
/** Undefined unless it is a static Blob. */
function partOf(o) {
  const part = currentPartOf(o);
  return (part?.range?.store.isEmbedded && part.range.load(part), part);
}
class Blob {
  #part;
  /** What has been assigned, in a list. */
  #name;
  /** A descriptor has only one, unless this is a slice of a regular file. */
  #stream;
  constructor(list = undefined, options) {
    const part = list === OURS ? options : joined(list);
    if (!(part instanceof Part)) return constructInEngine(Blob, new.target, [part, options]);
    this.#part = list === OURS ? part : withType(part, $isObject(options) ? $optionsIn(options).type : undefined);
    $prelude.crossesAs(this, makeRealBlob);
  }
  arrayBuffer() {
    return partOf(this).read("arrayBuffer");
  }
  bytes() {
    return partOf(this).read("bytes");
  }
  delete(...args) {
    return require("./writes").unlink(this, ...args);
  }
  exists() {
    return Promise.resolve(this.#part.range?.exists(realFileOf(this, this.#part)) ?? true);
  }
  formData() {
    return require("./forms").formOfBlob(partOf(this));
  }
  image() {
    return IN_ENGINE;
  }
  json() {
    return partOf(this).read("json");
  }
  get lastModified() {
    const { range, isFile, lastModified } = this.#part.range ? currentPartOf(this) : this.#part;
    if (!range || range.store.isEmbedded) return isFile ? lastModified : UNKNOWN;
    return range.store.lastModified;
  }
  get name() {
    return this.#name ? this.#name[0] : this.#part.shownName;
  }
  set name(value) {
    if (!storedPartOf(this) || $prelude.crossed(this))
      $prelude.engine("reflect", "set", $prelude.original("Blob").prototype, "name", value, this);
    if (!storedPartOf(this) || (value != null && !isString(value))) return;
    this.#part.name = value == null ? undefined : `${value}`;
    this.#name = [value];
  }
  get size() {
    const part = this.#part;
    return part.range ? part.range.askForSize(realFileOf(this, part)) : part.bytes.length;
  }
  slice(start = undefined, end, type) {
    return blobOf(sliceOf(currentPartOf(this), start, end, type));
  }
  stat() {
    return this.#part.range?.store.stat();
  }
  stream(chunkSize = undefined) {
    if (this.#stream) return this.#stream;
    if (chunkSize != null && typeof chunkSize !== "number") return IN_ENGINE;
    if (isInput(this)) return require("./standardInput").streamOfInput();
    const part = partOf(this);
    const { range } = part;
    const isDescriptor = typeof range?.store.target === "number";
    const real = isDescriptor && $prelude.crossed(this);
    if (real && (this.#stream = $prelude.engine("lendStream", real))) return this.#stream;
    const source = part.source(chunkSize > 0 && chunkSize < 2 ** 51 ? Math.trunc(chunkSize) : 0);
    const stream = require("./readable").streamOf(source);
    if (!isDescriptor || (range.isSlice && range.sizeOnDisk() !== undefined)) return stream;
    if (real) lendStream(real, stream);
    return (this.#stream = stream);
  }
  text() {
    return partOf(this).read("text");
  }
  get type() {
    return this.#part.mime.given;
  }
  unlink(...args) {
    return require("./writes").unlink(this, ...args);
  }
  write(...args) {
    return require("./writes").write(this, ...args);
  }
  writer(...args) {
    return require("./writes").writer(this, ...args);
  }
  static {
    storedPartOf = $hasBlobBrand = o => ($isObject(o) && #part in o ? o.#part : undefined);
    onlyStreamOf = blob => blob.#stream;
    asInterface(this, storedPartOf);
    for (const [key, value] of Object.entries({ slice: 2, stream: 1, write: 2, writer: 1 }))
      Object.defineProperty(this.prototype[key], "length", { value });
  }
}
const blobOf = part => new Blob(OURS, part);

/** It shares the prototype of Blob. */
function File(list, name, options = undefined) {
  if (!new.target) throw new TypeError("Class constructor File cannot be invoked without 'new'");
  if (arguments.length < 2)
    throw codedTypeError("ERR_INVALID_ARG_TYPE", "new File(bits, name) expects at least 2 arguments");
  const [text, part] = [`${name}`, joined(list)];
  if (!(part instanceof Part)) return constructInEngine(File, new.target, [part, text, options]);
  const given = $isObject(options) ? $optionsIn(options) : undefined;
  withType(part, given?.type);
  const time = given?.lastModified;
  const number = time === undefined ? now() : +time;
  [part.name, part.isFile, part.lastModified] = [text, true, number === number ? number : 0];
  return Reflect.construct(
    Blob,
    [OURS, part],
    new.target === File || !$isObject(new.target.prototype) ? Blob : new.target,
  );
}
const { now } = Date;
const hasInstance = Function.prototype[Symbol.hasInstance];
Object.defineProperty(File, "prototype", { value: Blob.prototype, writable: false });
hide(File, Symbol.hasInstance, function (o) {
  return this === File ? (storedPartOf(o)?.isFile ?? $isEngineInstance(o, "File")) : hasInstance.call(this, o);
});

$prelude.arrivesAs($prelude.original("File"), File);
$prelude.arrivesAs($prelude.original("File").prototype, Blob.prototype);
$provide("Blob", Blob);
$provide("File", File);
$provide("node:buffer.Blob", Blob);
$provide("node:buffer.File", File);
/** Undefined if the engine has to make it. */
function cloneOfBlob(blob) {
  const part = partOf(blob).copy();
  part.facts = 0;
  if (!part.range) return blobOf(part);
}

module.exports = {
  storedPartOf,
  cloneOfBlob,
  forgetSize,
  UNKNOWN,
  Blob,
  File,
  blobOf,
  partOf,
  realBlobOf,
};
