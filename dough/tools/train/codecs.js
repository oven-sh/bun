// Compression, both ways, of the kinds of data that are met
const fs = require("node:fs"), path = require("node:path"), util = require("node:util"), zlib = require("node:zlib");
const { buffer } = require("node:stream/consumers");
const { rounds } = require("./common.js");

const root = path.join(__dirname, "../.."), read = name => fs.readFileSync(path.join(root, name));
let state = 7;
const random = below => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 8) % below;
const times = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const source = read("engine/interp.ts"), prose = read("LANGUAGE.md"), noise = Buffer.from(times(60000, () => random(256)));
const records = Buffer.from(JSON.stringify(times(900, i => ({ id: i, name: "n" + random(5000), tags: times(random(4), () => "t" + random(40)), at: random(1e7) / 100 }))));
const page = Buffer.from(times(500, i => `<li class="c${random(9)}"><a href="/p/${i}">${prose.toString("latin1", 40 * i, 40 * i + random(90))}</a></li>\n`).join(""));
const table = Buffer.from(times(9000, () => `${random(1e6)};${random(300)}\n`).join("")), samples = Buffer.from(new Int16Array(times(40000, i => 900 * Math.sin(i / 37) + random(20))).buffer);
const all = [source, prose, records, page, table, samples, noise, Buffer.from(noise.toString("base64")), Buffer.alloc(50000, "abc"), Buffer.alloc(30000)];
const inputs = [...all, ...all.map(it => it.subarray(0, 3000)), ...all.map(it => it.subarray(0, 200)), ...all.map(it => it.subarray(0, 20000))];
const sources = fs.readdirSync(path.join(root, "lib")).map(name => (name.endsWith(".ts") ? read("lib/" + name) : records));
const long = Buffer.concat([...sources, page, table]);
const library = "libdeflate";
const short = all.flatMap(it => [it.subarray(500, 520), it.subarray(500, 1200), it.subarray(500, 2500)]);
const dictionary = prose.subarray(0, 4000);
const { BROTLI_PARAM_QUALITY: quality, BROTLI_PARAM_LGWIN: window } = zlib.constants;
const { ZSTD_c_compressionLevel: level, ZSTD_c_checksumFlag: checks } = zlib.constants;
const packed = inputs.map(it => ({
  gzip: [1, 6, 9].map(level => zlib.gzipSync(it, { level })),
  brotli: [1, 5, 9, 11].map(q => zlib.brotliCompressSync(it, { params: { [quality]: q } })),
  zstd: [1, 3, 9, 19].map(l => zlib.zstdCompressSync(it, { params: { [level]: l } })),
}));

function atOnce(i) {
  for (const [k, it] of inputs.entries()) {
    for (const one of packed[k].gzip) zlib.gunzipSync(one), Bun.gunzipSync(one);
    for (const one of packed[k].brotli) zlib.brotliDecompressSync(one);
    for (const one of packed[k].zstd) zlib.zstdDecompressSync(one), Bun.zstdDecompressSync(one);
    zlib.gzipSync(it), zlib.inflateRawSync(zlib.deflateRawSync(it, { level: 1 + (i % 9) })), zlib.inflateSync(zlib.deflateSync(it, { level: 1 }));
    Bun.gzipSync(it), Bun.inflateSync(Bun.deflateSync(it, { level: 1 + (i % 9) })), zlib.crc32(it);
    zlib.brotliCompressSync(it, { params: { [quality]: i % 10 } }), zlib.brotliCompressSync(it, { params: { [quality]: 4 } });
    zlib.zstdCompressSync(it), Bun.zstdCompressSync(it, { level: 1 + (i % 8) });
  }
}

function allLevels(it, i) {
  for (const level of [0, 1, 2, 4, 6, 8, 9]) zlib.gunzipSync(zlib.gzipSync(it, { level }));
  for (const level of [1, 5, 6, 9, 10 + (i % 3)]) Bun.gunzipSync(Bun.gzipSync(it, { level, library }), { library });
  for (const q of [0, 1, 2, 5, 6, 9, 10 + (i & 1)]) zlib.brotliDecompressSync(zlib.brotliCompressSync(it, { params: { [quality]: q } }));
  for (const level of [1, 2, 3, 5, 9 + (i % 7), 16 + (i % 7)]) Bun.zstdDecompressSync(Bun.zstdCompressSync(it, { level }));
}

function unusual(i) {
  const it = inputs[i % inputs.length], params = { [level]: (i % 12) - 3, [checks]: i & 1 };
  zlib.inflateSync(zlib.deflateSync(it, { strategy: 1 + (i & 3), windowBits: 9 + (i % 7), memLevel: 1 + (i % 9) }));
  zlib.inflateSync(zlib.deflateSync(it, { dictionary, level: 1 + (i % 9) }), { dictionary });
  zlib.brotliDecompressSync(zlib.brotliCompressSync(it, { dictionary, params: { [quality]: i % 10 } }), { dictionary });
  zlib.brotliDecompressSync(zlib.brotliCompressSync(it, { params: { [quality]: i % 10, [window]: 10 + (i % 8) } }));
  zlib.zstdDecompressSync(zlib.zstdCompressSync(it, { dictionary, params }), { dictionary });
}

function atLength(i) {
  zlib.gunzipSync(zlib.gzipSync(long, { level: [1, 6, 9][i] })), Bun.gunzipSync(Bun.gzipSync(long, { library }));
  zlib.brotliDecompressSync(zlib.brotliCompressSync(long, { params: { [quality]: [1, 4, 5][i] } }));
  Bun.zstdDecompressSync(Bun.zstdCompressSync(long, { level: [1, 3, 7][i] }));
}

const inPieces = (it, size) => new ReadableStream({ start(to) { for (let at = 0; at < it.length; at += size) to.enqueue(it.subarray(at, at + size)); to.close(); } });
async function inTurns(i) {
  const k = i % all.length, it = all[k], through = (stream, what) => (stream.end(what), buffer(stream));
  await Promise.all([
    through(zlib.createGzip(), it), through(zlib.createGunzip(), packed[k].gzip[1]), through(zlib.createBrotliDecompress(), packed[k].brotli[i & 3]),
    through(zlib.createBrotliCompress({ params: { [quality]: 5 } }), it), through(zlib.createZstdCompress(), it), through(zlib.createZstdDecompress(), packed[k].zstd[i & 3]),
    util.promisify(zlib.gzip)(it), util.promisify(zlib.unzip)(packed[k].gzip[0]), Bun.zstdCompress(it), Bun.zstdDecompress(packed[k].zstd[1]),
  ]);
  for (const format of ["gzip", "deflate-raw", "brotli", "zstd"])
    await new Response(inPieces(it.subarray(0, 40000), 9000).pipeThrough(new CompressionStream(format)).pipeThrough(new DecompressionStream(format))).bytes();
}

rounds(40, inTurns)
  .then(() => rounds(60, i => short.forEach(it => allLevels(it, i))))
  .then(() => rounds(7, i => inputs.slice(30).forEach(it => allLevels(it, i))))
  .then(() => rounds(120, unusual))
  .then(() => rounds(3, atLength))
  .then(() => rounds(10, atOnce));
