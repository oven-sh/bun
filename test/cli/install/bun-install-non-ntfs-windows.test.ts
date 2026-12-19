// Volumes that are not NTFS. exFAT and FAT32 have neither symlinks nor junctions, and
// `FileRenameInformationEx`, the NT rename class bun replaces `bun.lock` with,
// is only implemented by NTFS, so exFAT and FAT32 volumes need the legacy
// `FileRenameInformation` fallback. https://github.com/oven-sh/bun/issues/10169

import { dlopen } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

// `net session` exits non-zero with "Access is denied" unless the process is
// elevated; diskpart's `create vdisk` / `attach vdisk` need elevation too.
const isElevatedWindows =
  isWindows && Bun.spawnSync({ cmd: ["net", "session"], stdio: ["ignore", "ignore", "ignore"] }).exitCode === 0;

function diskpart(root: string, name: string, lines: string[]) {
  const scriptPath = join(root, name);
  writeFileSync(scriptPath, lines.join("\r\n") + "\r\n");
  const { stdout, stderr, exitCode } = Bun.spawnSync({
    cmd: ["diskpart", "/s", scriptPath],
    stdio: ["ignore", "pipe", "pipe"],
  });
  return { exitCode, output: `${stdout}${stderr}` };
}

// From the volume itself: `Get-Volume` asks a service, which may not know of a new volume yet.
function fileSystemOf(mount: string) {
  const { symbols, close } = dlopen("kernel32.dll", {
    GetVolumeInformationW: { args: ["ptr", "ptr", "u32", "ptr", "ptr", "ptr", "ptr", "u32"], returns: "i32" },
  });
  const name = Buffer.alloc(64);
  symbols.GetVolumeInformationW(
    Buffer.from(mount + "\\\0", "utf16le"),
    null,
    0,
    null,
    null,
    null,
    name,
    name.length / 2,
  );
  close();
  return name.toString("utf16le").replaceAll("\0", "");
}

describe.skipIf(!isElevatedWindows)("bun install on a non-NTFS Windows volume", () => {
  test("saves and replaces bun.lock in a project on a FAT32 volume", async () => {
    using dir = tempDir("install-fat32", {});
    const root = String(dir);
    // diskpart's `assign mount=` needs an existing, empty NTFS directory.
    const mount = join(root, "volume");
    mkdirSync(mount);
    const vhd = join(root, "fat32.vhd");

    // 64 MB keeps the FAT32 formatter above its ~33 MB floor while the
    // expandable backing file stays a few MB on disk.
    const created = diskpart(root, "create.txt", [
      `create vdisk file="${vhd}" maximum=64 type=expandable`,
      `select vdisk file="${vhd}"`,
      `attach vdisk`,
      `create partition primary`,
      `format fs=fat32 quick`,
      `assign mount="${mount}"`,
    ]);
    try {
      // diskpart's text is localized, so only the exit code is asserted here;
      // `output` rides along to make a setup failure's diff readable.
      expect(created).toEqual({ exitCode: 0, output: expect.any(String) });

      // Locale-independent proof that diskpart created, formatted (FAT32, not
      // NTFS), and mounted the volume.
      expect(fileSystemOf(mount)).toBe("FAT32");

      // Match every report on the issue: install cache on NTFS, project (and
      // therefore bun.lock and node_modules) on the non-NTFS volume.
      const cache = join(root, "cache");
      mkdirSync(cache);
      const project = join(mount, "project");
      mkdirSync(project);
      const lockPath = join(project, "bun.lock");
      const manifest = (dependencies: Record<string, string>) =>
        JSON.stringify({ name: "fat32-project", version: "1.0.0", dependencies });
      copyFileSync(join(import.meta.dir, "bar-0.0.2.tgz"), join(project, "bar-0.0.2.tgz"));
      copyFileSync(join(import.meta.dir, "baz-0.0.3.tgz"), join(project, "baz-0.0.3.tgz"));
      writeFileSync(join(project, "package.json"), manifest({ bar: "file:./bar-0.0.2.tgz" }));

      // The first run creates bun.lock. The second adds a dependency so bun has
      // to re-save (an unchanged install skips the save entirely) and replace
      // the existing lockfile through the same rename.
      let lockAfterCreate = "";
      for (const run of ["create", "replace"]) {
        if (run === "replace") {
          writeFileSync(
            join(project, "package.json"),
            manifest({ bar: "file:./bar-0.0.2.tgz", baz: "file:./baz-0.0.3.tgz" }),
          );
        }
        await using proc = Bun.spawn({
          cmd: [bunExe(), "install"],
          cwd: project,
          env: { ...bunEnv, BUN_INSTALL_CACHE_DIR: cache },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ run, exitCode, stdout, stderr }).toEqual({
          run,
          exitCode: 0,
          stdout: expect.any(String),
          stderr: expect.any(String),
        });
        expect(existsSync(lockPath)).toBe(true);
        if (run === "create") lockAfterCreate = readFileSync(lockPath, "utf8");
      }

      // The second save replaced the lockfile the first one wrote.
      const lockAfterReplace = readFileSync(lockPath, "utf8");
      expect(lockAfterReplace).toContain("baz-0.0.3.tgz");
      expect(lockAfterReplace).not.toBe(lockAfterCreate);

      // The dependencies were linked onto the FAT32 volume, not just resolved.
      expect(JSON.parse(readFileSync(join(project, "node_modules", "bar", "package.json"), "utf8"))).toEqual({
        name: "bar",
        version: "0.0.2",
      });

      // FAT32 supports neither POSIX delete semantics nor links.
      const volumePath = (name: string) => join(mount, "files", name);
      mkdirSync(volumePath("subdir"), { recursive: true });
      writeFileSync(volumePath("read-only"), "abc", { mode: 0o444 });
      expect(statSync(volumePath("read-only"))).toMatchObject({ size: 3, mode: 0o100444 });
      expect(await Bun.write(volumePath("copy"), Bun.file(volumePath("read-only")), { mode: 0o666 })).toBe(3);
      renameSync(volumePath("copy"), volumePath("renamed"));
      expect(() => symlinkSync(volumePath("subdir"), volumePath("junction"), "junction")).toThrow();
      unlinkSync(volumePath("read-only"));
      rmdirSync(volumePath("subdir"));
      expect(readdirSync(volumePath("."))).toEqual(["renamed"]);
    } finally {
      // The vdisk has to be detached before `dir`'s disposal can remove the
      // mount point and the backing .vhd; failures here are non-actionable.
      diskpart(root, "detach.txt", [`select vdisk file="${vhd}"`, `detach vdisk`]);
    }
  }, 60_000); // diskpart creates, formats and mounts a volume

  test("copies what it cannot link on an exFAT volume", async () => {
    using dir = tempDir("install-exfat", { volume: {} });
    const root = String(dir);
    const mount = join(root, "volume");
    const vhd = join(root, "exfat.vhd");
    const created = diskpart(root, "create.txt", [
      `create vdisk file="${vhd}" maximum=64 type=expandable`,
      `select vdisk file="${vhd}"`,
      `attach vdisk`,
      `create partition primary`,
      `format fs=exfat quick`,
      `assign mount="${mount}"`,
    ]);
    try {
      expect(created).toEqual({ exitCode: 0, output: expect.any(String) });
      expect(fileSystemOf(mount)).toBe("exFAT");

      const run = async (project: string, args: string[], cache = join(root, "cache")) => {
        await using proc = Bun.spawn({
          cmd: [bunExe(), ...args],
          cwd: project,
          env: { ...bunEnv, BUN_INSTALL_CACHE_DIR: cache, BUN_INSTALL: join(root, "home") },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ project, args, stderr, exitCode }).toEqual({
          project,
          args,
          stderr: expect.not.stringContaining("EISDIR"),
          exitCode: 0,
        });
        if (!args.includes("--verbose")) expect(stderr).not.toContain("this file system");
        return { stdout, stderr };
      };
      const create = (name: string, files: Record<string, string | object>) => {
        const project = join(mount, name);
        for (const [path, contents] of Object.entries(files)) {
          mkdirSync(join(project, path, ".."), { recursive: true });
          writeFileSync(join(project, path), typeof contents === "string" ? contents : JSON.stringify(contents));
        }
        return project;
      };
      const tgz = (name: string) => join(import.meta.dir, name).replaceAll("\\", "/");
      const tarball = { "package.json": { name: "root", dependencies: { bar: `file:${tgz("bar-0.0.2.tgz")}` } } };

      await Promise.all([
        ...["auto", "isolated", "hoisted"].map(async linker => {
          const project = create(`workspaces-${linker}`, {
            "package.json": {
              name: "root",
              workspaces: ["packages/*"],
              // The root's `dep` is not the one that `a` depends on.
              dependencies: { a: "workspace:*", dep: "file:./dep" },
            },
            "dep/package.json": { name: "dep", version: "1.0.0" },
            "packages/a/package.json": {
              name: "a",
              version: "1.0.0",
              scripts: { postinstall: `${JSON.stringify(bunExe())} script.js` },
              dependencies: { dep: `file:${tgz("bar-0.0.2.tgz")}` },
            },
            "packages/a/index.js": "module.exports = 'first ' + require('dep/package.json').name;",
            "packages/a/script.js":
              "require('fs').writeFileSync('made.js', 'module.exports = ' + JSON.stringify(__dirname))",
            "packages/b/package.json": {
              name: "b",
              version: "1.0.0",
              scripts: { postinstall: `${JSON.stringify(bunExe())} script.js` },
              dependencies: { a: "workspace:*" },
            },
            "packages/b/script.js": "require('fs').writeFileSync('loaded.txt', require('a'))",
            "packages/b/index.js": "console.log(require('a'))",
          });
          const args = linker === "auto" ? ["install"] : ["install", `--linker=${linker}`];
          await run(project, args);
          // The script of `b` loaded the copy of `a`, with its own `dep`.
          expect(readFileSync(join(project, "packages", "b", "loaded.txt"), "utf8")).toBe("first bar");
          expect((await run(project, ["packages/b/index.js"])).stdout).toBe("first bar\n");
          // The workspace itself resolves its own dependencies too.
          expect((await run(project, ["-p", "require('./packages/a')"])).stdout).toBe("first bar\n");

          // The script ran in the workspace, and the copy has what it made.
          const { stdout } = await run(project, ["-p", "require('a/made.js')"]);
          expect(basename(dirname(stdout.trim()))).toBe("packages");
          expect(readdirSync(project).filter(entry => entry.startsWith(".bun-link"))).toEqual([]);

          // The next install copies the workspace again.
          writeFileSync(
            join(project, "packages", "a", "index.js"),
            "module.exports = 'second ' + require('dep/package.json').name;",
          );
          rmSync(join(project, "packages", "a", "made.js"));
          writeFileSync(join(project, "node_modules", "kept.txt"), "");
          // As if the first install had run in a directory that was spelled differently.
          const marker = join(project, "node_modules", "a", ".bun-copy");
          writeFileSync(marker, readFileSync(marker, "utf8").replace("workspaces-", "WORKSPACES-"));
          await run(project, args);
          expect((await run(project, ["packages/b/index.js"])).stdout).toBe("second bar\n");
          expect({
            ranScriptAgain: existsSync(join(project, "packages", "a", "made.js")),
            keptNodeModules: existsSync(join(project, "node_modules", "kept.txt")),
          }).toEqual({ ranScriptAgain: false, keptNodeModules: true });

          // Without a `dep` of its own, the copy of the workspace finds the root's.
          writeFileSync(
            join(project, "packages", "a", "package.json"),
            JSON.stringify({ name: "a", version: "1.0.0" }),
          );
          await run(project, args);
          expect((await run(project, ["packages/b/index.js"])).stdout).toBe("second dep\n");

          rmSync(join(project, "packages", "b"), { recursive: true });
          await run(project, args);
          expect(existsSync(join(project, "node_modules", "b"))).toBe(false);
        }),
        ...["isolated", "hoisted"].map(async linker => {
          const project = create(`link-${linker}`, {
            "package.json": { name: "root", dependencies: { a: "link:./a" } },
            "a/package.json": { name: "a", version: "1.0.0" },
            "a/index.js": "module.exports = 'linked'",
          });
          const { stderr } = await run(project, ["install", `--linker=${linker}`, "--verbose"]);
          expect(stderr).toContain("this file system (exFAT) supports neither symlinks nor junctions");
          expect(stderr).toContain(`run "bun install" again after changing`);
          expect(stderr.includes("Using the hoisted linker")).toBe(linker === "isolated");
          expect((await run(project, ["-p", "require('a')"])).stdout).toBe("linked\n");

          // The working directory of a process cannot be renamed or deleted.
          await using holder = Bun.spawn({
            cmd: [bunExe(), "-e", "console.log('ready'); await Bun.stdin.text()"],
            cwd: join(project, "node_modules", "a"),
            env: bunEnv,
            stdin: "pipe",
            stdout: "pipe",
          });
          expect((await holder.stdout.getReader().read()).done).toBe(false);
          writeFileSync(join(project, "a", "index.js"), "module.exports = 'edited'");
          await run(project, ["install", `--linker=${linker}`]);
          expect((await run(project, ["-p", "require('a')"])).stdout).toBe("edited\n");
        }),
        (async () => {
          // A failed isolated install left its store behind, which selects that linker again.
          const project = create("leftover-store", { ...tarball, "node_modules/.bun/bar/package.json": {} });
          await run(project, ["install"]);
          expect({
            store: existsSync(join(project, "node_modules", ".bun")),
            bar: existsSync(join(project, "node_modules", "bar", "package.json")),
          }).toEqual({ store: false, bar: true });
        })(),
        (async () => {
          // Says which folder it ran in.
          const postinstall = `${JSON.stringify(bunExe())} -e "require('fs').writeFileSync('made.txt', process.cwd())"`;
          const manifest = (folder: string, trustedDependencies: string[]) => ({
            name: "root",
            dependencies: { a: `link:./${folder}` },
            trustedDependencies,
          });
          const project = create("scripts", {
            "package.json": manifest("one", []),
            "one/package.json": { name: "a", version: "1.0.0", scripts: { postinstall } },
            "two/package.json": { name: "a", version: "1.0.0", scripts: { postinstall } },
          });
          const made = () => basename(readFileSync(join(project, "node_modules", "a", "made.txt"), "utf8"));

          await run(project, ["install"]);
          expect(existsSync(join(project, "one", "made.txt"))).toBe(false);

          // It runs the scripts in the original and updates the copy. The next install keeps that.
          await run(project, ["pm", "trust", "a"]);
          expect(made()).toBe("one");
          await run(project, ["install"]);
          expect(made()).toBe("one");

          // The same name for another folder is another package, whose scripts have not run.
          writeFileSync(join(project, "package.json"), JSON.stringify(manifest("two", ["a"])));
          await run(project, ["install"]);
          expect(made()).toBe("two");
        })(),
        (async () => {
          const project = create("root-dependency", {
            "package.json": {
              name: "root",
              version: "1.0.0",
              workspaces: ["packages/*"],
              dependencies: { dep: "file:./dep" },
              scripts: { prepare: `${JSON.stringify(bunExe())} -e "require('fs').writeFileSync('made.txt', '')"` },
            },
            "dep/package.json": { name: "dep", version: "1.0.0" },
            "packages/a/package.json": {
              name: "a",
              version: "1.0.0",
              dependencies: { root: "workspace:*", dep: `file:${tgz("bar-0.0.2.tgz")}` },
            },
          });
          await run(project, ["install"]);
          // The copy of the project has what its script made.
          expect(existsSync(join(project, "node_modules", "root", "made.txt"))).toBe(true);

          // The folder to edit is the workspace's own, not the one in its copy.
          const { stdout } = await run(project, ["patch", "bar"]);
          expect(stdout.replaceAll("\\", "/")).toContain("  packages/a/node_modules/dep");
        })(),
        (async () => {
          const postinstall = `${JSON.stringify(bunExe())} -e "require('fs').writeFileSync('made.txt', '')"`;
          const project = create("marker", {
            "package.json": { name: "root", dependencies: { dep: "file:./dep.tgz" } },
            "elsewhere/package.json": { name: "dep", version: "1.0.0", scripts: { postinstall } },
          });
          // The package claims to be a copy of a folder that is not its own.
          const archive = new Bun.Archive({
            "package/package.json": JSON.stringify({ name: "dep", version: "1.0.0", scripts: { postinstall } }),
            "package/.bun-copy": join(project, "elsewhere"),
          });
          await Bun.write(join(project, "dep.tgz"), Bun.gzipSync(await archive.bytes()));
          await run(project, ["install"]);
          await run(project, ["pm", "trust", "dep"]);
          expect(existsSync(join(project, "node_modules", "dep", "made.txt"))).toBe(true);
          expect(existsSync(join(project, "elsewhere", "made.txt"))).toBe(false);
        })(),
        (async () => {
          // A folder's dependency on the project is linked file by file.
          const project = create("file-by-file", {
            "package.json": { name: "root", dependencies: { sub: "file:./sub" } },
            "sub/package.json": { name: "sub", version: "1.0.0", dependencies: { root: "file:.." } },
            "sub/index.js": "module.exports = require('root')",
          });
          for (const text of ["first", "second"]) {
            writeFileSync(join(project, "index.js"), `module.exports = '${text}'`);
            await run(project, ["install"]);
            expect((await run(project, ["-p", "require('sub')"])).stdout).toBe(`${text}\n`);
          }
        })(),
        (async () => {
          const postinstall = `${JSON.stringify(bunExe())} -e "require('fs').writeFileSync('made.txt', '')"`;
          const project = create("trust-in-workspace", {
            "package.json": { name: "root", workspaces: ["packages/*"], dependencies: { dep: "file:./dep" } },
            "dep/package.json": { name: "dep", version: "1.0.0" },
            "packages/a/package.json": { name: "a", version: "1.0.0", dependencies: { dep: "file:./dep.tgz" } },
          });
          const archive = new Bun.Archive({
            "package/package.json": JSON.stringify({ name: "dep", version: "2.0.0", scripts: { postinstall } }),
          });
          await Bun.write(join(project, "packages", "a", "dep.tgz"), Bun.gzipSync(await archive.bytes()));
          const made = () => ({
            workspace: existsSync(join(project, "packages", "a", "node_modules", "dep", "made.txt")),
            copy: existsSync(join(project, "node_modules", "a", "node_modules", "dep", "made.txt")),
          });
          await run(project, ["install"]);
          expect(made()).toEqual({ workspace: false, copy: false });
          await run(project, ["pm", "trust", "dep"]);
          expect(made()).toEqual({ workspace: true, copy: true });
        })(),
        (async () => {
          const folder = create("link-chain", {
            "a/package.json": { name: "a", dependencies: { b: "link:../b" } },
            "b/package.json": { name: "b", dependencies: { c: "link:../c", "@scope/d": "link:../d" } },
            "b/index.js": "module.exports = require('c').leaf + ' ' + (require('c').d === require('@scope/d'))",
            "c/package.json": { name: "c", dependencies: { "@scope/d": "link:../d", leaf: "file:./leaf" } },
            "c/index.js": "module.exports = { leaf: require('leaf'), d: require('@scope/d') }",
            "c/leaf/package.json": { name: "leaf" },
            "c/leaf/index.js": "module.exports = 'leaf'",
            "d/package.json": { name: "@scope/d" },
            "d/index.js": "module.exports = {}",
          });
          for (const name of ["c", "b", "a"]) await run(join(folder, name), ["install"]);
          // As with links, `c` has its own packages, and there is one instance of `d`.
          expect((await run(join(folder, "a"), ["-p", "require('b')"])).stdout).toBe("leaf true\n");
        })(),
        (async () => {
          const folder = create("link-cycle", {
            "a/package.json": { name: "a", dependencies: { b: "link:../b" } },
            "b/package.json": { name: "b", dependencies: { a: "link:../a" } },
          });
          for (const name of ["a", "b", "a"]) await run(join(folder, name), ["install"]);
          const entries = readdirSync(join(folder, "a", "node_modules", "b", "node_modules", "a"));
          expect(entries.sort()).toEqual([".bun-copy", "bun.lock", "package.json"]);
        })(),
        (async () => {
          // Only a migrated lockfile gives a `link:` package dependencies.
          const project = create("link-dependencies", {
            "package.json": { name: "root", dependencies: { a: "link:./a", bar: "file:./bar" } },
            "bar/package.json": { name: "bar", version: "1.0.0" },
            "a/package.json": { name: "a", version: "1.0.0" },
            "yarn.lock": [
              "# yarn lockfile v1\n",
              '"a@link:./a":\n  version "0.0.0"\n  dependencies:\n    bar "file:./bar.tgz"\n',
              '"bar@file:./bar":\n  version "1.0.0"\n',
              '"bar@file:./bar.tgz":\n  version "0.0.2"\n  resolved "file:./bar.tgz"\n',
            ].join("\n"),
          });
          copyFileSync(tgz("bar-0.0.2.tgz"), join(project, "bar.tgz"));
          await run(project, ["install"]);
          writeFileSync(join(project, "a", "node_modules", "bar", "kept.txt"), "");
          await run(project, ["install"]);
          expect(existsSync(join(project, "node_modules", "a", "node_modules", "bar", "kept.txt"))).toBe(true);

          // As with a link, its own packages are not the project's to prune.
          await Bun.write(join(project, "a", "node_modules", "own", "package.json"), JSON.stringify({ name: "own" }));
          await run(project, ["install"]);
          expect(readFileSync(join(project, "bun.lock"), "utf8")).toContain('"a/bar"');
          await Bun.write(join(project, "node_modules", "extra", "package.json"), JSON.stringify({ name: "extra" }));
          await run(project, ["prune"]);
          expect({
            own: existsSync(join(project, "node_modules", "a", "node_modules", "own")),
            extra: existsSync(join(project, "node_modules", "extra")),
          }).toEqual({ own: true, extra: false });
        })(),
        // Equal markers make the nested package a duplicate, unless they are longer than any path.
        ...[false, true].map(async tooLong => {
          const longestPath = 32767 * 3; // MAX_PATH_BYTES - 1
          const marker = Buffer.alloc(longestPath + Number(tooLong), "a").toString();
          const project = create(`long-marker-${tooLong}`, {
            "package.json": { name: "root", dependencies: { a: "link:./a" } },
            "a/package.json": { name: "a" },
            "a/node_modules/x/.bun-copy": marker,
            "a/node_modules/x/node_modules/x/.bun-copy": marker,
          });
          await run(project, ["install"]);
          const outer = join(project, "node_modules", "a", "node_modules", "x");
          expect({
            outer: existsSync(outer),
            nested: existsSync(join(outer, "node_modules", "x")),
          }).toEqual({ outer: true, nested: tooLong });
        }),
        (async () => {
          const project = create("optional", {
            "package.json": { name: "root", optionalDependencies: { a: "link:./a" }, trustedDependencies: ["a"] },
            "a/package.json": { name: "a", version: "1.0.0", scripts: { postinstall: "exit 1" } },
          });
          await run(project, ["install"]);
          expect(existsSync(join(project, "node_modules", "a"))).toBe(false);
        })(),
        (async () => {
          const project = create("prune", {
            "package.json": { name: "root", workspaces: ["packages/*"], dependencies: { "@scope/dep": "file:./dep" } },
            "dep/package.json": { name: "dep", version: "1.0.0" },
            "packages/a/package.json": { name: "a", devDependencies: { "@scope/dep": `file:${tgz("bar-0.0.2.tgz")}` } },
          });
          const inCopy = join(project, "node_modules", "a", "node_modules", "@scope", "dep");
          await run(project, ["install"]);
          expect(existsSync(inCopy)).toBe(true);
          await run(project, ["prune", "--production"]);
          expect({
            workspace: existsSync(join(project, "node_modules", "a", "package.json")),
            dep: existsSync(inCopy),
          }).toEqual({ workspace: true, dep: false });
        })(),
        (async () => {
          const project = create("shipped-folder", {
            "package.json": { name: "root", dependencies: { dep: "file:./dep.tgz" } },
          });
          const archive = new Bun.Archive({
            "package/package.json": JSON.stringify({ name: "dep", dependencies: { inner: "file:./inner" } }),
            "package/index.js": "module.exports = require('inner')",
            "package/inner/package.json": JSON.stringify({ name: "inner" }),
            "package/inner/index.js": "module.exports = 'inner'",
          });
          await Bun.write(join(project, "dep.tgz"), Bun.gzipSync(await archive.bytes()));
          await run(project, ["install"]);

          // A copy that was interrupted is made again.
          const inner = join(project, "node_modules", "dep", "node_modules", "inner");
          writeFileSync(join(inner, ".bun-copy"), "");
          rmSync(join(inner, "index.js"));
          await run(project, ["install"]);
          expect((await run(project, ["-p", "require('dep')"])).stdout).toBe("inner\n");
        })(),
        (async () => {
          const postinstall = `${JSON.stringify(bunExe())} -e "require('fs').writeFileSync('made.txt', '')"`;
          const folder = create("bun-link", {
            "app/package.json": { name: "app", dependencies: { lib: "link:lib" } },
            "lib/package.json": { name: "lib", version: "1.0.0", scripts: { postinstall } },
          });
          const app = join(folder, "app");
          const made = () => ({
            original: existsSync(join(folder, "lib", "made.txt")),
            copy: existsSync(join(app, "node_modules", "lib", "made.txt")),
          });
          await run(join(folder, "lib"), ["link"]);
          await run(app, ["install"]);

          // The global directory leads to the original, so nothing runs without it.
          await using proc = Bun.spawn({
            cmd: [bunExe(), "pm", "trust", "lib"],
            cwd: app,
            env: { ...bunEnv, BUN_INSTALL_GLOBAL_DIR: join(app, "package.json") },
            stdout: "ignore",
            stderr: "pipe",
          });
          const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
          expect(stderr).toContain("global");
          expect({ ...made(), exitCode }).toEqual({ original: false, copy: false, exitCode: 1 });

          await run(app, ["pm", "trust", "lib"]);
          expect(made()).toEqual({ original: true, copy: true });
        })(),
        ...["link:.", "file:."].map(async (version, index) => {
          const project = create(`self-${index}`, {
            "package.json": { name: "root", dependencies: { self: version } },
            ".git/HEAD": "",
          });
          for (const text of ["first", "second"]) {
            writeFileSync(join(project, "index.js"), `module.exports = '${text}'`);
            await run(project, ["install"]);
            expect((await run(project, ["-p", "require('self')"])).stdout).toBe(`${text}\n`);
          }
          expect(existsSync(join(project, "node_modules", "self", ".git"))).toBe(false);
          expect(existsSync(join(project, "node_modules", "self", "node_modules"))).toBe(false);

          // A copy that was interrupted is made again.
          writeFileSync(join(project, "node_modules", "self", ".bun-copy"), "");
          rmSync(join(project, "node_modules", "self", "index.js"));
          await run(project, ["install"]);
          expect((await run(project, ["-p", "require('self')"])).stdout).toBe("second\n");
        }),
        ...["isolated", "hoisted"].map(async linker => {
          const project = create(`tarball-${linker}`, tarball);
          // The cache is on the same volume.
          const args = ["install", `--linker=${linker}`, "--verbose"];
          const { stderr } = await run(project, args, join(mount, `cache-${linker}`));
          expect(stderr).not.toContain("copied instead of linked");
          expect(existsSync(join(project, "node_modules", "bar", "package.json"))).toBe(true);
        }),
      ]);
    } finally {
      diskpart(root, "detach.txt", [`select vdisk file="${vhd}"`, `detach vdisk`]);
    }
  }, 60_000); // diskpart creates, formats and mounts a volume
});
