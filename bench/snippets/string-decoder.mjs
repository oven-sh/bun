import { StringDecoder } from "string_decoder";
import { bench, run } from "../runner.mjs";

var short = Buffer.from("Hello World!");
var shortUTF16 = Buffer.from("Hello World 💕💕💕");
var long = Buffer.from("Hello World!".repeat(1024));
var longUTF16 = Buffer.from("Hello World 💕💕💕".repeat(1024));
bench(`${short.length} ascii`, () => {
  var decoder = new StringDecoder();
  decoder.write(short);
});

bench(`${short.length} utf8`, () => {
  var decoder = new StringDecoder();
  decoder.write(shortUTF16);
});

bench(`${long.length} ascii`, () => {
  var decoder = new StringDecoder();
  decoder.write(long);
});

bench(`${longUTF16.length} utf8`, () => {
  var decoder = new StringDecoder();
  decoder.write(longUTF16);
});

// A stream: characters are cut in two by the chunks, and each result is read.
for (const [name, encoding, fill] of [
  ["ascii", "utf8", Buffer.from("Hello World!")],
  ["latin1", "utf8", Buffer.from("déjà vu, café ")],
  ["japanese", "utf8", Buffer.from("吾輩は猫である。")],
  ["one invalid byte", "utf8", Buffer.concat([Buffer.of(0xff), Buffer.alloc(60_000, "猫")])],
  ["windows-1252", "utf8", Buffer.from("café " + "Hello World! ".repeat(10), "latin1")],
  ["emoji", "utf16le", Buffer.from("Hello 💕", "utf16le")],
  ["bytes", "base64", short],
  ["bytes", "hex", short],
]) {
  for (const size of [13, 1024, 65536]) {
    const bytes = Buffer.alloc(size * 6, fill);
    const chunks = Array.from({ length: 6 }, (_, i) => bytes.subarray(i * size, (i + 1) * size));
    const decoder = new StringDecoder(encoding);
    bench(`6 x ${size} ${name} as ${encoding}`, () => {
      let sum = 0;
      for (const chunk of chunks) sum += decoder.write(chunk).charCodeAt(2);
      return sum + decoder.end().length;
    });
  }
}

await run();
