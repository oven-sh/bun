import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import {
  copyFileSync,
  cpSync,
  promises,
  readFileSync,
  statSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

// A file that is written again is opened without O_TRUNC, and gets its size afterwards.
const ways: Record<string, (path: string, text: string, source: string) => unknown> = {
  "fs.writeFileSync()": (path, text) => writeFileSync(path, text),
  "fs.writeFileSync() with bytes": (path, text) => writeFileSync(path, Buffer.from(text)),
  "fs.promises.writeFile()": (path, text) => promises.writeFile(path, text),
  "fs.copyFileSync()": (path, _, source) => copyFileSync(source, path),
  "fs.promises.copyFile()": (path, _, source) => promises.copyFile(source, path),
  "fs.cpSync()": (path, _, source) => cpSync(source, path),
  "fs.promises.cp()": (path, _, source) => promises.cp(source, path),
  "Bun.write() with text": (path, text) => Bun.write(path, text),
  "Bun.write() with bytes": (path, text) => Bun.write(path, Buffer.from(text)),
  "Bun.write() with a file": (path, _, source) => Bun.write(path, Bun.file(source)),
};

describe.concurrent.each(Object.keys(ways))("%s", way => {
  const lengths = [0, 1, 100, 5000, 300_000];

  test("leaves nothing of what the file held", async () => {
    using dir = tempDir("file-size-after-write", {});
    const path = join(String(dir), "file");
    const source = join(String(dir), "source");
    for (const before of lengths) {
      for (const after of lengths) {
        const text = Buffer.alloc(after, "new").toString();
        writeFileSync(source, text);
        writeFileSync(path, Buffer.alloc(before, "old"));
        await ways[way](path, text, source);
        expect({ before, after, size: statSync(path).size }).toEqual({ before, after, size: after });
        expect(readFileSync(path, "utf8") === text).toBe(true);
      }
    }
  });
});

test.each(["fs.writeFileSync()", "fs.promises.writeFile()"])(
  "%s of nothing to an empty file sets its time",
  async way => {
    using dir = tempDir("file-time-after-write", { file: "" });
    const path = join(String(dir), "file");
    utimesSync(path, 1000, 1000);
    await ways[way](path, "", "");
    expect(statSync(path).mtimeMs).toBeGreaterThan(1_000_000);
  },
);

test.skipIf(isWindows)("a file that has no size can be written", async () => {
  writeFileSync("/dev/null", "text");
  await promises.writeFile("/dev/null", "text");
  expect(await Bun.write("/dev/null", "text")).toBe(4);
});

// Runs a command with a file system of 2 MB at `small`, where a user may mount one.
const inSmallDisk = (...command: string[]) => [
  ...["unshare", "--user", "--map-root-user", "--mount", "sh", "-c"],
  'mount -t tmpfs -o size=2m tmpfs small && exec "$0" "$@"',
  ...command,
];
const canFillDisk = (() => {
  if (!isLinux) return false;
  using dir = tempDir("small-disk", { small: {} });
  try {
    return Bun.spawnSync({ cmd: inSmallDisk("true"), cwd: String(dir), stdio: ["ignore", "ignore", "ignore"] }).success;
  } catch {
    return false;
  }
})();

const copies = Object.keys(ways).filter(way => /cp|copy|with a file/i.test(way));
describe.skipIf(!canFillDisk).concurrent("a copy that fills the disk leaves only what it has copied", () => {
  test.each(copies)("%s", async way => {
    using dir = tempDir("copy-fills-disk", {
      small: {},
      source: Buffer.alloc(6_000_000, "new"),
      "copy.mjs": `
        import { copyFileSync, cpSync, promises, readFileSync, writeFileSync } from "node:fs";
        const source = readFileSync("source");
        for (const before of [0, 1_000_000]) {
          writeFileSync("small/target", Buffer.alloc(before, "old"));
          let code;
          try {
            await (${ways[way]})("small/target", "", "source");
          } catch (error) {
            code = error.code;
          }
          const target = readFileSync("small/target");
          console.log(code, target.length > 0, target.length < source.length, target.equals(source.subarray(0, target.length)));
        }
      `,
    });
    await using proc = Bun.spawn({
      cmd: inSmallDisk(bunExe(), "copy.mjs"),
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "ENOSPC true true true\n".repeat(2),
      stderr: "",
      exitCode: 0,
    });
  });
});

describe.skipIf(!isLinux).concurrent("a copy that fails halfway leaves only what it has copied", () => {
  test.each(copies)("%s", async way => {
    using dir = tempDir("copy-fails-halfway", {
      small: Buffer.alloc(4096, "new"),
      large: Buffer.alloc(1_000_000, "new"),
      "over-small": Buffer.alloc(10_000, "old"),
      "over-large": Buffer.alloc(2_000_000, "old"),
      "copy.mjs": `
        import { copyFileSync, cpSync, promises, readFileSync } from "node:fs";
        for (const name of ["small", "large"]) {
          const source = readFileSync(name);
          for (const path of ["new-" + name, "over-" + name]) {
            let code;
            try {
              await (${ways[way]})(path, "", name);
            } catch (error) {
              code = error.code;
            }
            const target = readFileSync(path);
            console.log(code, target.length > 0, target.length < source.length, target.equals(source.subarray(0, target.length)));
          }
        }
      `,
    });
    await using proc = Bun.spawn({
      // Files can't get longer than 1 or 2 KB, depending on the shell.
      cmd: ["sh", "-c", 'ulimit -f 2 && exec "$0" "$@"', bunExe(), "copy.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "EFBIG true true true\n".repeat(4),
      stderr: "",
      exitCode: 0,
    });
  });
});

test.skipIf(isWindows)("Bun.write() of a small new file to a named pipe and a device", async () => {
  using dir = tempDir("small-copy-to-pipe", { source: "new" });
  const [source, pipe] = ["source", "pipe"].map(name => join(String(dir), name));
  expect(Bun.spawnSync({ cmd: ["mkfifo", pipe] }).success).toBe(true);
  const [written, text] = await Promise.all([Bun.write(pipe, Bun.file(source)), Bun.file(pipe).text()]);
  expect({ written, text }).toEqual({ written: 3, text: "new" });
  expect(await Bun.write("/dev/null", Bun.file(source))).toBe(3);
  expect(statSync("/dev/null").isCharacterDevice()).toBe(true);
});

test.skipIf(isWindows)("Bun.write() of a file that gets shorter meanwhile leaves only what it has copied", async () => {
  using dir = tempDir("copy-of-shorter-file", {});
  const [source, target] = ["source", "target"].map(name => join(String(dir), name));
  const text = Buffer.alloc(8 * 1024 * 1024, "n");
  for (let round = 0; round < 12; round++) {
    writeFileSync(source, text);
    const written = Bun.write(target, Bun.file(source));
    // At another point of the copy each time.
    const start = performance.now();
    while (performance.now() - start < round / 10);
    truncateSync(source, 64 * 1024);
    await written;
    const copy = readFileSync(target);
    expect(copy.equals(text.subarray(0, copy.length))).toBe(true);
  }
});
