// `GetFinalPathNameByHandleW(VOLUME_NAME_DOS)` asks the mount manager for the name of the volume, and fails if it
// has none: a RAM disk, or a partition that only a junction leads to.
// https://github.com/oven-sh/bun/issues/26192

import { $ } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, isWindows, makeTreeSync, substDrive, tempDir } from "harness";
import fs from "node:fs";
import { basename, join, relative } from "node:path";
import { promisify } from "node:util";
import { unsupported } from "../../../aot/harness/compiler";

// diskpart's `create vdisk` and `attach vdisk` need elevation, as does `net session`.
const isElevatedWindows =
  isWindows && Bun.spawnSync({ cmd: ["net", "session"], stdio: ["ignore", "ignore", "ignore"] }).exitCode === 0;

function run(...cmd: string[]) {
  const { stdout, stderr, exitCode } = Bun.spawnSync({ cmd, env: bunEnv, stdio: ["ignore", "pipe", "pipe"] });
  if (exitCode !== 0) throw new Error(`${cmd.join(" ")} exited with ${exitCode}: ${stdout}${stderr}`);
  return stdout.toString();
}

async function bun(cwd: string, ...args: string[]) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    env: { ...bunEnv, BUN_INSTALL_CACHE_DIR: join(cwd, ".cache") },
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode };
}

const nativeVariants = {
  "realpathSync.native": fs.realpathSync.native,
  "realpath.native": promisify(fs.realpath.native),
  "promises.realpath": fs.promises.realpath,
};
/** What each variant answers: a path or an error code. */
async function realpathNative(path: string) {
  const results: Record<string, string> = {};
  for (const [name, realpath] of Object.entries(nativeVariants)) {
    try {
      results[name] = await realpath(path);
    } catch (e: any) {
      results[name] = e.code;
    }
  }
  return results;
}
const forEveryVariant = (expected: string) => Object.fromEntries(Object.keys(nativeVariants).map(it => [it, expected]));

describe.skipIf(!isElevatedWindows)("a volume without a drive letter or mount folder", () => {
  const stack = new DisposableStack();
  const diskpartTimeout = 60_000;
  afterAll(() => stack.dispose(), diskpartTimeout);

  /** On the drive of the temporary folder. */
  let host: string;
  /** `\\?\Volume{..}\`, of which only folders have a junction. */
  let volume: string;
  let volumeOfProjects: string;

  /** `fs.symlinkSync` only makes junctions to drive letters. */
  function junction(path: string, target: string) {
    run("cmd.exe", "/d", "/c", "mklink", "/J", path, target);
    stack.defer(() => fs.rmdirSync(path));
  }

  let projects = 0;
  function project(parent: string, files: Parameters<typeof makeTreeSync>[1]) {
    const dir = join(host, parent, "project-" + projects++);
    fs.mkdirSync(dir);
    makeTreeSync(dir, files);
    return dir;
  }
  /** Below `projects`, with `link` to `real`. */
  function projectBehindLink(files: Record<string, string>) {
    // `projects-again` if the mount manager has found both and prefers that one.
    const dir = fs.realpathSync.native(project("projects", { real: files }));
    fs.symlinkSync("real", join(dir, "link"), "dir");
    return dir;
  }
  const tarball = join(import.meta.dir, "../../../cli/install/bar-0.0.2.tgz");

  function findVolumeWithoutName(label: string) {
    // `*** NO MOUNT POINTS ***`, in the language of the system.
    const found = Array.from(run("mountvol").matchAll(/(\\\\\?\\Volume\{.{36}\}\\)\s+\*\*\*/g), it => it[1]).filter(
      it => Bun.spawnSync({ cmd: ["fsutil", "fsinfo", "volumeinfo", it] }).stdout.includes(label),
    );
    expect(found).toHaveLength(1);
    return found[0];
  }

  beforeAll(() => {
    host = String(stack.use(tempDir("no-drive-letter", { "plain/file": "", "plain/dir": {} })));
    const diskpart = (...lines: string[]) => {
      const script = join(host, "diskpart.txt");
      fs.writeFileSync(script, lines.join("\r\n") + "\r\n");
      const deadline = Date.now() + diskpartTimeout / 2;
      let result;
      // 11: nothing ran, because the Virtual Disk service is stopping after another diskpart.
      do result = Bun.spawnSync({ cmd: ["diskpart", "/s", script], stdio: ["ignore", "pipe", "pipe"] });
      while (result.exitCode === 11 && Date.now() < deadline);
      expect({ exitCode: result.exitCode, output: `${result.stdout}` }).toMatchObject({ exitCode: 0 });
    };
    const vdisk = `vdisk file="${join(host, "disk.vhd")}"`;
    const label = basename(host);
    stack.defer(() => diskpart(`select ${vdisk}`, `detach vdisk`));
    diskpart(
      // `bun compile` copies the executable to the working directory.
      `create ${vdisk} maximum=1024 type=expandable`,
      `select ${vdisk}`,
      `attach vdisk`,
      ...[1, 2, 3].flatMap(it => [`create partition primary size=32`, `format fs=ntfs label="${label}-${it}" quick`]),
      `create partition primary`,
      `format fs=ntfs label="${label}-4" quick`,
    );

    // An event of any disk can make the mount manager find the junctions to a root, which changes no name.
    const volumeOfRoot = findVolumeWithoutName(label + "-1");
    junction(join(host, "root"), volumeOfRoot);
    makeTreeSync(join(host, "root"), { "a/Dir/file": "", "a/d:stream": "", "ab/file": "", "ü😀/file": "" });
    junction(join(host, "root", "a", "nested"), volumeOfRoot + "ab");

    junction(join(host, "b"), findVolumeWithoutName(label + "-2"));
    makeTreeSync(join(host, "b"), { "file": "" });

    volume = findVolumeWithoutName(label + "-3");
    fs.mkdirSync(volume + "folder");
    junction(join(host, "folder"), volume + "folder");
    junction(join(host, "root", "folder"), volume + "folder");
    makeTreeSync(join(host, "folder"), { "Dir/file": "" });

    volumeOfProjects = findVolumeWithoutName(label + "-4");
    junction(join(host, "projects"), volumeOfProjects);
    junction(join(host, "projects-again"), volumeOfProjects);

    const links: [path: string, target: string, type: fs.symlink.Type][] = [
      ["junction-to-root", join(host, "root"), "junction"],
      ["junction-to-junction-to-root", join(host, "junction-to-root"), "junction"],
      ["junction-to-host", host, "junction"],
      ["junction-to-folder", join(host, "folder"), "junction"],
      ["symlink-to-a", "root\\a", "dir"],
      ["symlink-to-file", "root\\a\\Dir\\file", "file"],
      ["symlink-to-volume", volume + "folder", "dir"],
      ["root/a/to-dir", "Dir", "dir"],
      ["root/a/to-b", join(host, "b"), "junction"],
      ["root/a/to-plain", join(host, "plain"), "junction"],
      ["root/a/up-to-ab", "..\\ab", "dir"],
      ["root/up-to-b", "..\\b", "dir"],
      ["junction-to-plain", join(host, "plain", "dir"), "junction"],
      ["plain/dir/up-to-folder", "..\\folder", "dir"],
      ["plain/folder", join(host, "junction-to-plain", "up-to-folder"), "dir"],
      ["root/dangling", "missing", "file"],
      ["root/loop", "loop", "file"],
    ];
    for (const [path, target, type] of links) fs.symlinkSync(target, join(host, path), type);
  }, diskpartTimeout);

  describe("realpath.native", () => {
    test.each([
      // As for a folder that `mountvol` made.
      ["root", "root\\"],
      ["root\\", "root\\"],
      ["root/a/Dir/file", "root\\a\\Dir\\file"],
      ["ROOT\\A\\DIR\\FILE", "root\\a\\Dir\\file"],
      ["root\\ü😀\\file", "root\\ü😀\\file"],

      ["junction-to-root", "root\\"],
      ["junction-to-junction-to-root\\a", "root\\a"],
      ["junction-to-host\\root\\a", "root\\a"],
      ["symlink-to-a\\Dir", "root\\a\\Dir"],
      ["symlink-to-a\\d:stream", "root\\a\\d:stream"],
      ["symlink-to-file", "root\\a\\Dir\\file"],

      ["root\\a\\to-dir\\file", "root\\a\\Dir\\file"],
      ["root\\a\\to-b\\file", "b\\file"],
      ["root\\a\\to-plain\\file", "plain\\file"],
      ["root\\a\\nested\\file", "root\\ab\\file"],
      ["root\\a\\up-to-ab\\file", "root\\ab\\file"],
      ["root\\up-to-b\\file", "b\\file"],
    ])("%s is %s", async (path, expected) => {
      expect(await realpathNative(host + "\\" + path)).toEqual(forEveryVariant(host + "\\" + expected));
      expect(await realpathNative(relative(process.cwd(), host) + "\\" + path)).toEqual(
        forEveryVariant(host + "\\" + expected),
      );
      expect(fs.statSync(host + "\\" + expected, { bigint: true })).toMatchObject({
        dev: fs.statSync(host + "\\" + path, { bigint: true }).dev,
        ino: fs.statSync(host + "\\" + path, { bigint: true }).ino,
      });
    });

    test.each(["root\\a", "root\\a\\Dir\\file", "junction-to-root\\a", "root\\a\\to-dir", "root\\a\\to-b\\file"])(
      "%s is what realpathSync says",
      path => {
        expect(fs.realpathSync.native(join(host, path))).toBe(fs.realpathSync(join(host, path)));
      },
    );

    test.each([
      "folder",
      "folder\\Dir\\file",
      "root\\folder",
      "junction-to-folder",
      "symlink-to-volume",
      // Windows goes up from the junction. From its target, `up-to-folder` and `plain\folder` lead to each other.
      "junction-to-plain\\up-to-folder",
    ])("%s has no name", async path => {
      expect(fs.existsSync(join(host, path))).toBe(true);
      expect(await realpathNative(join(host, path))).toEqual(forEveryVariant("ENOENT"));
    });

    test.each(["\\\\?\\", "\\\\.\\"])("%sVolume{..}\\folder has no name", async prefix => {
      const path = prefix + volume.slice(4) + "folder";
      expect(fs.existsSync(path)).toBe(true);
      expect(await realpathNative(path)).toEqual(forEveryVariant("ENOENT"));
    });

    describe("a shadow copy", () => {
      beforeAll(() => {
        fs.mkdirSync(join(host, "projects", "in-shadow"));
        const powershell = (script: string) => run("powershell.exe", "-NoProfile", "-Command", script).trim();
        const [id, device] = powershell(`
          $id = (Invoke-CimMethod Win32_ShadowCopy -MethodName Create -Arguments @{ Volume = '${volumeOfProjects}' }).ShadowID
          $id; (Get-CimInstance Win32_ShadowCopy -Filter "ID = '$id'").DeviceObject
        `).split("\r\n");
        stack.defer(() => run("vssadmin", "delete", "shadows", `/shadow=${id}`, "/quiet"));
        junction(join(host, "shadow"), device + "\\");
        junction(join(host, "shadow-folder"), device + "\\in-shadow");
      }, diskpartTimeout);

      test.each(["shadow", "shadow\\in-shadow", "shadow-folder"])("%s has no name", async path => {
        expect(fs.existsSync(join(host, path))).toBe(true);
        expect(await realpathNative(join(host, path))).toEqual(forEveryVariant("ENOENT"));
      });
    });

    test.each([
      ["root\\missing", "ENOENT"],
      ["root\\dangling", "ENOENT"],
      ["root\\a\\Dir\\file\\below", "ENOENT"],
      ["root\\loop", "ELOOP"],
      ["plain\\file\\", "ENOENT"],
    ])("%s is %s", async (path, code) => {
      expect(await realpathNative(host + "\\" + path)).toEqual(forEveryVariant(code));
    });

    test("a drive in the device namespace", async () => {
      const path = join(host, "root", "a");
      expect(await realpathNative("\\\\.\\" + path)).toEqual(forEveryVariant(path));
    });

    test("a path longer than MAX_PATH", async () => {
      const long = join(host, "root", ...Array(4).fill(Buffer.alloc(100, "x").toString()));
      fs.mkdirSync(long, { recursive: true });
      expect(await realpathNative(long)).toEqual(forEveryVariant(long));
      expect(await realpathNative("\\\\?\\" + long)).toEqual(forEveryVariant(long));
    });

    test("a junction below a name that ends with a dot", async () => {
      fs.mkdirSync(join(host, "dot"));
      fs.symlinkSync(join(host, "root"), join(host, "dot", "to-root"), "junction");
      fs.renameSync(join(host, "dot"), join(host, "dot."));
      expect(await realpathNative(join(host, "dot.", "to-root", "a"))).toEqual(
        forEveryVariant(join(host, "root", "a")),
      );
    });

    test("a drive letter that the mount manager does not know", async () => {
      using drive = substDrive(join(host, "folder"));
      expect(await realpathNative(drive.root)).toEqual(forEveryVariant(drive.root));
      expect(await realpathNative(drive.root.toLowerCase() + "dir")).toEqual(forEveryVariant(drive.root + "Dir"));
    });

    test("a junction below a subst drive", async () => {
      using drive = substDrive(host);
      expect(await realpathNative(drive.root + "root\\a")).toEqual(forEveryVariant(join(host, "root", "a")));
    });

    test.each([
      ["root", "root\\"],
      ["root\\a", "root\\a"],
    ])("of the working directory %s", async (cwd, expected) => {
      expect(await bun(join(host, cwd), "-p", `require("fs").realpathSync.native(".")`)).toEqual({
        stdout: host + "\\" + expected,
        stderr: "",
        exitCode: 0,
      });
    });
  });

  describe.each([
    ["another volume", ""],
    ["a folder that leads to the same files", "projects-again"],
  ])("from %s", (_, folder) => {
    test.concurrent("the resolver follows links", async () => {
      const dir = projectBehindLink({ "module.js": "module.exports = __filename;" });
      expect(await bun(join(host, folder), "-p", `require(${JSON.stringify(join(dir, "link", "module.js"))})`)).toEqual(
        {
          stdout: join(dir, "real", "module.js"),
          stderr: "",
          exitCode: 0,
        },
      );
    });

    test.concurrent.each([
      [["esm.mjs"], "esm.mjs"],
      [["cjs.cjs"], "cjs.cjs"],
      [["run", "esm.mjs"], "esm.mjs"],
      [["run", "esm"], "esm.mjs"],
      [["run", "cjs"], "cjs.cjs"],
    ])("bun %j knows its main module", async (args, main) => {
      const dir = projectBehindLink({
        "esm.mjs": "console.log(import.meta.main, Bun.main, import.meta.path, process.argv[1]);",
        "cjs.cjs": "console.log(require.main === module, Bun.main, __filename, process.argv[1]);",
      });
      expect(await bun(join(host, folder), ...args.slice(0, -1), join(dir, "link", args.at(-1)!))).toEqual({
        stdout: ["true", ...Array(3).fill(join(dir, "real", main))].join(" "),
        stderr: "",
        exitCode: 0,
      });
    });

    test.concurrent("bun build", async () => {
      const dir = projectBehindLink({ "a.js": `console.log("a");`, "nested/b.js": `console.log("b");` });
      const entrypoints = [join(dir, "link", "a.js"), join(dir, "link", "nested", "b.js")];
      expect(await bun(join(host, folder), "build", "--outdir", join(dir, "out"), ...entrypoints)).toEqual({
        stdout: expect.stringContaining("Bundled 2 modules"),
        stderr: "",
        exitCode: 0,
      });
      expect(fs.readdirSync(join(dir, "out"), { recursive: true }).sort()).toEqual(["a.js", "nested", "nested\\b.js"]);
    });

    test.concurrent("Bun APIs", async () => {
      const dir = projectBehindLink({ "pages/index.js": "// page" });
      const script = `
        const root = ${JSON.stringify(join(dir, "link"))};
        const { outputs } = await Bun.build({ entrypoints: [root + "/pages/index.js"], outdir: root + "/out", root });
        console.log(outputs[0].path);
        console.log(new Bun.FileSystemRouter({ dir: root + "/pages", style: "nextjs" }).match("/").filePath);
      `;
      expect(await bun(join(host, folder), "-e", script)).toEqual({
        stdout: [
          join(dir, "link", "out", "pages", "index.js"),
          join(dir, "real", "pages", "index.js").replaceAll("\\", "/"),
        ].join("\n"),
        stderr: "",
        exitCode: 0,
      });
    });

    test.concurrent.skipIf(!!unsupported)("bun compile --root", async () => {
      const dir = projectBehindLink({ "index.ts": `const count: number = "one";` });
      const args = ["compile", join(dir, "link", "index.ts"), "--root", join(dir, "link")];
      expect(await bun(join(host, folder), ...args)).toEqual({
        stdout: expect.any(String),
        stderr: expect.stringContaining("TS2322"),
        exitCode: 1,
      });
    });

    // A debug build takes more than 30 seconds.
    test.concurrent.skipIf(!!unsupported || isDebug)("bun compile", async () => {
      const dir = projectBehindLink({ "index.js": "console.log(import.meta.path);" });
      const outfile = join(host, basename(dir) + ".exe");
      const args = ["compile", join(dir, "link", "index.js"), "--outfile", outfile];
      expect(await bun(join(host, folder), ...args)).toMatchObject({ exitCode: 0 });
      expect(run(outfile).trim()).toBe("B:\\~BUN\\root\\index.js");
    });
  });

  describe("cp -R in the shell", () => {
    async function cp(from: string, to: string) {
      const { stderr, exitCode } = await $`cp -R ${from} ${to}`.cwd(host).nothrow().quiet();
      expect({ stderr: stderr.toString(), exitCode }).toEqual({ stderr: "", exitCode: 0 });
    }

    test("copies links to another volume", async () => {
      const dir = projectBehindLink({ "file": "" });
      await cp(dir, "copy-with-link");
      expect(fs.readlinkSync(join(host, "copy-with-link", "link"))).toBe(join(dir, "real"));
    });

    test("copies what is in a folder that leads onto the volume", async () => {
      await cp("root/a/nested", "copy-of-folder");
      expect(fs.lstatSync(join(host, "copy-of-folder")).isDirectory()).toBe(true);
      expect(fs.readdirSync(join(host, "copy-of-folder"))).toEqual(["file"]);
    });

    test("copies a junction to a drive as a link", async () => {
      await cp("junction-to-plain", "copy-of-junction");
      expect(fs.readlinkSync(join(host, "copy-of-junction"))).toBe(join(host, "plain", "dir"));
    });
  });

  test.each([
    ["cpSync", fs.cpSync],
    ["promises.cp", fs.promises.cp],
  ])("fs.%s copies what is in a folder that leads onto the volume", async (name, cp) => {
    await cp(join(host, "root", "a", "nested"), join(host, name), { recursive: true });
    expect(fs.lstatSync(join(host, name)).isDirectory()).toBe(true);
    expect(fs.readdirSync(join(host, name))).toEqual(["file"]);
  });

  describe("fs.watch", () => {
    test.each(["junction-to-root", "symlink-to-a", "symlink-to-volume"])("follows %s", async link => {
      const name = "watched-through-" + link;
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      const watcher = fs.watch(join(host, link), (_, filename) => filename === name && resolve());
      watcher.on("error", reject);
      fs.writeFileSync(join(host, link, name), "");
      await promise.finally(() => watcher.close());
    });

    test("throws for a link to nothing", () => {
      expect(() => fs.watch(join(host, "root", "dangling"))).toThrow(expect.objectContaining({ code: "ENOENT" }));
    });
  });

  test("bun patch refuses a link to what has no name", async () => {
    const dir = project("plain", { "package.json": JSON.stringify({ dependencies: { bar: "file:./bar-0.0.2.tgz" } }) });
    fs.copyFileSync(tarball, join(dir, "bar-0.0.2.tgz"));
    expect(await bun(dir, "install", "--linker", "hoisted")).toMatchObject({ exitCode: 0 });
    fs.cpSync(join(dir, "node_modules"), join(host, "folder", "node_modules"), { recursive: true });
    fs.writeFileSync(join(host, "folder", "node_modules", "bar", "kept"), "");
    fs.rmSync(join(dir, "node_modules"), { recursive: true });
    fs.symlinkSync(volume + "folder\\node_modules", join(dir, "node_modules"), "dir");

    expect(await bun(dir, "patch", "bar")).toEqual({
      stdout: expect.any(String),
      stderr: expect.stringContaining("failed to resolve"),
      exitCode: 1,
    });
    expect(fs.existsSync(join(host, "folder", "node_modules", "bar", "kept"))).toBe(true);
  });

  describe("in a project on the volume", () => {
    const folder = "root";

    test.concurrent.each(["hoisted", "isolated"])("bun install --linker %s", async linker => {
      const dir = project(folder, {
        "package.json": JSON.stringify({
          workspaces: ["member"],
          dependencies: { bar: "file:./bar-0.0.2.tgz", folder: "file:./folder", member: "workspace:*" },
        }),
        "folder/package.json": JSON.stringify({ name: "folder", version: "1.0.0" }),
        "member/package.json": JSON.stringify({ name: "member", version: "2.0.0" }),
        "index.js": `
          console.log(["bar", "folder", "member"].map(name => require(name + "/package.json").version).join());
          console.log(require.resolve("member/package.json"));
        `,
      });
      fs.copyFileSync(tarball, join(dir, "bar-0.0.2.tgz"));

      expect(await bun(dir, "install", "--linker", linker)).toEqual({
        stdout: expect.stringContaining("packages installed"),
        stderr: expect.stringContaining("Saved lockfile"),
        exitCode: 0,
      });
      expect(await bun(dir, "index.js")).toEqual({
        stdout: "0.0.2,1.0.0,2.0.0\n" + join(dir, "member", "package.json"),
        stderr: "",
        exitCode: 0,
      });
      expect(await bun(dir, "pm", "cache")).toEqual({ stdout: join(dir, ".cache"), stderr: "", exitCode: 0 });
    });

    test.concurrent("bun build", async () => {
      const dir = project(folder, { "src/a.js": `console.log("a");`, "src/nested/b.js": `console.log("b");` });
      expect(await bun(dir, "build", "--outdir", "out", "src/a.js", "src/nested/b.js")).toEqual({
        stdout: expect.stringContaining("Bundled 2 modules"),
        stderr: "",
        exitCode: 0,
      });
      expect(fs.readdirSync(join(dir, "out"), { recursive: true }).sort()).toEqual(["a.js", "nested", "nested\\b.js"]);
    });

    test.concurrent("Bun APIs", async () => {
      const dir = project(folder, {
        "pages/index.js": "// page",
        "index.js": `
          const { outputs } = await Bun.build({ entrypoints: ["pages/index.js"], outdir: "out", root: "." });
          console.log(outputs[0].path);
          console.log(new Bun.FileSystemRouter({ dir: "pages", style: "nextjs" }).match("/").filePath);
          console.log(...new Bun.Glob("pages/index.js").scanSync());
          await Bun.$\`[[ -f pages/index.js ]] && cat pages/index.js > copy && cat < copy\`;
        `,
      });
      expect(await bun(dir, "index.js")).toEqual({
        stdout: [
          join(dir, "out", "pages", "index.js"),
          join(dir, "pages", "index.js").replaceAll("\\", "/"),
          "pages\\index.js",
          "// page",
        ].join("\n"),
        stderr: "",
        exitCode: 0,
      });
    });
  });
});
