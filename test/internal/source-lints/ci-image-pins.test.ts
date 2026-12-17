// scripts/build/ci-images/spec.ts is where the versions of CI's tools and the
// places they go are written. Some files cannot import it: other programs read
// them, or they run somewhere the spec is not. They have to say the same thing.
import { expect, test } from "bun:test";
import { tempDir } from "harness";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { generateImage, images, locations, pins } from "../../../scripts/build/ci-images/spec.ts";

const root = join(import.meta.dir, "../../..");

test("rust-toolchain.toml is the toolchain the CI images install", () => {
  const { toolchain } = Bun.TOML.parse(readFileSync(join(root, "rust-toolchain.toml"), "utf8")) as {
    toolchain: { channel: string; components: string[]; targets: string[] };
  };
  expect(toolchain.channel).toBe(pins.rust.channel);
  expect(toolchain.components.toSorted()).toEqual([...pins.rust.components].sort());
  expect(toolchain.targets.toSorted()).toEqual([...pins.rust.targets].sort());
});

test("the workflows install the Bun the CI images install", () => {
  const workflows = join(root, ".github/workflows");
  const versions = readdirSync(workflows).flatMap(name =>
    [
      ...readFileSync(join(workflows, name), "utf8").matchAll(/^\s*(?:BUN_VERSION|bun-version): "?(\d+\.\d+\.\d+)"?/gm),
    ].map(match => `${name}: ${match[1]}`),
  );
  expect(versions.length).toBeGreaterThan(0);
  expect(versions.filter(version => !version.endsWith(`: ${pins.bun.version}`))).toEqual([]);
});

test("the workflows that pin a nightly pin the one the CI images install", () => {
  const workflows = join(root, ".github/workflows");
  const nightlies = readdirSync(workflows)
    .filter(name => name.endsWith(".yml"))
    .flatMap(name =>
      [...readFileSync(join(workflows, name), "utf8").matchAll(/^\s*RUSTUP_TOOLCHAIN: (nightly-\S+)/gm)].map(
        match => `${name}: ${match[1]}`,
      ),
    );
  expect(nightlies.length).toBeGreaterThan(0);
  expect(nightlies.filter(nightly => !nightly.endsWith(`: ${pins.rust.channel}`))).toEqual([]);
});

test("the format workflow uses the LLVM the CI images install", () => {
  const workflow = readFileSync(join(root, ".github/workflows/format.yml"), "utf8");
  expect(workflow).toContain(`LLVM_VERSION: "${pins.llvm.version}"`);
  expect(workflow).toContain(`LLVM_VERSION_MAJOR: "${pins.llvm.version.split(".")[0]}"`);
});

test("scripts/darwin-ci, which is copied to its hosts, names the agent and the LLVM the spec pins", () => {
  const config = readFileSync(join(root, "scripts/darwin-ci/lib/config.ts"), "utf8");
  expect(config).toContain(`buildkiteAgent: { version: "${pins.buildkiteAgent.version}"`);
  expect(config).toContain(`"clang-${pins.llvm.version.split(".")[0]}"`);
});

test("scripts/agent.ts, which runs on the machines alone, puts the spec's Rust directory on a Mac's PATH", () => {
  expect(readFileSync(join(root, "scripts/agent.ts"), "utf8")).toContain(`<string>${locations.rust.darwin}/bin:`);
});

test("scripts/darwin-ci puts the spec's Rust directory on a bare Mac's PATH", () => {
  const agent = readFileSync(join(root, "scripts/darwin-ci/lib/agent.ts"), "utf8");
  expect(agent).toContain(`const rust = "${locations.rust.darwin}";`);
  expect(agent).toContain("PATH: `${rust}/bin:");
});

test("scripts/darwin-ci, which is copied to the hosts alone, names a release branch as scripts/buildkite.ts does", () => {
  const [, pattern] = /releaseBranch: (.+),/.exec(readFileSync(join(root, "scripts/darwin-ci/lib/config.ts"), "utf8"))!;
  expect(readFileSync(join(root, "scripts/buildkite.ts"), "utf8")).toContain(`${pattern}.exec(`);
});

test(".buildkite/ci.ts declares hasProtectedDarwinFleet as the hosts' pre-bootstrap hook reads it", () => {
  expect(readFileSync(join(root, ".buildkite/ci.ts"), "utf8")).toMatch(
    /^const hasProtectedDarwinFleet: boolean = (true|false);/m,
  );
});

test("scripts/darwin-ci: a bare Mac's nightly empties the symbol cache of coresymbolicationd before it reboots", () => {
  expect(readFileSync(join(root, "scripts/darwin-ci/lib/agent.ts"), "utf8")).toMatch(
    /^ +"rm -rf \S+\/com\.apple\.coresymbolicationd\/\*",$[^\]]*^ +"shutdown -r now",\s+\]\.join\("; "\)/m,
  );
});

// Not a pin. The nightly wipes the machine it runs on and reboots it, so no test runs it: its text is read.
test("scripts/agent.ts: a Mac's nightly empties the symbol cache of coresymbolicationd before it reboots", () => {
  // `|| true` is a part of it: a removal that fails must not stop the reboot.
  const removal = "{ rm -rf /System/Volumes/Data/System/Library/Caches/com.apple.coresymbolicationd/* || true; }";
  const lines = readFileSync(join(root, "scripts/agent.ts"), "utf8")
    .split("\n")
    .map(line => line.trim());
  // scripts/agent.ts writes the script as string literals, each on a line of its own, with comments between them
  // at most. So the literals from the removal to the first line that is neither are the rest of the script. The
  // same words in a comment, or in a string that is not in the script, do not count.
  const isShell = (line: string) => /^[`'"]/.test(line);
  const rest: string[] = [];
  for (let i = lines.findIndex(line => isShell(line) && line.includes(removal)); i >= 0 && i < lines.length; i++) {
    if (isShell(lines[i])) rest.push(lines[i]);
    else if (!lines[i].startsWith("//")) break;
  }
  expect({
    removal: rest.length > 0,
    rebootAfterIt: rest.some(line => line.includes("shutdown -r now")),
  }).toEqual({ removal: true, rebootAfterIt: true });
});

test("the Node-API tests build against the headers of the Node.js the CI images install, with their clang", () => {
  const harness = readFileSync(join(root, "test/napi/node-napi-tests/harness.ts"), "utf8");
  expect(harness).toContain(`const NODE_HEADERS_VERSION = "${pins.nodejs.version}";`);
  const major = pins.llvm.version.split(".")[0];
  expect(harness).toContain(`? "${locations.llvm}/bin/clang" : "/usr/lib/llvm${major}/bin/clang";`);
});

test.concurrent.each(images.filter(image => image.os === "windows"))(
  "the Node-API tests look for node-gyp's cache where the Windows $arch image puts it",
  image => {
    using dir = tempDir("ci-image-pins", {});
    const harness = readFileSync(join(root, "test/napi/node-napi-tests/harness.ts"), "utf8");
    const cache = JSON.parse(/^const windowsImageCache = (".*");$/m.exec(harness)![1]);
    const bootstrap = readFileSync(join(generateImage(image, String(dir)).directory, "bootstrap.ps1"), "utf8");
    const arch = image.arch === "x64" ? "x64" : "arm64";
    expect(bootstrap).toContain(`'${cache}\\${pins.nodejs.version}\\installVersion'`);
    expect(bootstrap).toContain(`'${cache}\\${pins.nodejs.version}\\${arch}\\node.lib'`);
  },
);
