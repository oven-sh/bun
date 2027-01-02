import { pathToFileURL } from "bun";
import { afterAll, beforeAll, describe, expect, it, test } from "bun:test";
import {
  chmodSync,
  chownSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import {
  autoInstallTempDir,
  bunEnv,
  bunExe,
  bunRun,
  type DirectoryTree,
  isASAN,
  isDebug,
  isLinux,
  isMacOS,
  isRoot,
  isWindows,
  joinP,
  tempDir,
  tempDirWithFiles,
  unprivilegedSpawnOptions,
  withoutAsanQuarantine,
} from "harness";
import { dirname, join, resolve, sep } from "path";

const fixture = (...segs: string[]) => resolve(import.meta.dir, "fixtures", ...segs);

it("spawn test file", () => {
  writePackageJSONImportsFixture();
  writePackageJSONExportsFixture();

  const { exitCode } = Bun.spawnSync({
    cmd: [bunExe(), "test", "./resolve-test.js"],
    env: bunEnv,
    cwd: import.meta.dir,
    stdio: ["inherit", "inherit", "inherit"],
  });

  expect(exitCode).toBe(0);
});

function writePackageJSONExportsFixture() {
  try {
    mkdirSync(join(import.meta.dir, "./node_modules/package-json-exports/foo"), {
      recursive: true,
    });
  } catch (exception) {}
  writeFileSync(join(import.meta.dir, "./node_modules/package-json-exports/foo/bar.js"), "export const bar = 1;");
  writeFileSync(
    join(import.meta.dir, "./node_modules/package-json-exports/foo/references-baz.js"),
    "export {bar} from 'package-json-exports/baz';",
  );
  writeFileSync(
    join(import.meta.dir, "./node_modules/package-json-exports/package.json"),
    JSON.stringify(
      {
        name: "package-json-exports",
        exports: {
          "./baz": "./foo/bar.js",
          "./references-baz": "./foo/references-baz.js",
        },
      },
      null,
      2,
    ),
  );
}

function writePackageJSONImportsFixture() {
  try {
    mkdirSync(join(import.meta.dir, "./node_modules/package-json-imports/foo"), {
      recursive: true,
    });
  } catch (exception) {}
  writeFileSync(join(import.meta.dir, "./node_modules/package-json-imports/foo/bar.js"), "export const bar = 1;");
  writeFileSync(
    join(import.meta.dir, "./node_modules/package-json-imports/foo/wildcard.js"),
    "export const wildcard = 1;",
  );
  writeFileSync(
    join(import.meta.dir, "./node_modules/package-json-imports/foo/private-foo.js"),
    "export {bar} from 'package-json-imports/#foo';",
  );
  writeFileSync(
    join(import.meta.dir, "./node_modules/package-json-imports/package.json"),
    JSON.stringify(
      {
        name: "package-json-imports",
        exports: {
          "./baz": "./foo/bar.js",
        },
        imports: {
          "#foo/bar": "./foo/private-foo.js",
          "#foo/*.js": "./foo/*.js",
          "#foo/extensionless/*": "./foo/*.js",
          "#foo": "./foo/private-foo.js",

          "#internal-react": "react",

          "#to_node_module": "async_hooks",
        },
      },
      null,
      2,
    ),
  );
}

it("file url in import resolves", async () => {
  await using dir = tempDir("fileurl", {
    "index.js": "export const foo = 1;",
  });
  writeFileSync(`${dir}/test.js`, `import {foo} from '${pathToFileURL(dir)}/index.js';\nconsole.log(foo);`);

  console.log(dir);
  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });
  try {
    expect(exitCode).toBe(0);
  } catch (e) {
    console.log(stdout.toString("utf8"));
    throw e;
  }
  expect(stdout.toString("utf8")).toBe("1\n");
});

it("invalid file url in import throws error", async () => {
  await using dir = tempDir("fileurl", {});
  writeFileSync(`${dir}/test.js`, `import {foo} from 'file://\0invalid url';\nconsole.log(foo);`);

  const { exitCode, stdout, stderr } = Bun.spawnSync({
    cmd: [bunExe(), `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });
  expect(exitCode).not.toBe(0);
  expect(stderr.toString("utf8")).toContain("file://\0invalid url");
});

it("file url in await import resolves", async () => {
  await using dir = tempDir("fileurl", {
    "index.js": "export const foo = 1;",
  });
  writeFileSync(`${dir}/test.js`, `const {foo} = await import('${pathToFileURL(dir)}/index.js');\nconsole.log(foo);`);

  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe("1\n");
});

it("file url with special characters in await import resolves", async () => {
  const filename = "🅱️ndex.js";
  await using dir = tempDir("file url", {
    [filename]: "export const foo = 1;",
  });
  console.log(dir);
  writeFileSync(
    `${dir}/test.js`,
    `const {foo} = await import('${pathToFileURL(dir)}/${encodeURIComponent(filename)}');\nconsole.log(foo);`,
  );

  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe("1\n");
});

it("file url with special characters not encoded in await import resolves", async () => {
  const filename = "🅱️ndex.js";
  await using dir = tempDir("file url", {
    [filename]: "export const foo = 1;",
  });
  writeFileSync(
    `${dir}/test.js`,
    `const {foo} = await import('${pathToFileURL(dir)}/${filename}');\nconsole.log(foo);`,
  );

  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe("1\n");
});

it("file url with special characters in import statement resolves", async () => {
  const filename = "🅱️ndex.js";
  await using dir = tempDir("file url", {
    [filename]: "export const foo = 1;",
  });
  writeFileSync(
    `${dir}/test.js`,
    `import {foo} from '${pathToFileURL(dir)}/${encodeURIComponent(filename)}';\nconsole.log(foo);`,
  );

  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe("1\n");
});

it("file url with special characters not encoded in import statement resolves", async () => {
  const filename = "🅱️ndex.js";
  await using dir = tempDir("file url", {
    [filename]: "export const foo = 1;",
  });
  writeFileSync(`${dir}/test.js`, `import {foo} from '${pathToFileURL(dir)}/${filename}';\nconsole.log(foo);`);

  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe("1\n");
});

it("file url in require resolves", async () => {
  await using dir = tempDir("fileurl", {
    "index.js": "export const foo = 1;",
  });
  writeFileSync(`${dir}/test.js`, `const {foo} = require('${pathToFileURL(dir)}/index.js');\nconsole.log(foo);`);

  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe("1\n");
});

it("file url with special characters in require resolves", async () => {
  const filename = "🅱️ndex.js";
  await using dir = tempDir("file url", {
    [filename]: "export const foo = 1;",
  });
  writeFileSync(
    `${dir}/test.js`,
    `const {foo} = require('${pathToFileURL(dir)}/${encodeURIComponent(filename)}');\nconsole.log(foo);`,
  );

  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe("1\n");
});

it("file url in require.resolve resolves", async () => {
  await using dir = tempDir("fileurl", {
    "index.js": "export const foo = 1;",
  });
  writeFileSync(`${dir}/test.js`, `const to = require.resolve('${pathToFileURL(dir)}/index.js');\nconsole.log(to);`);

  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe(`${dir}${sep}index.js\n`);
});

it("file url with special characters in require resolves", async () => {
  const filename = "🅱️ndex.js";
  await using dir = tempDir("file url", {
    [filename]: "export const foo = 1;",
  });
  writeFileSync(
    `${dir}/test.js`,
    `const to = require.resolve('${pathToFileURL(dir)}/${encodeURIComponent(filename)}');\nconsole.log(to);`,
  );

  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe(`${dir}${sep}${filename}\n`);
});

it("import long string should not segfault", async () => {
  try {
    await import("a".repeat(10000));
  } catch {}
});
it("import long string should not segfault", async () => {
  try {
    import.meta.require("a".repeat(10000));
  } catch {}
});
it("import long string should not segfault", async () => {
  try {
    await import.meta.resolve!("a".repeat(10000));
  } catch {}
});
it("import long string should not segfault", async () => {
  try {
    await import.meta.require.resolve("a".repeat(10000));
  } catch {}
});

it.skipIf(isWindows)("resolves an absolute specifier that is longer than a path buffer until it is normalized", () => {
  using dir = tempDir("resolve-long-specifier", { "index.js": "" });
  expect(Bun.resolveSync(`${dir}${Buffer.alloc(5000, "/").toString()}index.js`, String(dir))).toBe(
    join(String(dir), "index.js"),
  );
});

it("Bun.resolveSync takes undefined for its third argument", () => {
  using dir = tempDir("resolve-undefined-esm", { "index.js": "" });
  // @ts-expect-error
  expect(Bun.resolveSync("./index.js", String(dir), undefined)).toBe(join(String(dir), "index.js"));
});

it("import override to node builtin", async () => {
  // @ts-expect-error
  expect(await import("#async_hooks")).toBeDefined();
});

it("import override to bun", async () => {
  // @ts-expect-error
  expect(await import("#bun")).toBeDefined();
});

it("import override to bun:test", async () => {
  // @ts-expect-error
  expect(await import("#bun_test")).toBeDefined();
});

it("the debug log of a lookup starts at the same indentation after an imports lookup", async () => {
  using dir = tempDir("resolver-imports-log-indent", {
    "bunfig.toml": `logLevel = "debug"`,
    "package.json": JSON.stringify({ imports: { "#found": "./found.js" } }),
    "found.js": `export const found = () => 1;`,
    "index.js": `
      import { found } from "#found" with { type: "macro" };
      import { missing } from "#missing" with { type: "macro" };
      console.log(found(), missing());
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "--no-bundle", "index.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr.match(/note: +(Searching|Looking) for #\w+/g)).toEqual([
    "note: Searching for #found",
    "note:  Looking for #found",
    "note: Searching for #missing",
    "note:  Looking for #missing",
  ]);
  expect(exitCode).toBe(1);
});

it.if(isWindows)("directory cache key computation", () => {
  expect(import(`${process.cwd()}\\\\doesnotexist.ts`)).rejects.toThrow();
  expect(import(`${process.cwd()}\\\\\\doesnotexist.ts`)).rejects.toThrow();
  expect(import(`\\\\Test\\\\doesnotexist.ts\\` as any)).rejects.toThrow();
  expect(import(`\\\\Test\\\\doesnotexist.ts\\\\` as any)).rejects.toThrow();
  expect(import(`\\\\Test\\\\doesnotexist.ts\\\\\\` as any)).rejects.toThrow();
  expect(import(`\\\\Test\\\\\\doesnotexist.ts` as any)).rejects.toThrow();
  expect(import(`\\\\Test\\\\\\\\doesnotexist.ts` as any)).rejects.toThrow();
  expect(import(`\\\\Test\\doesnotexist.ts` as any)).rejects.toThrow();
  expect(import(`\\\\\\Test\\doesnotexist.ts` as any)).rejects.toThrow();
  expect(import(`\\\\Test\\\\\\doesnotexist.ts\\` as any)).rejects.toThrow();
  expect(import(`\\\\Test\\\\\\\\doesnotexist.ts\\` as any)).rejects.toThrow();
  expect(import(`\\\\Test\\doesnotexist.ts\\` as any)).rejects.toThrow();
  expect(import(`\\\\\\Test\\doesnotexist.ts\\` as any)).rejects.toThrow();
  expect(import(`\\\\Test\\\\\\doesnotexist.ts\\\\` as any)).rejects.toThrow();
  expect(import(`\\\\Test\\\\\\\\doesnotexist.ts\\\\` as any)).rejects.toThrow();
  expect(import(`\\\\Test\\doesnotexist.ts\\\\` as any)).rejects.toThrow();
  expect(import(`\\\\\\Test\\doesnotexist.ts\\\\` as any)).rejects.toThrow();
});

// The failed resolution busts the directory cache for the dirname, which for `C:\\\x` is `C:\\`.
it.if(isWindows)("import() of a missing file at the drive root rejects", async () => {
  const drive = process.cwd().slice(0, 2);
  for (const separators of [2, 3, 4]) {
    await expect(import(drive + "\\".repeat(separators) + "doesnotexist.ts")).rejects.toThrow();
  }
  await expect(import(`${drive}///doesnotexist.ts`)).rejects.toThrow();
});

describe("NODE_PATH test", () => {
  const prepareTest = () => {
    const tempDir = tempDirWithFiles("node_path", {
      "modules/node_modules/node-path-test/index.js": "exports.testValue = 'NODE_PATH works';",
      "modules/node_modules/node-path-test/package.json": JSON.stringify({
        name: "node-path-test",
        version: "1.0.0",
        description: "A node_path test module",
        main: "index.js",
      }),
      "lib/node_modules/node-path-test/index.js": "exports.testValue = 'NODE_PATH from lib works';",
      "lib/node_modules/node-path-test/package.json": JSON.stringify({
        name: "node-path-test",
        version: "1.0.0",
        description: "A node_path test module from lib",
        main: "index.js",
      }),
      "test/index.js": "const { testValue } = require('node-path-test');\nconsole.log(testValue);",
    });

    const nodePath = joinP(tempDir, "modules/node_modules");
    const nodePathLib = joinP(tempDir, "lib/node_modules");
    const testDir = joinP(tempDir, "test");

    const delimiter = isWindows ? ";" : ":";

    return {
      tempDir,
      nodePath,
      nodePathLib,
      testDir,
      delimiter,
    };
  };

  it("should resolve modules from NODE_PATH", () => {
    const { nodePath, testDir } = prepareTest();

    const { exitCode, stdout } = Bun.spawnSync({
      cmd: [bunExe(), "--no-install", "index.js"],
      env: { ...bunEnv, NODE_PATH: nodePath },
      cwd: testDir,
    });

    expect(exitCode).toBe(0);
    expect(stdout.toString().trim()).toBe("NODE_PATH works");
  });

  it("should resolve modules from NODE_PATH entries", () => {
    const { nodePath, testDir, delimiter } = prepareTest();

    const { exitCode, stdout } = Bun.spawnSync({
      cmd: [bunExe(), "--no-install", "index.js"],
      env: { ...bunEnv, NODE_PATH: [nodePath].join(delimiter) },
      cwd: testDir,
    });

    expect(exitCode).toBe(0);
    expect(stdout.toString().trim()).toBe("NODE_PATH works");
  });

  it("should resolve first matched module from NODE_PATH entries", () => {
    const { nodePath, nodePathLib, testDir, delimiter } = prepareTest();

    const { exitCode, stdout } = Bun.spawnSync({
      cmd: [bunExe(), "--no-install", "index.js"],
      env: { ...bunEnv, NODE_PATH: ["/a/path/not/exist", nodePathLib, nodePath].join(delimiter) },
      cwd: testDir,
    });

    expect(exitCode).toBe(0);
    expect(stdout.toString().trim()).toBe("NODE_PATH from lib works");
  });

  it.concurrent.each([
    ["@scope/plugin", 1],
    ["@scope/plugin", 3],
    ["@scope/plugin/lib/main", 3],
  ])("should find %s, which is installed after %d failed lookups", async (name, lookups) => {
    using dir = tempDir("node-path-installed-later", {
      "index.cjs": `
        let failed = 0;
        for (let i = 0; i < ${lookups}; i++) {
          try {
            require.resolve("${name}");
          } catch {
            failed++;
          }
        }
        require("fs").renameSync(__dirname + "/downloaded", __dirname + "/modules/@scope");
        console.log(failed, require("${name}"));`,
      "modules": {},
      "downloaded/plugin/package.json": `{ "name": "@scope/plugin" }`,
      "downloaded/plugin/index.js": `module.exports = "loaded";`,
      "downloaded/plugin/lib/main.js": `module.exports = "loaded";`,
    });
    expect(
      await bunRun(["--no-install", join(String(dir), "index.cjs")], { NODE_PATH: join(String(dir), "modules") }),
    ).toMatchObject({ stdout: `${lookups} loaded`, stderr: "", exitCode: 0 });
  });

  it.concurrent("should not take a version off the name of a folder", async () => {
    using dir = tempDir("node-path-version", {
      "index.cjs": `console.log(require("pkg@1"), require("pkg"));`,
      "modules/pkg@1/index.js": `module.exports = "v1";`,
      "modules/pkg/package.json": `{ "exports": "./main.js" }`,
      "modules/pkg/main.js": `module.exports = "v2";`,
    });
    expect(
      await bunRun(["--no-install", join(String(dir), "index.cjs")], { NODE_PATH: join(String(dir), "modules") }),
    ).toMatchObject({ stdout: "v1 v2", stderr: "", exitCode: 0 });
  });

  it.concurrent('should follow "exports"', async () => {
    using dir = tempDir("node-path-exports", {
      "index.cjs": `console.log(require("pkg"), require("pkg/sub"), require("pkg/main.js"));`,
      "modules/pkg/package.json": `{ "main": "main.js", "exports": { ".": "./dist/index.js", "./sub": "./dist/sub.js" } }`,
      "modules/pkg/main.js": `module.exports = "main";`,
      "modules/pkg/sub.js": `module.exports = "sub";`,
      "modules/pkg/dist/index.js": `module.exports = "dist/index";`,
      "modules/pkg/dist/sub.js": `module.exports = "dist/sub";`,
    });
    expect(
      await bunRun(["--no-install", join(String(dir), "index.cjs")], { NODE_PATH: join(String(dir), "modules") }),
    ).toMatchObject({ stdout: "dist/index dist/sub main", stderr: "", exitCode: 0 });
  });
});

it.concurrent('a self-reference has the "exports" of a package.json that was read again', async () => {
  using dir = tempDir("self-reference-edited", {
    "package.json": `{ "name": "app", "exports": { "./a": "./a.js" } }`,
    "a.js": `module.exports = "a";`,
    "b.js": `module.exports = "b";`,
    "src/routes/load.cjs": `module.exports = name => require(name);`,
    "index.cjs": `
      const load = require("./src/routes/load.cjs");
      console.log(load("app/a"));
      require("fs").writeFileSync(__dirname + "/package.json", '{ "name": "app", "exports": { "./b": "./b.js" } }');
      // Like a change under --hot, a failed lookup takes the folder out of the cache.
      try { require("./missing.js"); } catch {}
      console.log(load("app/b"));`,
  });
  const result = await bunRun(["--no-install", join(String(dir), "index.cjs")]);
  expect(result).toMatchObject({ stdout: "a\nb", stderr: "", exitCode: 0 });
});

it.concurrent.each([
  ["#/a.js", { "#/*": "./src/*" }],
  ["#/a", { "#/a": { browser: "./missing.js", default: "./src/a.js" } }],
  ["#null", { "#null": [null, "./src/a.js"] }],
  ["#invalid", { "#invalid": ["../outside.js", "./src/a.js"] }],
])('finds %s in "imports": %j', async (specifier, imports) => {
  using dir = tempDir("package-imports", {
    "package.json": JSON.stringify({ imports }),
    "index.cjs": `import("${specifier}").then(a => console.log(a.default, require("${specifier}")));`,
    "src/a.js": `module.exports = "a";`,
  });
  expect(await bunRun(join(String(dir), "index.cjs"))).toMatchObject({ stdout: "a a", stderr: "", exitCode: 0 });
});

it("can resolve with source directories that do not exist", () => {
  // In Nuxt/Vite, the following call happens:
  // `require("module").createRequire("file:///Users/clo/my-nuxt-app/@vue/server-renderer")("vue")`
  // This seems to be a bug in their code, not using a concrete file path for
  // this virtual module, such as 'node_modules/@vue/server-renderer/index.js',
  // but the same exact resolution happens and succeeds in Node.js
  using dir = tempDir("resolve", {
    "node_modules/vue/index.js": "export default 123;",
    "test.js": `
      const { createRequire } = require('module');
      const assert = require('assert');
      const req = createRequire(import.meta.url + '/@vue/server-renderer');
      assert.strictEqual(req('vue').default, 123);
    `,
  });

  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), "test.js"],
    env: bunEnv,
    cwd: dir,
    stdio: ["ignore", "inherit", "inherit"],
  });

  expect(exitCode).toBe(0);
});

describe("When CJS and ESM are mixed", () => {
  const fixturePath = fixture("tsyringe.ts");

  // https://github.com/oven-sh/bun/issues/4677
  it("loads reflect-metadata before tsyringe", async () => {
    expect(await bunRun(fixturePath)).toSpawn();
  });
});

// The "browser" map resolver copied the normalized input path into a 512-byte
// threadlocal buffer without a bounds check. Paths inside deep directory trees
// can easily exceed 512 bytes while still being well under MAX_PATH_BYTES.
it.skipIf(isWindows)("browser map resolution handles relative paths longer than 512 bytes", async () => {
  // Build a nested relative path longer than 512 bytes. Each component stays
  // well under NAME_MAX and the absolute path stays well under MAX_PATH_BYTES.
  const segments: string[] = [];
  let len = 0;
  while (len <= 520) {
    const seg = "nested-directory-" + segments.length;
    segments.push(seg);
    len += seg.length + 1;
  }
  const deep = segments.join("/");
  expect(deep.length).toBeGreaterThan(512);

  using dir = tempDir("resolver-browser-long-path", {
    "package.json": JSON.stringify({
      name: "pkg",
      browser: { "./unused.js": "./unused.js" },
    }),
    "entry.js": `import {x} from "./${deep}/target.js"; console.log(x);`,
    [`${deep}/target.js`]: `export const x = 42;`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "--target=browser", "entry.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout).toContain("42");
  expect(exitCode).toBe(0);
});

// Parsing a package.json normalized every key of the "browser" map into a fixed
// 1024-byte threadlocal buffer without a bounds check, so a longer key aborted
// the process (`panic: range end index 1103 out of range for slice of length
// 1024`) as soon as the package.json was read, whatever the target.
describe.concurrent("browser map with a key longer than 1024 bytes", () => {
  const longKey = Buffer.alloc(1100, "k").toString();

  it("does not crash reading the package.json of a dependency at runtime", async () => {
    using dir = tempDir("resolver-browser-long-key-runtime", {
      "node_modules/dep/package.json": JSON.stringify({
        name: "dep",
        main: "index.js",
        browser: { [`./${longKey}.js`]: "./browser.js" },
      }),
      "node_modules/dep/index.js": "module.exports = 1;",
      "index.js": `console.log(require("dep"));`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout).toBe("1\n");
    expect(exitCode).toBe(0);
  });

  it("still applies the other entries of the map to a browser build", async () => {
    using dir = tempDir("resolver-browser-long-key-build", {
      "package.json": JSON.stringify({
        name: "pkg",
        browser: {
          [`./${longKey}.js`]: "./unused.js",
          "./node-only.js": "./browser-only.js",
        },
      }),
      "entry.js": `import { x } from "./node-only.js"; console.log(x);`,
      "node-only.js": `export const x = "node-only";`,
      "browser-only.js": `export const x = "browser-only";`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--target=browser", "entry.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout).toContain('"browser-only"');
    expect(stdout).not.toContain('"node-only"');
    expect(exitCode).toBe(0);
  });

  // Looking a specifier up in the map goes through a PATH_MAX-sized buffer,
  // which on macOS is itself 1024 bytes, so a key this long can only ever be
  // matched on Linux and Windows.
  it.skipIf(isMacOS)("remaps a package path that long in a browser build", async () => {
    using dir = tempDir("resolver-browser-long-key-remap", {
      "package.json": JSON.stringify({
        name: "pkg",
        browser: { [longKey]: "./shim.js" },
      }),
      "entry.js": `import { x } from ${JSON.stringify(longKey)}; console.log(x);`,
      "shim.js": `export const x = "remapped";`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--target=browser", "entry.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout).toContain('"remapped"');
    expect(exitCode).toBe(0);
  });
});

// ESModule.Package.parse scanned the entire specifier for an `@` to split off a
// version. For wildcard `exports` maps the matched substring can contain `@`
// (e.g. `ember-source/@ember/renderer/...`, `pkg/@scope/sub`) — those `@`s
// aren't version delimiters, they're subpath content. The version split must
// be bounded to the package-name portion of the specifier.
// https://github.com/oven-sh/bun/issues/30187
describe("wildcard exports with @ in matched subpath", () => {
  it.concurrent("resolves a subpath whose wildcard match starts with @", () => {
    using dir = tempDir("resolver-wildcard-at-scoped", {
      "package.json": JSON.stringify({ name: "host" }),
      "node_modules/test-pkg/package.json": JSON.stringify({
        name: "test-pkg",
        version: "1.0.0",
        exports: { "./*": "./dist/packages/*" },
      }),
      "node_modules/test-pkg/dist/packages/plain/index.js": "export default 'plain';",
      "node_modules/test-pkg/dist/packages/@scope/sub/index.js": "export default 'scoped';",
    });
    const root = String(dir);

    expect(Bun.resolveSync("test-pkg/plain/index.js", root)).toBe(
      join(root, "node_modules/test-pkg/dist/packages/plain/index.js"),
    );
    expect(Bun.resolveSync("test-pkg/@scope/sub/index.js", root)).toBe(
      join(root, "node_modules/test-pkg/dist/packages/@scope/sub/index.js"),
    );
  });

  it.concurrent("resolves a subpath that contains `@` mid-segment", () => {
    using dir = tempDir("resolver-wildcard-at-mid", {
      "package.json": JSON.stringify({ name: "host" }),
      "node_modules/test-pkg/package.json": JSON.stringify({
        name: "test-pkg",
        version: "1.0.0",
        exports: { "./*": "./dist/packages/*" },
      }),
      "node_modules/test-pkg/dist/packages/with@sign/sub/index.js": "export default 'sign';",
    });
    const root = String(dir);

    expect(Bun.resolveSync("test-pkg/with@sign/sub/index.js", root)).toBe(
      join(root, "node_modules/test-pkg/dist/packages/with@sign/sub/index.js"),
    );
  });

  it.concurrent("resolves an @-prefixed subpath under a scoped package", () => {
    using dir = tempDir("resolver-wildcard-at-scoped-pkg", {
      "package.json": JSON.stringify({ name: "host" }),
      "node_modules/@my/pkg/package.json": JSON.stringify({
        name: "@my/pkg",
        version: "1.0.0",
        exports: { "./*": "./dist/*" },
      }),
      "node_modules/@my/pkg/dist/@inner/bar/index.js": "export default 'inner';",
    });
    const root = String(dir);

    expect(Bun.resolveSync("@my/pkg/@inner/bar/index.js", root)).toBe(
      join(root, "node_modules/@my/pkg/dist/@inner/bar/index.js"),
    );
  });

  // Regression guard: `@version` specifiers immediately following the package
  // name must still be stripped. We don't install alternative versions; we just
  // verify `pkg@1.0.0/subpath` still resolves to the same file as `pkg/subpath`.
  it.concurrent("still strips a trailing @version after the package name", () => {
    using dir = tempDir("resolver-wildcard-versioned", {
      "package.json": JSON.stringify({ name: "host" }),
      "node_modules/test-pkg/package.json": JSON.stringify({
        name: "test-pkg",
        version: "1.0.0",
        exports: { "./*": "./dist/packages/*" },
      }),
      "node_modules/test-pkg/dist/packages/plain/index.js": "export default 'plain';",
    });
    const root = String(dir);

    expect(Bun.resolveSync("test-pkg@1.0.0/plain/index.js", root)).toBe(
      join(root, "node_modules/test-pkg/dist/packages/plain/index.js"),
    );
  });

  // Regression guard for the scoped-package version split: the `@version`
  // delimiter still falls inside the name span `parseName` returns (between
  // the leading `@` and the second `/`), so the version branch must still
  // fire for `@scope/pkg@ver/sub`.
  it.concurrent("still strips @version after a scoped package name", () => {
    using dir = tempDir("resolver-wildcard-scoped-versioned", {
      "package.json": JSON.stringify({ name: "host" }),
      "node_modules/@my/pkg/package.json": JSON.stringify({
        name: "@my/pkg",
        version: "1.0.0",
        exports: { "./*": "./dist/*" },
      }),
      "node_modules/@my/pkg/dist/sub/index.js": "export default 'sub';",
    });
    const root = String(dir);

    expect(Bun.resolveSync("@my/pkg@1.0.0/sub/index.js", root)).toBe(
      join(root, "node_modules/@my/pkg/dist/sub/index.js"),
    );
  });
});

describe("package.json exports target percent-encoding", () => {
  // ESModule.finalize short-circuits when the resolved path contains no '%'.
  // These cases exercise both that branch and the decode branch to keep them in lockstep.
  const resolveError = (spec: string, root: string) => {
    try {
      return { resolved: Bun.resolveSync(spec, root) };
    } catch (e: any) {
      return { name: e.name, code: e.code };
    }
  };

  it.concurrent("resolves a plain target and rejects a directory target", () => {
    using dir = tempDir("resolver-exports-finalize-plain", {
      "package.json": JSON.stringify({ name: "host" }),
      "node_modules/test-pkg/package.json": JSON.stringify({
        name: "test-pkg",
        version: "1.0.0",
        exports: { "./ok": "./lib/ok.js", "./dir": "./lib/" },
      }),
      "node_modules/test-pkg/lib/ok.js": "module.exports = 1;",
      "node_modules/test-pkg/lib/index.js": "module.exports = 2;",
    });
    const root = String(dir);

    expect(Bun.resolveSync("test-pkg/ok", root)).toBe(join(root, "node_modules/test-pkg/lib/ok.js"));
    // lib/index.js exists; rejection must come from the directory-target check, not a missing file.
    expect(resolveError("test-pkg/dir", root)).toEqual({ name: "ResolveMessage", code: "ERR_MODULE_NOT_FOUND" });
  });

  it.concurrent("decodes a percent-encoded target and rejects encoded path separators", () => {
    using dir = tempDir("resolver-exports-finalize-percent", {
      "package.json": JSON.stringify({ name: "host" }),
      "node_modules/test-pkg/package.json": JSON.stringify({
        name: "test-pkg",
        version: "1.0.0",
        exports: {
          "./space": "./lib/with%20space.js",
          "./sep-2f": "./lib%2ffile.js",
          "./sep-2F": "./lib%2Ffile.js",
          "./sep-5c": "./lib%5cfile.js",
          "./sep-5C": "./lib%5Cfile.js",
          "./bad": "./lib/%%.js",
        },
      }),
      "node_modules/test-pkg/lib/with space.js": "module.exports = 1;",
      // lib/file.js exists; rejection must come from the encoded-separator check, not a missing file.
      "node_modules/test-pkg/lib/file.js": "module.exports = 2;",
    });
    const root = String(dir);

    expect(Bun.resolveSync("test-pkg/space", root)).toBe(join(root, "node_modules/test-pkg/lib/with space.js"));
    for (const sub of ["sep-2f", "sep-2F", "sep-5c", "sep-5C", "bad"]) {
      expect(resolveError(`test-pkg/${sub}`, root)).toEqual({ name: "ResolveMessage", code: "ERR_MODULE_NOT_FOUND" });
    }
  });
});

describe.concurrent("an absolute specifier about as long as a path buffer", () => {
  const limit = isWindows ? 32767 * 3 + 1 : isLinux ? 4096 : 1024;
  // The parent directory exists, so the resolver goes on to append each extension to the long name.
  const specifiers = `
    const root = import.meta.dir + require("node:path").sep;
    const specifiers = [];
    for (let length = ${limit} - 16; length <= ${limit} + 4; length++) {
      for (const suffix of ["", ".js", ".mjs", ".css", "/"]) {
        specifiers.push(root + Buffer.alloc(length - root.length - suffix.length, "c").toString() + suffix);
      }
    }
  `;

  it("is not found", async () => {
    using dir = tempDir("resolver-long-absolute-specifier", {
      "index.js": `
        ${specifiers}
        const outcomes = {};
        for (const specifier of specifiers) {
          const ways = {
            "Bun.resolveSync()": () => Bun.resolveSync(specifier, root),
            "require.resolve()": () => require.resolve(specifier),
            "require()": () => require(specifier),
            "import()": () => import(specifier),
          };
          for (const [way, resolve] of Object.entries(ways)) {
            try {
              await resolve();
              outcomes[way + " resolved"] = true;
            } catch (e) {
              outcomes[way + " " + e.name + " " + e.code] = true;
            }
          }
        }
        console.log(Object.keys(outcomes).join("\\n"));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.split("\n"), stderr, exitCode }).toEqual({
      stdout: [
        "Bun.resolveSync() ResolveMessage ERR_MODULE_NOT_FOUND",
        "require.resolve() ResolveMessage MODULE_NOT_FOUND",
        "require() ResolveMessage MODULE_NOT_FOUND",
        "import() ResolveMessage ERR_MODULE_NOT_FOUND",
        "",
      ],
      stderr: "",
      exitCode: 0,
    });
  });

  it("is an entry point that Bun.build() does not find", async () => {
    using dir = tempDir("resolver-long-absolute-entry-point", {
      "index.js": `
        ${specifiers}
        const { success, logs } = await Bun.build({ entrypoints: specifiers, throw: false });
        const notFound = specifiers.filter(specifier =>
          logs.some(log => log.message === 'Could not find the entry point "' + specifier + '"'),
        );
        console.log(success, notFound.length === specifiers.length);
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "false true\n",
      stderr: "",
      exitCode: 0,
    });
  });

  it("is not found when it comes from appending a require.extensions key that long", async () => {
    using dir = tempDir("resolver-long-extension", {
      "directory/other.js": "",
      "index.js": `
        require.extensions["." + Buffer.alloc(${limit}, "x")] = require.extensions[".js"];
        for (const specifier of ["./missing", "./directory"]) {
          try {
            require(specifier);
            console.log(specifier, "resolved");
          } catch (e) {
            console.log(specifier, e.name, e.code);
          }
        }
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "./missing ResolveMessage MODULE_NOT_FOUND\n./directory ResolveMessage MODULE_NOT_FOUND\n",
      stderr: "",
      exitCode: 0,
    });
  });

  it.skipIf(isWindows)(
    "is not found either when it is a directory whose index.js path is longer than the buffer",
    async () => {
      using dir = tempDir("resolver-long-directory", {
        "index.js": `
        const { mkdirSync, writeFileSync } = require("node:fs");
        const outcomes = {};
        for (let length = ${limit} - "index.js".length; length < ${limit} - 1; length++) {
          let directory = import.meta.dir + "/" + length;
          while (directory.length < length) {
            directory += "/" + Buffer.alloc(Math.min(200, length - directory.length - 1), "c");
          }
          mkdirSync(directory, { recursive: true });
          // No system call takes the path of this file.
          process.chdir(directory);
          writeFileSync("index.js", "");
          process.chdir(import.meta.dir);
          for (const suffix of ["", "/", "/index", "/index.js"]) {
            try {
              Bun.resolveSync(directory + suffix, import.meta.dir);
              outcomes["resolved"] = true;
            } catch (e) {
              outcomes[e.name + " " + e.code] = true;
            }
          }
        }
        console.log(Object.keys(outcomes).join("\\n"));
      `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "index.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({
        stdout: "ResolveMessage ERR_MODULE_NOT_FOUND\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );
});

describe("package.json exports targets longer than the maximum path length", () => {
  it.concurrent("reports a resolution error for an oversized string exports target", async () => {
    using dir = tempDir("resolver-exports-long-target", {
      "package.json": JSON.stringify({ name: "host" }),
      "node_modules/test-pkg/package.json": JSON.stringify({
        name: "test-pkg",
        version: "1.0.0",
        exports: "./" + Buffer.alloc(8192, "a").toString(),
      }),
      "index.js": `try {\n  require.resolve("test-pkg");\n  console.log("resolved");\n} catch {\n  console.log("caught");\n}\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout, exitCode }).toEqual({ stdout: "caught\n", exitCode: 0 });
  });

  it.concurrent(
    "reports a resolution error when a wildcard exports target expands past the maximum path length",
    async () => {
      using dir = tempDir("resolver-exports-long-wildcard-target", {
        "package.json": JSON.stringify({ name: "host" }),
        "node_modules/test-pkg/package.json": JSON.stringify({
          name: "test-pkg",
          version: "1.0.0",
          exports: { "./*": "./" + Buffer.alloc(8192, "a").toString() + "/*" },
        }),
        "index.js": `try {\n  require.resolve("test-pkg/sub");\n  console.log("resolved");\n} catch {\n  console.log("caught");\n}\n`,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "index.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stdout, exitCode }).toEqual({ stdout: "caught\n", exitCode: 0 });
    },
  );

  // These two targets pass the coarse pre-expansion length check (the package URL,
  // target and subpath together are far below the maximum path length) and only
  // exceed it once every "*" is replaced with the matched subpath.
  it.concurrent(
    "reports a resolution error when repeated wildcard substitution expands an exports target past the maximum path length",
    async () => {
      using dir = tempDir("resolver-exports-multi-wildcard-target", {
        "package.json": JSON.stringify({ name: "host" }),
        "node_modules/test-pkg/package.json": JSON.stringify({
          name: "test-pkg",
          version: "1.0.0",
          exports: { "./*": "./" + "*/".repeat(100) + "x" },
        }),
        "index.js": `const sub = Buffer.alloc(300, "s").toString();\ntry {\n  require.resolve("test-pkg/" + sub);\n  console.log("resolved");\n} catch (e) {\n  console.log("caught", e.code);\n}\n`,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "index.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stdout, exitCode }).toEqual({ stdout: "caught MODULE_NOT_FOUND\n", exitCode: 0 });
    },
  );

  it.concurrent(
    "reports a resolution error when repeated wildcard substitution expands an imports target past the maximum path length",
    async () => {
      using dir = tempDir("resolver-imports-multi-wildcard-target", {
        "package.json": JSON.stringify({ name: "host" }),
        "node_modules/imports-pkg/package.json": JSON.stringify({
          name: "imports-pkg",
          version: "1.0.0",
          imports: { "#deep/*": "./" + "*/".repeat(100) + "x" },
        }),
        "node_modules/imports-pkg/inner.js": `const sub = Buffer.alloc(300, "s").toString();\ntry {\n  require.resolve("#deep/" + sub);\n  console.log("resolved");\n} catch (e) {\n  console.log("caught", e.code);\n}\n`,
        "index.js": `require("imports-pkg/inner.js");\n`,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "index.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stdout, exitCode }).toEqual({ stdout: "caught MODULE_NOT_FOUND\n", exitCode: 0 });
    },
  );
});

describe("package.json sideEffects entries longer than the maximum path length", () => {
  // Parsing a package.json joins every "sideEffects" entry onto the package directory.
  const longSegment = Buffer.alloc(100_000, "s").toString();

  it.concurrent.each([
    ["exact", [`./${longSegment}.js`]],
    ["glob", [`./${longSegment}/*.js`]],
    ["mixed", ["./index.js", `./${longSegment}.js`, `./${longSegment}/*.js`]],
  ])("requires a package whose sideEffects array has an oversized %s entry", async (_kind, sideEffects) => {
    using dir = tempDir("resolver-side-effects-long-entry", {
      "node_modules/long-side-effects/package.json": JSON.stringify({
        name: "long-side-effects",
        main: "index.js",
        sideEffects,
      }),
      "node_modules/long-side-effects/index.js": "module.exports = 3;\n",
      "index.js": `console.log(require("long-side-effects"));\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "3\n", stderr: "", exitCode: 0 });
  });
});

// The resolver uses more stack per nesting level of an `exports` target than the JSON parser does.
describe("package.json exports targets nested too deeply", () => {
  const targets = {
    array: Buffer.alloc(40000, "[").toString() + '"./t.js"' + Buffer.alloc(40000, "]").toString(),
    conditions:
      Array.from({ length: 30000 }, (_, i) => (i % 2 ? '{"node":' : '{"default":')).join("") +
      '"./t.js"' +
      Buffer.alloc(30000, "}").toString(),
  };

  it.concurrent.each(Object.entries(targets))("nested %s doesn't overflow the stack", async (shape, target) => {
    using dir = tempDir(`resolver-exports-deep-${shape}`, {
      "package.json": JSON.stringify({ name: "host" }),
      "node_modules/test-pkg/package.json": `{"name":"test-pkg","exports":{".":${target}}}`,
      "node_modules/test-pkg/t.js": "module.exports = 1;\n",
      "index.js": `
        try {
          require.resolve("test-pkg");
          console.log("resolved");
        } catch (e) {
          console.log("caught " + e.code);
        }
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // The target resolves if the stack is large enough.
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: expect.stringMatching(/^(caught MODULE_NOT_FOUND|resolved)\n$/),
      stderr: "",
      exitCode: 0,
    });
  });
});

// A package.json `imports` entry whose value is a bare package specifier
// (e.g. `"#res": "@myproject/resolver"`) is handed back to package-resolve
// for a second pass. Per the Node.js packages spec these are URL-like
// specifiers and must always use forward slashes. On Windows, the join that
// feeds the second pass was going through `platform::Auto` which normalizes
// `/` to `\`, turning `@myproject/resolver` into `@myproject\resolver` —
// the scoped-package match fails and Bun falls back to the legacy `main`
// field instead of `exports`. Linux/macOS aren't affected because `Auto`
// is already `Posix` there; this test is therefore Windows-only.
// https://github.com/oven-sh/bun/issues/30839
describe.if(isWindows)("#30839 - imports entry pointing at a scoped package", () => {
  it("resolves via the target's exports, not its main", async () => {
    using dir = tempDir("resolver-imports-scoped-pkg", {
      "package.json": JSON.stringify({ name: "root", private: true, workspaces: ["packages/*"] }),
      "packages/resolver/package.json": JSON.stringify({
        name: "@myproject/resolver",
        type: "module",
        main: "./index.cjs",
        exports: { ".": "./index.mjs" },
      }),
      "packages/resolver/index.mjs": "export const type = 'esm (from exports)';",
      "packages/resolver/index.cjs": "module.exports = { type: 'cjs (from main)' };",
      "packages/app/package.json": JSON.stringify({
        name: "app",
        type: "module",
        dependencies: { "@myproject/resolver": "workspace:*" },
        imports: { "#res": "@myproject/resolver" },
      }),
      "packages/app/test.mjs": `import { type } from "#res";\nconsole.log(type);`,
    });
    const root = String(dir);

    // Wire up @myproject/resolver into app/node_modules so the second pass
    // through the resolver (the one this fix repairs) can find it — without
    // invoking `bun install`. `"junction"` is the Windows-appropriate symlink
    // kind for directories.
    mkdirSync(join(root, "packages/app/node_modules/@myproject"), { recursive: true });
    symlinkSync(
      join(root, "packages/resolver"),
      join(root, "packages/app/node_modules/@myproject/resolver"),
      "junction",
    );

    await using proc = Bun.spawn({
      cmd: [bunExe(), "test.mjs"],
      env: bunEnv,
      cwd: join(root, "packages/app"),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout).toBe("esm (from exports)\n");
    expect(exitCode).toBe(0);
  });
});

// A symlink in node_modules whose target no longer exists (for example an
// optional dependency that was removed after its install script failed) is
// not a module. Like Node, the resolver treats it as if the entry did not
// exist and keeps looking, instead of resolving to it and failing to read it.
describe("dangling symlinks in node_modules", () => {
  const codeOf = (fn: () => unknown) => {
    try {
      fn();
      return "resolved";
    } catch (e: any) {
      return { name: e.name, code: e.code };
    }
  };

  it.concurrent("are reported as a missing module", async () => {
    using dir = tempDir("resolver-dangling-node-modules-link", {
      "package.json": JSON.stringify({ name: "host" }),
      "node_modules/.keep": "",
      "index.js": `
        const codes = { require: null, import: null, resolve: null };
        try {
          require("dangling-pkg");
        } catch (e) {
          codes.require = e.code;
        }
        try {
          require.resolve("dangling-pkg");
        } catch (e) {
          codes.resolve = e.code;
        }
        try {
          await import("dangling-pkg");
        } catch (e) {
          codes.import = e.code;
        }
        console.log(JSON.stringify(codes));
      `,
    });
    const root = String(dir);
    symlinkSync(join("..", "does-not-exist"), join(root, "node_modules", "dangling-pkg"));

    expect(codeOf(() => Bun.resolveSync("dangling-pkg", root))).toEqual({
      name: "ResolveMessage",
      code: "ERR_MODULE_NOT_FOUND",
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      require: "MODULE_NOT_FOUND",
      resolve: "MODULE_NOT_FOUND",
      import: "ERR_MODULE_NOT_FOUND",
    });
    expect(exitCode).toBe(0);
  });

  it.concurrent("are reported as a missing module when a package.json exports target points at one", async () => {
    using dir = tempDir("resolver-dangling-exports-target", {
      "package.json": JSON.stringify({ name: "host" }),
      "node_modules/exports-pkg/package.json": JSON.stringify({
        name: "exports-pkg",
        version: "1.0.0",
        exports: { ".": "./index.js", "./sub": "./sub.js" },
      }),
      "node_modules/exports-pkg/sub.js": `module.exports = "sub";`,
      "index.js": `
        try {
          require("exports-pkg");
        } catch (e) {
          console.log(e.code);
        }
        console.log(require("exports-pkg/sub"));
      `,
    });
    const root = String(dir);
    symlinkSync("removed.js", join(root, "node_modules", "exports-pkg", "index.js"));

    expect(codeOf(() => Bun.resolveSync("exports-pkg", root))).toEqual({
      name: "ResolveMessage",
      code: "ERR_MODULE_NOT_FOUND",
    });
    expect(Bun.resolveSync("exports-pkg/sub", root)).toBe(join(root, "node_modules", "exports-pkg", "sub.js"));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout).toBe("MODULE_NOT_FOUND\nsub\n");
    expect(exitCode).toBe(0);
  });

  it.concurrent("do not shadow the same package in a parent node_modules", async () => {
    using dir = tempDir("resolver-dangling-node-modules-link-shadow", {
      "package.json": JSON.stringify({ name: "host" }),
      "node_modules/shadowed-pkg/package.json": JSON.stringify({ name: "shadowed-pkg", version: "1.0.0" }),
      "node_modules/shadowed-pkg/index.js": `module.exports = "from the parent node_modules";`,
      "app/node_modules/.keep": "",
      "app/index.js": `console.log(require("shadowed-pkg"));`,
    });
    const root = String(dir);
    symlinkSync(join("..", "..", "removed-pkg"), join(root, "app", "node_modules", "shadowed-pkg"));

    expect(Bun.resolveSync("shadowed-pkg", join(root, "app"))).toBe(
      join(root, "node_modules", "shadowed-pkg", "index.js"),
    );

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: join(root, "app"),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout).toBe("from the parent node_modules\n");
    expect(exitCode).toBe(0);
  });
});

// dirInfoCachedMaybeLog reads the rfs.entries cache without checking the union
// tag. If readDirectory() previously failed with a non-ENOENT error (e.g.
// EACCES), a `.err` variant is stored there; re-resolving the directory after
// the error condition clears would then reinterpret the two `anyerror` values
// as a *DirEntry pointer and dereference it.
{
  // Root bypasses DAC, so chmod 0 won't yield EACCES. When running as root on
  // Linux we drop to `nobody` via runuser (and chown the temp dir so the
  // fixture can chmod it back). Otherwise we run the fixture directly.
  const nobody = (() => {
    try {
      // /etc/passwd format: name:x:uid:gid:gecos:home:shell
      const line = readFileSync("/etc/passwd", "utf8")
        .split("\n")
        .find(l => l.startsWith("nobody:"));
      if (!line) return null;
      const [, , uid, gid] = line.split(":");
      if (!Number.isInteger(+uid) || !Number.isInteger(+gid)) return null;
      return { uid: +uid, gid: +gid };
    } catch {
      return null;
    }
  })();
  const canUseRunuser = isLinux && isRoot && !!Bun.which("runuser") && nobody !== null;
  const canTriggerEACCES = !isWindows && (!isRoot || canUseRunuser);

  it.skipIf(!canTriggerEACCES)("resolving a directory whose entries cache holds .err does not crash", async () => {
    const fixture = `
      const { chmodSync } = require("fs");
      const { join } = require("path");
      const root = process.argv[2];
      const bad = join(root, "bad");

      // 1) Make "bad" unreadable. loadAsFile -> readDirectory(bad) fails with
      //    EACCES, which stores EntriesOption{ .err = ... } in rfs.entries.
      chmodSync(bad, 0o000);
      let threw = false;
      try { Bun.resolveSync("./bad/index.js", root); } catch { threw = true; }

      // 2) Restore permissions so the dir is openable again.
      chmodSync(bad, 0o755);

      // 3) Resolve "bad" as a directory. dirInfoCachedMaybeLog now opens it
      //    successfully, finds the cached .err, and must not read
      //    cached_entry.entries.generation on the inactive union field.
      const resolved = Bun.resolveSync("./bad", root);

      if (!threw) throw new Error("expected EACCES resolving ./bad/index.js");
      if (!resolved.endsWith(join("bad", "index.js")))
        throw new Error("expected ./bad to resolve to bad/index.js, got: " + resolved);
      console.log("OK");
    `;

    using dir = tempDir("resolver-cached-err", {
      "fixture.js": fixture,
      "bad/index.js": "module.exports = 1;\n",
    });
    const root = String(dir);

    let cmd: string[];
    if (canUseRunuser) {
      // Give `nobody` ownership so the fixture's chmodSync calls succeed, and
      // open up perms so `nobody` can traverse/read everything it needs.
      for (const p of [root, join(root, "fixture.js"), join(root, "bad"), join(root, "bad", "index.js")]) {
        chmodSync(p, 0o777);
        chownSync(p, nobody!.uid, nobody!.gid);
      }
      cmd = ["runuser", "-u", "nobody", "--", bunExe(), join(root, "fixture.js"), root];
    } else {
      cmd = [bunExe(), join(root, "fixture.js"), root];
    }

    try {
      await using proc = Bun.spawn({
        cmd,
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr).toBe("");
      expect(stdout).toBe("OK\n");
      expect(exitCode).toBe(0);
    } finally {
      // Ensure tempDir cleanup can remove the directory even if the fixture
      // crashed between the two chmod calls.
      try {
        chmodSync(join(root, "bad"), 0o755);
      } catch {}
    }
  });

  // The runtime auto-installer's one-time init reads the top-level directory
  // (the cwd). When that read fails — cwd on a dead network drive, permissions
  // revoked, directory deleted — the whole process used to die with
  // "panic: Failed to initialize package manager" instead of surfacing a
  // resolution error the caller can catch.
  //
  // The cwd must be unlistable from process start (the startup dir walk
  // otherwise caches its entries, and the cached listing satisfies the
  // package-manager init even if the directory disappears later), and the
  // script must live in a readable directory so the resolver reaches the
  // auto-install path at all.
  it.skipIf(!canTriggerEACCES)("auto-install init failure from an unreadable cwd is a catchable error", async () => {
    using dir = autoInstallTempDir("autoinstall-unreadable-cwd", {
      // Dynamic specifier so the transpiler can't resolve it at build time;
      // the resolve must happen at runtime, through the auto-install path.
      "app/main.js": `
        console.log("start");
        const spec = ["left", "pad"].join("-");
        try {
          const r = import.meta.resolveSync(spec);
          console.log("resolved:", r);
        } catch (e) {
          console.log("caught:", String(e && e.message));
        }
        console.log("end");
      `,
      "work/.keep": "",
    });
    const root = String(dir);
    const work = join(root, "work");

    let cmd: string[];
    if (canUseRunuser) {
      // Let `nobody` traverse and read everything except the cwd.
      for (const p of [root, join(root, "app"), join(root, "app", "main.js")]) {
        chmodSync(p, 0o777);
      }
      cmd = ["runuser", "-u", "nobody", "--", bunExe(), join(root, "app", "main.js")];
    } else {
      cmd = [bunExe(), join(root, "app", "main.js")];
    }
    // Execute-only: the spawn can chdir into it, but listing it fails.
    chmodSync(work, 0o111);

    try {
      await using proc = Bun.spawn({
        cmd,
        env: bunEnv,
        cwd: work,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stdout, stderr, exitCode }).toEqual({
        stdout: expect.stringMatching(
          /^start\ncaught: Cannot read directory "[^"]+": E[A-Z]+ while resolving "left-pad"\nend\n$/,
        ),
        stderr: "",
        exitCode: 0,
      });
    } finally {
      // Ensure tempDir cleanup can delete work/.keep.
      try {
        chmodSync(work, 0o755);
      } catch {}
    }
  });
}

describe("resolving external URL specifiers with non-ASCII characters", () => {
  // The resolver returns http://, https://, and // specifiers as-is (marked external).
  // When the specifier contains non-ASCII characters, the intermediate UTF-8 buffer
  // is heap-allocated and freed before the caller reads the result, so the resolved
  // path must be cloned rather than borrowed.
  it.each([
    ["http://localhost/path?query=´5&foo=bar"],
    ["http://localhost/´path?query=a"],
    ["http://localhost/´path"],
    ["https://example/´"],
    ["//example/´?q"],
  ])("Bun.resolveSync(%j)", specifier => {
    expect(Bun.resolveSync(specifier, import.meta.dir)).toBe(specifier);
  });

  it("import.meta.resolveSync", () => {
    const specifier = "http://localhost/path?query=´5&foo=bar";
    expect(import.meta.resolveSync(specifier)).toBe(specifier);
  });

  it("require with non-ASCII http specifier does not crash", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `try { require("http://localhost/path?query=´5&foo=bar"); } catch (e) { console.log("caught", e.constructor.name); }`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain("caught");
    expect(exitCode).toBe(0);
  });
});

// Stress the resolver's directory-info cache: resolve through hundreds of
// distinct package directories (each `put` hands back a slot pointer into the
// shared dir-cache that must stay valid while the cache keeps growing) plus a
// deep directory chain (the cache-miss walk stashes a parent slot pointer
// across subsequent cache insertions). A stale/corrupted slot pointer shows up
// as wrong resolution results or a crash, not a clean error.
it("resolves through many directories without corrupting the dir cache", async () => {
  const files: Record<string, string> = {};
  const N = 200;
  let imports = "";
  for (let i = 0; i < N; i++) {
    files[`node_modules/pkg-${i}/package.json`] = JSON.stringify({
      name: `pkg-${i}`,
      main: "./lib/index.js",
    });
    files[`node_modules/pkg-${i}/lib/index.js`] = `module.exports = ${i};`;
    imports += `total += require("pkg-${i}");\n`;
  }

  // Deep chain: resolving the leaf populates one cache entry per path
  // component in a single cache-miss walk, and requiring packages *from* the
  // leaf walks every parent directory back up through the now-cached entries.
  // Depth 30 keeps the absolute path well under Windows' 260-char MAX_PATH
  // even with a long CI temp-dir prefix; the cache-miss walk is exercised the
  // same at this depth.
  let deep = "deep";
  for (let d = 0; d < 30; d++) deep += `/d${d}`;
  files[`${deep}/leaf.js`] = `module.exports = require("pkg-3") + require("pkg-77");`;
  files["index.js"] = `let total = 0;\n${imports}console.log(total);\nconsole.log(require("./${deep}/leaf.js"));`;

  await using dir = tempDir("dir-cache-stress", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.js"],
    env: bunEnv,
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe(`${(N * (N - 1)) / 2}\n${3 + 77}\n`);
  expect(exitCode).toBe(0);
}, 20_000);

// ASAN builds print a warning on stderr that has nothing to do with resolution.
function stripAsanWarning(stderr: string): string {
  return stderr
    .split("\n")
    .filter(l => l.length > 0 && !l.startsWith("WARNING: ASAN interferes"))
    .join("\n");
}

async function runWildcardScript(dir: string, entry: string) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), entry],
    env: bunEnv,
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr: stripAsanWarning(stderr), exitCode };
}

// https://github.com/oven-sh/bun/issues/29679
// Packages like @modelcontextprotocol/sdk ship a wildcard `exports` entry
// whose target has no extension, e.g. `"./*": { "import": "./dist/esm/*" }`.
// Node.js requires the caller to write `pkg/foo.js` (with the extension).
// Bun probes configured extensions so `pkg/foo` resolves to `./dist/esm/foo.js`.
describe("wildcard exports with extensionless target", () => {
  function makeFixture(extra: Record<string, string> = {}) {
    return tempDir("wildcard-exports", {
      "node_modules/wildcard-pkg/package.json": JSON.stringify({
        name: "wildcard-pkg",
        type: "module",
        exports: {
          ".": "./dist/esm/index.js",
          "./exact": "./dist/esm/exact/index.js",
          "./*": {
            types: "./dist/esm/*.d.ts",
            import: "./dist/esm/*",
            require: "./dist/cjs/*",
          },
        },
      }),
      "node_modules/wildcard-pkg/dist/esm/index.js": "export const root = 'root';",
      "node_modules/wildcard-pkg/dist/esm/exact/index.js": "export const exact = 'exact';",
      "node_modules/wildcard-pkg/dist/esm/server/stdio.js": "export const stdio = 'stdio';",
      "node_modules/wildcard-pkg/dist/esm/server/http.mjs": "export const http = 'http';",
      "node_modules/wildcard-pkg/dist/cjs/server/stdio.js": "module.exports = { stdio: 'cjs-stdio' };",
      ...extra,
    });
  }

  test.concurrent("resolves import without extension to `.js`", async () => {
    using dir = makeFixture({
      "index.ts": `
        import { stdio } from "wildcard-pkg/server/stdio";
        console.log(stdio);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "stdio",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("resolves import without extension to `.mjs`", async () => {
    using dir = makeFixture({
      "index.ts": `
        import { http } from "wildcard-pkg/server/http";
        console.log(http);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "http",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("explicit `.js` extension still works", async () => {
    using dir = makeFixture({
      "index.ts": `
        import { stdio } from "wildcard-pkg/server/stdio.js";
        console.log(stdio);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "stdio",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("exact-key exports are not affected", async () => {
    using dir = makeFixture({
      "index.ts": `
        import { exact } from "wildcard-pkg/exact";
        console.log(exact);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "exact",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("truly missing subpath still errors", async () => {
    using dir = makeFixture({
      "index.ts": `
        import { nope } from "wildcard-pkg/server/does-not-exist";
        console.log(nope);
      `,
    });

    const result = await runWildcardScript(String(dir), "index.ts");
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("Cannot find module");
  });

  test.concurrent("CJS require of extensionless wildcard target also resolves", async () => {
    using dir = makeFixture({
      "index.cjs": `
        const { stdio } = require("wildcard-pkg/server/stdio");
        console.log(stdio);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.cjs")).toEqual({
      stdout: "cjs-stdio",
      stderr: "",
      exitCode: 0,
    });
  });

  // Regression guard: when the wildcard target already has an extension
  // like `"./*": "./dist/*.js"`, a missing `foo.js` must not silently
  // double-append to `foo.js.ts` / `foo.js.mjs` / etc. — the literal
  // `.js`→`.ts` TypeScript rewrite is the only fallback that should run.
  test.concurrent("explicit-extension wildcard target does not double-probe extensions", async () => {
    using dir = tempDir("wildcard-explicit-ext", {
      "node_modules/explicit-pkg/package.json": JSON.stringify({
        name: "explicit-pkg",
        type: "module",
        exports: { "./*": "./dist/*.js" },
      }),
      // A sibling that a naive extension probe would grab.
      "node_modules/explicit-pkg/dist/missing.js.mjs": "export const oops = 'nope';",
      "index.ts": `
        import { oops } from "explicit-pkg/missing";
        console.log(oops);
      `,
    });

    const result = await runWildcardScript(String(dir), "index.ts");
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("Cannot find module");
  });

  test.concurrent("resolves sibling `.js` when a same-named directory exists", async () => {
    using dir = tempDir("wildcard-dir-sibling", {
      "node_modules/dir-pkg/package.json": JSON.stringify({
        name: "dir-pkg",
        type: "module",
        exports: { "./*": "./dist/*" },
      }),
      "node_modules/dir-pkg/dist/utils/helper.js": "export const helper = 'helper';",
      "node_modules/dir-pkg/dist/utils.js": "export const utils = 'utils';",
      "index.ts": `
        import { utils } from "dir-pkg/utils";
        console.log(utils);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "utils",
      stderr: "",
      exitCode: 0,
    });
  });

  // https://github.com/oven-sh/bun/issues/6285
  // typeorm ships `"./*.js": "./*.js"` ahead of `"./*": {"require": "./*.js",
  // "import": "./*"}`. The ESM `import` condition maps `pkg/util/Foo` to
  // `./util/Foo` with no extension, which must be probed to `.js` so
  // `import "typeorm/util/StringUtils"` works the same as the CJS `require`.
  test.concurrent("resolves typeorm-style `./*` with identity `import` target", async () => {
    using dir = tempDir("wildcard-typeorm", {
      "node_modules/typeorm-like/package.json": JSON.stringify({
        name: "typeorm-like",
        main: "./index.js",
        exports: {
          ".": "./index.js",
          "./*.js": "./*.js",
          "./*": { require: "./*.js", import: "./*" },
        },
      }),
      "node_modules/typeorm-like/index.js": "module.exports = {};",
      "node_modules/typeorm-like/util/StringUtils.js":
        "module.exports.camelCase = s => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());",
      "index.ts": `
        import { camelCase } from "typeorm-like/util/StringUtils";
        console.log(camelCase("correct_output"));
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "correctOutput",
      stderr: "",
      exitCode: 0,
    });
  });
});

// https://github.com/oven-sh/bun/issues/10001
// `imports`/`exports` that point at a `.js` target should also pick up
// `.ts`/`.tsx`/`.mts` the same way Bun already does for plain file loads
// (e.g. `import './foo.js'` finds `./foo.ts`). Wildcard and exact targets
// alike, as in esbuild. A target that exists on disk is never rewritten.
describe("wildcard imports/exports with `.js` → `.ts` rewrite", () => {
  test.concurrent("package.json `imports` wildcard with `.js` target resolves `.ts` file", async () => {
    using dir = tempDir("wildcard-imports-ts", {
      "package.json": JSON.stringify({
        name: "imports-ts",
        type: "module",
        imports: {
          "#app/*": "./app/*.js",
        },
      }),
      "app/main.ts": `export const foo = "ts file";`,
      "index.ts": `
        import { foo } from "#app/main";
        console.log(foo);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "ts file",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("`.mjs` target resolves `.mts` file", async () => {
    using dir = tempDir("wildcard-mjs-mts", {
      "package.json": JSON.stringify({
        name: "mjs-pkg",
        type: "module",
        imports: {
          "#src/*": "./src/*.mjs",
        },
      }),
      "src/thing.mts": `export const thing = "mts file";`,
      "index.ts": `
        import { thing } from "#src/thing";
        console.log(thing);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "mts file",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("`.jsx` target resolves `.tsx` file", async () => {
    using dir = tempDir("wildcard-jsx-tsx", {
      "package.json": JSON.stringify({
        name: "jsx-pkg",
        type: "module",
        imports: {
          "#components/*": "./components/*.jsx",
        },
      }),
      "components/Button.tsx": `export const Button = "tsx file";`,
      "index.ts": `
        import { Button } from "#components/Button";
        console.log(Button);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "tsx file",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("self-referencing `exports` wildcard with `.js` target resolves `.ts` file", async () => {
    using dir = tempDir("wildcard-exports-self-ts", {
      "package.json": JSON.stringify({
        name: "self-pkg",
        type: "module",
        exports: {
          "./*": "./src/*.js",
        },
      }),
      "src/feature.ts": `export const feature = "ts feature";`,
      "index.ts": `
        import { feature } from "self-pkg/feature";
        console.log(feature);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "ts feature",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("actual `.js` file takes precedence over `.ts`", async () => {
    using dir = tempDir("wildcard-js-wins", {
      "package.json": JSON.stringify({
        name: "js-wins",
        type: "module",
        imports: {
          "#app/*": "./app/*.js",
        },
      }),
      "app/main.js": `export const src = "js file";`,
      "app/main.ts": `export const src = "ts file";`,
      "index.ts": `
        import { src } from "#app/main";
        console.log(src);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "js file",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("exact (non-wildcard) `.js` target is rewritten to `.ts` too", async () => {
    using dir = tempDir("exact-rewrite", {
      "package.json": JSON.stringify({
        name: "exact-pkg",
        type: "module",
        imports: { "#feature": "./src/feature.js" },
      }),
      "src/feature.ts": `export const feature = "ts feature";`,
      "index.ts": `
        import { feature } from "#feature";
        console.log(feature);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "ts feature",
      stderr: "",
      exitCode: 0,
    });
  });
});

// The TypeScript extension rewrite (`import "./x.js"` finds `x.ts`) uses the
// same table as esbuild's `rewrittenFileExtensions`, plus Bun's `.js` → `.mts`.
// It applies to relative imports and to every `exports`/`imports` target,
// exact or wildcard.
const tsExtensionRewrites: [from: string, to: string][] = [
  ["js", "ts"],
  ["js", "tsx"],
  ["jsx", "ts"],
  ["jsx", "tsx"],
  ["mjs", "mts"],
  ["cjs", "cts"],
  // Bun-specific (oven-sh/bun#12580). esbuild and tsc only try `.ts`/`.tsx` here.
  ["js", "mts"],
];

describe("TypeScript extension rewrite matrix", () => {
  test.concurrent.each(tsExtensionRewrites)("`.%s` specifier resolves a `.%s` file everywhere", async (from, to) => {
    using dir = tempDir(`ts-rewrite-${from}-${to}`, {
      "package.json": JSON.stringify({
        name: "rewrite-pkg",
        type: "module",
        exports: {
          "./exact": `./src/exports-exact.${from}`,
          "./wild/*": `./src/exports-wild/*.${from}`,
        },
        imports: {
          "#exact": `./src/imports-exact.${from}`,
          "#wild/*": `./src/imports-wild/*.${from}`,
        },
      }),
      [`src/relative.${to}`]: `export const relative = "relative.${to}";`,
      [`src/exports-exact.${to}`]: `export const exportsExact = "exports-exact.${to}";`,
      [`src/exports-wild/a.${to}`]: `export const exportsWild = "exports-wild.${to}";`,
      [`src/imports-exact.${to}`]: `export const importsExact = "imports-exact.${to}";`,
      [`src/imports-wild/a.${to}`]: `export const importsWild = "imports-wild.${to}";`,
      "src/entry.ts": `
        import { relative } from "./relative.${from}";
        import { exportsExact } from "rewrite-pkg/exact";
        import { exportsWild } from "rewrite-pkg/wild/a";
        import { importsExact } from "#exact";
        import { importsWild } from "#wild/a";
        console.log(JSON.stringify({ relative, exportsExact, exportsWild, importsExact, importsWild }));
      `,
    });

    expect(await runWildcardScript(String(dir), "src/entry.ts")).toEqual({
      stdout: JSON.stringify({
        relative: `relative.${to}`,
        exportsExact: `exports-exact.${to}`,
        exportsWild: `exports-wild.${to}`,
        importsExact: `imports-exact.${to}`,
        importsWild: `imports-wild.${to}`,
      }),
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent.each([
    ["cjs", ["ts", "tsx", "mts"]],
    ["mjs", ["ts", "tsx", "cts"]],
    ["js", ["cts"]],
  ] as [from: string, present: string[]][])("`.%s` specifier does not pick up %j files", async (from, present) => {
    using dir = tempDir(`ts-rewrite-negative-${from}`, {
      ...Object.fromEntries(present.map(ext => [`lib.${ext}`, `export const lib = "${ext}";`])),
      "entry.ts": `
          import { lib } from "./lib.${from}";
          console.log(lib);
        `,
    });

    const result = await runWildcardScript(String(dir), "entry.ts");
    expect(result.stderr).toContain(`Cannot find module './lib.${from}'`);
    expect(result.exitCode).not.toBe(0);
  });

  test.concurrent("an exact target that exists on disk is never rewritten", async () => {
    using dir = tempDir("ts-rewrite-exact-js-wins", {
      "package.json": JSON.stringify({
        name: "exact-js-wins",
        type: "module",
        exports: { "./feature": "./src/feature.js" },
        imports: { "#feature": "./src/feature.js" },
      }),
      "src/feature.js": `export const feature = "js file";`,
      "src/feature.ts": `export const feature = "ts file";`,
      "index.ts": `
        import { feature } from "exact-js-wins/feature";
        import { feature as feature2 } from "#feature";
        console.log(feature, feature2);
      `,
    });

    expect(await runWildcardScript(String(dir), "index.ts")).toEqual({
      stdout: "js file js file",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("an exact target with no extension is not probed", async () => {
    using dir = tempDir("ts-rewrite-exact-extensionless", {
      "package.json": JSON.stringify({
        name: "exact-extensionless",
        type: "module",
        imports: { "#feature": "./src/feature" },
      }),
      "src/feature.ts": `export const feature = "ts file";`,
      "index.ts": `
        import { feature } from "#feature";
        console.log(feature);
      `,
    });

    const result = await runWildcardScript(String(dir), "index.ts");
    expect(result.stderr).toContain("Cannot find");
    expect(result.exitCode).not.toBe(0);
  });

  // Inside node_modules the `.mjs` → `.mts` and `.cjs` → `.cts` rewrites are
  // off (`DISABLE_AUTO_JS_TO_TS_IN_NODE_MODULES`); `.js` → `.ts` stays on.
  test.concurrent.each([
    ["dep/c", null],
    ["dep/m", null],
    ["dep/j", "ts"],
  ] as [specifier: string, resolved: string | null][])(
    "`%s` inside node_modules resolves to %j",
    async (specifier, resolved) => {
      using dir = tempDir("ts-rewrite-node-modules-gate", {
        "node_modules/dep/package.json": JSON.stringify({
          name: "dep",
          exports: { "./c": "./c.cjs", "./m": "./m.mjs", "./j": "./j.js" },
        }),
        "node_modules/dep/c.cts": `export const c = "cts";`,
        "node_modules/dep/m.mts": `export const m = "mts";`,
        "node_modules/dep/j.ts": `export const j = "ts";`,
        "index.ts": `
          import * as dep from "${specifier}";
          console.log(Object.values(dep)[0]);
        `,
      });

      const result = await runWildcardScript(String(dir), "index.ts");
      if (resolved === null) {
        expect(result.stderr).toContain(`Cannot find module '${specifier}'`);
        expect(result.exitCode).not.toBe(0);
      } else {
        expect(result).toEqual({ stdout: resolved, stderr: "", exitCode: 0 });
      }
    },
  );
});

test.concurrent("an absolute path into node_modules prefers .js to .ts, like a relative one", async () => {
  using dir = tempDir("resolve-absolute-node-modules", {
    "node_modules/dep/index.js": `
      const { join } = require("path");
      console.log(require(join(__dirname, "a")), require(join(__dirname, "dir")));
    `,
    "node_modules/dep/a.js": `module.exports = "js";`,
    "node_modules/dep/a.ts": `module.exports = "ts";`,
    "node_modules/dep/dir/index.js": `module.exports = "js";`,
    "node_modules/dep/dir/index.ts": `module.exports = "ts";`,
    "index.cjs": `require("dep");`,
  });
  expect(await runWildcardScript(String(dir), "index.cjs")).toEqual({ stdout: "js js", stderr: "", exitCode: 0 });
});

// A tsconfig `paths` substitution that names a declaration file (`.d.ts`,
// `.d.mts`, `.d.cts`, any case) is there for type checking only. The resolver
// skips it, like esbuild does for `.d.ts`, and falls through to the next
// substitution or to node_modules.
describe("tsconfig paths skip `.d.ts` substitutions", () => {
  test.concurrent("exact, wildcard, upper-case, `.d.mts` and `.d.cts` entries fall through", async () => {
    using dir = tempDir("tsconfig-paths-dts", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          baseUrl: ".",
          paths: {
            "foo": ["./types/foo.d.ts"],
            "bar/*": ["./types/*.d.ts"],
            "upper": ["./types/upper.D.TS"],
            "upper-star/*": ["./types/*.D.TS"],
            "fallback": ["./types/fallback.d.ts", "./src/fallback.ts"],
            "esm-types": ["./types/esm-types.d.mts"],
            "cjs-types/*": ["./types/*.d.cts"],
          },
        },
      }),
      "types/foo.d.ts": `export declare const x: number;`,
      "types/lib.d.ts": `export declare const y: number;`,
      "types/upper.D.TS": `export declare const u: number;`,
      "types/up.D.TS": `export declare const v: number;`,
      "types/fallback.d.ts": `export declare const f: string;`,
      "types/esm-types.d.mts": `export declare const m: number;`,
      "types/lib.d.cts": `export declare const c: number;`,
      "src/fallback.ts": `export const f = "fallback.ts";`,
      "node_modules/foo/package.json": JSON.stringify({ name: "foo", type: "module", main: "index.js" }),
      "node_modules/foo/index.js": `export const x = 123;`,
      "node_modules/bar/package.json": JSON.stringify({ name: "bar", type: "module" }),
      "node_modules/bar/lib.js": `export const y = 456;`,
      "node_modules/upper/package.json": JSON.stringify({ name: "upper", type: "module", main: "index.js" }),
      "node_modules/upper/index.js": `export const u = 7;`,
      "node_modules/upper-star/package.json": JSON.stringify({ name: "upper-star", type: "module" }),
      "node_modules/upper-star/up.js": `export const v = 8;`,
      "node_modules/esm-types/package.json": JSON.stringify({ name: "esm-types", main: "index.mjs" }),
      "node_modules/esm-types/index.mjs": `export const m = 9;`,
      "node_modules/cjs-types/package.json": JSON.stringify({ name: "cjs-types" }),
      "node_modules/cjs-types/lib.js": `module.exports.c = 10;`,
      "entry.ts": `
        import { x } from "foo";
        import { y } from "bar/lib";
        import { u } from "upper";
        import { v } from "upper-star/up";
        import { f } from "fallback";
        import { m } from "esm-types";
        import { c } from "cjs-types/lib";
        console.log(x, y, u, v, f, m, c);
      `,
    });

    expect(await runWildcardScript(String(dir), "entry.ts")).toEqual({
      stdout: "123 456 7 8 fallback.ts 9 10",
      stderr: "",
      exitCode: 0,
    });
  });

  // Only the tsconfig text counts. A catch-all alias still resolves a specifier
  // that names a declaration file itself.
  test.concurrent("a `.d.ts` specifier through a catch-all alias still resolves", async () => {
    using dir = tempDir("tsconfig-paths-dts-specifier", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { baseUrl: ".", paths: { "@/*": ["./src/*"] } },
      }),
      "src/env.d.ts": `declare global { interface Env { FOO: string } }\nexport {};`,
      "entry.ts": `
        import "@/env.d.ts";
        console.log("ok");
      `,
    });

    expect(await runWildcardScript(String(dir), "entry.ts")).toEqual({
      stdout: "ok",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("a `.d.ts`-only alias with no real module still reports the original specifier", async () => {
    using dir = tempDir("tsconfig-paths-dts-missing", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { baseUrl: ".", paths: { "types-only": ["./types/types-only.d.ts"] } },
      }),
      "types/types-only.d.ts": `export declare const z: number;`,
      "entry.ts": `
        import { z } from "types-only";
        console.log(z);
      `,
    });

    const result = await runWildcardScript(String(dir), "entry.ts");
    expect(result.stderr).toContain(`Cannot find package 'types-only'`);
    expect(result.exitCode).not.toBe(0);
  });
});

it.skipIf(isWindows)("runs a script from a working directory nested 256 directories deep", async () => {
  using dir = tempDir("resolver-deep-cwd", { ".keep": "" });
  const base = realpathSync(String(dir));
  const depth = 256 - base.split("/").filter(part => part.length > 0).length;
  let leaf = base;
  for (let d = 0; d < depth; d++) leaf = join(leaf, "d");
  mkdirSync(leaf, { recursive: true });
  writeFileSync(join(leaf, "index.js"), `console.log("deep-cwd-ok");`);

  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.js"],
    env: bunEnv,
    cwd: leaf,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("deep-cwd-ok\n");
  expect(exitCode).toBe(0);
});

it.skipIf(isWindows)("reports a resolution error for an absolute specifier of the maximum path length", async () => {
  using dir = tempDir("resolver-max-length-specifier", {
    "package.json": JSON.stringify({ name: "host" }),
  });
  const maxPathBytes = isMacOS ? 1024 : 4096;
  const prefix = "/no-such-directory/";
  const specifier = prefix + Buffer.alloc(maxPathBytes - prefix.length, "a").toString();
  expect(specifier.length).toBe(maxPathBytes);

  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `try { Bun.resolveSync(${JSON.stringify(specifier)}, process.cwd()); console.log("resolved"); } catch (e) { console.log(e.name, e.code); }`,
    ],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("ResolveMessage ERR_MODULE_NOT_FOUND\n");
  expect(exitCode).toBe(0);
});

it.skipIf(isWindows)("does not find a file whose folder fits a path buffer and whose own path does not", async () => {
  using dir = tempDir("resolver-deep-folder", {});
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const fs = require("fs");
      fs.mkdirSync("pages");
      process.chdir("pages");
      const root = process.cwd();
      let folder = root;
      for (let rest = ${isMacOS ? 1024 : 4096} - 4 - root.length; rest > 0; ) {
        const name = Buffer.alloc((rest > 201 ? 100 : rest) - 1, "d").toString();
        fs.mkdirSync(name);
        process.chdir(name);
        folder += "/" + name;
        rest -= name.length + 1;
      }
      fs.writeFileSync("index.js", "");
      for (const load of [
        () => require(folder + "/index.js"),
        () => require(folder),
        () => new Bun.FileSystemRouter({ dir: root, style: "nextjs" }),
      ]) {
        try { load(); console.log("loaded"); } catch (e) { console.log(e.code ?? e.message.slice(e.message.lastIndexOf(": ") + 2)); }
      }`,
    ],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("MODULE_NOT_FOUND\nMODULE_NOT_FOUND\nthe path is too long (ENAMETOOLONG)\n");
  expect(exitCode).toBe(0);
});

// https://github.com/oven-sh/bun/issues/36968
describe.concurrent("dot specifiers resolve to the directory index, not a sibling file", () => {
  const conflictFixture = {
    "lib.ts": `export const fromSibling = "sibling";`,
    "lib/index.ts": `export const fromIndex = "index";`,
  };

  it.each([".", "./", "./."])("import %j from lib/run.ts ignores sibling lib.ts", async (specifier: string) => {
    using dir = tempDir("resolve-dot-dir", {
      ...conflictFixture,
      "lib/run.ts": `import { fromIndex } from ${JSON.stringify(specifier)}; console.log(fromIndex);`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "lib/run.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("index\n");
    expect(exitCode).toBe(0);
  });

  it('require(".") ignores sibling lib.cjs', async () => {
    using dir = tempDir("resolve-dot-dir-cjs", {
      "lib.cjs": `module.exports = { which: "sibling" };`,
      "lib/index.cjs": `module.exports = { which: "index" };`,
      "lib/run.cjs": `console.log(require(".").which);`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "lib/run.cjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("index\n");
    expect(exitCode).toBe(0);
  });

  it.each(["..", "./.."])("import %j ignores a sibling of the parent directory", async (specifier: string) => {
    using dir = tempDir("resolve-dotdot-dir", {
      ...conflictFixture,
      "lib/sub/run.ts": `import { fromIndex } from ${JSON.stringify(specifier)}; console.log(fromIndex);`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "lib/sub/run.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("index\n");
    expect(exitCode).toBe(0);
  });

  it('"." resolves via package.json main when there is no index', async () => {
    using dir = tempDir("resolve-dot-pkg-main", {
      "lib.ts": `export const fromSibling = "sibling";`,
      "lib/package.json": JSON.stringify({ name: "lib", main: "./entry.ts" }),
      "lib/entry.ts": `export const fromMain = "main";`,
      "lib/run.ts": `import { fromMain } from "."; console.log(fromMain);`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "lib/run.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("main\n");
    expect(exitCode).toBe(0);
  });

  it('"../lib" (no dot segment) still prefers the sibling file over the directory', async () => {
    using dir = tempDir("resolve-trailing-dot-file", {
      ...conflictFixture,
      "lib/run.ts": `import { fromSibling } from "../lib"; console.log(fromSibling);`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "lib/run.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("sibling\n");
    expect(exitCode).toBe(0);
  });

  it('"." marked external via an absolute --external path stays external', async () => {
    using dir = tempDir("resolve-dot-external", {
      ...conflictFixture,
      "lib/run.ts": `import { fromIndex } from "."; console.log(fromIndex);`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "lib/run.ts", "--external", join(String(dir), "lib")],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain('from "."');
    expect(exitCode).toBe(0);
  });

  it('absolute specifier containing ".." and ending in "/." resolves the directory index', async () => {
    using dir = tempDir("resolve-abs-dot-dir", conflictFixture);
    const specifier = `${String(dir)}/sub/../lib/.`;
    writeFileSync(
      join(String(dir), "lib", "run.ts"),
      `import { fromIndex } from ${JSON.stringify(specifier)}; console.log(fromIndex);`,
    );
    await using proc = Bun.spawn({
      cmd: [bunExe(), "lib/run.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("index\n");
    expect(exitCode).toBe(0);
  });

  it('".." segments that reach the filesystem root are a resolve error in a browser build', async () => {
    // More ".." segments than any temp directory is deep, so the specifier names the root on every platform.
    const specifier = Buffer.alloc(64 * 3, "../").toString() + "..";
    using dir = tempDir("resolve-dotdot-root", {
      "run.ts": `import ${JSON.stringify(specifier)};`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "run.ts", "--target=browser"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(`error: Could not resolve: ${JSON.stringify(specifier)}`);
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);
  });
});

// On Windows these are not how the resolver spells the path, and it was asked again about its own spelling.
test.concurrent.each(["import", "require"])(
  "%s() of a file written after its directory was read, by an absolute path with forward slashes",
  async load => {
    using dir = tempDir("resolve-written-later", {
      "src/entry.mjs": `
        import { writeFileSync } from "node:fs";
        import { basename, dirname, join } from "node:path";
        writeFileSync(join(import.meta.dir, "later.mjs"), "export default import.meta.path;");
        const root = dirname(import.meta.dir);
        for (const path of [root + "/src/later.mjs", (root + "/src/later.mjs").replaceAll("\\\\", "/")])
          console.log(basename((await ${load}(path)).default));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "src/entry.mjs"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "later.mjs\nlater.mjs\n", stderr: "", exitCode: 0 });
  },
);

describe.concurrent.skipIf(isWindows).each(["a\\b", "a\\"])("in a directory named %s", name => {
  async function run(files: Record<string, string>, ...args: string[]) {
    using dir = tempDir("resolve-backslash", { "up.cjs": `module.exports = "up";`, [name]: files });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      cwd: join(String(dir), name),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(readdirSync(String(dir)).sort()).toEqual([name, "up.cjs"]);
    return { stdout: stdout.replaceAll(join(String(dir), name), "<dir>"), stderr, exitCode };
  }

  const project = {
    "package.json": JSON.stringify({ imports: { "#x": "./lib/x.js" }, scripts: { where: "pwd" } }),
    "tsconfig.json": JSON.stringify({ extends: "./config/base.json" }),
    "config/base.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["../lib/*"] } } }),
    "lib/x.js": `export default "x";`,
    "lib/index.cjs": `module.exports = __filename;`,
    "node_modules/main/package.json": JSON.stringify({ name: "main", main: "lib/main.js" }),
    "node_modules/main/lib/main.js": `module.exports = "main";`,
    "node_modules/exports/package.json": JSON.stringify({ name: "exports", exports: { "./sub": "./dist/sub.mjs" } }),
    "node_modules/exports/dist/sub.mjs": `export default "exports";`,
    "index.ts": `
      import relative from "./lib/x";
      import imports from "#x";
      import paths from "@/x";
      import up from "../up.cjs";
      import main from "main";
      import exports from "exports/sub";
      console.log(relative, imports, paths, up, main, exports);
    `,
  };

  test.each(["index.ts", "run ./index.ts", "."])("bun %s", async args => {
    expect(await run(project, ...args.split(" "))).toEqual({
      stdout: "x x x up main exports\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each(["system", "bun"])("bun run --shell=%s", async shell => {
    expect(await run(project, "run", "--silent", `--shell=${shell}`, "where")).toEqual({
      stdout: "<dir>\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("resolves a file created after the directory was cached", async () => {
    const entry = `
      await Bun.write(import.meta.dir + "/late.cjs", "module.exports = 1");
      console.log(require(import.meta.dir + "/late.cjs"));
      await Bun.write(import.meta.dir + "/worker.js", "console.log(2)");
      new Worker(import.meta.dir + "/worker.js");
    `;
    expect(await run({ "entry.ts": entry }, "entry.ts")).toEqual({ stdout: "1\n2\n", stderr: "", exitCode: 0 });
  });

  test("cwd, import.meta.path, Bun.main and __filename keep the backslash", async () => {
    const entry = `
      process.chdir("lib");
      process.chdir("..");
      console.log(process.cwd());
      console.log(import.meta.path, Bun.main, require("./lib/index.cjs"), require.resolve("main"));
      console.log((await import(import.meta.dir + "/config/../lib/x")).default);
      console.log((await import(new URL("./lib/x.js", import.meta.url).href)).default);
    `;
    expect(await run({ ...project, "entry.ts": entry }, "entry.ts")).toEqual({
      stdout: "<dir>\n<dir>/entry.ts <dir>/entry.ts <dir>/lib/index.cjs <dir>/node_modules/main/lib/main.js\nx\nx\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("backslashes in import specifiers, main and tsconfig paths are separators", async () => {
    const files = {
      ...project,
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["${configDir}\\lib\\*"] } } }),
      "node_modules/main/package.json": JSON.stringify({ name: "main", main: "lib\\main.js" }),
      "entry.ts": String.raw`
        console.log(require.resolve("@/x"), require.resolve("main"));
        console.log(Bun.resolveSync("./lib\\x", __dirname), Bun.resolveSync("main/lib\\main", __dirname));
        for (const bare of [".\\lib\\x", "..\\up.cjs"])
          try {
            console.log(require.resolve(bare));
          } catch (error) {
            console.log(error.code);
          }
      `,
    };
    expect(await run(files, "entry.ts")).toEqual({
      stdout: [
        "<dir>/lib/x.js <dir>/node_modules/main/lib/main.js",
        "<dir>/lib/x.js <dir>/node_modules/main/lib/main.js",
        "MODULE_NOT_FOUND",
        "MODULE_NOT_FOUND\n",
      ].join("\n"),
      stderr: "",
      exitCode: 0,
    });
  });

  test("backslashes in absolute paths are part of a name", async () => {
    const files = {
      ...project,
      "pages/index.js": "",
      "entry.ts": String.raw`
        for (const resolve of [
          () => require.resolve(import.meta.dir + "\\lib\\x"),
          () => require.resolve(import.meta.dir + "/pages\\..\\lib/x"),
          () => Bun.resolveSync("./lib/x", import.meta.dir + "\\"),
          () => new Bun.FileSystemRouter({ style: "nextjs", dir: import.meta.dir + "\\pages" }).routes["/"],
        ]) {
          try {
            console.log(resolve());
          } catch {
            console.log("not found");
          }
        }
      `,
    };
    expect(await run(files, "entry.ts")).toEqual({
      stdout: "not found\nnot found\nnot found\nnot found\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("a file with a backslash in its own name", async () => {
    const files = {
      "lib/x.cjs": `module.exports = "separator";`,
      "lib\\x.cjs": `module.exports = "literal";`,
      "d/e\\..\\..\\lib\\x.cjs": `module.exports = "literal";`,
      "entry.ts": String.raw`
        require("fs").symlinkSync(".", "link");
        for (const path of ["/lib\\x.cjs", "/link/lib\\x.cjs", "/d/e\\..\\..\\lib\\x.cjs"])
          console.log((await import(import.meta.dir + path)).default, require("." + path));
      `,
    };
    expect(await run(files, "entry.ts")).toEqual({
      stdout: "literal literal\nliteral literal\nliteral literal\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("resolves after process.chdir() out of it", async () => {
    const entry = `process.chdir(".."); console.log(require("./lib/index.cjs"), (await import("@/x")).default);`;
    expect(await run({ ...project, "entry.ts": entry }, "entry.ts")).toEqual({
      stdout: "<dir>/lib/index.cjs x\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("Bun.build({ files })", async () => {
    const entry = `
      const { outputs } = await Bun.build({
        entrypoints: ["./disk.js"],
        files: {
          [process.cwd() + "/a.js"]: "import './lib/b.js'",
          [process.cwd() + "/lib/b.js"]: "import x from './x.js'; console.log(x)",
        },
      });
      eval(await outputs[0].text());
    `;
    expect(await run({ ...project, "entry.ts": entry, "disk.js": `import "./a.js";` }, "entry.ts")).toEqual({
      stdout: "x\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("bun build --no-bundle with an absolute entry point in HOME", async () => {
    using dir = tempDir("resolve-backslash-no-bundle", { [name]: { "x.js": "console.log(1);" }, app: {} });
    const HOME = join(String(dir), name);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", join(HOME, "x.js")],
      cwd: join(String(dir), "app"),
      env: { ...bunEnv, HOME },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "console.log(1);\n", stderr: "", exitCode: 0 });
  });

  test("resolves after process.chdir() into it and back", async () => {
    using dir = tempDir("resolve-backslash-chdir", {
      [name]: { "lazy.cjs": `module.exports = () => require("./x.cjs");`, "x.cjs": `module.exports = "there";` },
      [`${name.replace("\\", "/")}/x.cjs`]: `module.exports = "elsewhere";`,
      "entry.cjs": `
        process.chdir(${JSON.stringify(name)});
        const lazy = require(process.cwd() + "/lazy.cjs");
        process.chdir(__dirname);
        console.log(lazy());
      `,
    });
    expect(await bunRun(join(String(dir), "entry.cjs"))).toSpawn("there");
  });

  test.each(["home", "scratch"])("runs from another cwd when HOME has the same name (%s)", async parent => {
    using dir = tempDir("resolve-backslash-home", {
      home: { [name]: project },
      scratch: { [name]: project },
      [`${parent}/up.cjs`]: `module.exports = "up";`,
    });
    const HOME = join(String(dir), "home", name);
    expect(await bunRun([join(String(dir), parent, name, "index.ts")], { HOME })).toSpawn("x x x up main exports");
  });

  test("macros", async () => {
    const files = {
      "macro.ts": `export const value = () => "inlined";`,
      "entry.ts": `import { value } from "./macro.ts" with { type: "macro" }; console.log(value());`,
    };
    expect(await run(files, "entry.ts")).toEqual({
      stdout: expect.stringMatching(/^inlined$/m),
      stderr: "",
      exitCode: 0,
    });
  });

  test("Bun.build", async () => {
    const build = `
      const { outputs } = await Bun.build({ entrypoints: ["./index.ts"], outdir: "out", sourcemap: "linked" });
      console.log(outputs.map(output => output.path).join());
      console.log((await outputs[0].text()).match(/^\\/\\/ .*/gm).join());
      console.log((await outputs[1].json()).sources.join());
      await import("./out/index.js");
    `;
    expect(await run({ ...project, "build.ts": build }, "build.ts")).toEqual({
      stdout: [
        "<dir>/out/index.js,<dir>/out/index.js.map",
        "// ../up.cjs,// node_modules/main/lib/main.js,// lib/x.js,// index.ts,// node_modules/exports/dist/sub.mjs,// index.ts",
        "../../up.cjs,../node_modules/main/lib/main.js,../lib/x.js,../index.ts,../node_modules/exports/dist/sub.mjs",
        "x x x up main exports\n",
      ].join("\n"),
      stderr: "",
      exitCode: 0,
    });
  });

  test("bun test", async () => {
    const files = {
      ...project,
      "test/a.test.ts": `import x from "@/x"; test("runs", () => console.log(x));`,
    };
    const { stdout, stderr, exitCode } = await run(files, "test");
    expect(stdout).toEndWith("\nx\n");
    expect(stderr).toContain("test/a.test.ts:\n(pass) runs");
    expect(stderr).toContain("Ran 1 test across 1 file.");
    expect(exitCode).toBe(0);
  });
});

test.concurrent.skipIf(isWindows)('require() with a backslash does not get past "exports"', async () => {
  using dir = tempDir("resolve-backslash-exports", {
    "node_modules/pk/package.json": JSON.stringify({ name: "pk", exports: { ".": "./index.js" } }),
    "node_modules/pk/index.js": `module.exports = "index";`,
    "node_modules/pk/secret.js": `module.exports = "secret";`,
    "entry.cjs": String.raw`
      for (const specifier of ["pk/secret.js", "pk\\secret.js", "pk\\.\\secret.js"]) {
        try {
          require(specifier);
          console.log("loaded");
        } catch {
          console.log("refused");
        }
      }
    `,
  });
  expect(await bunRun(join(String(dir), "entry.cjs"))).toSpawn("refused\nrefused\nrefused");
});

// What Node does, and TypeScript for `paths` and `baseUrl`. Node refuses to import `plain\a.js`. An absolute specifier is a path in Bun.
describe.concurrent.skipIf(isWindows)("a backslash in a specifier", () => {
  const rows = [
    // specifier, the file if `\` is `/`, the file if it is part of a name, import, require
    ["./a\\b.js", "a/b.js", "a\\b.js", "separator", "literal"],
    ["./a\\..\\c.js", "c.js", "a\\..\\c.js", "separator", "literal"],
    ["<dir>/a\\b.js", "a/b.js", "a\\b.js", "literal", "literal"],
    ["plain/a\\b.js", "node_modules/plain/a/b.js", "node_modules/plain/a\\b.js", "separator", "literal"],
    ["plain\\a.js", "node_modules/plain/a.js", "node_modules/plain\\a.js", "separator", "literal"],
    ["@s/p\\a.js", "node_modules/@s/p/a.js", "node_modules/@s/p\\a.js", "separator", "literal"],
    ["ex/exact\\key", "node_modules/ex/exact/key.js", "node_modules/ex/exact\\key.js", undefined, undefined],
    ["ex/f/a\\b", "node_modules/ex/f/a/b.js", "node_modules/ex/f/a\\b.js", "separator", "separator"],
    ["#l/a\\b", "l/a/b.js", "l/a\\b.js", "separator", "separator"],
    ["#p/a\\b", "node_modules/plain/a/b.js", "node_modules/plain/a\\b.js", "separator", "separator"],
    ["@/a\\b.js", "src/a/b.js", "src/a\\b.js", "separator", "separator"],
    ["base\\b.js", "src/base/b.js", "src/base\\b.js", "separator", "separator"],
  ] as const;

  test.each(["separator", "literal", "both"])("with these files: %s", async present => {
    const app: DirectoryTree = {
      "package.json": JSON.stringify({ imports: { "#l/*": "./l/*.js", "#p/*": "plain/*.js" } }),
      "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: "./src", paths: { "@/*": ["./*"] } } }),
      "node_modules/ex/package.json": JSON.stringify({
        exports: { "./exact/key": "./exact/key.js", "./f/*": "./f/*.js" },
      }),
      "entry.js": ({ root }) =>
        rows
          .map(([written]) => JSON.stringify(written.replace("<dir>", root)))
          .map(
            specifier => `
              console.log((await import(${specifier}).catch(() => {}))?.default);
              try { console.log(require(${specifier})); } catch { console.log(undefined); }`,
          )
          .join(""),
    };
    for (const [, separator, literal] of rows) {
      if (present !== "literal") app[separator] = `module.exports = "separator";`;
      if (present !== "separator") app[literal] = `module.exports = "literal";`;
    }
    using dir = tempDir("resolve-backslash-specifier", { app });
    const [entry, bundle] = [join(String(dir), "app", "entry.js"), join(String(dir), "bundle.js")];
    const loaded = async (file: string) => {
      const { stdout, stderr, exitCode } = await bunRun(["--no-install", file]);
      const lines = stdout.split("\n");
      return { rows: rows.map(([specifier]) => [specifier, ...lines.splice(0, 2)]), stderr, exitCode };
    };
    const expected = {
      rows: rows.map(([specifier, , , ...files]) => [
        specifier,
        ...files.map(file => String(present === "both" || present === file ? file : undefined)),
      ]),
      stderr: "",
      exitCode: 0,
    };

    expect(await loaded(entry)).toEqual(expected);
    expect(await bunRun(["build", "--target=bun", "--outfile", bundle, entry])).toMatchObject({ exitCode: 0 });
    rmSync(join(String(dir), "app"), { recursive: true });
    expect(await loaded(bundle)).toEqual(expected);
  });

  test.each(["--preload", "--import"])("%s is an import", async flag => {
    using dir = tempDir("resolve-backslash-preload", {
      "a\\b/c\\d.js": `console.log("literal");`,
      "a\\b/c/d.js": `console.log("separator");`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), flag, "./c\\d.js", "-e", "0"],
      cwd: join(String(dir), "a\\b"),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "separator\n", stderr: "", exitCode: 0 });
  });
});

test.concurrent.each(["require", "import"])('%s() of a path that "imports" writes with backslashes', async load => {
  using dir = tempDir("resolve-backslash-imports", {
    "package.json": JSON.stringify({
      imports: {
        "#file": "plain/a\\b.js",
        "#pattern/*": "plain\\a\\*.js",
        "#scoped": "@scope\\pk",
        "#util": ".\\util",
        "#here": ".\\src\\here.js",
        "#here/*": ".\\src\\*.js",
        "#alias": "@/u\\x.js",
        "#exported/*": "*\\index.js",
      },
    }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { baseUrl: ".", paths: { "src/*": ["aliased/*"], "@/*": ["aliased/*"] } },
    }),
    "util.js": `module.exports = "util";`,
    "src/here.js": `module.exports = "here";`,
    "aliased/here.js": `module.exports = "aliased";`,
    "aliased/u/x.js": `module.exports = "alias";`,
    "node_modules/ex/package.json": JSON.stringify({ name: "ex", exports: { "./*": "./dist/*" } }),
    "node_modules/ex/dist/a/index.js": `module.exports = "exported";`,
    "node_modules/plain/a/b.js": `module.exports = "plain";`,
    "node_modules/@scope/pk/package.json": JSON.stringify({ name: "@scope/pk", main: "main.js" }),
    "node_modules/@scope/pk/main.js": `module.exports = "scoped";`,
    "entry.cjs": `
      (async () => {
        for (const specifier of ["#file", "#pattern/b", "#scoped", "#util", "#here", "#here/here", "#alias", "#exported/ex/a"]) {
          const loaded = await ${load}(specifier);
          console.log(loaded.default ?? loaded);
        }
      })();
    `,
  });
  expect(await bunRun(join(String(dir), "entry.cjs"))).toSpawn(
    "plain\nplain\nscoped\nutil\nhere\nhere\nalias\nexported",
  );
});

test.concurrent.each([
  ["#a", ".\\src\\a.js", "#a"],
  ["#a", "src\\a.js", "#a"],
  ["#a", "@src\\a", "#a"],
  ["#a", "x/../src\\a.js", "#a"],
  ["#a/*", "*", "#a/src\\a.js"],
])('auto-install does not ask for what "imports" makes of %s: %s', async (key, target, specifier) => {
  const requests: string[] = [];
  using registry = Bun.serve({
    port: 0,
    fetch(request) {
      requests.push(new URL(request.url).pathname);
      return new Response(null, { status: 404 });
    },
  });
  using dir = autoInstallTempDir("resolve-backslash-imports-install", {
    "package.json": JSON.stringify({ imports: { [key]: target } }),
    "entry.js": `await import(${JSON.stringify(specifier)}).catch(() => console.log("not found"));`,
  });
  const env = { BUN_CONFIG_REGISTRY: registry.url.href, BUN_INSTALL_CACHE_DIR: join(String(dir), ".cache") };
  expect(await bunRun(join(String(dir), "entry.js"), env)).toSpawn("not found");
  expect(requests).toEqual([]);
});

test.concurrent.each([
  [".\\src", "lib/sub/mod", "local"],
  ["src\\", "lib/sub/mod", "local"],
  ["<dir>\\src", "lib/sub/mod", "local"],
  ["./src", "lib/sub\\mod", isWindows ? "local" : "not found"],
])("auto-install does not ask for what NODE_PATH=%s has: %s", async (NODE_PATH, specifier, expected) => {
  const requests: string[] = [];
  using registry = Bun.serve({
    port: 0,
    fetch(request) {
      requests.push(new URL(request.url).pathname);
      return new Response(null, { status: 404 });
    },
  });
  using dir = autoInstallTempDir("resolve-backslash-node-path", {
    "src/lib/sub/mod.js": `module.exports = "local";`,
    "entry.js": `try { console.log(require(${JSON.stringify(specifier)})); } catch { console.log("not found"); }`,
  });
  const result = await bunRun(join(String(dir), "entry.js"), {
    BUN_CONFIG_REGISTRY: registry.url.href,
    BUN_INSTALL_CACHE_DIR: join(String(dir), ".cache"),
    NODE_PATH: NODE_PATH.replace("<dir>", () => String(dir)),
  });
  expect(result).toSpawn(expected);
  expect(requests).toEqual([]);
});

test.concurrent.skipIf(isWindows).each([
  ["bun a\\b.js", ["a\\b.js"]],
  ["bun run ./a\\b.js", ["run", "./a\\b.js"]],
  ["bun .\\f.js", [".\\f.js"]],
  ["new Worker()", ["-e", String.raw`new Worker("./a\\b.js")`]],
  ["createRequire()", ["-e", String.raw`require("module").createRequire(process.cwd() + "/c\\d/x.js")("./e.js")`]],
  ["NODE_PATH", ["-e", `require("e.js")`]],
])("a backslash is part of a name: %s", async (_, args) => {
  using dir = tempDir("resolve-backslash-name", {
    "a\\b.js": `console.log("literal");`,
    "a/b.js": `console.log("separator");`,
    "c\\d/e.js": `console.log("literal");`,
    "c/d/e.js": `console.log("separator");`,
    ".\\f.js": `console.log("literal");`,
    "f.js": `console.log("separator");`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    cwd: String(dir),
    env: { ...bunEnv, NODE_PATH: join(String(dir), "c\\d") },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "literal\n", stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(isWindows).each([{ baseUrl: "." }, { paths: { "*": ["./*"] } }])(
  "a backslash is part of the name of an entry point that goes through %j",
  async compilerOptions => {
    using dir = tempDir("resolve-backslash-entry-point", {
      "tsconfig.json": JSON.stringify({ compilerOptions }),
      "a\\b.js": `console.log("literal");`,
      "a/b.js": `console.log("separator");`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--minify", "a\\b.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: `console.log("literal");\n`, stderr: "", exitCode: 0 });
  },
);

test.concurrent("an import that starts with ..\\ finds the file in the parent directory", async () => {
  using dir = tempDir("resolve-backslash-parent", {
    "node_modules/.keep": "",
    "lib/y.js": `export default "y";`,
    "src/entry.js": String.raw`import y from "..\\lib\\y.js"; console.log(y);`,
  });
  expect(await bunRun(join(String(dir), "src", "entry.js"))).toSpawn("y");
});

test.concurrent.skipIf(isWindows).each([
  [{ compilerOptions: { baseUrl: "./src/", paths: { "@": [""] } } }, "index"],
  [{ extends: "./base.json/", compilerOptions: { baseUrl: "./fallback" } }, "fallback"],
])("tsconfig.json %j", async (tsconfig, expected) => {
  using dir = tempDir("resolve-tsconfig-spelling", {
    "tsconfig.json": JSON.stringify(tsconfig),
    "base.json": JSON.stringify({ compilerOptions: { paths: { "@": ["./src.js"] } } }),
    "src.js": `export default "sibling";`,
    "src/index.js": `export default "index";`,
    "fallback/@.js": `export default "fallback";`,
    "fallback/src.js": `export default "extended";`,
    "entry.js": `import which from "@"; console.log(which);`,
  });
  expect(await bunRun(join(String(dir), "entry.js"))).toSpawn(expected);
});

test.concurrent.each([
  ["tsconfig.json", { compilerOptions: { baseUrl: "<dir>\\src" } }],
  ["tsconfig.json", { compilerOptions: { paths: { which: ["<dir>\\src\\which.js"] } } }],
  ["tsconfig.json", { compilerOptions: { paths: { "*": ["<dir>\\src\\*"] } } }],
  ["tsconfig.json", { extends: "<dir>\\src\\base.json" }],
  ["package.json", { browser: { which: "<dir>\\src\\which.js" } }],
  ["package.json", { browser: { "./node_modules/which/index.js": "<dir>\\src\\which.js" } }],
  ["node_modules/which/package.json", { main: "<dir>\\src\\which.js" }],
])("a backslash separates behind an absolute path in %s: %j", async (file, contents) => {
  using dir = tempDir("resolve-config-absolute-backslash", {
    "src/base.json": JSON.stringify({ compilerOptions: { baseUrl: "." } }),
    "src/which.js": `export default "local";`,
    "node_modules/which/index.js": `export default "installed";`,
    "entry.js": `import which from "which"; console.log(which);`,
  });
  const text = JSON.stringify(contents).replace("<dir>", () => JSON.stringify(String(dir)).slice(1, -1));
  await Bun.write(join(String(dir), file), text);
  const { outputs } = await Bun.build({ entrypoints: [join(String(dir), "entry.js")], minify: true });
  expect(await outputs[0].text()).toContain(`"local"`);
});

test.concurrent.each([
  { extends: "<dir>\\src\\base.json" },
  { compilerOptions: { baseUrl: "<dir>\\src" } },
  { compilerOptions: { paths: { which: ["<dir>\\src\\which.js"] } } },
  { compilerOptions: { paths: { "*": ["<dir>\\src\\*"] } } },
  { compilerOptions: { baseUrl: ".", paths: { "w*": ["<dir>\\src\\which.js"] } } },
])("a leading backslash is the root in tsconfig.json: %j", async tsconfig => {
  using dir = tempDir("resolve-tsconfig-leading-backslash", {
    "src/base.json": JSON.stringify({ compilerOptions: { paths: { which: ["./which.js"] } } }),
    "src/which.js": `export default "local";`,
    "node_modules/which/index.js": `export default "installed";`,
    "entry.js": `import which from "which"; console.log(which);`,
  });
  const rooted = JSON.stringify(String(dir).replaceAll("/", "\\")).slice(1, -1);
  await Bun.write(
    join(String(dir), "tsconfig.json"),
    JSON.stringify(tsconfig).replace("<dir>", () => rooted),
  );
  expect(await bunRun(join(String(dir), "entry.js"))).toSpawn("local");
});

test.concurrent.each([
  ["pkg\\jsx", "node_modules/pkg/jsx"],
  [".\\lib\\jsx", "lib/jsx"],
  ["key\\jsx", "aliased"],
])("jsxImportSource %s is %s", async (jsxImportSource, folder) => {
  const paths = { "key\\jsx/*": ["./aliased/*"] };
  using dir = tempDir("resolve-tsconfig-jsx-import-source", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource, paths } }),
    [`${folder}/jsx-runtime.js`]: `export const jsx = () => "jsx";`,
    "entry.jsx": `console.log(<a />);`,
  });
  expect(await bunRun(join(String(dir), "entry.jsx"))).toSpawn("jsx");
});

test.concurrent.each([
  ["bunfig.toml", String.raw`preload = ['lib\pre.js']`],
  ["bunfig.toml", String.raw`jsxImportSource = 'lib\jsx'`],
  ["tsconfig.json", JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@lib\\jsx" } })],
])("auto-install does not ask for what %s names with %s", async (file, text) => {
  const requests: string[] = [];
  using registry = Bun.serve({
    port: 0,
    fetch(request) {
      requests.push(new URL(request.url).pathname);
      return new Response(null, { status: 404 });
    },
  });
  using dir = autoInstallTempDir("resolve-backslash-config-install", {
    [file]: text,
    "entry.jsx": `console.log(<a />);`,
  });
  const env = { BUN_CONFIG_REGISTRY: registry.url.href, BUN_INSTALL_CACHE_DIR: join(String(dir), ".cache") };
  const { exitCode } = await bunRun(join(String(dir), "entry.jsx"), env);
  expect({ requests, exitCode }).toEqual({ requests: [], exitCode: 1 });
});

// A build with assertions refuses an empty `baseUrl`.
test.concurrent.skipIf(isDebug || isASAN)("an empty baseUrl is the directory of tsconfig.json", async () => {
  using dir = tempDir("resolve-tsconfig-empty-base-url", {
    "src.js": `export default "sibling";`,
    "src/tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: "", paths: { "@": [""] } } }),
    "src/index.js": `export default "index";`,
    "src/entry.js": `import which from "@"; console.log(which);`,
  });
  expect(await bunRun(join(String(dir), "src", "entry.js"))).toSpawn("index");
});

test.concurrent('an alias to a package with "extends" in its tsconfig.json loads "main"', async () => {
  using dir = tempDir("resolve-tsconfig-alias-extends", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { lib: ["./packages/lib"] } } }),
    "base.json": "{}",
    "packages/lib/tsconfig.json": JSON.stringify({ extends: "../../base.json" }),
    "packages/lib/package.json": JSON.stringify({ name: "lib", main: "dist/index.js" }),
    "packages/lib/index.ts": `export default "index";`,
    "packages/lib/dist/index.js": `export default "main";`,
    "other.js": `export { default } from "lib";`,
    "entry.js": `import first from "lib"; import second from "./other.js"; console.log(first, second);`,
  });
  expect(await bunRun(join(String(dir), "entry.js"))).toSpawn("main main");
});

test.skipIf(!isWindows)("resolving a missing name below a device path creates nothing", () => {
  using dir = tempDir("resolve-device-path", { "a.js": "" });
  expect(() => require.resolve(`\\\\.\\${dir}\\missing`)).toThrow(
    expect.objectContaining({ code: "MODULE_NOT_FOUND" }),
  );
  expect(require.resolve(`\\\\.\\${dir}\\a`)).toEndWith("\\a.js");
  expect(readdirSync(String(dir))).toEqual(["a.js"]);
});

test.concurrent.each(["/./", "//"])("finds a worker that is created later and written with %s", async separator => {
  using dir = tempDir("resolve-worker-spelling", {
    "w/old.js": `postMessage("old");`,
    "entry.js": `
      const start = name =>
        new Promise((resolve, reject) => {
          const worker = new Worker(import.meta.dir + ${JSON.stringify(separator)} + "w/" + name);
          worker.onmessage = event => resolve(event.data);
          worker.onerror = event => reject(event.message);
        });
      console.log(await start("old.js"));
      await Bun.write(import.meta.dir + "/w/new.js", 'postMessage("new");');
      console.log(await start("new.js"));
      process.exit(0);
    `,
  });
  expect(await bunRun(join(String(dir), "entry.js"))).toSpawn("old\nnew");
});

test.concurrent(
  "finds a worker in a directory that is created later and written with a separator at the end",
  async () => {
    using dir = tempDir("resolve-worker-directory", {
      "entry.js": `
      const directory = require("path").join(import.meta.dir, "w/");
      const start = () =>
        new Promise(resolve => {
          const worker = new Worker(directory);
          worker.onmessage = event => resolve(event.data);
          worker.onerror = () => resolve("missing");
        });
      console.log(await start());
      await Bun.write(directory + "index.js", 'postMessage("found");');
      console.log(await start());
      process.exit(0);
    `,
    });
    expect(await bunRun(join(String(dir), "entry.js"))).toSpawn("missing\nfound");
  },
);

test("workers concurrently resolve the same files through a symlinked directory", async () => {
  const symlinkCount = isDebug || isASAN ? 5 : 150;
  const fileCount = 200;
  using dir = tempDir("resolve-workers-symlink", {
    ...Object.fromEntries(Array.from({ length: fileCount }, (_, file) => [`real/${file}.js`, ""])),
    "entry.cjs": `
      const { Worker, isMainThread, workerData } = require("node:worker_threads");
      const workerCount = 4;
      if (isMainThread) {
        const arrivals = new SharedArrayBuffer(4);
        for (let i = 0; i < workerCount; i++) new Worker(__filename, { workerData: arrivals });
        process.on("exit", () => console.log(new Int32Array(arrivals)[0] / workerCount));
      } else {
        const arrivals = new Int32Array(workerData);
        let round = 0;
        // Only the first resolve of a file writes its real path, so the workers have to reach it together.
        function waitForAllWorkers() {
          const expected = workerCount * ++round;
          if (Atomics.add(arrivals, 0, 1) + 1 === expected) return Atomics.notify(arrivals, 0);
          for (let spins = 0, current; (current = Atomics.load(arrivals, 0)) < expected; spins++) {
            if (spins > 2000) Atomics.wait(arrivals, 0, current);
          }
        }
        for (let symlink = 0; symlink < ${symlinkCount}; symlink++) {
          for (let file = 0; file < ${fileCount}; file++) {
            if (file % 2 === 0) waitForAllWorkers();
            const resolved = Bun.resolveSync("./symlink" + symlink + "/" + file + ".js", __dirname);
            if (resolved !== require("node:path").join(__dirname, "real", file + ".js")) console.log(resolved);
          }
        }
      }
    `,
  });
  for (let symlink = 0; symlink < symlinkCount; symlink++) {
    symlinkSync(join(String(dir), "real"), join(String(dir), `symlink${symlink}`), "junction");
  }
  expect(await bunRun(join(String(dir), "entry.cjs"))).toSpawn(String((symlinkCount * fileCount) / 2));
});

it.concurrent("a null byte in a path of package.json or tsconfig.json names nothing", async () => {
  using dir = tempDir("resolve-null-byte", {
    "package.json": JSON.stringify({ imports: { "#imports": "./a\0b/index.js" } }),
    "tsconfig.json": JSON.stringify({ extends: "./base.json\0b", compilerOptions: { baseUrl: "." } }),
    "base.json": JSON.stringify({ compilerOptions: { paths: { extends: ["./a/index.js"] } } }),
    "paths/tsconfig.json": JSON.stringify({ compilerOptions: { paths: { paths: ["../a\0b"] } } }),
    "paths/index.js": `module.exports = require.resolve("paths");`,
    "a/index.js": "",
    "node_modules/main/package.json": JSON.stringify({ main: "./a\0b" }),
    "node_modules/main/a/index.js": "",
    "node_modules/main/index.js": "",
    "node_modules/esm/package.json": JSON.stringify({ module: "./a\0b/index.js" }),
    "node_modules/esm/a/index.js": "",
    "node_modules/exports/package.json": JSON.stringify({ exports: "./a\0b/index.js" }),
    "node_modules/exports/a/index.js": "",
    "index.js": `for (const name of ["main", "esm", "exports", "#imports", "extends", "./paths"]) {
      try {
        require(name);
        console.log(require("node:path").relative(__dirname, require.resolve(name)).replaceAll("\\\\", "/"));
      } catch (error) {
        console.log(error.code);
      }
    }
    Bun.build({ entrypoints: ["./a/index.js"], tsconfig: "./base.json\\0b", throw: false }).then(
      ({ logs }) => console.log(logs[0].message.split('"')[0].trim()),
    );`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim().split("\n")).toEqual([
    "node_modules/main/index.js",
    ...Array(5).fill("MODULE_NOT_FOUND"),
    "Cannot find tsconfig file",
  ]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

test("workers import the files that each of them has just written to the same folder", async () => {
  // The listing of a small folder is read quickly, so the lookups of the workers overlap more often.
  const folderCount = isDebug || isASAN ? 2 : 20;
  const fileCount = 100;
  using dir = tempDir("resolve-workers-write", {
    "entry.cjs": `
      const { Worker, isMainThread, workerData, threadId } = require("node:worker_threads");
      const { mkdirSync, writeFileSync } = require("node:fs");
      const { join } = require("node:path");
      const workerCount = 4;
      if (isMainThread) {
        const counts = new SharedArrayBuffer(12);
        for (let i = 0; i < workerCount; i++) new Worker(__filename, { workerData: counts });
        process.on("exit", () => {
          const [, imported, rejected] = new Int32Array(counts);
          console.log("imported:", imported, "rejected:", rejected);
        });
      } else {
        const counts = new Int32Array(workerData);
        const writeAndImport = async () => {
          for (let folder = 0; folder < ${folderCount}; folder++) {
            mkdirSync(join(__dirname, "" + folder), { recursive: true });
            for (let file = 0; file < ${fileCount}; file++) {
              const path = join(__dirname, "" + folder, threadId + "-" + file + ".mjs");
              writeFileSync(path, "export default 1;");
              await import(path).then(
                () => Atomics.add(counts, 1, 1),
                () => Atomics.add(counts, 2, 1),
              );
            }
          }
        };
        if (Atomics.add(counts, 0, 1) + 1 === workerCount) Atomics.notify(counts, 0);
        for (let started; (started = Atomics.load(counts, 0)) < workerCount; ) Atomics.wait(counts, 0, started);
        writeAndImport();
      }
    `,
  });
  expect(await bunRun(join(String(dir), "entry.cjs"))).toSpawn(`imported: ${4 * folderCount * fileCount} rejected: 0`);
});

test("each of several tsconfig.json files of one size has its warning on its own line", async () => {
  const lines = [1, 2, 3, 4];
  const tsconfig = (line: number) =>
    `{${"\n".repeat(line - 1).padEnd(2000)}"compilerOptions": { "importsNotUsedAsValues": "x" } }`;
  using dir = tempDir("resolve-tsconfig-warnings", {
    ...Object.fromEntries(lines.map(line => [line, { "tsconfig.json": tsconfig(line), "index.js": "" }])),
    "entry.js": lines.map(line => `import "./${line}";`).join(""),
    "build.js": `
      const { logs } = await Bun.build({ entrypoints: [import.meta.dir + "/entry.js"] });
      console.log(logs.map(log => log.position.line).sort().join());
    `,
  });
  // The next file has to get the memory of the last.
  expect(await bunRun(join(String(dir), "build.js"), withoutAsanQuarantine(bunEnv))).toSpawn(lines.join());
});

// A failed lookup takes folders out of the cache, because what was looked for may be newer than what was read of them.
describe.concurrent("after a failed lookup", () => {
  const prelude = `
    const fs = require("node:fs");
    const { join, relative } = require("node:path");
    const { createRequire } = require("node:module");
    const at = (...parts) => join(__dirname, ...parts);
    const from = folder => createRequire(at(folder, "importer.js"));
    // Where this runs compiled, require.resolve() answers from the executable for what the build has found.
    const here = from(".");
    const write = (file, text = "") => {
      fs.mkdirSync(at(file, ".."), { recursive: true });
      fs.writeFileSync(at(file), text);
    };
    const link = (target, name, type = "junction") => {
      fs.rmSync(at(name), { force: true, recursive: true });
      fs.symlinkSync(at(target), at(name), type);
    };
    const find = resolve => {
      try {
        return relative(__dirname, resolve()).replaceAll("\\\\", "/");
      } catch (error) {
        return error.code.replace(/^ERR_/, "");
      }
    };
    const show = resolve => console.log(find(resolve));
    const missIn = folder => {
      if (find(() => from(folder).resolve("./missing")) !== "MODULE_NOT_FOUND") throw new Error("found in " + folder);
    };
  `;
  const create = (files: DirectoryTree, main: string) =>
    tempDir("resolve-after-miss", { "package.json": "{}", ...files, "main.cjs": prelude + main });
  type Options = { env?: typeof bunEnv; through?: string[]; uid?: number; gid?: number };
  const runIn = async (dir: string, { through = [], ...options }: Options = {}) => {
    await using proc = Bun.spawn({
      cmd: [...through, bunExe(), "--no-install", join(dir, "main.cjs")],
      env: bunEnv,
      ...options,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const shut = join(dir, "node_modules/shut");
    if (existsSync(shut)) chmodSync(shut, 0o755);
    return { stdout: stdout.trim(), stderr, exitCode };
  };
  const run = async (files: DirectoryTree, main: string, options?: Options) => {
    using dir = create(files, main);
    return await runIn(String(dir), options);
  };
  // For serial tests: as root, this changes the folders above for as long as it runs.
  const runUnprivileged: typeof run = async (files, main, options) => {
    using dir = create(files, main);
    using unprivileged = unprivilegedSpawnOptions(String(dir));
    return await runIn(String(dir), { ...options, uid: unprivileged.uid, gid: unprivileged.gid });
  };

  describe("memory does not grow", () => {
    // A name of more than 31 bytes is stored apart from its entry, and a second time in lower case.
    const longName = (i: number) => `A${Buffer.alloc(100, "a")}${i}.js`;
    const manyFiles = (folder: string) =>
      Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`${folder}/${longName(i)}`, ""]));
    const icons = () => ({ "node_modules/icons/package.json": "{}", ...manyFiles("node_modules/icons") });
    const rows = <T>(row: (i: number) => [string, T]) =>
      Object.fromEntries(Array.from({ length: 600 }, (_, i) => row(i)));
    const longPath = Buffer.alloc(100, "a").toString();
    // PATH_MAX is 1024 on macOS.
    const longFolder = Array(7).fill(longPath).join("/");

    const cases: [name: string, files: () => DirectoryTree, setup: string, lookup: string, runs?: boolean][] = [
      ["a file of a package", icons, "", `require("icons/missing")`],
      ["createRequire() in a folder that does not exist", icons, "", `from("virtual").resolve("icons/missing")`],
      [
        "Bun.resolveSync() in a folder that does not exist",
        icons,
        "",
        `Bun.resolveSync("icons/missing", at("virtual"))`,
      ],
      ["as for import", icons, "", `Bun.resolveSync("icons/missing", __dirname, true)`],
      [
        "paths",
        () => ({ ...manyFiles("src"), "other/a.js": "" }),
        "",
        `from("src").resolve("missing", { paths: [at("other")] })`,
      ],
      ["a relative path", () => manyFiles("src"), "", `from("src")("./missing")`],
      ["an absolute path", () => manyFiles("src"), "", `require(at("src/missing"))`],
      ["a package", () => manyFiles("src"), "", `from("src")("missing")`],
      [
        "a subpath import",
        () => ({ ...manyFiles("src"), "src/package.json": `{ "imports": {} }` }),
        "",
        `from("src")("#missing")`,
      ],
      [
        "names that differ only in case",
        () => manyFiles("src"),
        `for (const name of fs.readdirSync(at("src"))) write("src/" + name.toLowerCase());`,
        `from("src")("./missing")`,
        isLinux,
      ],
      [
        "a long path",
        () => ({ [`${longFolder}/package.json`]: "{}" }),
        `const { resolve } = from("${longFolder}");`,
        `(Array.from({ length: ${isASAN || isDebug ? 20 : 200} }, () => find(() => resolve("a"))), resolve("a"))`,
      ],
      [
        "a package.json that is cut off",
        () => ({
          "node_modules/dates/package.json": JSON.stringify(rows(i => [`${i}`, Array(8).fill({})])).slice(0, -1),
        }),
        "",
        `require("dates")`,
      ],
      [
        "a large package.json",
        () => ({
          "node_modules/dates/package.json": JSON.stringify({
            exports: rows(i => [`./${i}`, { import: { a: {}, b: {}, c: {}, d: {}, default: `./${longPath}.js` } }]),
          }),
        }),
        "",
        `require("dates/missing")`,
      ],
      [
        "a large tsconfig.json",
        () => ({
          "tsconfig.json": `{ "extends": "./base.json" }`,
          "base.json": JSON.stringify({ compilerOptions: { paths: rows(i => [`@${i}/*`, [`./${longPath}/*`]]) } }),
        }),
        "",
        `require("missing")`,
      ],
    ];
    const measure = async (files: DirectoryTree, setup: string, lookup: string, start = run) => {
      const main = `${setup}
        const found = new Set();
        // Rounds of one size, so that each has as much garbage to collect.
        const rss = Array.from({ length: 6 }, () => {
          for (let i = 0; i < 20; i++) found.add(find(() => ${lookup}));
          Bun.gc(true);
          return process.memoryUsage.rss();
        });
        console.log(JSON.stringify({ growth: (rss[5] - rss[0]) / 1024 / 1024, found: [...found] }));`;
      // The first start of each compiler takes megabytes.
      const result = await start(files, main, { env: { ...withoutAsanQuarantine(bunEnv), BUN_JSC_useJIT: "0" } });
      expect(result).toMatchObject({ stderr: "", exitCode: 0 });
      return JSON.parse(result.stdout) as { growth: number; found: string[] };
    };
    // It was 14 MB or more in each case.
    const limit = isASAN || isDebug ? 5 : 4;

    const codes: Record<string, string> = {
      "a subpath import": "PACKAGE_IMPORT_NOT_DEFINED",
      "a large package.json": "PACKAGE_PATH_NOT_EXPORTED",
      // test/aot/runner-suites runs this compiled, and an executable does not report a malformed package.json.
      "a package.json that is cut off": process.env.AOT_CHILDREN_STARTED
        ? "MODULE_NOT_FOUND"
        : "INVALID_PACKAGE_CONFIG",
    };
    for (const [name, files, setup, lookup, runs = true] of cases) {
      test.skipIf(!runs)(name, async () => {
        const { growth, found } = await measure(files(), setup, lookup);
        expect(found).toEqual([codes[name] ?? "MODULE_NOT_FOUND"]);
        expect(growth).toBeLessThan(limit);
      });
    }

    test.serial.skipIf(isWindows)("a package that cannot be read", async () => {
      const files = { ...manyFiles("node_modules"), "node_modules/shut/a.js": "" };
      const setup = `fs.chmodSync(at("node_modules/shut"), 0);`;
      const { growth, found } = await measure(files, setup, `here("shut/a.js")`, runUnprivileged);
      expect(found).toEqual(["MODULE_NOT_FOUND"]);
      expect(growth).toBeLessThan(limit);
    });

    test("files that are written and then required", async () => {
      const lookup = `(write("src/" + ++count + ".js"), from("src").resolve("./" + count + ".js"))`;
      const { growth, found } = await measure(manyFiles("src"), `let count = 0;`, lookup);
      expect(found).toEqual(Array.from({ length: 120 }, (_, i) => `src/${i + 1}.js`));
      expect(growth).toBeLessThan(limit);
    });
  });

  test.each<[name: string, files: DirectoryTree, main: string, expected: string[]]>([
    [
      "a file that was removed is gone, and back when it is written again",
      { "a.js": "" },
      `show(() => here.resolve("./a"));
      fs.rmSync(at("a.js"));
      missIn(".");
      show(() => here.resolve("./a"));
      write("a.js");
      show(() => here.resolve("./a"));`,
      ["a.js", "MODULE_NOT_FOUND", "a.js"],
    ],
    [
      "a folder that was removed is gone, and back with what it holds now",
      { "src/a.js": "", "src/b.js": "" },
      `show(() => here.resolve("./src/a"));
      fs.rmSync(at("src"), { recursive: true });
      missIn("src");
      show(() => here.resolve("./src/a"));
      write("src/b.js");
      show(() => here.resolve("./src/b"));
      show(() => here.resolve("./src/a"));`,
      ["src/a.js", "MODULE_NOT_FOUND", "src/b.js", "MODULE_NOT_FOUND"],
    ],
    [
      "a file has the case that it was renamed to",
      { "a.js": "" },
      `show(() => here.resolve("./missing"));
      fs.renameSync(at("a.js"), at("A.js"));
      missIn(".");
      show(() => here.resolve("./A.js"));`,
      ["MODULE_NOT_FOUND", "A.js"],
    ],
    [
      "a file no longer has the case that it was first asked for with",
      { "a.js": "" },
      `find(() => here.resolve("./A"));
      missIn(".");
      show(() => here.resolve("./a"));`,
      ["a.js"],
    ],
    [
      "a file that became a folder, and a folder that became a file",
      { "a.js": "", "b.js/index.js": "" },
      `show(() => here.resolve("./a.js"));
      show(() => here.resolve("./b.js"));
      fs.rmSync(at("a.js"));
      fs.rmSync(at("b.js"), { recursive: true });
      write("a.js/index.js");
      write("b.js");
      missIn(".");
      show(() => here.resolve("./a.js"));
      show(() => here.resolve("./b.js"));`,
      ["a.js", "b.js/index.js", "a.js/index.js", "b.js"],
    ],
    [
      "a link to a folder leads to its new target",
      { "one/a.js": "", "one/sub/b.js": "", "two/a.js": "", "two/sub/b.js": "" },
      `link("one", "link");
      missIn(".");
      show(() => require.resolve("./link/a"));
      show(() => require.resolve("./link/sub/b"));
      link("two", "link");
      for (const folder of [".", "link", "link/sub"]) missIn(folder);
      show(() => require.resolve("./link/a"));
      show(() => require.resolve("./link/sub/b"));`,
      ["one/a.js", "one/sub/b.js", "two/a.js", "two/sub/b.js"],
    ],
    [
      "a link that became a folder leads nowhere",
      { "one/a.js": "" },
      `link("one", "link");
      missIn(".");
      show(() => require.resolve("./link/a"));
      fs.rmSync(at("link"), { recursive: true });
      write("link/a.js");
      for (const folder of [".", "link"]) missIn(folder);
      show(() => require.resolve("./link/a"));`,
      ["one/a.js", "link/a.js"],
    ],
    [
      "an edit of package.json that keeps its size",
      { "package.json": `{ "imports": { "#it": "./a.js" } }`, "a.js": "", "b.js": "" },
      `show(() => here.resolve("#it"));
      write("package.json", '{ "imports": { "#it": "./b.js" } }');
      missIn(".");
      show(() => here.resolve("#it"));
      fs.rmSync(at("package.json"));
      missIn(".");
      show(() => here.resolve("#it"));`,
      ["a.js", "b.js", "MODULE_NOT_FOUND"],
    ],
    [
      "an edit of a file that tsconfig.json extends",
      {
        "tsconfig.json": `{ "extends": "./config/base.json" }`,
        "config/base.json": `{ "compilerOptions": { "paths": { "it": ["../a.js"] } } }`,
        "a.js": "",
        "b.js": "",
      },
      `show(() => here.resolve("it"));
      write("config/base.json", '{ "compilerOptions": { "paths": { "it": ["../b.js"] } } }');
      missIn(".");
      show(() => here.resolve("it"));
      write("config/base.json", '{ "compilerOptions": { "paths": { "as": ["../b.js"] } } }');
      missIn(".");
      show(() => here.resolve("it"));`,
      ["a.js", "b.js", "MODULE_NOT_FOUND"],
    ],
    [
      "a folder has the tsconfig.json that its parent has now",
      { "src/a.js": "" },
      `show(() => from("src").resolve("it"));
      write("tsconfig.json", '{ "compilerOptions": { "paths": { "it": ["./src/a.js"] } } }');
      missIn(".");
      show(() => from("src").resolve("it"));`,
      ["MODULE_NOT_FOUND", "src/a.js"],
    ],
    [
      "a package that was installed around a folder that does not exist",
      { "node_modules/other/index.js": "" },
      `const resolve = name => show(() => from("virtual/deep").resolve(name + "/a.js"));
      for (const name of ["above", "@scope/above", "within"]) resolve(name), resolve(name);
      write("node_modules/above/a.js");
      write("node_modules/@scope/above/a.js");
      resolve("above");
      resolve("@scope/above");
      write("virtual/node_modules/within/a.js");
      resolve("within");`,
      [
        ...Array(6).fill("MODULE_NOT_FOUND"),
        "node_modules/above/a.js",
        "node_modules/@scope/above/a.js",
        "virtual/node_modules/within/a.js",
      ],
    ],
    [
      "a package that was installed around a relative folder of paths",
      { "node_modules/other/index.js": "" },
      `process.chdir(__dirname);
      for (const [name, folder] of [["a", "."], ["b", "./"], ["c", "./sub"]]) {
        show(() => require.resolve(name, { paths: [folder] }));
        write("node_modules/" + name + "/index.js");
        show(() => require.resolve(name, { paths: [folder] }));
      }`,
      ["a", "b", "c"].flatMap(name => ["MODULE_NOT_FOUND", `node_modules/${name}/index.js`]),
    ],
    [
      "a package that came with a new target of node_modules, and with an edit of package.json",
      { "one/old/index.js": "", "two/old/index.js": "", "two/new/index.js": "", "src/a.js": "" },
      `link("one", "node_modules");
      missIn(".");
      show(() => from("src").resolve("old"));
      show(() => from("src").resolve("new"));
      link("two", "node_modules");
      write("package.json", '{ "name": "app", "exports": { "./a": "./src/a.js" } }');
      show(() => from("src").resolve("new"));
      show(() => from("src").resolve("app/a"));`,
      ["one/old/index.js", "MODULE_NOT_FOUND", "two/new/index.js", "src/a.js"],
    ],
    [
      "a package that was installed around a folder that is written with slashes",
      { "src/deep/a.js": "" },
      `const resolve = () => show(() => Bun.resolveSync("it/a.js", at("src/deep").replaceAll("\\\\", "/")));
      resolve();
      resolve();
      write("node_modules/it/a.js");
      resolve();`,
      ["MODULE_NOT_FOUND", "MODULE_NOT_FOUND", "node_modules/it/a.js"],
    ],
  ])("%s", async (_, files, main, expected) => {
    expect(await run(files, main)).toSpawn(expected.join("\n"));
  });

  // Links to files take a privilege on Windows.
  test.skipIf(isWindows)("a link to a file leads to its new target, and nowhere once it is a file", async () => {
    const main = `
      for (const target of ["one.js", "two.js", "dangling.js", "one.js"]) {
        link(target, "link.js", "file");
        missIn(".");
        show(() => require.resolve("./link"));
      }
      fs.rmSync(at("link.js"));
      write("link.js");
      missIn(".");
      show(() => require.resolve("./link"));`;
    expect(await run({ "one.js": "", "two.js": "" }, main)).toSpawn(
      "one.js\ntwo.js\nMODULE_NOT_FOUND\none.js\nlink.js",
    );
  });

  test.skipIf(!isLinux)("of two names that differ only in case, the one that is left", async () => {
    const main = `
      for (const [gone, left] of [["a.js", "A.js"], ["A.js", "a.js"]]) {
        write(gone);
        write(left);
        missIn(".");
        fs.rmSync(at(gone));
        missIn(".");
        show(() => require.resolve("./" + left));
      }`;
    expect(await run({}, main)).toSpawn("A.js\na.js");
  });

  test.serial.skipIf(isWindows)("a folder that can be read again, and one that no longer can", async () => {
    const main = `
      for (const mode of [0, 0o755, 0, 0o755]) {
        fs.chmodSync(at("node_modules/shut"), mode);
        missIn("node_modules/shut");
        show(() => here.resolve("shut/a.js"));
        show(() => here.resolve("./node_modules/shut/a.js"));
      }`;
    const [shut, open] = ["MODULE_NOT_FOUND\nMODULE_NOT_FOUND", "node_modules/shut/a.js\nnode_modules/shut/a.js"];
    expect(await runUnprivileged({ "node_modules/shut/a.js": "" }, main)).toSpawn([shut, open, shut, open].join("\n"));
  });

  test.skipIf(isLinux)("a build leaves a file the case that it was first asked for with", async () => {
    const main = `
      const first = require.resolve("./A");
      Bun.build({ entrypoints: [at("entry.js")] }).then(() => console.log(require.resolve("./a") === first));`;
    expect(await run({ "a.js": "", "entry.js": `import "./a";` }, main)).toSpawn("true");
  });

  test("a worker leaves no allocator heap behind", async () => {
    const main = `
      const heaps = () => require("bun:jsc").heapStats().mimalloc.heaps.current;
      (async () => {
        const before = heaps();
        for (let i = 0; i < 4; i++) await require("node:events").once(new Worker(at("worker.cjs")), "close");
        console.log(heaps() - before);
      })();`;
    const result = await run({ "worker.cjs": `try { require("./missing"); } catch {}` }, main);
    expect(result).toMatchObject({ stdout: expect.stringMatching(/^-?\d+$/), stderr: "", exitCode: 0 });
    expect(Number(result.stdout)).toBeLessThan(3);
  });

  describe("in folders whose times are old enough to count", () => {
    type Case = { files: DirectoryTree; links?: Record<string, string>; main: string; expected: string[] };
    const missing = "MODULE_NOT_FOUND";
    const importers = {
      "a folder on disk": `here.resolve(name)`,
      "a folder that does not exist": `from("virtual").resolve(name)`,
      "a folder that does not exist, written with slashes": `Bun.resolveSync(name, at("virtual").replaceAll("\\\\", "/"))`,
      "a file in the place of the folder": `Bun.resolveSync(name, __filename)`,
    };
    const cases: Record<string, Case> = {
      ...Object.fromEntries(
        Object.entries(importers).map(([importer, resolve]) => [
          `a package is read again only if its folder has changed, from ${importer}`,
          {
            files: { "node_modules/it/package.json": `{ "exports": {} }`, "node_modules/it/a.js": "" },
            main: `
              const name = "it/a";
              show(() => ${resolve});
              // This leaves the folder as it is, so it shows only if the folder is read again.
              write("node_modules/it/package.json", '{ "exports": { "./a": "./a.js" } }');
              show(() => ${resolve});
              write("node_modules/it/new.js");
              show(() => ${resolve});`,
            expected: [
              ...Array(2).fill(resolve.startsWith("Bun.") ? missing : "PACKAGE_PATH_NOT_EXPORTED"),
              "node_modules/it/a.js",
            ],
          },
        ]),
      ),
      "a file is added below the folder of the package": {
        files: { "node_modules/it/lib/a.js": "" },
        main: `
          for (const file of ["it/lib/b.js", "it/dist/b.js"]) {
            show(() => from("virtual").resolve(file));
            write("node_modules/" + file);
            show(() => from("virtual").resolve(file));
          }`,
        expected: [missing, "node_modules/it/lib/b.js", missing, "node_modules/it/dist/b.js"],
      },
      "the folder of the importer is added as the target of a link": {
        files: { "node_modules/it/a.js": "" },
        links: { "app/virtual": "store/virtual" },
        main: `
          show(() => from("app/virtual").resolve("it/b.js"));
          write("store/virtual/tsconfig.json", '{ "compilerOptions": { "paths": { "it/*": ["./*"] } } }');
          write("store/virtual/b.js");
          show(() => from("app/virtual").resolve("it/b.js"));`,
        expected: [missing, "store/virtual/b.js"],
      },
      "packages are added as the targets of links": {
        files: {},
        links: { "node_modules/a": "store/a", "node_modules/b": "store/b" },
        main: `
          for (const name of ["a", "b"]) {
            show(() => require.resolve(name));
            write("store/" + name + "/index.js");
            show(() => require.resolve(name));
          }`,
        expected: [missing, "store/a/index.js", missing, "store/b/index.js"],
      },
      "another importer has seen a change of a folder above first": {
        files: { "tsconfig.json": "{}", "node_modules/it/a.js": "", "src/b.js": "" },
        main: `
          show(() => from("src/virtual").resolve("it/b.js"));
          write("tsconfig.json", '{ "compilerOptions": { "paths": { "it/*": ["./src/*"] } } }');
          missIn(".");
          show(() => from("src/virtual").resolve("it/b.js"));`,
        expected: [missing, "src/b.js"],
      },
    };
    const outOfDescriptors: Case = {
      files: { "node_modules/it/index.js": "" },
      main: `
        const descriptors = [];
        try {
          for (;;) descriptors.push(fs.openSync(__filename));
        } catch {}
        // Enough for node_modules, and not for the package as well.
        fs.closeSync(descriptors.pop());
        const found = find(() => here.resolve("it"));
        descriptors.forEach(fs.closeSync);
        console.log(found);
        show(() => here.resolve("it"));`,
      expected: [missing, "node_modules/it/index.js"],
    };
    const denied: Record<string, Case & { folder: string; mode: number }> = {
      "the folders around a package are read again only once it can be read": {
        files: { "node_modules/shut/a.js": "", "a.js": "" },
        folder: "node_modules/shut",
        mode: 0,
        main: `
          show(() => require.resolve("shut/a.js"));
          write("package.json", '{ "name": "shut", "exports": { "./a.js": "./a.js" } }');
          show(() => require.resolve("shut/a.js"));
          write("package.json", "{}");
          fs.chmodSync(at("node_modules/shut"), 0o755);
          show(() => require.resolve("shut/a.js"));`,
        expected: [missing, missing, "node_modules/shut/a.js"],
      },
      "a folder between the importer and node_modules can only be passed through": {
        files: { "node_modules/it/a.js": "", "home/user/a.js": "" },
        folder: "home",
        mode: 0o111,
        main: `
          for (let i = 0; i < 2; i++) {
            for (const name of ["../missing", "./missing", "it/a.js"]) show(() => from("home/user").resolve(name));
          }`,
        expected: [missing, missing, "node_modules/it/a.js", missing, missing, "node_modules/it/a.js"],
      },
    };

    const dirs = new Map<Case, string>();
    const cleanup = new DisposableStack();
    let unprivileged: Options = {};
    beforeAll(async () => {
      for (const it of [...Object.values(cases), outOfDescriptors, ...Object.values(denied)]) {
        const dir = String(cleanup.use(create(it.files, it.main)));
        dirs.set(it, dir);
        for (const [name, target] of Object.entries(it.links ?? {})) {
          // Windows makes a junction only to a folder that exists.
          for (const folder of [dirname(name), target]) mkdirSync(join(dir, folder), { recursive: true });
          symlinkSync(join(dir, target), join(dir, name), "junction");
          rmSync(join(dir, target), { recursive: true });
        }
      }
      for (const it of isWindows ? [] : Object.values(denied)) {
        const { uid, gid } = cleanup.use(unprivilegedSpawnOptions(dirs.get(it)!));
        unprivileged = { uid, gid };
        const folder = join(dirs.get(it)!, it.folder);
        chmodSync(folder, it.mode);
        cleanup.defer(() => chmodSync(folder, 0o755));
      }
      // SETTLING_TIME in src/resolver/resolver.rs. Nothing can set the time at which a folder has changed.
      await Bun.sleep(3100);
    });
    afterAll(() => cleanup.dispose());

    test.each(Object.entries(cases))("%s", async (_, it) => {
      expect(await runIn(dirs.get(it)!)).toSpawn(it.expected.join("\n"));
    });

    test.skipIf(isWindows)("a package could not be opened for want of a file descriptor", async () => {
      const through = ["sh", "-c", 'ulimit -n 200 && exec "$0" "$@"'];
      expect(await runIn(dirs.get(outOfDescriptors)!, { through })).toSpawn(outOfDescriptors.expected.join("\n"));
    });

    test.skipIf(isWindows).each(Object.entries(denied))("%s", async (_, it) => {
      expect(await runIn(dirs.get(it)!, unprivileged)).toSpawn(it.expected.join("\n"));
    });
  });
});

describe.concurrent("after a failed require()", () => {
  async function run(files: DirectoryTree, source: string) {
    using dir = tempDir("failed-require", {
      ...files,
      "node_modules/.keep": "",
      "index.js": `const fs = require("node:fs");
      function find(name) {
        try {
          return require("node:path").basename(require.resolve(name));
        } catch (error) {
          return error.code;
        }
      }
      ${source}`,
    });
    // What ASAN keeps of freed memory would count as growth.
    const env = { ...bunEnv, ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "quarantine_size_mb=1"].filter(Boolean).join(":") };
    await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], env, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return stdout.trim();
  }

  const printGrowth = `function rssAfter(count) {
    for (let i = 0; i < count; i++) find(i % 2 ? "missing" : "./missing");
    Bun.gc(true);
    return process.memoryUsage.rss() / 2 ** 20;
  }
  const before = rssAfter(50);
  console.log(rssAfter(400) - before);`;

  test("the listing of a directory that has not changed is not allocated again", async () => {
    const padding = Buffer.alloc(100, "X").toString();
    const growth = await run(Object.fromEntries(Array.from({ length: 400 }, (_, i) => [padding + i, ""])), printGrowth);
    // A listing for each failure is about 70 MB.
    expect(parseFloat(growth)).toBeLessThan(isASAN || isDebug ? 40 : 20);
  });

  test.each(["index.js", "gone/index.js"])("nor is that of a package that lacks what %s asks for", async importer => {
    const prefix = "node_modules/pkg/" + Buffer.alloc(100, "X").toString();
    const source = `const from = require("node:module").createRequire(process.cwd() + "/${importer}");
    find = name => {
      fs.utimesSync("node_modules/pkg", 1e9, 1e9);
      try {
        from.resolve("pkg/" + name);
      } catch {}
    };
    ${printGrowth}`;
    const growth = await run(Object.fromEntries(Array.from({ length: 400 }, (_, i) => [prefix + i, ""])), source);
    expect(parseFloat(growth)).toBeLessThan(isASAN || isDebug ? 40 : 20);
  });

  test("a package that is installed later is found from a folder that does not exist", async () => {
    const source = `const from = require("node:module").createRequire(process.cwd() + "/gone/index.js");
    const names = ["pkg", "pkg/lib/x"];
    for (const name of names) {
      try {
        from.resolve(name);
      } catch {}
    }
    fs.mkdirSync("node_modules/pkg/lib", { recursive: true });
    for (const file of ["index.js", "lib/x.js"]) fs.writeFileSync("node_modules/pkg/" + file, "");
    console.log(names.map(name => require("node:path").basename(from.resolve(name))).join());`;
    expect(await run({}, source)).toBe("index.js,x.js");
  });

  const long = Buffer.alloc(200_000, "x").toString();
  const aliasTo = (target: string, name = "alias") =>
    JSON.stringify({ compilerOptions: { paths: { [name]: [target] } } });
  const extendsBase = `{"extends":"./base.json"}`;

  test.each<[string, DirectoryTree]>([
    ["package.json", { "package.json": JSON.stringify({ description: long }) }],
    ["package.json with a warning", { "later.json": JSON.stringify({ description: long, type: "other" }) }],
    ["tsconfig.json", { "tsconfig.json": aliasTo("./a.js", long) }],
    ["tsconfig.json with many values", { "tsconfig.json": JSON.stringify({ other: Array(8000).fill([]) }) }],
    ["base of a tsconfig.json", { "tsconfig.json": extendsBase, "base.json": aliasTo("./a.js", long) }],
  ])("a %s that has not changed is not kept again", async (_, files) => {
    // At startup the warning would be printed.
    const rename = `if (fs.existsSync("later.json")) fs.renameSync("later.json", "package.json");`;
    // A copy for each failure is about 80 MB.
    expect(parseFloat(await run(files, rename + printGrowth))).toBeLessThan(isASAN || isDebug ? 40 : 20);
  });

  test.each<[string, string, string, DirectoryTree]>([
    ["package.json", "#alias", `{"imports":{"#alias":"./a.js"}}`, {}],
    ["tsconfig.json", "alias", aliasTo("./a.js"), {}],
    ["base.json", "alias", aliasTo("./a.js"), { "tsconfig.json": extendsBase }],
  ])("each edit of %s is seen, also with the same size and time", async (file, specifier, text, others) => {
    // Written at run time: test/aot/runner-suites compiles this program, which would embed a file that exists.
    const source = `const text = ${JSON.stringify(text)};
    fs.writeFileSync("a.js", ""), fs.writeFileSync("b.js", "");
    for (const next of [text, text.replace("a.js", "b.js"), text, "{", text, undefined, text]) {
      if (next === undefined) fs.rmSync("${file}");
      else fs.writeFileSync("${file}", next), fs.utimesSync("${file}", 1e9, 1e9);
      for (let i = 0; i < 3; i++) {
        find("missing");
        const found = find("${specifier}");
        console.log(found.endsWith(".js") ? found : "none");
      }
    }`;
    expect((await run({ [file]: text, ...others }, source)).split("\n")).toEqual(
      ["a.js", "b.js", "a.js", "none", "a.js", "none", "a.js"].flatMap(it => [it, it, it]),
    );
  });

  // Which parse runs out of stack first depends on the frame sizes of the build.
  test.skipIf(!isLinux || isASAN || isDebug)("a package.json that ran out of stack is parsed again", async () => {
    let target: unknown = "./a.js";
    for (let i = 0; i < 200; i++) target = { default: target };
    const source = `const { Worker, isMainThread } = require("node:worker_threads");
    if (isMainThread) new Worker(__filename);
    else {
      let frames = 0;
      (function overflow() {
        try {
          overflow();
        } catch {}
        if (frames++ < 4000 && frames % 20 === 0) find("missing");
      })();
      find("missing");
      console.log(find("#a"));
    }`;
    expect(await run({ "a.js": "", "package.json": JSON.stringify({ imports: { "#a": target } }) }, source)).toBe(
      "a.js",
    );
  });

  test("every error has the warnings about the package.json", async () => {
    const source = `fs.writeFileSync("package.json", '{"type":"other"}');
    for (let i = 0; i < 5; i++) {
      try {
        require("missing");
      } catch (error) {
        console.log(Bun.inspect(error).includes('is not a valid value for "type"'));
      }
    }`;
    expect((await run({}, source)).split("\n")).toEqual(Array(5).fill("true"));
  });

  test.each([
    ["a new file", `fs.writeFileSync("b.js", "")`, "./b", "b.js"],
    ["a renamed file", `fs.renameSync("a.js", "b.js")`, "./b", "b.js"],
    ["a change of case", `fs.renameSync("a.js", "A.js")`, "./A", "A.js"],
    ["the case of a file once found in another", `fs.writeFileSync("b.js", ""); find("./B")`, "./b", "b.js"],
    ["a deleted file", `fs.rmSync("a.js")`, "./a", "MODULE_NOT_FOUND"],
    ["a directory in place of a file", `fs.rmSync("a.js"); fs.mkdirSync("a.js")`, "./a", "MODULE_NOT_FOUND"],
    ["an edited package.json", `fs.writeFileSync("package.json", '{"imports":{"#a":"./a.js"}}')`, "#a", "a.js"],
  ])("%s is seen", async (_, change, specifier, expected) => {
    // Written at run time: test/aot/runner-suites compiles this program, which would embed a file that exists.
    const source = `fs.writeFileSync("a.js", ""); find("missing"); console.log(find("./a"));
      ${change}; find("missing"); console.log(find("${specifier}"));`;
    expect(await run({ "package.json": "{}" }, source)).toBe(`a.js\n${expected}`);
  });

  test.skipIf(isWindows)("an absolute main with a backslash is found once it exists", async () => {
    const source = `const main = process.cwd() + "/pkg/a\\\\b.js";
    fs.mkdirSync("pkg");
    fs.writeFileSync("pkg/package.json", JSON.stringify({ main }));
    for (let i = 0; i < 4; i++) find("./pkg/missing"), find("./pkg");
    fs.writeFileSync(main, "");
    find("./pkg/missing");
    console.log(find("./pkg"));`;
    expect(await run({}, source)).toBe("a\\b.js");
  });

  test.skipIf(isWindows)("the new target of a symlink is seen", async () => {
    const source = `for (const target of ["a.js", "b.js"]) {
      fs.rmSync("link.js", { force: true });
      fs.symlinkSync(target, "link.js");
      find("missing");
      console.log(find("./link"));
    }`;
    expect(await run({ "a.js": "", "b.js": "" }, source)).toBe("a.js\nb.js");
  });
});
