// What a server of HTTP/2 has written arrives, even if it exits before its jobs have run.
import { spawn } from "node:child_process";
import http2 from "node:http2";
import { checkpoint, log } from "./common.js";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const ignore = () => {};

if (process.env.SERVES) {
  const server = http2.createServer().on("stream", async (stream, { ticks, later }) => {
    checkpoint();
    if (later === "true") await new Promise(setImmediate);
    (stream.respond(), stream.write("the last words"));
    for (let n = 0; n < ticks; n++) await new Promise(process.nextTick);
    process.exit();
  });
  server.listen(0, "127.0.0.1", () => console.log(`${server.address().port}`));
} else
  for (const later of [false, true])
    for (const ticks of [0, 4]) {
      const env = { ...process.env, SERVES: "1" };
      const child = spawn(process.execPath, [process.argv[1]], { env, stdio: ["ignore", "pipe", "inherit"] });
      const exited = event(child, "exit");
      const session = http2.connect(`http://127.0.0.1:${+(await event(child.stdout, "data"))}`).on("error", ignore);
      let text = "";
      const request = session.request({ ticks, later }).on("error", ignore);
      request.on("data", bytes => (text += bytes));
      await event(request, "close");
      (log(later, ticks, text, await exited), session.destroy());
    }
