import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A function written over one of node:module reads createRequire off what it is called on, or handed.

const bodies: Record<string, string> = {
  "off this": `m.isBuiltin = function () { return this.createRequire("/x")("os"); };\nconsole.log(typeof m.isBuiltin().EOL);`,
  "off this, in an arrow function": `m.register = function () { return (() => this.createRequire("/x")("os"))(); };\nconsole.log(typeof m.register().EOL);`,
  "off this, under a computed key": `const key = "create" + String("Require");\nm.wrap = function () { return this[key]("/x")("os"); };\nconsole.log(typeof m.wrap().EOL);`,
  "off this, for its resolve": `m.isBuiltin = function () { return this.createRequire("/x").resolve("os"); };\nconsole.log(m.isBuiltin());`,
  "off an argument": `m.isBuiltin = function (q) { return q.createRequire("/x")("os"); };\nconsole.log(typeof m.isBuiltin(m).EOL);`,
  "off the first of the arguments": `m.wrap = function () { return arguments[0].createRequire("/x")("os"); };\nconsole.log(typeof m.wrap(m).EOL);`,
  "off an argument of a global function": `globalThis.isNaN = function (q) { return q.createRequire("/x")("os"); };\nconsole.log(typeof isNaN(m).EOL, typeof globalThis.isNaN(m).EOL);`,
  "handed on as require": `m.isBuiltin = function (q) { return q("os"); };\nconsole.log(typeof m.isBuiltin(require).EOL);`,
  "off this, with a name that does not exist": `m.isBuiltin = function () { try { this.createRequire("/x")("./nowhere"); } catch (e) { return "threw"; } };\nconsole.log(m.isBuiltin());`,
};

for (const [name, body] of Object.entries(bodies)) {
  test(`createRequire ${name}`, async () => {
    using dir = tempDir("aot-create-require", {
      "main.cjs": `const m = require("node:module");\n${body}\n`,
    });
    const plain = await run([bunExe(), "main.cjs"], String(dir), bunEnv);
    const built = await run(
      [bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", "x"],
      String(dir),
      bunEnv,
    );
    expect(built.exitCode).toBe(0);
    const compiled = await run([`${dir}/x${process.platform === "win32" ? ".exe" : ""}`], String(dir), bunEnv);
    expect(compiled.stdout).toBe(plain.stdout);
    expect(plain.exitCode).toBe(0);
    expect(compiled.exitCode).toBe(0);
  });
}
