// Each case keeps one piece of each of `count` texts of `size` characters and nothing else of them. It prints how much
// memory outside the heap is still in use after a collection: `count * size` bytes or more where each piece keeps its text.
import path from "node:path";

const count = 1000;
const size = 8192;
const filler = Buffer.alloc(size, "x").toString();

const widths: Record<string, (text: string) => string> = {
  "8-bit": text => Buffer.from(text, "latin1").toString("latin1"),
  "16-bit": text => Buffer.from("\u0416" + text.slice(1), "utf16le").toString("utf16le"),
};

// "#,", the piece, ",", a number that no other text has, a filler, "/", and the piece again.
const pieceOf = (length: number) => "abcdefghijklmnopqrstuvwxyz".slice(0, length);
function textOf(length: number, i: number) {
  const head = "#," + pieceOf(length) + "," + i + "/";
  const tail = "/" + pieceOf(length);
  return head + filler.slice(0, size - head.length - tail.length) + tail;
}

const slice = (text: string, length: number) => text.slice(2, 2 + length);
const makers: Record<string, (text: string, length: number) => string> = {
  "slice": slice,
  "slice, compiled": slice,
  "substring": (text, length) => text.substring(2, 2 + length),
  "exec, group": text => /,([a-z]+),/.exec(text)![1],
  "match, global": text => text.match(/[a-z]{3,}/g)![0],
  "split": text => text.split(",", 2)[1],
  "replace with a function": text => {
    let piece = "";
    text.replace(/,([a-z]+),/, (match, group) => ((piece = group), match));
    return piece;
  },
  "path.basename": text => path.basename(text),
};

function megabytesKept(width: string, name: string, length: number) {
  const flat = widths[width];
  const make = makers[name];
  if (name.endsWith(", compiled")) {
    const text = flat(textOf(length, 0));
    for (let i = 0; i < 200_000; i++) make(text, length);
  }
  Bun.gc(true);
  const before = process.memoryUsage().external;
  const kept: string[] = [];
  for (let i = 0; i < count; i++) kept.push(make(flat(textOf(length, i)), length));
  Bun.gc(true);
  Bun.gc(true);
  const megabytes = (process.memoryUsage().external - before) / (1024 * 1024);
  for (const piece of kept) {
    if (piece !== pieceOf(length)) throw new Error(`${name}: ${JSON.stringify(piece)} is not the piece`);
  }
  return megabytes;
}

const results: Record<string, number> = {};
for (const width of Object.keys(widths)) {
  for (const name of Object.keys(makers)) {
    for (const length of [5, 12]) results[`${name} of ${length} of ${width}`] = megabytesKept(width, name, length);
  }
  // A piece of 13 characters or more is a view of its text, as it is in V8. This is the number that kept texts give.
  results[`slice of 13 of ${width}`] = megabytesKept(width, "slice", 13);
}
console.log(JSON.stringify(results));
