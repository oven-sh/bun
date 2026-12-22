// A Bun.file of a FIFO or a device.
import fs from "node:fs";
import { checkpoint, showLater } from "./common.js";

const { O_RDONLY, O_WRONLY, O_NONBLOCK } = fs.constants;
/** More than there are threads for files. */
const MANY = 40;
const names = Array.from({ length: 4 * MANY }, (_, n) => "fifo" + n);
Bun.spawnSync(["mkfifo", ...names]);
function newPipe() {
  const path = names.pop();
  return { path, reader: fs.openSync(path, O_RDONLY | O_NONBLOCK), writer: fs.openSync(path, O_WRONLY | O_NONBLOCK) };
}
const newPipes = () => Array.from({ length: MANY }, newPipe);
/** It needs a thread. */
const otherJob = () => fs.promises.readdir(".", { recursive: true });
const inodeOf = fd => fs.statSync("/proc/self/fd/" + fd, { throwIfNoEntry: false })?.ino;
function areBeingRead(pipes) {
  const open = Map.groupBy(fs.readdirSync("/proc/self/fd"), inodeOf);
  return pipes.every(({ reader }) => open.get(inodeOf(reader)).length > 2);
}

await showLater(
  async () => {
    const { reader, writer } = newPipe();
    fs.writeSync(writer, "abcdefgh");
    fs.closeSync(writer);
    const file = Bun.file(reader);
    return [
      await file.slice(0, 2).text(),
      await file.slice(1, 4).text(),
      await file.slice(0, 1).stream().text(),
      await file.text(),
    ];
  },
  ...["", "1234"].map(before => async () => {
    const { path, writer } = newPipe();
    fs.writeFileSync(path + ".txt", before);
    const file = Bun.file(path + ".txt");
    file.size;
    fs.renameSync(path, file.name);
    fs.writeSync(writer, "abcdefgh");
    return file.text();
  }),
  async () => {
    const path = names.pop();
    const bytes = Bun.file(path).bytes();
    fs.writeFileSync(path, Buffer.alloc(1e6));
    return (await bytes).length;
  },
  () => Bun.file("/dev/null").text(),
  () => Bun.file("/dev/zero").slice(2, 5).bytes(),
);

for (const fileOf of [pipe => pipe.path, pipe => fs.openSync(pipe.path)]) {
  const pipes = newPipes();
  const texts = pipes.map(pipe => Bun.file(fileOf(pipe)).text());
  // A writer has to stay until the other end is open.
  while (!areBeingRead(pipes)) await Bun.sleep(1);
  await otherJob();
  checkpoint();
  const found = [];
  for (const { path, writer } of pipes.reverse()) {
    fs.writeSync(writer, path);
    fs.closeSync(writer);
    found.push(await texts.pop());
  }
  console.log(found.join());
}

const pipes = newPipes();
const blob = new Blob([Buffer.alloc(2 ** 21)]);
const counts = pipes.map(({ writer }) => {
  const file = Bun.file(writer);
  file.size;
  return Bun.write(file, blob).finally(() => fs.closeSync(writer));
});
await otherJob();
checkpoint();
for (const { reader } of pipes.reverse()) console.log((await Bun.file(reader).bytes()).length, await counts.pop());
