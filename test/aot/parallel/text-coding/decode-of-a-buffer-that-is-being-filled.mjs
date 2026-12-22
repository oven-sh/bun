// Bytes that fs.read is filling decode to at most a code unit per byte. Compiled code has its own decoder in loops.
import { closeSync, mkdtempSync, openSync, read, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const decoder = new TextDecoder();
function longestUntilFilled(bytes) {
  let longest = 0;
  for (let i = 0; i < 100 && bytes[bytes.length - 1] !== 0; i++) {
    longest = Math.max(longest, decoder.decode(bytes).length);
  }
  return longest;
}

const buffer = new Uint8Array(1 << 20);
const bytes = buffer.subarray(-90_000);
const directory = mkdtempSync(join(tmpdir(), "decode-"));
let fd;
try {
  fd = openSync(join(directory, "zeros"), "w+");
  writeSync(fd, buffer);
  for (const character of ["\xe9", "\u6f22"]) {
    const text = Buffer.alloc(bytes.length, character);
    let longest = 0;
    for (let i = 0; i < 30; i++) {
      bytes.set(text);
      const filled = new Promise((resolve, reject) => {
        read(fd, buffer, 0, buffer.length, 0, error => (error ? reject(error) : resolve()));
      });
      longest = Math.max(longest, longestUntilFilled(bytes));
      await filled;
    }
    console.log(longest <= bytes.length);
  }
} finally {
  if (fd !== undefined) closeSync(fd);
  rmSync(directory, { recursive: true });
}
