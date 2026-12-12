import { describe, expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";
import { run } from "./harness/run";

const forms: [what: string, text: string][] = [
  ["a property of an object", `const held = { it: require };\nconsole.log(held.it("./part.cjs").name);`],
  ["a property of the same name", `const held = { require };\nconsole.log(held.require("./part.cjs").name);`],
  [
    "a property of a parameter",
    `function f(held) { return held.require("./part.cjs").name; }\nconsole.log(f({ require }));`,
  ],
  ["a property that is stored", `const held = {};\nheld.it = require;\nconsole.log(held.it("./part.cjs").name);`],
  ["an export", `exports.it = require;\nconsole.log(exports.it("./part.cjs").name);`],
  ["a parameter", `function f(load) { return load("./part.cjs").name; }\nconsole.log(f(require));`],
];

const parts: [what: string, text: string][] = [
  ["writes a name", `exports.name = "part";`],
  ["mentions the global object", `globalThis.seen = 1;\nexports.name = "part";`],
  ["reads the environment", `exports.home = process.env.HOME;\nexports.name = "part";`],
  ["holds a handler", `try {\n  null.x;\n} catch {\n  exports.name = "part";\n}`],
  ["has an async function", `exports.later = async () => 1;\nexports.name = "part";`],
  ["loads a built-in module", `exports.path = require("node:path");\nexports.name = "part";`],
  ["loads a file by an unknown name", `exports.load = name => require(name);\nexports.name = "part";`],
];

(unsupported ? describe.skip : describe)("an executable holds a file that a held require loads", () => {
  const cases = [
    ...forms.map(([what, text]) => [what, text, parts[0][1]]),
    ...parts.slice(1).map(([what, part]) => [`a file that ${what}`, forms[0][1], part]),
  ];
  for (const [what, text, part] of cases) {
    test.concurrent(what, async () => {
      using dir = tempDir("aot-held-require", {
        "main.cjs": `${text}\n`,
        "part.cjs": `${part}\n`,
      });
      using elsewhere = tempDir("aot-held-require-elsewhere", {});
      const executable = join(String(elsewhere), isWindows ? "x.exe" : "x");
      const built = await run(
        [bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", executable],
        String(dir),
        bunEnv,
      );
      expect(built.exitCode).toBe(0);
      const ran = await run([executable], String(elsewhere), bunEnv);
      expect(ran.stderr).toBe("");
      expect(ran.stdout).toBe("part\n");
      expect(ran.exitCode).toBe(0);
    });
  }
});
