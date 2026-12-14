import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { chmodSync, existsSync, readdirSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { without } from "./capabilities";

const program = (end: string) => `
  import { mkdtempSync, writeFileSync } from "node:fs";
  import { tmpdir } from "node:os";
  import { join } from "node:path";
  import { ownTemporaryFolder, removeOwnFoldersWhenStopped } from ${JSON.stringify(join(import.meta.dir, "temporary-folders.ts"))};
  removeOwnFoldersWhenStopped();
  const folder = ownTemporaryFolder(mkdtempSync(join(tmpdir(), "asked-to-stop-")));
  writeFileSync(join(folder, "file"), "x");
  console.log(folder);
  ${end}
`;

async function start(end: string) {
  const child = Bun.spawn({ cmd: [bunExe(), "-e", program(end)], env: bunEnv, stdout: "pipe", stderr: "ignore" });
  const reader = child.stdout.getReader();
  let text = "";
  while (!text.includes("\n")) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  const folder = text.trim();
  expect(folder).toContain("asked-to-stop-");
  return { child, folder };
}

test.skipIf(isWindows).each(["SIGTERM", "SIGINT", "SIGHUP"] as const)(
  "a program that gets %s removes the folders it has made",
  async signal => {
    const { child, folder } = await start("setInterval(() => {}, 1000);");
    expect(existsSync(join(folder, "file"))).toBe(true);
    child.kill(signal);
    expect(await child.exited).toBe(128 + { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 }[signal]);
    expect(existsSync(folder)).toBe(false);
  },
);

test("a program that ends with an exception removes the folders it has made", async () => {
  const { child, folder } = await start(`throw new Error("on purpose");`);
  expect(await child.exited).toBe(1);
  expect(existsSync(folder)).toBe(false);
});

test.skipIf(isWindows || !!without("non-root user"))(
  "a folder of a dead process that cannot be removed does not keep the next one",
  async () => {
    using temp = tempDir("folders-of-the-dead", { "first/unreadable/file": "", "second/file": "", "third/file": "" });
    const dir = String(temp);
    const own = async (names: string[], end: string) => {
      await using child = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `import { ownTemporaryFolder } from ${JSON.stringify(join(import.meta.dir, "temporary-folders.ts"))};
           for (const folder of ${JSON.stringify(names.map(name => join(dir, name)))}) ownTemporaryFolder(folder);
           ${end}`,
        ],
        env: bunEnv,
        stdio: ["ignore", "inherit", "inherit"],
      });
      return await child.exited;
    };
    const lists = join(dir, "bun-test-temporary-folders");

    expect(await own(["first", "second"], `process.kill(process.pid, "SIGKILL");`)).toBe(137);
    const [list] = readdirSync(lists);
    utimesSync(join(lists, list), 0, 0);
    chmodSync(join(dir, "first/unreadable"), 0o200);
    try {
      expect(await own(["third"], "")).toBe(0);
    } finally {
      chmodSync(join(dir, "first/unreadable"), 0o700);
    }
    expect(readdirSync(String(dir)).sort()).toEqual(["bun-test-temporary-folders", "first", "third"]);
    expect(readdirSync(lists)).toContain(list);
  },
);
