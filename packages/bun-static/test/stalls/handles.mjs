// As calls.mjs, for the calls on a file that is open.
import { once } from "node:events";
import { createReadStream, createWriteStream, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";

(mkdirSync("slow"), writeFileSync("slow/file", "text"));
const handle = await open("slow/file", "r+");
const options = { fd: handle.fd, start: 0, autoClose: false };
const CALLS = {
  read: () => handle.read(Buffer.alloc(2)),
  write: () => handle.write("more"),
  readFile: () => handle.readFile(),
  truncate: () => handle.truncate(4),
  readStream: () => createReadStream("", options).toArray(),
  writeStream: () => once(createWriteStream("", options).end("more"), "finish"),
  close: () => handle.close(),
};
let held = 0;
for (const [name, call] of Object.entries(CALLS)) {
  existsSync("/hold/start");
  let hasEnded = false;
  const ended = call().then(() => void (hasEnded = true));
  do await new Promise(resolve => setTimeout(resolve, 1));
  while (!hasEnded && !existsSync("/hold/all"));
  if (hasEnded) console.log(name, "is not held");
  else held++;
  existsSync("/hold/end");
  await ended;
}
console.log(held + " are held");
