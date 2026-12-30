import { expectType } from "./utilities";

new ReadableStream<string>({
  start(controller) {
    controller.enqueue("hello");
    controller.enqueue("world");
    // @ts-expect-error
    controller.enqueue(2);
    controller.close();
  },
});

// This will have type errors when lib.dom.d.ts is present
// Not fixable because ReadableStream has no ReadableStreamConstructor interface
// we can merge into. See https://github.com/microsoft/TypeScript-DOM-lib-generator/pull/1941
// for details about when/why/how TypeScript might support this.
new ReadableStream({
  type: "direct",
  async pull(controller) {
    controller.write(new TextEncoder().encode("Hello, world!"));
  },
});

declare const uint8stream: ReadableStream<Uint8Array<ArrayBuffer>>;

for await (const chunk of uint8stream) {
  expectType(chunk).is<Uint8Array<ArrayBuffer>>();
}

declare const uint8Array: Uint8Array<ArrayBuffer>;
expectType(uint8Array).is<Uint8Array<ArrayBuffer>>();

declare const uint8Writable: WritableStream<Uint8Array<ArrayBuffer>>;
declare const uint8Transform: TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>;

const writer = uint8Writable.getWriter();
await writer.write(uint8Array);
await writer.close();

for await (const chunk of uint8Transform.readable) {
  expectType(chunk).is<Uint8Array<ArrayBuffer>>();
}

declare const stream: ReadableStream<Uint8Array>;

expectType(stream.json()).is<Promise<any>>();
expectType(stream.bytes()).is<Promise<Uint8Array<ArrayBuffer>>>();
expectType(stream.text()).is<Promise<string>>();
expectType(stream.blob()).is<Promise<Blob>>();

import { ReadableStream as NodeStreamReadableStream } from "node:stream/web";

declare const node_stream: NodeStreamReadableStream<Uint8Array>;

expectType(node_stream.json()).is<Promise<any>>();
expectType(node_stream.bytes()).is<Promise<Uint8Array<ArrayBuffer>>>();
expectType(node_stream.text()).is<Promise<string>>();
expectType(node_stream.blob()).is<Promise<Blob>>();

Bun.file("./foo.csv").stream().pipeThrough(new TextDecoderStream()).pipeThrough(new TextEncoderStream());

Bun.file("./foo.csv").stream().pipeThrough(new CompressionStream("gzip")).pipeThrough(new DecompressionStream("gzip"));
Bun.file("./foo.csv").stream().pipeThrough(new CompressionStream("brotli")).pipeThrough(new DecompressionStream("brotli"));
Bun.file("./foo.csv").stream().pipeThrough(new CompressionStream("zstd")).pipeThrough(new DecompressionStream("zstd"));

// ReadableStream.from() has type errors when lib.dom.d.ts is present, for the
// same reason as the direct stream above. The stream awaits the promises of a
// sync iterable. It enqueues the values of an async iterable as they are. It
// reads a value that is both as an async iterable.
declare const asyncPromises: AsyncIterable<Promise<string>>;
declare const syncOrAsync: Iterable<number> | AsyncIterable<number>;
declare const syncAndAsync: Iterable<number> & AsyncIterable<string>;
async function* asyncBytes() {
  yield new Uint8Array([1, 2, 3]);
}
function* syncPromises() {
  yield Promise.resolve(1);
}
expectType(ReadableStream.from(asyncBytes())).is<ReadableStream<Uint8Array<ArrayBuffer>>>();
expectType(ReadableStream.from(asyncPromises)).is<ReadableStream<Promise<string>>>();
expectType(ReadableStream.from(uint8stream)).is<ReadableStream<Uint8Array<ArrayBuffer>>>();
expectType(ReadableStream.from(syncAndAsync)).is<ReadableStream<string>>();
expectType(ReadableStream.from([1, Promise.resolve(2)])).is<ReadableStream<number>>();
expectType(ReadableStream.from([1, Promise.resolve("a")])).is<ReadableStream<number | string>>();
expectType(ReadableStream.from(syncPromises())).is<ReadableStream<number>>();
expectType(ReadableStream.from("ab")).is<ReadableStream<string>>();
expectType(ReadableStream.from(syncOrAsync)).is<ReadableStream<number>>();
expectType(ReadableStream.from<string>([Promise.resolve("a")])).is<ReadableStream<string>>();
function toStream<T>(chunks: Iterable<T>): ReadableStream<T> {
  return ReadableStream.from(chunks);
}
expectType(toStream([1])).is<ReadableStream<number>>();
// @ts-expect-error - a number is not iterable
ReadableStream.from(1);
// @ts-expect-error - the chunk type is given as a string
ReadableStream.from<string>([1]);

Bun.file("./foo.csv")
  .stream()
  .pipeThrough(new TextDecoderStream())
  .pipeTo(
    new WritableStream({
      write(chunk) {
        expectType(chunk).is<string>();
      },
    }),
  );

// @ts-expect-error These properties do not exist right now
expectType(new ReadableStream().arrayBuffer());
// @ts-expect-error These properties do not exist right now
expectType(new ReadableStream().formData());

expectType(new Blob([]).text()).is<Promise<string>>();
expectType(new Blob([]).arrayBuffer()).is<Promise<ArrayBuffer>>();
expectType(new Blob([]).bytes()).is<Promise<Uint8Array<ArrayBuffer>>>();
expectType(new Blob([]).json()).is<Promise<any>>();
expectType(new Blob([]).formData()).is<Promise<FormData>>();
expectType(new Blob([]).stream()).is<ReadableStream<Uint8Array<ArrayBuffer>>>();
expectType(new Blob([]).stream(1024)).is<ReadableStream<Uint8Array<ArrayBuffer>>>();
expectType(Bun.file("./foo.csv").stream(1024)).is<ReadableStream<Uint8Array<ArrayBuffer>>>();
expectType(Bun.s3.file("foo.csv").stream(1024)).is<ReadableStream<Uint8Array<ArrayBuffer>>>();

Bun.file("./foo.csv").stream().pipeThrough(new TextDecoderStream("utf-16le", { fatal: true, ignoreBOM: true }));

new ReadableStream({
  type: "bytes",
  autoAllocateChunkSize: 1024,
  pull(controller) {
    expectType(controller).is<ReadableByteStreamController>();
    controller.enqueue(new Uint8Array(1));
    controller.byobRequest?.respond(1);
    controller.close();
  },
});
expectType(new ReadableStream({ type: "bytes" })).is<ReadableStream<Uint8Array<ArrayBuffer>>>();
expectType(new ReadableStream<Uint8Array>({ type: "bytes" })).is<ReadableStream<Uint8Array>>();
expectType(new ReadableStream<string>({} as any)).is<ReadableStream<string>>();
