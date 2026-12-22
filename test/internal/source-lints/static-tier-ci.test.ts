import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// It generates the pipeline on import, so it is read as text.
const ciScript = readFileSync(join(import.meta.dir, "../../../.buildkite/ci.ts"), "utf8");
const staticTierFiles = new RegExp(/^const staticTierFiles =\s+\/(.*)\/;$/m.exec(ciScript)![1]);

test.each([
  ["packages/bun-static/cli.ts", true],
  ["src/aot/compile/inputs.rs", true],
  ["src/codegen/generate-static-tier-sources.ts", true],
  ["src/jsc/bindings/BunStaticSolver.cpp", true],
  ["src/jsc/bindings/static_tier/layout.h", true],
  ["src/runtime/dns_jsc/static_dns.rs", true],
  ["src/runtime/node/static_h2.rs", true],
  ["src/trim/packed_texts.rs", true],
  ["packages/bun-static/README.md", false],
  ["src/hpack/static_table.rs", false],
  ["src/runtime/server/StaticRoute.rs", false],
])("a change of %s runs the tests of the static tier: %p", (file, runs) => {
  expect(staticTierFiles.test(file)).toBe(runs);
});

test.each([
  ["scripts/build/deps/webkit.sha256", true],
  ["src/bundler/LinkerContext.rs", true],
  ["src/js/builtins/ConsoleObject.ts", true],
  ["src/js/node/net.ts", true],
  ["src/jsc/bindings/ErrorCode.ts", true],
  ["src/jsc/webcore/FetchHeaders.bind.ts", true],
  ["src/runtime.js", true],
  ["src/js/README.md", false],
  ["src/js/ahead-of-time/node/events.ts", false],
  ["src/runtime/server/StaticRoute.rs", false],
])("a change of %s runs a few of them, which fail no build: %p", (file, runs) => {
  const staticTierInputs = new RegExp(/^const staticTierInputs =\s+\/(.*)\/;$/m.exec(ciScript)![1]);
  expect(staticTierInputs.test(file)).toBe(runs);
});
