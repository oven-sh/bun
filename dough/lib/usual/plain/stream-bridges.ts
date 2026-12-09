"use dough";
// Between the streams of Node and those of the web
import { destroy, Duplex, finished, isReadable, isWritable, Readable, Writable } from "./stream.ts";

const nothing = () => {}, plainly = chunk => (Buffer.isBuffer(chunk) ? new Uint8Array(chunk) : chunk);
const isEarly = e => (e?.code === "ERR_STREAM_PREMATURE_CLOSE" ? $$abortError(e) : e);

function fromReader(made, reader) {
  let isClosed = false;
  reader.closed.then(() => (isClosed = true), e => ((isClosed = true), destroy(made, e)));
  made._read = () => void reader.read().then(({ value, done }) => made.push(done ? null : value), e => destroy(made, e));
  return e => (isClosed ? Promise.resolve() : reader.cancel(e));
}

function fromWriter(made, writer) {
  let isClosed = false;
  writer.closed.then(() => (isClosed = true), e => ((isClosed = true), destroy(made, e)));
  made._write = (chunk, encoding, done) => void writer.ready.then(() => writer.write(typeof chunk === "string" && !made.writableObjectMode && made._writableState.decodeStrings ? Buffer.from(chunk, encoding) : chunk)).then(() => done(), done);
  made._final = done => void (isClosed ? done() : writer.close().then(() => done(), done));
  return e => (isClosed ? Promise.resolve() : e != null ? writer.abort(e) : writer.close());
}

function endsWith(made, ...ends) {
  made._destroy = (e, done) => void Promise.allSettled(ends.map(end => end(e ?? undefined))).then(() => done(e));
  return made;
}

function toReadable(stream, options) {
  if (!isReadable(stream)) {
    const made = new ReadableStream();
    made.cancel();
    return made;
  }
  const highWaterMark = stream.readableHighWaterMark;
  let controller, isCancelled = false;
  const cleanup = finished(stream, { writable: false }, e => {
    cleanup();
    stream.on("error", nothing);
    if (e) controller.error(isEarly(e));
    else if (!isCancelled) controller.close();
  });
  stream.pause();
  stream.on("data", chunk => {
    controller.enqueue(stream.readableObjectMode ? chunk : plainly(chunk));
    if (controller.desiredSize <= 0) stream.pause();
  });
  const source = { start: it => void (controller = it), pull: () => void stream.resume(), cancel: reason => ((isCancelled = true), destroy(stream, reason)) };
  return new ReadableStream(source, options?.strategy ?? (stream.readableObjectMode ? new CountQueuingStrategy({ highWaterMark }) : { highWaterMark, size: chunk => chunk.byteLength ?? chunk.length }));
}

function toWritable(stream) {
  if (!isWritable(stream)) {
    const made = new WritableStream();
    made.close();
    return made;
  }
  let controller, room, closing;
  const settle = (how, value) => {
    room?.[how](value);
    closing?.[how](value);
    room = closing = undefined;
  };
  const cleanup = finished(stream, { readable: false }, e => {
    const wasAsked = closing !== undefined;
    cleanup();
    stream.on("error", nothing);
    settle(e ? "reject" : "resolve", isEarly(e));
    if (e || !wasAsked) controller.error(e ? isEarly(e) : $$abortError(undefined));
  });
  stream.on("drain", () => room?.resolve());
  const sink = {
    start: it => void (controller = it),
    write: chunk => (stream.writableNeedDrain || !stream.write(chunk) ? (room = Promise.withResolvers()).promise : undefined),
    abort: reason => destroy(stream, reason),
    close() {
      closing = Promise.withResolvers();
      const { promise } = closing;
      stream.end();
      return promise;
    },
  };
  return new WritableStream(sink, { highWaterMark: stream.writableHighWaterMark });
}

class ReadableFromWeb extends Readable {}

Readable.fromWeb = function fromWeb(stream, options) {
  const made = new ReadableFromWeb(options);
  return endsWith(made, fromReader(made, stream.getReader()));
};

Writable.fromWeb = function fromWeb(stream, options) {
  const made = new Writable(options);
  return endsWith(made, fromWriter(made, stream.getWriter()));
};

Duplex.fromWeb = function fromWeb({ readable, writable }, options) {
  const made = new Duplex({ allowHalfOpen: false, ...options });
  return endsWith(made, fromWriter(made, writable.getWriter()), fromReader(made, readable.getReader()));
};

Readable.toWeb = function toWeb(stream, options) {
  return toReadable(stream, options);
};

Writable.toWeb = function toWeb(stream) {
  return toWritable(stream);
};

Duplex.toWeb = function toWeb(stream) {
  return { readable: toReadable(stream), writable: toWritable(stream) };
};
