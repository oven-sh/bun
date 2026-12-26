// node:net takes no descriptor that is in use or is not a socket, unless it only writes to that.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";

function newDescriptor(isPipe) {
  const directory = fs.mkdtempSync(`${tmpdir()}/descriptors-`);
  if (isPipe) execFileSync("mkfifo", [`${directory}/a`]);
  const fd = fs.openSync(`${directory}/a`, "w+");
  return (fs.rmSync(directory, { recursive: true }), fd);
}
const failureOf = (fd, use) =>
  new Promise((resolve, reject) => use(net.connect({ fd }).on("error", reject), resolve)).catch(error => error);

const CASES = {
  file: () => failureOf(newDescriptor(false), (socket, done) => socket.write("text", done)),
  output: () => failureOf(newDescriptor(true), (socket, done) => socket.write("text", done)),
  input() {
    const fd = newDescriptor(true);
    return (fs.writeSync(fd, "text"), failureOf(fd, (socket, done) => socket.on("data", done)));
  },
  async onlyOutput() {
    const fd = newDescriptor(true);
    await new Promise(done => new net.Socket({ fd, readable: false, writable: true }).write("text", done));
    console.log(fs.readSync(fd, Buffer.alloc(99)));
  },
  async ofHandle() {
    const handle = net.connect({ fd: newDescriptor(true) })._handle;
    (handle.attach?.(1), handle.shutdown());
  },
  twice() {
    const fd = newDescriptor(true);
    return (net.connect({ fd }), failureOf(fd, () => {}));
  },
};
if (process.argv[2]) CASES[process.argv[2]]().then(error => (console.log(error?.message), process.exit()));
else console.log(Object.keys(CASES).join());
