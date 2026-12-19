// Programs in parts that have to start the engine.
import { describe, expect, test } from "bun:test";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const PROGRAMS = join(import.meta.dir, "engine");

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env: bunEnv, cwd });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const build = (cwd: string, ...args: string[]) =>
  run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "-o", "main", "--without", "inference", ...args);

describe.concurrent.skipIf(!hasTier)("parts and the engine", () => {
  test.each(readdirSync(PROGRAMS))("%s", async name => {
    using cwd = tempDir("bun-static-engine", {});
    const expected = await run(`${cwd}`, bunExe(), join(PROGRAMS, name));
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    for (const flags of [["--check"], []]) {
      expect(await build(`${cwd}`, join(PROGRAMS, name), ...flags)).toMatchObject({ exitCode: 0 });
      expect(await run(`${cwd}`, `${cwd}/main`)).toEqual(expected);
    }
  });

  const cc = Bun.which("cc") ?? Bun.which("clang");
  test.skipIf(!cc).each([
    ["lifetimes", "--check"],
    ["lifetimes", "--without closed --check"],
    ["lifetimes", "--without inference"],
  ])("an addon and %s %s", async (name, flags) => {
    using cwd = tempDir("bun-static-engine", {});
    const at = (path: string) => join(import.meta.dir, path);
    const compile = [cc!, "-shared", "-fPIC", `-I${at("../../../src/runtime/napi")}`, at("addons/addon.c")];
    expect(await run(`${cwd}`, ...compile, "-o", "addon.node")).toMatchObject({ stderr: "", exitCode: 0 });
    // A closed program frees none of those objects.
    const [entry, args] = [at(`addons/${name}.js`), [`${cwd}/addon.node`, flags.includes("without") ? "frees" : ""]];
    const expected = await run(`${cwd}`, bunExe(), entry, ...args);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    const built = await run(`${cwd}`, bunExe(), at("../cli.ts"), entry, "-o", "main", ...flags.split(" "));
    expect(built).toMatchObject({ exitCode: 0 });
    expect(await run(`${cwd}`, `${cwd}/main`, ...args)).toEqual(expected);
  });

  test("an import of a member that may be replaced, without the system library", async () => {
    using cwd = tempDir("bun-static-engine", {
      "main.js": `import { constants } from "node:fs";
        import query from "node:querystring";
        query.constants = 1;
        console.log(constants.R_OK);`,
    });
    expect((await build(`${cwd}`, "main.js", "--without", "inference,system")).stderr).toContain("no system library");
    expect(await run(`${cwd}`, `${cwd}/main`)).toEqual({ stdout: "4\n", stderr: "", exitCode: 0 });
  });

  test("other entries and assets keep their names", async () => {
    using cwd = tempDir("bun-static-engine", {
      "app/bin/main.js": `import { readFileSync } from "node:fs";
        import data from "../data.bin" with { type: "file" };
        const at = name => import.meta.dir + name;
        console.log(data, readFileSync(data, "utf8"), readFileSync(at("/addon.node"), "utf8"));
        try { require("../lib/addon.node") } catch (error) { console.log(error.code) }
        await import(process.cwd() + "/late.js");
        new Worker(at("/jobs/sum.js")).onmessage = event => console.log(event.data);`,
      "app/jobs/sum.ts": "postMessage(1 + (2 as number));",
      "late.js": "console.log('late');",
      "app/data.bin": "data",
      "app/lib/addon.node": "addon",
    });
    const entries = ["app/bin/main.js", "app/jobs/sum.ts", "app/lib/addon.node"];
    expect((await build(`${cwd}`, ...entries, "--root", "app/bin")).stderr).toContain("is not inside the root");
    expect(await build(`${cwd}`, ...entries, "--asset-naming", "[name].[ext]", "--allow-code-from-disk")).toMatchObject(
      { exitCode: 0 },
    );
    rmSync(`${cwd}/app`, { recursive: true });
    expect(await run(`${cwd}`, `${cwd}/main`)).toEqual({
      stdout: "/$bunfs/root/data.bin data addon\nERR_DLOPEN_FAILED\nlate\n3\n",
      stderr: "",
      exitCode: 0,
    });
  });
});
