// fs.Dir. node:fs loads this with itself, and makes a Dir of the handle that `opendir` of the binding answers.
const fs = require("internal/fs/binding");
const { guardCallback } = require("internal/shared");
const { validateFunction, validateInteger } = require("internal/validators");

type PathLike = $Node.PathLike;
/** With the encoding "buffer" an entry is the name alone. */
type Entry = $Node.Dirent | Buffer;
/** A callback of the program's, or one that `guardCallback` made of it. */
type Callback<Results extends unknown[] = []> = (error: Error | null, ...results: Partial<Results>) => unknown;

interface Options {
  encoding: string | null | undefined;
  bufferSize: number | undefined;
  /** As the caller wrote it, neither checked nor converted here: each read gives it to the binding, which refuses what is neither `undefined` nor a boolean. */
  recursive: unknown;
}

// Captured at load: a process.nextTick that user code replaces later (fake timers) must not hold back fs callbacks.
const nextTick = process.nextTick;

// Via nextTick: called from the reaction itself (a microtask), a callback's microtasks would run before its nextTicks.
function settleCallback<T>(promise: Promise<T>, callback: Callback<[T]>) {
  promise.then(
    value => nextTick(callback, null, value),
    err => nextTick(callback, err),
  );
}
function settleCallbackWithNull(promise: Promise<unknown>, callback: Callback) {
  promise.then(
    () => nextTick(callback, null),
    err => nextTick(callback, err),
  );
}

/** As node's getOptions, which runs before the directory is opened: `copyOptions` without the check of `bufferSize`. */
function checkOptions(options) {
  if (options != null && typeof options !== "object" && typeof options !== "string") {
    throw $ERR_INVALID_ARG_TYPE("options", "object", options);
  }
  // node's getOptions: a string is encoding shorthand
  if (typeof options === "string") options = { encoding: options };
  const encoding = options?.encoding;
  if (encoding != null && encoding !== "buffer" && !Buffer.isEncoding(encoding)) {
    throw $ERR_INVALID_ARG_VALUE("encoding", encoding, "is invalid encoding");
  }
  return { encoding, bufferSize: options?.bufferSize, recursive: options?.recursive };
}

/** The options of a Dir, checked and copied: what the caller does to its object afterwards does not reach the Dir. */
function copyOptions(options): Options {
  const copy = checkOptions(options);
  const { bufferSize } = copy;
  if (bufferSize !== undefined) validateInteger(bufferSize, "options.bufferSize", 1);
  return copy;
}

// A program that opens a folder for each entry it is handed (`copy` of fs-extra) asks for every folder of a level of
// its tree at once. The thread pool would open them all before it reads the first one, and each one that is open holds
// a descriptor. So the pool has no more than this many opens at a time, and the reads that end a folder run between them.
const maxOpening = 64;
let opening = 0;
type Waiting = [path: string, options: Options, callback: Callback<[Dir]>];
let waiting: { push(open: Waiting): void; shift(): Waiting | undefined } | undefined;

/** `fs.opendir`, once the options are copied and the callback is guarded: the thread pool opens `path`, and `callback` gets the Dir of what it opened. */
function openDir(path: PathLike, options: Options, callback: Callback<[Dir]>) {
  // Only a string without a NUL waits for its turn: nothing changes it meanwhile, and the binding throws for no other string.
  if (opening >= maxOpening && typeof path === "string" && path.indexOf("\u0000") === -1) {
    (waiting ??= new (require("internal/fifo"))()).push([path, options, callback]);
    return;
  }
  fs.opendirCb(onOpened.bind(undefined, path, options, callback), path);
  opening++;
}

function onOpened(path: PathLike, options: Options, callback: Callback<[Dir]>, err: Error | null, handle) {
  opening--;
  const next = waiting?.shift();
  if (next !== undefined) {
    try {
      openDir(next[0], next[1], next[2]);
    } catch (error) {
      nextTick(next[2], error);
    }
  }
  if (err) callback(err);
  else callback(null, new Dir(handle, path, options));
}

class Dir {
  /** What the constructor got. The binding refuses what is not a handle of its own. */
  #handle: $Bindgen.DirHandle;
  #path: PathLike;
  #encoding: string | null | undefined;
  #bufferSize: number | undefined;
  #recursive: unknown;
  /** The entries that one native read answered, once there is one. #entriesIdx is the next. */
  #entries: Entry[] | null = null;
  #entriesIdx = 0;
  /** The read that reached the end has closed the directory: the handle holds nothing more. */
  #ended = false;
  #closed = false;

  constructor(handle, path: PathLike, options?) {
    if ($isUndefinedOrNull(handle)) throw $ERR_MISSING_ARGS("handle");
    const { encoding, bufferSize, recursive } = copyOptions(options);
    this.#handle = handle;
    this.#path = path;
    this.#encoding = encoding;
    this.#bufferSize = bufferSize;
    this.#recursive = recursive;
  }

  // Number of in-flight async operations: sync ops throw while > 0, and async ops queue behind #pendingOp.
  #pendingCount = 0;
  #pendingOp: Promise<any> | null = null;

  #dirConcurrentError() {
    return $ERR_DIR_CONCURRENT_OPERATION(
      "Cannot do synchronous work on directory handle with concurrent asynchronous operations",
    );
  }

  #enqueue<T>(run: () => T | Promise<T>): Promise<T> {
    const prev = this.#pendingOp;
    let p: Promise<T>;
    if (prev) {
      p = prev.then(run, run);
    } else {
      try {
        const r = run();
        p = $isPromise(r) ? r : Promise.$resolve(r);
      } catch (e) {
        p = Promise.$reject(e);
      }
    }
    this.#pendingCount++;
    this.#pendingOp = p;
    const done = this.#opDone.bind(this);
    p.then(done, done);
    return p;
  }

  readSync() {
    if (this.#closed) throw $ERR_DIR_CLOSED();
    if (this.#pendingCount > 0) throw this.#dirConcurrentError();

    const entries = this.#entries;
    if (entries !== null) {
      const index = this.#entriesIdx;
      if (index < entries.length) {
        this.#entriesIdx = index + 1;
        return entries[index];
      }
    }
    if (this.#ended) return null;
    this.#fill(fs.dirReadSync(this.#handle, this.#encoding, this.#bufferSize, this.#recursive));
    return this.readSync();
  }

  read(cb?: Callback<[entry: Entry | null]>): any {
    if (!$isUndefinedOrNull(cb)) {
      validateFunction(cb, "callback");
      cb = guardCallback(cb);
      // node's callback overload returns undefined (like close(cb) below)
      settleCallback(this.read(), cb);
      return;
    }

    return this.#enqueue(this.#readOp.bind(this));
  }

  #opDone() {
    if (--this.#pendingCount === 0) this.#pendingOp = null;
  }

  #readOp(): Entry | null | Promise<Entry | null> {
    if (this.#closed) throw $ERR_DIR_CLOSED();
    const entries = this.#entries;
    if (entries !== null) {
      const index = this.#entriesIdx;
      if (index < entries.length) {
        this.#entriesIdx = index + 1;
        return entries[index];
      }
    }
    if (this.#ended) return null;
    return fs
      .dirRead(this.#handle, this.#encoding, this.#bufferSize, this.#recursive)
      .then(this.#onEntries.bind(this));
  }

  #onEntries(entries: (Entry | null)[]): Entry | null | Promise<Entry | null> {
    this.#fill(entries);
    return this.#readOp();
  }

  /** Takes what one native read answered: `null` follows the last entry of the directory. */
  #fill(entries: (Entry | null)[]) {
    const last = entries.length - 1;
    if (entries[last] === null) {
      this.#ended = true;
      entries.length = last;
    }
    this.#entries = entries as Entry[];
    this.#entriesIdx = 0;
  }

  #closeOp() {
    if (this.#closed) throw $ERR_DIR_CLOSED();
    this.#closed = true;
    if (!this.#ended) return fs.dirClose(this.#handle);
  }

  close(cb?: Callback) {
    if (!$isUndefinedOrNull(cb)) {
      validateFunction(cb, "callback");
      cb = guardCallback(cb);
      settleCallbackWithNull(this.close()!, cb);
      return;
    }
    return this.#enqueue(this.#closeOp.bind(this));
  }

  closeSync() {
    if (this.#closed) throw $ERR_DIR_CLOSED();
    if (this.#pendingCount > 0) throw this.#dirConcurrentError();
    this.#closed = true;
    if (!this.#ended) fs.dirCloseSync(this.#handle);
  }

  // As in node, a closed Dir is disposed of without ERR_DIR_CLOSED: `using` goes with a close() of the program's.
  [Symbol.dispose]() {
    if (this.#closed) return;
    this.closeSync();
  }

  async [Symbol.asyncDispose]() {
    if (this.#closed) return;
    await this.close();
  }

  get path() {
    if (!(#path in this)) throw $ERR_INVALID_THIS("Dir");
    return this.#path;
  }

  async *[Symbol.asyncIterator]() {
    try {
      let entry;
      while ((entry = await this.read()) !== null) {
        yield entry;
      }
    } finally {
      // As node does when the iteration ends or is left. close() queues, so it does not throw under a read in flight.
      if (!this.#closed) await this.close();
    }
  }
}

export default { Dir, checkOptions, copyOptions, openDir };
