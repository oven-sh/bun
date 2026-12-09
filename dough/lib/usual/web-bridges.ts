// Between the streams of Node and those of the web
import { Buffer } from "./bytes.ts";
import { $AbortError, $CodedError } from "./coded.ts";
import { $listener, $streamIn, $watchEnd, Duplex, Readable, Stream, Writable } from "./streams.ts";
import { $Uint8Array } from "./typed.ts";
import { after, fine, markOf, one, option, ReadableStream, Reading, sizeOf } from "./web-reading.ts";
import type { Later } from "./web-reading.ts";
import { WritableStream, Writing } from "./web-writing.ts";

type End = (e: unknown) => Later;

function told(e: unknown): unknown {
  return e instanceof $CodedError && e.code === "ERR_STREAM_PREMATURE_CLOSE" ? new $AbortError(e) : e;
}

function lengthOf(chunk: unknown): number {
  return typeof chunk === "string" ? chunk.length : (chunk as $Uint8Array).length;
}

function readFrom(made: Readable, stream: ReadableStream): End {
  const reader = stream.getReader();
  let isClosed = false;
  after(reader.closed, () => void (isClosed = true), e => ((isClosed = true), made.$abandon(e)));
  made.$given.read = () => void reader.read().then(step => made.push(step.done ? null : step.value), (e: unknown) => made.$abandon(e));
  return e => (isClosed ? fine() : reader.cancel(e));
}

function writeTo(made: Stream, stream: WritableStream): End {
  const writer = stream.getWriter();
  let isClosed = false;
  after(writer.closed, () => void (isClosed = true), e => ((isClosed = true), made.$abandon(e)));
  made.$given.write = (chunk, encoding, done) => after(writer.ready.then(() => writer.write(chunk)), () => done(undefined), done);
  made.$given.final = done => (isClosed ? done(undefined) : after(writer.close(), () => done(undefined), done));
  return e => (isClosed ? fine() : e != null ? writer.abort(e) : writer.close());
}

function endWith(made: Stream, ends: End[]): void {
  const all = ends.slice();
  made.$given.destroy = (e, done) => void Promise.allSettled(all.map(end => end(e ?? undefined))).then(() => done(e));
}

class ReadableFromWeb extends Readable {}

export function $readableFromWeb(stream: ReadableStream, options): Readable {
  const made = new ReadableFromWeb(options);
  endWith(made, [readFrom(made, stream)]);
  return made;
}

export function $writableFromWeb(stream: WritableStream, options): Writable {
  const made = new Writable(options);
  endWith(made, [writeTo(made, stream)]);
  return made;
}

export function $duplexFromWeb(pair, options): Duplex {
  const made = options === undefined ? new Duplex({ allowHalfOpen: false }) : new Duplex({ allowHalfOpen: false, ...options });
  endWith(made, [writeTo(made, pair.writable), readFrom(made, pair.readable)]);
  return made;
}

export function $readableToWeb(stream: Readable, options): ReadableStream {
  const strategy = option(options, "strategy"), isOfObjects = stream.readableObjectMode;
  if (stream.$isReadable() !== true) {
    const made = new ReadableStream();
    made.cancel();
    return made;
  }
  const s = strategy != null ? new Reading(markOf(strategy, 1), sizeOf(strategy)) : new Reading(stream.readableHighWaterMark, isOfObjects ? one : lengthOf);
  let isCancelled = false, cleanup: (() => void) | null = null;
  cleanup = $watchEnd(stream, undefined, false, e => {
    cleanup?.();
    stream.on("error", $listener(() => {}));
    if (e) s.fail(told(e));
    else if (!isCancelled) s.close();
  });
  const take = (chunk?: unknown): void => {
    s.give(!isOfObjects && chunk instanceof Buffer ? $Uint8Array.$of(chunk.$items.slice()) : chunk);
    if ((s.room() ?? 0) <= 0) stream.pause();
  };
  stream.pause();
  stream.on("data", $listener(take));
  s.pull = () => (stream.resume(), fine());
  s.drop = reason => ((isCancelled = true), stream.$abandon(reason), fine());
  s.begin(fine());
  return new ReadableStream(s, undefined);
}

export function $writableToWeb(given): WritableStream {
  const stream = $streamIn(given);
  if (stream.$isWritable() !== true) {
    const made = new WritableStream();
    made.close();
    return made;
  }
  const s = new Writing(given.writableHighWaterMark, one);
  let room: Later | null = null, closing: Later | null = null, cleanup: (() => void) | null = null;
  cleanup = $watchEnd(stream, false, undefined, e => {
    const wasAsked = closing !== null, reason = told(e);
    cleanup?.();
    stream.on("error", $listener(() => {}));
    for (const it of [room, closing]) e ? it?.$fail(reason) : it?.$accept(undefined);
    room = closing = null;
    if (e || !wasAsked) s.fail(e ? reason : new $AbortError(undefined));
  });
  const end = (): Later => {
    const made = new Promise<unknown>();
    closing = made;
    stream.$end();
    return made;
  };
  stream.on("drain", $listener(() => room?.$accept(undefined)));
  s.put = chunk => (stream.$isFull() || !stream.$put(chunk) ? (room = new Promise<unknown>()) : fine());
  s.end = end;
  s.drop = reason => (stream.$abandon(reason), fine());
  s.begin(fine());
  return new WritableStream(s, undefined);
}
