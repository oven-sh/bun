// Prints the share of the files that still have a copy in the engine.
import { heapStats } from "bun:jsc";

const files = Array.from({ length: 1000 }, (_, n) => Bun.file(n + ".txt"));
for (const file of files) file.type;
for (let n = 0; n < 3; n++) (await new Promise(resolve => setTimeout(resolve)), Bun.gc(true));
console.log((heapStats().objectTypeCounts.Blob ?? 0) / files.length);
