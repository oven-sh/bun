// What internal/webstreams_adapters needs.

const ENCODINGS = { "utf-8": "utf8", "ucs2": "utf16le", "ucs-2": "utf16le", "utf-16le": "utf16le", "binary": "latin1" };
module.exports = {
  isNativeStream(stream) {
    const source = $readableStateOf?.(stream);
    return source?.isOfChild || (source?.facts & require("./contents").NATIVE_STREAM && !source.hasFailedToOpen);
  },
  SafePromiseAllReturnVoid: (items, f) => Promise.all(f ? items.map(f) : items).then(() => {}),
  SafeSet: Set,
  TypedArrayPrototypeGetBuffer: view => view.buffer,
  TypedArrayPrototypeGetByteOffset: view => view.byteOffset,
  TypedArrayPrototypeGetByteLength: view => view.byteLength,
  normalizeEncoding: name =>
    !name ? "utf8" : Buffer.isEncoding(name) ? (ENCODINGS[name.toLowerCase()] ?? name.toLowerCase()) : undefined,
};
