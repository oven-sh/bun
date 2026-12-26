// The Blob of fs.openAsBlob(): a Bun.file() that cannot be read once the file has changed.
const fs = require("internal/fs/binding");
const { kClone, markTransferMode } = require("internal/worker/js_transferable");

interface Snapshot {
  path: string | Uint8Array;
  mtimeNs: bigint;
  fileSize: bigint;
  size: number;
  type: string;
}

const snapshots = new WeakMap<Blob, Snapshot>();
const { arrayBuffer, bytes, slice, stream, text } = Blob.prototype;

function getSnapshot(blob: Blob) {
  const snapshot = snapshots.get(blob);
  if (snapshot === undefined) throw $ERR_INVALID_THIS("Blob");
  return snapshot;
}

function throwIfChanged({ path, mtimeNs, fileSize }: Snapshot) {
  let stats: $Node.BigIntStats | undefined;
  try {
    stats = fs.statSync(path, { bigint: true });
  } catch {}
  if (stats === undefined || stats.mtimeNs !== mtimeNs || stats.size !== fileSize) {
    throw new DOMException("The blob could not be read", "NotReadableError");
  }
}

async function readAll<T>(blob: Blob, read: (this: Blob) => Promise<T>) {
  const snapshot = getSnapshot(blob);
  throwIfChanged(snapshot);
  const result = await read.$call(blob);
  throwIfChanged(snapshot);
  return result;
}

function clampIndex(value: number, size: number) {
  // [Clamp] rounds a tie to the even integer.
  const index = (Math.abs(value % 1) === 0.5 ? 2 * Math.round(value / 2) : Math.round(value)) || 0;
  return index < 0 ? Math.max(size + index, 0) : Math.min(index, size);
}

function normalizeType(type: string) {
  for (let i = 0; i < type.length; i++) {
    const code = type.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) return "";
  }
  return type.toLowerCase();
}

const prototype = {
  __proto__: Blob.prototype,
  [kClone]() {
    throw $ERR_INVALID_STATE_TypeError("File-backed Blobs are not cloneable");
  },
  get size() {
    return getSnapshot(this as unknown as Blob).size;
  },
  get type() {
    return getSnapshot(this as unknown as Blob).type;
  },
  arrayBuffer(this: Blob) {
    return readAll(this, arrayBuffer);
  },
  bytes(this: Blob) {
    return readAll(this, bytes);
  },
  text(this: Blob) {
    return readAll(this, text);
  },
  slice(this: Blob, start = 0, end?: number, contentType = "") {
    const snapshot = getSnapshot(this);
    const from = clampIndex(+start, snapshot.size);
    const to = end === undefined ? snapshot.size : clampIndex(+end, snapshot.size);
    const size = Math.max(to - from, 0);
    const type = normalizeType(`${contentType}`);
    return adopt(type ? slice.$call(this, from, from + size, type) : slice.$call(this, from, from + size), {
      ...snapshot,
      size,
      type,
    });
  },
  textStream(this: Blob) {
    return prototype.stream.$call(this).pipeThrough(new TextDecoderStream() as any);
  },
  stream(this: Blob) {
    const snapshot = getSnapshot(this);
    const blob = this;
    let reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> | undefined;
    return new ReadableStream({
      type: "bytes",
      async pull(controller) {
        try {
          throwIfChanged(snapshot);
          reader ??= stream.$call(blob).getReader();
          let result;
          do result = await reader!.read();
          while (!result.done && result.value.byteLength === 0);
          throwIfChanged(snapshot);
          if (result.done) {
            controller.close();
            controller.byobRequest?.respond(0);
          } else {
            controller.enqueue(new Uint8Array(result.value));
          }
        } catch (error) {
          reader?.cancel().catch(() => {});
          throw error;
        }
      },
      cancel(reason) {
        return reader?.cancel(reason);
      },
    });
  },
};

function adopt(blob: Blob, snapshot: Snapshot) {
  snapshots.set(blob, snapshot);
  markTransferMode(blob, true, false);
  return Object.setPrototypeOf(blob, prototype);
}

function createBlobFromFilePath(path: string | Uint8Array, type: string): Blob {
  const { mtimeNs, size } = fs.statSync(path, { bigint: true });
  if (typeof path === "string") path = $bindgen("node_path.bind.ts", "resolveWithRealCwd")(path) as string;
  const file = type ? Bun.file(path as string, { type }) : Bun.file(path as string);
  // In Node.js this Blob has no name.
  if ($bindgen("node_options_binding.bind.ts", "startedAsNode")()) (file as { name: unknown }).name = undefined;
  return adopt(file, { path, mtimeNs, fileSize: size, size: Number(size), type });
}

export default { createBlobFromFilePath };
