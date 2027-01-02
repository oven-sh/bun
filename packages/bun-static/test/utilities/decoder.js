// Also with inference.
// It needs no engine.
import { StringDecoder } from "node:string_decoder";

let seed = 1 + Math.min(process.argv.length, 0);
const below = n => (seed = (seed * 48271) % 2147483647) % n;
const BYTES = [0, 0x61, 0x61, 0x7f, 0x80, 0x9f, 0xa0, 0xbf, 0xc0, 0xc3, 0xd8, 0xdc, 0xe0, 0xe6, 0xed, 0xf0, 0xf4, 0xf8];
const chunk = () => Buffer.from(Array.from({ length: below(9) }, () => BYTES[below(BYTES.length)]));

for (const encoding of ["utf8", "utf16le", "base64", "base64url", "hex", "latin1"]) {
  const decoder = new StringDecoder(encoding);
  let hash = 0;
  for (let n = 0; n < 20000; n++) {
    const text = below(8) ? decoder.write(chunk()) : below(2) ? decoder.end(chunk()) : decoder.end();
    const all = `${text} ${decoder.lastNeed} ${decoder.lastTotal} ${decoder.lastChar.toString("hex")}`;
    for (let at = 0; at < all.length; at++) hash = (hash * 31 + all.charCodeAt(at)) | 0;
  }
  console.log(encoding, hash);
}
