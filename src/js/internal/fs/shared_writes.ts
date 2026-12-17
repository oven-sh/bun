// write() of an fs.WriteStream on a thread other than its own. Use this module only behind USES_THREADS.
// The owner may be blocked in join() on the writer, so the writer gets nothing to wait for: no callback and no 'drain'.
const {
  callOnThreadOf,
  lock,
  markAsCheckingOwner,
  markAsOfThisThread,
  refusesThisThread,
  throwConcurrentAccessError,
  unlock,
} = require("internal/threads");

const ArrayBufferIsView = ArrayBuffer.isView;
const BufferConcat = Buffer.concat;
const BufferFrom = Buffer.from;
const BufferIsEncoding = Buffer.isEncoding;
const WeakMapPrototypeGet = WeakMap.prototype.get;
const WeakMapPrototypeSet = WeakMap.prototype.set;

/** In place of backpressure. */
const kMaxBacklog = 256 * 1024 * 1024;
const kOverheadOfChunk = 64;

/** Guarded by `lock(inbox)`. */
class Inbox {
  chunks: Buffer[] | undefined = undefined;
  size = 0;
  isClosed = false;
}

const inboxes = new WeakMap<object, Inbox>();

function addInbox(stream: object): void {
  const inbox = new Inbox();
  markAsOfThisThread(inbox);
  WeakMapPrototypeSet.$call(inboxes, stream, inbox);
}

/** The source of a pipe reacts to 'drain' on the owner, where no Lock covers it. One from npm has no owner check of its own. */
function takesWritesOfOthers(stream: any): boolean {
  return !stream.writableObjectMode && stream.listenerCount("unpipe") === 0;
}

function copyOf(chunk: any, encoding: any): Buffer {
  if (chunk === null) throw $ERR_STREAM_NULL_VALUES();
  if (encoding === "buffer" ? typeof chunk === "string" : !BufferIsEncoding(encoding))
    throw $ERR_UNKNOWN_ENCODING(encoding);
  if (typeof chunk === "string") return BufferFrom(chunk, encoding);
  if (ArrayBufferIsView(chunk)) return BufferFrom(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
  throw $ERR_INVALID_ARG_TYPE("chunk", ["string", "Buffer", "TypedArray", "DataView"], chunk);
}

function enqueue(stream: any, inbox: Inbox, chunk: Buffer, base: any): void {
  // In this order, since the owner can end and destroy it between two reads.
  const { destroyed, ending, length } = stream._writableState;
  if (ending) throw $ERR_STREAM_WRITE_AFTER_END();
  if (destroyed) throw $ERR_STREAM_DESTROYED("write");
  const room = kMaxBacklog - length;
  const cost = chunk.length + kOverheadOfChunk;

  lock(inbox);
  const { chunks, size, isClosed } = inbox;
  try {
    if (!isClosed && size < room) {
      if (chunks === undefined) inbox.chunks = [chunk];
      else $arrayPush(chunks, chunk);
      inbox.size = size + cost;
    }
  } finally {
    unlock(inbox);
  }

  if (isClosed) throw $ERR_STREAM_WRITE_AFTER_END();
  if (size >= room) throwConcurrentAccessError("Too much data is waiting for the thread that created this stream");
  if (chunks === undefined) callOnThreadOf(inbox, () => flush(stream, inbox, base, false));
}

function flush(stream: any, inbox: Inbox, base: any, closes: boolean): void {
  lock(inbox);
  const { chunks } = inbox;
  inbox.chunks = undefined;
  inbox.size = 0;
  if (closes) inbox.isClosed = true;
  unlock(inbox);
  if (chunks !== undefined) base.write.$call(stream, chunks.length === 1 ? chunks[0] : BufferConcat(chunks));
}

/** The owner's own write() and end() go after what is queued, so a Lock or a join() orders them too. */
function shareWrites(prototype: any, base: any): void {
  prototype.write = function write(this: any, chunk: unknown, encoding: unknown, cb: unknown) {
    const inbox: Inbox | undefined = WeakMapPrototypeGet.$call(inboxes, this);
    if (inbox !== undefined) {
      if (!refusesThisThread(this)) flush(this, inbox, base, false);
      else if (typeof encoding !== "function" && typeof cb !== "function" && takesWritesOfOthers(this)) {
        enqueue(this, inbox, copyOf(chunk, encoding || this._writableState.defaultEncoding), base);
        return true;
      }
    }
    return base.write.$apply(this, arguments);
  };
  // A pipe needs backpressure and end().
  markAsCheckingOwner(prototype.write);

  prototype.end = function end(this: any, _chunk: unknown, _encoding: unknown, _cb: unknown) {
    const inbox: Inbox | undefined = WeakMapPrototypeGet.$call(inboxes, this);
    if (inbox === undefined || refusesThisThread(this)) return base.end.$apply(this, arguments);
    try {
      flush(this, inbox, base, true);
      return base.end.$apply(this, arguments);
    } catch (error) {
      // An invalid chunk leaves the stream open.
      lock(inbox);
      inbox.isClosed = false;
      unlock(inbox);
      throw error;
    }
  };
}

export default { addInbox, shareWrites };
