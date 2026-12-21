// A process loses its fcntl() locks on a file as soon as it closes any descriptor of it, and SQLite uses such locks.
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const ways: [string, (options: any) => any][] = [
  ["spawn", options => Bun.spawn(options)],
  ["spawnSync", options => Bun.spawnSync(options)],
];

// Windows has no such locks, and a locked database can't be read or written there.
describe.skipIf(isWindows).each(ways)("%s", (_, spawn) => {
  test.each([
    ["stdin", "BEGIN IMMEDIATE"],
    ["stdin", "BEGIN EXCLUSIVE"],
    ["stdout", "BEGIN IMMEDIATE"],
    ["stderr", "BEGIN IMMEDIATE"],
  ])("keeps the locks of this process on a file that is %s: %s", async (stream, begin) => {
    using dir = tempDir("spawn-keeps-locks", {});
    const path = join(String(dir), "database");
    const isLocked = () => {
      const code = `
        const { Database } = require("bun:sqlite");
        try { new Database(${JSON.stringify(path)}).run("BEGIN EXCLUSIVE"); console.log("free"); } catch (error) { console.log(error.code); }
      `;
      return Bun.spawnSync({ cmd: [bunExe(), "-e", code], env: bunEnv, stderr: "inherit" })
        .stdout.toString()
        .trim();
    };
    using database = new Database(path);
    database.run("CREATE TABLE numbers (number)");
    database.run(begin);
    database.run("INSERT INTO numbers VALUES (1)");
    expect(isLocked()).toBe("SQLITE_BUSY");
    const child = spawn({ cmd: [bunExe(), "-e", "0"], env: bunEnv, [stream]: Bun.file(path) });
    expect((await child.exited) ?? child.exitCode).toBe(0);
    expect(isLocked()).toBe("SQLITE_BUSY");
  });
});
