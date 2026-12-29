// At an exit, sinks are flushed in the order of their first writes in that turn, whatever their descriptors.
import tty from "node:tty";
import { checkpoint } from "./common.js";

const [a, b] = [new tty.WriteStream(1), new tty.WriteStream(1)];
const [c, d] = [Bun.file(1).writer(), Bun.file(1).writer()];
a.write("earlier turn\n");
for (let n = 0; n < 3; n++) await new Promise(setImmediate);
checkpoint();
d.write("d1\n");
d.flush();
b.write("b\n");
c.write("c\n");
a.write("a\n");
d.write("d2\n");
process.exit();
