// Nothing but the format of the stream keeps the zstd compressor here.
const text = "zstd of streams ".repeat(3000);
const packed = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("zstd" as any))).bytes();
const unpacked = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("zstd" as any))).text();
console.log("zstd", packed.length < text.length, unpacked === text);
