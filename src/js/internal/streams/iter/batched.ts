"use strict";

// Every compiled program with a Readable holds this module and what it requires, so of stream/iter it takes only from.ts and types.ts.

const { aggregateTwoErrors } = require("internal/errors");
const eos = require("internal/streams/end-of-stream");
const destroyImpl = require("internal/streams/destroy");
const { normalizeAsyncValue } = require("internal/streams/iter/from");
const { isUint8Array } = require("node:util/types");

// Maximum chunks to drain into a single batch. Bounds peak memory when
// _read() synchronously pushes many chunks into the buffer.
const MAX_DRAIN_BATCH = 128;

// Normalize a batch of raw chunks from an object-mode or encoded
// Readable into Uint8Array values. Returns the normalized batch,
// or null if normalization produced no output.
async function normalizeBatch(raw: unknown[]) {
  const batch: Uint8Array[] = [];
  for (let i = 0; i < raw.length; i++) {
    const value = raw[i];
    if (isUint8Array(value)) {
      batch.push(value);
    } else {
      // normalizeAsyncValue may await for async protocols (e.g.
      // toAsyncStreamable on yielded objects). Stream events during
      // the suspension are queued, not lost -- errors will surface
      // on the next loop iteration after this yield completes.
      for await (const normalized of normalizeAsyncValue(value)) {
        batch.push(normalized);
      }
    }
  }
  return batch.length > 0 ? batch : null;
}

// Batched async iterator for Readable streams. Same mechanism as
// createAsyncIterator (same event setup, same stream.read() to
// trigger _read(), same teardown) but drains all currently buffered
// chunks into a single Uint8Array[] batch per yield, amortizing the
// Promise/microtask cost across multiple chunks.
//
// When normalize is provided (object-mode / encoded streams), each
// drained batch is passed through it to convert chunks to Uint8Array.
// When normalize is null (byte-mode), chunks are already Buffers
// (Uint8Array subclass) and are yielded directly.
const nop = () => {};

function createBatchedAsyncIterator(stream: $Node.Readable, normalize: typeof normalizeBatch | null) {
  let callback = nop;
  let canceled = false;
  let started = false;

  function next(this: unknown, resolve: (value?: unknown) => void) {
    if (this === stream) {
      callback();
      callback = nop;
    } else {
      callback = resolve;
    }
  }

  function wake() {
    callback();
    callback = nop;
  }

  async function* generate() {
    stream.on("readable", next);

    let error;
    const cleanup = eos(stream, { writable: false }, err => {
      error = err ? aggregateTwoErrors(error, err) : null;
      stream.removeListener("readable", next);
      wake();
    });
    const cleanupAll = () => {
      stream.removeListener("close", cleanupAll);
      cleanup();
    };
    stream.on("close", cleanupAll);

    try {
      while (!canceled) {
        const chunk = stream.destroyed ? null : stream.read();
        if (chunk !== null) {
          const batch = [chunk];
          while (batch.length < MAX_DRAIN_BATCH && stream._readableState?.length > 0) {
            const c = stream.read();
            if (c === null) break;
            batch.push(c);
          }
          if (normalize !== null) {
            const result = await normalize(batch);
            if (result !== null) {
              yield result;
            }
          } else {
            yield batch;
          }
        } else if (error) {
          throw error;
        } else if (error === null) {
          return;
        } else {
          await new Promise(next);
        }
      }
    } catch (err) {
      error = aggregateTwoErrors(error, err as Error);
      throw error;
    } finally {
      stream.removeListener("readable", next);
      const state = stream._readableState;
      if (error === undefined || state?.autoDestroy) {
        destroyImpl.destroyer(stream, null);
        if (state?.closeEmitted) cleanupAll();
      } else {
        cleanupAll();
      }
    }
  }

  const iterator = generate();
  const iteratorNext = iterator.next;
  const iteratorReturn = iterator.return;
  const iteratorThrow = iterator.throw;

  iterator.next = function (value) {
    started = true;
    return iteratorNext.$call(iterator, value);
  };
  iterator.return = function (value) {
    canceled = true;
    wake();
    if (!started) stream.destroy();
    return iteratorReturn.$call(iterator, value);
  };
  iterator.throw = function (reason) {
    canceled = true;
    wake();
    if (!started) stream.destroy();
    return iteratorThrow.$call(iterator, reason);
  };

  return iterator;
}

export default { createBatchedAsyncIterator, normalizeBatch };
