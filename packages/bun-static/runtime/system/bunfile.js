// Bun.file and Bun.write. A member that is left to Blob.prototype gives the file to the engine, which has it from then on.

const { OPERATIONS, binding, start, parsed, fileOf } = require("./files");
const { readInEngine } = require("./interfaces");
const { Blob, textOfBlob, writeWith } = require("./bodies");
const [CHUNK, WITHOUT_WAITING] = [2 ** 18, 0o4400];

function readError(error, file) {
  if (error.code === "EISDIR")
    Object.assign(error, { message: "Directories cannot be read like files", path: file, errno: 0 });
  throw error;
}
const closer = fd => () => $sys.fileCall("close", fd);
/** The pieces of a file, from a descriptor that it closes. */
function sourceOf(fd, stats, at, limit) {
  const { Source } = require("./pipes");
  if (stats.isDirectory()) throw ($sys.closeDescriptor(fd), require("./errors").systemError(-21, "fstat"));
  if (!stats.isFile()) return new Source(fd);
  const guard = $prelude.whenUnused(closer(fd));
  let reading;
  const close = () => Promise.allSettled([reading]).then(() => (guard.release = void guard.release?.()));
  function pull(callback) {
    const bytes = Buffer.allocUnsafe(Math.min(Math.max(stats.size - at, 4096), CHUNK, limit));
    reading = binding.read(fd, bytes, 0, bytes.length, at).then(
      count => (
        (at = at === null ? at : at + count),
        (limit -= count),
        callback(count ? bytes.subarray(0, count) : (close(), null))
      ),
      error => (close(), callback(null, error)),
    );
  }
  return { pull, close };
}

let pathOfWhole;
class BunFile {
  #file;
  #from;
  #limit;
  /** Once Bun has read the size, its slices end there. */
  #isMeasured = false;
  /** A descriptor has only one. */
  #stream;
  constructor(file, from, limit) {
    [this.#file, this.#from, this.#limit] = [file, from, limit];
    $prelude.crossesAs(this, this.#makeReal);
  }
  static {
    pathOfWhole = o => #file in o && o.#from === undefined && o.#file;
  }
  #makeReal() {
    const real = $inEngine("Bun.file")(this.#file);
    if (this.#isMeasured && this.#from === undefined) Reflect.get(real, "size");
    return this.#from === undefined ? real : real.slice(this.#from, this.#from + this.#limit);
  }
  #read() {
    const call = { ...OPERATIONS.readFile(this.#file), a: this.#from, b: this.#limit < Infinity ? this.#limit : -1 };
    // An embedded file comes whole.
    const from = (this.name?.startsWith("/$" + "bunfs/") && this.#from) || 0;
    call.convert = ([bytes]) => (bytes ? bytes.subarray(from, from + this.#limit) : super.bytes());
    return new Promise((resolve, reject) => start("readPart", call, resolve, reject)).catch(error =>
      readError(error, this.name),
    );
  }
  /** Its mode and its size, which are 0 if it has none. */
  #status() {
    const reply = $sys.fileCall(typeof this.#file === "number" ? "fstat" : "stat", this.#file, "", true);
    return reply.pop() ? [0, 0] : [reply[2], +reply[7]];
  }
  get name() {
    return typeof this.#file === "string" ? this.#file : undefined;
  }
  get size() {
    const [mode, size] = this.#status();
    this.#isMeasured ||= size > 0;
    return this.#from === undefined && (!mode || mode >> 12 === 8) ? size : readInEngine("Blob", "size", this);
  }
  async exists() {
    const [mode, size] = this.#status();
    this.#isMeasured ||= size > 0;
    return [1, 8].includes(mode >> 12);
  }
  stat() {
    return typeof this.#file === "number" ? binding.fstat(this.#file) : binding.stat(this.#file);
  }
  async bytes() {
    return new Uint8Array(await this.#read());
  }
  async arrayBuffer() {
    return new Uint8Array(await this.#read()).buffer;
  }
  async text() {
    return textOfBlob(await this.#read());
  }
  async json() {
    return new Blob([await this.text()]).json();
  }
  slice(...args) {
    const [from = 0, to = Infinity] = args;
    if (args.length > 2 || !args.every(x => Number.isSafeInteger(x) && x >= 0)) return super.slice(...args);
    const end = this.#isMeasured && this.#from === undefined ? this.#status()[1] : this.#limit;
    return new BunFile(this.#file, (this.#from ?? 0) + from, Math.max(Math.min(to, end) - from, 0));
  }
  write(data, options) {
    return writeWith(data, source => super.write(source, options));
  }
  stream(...args) {
    const [file, from, limit] = [this.#file, this.#from, this.#limit];
    if (args.length || (from !== undefined && this.#status()[0] >> 12 !== 8)) return super.stream(...args);
    if (this.#stream) return this.#stream;
    let [source, rewinds] = [undefined, false];
    async function open() {
      const fd = typeof file === "number" ? $sys.fileDuplicate(file) : await binding.open(file, WITHOUT_WAITING);
      if (fd < 0) throw require("./errors").systemError(fd, "dup");
      return sourceOf(fd, binding.fstatSync(fd), from || (rewinds ? 0 : null), limit);
    }
    async function pull() {
      const opened = await (source ??= open());
      if (!state.lock) return;
      const [bytes, error] = await new Promise(resolve => {
        // Waiting for a pipe on behalf of no reader would keep the process alive.
        if (opened.hold) state.onRelease = () => (opened.pull(), resolve([]));
        opened.pull((...result) => resolve(result));
      });
      if (error) throw error;
      if (bytes !== undefined) bytes ? state.enqueue(new Uint8Array(bytes)) : state.close();
    }
    const { Source, streamOf } = require("./readable");
    const state = new Source(pull, async () => void (await (await source)?.close()), 0).start();
    if (typeof file !== "number") {
      // A pipe or a device cannot be read a second time.
      state.file = () => ([0, 4, 8].includes(this.#status()[0] >> 12) ? new BunFile(file, from, limit) : undefined);
      return streamOf(state);
    }
    // Bun streams a descriptor from the start of its file, but reads a body, and the whole of stdin, from where it is.
    state.onLock = isOfBody => (rewinds = !isOfBody && (file !== 0 || from !== undefined));
    return (this.#stream = streamOf(state));
  }
}
delete Object.setPrototypeOf(BunFile.prototype, Blob.prototype).constructor;

/** Undefined for an address. */
function localFile(given) {
  const file = parsed(fileOf, [given]);
  if (typeof file === "number" || (typeof file === "string" && !/^\w+:\/\//.test(file) && file.length < 1024))
    return file;
}
$provide("Bun.file", function file(...args) {
  const name = args[1] === undefined ? localFile(args[0]) : undefined;
  return name === undefined ? $inEngine("Bun.file")(...args) : new BunFile(name, undefined, Infinity);
});
$provide("Bun.write", function write(...args) {
  const [path, data] = [args[2] === undefined && localFile(args[0]), args[1]];
  const bytes = typeof path === "string" && (typeof data === "string" ? Buffer.from(data) : $readableBytes(data));
  if (!bytes && data) return writeWith(data, source => $inEngine("Bun.write")(args[0], source, args[2]));
  if (!bytes || /^\/(dev|proc)\//.test(path)) return $inEngine("Bun.write")(...args);
  const own = typeof data === "string" ? bytes : Buffer.from(bytes);
  const attempt = () => binding.writeFile(path, own).then(() => own.length);
  return attempt().catch(error => {
    if (error.code !== "ENOENT") throw error;
    return binding.mkdir(require("node:path").dirname(path), { recursive: true }).then(attempt);
  });
});

module.exports = { pathOfWhole };
