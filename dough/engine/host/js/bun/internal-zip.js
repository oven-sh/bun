// From Bun's src/js/internal/zip by tools/port-node.ts
"use strict";
const { $ERR_ILLEGAL_CONSTRUCTOR, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_STATE, $ERR_ZIP_ARCHIVE_TOO_LARGE, $ERR_ZIP_ENTRY_NOT_FOUND, $ERR_ZIP_ENTRY_TOO_LARGE, $ERR_ZIP_INVALID_ARCHIVE, $ERR_ZIP_NOT_WRITABLE, $ERR_ZIP_UNSUPPORTED_FEATURE, $arrayPush, $isCallable, $isJSArray, $isMap, $isObject, $isPromise, $isUndefinedOrNull, $natives, $newPromise, $pokePromiseAsHandled, $processBindingConstants, $rejectPromiseWithFirstResolvingFunctionCallCheck, $resolvePromiseWithFirstResolvingFunctionCallCheck, $thenOf } = require("internal/node-natives");
var {
  validateBoolean,
  validateFunction,
  validateInteger,
  validateObject,
  validateString,
  validateUint32
} = require("internal/bun/validators"), { isAnyArrayBuffer, isArrayBufferView, isDate, isSharedArrayBuffer, isUint8Array } = require("util/types"), { TypedArrayPrototypeGetBuffer, TypedArrayPrototypeGetByteOffset } = require("internal/bun/primordials"), { kMaxLength } = require("buffer"), { Readable } = require("stream"), binding = $natives.fs, readIndex = $natives.readIndex, openIndex = $natives.openIndex, openIndexSync = $natives.openIndexSync, createMember = $natives.createMember, createEncoder = $natives.createEncoder, createWriter = $natives.createWriter, { O_RDONLY, O_RDWR, O_NOCTTY = 0, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = $processBindingConstants.fs, BufferAllocUnsafe = Buffer.allocUnsafe, BufferByteLength = Buffer.byteLength, BufferConcat = Buffer.concat, BufferIsBuffer = Buffer.isBuffer, DateNow = Date.now, DatePrototypeGetTime = Date.prototype.getTime, JSONStringify = JSON.stringify, { abs: MathAbs, floor: MathFloor, min: MathMin } = Math, ArrayPrototypeShift = Array.prototype.shift, StringPrototypeToWellFormed = String.prototype.toWellFormed, { asyncDispose: SymbolAsyncDispose, asyncIterator: SymbolAsyncIterator, dispose: SymbolDispose, iterator: SymbolIterator } = Symbol;
var kEmpty = new Buffer(0), kToken = Symbol("token"), kWhateverItIs = O_NONBLOCK | O_NOCTTY, maxContentSize = 268435456, hasWarned = !1, entriesMade = 0;
function noop() {}
function warn() {
  if (hasWarned)
    return;
  hasWarned = !0, process.emitWarning("The zlib ZIP archive API is an experimental feature and might change at any time", "ExperimentalWarning");
}
function getMaxZipContentSize() {
  return warn(), maxContentSize;
}
function setMaxZipContentSize(size) {
  warn(), validateInteger(size, "size", 0), maxContentSize = size;
}
function view(bytes, start, length) {
  return new Buffer(TypedArrayPrototypeGetBuffer(bytes), TypedArrayPrototypeGetByteOffset(bytes) + start, length);
}
function toBuffer(value, name) {
  let buffer;
  if (isArrayBufferView(value))
    buffer = BufferIsBuffer(value) ? value : new Buffer(value.buffer, value.byteOffset, value.byteLength);
  else if (isAnyArrayBuffer(value))
    buffer = new Buffer(value);
  else
    throw $ERR_INVALID_ARG_TYPE(name, ["Buffer", "TypedArray", "DataView", "ArrayBuffer"], value);
  let memory = TypedArrayPrototypeGetBuffer(buffer);
  return isSharedArrayBuffer(memory) || memory.resizable ? new Buffer(buffer) : buffer;
}
function isDirectoryName(name) {
  return name.charCodeAt(name.length - 1) === 47;
}
function isTooLong(text) {
  return text.length * 3 > 65535 && BufferByteLength(text) > 65535;
}
var unclosedFiles;
function closeWhenCollected(owner, fd) {
  unclosedFiles ??= new FinalizationRegistry((fd) => $pokePromiseAsHandled(binding.close(fd))), unclosedFiles.register(owner, fd, owner);
}
function descriptorOf(handle) {
  if (handle.closing)
    throw $ERR_INVALID_STATE("cannot read a ZipEntry after its backing ZipFile has been closed");
  return handle.fd;
}
function beginRead(handle) {
  let fd = descriptorOf(handle);
  return handle.reads++, fd;
}
function endRead(handle) {
  let { drain } = handle;
  if (--handle.reads === 0 && drain)
    $resolvePromiseWithFirstResolvingFunctionCallCheck(drain, void 0);
}
async function readFully(handle, position, length) {
  let buffer = BufferAllocUnsafe(length), fd = beginRead(handle);
  try {
    for (let done = 0, read;done < length; done += read)
      if (read = await binding.read(fd, buffer, done, length - done, position + done), read === 0)
        throw $ERR_ZIP_INVALID_ARCHIVE("unexpected end of file");
  } finally {
    endRead(handle);
  }
  return buffer;
}
function readFullySync(handle, position, length) {
  let buffer = BufferAllocUnsafe(length), fd = descriptorOf(handle);
  for (let done = 0, read;done < length; done += read)
    if (read = binding.readSync(fd, buffer, done, length - done, position + done), read === 0)
      throw $ERR_ZIP_INVALID_ARCHIVE("unexpected end of file");
  return buffer;
}
function readInFront(handle, position) {
  let length = MathMin(position, 71680);
  return readFully(handle, position - length, length);
}
function readInFrontSync(handle, position) {
  let length = MathMin(position, 71680);
  return readFullySync(handle, position - length, length);
}
function write(fd, buffer, offset, length, position) {
  let promise = $newPromise();
  try {
    require("fs").write(fd, buffer, offset, length, position, (error, written) => {
      if (error)
        $rejectPromiseWithFirstResolvingFunctionCallCheck(promise, error);
      else
        $resolvePromiseWithFirstResolvingFunctionCallCheck(promise, written);
    });
  } catch (error) {
    $rejectPromiseWithFirstResolvingFunctionCallCheck(promise, error);
  }
  return promise;
}
async function writeFully(fd, buffer, position) {
  let { length } = buffer;
  for (let done = 0, written;done < length; done += written)
    if (written = await write(fd, buffer, done, length - done, position + done), written <= 0)
      throw $ERR_INVALID_STATE("a write to the archive made no progress");
  return length;
}
function writeFullySync(fd, buffer, position) {
  let { length } = buffer;
  for (let done = 0, written;done < length; done += written)
    if (written = require("fs").writeSync(fd, buffer, done, length - done, position + done), written <= 0)
      throw $ERR_INVALID_STATE("a write to the archive made no progress");
  return length;
}
function methodOf(options) {
  let method = options?.method;
  if (method === void 0 || method === "deflate")
    return 8;
  if (method === "store")
    return 0;
  if (method === "zstd")
    return 93;
  throw $ERR_INVALID_ARG_VALUE("options.method", method, "must be 'deflate', 'store', or 'zstd'");
}
async function* encode(source, encoder, method) {
  let parts = [], partsAhead = method === 93 ? 1 : 8, held = 0, flush = (isLast) => {
    held = 0;
    let part = encoder.flush(isLast);
    $pokePromiseAsHandled(part), $arrayPush(parts, part);
  }, silentSince = DateNow();
  for await (let chunk of source) {
    if (!isUint8Array(chunk))
      throw $ERR_INVALID_ARG_TYPE("chunk", ["Uint8Array"], chunk);
    let isOverdue = method !== 0 && MathAbs(DateNow() - silentSince) >= 1000;
    if (isOverdue && parts.length === 0 && held >= 65536)
      flush(!1);
    for (let done = 0, taken;(taken = encoder.push(chunk, done)) !== 0; done += taken) {
      if (method === 0)
        yield new Buffer(view(chunk, done, taken));
      if (held += taken, !encoder.isFull)
        continue;
      if (parts.length === partsAhead)
        yield await ArrayPrototypeShift.call(parts), silentSince = DateNow();
      flush(!1);
    }
    if (!isOverdue || parts.length === 0)
      continue;
    while (parts.length !== 0)
      yield await ArrayPrototypeShift.call(parts);
    silentSince = DateNow();
  }
  if (method === 0)
    return;
  if (parts.length === partsAhead)
    yield await ArrayPrototypeShift.call(parts);
  flush(!0);
  while (parts.length !== 0)
    yield await ArrayPrototypeShift.call(parts);
}
var isEntry, nameOf, newEntry, fill, stream, serialize, serializeSync, isSmall, addSmall, addSmallSync, promote, dispose, disposeAsync;

class ZipEntry {
  #member;
  #name;
  #archive;
  #content = null;
  #handle;
  #modified;
  #source = null;
  #isPending = !1;
  #isSpent = !1;
  constructor(token, member, name, archive, handle) {
    if (token !== kToken)
      throw $ERR_ILLEGAL_CONSTRUCTOR();
    this.#member = member, this.#name = name, this.#archive = archive, this.#handle = handle;
  }
  get compressed() {
    return this.#member.method !== 0;
  }
  get rawContent() {
    return this.#rawContent();
  }
  get method() {
    return this.#member.method;
  }
  get flags() {
    return this.#member.flags;
  }
  get crc32() {
    return this.#finished().crc32;
  }
  get name() {
    return this.#name;
  }
  get nameBuffer() {
    return this.#member.nameBuffer();
  }
  get comment() {
    return this.#member.comment();
  }
  get size() {
    return this.#finished().size;
  }
  get compressedSize() {
    return this.#finished().compressedSize;
  }
  get modified() {
    return new Date(this.#modified ?? this.#member.modified());
  }
  get mode() {
    return this.#member.mode;
  }
  get isSymlink() {
    return this.#member.isSymlink;
  }
  get isFile() {
    return !isDirectoryName(this.#name) && !this.#member.isSymlink;
  }
  get isDirectory() {
    return isDirectoryName(this.#name);
  }
  #finished() {
    if (this.#isPending)
      throw $ERR_INVALID_STATE("this streaming entry has not finished serializing yet");
    return this.#member;
  }
  #rawContent() {
    let archive = this.#archive;
    if (archive !== null)
      this.#content = view(archive, this.#member.dataOffset, this.#member.compressedSize), this.#archive = null;
    return this.#content;
  }
  #inMemory() {
    let content = this.#rawContent();
    if (content === null)
      throw $ERR_INVALID_STATE("the content of a streaming entry is not available for reading");
    if (content.length !== this.#member.compressedSize)
      throw $ERR_ZIP_INVALID_ARCHIVE("unexpected end of file");
    return content;
  }
  #assertWithin(maxSize) {
    let { size } = this.#finished();
    if (!(size <= maxSize))
      throw $ERR_ZIP_ENTRY_TOO_LARGE(`entry ${JSONStringify(this.#name)} declares ${size} bytes, exceeding the ${maxSize} byte limit`);
  }
  #toBeBuffered(options) {
    this.#assertWithin(options?.maxSize ?? maxContentSize);
    let { size } = this.#member;
    if (size > kMaxLength)
      throw $ERR_ZIP_ENTRY_TOO_LARGE(`entry ${JSONStringify(this.#name)} is too large to buffer (${size} bytes); use contentIterator() instead`);
    return this.#member;
  }
  #toBeWritten() {
    if (this.#modified !== this.#modified)
      throw $ERR_INVALID_ARG_VALUE("modified", /* @__PURE__ */ new Date(NaN), "must be a valid Date");
    return this.#member;
  }
  #toBeCopied() {
    if (this.#finished(), this.#isSpent)
      throw $ERR_INVALID_STATE("a streaming entry can only be serialized once");
    return this.#toBeWritten();
  }
  async content(options) {
    let member = this.#toBeBuffered(options), verify = options?.verify !== !1, handle = this.#handle;
    if (handle === null) {
      let content = this.#inMemory();
      if (member.size + member.compressedSize > 8192)
        return await member.contentOfBytes(content, verify);
      return member.contentOfBytesSync(content, verify);
    }
    let fd = beginRead(handle);
    try {
      return await member.contentOfFile(fd, verify);
    } finally {
      endRead(handle);
    }
  }
  contentSync(options) {
    let member = this.#toBeBuffered(options), verify = options?.verify !== !1, handle = this.#handle;
    if (handle === null)
      return member.contentOfBytesSync(this.#inMemory(), verify);
    return member.contentOfFileSync(descriptorOf(handle), verify);
  }
  contentIterator(options) {
    return this.#decode(this.#handle === null ? this.#inMemory() : null, options);
  }
  async* #decode(content, options) {
    this.#assertWithin(options?.maxSize ?? 1 / 0);
    let handle = this.#handle, reader = this.#member.reader(content === null, options?.verify !== !1);
    try {
      while (!reader.isDone) {
        let chunk;
        if (content !== null)
          chunk = await reader.readBytes(content);
        else {
          let fd = beginRead(handle);
          try {
            chunk = await reader.readFile(fd);
          } finally {
            endRead(handle);
          }
        }
        if (chunk.length !== 0)
          yield chunk;
      }
    } finally {
      reader.close();
    }
  }
  [SymbolIterator]() {
    return this.#serializeSync({});
  }
  [SymbolAsyncIterator]() {
    return this.#serialize({});
  }
  *#serializeSync(written) {
    if (this.#source !== null)
      throw $ERR_INVALID_STATE("a streaming entry cannot be serialized synchronously");
    let member = written.member = this.#toBeCopied().copy(), handle = this.#handle;
    if (yield member.localHeader(), handle === null)
      for (let done = 0, { compressedSize } = member;done < compressedSize; done += 1073741824) {
        let content = this.#inMemory();
        if (compressedSize <= 1073741824)
          yield content;
        else
          yield view(content, done, MathMin(1073741824, compressedSize - done));
      }
    else
      for (let done = 0, { dataOffset, compressedSize } = member;done < compressedSize; done += 1048576)
        yield readFullySync(handle, dataOffset + done, MathMin(1048576, compressedSize - done));
    let descriptor = member.descriptor();
    if (descriptor.length !== 0)
      yield descriptor;
  }
  async* #serialize(written) {
    if (this.#source !== null && !this.#isSpent)
      return yield* this.#drain(this.#source, written);
    if (this.#source !== null)
      throw $ERR_INVALID_STATE("a streaming entry can only be serialized once");
    let handle = this.#handle;
    if (handle === null)
      return yield* this.#serializeSync(written);
    let member = written.member = this.#toBeCopied().copy();
    yield member.localHeader();
    for (let done = 0, { dataOffset, compressedSize } = member;done < compressedSize; done += 1048576)
      yield await readFully(handle, dataOffset + done, MathMin(1048576, compressedSize - done));
    let descriptor = member.descriptor();
    if (descriptor.length !== 0)
      yield descriptor;
  }
  async* #drain(source, written) {
    this.#isSpent = !0;
    let encoder = createEncoder(this.#member), hasBegun = !1;
    try {
      yield this.#toBeWritten().localHeader(), hasBegun = !0;
      let compressedSize = 0;
      for await (let chunk of encode(source, encoder, this.#member.method)) {
        if (chunk.length === 0)
          continue;
        compressedSize += chunk.length, yield chunk;
      }
      if (this.#source === null)
        throw $ERR_INVALID_STATE("the streaming entry was disposed while it was serialized");
      this.#member = written.member = encoder.finish(compressedSize), this.#isPending = !1;
    } finally {
      if (encoder.close(), hasBegun)
        this.#source = null;
      else
        await this.#disposeAsync();
    }
    yield this.#member.descriptor();
  }
  #releaseSource() {
    let source = this.#source;
    if (source !== null)
      this.#isSpent = !0;
    return this.#source = null, source;
  }
  #dispose() {
    let source = this.#releaseSource();
    if ($isCallable(source?.destroy))
      source.destroy();
    else if ($isCallable(source?.return)) {
      let result = source.return();
      if ($isPromise(result))
        $pokePromiseAsHandled(result);
    }
  }
  async#disposeAsync() {
    let source = this.#releaseSource();
    if ($isCallable(source?.[SymbolAsyncDispose]))
      await source[SymbolAsyncDispose]();
    else if ($isCallable(source?.destroy))
      source.destroy();
    else if ($isCallable(source?.return))
      await source.return();
  }
  [SymbolDispose]() {
    this.#dispose();
  }
  async[SymbolAsyncDispose]() {
    await this.#disposeAsync();
  }
  #adopt(member, data) {
    return this.#member = member, this.#content = member.compressed ?? data, TypedArrayPrototypeGetBuffer(this.#content), this;
  }
  static #prepare(filename, data, options) {
    let entry = newEntry(filename, options, !1), method = methodOf(options), content = toBuffer(data, "data");
    if (isDirectoryName(filename) && content.length !== 0)
      throw $ERR_INVALID_ARG_VALUE("data", data, "must be empty for a directory entry");
    return { entry, method, content };
  }
  static read(buffer) {
    return warn(), readEntries(buffer);
  }
  static async create(filename, data, options) {
    warn();
    let { entry, method, content } = ZipEntry.#prepare(filename, data, options);
    return await fill(entry, content, method);
  }
  static createSync(filename, data, options) {
    warn();
    let { entry, method, content } = ZipEntry.#prepare(filename, data, options);
    return entry.#adopt(entry.#member.compressSync(content, method), content);
  }
  static createStream(filename, source, options) {
    if (warn(), !$isCallable(source?.[SymbolAsyncIterator] ?? source?.[SymbolIterator]))
      throw $ERR_INVALID_ARG_TYPE("source", ["AsyncIterable", "Iterable"], source);
    return stream(newEntry(filename, options, !1), source, methodOf(options), 0);
  }
  static createSymlink(filename, target, options) {
    warn(), validateString(target, "target");
    let entry = newEntry(filename, options, !0), content = new Buffer(target);
    return entry.#adopt(entry.#member.compressSync(content, 0), content);
  }
  static {
    isEntry = (value) => $isObject(value) && (#member in value), nameOf = (entry) => entry.#name, newEntry = (filename, options, isSymlink) => {
      if (validateString(filename, "filename"), filename.length === 0)
        throw $ERR_INVALID_ARG_VALUE("filename", filename, "must not be empty");
      if (isTooLong(filename))
        throw $ERR_ZIP_ENTRY_TOO_LARGE("the entry name must not exceed 65535 bytes when encoded as UTF-8");
      let comment = options?.comment;
      if (comment === void 0)
        comment = "";
      if (validateString(comment, "options.comment"), isTooLong(comment))
        throw $ERR_ZIP_ENTRY_TOO_LARGE("the entry comment must not exceed 65535 bytes when encoded as UTF-8");
      let mode = options?.mode ?? (isSymlink ? 511 : isDirectoryName(filename) ? 493 : 420);
      validateUint32(mode, "options.mode");
      let date = options?.modified, modified;
      if ($isUndefinedOrNull(date))
        modified = MathFloor(Date.now() / 2000) * 2000;
      else if (isDate(date))
        modified = DatePrototypeGetTime.call(date);
      else
        throw $ERR_INVALID_ARG_TYPE("options.modified", ["Date"], date);
      let member = createMember(filename, comment, isSymlink, mode, modified), entry = new ZipEntry(kToken, member, StringPrototypeToWellFormed.call(filename), null, null);
      return entry.#modified = modified, entriesMade++, entry;
    }, fill = (entry, data, method) => {
      if (data.length <= 8192)
        return entry.#adopt(entry.#member.compressSync(data, method), data);
      return entry.#member.compress(data, method).then((member) => entry.#adopt(member, data));
    }, stream = (entry, source, method, expectedSize) => {
      if (isDirectoryName(entry.#name))
        throw $ERR_INVALID_ARG_VALUE("filename", entry.#name, "a directory entry cannot be streamed");
      return entry.#member = entry.#member.streamed(method, expectedSize), entry.#source = source, entry.#isPending = !0, entry;
    }, serialize = (entry, written) => entry.#serialize(written), serializeSync = (entry, written) => entry.#serializeSync(written), isSmall = (entry) => !entry.#isPending && entry.#member.compressedSize < 65536, addSmallSync = (entry, writer, position) => {
      let member = entry.#toBeCopied(), handle = entry.#handle, content = handle === null ? entry.#inMemory() : readFullySync(handle, member.dataOffset, member.compressedSize);
      return writer.addCopy(member, content, position);
    }, addSmall = (entry, writer, position) => {
      let handle = entry.#handle;
      if (handle === null)
        return addSmallSync(entry, writer, position);
      let member = entry.#member;
      return readFully(handle, member.dataOffset, member.compressedSize).then((content) => writer.addCopy(member, content, position));
    }, promote = (entry, member, handle) => {
      if (!entry.#isSpent)
        return;
      entry.#member = member, entry.#handle = handle, entry.#isSpent = !1;
    }, dispose = (entry) => {
      if (isEntry(entry))
        entry.#dispose();
    }, disposeAsync = async (entry) => {
      if (isEntry(entry))
        await entry.#disposeAsync();
    };
  }
}
function* readEntries(buffer) {
  let archive = toBuffer(buffer, "buffer"), index = readIndex(archive);
  index.check();
  let names = index.names();
  for (let i = 0;i < names.length; i++, entriesMade++)
    yield new ZipEntry(kToken, index.member(i), names[i], archive, null);
}
function validateEntry(entry) {
  if (!isEntry(entry))
    throw $ERR_INVALID_ARG_TYPE("entry", ["ZipEntry"], entry);
}
function normalizeArchiveOptions(options) {
  if (options === void 0)
    return { comment: void 0, baseOffset: 0 };
  if (typeof options === "string")
    return { comment: options, baseOffset: 0 };
  validateObject(options, "options");
  let { comment, baseOffset = 0 } = options;
  if (comment !== void 0 && !isUint8Array(comment))
    validateString(comment, "options.comment");
  return validateInteger(baseOffset, "options.baseOffset", 0, Number.MAX_SAFE_INTEGER), { comment, baseOffset };
}
function commentBytes(comment = kEmpty) {
  let bytes = new Buffer(comment);
  if (bytes.length > 65535)
    throw $ERR_ZIP_ARCHIVE_TOO_LARGE("the archive comment must not exceed 65535 bytes when encoded as UTF-8");
  return bytes;
}

class Queue {
  #entries;
  #iterator;
  isAsync;
  current;
  constructor(entries, mayBeAsync) {
    this.#entries = entries, this.isAsync = mayBeAsync && entries?.[SymbolAsyncIterator] !== void 0;
  }
  get hasBegun() {
    return this.#iterator !== void 0;
  }
  next() {
    return this.#iterator ??= this.#entries[this.isAsync ? SymbolAsyncIterator : SymbolIterator](), this.#iterator.next();
  }
  *#left() {
    if (yield this.current, !$isCallable(this.#entries?.[SymbolIterator]))
      return;
    let seen = /* @__PURE__ */ new Set;
    for (let needless = 0;needless < 16; ) {
      let before = entriesMade, next = this.next();
      if (next.done)
        return;
      if (entriesMade !== before || !isEntry(next.value) || seen.has(next.value))
        needless++;
      seen.add(next.value), yield next.value;
    }
    this.#iterator.return?.();
  }
  disposeSync() {
    for (let entry of this.#left())
      dispose(entry);
  }
  async dispose() {
    if (!this.isAsync) {
      for (let entry of this.#left())
        await disposeAsync(entry);
      return;
    }
    if (await disposeAsync(this.current), this.#iterator ??= this.#entries[SymbolAsyncIterator](), $isCallable(this.#iterator.return))
      await this.#iterator.return();
  }
}
async function* generateArchive(queue, options) {
  let writer = createWriter(), isComplete = !1;
  try {
    let { comment, baseOffset } = normalizeArchiveOptions(options), bytesOfComment = commentBytes(comment), position = baseOffset, taken = position;
    while (!0) {
      let next = queue.isAsync ? await queue.next() : queue.next();
      if (next.done)
        break;
      let entry = queue.current = next.value;
      if (validateEntry(entry), isSmall(entry)) {
        let length = addSmall(entry, writer, position);
        if (position += typeof length === "number" ? length : await length, position - taken < 65536 && !queue.isAsync)
          continue;
        yield writer.take();
      } else {
        if (position !== taken)
          yield writer.take();
        let start = position, written = {};
        for await (let chunk of serialize(entry, written))
          position += chunk.length, writer.pass(chunk), yield chunk;
        writer.add(written.member, start);
      }
      taken = position;
    }
    if (position !== taken)
      yield writer.take();
    isComplete = !0, yield writer.finish(position, bytesOfComment);
  } finally {
    if (writer.close(), !isComplete)
      await queue.dispose();
  }
}
function createZipArchive(entries, options) {
  warn();
  let queue = new Queue(entries, !0), isDestroyed = !1;
  return Readable.from(generateArchive(queue, options), {
    objectMode: !1,
    destroy(error, callback) {
      if (isDestroyed)
        return callback(error);
      if (isDestroyed = !0, queue.hasBegun)
        dispose(queue.current), callback(error);
      else
        queue.dispose().then(() => callback(error), (failure) => callback(error ?? failure));
    }
  });
}
function* generateArchiveSync(queue, options) {
  let writer = createWriter(), isComplete = !1;
  try {
    let { comment, baseOffset } = normalizeArchiveOptions(options), bytesOfComment = commentBytes(comment), position = baseOffset, taken = position;
    while (!0) {
      let next = queue.next();
      if (next.done)
        break;
      let entry = queue.current = next.value;
      if (validateEntry(entry), isSmall(entry)) {
        if (position += addSmallSync(entry, writer, position), position - taken < 65536)
          continue;
        yield writer.take();
      } else {
        if (position !== taken)
          yield writer.take();
        let start = position, written = {};
        for (let chunk of serializeSync(entry, written))
          position += chunk.length, writer.pass(chunk), yield chunk;
        writer.add(written.member, start);
      }
      taken = position;
    }
    if (position !== taken)
      yield writer.take();
    isComplete = !0, yield writer.finish(position, bytesOfComment);
  } finally {
    if (writer.close(), !isComplete)
      queue.disposeSync();
  }
}
function createZipArchiveSync(entries, options) {
  return warn(), generateArchiveSync(new Queue(entries, !1), options);
}
function concatArchiveSync(entries, options) {
  let chunks = [];
  for (let chunk of createZipArchiveSync(entries, options))
    $arrayPush(chunks, chunk);
  return BufferConcat(chunks);
}
function fileSource(fd, size) {
  async function* read() {
    try {
      yield kEmpty;
      let buffer = BufferAllocUnsafe(1048576);
      for (let done = 0, read;done < size; done += read) {
        if (read = await binding.read(fd, buffer, 0, MathMin(1048576, size - done), done), read === 0)
          break;
        yield view(buffer, 0, read);
      }
    } finally {
      unclosedFiles.unregister(source), await binding.close(fd);
    }
  }
  let source = read();
  return closeWhenCollected(source, fd), source.next(), source;
}
function entryWith(stats, name, isSymlink) {
  return newEntry(name, { comment: "", mode: stats.mode, modified: new Date(MathFloor(stats.mtimeMs)) }, isSymlink);
}
async function readUpTo(fd, length) {
  let buffer = BufferAllocUnsafe(length), done = 0;
  for (let read;done < length; done += read)
    if (read = await binding.read(fd, buffer, done, length - done, done), read === 0)
      break;
  return view(buffer, 0, done);
}
function validateRegularFile(stats, path) {
  if (!stats.isFile())
    throw $ERR_ZIP_UNSUPPORTED_FEATURE(`cannot archive ${JSONStringify(path)}: not a regular file`);
}
async function entryOfFile(pair, followSymlinks) {
  let sourcePath = pair[0], name = pair[1];
  validateString(sourcePath, "sourcePath"), validateString(name, "name");
  let stats = followSymlinks ? await binding.stat(sourcePath) : await binding.lstat(sourcePath);
  if (stats.isSymbolicLink())
    return fill(entryWith(stats, name, !0), await binding.readlink(sourcePath, "buffer"), 0);
  if (stats.isDirectory())
    return fill(entryWith(stats, isDirectoryName(name) ? name : `${name}/`, !1), kEmpty, 0);
  validateRegularFile(stats, sourcePath);
  let fd = await binding.open(sourcePath, O_RDONLY | kWhateverItIs | (followSymlinks ? 0 : O_NOFOLLOW)), entry, data = kEmpty, size, streamed = 0;
  try {
    if (stats = await binding.fstat(fd), validateRegularFile(stats, sourcePath), entry = entryWith(stats, name, !1), isDirectoryName(name))
      throw $ERR_INVALID_ARG_VALUE("filename", name, "a directory entry cannot be streamed");
    if (size = stats.size, size > 1048576)
      streamed = size;
    else if (size !== 0)
      data = await readUpTo(fd, size);
    else if ((await readUpTo(fd, 8)).length !== 0) {
      if (data = await readUpTo(fd, 1048584), data.length > 1048576)
        streamed = (await binding.fstat(fd)).size || 1 / 0;
    }
  } catch (error) {
    throw await binding.close(fd), error;
  }
  if (streamed !== 0)
    return stream(entry, fileSource(fd, streamed), 8, MathMin(size, Number.MAX_SAFE_INTEGER));
  return await binding.close(fd), fill(entry, data, 8);
}
async function* entriesOfFiles(files, followSymlinks) {
  let filesAhead = $isJSArray(files) || $isMap(files) ? 16 : 1, entries = [];
  try {
    for await (let pair of files) {
      let entry = entryOfFile(pair, followSymlinks);
      if ($pokePromiseAsHandled(entry), $arrayPush(entries, entry), entries.length === filesAhead)
        yield await ArrayPrototypeShift.call(entries);
    }
    while (entries.length !== 0)
      yield await ArrayPrototypeShift.call(entries);
  } finally {
    for (let i = 0;i < entries.length; i++)
      await entries[i].then(disposeAsync, noop);
  }
}
function zipFiles(files, options) {
  warn();
  let followSymlinks = options?.followSymlinks ?? !0;
  return validateBoolean(followSymlinks, "options.followSymlinks"), createZipArchive(entriesOfFiles(files, followSymlinks), options);
}
function notFound(name) {
  return $ERR_ZIP_ENTRY_NOT_FOUND(JSONStringify(name));
}

class ZipBuffer {
  #entries = /* @__PURE__ */ new Map;
  #archive;
  #index;
  constructor(buffer) {
    warn(), this.#archive = toBuffer(buffer, "buffer"), this.#index = readIndex(this.#archive), this.#index.check();
    let names = this.#index.names();
    for (let i = 0;i < names.length; i++)
      this.#entries.set(names[i], i);
  }
  get writable() {
    return !0;
  }
  get comment() {
    return this.#index.comment();
  }
  has(name) {
    return validateString(name, "name"), this.#entries.has(name);
  }
  get(name) {
    return validateString(name, "name"), this.#get(name);
  }
  #get(name) {
    let entry = this.#entries.get(name);
    if (entry === void 0)
      throw notFound(name);
    if (typeof entry === "number")
      entry = new ZipEntry(kToken, this.#index.member(entry), name, this.#archive, null), this.#entries.set(name, entry);
    return entry;
  }
  addEntry(entry) {
    return validateEntry(entry), this.#entries.set(nameOf(entry), entry), entry;
  }
  async add(filename, data, options) {
    return this.addEntry(await ZipEntry.create(filename, data, options));
  }
  addSync(filename, data, options) {
    return this.addEntry(ZipEntry.createSync(filename, data, options));
  }
  delete(name) {
    return validateString(name, "name"), this.#entries.delete(name);
  }
  clear() {
    this.#entries.clear(), this.#archive = kEmpty;
  }
  keys() {
    return this.#entries.keys();
  }
  *values() {
    for (let name of this.#entries.keys())
      yield this.#get(name);
  }
  *entries() {
    for (let name of this.#entries.keys())
      yield [name, this.#get(name)];
  }
  get size() {
    return this.#entries.size;
  }
  [SymbolIterator]() {
    return this.entries();
  }
  get [Symbol.toStringTag]() {
    return "ZipBuffer";
  }
  forEach(callback, thisArg) {
    validateFunction(callback, "callback");
    for (let name of this.#entries.keys())
      callback.call(thisArg === void 0 ? this : thisArg, this.#get(name), name, this);
  }
  #withComment(options) {
    let { comment, baseOffset } = normalizeArchiveOptions(options);
    return { comment: comment ?? this.#index.rawComment(), baseOffset };
  }
  async toBuffer(options) {
    let chunks = [], queue = new Queue(this.values(), !1);
    for await (let chunk of generateArchive(queue, this.#withComment(options)))
      $arrayPush(chunks, chunk);
    return BufferConcat(chunks);
  }
  toBufferSync(options) {
    return concatArchiveSync(this.values(), this.#withComment(options));
  }
  [SymbolDispose]() {
    this.#entries.clear(), this.#archive = kEmpty;
  }
}

class ZipFile {
  #handle;
  #index;
  #entries = /* @__PURE__ */ new Map;
  #writable;
  #directoryOffset;
  #inFront = kEmpty;
  #directory;
  #isToBeRestored = !1;
  #closed;
  #queue = Promise.resolve();
  #pendingOperations = 0;
  constructor(token, fd, index, writable) {
    if (token !== kToken)
      throw $ERR_ILLEGAL_CONSTRUCTOR();
    let { appendOffset } = index;
    if (writable && appendOffset === void 0)
      throw $ERR_ZIP_UNSUPPORTED_FEATURE("writing to an archive whose central directory is in front of its entries, or has sizes that were cut to 32 bits");
    let names = index.names();
    for (let i = 0;i < names.length; i++)
      this.#entries.set(names[i], i);
    this.#index = index, this.#writable = writable, this.#directoryOffset = appendOffset, this.#handle = { fd, closing: !1, reads: 0, drain: void 0 };
  }
  #opened(inFront) {
    if (this.#writable)
      this.#directory = this.#endWith(this.#directoryOffset, this.#inFront = inFront).directory;
    return closeWhenCollected(this.#handle, this.#handle.fd), this;
  }
  get writable() {
    return this.#writable;
  }
  get comment() {
    return this.#index.comment();
  }
  #assertWritable() {
    if (!this.#writable)
      throw $ERR_ZIP_NOT_WRITABLE();
  }
  #isClosed() {
    return this.#closed !== void 0 || this.#handle.closing;
  }
  #assertOpen() {
    if (this.#isClosed())
      throw $ERR_INVALID_STATE("the ZipFile has been closed");
  }
  #assertNotBusy() {
    if (this.#pendingOperations > 0)
      throw $ERR_INVALID_STATE("cannot call a synchronous ZipFile method while an asynchronous add(), addEntry(), delete(), or close() call has not settled yet");
  }
  #enqueue(operation) {
    this.#pendingOperations++;
    let run = async () => {
      try {
        return await operation();
      } finally {
        this.#pendingOperations--;
      }
    }, result = $thenOf(this.#queue, run);
    return this.#queue = $thenOf(result, noop, noop), result;
  }
  #listed(name) {
    let listed = this.#entries.get(name);
    if (listed === void 0)
      throw notFound(name);
    if (typeof listed === "number")
      listed = { member: this.#index.member(listed), entry: void 0 }, this.#entries.set(name, listed);
    return listed;
  }
  #get(name) {
    let listed = this.#listed(name);
    return listed.entry ??= new ZipEntry(kToken, listed.member, name, null, this.#handle);
  }
  has(name) {
    return this.#assertOpen(), validateString(name, "name"), this.#entries.has(name);
  }
  async get(name) {
    return this.#assertOpen(), validateString(name, "name"), this.#get(name);
  }
  getSync(name) {
    return this.#assertOpen(), this.#assertNotBusy(), validateString(name, "name"), this.#get(name);
  }
  async stream(name, options) {
    let entry = await this.get(name);
    return Readable.from(entry.contentIterator(options), { objectMode: !1 });
  }
  #directoryWith(name, member) {
    let isNew = member !== void 0 && !this.#entries.has(name), directory = isNew ? this.#directory : void 0;
    if (this.#directory = void 0, directory === void 0) {
      directory = createWriter();
      for (let other of this.#entries.keys())
        if (other !== name)
          directory.keep(this.#listed(other).member);
        else if (member !== void 0)
          directory.keep(member);
    }
    if (isNew)
      directory.keep(member);
    return directory;
  }
  #endWith(offset, inFront, name, member) {
    let directory = this.#directoryWith(name, member);
    return directory.pass(inFront), { directory, offset, inFront, bytes: directory.finish(offset, this.#index.rawComment()) };
  }
  #endWithout(name) {
    return this.#endWith(this.#directoryOffset, this.#inFront, name);
  }
  #hasWritten({ directory, offset, inFront }) {
    this.#directory = directory, this.#directoryOffset = offset, this.#inFront = inFront, this.#isToBeRestored = !1;
  }
  async#write(end) {
    await writeFully(this.#handle.fd, end.bytes, end.offset), await binding.ftruncate(this.#handle.fd, end.offset + end.bytes.length), this.#hasWritten(end);
  }
  #writeSync(end) {
    writeFullySync(this.#handle.fd, end.bytes, end.offset), binding.ftruncateSync(this.#handle.fd, end.offset + end.bytes.length), this.#hasWritten(end);
  }
  async#restore() {
    this.#isToBeRestored = !0;
    try {
      await this.#write(this.#endWithout());
    } catch {}
  }
  #restoreSync() {
    this.#isToBeRestored = !0;
    try {
      this.#writeSync(this.#endWithout());
    } catch {}
  }
  #adopt(entry, member) {
    return this.#entries.set(nameOf(entry), { member, entry: void 0 }), promote(entry, member, this.#handle), entry;
  }
  async addEntry(entry) {
    return this.#assertWritable(), this.#assertOpen(), validateEntry(entry), this.#enqueue(() => this.#add(entry));
  }
  async add(filename, data, options) {
    return this.#assertWritable(), this.#assertOpen(), this.#enqueue(async () => this.#add(await ZipEntry.create(filename, data, options)));
  }
  async#add(entry) {
    let start = this.#directoryOffset, written = {}, position = start, dataOffset;
    try {
      for await (let chunk of serialize(entry, written))
        dataOffset ??= start + chunk.length, position += await writeFully(this.#handle.fd, chunk, position);
      let member = written.member.placedAt(start, dataOffset), inFront = await readInFront(this.#handle, position);
      return await this.#write(this.#endWith(position, inFront, nameOf(entry), member)), this.#adopt(entry, member);
    } catch (error) {
      if (dataOffset !== void 0)
        await this.#restore();
      throw error;
    }
  }
  addEntrySync(entry) {
    this.#assertWritable(), this.#assertOpen(), this.#assertNotBusy(), validateEntry(entry);
    let start = this.#directoryOffset, written = {}, position = start, dataOffset;
    try {
      for (let chunk of serializeSync(entry, written))
        dataOffset ??= start + chunk.length, position += writeFullySync(this.#handle.fd, chunk, position);
      let member = written.member.placedAt(start, dataOffset), inFront = readInFrontSync(this.#handle, position);
      return this.#writeSync(this.#endWith(position, inFront, nameOf(entry), member)), this.#adopt(entry, member);
    } catch (error) {
      if (dataOffset !== void 0)
        this.#restoreSync();
      throw error;
    }
  }
  addSync(filename, data, options) {
    return this.#assertWritable(), this.addEntrySync(ZipEntry.createSync(filename, data, options));
  }
  async delete(name) {
    return this.#assertWritable(), this.#assertOpen(), validateString(name, "name"), this.#enqueue(async () => {
      if (!this.#entries.has(name))
        return !1;
      let end = this.#endWithout(name);
      try {
        await this.#write(end);
      } catch (error) {
        throw await this.#restore(), error;
      }
      return this.#entries.delete(name);
    });
  }
  deleteSync(name) {
    if (this.#assertWritable(), this.#assertOpen(), this.#assertNotBusy(), validateString(name, "name"), !this.#entries.has(name))
      return !1;
    let end = this.#endWithout(name);
    try {
      this.#writeSync(end);
    } catch (error) {
      throw this.#restoreSync(), error;
    }
    return this.#entries.delete(name);
  }
  #snapshot() {
    let entries = [];
    for (let name of this.#entries.keys())
      $arrayPush(entries, this.#get(name));
    return entries;
  }
  #withComment(comment) {
    return { comment: comment ?? this.#index.rawComment(), baseOffset: 0 };
  }
  compact(comment) {
    return this.#assertOpen(), createZipArchive(this.#snapshot(), this.#withComment(comment));
  }
  compactSync(comment) {
    return this.#assertOpen(), this.#assertNotBusy(), concatArchiveSync(this.#snapshot(), this.#withComment(comment));
  }
  keys() {
    return this.#assertOpen(), this.#entries.keys();
  }
  *values() {
    for (let name of this.keys())
      yield this.get(name);
  }
  *valuesSync() {
    for (let name of this.keys())
      yield this.getSync(name);
  }
  *entries() {
    for (let name of this.keys())
      yield [name, this.get(name)];
  }
  *entriesSync() {
    for (let name of this.keys())
      yield [name, this.getSync(name)];
  }
  async* [SymbolAsyncIterator]() {
    for (let promise of this.values())
      yield await promise;
  }
  get size() {
    return this.#assertOpen(), this.#entries.size;
  }
  [SymbolIterator]() {
    return this.entries();
  }
  get [Symbol.toStringTag]() {
    return "ZipFile";
  }
  forEach(callback, thisArg) {
    validateFunction(callback, "callback");
    for (let name of this.keys())
      callback.call(thisArg === void 0 ? this : thisArg, this.get(name), name, this);
  }
  forEachSync(callback, thisArg) {
    validateFunction(callback, "callback");
    for (let name of this.keys())
      callback.call(thisArg === void 0 ? this : thisArg, this.getSync(name), name, this);
  }
  #release() {
    return this.#entries.clear(), this.#directory = void 0, this.#inFront = kEmpty, unclosedFiles.unregister(this.#handle), this.#handle.fd;
  }
  close() {
    let handle = this.#handle;
    if (this.#isClosed())
      return this.#closed ?? Promise.resolve();
    return handle.closing = this.#pendingOperations === 0, this.#closed = this.#enqueue(async () => {
      if (handle.closing = !0, handle.reads > 0)
        await (handle.drain = $newPromise());
      try {
        if (this.#isToBeRestored)
          await this.#write(this.#endWithout());
      } finally {
        await binding.close(this.#release());
      }
    });
  }
  closeSync() {
    if (this.#isClosed())
      return;
    if (this.#assertNotBusy(), this.#handle.reads > 0)
      throw $ERR_INVALID_STATE("cannot synchronously close a ZipFile while an asynchronous read is still in flight");
    this.#handle.closing = !0;
    try {
      if (this.#isToBeRestored)
        this.#writeSync(this.#endWithout());
    } finally {
      binding.closeSync(this.#release());
    }
  }
  async[SymbolAsyncDispose]() {
    await this.close();
  }
  [SymbolDispose]() {
    this.closeSync();
  }
  static async open(filename, options) {
    warn();
    let writable = isToBeWritable(filename, options), fd = await binding.open(filename, (writable ? O_RDWR : O_RDONLY) | kWhateverItIs);
    try {
      let archive = new ZipFile(kToken, fd, await openIndex(fd), writable);
      return archive.#opened(writable ? await readInFront(archive.#handle, archive.#directoryOffset) : kEmpty);
    } catch (error) {
      throw await binding.close(fd), error;
    }
  }
  static openSync(filename, options) {
    warn();
    let writable = isToBeWritable(filename, options), fd = binding.openSync(filename, (writable ? O_RDWR : O_RDONLY) | kWhateverItIs);
    try {
      let archive = new ZipFile(kToken, fd, openIndexSync(fd), writable);
      return archive.#opened(writable ? readInFrontSync(archive.#handle, archive.#directoryOffset) : kEmpty);
    } catch (error) {
      throw binding.closeSync(fd), error;
    }
  }
}
function isToBeWritable(filename, options) {
  validateString(filename, "filename");
  let writable = options?.writable ?? !1;
  return validateBoolean(writable, "options.writable"), writable;
}
var in_default = {
  ZipEntry,
  ZipFile,
  ZipBuffer,
  createZipArchive,
  createZipArchiveSync,
  zipFiles,
  getMaxZipContentSize,
  setMaxZipContentSize
};
module.exports = in_default;

// From src/js/internal/zip.ts:
// The API of https://github.com/nodejs/node/tree/v26.13.0/lib/internal/zip over src/runtime/node/node_zip_binding.rs
