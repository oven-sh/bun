import { beforeAll, describe, expect, it } from "bun:test";
import { writeFileSync } from "fs";
import { bunEnv, bunExe, bunRun, tempDirWithFiles } from "harness";

let dir: string;

beforeAll(() => {
  dir = tempDirWithFiles("customcondition", {
    "./node_modules/custom/index.js": "export const foo = 1;",
    "./node_modules/custom/browser.js": "export const foo = 2;",
    "./node_modules/custom/not_allow.js": "throw new Error('should not be imported')",
    "./node_modules/custom/package.json": JSON.stringify({
      name: "custom",
      exports: {
        "./test": {
          first: "./index.js",
          browser: "./browser.js",
          default: "./not_allow.js",
        },
      },
    }),

    "./node_modules/custom2/index.cjs": "module.exports.foo = 5;",
    "./node_modules/custom2/index.mjs": "export const foo = 1;",
    "./node_modules/custom2/not_allow.js": "throw new Error('should not be imported')",
    "./node_modules/custom2/package.json": JSON.stringify({
      name: "custom2",
      exports: {
        "./test": {
          first: {
            import: "./index.mjs",
            require: "./index.cjs",
            default: "./index.mjs",
          },
          default: "./not_allow.js",
        },
        "./test2": {
          second: {
            import: "./index.mjs",
            require: "./index.cjs",
            default: "./index.mjs",
          },
          default: "./not_allow.js",
        },
        "./test3": {
          third: {
            import: "./index.mjs",
            require: "./index.cjs",
            default: "./index.mjs",
          },
          default: "./not_allow.js",
        },
      },
      type: "module",
    }),
  });

  writeFileSync(`${dir}/test.js`, `import {foo} from 'custom/test';\nconsole.log(foo);`);
  writeFileSync(`${dir}/test.test.js`, `import {foo} from 'custom/test';\nconsole.log(foo);`);
  writeFileSync(`${dir}/test.cjs`, `const {foo} = require("custom2/test");\nconsole.log(foo);`);
  writeFileSync(
    `${dir}/multiple-conditions.js`,
    `const pkg1 = require("custom2/test");\nconst pkg2 = require("custom2/test2");\nconst pkg3 = require("custom2/test3");\nconsole.log(pkg1.foo, pkg2.foo, pkg3.foo);`,
  );

  writeFileSync(
    `${dir}/package.json`,
    JSON.stringify(
      {
        name: "hello",
        imports: {
          custom: "custom",
          custom2: "custom2",
        },
      },
      null,
      2,
    ),
  );
});

it("custom condition 'import' in package.json resolves", async () => {
  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), "--conditions=first", `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });

  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe("1\n");
});

it("custom condition 'import' in package.json resolves with browser condition", async () => {
  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), "--conditions=browser", `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });

  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe("2\n");
});

it("custom condition 'import' in package.json resolves in bun test", async () => {
  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), "test", "--conditions=first", `${dir}/test.test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });

  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe(`bun test ${Bun.version_with_sha}\n1\n`);
});

it("custom condition 'import' in package.json resolves in bun test with browser condition", async () => {
  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), "test", "--conditions=browser", `${dir}/test.test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });

  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe(`bun test ${Bun.version_with_sha}\n2\n`);
});

it("custom condition 'require' in package.json resolves", async () => {
  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), "--conditions=first", `${dir}/test.cjs`],
    env: bunEnv,
    cwd: import.meta.dir,
  });

  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe("5\n");
});

it("multiple conditions in package.json resolves", async () => {
  const { exitCode, stdout } = Bun.spawnSync({
    cmd: [bunExe(), "--conditions=first", "--conditions=second", "--conditions=third", `${dir}/multiple-conditions.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });

  expect(exitCode).toBe(0);
  expect(stdout.toString("utf8")).toBe("5 5 5\n");
});

it("multiple conditions when some not specified should resolves to fallback", async () => {
  const { exitCode, stderr } = Bun.spawnSync({
    cmd: [bunExe(), "--conditions=first", "--conditions=second", `${dir}/multiple-conditions.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });

  expect(exitCode).toBe(1);

  // not_allow.js is the fallback for third condition, so it should be in stderr
  expect(stderr.toString("utf8")).toMatch("new Error('should not be imported')");
});

it("custom condition when don't match condition should resolves to default", async () => {
  const { exitCode } = Bun.spawnSync({
    cmd: [bunExe(), "--conditions=first1", `${dir}/test.js`],
    env: bunEnv,
    cwd: import.meta.dir,
  });

  expect(exitCode).toBe(1);
});

describe("module-sync", () => {
  const files = {
    "node_modules/only/package.json": JSON.stringify({
      name: "only",
      type: "module",
      exports: { ".": { types: "./index.d.ts", import: "./index.js", "module-sync": "./index.js" } },
    }),
    "node_modules/only/index.js": "export const name = 'only';",

    "node_modules/first/package.json": JSON.stringify({
      name: "first",
      exports: { ".": { node: { "module-sync": "./index.mjs", default: "./index.js" }, default: "./index.js" } },
    }),
    "node_modules/first/index.mjs": "export const name = 'ES module'; export default {};",
    "node_modules/first/index.js": "exports.name = 'CommonJS';",

    "node_modules/behind/package.json": JSON.stringify({
      name: "behind",
      exports: { require: "./index.js", "module-sync": "./index.mjs" },
    }),
    "node_modules/behind/index.mjs": "export const name = 'ES module';",
    "node_modules/behind/index.js": "exports.name = 'require';",

    "node_modules/callable/package.json": JSON.stringify({
      name: "callable",
      exports: { ".": [{ "module-sync": "./require.mjs", default: "./index.js" }, "./index.js"] },
    }),
    "node_modules/callable/require.mjs":
      "import make from './index.js'; export default make; export { make as 'module.exports' };",
    "node_modules/callable/index.js": "module.exports = () => 'made';",

    "main.cjs": `
      const [only, first, behind, make] = [require("only"), require("first"), require("behind"), require("callable")];
      import("first").then(imported => {
        console.log(only.name, first.name, imported.name, imported.default === first.default, behind.name, make());
      });
    `,
  };
  const output = "only ES module ES module true require made";

  it("is a condition of require() and import", async () => {
    const dir = tempDirWithFiles("module-sync", files);
    const result = await bunRun(`${dir}/main.cjs`);
    expect(result).toSpawn();
    expect(result.stdout).toBe(output);
  });

  it.each(["bun", "node"] as const)("is a condition of a bundle for %s", async target => {
    const dir = tempDirWithFiles("module-sync", files);
    const { success, outputs } = await Bun.build({ entrypoints: [`${dir}/main.cjs`], target, outdir: `${dir}/out` });
    expect(success).toBe(true);
    const result = await bunRun(outputs[0].path);
    expect(result).toSpawn();
    expect(result.stdout).toBe(output);
  });

  it("is not a condition of a bundle for a browser", async () => {
    const dir = tempDirWithFiles("module-sync", {
      ...files,
      "entry.js": `import { name } from "first"; console.log(name);`,
    });
    const { outputs } = await Bun.build({ entrypoints: [`${dir}/entry.js`], target: "browser" });
    expect(await outputs[0].text()).toContain("CommonJS");
  });

  it.concurrent("is dropped by --no-require-module in the processes of bun test --parallel", async () => {
    const test = `require("bun:test").test("name", () => console.log("is " + require("first").name));`;
    const cwd = tempDirWithFiles("module-sync", { ...files, "a.test.cjs": test, "b.test.cjs": test });
    const cmd = [bunExe(), "test", "--parallel=2", "--no-require-module"];
    await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect((stdout + stderr).match(/^is .*/gm)).toEqual(["is CommonJS", "is CommonJS"]);
    expect(exitCode).toBe(0);
  });

  it.concurrent.each([
    ["ES module", "node", []],
    ["CommonJS", "node", ["--no-require-module"]],
    ["CommonJS", undefined, ["--no-require-module"]],
  ])("gives the %s as %s with %j, and the ES module to a bundle", async (expected, argv0, flags) => {
    const cwd = tempDirWithFiles("module-sync", {
      ...files,
      "entry.cjs": `console.log(require("first").name);`,
      "build.cjs": `
        require("./entry.cjs");
        Bun.build({ entrypoints: ["entry.cjs"], target: "node" })
          .then(({ outputs }) => outputs[0].text())
          .then(text => console.log(text.includes("ES module")));
      `,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), ...flags, "build.cjs"], argv0, cwd, env: bunEnv });
    expect(await proc.stdout.text()).toBe(expected + "\ntrue\n");
    expect(await proc.exited).toBe(0);
  });
});
