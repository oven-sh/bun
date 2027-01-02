// A Bun.file keeps the size that was asked for, until the program writes to it.
import fs from "node:fs";
import { tmpdir } from "node:os";

const directory = fs.mkdtempSync(tmpdir() + "/sizes-");
const path = directory + "/a";
async function step(file, n) {
  if (n === 0) return file.size;
  if (n === 1) return await file.exists();
  if (n === 2) fs.appendFileSync(path, "a");
  if (n === 3) fs.rmSync(path, { force: true });
  if (n === 4) await Bun.write(file, "by function");
  if (n === 5) await file.write("by its own method");
  if (n === 6) {
    const writer = file.writer();
    writer.write("by a writer that it has made");
    await writer.end();
  }
  if (n === 7) await Bun.write(path, "by path");
  return "-";
}
for (let steps = 0; steps < 8 ** 3; steps++) {
  fs.writeFileSync(path, "abc");
  const [file, results] = [Bun.file(path), []];
  for (const n of [steps >> 6, (steps >> 3) & 7, steps & 7, 0, 1]) results.push(await step(file, n));
  console.log(steps.toString(8), results.join());
}
fs.rmSync(directory, { recursive: true });
