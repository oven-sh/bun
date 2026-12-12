import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run as runCommand } from "../aot/harness/run";

// `bun build --compile` without any other flag: the folder that holds the embedded files acts like a folder of a
// read-only file system.
test.concurrent.skipIf(isWindows)(
  "the embedded root of an executable can be entered and cannot be written to",
  async () => {
    using dir = tempDir("compile-embedded-root", {
      "asset.txt": "hello asset",
      "main.ts": `
      import fs from "node:fs";
      import path from "node:path";
      import asset from "./asset.txt" with { type: "file" };
      const root = import.meta.dir;
      const code = (run: () => unknown) => { try { run(); return "fine"; } catch (error: any) { return error.code; } };
      const before = process.cwd();
      const result: Record<string, unknown> = {};
      result.chdir = code(() => process.chdir(root));
      result.cwdIsRoot = process.cwd() === root;
      result.resolve = path.resolve("x") === path.join(root, "x");
      result.relativeRead = fs.readFileSync(path.basename(asset), "utf8");
      result.childStartsOutside = String(Bun.spawnSync(["pwd"]).stdout).trim() === before;
      result.chdirIntoFile = code(() => process.chdir(asset));
      result.chdirNowhere = code(() => process.chdir(root + "/nowhere"));
      result.glob = [...new Bun.Glob("*.txt").scanSync()].map(name => fs.readFileSync(name, "utf8"));
      result.globInRelativeCwd = [...new Bun.Glob("*.txt").scanSync({ cwd: "." })].length;
      fs.symlinkSync("target.txt", path.join(before, "link"));
      result.symlinkTarget = fs.readlinkSync(path.join(before, "link"));
      result.chdirOutByRelativePath = code(() => process.chdir(path.relative(root, before)));
      result.outByRelativePath = process.cwd() === before;
      process.chdir(root);
      process.chdir(before);
      result.back = process.cwd() === before;
      result.writeFresh = code(() => fs.writeFileSync(root + "/fresh", "x"));
      result.writeOver = code(() => fs.writeFileSync(asset, "x"));
      result.mkdirFresh = code(() => fs.mkdirSync(root + "/fresh"));
      result.mkdirRoot = code(() => fs.mkdirSync(root));
      result.mkdirRootRecursive = code(() => fs.mkdirSync(root, { recursive: true }));
      result.mkdirDeepRecursive = code(() => fs.mkdirSync(root + "/a/b", { recursive: true }));
      result.unlink = code(() => fs.unlinkSync(asset));
      result.rmForce = code(() => fs.rmSync(asset, { force: true }));
      result.rmForceNothing = code(() => fs.rmSync(root + "/nowhere", { force: true }));
      result.rename = code(() => fs.renameSync(asset, asset + "2"));
      result.chmod = code(() => fs.chmodSync(asset, 0o600));
      result.bunWrite = await Bun.write(asset, "x").then(() => "fine", error => error.code);
      result.stillThere = fs.readFileSync(asset, "utf8");
      console.log(JSON.stringify(result));
    `,
    });
    const executable = join(String(dir), "main");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", join(String(dir), "main.ts"), "--outfile", executable],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    expect({ stderr: await build.stderr.text(), exitCode: await build.exited }).toMatchObject({ exitCode: 0 });
    const { stdout, stderr, exitCode } = await runCommand([executable], String(dir));
    expect({ result: JSON.parse(stdout || "null"), stderr, exitCode }).toEqual({
      result: {
        chdir: "fine",
        cwdIsRoot: true,
        resolve: true,
        relativeRead: "hello asset",
        childStartsOutside: true,
        chdirIntoFile: "ENOTDIR",
        chdirNowhere: "ENOENT",
        glob: ["hello asset"],
        globInRelativeCwd: 1,
        symlinkTarget: "target.txt",
        chdirOutByRelativePath: "fine",
        outByRelativePath: true,
        back: true,
        writeFresh: "EROFS",
        writeOver: "EROFS",
        mkdirFresh: "EROFS",
        mkdirRoot: "EEXIST",
        mkdirRootRecursive: "fine",
        mkdirDeepRecursive: "EROFS",
        unlink: "EROFS",
        rmForce: "EROFS",
        rmForceNothing: "fine",
        rename: "EROFS",
        chmod: "EROFS",
        bunWrite: "EROFS",
        stillThere: "hello asset",
      },
      stderr: "",
      exitCode: 0,
    });
  },
);

test.concurrent("Bun.file().text() reports a relative path as written inside the embedded root", async () => {
  using dir = tempDir("compile-embedded-root-error-path", {
    "asset.txt": "hello asset",
    "main.ts": `
      import { dirname } from "node:path";
      import asset from "./asset.txt" with { type: "file" };
      process.chdir(dirname(asset));
      const { code, syscall, path } = await Bun.file("missing.txt").text().catch(error => error);
      console.log(JSON.stringify({ code, syscall, path }));
    `,
  });
  const executable = join(String(dir), isWindows ? "main.exe" : "main");
  const build = await runCommand([bunExe(), "build", "--compile", "main.ts", "--outfile", executable], String(dir));
  expect(build).toMatchObject({ exitCode: 0 });
  expect(await runCommand([executable], String(dir))).toEqual({
    stdout: `{"code":"ENOENT","syscall":"open","path":"missing.txt"}\n`,
    stderr: "",
    exitCode: 0,
  });
});

// `Dir` reads through a function of the binding of its own, which has to report errors as `readdirSync` does.
test.concurrent("a Dir reports a path below an embedded file as readdirSync does", async () => {
  using dir = tempDir("compile-embedded-root-dir-error", {
    "asset.txt": "hello asset",
    "main.ts": `
      import fs from "node:fs";
      import { basename, dirname } from "node:path";
      import asset from "./asset.txt" with { type: "file" };
      process.chdir(dirname(asset));
      const below = basename(asset) + "/below";
      const report = ({ code, path }) => ({ code, path: path === below ? "as written" : path });
      const reportSync = run => { try { run(); return "fine"; } catch (error) { return report(error); } };
      // A handle other than 1 skips the check of the path in the constructor.
      console.log(JSON.stringify({
        readdirSync: reportSync(() => fs.readdirSync(below, { withFileTypes: true })),
        dirReadSync: reportSync(() => new fs.Dir(3, below).readSync()),
        dirRead: await new fs.Dir(3, below).read().then(() => "fine", report),
      }));
    `,
  });
  const executable = join(String(dir), isWindows ? "main.exe" : "main");
  const build = await runCommand([bunExe(), "build", "--compile", "main.ts", "--outfile", executable], String(dir));
  expect(build).toMatchObject({ exitCode: 0 });
  const { stdout, stderr, exitCode } = await runCommand([executable], String(dir));
  const expected = { code: isWindows ? "ENOENT" : "ENOTDIR", path: "as written" };
  expect({ result: JSON.parse(stdout || "null"), stderr, exitCode }).toEqual({
    result: { readdirSync: expected, dirReadSync: expected, dirRead: expected },
    stderr: "",
    exitCode: 0,
  });
});
