// Many imports wait for a factory that never settles, above one long chain of files. Each mock laid meanwhile asks which of those imports still wait.
// Asking each of them with a walk of its own over the whole chain costs the square of the imports for every mock. One walk answers for all of them.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { run } from "./harness/run";
import { testOneByOne as test } from "./supported";

raiseDefaultTimeout(120_000);

const rounds = 400;

async function spend(imports: number, mockLaidMeanwhile: string) {
  const files: Record<string, string> = {
    "package.json": `{ "name": "made-up", "type": "module" }`,
    "m0.mjs": `export const v = 0;`,
    "side.mjs": `export const s = 0;`,
    "other.mjs": `export const o = 0;`,
    "user.mjs": `import { s } from "./side.mjs";\nexport const u = s;`,
    "a.test.mjs": `import { test, expect, vi } from "bun:test";
let calls = 0;
const never = () => { calls++; return new Promise(() => {}); };
const spent = () => { const { user, system } = process.cpuUsage(); return user + system; };
const isWaiting = promise => Bun.peek.status(promise) === "pending";
async function untilNoImportMoves(imports) {
  for (let quietTurns = 0, turns = 0; quietTurns < 5; turns++) {
    if (turns === 2000) throw new Error("the imports do not come to rest");
    const before = spent();
    await new Promise(done => setTimeout(done, 10));
    const moved = spent() - before;
    quietTurns = calls > 0 && imports.every(isWaiting) && moved < 2000 ? quietTurns + 1 : 0;
  }
}
test("the mocks", async () => {
  vi.doMock("./side.mjs", () => ({ s: 5 }));
  expect((await import("./user.mjs")).u).toBe(5);
  vi.doMock("./m0.mjs", never);
  const imports = [
${Array.from({ length: imports }, (_, index) => `    import("./root${index}.mjs"),`).join("\n")}
  ];
  for (const each of imports) each.catch(() => {});
  await untilNoImportMoves(imports);
  const before = spent();
  for (let i = 0; i < ${rounds}; i++) {
    vi.doMock("${mockLaidMeanwhile}", never);
    vi.doUnmock("${mockLaidMeanwhile}");
  }
  console.log("SPENT", spent() - before);
  expect(imports.every(isWaiting)).toBe(true);
  console.log("SAID", (await import("./user.mjs")).u);
}, 40_000);`,
  };
  for (let index = 1; index < imports; index++)
    files[`m${index}.mjs`] = `import { v as w } from "./m${index - 1}.mjs";\nexport const v = w + 1;`;
  for (let index = 0; index < imports; index++) {
    const other = index ? "" : `import { o } from "./other.mjs";\n`;
    files[`root${index}.mjs`] =
      `${other}import { v } from "./m${imports - 1}.mjs";\nimport { u } from "./user.mjs";\nexport const top = () => v + u;`;
  }
  using dir = tempDir("mocks-beside-imports-that-wait", files);
  const { stdout, stderr, exitCode } = await run(
    [bunExe(), "test", "--aot", "./a.test.mjs"],
    String(dir),
    bunEnv,
    50_000,
  );
  expect({
    said: stdout.split("\n").filter(line => line.startsWith("SAID")),
    stderr: exitCode === 0 ? "" : stderr,
    exitCode,
  }).toEqual({ said: ["SAID 5"], stderr: "", exitCode: 0 });
  return Number(stdout.match(/^SPENT (\d+)$/m)?.[1]);
}

// Four times the imports above a chain four times as long cost four times the work at most, on every build. A walk for each import costs sixteen times.
test.each([
  ["the mock that the imports wait for", "./m0.mjs"],
  ["another mock", "./other.mjs"],
])("four times the imports that wait do not cost ten times the work when %s is laid and lifted", async (_, mocked) => {
  const few = await spend(150, mocked);
  const many = await spend(600, mocked);
  expect(many / few).toBeLessThan(8);
});
