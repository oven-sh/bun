import { describe, expect, it } from "bun:test";
import { isLinux, tempDir } from "harness";
import { chmodSync, closeSync, fstatSync, lstatSync, openSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

describe.skipIf(!isLinux)("birthtime", () => {
  it("should return non-zero birthtime on Linux", () => {
    using dir = tempDir("birthtime-test", {
      "test.txt": "initial content",
    });

    const filepath = join(String(dir), "test.txt");
    const stats = statSync(filepath);

    // On Linux with statx support, birthtime should be > 0
    expect(stats.birthtimeMs).toBeGreaterThan(0);
    expect(stats.birthtime.getTime()).toBeGreaterThan(0);
    expect(stats.birthtime.getFullYear()).toBeGreaterThanOrEqual(2025);
  });

  it("birthtime should remain constant while other timestamps change", () => {
    using dir = tempDir("birthtime-immutable", {});
    const filepath = join(String(dir), "immutable-test.txt");

    // Create file and capture birthtime
    writeFileSync(filepath, "original");
    const initialStats = statSync(filepath);
    const birthtime = initialStats.birthtimeMs;

    expect(birthtime).toBeGreaterThan(0);

    // Wait a bit to ensure timestamps would differ
    Bun.sleepSync(10);

    // Modify content (updates mtime and ctime)
    writeFileSync(filepath, "modified");
    const afterModify = statSync(filepath);

    expect(afterModify.birthtimeMs).toBe(birthtime);
    expect(afterModify.mtimeMs).toBeGreaterThan(initialStats.mtimeMs);

    // Wait again
    Bun.sleepSync(10);

    // Change permissions (updates ctime)
    chmodSync(filepath, 0o755);
    const afterChmod = statSync(filepath);

    expect(afterChmod.birthtimeMs).toBe(birthtime);
    expect(afterChmod.ctimeMs).toBeGreaterThan(afterModify.ctimeMs);
  });

  it("birthtime should work with lstat and fstat", () => {
    using dir = tempDir("birthtime-variants", {
      "test.txt": "content",
    });

    const filepath = join(String(dir), "test.txt");

    const statResult = statSync(filepath);
    const lstatResult = lstatSync(filepath);
    const fd = openSync(filepath, "r");
    const fstatResult = fstatSync(fd);
    closeSync(fd);

    // All three should return the same birthtime
    expect(statResult.birthtimeMs).toBeGreaterThan(0);
    expect(lstatResult.birthtimeMs).toBe(statResult.birthtimeMs);
    expect(fstatResult.birthtimeMs).toBe(statResult.birthtimeMs);

    expect(statResult.birthtime.getTime()).toBe(lstatResult.birthtime.getTime());
    expect(statResult.birthtime.getTime()).toBe(fstatResult.birthtime.getTime());
  });

  it("birthtime should work with BigInt stats", () => {
    using dir = tempDir("birthtime-bigint", {
      "test.txt": "content",
    });

    const filepath = join(String(dir), "test.txt");

    const regularStats = statSync(filepath);
    const bigintStats = statSync(filepath, { bigint: true });

    expect(bigintStats.birthtimeMs).toBeGreaterThan(0n);
    expect(bigintStats.birthtimeNs).toBeGreaterThan(0n);

    // The number can be the next millisecond: it has no digits left for the last 122 ns of one.
    const [seconds, nanoseconds] = [bigintStats.birthtimeNs / 1000000000n, bigintStats.birthtimeNs % 1000000000n];
    expect(regularStats.birthtimeMs).toBe(Number(seconds) * 1000 + Number(nanoseconds) / 1e6);
    expect(bigintStats.birthtimeMs).toBe(bigintStats.birthtimeNs / 1000000n);
  });

  it("birthtime should be less than or equal to all other timestamps on creation", () => {
    using dir = tempDir("birthtime-ordering", {});
    const filepath = join(String(dir), "new-file.txt");

    writeFileSync(filepath, "new content");
    const stats = statSync(filepath);

    // birthtime should be <= all other times since it's when file was created
    expect(stats.birthtimeMs).toBeLessThanOrEqual(stats.mtimeMs);
    expect(stats.birthtimeMs).toBeLessThanOrEqual(stats.atimeMs);
    expect(stats.birthtimeMs).toBeLessThanOrEqual(stats.ctimeMs);
  });
});
