// FormData, as src/runtime/webcore/DOMFormData.rs and FormData.rs. Once the engine has seen one, it has its entries.
// Spelled: FormData\b

// prettier-ignore
const { IN_ENGINE, OURS, constructInEngine, callInEngine, withOwnProperties, asInterface, hide, codedTypeError, bytesIn, anyBytesIn, copyOf, decodeText, encodeText, joinBytes, checkGrowth } = require("./interfaces");
const { usvString, iteratorClass, forEachEntry } = require("./records");
const { NO_TYPE, newType, Part, partOfBytes } = require("./contents");

const ENTRY_SIZE = 24;
/** The value of an entry that is no text. */
class Upload {
  constructor(part, name, file) {
    [this.part, this.name, this.file] = [part, name, file];
  }
}
/** The same in less room than a Part takes. */
class ParsedUpload {
  file;
  constructor(bytes, mime, typeWasSet, name) {
    [this.bytes, this.mime, this.typeWasSet, this.name] = [bytes, mime, typeWasSet, name];
  }
  get part() {
    return partOfBytes(this.bytes).typed(this.mime, this.typeWasSet);
  }
}
function shown(value) {
  if (typeof value === "string") return value;
  if (value.file) return value.file;
  const part = value.part.copy();
  [part.isFile, part.name] = [true, value.name || part.name];
  return (value.file = require("./blobs").blobOf(part));
}
/** Whether the engine has to store it. */
const isForeign = value => $prelude.isHost(value) && $inheritsBlob(value);
/** The list has the name of the file, if that was passed. */
function stored(value, rest) {
  const part = $hasBlobBrand?.(value) && require("./blobs").partOf(value).copy();
  if (!part && rest.length) throw new TypeError("Expected argument to be a Blob.");
  if (!part) return usvString(value);
  if (rest[0] !== undefined) return new Upload(part, usvString(rest[0]));
  return new Upload(part, usvString(part.shownName ?? ""), part.isFile ? value : undefined);
}
function removeFrom(list, from, name) {
  let end = from;
  for (let n = from; n < list.length; n += 2)
    if (list[n] !== name) ((list[end++] = list[n]), (list[end++] = list[n + 1]));
  list.length = end;
}
const positionsIn = list => Map.groupBy(allPositions(list), n => list[n]);
const allPositions = list => Array.from({ __proto__: null, length: list.length / 2 }, (_, n) => 2 * n);

const ITERATION = { name: "FormData", listOf: o => $formEntriesOf(o), shown };
const Cursor = iteratorClass(ITERATION);
const LOCKED = { __proto__: null, enumerable: true, writable: false, configurable: false };
class FormData {
  /** Names and values in turn. */
  #list;
  /** Of a long list, by name. Searching it has to have cost more than this does. */
  #positions;
  #searches = 0;
  constructor(key = undefined, list) {
    this.#list = key === OURS ? list : [];
    $prelude.crossesAs(this, this.#makeReal);
  }
  /** The positions of a name, which are only to be read. There may be more than are asked for. */
  #find(name, count) {
    const [list, found] = [this.#list, []];
    if (list.length > 64 && ++this.#searches > 64) return (this.#positions ??= positionsIn(list)).get(name) ?? found;
    if (count < 0) return allPositions(list).filter(n => list[n] === name);
    for (let n = 0; n < list.length; n += 2) if (list[n] === name && found.push(n) === count) break;
    return found;
  }
  #add(name, value) {
    checkGrowth(this.#list.length >> 1, ENTRY_SIZE);
    const at = this.#list.push(name, value) - 2;
    this.#positions?.get(name)?.push(at) ?? this.#positions?.set(name, [at]);
  }
  #remove(name, from) {
    removeFrom(this.#list, from, name);
    [this.#positions, this.#searches] = [undefined, 0];
  }
  #makeReal() {
    const [real, list] = [constructInEngine(FormData, FormData, []), this.#list];
    const append = (...args) => callInEngine("FormData", "append", real, args);
    for (let n = 0; n < list.length; n += 2) {
      const value = list[n + 1];
      if (typeof value === "string" || value.file) append(list[n], shown(value));
      else append(list[n], require("./blobs").realBlobOf(value.part), value.name);
    }
    return (withOwnProperties(real, this), (this.#list = this.#positions = undefined), real);
  }
  static from(input, boundary = undefined) {
    const bytesOf = x => (typeof x === "string" ? encodeText(x) : bytesIn(x));
    const [bytes, mark] = [$hasBlobBrand?.(input)?.bytes ?? bytesOf(input), bytesOf(boundary ?? "")];
    if (!bytes || !mark?.every(byte => byte < 128)) return $inEngine("FormData.from")(...arguments);
    return formOfBytes(bytes, decodeText(mark) || true);
  }
  append(name, value, ...rest) {
    if (typeof value === "string" && !rest.length) return this.#add(usvString(name), value.toWellFormed());
    if (isForeign(value)) return IN_ENGINE;
    this.#add(usvString(name), stored(value, rest));
  }
  delete(name) {
    const found = this.#find((name = usvString(name)), 1);
    if (found.length) this.#remove(name, found[0]);
  }
  get(name) {
    const found = this.#find(usvString(name), 1);
    return found.length ? shown(this.#list[found[0] + 1]) : null;
  }
  getAll(name) {
    return this.#find(usvString(name), -1).map(n => shown(this.#list[n + 1]));
  }
  has(name) {
    return this.#find(usvString(name), 1).length > 0;
  }
  set(name, value, ...rest) {
    if (isForeign(value)) return IN_ENGINE;
    const [list, key, entry] = [this.#list, usvString(name), stored(value, rest)];
    const found = this.#find(key, 2);
    if (!found.length) return this.#add(key, entry);
    list[found[0] + 1] = entry;
    if (found.length > 1) this.#remove(key, found[1]);
  }
  entries() {
    return new Cursor(this, "entries");
  }
  keys() {
    return new Cursor(this, "keys");
  }
  values() {
    return new Cursor(this, "values");
  }
  forEach(f, self = undefined) {
    forEachEntry(ITERATION, this, f, self);
  }
  toJSON() {
    const list = this.#list;
    if (!list.length) return {};
    const valueOf = ([name, places]) => {
      const all = places.map(n => shown(list[n + 1]));
      return [name, all.length > 1 ? all : all[0]];
    };
    const out = Object.fromEntries(Array.from(positionsIn(list), valueOf));
    return Object.defineProperty(out, Symbol.toStringTag, { __proto__: null, value: "FormData", configurable: true });
  }
  get length() {
    return this.#list.length / 2;
  }
  static {
    $formEntriesOf = o => ($isObject(o) && #list in o ? o.#list : undefined);
    const { prototype } = asInterface(this, $formEntriesOf);
    Object.defineProperty(prototype.toJSON, "length", { value: 1 });
    Object.defineProperty(prototype, "toJSON", LOCKED);
    Object.defineProperty(prototype, "length", { enumerable: false, configurable: false });
    Object.defineProperty(this, "from", LOCKED);
    hide(prototype, Symbol.iterator, prototype.entries);
  }
}

// Bodies

const withLineEnds = text => ($sys.isFieldValue(text) ? text : text.replace(/\r\n?|\n/g, "\r\n"));
const escaped = text =>
  $sys.isFieldValue(text) && !text.includes('"')
    ? text
    : text.replace(/["\r\n]/g, c => (c === '"' ? "%22" : c === "\r" ? "%0D" : "%0A"));
/** As from_dom_form_data in Blob.rs. */
function partOfForm(form) {
  const [list, boundary, chunks] = [$formEntriesOf(form), $sys.formBoundary(), []];
  for (let n = 0; n < list.length; n += 2) {
    const value = list[n + 1];
    const start = `--${boundary}\r\nContent-Disposition: form-data; name="${escaped(withLineEnds(list[n]))}"`;
    if (typeof value === "string") {
      chunks.push(`${start}\r\n\r\n${withLineEnds(value)}\r\n`);
      continue;
    }
    const { type, bytes, range } = value.part;
    const named = type && !/[\r\n]/.test(type) ? type : "application/octet-stream";
    chunks.push(
      `${start}; filename="${escaped(value.name)}"\r\nContent-Type: ${named}\r\n\r\n`,
      bytes ?? range.readNow(),
      "\r\n",
    );
  }
  chunks.push(`--${boundary}--\r\n`);
  const type = `multipart/form-data; boundary=${boundary}`;
  return new Part(joinBytes(chunks)).typed(newType(type, type, true));
}
const parseError = message => codedTypeError("ERR_FORMDATA_PARSE_ERROR", message);
const [AMPERSAND, PIECE] = [38, 2 ** 16];
const needRoomToGrow = length => $prelude.needRoom(Math.min(16 * length, 2 ** 32 - 1));
/** A piece at a time, since a native list takes far more room than this one. */
function pairsIn(bytes) {
  const list = [];
  for (let from = 0, to; from < bytes.length; from = to) {
    to = bytes.indexOf(AMPERSAND, from + PIECE) >>> 0;
    const piece = !from && to > bytes.length ? bytes : bytes.subarray(from, to);
    const found = !(from && $prelude.isHeapNearlyFull()) && ($sys.plainPairs(piece) ?? $sys.formPairs(piece));
    if (!found) throw new RangeError("Out of memory");
    if (piece === bytes) return found;
    needRoomToGrow(list.length + found.length);
    for (const text of found) list.push(text);
  }
  return list;
}
/** The encoding is a boundary, or true for that of an address. A file that is most of bytes that are "own" needs no copy. */
function formOfBytes(bytes, encoding, isOwn) {
  if ($prelude.isHost(bytes)) return $inEngine("FormData.from")(bytes, encoding === true ? undefined : encoding);
  if (encoding === true) return new FormData(OURS, pairsIn(bytes));
  const list = [];
  for (let rest = bytes; rest;) rest = addEntries(list, rest, encoding, isOwn ? 0.8 * bytes.length : Infinity);
  return new FormData(OURS, list);
}
/** Returns the bytes that are left, if there are very many entries. */
function addEntries(list, bytes, boundary, mostCopied) {
  const found = $sys.formParts(bytes, boundary);
  if (!found) throw new RangeError("Out of memory");
  if (typeof found === "string") throw parseError(`FormData parse error ${found}`);
  let nextLook = list.length ? 0 : 2 ** 20;
  for (let n = 0, to = 0, mime = NO_TYPE; n < found.length;) {
    if (n === found.length - 1) return bytes.subarray(to, found[n]);
    const [name, from, size, isFile] = [found[n++], found[n++], found[n++], found[n++]];
    to = from + size;
    checkGrowth(list.length >> 1, ENTRY_SIZE);
    if (from > nextLook) {
      if ($prelude.isHeapNearlyFull()) throw new RangeError("Out of memory");
      (needRoomToGrow(list.length + PIECE), (nextLook = from + PIECE));
    }
    if (!isFile) {
      list.push(name, decodeText(bytes, from, to));
      continue;
    }
    const [filename, given, header, isCustom, wasSet] = [found[n++], found[n++], found[n++], found[n++], found[n++]];
    if (given !== mime.given || header !== mime.header || !!isCustom !== mime.isCustom)
      mime = newType(given, header, isCustom);
    const content = bytes.subarray(from, to);
    list.push(name, new ParsedUpload(size > mostCopied ? content : copyOf(content), mime, !!wasSet, filename));
  }
}
const formOfPromise = (promise, encoding) =>
  require("./consumers").converted(promise, bytes => formOfBytes(anyBytesIn(bytes), encoding, true));
function formOfBody(body, type) {
  const encoding = $sys.formEncoding(type);
  if (encoding === undefined) return Promise.reject(new RangeError("Out of memory"));
  if (encoding !== false) return formOfPromise(body.read("bytes"), encoding);
  return Promise.reject(parseError("Can't decode form data from body because of incorrect MIME type/boundary"));
}
function formOfBlob(part) {
  if (part.bytes?.length === 0) return Promise.resolve(new FormData());
  const encoding = $sys.formEncoding(part.type);
  if (encoding === undefined) return Promise.reject(new RangeError("Out of memory"));
  return require("./consumers").converted(part.read("bytes"), bytes => {
    if (encoding === false) throw new Error("Invalid encoding");
    return formOfBytes(bytes, encoding, true);
  });
}

$provide("FormData", FormData);
$provide("Bun.readableStreamToFormData", function readableStreamToFormData(stream, boundary = undefined) {
  const source = $readableStateOf?.(stream);
  if (!source) return $inEngine("Bun.readableStreamToFormData")(stream, boundary);
  return require("./consumers")
    .consume(source, "blob")
    .then(blob => FormData.from(blob, boundary));
});
module.exports = { FormData, partOfForm, formOfBody, formOfBlob };
