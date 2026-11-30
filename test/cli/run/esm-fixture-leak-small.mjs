import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const dest = require.resolve("./leak-fixture-small-ast.js");
// An import takes about 0.3 ms on the x64-asan CI agents: 100,000 imports are half of the test's 60 s there, and all
// of it on an agent twice as slow. The test runs this file without ASAN's quarantine (with it the reading is 200 MB).
// The reading is then 32 MB from 20,000 imports on, and 72 MB when each of 40,000 imports leaks 768 bytes.
const isASAN = process.execPath.includes("bun-asan");
const count = isASAN ? 40000 : 100000;
const rss = process.memoryUsage.rss;

if (typeof Bun !== "undefined") Bun.gc(true);
for (let i = 0; i < 5; i++) {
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
  if (diff >= (isASAN ? 64 : 100)) {
    console.log("\n--fail--\n");
    process.exit(1);
  } else {
    console.log("\n--pass--\n");
  }
}, 24);
