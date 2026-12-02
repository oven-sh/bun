// A callback runs the event loop until an event comes that the kernel reported together with its own, behind it.
import { existsSync } from "node:fs";

let awaited: Promise<unknown>;
const returned = Promise.withResolvers<void>();
const unix = "nested-tick.sock";
using server = Bun.listen({
  unix,
  socket: {
    data() {
      // Bun.build() runs the event loop until an async setup() settles.
      const plugins = [{ name: "wait", setup: async () => void (await awaited) }];
      Bun.build({ entrypoints: ["/a.js"], files: { "/a.js": "" }, plugins });
      returned.resolve();
    },
  },
});
using client = await Bun.connect({ unix, socket: { data() {} } });

/** Without a turn of the event loop. */
function waitUntilDone() {
  for (const deadline = Date.now() + 30_000; !existsSync("done");) {
    if (Date.now() > deadline) throw new Error("the child did not write `done`");
  }
}

/** `cmd` runs behind the write to the socket, and has written the file `done` before the event loop runs again. */
function child(cmd: string, stdout: "pipe" | "ignore") {
  const proc = Bun.spawn({ cmd: ["sh", "-c", `read line; ${cmd}`], stdin: "pipe", stdout, stderr: "inherit" });
  return {
    proc,
    go() {
      client.write("x");
      proc.stdin.write("\n");
      proc.stdin.flush();
      waitUntilDone();
    },
  };
}

switch (process.argv[2]) {
  case "a pipe is readable": {
    const { proc, go } = child("echo out; : > done; read line", "pipe");
    awaited = proc.stdout.getReader().read();
    go();
    await returned.promise;
    proc.kill();
    break;
  }
  case "a child exits": {
    // cat sees the end of the FIFO when the shell is gone.
    const { proc, go } = child("mkfifo alive; (cat alive 3>&-; : > done) & exec 3> alive", "ignore");
    awaited = proc.exited;
    go();
    await returned.promise;
    break;
  }
  case "a socket is connected": {
    client.write("x");
    awaited = Bun.connect({ unix, socket: { data() {}, open: socket => void socket.end() } });
    await returned.promise;
    break;
  }
  case "a socket is writable": {
    const drained = Promise.withResolvers<void>();
    awaited = drained.promise;
    let armed = false;
    const accepted = Promise.withResolvers<Bun.Socket>();
    using full = Bun.listen({
      unix: "full.sock",
      socket: { data() {}, open: accepted.resolve, drain: () => armed && drained.resolve() },
    });
    // It reads when it is told to.
    const peer = Bun.spawn({
      cmd: [
        process.execPath,
        "-e",
        `const fs = require("fs");
         await Bun.connect({ unix: "full.sock", socket: { data() { fs.writeFileSync("done", ""); } } });
         fs.readSync(0, Buffer.alloc(1));
         process.stdin.on("end", process.exit).resume();`,
      ],
      stdin: "pipe",
      stdout: "inherit",
      stderr: "inherit",
    });
    const socket = await accepted.promise;
    const chunk = Buffer.alloc(64 * 1024);
    while (socket.write(chunk) === chunk.length);
    armed = true;
    client.write("x");
    peer.stdin.write("\n");
    peer.stdin.flush();
    waitUntilDone();
    await returned.promise;
    peer.kill();
    break;
  }
}
console.log("returned");
