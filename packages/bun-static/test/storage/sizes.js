import fs from "node:fs";
import { runAll } from "./changes.mjs";
import { checkpoint } from "./common.js";

checkpoint();
let answer;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () => answer,
});
const ask = () => fetch(server.url).then(async response => [response.status, await response.text()]);
await runAll(300, ({ body }) => ({
  serve: () => fs.existsSync("a") && ((answer = body()), ask()),
}));
server.stop(true);

// Slices of one descriptor are read at their own places, and as often as one likes.
const SIZE = 2 ** 21;
fs.writeFileSync("large", Buffer.concat([0, 1, 2, 3, 4].map(n => Buffer.alloc(SIZE, n))));
const file = Bun.file(fs.openSync("large"));
const parts = await Promise.all([1, 2, 3, 4].map(n => file.slice(n * SIZE, (n + 1) * SIZE).bytes()));
console.log(parts.map(bytes => Bun.hash.crc32(bytes)).join());
const slice = file.slice(SIZE - 1, SIZE + 1);
for (const stream of [slice.stream(), slice.stream()]) console.log((await stream.bytes()).join());
console.log(file.stream() === file.stream());

// The reader of a FIFO would see its end between two writes.
Bun.spawnSync(["mkfifo", "fifo"]);
const fd = fs.openSync("fifo", fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
const [written, piece] = [Bun.write("fifo", Buffer.alloc(200000, "abc")), Buffer.alloc(2 ** 16)];
let total = 0;
for (let count = 1; count;)
  try {
    total += count = fs.readSync(fd, piece);
  } catch {
    await Bun.sleep(1);
  }
console.log(total, total === 200000 && (await written));

// One FIFO can be copied to another that is known to be one.
Bun.spawnSync(["mkfifo", "source"]);
const known = Bun.file("fifo");
await known.exists();
console.log(await Promise.all([Bun.write(known, Bun.file("source")), fs.promises.writeFile("source", "abc")]));
console.log(piece.toString("latin1", 0, fs.readSync(fd, piece)));
fs.closeSync(fd);
