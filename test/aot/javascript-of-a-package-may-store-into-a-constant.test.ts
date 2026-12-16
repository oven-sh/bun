// A store into a constant or an import throws where it runs. In a package's JavaScript, which `bun check` does not look into, it stops no build.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { run } from "./harness/run";
import { test } from "./supported";

raiseDefaultTimeout(120_000);

const stores = `let log = [];
const out = [];
const say = value => { log.push(String(value)); return value; };
const outer = 1;
function row(name, run) {
  log = [];
  let end;
  try { end = "gives " + String(run()); } catch (error) { end = String(error); }
  out.push(name + " | " + log.join(",") + " | " + end);
}
row("assignment", () => { const x = 1; x = say(2); });
row("outer", () => { try { outer = say(2); } catch {} return outer; });
row("compound", () => { const x = say(1); x += say(2); });
row("prefix", () => { const x = 1; ++x; });
row("postfix", () => { const x = 1; x--; });
row("and stays", () => { const x = 0; return x &&= say(2); });
row("and throws", () => { const x = 1; return x &&= say(2); });
row("or stays", () => { const x = 1; return x ||= say(2); });
row("nullish throws", () => { const x = null; return x ??= say(2); });
row("array pattern", () => { const x = 1; let y; [y, x] = [say(1), say(2)]; });
row("object pattern", () => { const x = 1; ({ a: x } = { get a() { return say("a"); } }); });
row("rest", () => { const x = 1; ({ ...x } = { a: say(1) }); });
row("for of", () => { const x = 1; for (x of { [Symbol.iterator]: () => ({ next: () => ({ value: say(1), done: false }), return: () => ({ b: say("closed") }) }) }) say("body"); });
row("for of empty", () => { const x = 1; for (x of []) say("body"); return x; });
row("for in", () => { const x = 1; for (x in { a: say(1) }) say("body"); });
row("for", () => { for (const i = 0; i < 2; i++) say("turn"); });
row("dead zone", () => { x = say(1); const x = 2; });
row("never runs", () => { const x = 1; if (say(false)) x = 2; return x; });
row("caught", () => { const x = 1; try { x = 2; say("not here"); } catch (error) { return error.constructor === TypeError; } });
row("many times", () => { const x = 1; let sum = 0; for (let i = 0; i < 20000; i++) try { x = i; } catch { sum += x; } return sum; });
`;
const importStores = `import * as star from "./other.mjs";
import { live, bump } from "./other.mjs";
${stores}
row("import", () => { live = say(2); });
row("import logical", () => live ||= say(2));
row("import kept", () => { try { live = 5; } catch {} bump(); return live; });
row("star", () => { star = say(2); });
row("member of a star", () => { star.live = say(2); });
row("new member of a star", () => { star.other = say(2); });
row("delete", () => delete star.live);
row("delete what is not there", () => delete star.other);
export { out };
`;
const other = `export let live = 1;\nexport function bump() { live++; }\n`;

for (const [title, files] of [
  ["CommonJS code", { "index.js": `${stores}exports.out = out;\n` }],
  ["an ES module", { "index.js": importStores.replaceAll("other.mjs", "other.js"), "other.js": other }],
] as const) {
  test(`${title} of a package that assigns to constants builds, and throws where it runs`, async () => {
    const type = title === "CommonJS code" ? "commonjs" : "module";
    using dir = tempDir("aot-constants-of-a-package", {
      "package.json": `{ "name": "p" }`,
      "main.mjs": `import { out } from "pkg";\nconsole.log(out.join("\\n"));\n`,
      "node_modules/pkg/package.json": JSON.stringify({ name: "pkg", version: "1.0.0", type, main: "index.js" }),
      ...Object.fromEntries(Object.entries(files).map(([name, text]) => [`node_modules/pkg/${name}`, text])),
    });
    const plain = await run([bunExe(), "main.mjs"], String(dir), bunEnv);
    expect(plain.stdout.trim().split("\n").length).toBe(title === "CommonJS code" ? 20 : 28);
    const build = await run(
      [bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile=main"],
      String(dir),
      bunEnv,
    );
    expect(build.exitCode, build.stderr).toBe(0);
    const compiled = await run([`${dir}/main`], String(dir), bunEnv);
    expect(compiled.stdout).toBe(plain.stdout);
    expect(compiled.exitCode).toBe(0);
  });
}

test("an assignment to a constant in a file of the program stops the build", async () => {
  using dir = tempDir("aot-constants-of-a-program", {
    "main.mjs": `import { live } from "./other.mjs";\nconst x = 1;\nif (process.argv[9]) x = 2;\nif (process.argv[9]) live = 2;\n`,
    "other.mjs": other,
  });
  const build = await run([bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile=main"], String(dir), bunEnv);
  expect(build.stderr).toContain("TS2588: Cannot assign to 'x' because it is a constant.");
  expect(build.stderr).toContain("TS2632: Cannot assign to 'live' because it is an import.");
  expect(build.exitCode).toBe(1);
});
