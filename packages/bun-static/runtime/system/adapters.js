// What internal/webstreams_adapters needs.

const ENCODINGS = { "utf-8": "utf8", "ucs2": "utf16le", "ucs-2": "utf16le", "utf-16le": "utf16le", "binary": "latin1" };
module.exports = {
  /** The FileReader of a stream that has or needs one, unless something has started that. */
  transferToNativeReadable(stream) {
    const source = $readableStateOf?.(stream);
    if (source?.feed?.needsReader?.()) return (source.markConsumed(), source.takeFeed().useReader(source).reader);
  },
  /** The FileReader of each native Readable. */
  handles: new WeakMap(),
  /** Undefined unless the engine has the stream and its FileReader. */
  readableInEngine(stream, options) {
    if ($readableStateOf?.(stream) || !$prelude.engine("handleOfStream", stream)?.setFlowing) return;
    return __annotations.engineCall("node:stream", "Readable.fromWeb", stream, options);
  },
  /** Whether it is one. Unless something has started it, Bun takes its handle, and it counts as used. */
  claimNativeStream(stream) {
    const source = $readableStateOf?.(stream);
    const isNative =
      source?.isOfChild || (source?.facts & require("./contents").NATIVE_STREAM && !source.hasFailedToOpen);
    if (isNative && source.feed) ((source.isDisturbed = true), source.feed.noteTransfer?.());
    return isNative;
  },
  /** If its file cannot be opened, the first read fails. */
  readerOfNativeStream(stream) {
    try {
      return stream.getReader();
    } catch (error) {
      if (!$readableStateOf?.(stream)?.hasFailedToOpen) throw error;
      return stream.getReader();
    }
  },
  SafePromiseAllReturnVoid: (items, f) => Promise.all(f ? items.map(f) : items).then(() => {}),
  SafeSet: Set,
  TypedArrayPrototypeGetBuffer: view => view.buffer,
  TypedArrayPrototypeGetByteOffset: view => view.byteOffset,
  TypedArrayPrototypeGetByteLength: view => view.byteLength,
  normalizeEncoding: name =>
    !name ? "utf8" : Buffer.isEncoding(name) ? (ENCODINGS[name.toLowerCase()] ?? name.toLowerCase()) : undefined,
};
