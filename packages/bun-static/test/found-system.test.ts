// What test/fuzzers/system has found. Each program names its cases, and runs one at a time.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
async function run(...cmd: string[]) {
  using cwd = tempDir("bun-static-found", {});
  await using proc = Bun.spawn({
    cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
    stderr: "pipe",
    env: bunEnv,
    cwd: `${cwd}`,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent.skipIf(!hasTier)("found in the system library", () => {
  test.each([
    ["library.js", ["--without", "inference", "--check"]],
    ["prelude.js", ["--without", "inference"]],
    ["prelude.js", ["--without", "parts"]],
    ["inherited.js", ["--without", "inference"]],
    ["inherited.js", ["--without", "parts"]],
    ["network.js", ["--without", "inference"]],
    ["slow-peers.js", ["--without", "inference"]],
    ["added-names.js", ["--without", "inference"]],
    ["descriptors.js", ["--without", "inference"]],
  ])("%s %j", async (file, flags) => {
    using directory = tempDir("bun-static-found", {});
    const [source, output] = [join(import.meta.dir, "found/system", file), `${directory}/main`];
    expect(await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, ...flags)).toMatchObject({
      exitCode: 0,
    });
    for (const name of (await run(bunExe(), source)).stdout.trim().split(",")) {
      const expected = await run(bunExe(), source, name);
      expect({ name, ...expected }).toEqual({ name, stdout: expect.stringMatching(/./), stderr: "", exitCode: 0 });
      expect({ name, ...(await run(output, name)) }).toEqual({ name, ...expected });
    }
  });

  test("files need no engine when Object.prototype has something that is no option", async () => {
    using directory = tempDir("bun-static-found", {
      "main.js": `import fs from "node:fs";
        Object.prototype.helper = () => {};
        fs.writeFileSync("a", "text");
        console.log(fs.existsSync("a"), fs.readFileSync("a", { encoding: "utf8" }));`,
    });
    const output = `${directory}/main`;
    const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${output}.js`, "-o", output);
    expect(built).toMatchObject({ exitCode: 0 });
    expect(await run("env", "BUN_STATIC_STATS=1", output)).toEqual({
      stdout: "true text\n",
      stderr: expect.not.stringContaining("starting the engine"),
      exitCode: 0,
    });
  });

  test.skipIf(isASAN)("input that outgrows the heap", async () => {
    using directory = tempDir("bun-static-found", {});
    const [source, output] = [join(import.meta.dir, "found/system/floods.js"), `${directory}/main`];
    const built = await run(
      bunExe(),
      join(import.meta.dir, "../cli.ts"),
      source,
      "-o",
      output,
      "--without",
      "inference",
    );
    expect(built).toMatchObject({ exitCode: 0 });
    const names = ["response", "output", "unreadOutput"];
    const stdout = names.map(name => `${name} RangeError\n`).join("");
    expect(await run(output, ...names)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });
});
