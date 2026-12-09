export { compose, duplexPair } from "./composing.ts";
export { finished, isDestroyed, isDisturbed, isErrored, isReadable, isWritable, pipeline } from "./pipelines.ts";
export { addAbortSignal, Duplex, getDefaultHighWaterMark, PassThrough, Readable, setDefaultHighWaterMark, Stream, Transform, Writable } from "./streams.ts";
export type { DuplexOptions, ReadableOptions, TransformCallback, TransformOptions, WritableOptions } from "./streams.ts";
export * as promises from "./node-stream-promises.ts";
