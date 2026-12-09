"use dough";
import { finished, Transform } from "./stream.ts";

const kState = Symbol("kState"), flushes = new Map();

function work(stream, chunk, flush, done) {
  const s = stream[kState];
  const turn = () => {
    s.isBusy = true;
    $$offThread(() => s.coding.work(chunk, s.out.subarray(s.at), flush)).then(() => $$asCallback(after), e => ((s.isBusy = false), stream.destroy(e)));
  };
  const after = () => {
    s.isBusy = false;
    if (stream.destroyed) return s.coding.free(), done();
    const { read, written } = s.coding, isFull = s.at + written === s.out.length;
    stream.bytesWritten += read;
    const wantsMore = written === 0 || stream.push(s.out.subarray(s.at, (s.at += written)));
    if (stream.destroyed) return done();
    if (isFull) (s.out = Buffer.alloc(s.out.length)), (s.at = 0);
    chunk = chunk.subarray(read);
    if (!isFull) {
      if (chunk.length > 0) stream.push(null);
      return done();
    }
    if (wantsMore) return turn();
    const usual = stream._read;
    stream._read = n => {
      stream._read = usual;
      turn();
      stream._read(n);
    };
  };
  turn();
}

export function coder(name, make, full, last, mostFlush) {
  const made = {
    [name]: function (options) {
      if (!(this instanceof made)) return new made(options);
      const coding = make(options), size = options?.chunkSize ?? 16384;
      if (size < 64) $$isOutOfRange("options.chunkSize", ">= 64", size);
      for (const [key, least, most] of [["flush", 0, mostFlush], ["finishFlush", 0, mostFlush], ["maxOutputLength", 1, 2 ** 32]]) if (options?.[key] < least || options?.[key] > most) $$isOutOfRange("options." + key, `>= ${least} and <= ${most}`, options[key]);
      this[kState] = { coding, out: Buffer.alloc(size || 16384), at: 0, isBusy: false, flush: options?.flush ?? 0, last: options?.finishFlush ?? last };
      Transform.call(this, { autoDestroy: true, ...options, encoding: null, objectMode: false, writableObjectMode: false });
      this.bytesWritten = 0;
    },
  }[name];
  Object.setPrototypeOf(made.prototype, Transform.prototype);
  Object.setPrototypeOf(made, Transform);
  $$unlisted(made.prototype, "_writeState _handle _outBuffer _outOffset _chunkSize _defaultFlushFlag _finishFlushFlag _defaultFullFlushFlag _info _maxOutputLength _level _strategy _closed bytesRead _processChunk");
  Object.assign(made.prototype, {
    _transform(chunk, encoding, done) {
      const s = this[kState];
      work(this, chunk, this.writableEnded && this.writableLength === chunk.length ? s.last : (flushes.get(chunk) ?? s.flush), done);
    },
    _flush(done) {
      this._transform(Buffer.alloc(0), "", done);
    },
    _final(done) {
      done();
    },
    _destroy(e, done) {
      if (!this[kState].isBusy) this[kState].coding.free();
      done(e);
    },
    flush(kind, done) {
      if (typeof kind === "function" || (kind === undefined && !done)) (done = kind), (kind = full);
      if (this.writableFinished) return void (done && process.nextTick(done));
      if (this.writableEnded) return void (done && finished(this, done));
      const mark = [...flushes].find(it => it[1] === kind)?.[0] ?? Buffer.alloc(0);
      flushes.set(mark, kind);
      this.write(mark, "", done);
    },
    params(level, strategy, done) {
      this.flush(2, () => {
        this[kState].coding.change(level, strategy);
        if (!this.destroyed) done?.();
      });
    },
    reset() {
      this[kState].coding.reset();
    },
    close(done) {
      if (done) finished(this, done);
      this.destroy();
    },
  });
  return made;
}
