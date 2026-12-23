// It needs no engine.
import { spawn } from "node:child_process";

// Linux queues a few hundred of these, so a long chunk is a read that followed the writers and held up the loop.
const writers = "for n in 1 2 3 4; do dd if=/dev/zero bs=1 count=200000 status=none & done; wait";
const lengths = [];
const child = spawn("sh", ["-c", writers]);
child.stdout.on("data", chunk => lengths.push(chunk.length));
child.on("close", () => {
  console.log(lengths.reduce((sum, length) => sum + length));
  console.log(lengths.filter(length => length >= 32768).length <= 1);
});
