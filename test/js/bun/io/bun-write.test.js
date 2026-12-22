import { describe, expect, it, test } from "bun:test";
import fs, { mkdirSync } from "fs";
import {
  bunEnv,
  bunExe,
  bunRun,
  exampleHtml,
  exampleSite,
  gcTick,
  isASAN,
  isLinux,
  isMacOS,
  isWindows,
  tempDir,
  withoutAggressiveGC,
} from "harness";
import { mkfifo } from "mkfifo";
import { once } from "node:events";
import http from "node:http";
import os from "node:os";
import { finished } from "node:stream/promises";
import path, { join } from "path";
import { asyncIterableBodyShapes, settled as settledBody } from "../../web/streams/async-iterable-body-shapes";
import { drain, fill, openFifo, untilWatched } from "./fifo-helpers";

// Whether the folder that the tests write to is on a file system that clones.
const clones = (() => {
  if (!isLinux) return false;
  using dir = tempDir("bun-write-clones", { source: Buffer.alloc(4096, "a") });
  try {
    fs.copyFileSync(join(String(dir), "source"), join(String(dir), "target"), fs.constants.COPYFILE_FICLONE_FORCE);
    return true;
  } catch {
    return false;
  }
})();

let i = 0;
const IS_UV_FS_COPYFILE_DISABLED =
  process.platform === "win32" && process.env.BUN_FEATURE_FLAG_DISABLE_UV_FS_COPYFILE === "1";

(isWindows ? describe : describe.concurrent)("Bun.write", () => {
  process.platform === "win32" && process.env.BUN_FEATURE_FLAG_DISABLE_UV_FS_COPYFILE === "1";

  it("Bun.write blob", async () => {
    using tmpbase = tempDir("bun-write-blob", {});
    await Bun.write(
      Bun.file(join(tmpbase, "response-file.test.txt")),
      Bun.file(path.resolve(import.meta.dir, "fetch.js.txt")),
    );
    await gcTick();
    await Bun.write(Bun.file(join(tmpbase, "response-file.test.txt")), "blah blah blha");
    await gcTick();
    await Bun.write(Bun.file(join(tmpbase, "response-file.test.txt")), new Uint32Array(1024));
    await gcTick();
    await Bun.write(join(tmpbase, "response-file.test.txt"), new Uint32Array(1024));
    await gcTick();
    expect(await Bun.write(new TextEncoder().encode(tmpbase + "response-file.test.txt"), new Uint32Array(1024))).toBe(
      new Uint32Array(1024).byteLength,
    );
    await gcTick();
  });

  describe("large file", () => {
    it("write large file (text)", async () => {
      using tmpbase = tempDir("large-file-text", {});
      const filename = tmpbase + `bun-test-large-file-${Date.now()}.txt`;
      const content = "https://www.iana.org/assignments/media-types/media-types.xhtml,".repeat(10000);

      try {
        unlinkSync(filename);
      } catch (e) {}
      await Bun.write(filename, content);
      expect(await Bun.file(filename).text()).toBe(content);

      try {
        unlinkSync(filename);
      } catch (e) {}
    });

    it("write large file (bytes)", async () => {
      using tmpbase = tempDir("large-file-bytes", {});
      const filename = tmpbase + `bun-test-large-file-${Date.now()}.txt`;
      const content = "https://www.iana.org/assignments/media-types/media-types.xhtml,".repeat(10000);

      try {
        unlinkSync(filename + ".bytes");
      } catch (e) {}
      var bytes = new TextEncoder().encode(content);
      const written = await Bun.write(filename + ".bytes", bytes);
      expect(written).toBe(bytes.byteLength);
      expect(new Buffer(await Bun.file(filename + ".bytes").arrayBuffer()).equals(bytes)).toBe(true);

      try {
        unlinkSync(filename + ".bytes");
      } catch (e) {}
    });

    it("write large file (Blob)", async () => {
      using tmpbase = tempDir("large-file-blob", {});
      const filename = tmpbase + `bun-test-large-file-${Date.now()}.txt`;
      const content = "https://www.iana.org/assignments/media-types/media-types.xhtml,".repeat(10000);

      try {
        unlinkSync(filename + ".blob");
      } catch (e) {}
      var bytes = new Blob([content]);
      await Bun.write(filename + ".blob", bytes);
      expect(await Bun.file(filename + ".blob").text()).toBe(content);

      try {
        unlinkSync(filename + ".blob");
      } catch (e) {}
    });
  });

  it("Bun.file not found returns ENOENT", async () => {
    try {
      await gcTick();
      await Bun.file(join("does", "not", "exist.txt")).text();
      await gcTick();
    } catch (exception) {
      expect(exception.code).toBe("ENOENT");
    }
    await gcTick();
  });

  it("Bun.write file not found returns ENOENT, issue#6336", async () => {
    using tmpbase = tempDir("bun-write-enoent", {});
    const dst = Bun.file(path.join(tmpbase, join("does", "not", "exist.txt")));
    fs.rmSync(join(tmpbase, "does"), { force: true, recursive: true });

    try {
      await gcTick();
      await Bun.write(dst, "", { createPath: false });
      await gcTick();
      expect.unreachable();
    } catch (exception) {
      expect(exception.code).toBe("ENOENT");
      expect(exception.path).toBe(dst.name);
    }

    const src = Bun.file(path.join(tmpbase, `test-bun-write-${Date.now()}.txt`));

    await Bun.write(src, "");
    try {
      await gcTick();
      await Bun.write(dst, src, { createPath: false });
      await gcTick();
    } catch (exception) {
      expect(exception.code).toBe("ENOENT");
      expect(exception.path).toBe(dst.name);
    } finally {
      fs.unlinkSync(src.name);
    }
  });

  describe.each(["plain-ascii-missing.txt", "surro-\ud800-gate.txt"])(
    "Bun.write(dest, Bun.file(missing source)) rejects with ENOENT (%s)",
    basename => {
      it("rejects instead of crashing", async () => {
        using dir = tempDir("bun-write-missing-src", {});
        const fixture = `
          const { join } = require("path");
          const dir = ${JSON.stringify(String(dir))};
          const src = Bun.file(join(dir, ${JSON.stringify(basename)}));
          try {
            await Bun.write(join(dir, "dest.txt"), src);
            console.log("UNEXPECTED: write resolved");
          } catch (e) {
            console.log("CODE=" + e.code);
            console.log("PATH_IS_SRC=" + (e.path === src.name));
          }
        `;
        await using proc = Bun.spawn({
          cmd: [bunExe(), "-e", fixture],
          env: bunEnv,
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect(stdout).toContain("CODE=ENOENT");
        if (isWindows) {
          expect(stdout).toContain("PATH_IS_SRC=true");
        }
        expect(stderr).toBe("");
        expect(exitCode).toBe(0);
      });

      it("with destination directory that does not exist", async () => {
        using dir = tempDir("bun-write-missing-src-dest", {});
        const fixture = `
          const { join } = require("path");
          const dir = ${JSON.stringify(String(dir))};
          const src = Bun.file(join(dir, ${JSON.stringify(basename)}));
          try {
            await Bun.write(join(dir, "sub", "dir", "dest.txt"), src);
            console.log("UNEXPECTED: write resolved");
          } catch (e) {
            console.log("CODE=" + e.code);
          }
        `;
        await using proc = Bun.spawn({
          cmd: [bunExe(), "-e", fixture],
          env: bunEnv,
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect(stdout).toContain("CODE=ENOENT");
        expect(stderr).toBe("");
        expect(exitCode).toBe(0);
      });
    },
  );

  it("Bun.write(dest, Bun.file(src)) creates missing destination directory", async () => {
    using dir = tempDir("bun-write-mkdirp-dest", {
      "src.txt": "copy me",
    });
    const fixture = `
      const { join } = require("path");
      const dir = ${JSON.stringify(String(dir))};
      const dest = join(dir, "a", "b", "dest.txt");
      await Bun.write(dest, Bun.file(join(dir, "src.txt")));
      console.log(await Bun.file(dest).text());
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("copy me");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  it("Bun.write('', Bun.file(src)) rejects with ENOENT", async () => {
    using dir = tempDir("bun-write-empty-dest", { file: "x" });
    const script = `
      import fs from "node:fs";
      const results = new Set();
      for (let i = 0; i < 20; i++) {
        await Bun.write("earlier", Bun.file("file"));
        fs.rmSync("earlier");
        results.add(await Bun.write("", Bun.file("file")).then(() => "copied", err => err.code));
        results.add(fs.readdirSync(".").join());
        fs.rmSync("earlier", { force: true });
      }
      console.log(JSON.stringify([...results]));
    `;
    // The earlier path is in a buffer of the thread that copied to it.
    expect(await bunRun(["--cwd", String(dir), "-e", script], { UV_THREADPOOL_SIZE: "2" })).toSpawn(
      '["ENOENT","file"]',
    );
  });

  it("Bun.write('out.txt', 'string')", async () => {
    using tmpbase = tempDir("bun-write-string", {});
    const outpath = path.join(tmpbase, "out." + ((Math.random() * 102400) | 0).toString(32) + "txt");
    for (let erase of [true, false]) {
      if (erase) {
        try {
          fs.unlinkSync(outpath);
        } catch (e) {}
      }
      await gcTick();
      expect(await Bun.write(outpath, "string")).toBe("string".length);
      await gcTick();
      const out = Bun.file(outpath);
      await gcTick();
      expect(await out.text()).toBe("string");
      await gcTick();
      expect(await out.text()).toBe(fs.readFileSync(outpath, "utf8"));
      await gcTick();
    }
  });

  it("Bun.file -> Bun.file", async () => {
    using tmpbase = tempDir("bun-file-to-file", {});
    try {
      fs.unlinkSync(path.join(tmpbase, "fetch.js.in"));
    } catch (e) {}
    await gcTick();
    try {
      fs.unlinkSync(path.join(tmpbase, "fetch.js.out"));
    } catch (e) {}
    await gcTick();

    fs.writeFileSync(tmpbase + "fetch.js.in", exampleHtml);
    await gcTick();
    {
      const result = await Bun.write(Bun.file(tmpbase + "fetch.js.out"), Bun.file(tmpbase + "fetch.js.in"));
      await gcTick();
      expect(await Bun.file(tmpbase + "fetch.js.out").text()).toBe(exampleHtml);
      await gcTick();
    }

    {
      await Bun.write(
        Bun.file(tmpbase + "fetch.js.in").slice(0, (exampleHtml.length / 2) | 0),
        Bun.file(tmpbase + "fetch.js.out"),
      );
      expect(await Bun.file(tmpbase + "fetch.js.in").text()).toBe(
        exampleHtml.substring(0, (exampleHtml.length / 2) | 0),
      );
    }

    {
      await gcTick();
      await Bun.write(tmpbase + "fetch.js.in", Bun.file(tmpbase + "fetch.js.out"));
      await gcTick();
      expect(await Bun.file(tmpbase + "fetch.js.in").text()).toBe(exampleHtml);
    }
  });

  // https://github.com/oven-sh/bun/issues/42060
  it("Bun.write(existing path, Bun.file(src)) resolves to the number of bytes copied", async () => {
    using dir = tempDir("bun-write-existing-dest", {
      "existing.bin": "placeholder",
    });
    const size = 1024 * 1024 + 7;
    const src = join(String(dir), "src.bin");
    await Bun.write(src, new Uint8Array(size).fill(7));
    const existing = join(String(dir), "existing.bin");

    expect(await Bun.write(existing, Bun.file(src))).toBe(size);
    expect(fs.statSync(existing).size).toBe(size);

    expect(await Bun.write(Bun.file(existing).slice(0, 1000), Bun.file(src))).toBe(1000);
    expect(fs.statSync(existing).size).toBe(1000);

    const small = join(String(dir), "small.bin");
    await Bun.write(small, new Uint8Array(100).fill(9));
    expect(await Bun.write(Bun.file(existing).slice(0, 1000), Bun.file(small))).toBe(100);
    expect(fs.statSync(existing).size).toBe(100);
  });

  describe("a part of a file", () => {
    const makeBytes = size => Buffer.alloc(size, Buffer.from(Array.from({ length: 251 }, (_, i) => i)));
    // The large one is written in several parts, and has its room reserved on Linux.
    const sizes = [0, 300, 20_000, 5_000_000];
    const slices = [
      [0, 10],
      [10_003, 10_013],
      [10_003],
      [-10],
      [-20, -10],
      [0, -10],
      [100, -100],
      [4096, 8192],
      [5, 5],
      [0, 0],
      [19_995, 9_000_000],
      [9_000_000],
    ];

    it.each(sizes)("Bun.write() writes a slice of %d bytes", async size => {
      using dir = tempDir("bun-write-slice", { "longer": Buffer.alloc(size + 100, "x").toString() });
      const [source, target, longer] = ["source", "target", "longer"].map(name => join(String(dir), name));
      const bytes = makeBytes(size);
      fs.writeFileSync(source, bytes);
      const write = async (to, from) => [await Bun.write(to, from), fs.readFileSync(target)];
      for (const slice of slices) {
        const expected = bytes.subarray(...slice);
        const isRight = ([count, written]) => [slice, count, written.length, written.equals(expected)];
        const right = [slice, expected.length, expected.length, true];
        const part = () => Bun.file(source).slice(...slice);
        fs.rmSync(target, { force: true });
        expect(isRight(await write(target, part()))).toEqual(right);
        fs.copyFileSync(longer, target);
        expect(isRight(await write(target, part()))).toEqual(right);
        expect(isRight(await write(Bun.file(target), new Response(part())))).toEqual(right);
        expect(isRight([await Bun.file(target).write(part()), fs.readFileSync(target)])).toEqual(right);
        fs.rmSync(target);
        const fd = fs.openSync(target, "w");
        try {
          expect(isRight(await write(Bun.file(fd), part()))).toEqual(right);
        } finally {
          fs.closeSync(fd);
        }
        fs.copyFileSync(longer, target);
        const known = Bun.file(target);
        expect(known.size).toBe(size + 100);
        expect(isRight(await write(known, part()))).toEqual(right);
      }
      if (size < 1000) return;
      expect(await write(target, Bun.file(source).slice(100, 1000).slice(10, 20))).toEqual([
        10,
        bytes.subarray(110, 120),
      ]);
      expect(await write(Bun.file(target).slice(0, 5), Bun.file(source).slice(100))).toEqual([
        5,
        bytes.subarray(100, 105),
      ]);
    });

    it("slices of one descriptor that are read at the same time get their own bytes", async () => {
      using dir = tempDir("bun-write-slices-of-descriptor", {});
      const source = join(String(dir), "source");
      const bytes = makeBytes(4_000_000);
      fs.writeFileSync(source, bytes);
      const fd = fs.openSync(source, "r");
      try {
        const file = Bun.file(fd);
        const readers = [
          slice => slice.bytes(),
          slice => new Response(slice).bytes(),
          slice => new Response(slice.stream()).bytes(),
          async slice => Buffer.concat(await Array.fromAsync(slice.stream())),
          async (slice, name) => {
            await Bun.write(join(String(dir), name), slice);
            return fs.readFileSync(join(String(dir), name));
          },
        ];
        for (let round = 0; round < 5; round++) {
          const ranges = Array.from({ length: 15 }, (_, i) => [1 + i * 240_007, 1 + i * 240_007 + 400_000]);
          const read = await Promise.all(
            ranges.map((range, i) => readers[i % readers.length](file.slice(...range), `target-${i}`)),
          );
          expect(read.map((got, i) => bytes.subarray(...ranges[i]).equals(got))).toEqual(ranges.map(() => true));
        }
      } finally {
        fs.closeSync(fd);
      }
    });

    it("a slice ends where the program said, also if the file grows", async () => {
      using dir = tempDir("bun-write-slice-grows", {});
      const source = join(String(dir), "source");
      const bytes = makeBytes(3_000_000);
      const read = [];
      for (const end of [undefined, 2_500_000]) {
        fs.writeFileSync(source, bytes.subarray(0, 1000));
        const reads = Array.from({ length: 20 }, () => Bun.file(source).slice(100, end).bytes());
        fs.appendFileSync(source, bytes.subarray(1000));
        for (const got of await Promise.all(reads)) read.push(bytes.subarray(100, 100 + got.length).equals(got));
        expect(await Bun.file(source).slice(100, end).bytes()).toEqual(new Uint8Array(bytes.subarray(100, end)));
      }
      expect(read).toEqual(read.map(() => true));
    });

    it("a slice of a descriptor can be streamed twice", async () => {
      using dir = tempDir("bun-write-slice-streamed-twice", { source: "0123456789" });
      const fd = fs.openSync(join(String(dir), "source"), "r");
      try {
        const slices = [Bun.file(fd).slice(2, 5), Bun.file(fd).slice(0, 3)];
        const read = [];
        for (const slice of [...slices, ...slices])
          read.push(Buffer.concat(await Array.fromAsync(slice.stream())).toString());
        expect(read).toEqual(["234", "012", "234", "012"]);
      } finally {
        fs.closeSync(fd);
      }
    });

    it.skipIf(isWindows)("a slice leaves its descriptor behind the bytes it has read", async () => {
      using dir = tempDir("bun-write-slice-position", { source: "0123456789" });
      const fd = fs.openSync(join(String(dir), "source"), "r");
      try {
        const position = () => fs.readFileSync(fd, "utf8");
        expect(await Bun.file(fd).slice(2, 5).text()).toBe("234");
        expect(position()).toBe("56789");
        await Bun.write(join(String(dir), "target"), Bun.file(fd).slice(4, 8));
        expect(position()).toBe("89");
        const slice = Bun.file(fd).slice(2, 8);
        fs.truncateSync(join(String(dir), "source"), 5);
        expect(await Bun.write(join(String(dir), "target"), slice)).toBe(3);
        fs.appendFileSync(join(String(dir), "source"), "abc");
        expect(position()).toBe("abc");
        expect(await Bun.file(fd).slice(1, 1).text()).toBe("");
        expect(await Bun.file(fd).slice(100, 200).text()).toBe("");
        expect(position()).toBe("");
        fs.appendFileSync(join(String(dir), "source"), Buffer.alloc(92, "d"));
        expect(position()).toBe("");
      } finally {
        fs.closeSync(fd);
      }
    });

    it("a slice that begins far behind the end of a file is empty", async () => {
      using dir = tempDir("bun-write-far-slice", { empty: "", short: "0123456789" });
      const target = join(String(dir), "target");
      for (const name of ["empty", "short"]) {
        for (const start of [100, 2 ** 33, 2 ** 45, 2 ** 51]) {
          fs.writeFileSync(target, "before");
          const written = await Bun.write(target, Bun.file(join(String(dir), name)).slice(start));
          expect([name, start, written, fs.readFileSync(target, "utf8")]).toEqual([name, start, 0, ""]);
        }
      }
    });

    it.skipIf(!clones)("a slice shares its blocks with the file", async () => {
      using dir = tempDir("bun-write-slice-shares", {});
      const [source, target] = ["source", "target"].map(name => join(String(dir), name));
      const bytes = makeBytes(16 * 1024 * 1024);
      fs.writeFileSync(source, bytes);
      fs.copyFileSync(source, target, fs.constants.COPYFILE_FICLONE_FORCE);
      const writtenBytes = () => Number(/^write_bytes: (\d+)$/m.exec(fs.readFileSync("/proc/self/io", "utf8"))[1]);
      const before = writtenBytes();
      expect(await Bun.write(target, Bun.file(source).slice(65536))).toBe(bytes.length - 65536);
      expect(writtenBytes() - before).toBeLessThan(bytes.length / 2);
      expect(bytes.subarray(65536).equals(fs.readFileSync(target))).toBe(true);
    });

    it("a negative index of Bun.file().slice() counts from the end of the file", async () => {
      using dir = tempDir("bun-file-negative-slice", { "digits": "0123456789" });
      const digits = join(String(dir), "digits");
      const texts = [];
      for (const slice of [[-3], [-3, -1], [2, -2], [-100, 2], [-2, 100], [-1, 3]])
        texts.push(
          await Bun.file(digits)
            .slice(...slice)
            .text(),
        );
      expect(texts).toEqual(["789", "78", "234567", "01", "89", ""]);
      expect(await Bun.file(digits).slice(4).slice(-2).text()).toBe("89");
      expect(await Bun.file(digits).slice(0, 6).slice(-2).text()).toBe("45");
      expect(Bun.file(digits).slice(-3).size).toBe(3);
      const missing = Bun.file(join(String(dir), "none")).slice(-3);
      await expect(missing.text()).rejects.toThrow("ENOENT");
    });

    it("the .size of a slice is what the file has of it", async () => {
      using dir = tempDir("bun-file-slice-size", { "digits": "0123456789" });
      const digits = Bun.file(join(String(dir), "digits"));
      const sizes = file => [[3], [0, 4], [1, 200_000], [8, 12], [10], [50, 60]].map(s => file.slice(...s).size);
      expect(sizes(digits)).toEqual([7, 4, 9, 2, 0, 0]);
      expect(digits.slice(2).slice(3).size).toBe(5);
      expect(digits.slice(2, 8).slice(3).size).toBe(3);

      const [slice, start] = [digits.slice(5), digits.slice(0, 15)];
      expect([slice.size, start.size]).toEqual([5, 10]);
      fs.appendFileSync(digits.name, "abcdefghij");
      expect([slice.size, start.size, digits.size]).toEqual([15, 15, 20]);
      expect([await slice.text(), await start.text()]).toEqual(["56789abcdefghij", "0123456789abcde"]);
      expect(sizes(digits)).toEqual([17, 4, 19, 4, 10, 0]);

      expect(sizes(Bun.file(join(String(dir), "none")))).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it("a .size that was read before the files changed limits nothing", async () => {
      using dir = tempDir("bun-write-known-size", { "source": "12345", "target": "123" });
      const [source, target, later] = ["source", "target", "later"].map(name => Bun.file(join(String(dir), name)));
      expect([source.size, target.size, later.size]).toEqual([5, 3, 0]);
      fs.appendFileSync(source.name, "67890");
      expect([await Bun.write(target, source), fs.readFileSync(target.name, "utf8")]).toEqual([10, "1234567890"]);
      expect([await Bun.write(later, source), fs.readFileSync(later.name, "utf8")]).toEqual([10, "1234567890"]);
    });
  });

  describe("a file that has grown since its size was asked for", () => {
    it.each([
      ["a whole file", file => file, "0123456789"],
      ["a clone of a whole file", structuredClone, "0123456789"],
      ["a slice up to the size it had", file => file.slice(0, 4), "0123"],
      ["a clone of that slice", file => structuredClone(file.slice(0, 4)), "0123"],
      ["a slice without an end", file => file.slice(1), "123"],
      ["a clone of that slice", file => structuredClone(file.slice(1)), "123"],
    ])("%s", async (_, partOf, expected) => {
      using dir = tempDir("bun-write-grown-source", { source: "0123" });
      const [source, target] = ["source", "target"].map(name => join(String(dir), name));
      const file = Bun.file(source);
      expect([await file.exists(), file.size]).toEqual([true, 4]);
      const part = partOf(file);
      fs.appendFileSync(source, "456789");
      expect(await Bun.write(target, part)).toBe(expected.length);
      expect(fs.readFileSync(target, "utf8")).toBe(expected);
    });

    it("the size of a slice that ends behind the file", () => {
      using dir = tempDir("bun-file-slice-size", { source: "0123456789" });
      const file = Bun.file(join(String(dir), "source"));
      expect(file.lastModified).toBeGreaterThan(0);
      expect([file.slice(0, 1000).size, file.slice(4, 1000).size, file.slice(0, 4).size]).toEqual([10, 6, 4]);
    });
  });

  describe("a file onto itself", () => {
    const makeBytes = size => Buffer.alloc(size, Buffer.from(Array.from({ length: 251 }, (_, i) => i)));
    const names = {
      "its own path": source => source,
      "a hard link": source => (fs.linkSync(source, source + ".link"), source + ".link"),
      ...(isWindows
        ? {}
        : { "a symbolic link": source => (fs.symlinkSync(source, source + ".link"), source + ".link") }),
    };

    it.each(Object.entries(names))("by %s", async (_, nameOf) => {
      for (const size of [0, 20_000, 5_000_000]) {
        using dir = tempDir("bun-write-onto-itself", {});
        const source = join(String(dir), "source");
        const bytes = makeBytes(size);
        fs.writeFileSync(source, bytes);
        const target = nameOf(source);
        for (const [to, from] of [
          [target, source],
          [source, target],
        ]) {
          expect(await Bun.write(to, Bun.file(from))).toBe(size);
          expect(fs.readFileSync(source).equals(bytes)).toBe(true);
        }
        for (const slice of [[0, 10], [7], [10_003, 10_013], [-10], [1_000, 900_000], [5, 5]]) {
          fs.writeFileSync(source, bytes);
          const expected = bytes.subarray(...slice);
          expect([slice, await Bun.write(target, Bun.file(source).slice(...slice))]).toEqual([slice, expected.length]);
          expect(fs.readFileSync(source).equals(expected)).toBe(true);
        }
      }
    });

    it("by a path through a directory that Bun.write() makes", async () => {
      using dir = tempDir("bun-write-onto-itself-mkdirp", { "source": "important data" });
      const source = join(String(dir), "source");
      expect(await Bun.write(`${dir}/new/../source`, Bun.file(source))).toBe(14);
      expect(fs.readFileSync(source, "utf8")).toBe("important data");
    });

    // The slice and where it's written overlap in the first two.
    it.each([
      ["behind the slice", "r+", 10, 1_000],
      ["in front of the slice", "r+", 1_000, 10],
      ["the end of the file", "a", 1_000, 5_000_000],
      ["the end of the file", "r+", 1_000, 5_000_000],
    ])("through a descriptor, which keeps what it doesn't write: %s", async (_, flags, start, target) => {
      using dir = tempDir("bun-write-onto-itself-fd", {});
      const source = join(String(dir), "source");
      const bytes = makeBytes(5_000_000);
      const part = bytes.subarray(start, start + 3_000_000);
      const expected = Buffer.concat([bytes.subarray(0, target), part, bytes.subarray(target + part.length)]);
      fs.writeFileSync(source, bytes);
      const fd = fs.openSync(source, flags);
      try {
        if (flags === "r+") fs.readSync(fd, Buffer.alloc(target));
        expect(await Bun.write(Bun.file(fd), Bun.file(source).slice(start, start + part.length))).toBe(part.length);
      } finally {
        fs.closeSync(fd);
      }
      expect(fs.readFileSync(source).equals(expected)).toBe(true);
    });

    it("through a descriptor, an empty one", async () => {
      using dir = tempDir("bun-write-onto-itself-empty", { source: "" });
      const source = join(String(dir), "source");
      const fd = fs.openSync(source, "r+");
      try {
        expect(await Bun.write(Bun.file(fd), Bun.file(source).slice(10))).toBe(0);
      } finally {
        fs.closeSync(fd);
      }
      expect(fs.statSync(source).size).toBe(0);
    });
  });

  it("a descriptor that is not at the start of a large file", async () => {
    const size = 3 * 1024 * 1024;
    using dir = tempDir("bun-write-from-descriptor", { "src.bin": Buffer.alloc(size, "x") });
    const target = join(String(dir), "target");
    // Windows reads a descriptor from its start.
    const expected = isWindows ? size : 10;
    for (const to of isWindows ? [target] : [target, "/dev/null"]) {
      const fd = fs.openSync(join(String(dir), "src.bin"), "r");
      try {
        fs.readSync(fd, Buffer.alloc(size - 10));
        expect(await Bun.write(to, Bun.file(fd))).toBe(expected);
      } finally {
        fs.closeSync(fd);
      }
    }
    expect(fs.statSync(target).size).toBe(expected);
  });

  describe.skipIf(isWindows)("a file to a path that is no file on disk", () => {
    const contents = Buffer.alloc(1000, "S").toString();
    const script = `
      const { writeFileSync } = require("fs");
      console.log("first");
      try {
        process.stderr.write(String(await Bun.write("/dev/stdout", Bun.file("src.txt"))));
      } finally { writeFileSync("written", ""); }
    `;
    const run = async (dir, command) => {
      const env = { ...bunEnv, BUN: bunExe(), SCRIPT: script };
      await using proc = Bun.spawn({
        cmd: ["sh", "-c", command],
        cwd: String(dir),
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr };
    };

    it("/dev/stdout, a pipe with something unread", async () => {
      using dir = tempDir("bun-write-dev-stdout", { "src.txt": contents });
      const command = `"$BUN" -e "$SCRIPT" | { while [ ! -e written ]; do sleep 0.05; done; cat; }`;
      expect(await run(dir, command)).toEqual({ stdout: "first\n" + contents, stderr: "1000" });
    });

    // Elsewhere /dev/stdout opens the file anew. The limit is for a Bun that never stops to append a file to itself.
    it.skipIf(!isMacOS).each([
      ["a file with a line in it", "> out.txt", "out.txt", "first\n"],
      ["appended to a longer file", ">> log.txt", "log.txt", Buffer.alloc(5000, "L") + "first\n"],
      ["appended to the source", ">> src.txt", "src.txt", contents + "first\n"],
    ])("/dev/stdout, %s", async (_, redirect, name, before) => {
      using dir = tempDir("bun-write-dev-stdout", {
        "src.txt": contents,
        "log.txt": Buffer.alloc(5000, "L").toString(),
      });
      const source = name === "src.txt" ? before : contents;
      const { stdout, stderr } = await run(dir, `ulimit -f 2048; "$BUN" -e "$SCRIPT" ${redirect}`);
      expect({ stdout, stderr }).toEqual({ stdout: "", stderr: String(source.length) });
      expect(fs.readFileSync(join(String(dir), name), "utf8")).toBe(before + source);
    });

    it("/dev/null", async () => {
      using dir = tempDir("bun-write-dev-null", { "src.txt": contents });
      expect(await Bun.write("/dev/null", Bun.file(join(String(dir), "src.txt")))).toBe(1000);
    });

    it("a FIFO with something unread", async () => {
      using dir = tempDir("bun-write-fifo", { "src.txt": contents });
      const fifo = join(String(dir), "fifo");
      mkfifo(fifo);
      const fd = fs.openSync(fifo, "r+");
      try {
        fs.writeSync(fd, "first\n");
        expect(await Bun.write(fifo, Bun.file(join(String(dir), "src.txt")))).toBe(1000);
        const bytes = Buffer.alloc(2000);
        expect(bytes.toString("utf8", 0, fs.readSync(fd, bytes))).toBe("first\n" + contents);
      } finally {
        fs.closeSync(fd);
      }
    });

    it.skipIf(!isLinux)("a FIFO to a FIFO, twice with one Bun.file() that knows what it is", async () => {
      using dir = tempDir("bun-write-fifo-to-fifo", {});
      const [from, to] = ["from", "to"].map(name => join(String(dir), name));
      mkfifo(from);
      mkfifo(to);
      const reader = fs.openSync(to, "r+");
      try {
        const target = Bun.file(to);
        expect(await target.exists()).toBe(true);
        for (const text of ["first", "second"]) {
          const written = fs.promises.writeFile(from, text);
          expect(await Bun.write(target, Bun.file(from))).toBe(text.length);
          await written;
          const bytes = Buffer.alloc(100);
          expect(bytes.toString("utf8", 0, fs.readSync(reader, bytes))).toBe(text);
        }
      } finally {
        fs.closeSync(reader);
      }
    });

    it.skipIf(!isLinux)("a FIFO that cannot be copied leaves the target as it is", async () => {
      using dir = tempDir("bun-write-unsupported-source", { "target": "important data" });
      const [fifo, target] = ["fifo", "target"].map(name => join(String(dir), name));
      mkfifo(fifo);
      const fd = fs.openSync(fifo, "r+");
      try {
        await expect(Bun.write(target, Bun.file(fifo))).rejects.toThrow("Non-regular files aren't supported yet");
        expect(fs.readFileSync(target, "utf8")).toBe("important data");
      } finally {
        fs.closeSync(fd);
      }
    });

    // Linux: "Non-regular files aren't supported yet".
    it.skipIf(!isMacOS)("a FIFO to a file", async () => {
      using dir = tempDir("bun-write-whole-fifo", { "longer": Buffer.alloc(700_000, "L").toString() });
      const [fifo, longer, made] = ["fifo", "longer", "made"].map(name => join(String(dir), name));
      mkfifo(fifo);
      const content = Buffer.alloc(500_000, "0123456789").toString();
      for (const target of [longer, made]) {
        for (const body of [() => Bun.file(fifo), () => new Response(Bun.file(fifo).stream())]) {
          const written = fs.promises.writeFile(fifo, content);
          expect(await Bun.write(target, body())).toBe(content.length);
          await written;
          expect(fs.readFileSync(target, "utf8") === content).toBe(true);
        }
      }
    });

    it.skipIf(!isMacOS)("a FIFO that was opened with O_NONBLOCK", async () => {
      using dir = tempDir("bun-write-nonblocking-fifo", {});
      const [fifo, target] = ["fifo", "target"].map(name => join(String(dir), name));
      mkfifo(fifo);
      const source = fs.openSync(fifo, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
      const writer = fs.openSync(fifo, "w");
      try {
        fs.writeSync(writer, "first ");
        const written = Bun.write(target, Bun.file(source));
        while (!fs.existsSync(target) || fs.readFileSync(target, "utf8") !== "first ") await Bun.sleep(1);
        fs.writeSync(writer, "second");
        fs.closeSync(writer);
        expect(await written).toBe(12);
        expect(fs.readFileSync(target, "utf8")).toBe("first second");
      } finally {
        fs.closeSync(source);
      }
    });

    it.skipIf(!isMacOS)("a pipe as stdin to a file", async () => {
      using dir = tempDir("bun-write-from-stdin", {});
      const target = join(String(dir), "target");
      const script = `process.stdout.write(String(await Bun.write(process.env.TARGET, Bun.stdin)))`;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: { ...bunEnv, TARGET: target },
        stdin: "pipe",
        stderr: "inherit",
      });
      proc.stdin.write("first ");
      await proc.stdin.flush();
      proc.stdin.write("second");
      await proc.stdin.end();
      expect(await proc.stdout.text()).toBe("12");
      expect(fs.readFileSync(target, "utf8")).toBe("first second");
    });

    it.skipIf(isWindows)("/dev/null to a file", async () => {
      using dir = tempDir("bun-write-from-device", { target: "content" });
      const target = join(String(dir), "target");
      expect(await Bun.write(target, Bun.file("/dev/null"))).toBe(0);
      expect(fs.readFileSync(target, "utf8")).toBe("");
      // Linux copies it without an end.
      if (isMacOS) await expect(Bun.write(target, Bun.file("/dev/zero"))).rejects.toMatchObject({ code: "ENOTSUP" });
    });

    it.skipIf(!isMacOS)("FIFOs whose last writers close while the copies wait", async () => {
      using dir = tempDir("bun-write-from-fifos", {});
      const script = `
        import fs from "node:fs";
        import { openFifo, untilKqueueHas } from ${JSON.stringify(join(import.meta.dir, "fifo-helpers.ts"))};
        const fifos = Array.from({ length: 20 }, (_, i) => (fs.mkdirSync("" + i), openFifo("" + i)));
        const writes = fifos.map(({ reader }, i) => Bun.write(i + "/target", Bun.file(reader)));
        // The waker has an entry too.
        await untilKqueueHas(fifos.length + 1);
        for (const { writer, close } of fifos) close(writer);
        console.log(new Set(await Promise.all(writes)), fs.statSync("0/target").size);
      `;
      expect(await bunRun(["--cwd", String(dir), "-e", script])).toSpawn("Set(1) {\n  0,\n} 0");
    });

    it.skipIf(!isMacOS)("a part of a FIFO to a file", async () => {
      using dir = tempDir("bun-write-from-fifo", {});
      const [fifo, target] = ["fifo", "target"].map(name => join(String(dir), name));
      mkfifo(fifo);
      const fd = fs.openSync(fifo, "r+");
      try {
        fs.writeSync(fd, "0123456789");
        expect(await Bun.write(target, Bun.file(fifo).slice(0, 4))).toBe(4);
        expect(fs.readFileSync(target, "utf8")).toBe("0123");
        expect(await Bun.write(target, Bun.file(fifo).slice(2, 5))).toBe(3);
        expect(fs.readFileSync(target, "utf8")).toBe("678");
      } finally {
        fs.closeSync(fd);
      }
    });
  });

  it("Bun.file", async () => {
    const file = path.join(import.meta.dir, "fetch.js.txt");
    await gcTick();
    expect(await Bun.file(file).text()).toBe(fs.readFileSync(file, "utf8"));
    await gcTick();
  });

  it("Bun.file empty file", async () => {
    const file = path.join(import.meta.dir, "emptyFile");
    await gcTick();
    const buffer = await Bun.file(file).arrayBuffer();
    expect(buffer.byteLength).toBe(0);
    await gcTick();
  });

  it("Bun.file lastModified update", async () => {
    using tmpbase = tempDir("bun-file-lastmodified", {});
    const file = Bun.file(tmpbase + "/bun.test.lastModified.txt");
    await gcTick();
    // setup
    await Bun.write(file, "test text.");
    const lastModified0 = file.lastModified;

    // sleep some time and write the file again.
    await Bun.sleep(isWindows ? 1000 : 100);
    await Bun.write(file, "test text2.");
    const lastModified1 = file.lastModified;

    // ensure the last modified timestamp is updated.
    expect(lastModified1).toBeGreaterThan(lastModified0);
    await gcTick();
  });

  it("Bun.file lastModified supports dates after 2038", async () => {
    using dir = tempDir("bun-file-lastmodified-2038", { file: "" });
    fs.utimesSync(path.join(String(dir), "file"), 2 ** 31 + 5, 2 ** 31 + 5);
    expect(Bun.file(path.join(String(dir), "file")).lastModified).toBe((2 ** 31 + 5) * 1000);
    const file = Bun.file(path.join(String(dir), "file"));
    await file.text();
    expect(file.lastModified).toBe((2 ** 31 + 5) * 1000);
  });

  it("Bun.file as a Blob", async () => {
    const filePath = path.join(import.meta.path, "../fetch.js.txt");
    const fixture = fs.readFileSync(filePath, "utf8");
    // this is a Blob object with the same interface as the one returned by fetch
    // internally, instead of a byte array, it stores the file path!
    // this enables several performance optimizations
    var blob = Bun.file(filePath);
    await gcTick();

    // now it reads "./fetch.js.txt" from the filesystem
    // it's lazy, only loads once we ask for it
    // if it fails, the promise will reject at this point
    expect(await blob.text()).toBe(fixture);
    await gcTick();
    // BEHAVIOR CHANGE IN BUN V0.3.0 - size is never set
    // now that it's loaded, the size updates
    // expect(blob.size).toBe(fixture.length);
    // await gcTick();
    // and it only loads once for _all_ blobs pointing to that file path
    // until all references are released
    expect((await blob.arrayBuffer()).byteLength).toBe(fixture.length);
    await gcTick();

    const array = new Uint8Array(await blob.arrayBuffer());
    await gcTick();
    const text = fixture;
    withoutAggressiveGC(() => {
      for (let i = 0; i < text.length; i++) {
        expect(array[i]).toBe(text.charCodeAt(i));
      }
    });
    await gcTick();
    expect(blob.size).toBe(fixture.length);
    blob = null;
    await gcTick();
    await new Promise(resolve => setTimeout(resolve, 1));
    var blob = Bun.file(filePath);
    expect(blob.size).toBe(fixture.length);
  });

  it("Response -> Bun.file", async () => {
    const file = path.join(import.meta.dir, "fetch.js.txt");
    await gcTick();
    const text = fs.readFileSync(file, "utf8");
    await gcTick();
    const response = new Response(Bun.file(file));

    await gcTick();
    expect(await response.text()).toBe(text);
    await gcTick();
  });

  it("Bun.file -> Response", async () => {
    using tmpbase = tempDir("bun-file-to-response", {});
    await using server = exampleSite("https");
    // ensure the file doesn't already exist
    try {
      fs.unlinkSync(tmpbase + "fetch.js.out");
    } catch {}
    await gcTick();
    await gcTick();
    const resp = await fetch(server.url, { tls: { ca: server.ca } });
    await gcTick();
    await gcTick();
    expect(await Bun.write(tmpbase + "fetch.js.out", resp)).toBe(exampleHtml.length);
    expect(await Bun.file(tmpbase + "fetch.js.out").text()).toBe(exampleHtml);
    await gcTick();
  });

  it("Response -> Bun.file -> Response -> text", async () => {
    await gcTick();
    const file = path.join(import.meta.dir, "fetch.js.txt");
    await gcTick();
    const text = fs.readFileSync(file, "utf8");
    await gcTick();
    const response = new Response(Bun.file(file));
    await gcTick();
    const response2 = response.clone();
    await gcTick();
    expect(await response2.text()).toBe(text);
    await gcTick();
  });

  it("Bun.write('output.html', '')", async () => {
    using tmpbase = tempDir("bun-write-output-html", {});
    await Bun.write(tmpbase + "output.html", "lalalala");
    expect(await Bun.write(tmpbase + "output.html", "")).toBe(0);
    await Bun.write(tmpbase + "output.html", "lalalala");
    expect(await Bun.file(tmpbase + "output.html").text()).toBe("lalalala");
  });

  it("Bun.write(Bun.stdout, 'Bun.write STDOUT TEST')", async () => {
    expect(await Bun.write(Bun.stdout, "\nBun.write STDOUT TEST\n\n")).toBe(24);
  });

  it("Bun.write(Bun.stderr, 'Bun.write STDERR TEST')", async () => {
    expect(await Bun.write(Bun.stderr, "\nBun.write STDERR TEST\n\n")).toBe(24);
  });

  it("Bun.write(Bun.stdout, new TextEncoder().encode('Bun.write STDOUT TEST'))", async () => {
    expect(await Bun.write(Bun.stdout, new TextEncoder().encode("\nBun.write STDOUT TEST\n\n"))).toBe(24);
  });

  it("Bun.write(Bun.stderr, 'new TextEncoder().encode(Bun.write STDERR TEST'))", async () => {
    expect(await Bun.write(Bun.stderr, new TextEncoder().encode("\nBun.write STDERR TEST\n\n"))).toBe(24);
  });

  describe("empty source", () => {
    const emptySources = () => ["", new Uint8Array(0), new Blob([]), new Response(""), []];
    const emptySourceExprs = [`""`, `new Uint8Array(0)`, `new Blob([])`, `new Response("")`, `[]`];

    it("to a user-provided fd does not truncate", async () => {
      using dir = tempDir("bun-write-empty-fd", { "out.txt": "" });
      const p = path.join(String(dir), "out.txt");
      // Each entry point reaches the write through a different destination shape.
      const doors = {
        "Bun.write(Bun.file(fd), src)": (fd, src) => Bun.write(Bun.file(fd), src),
        "Bun.write(fd, src)": (fd, src) => Bun.write(fd, src),
        "Bun.file(fd).write(src)": (fd, src) => Bun.file(fd).write(src),
      };
      const results = [];
      for (const flags of ["r+", "a"]) {
        for (const [door, write] of Object.entries(doors)) {
          for (const src of emptySources()) {
            fs.writeFileSync(p, "EXISTING");
            const fd = fs.openSync(p, flags);
            try {
              results.push({
                flags,
                door,
                ret: await write(fd, src),
                size: fs.fstatSync(fd).size,
                contents: fs.readFileSync(p, "utf8"),
              });
            } finally {
              fs.closeSync(fd);
            }
          }
        }
      }
      expect(results).toEqual(
        ["r+", "a"].flatMap(flags =>
          Object.keys(doors).flatMap(door =>
            emptySourceExprs.map(() => ({ flags, door, ret: 0, size: 8, contents: "EXISTING" })),
          ),
        ),
      );
    });

    // A body with no bytes is an empty source too: an answer with no content, or a stream
    // that closed before it gave a chunk.
    it("an empty Response or Request body to a user-provided fd does not truncate", async () => {
      using dir = tempDir("bun-write-empty-body-fd", { "out.txt": "" });
      const p = path.join(String(dir), "out.txt");
      await using server = Bun.serve({
        port: 0,
        fetch: req => (req.url.endsWith("/204") ? new Response(null, { status: 204 }) : new Response("")),
      });
      const closed = () =>
        new ReadableStream({
          start(controller) {
            controller.close();
          },
        });
      const sources = {
        "fetch() with Content-Length: 0": () => fetch(server.url),
        "fetch() with status 204": () => fetch(new URL("/204", server.url)),
        "Response with a closed stream": () => new Response(closed()),
        "Request with a closed stream": () => new Request(server.url, { method: "POST", body: closed() }),
        "Response(null)": () => new Response(null),
      };
      const results = [];
      for (const flags of ["r+", "a"]) {
        for (const [source, make] of Object.entries(sources)) {
          fs.writeFileSync(p, "EXISTING");
          const fd = fs.openSync(p, flags);
          try {
            results.push({
              flags,
              source,
              ret: await Bun.write(Bun.file(fd), await make()),
              size: fs.fstatSync(fd).size,
            });
          } finally {
            fs.closeSync(fd);
          }
        }
      }
      expect(results).toEqual(
        ["r+", "a"].flatMap(flags => Object.keys(sources).map(source => ({ flags, source, ret: 0, size: 8 }))),
      );
    });

    // The `bun app.js >> app.log 2>> err.log` shape: fd 1 and fd 2 arrive already open in
    // append mode on files that hold an earlier process's output.
    it("to inherited O_APPEND stdout/stderr leaves earlier content intact", async () => {
      using dir = tempDir("bun-write-empty-append-stdio", {
        "out.log": "line1\nline2\nline3\n",
        "err.log": "err1\nerr2\n",
        "results.json": "",
      });
      const outLog = path.join(String(dir), "out.log");
      const errLog = path.join(String(dir), "err.log");
      const resultsPath = path.join(String(dir), "results.json");
      // A Response body is single-use, so build a fresh source for each destination.
      const script = `
        const mk = () => [${emptySourceExprs.join(", ")}];
        const results = [];
        for (let i = 0; i < ${emptySourceExprs.length}; i++) {
          results.push([await Bun.write(Bun.stdout, mk()[i]), await Bun.write(Bun.stderr, mk()[i])]);
        }
        require("fs").writeFileSync(process.env.RESULTS_PATH, JSON.stringify(results));
      `;
      const outFd = fs.openSync(outLog, "a");
      const errFd = fs.openSync(errLog, "a");
      let exitCode;
      try {
        await using proc = Bun.spawn({
          cmd: [bunExe(), "-e", script],
          env: { ...bunEnv, RESULTS_PATH: resultsPath },
          stdin: "ignore",
          stdout: outFd,
          stderr: errFd,
        });
        exitCode = await proc.exited;
      } finally {
        fs.closeSync(outFd);
        fs.closeSync(errFd);
      }
      expect({
        out: fs.readFileSync(outLog, "utf8"),
        err: fs.readFileSync(errLog, "utf8"),
        results: JSON.parse(fs.readFileSync(resultsPath, "utf8") || "null"),
        exitCode,
      }).toEqual({
        out: "line1\nline2\nline3\n",
        err: "err1\nerr2\n",
        results: emptySourceExprs.map(() => [0, 0]),
        exitCode: 0,
      });
    });

    it("to a regular-file path still empties the file", async () => {
      using dir = tempDir("bun-write-empty-truncate", { "out.txt": "EXISTING" });
      const p = path.join(String(dir), "out.txt");
      for (const dest of [() => p, () => Bun.file(p)]) {
        for (const src of emptySources()) {
          fs.writeFileSync(p, "EXISTING");
          expect(await Bun.write(dest(), src)).toBe(0);
          expect(fs.readFileSync(p, "utf8")).toBe("");
        }
      }
    });

    it("to a new path still creates an empty file, and its directory", async () => {
      using dir = tempDir("bun-write-empty-create", {});
      let n = 0;
      for (const parent of [[], ["missing"]]) {
        for (const src of emptySources()) {
          const p = path.join(String(dir), ...parent.map(name => `${name}-${n}`), `out-${n++}.txt`);
          expect(await Bun.write(p, src)).toBe(0);
          expect(fs.readFileSync(p, "utf8")).toBe("");
        }
      }
    });

    it("a shorter write to a path still trims the file", async () => {
      using dir = tempDir("bun-write-shorter", { "out.txt": "" });
      const p = path.join(String(dir), "out.txt");
      const results = [];
      for (const src of ["ab", new Uint8Array([97, 98]), new Blob(["ab"])]) {
        fs.writeFileSync(p, "EXISTING");
        results.push({ ret: await Bun.write(p, src), contents: fs.readFileSync(p, "utf8") });
      }
      expect(results).toEqual(Array(3).fill({ ret: 2, contents: "ab" }));
    });
  });

  // These tests pass by not throwing:
  it("Bun.write(Bun.stdout, Bun.file(path))", async () => {
    await Bun.write(Bun.stdout, Bun.file(path.join(import.meta.dir, "hello-world.txt")));
  });

  it("Bun.write(Bun.stderr, Bun.file(path))", async () => {
    await Bun.write(Bun.stderr, Bun.file(path.join(import.meta.dir, "hello-world.txt")));
  });

  describe.skipIf(!isWindows).each([
    ["FILE_FLAG_OVERLAPPED", 0x40000000, false],
    ["FILE_FLAG_NO_BUFFERING", 0x20000000, true],
  ])("a file inherited with %s", (_, flag, hasPosition) => {
    async function run(stdioIndex, shareMode, script) {
      using dir = tempDir("bun-write-inherited", {
        "source.txt": "from the source",
        "inherited.txt": "inherited, and longer than the source",
        "child.js": `console.error(await ${script}.catch(error => error.code));`,
        "main.js": `
          const { CreateFileW } = require("bun:ffi").dlopen("kernel32.dll", {
            CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "ptr"], returns: "i64" },
          }).symbols;
          const [GENERIC_READ, GENERIC_WRITE, OPEN_EXISTING] = [0x80000000, 0x40000000, 3];
          const access = [GENERIC_READ, GENERIC_WRITE][${stdioIndex}];
          const name = Buffer.from("inherited.txt\\0", "utf16le");
          const windowsHandle = CreateFileW(name, access, ${shareMode}, null, OPEN_EXISTING, ${flag}, null);
          const stdio = ["ignore", "inherit", "inherit"];
          stdio[${stdioIndex}] = require("fs").createReadStream(null, { windowsHandle, autoClose: false }).fd;
          process.exitCode = Bun.spawnSync([process.execPath, "child.js"], { stdio }).exitCode;
        `,
      });
      await using proc = Bun.spawn({ cmd: [bunExe(), "main.js"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode, inherited: fs.readFileSync(join(String(dir), "inherited.txt"), "utf8") };
    }
    const FILE_SHARE_READ_WRITE = 3;
    const inherited = "inherited, and longer than the source";
    const writeSource = `Bun.write(Bun.stdout, Bun.file("source.txt"))`;

    it("is written to and not truncated", async () => {
      expect(await run(1, FILE_SHARE_READ_WRITE, writeSource)).toMatchObject({
        stderr: "15\n",
        inherited: hasPosition ? "from the source" + inherited.slice(15) : inherited + "from the source",
        exitCode: 0,
      });
    });

    it("holds whole copies after two writes of several chunks", async () => {
      const script = `Bun.write("source.txt", Buffer.alloc(700_001, "x")).then(() => ${writeSource}).then(() => ${writeSource})`;
      const result = await run(1, FILE_SHARE_READ_WRITE, script);
      expect({ ...result, inherited: result.inherited.length }).toMatchObject({
        stderr: "700001\n",
        inherited: hasPosition ? 700_001 : inherited.length + 2 * 700_001,
        exitCode: 0,
      });
    });

    it("is not changed if it is not shared", async () => {
      expect(await run(1, 0, writeSource)).toMatchObject({ stderr: "EBUSY\n", inherited, exitCode: 0 });
    });

    it("is copied to a pipe only once", async () => {
      const copy = `Bun.write(Bun.stdout, Bun.stdin)`;
      expect(await run(0, FILE_SHARE_READ_WRITE, `${copy}.then(() => ${copy})`)).toMatchObject({
        stderr: "0\n",
        stdout: inherited,
        exitCode: 0,
      });
    });
  });

  // macOS fcopyfile(COPYFILE_DATA) rewrites dst from offset 0, and the
  // slice trim on macOS/FreeBSD (and the Linux read/write fallback) was
  // ftruncate(dst, N); both destroy bytes in a file the caller already had
  // open. BUN_CONFIG_DISABLE_COPY_FILE_RANGE=1 routes Linux through the
  // fallback so the assertion fail-befores on every POSIX lane.
  describe("Bun.write(Bun.file(fd), Bun.file(path)) does not truncate the fd", () => {
    const fallbackEnv = { ...bunEnv, BUN_CONFIG_DISABLE_COPY_FILE_RANGE: "1" };
    const { BUN_CONFIG_DISABLE_COPY_FILE_RANGE: _, ...kernelEnv } = bunEnv;
    // copy_file_range() refuses a descriptor that was opened for appending.
    const ways = [
      ["copy_file_range", kernelEnv],
      ["read and write", fallbackEnv],
    ];

    it("preserves bytes past the slice window in an r+ fd", async () => {
      using dir = tempDir("bun-write-fd-slice", {
        "src.bin": Buffer.alloc(200_000, "S").toString(),
        "dst.bin": Buffer.alloc(30, "D").toString(),
      });
      const src = join(String(dir), "src.bin");
      const dst = join(String(dir), "dst.bin");
      const script = `
        const fs = require("fs");
        const fd = fs.openSync(${JSON.stringify(dst)}, "r+");
        try {
          process.stderr.write(String(await Bun.write(Bun.file(fd).slice(0, 5), Bun.file(${JSON.stringify(src)}))));
        } finally { fs.closeSync(fd); }
      `;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: fallbackEnv, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stdout, resolved: stderr, content: fs.readFileSync(dst, "utf8") }).toEqual({
        stdout: "",
        resolved: "5",
        content: "SSSSS" + Buffer.alloc(25, "D").toString(),
      });
      expect(exitCode).toBe(0);
    });

    // Needs sh.
    it.skipIf(isWindows).each(ways)(
      "preserves pre-existing bytes when stdout is redirected with >>, %s",
      async (_, env) => {
        using dir = tempDir("bun-write-stdout-append", {
          "src.bin": Buffer.alloc(1000, "S").toString(),
          "log.txt": "AAAAAAAAAA",
        });
        const src = join(String(dir), "src.bin");
        const log = join(String(dir), "log.txt");
        const script = `process.stderr.write(String(await Bun.write(Bun.stdout.slice(0, 100), Bun.file(${JSON.stringify(src)}))))`;

        await using proc = Bun.spawn({
          cmd: ["sh", "-c", `"$BUN" -e ${JSON.stringify(script)} >> ${JSON.stringify(log)}`],
          env: { ...env, BUN: bunExe() },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

        expect({ stdout, resolved: stderr, content: fs.readFileSync(log, "utf8") }).toEqual({
          stdout: "",
          resolved: "100",
          content: "AAAAAAAAAA" + Buffer.alloc(100, "S").toString(),
        });
        expect(exitCode).toBe(0);
      },
    );

    it.each(ways)(
      "does not fallocate an O_APPEND fd for a source above the preallocate threshold, %s",
      async (_, env) => {
        const size = 3_000_000;
        using dir = tempDir("bun-write-fd-preallocate", { "dst.bin": "AAAAAAAAAA" });
        const src = join(String(dir), "src.bin");
        const dst = join(String(dir), "dst.bin");
        fs.writeFileSync(src, Buffer.alloc(size, "S"));
        const script = `
        const fs = require("fs");
        const fd = fs.openSync(${JSON.stringify(dst)}, "a");
        try {
          process.stderr.write(String(await Bun.write(Bun.file(fd), Bun.file(${JSON.stringify(src)}))));
        } finally { fs.closeSync(fd); }
      `;
        await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env, stdout: "pipe", stderr: "pipe" });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

        expect({
          stdout,
          resolved: stderr,
          head: fs.readFileSync(dst).subarray(0, 15).toString(),
          size: fs.statSync(dst).size,
        }).toEqual({
          stdout: "",
          resolved: String(size),
          head: "AAAAAAAAAASSSSS",
          size: 10 + size,
        });
        expect(exitCode).toBe(0);
      },
    );
  });

  // fstat on a FIFO reports st_size == 0, so the kernel-copy / bounded loop
  // must terminate on EOF, not on the stat-derived budget.
  // Bun.spawn({stdin:"pipe"}) hands the child a socketpair, not a FIFO, so
  // run the pipeline under sh to get real kernel pipes on fd 0/1.
  it.skipIf(isWindows)("Bun.write(Bun.stdout, Bun.stdin) copies the whole pipe (> 4096 bytes)", async () => {
    const size = 1024 * 1024;
    const script = `process.stderr.write(String(await Bun.write(Bun.stdout, Bun.stdin)))`;

    await using proc = Bun.spawn({
      cmd: ["sh", "-c", `head -c ${size} /dev/zero | "$BUN" -e ${JSON.stringify(script)} | wc -c`],
      env: { ...bunEnv, BUN: bunExe() },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ piped: stdout.trim(), resolved: stderr.trim() }).toEqual({
      piped: String(size),
      resolved: String(size),
    });
    expect(exitCode).toBe(0);
  });

  // The first read that has to wait for a pipe starts the IO thread, which needs its own descriptors.
  // TODO: times out on macOS.
  it.skipIf(isWindows || isMacOS)(
    "Bun.file(fifo).text() rejects with EMFILE when out of descriptors, and works afterwards",
    async () => {
      using dir = tempDir("bun-file-fifo-emfile", {});
      const fifo = join(String(dir), "fifo");
      expect(Bun.spawnSync({ cmd: ["mkfifo", fifo] }).exitCode).toBe(0);
      const script = `
      const fs = require("node:fs");
      const fifo = process.argv[1];
      const writer = fs.openSync(fifo, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
      const held = [];
      try {
        for (;;) held.push(fs.openSync("/dev/null", "r"));
      } catch {}
      // Free one descriptor so the read can open the fifo.
      fs.closeSync(held.pop());
      console.log(await Bun.file(fifo).text().catch(e => e.code));
      for (const fd of held) fs.closeSync(fd);
      const countFds = () => fs.readdirSync(process.platform === "linux" ? "/proc/self/fd" : "/dev/fd").length;
      const before = countFds();
      const text = Bun.file(fifo).text();
      // The fifo drops its bytes if the writer closes before the read has opened it.
      while (countFds() < before + 2) await Bun.sleep(1);
      fs.writeSync(writer, "hello");
      fs.closeSync(writer);
      console.log(await text);
    `;
      await using proc = Bun.spawn({
        cmd: ["sh", "-c", 'ulimit -n 64 && exec "$0" -e "$1" "$2"', bunExe(), script, fifo],
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("EMFILE\nhello\n");
      expect(exitCode).toBe(0);
    },
  );

  it("Bun.file(0) survives GC", async () => {
    for (let i = 0; i < 10; i++) {
      let f = Bun.file(0);
      await gcTick();
      expect(Bun.inspect(f)).toContain("FileRef (fd: 0)");
    }
  });

  // FLAKY TEST
  // Since Bun.file is resolved lazily, this needs to specifically be checked
  it("Bun.write('output.html', HTMLRewriter.transform(Bun.file)))", async done => {
    using tmpbase = tempDir("html-rewriter", {});
    var rewriter = new HTMLRewriter();

    rewriter.on("div", {
      element(element) {
        element.setInnerContent("<blink>it worked!</blink>", { html: true });
      },
    });
    await Bun.write(tmpbase + "html-rewriter.txt.js", "<div>hello</div>");
    var input = new Response(Bun.file(tmpbase + "html-rewriter.txt.js"));
    var output = rewriter.transform(input);
    const outpath = tmpbase + `html-rewriter.${Date.now()}.html`;
    await Bun.write(outpath, output);
    expect(await Bun.file(outpath).text()).toBe("<div><blink>it worked!</blink></div>");
    done();
  });

  it("length should be limited by file size #5080", async () => {
    using tmpbase = tempDir("file-size-limit", {});
    const filename = tmpbase + "/bun.test.offset2.txt";
    await Bun.write(filename, "contents");
    const file = Bun.file(filename);
    const slice = file.slice(2, 1024);
    const contents = await slice.text();
    expect(contents).toBe("ntents");
    expect(contents.length).toBeLessThanOrEqual(file.size);
  });

  // it("#2674", async () => {
  //   const file = path.join(import.meta.dir, "big-stdout.js");

  //   const { stderr, stdout, exitCode } = Bun.spawnSync({
  //     cmd: [bunExe(), "run", file],
  //     env: bunEnv,
  //     stderr: "pipe",
  //     stdout: "pipe",
  //   });
  //   console.log(stderr?.toString());
  //   const text = stdout?.toString();
  //   expect(text?.length).toBe(300000);
  //   const error = stderr?.toString();
  //   expect(error?.length).toBeFalsy();
  //   expect(exitCode).toBe(0);
  // });

  if (process.platform === "linux") {
    describe("should work when copyFileRange is not available", () => {
      it("on large files", () => {
        using tmpbase = tempDir("copy-file-range-large", {});
        var tempdir = `${tmpbase}/fs.test.js/${Date.now()}-1/bun-write/large`;
        expect(fs.existsSync(tempdir)).toBe(false);
        expect(tempdir.includes(mkdirSync(tempdir, { recursive: true }))).toBe(true);
        var buffer = new Int32Array(1024 * 1024 * 64);
        for (let i = 0; i < buffer.length; i++) {
          buffer[i] = i % 256;
        }

        const hash = Bun.hash(buffer.buffer);
        const src = join(tempdir, "Bun.write.src.blob");
        const dest = join(tempdir, "Bun.write.dest.blob");

        try {
          fs.writeFileSync(src, buffer.buffer);

          expect(fs.existsSync(dest)).toBe(false);

          const { exitCode } = Bun.spawnSync({
            stdio: ["inherit", "inherit", "inherit"],
            cmd: [bunExe(), join(import.meta.dir, "./bun-write-exdev-fixture.js"), src, dest],
            env: {
              ...bunEnv,
              BUN_CONFIG_DISABLE_COPY_FILE_RANGE: "1",
            },
          });
          expect(exitCode).toBe(0);

          expect(Bun.hash(fs.readFileSync(dest))).toBe(hash);
        } finally {
          fs.rmSync(src, { force: true });
          fs.rmSync(dest, { force: true });
        }
      });

      it("on small files", () => {
        using tmpbase = tempDir("copy-file-range-small", {});
        const tempdir = `${tmpbase}/fs.test.js/${Date.now()}-1/bun-write/small`;
        expect(fs.existsSync(tempdir)).toBe(false);
        expect(tempdir.includes(mkdirSync(tempdir, { recursive: true }))).toBe(true);
        var buffer = new Int32Array(1 * 1024);
        for (let i = 0; i < buffer.length; i++) {
          buffer[i] = i % 256;
        }

        const hash = Bun.hash(buffer.buffer);
        const src = join(tempdir, "Bun.write.src.blob");
        const dest = join(tempdir, "Bun.write.dest.blob");

        try {
          fs.writeFileSync(src, buffer.buffer);

          expect(fs.existsSync(dest)).toBe(false);

          const { exitCode } = Bun.spawnSync({
            stdio: ["inherit", "inherit", "inherit"],
            cmd: [bunExe(), join(import.meta.dir, "./bun-write-exdev-fixture.js"), src, dest],
            env: {
              ...bunEnv,
              BUN_CONFIG_DISABLE_COPY_FILE_RANGE: "1",
            },
          });
          expect(exitCode).toBe(0);

          expect(Bun.hash(fs.readFileSync(dest))).toBe(hash);
        } finally {
          fs.rmSync(src, { force: true });
          fs.rmSync(dest, { force: true });
        }
      });
    });

    it.skipIf(!(Bun.which("cc") || Bun.which("gcc") || Bun.which("clang")))(
      "copies a file of which copy_file_range() copies nothing, or only a part",
      async () => {
        const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
        const content = Buffer.alloc(3_000_000, "0123456789").toString();
        using dir = tempDir("bun-write-copy-file-range", {
          "shim.c": `
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/syscall.h>
static long (*real)(long, ...);
static int calls;
long syscall(long n, ...) {
  va_list args;
  va_start(args, n);
  long a[6];
  for (int i = 0; i < 6; i++) a[i] = va_arg(args, long);
  va_end(args);
  if (!real) real = dlsym(RTLD_NEXT, "syscall");
  if (n == SYS_copy_file_range) {
    fprintf(stderr, "[copy_file_range]");
    int refused = atoi(getenv("REFUSED"));
    if (!refused) return 0;
    if (calls++) return errno = refused, -1;
    if (a[4] > 1000000) a[4] = 1000000;
  }
  return real(n, a[0], a[1], a[2], a[3], a[4], a[5]);
}
`,
          "source": content,
        });
        const shim = join(String(dir), "shim.so");
        await using ccProc = Bun.spawn({
          cmd: [cc, "-shared", "-fPIC", "-o", shim, join(String(dir), "shim.c"), "-ldl"],
          env: bunEnv,
          stderr: "pipe",
        });
        const [ccErr, ccExit] = await Promise.all([ccProc.stderr.text(), ccProc.exited]);
        if (ccExit !== 0) throw new Error(`shim compile failed: ${ccErr}`);

        const script = `
          const source = Bun.file("source");
          process.stdout.write(String(await Bun.write("target", +process.env.START ? source.slice(+process.env.START) : source)));
        `;
        const { EXDEV, EOPNOTSUPP } = os.constants.errno;
        for (const refused of [0, EXDEV, EOPNOTSUPP]) {
          for (const start of [0, 5]) {
            await using proc = Bun.spawn({
              cmd: [bunExe(), "-e", script],
              cwd: String(dir),
              env: {
                ...bunEnv,
                REFUSED: String(refused),
                START: String(start),
                LD_PRELOAD: bunEnv.LD_PRELOAD ? `${shim}:${bunEnv.LD_PRELOAD}` : shim,
              },
              stderr: "pipe",
              stdout: "pipe",
            });
            const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
            expect({ stderr, stdout }).toEqual({
              stderr: expect.stringContaining("[copy_file_range]"),
              stdout: String(content.length - start),
            });
            expect(fs.readFileSync(join(String(dir), "target"), "utf8") === content.slice(start)).toBe(true);
            expect(exitCode).toBe(0);
          }
        }
      },
    );

    it.skipIf(!(Bun.which("cc") || Bun.which("gcc") || Bun.which("clang")))(
      "read/write fallback hints POSIX_FADV_SEQUENTIAL on the source fd",
      async () => {
        const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
        using dir = tempDir("bun-write-fadvise", {
          "shim.c": `
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdio.h>
#include <sys/types.h>
static int (*real)(int, off_t, off_t, int);
int posix_fadvise(int fd, off_t offset, off_t len, int advice) {
  if (!real) real = dlsym(RTLD_NEXT, "posix_fadvise");
  fprintf(stderr, "[fadvise] fd=%d advice=%d\\n", fd, advice);
  return real(fd, offset, len, advice);
}
`,
          "src.bin": Buffer.alloc(128 * 1024, 0x41).toString(),
        });
        const shim = join(String(dir), "shim.so");
        await using ccProc = Bun.spawn({
          cmd: [cc, "-shared", "-fPIC", "-o", shim, join(String(dir), "shim.c"), "-ldl"],
          env: bunEnv,
          stderr: "pipe",
        });
        const [ccErr, ccExit] = await Promise.all([ccProc.stderr.text(), ccProc.exited]);
        if (ccExit !== 0) throw new Error(`shim compile failed: ${ccErr}`);

        const existing = bunEnv.LD_PRELOAD;
        await using proc = Bun.spawn({
          cmd: [
            bunExe(),
            join(import.meta.dir, "./bun-write-exdev-fixture.js"),
            join(String(dir), "src.bin"),
            join(String(dir), "dst.bin"),
          ],
          env: {
            ...bunEnv,
            BUN_CONFIG_DISABLE_COPY_FILE_RANGE: "1",
            LD_PRELOAD: existing ? `${shim}:${existing}` : shim,
          },
          stderr: "pipe",
          stdout: "pipe",
        });
        const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
        expect({ stderr, stdout }).toEqual({
          stderr: expect.stringMatching(/\[fadvise\] fd=\d+ advice=2/),
          stdout: "",
        });
        expect(fs.readFileSync(join(String(dir), "dst.bin"))).toEqual(Buffer.alloc(128 * 1024, 0x41));
        expect(exitCode).toBe(0);
      },
    );
  }

  describe("ENOENT", () => {
    const creates = (...opts) => {
      it("creates the directory", async () => {
        using tmpbase = tempDir("enoent-creates-dir", {});
        const dir = `${tmpbase}/fs.test.js/${Date.now()}-1/bun-write/ENOENT/${i++}`;
        const file = join(dir, "file");
        try {
          await Bun.write(file, "contents", ...opts);
          expect(fs.existsSync(file)).toBe(true);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });
    };

    describe("by default", () => creates());
    describe("with { createPath: true }", () => {
      creates({ createPath: true });
    });

    describe("with { createPath: false }", () => {
      it("does not create the directory", async () => {
        using tmpbase = tempDir("enoent-no-create-dir", {});
        const dir = `${tmpbase}/fs.test.js/${performance.now()}-1/bun-write/ENOENT`;
        const file = join(dir, "file");
        try {
          await expect(async () => await Bun.write(file, "contents", { createPath: false })).toThrow(
            "no such file or directory",
          );
          expect(fs.existsSync(file)).toBe(false);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });

      it("throws when given a file descriptor", async () => {
        const file = Bun.file(123);
        expect(async () => await Bun.write(file, "contents", { createPath: true })).toThrow(
          "Cannot create a directory for a file descriptor",
        );
      });
    });
  });

  describe.each([
    ["Blob", () => new Blob([])],
    ["Response", () => new Response("")],
    ["array", () => []],
  ])("an empty %s", (_, empty) => {
    it("creates a file that is named without a directory", async () => {
      using dir = tempDir("write-empty-bare-name", {});
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-p", `await Bun.write("empty.txt", (${empty})())`],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
      expect(fs.readFileSync(join(String(dir), "empty.txt"), "utf8")).toBe("");
    });

    it("creates a file but no directory with { createPath: false }", async () => {
      using dir = tempDir("write-empty-no-create-path", {});
      const write = name => Bun.write(join(String(dir), name), empty(), { createPath: false });
      expect(await write("empty.txt")).toBe(0);
      await expect(write("missing/empty.txt")).rejects.toMatchObject({ code: "ENOENT" });
      expect(fs.readdirSync(String(dir))).toEqual(["empty.txt"]);
    });
  });

  test("timed output should work", async () => {
    const producer_file = path.join(import.meta.dir, "timed-stderr-output.js");

    const producer = Bun.spawn([bunExe(), "run", producer_file], {
      stderr: "pipe",
      stdout: "inherit",
      stdin: "inherit",
    });

    let text = "";
    for await (const chunk of producer.stderr) {
      text += [...chunk].map(x => String.fromCharCode(x)).join("");
      await Bun.sleep(100);
    }
    expect(text).toBe("0\n1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n13\n14\n15\n16\n17\n18\n19\n20\n21\n22\n23\n24\n25\n");
  }, 25000);

  if (isWindows && !IS_UV_FS_COPYFILE_DISABLED) {
    it("Bun.write() without CopyFileW", async () => {
      const { exited } = Bun.spawn({
        cmd: [bunExe(), "test", import.meta.path],
        env: {
          ...bunEnv,
          BUN_FEATURE_FLAG_DISABLE_UV_FS_COPYFILE: "1",
        },
        stdio: ["inherit", "inherit", "inherit"],
      });

      expect(await exited).toBe(0);
    }, 60_000); // this whole file
  }

  it("BunFile.name survives multiple file.write() calls + GC", async () => {
    using dir = tempDir("bun-file-name-write-gc", {});
    const filePath = join(String(dir), "out.txt");

    const f = Bun.file(filePath);
    expect(f.name).toBe(filePath);

    await f.write("a");
    await f.write("b");
    await f.write("c");
    await f.write("d");
    Bun.gc(true);

    expect(f.name).toBe(filePath);
    expect(await f.text()).toBe("d");
  });

  it("BunFile.name survives multiple Bun.write() calls + GC", async () => {
    using dir = tempDir("bun-file-name-bunwrite-gc", {});
    const filePath = join(String(dir), "out.txt");

    const f = Bun.file(filePath);
    expect(f.name).toBe(filePath);

    await Bun.write(f, "a");
    await Bun.write(f, "b");
    await Bun.write(f, "c");
    await Bun.write(f, "d");
    Bun.gc(true);

    expect(f.name).toBe(filePath);
    expect(await f.text()).toBe("d");
  });

  // `resp.body` materialises the body as a native ByteStream; once the
  // transfer finishes the FetchTasklet is freed, so `body_source` must be cleared.
  it.skipIf(!isASAN).each([
    ["getReader().read() then releaseLock()", "const rd = resp.body.getReader(); await rd.read(); rd.releaseLock();"],
    ["resp.body getter", "resp.body;"],
    ["resp.clone()", "resp.clone();"],
  ])(
    "Bun.write(path, fetch()) after the body was exposed as a stream does not use a freed FetchTasklet (%s)",
    async (_name, expose) => {
      using dir = tempDir("bun-write-fetch-freed-tasklet", {});
      const out = JSON.stringify(join(String(dir), "out.bin"));
      const fixture = `
        const server = Bun.serve({ port: 0, fetch: () => new Response(Buffer.alloc(200000, "x")) });
        for (let i = 0; i < 8; i++) {
          const resp = await fetch(\`http://127.0.0.1:\${server.port}/\`);
          ${expose}
          await Bun.sleep(5);
          await Promise.race([Bun.write(${out}, resp).catch(() => {}), Bun.sleep(100)]);
        }
        console.log("done");
        server.stop(true);
        process.exit(0);
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        // detect_leaks=0: the write promise never settles on a stream-backed
        // body (#13237), so WriteFileWaitFromLockedValueTask is still live at
        // process.exit; this test is about the heap-use-after-free only.
        env: {
          ...bunEnv,
          ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "symbolize=0", "detect_leaks=0"].filter(Boolean).join(":"),
        },
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "done", stderr: "", exitCode: 0 });
    },
  );

  it("Bun.write(path, HTMLRewriter.transform(resp)) still resolves after out.body is touched", async () => {
    using dir = tempDir("bun-write-htmlrewriter-body", {});
    const dest = join(String(dir), "out.html");
    const { promise: gate, resolve: openGate } = Promise.withResolvers();
    await using server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(
          async function* () {
            yield "<html><body>";
            await gate;
            yield "<p>hi</p></body></html>";
          },
          { headers: { "content-type": "text/html" } },
        ),
    });
    const resp = await fetch(server.url);
    const out = new HTMLRewriter().on("*", {}).transform(resp);
    const write = Bun.write(dest, out);
    expect(out.body).toBeInstanceOf(ReadableStream);
    openGate();
    const written = await write;
    expect(written).toBe(35);
    expect(await Bun.file(dest).text()).toBe("<html><body><p>hi</p></body></html>");
  });

  // Bun.write is reading the body, so it is used: clone() throws (as it does after .text()), and
  // the write is unaffected.
  it("Bun.write(path, HTMLRewriter.transform(resp)) survives clone() while a handler is suspended", async () => {
    using dir = tempDir("bun-write-htmlrewriter-clone", {});
    const dest = join(String(dir), "out.html");
    const { promise: suspended, resolve: onSuspend } = Promise.withResolvers();
    const { promise: gate, resolve: openGate } = Promise.withResolvers();
    const out = new HTMLRewriter()
      .on("p", {
        async element(el) {
          onSuspend();
          await gate;
          el.setInnerContent("x");
        },
      })
      .transform(new Response("<p>y</p>"));
    const write = Bun.write(dest, out);
    await suspended;
    expect(out.bodyUsed).toBe(true);
    expect(() => out.clone()).toThrow(expect.objectContaining({ code: "ERR_BODY_ALREADY_USED" }));
    openGate();
    expect(await write).toBe(8);
    expect(await Bun.file(dest).text()).toBe("<p>x</p>");
  });

  describe("Bun.write(path, response) streams the body to the file", () => {
    const CHUNK = 64 * 1024;
    const COUNT = 64; // 4 MiB
    // Serves COUNT chunks; with `gate`, the second half only once it opens.
    // node:http rather than Bun.serve: no server-side Response objects to muddy a Response count.
    async function origin(gate) {
      const payload = Buffer.alloc(CHUNK, "a");
      const server = http.createServer(async (req, res) => {
        // The client may go away mid-body (a failed write cancels the source, or the test ends).
        res.on("error", () => {});
        if (req.url.endsWith("/small")) return res.end(payload.subarray(0, 1000));
        res.writeHead(200, { "content-length": String(CHUNK * COUNT) });
        for (let i = 0; i < COUNT && !res.destroyed; i++) {
          if (gate && i === COUNT / 2) await gate;
          if (!res.write(payload)) await once(res, "drain").catch(() => {});
        }
        if (!res.destroyed) res.end();
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      return {
        url: new URL(`http://127.0.0.1:${server.address().port}/`),
        [Symbol.asyncDispose]: () => new Promise(resolve => server.closeAllConnections() || server.close(resolve)),
      };
    }

    it("resolves with the byte count and replaces a longer existing file", async () => {
      using dir = tempDir("bun-write-response-stream", { "out.bin": Buffer.alloc(CHUNK * COUNT + 12345, "z") });
      await using server = await origin();
      const dest = join(String(dir), "out.bin");
      expect(await Bun.write(dest, await fetch(server.url))).toBe(CHUNK * COUNT);
      expect(fs.statSync(dest).size).toBe(CHUNK * COUNT);
    });

    it("writes as the body arrives, and a collected Response does not stop it", async () => {
      using dir = tempDir("bun-write-response-collected", {});
      const dest = join(String(dir), "deep", "er", "out.bin");
      const { promise: gate, resolve: openGate } = Promise.withResolvers();
      await using server = await origin(gate);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      // Its own frame: after it returns only Bun.write refers to the body.
      let response;
      async function start() {
        const res = await fetch(server.url);
        response = new WeakRef(res);
        return Bun.write(dest, res);
      }
      const written = start();
      // The first half is on disk before the second half is sent. Before, nothing was written
      // until the whole body had been collected in memory.
      // Polled: on Windows fs.watch may not report a change in size while the file is open.
      while (!(await fs.promises.stat(dest).catch(() => {}))?.size);
      // One full collection per event-loop turn (an fs round trip) until the Response is gone.
      do {
        await fs.promises.stat(dest);
        Bun.gc(true);
      } while (response.deref());
      openGate();
      // Before #40278 was fixed this never settled once the Response had been collected.
      expect(await written).toBe(CHUNK * COUNT);
      expect(fs.statSync(dest).size).toBe(CHUNK * COUNT);
    });

    it("a body whose stream was already touched", async () => {
      using dir = tempDir("bun-write-response-touched", {});
      await using server = await origin();
      const res = await fetch(server.url);
      expect(res.body).toBeInstanceOf(ReadableStream);
      expect(await Bun.write(join(String(dir), "out.bin"), res)).toBe(CHUNK * COUNT);
      expect(res.bodyUsed).toBe(true);
    });

    // https://github.com/oven-sh/bun/issues/13237: this never settled.
    it("a Response around a JS ReadableStream, counting string chunks by their UTF-8 length", async () => {
      using dir = tempDir("bun-write-response-js-stream", {});
      const dest = join(String(dir), "out.txt");
      const stream = new ReadableStream({
        start(ctrl) {
          ctrl.enqueue("héllo ");
          ctrl.enqueue(new TextEncoder().encode("stream "));
          ctrl.enqueue("\u{1f600}");
          ctrl.close();
        },
      });
      const expected = Buffer.from("héllo stream \u{1f600}");
      expect(await Bun.write(dest, new Response(stream))).toBe(expected.length);
      expect(Buffer.from(await Bun.file(dest).arrayBuffer())).toEqual(expected);
    });

    // A direct stream's pull() runs once; its promise resolving without close() is the end of the
    // body, as for Bun.serve. Before, bytes written after the sink's last flush were dropped while
    // the resolved count still included them, and the sink was freed with its JS controller still
    // attached, which read the freed sink once the controller was collected.
    it("a direct stream whose pull() resolves without close()", async () => {
      using dir = tempDir("bun-write-direct-no-close", {});
      const dest = join(String(dir), "out.txt");
      const fixture = /* js */ `
        const { fileSinkInternals } = require("bun:internal-for-testing");
        const nextTask = () => new Promise(resolve => setImmediate(resolve));
        const baseline = fileSinkInternals.liveCount();
        let controller;
        let stream = new ReadableStream({
          type: "direct",
          async pull(c) {
            controller = c;
            c.write("hello");
            // The sink flushes "hello" to the file before this resolves.
            await nextTask();
            c.write(" ");
            c.write(new TextEncoder().encode("wörld"));
          },
        });
        const written = await Bun.write(process.env.DEST, new Response(stream));
        const onDisk = await Bun.file(process.env.DEST).text();
        // The stream ended when pull() resolved: the controller is closed and detached.
        const late = {};
        for (const method of ["write", "flush", "end"]) {
          try {
            late[method] = String(controller[method]("late"));
          } catch (e) {
            late[method] = e.message.split(".")[0];
          }
        }
        // Collect the stream and its sink controller.
        stream = controller = undefined;
        Bun.gc(true);
        await nextTask();
        Bun.gc(true);
        console.log(JSON.stringify({ written, onDisk, late, leakedSinks: fileSinkInternals.liveCount() - baseline }));
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: { ...bunEnv, DEST: dest },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({
        written: 12,
        onDisk: "hello wörld",
        late: {
          write: "This FileSink has already been closed",
          flush: "This FileSink has already been closed",
          end: "undefined",
        },
        leakedSinks: 0,
      });
      expect(exitCode).toBe(0);
    });

    // close(error) fails the sink from inside FileSink's own close path, which re-enters the controller before the
    // C++ caller passes the reason along. The stream must still end Errored with that reason, not Closed.
    it.each([
      ["inside a sync pull()", c => (c.write("a"), c.close(new Error("boom")))],
      ["inside an async pull() after a flush", async c => (c.write("a"), await c.flush(), c.close(new Error("boom")))],
      ["from a later task on a kept controller", null],
    ])("close(error) %s errors the direct stream it came from", async (_where, pull) => {
      using dir = tempDir("bun-write-direct-close-error-state", {});
      let kept;
      const stream = new ReadableStream({
        type: "direct",
        pull: pull ?? (c => ((kept = c), c.write("a"))),
      });
      const written = Bun.write(join(String(dir), "out.txt"), stream);
      if (!pull) {
        await new Promise(resolve => setImmediate(resolve));
        kept.close(new Error("boom"));
      }
      expect(
        await written.then(
          () => "resolved",
          e => "rejected: " + e.message,
        ),
      ).toBe("rejected: boom");
      // The stream stays locked to the sink that consumed it, so finished() is what observes its terminal state.
      expect(
        await finished(stream).then(
          () => "closed",
          e => "errored: " + e.message,
        ),
      ).toBe("errored: boom");
      expect(stream.locked).toBe(true);
    });

    // Only an Error was taken for a failure. With anything else the promise stayed pending.
    it.each([[42], ["boom"], [{ code: "E" }], [undefined]])(
      "a direct stream whose pull() throws %p rejects with that",
      async thrown => {
        using dir = tempDir("bun-write-direct-pull-throws", {});
        const stream = new ReadableStream({
          type: "direct",
          pull() {
            throw thrown;
          },
        });
        expect(
          await Bun.write(join(String(dir), "out.txt"), stream).then(
            () => ({ resolved: true }),
            rejected => ({ rejected }),
          ),
        ).toEqual({ rejected: thrown });
      },
    );

    it("a stream whose source fails rejects with that error", async () => {
      using dir = tempDir("bun-write-stream-reject", {});
      const nextTask = () => new Promise(resolve => setImmediate(resolve));
      const direct = new ReadableStream({
        type: "direct",
        async pull(c) {
          c.write("hello");
          await nextTask();
          throw new Error("boom");
        },
      });
      await expect(Bun.write(join(String(dir), "direct.txt"), new Response(direct))).rejects.toThrow("boom");
      const generator = async function* () {
        yield "hello";
        await nextTask();
        throw new Error("boom");
      };
      await expect(Bun.write(join(String(dir), "generator.txt"), new Response(generator()))).rejects.toThrow("boom");
      const midway = new ReadableStream({
        async pull(c) {
          c.enqueue("hello");
          await nextTask();
          c.error(new Error("boom"));
        },
      });
      await expect(Bun.write(join(String(dir), "midway.txt"), midway)).rejects.toThrow("boom");
      const upfront = new ReadableStream({
        start(c) {
          c.error(new Error("boom"));
        },
      });
      await expect(Bun.write(join(String(dir), "upfront.txt"), upfront)).rejects.toThrow("boom");
    });

    // The sink is released when the pump rejects; a controller collected after that must
    // already be detached. A subprocess, because that GC can be the one at process exit.
    it("survives a GC after a direct stream or a generator body fails", async () => {
      using dir = tempDir("bun-write-body-fails-gc", {});
      const fixture = /* js */ `
        const dir = process.env.DEST_DIR;
        const lines = [];
        try {
          await Bun.write(dir + "/gen.txt", new Response((async function* () { yield "a"; throw new Error("boom"); })()));
        } catch (e) {
          lines.push("gen:" + e.message);
        }
        let controller;
        try {
          await Bun.write(
            dir + "/direct.txt",
            new Response(
              new ReadableStream({
                type: "direct",
                async pull(c) {
                  controller = c;
                  c.write("a");
                  await c.flush();
                  throw new Error("boom");
                },
              }),
            ),
          );
        } catch (e) {
          lines.push("direct:" + e.message);
        }
        try {
          lines.push("late:" + controller.write("late"));
        } catch {
          lines.push("late:threw");
        }
        controller = undefined;
        Bun.gc(true);
        await new Promise(resolve => setImmediate(resolve));
        Bun.gc(true);
        console.log(lines.join(","));
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: { ...bunEnv, DEST_DIR: String(dir) },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout.trim()).toBe("gen:boom,direct:boom,late:threw");
      expect(exitCode).toBe(0);
    });

    // The implicit end closes the stream like controller.close(): cancel() does not run (nobody aborted), and write()/flush() on the detached controller throw.
    it("ends a direct stream's sink when its pull() returns", async () => {
      using dir = tempDir("bun-write-direct-pull-returns", {});
      const dest = join(String(dir), "out.txt");
      let ctrl;
      const cancelled = [];
      const stream = new ReadableStream({
        type: "direct",
        async pull(c) {
          ctrl = c;
          c.write("first ");
          await c.flush();
          // A later event loop turn: "second" is still buffered in the sink when pull() returns.
          await new Promise(resolve => setImmediate(resolve));
          c.write("second");
        },
        cancel(reason) {
          cancelled.push(reason);
        },
      });
      expect(await Bun.write(dest, new Response(stream))).toBe(12);
      expect(await Bun.file(dest).text()).toBe("first second");
      expect(cancelled).toStrictEqual([]);
      expect(() => ctrl.write("late event")).toThrow("This FileSink has already been closed");
      expect(() => ctrl.flush()).toThrow("This FileSink has already been closed");
      expect(ctrl.end()).toBeUndefined();
      Bun.gc(true);
    });

    // Every way the JS pump can settle without a controller.close(), each followed by a full GC
    // with the controller cell unreferenced. Before, the cell kept a pointer to the freed FileSink
    // and the collection (or the sink's queued flush task) was a use-after-free. `await 1` settles
    // in the tick the write started in; `tick()` settles on a later event-loop turn.
    it.each([
      [
        "an async generator that throws right after a yield",
        `async function* () { yield "first"; throw new Error("boom"); }`,
        "rejected: boom",
      ],
      [
        "an async generator that throws before its first yield",
        `async function* () { throw new Error("boom"); }`,
        "rejected: boom",
      ],
      [
        "an async generator that throws on a later tick",
        `async function* () { yield "first"; await tick(); throw new Error("boom"); }`,
        "rejected: boom",
      ],
      [
        "a direct ReadableStream whose pull rejects",
        `() => new ReadableStream({ type: "direct", async pull(ctrl) { ctrl.write("first"); await 1; throw new Error("boom"); } })`,
        "rejected: boom",
      ],
      [
        "a direct ReadableStream whose pull resolves without closing it",
        `() => new ReadableStream({ type: "direct", async pull(ctrl) { ctrl.write("first"); await 1; } })`,
        `resolved: 5, "first"`,
      ],
      [
        "a direct ReadableStream whose pull resolves on a later tick without closing it",
        `() => new ReadableStream({ type: "direct", async pull(ctrl) { ctrl.write("first"); await tick(); } })`,
        `resolved: 5, "first"`,
      ],
    ])("the body's sink controller is collectable after %s", async (_label, body, outcome) => {
      using dir = tempDir("bun-write-settled-controller", {});
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const { readFileSync } = require("fs");
           const dest = ${JSON.stringify(join(String(dir), "out.txt"))};
           const tick = () => new Promise(resolve => setImmediate(resolve));
           const body = ${body};
           const outcomes = new Set();
           for (let i = 0; i < 5; i++) {
             outcomes.add(
               await Bun.write(dest, new Response(body())).then(
                 n => "resolved: " + n + ", " + JSON.stringify(readFileSync(dest, "utf8")),
                 e => "rejected: " + e.message,
               ),
             );
             Bun.gc(true);
           }
           console.log([...outcomes].join(" | "));`,
        ],
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr }).toEqual({ stdout: outcome, stderr: "" });
      expect(exitCode).toBe(0);
    });

    // `program | head -n 1`: the reader of the pipe leaves, the next write fails, and the sink
    // hands that error to the body. setInterval() of node:timers/promises gives an iterator with
    // return() and no throw(). A leaked interval is the only thing that can keep the child alive:
    // it exits by itself once the body is closed with return(). The unref'd timer only ends a
    // child that did not.
    it.each([
      // A small write is buffered. Its failure comes back when the sink closes.
      ["small lines", `"tick\\n"`],
      // A large write goes straight to the pipe and fails at once.
      ["64 KiB lines", `Buffer.alloc(64 * 1024, "x").toString() + "\\n"`],
    ])(
      "Bun.write(Bun.stdout, new Response(asyncIterable)) closes the iterable when the reader of the pipe leaves: %s",
      async (_, line) => {
        await using proc = Bun.spawn({
          cmd: [
            bunExe(),
            "-e",
            `import { setInterval as every } from "node:timers/promises";
             setTimeout(() => process.exit(1), 30_000).unref();
             await Bun.write(Bun.stdout, new Response(every(1, ${line}))).then(() => {}, () => {});
             console.error("reached the end");`,
          ],
          env: bunEnv,
          stdout: "pipe",
          stderr: "pipe",
        });
        const reader = proc.stdout.getReader();
        await reader.read();
        await reader.cancel();
        const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
        expect(stderr).toBe("reached the end\n");
        expect(exitCode).toBe(0);
      },
    );

    // 8 MiB doesn't fit in the pipe and nobody reads it, so the write stays parked and the child
    // waits in its poll of stdout. That poll is where it learns the reader left. The sink rejects
    // the parked promise from that callback, and the JS that runs next closes the sink and drops
    // the last refs on it while the pipe writer inside it is still on the stack (ASAN:
    // heap-use-after-free). On Windows a write to stdout blocks, so "parked" would never print.
    // setImmediate() runs on a later turn of the loop, once the sink has the chunk.
    it.skipIf(isWindows).each([
      [
        "an async iterable's write",
        `(async function* () {
           try {
             setImmediate(() => console.error("parked"));
             yield Buffer.alloc(8 * 1024 * 1024, "x");
           } finally {
             console.error("closed");
           }
         })()`,
        "parked\nclosed\nEPIPE\n",
      ],
      [
        "a direct stream's flush()",
        `new ReadableStream({
           type: "direct",
           async pull(controller) {
             controller.write(Buffer.alloc(8 * 1024 * 1024, "x"));
             setImmediate(() => console.error("parked"));
             await controller.flush();
           },
         })`,
        "parked\nEPIPE\n",
      ],
    ])(
      "Bun.write(Bun.stdout, response) rejects with EPIPE when the reader of the pipe leaves while %s is parked",
      async (_, body, expected) => {
        // The read end is held open and never read. `proc.stdout.cancel()` starts a read first, which can drain it all.
        using dir = tempDir("bun-write-epipe", {});
        const fifo = join(String(dir), "fifo");
        expect(Bun.spawnSync({ cmd: ["mkfifo", fifo] }).exitCode).toBe(0);
        const held = fs.openSync(fifo, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
        const stdout = fs.openSync(fifo, "w");
        await using proc = Bun.spawn({
          cmd: [
            bunExe(),
            "-e",
            `await Bun.write(Bun.stdout, new Response(${body})).catch(e => console.error(e.code));`,
          ],
          env: bunEnv,
          stdout,
          stderr: "pipe",
        });
        fs.closeSync(stdout);
        const decoder = new TextDecoder();
        let stderr = "";
        for await (const chunk of proc.stderr) {
          const wasParked = stderr.includes("parked\n");
          stderr += decoder.decode(chunk, { stream: true });
          if (!wasParked && stderr.includes("parked\n")) fs.closeSync(held);
        }
        expect(stderr).toBe(expected);
        expect(await proc.exited).toBe(0);
      },
    );

    // /dev/full: every write fails with ENOSPC.
    it.skipIf(process.platform !== "linux")("rejects with the write error, for each kind of body", async () => {
      await using server = await origin();
      const streamed = await fetch(server.url);
      // A body that is all here behind an untouched `.body` stream is written as a blob.
      const arrived = new Response(await (await fetch(server.url + "small")).blob());
      expect(arrived.body).toBeInstanceOf(ReadableStream);
      const js = new Response(
        new ReadableStream({
          start(ctrl) {
            ctrl.enqueue(new Uint8Array(1000));
            ctrl.close();
          },
        }),
      );
      for (const res of [streamed, arrived, js]) {
        await expect(Bun.write("/dev/full", res)).rejects.toThrow(expect.objectContaining({ code: "ENOSPC" }));
      }
    });

    describe.skipIf(process.platform !== "linux")("a direct stream that catches a write error", () => {
      const write = onError => {
        const body = new ReadableStream({
          type: "direct",
          async pull(controller) {
            try {
              controller.write("buffered");
              await controller.flush();
            } catch (error) {
              await onError(error, controller);
            }
            controller.end();
          },
        });
        return Bun.write("/dev/full", new Response(body)).catch(error => error);
      };

      it("rejects if it then ends", async () => {
        const caught = [];
        expect(await write(error => void caught.push(error.code))).toMatchObject({ code: "ENOSPC" });
        expect(caught).toEqual(["ENOSPC"]);
      });

      it.each([
        ["throws", error => Promise.reject(error)],
        ["calls close(error)", (error, controller) => controller.close(error)],
      ])("rejects with the stream's own error if it %s", async (_, fail) => {
        const own = new Error("own");
        expect(await write((_, controller) => fail(own, controller))).toBe(own);
      });
    });

    // The write error also closes an async-iterable body: return(), and nothing is thrown into it.
    // The body has an end, so a body that was not closed fails on its calls and does not run for ever.
    describe.skipIf(process.platform !== "linux").each(asyncIterableBodyShapes)(
      "a write that fails with ENOSPC closes %s with return()",
      (_, make) => {
        it.each([
          // A small write is buffered. Its failure comes back when the sink closes.
          ["chunks of 6 bytes", "chunk\n"],
          // A large write goes straight to the file and fails at once.
          ["chunks of 64 KiB", Buffer.alloc(64 * 1024, "x")],
        ])("%s", async (_, chunk) => {
          const shape = make({ chunk, count: 100 });
          await expect(Bun.write("/dev/full", new Response(shape.body))).rejects.toThrow(
            expect.objectContaining({ code: "ENOSPC" }),
          );
          expect(await settledBody(shape)).toEqual(shape.expected);
        });
      },
    );

    // The body ends in the same tick as its only chunk, so the only write is the flush at its end.
    it.skipIf(process.platform !== "linux").each([
      ["next() and return()", false],
      ["next(), return() and throw()", true],
    ])(
      "a flush at the end of the body that fails with ENOSPC closes an iterator with %s with return()",
      async (_, withThrow) => {
        const calls = [];
        let given = 0;
        const iterator = {
          [Symbol.asyncIterator]() {
            return this;
          },
          next: async () => (given++ === 0 ? { done: false, value: "chunk\n" } : { done: true, value: undefined }),
          return: async () => (calls.push("return"), { done: true, value: undefined }),
        };
        if (withThrow) iterator.throw = async () => (calls.push("throw"), { done: true, value: undefined });
        await expect(Bun.write("/dev/full", new Response(iterator))).rejects.toThrow(
          expect.objectContaining({ code: "ENOSPC" }),
        );
        for (let turn = 0; turn < 50 && !calls.length; turn++) await new Promise(resolve => setImmediate(resolve));
        expect(calls).toEqual(["return"]);
      },
    );

    // https://github.com/oven-sh/bun/issues/31681: these wrote "[object ReadableStream]".
    it("a bare ReadableStream: res.body, a JS stream, file.write(stream)", async () => {
      using dir = tempDir("bun-write-readable-stream", {});
      await using server = await origin();
      const viaBody = join(String(dir), "body.bin");
      expect(await Bun.write(viaBody, (await fetch(server.url)).body)).toBe(CHUNK * COUNT);
      expect(fs.statSync(viaBody).size).toBe(CHUNK * COUNT);

      const viaJs = join(String(dir), "js.txt");
      const js = () =>
        new ReadableStream({
          start(ctrl) {
            ctrl.enqueue("one ");
            ctrl.enqueue(new TextEncoder().encode("two"));
            ctrl.close();
          },
        });
      expect(await Bun.write(viaJs, js())).toBe(7);
      expect(await Bun.file(viaJs).text()).toBe("one two");
      expect(await Bun.file(join(String(dir), "file-write.txt")).write(js())).toBe(7);
      expect(await Bun.file(join(String(dir), "file-write.txt")).text()).toBe("one two");

      const locked = js();
      locked.getReader();
      await expect(Bun.write(viaJs, locked)).rejects.toThrow(
        expect.objectContaining({ code: "ERR_BODY_ALREADY_USED" }),
      );
      expect(await Bun.file(viaJs).text()).toBe("one two");
    });

    it("a Request body inside Bun.serve", async () => {
      using dir = tempDir("bun-write-request-stream", {});
      const dest = join(String(dir), "upload.bin");
      await using server = Bun.serve({
        port: 0,
        async fetch(req) {
          return new Response(String(await Bun.write(dest, req)));
        },
      });
      const body = Buffer.alloc(3 * CHUNK * COUNT, "b");
      const res = await fetch(server.url, { method: "POST", body });
      expect({ written: Number(await res.text()), size: fs.statSync(dest).size }).toEqual({
        written: body.length,
        size: body.length,
      });
    });

    it("rejects with the network error when the body is cut short", async () => {
      using dir = tempDir("bun-write-response-truncated", {});
      using listener = Bun.listen({
        port: 0,
        hostname: "127.0.0.1",
        socket: {
          data(socket) {
            socket.write("HTTP/1.1 200 OK\r\nContent-Length: 1000000\r\n\r\n" + Buffer.alloc(1000, "a").toString());
            socket.flush();
            socket.end();
          },
        },
      });
      const res = await fetch(`http://127.0.0.1:${listener.port}/`);
      await expect(Bun.write(join(String(dir), "out.bin"), res)).rejects.toThrow(
        expect.objectContaining({ code: "ECONNRESET" }),
      );
    });

    it("rejects a body that a pending text() waits for, and text() still resolves", async () => {
      using dir = tempDir("bun-write-response-pending-text", {});
      const sendBody = Promise.withResolvers();
      using listener = Bun.listen({
        port: 0,
        hostname: "127.0.0.1",
        socket: {
          async data(socket) {
            socket.write("HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\n");
            socket.flush();
            await sendBody.promise;
            socket.end("hello");
          },
        },
      });
      const res = await fetch(`http://127.0.0.1:${listener.port}/`);
      const text = res.text();
      await expect(Bun.write(join(String(dir), "out.txt"), res)).rejects.toThrow(
        expect.objectContaining({ code: "ERR_BODY_ALREADY_USED" }),
      );
      sendBody.resolve();
      expect(await text).toBe("hello");
    });

    it("rejects a body that was already used, and createPath: false into a missing directory", async () => {
      using dir = tempDir("bun-write-response-rejects", {});
      await using server = await origin();
      const used = await fetch(server.url);
      await used.arrayBuffer();
      await expect(Bun.write(join(String(dir), "a"), used)).rejects.toThrow(
        expect.objectContaining({ code: "ERR_BODY_ALREADY_USED" }),
      );
      const reading = await fetch(server.url);
      const reader = reading.body.getReader();
      await expect(Bun.write(join(String(dir), "b"), reading)).rejects.toThrow(
        expect.objectContaining({ code: "ERR_BODY_ALREADY_USED" }),
      );
      reader.releaseLock();
      // Also when the whole body is already here.
      const small = new Response("hello");
      const smallReader = small.body.getReader();
      await expect(Bun.write(join(String(dir), "s"), small)).rejects.toThrow(
        expect.objectContaining({ code: "ERR_BODY_ALREADY_USED" }),
      );
      expect(await smallReader.read().then(r => r.value.byteLength)).toBe(5);
      // A destination that cannot be opened (the directory itself) leaves the body usable.
      const retry = await fetch(server.url);
      await expect(Bun.write(String(dir), retry)).rejects.toThrow(
        expect.objectContaining({ code: "EISDIR", syscall: "open" }),
      );
      expect(retry.bodyUsed).toBe(false);
      expect((await retry.arrayBuffer()).byteLength).toBe(CHUNK * COUNT);
      const missingPath = join(String(dir), "missing", "c");
      await expect(Bun.write(missingPath, await fetch(server.url), { createPath: false })).rejects.toThrow(
        expect.objectContaining({ code: "ENOENT", path: missingPath }),
      );
      // The error names the directory that could not be created.
      fs.writeFileSync(join(String(dir), "file"), "");
      const dirUnderFile = join(String(dir), "file", "subdir");
      const mkdirError = await Bun.write(join(dirUnderFile, "d"), await fetch(server.url)).catch(error => error);
      expect(mkdirError).toMatchObject(
        isWindows ? { code: "ENOTDIR", syscall: "mkdir", path: expect.not.stringMatching(/d$/) } : { code: "ENOTDIR" },
      );
    });
  });

  it("BunFile.name survives concurrent write() calls + GC", async () => {
    using dir = tempDir("bun-file-name-concurrent-write-gc", {});
    const filePath = join(String(dir), "out.txt");

    const f = Bun.file(filePath);
    f.name;

    const writes = [];
    for (let i = 0; i < 8; i++) {
      writes.push(f.write("x").catch(() => {}));
    }
    Bun.gc(true);
    await Promise.all(writes);
    Bun.gc(true);

    expect(f.name).toBe(filePath);
  });
});

(isWindows ? describe : describe.concurrent)("Bun.write(Bun.stdout, <empty source>)", () => {
  it("does not truncate the destination", async () => {
    const emptySourceExprs = [`""`, `new Uint8Array(0)`, `new Blob([])`, `new Response("")`, `[]`];
    const script = `
      const fs = require("fs");
      for (const src of [${emptySourceExprs.join(", ")}]) {
        fs.writeSync(1, "BEFORE ");
        const r = await Bun.write(Bun.stdout, src);
        fs.writeSync(2, "ret=" + r + "\\n");
        fs.writeSync(1, "AFTER\\n");
      }
    `;
    const expectedStdout = "BEFORE AFTER\n".repeat(emptySourceExprs.length);
    const expectedStderr = "ret=0\n".repeat(emptySourceExprs.length);

    using dir = tempDir("bun-write-empty-stdout", {});
    const out = path.join(String(dir), "out.txt");
    {
      // stdout redirected to a regular file: must not ftruncate it
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: bunEnv,
        stdout: Bun.file(out),
        stderr: "pipe",
      });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect({ out: fs.readFileSync(out, "utf8"), stderr, exitCode }).toEqual({
        out: expectedStdout,
        stderr: expectedStderr,
        exitCode: 0,
      });
    }
    {
      // stdout is a pipe: must not reject with EINVAL
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({
        stdout: expectedStdout,
        stderr: expectedStderr,
        exitCode: 0,
      });
    }
  });

  // XNU updates the shared file offset with a non-atomic `+= bytecnt`, so concurrent write(2)
  // calls on one fd without O_APPEND can lose bytes there whatever the empty write does.
  // Linux serializes the offset update (f_pos_lock), so every byte must be in the file.
  it.skipIf(isMacOS)("does not drop concurrent in-flight writes when stdout is a file", async () => {
    // The thread pool runs the queued writes. An ftruncate(fd, 0) from the empty write drops
    // what they wrote so far and leaves the fd offset where it was: the later writes land past
    // a hole of NUL bytes, or the file stays empty when they had all finished.
    const N = 2000;
    const script = `
      const fs = require("fs");
      const ps = [];
      for (let i = 0; i < ${N}; i++) ps.push(Bun.write(Bun.stdout, "C" + i + "\\n"));
      fs.writeSync(1, "SYNC_WRITE\\n");
      await Bun.write(Bun.stdout, "");
      const r = await Promise.allSettled(ps);
      process.stderr.write(
        "fulfilled=" + r.filter(x => x.status === "fulfilled").length +
        " bytes=" + r.reduce((a, x) => a + (x.value || 0), 0) + "\\n",
      );
    `;
    const expectedBytes = Array.from({ length: N }, (_, i) => ("C" + i).length + 1).reduce((a, b) => a + b, 0);

    using dir = tempDir("bun-write-stdout-nul-hole", {});
    const out = path.join(String(dir), "out.txt");
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: Bun.file(out),
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    const buf = fs.readFileSync(out);
    expect({
      stderr,
      size: buf.length,
      nulBytes: buf.indexOf(0) === -1 ? 0 : Array.prototype.reduce.call(buf, (a, b) => a + (b === 0 ? 1 : 0), 0),
      exitCode,
    }).toEqual({
      stderr: `fulfilled=${N} bytes=${expectedBytes}\n`,
      size: expectedBytes + "SYNC_WRITE\n".length,
      nulBytes: 0,
      exitCode: 0,
    });
  });
});

// These writes fail before any I/O is scheduled, so the write returns a promise
// that is already rejected. Those rejections must carry the error itself and be
// reported the same way as the ones produced later by the async path.
(isWindows ? describe : describe.concurrent)("Bun.write early rejections are tracked", () => {
  // The endpoint is never contacted: the options are validated first.
  const s3Options = {
    accessKeyId: "test",
    secretAccessKey: "test",
    bucket: "my_bucket",
    endpoint: "http://127.0.0.1:1",
  };
  const invalidS3Options = { storageClass: "INVALID_VALUE" };
  const invalidS3Message = "storageClass must be one of";

  async function runChild(body) {
    using dir = tempDir("bun-write-early-reject", { "file.txt": "x" });
    const prelude = `
      const fs = require("fs");
      const dir = ${JSON.stringify(String(dir))};
      const file = ${JSON.stringify(join(String(dir), "file.txt"))};
      const s3file = new Bun.S3Client(${JSON.stringify(s3Options)}).file("key");
      const invalidS3Options = ${JSON.stringify(invalidS3Options)};
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", prelude + body],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  it.each([
    ["a string written to a directory", `Bun.write(dir, "x")`, "EISDIR"],
    ["a TypedArray written to a directory", `Bun.write(dir, new Uint8Array(4))`, "EISDIR"],
    // Truncating a directory fails with EINVAL on Windows and EISDIR elsewhere.
    ["an empty Blob written to a directory", `Bun.write(dir, new Blob([]))`, isWindows ? "EINVAL" : "EISDIR"],
    ["a string written to a read-only file descriptor", `Bun.write(Bun.file(fs.openSync(file, "r")), "x")`, "EBADF"],
    [
      "a stream written to a read-only file descriptor",
      `Bun.write(Bun.file(fs.openSync(file, "r")), new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1)); c.close(); } }))`,
      "EBADF",
    ],
    [
      "a subprocess's stdout written to a read-only file descriptor",
      `Bun.write(Bun.file(fs.openSync(file, "r")), Bun.spawn([process.execPath, "--version"]).stdout)`,
      "EBADF",
    ],
    [
      "a TypedArray written to a read-only file descriptor",
      `Bun.write(Bun.file(fs.openSync(file, "r")), new Uint8Array(4))`,
      "EBADF",
    ],
    ["BunFile.write() on a directory", `Bun.file(dir).write("x")`, "EISDIR"],
    ["an S3 write with invalid options", `s3file.write("x", invalidS3Options)`, invalidS3Message],
    [
      "an S3 write of an empty Blob with invalid options",
      `s3file.write(new Blob([]), invalidS3Options)`,
      invalidS3Message,
    ],
  ])("%s is reported as an unhandled rejection", async (_, expression, expected) => {
    const { stderr, exitCode } = await runChild(`${expression};`);
    expect(stderr).toContain(expected);
    expect(exitCode).toBe(1);
  });

  it.each([
    ["a string", () => "x"],
    ["an empty Blob", () => new Blob([])],
  ])("an S3 write of %s with invalid options rejects with the validation error itself", async (_, data) => {
    const promise = new Bun.S3Client(s3Options).file("key").write(data(), invalidS3Options);
    await expect(promise).rejects.toBeInstanceOf(TypeError);
    await expect(promise).rejects.toMatchObject({
      code: "ERR_INVALID_ARG_TYPE",
      message: expect.stringContaining(invalidS3Message),
    });
  });

  it("the returned promise is the one passed to 'unhandledRejection'", async () => {
    const { stdout, stderr, exitCode } = await runChild(`
      process.on("unhandledRejection", (reason, promise) => {
        console.log(reason.code, promise === p);
      });
      const p = Bun.write(dir, "x");
    `);
    expect(stdout).toBe("EISDIR true\n");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  it("a handled rejection is not reported", async () => {
    const { stdout, stderr, exitCode } = await runChild(`
      Bun.write(dir, "x").catch(e => console.log("caught", e.code));
    `);
    expect(stdout).toBe("caught EISDIR\n");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

// A directory cannot be renamed on Windows while a file in it is open.
describe.skipIf(!isWindows || IS_UV_FS_COPYFILE_DISABLED)("closes the file while the work pool is saturated", () => {
  it.each([
    ["Bun.write()", `await Bun.write(file, "abc")`],
    ["stream()", `for await (const _ of Bun.file(file).stream());`],
    ["writer()", `const sink = Bun.file(file).writer(); sink.write("x"); await sink.end()`],
    [
      "Response",
      `using server = Bun.serve({ port: 0, fetch: () => new Response(Bun.file(file)) }); await (await fetch(server.url)).text()`,
    ],
    ["shell redirect", "await Bun.$`echo hi > ${file}`"],
  ])("%s", async (_, operation) => {
    using dir = tempDir("bun-write-close-busy-pool", { "subdir/file": "hello" });
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `import fs from "fs";
         const file = "subdir/file";
         let completedCount = 0;
         for (let i = 0; i < 4; i++) require("crypto").pbkdf2("a", "b", 2e7, 32, "sha256", () => completedCount++);
         { ${operation} }
         fs.renameSync("subdir", "renamed");
         console.log(completedCount);
         process.reallyExit(0);`,
      ],
      cwd: String(dir),
      env: { ...bunEnv, GOMAXPROCS: "2" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  });
});

it.skipIf(isWindows)("Bun.write() goes on each time a pipe has room", async () => {
  using dir = tempDir("bun-write-pipe", {});
  using fifo = openFifo(String(dir));
  const room = fill(fifo.writer);
  const file = Bun.file(fifo.writer);
  file.size; // Finds out that it is not a regular file.
  const write = Bun.write(file, new Blob([Buffer.alloc(8 * room)]));
  let drained = 0;
  while (Bun.peek.status(write) === "pending") {
    await Bun.sleep(1);
    drained += drain(fifo.reader);
  }
  expect(await write).toBe(8 * room);
  expect(drained + drain(fifo.reader)).toBe(9 * room);
});

it.skipIf(isWindows).each([
  ["a Blob", new Blob([Buffer.alloc(2000, "a")]), 2000],
  ["a large Buffer", Buffer.alloc(300 * 1024, "a"), 300 * 1024],
])("Bun.write(Bun.file(fd), %s) appends right after the end of a file opened with O_APPEND", async (_, data, size) => {
  using dir = tempDir("bun-write-append", { log: "first\n" });
  const log = join(String(dir), "log");
  const fd = fs.openSync(log, "a");
  try {
    expect(await Bun.write(Bun.file(fd), data)).toBe(size);
  } finally {
    fs.closeSync(fd);
  }
  const written = fs.readFileSync(log);
  expect({ size: written.length, firstNul: written.indexOf(0) }).toEqual({ size: 6 + size, firstNul: -1 });
});

it.skipIf(!isLinux)("a file at a path of 4096 bytes is ENAMETOOLONG before it can be copied to", async () => {
  using dir = tempDir("bun-write-long-path", {});
  const to = (String(dir) + Buffer.alloc(3800, "/" + "a".repeat(99)).toString() + "/").padEnd(4096, "b");
  expect(() => Bun.file(to)).toThrow(expect.objectContaining({ code: "ENAMETOOLONG" }));
  const error = await fetch("file://" + to).catch(e => e);
  expect({ code: error.code, path: error.path }).toEqual({ code: "ENAMETOOLONG", path: to });
});

describe.skipIf(!isLinux).concurrent("Bun.write() to a pipe that is full", () => {
  const data = new Blob([Buffer.alloc(1 << 20, "a")]);
  /** `.size` makes the file find out that it is not a regular one. */
  function knownPipe(fd) {
    const file = Bun.file(fd);
    file.size;
    return file;
  }

  // EPOLLERR
  it("rejects with EPIPE when the reader leaves", async () => {
    using dir = tempDir("bun-write-pipe", {});
    using fifo = openFifo(String(dir));
    const write = Bun.write(knownPipe(fifo.writer), data).catch(({ code, syscall }) => ({ code, syscall }));
    await untilWatched(fifo.writer);
    fifo.close(fifo.reader);
    expect(await write).toEqual({ code: "EPIPE", syscall: "write" });
  });

  it("rejects with EPIPE when the reader leaves after it has read some", async () => {
    using dir = tempDir("bun-write-pipe", {});
    using fifo = openFifo(String(dir));
    const write = Bun.write(knownPipe(fifo.writer), data).catch(({ code, syscall }) => ({ code, syscall }));
    await untilWatched(fifo.writer);
    const page = Buffer.alloc(65536);
    for (let read = 0; read < 3 * page.length;) {
      try {
        read += fs.readSync(fifo.reader, page);
      } catch (error) {
        if (error.code !== "EAGAIN") throw error;
        await Bun.sleep(1);
      }
    }
    await untilWatched(fifo.writer);
    fifo.close(fifo.reader);
    expect(await write).toEqual({ code: "EPIPE", syscall: "write" });
  });

  // The capacity of a pipe is fixed on Linux.
  it("waits for room after the last byte", async () => {
    using dir = tempDir("bun-write-pipe", {});
    using fifo = openFifo(String(dir));
    const room = fill(fifo.writer);
    drain(fifo.reader);
    const write = Bun.write(knownPipe(fifo.writer), data.slice(0, room));
    await untilWatched(fifo.writer);
    expect(Bun.peek.status(write)).toBe("pending");
    expect(drain(fifo.reader)).toBe(room);
    expect(await write).toBe(room);
  });

  it("waits when the file finds out after the call that it is a pipe", async () => {
    using dir = tempDir("bun-write-pipe", {});
    mkfifo(join(String(dir), "hold-1"));
    mkfifo(join(String(dir), "hold-2"));
    const script = `
      import fs from "node:fs";
      import { drain, fill, openFifo, untilWatched } from ${JSON.stringify(join(import.meta.dir, "fifo-helpers.ts"))};

      // readFile() has a thread of the pool from its open(), which ends the ENXIO, until the writer is closed.
      async function holdThread(path) {
        fs.promises.readFile(path);
        for (;;) {
          try {
            return fs.openSync(path, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
          } catch (error) {
            if (error.code !== "ENXIO") throw error;
            await Bun.sleep(1);
          }
        }
      }

      using fifo = openFifo(".");
      fill(fifo.writer);
      const held = [await holdThread("hold-1"), await holdThread("hold-2")];
      const file = Bun.file(fifo.writer);
      const write = Bun.write(file, new Blob(["a"]));
      file.size;
      held.forEach(fd => fs.closeSync(fd));
      await untilWatched(fifo.writer);
      drain(fifo.reader);
      console.log(await write);
    `;
    expect(await bunRun(["--cwd", String(dir), "-e", script], { UV_THREADPOOL_SIZE: "2" })).toSpawn("1");
  });

  /** An empty pipe, its other end, and a pipe with room. */
  function openTwoFifos(dir) {
    const [from, to] = ["from", "to"].map(name => {
      mkdirSync(join(dir, name));
      return openFifo(join(dir, name));
    });
    return { from, to, [Symbol.dispose]: () => [from, to].forEach(fifo => fifo[Symbol.dispose]()) };
  }

  it("copies from a pipe that is empty at first", async () => {
    using dir = tempDir("bun-write-pipe", {});
    using fifos = openTwoFifos(String(dir));
    const { from, to } = fifos;
    const write = Bun.write(knownPipe(to.writer), Bun.file(from.reader));
    await untilWatched(from.reader);
    fs.writeSync(from.writer, "abc");
    while (drain(to.reader) === 0) await Bun.sleep(1);
    await untilWatched(from.reader);
    fs.writeSync(from.writer, "de");
    from.close(from.writer);
    expect(await write).toBe(5);
    expect(drain(to.reader)).toBe(2);
  });

  it("ends a copy whose source ends without a byte", async () => {
    using dir = tempDir("bun-write-pipe", {});
    using fifos = openTwoFifos(String(dir));
    const { from, to } = fifos;
    const write = Bun.write(knownPipe(to.writer), Bun.file(from.reader));
    await untilWatched(from.reader);
    from.close(from.writer);
    expect(await write).toBe(0);
    expect(drain(to.reader)).toBe(0);
  });

  it("rejects a copy with EPIPE when the reader leaves", async () => {
    using dir = tempDir("bun-write-pipe", { "source.txt": Buffer.alloc(1 << 20, "a").toString() });
    using fifo = openFifo(String(dir));
    const source = Bun.file(join(String(dir), "source.txt"));
    const write = Bun.write(Bun.file(fifo.writer), source).catch(({ code }) => code);
    await untilWatched(fifo.writer);
    fifo.close(fifo.reader);
    expect(await write).toBe("EPIPE");
  });

  it("does not keep a worker that copies a file to it", async () => {
    using dir = tempDir("bun-write-pipe", {
      "source.txt": "a",
      "worker.js": `
        const { parentPort, workerData } = require("node:worker_threads");
        parentPort.on("message", () => {});
        Bun.write(Bun.file(workerData), Bun.file("source.txt")).then(() => parentPort.postMessage("written"));
      `,
    });
    const script = `
      import { Worker } from "node:worker_threads";
      import { fill, openFifo, untilWatched } from ${JSON.stringify(join(import.meta.dir, "fifo-helpers.ts"))};
      using fifo = openFifo(".");
      fill(fifo.writer);
      const worker = new Worker("./worker.js", { workerData: fifo.writer });
      worker.on("message", console.log);
      await untilWatched(fifo.writer);
      await worker.terminate();
      console.log("terminated");
    `;
    expect(await bunRun(["--cwd", String(dir), "-e", script])).toSpawn("terminated");
  });
});

// Bun writes less than 256 KB on the JS thread, and leaves the rest to another one when the pipe is full.
describe.skipIf(isWindows).concurrent("Bun.write() of more than a pipe holds", () => {
  const script = `Array.from({ length: 9000 }, (_, i) => i + " \u00e9 \u6f22\u5b57 \u{1f600}\\n").join("")`;
  const text = Array.from({ length: 9000 }, (_, i) => i + " \u00e9 \u6f22\u5b57 \u{1f600}\n").join("");
  const expected = Buffer.from(text);

  /** What arrives until `write` is settled, and how much had arrived when the pipe first had no writer. */
  async function arrivesDuring(write, reader) {
    const chunks = [];
    const page = Buffer.alloc(5000);
    let arrived = 0;
    let end;
    for (let isLast = false; ; await Bun.sleep(1)) {
      try {
        for (let n; (n = fs.readSync(reader, page)); arrived += n) chunks.push(Buffer.from(page.subarray(0, n)));
        end ??= arrived;
      } catch (error) {
        if (error.code !== "EAGAIN") throw error;
      }
      if (isLast) return { bytes: Buffer.concat(chunks), end: end ?? arrived };
      isLast = Bun.peek.status(write) !== "pending";
    }
  }

  /**
   * Runs `script` with an ordinary pipe as its stdout. Nobody reads from the pipe until `script` calls
   * `isFull(write)`, or for 5 seconds: a write that blocks can't tell that the pipe is full.
   */
  async function runWithFullPipe(script, files = {}) {
    using dir = tempDir("bun-write-pipe", files);
    const isFull = `const isFull = write => require("fs").writeFileSync("status", Bun.peek.status(write));`;
    const wait = `i=0; while [ ! -e status ] && [ $i -lt 100 ]; do sleep 0.05; i=$((i + 1)); done`;
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", `"$BUN" -e "$SCRIPT" | { ${wait}; cat; }`],
      cwd: String(dir),
      env: { ...bunEnv, BUN: bunExe(), SCRIPT: isFull + script },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [bytes, stderr] = await Promise.all([proc.stdout.bytes(), proc.stderr.text(), proc.exited]);
    const statusWhenFull = await Bun.file(join(String(dir), "status")).text();
    return { isWhole: expected.equals(bytes), stderr, statusWhenFull };
  }

  it("has more than fits, and little enough", () => {
    using dir = tempDir("bun-write-pipe", {});
    using fifo = openFifo(String(dir));
    expect(expected.length).toBeGreaterThan(2 * fill(fifo.writer));
    expect(expected.length).toBeLessThan(256 * 1024);
  });

  describe.each([
    ["a string", text],
    ["bytes", new Uint8Array(expected)],
  ])("%s", (_, data) => {
    it.each([
      ["a path", fifo => Bun.write(fifo.path, data)],
      ["Bun.file(path)", fifo => Bun.write(Bun.file(fifo.path), data)],
      ["Bun.file(path).write()", fifo => Bun.file(fifo.path).write(data)],
    ])("to %s", async (_, start) => {
      using dir = tempDir("bun-write-pipe", {});
      using fifo = openFifo(String(dir));
      fifo.close(fifo.writer);
      const write = start(fifo);
      const { bytes, end } = await arrivesDuring(write, fifo.reader);
      expect(await write).toBe(expected.length);
      expect(bytes.equals(expected)).toBe(true);
      expect(end).toBe(expected.length);
    });

    it("to a descriptor", async () => {
      using dir = tempDir("bun-write-pipe", {});
      using fifo = openFifo(String(dir));
      const write = Bun.write(Bun.file(fifo.writer), data);
      const { bytes } = await arrivesDuring(write, fifo.reader);
      expect(await write).toBe(expected.length);
      expect(bytes.equals(expected)).toBe(true);
    });
  });

  describe.each([
    ["a file", path => Bun.file(path), 0],
    ["a slice of a file", path => Bun.file(path).slice(3), 3],
    ["a Response with the stream of a file", path => new Response(Bun.file(path).stream()), 0],
  ])("%s", (_, open, start) => {
    it("to a descriptor", async () => {
      using dir = tempDir("bun-write-pipe", { "source.txt": text });
      using fifo = openFifo(String(dir));
      const write = Bun.write(Bun.file(fifo.writer), open(join(String(dir), "source.txt")));
      const { bytes } = await arrivesDuring(write, fifo.reader);
      expect(await write).toBe(expected.length - start);
      expect(bytes.equals(expected.subarray(start))).toBe(true);
    });
  });

  // process.stdout makes the pipe non-blocking.
  it("a file to Bun.stdout after process.stdout.isTTY", async () => {
    const helpers = JSON.stringify(join(import.meta.dir, "fifo-helpers.ts"));
    // Only Linux tells what another thread waits for.
    const untilFull = isLinux ? `(await import(${helpers})).untilWatched(1)` : `Bun.sleep(100)`;
    const script = `
      process.stdout.isTTY;
      const write = Bun.write(Bun.stdout, Bun.file("source.txt"));
      await Promise.race([write, ${untilFull}]).finally(() => isFull(write));
      process.stderr.write(String(await write));
    `;
    const result = await runWithFullPipe(script, { "source.txt": text });
    expect(result).toEqual({ isWhole: true, stderr: String(expected.length), statusWhenFull: "pending" });
  });

  it("leaves the pool to others while files are copied to full pipes", async () => {
    using dir = tempDir("bun-write-pipe", { "source.txt": "abc", "other.txt": "other" });
    const script = `
      import fs from "node:fs";
      import { drain, fill, openFifo } from ${JSON.stringify(join(import.meta.dir, "fifo-helpers.ts"))};
      const fifos = ["1", "2", "3", "4"].map(name => (fs.mkdirSync(name), openFifo(name)));
      for (const { writer } of fifos) fill(writer);
      const writes = fifos.map(({ writer }) => Bun.write(Bun.file(writer), Bun.file("source.txt")));
      console.log(await fs.promises.readFile("other.txt", "utf8"));
      for (const { reader } of fifos) drain(reader);
      console.log((await Promise.all(writes)).join());
    `;
    const result = await bunRun(["--cwd", String(dir), "-e", script], { UV_THREADPOOL_SIZE: "2" });
    expect(result).toSpawn("other\n3,3,3,3");
  });

  it("to a path, of bytes that change after the call", async () => {
    using dir = tempDir("bun-write-pipe", {});
    using fifo = openFifo(String(dir));
    const data = new Uint8Array(expected);
    const write = Bun.write(fifo.path, data);
    data.fill(0);
    const { bytes } = await arrivesDuring(write, fifo.reader);
    expect(await write).toBe(expected.length);
    expect(bytes.equals(expected)).toBe(true);
  });

  // Bun makes an ordinary pipe non-blocking when the program uses `process.stdout`, and opens a path that way itself.
  it.each([
    ["Bun.stdout, after process.stdout.isTTY", `process.stdout.isTTY; const to = Bun.stdout;`],
    ["Bun.stdout, after Bun.stdout.writer()", `Bun.stdout.writer(); const to = Bun.stdout;`],
    // Elsewhere this path is the descriptor itself, which blocks.
    ...(isLinux ? [["/dev/stdout", `const to = "/dev/stdout";`]] : []),
  ])("to %s, an ordinary pipe", async (_, to) => {
    // The JS thread writes until the pipe is full. If everything had fitted, the promise would be fulfilled.
    const write = `const write = Bun.write(to, ${script}); isFull(write); process.stderr.write(String(await write));`;
    const result = await runWithFullPipe(to + write);
    expect(result).toEqual({ isWhole: true, stderr: String(expected.length), statusWhenFull: "pending" });
  });
});

// Closing a file on a network drive can take long, so it must not keep the JS thread. Nothing here goes back to the event loop until
// the file is closed.
describe.skipIf(isWindows)("a copy that had to wait closes its files while the program is busy", () => {
  const large = Buffer.alloc(1 << 20, "a");

  function isOpen(path) {
    const { dev, ino } = fs.statSync(path);
    return fs.readdirSync("/dev/fd").some(fd => {
      try {
        const stat = fs.fstatSync(Number(fd));
        return stat.dev === dev && stat.ino === ino;
      } catch {
        return false;
      }
    });
  }

  function becomes(condition) {
    for (const end = performance.now() + 10_000; !condition();) if (performance.now() > end) return false;
    return true;
  }

  it("after the last byte", async () => {
    using dir = tempDir("bun-write-closes", { large });
    using fifo = openFifo(String(dir));
    const source = join(String(dir), "large");
    const copy = Bun.write(Bun.file(fifo.writer), Bun.file(source));
    if (isLinux) await untilWatched(fifo.writer);
    let arrived = 0;
    expect(becomes(() => (arrived += drain(fifo.reader)) >= large.length)).toBe(true);
    expect(becomes(() => !isOpen(source))).toBe(true);
    expect(await copy).toBe(large.length);
  });

  it("after an error", async () => {
    using dir = tempDir("bun-write-closes", { large });
    using fifo = openFifo(String(dir));
    const source = join(String(dir), "large");
    const copy = Bun.write(Bun.file(fifo.writer), Bun.file(source)).catch(error => error.code);
    if (isLinux) await untilWatched(fifo.writer);
    else expect(becomes(() => isOpen(source))).toBe(true);
    fifo.close(fifo.reader);
    expect(becomes(() => !isOpen(source))).toBe(true);
    expect(await copy).toBe("EPIPE");
  });

  it.skipIf(!isLinux)("after a wait for the source", async () => {
    using dir = tempDir("bun-write-closes", {});
    using fifo = openFifo(String(dir));
    const source = join(String(dir), "source");
    mkfifo(source);
    const writer = fs.openSync(source, "r+");
    const target = Bun.file(fifo.writer);
    // The copy has to know that it is a pipe.
    target.size;
    const copy = Bun.write(target, Bun.file(source));
    await untilWatched(writer);
    fs.writeSync(writer, "first");
    fs.closeSync(writer);
    expect(becomes(() => !isOpen(source))).toBe(true);
    expect(await copy).toBe(5);
    expect(drain(fifo.reader)).toBe(5);
  });
});

// Windows does not allow a colon in the name of a directory.
it
  .skipIf(isWindows)
  .concurrent.each([
    `Bun.write("s3://bucket/key", "data")`,
    `Bun.write("s3://bucket/key", Buffer.from("data"))`,
    `Bun.write(Buffer.from("s3://bucket/key"), "data")`,
  ])("%s uploads when a directory is named like the URL", async write => {
  using dir = tempDir("bun-write-s3-url", { "s3:/bucket/other": "" });
  const requests = [];
  using server = Bun.serve({
    port: 0,
    async fetch(request) {
      requests.push([request.method, new URL(request.url).pathname, await request.text()]);
      return new Response();
    },
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", `await ${write}`],
    env: {
      ...bunEnv,
      S3_ENDPOINT: server.url.href,
      S3_ACCESS_KEY_ID: "test",
      S3_SECRET_ACCESS_KEY: "test",
      S3_BUCKET: undefined,
      AWS_BUCKET: undefined,
    },
    cwd: String(dir),
    stdout: "inherit",
    stderr: "inherit",
  });
  const exitCode = await proc.exited;
  expect(requests).toEqual([["PUT", "/bucket/key", "data"]]);
  expect(exitCode).toBe(0);
});
