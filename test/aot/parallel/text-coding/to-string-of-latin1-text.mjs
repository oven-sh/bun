// A text of UTF-8 without a character above U+00FF takes one byte a character, however its bytes become a string. Compiled code has its own decoder in loops.
import { estimateShallowMemoryUsageOf } from "bun:jsc";

const isNarrow = text => estimateShallowMemoryUsageOf(text) < 1.5 * text.length;
function decode(bytes) {
  return bytes.toString();
}
function decodeUTF8(bytes) {
  return bytes.toString("utf8");
}
function decodeFrom(bytes, start) {
  return bytes.toString("utf-8", start);
}
function check(name, text) {
  const bytes = Buffer.from(text);
  const decoded = [
    decode(bytes),
    decodeUTF8(bytes),
    decodeFrom(bytes, 0),
    bytes.toString(),
    bytes.utf8Slice(),
    new TextDecoder().decode(bytes),
  ];
  const narrow = decoded.filter(isNarrow).length;
  console.log(
    name,
    narrow,
    decoded.every(it => it === text),
  );
}
for (let turn = 0; turn < 3; turn++) {
  check("ascii", "cafe ".repeat(5000));
  check("latin1", "caf\u00e9 ".repeat(5000));
  check("the last of latin1", "\u00ff\u0080".repeat(5000));
  check("above latin1", "caf\u0113 ".repeat(5000));
  check("an emoji at the end", "caf\u00e9 ".repeat(5000) + "\u{1f600}");
}
for (let count = 0; count < 70; count++) {
  const text = "a".repeat(count) + "\u00e9";
  if (Buffer.from(text).toString() !== text || Buffer.from(text + "\u4e00").toString() !== text + "\u4e00")
    console.log("wrong", count);
}
console.log(
  JSON.stringify(Buffer.from([0xc3]).toString()),
  JSON.stringify(Buffer.from([0x61, 0xc3, 0xa9, 0xff]).toString()),
  Buffer.from("\u00e9\u00e8").toString("utf8", 2),
);
