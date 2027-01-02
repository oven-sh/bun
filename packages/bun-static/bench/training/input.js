// Stdin. The recording also has what the children do.

import { openSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const readers = {
  echo: () => process.stdin.on("data", chunk => process.stdout.write(chunk)),
  lines: () => createInterface({ input: process.stdin }).on("line", line => line.length < 20 && console.log(line)),
  async stream() {
    for await (const chunk of Bun.stdin.stream()) console.log(chunk.length);
  },
  async console() {
    for await (const line of console) if (line.length < 20) console.log(line);
  },
};
if (process.argv[2]) readers[process.argv[2]]();
else {
  writeFileSync("input", `${"word ".repeat(200)}\n`.repeat(2000));
  for (const name in readers) {
    await Bun.spawn([process.execPath, name], { stdin: openSync("input"), stdout: "ignore" }).exited;
    // A child gets a socket, and a shell makes a pipe.
    for (const before of [[], ["/bin/sh", "-c", 'cat | "$0" "$1"']]) {
      const child = Bun.spawn([...before, process.execPath, name], { stdin: "pipe" });
      const answers = child.stdout.getReader();
      for (let n = 0; n < 300; n++) (child.stdin.write(`line ${n}\n`), child.stdin.flush(), await answers.read());
      (child.stdin.end(), await child.exited);
    }
  }
}
