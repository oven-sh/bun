"use dough";
import { resolve } from "node:path";
import * as fs from "./fs-sync.ts";
import { finished, Readable, Writable } from "./stream.ts";

function settle(run, done) {
  $$offThread(run).then(made => $$asCallback(() => done(null, made)), e => $$asCallback(() => done(e)));
}

const outOfRange = (name, range, given) => $$coded("RangeError", "ERR_OUT_OF_RANGE", `The value of "${name}" is out of range. It must be ${range}. Received ${given}`);

function mustBePlace(given, name) {
  if (given === undefined) return;
  if (typeof given !== "number") throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", `The "${name}" argument must be of type number. Received ${$$described(given)}`);
  if (!Number.isInteger(given)) throw outOfRange(name, "an integer", given);
  if (given < 0) $$check(given >= -(2 ** 32));
  if (given < 0) throw outOfRange(name, ">= 0 && <= " + Number.MAX_SAFE_INTEGER, given);
  $$check(given <= Number.MAX_SAFE_INTEGER);
}

function begin(stream, path, options, flags) {
  $$check(options.fs === undefined);
  const { encoding } = options;
  if (encoding && encoding !== "buffer" && !Buffer.isEncoding(encoding)) throw $$coded("TypeError", "ERR_INVALID_ARG_VALUE", `The argument 'encoding' is invalid encoding. Received ${$$inspected(encoding)}`);
  mustBePlace(options.start, "start");
  if (typeof options.fd === "object" && options.fd !== null) stream[kHandle] = options.fd;
  else if (options.fd == null) path = resolve(fs.pathNamed(path, "path", "of type string or URL"));
  $$check([options.start, options.end].every(it => it === undefined || it === Infinity || (Number.isSafeInteger(it) && it >= 0)) && !(options.start > options.end));
  stream.fd = stream[kHandle]?.fd ?? options.fd ?? null;
  if (stream.fd === null) Object.assign(stream, { path, flags: options.flags || flags, mode: options.mode || 0o666 });
  stream.start = stream.pos = options.start;
}

function open(done) {
  if (this.fd !== null) return done();
  settle(() => fs.openSync(this.path, this.flags, this.mode), (e, fd) => {
    if (e) return done(e);
    this.fd = fd;
    done();
    this.emit("open", fd);
    this.emit("ready");
  });
}

function shut(e, done) {
  const now = () => {
    const { fd } = this;
    if (fd === null) return done(e);
    this.fd = null;
    if (this[kHandle]) this[kHandle].close().then(() => done(e), done);
    else settle(() => fs.closeSync(fd), other => done(other ?? e));
  };
  if (this[kBusy]) this[kBusy] = now;
  else now();
}

const kBusy = Symbol("kBusy"), kHandle = Symbol("kHandle");

function work(stream, run, done) {
  stream[kBusy] = true;
  settle(run, (e, made) => {
    const waiting = stream[kBusy];
    stream[kBusy] = false;
    if (typeof waiting === "function") waiting();
    done(e, made);
  });
}

const optionsOf = given => (typeof given === "string" ? { encoding: given } : { ...given });

export function ReadStream(path, options) {
  if (!(this instanceof ReadStream)) return new ReadStream(path, options);
  options = optionsOf(options);
  options.autoDestroy = options.autoClose ?? true;
  begin(this, path, options, "r");
  if (options.end !== Infinity) mustBePlace(options.end, "end");
  this.end = options.end ?? Infinity;
  if (this.start > this.end) throw $$check(this.start <= 2 ** 32), outOfRange("start", `<= "end" (here: ${this.end})`, this.start);
  this.bytesRead = 0;
  Readable.call(this, options);
}
Object.setPrototypeOf(ReadStream.prototype, Readable.prototype);
Object.setPrototypeOf(ReadStream, Readable);
ReadStream.prototype._construct = open;
ReadStream.prototype._destroy = shut;
ReadStream.prototype._read = function (n) {
  n = Math.min(this.end - (this.pos ?? this.bytesRead) + 1, n);
  if (n <= 0) return void this.push(null);
  const into = Buffer.alloc(n);
  work(this, () => fs.readSync(this.fd, into, 0, n, this.pos ?? null), (e, count) => {
    if (this.destroyed) return;
    if (e) return void this.destroy(e);
    if (count === 0) return void this.push(null);
    if (this.pos !== undefined) this.pos += count;
    this.bytesRead += count;
    this.push(count === n ? into : into.subarray(0, count));
  });
};
ReadStream.prototype.close = function (done) {
  if (typeof done === "function") finished(this, done);
  this.destroy();
};

export function WriteStream(path, options) {
  if (!(this instanceof WriteStream)) return new WriteStream(path, options);
  options = optionsOf(options);
  options.autoDestroy = options.autoClose ?? true;
  begin(this, path, options, "w");
  this.bytesWritten = 0;
  Writable.call(this, options);
  if (options.encoding) this.setDefaultEncoding(options.encoding);
}
Object.setPrototypeOf(WriteStream.prototype, Writable.prototype);
Object.setPrototypeOf(WriteStream, Writable);
WriteStream.prototype._construct = open;
WriteStream.prototype._destroy = shut;
WriteStream.prototype._write = function (chunk, encoding, done) {
  const { pos } = this;
  if (pos !== undefined) this.pos += chunk.length;
  const all = () => {
    for (let at = 0; at < chunk.length; ) at += fs.writeSync(this.fd, chunk, at, chunk.length - at, pos === undefined ? null : pos + at);
  };
  work(this, all, e => {
    if (!e) this.bytesWritten += chunk.length;
    done(e);
  });
};
WriteStream.prototype._writev = function (chunks, done) {
  this._write(Buffer.concat(chunks.map(it => it.chunk)), "buffer", done);
};
WriteStream.prototype.close = function (done) {
  if (done && this.closed) return void process.nextTick(done);
  if (done) this.on("close", done);
  if (!this._writableState.autoDestroy) this.on("finish", this.destroy);
  this.end();
};
for (const it of [ReadStream, WriteStream]) Object.defineProperty(it.prototype, "pending", { get() { return this.fd === null; }, configurable: true });

export function createReadStream(path, options) {
  return new ReadStream(path, options);
}

export function createWriteStream(path, options) {
  return new WriteStream(path, options);
}

export { ReadStream as FileReadStream, WriteStream as FileWriteStream };

$$unlisted(ReadStream.prototype, "autoClose open");
$$unlisted(WriteStream.prototype, "flush open destroySoon autoClose");
