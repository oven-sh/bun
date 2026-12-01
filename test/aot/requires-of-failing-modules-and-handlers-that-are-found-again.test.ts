import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// require() of an ES module asks whether the graph leads back to a CommonJS file that runs. The answer is kept for the modules of the graph while the same files run, so every round here has another set of running files
// or another graph above the same modules. The graph below "broken" cannot be linked: it is asked again at every require().
const chain = 12;
const files: Record<string, string> = {
  "package.json": `{ "name": "failing", "type": "module" }`,
  "bottom.cjs": `exports.a = 1;`,
  [`broken_${chain}.mjs`]: `import { nope } from "./bottom.cjs";\nexport const v = nope;`,
  "well.mjs": `export const v = 1;`,
  "early.cjs": `exports.name = "early";\nsay("early", attempt(() => require("./leads_to_early.mjs")), attempt(() => require("./well_above.mjs")), attempt(() => require("./broken_above.mjs")));\nexports.end = true;`,
  "late.cjs": `exports.name = "late";\nrequire("./loads_inner.mjs");\nsay("late", attempt(() => require("./leads_to_early.mjs")), attempt(() => require("./leads_to_late.mjs")), attempt(() => require("./broken_above.mjs")), attempt(() => require("./well_above.mjs")));\nexports.end = true;`,
  "loads_late.mjs": `import "./late.cjs";\nimport "./shared.mjs";\nexport const v = "loads late";`,
  "loads_inner.mjs": `import "./inner.cjs";\nexport const v = "loads inner";`,
  "inner.cjs": `exports.name = "inner";\nsay("inner", attempt(() => require("./broken_above.mjs")), attempt(() => require("./broken_2.mjs")), attempt(() => require("./leads_to_inner.mjs")), attempt(() => require("./well_above.mjs")), attempt(() => require("./leads_to_early.mjs")));\nexports.end = true;`,
  "leads_to_inner.mjs": `import * as i from "./inner.cjs";\nexport const v = "inner through " + Object.keys(i).sort().join();`,
  "leads_to_early.mjs": `import * as e from "./early.cjs";\nexport const v = "early through " + Object.keys(e).sort().join();`,
  "leads_to_late.mjs": `import * as l from "./late.cjs";\nexport const v = "late through " + Object.keys(l).sort().join();`,
  "well_above.mjs": `import { v as w } from "./well.mjs";\nimport { v as x } from "./shared.mjs";\nexport const v = "well " + w + x;`,
  "shared.mjs": `export const v = 2;`,
  "broken_above.mjs": `import { v as w } from "./broken_1.mjs";\nimport { v as x } from "./shared.mjs";\nexport const v = "broken " + w + x;`,
  "entry.cjs": `globalThis.say = (...words) => console.log(...words);
globalThis.attempt = load => { try { return load().v; } catch (error) { return error.name + " " + error.message.replace(/ in module .*/, ""); } };
say("entry 1", attempt(() => require("./broken_above.mjs")), attempt(() => require("./well_above.mjs")));
require("./early.cjs");
say("entry 2", attempt(() => require("./leads_to_early.mjs")), attempt(() => require("./broken_above.mjs")));
require("./loads_late.mjs");
say("entry 3", attempt(() => require("./leads_to_late.mjs")), attempt(() => require("./leads_to_early.mjs")), attempt(() => require("./broken_above.mjs")));
const links = [${Array.from({ length: chain - 1 }, (_, k) => `() => require("./broken_${k + 1}.mjs")`).join()}];
let failures = 0;
for (let round = 0; round < 40; round++) failures += attempt(links[round % links.length]).startsWith("SyntaxError");
say("entry 4", failures, attempt(() => require("./broken_above.mjs")), attempt(() => require("./broken_${chain}.mjs")));
`,
};
for (let k = 1; k < chain; k++)
  files[`broken_${k}.mjs`] = `import { v as w } from "./broken_${k + 1}.mjs";\nexport const v = w;`;

// The place of the handler found last is kept for the next throw of the same function: the sites throw in rising, falling and mixed order, beside a second function, below a finally and where no handler is.
const sites = 120;
files["handlers.cjs"] = `const log = [];
function fails(what) { throw new Error(what); }
function caught(order, name) {
  for (const k of order) {
    switch (k) {
${Array.from({ length: sites }, (_, k) => `      case ${k}: try { fails(name + ${k}); } catch (error) { log.push(error.message); } break;`).join("\n")}
    }
  }
}
function second(k) {
  try {
    try { fails("inner " + k); } finally { log.push("finally " + k); }
  } catch (error) { log.push("outer " + error.message); }
  try { fails("later " + k); } catch { log.push("later " + k); }
  return k;
}
function passes(k) { fails("passes " + k); }
const numbers = Array.from({ length: ${sites} }, (_, k) => k);
caught(numbers, "rising ");
caught(numbers.slice().reverse(), "falling ");
caught(numbers.map(k => (k * 37) % ${sites}), "mixed ");
for (const k of numbers.filter(k => k % 7 === 0)) { caught([k], "single "); second(k); try { passes(k); } catch (error) { log.push(error.message); } }
let deep = 0;
(function again(k) { if (k === 0) return; try { second(k); fails("deep " + k); } catch (error) { deep++; again(k - 1); } })(40);
console.log(log.length, log.join("|").length, deep);
console.log(log.filter((_, k) => k % 11 === 0).join("\\n"));
`;

test("require() of failing graphs and handlers found again answer as without compiled code", async () => {
  using dir = tempDir("aot-requires-of-failing-modules", files);
  for (const entry of ["entry.cjs", "handlers.cjs"]) {
    const plain = await run([bunExe(), "./" + entry], String(dir), { ...bunEnv, NO_COLOR: "1" });
    expect({ exitCode: plain.exitCode, printsSomething: plain.stdout.length > 100 }).toEqual({
      exitCode: 0,
      printsSomething: true,
    });
    const executable = join(String(dir), "compiled-" + entry.replace(".cjs", ""));
    const build = await run(
      [bunExe(), "build", "--no-install", "--compile", "--aot", "--production", "./" + entry, "--outfile", executable],
      String(dir),
      bunEnv,
    );
    expect({ exitCode: build.exitCode, stderr: build.exitCode ? build.stderr : "" }).toEqual({
      exitCode: 0,
      stderr: "",
    });
    const compiled = await run([executable], String(dir), { ...bunEnv, NO_COLOR: "1" });
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
  }
}, 180_000);
