import fs from "node:fs";
import { checkpoint, show } from "./common.js";

const countOpen = () => fs.readdirSync("/proc/self/fd").length;
const digest = text => [text.length, Bun.hash.crc32(Buffer.from(text, "utf16le"))].join(":");
const both = path =>
  show(
    () => fs.readFileSync(path, "utf8"),
    () => fs.readFileSync(path),
  );

checkpoint();
const faults = ["", "ff", "80", "c3", "e697", "f09f98", "c0af", "eda080", "f4908080", "efbbbf", "00"];
for (const letter of ["a", "é", "日", "😀", "abcdefgh日"])
  for (const count of [0, 1, 7, 8, 15, 16, 400, 5000, 40000]) {
    const [text, digests] = [Buffer.from(letter.repeat(count)), []];
    for (const fault of faults.map(hex => Buffer.from(hex, "hex")))
      for (const pieces of [
        [fault, text],
        [text, fault],
        [text, fault, text],
      ]) {
        const bytes = Buffer.concat(pieces);
        fs.writeFileSync("file", bytes);
        digests.push(digest(fs.readFileSync("file", "utf8")), fs.readFileSync("file").equals(bytes));
      }
    console.log(letter, count, digest(digests.join()));
  }

fs.writeFileSync("empty", "");
fs.writeFileSync("sparse", "");
fs.truncateSync("sparse", 20);
fs.writeFileSync("locked", "a", { mode: 0 });
fs.symlinkSync("loop", "loop");
fs.symlinkSync("missing", "dangling");
const before = countOpen();
for (const path of [
  "empty",
  "sparse",
  "locked",
  "loop",
  "dangling",
  "missing",
  "./a/../missing",
  "empty/below",
  "empty/",
  ".",
])
  both(path);
for (const path of ["/dev/null", "/proc/sys/kernel/ostype", "/proc/self/mem", Bun.pathToFileURL("missing")]) both(path);
console.log(countOpen() <= before);

// Its writer is gone once it has been opened and closed.
Bun.spawnSync(["mkfifo", "fifo"]);
const writer = Bun.spawn(["sh", "-c", "echo once > fifo"]);
show(() => fs.readFileSync("fifo", "utf8"));
console.log(await writer.exited);
