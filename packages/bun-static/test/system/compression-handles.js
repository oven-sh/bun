// The handle of a stream of node:zlib, which some packages drive themselves.
import { promisify } from "node:util";
import zlib from "node:zlib";
import { checkpoint, log } from "./common.js";

function attempt(f) {
  try {
    return f();
  } catch (error) {
    return `${error.name} ${error.code}: ${error.message}`;
  }
}
const text = Buffer.from(Array.from({ length: 50000 }, (_, n) => (n * n) % 9973).join());
const CODECS = [
  [zlib.createGzip, 4, zlib.gunzipSync],
  [zlib.createBrotliCompress, 2, zlib.brotliDecompressSync],
  [zlib.createZstdCompress, 2, zlib.zstdDecompressSync],
];
for (const [create, finish] of CODECS)
  for (const method of ["write", "writeSync"]) {
    const [handle, a, b] = [create()._handle, Buffer.alloc(99), Buffer.alloc(99)];
    for (const args of [
      [undefined, a, 0, 1, b, 0, 1],
      [6, a, 0, 1, b, 0, 1],
      [finish, "a", 0, 1, b, 0, 1],
      [finish, a, 0, 1, [0], 0, 1],
      [finish, a, 99, 1, b, 0, 1],
      [finish, a, 0, 1, b, 1, 99],
      [finish, a, 0, 9, a, 8, 9],
      [finish, a.subarray(20), 0, 9, new DataView(a.buffer), 0, 21],
    ])
      log(attempt(() => handle[method](...args)));
    handle.close();
    log(attempt(() => handle[method](finish, a, 0, 1, b, 0, 1)));
  }
checkpoint();

const outputs = [Buffer.alloc(9999), new DataView(new ArrayBuffer(9999), 3), new Float64Array(1300)];
// These are the engine's.
if (process.env.ENGINE_AT) outputs.push(Buffer.from(new SharedArrayBuffer(9999, { maxByteLength: 20000 })));
for (const [create, finish, undo] of CODECS)
  for (const out of outputs)
    for (const method of ["write", "writeSync"]) {
      const [handle, state, done] = [create()._handle, new Uint32Array(2), Promise.withResolvers()];
      const none = new Uint32Array(0);
      const settings = finish === 4 ? [15, 6, 8, 0] : undo === zlib.zstdDecompressSync ? [none, undefined] : [none];
      handle.init(...settings, state, done.resolve);
      handle[method](finish, out.length ? text : new Uint8Array(text).buffer, 5, 8000, out, 7, 9000);
      if (method === "write") (log(attempt(() => handle.init(...settings, state, done.resolve))), await done.promise);
      const made = new Uint8Array(out.buffer, out.byteOffset + 7, 9000 - state[0]);
      log([...state], undo(made).equals(text.subarray(5, 8005)), handle.writeAllSync(text, 1e9));
      handle.close();
    }
checkpoint();

for (const [create] of CODECS) {
  const model = create()._handle;
  const handle = new model.constructor(create === zlib.createGzip ? 1 : create === zlib.createZstdCompress ? 10 : 9);
  handle.onerror = log;
  log(handle.writeSync(0, null, 0, 0, Buffer.alloc(9), 0, 9), handle.params(1, 0));
}
{
  const handle = zlib.createGzip()._handle;
  log(handle.init(99, 6, 8, 0, new Uint32Array(2), log));
  log(attempt(() => handle.params(1, 0)));
}

// The input stays attached while it is in use.
for (const [f, bytes, options] of [
  [zlib.gzip, text, { level: 0 }],
  [zlib.gzip, text.subarray(0, 999), { level: 0 }],
  [zlib.gunzip, zlib.gzipSync(text), {}],
  [zlib.zstdDecompress, Buffer.concat([zlib.zstdCompressSync("kept"), Buffer.from("junk")]), {}],
]) {
  const input = new Uint8Array(bytes);
  const result = promisify(f)(input, options);
  log(input.buffer.transfer().byteLength, input.length);
  log(zlib.crc32(await result), input.buffer.transfer().byteLength, input.length);
}
{
  const input = new Uint8Array(64);
  const options = {
    get level() {
      return (input.buffer.transfer(), 3);
    },
  };
  log(Bun.zstdDecompressSync(Bun.zstdCompressSync(input, options)).length);
}

for (const length of [2, 99]) {
  const bytes = Object.defineProperty(Buffer.from("abcdef"), "length", { value: length });
  log(`${zlib.gunzipSync(zlib.createGzip()._processChunk(bytes, zlib.constants.Z_FINISH))}`);
}

// Only the engine has buffers that can shrink.
for (const name of process.env.ENGINE_AT ? ["gzip", "zstdCompress", "brotliCompress"] : []) {
  const buffer = new ArrayBuffer(99, { maxByteLength: 200 });
  log(await promisify(zlib[name])(buffer).catch(error => error.message));
}
