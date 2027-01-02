// Takes all descriptors and then some memory, without the engine.
import { openSync } from "node:fs";

const kept = [];
try {
  for (;;) openSync("/dev/null", "r");
} catch {}
while (kept.length < 100) kept.push(new Uint8Array(1 << 20).fill(1));
console.log(kept.length);
