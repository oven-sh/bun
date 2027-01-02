// Compression, with any options, in pieces, and of damaged data.

import zlib from "node:zlib";
import {
  bytes,
  call,
  chance,
  cut,
  damage,
  data,
  int,
  junk,
  log,
  main,
  odd,
  one,
  pick,
  pieces,
  rarely,
  some,
  steps,
  view,
  wait,
} from "./kit.js";

const FORMATS = [
  [
    ["gzip", (...a) => zlib.gzipSync(...a), (...a) => zlib.gzip(...a), o => zlib.createGzip(o)],
    ["gunzip", (...a) => zlib.gunzipSync(...a), (...a) => zlib.gunzip(...a), o => zlib.createGunzip(o)],
  ],
  [
    ["deflate", (...a) => zlib.deflateSync(...a), (...a) => zlib.deflate(...a), o => zlib.createDeflate(o)],
    ["inflate", (...a) => zlib.inflateSync(...a), (...a) => zlib.inflate(...a), o => zlib.createInflate(o)],
  ],
  [
    ["deflateRaw", (...a) => zlib.deflateRawSync(...a), (...a) => zlib.deflateRaw(...a), o => zlib.createDeflateRaw(o)],
    ["inflateRaw", (...a) => zlib.inflateRawSync(...a), (...a) => zlib.inflateRaw(...a), o => zlib.createInflateRaw(o)],
  ],
  [
    ["gzip", (...a) => zlib.gzipSync(...a), (...a) => zlib.gzip(...a), o => zlib.createGzip(o)],
    ["unzip", (...a) => zlib.unzipSync(...a), (...a) => zlib.unzip(...a), o => zlib.createUnzip(o)],
  ],
  [
    [
      "brotliCompress",
      (...a) => zlib.brotliCompressSync(...a),
      (...a) => zlib.brotliCompress(...a),
      o => zlib.createBrotliCompress(o),
    ],
    [
      "brotliDecompress",
      (...a) => zlib.brotliDecompressSync(...a),
      (...a) => zlib.brotliDecompress(...a),
      o => zlib.createBrotliDecompress(o),
    ],
  ],
  [
    [
      "zstdCompress",
      (...a) => zlib.zstdCompressSync(...a),
      (...a) => zlib.zstdCompress(...a),
      o => zlib.createZstdCompress(o),
    ],
    [
      "zstdDecompress",
      (...a) => zlib.zstdDecompressSync(...a),
      (...a) => zlib.zstdDecompress(...a),
      o => zlib.createZstdDecompress(o),
    ],
  ],
];
function optionsFor(name, isPacking) {
  const common = some(
    {
      chunkSize: odd(pick(640, 1000), 1),
      maxOutputLength: pick(1, 20, 5000),
      dictionary: view(Buffer.from("ab ab\nba")),
    },
    0.15,
  );
  if (name.startsWith("brotli"))
    return {
      ...common,
      params: isPacking ? { 1: int(7), ...some({ 0: int(3), 2: 10 + int(10), 5: 99 }) } : undefined,
      finishFlush: rarely(undefined, 1),
    };
  if (name.startsWith("zstd"))
    return {
      ...common,
      params: isPacking ? some({ 100: int(9) - 2, 201: 1, 200: 0 }) : undefined,
      pledgedSrcSize: rarely(undefined, 0, 2),
    };
  return {
    ...common,
    ...some(
      {
        level: odd(int(11) - 1, 10),
        windowBits: odd(9 + int(7), 0, 8, 16),
        memLevel: 1 + int(9),
        strategy: int(5),
        finishFlush: 2,
      },
      0.2,
    ),
  };
}
const spoil = b =>
  one([
    () => b,
    () => b,
    () => damage(b),
    () => b.subarray(0, int(b.length)),
    () => Buffer.concat([b, pick(b, Buffer.alloc(3), bytes(4))]),
  ]);
function apply([name, sync, back, create], input, isPacking) {
  const options = chance(0.4) ? [] : [optionsFor(name, isPacking)];
  return one({
    sync: () => call(`${name}Sync`, sync, junk(view(input)), ...options),
    back: () =>
      wait(
        name,
        (...a) => new Promise((resolve, reject) => back(...a, (error, b) => (error ? reject(error) : resolve(b)))),
        junk(view(input)),
        ...options,
      ),
    stream: () =>
      wait(
        `${name} stream`,
        (list, acts, o) =>
          new Promise((resolve, reject) => {
            const [s, out] = [create(o), []];
            s.on("data", b => out.push(b))
              .on("error", reject)
              .on("end", () => (log("written", s.bytesWritten), resolve(Buffer.concat(out))))
              .on("close", () => resolve());
            list.forEach((b, k) => (s.write(b), acts[k] && s[acts[k]]()));
            s.end();
          }),
        pieces(input),
        [rarely("", "flush", "destroy", "close"), rarely("", "flush")],
        ...options,
      ),
  });
}
async function through(list, transform) {
  const out = [];
  for await (const b of ReadableStream.from(list).pipeThrough(transform)) out.push(b);
  return Buffer.concat(out);
}
main(async () => {
  for (const _ of steps(4))
    await one([
      ...FORMATS.map(([pack, unpack]) => async () => {
        const b = await apply(pack, bytes(), true);
        if (b) await apply(unpack, spoil(b), false);
      }),
      () => call("crc32", (...a) => zlib.crc32(...a), ...cut(1, data(), pick(0, 5, 2 ** 32 - 1))),
      async (
        [pack, unpack] = pick(
          ["gzipSync", "gunzipSync"],
          ["deflateSync", "inflateSync"],
          ["zstdCompressSync", "zstdDecompressSync"],
          ["zstdCompress", "zstdDecompress"],
        ),
      ) => {
        const b = await wait(`Bun.${pack}`, Bun[pack], ...cut(1, data(), some({ level: 1 + int(9) })));
        if (b) await wait(`Bun.${unpack}`, Bun[unpack], view(spoil(Buffer.from(b))));
      },
      (k = pick(0, 1, 2, 4, 5)) =>
        wait(
          "DecompressionStream",
          (name, list) => through(list, new DecompressionStream(name)),
          ["gzip", "deflate", "deflate-raw", "", "brotli", "zstd"][k],
          pieces(spoil(FORMATS[k][0][1](bytes(int(999))))).map(b => junk(view(b))),
        ),
    ]);
});
