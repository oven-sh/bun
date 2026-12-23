import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const dest = require.resolve("./leak-fixture-small-ast.js");
// An import takes about 0.3 ms on the x64-asan CI agents: 100,000 imports are half of the test's 60 s there, and all
// of it on an agent twice as slow. So bun-asan runs 40,000. The first 15,000 also bring 29 MB of the bun-asan file
// itself into RSS (code that runs for the first time), so the baseline is taken after 20,000.
const isASAN = process.execPath.includes("bun-asan");
const warmup = isASAN ? 20000 : 5;
const count = isASAN ? 20000 : 100000;
// The test turns ASAN's quarantine off. The reading is then 0 to 2 MB, and 14 MB when each import leaks 512 bytes.
// A run by hand keeps the quarantine, and the reading is then 85 MB.
const quarantine = isASAN && !process.env.ASAN_OPTIONS?.includes("quarantine_size_mb=0");
const rss = process.memoryUsage.rss;

if (typeof Bun !== "undefined") Bun.gc(true);
for (let i = 0; i < warmup; i++) {
  delete require.cache[dest];
  await import(dest);
}
if (typeof Bun !== "undefined") Bun.gc(true);
const baseline = rss();

for (let i = 0; i < count; i++) {
  delete require.cache[dest];
  await import(dest);
}
if (typeof Bun !== "undefined") Bun.gc(true);

setTimeout(() => {
  let diff = rss() - baseline;
  diff = (diff / 1024 / 1024) | 0;
  console.log({ leaked: diff + " MB" });
  // The test shows stderr, so the reading of a run that passes is in its log.
  console.error("esm-fixture-leak-small.mjs:", diff, "MB after", count, "imports");
  // This test seems to be more flaky on slow filesystems.
  // This used to be 40 MB, but the original version of Bun which this triggered on would reach 120 MB
  // so we can increase it to 100 and still catch the leak.
  //
  // ❯ bunx bun@1.0.0 --smol test/cli/run/esm-fixture-leak-small.mjs
  // {
  //   leaked: "100 MB"
  // }
  // ❯ bunx bun@1.1.0 --smol test/cli/run/esm-fixture-leak-small.mjs
  // {
  //   leaked: "38 MB",
  // }
  if (diff >= (quarantine ? 500 : isASAN ? 10 : 100)) {
    console.log("\n--fail--\n");
    process.exit(1);
  } else {
    console.log("\n--pass--\n");
  }
}, 24);
