// The API of https://github.com/nodejs/node/tree/v26.13.0/lib/internal/zip over src/runtime/node/node_zip_binding.rs
const {
  validateBoolean,
  validateFunction,
  validateInteger,
  validateObject,
  validateString,
  validateUint32,
} = require("internal/validators");
const { isAnyArrayBuffer, isArrayBufferView, isDate, isSharedArrayBuffer, isUint8Array } = require("node:util/types");
const { TypedArrayPrototypeGetBuffer, TypedArrayPrototypeGetByteOffset } = require("internal/primordials");
const { kMaxLength } = require("node:buffer");
const { Readable } = require("node:stream");
const binding = require("internal/fs/binding");

const readIndex = $bindgen("node_zip_binding.bind.ts", "readIndex");
const openIndex = $bindgen("node_zip_binding.bind.ts", "openIndex") as (fd: number) => Promise<$Bindgen.ZipIndex>;
const openIndexSync = $bindgen("node_zip_binding.bind.ts", "openIndexSync");
const createMember = $bindgen("node_zip_binding.bind.ts", "createMember");
const createEncoder = $bindgen("node_zip_binding.bind.ts", "createEncoder");
const createWriter = $bindgen("node_zip_binding.bind.ts", "createWriter");

const { O_RDONLY, O_RDWR, O_NOCTTY = 0, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = $processBindingConstants.fs;
const BufferAllocUnsafe = Buffer.allocUnsafe;
const BufferByteLength = Buffer.byteLength;
const BufferConcat = Buffer.concat;
const BufferIsBuffer = Buffer.isBuffer;
const DateNow = Date.now;
const DatePrototypeGetTime = Date.prototype.getTime;
const JSONStringify = JSON.stringify;
const MathAbs = Math.abs;
const MathFloor = Math.floor;
const MathMin = Math.min;
const ArrayPrototypeShift = Array.prototype.shift;
const StringPrototypeToWellFormed = String.prototype.toWellFormed;
const SymbolAsyncDispose: typeof Symbol.asyncDispose = Symbol.asyncDispose;
const SymbolAsyncIterator: typeof Symbol.asyncIterator = Symbol.asyncIterator;
const SymbolDispose: typeof Symbol.dispose = Symbol.dispose;
const SymbolIterator: typeof Symbol.iterator = Symbol.iterator;

type Member = $Bindgen.ZipMember;
type Writer = $Bindgen.ZipWriter;
type Binary = ArrayBufferView | ArrayBufferLike;
type Source = (AsyncIterable<Uint8Array> | Iterable<Uint8Array>) & {
  destroy?(): unknown;
  return?(): unknown;
  [Symbol.asyncDispose]?(): unknown;
};
type Entries = (AsyncIterable<ZipEntry> & Partial<Iterable<ZipEntry>>) | Iterable<ZipEntry>;
type Visitor<Value, Archive> = (this: unknown, value: Value, name: string, archive: Archive) => void;
interface EntryOptions {
  comment?: string;
  mode?: number;
  modified?: Date;
  method?: "deflate" | "store" | "zstd";
}
interface ReadOptions {
  verify?: boolean;
  maxSize?: number;
}
type ArchiveOptions = string | { comment?: string | Uint8Array; baseOffset?: number; followSymlinks?: boolean };
/** The descriptor of a `ZipFile`, as its entries share it. */
interface Handle {
  fd: number;
  closing: boolean;
  reads: number;
  drain: Promise<void> | undefined;
}
/** Where a serialization leaves the headers that it wrote. */
interface Written {
  member?: Member;
}

const kStore = 0;
const kDeflate = 8;
const kZstd = 93;
const kMaxTextLength = 0xffff;
const kReadLength = 1024 * 1024;
/** Up to so many bytes, another thread takes longer to start than this one to finish. */
const kInlineLength = 8 * 1024;
/** Smaller members are gathered to chunks of this length. */
const kChunkLength = 64 * 1024;
/** No less than `Directory::LOOKBEHIND`. */
const kLookbehind = 70 * 1024;
const kPartsAhead = 8;
/** In milliseconds, without anything to show for the chunks of a source. */
const kMaxSilence = 1000;
/** A part does not refer to those in front of it. */
const kMinPartLength = 64 * 1024;
/** `fs.write()` takes less than twice as much. */
const kMaxChunkLength = 2 ** 30;
const kFilesAhead = 16;
const kMaxNeedlessEntries = 16;
const kEmpty = new $Buffer(0);
const kToken = Symbol("token");
/** Until `fstat` has told what it is. */
const kWhateverItIs = O_NONBLOCK | O_NOCTTY;

let maxContentSize = 256 * 1024 * 1024;
let hasWarned = false;
/** Without those that a `ZipBuffer` or a `ZipFile` holds on to. */
let entriesMade = 0;

// With threads, in place of `entriesMade`.
type Maker = { entriesMade: number };
const origins: WeakMap<WeakKey, { maker: Maker; serial: number }> = USES_THREADS
  ? new (require("internal/primordials").SafeWeakMap)()
  : undefined!;
let lastSerial = 0;

function newMaker(): Maker {
  return { entriesMade: 0 };
}

function currentMaker() {
  return require("internal/threads").ofThread(newMaker);
}

function nextSerial() {
  return require("internal/threads").exclusively(() => ++lastSerial);
}

function noteOrigin(entry: ZipEntry) {
  origins.set(entry, { maker: currentMaker(), serial: nextSerial() });
  return entry;
}

function wasMadeElsewhereAfter(serial: number, entry: ZipEntry) {
  const origin = origins.get(entry);
  return origin !== undefined && origin.serial > serial && origin.maker !== currentMaker();
}

const kKept = "A ZIP archive or entry";
const kInstead = "Pass its path or its bytes to other threads";
const checkThread = USES_THREADS
  ? (it: object) => require("internal/threads").refuseOtherThreads(it, kKept, kInstead)
  : (undefined as never);
const keepGenerator = USES_THREADS
  ? <T extends Generator | AsyncGenerator>(generator: T) =>
      require("internal/threads").keepGenerator(generator, kKept, kInstead)
  : (undefined as never);

function noop() {}

function warn() {
  if (hasWarned) return;
  hasWarned = true;
  process.emitWarning(
    "The zlib ZIP archive API is an experimental feature and might change at any time",
    "ExperimentalWarning",
  );
}

function getMaxZipContentSize() {
  warn();
  return maxContentSize;
}

function setMaxZipContentSize(size: number) {
  warn();
  validateInteger(size, "size", 0);
  maxContentSize = size;
}

function view(bytes: Uint8Array, start: number, length: number) {
  return new $Buffer(TypedArrayPrototypeGetBuffer(bytes), TypedArrayPrototypeGetByteOffset(bytes) + start, length);
}

function toBuffer(value: Binary, name: string): Buffer {
  let buffer: Buffer;
  if (isArrayBufferView(value)) {
    buffer = BufferIsBuffer(value)
      ? (value as Buffer)
      : new $Buffer(value.buffer as ArrayBuffer, value.byteOffset, value.byteLength);
  } else if (isAnyArrayBuffer(value)) {
    buffer = new $Buffer(value as ArrayBuffer);
  } else {
    throw $ERR_INVALID_ARG_TYPE(name, ["Buffer", "TypedArray", "DataView", "ArrayBuffer"], value);
  }
  const memory = TypedArrayPrototypeGetBuffer(buffer);
  return isSharedArrayBuffer(memory) || memory.resizable ? new $Buffer(buffer) : buffer;
}

function isDirectoryName(name: string) {
  return name.$charCodeAt(name.length - 1) === 0x2f;
}

function isTooLong(text: string) {
  return text.length * 3 > kMaxTextLength && BufferByteLength(text) > kMaxTextLength;
}

let unclosedFiles: FinalizationRegistry<number> | undefined;
if (USES_THREADS) unclosedFiles = new FinalizationRegistry(closeUnclosedFile);

function closeUnclosedFile(fd: number) {
  $pokePromiseAsHandled(binding.close(fd));
}

function closeWhenCollected(owner: object, fd: number) {
  unclosedFiles ??= new FinalizationRegistry(closeUnclosedFile);
  unclosedFiles.register(owner, fd, owner);
}

function descriptorOf(handle: Handle) {
  if (handle.closing) throw $ERR_INVALID_STATE("cannot read a ZipEntry after its backing ZipFile has been closed");
  return handle.fd;
}

function beginRead(handle: Handle) {
  const fd = descriptorOf(handle);
  handle.reads++;
  return fd;
}

function endRead(handle: Handle) {
  const { drain } = handle;
  if (--handle.reads === 0 && drain) $resolvePromiseWithFirstResolvingFunctionCallCheck(drain, undefined);
}

async function readFully(handle: Handle, position: number, length: number) {
  const buffer = BufferAllocUnsafe(length);
  const fd = beginRead(handle);
  try {
    for (let done = 0, read; done < length; done += read) {
      read = await binding.read(fd, buffer, done, length - done, position + done);
      if (read === 0) throw $ERR_ZIP_INVALID_ARCHIVE("unexpected end of file");
    }
  } finally {
    endRead(handle);
  }
  return buffer;
}

function readFullySync(handle: Handle, position: number, length: number) {
  const buffer = BufferAllocUnsafe(length);
  const fd = descriptorOf(handle);
  for (let done = 0, read; done < length; done += read) {
    read = binding.readSync(fd, buffer, done, length - done, position + done);
    if (read === 0) throw $ERR_ZIP_INVALID_ARCHIVE("unexpected end of file");
  }
  return buffer;
}

function readInFront(handle: Handle, position: number) {
  const length = MathMin(position, kLookbehind);
  return readFully(handle, position - length, length);
}

function readInFrontSync(handle: Handle, position: number) {
  const length = MathMin(position, kLookbehind);
  return readFullySync(handle, position - length, length);
}

// As in Node, it is the `write` and the `writeSync` that node:fs exports at the time that write.
function write(fd: number, buffer: Buffer, offset: number, length: number, position: number) {
  const promise = $newPromise<number>();
  try {
    require("node:fs").write(fd, buffer, offset, length, position, (error, written) => {
      if (error) $rejectPromiseWithFirstResolvingFunctionCallCheck(promise, error);
      else $resolvePromiseWithFirstResolvingFunctionCallCheck(promise, written!);
    });
  } catch (error) {
    $rejectPromiseWithFirstResolvingFunctionCallCheck(promise, error);
  }
  return promise;
}

/** Returns the length, which `buffer` does not have any more once it is detached. */
async function writeFully(fd: number, buffer: Buffer, position: number) {
  const { length } = buffer;
  for (let done = 0, written; done < length; done += written) {
    written = await write(fd, buffer, done, length - done, position + done);
    if (written <= 0) throw $ERR_INVALID_STATE("a write to the archive made no progress");
  }
  return length;
}

function writeFullySync(fd: number, buffer: Buffer, position: number) {
  const { length } = buffer;
  for (let done = 0, written; done < length; done += written) {
    written = require("node:fs").writeSync(fd, buffer, done, length - done, position + done);
    if (written <= 0) throw $ERR_INVALID_STATE("a write to the archive made no progress");
  }
  return length;
}

function methodOf(options: EntryOptions | undefined) {
  const method = options?.method;
  if (method === undefined || method === "deflate") return kDeflate;
  if (method === "store") return kStore;
  if (method === "zstd") return kZstd;
  throw $ERR_INVALID_ARG_VALUE("options.method", method, "must be 'deflate', 'store', or 'zstd'");
}

async function* encode(source: Source, encoder: $Bindgen.ZipEncoder, method: number) {
  const parts: Promise<Buffer>[] = [];
  const partsAhead = method === kZstd ? 1 : kPartsAhead;
  let held = 0;
  const flush = (isLast: boolean) => {
    held = 0;
    const part = encoder.flush(isLast) as Promise<Buffer>;
    $pokePromiseAsHandled(part);
    $arrayPush(parts, part);
  };
  let silentSince = DateNow();
  for await (const chunk of USES_THREADS ? require("internal/threads").iterateHere(source) : source) {
    if (!isUint8Array(chunk)) throw $ERR_INVALID_ARG_TYPE("chunk", ["Uint8Array"], chunk);
    const isOverdue = method !== kStore && MathAbs(DateNow() - silentSince) >= kMaxSilence;
    // Not behind the last chunk, so that a file comes out the same however long it takes to read.
    if (isOverdue && parts.length === 0 && held >= kMinPartLength) flush(false);
    for (let done = 0, taken; (taken = encoder.push(chunk, done)) !== 0; done += taken) {
      // The source may fill the chunk again while this waits to be read.
      if (method === kStore) yield new $Buffer(view(chunk, done, taken));
      held += taken;
      if (!encoder.isFull) continue;
      if (parts.length === partsAhead) {
        yield await ArrayPrototypeShift.$call(parts);
        silentSince = DateNow();
      }
      flush(false);
    }
    if (!isOverdue || parts.length === 0) continue;
    while (parts.length !== 0) yield await ArrayPrototypeShift.$call(parts);
    silentSince = DateNow();
  }
  if (method === kStore) return;
  if (parts.length === partsAhead) yield await ArrayPrototypeShift.$call(parts);
  flush(true);
  while (parts.length !== 0) yield await ArrayPrototypeShift.$call(parts);
}

let isEntry: (value: unknown) => value is ZipEntry;
let nameOf: (entry: ZipEntry) => string;
let newEntry: (name: string, options: EntryOptions | undefined, isSymlink: boolean) => ZipEntry;
let fill: (entry: ZipEntry, data: Buffer, method: number) => Promise<ZipEntry> | ZipEntry;
let stream: (entry: ZipEntry, source: Source, method: number, expectedSize: number) => ZipEntry;
let serialize: (entry: ZipEntry, written: Written) => AsyncGenerator<Buffer>;
let serializeSync: (entry: ZipEntry, written: Written) => Generator<Buffer>;
let isSmall: (entry: ZipEntry) => boolean;
let addSmall: (entry: ZipEntry, writer: Writer, position: number) => Promise<number> | number;
let addSmallSync: (entry: ZipEntry, writer: Writer, position: number) => number;
let promote: (entry: ZipEntry, member: Member, handle: Handle) => void;
let dispose: (entry: unknown) => void;
let disposeAsync: (entry: unknown) => Promise<void>;

class ZipEntry {
  #member: Member;
  #name: string;
  /** What the compressed bytes are a part of. */
  #archive: Buffer | null;
  #content: Buffer | null = null;
  #handle: Handle | null;
  /** As it was given, which can be more than the headers hold. */
  #modified: number | undefined;
  #source: Source | null = null;
  #isPending = false;
  #isSpent = false;

  constructor(token: symbol, member: Member, name: string, archive: Buffer | null, handle: Handle | null) {
    if (token !== kToken) throw $ERR_ILLEGAL_CONSTRUCTOR();
    if (USES_THREADS) (this as any).$owningThread = require("internal/threads").becomeOwner();
    this.#member = member;
    this.#name = name;
    this.#archive = archive;
    this.#handle = handle;
  }

  get compressed() {
    return this.#member.method !== kStore;
  }
  get rawContent() {
    if (USES_THREADS) checkThread(this);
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
    if (this.#isPending) throw $ERR_INVALID_STATE("this streaming entry has not finished serializing yet");
    return this.#member;
  }

  #rawContent() {
    const archive = this.#archive;
    if (archive !== null) {
      this.#content = view(archive, this.#member.dataOffset, this.#member.compressedSize);
      this.#archive = null;
    }
    return this.#content;
  }

  #inMemory() {
    const content = this.#rawContent();
    if (content === null) throw $ERR_INVALID_STATE("the content of a streaming entry is not available for reading");
    if (content.length !== this.#member.compressedSize) throw $ERR_ZIP_INVALID_ARCHIVE("unexpected end of file");
    return content;
  }

  #assertWithin(maxSize: number) {
    const { size } = this.#finished();
    if (!(size <= maxSize)) {
      throw $ERR_ZIP_ENTRY_TOO_LARGE(
        `entry ${JSONStringify(this.#name)} declares ${size} bytes, exceeding the ${maxSize} byte limit`,
      );
    }
  }

  #toBeBuffered(options: ReadOptions | undefined) {
    if (USES_THREADS) checkThread(this);
    this.#assertWithin(options?.maxSize ?? maxContentSize);
    const { size } = this.#member;
    if (size > kMaxLength) {
      throw $ERR_ZIP_ENTRY_TOO_LARGE(
        `entry ${JSONStringify(this.#name)} is too large to buffer (${size} bytes); use contentIterator() instead`,
      );
    }
    return this.#member;
  }

  #toBeWritten() {
    if (this.#modified !== this.#modified) {
      throw $ERR_INVALID_ARG_VALUE("modified", new Date(NaN), "must be a valid Date");
    }
    return this.#member;
  }

  #toBeCopied() {
    this.#finished();
    if (this.#isSpent) throw $ERR_INVALID_STATE("a streaming entry can only be serialized once");
    return this.#toBeWritten();
  }

  async content(options?: ReadOptions): Promise<Buffer> {
    const member = this.#toBeBuffered(options);
    const verify = options?.verify !== false;
    const handle = this.#handle;
    if (handle === null) {
      const content = this.#inMemory();
      if (member.size + member.compressedSize > kInlineLength) return await member.contentOfBytes(content, verify);
      return member.contentOfBytesSync(content, verify) as Buffer;
    }
    const fd = beginRead(handle);
    try {
      return await member.contentOfFile(fd, verify);
    } finally {
      endRead(handle);
    }
  }

  contentSync(options?: ReadOptions) {
    const member = this.#toBeBuffered(options);
    const verify = options?.verify !== false;
    const handle = this.#handle;
    if (handle === null) return member.contentOfBytesSync(this.#inMemory(), verify);
    return member.contentOfFileSync(descriptorOf(handle), verify);
  }

  contentIterator(options?: ReadOptions) {
    if (USES_THREADS) {
      checkThread(this);
      return keepGenerator(this.#decode(this.#handle === null ? this.#inMemory() : null, options));
    }
    return this.#decode(this.#handle === null ? this.#inMemory() : null, options);
  }

  async *#decode(content: Buffer | null, options: ReadOptions | undefined): AsyncGenerator<Buffer> {
    this.#assertWithin(options?.maxSize ?? Infinity);
    const handle = this.#handle!;
    const reader = this.#member.reader(content === null, options?.verify !== false);
    try {
      while (!reader.isDone) {
        let chunk: Buffer;
        if (content !== null) {
          chunk = await reader.readBytes(content);
        } else {
          const fd = beginRead(handle);
          try {
            chunk = await reader.readFile(fd);
          } finally {
            endRead(handle);
          }
        }
        if (chunk.length !== 0) yield chunk;
      }
    } finally {
      reader.close();
    }
  }

  [SymbolIterator]() {
    if (USES_THREADS) {
      checkThread(this);
      return keepGenerator(this.#serializeSync({}));
    }
    return this.#serializeSync({});
  }

  [SymbolAsyncIterator]() {
    if (USES_THREADS) {
      checkThread(this);
      return keepGenerator(this.#serialize({}));
    }
    return this.#serialize({});
  }

  *#serializeSync(written: Written): Generator<Buffer> {
    if (this.#source !== null) throw $ERR_INVALID_STATE("a streaming entry cannot be serialized synchronously");
    const member = (written.member = this.#toBeCopied().copy());
    const handle = this.#handle;
    yield member.localHeader() as Buffer;
    if (handle === null) {
      for (let done = 0, { compressedSize } = member; done < compressedSize; done += kMaxChunkLength) {
        const content = this.#inMemory();
        if (compressedSize <= kMaxChunkLength) yield content;
        else yield view(content, done, MathMin(kMaxChunkLength, compressedSize - done));
      }
    } else {
      for (let done = 0, { dataOffset, compressedSize } = member; done < compressedSize; done += kReadLength) {
        yield readFullySync(handle, dataOffset + done, MathMin(kReadLength, compressedSize - done));
      }
    }
    const descriptor = member.descriptor() as Buffer;
    if (descriptor.length !== 0) yield descriptor;
  }

  async *#serialize(written: Written): AsyncGenerator<Buffer> {
    if (this.#source !== null && !this.#isSpent) return yield* this.#drain(this.#source, written);
    if (this.#source !== null) throw $ERR_INVALID_STATE("a streaming entry can only be serialized once");
    const handle = this.#handle;
    if (handle === null) return yield* this.#serializeSync(written);
    const member = (written.member = this.#toBeCopied().copy());
    yield member.localHeader() as Buffer;
    for (let done = 0, { dataOffset, compressedSize } = member; done < compressedSize; done += kReadLength) {
      yield await readFully(handle, dataOffset + done, MathMin(kReadLength, compressedSize - done));
    }
    const descriptor = member.descriptor() as Buffer;
    if (descriptor.length !== 0) yield descriptor;
  }

  async *#drain(source: Source, written: Written): AsyncGenerator<Buffer> {
    this.#isSpent = true;
    const encoder = createEncoder(this.#member);
    let hasBegun = false;
    try {
      yield this.#toBeWritten().localHeader() as Buffer;
      hasBegun = true;
      let compressedSize = 0;
      for await (const chunk of encode(source, encoder, this.#member.method)) {
        if (chunk.length === 0) continue;
        compressedSize += chunk.length;
        yield chunk;
      }
      if (this.#source === null) throw $ERR_INVALID_STATE("the streaming entry was disposed while it was serialized");
      this.#member = written.member = encoder.finish(compressedSize);
      this.#isPending = false;
    } finally {
      encoder.close();
      // The loop over the source ends it, once there is one.
      if (hasBegun) this.#source = null;
      else await this.#disposeAsync();
    }
    yield this.#member.descriptor() as Buffer;
  }

  #releaseSource() {
    const source = this.#source;
    if (source !== null) this.#isSpent = true;
    this.#source = null;
    return source;
  }

  #dispose() {
    const source = this.#releaseSource();
    if ($isCallable(source?.destroy)) {
      source.destroy();
    } else if ($isCallable(source?.return)) {
      const result = source.return();
      if ($isPromise(result)) $pokePromiseAsHandled(result);
    }
  }

  async #disposeAsync() {
    const source = this.#releaseSource();
    if ($isCallable(source?.[SymbolAsyncDispose])) await source[SymbolAsyncDispose]();
    else if ($isCallable(source?.destroy)) source.destroy();
    else if ($isCallable(source?.return)) await source.return();
  }

  [SymbolDispose]() {
    if (USES_THREADS) checkThread(this);
    this.#dispose();
  }

  async [SymbolAsyncDispose]() {
    if (USES_THREADS) checkThread(this);
    await this.#disposeAsync();
  }

  #adopt(member: Member, data: Buffer) {
    this.#member = member;
    this.#content = member.compressed ?? data;
    // What another thread reads is pinned by its `ArrayBuffer`, if it has one by then.
    TypedArrayPrototypeGetBuffer(this.#content);
    return this;
  }

  static #prepare(filename: string, data: Binary, options: EntryOptions | undefined) {
    const entry = newEntry(filename, options, false);
    const method = methodOf(options);
    const content = toBuffer(data, "data");
    if (isDirectoryName(filename) && content.length !== 0) {
      throw $ERR_INVALID_ARG_VALUE("data", data, "must be empty for a directory entry");
    }
    return { entry, method, content };
  }

  static read(buffer: Binary) {
    warn();
    if (USES_THREADS) return keepGenerator(readEntries(buffer));
    return readEntries(buffer);
  }

  static async create(filename: string, data: Binary, options?: EntryOptions) {
    warn();
    const { entry, method, content } = ZipEntry.#prepare(filename, data, options);
    return await fill(entry, content, method);
  }

  static createSync(filename: string, data: Binary, options?: EntryOptions) {
    warn();
    const { entry, method, content } = ZipEntry.#prepare(filename, data, options);
    return entry.#adopt(entry.#member.compressSync(content, method), content);
  }

  static createStream(filename: string, source: Source, options?: EntryOptions) {
    warn();
    if (!$isCallable(source?.[SymbolAsyncIterator] ?? source?.[SymbolIterator])) {
      throw $ERR_INVALID_ARG_TYPE("source", ["AsyncIterable", "Iterable"], source);
    }
    return stream(newEntry(filename, options, false), source, methodOf(options), 0);
  }

  static createSymlink(filename: string, target: string, options?: EntryOptions) {
    warn();
    validateString(target, "target");
    const entry = newEntry(filename, options, true);
    const content = new $Buffer(target);
    return entry.#adopt(entry.#member.compressSync(content, kStore), content);
  }

  static {
    isEntry = (value): value is ZipEntry => $isObject(value) && #member in value;
    nameOf = entry => entry.#name;

    newEntry = (filename, options, isSymlink) => {
      validateString(filename, "filename");
      if (filename.length === 0) throw $ERR_INVALID_ARG_VALUE("filename", filename, "must not be empty");
      if (isTooLong(filename)) {
        throw $ERR_ZIP_ENTRY_TOO_LARGE("the entry name must not exceed 65535 bytes when encoded as UTF-8");
      }
      let comment = options?.comment;
      if (comment === undefined) comment = "";
      validateString(comment, "options.comment");
      if (isTooLong(comment)) {
        throw $ERR_ZIP_ENTRY_TOO_LARGE("the entry comment must not exceed 65535 bytes when encoded as UTF-8");
      }
      const mode = options?.mode ?? (isSymlink ? 0o777 : isDirectoryName(filename) ? 0o755 : 0o644);
      validateUint32(mode, "options.mode");
      const date = options?.modified;
      let modified: number;
      if ($isUndefinedOrNull(date)) modified = MathFloor(Date.now() / 2000) * 2000;
      else if (isDate(date)) modified = DatePrototypeGetTime.$call(date);
      else throw $ERR_INVALID_ARG_TYPE("options.modified", ["Date"], date);

      const member = createMember(filename, comment, isSymlink, mode, modified);
      const entry = new ZipEntry(kToken, member, StringPrototypeToWellFormed.$call(filename), null, null);
      entry.#modified = modified;
      if (USES_THREADS) {
        currentMaker().entriesMade++;
        return noteOrigin(entry);
      }
      entriesMade++;
      return entry;
    };

    fill = (entry, data, method) => {
      if (data.length <= kInlineLength) return entry.#adopt(entry.#member.compressSync(data, method), data);
      return (entry.#member.compress(data, method) as Promise<Member>).$then(member => entry.#adopt(member, data));
    };

    stream = (entry, source, method, expectedSize) => {
      if (isDirectoryName(entry.#name)) {
        throw $ERR_INVALID_ARG_VALUE("filename", entry.#name, "a directory entry cannot be streamed");
      }
      entry.#member = entry.#member.streamed(method, expectedSize);
      entry.#source = source;
      entry.#isPending = true;
      return entry;
    };

    serialize = (entry, written) => entry.#serialize(written);
    serializeSync = (entry, written) => entry.#serializeSync(written);

    isSmall = entry => !entry.#isPending && entry.#member.compressedSize < kChunkLength;

    addSmallSync = (entry, writer, position) => {
      const member = entry.#toBeCopied();
      const handle = entry.#handle;
      const content =
        handle === null ? entry.#inMemory() : readFullySync(handle, member.dataOffset, member.compressedSize);
      return writer.addCopy(member, content, position);
    };

    addSmall = (entry, writer, position) => {
      const handle = entry.#handle;
      if (handle === null) return addSmallSync(entry, writer, position);
      const member = entry.#member;
      return readFully(handle, member.dataOffset, member.compressedSize).$then(content =>
        writer.addCopy(member, content, position),
      );
    };

    promote = (entry, member, handle) => {
      if (!entry.#isSpent) return;
      entry.#member = member;
      entry.#handle = handle;
      entry.#isSpent = false;
    };

    dispose = entry => {
      if (isEntry(entry) && !(USES_THREADS && require("internal/threads").refusesThisThread(entry))) entry.#dispose();
    };
    disposeAsync = async entry => {
      if (isEntry(entry) && !(USES_THREADS && require("internal/threads").refusesThisThread(entry)))
        await entry.#disposeAsync();
    };
  }
}

function* readEntries(buffer: Binary) {
  const archive = toBuffer(buffer, "buffer");
  const index = readIndex(archive);
  index.check();
  const names = index.names();
  for (let i = 0; i < names.length; i++, USES_THREADS ? currentMaker().entriesMade++ : entriesMade++) {
    if (USES_THREADS) yield noteOrigin(new ZipEntry(kToken, index.member(i)!, names[i], archive, null));
    else yield new ZipEntry(kToken, index.member(i)!, names[i], archive, null);
  }
}

function validateEntry(entry: unknown): asserts entry is ZipEntry {
  if (!isEntry(entry)) throw $ERR_INVALID_ARG_TYPE("entry", ["ZipEntry"], entry);
  if (USES_THREADS) checkThread(entry);
}

function normalizeArchiveOptions(options: ArchiveOptions | undefined) {
  if (options === undefined) return { comment: undefined, baseOffset: 0 };
  if (typeof options === "string") return { comment: options, baseOffset: 0 };
  validateObject(options, "options");
  const { comment, baseOffset = 0 } = options;
  if (comment !== undefined && !isUint8Array(comment)) validateString(comment, "options.comment");
  validateInteger(baseOffset, "options.baseOffset", 0, Number.MAX_SAFE_INTEGER);
  return { comment, baseOffset };
}

function commentBytes(comment: string | Uint8Array = kEmpty) {
  const bytes = new $Buffer(comment as string);
  if (bytes.length > kMaxTextLength) {
    throw $ERR_ZIP_ARCHIVE_TOO_LARGE("the archive comment must not exceed 65535 bytes when encoded as UTF-8");
  }
  return bytes;
}

/** The entries that an archive has been handed are its to dispose of, however far it gets. */
class Queue {
  #entries: Entries;
  #iterator: Iterator<ZipEntry> | AsyncIterator<ZipEntry> | undefined;
  isAsync: boolean;
  current: unknown;

  constructor(entries: Entries, mayBeAsync: boolean) {
    this.#entries = entries;
    this.isAsync = mayBeAsync && entries?.[SymbolAsyncIterator] !== undefined;
  }

  get hasBegun() {
    return this.#iterator !== undefined;
  }

  next() {
    this.#iterator ??= this.#entries[this.isAsync ? SymbolAsyncIterator : SymbolIterator]() as Iterator<ZipEntry>;
    return this.#iterator.next();
  }

  *#left() {
    yield this.current;
    if (!$isCallable(this.#entries?.[SymbolIterator])) return;
    // An iterator that makes its entries as it goes, or repeats them, need not have an end.
    const seen = new Set<unknown>();
    if (USES_THREADS) {
      let serial = nextSerial();
      for (let needless = 0; needless < kMaxNeedlessEntries;) {
        const maker = currentMaker();
        const before = maker.entriesMade;
        const next = this.next() as IteratorResult<unknown>;
        if (next.done) return;
        const entry = next.value;
        if (
          maker.entriesMade !== before ||
          !isEntry(entry) ||
          seen.$has(entry) ||
          wasMadeElsewhereAfter(serial, entry)
        ) {
          needless++;
          // A batch counts once.
          serial = nextSerial();
        }
        seen.$add(entry);
        yield entry;
      }
      this.#iterator!.return?.();
      return;
    }
    for (let needless = 0; needless < kMaxNeedlessEntries;) {
      const before = entriesMade;
      const next = this.next() as IteratorResult<unknown>;
      if (next.done) return;
      if (entriesMade !== before || !isEntry(next.value) || seen.$has(next.value)) needless++;
      seen.$add(next.value);
      yield next.value;
    }
    this.#iterator!.return?.();
  }

  disposeSync() {
    for (const entry of this.#left()) dispose(entry);
  }

  async dispose() {
    if (!this.isAsync) {
      for (const entry of this.#left())
        await (USES_THREADS ? require("internal/threads").here(disposeAsync(entry)) : disposeAsync(entry));
      return;
    }
    await (USES_THREADS ? require("internal/threads").here(disposeAsync(this.current)) : disposeAsync(this.current));
    this.#iterator ??= this.#entries[SymbolAsyncIterator]() as AsyncIterator<ZipEntry>;
    if ($isCallable(this.#iterator.return))
      await (USES_THREADS ? require("internal/threads").here(this.#iterator.return()) : this.#iterator.return());
  }
}

async function* generateArchive(queue: Queue, options: ArchiveOptions | undefined) {
  const writer = createWriter();
  let isComplete = false;
  try {
    const { comment, baseOffset } = normalizeArchiveOptions(options);
    const bytesOfComment = commentBytes(comment);
    let position = baseOffset;
    let taken = position;
    while (true) {
      const next = queue.isAsync
        ? await (USES_THREADS ? require("internal/threads").here(queue.next()) : queue.next())
        : (queue.next() as IteratorResult<ZipEntry>);
      if (next.done) break;
      const entry = (queue.current = next.value);
      validateEntry(entry);
      if (isSmall(entry)) {
        const length = addSmall(entry, writer, position);
        position += typeof length === "number" ? length : await length;
        // The next entry may wait for this one to arrive.
        if (position - taken < kChunkLength && !queue.isAsync) continue;
        yield writer.take();
      } else {
        if (position !== taken) yield writer.take();
        const start = position;
        const written: Written = {};
        for await (const chunk of serialize(entry, written)) {
          position += chunk.length;
          writer.pass(chunk);
          yield chunk;
        }
        writer.add(written.member!, start);
      }
      taken = position;
    }
    if (position !== taken) yield writer.take();
    isComplete = true;
    yield writer.finish(position, bytesOfComment);
  } finally {
    writer.close();
    if (!isComplete) await queue.dispose();
  }
}

function createZipArchive(entries: Entries, options?: ArchiveOptions) {
  warn();
  const queue = new Queue(entries, true);
  let isDestroyed = false;
  return Readable.from(generateArchive(queue, options), {
    objectMode: false,
    destroy(error, callback) {
      if (isDestroyed) return callback(error);
      isDestroyed = true;
      // A generator that waits for a source does not end before that does, and one that has not begun cleans up nothing.
      if (queue.hasBegun) {
        dispose(queue.current);
        callback(error);
      } else {
        queue.dispose().$then(
          () => callback(error),
          failure => callback(error ?? failure),
        );
      }
    },
  });
}

function* generateArchiveSync(queue: Queue, options: ArchiveOptions | undefined) {
  const writer = createWriter();
  let isComplete = false;
  try {
    const { comment, baseOffset } = normalizeArchiveOptions(options);
    const bytesOfComment = commentBytes(comment);
    let position = baseOffset;
    let taken = position;
    while (true) {
      const next = queue.next() as IteratorResult<ZipEntry>;
      if (next.done) break;
      const entry = (queue.current = next.value);
      validateEntry(entry);
      if (isSmall(entry)) {
        position += addSmallSync(entry, writer, position);
        if (position - taken < kChunkLength) continue;
        yield writer.take() as Buffer;
      } else {
        if (position !== taken) yield writer.take() as Buffer;
        const start = position;
        const written: Written = {};
        for (const chunk of serializeSync(entry, written)) {
          position += chunk.length;
          writer.pass(chunk);
          yield chunk;
        }
        writer.add(written.member!, start);
      }
      taken = position;
    }
    if (position !== taken) yield writer.take() as Buffer;
    isComplete = true;
    yield writer.finish(position, bytesOfComment) as Buffer;
  } finally {
    writer.close();
    if (!isComplete) queue.disposeSync();
  }
}

function createZipArchiveSync(entries: Iterable<ZipEntry>, options?: ArchiveOptions) {
  warn();
  if (USES_THREADS) return keepGenerator(generateArchiveSync(new Queue(entries, false), options));
  return generateArchiveSync(new Queue(entries, false), options);
}

function concatArchiveSync(entries: Iterable<ZipEntry>, options: ArchiveOptions) {
  const chunks: Buffer[] = [];
  for (const chunk of createZipArchiveSync(entries, options)) $arrayPush(chunks, chunk);
  return BufferConcat(chunks);
}

/** No more than `size` bytes: the file can be the archive itself. */
function fileSource(fd: number, size: number) {
  async function* read() {
    try {
      yield kEmpty;
      const buffer = BufferAllocUnsafe(kReadLength);
      for (let done = 0, read; done < size; done += read) {
        read = await binding.read(fd, buffer, 0, MathMin(kReadLength, size - done), done);
        if (read === 0) break;
        yield view(buffer, 0, read);
      }
    } finally {
      unclosedFiles!.unregister(source);
      await binding.close(fd);
    }
  }
  const source = read();
  closeWhenCollected(source, fd);
  // From here on, `return()` gets to the `finally`.
  source.next();
  return source;
}

function entryWith(stats: $Node.Stats, name: string, isSymlink: boolean) {
  return newEntry(name, { comment: "", mode: stats.mode, modified: new Date(MathFloor(stats.mtimeMs)) }, isSymlink);
}

async function readUpTo(fd: number, length: number) {
  const buffer = BufferAllocUnsafe(length);
  let done = 0;
  for (let read; done < length; done += read) {
    read = await binding.read(fd, buffer, done, length - done, done);
    if (read === 0) break;
  }
  return view(buffer, 0, done);
}

function validateRegularFile(stats: $Node.Stats, path: string) {
  if (!stats.isFile()) throw $ERR_ZIP_UNSUPPORTED_FEATURE(`cannot archive ${JSONStringify(path)}: not a regular file`);
}

async function entryOfFile(pair: [string, string], followSymlinks: boolean) {
  const sourcePath = pair[0];
  const name = pair[1];
  validateString(sourcePath, "sourcePath");
  validateString(name, "name");
  let stats = followSymlinks ? await binding.stat(sourcePath) : await binding.lstat(sourcePath);
  if (stats.isSymbolicLink()) {
    return fill(entryWith(stats, name, true), (await binding.readlink(sourcePath, "buffer")) as Buffer, kStore);
  }
  if (stats.isDirectory()) {
    return fill(entryWith(stats, isDirectoryName(name) ? name : `${name}/`, false), kEmpty, kStore);
  }
  validateRegularFile(stats, sourcePath);

  const fd = await binding.open(sourcePath, O_RDONLY | kWhateverItIs | (followSymlinks ? 0 : O_NOFOLLOW));
  let entry: ZipEntry;
  let data = kEmpty;
  let size: number;
  let streamed = 0;
  try {
    stats = await binding.fstat(fd);
    validateRegularFile(stats, sourcePath);
    entry = entryWith(stats, name, false);
    if (isDirectoryName(name)) throw $ERR_INVALID_ARG_VALUE("filename", name, "a directory entry cannot be streamed");
    size = stats.size;
    if (size > kReadLength) {
      streamed = size;
    } else if (size !== 0) {
      data = await readUpTo(fd, size);
    } else if ((await readUpTo(fd, 8)).length !== 0) {
      // What is in /proc has no size until it is read.
      data = await readUpTo(fd, kReadLength + 8);
      if (data.length > kReadLength) streamed = (await binding.fstat(fd)).size || Infinity;
    }
  } catch (error) {
    await binding.close(fd);
    throw error;
  }
  if (streamed !== 0) return stream(entry, fileSource(fd, streamed), kDeflate, MathMin(size, Number.MAX_SAFE_INTEGER));
  await binding.close(fd);
  return fill(entry, data, kDeflate);
}

async function* entriesOfFiles(files: Iterable<[string, string]>, followSymlinks: boolean) {
  // What makes the pairs one by one may count on a file being done with when it is asked for the next.
  const filesAhead = $isJSArray(files) || $isMap(files) ? kFilesAhead : 1;
  const entries: Promise<ZipEntry>[] = [];
  try {
    for await (const pair of USES_THREADS ? require("internal/threads").iterateHere(files) : files) {
      const entry = entryOfFile(pair, followSymlinks);
      $pokePromiseAsHandled(entry);
      $arrayPush(entries, entry);
      if (entries.length === filesAhead) yield await ArrayPrototypeShift.$call(entries);
    }
    while (entries.length !== 0) yield await ArrayPrototypeShift.$call(entries);
  } finally {
    for (let i = 0; i < entries.length; i++) await entries[i].$then(disposeAsync, noop);
  }
}

function zipFiles(files: Iterable<[string, string]>, options?: ArchiveOptions) {
  warn();
  const followSymlinks = (options as { followSymlinks?: boolean } | undefined)?.followSymlinks ?? true;
  validateBoolean(followSymlinks, "options.followSymlinks");
  return createZipArchive(entriesOfFiles(files, followSymlinks), options);
}

function notFound(name: string) {
  return $ERR_ZIP_ENTRY_NOT_FOUND(JSONStringify(name));
}

class ZipBuffer {
  /** A number is the index of an entry that nobody has asked for. */
  #entries = new Map<string, ZipEntry | number>();
  #archive: Buffer;
  #index: $Bindgen.ZipIndex;

  constructor(buffer: Binary) {
    if (USES_THREADS) (this as any).$owningThread = require("internal/threads").becomeOwner();
    warn();
    this.#archive = toBuffer(buffer, "buffer");
    this.#index = readIndex(this.#archive);
    this.#index.check();
    const names = this.#index.names();
    for (let i = 0; i < names.length; i++) this.#entries.$set(names[i], i);
  }

  get writable() {
    return true;
  }
  get comment() {
    return this.#index.comment();
  }
  has(name: string) {
    if (USES_THREADS) checkThread(this);
    validateString(name, "name");
    return this.#entries.$has(name);
  }
  get(name: string) {
    if (USES_THREADS) checkThread(this);
    validateString(name, "name");
    return this.#get(name);
  }
  #get(name: string) {
    let entry = this.#entries.$get(name);
    if (entry === undefined) throw notFound(name);
    if (typeof entry === "number") {
      entry = new ZipEntry(kToken, this.#index.member(entry)!, name, this.#archive, null);
      this.#entries.$set(name, entry);
    }
    return entry;
  }
  addEntry(entry: ZipEntry) {
    if (USES_THREADS) checkThread(this);
    validateEntry(entry);
    this.#entries.$set(nameOf(entry), entry);
    return entry;
  }
  async add(filename: string, data: Binary, options?: EntryOptions) {
    if (USES_THREADS) checkThread(this);
    return this.addEntry(await ZipEntry.create(filename, data, options));
  }
  addSync(filename: string, data: Binary, options?: EntryOptions) {
    if (USES_THREADS) checkThread(this);
    return this.addEntry(ZipEntry.createSync(filename, data, options));
  }
  delete(name: string) {
    if (USES_THREADS) checkThread(this);
    validateString(name, "name");
    return this.#entries.$delete(name);
  }
  clear() {
    if (USES_THREADS) checkThread(this);
    this.#entries.$clear();
    this.#archive = kEmpty;
  }
  keys() {
    if (USES_THREADS) checkThread(this);
    return this.#entries.$keys();
  }
  *values() {
    for (const name of this.#entries.$keys()) yield this.#get(name);
  }
  *entries() {
    for (const name of this.#entries.$keys()) yield [name, this.#get(name)];
  }
  get size() {
    if (USES_THREADS) checkThread(this);
    return this.#entries.$size;
  }
  [SymbolIterator]() {
    return this.entries();
  }
  get [Symbol.toStringTag]() {
    return "ZipBuffer";
  }
  forEach(callback: Visitor<ZipEntry, ZipBuffer>, thisArg?: unknown) {
    if (USES_THREADS) checkThread(this);
    validateFunction(callback, "callback");
    for (const name of this.#entries.$keys()) {
      callback.$call(thisArg === undefined ? this : thisArg, this.#get(name), name, this);
    }
  }
  #withComment(options: ArchiveOptions | undefined) {
    const { comment, baseOffset } = normalizeArchiveOptions(options);
    return { comment: comment ?? (this.#index.rawComment() as Buffer), baseOffset };
  }
  async toBuffer(options?: ArchiveOptions) {
    if (USES_THREADS) checkThread(this);
    const chunks: Buffer[] = [];
    const queue = new Queue(this.values(), false);
    for await (const chunk of generateArchive(queue, this.#withComment(options))) $arrayPush(chunks, chunk);
    return BufferConcat(chunks);
  }
  toBufferSync(options?: ArchiveOptions) {
    if (USES_THREADS) checkThread(this);
    return concatArchiveSync(this.values(), this.#withComment(options));
  }
  [SymbolDispose]() {
    if (USES_THREADS) checkThread(this);
    this.#entries.$clear();
    this.#archive = kEmpty;
  }
}

interface Listed {
  member: Member;
  entry: ZipEntry | undefined;
}

/** What goes to `offset`. */
interface End {
  directory: Writer;
  offset: number;
  inFront: Buffer;
  bytes: Buffer;
}

class ZipFile {
  #handle: Handle;
  #index: $Bindgen.ZipIndex;
  /** A number is the index of an entry that nobody has asked for. */
  #entries = new Map<string, Listed | number>();
  #writable: boolean;
  #directoryOffset: number;
  /** The last bytes up to there. */
  #inFront = kEmpty;
  /** Has what `#entries` has. */
  #directory: Writer | undefined;
  #isToBeRestored = false;
  #closed: Promise<void> | undefined;
  #queue: Promise<unknown> = Promise.$resolve();
  #pendingOperations = 0;

  constructor(token: symbol, fd: number, index: $Bindgen.ZipIndex, writable: boolean) {
    if (token !== kToken) throw $ERR_ILLEGAL_CONSTRUCTOR();
    if (USES_THREADS) (this as any).$owningThread = require("internal/threads").becomeOwner();
    const { appendOffset } = index;
    if (writable && appendOffset === undefined) {
      throw $ERR_ZIP_UNSUPPORTED_FEATURE(
        "writing to an archive whose central directory is in front of its entries, or has sizes that were cut to 32 bits",
      );
    }
    const names = index.names();
    for (let i = 0; i < names.length; i++) this.#entries.$set(names[i], i);
    this.#index = index;
    this.#writable = writable;
    this.#directoryOffset = appendOffset!;
    this.#handle = { fd, closing: false, reads: 0, drain: undefined };
  }
  #opened(inFront: Buffer) {
    // The directory is overwritten first, and what could not be written again would be gone.
    if (this.#writable) this.#directory = this.#endWith(this.#directoryOffset, (this.#inFront = inFront)).directory;
    closeWhenCollected(this.#handle, this.#handle.fd);
    return this;
  }

  get writable() {
    return this.#writable;
  }
  get comment() {
    return this.#index.comment();
  }

  #assertWritable() {
    if (!this.#writable) throw $ERR_ZIP_NOT_WRITABLE();
  }
  #isClosed() {
    return this.#closed !== undefined || this.#handle.closing;
  }
  #assertOpen() {
    if (USES_THREADS) checkThread(this);
    if (this.#isClosed()) throw $ERR_INVALID_STATE("the ZipFile has been closed");
  }
  #assertNotBusy() {
    if (this.#pendingOperations > 0) {
      throw $ERR_INVALID_STATE(
        "cannot call a synchronous ZipFile method while an asynchronous add(), addEntry(), delete(), or close() call has not settled yet",
      );
    }
  }
  #enqueue<T>(operation: () => Promise<T>) {
    this.#pendingOperations++;
    const run = async () => {
      try {
        return await operation();
      } finally {
        this.#pendingOperations--;
      }
    };
    const result = this.#queue.$then(run) as Promise<T>;
    this.#queue = result.$then(noop, noop);
    return result;
  }

  #listed(name: string) {
    let listed = this.#entries.$get(name);
    if (listed === undefined) throw notFound(name);
    if (typeof listed === "number") {
      listed = { member: this.#index.member(listed)!, entry: undefined };
      this.#entries.$set(name, listed);
    }
    return listed;
  }
  #get(name: string) {
    const listed = this.#listed(name);
    return (listed.entry ??= new ZipEntry(kToken, listed.member, name, null, this.#handle));
  }

  has(name: string) {
    this.#assertOpen();
    validateString(name, "name");
    return this.#entries.$has(name);
  }
  async get(name: string) {
    this.#assertOpen();
    validateString(name, "name");
    return this.#get(name);
  }
  getSync(name: string) {
    this.#assertOpen();
    this.#assertNotBusy();
    validateString(name, "name");
    return this.#get(name);
  }
  async stream(name: string, options?: ReadOptions) {
    const entry = await this.get(name);
    return Readable.from(entry.contentIterator(options), { objectMode: false });
  }

  /** With `member`, if any, in the place of what has that name. */
  #directoryWith(name?: string, member?: Member) {
    const isNew = member !== undefined && !this.#entries.$has(name!);
    let directory = isNew ? this.#directory : undefined;
    this.#directory = undefined;
    if (directory === undefined) {
      directory = createWriter();
      for (const other of this.#entries.$keys()) {
        if (other !== name) directory.keep(this.#listed(other).member);
        else if (member !== undefined) directory.keep(member);
      }
    }
    if (isNew) directory.keep(member);
    return directory;
  }
  #endWith(offset: number, inFront: Buffer, name?: string, member?: Member): End {
    const directory = this.#directoryWith(name, member);
    directory.pass(inFront);
    return { directory, offset, inFront, bytes: directory.finish(offset, this.#index.rawComment()) as Buffer };
  }
  #endWithout(name?: string) {
    return this.#endWith(this.#directoryOffset, this.#inFront, name);
  }
  #hasWritten({ directory, offset, inFront }: End) {
    this.#directory = directory;
    this.#directoryOffset = offset;
    this.#inFront = inFront;
    this.#isToBeRestored = false;
  }
  async #write(end: End) {
    await writeFully(this.#handle.fd, end.bytes, end.offset);
    await binding.ftruncate(this.#handle.fd, end.offset + end.bytes.length);
    this.#hasWritten(end);
  }
  #writeSync(end: End) {
    writeFullySync(this.#handle.fd, end.bytes, end.offset);
    binding.ftruncateSync(this.#handle.fd, end.offset + end.bytes.length);
    this.#hasWritten(end);
  }
  // What made it necessary is the error to report. If this fails, `close()` tries again, and reports that.
  async #restore() {
    this.#isToBeRestored = true;
    try {
      await this.#write(this.#endWithout());
    } catch {}
  }
  #restoreSync() {
    this.#isToBeRestored = true;
    try {
      this.#writeSync(this.#endWithout());
    } catch {}
  }
  #adopt(entry: ZipEntry, member: Member) {
    this.#entries.$set(nameOf(entry), { member, entry: undefined });
    promote(entry, member, this.#handle);
    return entry;
  }

  async addEntry(entry: ZipEntry) {
    this.#assertWritable();
    this.#assertOpen();
    validateEntry(entry);
    return this.#enqueue(() => this.#add(entry));
  }
  async add(filename: string, data: Binary, options?: EntryOptions) {
    this.#assertWritable();
    this.#assertOpen();
    return this.#enqueue(async () => this.#add(await ZipEntry.create(filename, data, options)));
  }
  async #add(entry: ZipEntry) {
    const start = this.#directoryOffset;
    const written: Written = {};
    let position = start;
    let dataOffset: number | undefined;
    try {
      for await (const chunk of serialize(entry, written)) {
        // The local header comes first.
        dataOffset ??= start + chunk.length;
        position += await writeFully(this.#handle.fd, chunk, position);
      }
      const member = written.member!.placedAt(start, dataOffset!);
      const inFront = await readInFront(this.#handle, position);
      await this.#write(this.#endWith(position, inFront, nameOf(entry), member));
      return this.#adopt(entry, member);
    } catch (error) {
      if (dataOffset !== undefined) await this.#restore();
      throw error;
    }
  }
  addEntrySync(entry: ZipEntry) {
    this.#assertWritable();
    this.#assertOpen();
    this.#assertNotBusy();
    validateEntry(entry);
    const start = this.#directoryOffset;
    const written: Written = {};
    let position = start;
    let dataOffset: number | undefined;
    try {
      for (const chunk of serializeSync(entry, written)) {
        // The local header comes first.
        dataOffset ??= start + chunk.length;
        position += writeFullySync(this.#handle.fd, chunk, position);
      }
      const member = written.member!.placedAt(start, dataOffset!);
      const inFront = readInFrontSync(this.#handle, position);
      this.#writeSync(this.#endWith(position, inFront, nameOf(entry), member));
      return this.#adopt(entry, member);
    } catch (error) {
      if (dataOffset !== undefined) this.#restoreSync();
      throw error;
    }
  }
  addSync(filename: string, data: Binary, options?: EntryOptions) {
    this.#assertWritable();
    return this.addEntrySync(ZipEntry.createSync(filename, data, options));
  }

  async delete(name: string) {
    this.#assertWritable();
    this.#assertOpen();
    validateString(name, "name");
    return this.#enqueue(async () => {
      if (!this.#entries.$has(name)) return false;
      const end = this.#endWithout(name);
      try {
        await this.#write(end);
      } catch (error) {
        await this.#restore();
        throw error;
      }
      return this.#entries.$delete(name);
    });
  }
  deleteSync(name: string) {
    this.#assertWritable();
    this.#assertOpen();
    this.#assertNotBusy();
    validateString(name, "name");
    if (!this.#entries.$has(name)) return false;
    const end = this.#endWithout(name);
    try {
      this.#writeSync(end);
    } catch (error) {
      this.#restoreSync();
      throw error;
    }
    return this.#entries.$delete(name);
  }

  #snapshot() {
    const entries: ZipEntry[] = [];
    for (const name of this.#entries.$keys()) $arrayPush(entries, this.#get(name));
    return entries;
  }
  #withComment(comment: string | undefined) {
    return { comment: comment ?? (this.#index.rawComment() as Buffer), baseOffset: 0 };
  }
  compact(comment?: string) {
    this.#assertOpen();
    return createZipArchive(this.#snapshot(), this.#withComment(comment));
  }
  compactSync(comment?: string) {
    this.#assertOpen();
    this.#assertNotBusy();
    return concatArchiveSync(this.#snapshot(), this.#withComment(comment));
  }

  keys() {
    this.#assertOpen();
    return this.#entries.$keys();
  }
  *values() {
    for (const name of this.keys()) yield this.get(name);
  }
  *valuesSync() {
    for (const name of this.keys()) yield this.getSync(name);
  }
  *entries() {
    for (const name of this.keys()) yield [name, this.get(name)];
  }
  *entriesSync() {
    for (const name of this.keys()) yield [name, this.getSync(name)];
  }
  async *[SymbolAsyncIterator]() {
    for (const promise of this.values()) yield await promise;
  }
  get size() {
    this.#assertOpen();
    return this.#entries.$size;
  }
  [SymbolIterator]() {
    return this.entries();
  }
  get [Symbol.toStringTag]() {
    return "ZipFile";
  }
  forEach(callback: Visitor<Promise<ZipEntry>, ZipFile>, thisArg?: unknown) {
    validateFunction(callback, "callback");
    for (const name of this.keys()) {
      callback.$call(thisArg === undefined ? this : thisArg, this.get(name), name, this);
    }
  }
  forEachSync(callback: Visitor<ZipEntry, ZipFile>, thisArg?: unknown) {
    validateFunction(callback, "callback");
    for (const name of this.keys()) {
      callback.$call(thisArg === undefined ? this : thisArg, this.getSync(name), name, this);
    }
  }

  #release() {
    this.#entries.$clear();
    this.#directory = undefined;
    this.#inFront = kEmpty;
    unclosedFiles!.unregister(this.#handle);
    return this.#handle.fd;
  }
  close() {
    if (USES_THREADS) checkThread(this);
    const handle = this.#handle;
    if (this.#isClosed()) return this.#closed ?? Promise.$resolve();
    // What is in line before it may have to read from this file.
    handle.closing = this.#pendingOperations === 0;
    return (this.#closed = this.#enqueue(async () => {
      handle.closing = true;
      if (handle.reads > 0) await (handle.drain = $newPromise<void>());
      try {
        if (this.#isToBeRestored) await this.#write(this.#endWithout());
      } finally {
        await binding.close(this.#release());
      }
    }));
  }
  closeSync() {
    if (USES_THREADS) checkThread(this);
    if (this.#isClosed()) return;
    this.#assertNotBusy();
    if (this.#handle.reads > 0) {
      throw $ERR_INVALID_STATE("cannot synchronously close a ZipFile while an asynchronous read is still in flight");
    }
    this.#handle.closing = true;
    try {
      if (this.#isToBeRestored) this.#writeSync(this.#endWithout());
    } finally {
      binding.closeSync(this.#release());
    }
  }
  async [SymbolAsyncDispose]() {
    await this.close();
  }
  [SymbolDispose]() {
    this.closeSync();
  }

  static async open(filename: string, options?: { writable?: boolean }) {
    warn();
    const writable = isToBeWritable(filename, options);
    const fd = await binding.open(filename, (writable ? O_RDWR : O_RDONLY) | kWhateverItIs);
    try {
      const archive = new ZipFile(kToken, fd, await openIndex(fd), writable);
      return archive.#opened(writable ? await readInFront(archive.#handle, archive.#directoryOffset) : kEmpty);
    } catch (error) {
      await binding.close(fd);
      throw error;
    }
  }
  static openSync(filename: string, options?: { writable?: boolean }) {
    warn();
    const writable = isToBeWritable(filename, options);
    const fd = binding.openSync(filename, (writable ? O_RDWR : O_RDONLY) | kWhateverItIs);
    try {
      const archive = new ZipFile(kToken, fd, openIndexSync(fd), writable);
      return archive.#opened(writable ? readInFrontSync(archive.#handle, archive.#directoryOffset) : kEmpty);
    } catch (error) {
      binding.closeSync(fd);
      throw error;
    }
  }
}

if (USES_THREADS) {
  const keep = <T extends Generator | AsyncGenerator>(method: () => T) =>
    require("internal/threads").keepGeneratorsOf(method, kKept, kInstead);
  const ofBuffer = ZipBuffer.prototype;
  const ofFile = ZipFile.prototype;
  ofBuffer.values = keep(ofBuffer.values);
  ofBuffer.entries = keep(ofBuffer.entries);
  ofFile.values = keep(ofFile.values);
  ofFile.valuesSync = keep(ofFile.valuesSync);
  ofFile.entries = keep(ofFile.entries);
  ofFile.entriesSync = keep(ofFile.entriesSync);
  ofFile[SymbolAsyncIterator] = keep(ofFile[SymbolAsyncIterator]);
}

function isToBeWritable(filename: string, options: { writable?: boolean } | undefined) {
  validateString(filename, "filename");
  const writable = options?.writable ?? false;
  validateBoolean(writable, "options.writable");
  return writable;
}

export default {
  ZipEntry,
  ZipFile,
  ZipBuffer,
  createZipArchive,
  createZipArchiveSync,
  zipFiles,
  getMaxZipContentSize,
  setMaxZipContentSize,
};
