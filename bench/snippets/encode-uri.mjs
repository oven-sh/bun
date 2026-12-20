// encodeURIComponent, encodeURI and escape of short and long strings, held in 8 bits and in 16 bits,
// that need no escape, a few, or one for each character.
import { bench, group, run } from "../runner.mjs";

const heldIn16Bits = text => Buffer.from(text, "utf16le").toString("utf16le");

const inputs = {
  "6 chars, plain": "photos",
  "28 chars, plain": "my-bucket-2026-10-16-cat.jpg",
  "26 chars, 7 escapes": "my file (1) \u00e9+copy&x=1.jpg",
  "1 KB, plain": Buffer.alloc(1024, "abcdefgh").toString(),
  "1 KB, one escape at the end": Buffer.alloc(1023, "abcdefgh").toString() + " ",
  "1 KB, every 4th escaped": Buffer.alloc(1024, "abc ").toString(),
  "1 KB, all escaped": Buffer.alloc(1024, " ").toString(),
  "28 chars, plain, 16-bit": heldIn16Bits("my-bucket-2026-10-16-cat.jpg"),
  "12 chars, Cyrillic": "\u0444\u043e\u0442\u043e-\u043a\u043e\u0442.jpg",
  "1 KB, Cyrillic and spaces": "\u0444\u043e\u0442\u043e \u043a\u043e\u0442\u0430 ".repeat(103),
  "1 KB, emoji": "\u{1F600}".repeat(512),
};

for (const [name, encode] of Object.entries({ encodeURIComponent, encodeURI, escape })) {
  group(name, () => {
    for (const [label, input] of Object.entries(inputs)) {
      bench(label, () => encode(input));
    }
  });
}

await run();
