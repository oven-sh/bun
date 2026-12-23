// Nothing but the format of the two streams keeps Brotli here.
const text = "brotli of streams ".repeat(3000);
const packed = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("brotli" as any))).bytes();
const unpacked = await new Response(
  new Blob([packed]).stream().pipeThrough(new DecompressionStream("brotli" as any)),
).text();
console.log("brotli", packed.length < text.length, unpacked === text);
