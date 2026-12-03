// What is below an open folder is found through its handle, so it works where Windows can't say which path the folder
// has. https://github.com/oven-sh/bun/issues/26192

import { $, Glob } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, canHideFdPaths, dirWithoutFdPaths, isWindows, makeTreeSync, tempDir } from "harness";
import { mkdirSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";

describe.skipIf(!isWindows || !canHideFdPaths()).concurrent("on a volume without a name", () => {
  let place: ReturnType<typeof dirWithoutFdPaths>;
  // `diskpart` does not fit the default of 5 seconds.
  beforeAll(() => void (place = dirWithoutFdPaths()), 60_000);
  afterAll(() => place?.[Symbol.dispose](), 60_000);

  let projects = 0;
  function project(files: Parameters<typeof makeTreeSync>[1]) {
    const dir = join(place.dir, `project-${projects++}`);
    mkdirSync(dir);
    makeTreeSync(dir, files);
    return dir;
  }

  test.each([
    ["cat a.txt sub/b.txt", "ab"],
    ["cat < a.txt", "a"],
    ["echo new > new.txt && echo more >> new.txt && cat new.txt", "new\nmore\n"],
    [`${bunExe().replaceAll("\\", "/")} -e 'console.log(1)' > new.txt && cat new.txt`, "1\n"],
    ["echo gone > nul && ls", "a.txt\nsub\n"],
    ["[[ -f a.txt ]] && [[ -d sub ]] && echo yes", "yes\n"],
    ["ls a.txt", "a.txt\n"],
    ["mv -n a.txt sub/b.txt && cat a.txt sub/b.txt", "ab"],
    ["mv -n a.txt sub && cat sub/a.txt", "a"],
    ["cd sub && cat b.txt ../a.txt && [[ -f ../a.txt ]] && echo up > ../up.txt && ls ..", "baa.txt\nsub\nup.txt\n"],
    ["(cd sub && cat b.txt) && cat a.txt | cat", "ba"],
    [`cd / && [[ -d '${tmpdir().split(sep)[1]}' ]] && cd - && cat a.txt`, "a"],
  ])("$`%s`", async (script, expected) => {
    const dir = project({ "a.txt": "a", "sub/b.txt": "b" });
    const { stdout, stderr, exitCode } = await $`${{ raw: script }}`.cwd(dir).env(bunEnv).nothrow().quiet();
    expect({ stdout: stdout.toString(), stderr: stderr.toString(), exitCode }).toEqual({
      stdout: expected,
      stderr: "",
      exitCode: 0,
    });
  });

  test("Glob finds a literal name", () => {
    const cwd = project({ "a/package.json": "", "b/other.json": "" });
    expect([...new Glob("*/package.json").scanSync({ cwd })]).toEqual([join("a", "package.json")]);
  });

  test("Glob stops at a link that leads back", () => {
    const cwd = project({ "a/b/file.txt": "" });
    symlinkSync(join(cwd, "a"), join(cwd, "a", "b", "back"), "junction");
    expect([...new Glob("**/*.txt").scanSync({ cwd, followSymlinks: true })].sort()).toEqual([
      join("a", "b", "back", "b", "file.txt"),
      join("a", "b", "file.txt"),
    ]);
  });

  test("bun prune goes into a nested node_modules", async () => {
    const root = { name: "root", dependencies: { a: "1.0.0", b: "2.0.0" } };
    const manifest = (name: string, version: string) => JSON.stringify({ name, version });
    const dir = project({
      "package.json": JSON.stringify(root),
      "bun.lock": JSON.stringify({
        lockfileVersion: 1,
        workspaces: { "": root },
        packages: {
          "a": ["a@1.0.0", "", { dependencies: { b: "1.0.0" } }, ""],
          "b": ["b@2.0.0", "", {}, ""],
          "a/b": ["b@1.0.0", "", {}, ""],
        },
      }),
      "node_modules/a/package.json": manifest("a", "1.0.0"),
      "node_modules/b/package.json": manifest("b", "2.0.0"),
      "node_modules/a/node_modules/b/package.json": manifest("b", "1.0.0"),
      "node_modules/a/node_modules/extra/package.json": manifest("extra", "1.0.0"),
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "prune"], cwd: dir, env: bunEnv, stdout: "ignore", stderr: "pipe" });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(readdirSync(join(dir, "node_modules", "a", "node_modules"))).toEqual(["b"]);
    expect(exitCode).toBe(0);
  });

  // Last, because the volume has a name while it runs.
  test.serial("the shell goes up out of a volume that is mounted in a folder", async () => {
    using dir = tempDir("mounted-in-folder", { "mount": {}, "above.txt": "above" });
    const run = (...cmd: string[]) => Bun.spawnSync({ cmd }).stdout.toString();
    const [volume] = run("cmd.exe", "/d", "/c", "dir", "/al", dirname(place.dir)).match(/Volume\{.{36}\}/)!;
    const mount = join(String(dir), "mount");
    run("mountvol", mount, `\\\\?\\${volume}\\`);
    try {
      for (const cwd of [join(mount, "folder"), place.dir]) {
        expect(await $`cat ../../above.txt`.cwd(cwd).text()).toBe("above");
      }
    } finally {
      run("mountvol", mount, "/d");
    }
  });
});
