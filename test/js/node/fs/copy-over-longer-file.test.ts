import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, libcPathForDlopen, tempDir } from "harness";
import {
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  linkSync,
  promises,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFile,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

// XFS and btrfs copy a file by cloning its blocks, which leaves a longer target's end in place. Elsewhere these copies go
// another way.
const block = 64 * 1024;
const lengths = [
  [1, 0],
  [block, 0],
  [2 * block, block],
  [16 * block, block],
  [block, 2 * block],
  [2 * block, block + 100],
  [block, 100],
  [100, block],
  [100, 100],
];

const ways: Record<string, (source: string, target: string) => unknown> = {
  "fs.copyFileSync()": copyFileSync,
  "fs.copyFileSync() with COPYFILE_FICLONE": (source, target) =>
    copyFileSync(source, target, constants.COPYFILE_FICLONE),
  "fs.promises.copyFile()": promises.copyFile,
  "fs.cpSync()": (source, target) => cpSync(source, target),
  "fs.promises.cp()": (source, target) => promises.cp(source, target),
  "Bun.write()": (source, target) => Bun.write(target, Bun.file(source)),
};

const write = (dir: string, before: number, after: number) => {
  const [source, target] = ["source", "target"].map(name => join(dir, name));
  writeFileSync(source, Buffer.alloc(after, "new"));
  writeFileSync(target, Buffer.alloc(before, "old"));
  return [source, target];
};

describe.each(lengths)("a file of %d bytes is replaced by one of %d", (before, after) => {
  test.each(Object.keys(ways))("%s", async way => {
    using dir = tempDir("copy-over-file", {});
    const [source, target] = write(String(dir), before, after);
    await ways[way](source, target);
    expect(statSync(target).size).toBe(after);
    expect(readFileSync(target).equals(readFileSync(source))).toBe(true);
  });
});

// A small file is cloned only if it hasn't changed for a minute. This one is as old as the checkout.
describe.each([0, 100, 2 * block])("a file of %d bytes is replaced by a small one that is old", before => {
  test.each(Object.keys(ways))("%s", async way => {
    using dir = tempDir("copy-old-file", {});
    const source = join(import.meta.dir, "fs-eintr-signal-worker.ts");
    const target = join(String(dir), "target");
    writeFileSync(target, Buffer.alloc(before, "old"));
    await ways[way](source, target);
    expect(readFileSync(target, "utf8")).toBe(readFileSync(source, "utf8"));
  });
});

// Whether this folder is on a file system that clones.
const clones = (() => {
  if (!isLinux) return false;
  using dir = tempDir("copy-clones", {});
  const [source, target] = write(String(dir), 0, block);
  try {
    copyFileSync(source, target, constants.COPYFILE_FICLONE_FORCE);
    return true;
  } catch {
    return false;
  }
})();

test.skipIf(!clones).each(lengths)("COPYFILE_FICLONE_FORCE over %d bytes with %d", (before, after) => {
  using dir = tempDir("copy-force-clone", {});
  const [source, target] = write(String(dir), before, after);
  copyFileSync(source, target, constants.COPYFILE_FICLONE_FORCE);
  expect(statSync(target).size).toBe(after);
  expect(readFileSync(target).equals(readFileSync(source))).toBe(true);
});

const forced: Record<string, (source: string, target: string) => unknown> = {
  "fs.copyFileSync()": (source, target) => copyFileSync(source, target, constants.COPYFILE_FICLONE_FORCE),
  "fs.promises.copyFile()": (source, target) => promises.copyFile(source, target, constants.COPYFILE_FICLONE_FORCE),
};

describe.skipIf(!isLinux).each(Object.keys(forced))("%s with COPYFILE_FICLONE_FORCE", way => {
  test.each(["itself", "a hard link of it", "a symbolic link to it"])("keeps a file copied onto %s", async to => {
    using dir = tempDir("copy-force-onto-itself", {});
    const [source] = write(String(dir), 0, block + 100);
    const link = join(String(dir), "link");
    if (to === "a hard link of it") linkSync(source, link);
    if (to === "a symbolic link to it") symlinkSync(source, link);
    await forced[way](source, to === "itself" ? source : link);
    expect(readFileSync(source).equals(Buffer.alloc(block + 100, "new"))).toBe(true);
    const names = to === "itself" ? ["source", "target"] : ["link", "source", "target"];
    expect(readdirSync(String(dir)).sort()).toEqual(names);
  });

  // A limit for the size of files makes the system refuse the clone, also after the target has been cut.
  test.skipIf(!clones).each([
    [3000, 12_000],
    [4096, 9000],
    [9000, 3000],
  ])("leaves no file that is cut if %d bytes over %d are refused", async (size, before) => {
    using dir = tempDir("copy-force-refused", {
      source: Buffer.alloc(size, "new"),
      target: Buffer.alloc(before, "old"),
      "copy.mjs": `
        import { constants, copyFileSync, promises } from "node:fs";
        try {
          ${way.includes("promises") ? "await promises.copyFile" : "copyFileSync"}("source", "target", constants.COPYFILE_FICLONE_FORCE);
        } catch (error) {
          console.log(error.code);
        }
      `,
    });
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", 'ulimit -f 1 && exec "$0" "$@"', bunExe(), "copy.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: expect.stringMatching(/^E[A-Z]+\n$/),
      stderr: "",
      exitCode: 0,
    });
    const target = join(String(dir), "target");
    if (existsSync(target)) expect(readFileSync(target).equals(Buffer.alloc(before, "old"))).toBe(true);
  });

  test.skipIf(clones).each([0, 100, 2 * block])("leaves a file of %d bytes as it was if it fails", async before => {
    using dir = tempDir("copy-force-fails", {});
    const [source, target] = write(String(dir), before, block);
    const copy = async (to: string) => await forced[way](source, to);
    // What Linux answers for a file system that can't clone. It has one number for ENOTSUP and EOPNOTSUPP.
    const refused = expect.objectContaining({ code: "ENOTSUP", syscall: "copyfile" });
    await expect(copy(target)).rejects.toThrow(refused);
    expect(readFileSync(target).equals(Buffer.alloc(before, "old"))).toBe(true);
    await expect(copy(join(String(dir), "missing"))).rejects.toThrow(refused);
    expect(readdirSync(String(dir)).sort()).toEqual(["source", "target"]);
  });
});

test.each(["fs.copyFileSync()", "fs.promises.copyFile()", "Bun.write()"])(
  "%s onto a hard link of the file",
  async way => {
    using dir = tempDir("copy-onto-itself", {});
    const [source] = write(String(dir), 0, block + 100);
    const link = join(String(dir), "link");
    linkSync(source, link);
    await ways[way](source, link);
    expect(readFileSync(source).equals(Buffer.alloc(block + 100, "new"))).toBe(true);
  },
);

// The target of a clone may not go on behind a source that ends inside a block, and a file is no clone of itself.
test.skipIf(!clones).each([
  ["fs.copyFileSync() over a longer file", "copyFileSync('uneven', 'longer')"],
  ["fs.promises.cp() over a longer file", "await promises.cp('uneven', 'longer')"],
  ["fs.copyFileSync() onto a hard link of the file", "linkSync('uneven', 'link'); copyFileSync('uneven', 'link')"],
])("files are still cloned after %s", async (_, copy) => {
  using dir = tempDir("copy-goes-on-cloning", {
    "copy.mjs": `
      import { dlopen, ptr } from "bun:ffi";
      import { copyFileSync, linkSync, openSync, promises, writeFileSync } from "node:fs";
      writeFileSync("uneven", Buffer.alloc(${block + 100}, "new"));
      writeFileSync("longer", Buffer.alloc(${2 * block}, "old"));
      writeFileSync("large", Buffer.alloc(${16 * block}, "new"));
      ${copy};
      copyFileSync("large", "copy");

      // struct fiemap with room for one extent, whose flags say whether it is shared.
      const { symbols } = dlopen(${JSON.stringify(libcPathForDlopen())}, {
        ioctl: { args: ["i32", "u64", "ptr"], returns: "i32" },
      });
      const map = new DataView(new ArrayBuffer(32 + 56));
      const FS_IOC_FIEMAP = 0xc020660b, FIEMAP_FLAG_SYNC = 1, FIEMAP_EXTENT_SHARED = 0x2000;
      map.setBigUint64(8, ${16 * block}n, true);
      map.setUint32(16, FIEMAP_FLAG_SYNC, true);
      map.setUint32(24, 1, true);
      const result = symbols.ioctl(openSync("copy", "r"), FS_IOC_FIEMAP, ptr(map));
      console.log(result, map.getUint32(20, true), (map.getUint32(32 + 40, true) & FIEMAP_EXTENT_SHARED) !== 0);
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "copy.mjs"],
    // copy_file_range() shares blocks too.
    env: { ...bunEnv, BUN_CONFIG_DISABLE_COPY_FILE_RANGE: "1" },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0 1 true\n", stderr: "", exitCode: 0 });
});

// Windows doesn't cut a file while a process has it mapped, as Git has for a moment when it compares files.
describe.skipIf(!isWindows)("a file that another process has mapped", () => {
  const old = "what the file held, which is longer\n";

  async function mapped() {
    const dir = tempDir("write-mapped-file", {
      source: "new\n",
      target: old,
      "map.mjs": `
        import { dlopen, ptr } from "bun:ffi";
        const { symbols } = dlopen("kernel32.dll", {
          CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "usize"], returns: "usize" },
          CreateFileMappingW: { args: ["usize", "ptr", "u32", "u32", "u32", "ptr"], returns: "usize" },
          MapViewOfFile: { args: ["usize", "u32", "u32", "u32", "usize"], returns: "usize" },
        });
        const GENERIC_READ = 0x80000000, FILE_SHARE_ALL = 7, OPEN_EXISTING = 3, PAGE_READONLY = 2, FILE_MAP_READ = 4;
        const name = Buffer.from("target\\0", "utf16le");
        const file = symbols.CreateFileW(ptr(name), GENERIC_READ, FILE_SHARE_ALL, null, OPEN_EXISTING, 0, 0);
        const mapping = symbols.CreateFileMappingW(file, null, PAGE_READONLY, 0, 0, null);
        console.log(symbols.MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, 0) ? "mapped" : "not mapped");
        process.stdin.resume();
      `,
    });
    const proc = Bun.spawn({
      cmd: [bunExe(), "map.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
    const { value } = await proc.stdout.getReader().read();
    expect(Buffer.from(value!).toString()).toBe("mapped\n");
    return {
      source: join(String(dir), "source"),
      target: join(String(dir), "target"),
      async [Symbol.asyncDispose]() {
        proc.kill();
        await proc.exited;
        dir[Symbol.dispose]();
      },
    };
  }

  const writes: Record<string, (target: string, text: string) => unknown> = {
    "fs.writeFileSync()": writeFileSync,
    "fs.writeFile()": promisify(writeFile),
    "fs.promises.writeFile()": promises.writeFile,
    "Bun.write()": (target, text) => Bun.write(target, text),
  };

  test.each(Object.keys(writes))("%s fails and leaves it as it was", async way => {
    await using files = await mapped();
    const syscall = way.startsWith("fs.") ? "open" : expect.any(String);
    for (const text of ["new\n", ""]) {
      const write = async () => await writes[way](files.target, text);
      await expect(write()).rejects.toThrow(expect.objectContaining({ code: "EUNKNOWN", errno: -4094, syscall }));
      expect(readFileSync(files.target, "utf8")).toBe(old);
    }
  });

  test.each([old.length, 2 * block + 100])(
    "fs.writeFileSync() writes a text of %d bytes, which isn't shorter",
    async size => {
      await using files = await mapped();
      const text = Buffer.alloc(size, "new").toString();
      writeFileSync(files.target, text);
      expect(readFileSync(files.target, "utf8") === text).toBe(true);
    },
  );

  test.each(Object.keys(ways))("%s copies all of a file or nothing", async way => {
    await using files = await mapped();
    const copy = async () => await ways[way](files.source, files.target);
    const error = await copy().then(
      () => undefined,
      error => error,
    );
    if (error) expect(error).toEqual(expect.objectContaining({ code: "EUNKNOWN", errno: -4094 }));
    expect(readFileSync(files.target, "utf8")).toBe(error ? old : "new\n");
  });
});
