// Texts that are read in place, written in place, or handed over by the stack of texts.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";

const path = tmpdir() + "/bun-static-long-texts-" + process.pid;
const digest = text => text.length + " " + createHash("md5").update(Buffer.from(text, "utf16le")).digest("hex");
const ends = [[], [0], [0xc3, 0xa9], [0xef, 0xbb, 0xbf], [0xf0, 0x9f, 0x98, 0x80], [0xe3, 0x81], [0x80], [0xff]];
for (const size of [0, 12, 15, 16, 767, 769, 8176, 8200, 65536, 65537, 700001])
  for (const end of ends) {
    const [plain, odd] = [Buffer.from("abcdefg".repeat(size).slice(0, size)), Buffer.from(end)];
    for (const bytes of [Buffer.concat([plain, odd]), Buffer.concat([odd, plain])]) {
      fs.writeFileSync(path, bytes);
      const text = fs.readFileSync(path, "utf8");
      const same = fs.readFileSync(path).equals(bytes);
      fs.writeFileSync(path, text.slice(1));
      fs.appendFileSync(path, text + text);
      console.log(digest(text), same, digest(await fs.promises.readFile(path, { encoding: "utf-8" })));
    }
  }
// Sums of any depth, with a piece that is not ASCII in any place, and pieces that have grown since.
const long = "0123456".repeat(1e4 + process.argv.length);
for (const odd of ["", "!", "é", "あ", "\ud83d"])
  for (let count = 1; count < 12; count++) {
    let [left, right] = [odd, odd];
    for (let n = 0; n < count; n++) [left, right] = [left + long.slice(n), long.slice(n) + right];
    const grown = left + "?";
    for (const text of [left, right, left + right, grown + "\n", left + "\n", left.slice(1)]) {
      fs.writeFileSync(path, text);
      fs.appendFileSync(path, text, count & 1 ? "utf8" : "hex");
      console.log(digest(fs.readFileSync(path, "latin1")));
    }
  }
// More than a pipe takes at once.
for (const end of ["", "é", "あ"]) {
  console.log(long.repeat(8), end);
  console.log(end + long.repeat(8));
}
fs.unlinkSync(path);
for (const other of [path, "/", "/dev/null", "/proc/sys/kernel/ostype"])
  try {
    console.log(fs.readFileSync(other, "utf8"));
  } catch (error) {
    console.log(error.code, error.syscall);
  }
try {
  fs.writeFileSync("/dev/full", "x".repeat(1e5));
} catch (error) {
  console.log(error.code, error.syscall);
}

// The text below on the stack has to stay, whichever of them is wide.
const lines = (unit, count) => Array.from({ length: count }, (_, n) => n + unit.repeat(90)).join();
for (const outer of ["a", "あ"])
  for (const inner of ["é", "い"]) {
    await new Promise(resolve => setTimeout(resolve, 60));
    console.log(digest((lines(outer, 999) + "-b-c").replace(/-/g, () => lines(inner, 7001))));
  }
