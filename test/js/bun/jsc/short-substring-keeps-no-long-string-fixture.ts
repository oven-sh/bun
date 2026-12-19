// Each case keeps one piece of each of `count` texts of `size` characters and nothing else of them. It prints which part
// of the bytes of the texts is in use after a collection for as long as the pieces are: about 1 where each piece keeps its text.
import path from "node:path";

const count = 200;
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

// The pieces are the elements of an array that stays to the end, and of nothing else. Memory that a collection after the
// next one would free, such as machine code that is no longer run, is then no part of what a case measures.
const kept: string[] = [];
function keepPieces(width: string, name: string, length: number) {
  const flat = widths[width];
  const make = makers[name];
  if (name.endsWith(", compiled")) {
    const text = flat(textOf(length, 0));
    for (let i = 0; i < 100_000; i++) make(text, 3 + (i % 10));
  }
  for (let i = 0; i < count; i++) {
    const piece = make(flat(textOf(length, i)), length);
    if (piece !== pieceOf(length)) throw new Error(`${name}: ${JSON.stringify(piece)} is not the piece`);
    kept.push(piece);
  }
}

function partOfTextsKept(width: string, name: string, length: number) {
  Bun.gc(true);
  const before = process.memoryUsage().external;
  keepPieces(width, name, length);
  Bun.gc(true);
  return (process.memoryUsage().external - before) / (count * size * (width === "8-bit" ? 1 : 2));
}

const results: Record<string, number> = {};
for (const width of Object.keys(widths)) {
  for (const name of Object.keys(makers)) {
    for (const length of [5, 12]) results[`${name} of ${length} of ${width}`] = partOfTextsKept(width, name, length);
  }
  // A piece of 13 characters or more is a view of its text, as it is in V8. This is the number that kept texts give.
  results[`slice of 13 of ${width}`] = partOfTextsKept(width, "slice", 13);
}
console.log(JSON.stringify(results));
