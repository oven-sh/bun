"use dough";
import { gathered, isTouched, ReadableStream } from "./stream-web-core.ts";

const of = bytes => new ReadableStream({ start: it => (bytes.length > 0 && it.enqueue(bytes), it.close()) });

$$servesBodies({
  of,
  ofFile: file => new ReadableStream({ pull: async it => (it.enqueue(await file.bytes()), it.close()) }, { highWaterMark: 0 }),
  isUsed: isTouched,
  over: source =>
    new ReadableStream(
      {
        async pull(it) {
          const part = await source.next();
          if (part === undefined) it.close();
          else it.enqueue(new Uint8Array(part.buffer, part.byteOffset, part.length));
        },
        cancel: reason => source.cancel(reason),
      },
      { highWaterMark: 0 },
    ),
  read(stream) {
    if (stream.locked) throw $$coded("Error", "ERR_STREAM_CANNOT_PIPE", "Stream already used, please create a new one");
    const reader = stream.getReader();
    return $$drawn(async () => (await reader.read()).value, reason => reader.cancel(reason).catch(() => {}));
  },
  spent(bytes) {
    const made = of(bytes);
    made.getReader().read();
    return made;
  },
  from(it) {
    if (!(it instanceof ReadableStream)) return typeof it[Symbol.asyncIterator] === "function" ? ReadableStream.from(it) : undefined;
    if (it.locked || isTouched(it)) throw new TypeError("Body object should not be disturbed or locked");
    return it;
  },
  twice(stream) {
    const [a, b] = stream.tee();
    return { a, b };
  },
  async all(stream) {
    if (isTouched(stream)) throw $$coded("TypeError", "ERR_BODY_ALREADY_USED", "Body already used");
    if (stream.locked) throw $$coded("TypeError", "ERR_INVALID_STATE", "Invalid state: ReadableStream is locked");
    return gathered(stream);
  },
});
