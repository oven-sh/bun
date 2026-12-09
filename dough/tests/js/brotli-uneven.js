// The room runs out in the middle of the last command.
const { createHash } = require("crypto");
const zlib = require("zlib");

const noise = createHash("shake128", { outputLength: 70000 }).update("a").digest();
for (const rest of [Buffer.alloc(3000000, 7), Buffer.alloc(3000000, noise)]) {
  const all = Buffer.concat([noise, rest]);
  const packed = zlib.brotliCompressSync(all, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
  console.log(zlib.brotliDecompressSync(packed).equals(all));
  zlib.brotliDecompress(packed, (error, result) => console.log(error, result.equals(all)));
}
