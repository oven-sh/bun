import { readFileSync } from "node:fs";

// A quarter of each page stays. To list its places takes over a third of the memory that is left.
const name = "name " + process.argv.length;
const rows = Array.from({ length: 4e5 }, () => Array(30).fill(name));
for (let n = 0; n < rows.length; n++) if (n % 4) rows[n] = null;
Bun.gc(true);
const size = () => /RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
// After so little work, it takes about ten seconds until it rests.
for (let n = 0; n < 40 && size() > 100; n++) await new Promise(done => setTimeout(done, 1000));
console.log(rows.every((row, n) => n % 4 || row[29] === name) && size());
