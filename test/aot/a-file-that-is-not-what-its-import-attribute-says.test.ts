import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";
import { test } from "./supported";

// `with { type: "json" }` says how a file is read, whatever its name says. The loader of the run time loads the files that the build does not hold, and has
// to hear of the attribute: by the name alone it reads a .jsonc with its comment, a .toml as TOML and a .txt as a string.
const say = (name: string, value: string) => `console.log("SEEN ${name} | " + JSON.stringify(${value}));`;
const testFile = (name: string, imports: string, value: string) =>
  `import { test } from "bun:test";\n${imports}\ntest(${JSON.stringify(name)}, () => { ${say(name, value)} });\n`;

const files: Record<string, string> = {
  "package.json": `{ "name": "p", "type": "module" }`,
  "comment.jsonc": `{\n  // a comment\n  "a": 1\n}\n`,
  "cut-off.txt": `{"a":1,\n`,
  "table.toml": `a = 1\n`,
  "good.txt": `{"a":1}\n`,
  "page.html": `<!doctype html><title>a page</title>\n`,
  "passes-on.js": `export { default as passedOn } from "./cut-off.txt" with { type: "json" };\n`,

  // The text is no JSON: plain `bun test` refuses the file that imports it. A compiled run leaves such a file to the loader.
  "a.test.js": testFile("a comment", `import x from "./comment.jsonc" with { type: "json" };`, "x"),
  "b.test.js": testFile("cut off", `import x from "./cut-off.txt" with { type: "json" };`, "x"),
  "c.test.js": testFile("toml", `import x from "./table.toml" with { type: "json" };`, "x"),
  "d.test.js": testFile("a namespace", `import * as all from "./cut-off.txt" with { type: "json" };`, "all.default"),

  // The same files read as their names say, or as text, are fine, also beside a file that asks for JSON.
  "f.test.js": testFile("by its name", `import x from "./comment.jsonc";\nimport y from "./table.toml";`, "[x, y]"),
  "g.test.js": testFile("as text", `import x from "./cut-off.txt" with { type: "text" };`, "x"),
  "h.test.js": testFile("no attribute", `import x from "./cut-off.txt";`, "x"),
  "i.test.js": testFile("toml as text", `import x from "./table.toml" with { type: "text" };`, "x"),
  "j.test.js": testFile("json in a txt", `import x from "./good.txt" with { type: "json" };`, "x"),
  "k.test.js": testFile(
    "twice in one file",
    `import x from "./comment.jsonc";\nimport y from "./comment.jsonc" with { type: "text" };`,
    "[x, y]",
  ),

  // The attributes of `export .. from` hold too.
  "e.test.js": testFile("through a helper", `import { passedOn } from "./passes-on.js";`, "passedOn"),

  // A query makes one more instance of the file, which only the loader makes. A page is bundled when it is served.
  "l.test.js": testFile("a query", `import x from "./good.txt?again" with { type: "json" };`, "x"),
  "m.test.js": testFile("a page as text", `import x from "./page.html" with { type: "text" };`, "x"),

  "n.test.js": `import { test } from "bun:test";
test("import()", async () => {
  for (const name of ["./comment.jsonc", "./cut-off.txt", "./table.toml"]) {
    let said;
    try {
      said = (await import(name, { with: { type: "json" } })).default;
    } catch (error) {
      said = error.name + ": " + error.message;
    }
    ${say("import() of a name", "[name, said]")}
  }
  let said;
  try {
    said = (await import("./cut-off.txt", { with: { type: "json" } })).default;
  } catch (error) {
    said = error.name + ": " + error.message;
  }
  ${say("import() of a text", "said")}
});
`,
};

async function seenIn(words: string | undefined, ...flags: string[]) {
  using dir = tempDir("aot-import-attributes", files);
  const env = words ? { ...bunEnv, BUN_DEBUG_TEST_AOT_WORDS: words } : bunEnv;
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", "--isolate", ...flags], String(dir), env);
  const seen = stdout.split("\n").filter(line => line.startsWith("SEEN "));
  const said = stderr.split("\n").filter(line => /^(\w*Error|error): |^ *\d+ (pass|fail|error)s?$/.test(line));
  return { seen: seen.sort(), said: said.map(line => line.trim()).sort(), exitCode };
}

test("in an executable, a typed and an untyped re-export of a JSON file are one module", async () => {
  using dir = tempDir("aot-re-export-attributes", {
    "main.js": `import { a } from "./all.js"; import same from "./a.json"; console.log(a.key, a === same);`,
    "all.js": `export * from "./typed.js"; export * from "./untyped.js";`,
    "typed.js": `export { default as a } from "./a.json" with { type: "json" };`,
    "untyped.js": `export { default as a } from "./a.json";`,
    "a.json": `{ "key": 1 }`,
  });
  const expected = { stdout: "1 true\n", stderr: "", exitCode: 0 };
  expect(await run([bunExe(), "main.js"], String(dir))).toEqual(expected);
  const build = await run([bunExe(), "build", "--compile", "--aot", "main.js", "--outfile=out"], String(dir));
  expect(build).toMatchObject({ exitCode: 0 });
  expect(await run([join(String(dir), "out")])).toEqual(expected);
}, 240_000);

test("a test run reads a file as the import asks", async () => {
  const [plain, one] = await Promise.all([seenIn(undefined), seenIn("TestRunLayers:0", "--aot")]);
  expect(plain.said).toContain("5 fail");
  expect(plain.said.filter(line => line.startsWith("SyntaxError: JSON Parse error")).length).toBe(5);
  expect(plain.said).toContain("9 pass");
  expect(plain.exitCode).toBe(1);
  expect(one).toEqual(plain);
}, 240_000);
