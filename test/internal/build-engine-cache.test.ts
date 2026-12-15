import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import "../../scripts/build/config.ts";
import type { Config } from "../../scripts/build/config.ts";
import { emitEngineCache } from "../../scripts/build/engine-cache.ts";
import { Graph } from "../../scripts/build/graph.ts";

const defaults = {
  build: "build",
  jscHash: "a",
  flags: "-O2",
  compiler: "23.1.1",
  config: "#define A 1",
  bunFlags: "-O2",
};

function graphOf(cwd: string, changes: Partial<typeof defaults> = {}) {
  const { build, jscHash, flags, compiler, config, bunFlags } = { ...defaults, ...changes };
  const buildDir = join(cwd, build);
  const n = new Graph({ buildDir });
  n.rule("cc", { command: "cc $cflags $in -o $out", description: "cc" });
  n.rule("dep_gen", { command: "$cmd", description: "$desc", cwd: "$cwd", stream: { name: "$name" } });
  const inputs = [join(cwd, "vendor/jsc/VM.cpp"), n.file("cc.txt", compiler)];
  n.build({ rule: "cc", outputs: ["VM.o"], inputs, vars: { cflags: `${flags} -I${buildDir}` } });
  const part = { edges: [...n.edges], files: [n.file("cmakeconfig.h", config)] };
  n.build({ rule: "cc", outputs: ["bun"], inputs: ["VM.o"], vars: { cflags: bunFlags } });
  const cfg = { cwd, buildDir, cacheDir: join(cwd, "cache"), engineCache: cwd, jscHash, host: { os: "linux" } };
  emitEngineCache(n, cfg as Config, part);
  return { n, archive: n.target("engine-archive").inputs[0] };
}

test.each([
  ["jscHash", true],
  ["flags", true],
  ["compiler", true],
  ["config", true],
  ["bunFlags", false],
  ["build", false],
])("whether another %s is another key: %p", (name, differs) => {
  using dir = tempDir("engine-key", {});
  const [before, after] = [{}, { [name]: "other" }].map(changes => basename(graphOf(String(dir), changes).archive));
  expect(before !== after).toBe(differs);
});

test("an archive takes the place of the engine's edges alone", () => {
  using dir = tempDir("engine-hit", {});
  const miss = graphOf(String(dir));
  writeFileSync(miss.archive, "");
  const hit = graphOf(String(dir));
  expect([miss, hit].map(({ n }) => n.description(n.target("VM.o")))).toEqual(["cc", "engine unpack"]);
  expect(hit.n.target("bun")).toEqual(miss.n.target("bun"));
});

// Git's tar takes the drive letter of an archive's path for a host.
test.skipIf(isWindows)(
  "unpacking restores what changed, and refuses other generated sources",
  async () => {
    using dir = tempDir("engine-archive", {
      "engine-list.json": JSON.stringify({ key: "k", files: ["VM.o"], directories: ["icu"], compiledWith: ["ids.h"] }),
      "VM.o": "object",
      "icu/a.h": "header",
      "ids.h": "ids",
    });
    const at = (path: string) => join(String(dir), path);
    const run = async (command: string) => {
      const cmd = [bunExe(), join(import.meta.dirname, "../../scripts/build/engine-cli.ts"), command, at("k.tar.gz")];
      await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stdout: "ignore", stderr: "pipe" });
      return await Promise.all([proc.stderr.text(), proc.exited]);
    };
    expect(await run("manifest")).toEqual(["", 0]);
    expect(await run("pack")).toEqual(["", 0]);
    rmSync(at("VM.o"));
    const { mtimeMs } = statSync(at("icu/a.h"));
    expect(await run("unpack")).toEqual(["", 0]);
    expect([readFileSync(at("VM.o"), "utf8"), statSync(at("icu/a.h")).mtimeMs]).toEqual(["object", mtimeMs]);
    writeFileSync(at("ids.h"), "other");
    expect(await run("unpack")).toEqual([expect.stringContaining("was compiled with another ids.h"), 1]);
  },
  30_000,
);
