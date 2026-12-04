// The package manager knows the paths of the folders it opens, so it works where the system can't say which path an
// open file has. https://github.com/oven-sh/bun/issues/26192

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  canHideFdPaths,
  dirWithoutFdPaths,
  hostedGitRepository,
  isWindows,
  makeTreeSync,
} from "harness";
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

describe.skipIf(!canHideFdPaths()).concurrent("without paths of open files", () => {
  let place: ReturnType<typeof dirWithoutFdPaths>;
  beforeAll(() => void (place = dirWithoutFdPaths()), 60_000);
  afterAll(() => place?.[Symbol.dispose](), 60_000);

  let projects = 0;
  function project(files: Parameters<typeof makeTreeSync>[1]) {
    const dir = join(place.dir, `project-${projects++}`);
    mkdirSync(join(dir, ".tmp"), { recursive: true });
    makeTreeSync(dir, files);
    copyFileSync(join(import.meta.dir, "baz-0.0.3.tgz"), join(dir, "baz.tgz"));
    return {
      dir,
      read: (...path: string[]) => readFileSync(join(dir, ...path), "utf8"),
      async bun(args: string[], env: NodeJS.Dict<string> = bunEnv) {
        await using proc = Bun.spawn({
          cmd: [...place.cmd, bunExe(), ...args],
          cwd: dir,
          env: {
            ...env,
            BUN_INSTALL_CACHE_DIR: join(dir, ".cache"),
            BUN_TMPDIR: join(dir, ".tmp"),
          },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode };
      },
    };
  }
  const installed = (count: number) => ({
    stdout: expect.stringContaining(`${count} package${count === 1 ? "" : "s"} installed`),
    stderr: expect.stringContaining("Saved lockfile"),
    exitCode: 0,
  });
  const bazIndex = '#! /usr/bin/env node\n\nconsole.log("run baz");\n';

  describe.each(["hoisted", "isolated"])("--linker %s", linker => {
    test.each(["hardlink", "copyfile", "symlink"])("a tarball and a folder with --backend %s", async backend => {
      const { dir, bun, read } = project({
        "package.json": JSON.stringify({ dependencies: { baz: "file:./baz.tgz", folder: "file:./folder" } }),
        "folder/package.json": JSON.stringify({ name: "folder", version: "1.0.0" }),
        "folder/lib/index.js": "// folder",
      });
      expect(await bun(["install", "--linker", linker, "--backend", backend])).toEqual(installed(2));
      expect({
        baz: read("node_modules", "baz", "index.js"),
        folder: read("node_modules", "folder", "lib", "index.js"),
        isLink: lstatSync(join(dir, "node_modules", "baz", "index.js")).isSymbolicLink(),
      }).toEqual({
        baz: bazIndex,
        folder: "// folder",
        isLink: !isWindows && linker === "hoisted" && backend === "symlink",
      });
    });

    test("a git repository", async () => {
      const url = "https://example.invalid/repo.git";
      using repository = await hostedGitRepository([url], {
        "package.json": JSON.stringify({ name: "repo", version: "1.0.0" }),
        "index.js": "// repo",
      });
      const { bun, read } = project({ "package.json": JSON.stringify({ dependencies: { repo: `git+${url}` } }) });
      expect(await bun(["install", "--linker", linker], repository.env)).toEqual(installed(1));
      expect(read("node_modules", "repo", "index.js")).toBe("// repo");
    });

    test("patchedDependencies", async () => {
      const { bun, read } = project({
        "package.json": JSON.stringify({
          dependencies: { baz: "file:./baz.tgz" },
          patchedDependencies: { "baz@./baz.tgz": "baz.patch" },
        }),
        "baz.patch": [
          "diff --git a/new.js b/new.js",
          "new file mode 100644",
          "--- /dev/null",
          "+++ b/new.js",
          "@@ -0,0 +1 @@",
          "+// new",
          "",
        ].join("\n"),
      });
      expect(await bun(["install", "--linker", linker])).toEqual(installed(1));
      expect([read("node_modules", "baz", "index.js"), read("node_modules", "baz", "new.js")]).toEqual([
        bazIndex,
        "// new\n",
      ]);
    });

    const peer = { peer: "file:./baz.tgz" };
    /** `found()` is whether the script of `addon` has `peer` in a folder above it. */
    async function withScript(root: object, host: object) {
      const { dir, bun, read } = project({});
      for (const manifest of [
        { name: "addon", scripts: { postinstall: `"${bunExe().replaceAll("\\", "/")}" -e "$LOOK"` } },
        { name: "host", dependencies: host },
      ]) {
        const files = { "package/package.json": JSON.stringify({ version: "1.0.0", ...manifest }) };
        writeFileSync(join(dir, `${manifest.name}.tgz`), await new Bun.Archive(files, { compress: "gzip" }).bytes());
      }
      const LOOK = `
        const fs = require("fs"), path = require("path");
        let found = false;
        for (let dir = process.cwd(); dir.includes("node_modules"); dir = path.dirname(dir))
          found ||= fs.existsSync(path.join(dir, "..", "node_modules", "peer", "index.js"));
        fs.writeFileSync(process.env.FOUND, String(found));`;
      return {
        read,
        install(dependencies: object = { addon: "file:./addon.tgz", host: "file:./host.tgz", ...root }) {
          writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies, trustedDependencies: ["addon"] }));
          return bun(["install", "--linker", linker], { ...bunEnv, LOOK, FOUND: join(dir, "found.txt") });
        },
        found: () => read("found.txt"),
        left: () => readdirSync(join(dir, "node_modules")).filter(name => name.startsWith(".bun-")),
      };
    }

    test.each([
      { declarer: "the project", root: peer, host: {}, expected: "true" },
      { declarer: "another dependency", root: {}, host: peer, expected: "false" },
    ])("the script of a dependency, with a name that $declarer has given", async ({ root, host, expected }) => {
      const { install, read, found, left } = await withScript(root, host);
      expect(await install()).toEqual(installed(3));
      const place = linker === "isolated" && host === peer ? [".bun", "node_modules"] : [];
      expect({
        found: found(),
        afterwards: read("node_modules", ...place, "peer", "index.js"),
        left: left(),
      }).toEqual({ found: expected, afterwards: bazIndex, left: [] });
    });

    test.skipIf(linker !== "isolated")(
      "the script of a dependency, with a name that is not given any more",
      async () => {
        const { install, found, left } = await withScript({}, {});
        expect(await install(peer)).toEqual(installed(1));
        expect(await install()).toEqual(installed(2));
        expect({ found: found(), left: left() }).toEqual({ found: "false", left: [] });
      },
    );
  });

  test("package-lock.json is migrated", async () => {
    const root = { name: "root", dependencies: { folder: "file:folder" } };
    const { bun } = project({
      "package.json": JSON.stringify(root),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": root,
          "folder": { version: "1.0.0" },
          "node_modules/folder": { resolved: "folder", link: true },
        },
      }),
      "folder/package.json": JSON.stringify({ name: "folder", version: "1.0.0" }),
    });
    expect(await bun(["install", "--lockfile-only"])).toEqual({
      stdout: expect.stringContaining("Saved bun.lock"),
      stderr: expect.stringContaining("migrated lockfile from package-lock.json"),
      exitCode: 0,
    });
  });

  test("bun pm cache unpack", async () => {
    const { dir, bun, read } = project({
      "package.json": JSON.stringify({ dependencies: { baz: "file:./baz.tgz" } }),
    });
    expect(await bun(["install"])).toEqual(installed(1));
    expect(await bun(["pm", "cache", "pack", "cache.pack"])).toMatchObject({ exitCode: 0 });
    for (const name of [".cache", "node_modules", "baz.tgz"]) rmSync(join(dir, name), { recursive: true });

    expect(await bun(["pm", "cache", "unpack", "cache.pack"])).toMatchObject({ stderr: "", exitCode: 0 });
    expect(await bun(["install", "--frozen-lockfile"])).toMatchObject({ stderr: "", exitCode: 0 });
    expect(read("node_modules", "baz", "index.js")).toBe(bazIndex);
  });

  test.each([
    ["the whole tree", undefined],
    ["a folder in files", ["lib"]],
  ])("bun pm pack names the ignore file that it can't read in %s", async (_, files) => {
    const { dir, bun } = project({
      "package.json": JSON.stringify({ name: "packed", version: "1.0.0", files }),
      "lib/nested/.npmignore": {},
    });
    expect(await bun(["pm", "pack", "--quiet"])).toEqual({
      stdout: "",
      stderr: `EISDIR: failed to read .npmignore at: "${join(dir, "lib", "nested", ".npmignore")}"`,
      exitCode: 1,
    });
  });

  test("bun getcompletes lists node_modules/.bin", async () => {
    const name = isWindows ? "tool.exe" : "tool";
    const { dir, bun } = project({ "package.json": "{}", [`node_modules/.bin/${name}`]: "" });
    chmodSync(join(dir, "node_modules", ".bin", name), 0o755);
    expect(await bun(["getcompletes", "b"])).toEqual({ stdout: name, stderr: "", exitCode: 0 });
  });
});
