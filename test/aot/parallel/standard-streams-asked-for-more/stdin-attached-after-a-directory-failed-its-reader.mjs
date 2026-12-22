// process.stdin attaches after a reader of Bun.stdin.stream() failed to open a directory on fd 0: the errored stream has no native handle to give it.
import fs from "node:fs";
import { isErrored } from "node:stream";

if (process.argv.includes("child")) {
  let web;
  try {
    Bun.stdin.stream().getReader();
    web = "returned";
  } catch (e) {
    web = "threw " + e.code + "/" + e.syscall;
  }
  const errored = isErrored(Bun.stdin.stream());
  let attach;
  try {
    process.stdin.on("error", () => {});
    process.stdin.on("data", () => {});
    attach = "attached";
  } catch (e) {
    attach = "threw " + (e.code ?? e.name);
  }
  console.log(JSON.stringify({ web, errored, attach }));
  process.exit(0);
}

// The child is this program again, with a directory as its fd 0.
const self =
  process.argv[1] && fs.existsSync(process.argv[1]) && process.argv[1] !== process.execPath ? [process.argv[1]] : [];
const directory = fs.openSync("/", "r");
const child = Bun.spawnSync([process.execPath, ...self, "child"], {
  stdin: directory,
  stdout: "pipe",
  stderr: "ignore",
});
fs.closeSync(directory);
console.log(child.stdout.toString().trim(), "| exit", child.exitCode);
