"use strict";

/**
 * Symbol for sync value-to-streamable conversion protocol.
 * Objects implementing this can be written to streams or yielded
 * from generators. Works in both sync and async contexts.
 *
 * Third-party: [Symbol.for('Stream.toStreamable')]() { ... }
 */
const toStreamable = Symbol.for("Stream.toStreamable");

/**
 * Symbol for async value-to-streamable conversion protocol.
 * Objects implementing this can be written to async streams.
 * Works in async contexts only.
 *
 * Third-party: [Symbol.for('Stream.toAsyncStreamable')]() { ... }
 */
const toAsyncStreamable = Symbol.for("Stream.toAsyncStreamable");

/**
 * Symbol for Broadcastable protocol - object can provide a Broadcast.
 */
const broadcastProtocol = Symbol.for("Stream.broadcastProtocol");

/**
 * Symbol for Shareable protocol - object can provide a Share.
 */
const shareProtocol = Symbol.for("Stream.shareProtocol");

/**
 * Symbol for SyncShareable protocol - object can provide a SyncShare.
 */
const shareSyncProtocol = Symbol.for("Stream.shareSyncProtocol");

/**
 * Symbol for Drainable protocol - object can signal when backpressure
 * clears. Used to bridge event-driven sources that need drain notification.
 */
const drainableProtocol = Symbol.for("Stream.drainableProtocol");

/**
 * Internal sentinel for validated stateful transforms. A transform object
 * with [kValidatedTransform] = true signals that:
 *   1. It handles source exhaustion (done) internally - no withFlushAsync
 *      wrapper needed.
 *   2. It always yields valid Uint8Array[] batches - no isUint8ArrayBatch
 *      validation needed on each yield.
 * This is NOT a public protocol symbol - it uses Symbol() not Symbol.for().
 */
const kValidatedTransform = Symbol("kValidatedTransform");

/**
 * Internal sentinel for validated sources. An async iterable with
 * [kValidatedSource] = true signals that it already yields valid
 * Uint8Array[] batches - no normalizeAsyncSource wrapper needed.
 * from() will return such sources directly, skipping all normalization.
 * This is NOT a public protocol symbol - it uses Symbol() not Symbol.for().
 */
const kValidatedSource = Symbol("kValidatedSource");

type Chunk = Uint8Array | string;

interface WriteOptions {
  __proto__?: null;
  signal?: AbortSignal;
}

interface StreamOptions extends WriteOptions {
  budget?: number;
  backpressure?: string;
}

/** What `pipeTo()` and `toWritable()` write to. Only `write()` is required. */
interface Writer {
  write(chunk: Chunk, options?: WriteOptions): Promise<void>;
  writev?(chunks: Chunk[], options?: WriteOptions): Promise<void>;
  writeSync?(chunk: Chunk): boolean;
  writevSync?(chunks: Chunk[]): boolean;
  end?(options?: WriteOptions): Promise<number>;
  endSync?(): number;
  fail?(reason?: unknown): void;
  [drainableProtocol]?(): Promise<boolean> | null;
}

/** What the protocols add to a value that can be turned into a stream. */
interface Streamable {
  [toStreamable]?(): unknown;
  [toAsyncStreamable]?(): unknown;
}

interface ByteViewSnapshot {
  __proto__?: null;
  value: Uint8Array;
  buffer: ArrayBufferLike;
  bufferByteLength: number;
  byteLength: number;
  byteOffset: number;
  detached: boolean;
  sharedBufferView: Uint8Array | undefined;
}

interface BatchEntry {
  __proto__?: null;
  views: ByteViewSnapshot[];
  byteLength: number;
}

export type { BatchEntry, ByteViewSnapshot, Chunk, StreamOptions, Streamable, WriteOptions, Writer };

function getProtocolMethod(value, symbol) {
  // Functions are objects too, and may implement the protocols.
  if (value === null || (typeof value !== "object" && typeof value !== "function") || !(symbol in value)) {
    return undefined;
  }
  const method = value[symbol];
  return typeof method === "function" ? method : undefined;
}

export default {
  getProtocolMethod,
  broadcastProtocol,
  drainableProtocol,
  kValidatedSource,
  kValidatedTransform,
  shareProtocol,
  shareSyncProtocol,
  toAsyncStreamable,
  toStreamable,
} as const;
