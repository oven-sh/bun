import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { basename, join } from "node:path";

async function run(cwd: string, cmd: string[], env: Record<string, string | undefined> = bunEnv) {
  await using proc = Bun.spawn({ cmd, cwd, env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

/** Returns the exit code. Such a process may only write where Everyone may too. */
function runWriteRestricted(exe: string, cwd: string, env: Record<string, string | undefined>): number {
  const { dlopen, ptr } = require("bun:ffi");
  const [handle, pointer, int, uint] = ["u64", "ptr", "i32", "u32"] as const;
  const { symbols: kernel32 } = dlopen("kernel32.dll", {
    GetCurrentProcess: { args: [], returns: handle },
    GetLastError: { args: [], returns: uint },
    WaitForSingleObject: { args: [handle, uint], returns: uint },
    GetExitCodeProcess: { args: [handle, pointer], returns: int },
    CloseHandle: { args: [handle], returns: int },
  });
  const { symbols: advapi32 } = dlopen("advapi32.dll", {
    OpenProcessToken: { args: [handle, uint, pointer], returns: int },
    ConvertStringSidToSidW: { args: [pointer, pointer], returns: int },
    CreateRestrictedToken: {
      args: [handle, uint, uint, pointer, uint, pointer, uint, pointer, pointer],
      returns: int,
    },
    CreateProcessAsUserW: {
      args: [handle, pointer, pointer, pointer, pointer, int, uint, pointer, pointer, pointer, pointer],
      returns: int,
    },
  });
  const check = (name: string, result: number) => {
    if (result === 0) throw new Error(`${name} failed: ${kernel32.GetLastError()}`);
  };
  const wide = (text: string) => Buffer.from(text + "\0", "utf16le");
  const out = Buffer.alloc(8);
  const read = () => out.readBigUInt64LE(0);

  const TOKEN_ALL_ACCESS = 0xf01ff;
  check("OpenProcessToken", advapi32.OpenProcessToken(kernel32.GetCurrentProcess(), TOKEN_ALL_ACCESS, ptr(out)));
  const ownToken = read();
  // Everyone, and "NT AUTHORITY\WRITE RESTRICTED": SID_AND_ATTRIBUTES[2].
  const sids = Buffer.alloc(32);
  ["S-1-1-0", "S-1-5-33"].forEach((text, index) => {
    check("ConvertStringSidToSidW", advapi32.ConvertStringSidToSidW(ptr(wide(text)), ptr(out)));
    sids.writeBigUInt64LE(read(), index * 16);
  });
  const WRITE_RESTRICTED = 8;
  check(
    "CreateRestrictedToken",
    advapi32.CreateRestrictedToken(ownToken, WRITE_RESTRICTED, 0, null, 0, null, 2, ptr(sids), ptr(out)),
  );
  const token = read();

  const variables = Object.entries(env).filter(([, value]) => value !== undefined);
  const environment = wide(variables.map(([name, value]) => `${name}=${value}\0`).join(""));
  const startupInfo = Buffer.alloc(104);
  startupInfo.writeUInt32LE(104, 0);
  const processInformation = Buffer.alloc(24);
  const CREATE_UNICODE_ENVIRONMENT = 0x400;
  const CREATE_NO_WINDOW = 0x8000000;
  check(
    "CreateProcessAsUserW",
    advapi32.CreateProcessAsUserW(
      token,
      null,
      ptr(wide(`"${exe}"`)),
      null,
      null,
      0,
      CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW,
      ptr(environment),
      ptr(wide(cwd)),
      ptr(startupInfo),
      ptr(processInformation),
    ),
  );
  const [process, thread] = [processInformation.readBigUInt64LE(0), processInformation.readBigUInt64LE(8)];
  kernel32.WaitForSingleObject(process, 0xffffffff);
  const exitCode = Buffer.alloc(4);
  check("GetExitCodeProcess", kernel32.GetExitCodeProcess(process, ptr(exitCode)));
  for (const open of [process, thread, token, ownToken]) kernel32.CloseHandle(open);
  return exitCode.readUInt32LE(0);
}

test.skipIf(!isWindows)(
  "Windows: files that an executable writes lie in a folder of the user's own",
  async () => {
    using dir = tempDir("files-of-an-executable", {
      "main.ts": `import tool from "./tool.exe" with { type: "file" };
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
if (process.env.PROBE) {
  // In a sandbox a pipe can be refused, so the exit code says it all.
  const { exitCode } = Bun.spawnSync([tool], { stdio: ["ignore", "ignore", "ignore"] });
  const mayWrite = (path: string) => {
    try {
      writeFileSync(path, "");
      return true;
    } catch {
      return false;
    }
  };
  const answers = [exitCode === 0, mayWrite(process.env.PROBE), mayWrite(join(tmpdir(), "of-the-sandbox"))];
  process.exit(40 + answers.reduce((sum, answer, index) => sum + (Number(answer) << index), 0));
}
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

    // So does a process that may not write there: one at a low integrity level, which Windows gives to a file with this label, and
    // one with a token like that of a service with `sc sidtype <name> restricted`.
    const low = join(String(dir), "low.exe");
    copyFileSync(outfile, low);
    expect((await run(String(dir), ["icacls", low, "/setintegritylevel", "Low"])).exitCode).toBe(0);
    const probe = join(once.folder, "probe");
    const [started, mayWriteProbe, mayWriteToTemp] = [1, 2, 4];
    const expectInSandbox = (sandbox: string, exitCode: number, expected: number) => {
      const answers = exitCode - 40;
      if (answers & mayWriteProbe) {
        console.error(`SKIPPED: ${sandbox}: the process may write all the same`);
        for (const file of [probe, join(once.folder, "of-the-sandbox")]) rmSync(file, { force: true });
      } else {
        expect({ sandbox, answers }).toEqual({ sandbox, answers: expected });
      }
    };
    const closedTemp = { ...bunEnv, BUN_TMPDIR: once.folder, TMPDIR: undefined, TEMP: once.folder, TMP: once.folder };
    const lowExitCode = (await run(String(dir), [low], { ...closedTemp, PROBE: probe })).exitCode;
    expectInSandbox("a low integrity level", lowExitCode, started);
    const restrictedExitCode = runWriteRestricted(outfile, String(dir), { ...closedTemp, PROBE: probe });
    expectInSandbox("a write-restricted token", restrictedExitCode, started);
    expect(writtenIn(once.folder)).toEqual(written);

    // A sandbox can have a folder for temporary files that it may write to. `os.tmpdir()` only reads the environment, so this shows
    // that the program can write there, and not which folder Bun itself takes.
    const ofSandbox = temporary("of-a-sandbox");
    const writeRestricted = "*S-1-5-33";
    const granted = await run(String(dir), ["icacls", ofSandbox.folder, "/grant", `${writeRestricted}:(OI)(CI)M`]);
    expect(granted.exitCode).toBe(0);
    const openTemp = {
      ...bunEnv,
      BUN_TMPDIR: undefined,
      TMPDIR: undefined,
      TEMP: ofSandbox.folder,
      TMP: ofSandbox.folder,
    };
    expect(await run(String(dir), [outfile], openTemp)).toEqual(answer);
    expect(readdirSync(ofSandbox.folder)).toEqual([]);
    const withOwnTemp = runWriteRestricted(outfile, String(dir), { ...openTemp, PROBE: probe });
    expectInSandbox("a write-restricted token with a folder of its own", withOwnTemp, started | mayWriteToTemp);
    expect(readdirSync(ofSandbox.folder)).toEqual(["of-the-sandbox"]);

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

    const startWith = (env: Record<string, string | undefined>) => run(String(dir), [outfile], { ...bunEnv, ...env });
    // A name that depends on the working directory names no folder of the user's.
    const relative = temporary("relative");
    expect(await startWith({ BUN_TMPDIR: "relative" })).toEqual(answer);
    expect(await startWith({ BUN_TMPDIR: undefined, TMPDIR: "relative" })).toEqual(answer);
    expect(await startWith({ BUN_TMPDIR: undefined, TMPDIR: undefined, TMP: "relative", TEMP: "relative" })).toEqual(
      answer,
    );
    expect(readdirSync(relative.folder)).toEqual([]);

    // A missing folder is made in one that belongs to the user, and nothing is made otherwise.
    expect(await startWith({ BUN_TMPDIR: join(String(dir), "missing") })).toEqual(answer);
    writtenIn(join(String(dir), "missing"));
    expect(await startWith({ BUN_TMPDIR: join(String(dir), "none", "missing") })).toEqual(answer);
    expect(existsSync(join(String(dir), "none"))).toBe(false);
    expect(await startWith({ BUN_TMPDIR: join(shared.folder, "missing") })).toEqual(answer);
    expect(readdirSync(shared.folder)).toEqual([]);

    // Without a variable it is the folder that Windows has for temporary files, not the profile itself.
    const home = userInfo().homedir;
    const inHome = () => readdirSync(home).filter(name => name.startsWith(".bun-"));
    const before = inHome();
    const unset = Object.fromEntries(
      Object.keys(bunEnv)
        .filter(name => /^(BUN_TMPDIR|TMPDIR|TMP|TEMP)$/i.test(name))
        .map(name => [name, undefined]),
    );
    expect(await startWith(unset)).toEqual(answer);
    expect(inHome()).toEqual(before);

    // A folder that others can access is left alone.
    expect((await run(String(dir), ["icacls", written.own, "/grant", "*S-1-1-0:(OI)(CI)F"])).exitCode).toBe(0);
    expect(await once.start()).toEqual(answer);
    expect(readdirSync(once.folder)).toHaveLength(2);

    // One that belongs to all administrators, in a folder where others can make folders too, is left as it is. The files lie in the
    // folder that Windows has for this user, also if both are there from before.
    const shelf = temporary("shelf");
    const ofAdministrators = temporary(join("shelf", "temp"));
    expect(await ofAdministrators.start()).toEqual(answer);
    const fromBefore = writtenIn(ofAdministrators.folder);
    const icacls = async (...args: string[]) => expect((await run(String(dir), ["icacls", ...args])).exitCode).toBe(0);
    await icacls(shelf.folder, "/grant", "*S-1-5-32-545:(AD)");
    await icacls(ofAdministrators.folder, "/setowner", "*S-1-5-32-544");
    for (let start = 0; start < 2; start++) {
      writeFileSync(join(fromBefore.own, fromBefore.file), "not used");
      expect(await ofAdministrators.start()).toEqual(answer);
      expect(readFileSync(join(fromBefore.own, fromBefore.file), "utf8")).toBe("not used");
      expect(readdirSync(ofAdministrators.folder)).toEqual([basename(fromBefore.own)]);
    }

    // A link to a folder is left alone, and so is the folder.
    const linked = temporary("linked");
    const target = join(String(dir), "target");
    const link = join(linked.folder, basename(written.own));
    mkdirSync(target);
    symlinkSync(target, link, "junction");
    expect(await linked.start()).toEqual(answer);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readdirSync(target)).toEqual([]);
    expect(readdirSync(linked.folder)).toHaveLength(2);
  },
  120_000,
);

test.skipIf(!isWindows)("Windows: bun install makes nothing in a shared folder for temporary files", async () => {
  using dir = tempDir("install-with-a-shared-temp", {
    "package.json": JSON.stringify({ name: "app", dependencies: { dep: "file:./dep.tgz" } }),
    "dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0" }),
    "shared/.keep": "",
  });
  const shared = join(String(dir), "shared");
  const packed = await run(join(String(dir), "dep"), [
    bunExe(),
    "pm",
    "pack",
    "--filename",
    join(String(dir), "dep.tgz"),
  ]);
  expect(packed.exitCode).toBe(0);
  expect((await run(String(dir), ["icacls", shared, "/grant", "*S-1-5-11:(OI)(CI)M"])).exitCode).toBe(0);
  const env = { ...bunEnv, BUN_TMPDIR: shared, TEMP: shared, BUN_INSTALL_CACHE_DIR: join(String(dir), "cache") };
  const { stderr, exitCode } = await run(String(dir), [bunExe(), "install"], env);
  expect(stderr).not.toContain("error:");
  expect(readdirSync(join(String(dir), "node_modules", "dep"))).toContain("package.json");
  expect(readdirSync(shared)).toEqual([".keep"]);
  expect(exitCode).toBe(0);
});
