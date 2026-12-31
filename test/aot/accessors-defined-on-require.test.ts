import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// require.__defineGetter__() replaces a member of require, as Object.defineProperty() does.

const getter = `"resolve", () => () => "replaced"`;
const programs: Record<string, string> = {
  "__defineGetter__()": `require.__defineGetter__(${getter});\nconsole.log(require.resolve("./main.cjs"));`,
  "__defineGetter__() of an alias": `const load = require;\nload.__defineGetter__(${getter});\nconsole.log(require.resolve("./main.cjs"));`,
  "__defineGetter__() under a computed key": `const key = ["__define", "Getter__"].join("");\nrequire[key](${getter});\nconsole.log(require.resolve("./main.cjs"));`,
  "__defineSetter__()": `require.__defineSetter__("resolve", value => console.log("set", value));\nrequire.resolve = 1;\nconsole.log(typeof require.resolve);`,
  "Object.defineProperty()": `Object.defineProperty(require, "resolve", { get: () => () => "replaced" });\nconsole.log(require.resolve("./main.cjs"));`,
  "neither": `console.log(require.resolve("./main.cjs").endsWith("main.cjs"), require.hasOwnProperty("resolve"));`,
};

for (const [name, source] of Object.entries(programs)) {
  test(name, async () => {
    using dir = tempDir("aot-require-accessor", { "main.cjs": source + "\n" });
    const executable = process.platform === "win32" ? "x.exe" : "x";
    const [plain, built] = await Promise.all([
      run([bunExe(), "main.cjs"], String(dir), bunEnv),
      run([bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", executable], String(dir), bunEnv),
    ]);
    expect(built.exitCode).toBe(0);
    const compiled = await run([`${dir}/${executable}`], String(dir), bunEnv);
    expect(compiled.stdout).toBe(plain.stdout);
    expect(compiled.exitCode).toBe(plain.exitCode);
  });
}
