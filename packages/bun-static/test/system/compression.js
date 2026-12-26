import { Readable } from "node:stream";
import { getSystemErrorMap, getSystemErrorMessage, getSystemErrorName, promisify } from "node:util";
import zlib from "node:zlib";
import { checkpoint, log } from "./common.js";

const text = n => Array.from({ length: n }, (_, i) => `line ${(i * i) % 1013} é`).join("\n");
const brief = bytes => [bytes.constructor.name, bytes.length, zlib.crc32(bytes)];
const attempt = f =>
  Promise.resolve()
    .then(f)
    .then(brief, e => [e.name, e.message, e.code, e.errno]);
async function through(stream, bytes, step) {
  const [pieces, out] = [[], []];
  for (let at = 0; at < bytes.length; at += step) pieces.push(bytes.subarray(at, at + step));
  for await (const chunk of Readable.from(pieces).pipe(stream)) out.push(chunk);
  return Buffer.concat(out);
}
const create = name => zlib[`create${name[0].toUpperCase()}${name.slice(1)}`]();

const pending = promisify(zlib.gzip)(text(50000));
checkpoint();
log(brief(await pending));
for (const pair of [
  "gzip gunzip",
  "gzip unzip",
  "deflate inflate",
  "deflateRaw inflateRaw",
  "brotliCompress brotliDecompress",
  "zstdCompress zstdDecompress",
])
  for (const input of ["", text(9), text(9000)]) {
    const [pack, unpack] = pair.split(" ");
    const packed = zlib[`${pack}Sync`](input);
    log(
      pair,
      brief(packed),
      brief(await promisify(zlib[pack])(input)),
      brief(zlib[`${unpack}Sync`](await through(create(pack), Buffer.from(input), 5000))),
    );
    for (const bytes of [
      packed,
      packed.subarray(0, -3),
      Buffer.concat([packed, packed]),
      Buffer.from("not compressed"),
    ])
      log(
        await attempt(() => zlib[`${unpack}Sync`](bytes)),
        await attempt(() => promisify(zlib[unpack])(bytes)),
        await attempt(() => through(create(unpack), bytes, 700)),
      );
  }

const dictionary = Buffer.from(text(20));
const packed = zlib.deflateSync(text(30), { dictionary, level: 9 });
log(brief(packed), brief(zlib.inflateSync(packed, { dictionary })), await attempt(() => zlib.inflateSync(packed)));
log(
  brief(
    zlib.gunzipSync(zlib.gzipSync(text(300), { level: 0 }).subarray(0, 99), {
      finishFlush: zlib.constants.Z_SYNC_FLUSH,
    }),
  ),
);
log(brief(zlib.gzipSync(new DataView(new ArrayBuffer(9), 2))), brief(zlib.gzipSync(new Uint16Array([1, 2, 3]))));
log(await attempt(() => zlib.gunzipSync(zlib.gzipSync(text(300)), { maxOutputLength: 10 })));
const stream = zlib.createDeflate();
stream.write("abc");
await new Promise(resolve => stream.params(1, 0, resolve));
log(brief(stream.read()), `${zlib.constants.Z_MAX_CHUNK}`);
for (let n = 0; n < 100; n++) zlib.createGzip();

for (const pair of [
  "gzipSync gunzipSync",
  "deflateSync inflateSync",
  "zstdCompressSync zstdDecompressSync",
  "zstdCompress zstdDecompress",
])
  for (const input of ["", text(9), text(40000)])
    for (const options of [
      undefined,
      { level: 1 },
      { level: 9, library: "zlib" },
      { level: 2, library: "libdeflate" },
    ]) {
      const [pack, unpack] = pair.split(" ");
      const packed = await Bun[pack](input, options);
      log(pair, brief(packed), brief(await Bun[unpack](packed, options)));
    }
log([...getSystemErrorMap()], getSystemErrorName(-2), getSystemErrorMessage(-13), getSystemErrorName(-9999));

if (process.env.ENGINE_AT) {
  const foreign = new Function("/* bun:jsc */ return Buffer.from('abc'.repeat(30000))")();
  log(
    brief(zlib.gzipSync(foreign)),
    brief(Bun.gzipSync(foreign.buffer)),
    brief(zlib.gunzipSync(await through(zlib.createGzip(), foreign, 50000))),
  );
  log(
    await attempt(() => Bun.gunzipSync("abc")),
    await attempt(() => zlib.zstdCompressSync("a", { pledgedSrcSize: -1 })),
  );
}
