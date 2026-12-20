const { fork } = require("node:child_process");

if (process.argv[2] === "child") {
  // Three on the way: more than one read takes, and never enough for a large one.
  const message = Buffer.alloc(48 * 1024, "x").toString();
  const send = error => error || process.send(message, send);
  for (let i = 0; i < 3; i++) send();
} else {
  const child = fork(__filename, ["child"]);
  let received = 0;
  child.on("message", () => {
    if (received++ === 0) {
      setTimeout(() => {
        console.log(received);
        child.kill();
      }, 1);
    }
    // Slower than the child, so the next message is always there.
    const start = performance.now();
    while (performance.now() - start < 2);
  });
}
