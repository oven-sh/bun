import { describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  forEachLine,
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

// https://github.com/oven-sh/bun/issues/9859
describe.concurrent("--no-bundle with --outdir", () => {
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

  test.each(["base64", "dataurl"])("the %s loader is an error", async loader => {
    using dir = tempDir("no-bundle-" + loader, { "entry.bin": "ABC" });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "--loader", ".bin:" + loader, "./entry.bin"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(`error: loader "${loader}" is not supported with --no-bundle`);
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);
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

describe.concurrent("--platform, the name esbuild has for --target", () => {
  const files = {
    "entry.ts": `import { readFileSync } from "node:fs";\nconsole.log(typeof readFileSync);\n`,
    "index.html": `<!doctype html><html><head><script type="module" src="./entry.ts"></script></head></html>\n`,
    "a.test.ts": `import { test } from "bun:test";\ntest("runs", () => {});\n`,
  };
  const useTarget = "Use --target=browser, --target=bun or --target=node";

  async function bun(cwd: string, args: string[], env: Record<string, string> = {}) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      env: { ...bunEnv, NO_COLOR: "1", ...env },
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  // The bundle of entry.ts, which `bun build` prints, differs for each target.
  const bundles = {
    browser: "// entry.ts\nvar {readFileSync} = (() => ({}));\nconsole.log(typeof readFileSync);\n",
    node: '// entry.ts\nimport { readFileSync } from "node:fs";\nconsole.log(typeof readFileSync);\n',
    bun: '// @bun\n// entry.ts\nimport { readFileSync } from "fs";\nconsole.log(typeof readFileSync);\n',
  };

  test.each([
    [["./entry.ts", "--platform=node"], "node"],
    [["./entry.ts", "--platform", "node"], "node"],
    [["--platform", "browser", "./entry.ts"], "browser"],
    [["./entry.ts", "--platform=node", "--platform=browser"], "browser"],
    [["./entry.ts", "--platform=browser", "--platform=node"], "node"],
    [["./entry.ts", "--platform=neutral", "--platform", "node"], "node"],
    // --target wins, before and after.
    [["./entry.ts", "--target=node", "--platform=browser"], "node"],
    [["./entry.ts", "--platform=browser", "--target=node"], "node"],
    [["./entry.ts", "--target=bun", "--platform=node"], "bun"],
    // With --target, --platform is the unknown flag that it was.
    [["./entry.ts", "--target=node", "--platform=neutral"], "node"],
  ] as const)("bun build %j builds for %s", async (args, target) => {
    using dir = tempDir("build-platform", files);
    expect(await bun(String(dir), ["build", ...args])).toEqual({ stdout: bundles[target], stderr: "", exitCode: 0 });
  });

  test.each([
    ["--platform=node", [], "node"],
    ["--platform=browser", ["--platform=node"], "node"],
    ["--target=node", ["--platform=browser"], "node"],
  ] as const)("BUN_OPTIONS=%s bun build %j builds for %s", async (BUN_OPTIONS, args, target) => {
    using dir = tempDir("build-platform-env", files);
    expect(await bun(String(dir), ["build", "./entry.ts", ...args], { BUN_OPTIONS })).toEqual({
      stdout: bundles[target],
      stderr: "",
      exitCode: 0,
    });
  });

  test("--no-bundle builds for the platform", async () => {
    using dir = tempDir("build-platform-no-bundle", files);
    const args = [
      "--no-bundle",
      "--platform=node",
      "./entry.ts",
      "--outdir=dist",
      "--entry-naming=[target]/[name].[ext]",
    ];
    expect(await bun(String(dir), ["build", ...args])).toMatchObject({ stderr: "", exitCode: 0 });
    expect(fs.readdirSync(path.join(String(dir), "dist"))).toEqual(["node"]);
  });

  test("--library builds for the platform, as it does for --target", async () => {
    using dir = tempDir("build-platform-library", {
      "package.json": JSON.stringify({ name: "lib", version: "1.0.0", type: "module" }),
      "src/index.ts": `declare const require: (id: string) => unknown;\nexport const fs: unknown = require("node:fs");\n`,
    });
    expect(await bun(String(dir), ["build", "--library", "--platform=browser"])).toMatchObject({ exitCode: 0 });
    const built = fs.readFileSync(path.join(String(dir), "dist", "index.js"), "utf8");
    expect(built).toContain("const fs = (() => ({}));");
    expect(built).not.toContain("node:fs");
  });

  // `--compile --target=browser` writes a page with its scripts in it, and no executable.
  test.each([[["build", "--compile"]], [["compile"]]])("bun %j --platform=browser writes a page", async command => {
    using dir = tempDir("build-platform-page", files);
    const args = [...command, "--platform=browser", "./index.html", "--outdir=dist"];
    expect(await bun(String(dir), args)).toMatchObject({ stderr: "", exitCode: 0 });
    expect(fs.readdirSync(path.join(String(dir), "dist"))).toEqual(["index.html"]);
    expect(fs.readFileSync(path.join(String(dir), "dist", "index.html"), "utf8")).toContain("console.log(typeof");
  });

  // These build for bun, with a --platform that is no target too. The second one stops after the flags are read.
  test("--bytecode and --compile build as they did with a --platform that is no target", async () => {
    using dir = tempDir("build-platform-bun", files);
    const bytecode = ["build", "--bytecode", "--platform=neutral", "./entry.ts", "--outdir=dist"];
    expect(await bun(String(dir), bytecode)).toMatchObject({ stderr: "", exitCode: 0 });
    expect(fs.readdirSync(path.join(String(dir), "dist")).sort()).toEqual(["entry.js", "entry.js.jsc"]);
    expect(fs.readFileSync(path.join(String(dir), "dist", "entry.js"), "utf8")).toStartWith("// @bun");

    const compile = ["build", "--compile", "--platform=linux", "./entry.ts", "--outdir=out"];
    expect(await bun(String(dir), compile)).toEqual({
      stdout: "",
      stderr: "error: cannot use --compile with --outdir\n",
      exitCode: 1,
    });
  });

  test.each([
    [["build", "./entry.ts", "--platform=neutral"], "--platform=neutral is not supported"],
    [["build", "./entry.ts", "--platform=bun"], "--platform=bun is not supported"],
    [["build", "./entry.ts", "--platform=nodejs"], "--platform=nodejs is not supported"],
    [["build", "./entry.ts", "--platform="], "--platform= is not supported"],
    [["build", "./entry.ts", "--platform"], "--platform needs a value"],
    [["compile", "./entry.ts", "--platform"], "--platform needs a value"],
    // The parser takes the next argument for the value: the build would not minify, or would have no entry point.
    [["build", "./entry.ts", "--platform", "--minify"], "--platform --minify is not supported"],
    [["build", "./entry.ts", "--target=node", "--platform", "--minify"], "--platform --minify is not supported"],
    [["build", "./entry.ts", "--compile", "--platform", "--minify"], "--platform --minify is not supported"],
    [["compile", "./entry.ts", "--platform", "--minify"], "--platform --minify is not supported"],
    [["build", "--platform", "./entry.ts"], "--platform ./entry.ts is not supported"],
    [["build", "--target=node", "--platform", "./entry.ts"], "--platform ./entry.ts is not supported"],
    [["build", "--bytecode", "--platform", "./entry.ts", "--outdir=dist"], "--platform ./entry.ts is not supported"],
    [["compile", "--platform", "./entry.ts"], "--platform ./entry.ts is not supported"],
    [["compile", "--platform", "./entry.ts", "--platform=linux"], "--platform ./entry.ts is not supported"],
    [["compile", "./entry.ts", "--platform", "linux"], "--platform linux is not supported"],
  ])("bun %j is an error that names --target", async (args, problem) => {
    using dir = tempDir("build-platform-err", files);
    expect(await bun(String(dir), args)).toEqual({
      stdout: "",
      stderr: `error: ${problem}. ${useTarget}\n`,
      exitCode: 1,
    });
    expect(fs.readdirSync(String(dir)).sort()).toEqual(Object.keys(files).sort());
  });

  test.each([
    ["--platform=neutral", "--platform=neutral is not supported"],
    ["--platform --minify", "--platform --minify is not supported"],
  ])("BUN_OPTIONS=%j bun build is an error that names --target", async (BUN_OPTIONS, problem) => {
    using dir = tempDir("build-platform-env-err", files);
    expect(await bun(String(dir), ["build", "./entry.ts"], { BUN_OPTIONS })).toEqual({
      stdout: "",
      stderr: `error: ${problem}. ${useTarget}\n`,
      exitCode: 1,
    });
  });

  // Were it a flag of these commands too, it would take the file for its value.
  test("the other commands don't have the flag", async () => {
    using dir = tempDir("run-platform", files);
    const ran = { stdout: "function\n", stderr: "", exitCode: 0 };
    expect(await bun(String(dir), ["--platform", "./entry.ts"])).toEqual(ran);
    expect(await bun(String(dir), ["run", "--platform", "./entry.ts"])).toEqual(ran);
    expect(await bun(String(dir), ["test", "--platform", "./a.test.ts"])).toMatchObject({
      stderr: expect.stringContaining(" 1 pass\n 0 fail\n"),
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
