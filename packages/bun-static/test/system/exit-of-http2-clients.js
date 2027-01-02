// What a client of HTTP/2 has written arrives, even if it exits before its jobs have run.
import assert from "node:assert";
import { spawn } from "node:child_process";
import http2 from "node:http2";
import net from "node:net";
import { checkpoint, log } from "./common.js";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const WORDS = "the last words";

if (process.env.CONNECTS) {
  const [port, name] = process.env.CONNECTS.split(" ");
  const session = http2.connect(`http://127.0.0.1:${port}`);
  const request = session.request({ ":method": "POST" });
  const leave = () => (checkpoint(), request.write(WORDS), process.exit());
  session.on(name, name === "connect" ? () => setImmediate(leave) : leave);
} else {
  const server = net.createServer().listen(0, "127.0.0.1");
  await event(server, "listening");
  // Before and while it reads.
  for (const name of ["connect", "remoteSettings"]) {
    const env = { ...process.env, CONNECTS: `${server.address().port} ${name}` };
    const exited = event(spawn(process.execPath, [process.argv[1]], { env, stdio: "inherit" }), "exit");
    const socket = await event(server, "connection");
    let text = "";
    socket.on("error", () => {}).on("data", bytes => (text += bytes));
    if (name === "remoteSettings") socket.write(Buffer.from([0, 0, 0, 4, 0, 0, 0, 0, 0]));
    await event(socket, "close");
    assert(text.includes(WORDS), name);
    log(name, await exited);
  }
  server.close();
}
