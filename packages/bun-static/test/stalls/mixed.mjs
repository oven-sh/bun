// Calls on files in a long queue of other jobs.

import { randomBytes } from "node:crypto";
import { closeSync, constants, openSync, readSync, writeSync } from "node:fs";
import { writeFile } from "node:fs/promises";

const input = randomBytes(1e5);
let [count, goesOn] = [0, false];
const compress = () => Bun.zstdCompress(input, { level: 15 }).then(() => ++count < 15_000 && goesOn && compress());
for (let n = 0; n < 3000; n++) compress();

const fd = openSync("pipe", constants.O_RDWR | constants.O_NONBLOCK);
if (process.argv[2] === "write") {
  let [total, isOver] = [0, false];
  Bun.write("pipe", Buffer.alloc(3e5)).then(() => (isOver = true));
  for (;;)
    try {
      total += readSync(fd, Buffer.alloc(1e5));
    } catch {
      if (isOver) break;
      await Bun.sleep(1);
    }
  console.log(total);
} else if (process.argv[2] === "read") {
  writeSync(fd, "first ");
  const text = Bun.file("pipe").text();
  while (count < 3000) await Bun.sleep(1);
  await Bun.sleep(100);
  (writeSync(fd, "second"), closeSync(fd));
  console.log(await text);
} else if (process.argv[2] === "inherited") {
  Object.assign(Object.prototype, { args: [], peek: () => console.log("peek") });
  console.log(await writeFile("file", "a", { flush: true }));
} else {
  goesOn = true;
  await writeFile("file", "a", { flush: true });
  goesOn = false;
  console.log(count < 6000);
}
