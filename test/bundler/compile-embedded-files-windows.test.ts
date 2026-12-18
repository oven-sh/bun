import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { copyFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

async function run(cwd: string, cmd: string[], env: Record<string, string | undefined> = bunEnv) {
  await using proc = Bun.spawn({ cmd, cwd, env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

test.skipIf(!isWindows)(
  "Windows: files that an executable writes lie in a folder of the user's own",
  async () => {
    using dir = tempDir("files-of-an-executable", {
      "main.ts": `import tool from "./tool.exe" with { type: "file" };
const { stdout, exitCode } = Bun.spawnSync([tool]);
console.log(exitCode, stdout.toString().trim());
`,
    });
    const hostname = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "hostname.exe");
    copyFileSync(hostname, join(String(dir), "tool.exe"));
    const outfile = join(String(dir), "built.exe");
    const built = await run(String(dir), [bunExe(), "build", "--compile", "./main.ts", "--outfile", outfile]);
    expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
      stderr: "",
      exitCode: 0,
    });

    const answer = { stdout: `0 ${(await run(String(dir), [hostname])).stdout.trim()}\n`, stderr: "", exitCode: 0 };
    const temporary = (name: string) => {
      const folder = join(String(dir), name);
      mkdirSync(folder);
      return { folder, start: () => run(String(dir), [outfile], { ...bunEnv, BUN_TMPDIR: folder }) };
    };
    /** The one thing in the folder for temporary files is a folder, which holds one file. */
    const writtenIn = (folder: string) => {
      const entries = readdirSync(folder, { withFileTypes: true });
      expect(entries.map(entry => entry.isDirectory())).toEqual([true]);
      const own = join(folder, entries[0].name);
      const files = readdirSync(own);
      expect(files).toHaveLength(1);
      const { ino, mtimeMs } = statSync(join(own, files[0]));
      return { own, file: files[0], ino, mtimeMs };
    };

    const once = temporary("once");
    expect(await once.start()).toEqual(answer);
    const written = writtenIn(once.folder);
    // The next process starts the same file.
    expect(await once.start()).toEqual(answer);
    expect(writtenIn(once.folder)).toEqual(written);

    const together = temporary("together");
    expect(await Promise.all(Array.from({ length: 6 }, together.start))).toEqual(Array(6).fill(answer));
    writtenIn(together.folder);

    // Where no folder can be made in it, the files lie in the folder that Windows has for this user, and nothing is left behind.
    const closed = temporary("closed");
    expect((await run(String(dir), ["icacls", closed.folder, "/deny", "*S-1-1-0:(AD)"])).exitCode).toBe(0);
    expect(await closed.start()).toEqual(answer);
    expect(readdirSync(closed.folder)).toEqual([]);
    // The same where it can't be opened: this one is a file.
    const notFolder = { ...bunEnv, BUN_TMPDIR: join(String(dir), "main.ts") };
    expect(await run(String(dir), [outfile], notFolder)).toEqual(answer);

    // The same where other users can write to the folder for temporary files.
    const shared = temporary("shared");
    expect((await run(String(dir), ["icacls", shared.folder, "/grant", "*S-1-5-11:(OI)(CI)M"])).exitCode).toBe(0);
    expect(await shared.start()).toEqual(answer);
    expect(readdirSync(shared.folder)).toEqual([]);

    // A folder that others can access is left alone.
    expect((await run(String(dir), ["icacls", written.own, "/grant", "*S-1-1-0:(OI)(CI)F"])).exitCode).toBe(0);
    expect(await once.start()).toEqual(answer);
    expect(readdirSync(once.folder)).toHaveLength(2);
  },
  120_000,
);
