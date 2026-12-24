import { StringDecoder } from "node:string_decoder";

class Decoder extends StringDecoder {}
function decode(encoding, method, size, offset) {
  const decoder = new Decoder(encoding);
  decoder.write(Buffer.of(0xe3));
  try {
    const text = decoder[method](Buffer.alloc(size, "a"), offset);
    console.log(text.length, text.charCodeAt(0));
  } catch (error) {
    console.log(error.name, error.code);
  }
}
decode("hex", "write", 2 ** 30 + 2);
decode("utf8", "text", 2 ** 31, 2 ** 31 - 9);
// With the replacement character, it is too long to be flattened.
decode("utf8", "write", 2 ** 31 - 2);
console.log(new StringDecoder("utf16le").write(new Float64Array(2 ** 28 - 1)).length);
