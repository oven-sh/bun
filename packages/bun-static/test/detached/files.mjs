// A transfer only copies a buffer that an unfinished call of node:fs has.
import fs from "node:fs";

const path = `data-${process.pid}`;
const CALLS = {
  read: (fd, view, f) => fs.read(fd, view, 0, view.length, 0, f),
  readWords: (fd, view, f) => fs.read(fd, new Uint32Array(view.buffer), 0, view.length, 0, f),
  readv: (fd, view, f) => fs.readv(fd, [view.subarray(0, 4), view.subarray(4)], 0, f),
  write: (fd, view, f) => fs.write(fd, view, f),
  writePart: (fd, view, f) => fs.write(fd, view, 4, view.length - 4, 4, f),
  writev: (fd, view, f) => fs.writev(fd, [new Uint8Array(1), view], 0, f),
  writeFile: (fd, view, f) => fs.writeFile(path, view, f),
  appendFile: (fd, view, f) => fs.promises.appendFile(path, view).then(f),
  failing: (fd, view, f) => fs.writeFile(`${path}/missing`, view, f),
};
const TRANSFERS = [buffer => buffer.transfer(), buffer => structuredClone(buffer, { transfer: [buffer] })];

// The last size takes a thread.
for (const size of [8, 4096, 2 << 20])
  for (const transfer of TRANSFERS)
    for (const [name, call] of Object.entries(CALLS)) {
      fs.writeFileSync(path, Buffer.alloc(size, 2));
      const [fd, view] = [fs.openSync(path, "r+"), new Uint8Array(size).fill(1)];
      const detaches = () => view.buffer.detached || (transfer(view.buffer), view.buffer.detached);
      const end = new Promise(resolve => call(fd, view, () => resolve([view[size - 1], detaches()])));
      const copy = transfer(view.buffer);
      console.log(size, name, view.buffer.detached, await end, copy.byteLength, fs.readFileSync(path).at(-1));
      fs.closeSync(fd);
    }

// Only the last call of each buffer lets go of it, in whatever order they end.
const fd = fs.openSync(path, "r");
for (const quiet of [0, 5, 11]) {
  const users = [2 << 20, 8, 4096, 8].map(size => ({ view: new Uint8Array(size), calls: 3 }));
  let [ended, wrong] = [0, 0];
  await new Promise(resolve => {
    for (const user of [...users, ...users, ...users])
      CALLS.read(fd, user.view, () => {
        user.calls--;
        if (++ended > quiet)
          for (const { view, calls } of users) {
            if (view.length) view.buffer.transfer();
            if (view.buffer.detached !== !calls) wrong++;
          }
        if (ended === 12) resolve();
      });
  });
  console.log(quiet, wrong);
}
fs.rmSync(path);
