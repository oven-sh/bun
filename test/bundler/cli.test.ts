import { describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  forEachLine,
  isASAN,
  isDebug,
  isLinux,
  isRoot,
  isWindows,
  normalizeBunSnapshot,
  tempDir,
  tmpdirSync,
} from "harness";
import fs, { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path, { join } from "node:path";

(describe.concurrent as any)(
  "bun build",
  () => {
    test("warnings dont return exit code 1", async () => {
      const { stderr, exited } = Bun.spawn({
        cmd: [bunExe(), "build", path.join(import.meta.dir, "./fixtures/jsx-warning/index.jsx")],
        env: bunEnv,
        stderr: "pipe",
      });
      expect(await exited).toBe(0);
      expect(await stderr.text()).toContain(
        'warn: "key" prop after a {...spread} is deprecated in JSX. Falling back to classic runtime.',
      );
    });

    test("the caret of a warning on a long line is under the excerpt", async () => {
      const calls = Buffer.alloc(4000, "f();").toString();
      using dir = tempDir("long-line", { "entry.js": `${calls}A = 1;${calls}` });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "--define=A=0", "entry.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "ignore",
        stderr: "pipe",
      });
      const [excerpt, caret] = (await proc.stderr.text()).split("\n");
      expect([excerpt.indexOf("A"), caret.indexOf("^")]).toEqual([44, 44]);
      expect(await proc.exited).toBe(0);
    });

    async function testCompile(outfile: string) {
      const { exited } = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          path.join(import.meta.dir, "./fixtures/trivial/index.js"),
          "--compile",
          "--outfile",
          outfile,
        ],
        env: bunEnv,
        stdout: "inherit",
        stderr: "inherit",
      });
      expect(await exited).toBe(0);
    }
    async function testExec(outfile: string) {
      const { exited, stderr } = Bun.spawn({
        cmd: [outfile],
        env: bunEnv,
        stdout: "inherit",
        stderr: "pipe",
      });
      expect(await stderr.text()).toBeEmpty();
      expect(await exited).toBe(0);
    }
    async function testCompileAndExec(relativeOutfile: string) {
      const baseDir = tmpdirSync();
      const outfile = path.join(baseDir, relativeOutfile);
      await testCompile(outfile);
      await testExec(outfile);
      fs.rmSync(baseDir, { recursive: true, force: true });
    }

    test("generating a standalone binary with --outfile", async () => {
      await testCompileAndExec(path.join("bun-build-outfile", "index.exe"));
    });

    // https://github.com/oven-sh/bun/issues/4195
    test("generating a standalone binary in nested path, issue #4195", async () => {
      await testCompileAndExec(path.join("bun-build-outfile2", "b/u/n", "index.exe"));
    });

    test("works with utf8 bom", async () => {
      const tmp = tmpdirSync();
      const src = path.join(tmp, "index.js");
      fs.writeFileSync(src, '\ufeffconsole.log("hello world");', { encoding: "utf8" });
      const { exited } = Bun.spawn({
        cmd: [bunExe(), "build", src],
        env: bunEnv,
        stdout: "inherit",
        stderr: "inherit",
      });
      expect(await exited).toBe(0);
    });

    test("--tsconfig-override works", async () => {
      const tmp = tmpdirSync();
      const baseDir = path.join(tmp, "tsconfig-override-test");
      fs.mkdirSync(baseDir, { recursive: true });

      fs.writeFileSync(
        path.join(baseDir, "index.ts"),
        `import { utils } from "@utils/helper";
console.log(utils());`,
      );

      fs.writeFileSync(path.join(baseDir, "helper.ts"), `export function utils() { return "Hello from utils"; }`);

      fs.writeFileSync(
        path.join(baseDir, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            paths: {
              "@wrong/*": ["./wrong/*"],
            },
          },
        }),
      );

      fs.writeFileSync(
        path.join(baseDir, "custom-tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            paths: {
              "@utils/*": ["./*"],
            },
          },
        }),
      );

      const failResult = Bun.spawn({
        cmd: [bunExe(), "build", path.join(baseDir, "index.ts"), "--outdir", path.join(baseDir, "out-fail")],
        env: bunEnv,
        cwd: baseDir,
        stderr: "pipe",
      });
      expect(await failResult.exited).not.toBe(0);
      expect(await failResult.stderr?.text()).toContain("Could not resolve");

      const successResult = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          path.join(baseDir, "index.ts"),
          "--tsconfig-override",
          path.join(baseDir, "custom-tsconfig.json"),
          "--outdir",
          path.join(baseDir, "out-success"),
        ],
        env: bunEnv,
        cwd: baseDir,
        stderr: "pipe",
      });
      expect(await successResult.exited).toBe(0);

      const outputFile = path.join(baseDir, "out-success", "index.js");
      expect(fs.existsSync(outputFile)).toBe(true);
      const output = fs.readFileSync(outputFile, "utf8");
      expect(output).toContain("Hello from utils");
    });

    test("--tsconfig-override works from nested directories", async () => {
      const tmp = tmpdirSync();
      const baseDir = path.join(tmp, "tsconfig-nested-test");
      const nestedDir = path.join(baseDir, "nested", "deep");
      fs.mkdirSync(nestedDir, { recursive: true });

      fs.writeFileSync(
        path.join(nestedDir, "index.ts"),
        `import { utils } from "@utils/helper";
console.log(utils());`,
      );

      fs.writeFileSync(path.join(baseDir, "helper.ts"), `export function utils() { return "Hello from nested!"; }`);

      fs.writeFileSync(
        path.join(baseDir, "custom-tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            paths: {
              "@utils/*": ["./*"],
            },
          },
        }),
      );

      const result = Bun.spawn({
        cmd: [bunExe(), "build", "index.ts", "--tsconfig-override", "../../custom-tsconfig.json", "--outdir", "out"],
        env: bunEnv,
        cwd: nestedDir,
      });
      expect(await result.exited).toBe(0);

      const outputFile = path.join(nestedDir, "out", "index.js");
      expect(fs.existsSync(outputFile)).toBe(true);
      const output = fs.readFileSync(outputFile, "utf8");
      expect(output).toContain("Hello from nested!");
    });

    test("__dirname and __filename are printed correctly", async () => {
      using baseDirPath = tempDir("bun-build-dirname-filename", {
        "我": {
          "我.ts": "console.log(__dirname); console.log(__filename);",
        },
      });
      const baseDir = baseDirPath + "";

      const { exited } = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          path.join(baseDir, "我/我.ts"),
          "--compile",
          "--outfile",
          path.join(baseDir, "exe.exe"),
        ],
        env: bunEnv,
        cwd: baseDir,
        stdout: "inherit",
        stderr: "inherit",
      });
      expect(await exited).toBe(0);

      await using proc = Bun.spawn({
        cmd: [path.join(baseDir, "exe.exe")],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const text = await proc.stdout.text();
      await proc.exited;

      expect(text).toContain(path.join(baseDir, "我") + "\n");
      expect(text).toContain(path.join(baseDir, "我", "我.ts") + "\n");
    });

    test.skipIf(!isWindows)("should be able to handle pretty path when using pnpm +  #14685", async () => {
      // this test code follows the same structure as and
      // is based on the code for testing issue 4893

      let testDir = tmpdirSync();

      // Clean up from prior runs if necessary
      rmSync(testDir, { recursive: true, force: true });

      // Create a directory with our test file
      mkdirSync(testDir, { recursive: true });

      writeFileSync(
        join(testDir, "index.ts"),
        "import chalk from \"chalk\"; export function main() { console.log(chalk.red('Hello, World!')); }",
      );
      writeFileSync(
        join(testDir, "package.json"),
        `
  {
  "dependencies": {
    "chalk": "^5.3.0"
  }
}`,
      );
      testDir = realpathSync(testDir);

      await Bun.spawn({
        cmd: [bunExe(), "x", "pnpm@9", "i"],
        env: bunEnv,
        stderr: "pipe",
        cwd: testDir,
      }).exited;
      // bun build --entrypoints ./index.ts --outdir ./dist --target node
      const { stderr, exited } = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--entrypoints",
          join(testDir, "index.ts"),
          "--outdir",
          join(testDir, "dist"),
          "--target",
          "node",
        ],
        env: bunEnv,
        stderr: "pipe",
        stdout: "pipe",
      });
      expect(await stderr.text()).toBe("");
      expect(await exited).toBe(0);
    });
  },
  10_000,
);

test.skipIf(!isWindows)("should be able to handle pretty path on windows #13897", async () => {
  // this test code follows the same structure as and
  // is based on the code for testing issue 4893

  let testDir = tmpdirSync();

  // Clean up from prior runs if necessary
  rmSync(testDir, { recursive: true, force: true });

  // Create a directory with our test file
  mkdirSync(testDir, { recursive: true });

  writeFileSync(
    join(testDir, "index.ts"),
    "import chalk from \"chalk\"; export function main() { console.log(chalk.red('Hello, World!')); }",
  );

  writeFileSync(join(testDir, "chalk.ts"), "function red(value){ consol.error(value); } export default { red };");
  testDir = realpathSync(testDir);

  // bun build --entrypoints ./index.ts --outdir ./dist --target node
  const buildOut = await Bun.build({
    entrypoints: [join(testDir, "index.ts")],
    outdir: join(testDir, "dist"),
    minify: true,
    sourcemap: "linked",
    plugins: [
      {
        name: "My windows plugin",
        async setup(build) {
          build.onResolve({ filter: /chalk/ }, () => ({ path: join(testDir, "chalk.ts").replaceAll("/", "\\") }));
        },
      },
    ],
  });
  expect(buildOut?.success).toBe(true);
});

test("you can use --outfile=... and --sourcemap", async () => {
  const tmpdir = tmpdirSync();
  const inputFile = path.join(tmpdir, "input.js");
  const outFile = path.join(tmpdir, "out.js");

  writeFileSync(inputFile, 'console.log("Hello, world!");');

  const originalContent = fs.readFileSync(inputFile, "utf8");

  const { exited, stdout } = Bun.spawn({
    cmd: [bunExe(), "build", "--outfile=" + path.relative(tmpdir, outFile), "--sourcemap", inputFile],
    env: bunEnv,
    cwd: tmpdir,
    stdout: "pipe",
    stderr: "pipe",
  });

  expect(await exited).toBe(0);

  // Verify that the input file wasn't overwritten
  expect(fs.readFileSync(inputFile, "utf8")).toBe(originalContent);

  // Verify that the output file was created
  expect(fs.existsSync(outFile)).toBe(true);

  // Verify that the sourcemap file was created
  expect(fs.existsSync(outFile + ".map")).toBe(true);

  // Verify that the output file contains sourceMappingURL comment
  const outputContent = fs.readFileSync(outFile, "utf8");
  expect(outputContent).toContain("//# sourceMappingURL=out.js.map");

  expect((await stdout.text()).replace(/\d{1,}ms/, "0.000000001ms")).toMatchInlineSnapshot(`
    "Bundled 1 module in 0.000000001ms

      out.js      120 bytes  (entry point)
      out.js.map  213 bytes  (source map)

    "
  `);
});

test("some log cases", async () => {
  const tmpdir = tmpdirSync();
  const inputFile = path.join(tmpdir, "input.js");
  const outFile = path.join(tmpdir, "out.js");

  writeFileSync(inputFile, 'console.log("Hello, world!");');

  // absolute path
  const { exited, stdout } = Bun.spawn({
    cmd: [bunExe(), "build", "--outfile=" + outFile, "--sourcemap", inputFile],
    env: bunEnv,
    cwd: tmpdir,
  });
  expect(await exited).toBe(0);
  expect((await stdout.text()).replace(/in \d+ms/g, "in {time}ms")).toMatchInlineSnapshot(`
    "Bundled 1 module in {time}ms

      out.js      120 bytes  (entry point)
      out.js.map  213 bytes  (source map)

    "
  `);
});

test("log case 1", async () => {
  const tmpdir = tmpdirSync();
  const inputFile = path.join(tmpdir, "input.js");
  const inputFile2 = path.join(tmpdir, "input-twooo.js");

  writeFileSync(inputFile, 'console.log("Hello, world!");');
  writeFileSync(inputFile2, 'console.log("Hello, world!");');

  const { exited, stdout } = Bun.spawn({
    cmd: [bunExe(), "build", "--outdir=" + tmpdir + "/out", inputFile, inputFile2],
    env: bunEnv,
    cwd: tmpdir,
  });
  expect(await exited).toBe(0);
  expect((await stdout.text()).replace(/in \d+ms/g, "in {time}ms")).toMatchInlineSnapshot(`
    "Bundled 2 modules in {time}ms

      input.js        42 bytes  (entry point)
      input-twooo.js  48 bytes  (entry point)

    "
  `);
});

test("log case 2", async () => {
  const tmpdir = tmpdirSync();
  const inputFile = path.join(tmpdir, "input.js");

  writeFileSync(inputFile, 'console.log("Hello, world!");');

  const { exited, stdout } = Bun.spawn({
    cmd: [bunExe(), "build", "--outdir=" + tmpdir + "/out", inputFile],
    env: bunEnv,
    cwd: tmpdir,
  });
  expect(await exited).toBe(0);
  expect((await stdout.text()).replace(/in \d+ms/g, "in {time}ms")).toMatchInlineSnapshot(`
    "Bundled 1 module in {time}ms

      input.js  42 bytes  (entry point)

    "
  `);
});

test("log with an entry point below --root and an asset", async () => {
  using dir = tempDir("build-log-widths", {
    "src/a.js": `import file from "./long-name.bin"; console.log(file);`,
    "src/long-name.bin": "1",
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "./src/a.js", "--root=.", "--outdir=out", "--asset-naming=[name].[ext]", "--minify"],
    env: bunEnv,
    cwd: String(dir),
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout.replace(/in \d+ms/g, "in {time}ms").replaceAll("\\", "/")).toMatchInlineSnapshot(`
    "Bundled 2 modules in {time}ms

      src/a.js        41 bytes  (entry point)
      long-name.bin   1 bytes   (asset)

    "
  `);
  expect(exitCode).toBe(0);
});

test.skipIf(isWindows).each([
  ["a", "long-name.js  16 bytes"],
  ["a-b", "long-name.js   16 bytes"],
])("log with nine outputs, the first below %s", async (first, row) => {
  const names = [...Array.from({ length: 8 }, (_, i) => `${i ? "a-b" : first}/x${i}`), "long-name"];
  using dir = tempDir("build-log-nine", Object.fromEntries(names.map(name => [`${name}.js`, "console.log(1);"])));
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", ...names.map(name => `./${name}.js`), "--root=.", "--outdir=out", "--minify"],
    env: bunEnv,
    cwd: String(dir),
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toContain(row);
  expect(exitCode).toBe(0);
});

test.each([
  ["a/y", "file"],
  ["ab", isWindows ? "file" : "directory"],
])("--no-bundle ./%s/ takes the %s", async (name, expected) => {
  using dir = tempDir("no-bundle-trailing-slash", { [`${name}.js`]: `file();`, [`${name}/index.js`]: `directory();` });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "--no-bundle", `./${name}/`],
    env: bunEnv,
    cwd: String(dir),
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe(`${expected}();\n`);
  expect(exitCode).toBe(0);
});

test("--outdir build succeeds when the output directory already exists with prior output", async () => {
  using dir = tempDir("build-outdir-reuse", {
    "entry.ts": `export const x: number = 1;\nconsole.log("built", x);`,
    "dist/entry.js": `console.log("stale");`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "entry.ts", "--outdir", "dist"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).not.toContain("EBADF");
  expect(stderr).not.toContain("could not open output directory");
  expect(exitCode).toBe(0);

  const out = await Bun.file(path.join(String(dir), "dist", "entry.js")).text();
  expect(out).toContain("built");
  expect(out).not.toContain("stale");
});

test("--outdir creates folders beside the working directory", async () => {
  using dir = tempDir("build-outdir-beside", {
    "project/entry.ts": `export const x: number = 1;\nconsole.log("built", x);`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "entry.ts", "--outdir", "../other/deep/dist"],
    env: bunEnv,
    cwd: path.join(String(dir), "project"),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);

  const out = await Bun.file(path.join(String(dir), "other", "deep", "dist", "entry.js")).text();
  expect(out).toContain("built");
});

test("multi-entry build writes each entry point into the output directory", async () => {
  using dir = tempDir("build-multi-entry-outdir", {
    "a.ts": `export const a: number = 1;\nconsole.log("A" + a);`,
    "b.ts": `export const b: number = 2;\nconsole.log("B" + b);`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "a.ts", "b.ts", "--outdir", "dist"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).not.toContain("EBADF");
  expect(exitCode).toBe(0);

  const a = await Bun.file(path.join(String(dir), "dist", "a.js")).text();
  const b = await Bun.file(path.join(String(dir), "dist", "b.js")).text();
  expect(a).toContain('"A"');
  expect(b).toContain('"B"');
});

// macOS and Windows read files on the IO pool by default.
test("exits with the build error when a build fails while the IO pool is still reading entry points", async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 50; i++) {
    files[`f${i}.ts`] = `export const v${i} = ${i};\n`;
  }
  using dir = tempDir("build-missing-entry-io-pool", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "./missing.ts", ...Object.keys(files).map(name => `./${name}`), "--outdir", "out"],
    env: { ...bunEnv, BUN_FEATURE_FLAG_FORCE_IO_POOL: "1" },
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(normalizeBunSnapshot(stderr, dir)).toBe('error: Could not find the entry point "./missing.ts"');
  expect(exitCode).toBe(1);
});

describe.concurrent("the helpers that --no-bundle inlines", () => {
  const decorated = `const d = () => {}; class A { @d accessor a = 1; @d accessor b = 2 } console.log(new A().a);`;

  async function run(cwd: string, ...args: string[]) {
    await using proc = Bun.spawn({ cmd: [bunExe(), ...args], env: bunEnv, cwd, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return { stdout, cpuTime: Number(proc.resourceUsage()!.cpuTime.user) };
  }

  test.each([[[]], [["--minify"]]])("work whatever each file declares: %j", async flags => {
    const sources = [
      decorated,
      `export class Symbol {} ${decorated}`,
      `export function undefined() {} ${decorated}`,
      `export let $; ${decorated}`,
      `export let $, _; ${decorated}`,
      `export function f(resource) { using a = resource; ${Array.from({ length: 60 }, (_, i) => `var v${i} = f;`).join("")} } f(); console.log(1)`,
    ];
    const names = sources.map((_, i) => `${i}.js`);
    using dir = tempDir("inlined-helpers", {
      ...Object.fromEntries(names.map((name, i) => [name, sources[i]])),
      "out/all.js": names.map(name => `import "./${name}";`).join(""),
    });
    await run(String(dir), "build", "--no-bundle", "--outdir=out", ...flags, ...names);
    expect((await run(String(dir), "out/all.js")).stdout).toBe(sources.map(() => "1\n").join(""));
  });

  test("have short names with --minify", async () => {
    using dir = tempDir("inlined-helpers", { "a.js": `export let a; ${decorated}` });
    const { stdout } = await run(String(dir), "build", "--no-bundle", "--minify", "a.js");
    expect(stdout).toMatch(/\$[0-9a-f]{8}\(\)\[0\]\(/);
    expect(stdout).not.toMatch(/__helpers|decorators/);
  });

  test("leave the names of a banner alone", async () => {
    using dir = tempDir("inlined-helpers", { "a.js": `export let a; ${decorated}` });
    await run(
      String(dir),
      "build",
      "--no-bundle",
      "--minify",
      '--banner=import { $ } from "bun";',
      "--outdir=out",
      "a.js",
    );
    expect((await run(String(dir), "out/a.js")).stdout).toBe("1\n");
  });

  // The output is the same either way, so only the time shows it.
  test.serial("are not parsed again for each file", async () => {
    const files = Array.from({ length: 300 }, (_, i) => [`${i}.js`, `using a = f(${i});`]);
    using dir = tempDir("inlined-helpers", Object.fromEntries(files));
    const build = (target: string) => run(String(dir), "build", "--no-bundle", "*.js", "--outdir=out", target);
    const [inlined, native] = [await build("--target=node"), await build("--target=bun")];
    const clockTicks = 50_000;
    expect(inlined.cpuTime).toBeLessThan(native.cpuTime * 3 + clockTicks);
  });
});

// https://github.com/oven-sh/bun/issues/9859
describe.concurrent("output files", () => {
  const files = {
    "src/a.js": `console.log( "a" )`,
    "src/[hash].js": `f( 1 );`,
    "src/b.ts": `import "./b.css";`,
    "src/b.css": `a{color:red}`,
    "src/c.ts": `#!/usr/bin/env bun\nimport "../dist/c.css"; import logo from "./logo.png"; console.log(logo);`,
    "src/logo.png": `png`,
    "dist/c.css": `a{color:red}`,
  };
  const hint = `(use "--allow-overwrite" or "allowOverwrite: true" to allow this)`;

  const changedFiles = (dir: string) =>
    [...new Bun.Glob("{src,dist,out}/*").scanSync(dir)]
      .map(file => file.replaceAll("\\", "/"))
      .filter(file => fs.readFileSync(join(dir, file), "utf8") !== files[file as keyof typeof files])
      .sort();

  async function build(dir: string, args: string, prefix: string[] = []) {
    const cmd = [...prefix, bunExe(), "build", ...args.split(" ")];
    await using proc = Bun.spawn({ cmd, env: bunEnv, cwd: dir, stdout: "ignore", stderr: "pipe" });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    return { stderr: stderr.trim(), exitCode, changed: changedFiles(dir) };
  }

  test.skipIf(isWindows).each([
    ["src/b.css", `a{color:red}`],
    ["src/a.js --no-bundle", `console.log("a");`],
    ["src/a.js", `console.log("a");`],
  ])("%s has no map file next to a device", async (args, code) => {
    using dir = tempDir("output-files", files);
    const redirect = ["sh", "-c", `exec "$@" 3>dist/o`, "sh"];
    expect(await build(String(dir), `${args} --minify --sourcemap --outfile=/dev/fd/3`, redirect)).toEqual({
      stderr: "",
      exitCode: 0,
      changed: ["dist/o"],
    });
    expect(fs.readFileSync(join(String(dir), "dist/o"), "utf8").trim()).toBe(code);
  });

  test.skipIf(isWindows)("an external source map cannot go next to a device", async () => {
    using dir = tempDir("device-external-map", { "a.js": "console.log(1);" });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "a.js", "--sourcemap=external", "--outfile=/dev/fd/1"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "",
      stderr: `error: cannot write an external source map next to "/dev/fd/1"\nnote: use --sourcemap=inline or --outdir\n`,
      exitCode: 1,
    });
  });

  test.each(["linked", "external", "inline"])("--outfile with --sourcemap=%s", async kind => {
    using dir = tempDir("output-files", files);
    expect(await build(String(dir), `src/a.js --outfile=out/a.js --sourcemap=${kind}`)).toEqual({
      stderr: "",
      exitCode: 0,
      changed: kind === "inline" ? ["out/a.js"] : ["out/a.js", "out/a.js.map"],
    });
    const read = (file: string) => fs.readFileSync(join(String(dir), file), "utf8");
    const map = kind === "inline" ? atob(read("out/a.js").split("base64,")[1]) : read("out/a.js.map");
    expect(JSON.parse(map).sources).toEqual(["../src/a.js"]);
  });

  test.each([
    ["src/a.js --sourcemap", "src/a.js"],
    ["src/b.ts --outdir=src", "src/b.css"],
    ["src/a.js --outfile=src/a.js", "src/a.js"],
    ["src/a.js --outdir=src", "src/a.js"],
    ["src/a.js --outdir=link", "src/a.js"],
    ["src/a.js --outdir=src --no-bundle", "src/a.js"],
    ["src/[hash].js --outfile=src/[hash].js", "src/[hash].js"],
    ["src/[hash].js --outfile=src/[hash].js --no-bundle", "src/[hash].js"],
    ["src/c.ts --outdir=dist", "dist/c.css"],
  ])("%s does not overwrite %s", async (args, file) => {
    using dir = tempDir("output-files", files);
    fs.symlinkSync(join(String(dir), "src"), join(String(dir), "link"), "junction");
    expect(await build(String(dir), args)).toEqual({
      stderr: `error: Refusing to overwrite input file "${file}" ${hint}`,
      exitCode: 1,
      changed: [],
    });
    expect(await build(String(dir), `${args} --allow-overwrite`)).toEqual({
      stderr: "",
      exitCode: 0,
      changed: expect.arrayContaining([file]),
    });
  });

  test.each([
    ["--legal-comments=linked", `Cannot use "linked" or "external" legal comments without an output path`],
    ["--legal-comments=external --compile", `Cannot use "linked" or "external" legal comments with --compile`],
    [
      "--legal-comments=x",
      `Invalid value for --legal-comments: "x". Must be one of "none", "inline", "eof", "linked", "external"`,
    ],
  ])("%s is an error", async (args, message) => {
    using dir = tempDir("output-files", files);
    expect(await build(String(dir), `src/a.js ${args}`)).toEqual({
      stderr: `error: ${message}`,
      exitCode: 1,
      changed: [],
    });
  });

  test('a "#" in the name of the project is not the suffix of a URL', async () => {
    using dir = tempDir("output-files", {
      "site/index.js": "invalid syntax",
      "site#2/index.html": `<script src="/a.js?v=1"></script>`,
      "site#2/a.js": "f()",
    });
    expect(await build(join(String(dir), "site#2"), "index.html --outdir=out")).toMatchObject({
      stderr: "",
      exitCode: 0,
    });
  });

  test("a copied entry point without an extension keeps its name", async () => {
    using dir = tempDir("output-files", { LICENSE: "MIT" });
    expect(await build(String(dir), "./LICENSE --loader=:copy --outdir=out")).toEqual({
      stderr: "",
      exitCode: 0,
      changed: ["out/LICENSE"],
    });
  });

  test.each([
    ["m.ts m.js --loader=.js:copy --outdir=out", `have different contents: "m.js"`],
    ["a/x.txt b/x.txt --loader=.txt:copy --entry-naming=[name].[ext] --outdir=out", `have different contents: "x.txt"`],
    ["a/x.txt c/x.txt --loader=.txt:copy --entry-naming=[name].[ext] --outdir=out", null],
    ["a/x.txt m.ts --loader=.txt:copy --entry-naming=[name].[ext] --outdir=b", `overwrite input file "b/x.txt"`],
    ["a/x.txt --loader=.txt:copy --outdir=a", null],
    ["n.ts node_modules/p/i.js --outdir=.", `overwrite input file "node_modules/p/i.js"`],
  ])("%s loses no file", async (args, error) => {
    const inputs = {
      "m.ts": `import x from "./b/x.txt" with { type: "text" }; f(x)`,
      "m.js": "g()",
      "n.ts": "",
      "a/x.txt": "a",
      "b/x.txt": "b",
      "c/x.txt": "a",
      "node_modules/p/i.js": "h( )",
    };
    using dir = tempDir("output-files", inputs);
    expect(await build(String(dir), args)).toMatchObject(
      error ? { stderr: expect.stringContaining(error), exitCode: 1, changed: [] } : { stderr: "", exitCode: 0 },
    );
    const read = (file: string) => fs.readFileSync(join(String(dir), file), "utf8");
    expect(Object.keys(inputs).map(read)).toEqual(Object.values(inputs));
  });

  test("--no-bundle names the inputs of the outputs that share a path", async () => {
    using dir = tempDir("output-files", { "a.ts": `//! a\nf();`, "a.js": `//! b\nf();` });
    const args = "a.ts a.js --no-bundle --sourcemap --legal-comments=external --outdir=out";
    const { stderr, exitCode } = await build(String(dir), args);
    expect(new Set(stderr.match(/(?<=from input )\S+/g))).toEqual(new Set(["a.ts", "a.js"]));
    expect(exitCode).toBe(1);
  });

  test.each([
    ["src/a.js", ["src/[name].js"]],
    ["src/b.css --sourcemap", ["src/[name].js", "src/[name].js.map"]],
    ["src/a.js --no-bundle", ["src/[name].js"]],
    ["src/a.js --no-bundle --sourcemap", ["src/[name].js", "src/[name].js.map"]],
  ])("%s writes to an --outfile with brackets", async (args, changed) => {
    using dir = tempDir("output-files", files);
    expect(await build(String(dir), `${args} --outfile=src/[name].js`)).toEqual({ stderr: "", exitCode: 0, changed });
  });

  test("a second build does not bundle and replace a script that the first one wrote", async () => {
    using dir = tempDir("output-files", { "src/x.ts": `import "./y.js";`, "src/y.ts": `f();` });
    const args = "src/x.ts src/y.ts --outdir=src";
    expect(await build(String(dir), args)).toMatchObject({ stderr: "", exitCode: 0 });
    expect(await build(String(dir), args)).toMatchObject({
      stderr: `error: Refusing to overwrite input file "src/y.js" ${hint}`,
      exitCode: 1,
    });
  });

  test("a second build can replace the stylesheet that a plugin made up", async () => {
    using dir = tempDir("output-files", { "a.ts": `import "virtual";` });
    const setup = (build: Bun.PluginBuilder) => {
      build.onResolve({ filter: /^virtual$/ }, () => ({ path: join(String(dir), "a.css") }));
      build.onLoad({ filter: /\.css$/ }, () => ({ contents: `a{top:0}`, loader: "css" }));
    };
    const options = {
      entrypoints: [join(String(dir), "a.ts")],
      outdir: String(dir),
      plugins: [{ name: "css", setup }],
    };
    expect((await Bun.build(options)).logs).toEqual([]);
    expect((await Bun.build(options)).logs.map(log => log.message)).toEqual([
      expect.stringMatching(/^Overwriting input file/),
    ]);
  });

  test("a file that a plugin loads for only one of its imports is not overwritten", async () => {
    using dir = tempDir("output-files", {
      "a.ts": `import text from "./a.css" with { type: "text" }; import "./a.css"; f(text);`,
      "a.css": `a{top:0}`,
    });
    const setup = (build: Bun.PluginBuilder) => {
      build.onLoad({ filter: /\.css$/ }, args => (args.with.type ? { contents: "", loader: "text" } : undefined));
    };
    const { logs } = await Bun.build({
      entrypoints: [join(String(dir), "a.ts")],
      outdir: String(dir),
      plugins: [{ name: "text", setup }],
      throw: false,
    });
    expect(logs.filter(log => log.level === "error").map(log => log.message)).toEqual([
      expect.stringMatching(/^Refusing to overwrite input file/),
    ]);
    expect(fs.readFileSync(join(String(dir), "a.css"), "utf8")).toBe(`a{top:0}`);
  });

  test("a file in memory is not overwritten", async () => {
    using dir = tempDir("output-files", files);
    const outdir = join(String(dir), "src");
    const { logs } = await Bun.build({
      entrypoints: [join(outdir, "b.ts")],
      files: { [join(outdir, "b.css")]: `b{top:0}` },
      outdir,
    });
    expect([logs, changedFiles(String(dir))]).toEqual([[], ["src/b.css", "src/b.js"]]);
  });

  test("an asset can be copied to where it is", async () => {
    using dir = tempDir("output-files", files);
    expect(await build(String(dir), "src/c.ts --outdir=src --asset-naming=[name].[ext]")).toEqual({
      stderr: "",
      exitCode: 0,
      changed: ["src/c.css", "src/c.js"],
    });
  });

  test("allowOverwrite", async () => {
    using dir = tempDir("output-files", files);
    const options = { entrypoints: [join(String(dir), "src/b.ts")], outdir: join(String(dir), "src"), throw: false };
    const refused = await Bun.build(options);
    expect(refused.logs.map(log => log.message)).toEqual([expect.stringContaining("Refusing to overwrite input file")]);
    expect([refused.success, changedFiles(String(dir))]).toEqual([false, []]);
    const allowed = await Bun.build({ ...options, allowOverwrite: true });
    expect([allowed.logs, changedFiles(String(dir))]).toEqual([[], ["src/b.css", "src/b.js"]]);
  });

  test.skipIf(isWindows).each(["src/c.ts --outdir=out", "src/a.js --outfile=out/a.js"])(
    "the umask decides the modes of %s",
    async args => {
      using dir = tempDir("output-files", files);
      const umask = ["sh", "-c", `umask 004; exec "$@"`, "sh"];
      const { changed, exitCode } = await build(String(dir), `${args} --sourcemap --metafile=out/meta.json`, umask);
      expect(changed.map(file => [file, fs.statSync(join(String(dir), file)).mode & 0o777])).toEqual(
        changed.map(file => [file, file === "out/c.js" ? 0o773 : 0o662]),
      );
      expect(exitCode).toBe(0);
    },
  );
});

test.concurrent.each([
  ["a.js", [], `#!/bin/a\nimport(/* @vite-ignore */ a);\n`],
  ["a.js", ["--legal-comments=inline"], `#!/bin/a\n/* @license */\nimport(/* @vite-ignore */ a);\n`],
  ["a.js", ["--banner=// b", "--footer=// f", "--minify"], `#!/bin/a\n// b\nimport(a);\n// f\n`],
  ["a.js", ["--banner=#!/bin/b", "--legal-comments=eof", "--minify"], `#!/bin/b\nimport(a);\n/* @license */\n`],
  ["b.js", ["--line-limit=5", "--minify", "--sourcemap"], `f(1,2,\n3);`],
  ["c.ts", ["--legal-comments=inline"], `export const N = 1;\n`],
  ["a.css", ["--banner=// b", "--minify"], `a{top:0}b{left:0}`],
  ["a.css", ["--legal-comments=inline", "--minify"], `a{top:0}/* @license */b{left:0}`],
  ["a.css", ["--legal-comments=eof", "--minify"], `a{top:0}b{left:0}\n/* @license */\n`],
  ["node_modules/a/a.css", ["--minify"], `a{@import "b";}`],
])("--no-bundle %s %j", async (file, args, stdout) => {
  using dir = tempDir("no-bundle", {
    "node_modules/a/a.css": `a { @import "b"; }`,
    "a.js": `#!/bin/a\n/* @license */ import(/* @vite-ignore */ a)`,
    "b.js": `f(1, 2, 3)`,
    "c.ts": `export namespace N { /** @preserve */ export type T = 1 } export const N = 1`,
    "a.css": `a { top: 0 } /* @license */ b { left: 0 }`,
  });
  const cmd = [bunExe(), "build", "--no-bundle", file, ...args];
  await using proc = Bun.spawn({ cmd, env: bunEnv, cwd: String(dir), stderr: "pipe" });
  expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual([stdout, "", 0]);
});

describe.concurrent("--no-bundle with --outdir", () => {
  test("CSS keeps its URLs and is compiled for --css-target", async () => {
    using dir = tempDir("no-bundle-css", {
      "in.css": `@import "./missing.css"; .a { background: url(./missing.png); color: lab(50% 20 30); .b { top: 0 } }`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "--minify", "--css-target=chrome90", "--outdir=out", "in.css"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(await Bun.file(path.join(String(dir), "out", "in.css")).text()).toBe(
      '@import "./missing.css";.a{color:#a16945;color:lab(50% 20 30);background:url(./missing.png)}.a .b{top:0}',
    );
    expect(exitCode).toBe(0);
  });

  test("writes a single entry point", async () => {
    using dir = tempDir("no-bundle-outdir-single", {
      "src/app.tsx": `export const App = () => <div>app</div>;\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "./src/app.tsx", "--outdir=dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain("app.js");
    expect(exitCode).toBe(0);

    const out = await Bun.file(path.join(String(dir), "dist", "app.js")).text();
    expect(out).toContain("jsx");
    expect(out).toContain("app");
  });

  test.skipIf(!isLinux)("closes the files it has read", async () => {
    using dir = tempDir("no-bundle-outdir-closes", { "src/a.ts": `console.log(1);`, "src/b.css": `a { color: red }` });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "--watch", "./src/a.ts", "./src/b.css", "--outdir=dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    // A build that fails keeps watching, so wait for whichever stream prints first.
    const first = await Promise.race([forEachLine(proc.stdout).next(), forEachLine(proc.stderr).next()]);
    expect(first.value).toStartWith("Transpiled");
    const open = fs.readdirSync(`/proc/${proc.pid}/fd`).flatMap(fd => {
      try {
        return fs.readlinkSync(`/proc/${proc.pid}/fd/${fd}`);
      } catch {
        return [];
      }
    });
    expect(open.length).toBeGreaterThan(0);
    expect(open.filter(target => /src\/(a\.ts|b\.css)$/.test(target))).toEqual([]);
  });

  test("reports the size of the written file", async () => {
    using dir = tempDir("no-bundle-outdir-size", {
      "src/app.js": `console.log(1);\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "./src/app.js", "--outdir=dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toMatch(/app\.js\s+16 bytes/);
    expect(exitCode).toBe(0);

    const out = await Bun.file(path.join(String(dir), "dist", "app.js")).text();
    expect(out).toBe("console.log(1);\n");
  });

  test("writes multiple entry points", async () => {
    using dir = tempDir("no-bundle-outdir-multi", {
      "src/main.tsx": `import { App } from "./app";\nexport const Main = () => <div><App /></div>;\n`,
      "src/app.tsx": `export const App = () => <div>app</div>;\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "./src/main.tsx", "./src/app.tsx", "--outdir=dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain("main.js");
    expect(stdout).toContain("app.js");
    expect(exitCode).toBe(0);

    expect(fs.readdirSync(path.join(String(dir), "dist")).sort()).toEqual(["app.js", "main.js"]);

    const main = await Bun.file(path.join(String(dir), "dist", "main.js")).text();
    const app = await Bun.file(path.join(String(dir), "dist", "app.js")).text();
    expect(main).toContain('from "./app"');
    expect(app).toContain("app");
  });

  test("preserves nested directory structure relative to the source root", async () => {
    using dir = tempDir("no-bundle-outdir-nested", {
      "src/main.ts": `export const main = 1;\n`,
      "src/nested/deep.ts": `export const deep = 2;\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "./src/main.ts", "./src/nested/deep.ts", "--outdir=dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);

    const main = await Bun.file(path.join(String(dir), "dist", "main.js")).text();
    const deep = await Bun.file(path.join(String(dir), "dist", "nested", "deep.js")).text();
    expect(main).toContain("main");
    expect(deep).toContain("deep");
    expect(stdout).toContain("main.js");
    expect(stdout).toContain("nested/deep.js");
  });

  test("creates nested directories for a single entry point with --root", async () => {
    using dir = tempDir("no-bundle-outdir-root", {
      "src/nested/deep.ts": `export const deep = 2;\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "--root=.", "./src/nested/deep.ts", "--outdir=dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);

    const deep = await Bun.file(path.join(String(dir), "dist", "src", "nested", "deep.js")).text();
    expect(deep).toContain("deep");
    expect(stdout).toContain("src/nested/deep.js");
  });

  test("writes entry points that share a subdirectory under --root", async () => {
    using dir = tempDir("no-bundle-outdir-shared-subdir", {
      "src/a.ts": `export const a = 1;\n`,
      "src/b.ts": `export const b = 2;\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "--root=.", "./src/a.ts", "./src/b.ts", "--outdir=dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain("src/a.js");
    expect(stdout).toContain("src/b.js");
    expect(exitCode).toBe(0);

    expect(fs.readdirSync(path.join(String(dir), "dist"), { recursive: true }).sort()).toEqual([
      "src",
      path.join("src", "a.js"),
      path.join("src", "b.js"),
    ]);
  });

  test("rejects two entry points that map to the same output path", async () => {
    using dir = tempDir("no-bundle-outdir-collision", {
      "src/app.ts": `export const a = 1;\n`,
      "src/app.js": `export const b = 2;\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "./src/app.ts", "./src/app.js", "--outdir=dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(normalizeBunSnapshot(stderr, String(dir))).toMatchInlineSnapshot(`
      "error: Multiple files share the same output path
        ./app.js:
          from input src/app.ts
          from input src/app.js


      note: entry naming is '[dir]/[name].[ext]', consider adding '[hash]' to make filenames unique"
    `);
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);

    expect(fs.existsSync(path.join(String(dir), "dist", "app.js"))).toBe(false);
  });

  test.each([
    ["browser", []],
    ["bun", ["--target=bun"]],
    ["node", ["--target=node"]],
  ])("fills [target] in --entry-naming with %s", async (expected, targetArgs) => {
    using dir = tempDir("no-bundle-outdir-target", {
      "app.ts": `export const app = 1;\n`,
    });

    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "build",
        "--no-bundle",
        ...targetArgs,
        "./app.ts",
        "--outdir=dist",
        "--entry-naming",
        "[target]/[name].[ext]",
      ],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain(`${expected}/app.js`);
    expect(exitCode).toBe(0);

    expect(fs.readdirSync(path.join(String(dir), "dist"))).toEqual([expected]);
    expect(fs.readdirSync(path.join(String(dir), "dist", expected))).toEqual(["app.js"]);
  });

  test("respects --entry-naming", async () => {
    using dir = tempDir("no-bundle-outdir-naming", {
      "src/app.ts": `export const app = 1;\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "./src/app.ts", "--outdir=dist", "--entry-naming", "[name].mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain("app.mjs");
    expect(exitCode).toBe(0);

    const out = await Bun.file(path.join(String(dir), "dist", "app.mjs")).text();
    expect(out).toContain("app");
  });

  test("fills [hash] in --entry-naming with distinct values per entry", async () => {
    using dir = tempDir("no-bundle-outdir-hash", {
      "a.ts": `export const a = 1;\n`,
      "b.ts": `export const b = 2;\n`,
    });

    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "build",
        "--no-bundle",
        "./a.ts",
        "./b.ts",
        "--outdir=dist",
        "--entry-naming",
        "[name]-[hash].[ext]",
      ],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);

    const files = fs.readdirSync(path.join(String(dir), "dist")).sort();
    expect(files).toHaveLength(2);
    expect(files[0]).toMatch(/^a-[0-9a-z]+\.js$/);
    expect(files[1]).toMatch(/^b-[0-9a-z]+\.js$/);
    expect(stdout).toContain(files[0]);
    expect(stdout).toContain(files[1]);
  });

  test("names outputs by loader: js for transpiled data, css for the css loader", async () => {
    using dir = tempDir("no-bundle-outdir-loaders", {
      "config.toml": `key = 1\n`,
      "data.yaml": `key: 2\n`,
      "style.css": `.x { color: red; }\n`,
      "theme.pcss": `.y { color: blue; }\n`,
    });

    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "build",
        "--no-bundle",
        "./config.toml",
        "./data.yaml",
        "./style.css",
        "./theme.pcss",
        "--loader",
        ".pcss:css",
        "--outdir=dist",
      ],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);

    expect(fs.readdirSync(path.join(String(dir), "dist")).sort()).toEqual([
      "config.js",
      "data.js",
      "style.css",
      "theme.css",
    ]);
    expect(stdout).toContain("config.js");
    expect(stdout).toContain("data.js");
    expect(stdout).toContain("style.css");
    expect(stdout).toContain("theme.css");
    expect(stdout).not.toMatch(/\.css\s+0 /);
  });

  describe("assets", () => {
    // A byte order mark, a NUL and a byte that is not UTF-8.
    const bytes = Buffer.from([0xef, 0xbb, 0xbf, 0x00, 0xff, 0x0d, 0x0a]);
    const sources = ["LICENSE", "a.png", "nested/b.wasm"];

    test.each([
      [["a.png", "--outdir=dist"], ["dist/a.png"]],
      [["LICENSE", "--outdir=dist"], ["dist/LICENSE"]],
      [["LICENSE", "--outdir=dist", "--loader=:copy"], ["dist/LICENSE"]],
      [["a.png", "--outfile=dist/renamed.bin"], ["dist/renamed.bin"]],
      [["a.png", "--outdir=dist", "--entry-naming=img/[name].[ext]"], ["dist/img/a.png"]],
      [["LICENSE", "--outdir=dist", "--entry-naming=[name].[ext].bak"], ["dist/LICENSE.bak"]],
      [
        ["a.png", "nested/b.wasm", "--outdir=dist"],
        ["dist/a.png", "dist/nested/b.wasm"],
      ],
    ])("copies with %j", async (args, outputs) => {
      using dir = tempDir("no-bundle-copy", Object.fromEntries(sources.map(name => [name, bytes])));
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "--no-bundle", ...args],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toMatch(/ 7 bytes +\(asset\)/);

      const files = [...new Bun.Glob("**").scanSync(String(dir))].map(name => name.replaceAll("\\", "/"));
      expect(files.sort()).toEqual([...sources, ...outputs].sort());
      expect(files.map(name => fs.readFileSync(join(String(dir), name)))).toEqual(files.map(() => bytes));
      expect(exitCode).toBe(0);
    });

    test.each([
      [["--outdir=."]],
      [["--outfile=a.png"]],
      [["--outdir=.", "--loader=.png:copy"]],
      [["--outdir=symlink"]],
      [["--outdir=symlink", "--entry-naming=missing/../[name].[ext]"]],
    ])("%j does not rewrite the source", async flags => {
      using dir = tempDir("no-bundle-copy-in-place", { "a.png": bytes });
      const source = join(String(dir), "a.png");
      fs.symlinkSync(String(dir), join(String(dir), "symlink"), "junction");
      fs.utimesSync(source, 1, 1);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "--no-bundle", "a.png", ...flags],
        env: bunEnv,
        cwd: String(dir),
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect({
        stderr,
        files: fs.readdirSync(String(dir)).filter(name => name.startsWith("a.png")),
        bytes: fs.readFileSync(source),
        mtimeMs: fs.statSync(source).mtimeMs,
        exitCode,
      }).toEqual({ stderr: "", files: ["a.png"], bytes, mtimeMs: 1000, exitCode: 0 });
    });

    test.each([[["a.png", "dist/a.png"]], [["dist/a.png", "a.png"]]])(
      "%j copies a source before another output overwrites it",
      async entryPoints => {
        using dir = tempDir("no-bundle-copy-overwritten-source", { "a.png": "new", "dist/a.png": "old" });
        await using proc = Bun.spawn({
          cmd: [bunExe(), "build", "--no-bundle", ...entryPoints, "--outdir=dist"],
          env: bunEnv,
          cwd: String(dir),
          stdout: "ignore",
          stderr: "pipe",
        });
        const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
        expect(stderr).toBe("");
        expect(
          ["a.png", "dist/a.png", "dist/dist/a.png"].map(name => fs.readFileSync(join(String(dir), name), "utf8")),
        ).toEqual(["new", "new", "old"]);
        expect(exitCode).toBe(0);
      },
    );

    test("hashes the content, truncates an existing output and keeps the executable bit", async () => {
      using dir = tempDir("no-bundle-copy-hash-truncate-mode", {
        "a.bin": bytes,
        "b.bin": bytes,
        "c.bin": "other",
        "run.sh": "echo",
        "dist/c.bin": "longer than the source",
      });
      fs.chmodSync(join(String(dir), "run.sh"), 0o755);
      const build = async (...args: string[]) => {
        await using proc = Bun.spawn({
          cmd: [bunExe(), "build", "--no-bundle", ...args],
          env: bunEnv,
          cwd: String(dir),
          stdout: "ignore",
          stderr: "pipe",
        });
        return await Promise.all([proc.stderr.text(), proc.exited]);
      };
      expect(
        await Promise.all([
          build("a.bin", "b.bin", "c.bin", "--outdir=hashed", "--entry-naming=[name]-[hash].[ext]"),
          build("c.bin", "run.sh", "--outdir=dist"),
        ]),
      ).toEqual([
        ["", 0],
        ["", 0],
      ]);

      const hashedNames = fs.readdirSync(join(String(dir), "hashed")).sort();
      const [hashA, hashB, hashC] = hashedNames.map(name => name.slice("a-".length, -".bin".length));
      expect(hashA).toBe(hashB);
      expect(hashA).not.toBe(hashC);
      expect(fs.readFileSync(join(String(dir), "hashed", hashedNames[0]))).toEqual(bytes);
      expect(fs.readFileSync(join(String(dir), "dist/c.bin"), "utf8")).toBe("other");
      if (!isWindows) expect(fs.statSync(join(String(dir), "dist/run.sh")).mode & 0o100).toBe(0o100);
    });

    test.skipIf(isWindows || isRoot)("reports an unreadable file", async () => {
      using dir = tempDir("no-bundle-copy-unreadable", { "a.png": bytes });
      fs.chmodSync(join(String(dir), "a.png"), 0);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "--no-bundle", "a.png", "--outdir=dist"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, files: fs.readdirSync(String(dir)), exitCode }).toEqual({
        stdout: "",
        stderr: `error: Could not read "a.png": Permission denied (EACCES)\n`,
        files: ["a.png"],
        exitCode: 1,
      });
    });

    test.each([
      ["a.js.map", ["--outdir=.", "--sourcemap"], "Multiple files share the same output path"],
      ["dist/a.js.map", ["--outdir=dist", "--sourcemap"], `Refusing to overwrite input file "dist/a.js.map"`],
      ["dist/a.js", ["--outdir=dist", "--loader=.js:copy"], `Refusing to overwrite input file "dist/a.js"`],
    ])("%s is not replaced by a generated file", async (asset, flags, error) => {
      using dir = tempDir("no-bundle-copy-generated", { "a.ts": "f()", [asset]: "mine" });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "--no-bundle", "a.ts", asset, ...flags],
        env: bunEnv,
        cwd: String(dir),
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(stderr).toContain(error);
      expect(fs.readFileSync(join(String(dir), asset), "utf8")).toBe("mine");
      expect(exitCode).toBe(1);
    });

    test("writes to stdout without --outdir or --outfile", async () => {
      using dir = tempDir("no-bundle-copy-stdout", { "a.png": bytes });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "--no-bundle", "a.png"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.bytes(), proc.stderr.text(), proc.exited]);
      expect({ stdout: Buffer.from(stdout), stderr, files: fs.readdirSync(String(dir)), exitCode }).toEqual({
        stdout: bytes,
        stderr: "",
        files: ["a.png"],
        exitCode: 0,
      });
    });
  });

  test.each([
    ["base64", `export default "QUJD";\n`],
    ["dataurl", `export default "data:application/octet-stream,ABC";\n`],
    ["binary --target=bun", `export default Uint8Array.fromBase64("QUJD");\n`],
    ["empty", ""],
    ["copy", "ABC"],
  ])("the %s loader", async (loader, expected) => {
    using dir = tempDir("no-bundle-loader", { "entry.bin": "ABC" });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "--loader", ...`.bin:${loader}`.split(" "), "./entry.bin"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
  });

  test.each(["browser", "node"])("the binary loader does not need Uint8Array.fromBase64 for %s", async target => {
    using dir = tempDir("no-bundle-binary", { "entry.bin": Buffer.from([0, 65, 128, 255]) });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "--target", target, "--loader", ".bin:binary", "./entry.bin"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });

    const evaluate = new Function("Uint8Array", "atob", stdout.replace("export default", "return"));
    const withoutMethod = Object.assign(class extends Uint8Array {}, { fromBase64: undefined });
    expect([...evaluate(Uint8Array)]).toEqual([0, 65, 128, 255]);
    expect([...evaluate(withoutMethod, atob)]).toEqual([0, 65, 128, 255]);
  });

  test("does not escape --outdir when an entry point is outside --root", async () => {
    using dir = tempDir("no-bundle-outdir-escape", {
      "src/a.ts": `export const a = 1;\n`,
      "other/b.ts": `export const b = 2;\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "--root=src", "./src/a.ts", "./other/b.ts", "--outdir=dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);

    expect(fs.existsSync(path.join(String(dir), "other", "b.js"))).toBe(false);
    const b = await Bun.file(path.join(String(dir), "dist", "_.._", "other", "b.js")).text();
    expect(b).toContain("b");
    expect(stdout).toContain("_.._/other/b.js");
  });

  // https://github.com/oven-sh/bun/issues/5206
  test("transpiles bare entry points in place with --outdir .", async () => {
    using dir = tempDir("no-bundle-outdir-in-place", {
      "a.ts": `console.log("hello world!" as string);\n`,
      "b.ts": `console.log("foo bar baz" as string);\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "a.ts", "b.ts", "--no-bundle", "--outdir", "."],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain("a.js");
    expect(stdout).toContain("b.js");
    expect(exitCode).toBe(0);

    expect(fs.readdirSync(String(dir)).sort()).toEqual(["a.js", "a.ts", "b.js", "b.ts"]);
    expect(await Bun.file(path.join(String(dir), "a.js")).text()).toContain('console.log("hello world!")');
    expect(await Bun.file(path.join(String(dir), "b.js")).text()).toContain('console.log("foo bar baz")');
  });
});

test.concurrent("bun build names every input that maps to a shared output path", async () => {
  using dir = tempDir("bundle-outdir-collision", {
    "a.ts": `export const a = 1;\n`,
    "b.ts": `export const b = 2;\n`,
    "c.ts": `export const c = 3;\n`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "./a.ts", "./b.ts", "./c.ts", "--outdir=dist", "--entry-naming=same.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(normalizeBunSnapshot(stderr, String(dir))).toMatchInlineSnapshot(`
    "error: Multiple files share the same output path
      ./same.js:
        from input a.ts
        from input b.ts
        from input c.ts


    note: entry naming is './same.js', consider adding '[hash]' to make filenames unique"
  `);
  expect(stdout).toBe("");
  expect(exitCode).toBe(1);
});

test.concurrent("bun build widens [hash] names that would otherwise collide", async () => {
  // 40 entry points under `[hash1]` naming cannot all differ in one character
  // (the alphabet has 32), so some names widen to 2+; none collide. The
  // chunks use a different width so that their names sort between the
  // entries' without hiding the entries' collisions from each other.
  const files: Record<string, string> = {};
  for (let i = 0; i < 40; i++) files[`e${i}.ts`] = `import("./s${i % 20}.js"); export const v = ${i};\n`;
  for (let i = 0; i < 20; i++) files[`s${i}.js`] = `export const s = ${i};\n`;
  using dir = tempDir("bundle-hash-widen", files);
  const entries = Object.keys(files).filter(f => f.startsWith("e"));

  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "build",
      ...entries,
      "--splitting",
      "--outdir=dist",
      "--entry-naming=[hash1].[ext]",
      "--chunk-naming=c[hash3].[ext]",
    ],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const names = fs.readdirSync(path.join(String(dir), "dist")).sort();
  // Entries print 1–3 characters, chunks `c` + 3 or more.
  const entryNames = names.filter(n => /^[0-9a-z]{1,3}\.js$/.test(n));
  expect(entryNames.length).toBe(40);
  expect(names.length - entryNames.length).toBeGreaterThanOrEqual(20);
  expect(names.every(n => /^c?[0-9a-z]{1,13}\.js$/.test(n))).toBe(true);
  expect(entryNames.some(n => n.length > "x.js".length)).toBe(true);
  expect(exitCode).toBe(0);
});

test("reports an empty entry point the same way with more than 8 entry points", async () => {
  // The message differs by platform, so compare with the output of a run with 2 entry points.
  const entries = Array.from({ length: 8 }, (_, i) => `e${i}.ts`);
  using dir = tempDir(
    "build-many-entries-empty-entry",
    Object.fromEntries(entries.map((name, i) => [name, `console.log(${i});`])),
  );

  async function build(entryPoints: string[], outdir: string) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", `--outdir=${outdir}`, ...entryPoints, ""],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    return { firstStderrLine: stderr.split("\n")[0], exitCode };
  }

  const [two, nine] = await Promise.all([build(entries.slice(0, 1), "dist-2"), build(entries, "dist-9")]);
  expect(two.firstStderrLine).not.toBe("");
  expect(nine).toEqual(two);
});

// https://github.com/oven-sh/bun/issues/7138
describe.concurrent("bundler plugins on the command line", () => {
  const bunfig = (...plugins: string[]) => `[serve.static]\nplugins = ${JSON.stringify(plugins)}\n`;
  // The text of a .myext file is its default export, and "virtual:hello" is a module.
  const plugin = `export default {
  name: "myext",
  setup(build) {
    build.onResolve({ filter: /^virtual:hello$/ }, () => ({ path: "hello", namespace: "virtual" }));
    build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({ contents: 'export default "RESOLVED";', loader: "js" }));
    build.onLoad({ filter: /\\.myext$/ }, async args => ({
      contents: "export default " + JSON.stringify((await Bun.file(args.path).text()).trim()) + ";",
      loader: "js",
    }));
  },
};
`;
  const project = {
    "plugin.ts": plugin,
    "data.myext": "hello from loader",
    "entry.ts": `import msg from "./data.myext";\nconsole.log(msg);`,
  };
  // A plugin reports by appending a line to told.txt beside it.
  const tell = `import { appendFileSync } from "node:fs";
const tell = (line: string) => appendFileSync(import.meta.dir + "/told.txt", line + "\\n");
`;
  const turn = `const turn = () => new Promise(resolve => setImmediate(resolve));\n`;

  async function run(cwd: string, ...cmd: string[]) {
    await using proc = Bun.spawn({ cmd, env: bunEnv, cwd, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const build = (cwd: string, ...args: string[]) => run(cwd, bunExe(), "build", ...args);
  const named = "--plugin=./plugin.ts";
  // The page loads entry.ts. The plugins of bunfig.toml are for a build of pages.
  const page = `<!doctype html><html><head><script type="module" src="./entry.ts"></script></head><body></body></html>`;
  function written(dir: string, outdir = "out"): Record<string, string> {
    const folder = join(dir, outdir);
    if (!fs.existsSync(folder)) return {};
    const names = fs.readdirSync(folder).sort();
    return Object.fromEntries(names.map(name => [name, fs.readFileSync(join(folder, name), "utf8")]));
  }
  function told(dir: string) {
    const file = join(dir, "told.txt");
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
  }

  test("onLoad of a plugin, with --outdir", async () => {
    using dir = tempDir("build-cli-plugins", project);
    const { stderr, exitCode } = await build(String(dir), named, "entry.ts", "--outdir", "out");
    expect(stderr).toBe("");
    // Without the plugin data.myext is an asset: a second file, and only its path in entry.js.
    expect(written(String(dir))).toEqual({ "entry.js": expect.stringContaining('"hello from loader"') });
    expect(exitCode).toBe(0);
  });

  test("onLoad of a plugin, to stdout", async () => {
    using dir = tempDir("build-cli-plugins", project);
    const { stdout, stderr, exitCode } = await build(String(dir), named, "entry.ts");
    expect(stderr).toBe("");
    expect(normalizeBunSnapshot(stdout, dir)).toMatchInlineSnapshot(`
      "// data.myext
      var data_default = "hello from loader";

      // entry.ts
      console.log(data_default);"
    `);
    expect(exitCode).toBe(0);
  });

  test("onResolve of a plugin", async () => {
    using dir = tempDir("build-cli-plugins", {
      "plugin.ts": plugin,
      "entry.ts": `import msg from "virtual:hello";\nconsole.log(msg);`,
    });
    expect(await build(String(dir), named, "entry.ts")).toEqual({
      stdout: expect.stringContaining('"RESOLVED"'),
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    [["--target=bun"], "bun"],
    [["--target=node"], "node"],
    [["--target=browser"], "browser"],
    [[], "browser"],
  ])("build.config.target with %j is %s", async (flags, target) => {
    using dir = tempDir("build-cli-plugins", {
      "plugin.ts": `export default {
  name: "target",
  setup(build) {
    build.onLoad({ filter: /\\.myext$/ }, () => ({
      contents: "export default " + JSON.stringify("target is " + build.config.target),
      loader: "js",
    }));
  },
};`,
      "data.myext": "",
      "entry.ts": `import target from "./data.myext";\nconsole.log(target);`,
    });
    expect(await build(String(dir), named, "entry.ts", ...flags)).toEqual({
      stdout: expect.stringContaining(`"target is ${target}"`),
      stderr: "",
      exitCode: 0,
    });
  });

  test("build.config is the one that Bun.serve gives the plugins, with the target of the build", async () => {
    using dir = tempDir("build-cli-plugins", {
      "plugin.ts": `${tell}export default { name: "config", setup(build) { tell(JSON.stringify(build.config)); } };`,
      "entry.ts": `console.log(1);`,
    });
    const flags = [named, "--outdir=out", "--target=bun", "--minify"];
    const { stderr, exitCode } = await build(String(dir), "entry.ts", ...flags);
    expect(stderr).toBe("");
    expect(told(String(dir)).map(line => JSON.parse(line))).toEqual([
      { experimentalCss: true, experimentalHtml: true, target: "bun", root: fs.realpathSync(String(dir)) },
    ]);
    expect(exitCode).toBe(0);
  });

  test("a file: URL names a plugin", async () => {
    using dir = tempDir("build-cli-plugins", project);
    const url = Bun.pathToFileURL(join(String(dir), "plugin.ts")).href;
    expect(await build(String(dir), "--plugin", url, "entry.ts")).toEqual({
      stdout: expect.stringContaining('"hello from loader"'),
      stderr: "",
      exitCode: 0,
    });
  });

  test("an entry point that only a plugin resolves", async () => {
    using dir = tempDir("build-cli-plugins", { "plugin.ts": plugin });
    expect(await build(String(dir), "virtual:hello", "--plugin=./plugin.ts")).toEqual({
      stdout: expect.stringContaining('"RESOLVED"'),
      stderr: "",
      exitCode: 0,
    });
  });

  const pagePlugin = `export default {
  name: "page",
  setup(build) {
    build.onLoad({ filter: /\\.css$/ }, () => ({ contents: "body::after { content: 'css from the plugin' }", loader: "css" }));
    build.onLoad({ filter: /client\\.ts$/ }, () => ({
      contents: "console.log(" + JSON.stringify("client for " + build.config.target) + ")",
      loader: "ts",
    }));
  },
};`;
  const site = {
    "plugin.ts": pagePlugin,
    "index.html": `<!doctype html><html><head><link rel="stylesheet" href="./style.css"><script type="module" src="./client.ts"></script></head><body></body></html>`,
    "style.css": `body { color: red }`,
    "client.ts": `console.log("client on the disk");`,
  };

  test.each([
    ["a path in [serve.static] plugins of bunfig.toml", (_: string) => [bunfig("./plugin.ts")]],
    ["a file: URL in [serve.static] plugins of bunfig.toml", (url: string) => [bunfig(url)]],
    ["--plugin", (_: string) => ["", named]],
  ])("a page with %s: the plugin loads the stylesheet and the script for the browser", async (_, how) => {
    using dir = tempDir("build-cli-plugins", site);
    const [list, ...flags] = how(Bun.pathToFileURL(join(String(dir), "plugin.ts")).href);
    if (list) fs.writeFileSync(join(String(dir), "bunfig.toml"), list);
    const { stderr, exitCode } = await build(String(dir), ...flags, "index.html", "--outdir", "out");
    expect(stderr).toBe("");
    const files = written(String(dir));
    const ending = (end: string) => Object.entries(files).find(([name]) => name.endsWith(end))?.[1];
    expect({ css: ending(".css"), js: ending(".js") }).toEqual({
      css: expect.stringContaining("css from the plugin"),
      js: expect.stringContaining('"client for browser"'),
    });
    expect(exitCode).toBe(0);
  });

  test("a plugin module is loaded with --define and --loader, and so is a macro after it", async () => {
    using dir = tempDir("build-cli-plugins", {
      "plugin.ts": `import words from "./words.dat";
import { mode } from "./macro.ts" with { type: "macro" };
export default {
  name: "options",
  setup(build) {
    build.onLoad({ filter: /\\.myext$/ }, () => ({
      contents: "export default " + JSON.stringify(["plugin", words.trim(), MODE, mode()].join(" ")),
      loader: "js",
    }));
  },
};`,
      "macro.ts": `import words from "./words.dat";
export function mode() { return words.trim() + " " + MODE; }`,
      "words.dat": "text of a .dat file",
      "data.myext": "",
      "entry.ts": `import fromPlugin from "./data.myext";
import { mode } from "./macro.ts" with { type: "macro" };
console.log(fromPlugin, mode());`,
    });
    const flags = ["--target=bun", "--define", 'MODE="prod"', "--loader", ".dat:text", "--plugin", "./plugin.ts"];
    const { stdout, stderr, exitCode } = await build(String(dir), ...flags, "entry.ts");
    expect(stderr).toBe("");
    expect(stdout).toContain('"plugin text of a .dat file prod text of a .dat file prod"');
    expect(stdout).toContain('console.log(data_default, "text of a .dat file prod")');
    expect(exitCode).toBe(0);
  });

  test.each([
    ["a relative path after the flag", ["--plugin", "./plugin.ts"]],
    ["a relative path in the flag", ["--plugin=./plugin.ts"]],
    ["a package", ["--plugin", "myext-plugin"]],
  ])("--plugin with %s loads a plugin and adds no entry point", async (_, flags) => {
    using dir = tempDir("build-cli-plugins", {
      ...project,
      "node_modules/myext-plugin/package.json": JSON.stringify({ name: "myext-plugin", main: "index.js" }),
      "node_modules/myext-plugin/index.js": plugin,
    });
    const { stderr, exitCode } = await build(String(dir), ...flags, "entry.ts", "--outdir", "out");
    expect(stderr).toBe("");
    expect(written(String(dir))).toEqual({ "entry.js": expect.stringContaining('"hello from loader"') });
    expect(exitCode).toBe(0);
  });

  test("the plugins of bunfig.toml are set up before those of --plugin, each in the order written", async () => {
    const ordered = `const name = import.meta.file;
export default {
  name,
  setup(build) {
    (globalThis.setups ??= []).push(name);
    build.onLoad({ filter: /\\.order$/ }, () => ({
      contents: "export default " + JSON.stringify("loaded by " + name + " after " + globalThis.setups.join(" ")),
      loader: "js",
    }));
  },
};`;
    using dir = tempDir("build-cli-plugins", {
      // A name in bunfig.toml is relative to its folder, one of --plugin to the working directory.
      "conf/bunfig.toml": bunfig("./b.ts", "./a.ts"),
      "conf/b.ts": ordered,
      "conf/a.ts": ordered,
      "d.ts": ordered,
      "c.ts": ordered,
      "x.order": "",
      "index.html": page,
      "entry.ts": `import order from "./x.order";\nconsole.log(order);`,
    });
    const args = ["--config=conf/bunfig.toml", "--plugin", "./d.ts", "index.html", "--plugin=./c.ts", "--outdir=out"];
    expect(await build(String(dir), ...args)).toMatchObject({ stderr: "", exitCode: 0 });
    expect(Object.values(written(String(dir))).join("\n")).toContain('"loaded by b.ts after b.ts a.ts d.ts c.ts"');
  });

  test.each(["--no-bundle", "--app"])("--plugin is refused with %s", async flag => {
    using dir = tempDir("build-cli-plugins", { ...project, "plugin.ts": `${tell}tell("imported");\n${plugin}` });
    const { stdout, stderr, exitCode } = await build(String(dir), flag, "--plugin=./plugin.ts", "entry.ts");
    expect({ stdout, stderr }).toEqual({ stdout: "", stderr: expect.stringContaining("--plugin") });
    expect(stderr).toContain(flag);
    expect(told(String(dir))).toEqual([]);
    expect(exitCode).toBe(1);
  });

  const hooks = `${tell}${turn}export default {
  name: "hooks",
  async setup(build) {
    tell("setup");
    await turn();
    tell("setup after a turn");
    build.onStart(async () => {
      tell("onStart");
      await turn();
      await turn();
      tell("onStart after two turns");
    });
    build.onLoad({ filter: /\\.myext$/ }, () => {
      tell("onLoad");
      return { contents: "", loader: "js" };
    });
  },
};`;

  test("an async setup() and an async onStart are awaited before the first onLoad", async () => {
    using dir = tempDir("build-cli-plugins", {
      "plugin.ts": hooks,
      "data.myext": "",
      "entry.ts": `import "./data.myext";`,
    });
    const { stderr, exitCode } = await build(String(dir), named, "entry.ts", "--outdir", "out");
    expect(stderr).toBe("");
    expect(told(String(dir))).toEqual(["setup", "setup after a turn", "onStart", "onStart after two turns", "onLoad"]);
    expect(exitCode).toBe(0);
  });

  test("defer() in onLoad waits for the other files to load", async () => {
    using dir = tempDir("build-cli-plugins", {
      "plugin.ts": `import { basename } from "node:path";
const seen: string[] = [];
export default {
  name: "defer",
  setup(build) {
    build.onLoad({ filter: /\\.ts$/ }, args => void seen.push(basename(args.path)));
    build.onLoad({ filter: /\\.myext$/ }, async args => {
      await args.defer();
      return { contents: "export default " + JSON.stringify("seen " + seen.sort().join(" ")), loader: "js" };
    });
  },
};`,
      "data.myext": "",
      "entry.ts": `import seen from "./data.myext";\nimport "./a";\nconsole.log(seen);`,
      "a.ts": `import "./b";`,
      "b.ts": `console.log("b");`,
    });
    expect(await build(String(dir), named, "entry.ts")).toEqual({
      stdout: expect.stringContaining('"seen a.ts b.ts entry.ts"'),
      stderr: "",
      exitCode: 0,
    });
  });

  test("Bun.isMainThread is false in a plugin", async () => {
    using dir = tempDir("build-cli-plugins", {
      "plugin.ts": `${tell}export default { name: "thread", setup() { tell("isMainThread " + Bun.isMainThread); } };`,
      "entry.ts": `console.log(1);`,
    });
    expect(await build(String(dir), named, "entry.ts", "--outdir", "out")).toMatchObject({ stderr: "", exitCode: 0 });
    expect(told(String(dir))).toEqual(["isMainThread false"]);
  });

  const ofBunfig = "error: Failed to load the bundler plugins of [serve.static] in ";
  const ofFlag = "error: Failed to load the bundler plugins of --plugin:";
  test.each([
    ["a module that throws", ["./throws.ts"], [], ofBunfig, "plugin load failed"],
    ["a setup() that throws", ["./setup-throws.ts"], [], ofBunfig, "plugin setup failed"],
    ["a setup() that rejects", ["./setup-rejects.ts"], [], ofBunfig, "plugin setup rejected"],
    ["an onStart that rejects", ["./start-rejects.ts"], [], ofBunfig, "plugin onStart rejected"],
    ["a module without a default export", ["./no-default.ts"], [], ofBunfig, "default exports a bundler plugin"],
    ["a module that is not there", ["./not-there.ts"], [], ofBunfig, "not-there.ts"],
    ["a package that is not installed", ["not-installed-plugin"], [], ofBunfig, "not-installed-plugin"],
    ["a module of --plugin that is not there", [], ["--plugin=./not-there.ts"], ofFlag, "not-there.ts"],
    ["a package of --plugin that is not installed", [], ["--plugin=not-installed-plugin"], ofFlag, "not-installed"],
    ["a module of --plugin that throws", [], ["--plugin=./throws.ts"], ofFlag, "plugin load failed"],
  ])("%s fails the build before anything is written", async (_, list, flags, header, message) => {
    using dir = tempDir("build-cli-plugins", {
      ...project,
      "index.html": page,
      ...(list.length ? { "bunfig.toml": bunfig(...list) } : {}),
      "throws.ts": `throw new Error("plugin load failed");`,
      "setup-throws.ts": `export default { name: "throws", setup() { throw new Error("plugin setup failed"); } };`,
      "setup-rejects.ts": `${turn}export default { name: "rejects", async setup() { await turn(); throw new Error("plugin setup rejected"); } };`,
      "start-rejects.ts": `${turn}export default { name: "start", setup(build) { build.onStart(async () => { await turn(); throw new Error("plugin onStart rejected"); }); } };`,
      "no-default.ts": `export const plugin = { name: "named", setup() {} };`,
    });
    const entry = list.length ? "index.html" : "entry.ts";
    const { stdout, stderr, exitCode } = await build(String(dir), ...flags, entry, "--outdir", "out");
    expect(stdout).toBe("");
    expect(stderr).toStartWith(header);
    expect(stderr).toContain(message);
    expect(written(String(dir))).toEqual({});
    expect(exitCode).toBe(1);
  });

  test.each([
    ["setup()", `process.exit(3);`, ``],
    ["onLoad", ``, `process.exit(3);`],
  ])("process.exit() in %s of a plugin ends the build with that code", async (_, inSetup, inLoad) => {
    using dir = tempDir("build-cli-plugins", {
      ...project,
      "plugin.ts": `export default { name: "exits", setup(build) { ${inSetup} build.onLoad({ filter: /\\.myext$/ }, () => { ${inLoad} }); } };`,
    });
    expect(await build(String(dir), named, "entry.ts", "--outdir", "out")).toEqual({
      stdout: "",
      stderr: "",
      exitCode: 3,
    });
    expect(written(String(dir))).toEqual({});
  });

  test.each([
    ["a rejection that nothing handles", `Promise.reject(new Error("not awaited"));`, "not awaited"],
    ["an error that a microtask throws", `queueMicrotask(() => { throw new Error("thrown later"); });`, "thrown later"],
  ])("%s in a plugin fails the build", async (_, statement, message) => {
    using dir = tempDir("build-cli-plugins", {
      ...project,
      "plugin.ts": `export default {
  name: "uncaught",
  setup(build) {
    build.onLoad({ filter: /\\.myext$/ }, () => {
      ${statement}
      return { contents: "export default 1", loader: "js" };
    });
  },
};`,
    });
    const { stderr, exitCode } = await build(String(dir), named, "entry.ts", "--outdir", "out");
    expect(stderr).toContain("error: " + message);
    expect(exitCode).toBe(1);
  });

  test("a plugin module imports a file that has no loader, and a package of NODE_PATH", async () => {
    using dir = tempDir("build-cli-plugins", {
      "plugin.ts": `import icon from "./icon.svg";
import { word } from "only-in-node-path";
export default {
  name: "imports",
  setup(build) {
    build.onLoad({ filter: /\\.myext$/ }, () => ({
      contents: "export default " + JSON.stringify([typeof icon, icon.endsWith("icon.svg"), word].join(" ")),
      loader: "js",
    }));
  },
};`,
      "icon.svg": `<svg xmlns="http://www.w3.org/2000/svg"/>`,
      "elsewhere/only-in-node-path/package.json": JSON.stringify({ name: "only-in-node-path", main: "index.js" }),
      "elsewhere/only-in-node-path/index.js": `exports.word = "found";`,
      "data.myext": "",
      "entry.ts": project["entry.ts"],
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", named, "entry.ts"],
      env: { ...bunEnv, NODE_PATH: join(String(dir), "elsewhere") },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain('"string true found"');
    expect(exitCode).toBe(0);
  });

  test("--compile for another platform: a plugin module sees the platform that it runs on", async () => {
    const other = process.platform === "win32" ? "bun-linux-x64" : "bun-windows-x64";
    using dir = tempDir("build-cli-plugins", {
      ...project,
      // It ends the build before the executable of the other platform is fetched.
      "plugin.ts": `${tell}export default { name: "platform", setup() { tell(process.platform + " " + process.arch); process.exit(0); } };`,
    });
    const flags = ["--compile", "--target=" + other, named, "--outfile", "compiled"];
    expect(await build(String(dir), ...flags, "entry.ts")).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(told(String(dir))).toEqual([process.platform + " " + process.arch]);
  });

  test("--bytecode", async () => {
    using dir = tempDir("build-cli-plugins", project);
    const built = await build(String(dir), named, "--bytecode", "--target=bun", "entry.ts", "--outdir", "out");
    expect(built.stderr).toBe("");
    expect(Object.keys(written(String(dir)))).toEqual(["entry.js", "entry.js.jsc"]);
    expect(await run(String(dir), bunExe(), join("out", "entry.js"))).toEqual({
      stdout: "hello from loader\n",
      stderr: "",
      exitCode: 0,
    });
    expect(built.exitCode).toBe(0);
  });

  test("--compile", async () => {
    using dir = tempDir("build-cli-plugins", project);
    const executable = join(String(dir), isWindows ? "compiled.exe" : "compiled");
    const built = await build(String(dir), named, "--compile", "entry.ts", "--outfile", executable);
    expect(built.stderr).toBe("");
    expect(await run(String(dir), executable)).toEqual({ stdout: "hello from loader\n", stderr: "", exitCode: 0 });
    expect(built.exitCode).toBe(0);
  });

  test("--watch: a plugin that does not load is waited for, and a change to a plugin module builds again", async () => {
    const text = (word: string) => plugin.replace('" + JSON.stringify(', `" + JSON.stringify("${word} " + `);
    using dir = tempDir("build-cli-plugins", { ...project, "plugin.ts": `throw new Error("plugin load failed");` });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--watch", "--no-clear-screen", named, "entry.ts", "--outdir", "out"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const errors = forEachLine(proc.stderr);
    const summaries = forEachLine(proc.stdout);
    async function until(lines: AsyncIterator<string>, part: string) {
      for (let line = await lines.next(); !line.done; line = await lines.next()) if (line.value.includes(part)) return;
      throw new Error(`the build ended before it printed "${part}"`);
    }
    const output = () => written(String(dir))["entry.js"];

    await until(errors, "plugin load failed");
    expect(written(String(dir))).toEqual({});
    // The line that names an output is printed once all of them are written.
    fs.writeFileSync(join(String(dir), "plugin.ts"), text("first"));
    await until(summaries, "entry.js");
    expect(output()).toContain('"first hello from loader"');
    fs.writeFileSync(join(String(dir), "plugin.ts"), text("second"));
    await until(summaries, "entry.js");
    expect(output()).toContain('"second hello from loader"');
  });

  test.each([
    ["a module that is not there", "./not-there.ts"],
    ["a package that is not installed", "not-installed-plugin"],
  ])("--watch: %s ends the build, because no change to a watched file can follow", async (_, name) => {
    using dir = tempDir("build-cli-plugins", project);
    const args = ["--watch", "--no-clear-screen", "--plugin", name, "entry.ts", "--outdir", "out"];
    const { stdout, stderr, exitCode } = await build(String(dir), ...args);
    expect(stdout).toBe("");
    expect(stderr).toStartWith(ofFlag);
    expect(exitCode).toBe(1);
  });

  // The plugin says when it is imported.
  const imported = { ...project, "index.html": page, "plugin.ts": `${tell}tell("imported");\n${plugin}` };

  test("[serve.static] plugins of bunfig.toml are for pages: a build of other files is the same with the list and without", async () => {
    async function built(files: Record<string, string>, ...entries: string[]) {
      using dir = tempDir("build-cli-plugins", { ...imported, ...files });
      const { stdout, stderr, exitCode } = await build(String(dir), ...entries, "--outdir", "out");
      const summary = stdout.replace(/ in \S+/, "");
      return { summary, stderr, exitCode, written: Object.keys(written(String(dir))), told: told(String(dir)) };
    }
    const listed = { "bunfig.toml": bunfig("./plugin.ts") };
    const [none, empty, script, mixed, mixedWithout, pages] = await Promise.all([
      built({}, "entry.ts"),
      built({ "bunfig.toml": bunfig() }, "entry.ts"),
      built(listed, "entry.ts"),
      built(listed, "index.html", "entry.ts"),
      built({}, "index.html", "entry.ts"),
      built(listed, "index.html"),
    ]);
    expect(none).toMatchObject({
      stderr: "",
      exitCode: 0,
      written: [expect.stringMatching(/^data-.+\.myext$/), "entry.js"],
      told: [],
    });
    expect(empty).toEqual(none);
    expect(script).toEqual(none);
    expect(mixed).toEqual(mixedWithout);
    expect(pages).toMatchObject({ stderr: "", exitCode: 0, told: ["imported"] });
    expect(pages.written.filter(name => name.endsWith(".myext"))).toEqual([]);
  });

  test("Bun.build, bun create and bun build --no-bundle do not read the list of bunfig.toml", async () => {
    async function reads(...args: string[]) {
      using dir = tempDir("build-cli-plugins", {
        ...imported,
        "bunfig.toml": bunfig("./plugin.ts"),
        "entry.tsx": imported["entry.ts"],
        "api.ts": `const { outputs } = await Bun.build({ entrypoints: ["./index.html"] });\nconsole.log(outputs.some(output => output.path.endsWith(".myext")));`,
      });
      const { stdout, stderr } = await run(String(dir), bunExe(), ...args);
      return { stdout, stderr, told: told(String(dir)) };
    }
    // `bun create <file>` bundles the file to find what it exports. This one exports no component, so nothing is installed.
    const [api, create, transpiled, bundled] = await Promise.all([
      reads("api.ts"),
      reads("create", "./entry.tsx"),
      reads("build", "--no-bundle", "entry.ts"),
      reads("build", "index.html", "--outdir", "out"),
    ]);
    expect(api).toEqual({ stdout: "true\n", stderr: "", told: [] });
    expect(create).toEqual({ stdout: "", stderr: expect.stringContaining("No component export found"), told: [] });
    expect(transpiled).toEqual({ stdout: expect.stringContaining("./data.myext"), stderr: "", told: [] });
    expect(bundled).toMatchObject({ stderr: "", told: ["imported"] });
  });
});

describe("CLI argument error messages", () => {
  test("--format with an unrecognized value echoes the value back", async () => {
    using dir = tempDir("build-format-err", { "in.js": "console.log(1)" });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--format=commonjs", "in.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({
      stdout: "",
      stderr: expect.stringContaining('--format: "commonjs"'),
    });
    expect(stderr).toContain("'esm', 'cjs', or 'iife'");
    expect(exitCode).toBe(1);
  });

  test("--css-target with an unrecognized value echoes the value back", async () => {
    using dir = tempDir("build-css-target-err", { "in.css": "a { top: 0 }" });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--css-target=chrome120", "--css-target=safari17,netscape4", "in.css"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({
      stdout: "",
      stderr: expect.stringContaining('Invalid --css-target "netscape4". Expected a browser and version'),
    });
    expect(exitCode).toBe(1);
  });

  test("--loader without a ':' separator names the flag and the bad token", async () => {
    using dir = tempDir("build-loader-err", { "in.js": "console.log(1)" });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--loader", "text", "in.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("--loader");
    expect(stderr).toContain('"text"');
    expect(stderr).toContain(".ext:loader");
    expect(exitCode).toBe(1);
  });

  test("--define without a separator names the flag and shows an example", async () => {
    using dir = tempDir("build-define-err", { "in.js": "console.log(FOO)" });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--define", "FOO", "in.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("--define");
    expect(stderr).toContain('"FOO"');
    expect(stderr).toContain("key=value");
    expect(exitCode).toBe(1);
  });

  // Where "too deep" starts depends on the stack frames of the build, so this walks the depths around it.
  test("--define with a value nested deeper than the stack has room for is an error", async () => {
    using dir = tempDir("build-define-deep", { "in.js": "console.log(typeof FOO)" });
    // A Windows command line holds 32,767 characters.
    const depths = [250, 1000, 2000, 4000, 8000, 11_000, 12_000, 15_000, ...(isWindows ? [] : [30_000, 60_000])];
    const outcomes: string[] = [];
    for (const depth of depths) {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--define",
          `FOO=${Buffer.alloc(depth, "[")}1${Buffer.alloc(depth, "]")}`,
          "in.js",
          "--outfile=out.js",
        ],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      outcomes.push(
        exitCode === 0
          ? "built"
          : exitCode === 1 && stderr.includes("error: Maximum call stack size exceeded while generating code")
            ? "too deep to print"
            : exitCode === 1 && stderr.includes("error: JSON document is too deeply nested")
              ? "too deep to define"
              : `depth ${depth}: exit ${exitCode}\n${stderr.slice(-600)}`,
      );
    }

    const inOrder = ["built", "too deep to print", "too deep to define"];
    expect(outcomes.filter(outcome => !inOrder.includes(outcome))).toEqual([]);
    expect(outcomes).toEqual(outcomes.toSorted((a, b) => inOrder.indexOf(a) - inOrder.indexOf(b)));
  });
});

// `bun build` links on the main thread, whose stack only Linux sizes from `ulimit -s`.
describe.concurrent.skipIf(!isLinux)("a long chain of files with little stack", () => {
  async function build(files: Record<string, string>, entrypoint: string) {
    using dir = tempDir("build-little-stack", files);
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", `ulimit -s ${isASAN ? 1024 : 512} && exec "$0" build "$1"`, bunExe(), entrypoint],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr: normalizeBunSnapshot(stderr, dir).replace(/c\d+\.css/g, "cN.css"), exitCode };
  }
  const chain = (length: number, name: (i: number) => string, link: (next: string) => string, last: string) =>
    Object.fromEntries(Array.from({ length }, (_, i) => [name(i), i + 1 < length ? link(name(i + 1)) : last]));

  test("CSS @imports are a build error", async () => {
    const files = chain(
      isDebug ? 500 : 4000,
      i => `c${i}.css`,
      next => `@import "./${next}";`,
      `.a { color: red; }`,
    );
    expect(await build(files, "./c0.css")).toEqual({
      stdout: "",
      stderr: `1 | @import "./cN.css";
    ^
error: Maximum call stack size exceeded while following this "@import" chain
    at <dir>/cN.css:1:1`,
      exitCode: 1,
    });
  });

  test("`export *` re-exports are bundled", async () => {
    const files = chain(
      1250,
      i => `m${i}.js`,
      next => `export * from "./${next}";`,
      `module.exports = { v: "tail" };`,
    );
    const entry = `import { v } from "./m0.js";\nconsole.log(v);`;
    expect(await build({ ...files, "entry.js": entry }, "./entry.js")).toEqual({
      stdout: expect.stringContaining(`module.exports = { v: "tail" };`),
      stderr: "",
      exitCode: 0,
    });
  });
});

describe.concurrent("modules that fail to print", () => {
  // A TOML dotted header builds an object nested arbitrarily deep without
  // recursing in the parser, so the printer's recursion guard is the first
  // thing to hit it. The build must fail instead of emitting truncated
  // output with exit code 0.
  const deepToml = "[" + Buffer.alloc(200_000, "a.").toString() + "a]\nd = 1\n";

  test("bun build fails instead of emitting a truncated bundle", async () => {
    using dir = tempDir("build-deep-toml", { "deep.toml": deepToml });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "deep.toml"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("Maximum call stack size exceeded while generating code for this file");
    expect(stderr).toContain("deep.toml");
    // No partial bundle: the printer used to bail mid-print and emit only
    // the trailing export stub.
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);
  });

  test("bun build --no-bundle fails instead of emitting empty output", async () => {
    using dir = tempDir("build-deep-toml-nb", { "deep.toml": deepToml });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "deep.toml"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain('Maximum call stack size exceeded while generating code for "');
    expect(stderr).toContain("deep.toml");
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);
  });

  test("bun build fails instead of emitting a truncated stylesheet when CSS cannot be generated", async () => {
    // Compiling nesting away writes the parent selector for each `&`. With two per level the
    // printer stops at its expansion limit.
    using dir = tempDir("build-css-print-err", {
      "styles.css": "&:is(.a, &.b) {\n".repeat(20) + "color: red;\n" + "}\n".repeat(20),
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "styles.css"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("Failed to generate CSS for this file");
    expect(stderr).toContain("styles.css");
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);
  });
});

describe.concurrent("diagnostic markup", () => {
  // Two composed classes from different files set the same property. The
  // diagnostic names the property and the class, and the message template
  // marks both names bold.
  const composesConflict = {
    "a.module.css": '.foo {\n  composes: bar from "./b.module.css";\n  color: red;\n}\n',
    "b.module.css": ".bar {\n  color: blue;\n}\n",
  };

  test("css composes conflict renders the bold names as ANSI when colors are on", async () => {
    using dir = tempDir("build-css-composes-color", composesConflict);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "a.module.css"],
      env: { ...bunEnv, FORCE_COLOR: "1", NO_COLOR: "0" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("The value of \x1b[1mcolor\x1b[0m in the class \x1b[1mfoo\x1b[0m is undefined.");
  });

  test("css composes conflict strips the markup when colors are off", async () => {
    using dir = tempDir("build-css-composes-plain", composesConflict);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "a.module.css"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("The value of color in the class foo is undefined.");
    expect(stderr).not.toContain("<b>");
    expect(stderr).not.toContain("\x1b[");
  });
});

const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
test.concurrent.skipIf(!isLinux || !cc)("bun build works without getrandom() and /dev/urandom", async () => {
  using dir = tempDir("build-no-getrandom", {
    "index.js": `console.log(1);`,
    "shim.c": `
      #define _GNU_SOURCE
      #include <dlfcn.h>
      #include <errno.h>
      #include <string.h>
      #include <unistd.h>
      long getrandom(void) { return errno = ENOSYS, -1; }
      static int refuse(const char *name, const char *path, int flags, int mode) {
        if (strcmp(path, "/dev/urandom")) return ((int (*)(const char *, int, ...))dlsym(RTLD_NEXT, name))(path, flags, mode);
        write(2, "refused\\n", 8);
        return errno = EMFILE, -1;
      }
      int open(const char *path, int flags, int mode) { return refuse("open", path, flags, mode); }
      int open64(const char *path, int flags, int mode) { return refuse("open64", path, flags, mode); }
    `,
  });
  const shim = join(String(dir), "shim.so");
  await Bun.$`${cc} -shared -fPIC -o ${shim} ${join(String(dir), "shim.c")} -ldl`.env(bunEnv).quiet();
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "index.js"],
    env: { ...bunEnv, LD_PRELOAD: [shim, bunEnv.LD_PRELOAD].filter(Boolean).join(":") },
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "// index.js\nconsole.log(1);\n",
    stderr: expect.stringMatching(/^(refused\n)+$/),
    exitCode: 0,
  });
});
