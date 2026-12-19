import { spawn } from "node:child_process";
import { once } from "node:events";
import { connect, createServer, Socket } from "node:net";

if (process.send)
  process.on("message", (what, handle) => {
    if (what === "back") process.send(what, handle);
    else if (what !== "server") handle.once("data", data => handle.end(`${what} ${data} ${handle instanceof Socket}`));
    else (handle.once("connection", socket => (socket.resume().end("accepted"), handle.close())), process.send(what));
  });
else {
  const command = process.argv[1].includes("$bunfs") ? [] : [process.argv[1]];
  const child = spawn(process.execPath, command, { stdio: ["ignore", "inherit", "inherit", "ipc"] });
  const server = createServer({ pauseOnConnect: true }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  async function ask() {
    const client = connect(port, "127.0.0.1");
    client.write("hello");
    for await (const data of client) console.log(`${data}`);
  }
  child.once("message", (_, socket) => socket.resume().end("returned"));
  for (const what of ["moved", "kept", "back"]) {
    const keepOpen = what === "kept";
    server.once("connection", socket => child.send(what, socket, { keepOpen }, () => keepOpen && socket.destroy()));
    await ask();
  }
  child.send("server", server);
  await once(child, "message");
  await once(server.close(), "close");
  await ask();
  child.disconnect();
}
