// An http.Server sent over the channel: the bare message while it does not listen, and a net.Server on its socket while it does. An http.Server of the child does not take that server as a handle.
import http from "node:http";
import net from "node:net";

if (process.argv.length > 2) {
  // The child is this program again.
  process.on("message", (message, handle) => {
    if (handle === undefined) {
      console.log("the child got", JSON.stringify(message), "and no handle");
    } else {
      console.log(
        "the child got",
        JSON.stringify(message),
        "and a net.Server:",
        handle instanceof net.Server,
        handle.listening,
      );
      try {
        http.createServer().listen(handle);
      } catch (error) {
        console.log("listen(handle) in the child:", error.code);
      }
      handle.close();
    }
    process.send(`got ${message}`);
  });
} else {
  const server = http.createServer((request, response) => response.end("ok"));
  const child = Bun.spawn([process.execPath, process.argv[1], "child"], {
    stdout: "inherit",
    ipc(message) {
      console.log("the parent heard", JSON.stringify(message));
      if (message === "got before listen()") {
        server.listen(0, "127.0.0.1", () => child.send("while it listens", server));
      } else {
        server.close();
        child.disconnect();
      }
    },
  });
  child.send("before listen()", server);
  await child.exited;
  // A child that ended before its last answer leaves the server open.
  if (server.listening) server.close();
  console.log("ended", child.exitCode);
}
