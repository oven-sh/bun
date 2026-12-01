// A CommonJS file gets the module object of the file that requires it as `module.parent`. What it does to `exports` there is what the next require() of that file answers:
// the value of a getter (asked once by each require()), undefined behind a delete, what is laid on without a setter.
// A file whose own text names `module.parent` or `module.id`, or that may run again, answered its old exports.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { run } from "./harness/run";

raiseDefaultTimeout(240_000);

const ownTexts: Record<string, string> = {
  nothing: ``,
  parent: `globalThis.own = () => typeof module.parent;`,
  id: `globalThis.own = () => typeof module.id;`,
  compared: `globalThis.own = () => typeof module;`,
  exports: `globalThis.own = () => typeof exports.tag;`,
  handedOn: `globalThis.own = () => String(module);`,
};
const deeds: Record<string, string> = {
  getter: `Object.defineProperty(module.parent, "exports", { get() { globalThis.asked++; return { tag: "got" }; }, configurable: true });`,
  deletion: `delete module.parent.exports;`,
  readOnly: `Object.defineProperty(module.parent, "exports", { value: { tag: "laid" }, writable: false, configurable: true });`,
  store: `module.parent.exports = { tag: "stored" };`,
  frozen: `module.parent.exports = { tag: "frozen" }; Object.freeze(module.parent);`,
};
const moments: Record<string, string> = {
  duringItsRun: `require("./deed.cjs").deed();`,
  behindItsRun: `globalThis.later = () => require("./deed.cjs").deed();`,
};

function filesOf(form: "straight" | "called") {
  const files: Record<string, string> = {};
  let main = `globalThis.asked = 0;\nconst tag = value => (value === undefined ? "undefined" : value.tag);\nconst ask = call => tag(call());\n`;
  for (const [own, ownText] of Object.entries(ownTexts)) {
    for (const [deed, deedText] of Object.entries(deeds)) {
      for (const [moment, momentText] of Object.entries(moments)) {
        const name = `${own}-${deed}-${moment}`;
        files[`${name}/a.cjs`] = `module.exports = { tag: "real" };\n${ownText}\n${momentText}\n`;
        files[`${name}/deed.cjs`] = `exports.deed = function () { ${deedText} };\n`;
        const asked = form === "straight" ? `tag(require("./${name}/a.cjs"))` : `ask(() => require("./${name}/a.cjs"))`;
        main += `globalThis.later = globalThis.own = () => {}; asked = 0;\n{ const first = ${asked}; later(); const second = ${asked}; own(); const third = ${asked}; console.log("${name}", first, second, third, asked); }\n`;
      }
    }
  }
  files["main.cjs"] = main;
  return files;
}

for (const form of ["straight", "called"] as const) {
  test.concurrent(`require() in ${form === "straight" ? "the body of a file" : "functions"}`, async () => {
    using dir = tempDir("aot-laid-on-module-object", filesOf(form));
    const directory = String(dir);
    const executable = join(directory, isWindows ? "program.exe" : "program");
    const [plain, built] = await Promise.all([
      run([bunExe(), "main.cjs"], directory, bunEnv),
      run([bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", executable], directory),
    ]);
    expect(built.exitCode).toBe(0);
    const compiled = await run([executable], directory, bunEnv);
    expect(plain.stdout).toContain("parent-getter-behindItsRun real got got 2\n");
    expect(compiled.stdout.split("\n")).toEqual(plain.stdout.split("\n"));
    expect([compiled.exitCode, plain.exitCode]).toEqual([0, 0]);
  });
}
