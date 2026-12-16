import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// The factory of another mock mocks a file that the import under way has fetched already: that import runs the file and links to it.
// `bun test` holds that run under the file's own key and lets go of it. A later run of the test file, a later mock and vi.importActual() run the file anew.
const projectOf = (rest: string) => ({
  "package.json": `{ "name": "made-up", "type": "module" }\n`,
  "flour.mjs": `console.log("SAID run flour");\nlet spoons = 0;\nexport const flour = () => "flour " + ++spoons;\n`,
  "water.mjs": `console.log("SAID run water");\nexport const water = () => "water";\n`,
  "dough.mjs": `import { flour } from "./flour.mjs";
import { water } from "./water.mjs";
console.log("SAID run dough");
export const dough = () => flour() + " and " + water();
`,
  "a_test.mjs": `import { test, vi } from "bun:test";
vi.mock("./water.mjs", async () => {
  console.log("SAID factory");
  vi.doMock("./flour.mjs", () => ({ flour: () => "chalk" }));
  return { water: () => "milk" };
});
test("the import that calls the factory", async () => {
  console.log("SAID", (await import("./dough.mjs")).dough());
});
${rest}`,
});

async function linesOf(project: Record<string, string>, ...flags: string[]) {
  using dir = tempDir("aot-an-import-under-way-ran-it", project);
  const { stdout } = await run([bunExe(), "test", ...flags, "./a_test.mjs"], String(dir), { ...bunEnv, NO_COLOR: "1" });
  return stdout.split("\n").filter(line => line.startsWith("SAID"));
}

const firstImport = ["SAID factory", "SAID run flour", "SAID run dough", "SAID flour 1 and milk"];

test("the second run of the test file runs it again", async () => {
  const project = projectOf(`test("the mock stands for the next import", async () => {
  console.log("SAID", (await import("./dough.mjs")).dough());
});
`);
  const oneRun = [...firstImport, "SAID run dough", "SAID chalk and milk"];
  const plain = await linesOf(project, "--rerun-each=2");
  expect(plain).toEqual([...oneRun, ...oneRun]);
  expect(await linesOf(project, "--rerun-each=2", "--aot")).toEqual(plain);
});

test("a later mock of it in the same test file", async () => {
  const project = projectOf(`test("another mock", async () => {
  vi.doUnmock("./flour.mjs");
  vi.doMock("./water.mjs", async () => {
    console.log("SAID second factory");
    vi.doMock("./flour.mjs", () => ({ flour: () => "sand" }));
    return { water: () => "oil" };
  });
  console.log("SAID", (await import("./dough.mjs")).dough());
});
`);
  const plain = await linesOf(project);
  expect(plain).toEqual([
    ...firstImport,
    "SAID second factory",
    "SAID run flour",
    "SAID run dough",
    "SAID flour 1 and oil",
  ]);
  expect(await linesOf(project, "--aot")).toEqual(plain);
});

test("vi.importActual() of it", async () => {
  const project = projectOf(`test("the original", async () => {
  console.log("SAID actual", (await vi.importActual("./flour.mjs")).flour());
  console.log("SAID actual", (await vi.importActual("./flour.mjs")).flour());
});
`);
  const plain = await linesOf(project);
  expect(plain).toEqual([...firstImport, "SAID run flour", "SAID actual flour 1", "SAID actual flour 2"]);
  expect(await linesOf(project, "--aot")).toEqual(plain);
});
