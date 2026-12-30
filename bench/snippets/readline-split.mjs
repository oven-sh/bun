// Line splitting of a non-terminal readline.Interface: rl.write(chunk) with a "line" listener.
// Each case is a cycle of chunks. The line buffer does not grow from one cycle to the next.
import readline from "node:readline";
import { PassThrough } from "node:stream";
import { bench, group, run } from "../runner.mjs";

const K = 64 * 1024;

// Cut `text` into chunks of `size` characters. The round trip through a Buffer makes each chunk a flat string,
// as a stream decoder does, and `encoding` selects 8-bit ("latin1") or 16-bit ("utf16le") storage.
function chunksOf(text, size, encoding) {
  const width = encoding === "utf16le" ? 2 : 1;
  const bytes = Buffer.from(text, encoding);
  const chunks = [];
  for (let at = 0; at < bytes.length; at += size * width) {
    chunks.push(bytes.toString(encoding, at, at + size * width));
  }
  return chunks;
}

const lines = (line, count) => line.repeat(count);

// One small chunk per write: `count` lines of three characters, then the start of the next line if `unfinished`.
// An unfinished line stays in the line buffer and the next write completes it.
const small = {};
for (const count of [1, 2, 3, 4]) {
  for (const ending of ["\n", "\r\n"]) {
    for (const unfinished of ["", "xy"]) {
      const label = `${count} x ${JSON.stringify("abc" + ending)}${unfinished && " + 'xy'"}`;
      small[label] = [lines("abc" + ending, count) + unfinished];
    }
  }
}

const cases = {
  "small writes": {
    ...small,
    "16-bit '日本語\\n'": ["日本語\n"],
    "1 character per write": [..."key0000000\n"],
    "4 characters per write": ["key0", "0000", "00\nk", "ey00", "0000", "0\n"],
  },
  "64 KiB chunks, 10-character lines": {
    "\\n": chunksOf(lines("key0000000\n", 8 * K), K, "latin1"),
    "\\r\\n": chunksOf(lines("key0000000\r\n", 8 * K), K, "latin1"),
    "\\r": chunksOf(lines("key0000000\r", 8 * K), K, "latin1"),
    "\\n, \\r\\n and \\r": chunksOf(lines("key0000000\nkey0000000\r\nkey0000000\r", 4 * K), K, "latin1"),
    "empty lines": chunksOf(lines("\n", K), K, "latin1"),
    "16-bit \\n": chunksOf(lines("k€y0000000\n", 8 * K), K, "utf16le"),
    "16-bit \\r\\n": chunksOf(lines("k€y0000000\r\n", 8 * K), K, "utf16le"),
    "16-bit \\u2028": chunksOf(lines("key0000000\u2028", 8 * K), K, "utf16le"),
    "16-bit, all five line endings": chunksOf(
      lines("k€y0000000\nkey0000000\r\nkey0000000\rkey0000000\u2028key0000000\u2029", 2 * K),
      K,
      "utf16le",
    ),
  },
  "64 KiB chunks, long lines": {
    "100 characters": chunksOf(lines("x".repeat(99) + "\n", 8 * 1024), K, "latin1"),
    "4 KB": chunksOf(lines("x".repeat(4095) + "\n", 256), K, "latin1"),
    "4 KB, \\r\\n": chunksOf(lines("x".repeat(4094) + "\r\n", 256), K, "latin1"),
    "10 KB": chunksOf(lines("x".repeat(9999) + "\n", 128), K, "latin1"),
    "16-bit 4 KB": chunksOf(lines("€".repeat(4095) + "\n", 256), K, "utf16le"),
    "16-bit 10 KB": chunksOf(lines("€".repeat(9999) + "\n", 128), K, "utf16le"),
  },
  "chunks with no or one line ending": {
    "16 characters, no line ending": [...Array(15).fill("abcdefghijklmnop"), "\n"],
    "64 KiB, no line ending": [...chunksOf("a".repeat(15 * K), K, "latin1"), "\n"],
    "16-bit 64 KiB, no line ending": [...chunksOf("日".repeat(15 * K), K, "utf16le"), "\n"],
    "64 KiB, a line ending at each end": chunksOf("a\n" + "x".repeat(K - 4) + "y\n", K, "latin1"),
    "16-bit 64 KiB, a line ending at each end": chunksOf("日\n" + "日".repeat(K - 4) + "y\n", K, "utf16le"),
    "64 KiB, one line ending then an unfinished line": [...chunksOf("a\n" + "x".repeat(K - 2), K, "latin1"), "y\n"],
    "16-bit 64 KiB, one line ending then an unfinished line": [
      ...chunksOf("日\n" + "日".repeat(K - 2), K, "utf16le"),
      "y\n",
    ],
  },
};

let count = 0;
for (const [name, benches] of Object.entries(cases)) {
  group(name, () => {
    for (const [label, chunks] of Object.entries(benches)) {
      const rl = readline.createInterface({ input: new PassThrough(), crlfDelay: Infinity });
      rl.on("line", () => {
        count++;
      });
      bench(label, () => {
        for (let i = 0; i < chunks.length; i++) rl.write(chunks[i]);
      });
    }
  });
}

await run();
