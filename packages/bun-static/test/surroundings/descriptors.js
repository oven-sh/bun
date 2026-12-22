import { once } from "node:events";
import { closeSync, openSync, readlinkSync, writeSync } from "node:fs";
import { connect, createServer } from "node:net";

const output = openSync(process.argv[2], "w");
const names = () =>
  [0, 1, 2].map(fd => {
    try {
      return readlinkSync(`/proc/self/fd/${fd}`);
    } catch (error) {
      return error.code;
    }
  });
[0, 1, 2].forEach(fd => closeSync(fd));
const child = Bun.spawn(["cat"], { stdin: Buffer.from("input"), stdout: "pipe", stderr: "ignore" });
const lines = [names(), await child.stdout.text()];
new Function("/* bun:jsc */")();
const server = createServer(socket => socket.destroy()).listen(0, "127.0.0.1");
await once(server, "listening");
await once(connect(server.address().port, "127.0.0.1").resume(), "close");
await once(server.close(), "close");
writeSync(output, [...lines, names()].join("\n"));
