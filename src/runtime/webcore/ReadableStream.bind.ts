import * as b from "../../codegen/bindgen-lib.ts";

const js = { capability: "js", throws: true } as const;
const read = { returns: b.any.returning("Promise"), ...js } as const;

const members = {
  cancel: { capability: "js", length: 1, rustName: "cancel_from_js", passThis: true },
  drain: { returns: b.any.returning("Uint8Array", "undefined"), ...js, length: 1, rustName: "drain_from_js" },
  isClosed: { getter: b.bool, pure: true },
  pull: {
    ...js,
    args: { view: b.any, flags: b.any },
    returns: b.any.returning("number", "boolean", "Promise", "Uint8Array", "undefined"),
    passThis: true,
    length: 1,
  },
  start: { returns: b.any.returning("number", "Uint8Array", "undefined"), ...js, length: 1, passThis: true },
  updateRef: { args: { enable: b.bool.loose } },
} as const;

/** Reads the whole stream. */
const buffered = {
  arrayBuffer: read,
  blob: read,
  bytes: read,
  json: read,
  text: read,
} as const;

const bufferedSource = {
  arrayBuffer: buffered.arrayBuffer,
  blob: buffered.blob,
  bytes: buffered.bytes,
  cancel: members.cancel,
  drain: members.drain,
  isClosed: members.isClosed,
  json: buffered.json,
  pull: members.pull,
  /** `Readable.fromWeb` registers its Readable for `ReadableStream::error` to fail. Not on a File source: a read in flight roots its wrapper, which would pin a Readable that nobody holds. */
  setConsumer: { args: { consumer: b.any }, passThis: true },
  start: members.start,
  text: buffered.text,
  updateRef: members.updateRef,
} as const;

const source = { refCounted: true, finalize: true, thisValue: "this_jsvalue", memoryCost: true } as const;

/** `owner` roots the peer that produces into this source, `sinkOwner` the peer it pipes into or the consumer that `setConsumer` registered. */
const internalFields = ["pendingPromise", "closeAdapter", "owner", "sinkOwner"] as const;

export const BlobInternalReadableStreamSource = b.class({
  ...source,
  rustPath: "crate::webcore::byte_blob_loader::Source",
  /** Nothing produces into a Blob source, so `lockedStream` takes the place of `owner` and the cell stays at 64 bytes. */
  internalFields: ["pendingPromise", "closeAdapter", "lockedStream", "sinkOwner"],
  proto: bufferedSource,
});

export const FileInternalReadableStreamSource = b.class({
  ...source,
  rustPath: "crate::webcore::file_reader::Source",
  /** `lockedStream` is the stream a native consumer took: it has no reader or controller, so `NewSource::end_locked_stream` closes or errors it. */
  internalFields: [...internalFields, "lockedStream"],
  proto: {
    cancel: members.cancel,
    drain: members.drain,
    isClosed: members.isClosed,
    pull: members.pull,
    setFlowing: { args: { flag: b.any }, capability: "js", rustName: "set_flowing_from_js" },
    start: members.start,
    updateRef: members.updateRef,
  },
});

export const BytesInternalReadableStreamSource = b.class({
  ...source,
  rustPath: "crate::webcore::byte_stream::Source",
  internalFields: [...internalFields, "lockedStream"],
  proto: bufferedSource,
});
