// `-t` and `-n` configure without the lock of the build directory, so making the graph must change nothing on disk.
// What configure knows the content of goes through `n.file()`, and what is in its way through `n.remove()`.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const scripts = join(import.meta.dirname, "..", "..", "..", "scripts");

const writes =
  /(?<!\w)(?:writeIfChanged|writeFiles|Bun\.write|createWriteStream|linkSync|writeSync|(?:appendFile|chmod|copyFile|cp|mkdir|mkdtemp|rename|rm|rmdir|symlink|truncate|unlink|utimes|writeFile)(?:Sync)?)\(/;

/** Modules that configure loads for something else than what writes in them. */
const allowed: Record<string, string> = {
  "agent.ts": "installs the CI agent",
  "build/aot-source-lists.ts": "its command line",
  "build/ci-images/spec.ts": "steps of a bake, and its command line",
  "build/config.ts": "linkNdkRuntimesIntoClang(), for provision()",
  "build/deps/webkit.ts": "a scratch directory in tmpdir()",
  "build/download.ts": "for provision() and fetch-cli.ts",
  "build/fetch-cli.ts": "its command line",
  "build/fs.ts": "writeIfChanged()",
  "build/graph.ts": "writeFiles()",
  "build/macos-sdk.ts": "ensureMacosSdk(), for provision()",
  "build/rust/plan.ts": "its command line",
  "build/winsysroot.ts": "ensureWindowsSysroot(), for provision()",
  "buildkite.ts": "getReleaseBaseCommits(), a scratch clone in tmpdir() for the pipeline of a release branch",
};

test("a write is seen however it is reached", () => {
  const seen = (calls: string[]) => calls.filter(call => writes.test(call));
  const written = [
    "mkdirSync(a)",
    "fs.promises.rm(a)",
    "  .writeFile(a)",
    "Bun.write(a)",
    "n.writeFiles()",
    "writeSync(a)",
  ];
  expect(seen(written)).toEqual(written);
  expect(seen(["n.file(a)", "n.remove(a)", "link(n)", "confirm(a)", "process.stderr.write(a)"])).toEqual([]);
});

test("no module that makes the graph writes a file", () => {
  const loaded = new Map<string, string>();
  const load = (file: string) => {
    if (loaded.has(file)) return;
    const text = readFileSync(file, "utf8");
    loaded.set(file, text);
    for (const [, from] of text.matchAll(/^(?:import|export) (?!type )[^;]*? from "(\.[^"]+)";/gm)) {
      load(resolve(dirname(file), from));
    }
  };
  load(join(scripts, "build", "configure.ts"));
  expect(loaded.size).toBeGreaterThan(40);

  const writers = [...loaded]
    .filter(([, text]) => text.split("\n").some(line => !/^\s*(?:\/\/|\/?\*)/.test(line) && writes.test(line)))
    .map(([file]) => relative(scripts, file).replaceAll("\\", "/"));
  expect(writers.sort()).toEqual(Object.keys(allowed));
});
