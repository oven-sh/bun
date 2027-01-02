// Input that outgrows the heap is an error that the program can catch. Bun has room for more, so it does not run this.
import { once } from "node:events";
import net from "node:net";
import zlib from "node:zlib";

const packed = () => Buffer.concat(Array(250).fill(zlib.gzipSync(Buffer.alloc(2 ** 24))));
const zeros = () => Bun.spawn(["cat", "/dev/zero"], { stderr: "ignore" });
const CASES = {
  async response() {
    const reply = Buffer.concat([Buffer.from("HTTP/1.0 200 OK\r\nContent-Encoding: gzip\r\n\r\n"), packed()]);
    const server = net.createServer(socket => socket.on("error", () => {}).once("data", () => socket.end(reply)));
    await once(server.listen(0, "127.0.0.1").unref(), "listening");
    const url = "http://127.0.0.1:" + server.address().port;
    await Promise.any([1, 2, 3].map(async () => (await fetch(url)).text())).catch(({ errors }) =>
      Promise.reject(errors[0]),
    );
  },
  output: () => zeros().stdout.text(),
  unreadOutput: (child = zeros()) => child.exited.then(() => child.stdout.text()),
};
for (const name of process.argv.slice(2)) await Promise.try(CASES[name]).catch(error => console.log(name, error.name));
