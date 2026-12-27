// Bun.file, and how a Blob of a file is measured and read, as src/runtime/webcore/Blob.rs and FileReader.rs.
// Spelled: \bBun\b|["']bun["']|openAsBlob

const { OPERATIONS, binding, contentsOf, start, parsed, fileOf } = require("./files");
const { readInEngine } = require("./interfaces");
const { newType, typeOfScript, isString, Part } = require("./contents");
const { UNKNOWN, blobOf, partOf, realBlobOf } = require("./blobs");
const [CHUNK, WITHOUT_WAITING] = [2 ** 18, 0o4400];
const [FIFO, DIRECTORY, REGULAR] = [1, 4, 8];
const isStandard = target => target === 0 || target === 1 || target === 2;

/** Of a reply of node_fs_static_tier.rs. */
function errorOfBlob([errno, fd, message, code, shown, syscall], path) {
  const facts = [
    code && { code },
    (shown || path) && { path: shown || path },
    fd >= 0 && { fd },
    syscall && { syscall },
  ];
  return Object.assign(new Error(message), ...facts, { errno });
}

/** As Bun__StaticWeb__seenOfFile. */
const seenOfFile = (real, step, argument) => $prelude.engine("seenOfFile", real, step, argument);
/** The first three give the mode. SIZE_IF_SHARED is negative unless the argument has the same store. */
const Seen = {
  MODE: 0,
  MEASURE: 1,
  SET_TIME: 2,
  FILE_SIZE: 3,
  OFFSET: 4,
  SIZE: 5,
  SIZE_IF_SHARED: 6,
  FORGET: 7,
  KEEP_SIZE: 8,
};
const existsAs = kind => kind === REGULAR || kind === FIFO;

/** A file, and what has been seen of it. A Blob shares it with its slices and copies. */
class Store {
  #mode = 0;
  #size = UNKNOWN;
  #time = UNKNOWN;
  /** Bun then prints the size of a slice. */
  wasCloned = false;
  /** Once anything of it has crossed: a Blob of the engine, whose store takes the place of this one. */
  real;
  /** The engine has found the file in the executable, so its Blobs have no such store. */
  isInMemory = false;
  /** How many ranges, streams and reads have had it. */
  users = 0;
  constructor(target) {
    this.target = target;
    this.isEmbedded = typeof target === "string" && target.startsWith("/$" + "bunfs/");
  }
  /** The upper bits of the mode, once it has been measured. */
  get kind() {
    const { mode } = this;
    return mode ? mode >> 12 : undefined;
  }
  get mode() {
    return this.real ? seenOfFile(this.real, Seen.MODE) : this.#mode;
  }
  get size() {
    return this.real ? seenOfFile(this.real, Seen.FILE_SIZE) : this.#size;
  }
  /** For apply_to_blob in static_tier.rs. */
  amendments(isOfSlice) {
    const modeOfClone = isOfSlice && this.wasCloned && this.status()?.reply[2];
    return [this.real, this.#mode, this.#size, this.#time, modeOfClone];
  }
  /** The program has that Blob, and a write to it would give it another store. */
  keepCopyOf(real) {
    return ((this.real = $prelude.engine("copyOfBlob", $prelude.original("Blob"), real)), this);
  }
  /** The program gets "real". If only the Blob that crosses has this store, "follow" finds the engine's when it is needed. */
  giveAway() {
    if (this.isInMemory) return;
    this.users > 1 || standardStores.includes(this) ? this.keepCopyOf(this.real) : (this.real = undefined);
  }
  get path() {
    return typeof this.target === "string" ? this.target : undefined;
  }
  get mime() {
    return newType($sys.typeOfPath(this.path ?? ""));
  }
  /** As it is now. Undefined if that fails. */
  status() {
    const reply = $sys.fileCall(typeof this.target === "number" ? "fstat" : "stat", this.target, "", true);
    if (!reply.pop()) return { kind: reply[2] >> 12, size: +reply[7], reply };
  }
  measure() {
    if (this.real) return void seenOfFile(this.real, Seen.MEASURE);
    const status = this.status();
    if (!status) return;
    this.#mode = +status.reply[2];
    this.#size = status.kind === REGULAR || status.size > 0 ? status.size : UNKNOWN;
    const time = status.reply[12] * 1000 + Math.floor(status.reply[13] / 1e6);
    this.#time = time < 0 ? time + 2 ** 52 : time;
  }
  noteTime(time) {
    this.real ? seenOfFile(this.real, Seen.SET_TIME, time) : (this.#time = time);
  }
  forgetTime() {
    this.noteTime(UNKNOWN);
  }
  get lastModified() {
    if (this.real) return readInEngine("Blob", "lastModified", this.real);
    if (this.#time === UNKNOWN) this.measure();
    return this.#time;
  }
  stat() {
    return typeof this.target === "number" ? binding.fstat(this.target) : binding.stat(this.target);
  }
  /** Whether a second read would not get the same bytes. */
  yieldsOnce() {
    this.wasCloned = true;
    const isDescriptor = typeof this.target === "number";
    if (isDescriptor && this.kind === undefined) this.measure();
    const kind = this.kind ?? this.status()?.kind;
    return kind !== undefined && kind !== DIRECTORY && (isDescriptor || kind !== REGULAR);
  }
}

/** The part of a file that a Blob stands for. */
class Range {
  from = 0;
  /** Of a slice, or else what the file had when its size was asked for. */
  size = UNKNOWN;
  isSlice = false;
  /** It was a stream, which ends at the size that was asked for. */
  endsLikeStream = false;
  /** That size, if it is a slice that also has an end of its own. */
  askedSize = UNKNOWN;
  constructor(store) {
    ((this.store = store), store.users++);
  }
  copy() {
    return Object.assign(new Range(this.store), this);
  }
  /** And not only because it was a stream. */
  get isOwnSlice() {
    return this.isSlice && (!this.endsLikeStream || this.askedSize !== UNKNOWN);
  }
  get sizeOfRead() {
    return this.endsLikeStream ? Math.min(this.size, this.askedSize) : this.size;
  }
  /** What a read gets, or a copy, which goes on behind the end of a stream. The limit is infinite if there is none. */
  describe(isForCopy = false) {
    const [{ from }, isSlice] = [this, isForCopy ? this.isOwnSlice : this.isSlice];
    const size = isForCopy ? this.size : this.sizeOfRead;
    return {
      target: this.store.target,
      from: isSlice ? from : 0,
      limit: isSlice && from + size < UNKNOWN ? size : Infinity,
      isSlice,
    };
  }
  narrow(from, size, isBounded) {
    [this.from, this.size] = [this.from + from, size];
    if (!isBounded) return;
    [this.isSlice, this.endsLikeStream, this.askedSize] = [this.from > 0 || size !== UNKNOWN, false, UNKNOWN];
  }
  /** After a write. What was made of it before keeps the old store. */
  forgetSize(real) {
    const { path } = this.store;
    if (this.isSlice || path === undefined || this.store.isInMemory) return;
    if (real) return void seenOfFile(real, Seen.FORGET);
    if (this.size === UNKNOWN && this.store.kind !== REGULAR) return;
    [this.store, this.size] = [new Store(path), UNKNOWN];
    this.store.users++;
  }
  /** Takes what the engine's Blob has seen of the file. */
  follow(real) {
    if (this.from) this.from = seenOfFile(real, Seen.OFFSET);
    if ((this.size = seenOfFile(real, Seen.SIZE_IF_SHARED, this.store.real)) >= 0) return;
    this.size = seenOfFile(real, Seen.SIZE);
    this.store = new Store(this.store.target).keepCopyOf(real);
  }
  /** Undefined unless it is a regular file. */
  sizeOnDisk() {
    const status = this.store.status();
    if (status?.kind === REGULAR)
      return this.isSlice ? Math.min(this.size, Math.max(status.size - this.from, 0)) : status.size;
  }
  isEmptyForGood() {
    return !this.size && (this.isSlice || this.sizeOnDisk() === undefined);
  }
  #resolveSize() {
    const { store } = this;
    if (this.isSlice && this.size !== UNKNOWN) return;
    const { kind } = store;
    if (kind === undefined || (kind === REGULAR && this.size === UNKNOWN)) store.measure();
    const { size } = store;
    if (size !== UNKNOWN) this.size = Math.min(this.size, size - (this.from = Math.min(size, this.from)));
    else if (store.kind === undefined) this.size = 0;
  }
  /** The stream of a body ends where the file does now. */
  forBody() {
    const range = this.copy();
    range.#resolveSize();
    const size = range.isSlice && range.sizeOnDisk();
    if (size) range.isOwnSlice ? (range.askedSize = Math.min(range.askedSize, size)) : (range.size = size);
    return range;
  }
  /** These two take the engine's Blob, if there is one. */
  askForSize(real) {
    if (real && (!this.isSlice || this.size === UNKNOWN)) {
      const size = this.isSlice ? UNKNOWN : seenOfFile(real, Seen.SIZE);
      return size === UNKNOWN ? readInEngine("Blob", "size", real) : size;
    }
    if (this.size === UNKNOWN) return (this.#resolveSize(), this.size === UNKNOWN ? Infinity : this.size);
    if (!this.isSlice) return this.size;
    const status = this.store.status();
    if (status && status.kind !== REGULAR) return this.from + this.size < UNKNOWN ? this.size : Infinity;
    return status ? Math.min(this.size, Math.max(status.size - this.from, 0)) : 0;
  }
  exists(real) {
    if (real) return existsAs((seenOfFile(real, Seen.MODE) || seenOfFile(real, Seen.MEASURE)) >> 12);
    const { store } = this;
    return existsAs(store.kind ?? (store.measure(), store.kind));
  }
  /** A promise of what the function makes of the bytes, which are its own. If that is their text, a thread may have made it already. */
  read(convert, isForText) {
    if ($isInModuleGraph()) return this.makeReal().bytes().then(convert);
    const { target, from, limit, isSlice } = this.describe();
    const call = { ...OPERATIONS.readFile(target), a: isSlice ? from : undefined, b: limit < Infinity ? limit : -1 };
    // As part_of_pipe.
    [call.c, call.d] = [this.store.kind === REGULAR || this.isOwnSlice ? this.size : call.b, this.store.mode];
    if (isForText) call.other = "text";
    const { store } = this;
    store.users++;
    call.convert = reply => {
      store.noteTime(reply.pop());
      if (typeof reply[0] === "number") throw errorOfBlob(reply);
      if (typeof reply[0] === "string") return reply[0];
      const bytes = contentsOf(reply);
      return bytes ? convert(bytes) : this.makeReal().bytes().then(convert);
    };
    const { promise, resolve, reject } = Promise.withResolvers();
    start("readPart", call, resolve, error => {
      // Some file systems say this of a regular file, and Bun then tries again.
      if (error?.code === "EAGAIN" && typeof target === "string" && this.store.status()?.kind === REGULAR)
        return resolve(this.makeReal().bytes().then(convert));
      if (error?.code === "EISDIR")
        Object.assign(error, { message: "Directories cannot be read like files", path: this.store.path, errno: 0 });
      reject(error);
    });
    return promise;
  }
  readNow() {
    const { target, from, limit } = this.describe();
    if (!this.isSlice || this.store.isEmbedded) return binding.readFileSync(target).subarray(from, from + limit);
    const call = OPERATIONS.readFile(target);
    const reply = $sys.fileCall("readPart", target, call.other, from, limit < Infinity ? limit : -1);
    return (!reply.pop() && contentsOf(reply)) || binding.readFileSync(target).subarray(from, from + limit);
  }
  /** A file of the executable is in memory. */
  load(part) {
    if (this.store.status()?.kind !== REGULAR) return void (this.store.isEmbedded = false);
    [part.bytes, part.name, part.range, part.typeWasSet] = [this.readNow(), part.shownName, undefined, true];
    if (!this.isSlice) part.embeddedSize = part.bytes.length;
  }
  feed() {
    return new FileFeed(this);
  }
  makeReal() {
    return realBlobOf(partOfRange(this));
  }
}

/** For fileTry. Bun reads the pieces of a stream on the loop too. */
const EVEN_IN_SERVERS = 64;
/** How many descriptors streams have, and those of streams that have been collected. */
let openFiles = 0;
const abandoned = [];
const closeFile = fd => void (openFiles--, $sys.fileCall("close", fd));
const closeOne = () => abandoned.length && closeFile(abandoned.pop());
const closer = fd => () => (abandoned.push(fd), $prelude.soon(closeOne));
const MIN_OPEN_FILES = 8;
// A program may be at its limit for good. Each descriptor that is found pays for a millisecond of collecting.
// The rest is paid for by waiting so many times as long, and much longer each time. The first milliseconds of that are left out.
const [CREDIT, FIRST_FACTOR] = [2000, 64];
let [paidBy, factor] = [0, FIRST_FACTOR];
const { closeAbandoned } = $prelude.hooks;
$prelude.hooks.closeAbandoned = () => {
  const start = $prelude.clock(1);
  if (!abandoned.length && openFiles >= MIN_OPEN_FILES && paidBy <= start + CREDIT) {
    $prelude.releaseUnused(false);
    if (4 * abandoned.length < openFiles) {
      // An owner that has crossed is in a cycle through both heaps, and too light to bring on their collection.
      if ($prelude.engineLeads()) $prelude.engine("collect");
      $prelude.releaseUnused(true);
    }
    const debt = $prelude.clock(1) - start - (abandoned.length < MIN_OPEN_FILES ? 0 : abandoned.length);
    [paidBy, factor] = debt < 0 ? [0, FIRST_FACTOR] : [Math.max(paidBy, start) + factor * debt, 8 * factor];
  }
  const hasAny = abandoned.length > 0;
  while (abandoned.length) closeOne();
  return hasAny || !!closeAbandoned?.();
};
// The starts of names. A pattern would change RegExp.$1 of the program.
const OPENS_ONE = "open readFile readPart readdir writeFile writeBlob appendFile appendBlob realpath glob".split(" ");
const OPENS_TWO = ["copy", "cp"];
/** Since the last stream was opened. */
let hasHadRoom = false;
$prelude.hooks.makeRoomFor = name => {
  if (hasHadRoom || openFiles < MIN_OPEN_FILES) return;
  const fits = start => name.startsWith(start);
  const count = OPENS_ONE.some(fits) ? 1 : OPENS_TWO.some(fits) ? 2 : 0;
  if (!count || (hasHadRoom = $sys.hasFreeDescriptors(2))) return;
  const first = $sys.fileDuplicate(2);
  const last = count > 1 ? $sys.fileDuplicate(2) : first;
  if (first >= 0) $sys.closeDescriptor(first);
  if (last >= 0 && last !== first) $sys.closeDescriptor(last);
  $prelude.mayOpenAgain(last);
};
/** The pieces of a regular file, from a descriptor that it closes. */
function piecesOfFile(fd, size, at, limit) {
  const guard = $prelude.whenUnused(closer(fd));
  // Its release takes care of the turn itself.
  ((guard.onlyFrees = true), (hasHadRoom = false), openFiles++);
  let reading, undelivered;
  const release = () => (guard.release &&= closeFile(fd));
  function close() {
    // Most reads are done at once, and only delivered later. By then a server may have dropped thousands of such streams.
    if (!$prelude.hooks.someJobHas?.(x => x === fd, 256)) (release(), $sys.freeBytes(undelivered));
    return Promise.allSettled([reading]).then(release);
  }
  /** Bun sees the end along with the last piece, so what is appended because of that piece is not read. */
  const isAtEnd = count => count && count < CHUNK && at === size && binding.fstatSync(fd).size === size;
  function pull(callback) {
    const wanted = Math.min(Math.max(size - at, 4096), CHUNK, limit);
    const bytes = (undelivered = $sys.roomFor(wanted) ?? Buffer.allocUnsafe(wanted));
    const call = OPERATIONS.read(fd, bytes, 0, bytes.length, at);
    call.use |= EVEN_IN_SERVERS;
    // As in Bun, a stream goes on until its reader waits. If many took turns, each would have pieces under way.
    call.isPrompt = true;
    reading = new Promise((resolve, reject) => start("read", call, resolve, reject, "read")).then(
      count => {
        undelivered = undefined;
        if (!guard.release) return callback(null);
        at += count;
        limit = isAtEnd(count) ? 0 : limit - count;
        callback(!count ? (close(), null) : count < wanted ? $sys.copyOfBytes(bytes, 0, count) : bytes);
      },
      error => (close(), callback(null, error)),
    );
  }
  const descriptor = () => guard.release && fd;
  /** Bun reads as soon as the stream has a reader. */
  const tryToRead = () =>
    guard.release &&
    !reading &&
    limit &&
    at !== null &&
    binding.readSync(fd, new Uint8Array(4096), 0, Math.min(limit, 4096), at);
  return { pull, close, tryToRead, descriptor, status: () => guard.release && new Store(fd).status() };
}
/** The origin of their stream. */
class OpenFile {
  constructor(source, pieces) {
    [this.source, this.pieces] = [source, pieces];
  }
  descriptor() {
    return this.pieces.descriptor();
  }
  showFailure() {
    try {
      this.pieces.tryToRead();
    } catch (error) {
      (this.pieces.close(), this.source.fail(error));
    }
  }
}
/** The feed of a stream. */
class FileFeed {
  #store;
  #from;
  #isSlice;
  /** The most to read of a regular file, and of anything else. */
  #size;
  #sizeOfPipe;
  /** It has been opened for a FileReader. */
  #fd;
  isForSink = false;
  constructor(range) {
    const { store, size, isSlice } = range;
    store.users++;
    [this.#store, this.#from, this.#isSlice] = [store, isSlice ? range.from : 0, range.isOwnSlice];
    this.#sizeOfPipe = isSlice || store.kind === REGULAR ? size : UNKNOWN;
    this.#size = !isSlice && !size ? range.sizeOnDisk() || UNKNOWN : Math.min(this.#sizeOfPipe, range.askedSize);
  }
  /** A copy gets all of a file or a slice that has grown since its size was asked for. */
  extendToEnd() {
    if (this.#size === UNKNOWN) return;
    const size = this.#range().sizeOnDisk();
    if (size) this.#size = Math.max(this.#size, size);
    // The files of the kernel claim to be empty.
    else if (this.#isSlice) this.#size = this.#sizeOfPipe;
  }
  statusOfFile() {
    return this.#store.status();
  }
  /** As store_reads_repeatably, for a clone. */
  readsRepeatably() {
    const store = this.#store;
    if (typeof store.target === "number") return false;
    if (store.kind === undefined) store.measure();
    return (store.kind ?? REGULAR) === REGULAR;
  }
  readsOnce() {
    return typeof this.#store.target === "number" || this.#store.yieldsOnce();
  }
  get target() {
    return this.#store.target;
  }
  get #isAllOfInput() {
    return this.target === 0 && !this.#isSlice;
  }
  takeDescriptor() {
    const { target } = this;
    const fd =
      this.#fd ?? (typeof target === "number" ? $sys.fileDuplicate(target) : binding.openSync(target, WITHOUT_WAITING));
    if ($prelude.mayOpenAgain(fd)) return this.takeDescriptor();
    if (fd < 0) throw Object.assign(require("./errors").systemError(fd, "dup"), { fd: target });
    return fd;
  }
  /** Only a native sink skips the start of a slice of a pipe. */
  noteSink() {
    this.isForSink = true;
  }
  /** Where a FileReader starts, how much it skips, and the most that it reads. */
  extent(isFile) {
    const skipped = !isFile && this.isForSink ? this.#from : 0;
    const size = isFile ? this.#size : this.#sizeOfPipe;
    // Bun streams a descriptor from the start of its file, but the whole of stdin from where it is.
    const at = !isFile ? 0 : this.#isAllOfInput ? Math.max($sys.fileSkip(0, 0), 0) : this.#from;
    return [at, skipped, size === UNKNOWN ? Infinity : skipped + size];
  }
  needsReader() {
    return this.#isAllOfInput || (this.statusOfFile()?.kind ?? REGULAR) !== REGULAR;
  }
  useReader(source) {
    return (source.fileStream ??= new (require("./fileStream").FileStream)(source, this));
  }
  /** Undefined if it takes a FileReader. */
  #pieces() {
    if (this.#isAllOfInput || (isStandard(this.target) && this.needsReader())) return;
    const fd = this.takeDescriptor();
    const stats = binding.fstatSync(fd);
    if (stats.isFile()) return piecesOfFile(fd, stats.size, Math.min(this.#from, 2 ** 50), this.#size);
    this.#fd = fd;
  }
  open(source) {
    const pieces = this.#pieces();
    if (!pieces) return this.useReader(source).start();
    source.limit = 0;
    source.onCancel = async () => void (await pieces.close());
    source.onCancel.statusOfFile = pieces.status;
    if (pieces.tryToRead) source.origin = new OpenFile(source, pieces);
    source.onPull = () =>
      new Promise((resolve, reject) => {
        pieces.pull((bytes, error) => {
          if (error) return reject(error);
          resolve(bytes ? source.enqueue(require("./contents").valueOfBytes(bytes, "bytes", true)) : source.close());
        });
      });
    source.start();
  }
  cancel() {}
  #range() {
    const range = new Range(this.#store);
    [range.from, range.size, range.isSlice] = [this.#from, this.#sizeOfPipe, this.#isSlice];
    return range;
  }
  lift() {
    const range = this.#range();
    if (this.#isSlice) {
      if (this.#size !== range.size) [range.endsLikeStream, range.askedSize] = [true, this.#size];
    } else if (this.#size !== UNKNOWN && this.#store.target !== 0 && range.sizeOnDisk() > this.#size)
      [range.isSlice, range.endsLikeStream, range.size] = [true, true, this.#size];
    return partOfRange(range);
  }
  makeReal() {
    const range = this.#range();
    if (!this.#isSlice && range.sizeOnDisk() !== undefined) range.size = this.#size;
    range.askedSize = this.#size;
    return range.makeReal().stream();
  }
}
const partOfRange = range => new Part(undefined, range).typed(range.store.mime, false);
const standardStores = [];
/** Of a path or a descriptor. */
function partOfFile(target) {
  return partOfRange(
    new Range(isStandard(target) ? (standardStores[target] ??= new Store(target)) : new Store(target)),
  );
}

/** Undefined for an address. */
function localFile(given) {
  const file = parsed(fileOf, [given]);
  if (typeof file === "number" || (typeof file === "string" && !/^\w+:\/\//.test(file) && file.length < 1024))
    return file;
}
/** The path or the descriptor of a Blob that is a whole file. */
function pathOfWhole(o) {
  const range = partOf(o)?.range;
  return !!range && !range.isSlice && range.store.target;
}
$provide("Bun.file", function file(path, options) {
  const target = localFile(path);
  if (target === undefined) return $inEngine("Bun.file")(path, options);
  const part = partOfFile(target);
  if (!$isObject(options)) return blobOf(part);
  const given = $optionsIn(options);
  const { type } = given;
  const mime = isString(type) && type !== "" && typeOfScript(`${type}`);
  if (mime) part.typed(newType(mime.header, mime.header, mime.isCustom));
  part.lastModified = +given.lastModified || 0;
  return blobOf(part);
});

module.exports = { Store, errorOfBlob, localFile, partOfFile, pathOfWhole };
