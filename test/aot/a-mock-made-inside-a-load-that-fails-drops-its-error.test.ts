import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// The factory of one mock makes a mock of another file that the same load leads to, and throws.
// The next import calls the factory again. It makes no mock this time, so its error stays.
function projectOf(kind: "sync" | "async" | "timer") {
  const start = kind === "sync" ? "() => {" : "async () => {";
  const wait = kind === "timer" ? "await new Promise(done => setTimeout(done, 5));\n  " : "";
  return {
    "package.json": `{ "name": "made-up", "type": "module" }\n`,
    "salt.mjs": `export const salt = () => "salt";\n`,
    "yeast.mjs": `export const yeast = () => "yeast";\n`,
    "loaf.mjs": `import { yeast } from "./yeast.mjs";\nimport { salt } from "./salt.mjs";\nexport const loaf = () => yeast() + " and " + salt();\n`,
    "roll.mjs": `import { yeast } from "./yeast.mjs";\nexport const roll = () => yeast();\n`,
    "a_test.mjs": `import { test, vi } from "bun:test";
let calls = 0;
const load = async (when, start) => {
  try {
    await start();
    console.log("SAID", when, "loaded");
  } catch (error) {
    console.log("SAID", when, error.message);
  }
};
test("a factory throws", async () => {
  vi.doMock("./yeast.mjs", ${start}
  console.log("SAID factory", ++calls);
  if (calls === 1) vi.doMock("./salt.mjs", () => ({ salt: () => "no salt" }));
  ${wait}throw new Error("stale " + calls);
  });
  await load("first", () => import("./loaf.mjs"));
  await load("second", () => import("./loaf.mjs"));
  await load("third", () => import("./loaf.mjs"));
  await load("roll", () => import("./roll.mjs"));
});
`,
  };
}

async function linesOf(kind: "sync" | "async" | "timer", ...flags: string[]) {
  using dir = tempDir("aot-a-mock-inside-a-load-that-fails", projectOf(kind));
  const { stdout } = await run([bunExe(), "test", ...flags, "./a_test.mjs"], String(dir), { ...bunEnv, NO_COLOR: "1" });
  return stdout.split("\n").filter(line => line.startsWith("SAID"));
}

for (const kind of ["sync", "async", "timer"] as const) {
  test(`a mock made inside a load that fails drops the error that the load kept, ${kind} factory`, async () => {
    const plain = await linesOf(kind);
    expect(plain).toEqual([
      "SAID factory 1",
      "SAID first stale 1",
      "SAID factory 2",
      "SAID second stale 2",
      "SAID third stale 2",
      "SAID roll stale 2",
    ]);
    expect(await linesOf(kind, "--aot")).toEqual(plain);
  });
}
