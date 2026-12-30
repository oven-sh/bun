// Calls on files wait for a thread, while the objects that have their paths, texts and buffers go to the attic.
import { execFileSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { open, readFile, rename, stat, writeFile } from "node:fs/promises";

const [seed, rounds, longest = 3000, pause = 1] = process.argv.slice(2).map(Number);
let state = seed;
const below = n => (state = (state * 48271) % 2147483647) % n;
const directory = mkdtempSync("calls");
const pipe = directory + "/pipe";
execFileSync("mkfifo", [pipe]);

function newText(length) {
  const word = below(1e6) + ["a", "é", "→", "😀"][below(4)];
  return Buffer.from(word.repeat(1 + length / 7)).toString();
}
function hashOf(text, hash = 0) {
  for (let n = 0; n < text.length; n++) hash = (Math.imul(hash, 31) + text.charCodeAt(n)) | 0;
  return hash;
}
const calls = [
  file => readFile(file.path, "utf8"),
  file => readFile(file.path).then(String),
  file => stat(file.path).then(status => status.size),
  file => writeFile(file.path, file.next.text),
  file => writeFile(file.path, file.next.bytes),
  file => rename(file.path, (file.path = file.next.path)),
  file => file.handle.read(file.next.bytes, 0, file.next.bytes.length, 0).then(result => result.bytesRead),
];
async function idle() {
  for (let n = 0; n < 30; n++) await new Promise(resolve => setTimeout(resolve, pause));
}

writeFileSync(directory + "/shared", newText(5000));
const handle = await open(directory + "/shared");
for (let round = 0; round < rounds; round++) {
  // More than the queue keeps whole.
  const files = Array.from({ length: 400 }, (_, n) => {
    const length = n % 50 ? below(300) : longest;
    const [path, other] = ["old", "new"].map(name => [directory, "/", name, n].join(""));
    writeFileSync(path, newText(length));
    return { path, handle, next: { path: other, text: newText(length), bytes: Buffer.from(newText(below(9000))) } };
  });
  await idle();
  // These take all threads, until the pipe has a writer.
  const readers = Array.from({ length: 40 }, () => open(pipe));
  await idle();
  let left = files.length;
  const results = files.map(file => calls[below(calls.length)](file).finally(() => left--));
  await idle();
  console.error(left, "waiting");
  const writer = openSync(pipe, "r+");
  for (const reader of readers) await (await reader).close();
  closeSync(writer);

  let hash = 0;
  for (const [n, result] of (await Promise.all(results)).entries())
    hash = hashOf(result + readFileSync(files[n].path, "utf8") + files[n].next.text + files[n].next.bytes, hash);
  console.log(hash);
}
await handle.close();
rmSync(directory, { recursive: true });
