// Bun.spawn() empties an existing file that is stdout or stderr. If the program doesn't start, the file stays as it is.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isRoot, isWindows, tempDir } from "harness";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ways: [string, (options: any) => any][] = [
  ["spawn", options => Bun.spawn(options)],
  ["spawnSync", options => Bun.spawnSync(options)],
];

const print = [bunExe(), "-e", "console.log('new')"];

type Options = Record<string, unknown>;
type PathTo = (...names: string[]) => string;

const failures: [string, (path: PathTo) => Options][] = [
  ["the file for stdin is missing", path => ({ stdin: Bun.file(path("missing")) })],
  ["the file for stdin is a folder", path => ({ stdin: Bun.file(path("folder")) })],
  ["the folder of the file for stderr is missing", path => ({ stderr: Bun.file(path("missing", "err")) })],
  ["the program isn't in PATH", () => ({ cmd: ["a-program-that-is-not-there"] })],
  ["the program is missing", path => ({ cmd: [path("missing")] })],
  ["the program is a folder", path => ({ cmd: [path("folder")] })],
  ["the cwd is missing", path => ({ cwd: path("missing") })],
  ["the cwd is a file", path => ({ cwd: path("text") })],
  [
    "the folder of the file for stdio[3] is missing",
    path => ({ stdio: ["ignore", Bun.file(path("out")), "ignore", Bun.file(path("missing", "extra"))] }),
  ],
];
if (isWindows) {
  failures.push(["the program isn't one", path => ({ cmd: [path("text.exe")] })]);
} else if (!isRoot) {
  const unusable = (path: string) => (chmodSync(path, 0), path);
  const notEntered = (path: string) => (chmodSync(path, 0o600), path);
  failures.push(
    ["the file for stdin may not be read", path => ({ stdin: Bun.file(unusable(path("text"))) })],
    ["the file for stderr may not be written", path => ({ stderr: Bun.file(unusable(path("text"))) })],
    ["the program may not be run", path => ({ cmd: [path("text")] })],
    ["the cwd may not be entered", path => ({ cwd: notEntered(path("folder")) })],
  );
}
// Windows opens a folder for writing, so the program starts there.
if (!isWindows) {
  failures.push(
    ["the file for stderr is a folder", path => ({ stderr: Bun.file(path("folder")) })],
    [
      "the file for stdio[3] is a folder",
      path => ({ stdio: ["ignore", Bun.file(path("out")), "ignore", Bun.file(path("folder"))] }),
    ],
  );
}

describe.each(ways)("%s", (way, spawn) => {
  const makeFiles = () => tempDir("spawn-failed-start", { out: "kept", text: "text", "text.exe": "text", folder: {} });

  test.each(failures)("the file for stdout keeps its content if %s", (_, optionsFor) => {
    using dir = makeFiles();
    const path: PathTo = (...names) => join(String(dir), ...names);
    const stdout = Bun.file(path("out"));
    expect(() => spawn({ cmd: print, env: bunEnv, stdout, stderr: "ignore", ...optionsFor(path) })).toThrow();
    expect(readFileSync(path("out"), "utf8")).toBe("kept");
  });

  test("the file for stderr keeps its content if the one for stdout can't be opened", () => {
    using dir = makeFiles();
    const stdout = Bun.file(join(String(dir), "missing", "out"));
    const stderr = Bun.file(join(String(dir), "out"));
    expect(() => spawn({ cmd: print, env: bunEnv, stdout, stderr })).toThrow();
    expect(readFileSync(join(String(dir), "out"), "utf8")).toBe("kept");
  });

  // The child looks for it in its own cwd.
  test.skipIf(isWindows)("the file for stdout keeps its content if only the parent's cwd has the program", async () => {
    using dir = tempDir("spawn-failed-start", { out: "kept", program: "#!/bin/sh\necho new\n", folder: {} });
    chmodSync(join(String(dir), "program"), 0o755);
    const out = join(String(dir), "out");
    const code = `
      try {
        Bun.${way}({ cmd: ["./program"], cwd: "folder", stdout: Bun.file(${JSON.stringify(out)}) });
      } catch (error) {
        console.log(error.code);
      }
    `;
    await using parent = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, cwd: String(dir), stderr: "inherit" });
    expect(await parent.stdout.text()).toBe("ENOENT\n");
    expect(readFileSync(out, "utf8")).toBe("kept");
  });

  test.skipIf(isWindows)("a script that is found from its own cwd finds the file empty", async () => {
    using dir = tempDir("spawn-failed-start", { out: "the old text is longer", script: "#!/bin/sh\necho new\n" });
    const out = join(String(dir), "out");
    chmodSync(join(String(dir), "script"), 0o755);
    const child = spawn({ cmd: ["./script"], env: bunEnv, cwd: String(dir), stdout: Bun.file(out), stderr: "inherit" });
    expect((await child.exited) ?? child.exitCode).toBe(0);
    expect(readFileSync(out, "utf8")).toBe("new\n");
  });

  test("a program that starts finds the files empty, and creates the missing ones", async () => {
    using dir = tempDir("spawn-failed-start", { out: "the old text is longer", err: "old" });
    const [out, err, extra] = ["out", "err", "extra"].map(name => join(String(dir), name));
    const stdio = ["ignore", Bun.file(out), Bun.file(err), Bun.file(extra)];
    const child = spawn({ cmd: print, env: bunEnv, cwd: String(dir), stdio });
    expect((await child.exited) ?? child.exitCode).toBe(0);
    expect([out, err].map(path => readFileSync(path, "utf8"))).toEqual(["new\n", ""]);
    expect(existsSync(extra)).toBe(true);
  });
});
