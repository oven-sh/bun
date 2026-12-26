// Many requests come at once, and each shows a long string to the engine. Prints the bytes that the peak has grown by.
import { readFileSync } from "node:fs";
import { connect } from "node:net";

const peak = () => /VmHWM:\s+(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] << 10;
let left = 300;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch() {
    Bun.color(Buffer.alloc(500_000, "a").toString());
    if (--left) return new Response();
    (console.log(JSON.stringify({ bytes: peak() - before })), process.exit());
  },
});
Bun.color("red");
const before = peak();
connect(server.port, "127.0.0.1").write("GET / HTTP/1.1\r\nHost: a\r\n\r\n".repeat(left));
