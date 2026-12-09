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
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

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

  test("names the file system when a package cannot be linked on an exFAT volume", async () => {
    using dir = tempDir("install-exfat", { cache: {}, volume: {} });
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

      const install = async (name: string, files: Record<string, object>, linker: string, cache: string) => {
        const project = join(mount, name);
        mkdirSync(project);
        for (const [path, json] of Object.entries(files)) {
          mkdirSync(join(project, path, ".."), { recursive: true });
          writeFileSync(join(project, path), JSON.stringify(json));
        }
        copyFileSync(join(import.meta.dir, "bar-0.0.2.tgz"), join(project, "bar-0.0.2.tgz"));
        await using proc = Bun.spawn({
          cmd: [bunExe(), "install", `--linker=${linker}`],
          cwd: project,
          env: { ...bunEnv, BUN_INSTALL_CACHE_DIR: cache },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        // The isolated linker tries to create this link first.
        expect(readdirSync(project).filter(entry => entry.startsWith(".bun-link"))).toEqual([]);
        return { project, stderr, exitCode };
      };

      const cache = join(root, "cache");
      const workspaces = {
        "package.json": { name: "root", workspaces: ["packages/*"], dependencies: { a: "workspace:*" } },
        "packages/a/package.json": { name: "a", version: "1.0.0" },
        "packages/b/package.json": { name: "b", version: "1.0.0" },
        "node_modules/existing/package.json": { name: "existing" },
      };
      const link = {
        "package.json": { name: "root", dependencies: { a: "link:./a" } },
        "a/package.json": { name: "a", version: "1.0.0" },
      };
      const tarball = { "package.json": { name: "root", dependencies: { bar: "file:./bar-0.0.2.tgz" } } };

      await Promise.all([
        ...(
          [
            ["workspaces-hoisted", workspaces, "hoisted"],
            ["workspaces-isolated", workspaces, "isolated"],
            ["link-hoisted", link, "hoisted"],
            ["link-isolated", link, "isolated"],
            ["tarball-isolated", tarball, "isolated"],
          ] as const
        ).map(async ([name, files, linker]) => {
          const { project, stderr, exitCode } = await install(name, files, linker, cache);
          expect({ name, stderr, reports: stderr.split("its file system (exFAT)").length - 1, exitCode }).toEqual({
            name,
            stderr: expect.not.stringContaining("EISDIR"),
            reports: 1,
            exitCode: 1,
          });
          // The isolated linker leaves node_modules alone.
          if (name === "workspaces-isolated") {
            expect(readdirSync(join(project, "node_modules"))).toEqual(["existing"]);
          }
        }),
        // What the error suggests works, with the cache on the same volume too.
        ...[
          ["tarball-hoisted", cache],
          ["tarball-hoisted-cache", join(mount, "cache")],
        ].map(async ([name, cacheDir]) => {
          const { project, stderr, exitCode } = await install(name, tarball, "hoisted", cacheDir);
          expect({ name, stderr, exitCode }).toEqual({ name, stderr: expect.any(String), exitCode: 0 });
          expect(existsSync(join(project, "node_modules", "bar", "package.json"))).toBe(true);
        }),
      ]);
    } finally {
      diskpart(root, "detach.txt", [`select vdisk file="${vhd}"`, `detach vdisk`]);
    }
  }, 60_000); // diskpart creates, formats and mounts a volume
});
