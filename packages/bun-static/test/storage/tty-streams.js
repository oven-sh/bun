// A tty.WriteStream that has no terminal is like any other sink, unlike process.stdout.
import { once } from "node:events";
import fs from "node:fs";
import tty from "node:tty";
import { checkpoint } from "./common.js";

const full = new tty.WriteStream(fs.openSync("/dev/full", "w"));
console.log(full.write("a"));
await new Promise(setImmediate);
checkpoint();
console.log((await once(full.destroy(), "error"))[0].code);

Bun.spawnSync(["mkfifo", "fifo"]);
const reading = fs.openSync("fifo", fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
console.log(new tty.WriteStream(fs.openSync("fifo", "w")).write(Buffer.alloc(2e6)));
let count = 0;
for await (const bytes of Bun.file(reading).stream()) if ((count += bytes.length) === 2e6) break;
console.log(count);
