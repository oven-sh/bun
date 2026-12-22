import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { cases } from "../js/bun/resolve/commonjs-by-module-require-cases";
import { compileCommand } from "./harness/flags";
import { run } from "./harness/run";
import { test } from "./supported";

test("a file whose only CommonJS syntax is module.require() is a CommonJS module", async () => {
  const bodies = Object.values(cases);
  const load = bodies.map((_, index) => `require("./a${index}.js");\n`).join("");
  using dir = tempDir("aot-module-require", {
    "package.json": "{}\n",
    "b.js": `exports.x = 7;\n`,
    ...Object.fromEntries(
      bodies.map(([body], index) => [`a${index}.js`, `(0, function () { console.log(typeof this); })();\n${body}\n`]),
    ),
    "main.cjs": load,
    "a.test.js": `const { test } = require("bun:test");\ntest("loads", () => {\n${load}});\n`,
  });
  const folder = String(dir);
  const executable = join(folder, isWindows ? "program.exe" : "program");
  const built = await run([bunExe(), ...compileCommand, "main.cjs", "--outfile", executable], folder, bunEnv);
  expect(built.exitCode).toBe(0);
  const ran = await Promise.all(
    [
      [bunExe(), "main.cjs"],
      [executable],
      [bunExe(), "test", "./a.test.js"],
      [bunExe(), "test", "--aot", "./a.test.js"],
    ].map(command => run(command, folder, bunEnv)),
  );
  // An ES module is strict code, where `this` of a plain call is undefined.
  const right = { stdout: bodies.flatMap(([, output]) => ["object", output]), exitCode: 0 };
  const found = ran.map(({ stdout, exitCode }) => ({
    stdout: stdout.split("\n").filter(line => line && !line.startsWith("bun test")),
    exitCode,
  }));
  expect(found).toEqual([right, right, right, right]);
});

test("module.require() after 'var module' loads its file", async () => {
  const own = `{ require: name => ({ x: "own " + name }) }`;
  const wrapped = `const load = module.require; module.require = name => load.call(module, name);`;
  const choice = `const choose = isFirst => module.require(isFirst ? "./b.js" : "./c.js"); console.log(choose(true).x, choose(false).x);`;
  const bodies = [
    [`var module; console.log(module.require("./b.js").x);`, "7"],
    [`console.log(module.require("./b.js").x); var module;`, "7"],
    [`var module = module || ${own}; console.log(module.require("./b.js").x);`, "7"],
    [`var module; console.log(module?.require?.("./b.js").x);`, "7"],
    [`var module; const load = () => module["require"]("./b.js"); console.log(load().x);`, "7"],
    [
      `var module; console.log(module.require("./b.js").x); module = ${own}; console.log(module.require("./b.js").x);`,
      "7\nown ./b.js",
    ],
    [
      `var module; module.require = name => ({ x: "own " + name }); console.log(module.require("./b.js").x);`,
      "own ./b.js",
    ],
    [`var module = ${own}; console.log(module.require("./b.js").x);`, "own ./b.js"],
    [`var module; ${wrapped} console.log(module.require("./b.js").x);`, "7"],
    [`var module; ${wrapped} ${choice}`, "7 8"],
    [`var module = module || {}; ${wrapped} ${choice}`, "7 8"],
    [`${wrapped} ${choice}`, "7 8"],
  ];
  const found = await Promise.all(
    bodies.map(async ([body]) => {
      using dir = tempDir("aot-module-require-var", {
        "b.js": `exports.x = 7;\n`,
        "c.js": `exports.x = 8;\n`,
        "main.cjs": `${body}\n`,
      });
      const folder = String(dir);
      const executable = join(folder, isWindows ? "program.exe" : "program");
      const built = await run([bunExe(), ...compileCommand, "main.cjs", "--outfile", executable], folder, bunEnv);
      expect(built.exitCode).toBe(0);
      const { stdout, exitCode } = await run([executable], folder, bunEnv);
      return [body, stdout.trim(), exitCode];
    }),
  );
  expect(found).toEqual(bodies.map(([body, output]) => [body, output, 0]));
});

test("module.require() in a test calls what the file has put there", async () => {
  const replacements = {
    stored: [`module.require = name => ({ x: "own " + name });`, "own ./b.js"],
    assigned: [`Object.assign(module, { require: name => ({ x: "own " + name }) });`, "own ./b.js"],
    wrapped: [
      `const load = module.require; module.require = name => ({ x: "own " + load.call(module, name).x });`,
      "own 7",
    ],
    "put there by another file": [`require("./put.js")(module);`, "own ./b.js"],
    nothing: ["", "7"],
  };
  const calls = [
    `module.require("./b.js").x`,
    `module?.require("./b.js").x`,
    `module.require?.("./b.js").x`,
    `(() => module.require("./b.js").x)()`,
  ];
  const tests = Object.entries(replacements).map(([name, [replace]], index) => [
    `${index}.test.cjs`,
    `${replace}\ntest("${name}", () => {\n${calls.map(call => `  console.log(${call});\n`).join("")}});\n`,
  ]);
  using dir = tempDir("aot-module-require-in-a-test", {
    "package.json": "{}\n",
    "b.js": `exports.x = 7;\n`,
    "put.js": `module.exports = it => { it.require = name => ({ x: "own " + name }); };\n`,
    ...Object.fromEntries(tests),
    "builtins.test.cjs": `test("built-in modules", () => {
  console.log(module.require("bun:path") === require("path"), module.require(module.id === "" ? "bun:os" : "bun:path") === require("path"));
  module.require = name => "own " + name;
  console.log(module.require("bun:path"), module.require(module.id === "" ? "bun:os" : "bun:path"));
});\n`,
  });
  const right = Object.values(replacements).flatMap(([, output]) => calls.map(() => output));
  right.push("true true", "own path own path");
  for (const flags of [[], ["--aot"]]) {
    const { stdout, exitCode } = await run([bunExe(), "test", ...flags, "./"], String(dir), bunEnv);
    const printed = stdout.split("\n").filter(line => line && !line.startsWith("bun test"));
    expect({ flags, printed, exitCode }).toEqual({ flags, printed: right, exitCode: 0 });
  }
});
