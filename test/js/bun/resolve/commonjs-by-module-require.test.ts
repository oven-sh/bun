import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { cases } from "./commonjs-by-module-require-cases";

async function run(cwd: string, ...args: string[]) {
  await using proc = Bun.spawn({ cmd: [bunExe(), ...args], env: bunEnv, cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

for (const [name, [body, output]] of Object.entries(cases)) {
  const files = { "b.js": `exports.x = 7;\n`, "a.js": `${body}\n` };
  const right = { stdout: output + "\n", stderr: "", exitCode: 0 };

  test.concurrent(`a file whose only CommonJS syntax is ${name} is a CommonJS module`, async () => {
    using dir = tempDir("module-require", {
      ...files,
      "main.cjs": `require("./a.js");\n`,
      "main.mjs": `import "./a.js";\n`,
    });
    const cwd = String(dir);
    const ran = await Promise.all([run(cwd, "a.js"), run(cwd, "main.cjs"), run(cwd, "main.mjs")]);
    expect(ran).toEqual([right, right, right]);
  });
}

test.concurrent("module.require() loads a module in an ES module as require() does", async () => {
  const body = `console.log(module.require("./b.js").x, require("./b.js").x);\n`;
  using dir = tempDir("module-require", {
    "b.js": `exports.x = 7;\n`,
    "a.mjs": body,
    "with-an-import.js": `import "./b.js";\n${body}`,
    "with-an-export.ts": `${body}export const a: number = 1;\n`,
    "with-await.js": `await 0;\n${body}`,
    "in-a-module-package/package.json": `{ "type": "module" }\n`,
    "in-a-module-package/a.js": body.replaceAll("./b.js", "../b.js"),
  });
  const cwd = String(dir);
  const right = { stdout: "7 7\n", stderr: "", exitCode: 0 };
  const files = ["a.mjs", "with-an-import.js", "with-an-export.ts", "with-await.js", "in-a-module-package/a.js"];
  expect(await Promise.all(files.map(file => run(cwd, file)))).toEqual(files.map(() => right));
});

test.concurrent("a file of a module package that only calls module.require() is an ES module", async () => {
  using dir = tempDir("module-require-alone", {
    "package.json": `{ "type": "module" }\n`,
    "b.cjs": `exports.x = 7;\n`,
    "a.js": `const { x } = module.require("./b.cjs");\nconst exports = (function () { return typeof this; })();\nconsole.log(x, exports);\n`,
    "main.js": `import * as names from "./a.js";\nconsole.log(Object.keys(names));\n`,
  });
  const cwd = String(dir);
  expect(await Promise.all([run(cwd, "a.js"), run(cwd, "main.js")])).toEqual([
    { stdout: "7 undefined\n", stderr: "", exitCode: 0 },
    { stdout: "7 undefined\n[]\n", stderr: "", exitCode: 0 },
  ]);
});

test.concurrent("module.require() knows a built-in module by the names that require() knows", async () => {
  const builtins = `[module.require("bun:path"), module.require(module.id === "" ? "bun:os" : "bun:path")]`;
  using dir = tempDir("module-require-builtin", {
    "a.cjs": `console.log(${builtins}.map(it => it === require("bun:path")));\n`,
    "replaced.cjs": `module.require = name => name;\nconsole.log(${builtins});\n`,
  });
  const cwd = String(dir);
  expect(await Promise.all([run(cwd, "a.cjs"), run(cwd, "replaced.cjs")])).toEqual([
    { stdout: "[ true, true ]\n", stderr: "", exitCode: 0 },
    { stdout: `[ "path", "path" ]\n`, stderr: "", exitCode: 0 },
  ]);
});

const replacements = {
  "module.require = ...": [`module.require = name => ({ x: "own " + name });`, "own ./b.js"],
  "Object.assign()": [`Object.assign(module, { require: name => ({ x: "own " + name }) });`, "own ./b.js"],
  "a function that gets the module": [
    `(it => {
      const load = it.require;
      it.require = name => ({ x: "own " + load.call(it, name).x });
    })(module);`,
    "own 7",
  ],
};

for (const [name, [replace, output]] of Object.entries(replacements)) {
  test.concurrent(`module.require() calls what the file has put there with ${name}`, async () => {
    const body = `${replace}\nconsole.log(module.require("./b.js").x, require("./b.js").x);\n`;
    using dir = tempDir("module-require-replaced", {
      "b.js": `exports.x = 7;\n`,
      "a.cjs": body,
      "a.ts": body,
      "in-a-module-package/package.json": `{ "type": "module" }\n`,
      "in-a-module-package/b.js": `exports.x = 7;\n`,
      "in-a-module-package/a.cjs": body,
      "a.test.cjs": `${body}test("a", () => {});\n`,
    });
    const cwd = String(dir);
    const right = { stdout: `${output} 7\n`, stderr: "", exitCode: 0 };
    const files = ["a.cjs", "a.ts", "in-a-module-package/a.cjs"];
    expect(await Promise.all(files.map(file => run(cwd, file)))).toEqual(files.map(() => right));
    const { stdout, exitCode } = await run(cwd, "test", "./a.test.cjs");
    expect({ line: stdout.split("\n")[1], exitCode }).toEqual({ line: `${output} 7`, exitCode: 0 });
  });
}
