// What a tty.ReadStream reads a terminal with. node:tty loads this for a ReadStream of a terminal only.
const { file } = Bun;
const { stream: streamOfBlob } = Blob.prototype;
const { getReader } = ReadableStream.prototype;
const { read: readChunk, cancel: cancelReader } = ReadableStreamDefaultReader.prototype;

type Reader = ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>;

declare global {
  namespace $Node {
    type Terminal = {
      source: $Bindgen.FileInternalReadableStreamSource | undefined;
      reader: Reader;
    };
  }
}

function open(path: string, isRef: boolean): $Node.Terminal {
  const native = streamOfBlob.$call(file(path));
  const source = native.$bunNativePtr;
  const reader = getReader.$call(native) as Reader;
  if (!isRef) source?.updateRef?.(false);
  return { source, reader };
}

function rethrow(error: unknown) {
  throw error;
}

async function read(stream: $Node.TTYReadStream, { reader }: $Node.Terminal) {
  let value: Uint8Array<ArrayBuffer> | undefined;
  try {
    ({ value } = await readChunk.$call(reader));
  } catch (error) {
    if (!stream.destroyed) require("internal/streams/destroy").errorOrDestroy(stream as $Node.Readable, error as Error);
    return;
  }
  if (stream.destroyed) return;
  if (value !== undefined) stream.bytesRead += value.byteLength;
  try {
    stream.push(value === undefined ? null : Buffer.from(value.buffer, value.byteOffset, value.byteLength));
  } catch (error) {
    process.nextTick(rethrow, error);
  }
}

function cancel({ reader }: $Node.Terminal) {
  cancelReader.$call(reader).$then(undefined, () => {});
}

export default { open, read, cancel };
