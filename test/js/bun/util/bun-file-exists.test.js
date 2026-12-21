import { write } from "bun";
import { expect, test } from "bun:test";
import { appendFileSync, unlinkSync, utimesSync, writeFileSync } from "fs";
import { tempDir } from "harness";
import { tmpdir } from "os";
import { join } from "path";
test("bun-file-exists", async () => {
  expect(await Bun.file(import.meta.path).exists()).toBeTrue();
  expect(await Bun.file(import.meta.path + "boop").exists()).toBeFalse();
  expect(await Bun.file(import.meta.dir).exists()).toBeFalse();
  expect(await Bun.file(import.meta.dir + "/").exists()).toBeFalse();
  const temp = join(tmpdir(), "bun-file-exists.test.js");
  try {
    unlinkSync(temp);
  } catch (e) {}
  expect(await Bun.file(temp).exists()).toBeFalse();
  await write(temp, "boop");
  expect(await Bun.file(temp).exists()).toBeTrue();
  unlinkSync(temp);
  expect(await Bun.file(temp).exists()).toBeFalse();
});

test.each([
  ["exists()", file => file.exists()],
  ["size", file => file.size],
])("one Bun.file() sees a file that is created after %s found none", async (_, look) => {
  using dir = tempDir("bun-file-exists-later", {});
  const file = Bun.file(join(String(dir), "later.txt"));
  await look(file);
  expect(await file.exists()).toBeFalse();
  writeFileSync(file.name, "boop");
  expect(await file.exists()).toBeTrue();
});

test.each([
  ["unlinkSync()", file => unlinkSync(file.name)],
  ["file.delete()", file => file.delete()],
])("one Bun.file() sees that its file is gone after %s", async (_, remove) => {
  using dir = tempDir("bun-file-exists-deleted", { "file.txt": "boop" });
  const file = Bun.file(join(String(dir), "file.txt"));
  expect(await file.exists()).toBeTrue();
  await remove(file);
  expect(await file.exists()).toBeFalse();
});

test.each([
  ["exists()", file => file.exists()],
  ["lastModified", file => file.lastModified],
])("size is looked up when it's read first, not by %s", async (_, look) => {
  using dir = tempDir("bun-file-size-later", { "file.txt": "boop" });
  const file = Bun.file(join(String(dir), "file.txt"));
  await look(file);
  appendFileSync(file.name, "boop");
  expect(file.size).toBe(8);
});

test.each([
  ["lastModified", file => file.lastModified],
  ["text()", file => file.text()],
])("lastModified is new after file.writer() when %s came first", async (_, look) => {
  using dir = tempDir("bun-file-last-modified", { "file.txt": "boop" });
  const file = Bun.file(join(String(dir), "file.txt"));
  utimesSync(file.name, 1000, 1000);
  await look(file);
  expect(file.lastModified).toBe(1_000_000);
  const writer = file.writer();
  writer.write("boop");
  await writer.end();
  expect(file.lastModified).toBeGreaterThan(1_000_000);
});
