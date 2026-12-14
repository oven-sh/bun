// The name of an encoding is a text that the build works out.
function encode(bytes, n) {
  return bytes.toString("base" + n);
}
console.log(encode(Buffer.from("hello"), 64));
