// A net.Server goes to another process. An http.Server and an https.Server are refused.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import * as http from "node:http";
import * as https from "node:https";

if (process.env.RECEIVES_SERVERS) {
  process.on("message", (message, handle) => {
    process.send(`${message}: ${typeof handle?.close}`, () => {
      handle?.close();
      process.disconnect();
    });
  });
  process.send("ready");
} else {
  const command = /[$~]bun/i.test(process.argv[1]) ? [] : [process.argv[1]];
  const child = spawn(process.execPath, command, {
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    env: { ...process.env, RECEIVES_SERVERS: "1" },
  });
  const server = createServer();
  child.on("message", message => {
    console.log(message);
    if (message !== "ready") return;
    for (const [name, refused] of [
      ["http", http.createServer()],
      ["https", https.createServer()],
    ]) {
      try {
        console.log(name, child.send(name, refused));
      } catch (error) {
        console.log(name, error.code);
      }
    }
    server.listen(0, "127.0.0.1", () => child.send("net", process.platform === "win32" ? undefined : server));
  });
  child.on("exit", code => {
    console.log("exit", code);
    server.close();
  });
}
