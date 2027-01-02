import crypto from "node:crypto";
import zlib from "node:zlib";
import { below, pick, report, text } from "../hosts/random.js";

const isWild = process.argv[3] === "wild";
const PAIRS = [
  "Gzip Gunzip",
  "Deflate Inflate",
  "DeflateRaw InflateRaw",
  "Gzip Unzip",
  "BrotliCompress BrotliDecompress",
  "ZstdCompress ZstdDecompress",
];
const atOnce = (stream, bytes) => stream._processChunk(bytes, stream._finishFlushFlag);
async function inPieces(stream, bytes) {
  const at = below(bytes.length + 1);
  (stream.write(bytes.subarray(0, at)), below(2) && stream.flush(), stream.end(bytes.subarray(at)));
  return Buffer.concat(await stream.toArray());
}
for (let i = 0; i < 300; i++) {
  const [Packer, Unpacker] = pick(...PAIRS)
    .split(" ")
    .map(name => zlib[name]);
  const input = Buffer.from(text(pick(3, 500), "a", "bcd", "é", "" + i));
  const odd = isWild ? [{ level: 10 }, { chunkSize: "1" }, { memLevel: Infinity }, { maxOutputLength: 5 }] : [];
  const options = pick(undefined, { level: below(10) }, { chunkSize: 64 }, { dictionary: Buffer.from("abcd") }, ...odd);
  try {
    const packed = await pick(atOnce, inPieces)(new Packer(options), input);
    if (!below(8)) packed[0]++;
    const output = await pick(atOnce, inPieces)(new Unpacker(options), packed.subarray(0, below(8) ? undefined : -3));
    console.log(Packer.name, zlib.crc32(packed), output.equals(input));
  } catch (error) {
    console.log("error", Packer.name, error.name, error.code, error.errno, error.message);
  }
  report("whole", () => [zlib.crc32(zlib.gzipSync(input)), zlib.inflateSync(zlib.deflateSync(input)).length]);
  console.log("later", await new Promise(resolve => zlib.deflate(input, (_, bytes) => resolve(zlib.crc32(bytes)))));
  zlib.createInflate();
}

for (const data of ["", "é".repeat(40 * process.argv.length), Buffer.from("abc")]) {
  const key = crypto.createSecretKey(data);
  key.export().fill(0);
  report("key", () => [key.type, key.symmetricKeySize, key.export(), key.asymmetricKeyType, Object.keys(key)]);
  report("class", () => [key instanceof crypto.KeyObject, key.constructor.name, String(key)]);
  report("hmac", () => crypto.createHmac("sha256", key).update("a").digest("hex"));
  for (const read of [crypto.createPrivateKey, crypto.createPublicKey]) report("pair", () => read(data));
  if (!isWild) continue;
  report("real", () => [key.export({ format: "jwk" }), key.equals(crypto.createSecretKey(data)), Bun.inspect(key)]);
  report("derived", () => Buffer.from(crypto.hkdfSync("sha1", key, "", "", 4)));
  report("refused", () => crypto.createPublicKey(key));
}
