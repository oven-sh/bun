// Each stream is handed a format that zlib packs. Brotli and zstd are other formats of the same two classes.
const text = "compression streams ".repeat(2000);
const packed = (stream: CompressionStream) => new Response(new Blob([text]).stream().pipeThrough(stream)).bytes();
const unpacked = (stream: DecompressionStream, bytes: Uint8Array<ArrayBuffer>) =>
  new Response(new Blob([bytes]).stream().pipeThrough(stream)).text();

const gzip = await packed(new CompressionStream("gzip"));
console.log("gzip", gzip[0], gzip[1], (await unpacked(new DecompressionStream("gzip"), gzip)) === text);
const deflate = await packed(new CompressionStream("deflate"));
console.log("deflate", deflate[0], (await unpacked(new DecompressionStream("deflate"), deflate)) === text);
const raw = await packed(new CompressionStream("deflate-raw"));
console.log("deflate-raw", (await unpacked(new DecompressionStream("deflate-raw"), raw)) === text);
console.log(raw.length < deflate.length, deflate.length < gzip.length);
