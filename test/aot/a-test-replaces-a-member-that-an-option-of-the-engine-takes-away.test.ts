import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// An option of the engine takes each of these members away, so the table of built-ins says that a realm may lack it, and a
// member that may be absent is open to a store. In a test run that store is a spy, an assignment or a definition of the test,
// and the code under test calls what the test laid: the run ends as the same run without `--aot` does.
const app = {
  "app.ts": `
    export function instant(date: Date): string { return String(date.toTemporalInstant()); }
    export function has(list: number[], item: number): unknown { return list.values().includes(item); }
    export function joined(list: string[]): unknown { return list.values().join("-"); }
    export function raw(text: string): string { return JSON.stringify({ value: JSON.rawJSON(text) }); }
    export function isRaw(value: unknown): unknown { return JSON.isRawJSON(value); }`,
};
const imports = `
  import { afterEach, expect, mock, spyOn, test } from "bun:test";
  import { has, instant, isRaw, joined, raw } from "./app";
  const all = () => console.log(instant(new Date(5)), has([1, 2], 2), joined(["a", "b"]), raw("7"), isRaw(1));`;

async function runTests(directory: string, env: Record<string, string | undefined>, ...flags: string[]) {
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", "--timeout=60000", ...flags], directory, env);
  // A crash prints only there, and the comparison would hide it.
  if (exitCode !== 0 && exitCode !== 1) console.error(stderr);
  return {
    stdout,
    results: [...stderr.matchAll(/^\((pass|fail)\) (.*?)(?: \[.*\])?$/gm)].map(match => `${match[1]} ${match[2]}`),
    exitCode,
  };
}

async function expectCompiledToRunAsPlain(files: Record<string, string>, variables: Record<string, string> = {}) {
  using dir = tempDir("tests-replace-members-that-may-be-absent", files);
  const env = { ...bunEnv, ...variables };
  const plain = await runTests(String(dir), env);
  expect(plain.results.filter(result => result.startsWith("fail"))).toEqual([]);
  expect(plain.results).not.toEqual([]);
  expect(await runTests(String(dir), env, "--aot")).toEqual(plain);
}

test.concurrent("a spy replaces each member, and mock.restore() gives it back", async () => {
  await expectCompiledToRunAsPlain({
    ...app,
    "one.test.ts": `${imports}
      afterEach(() => { mock.restore(); });
      test("spied on", () => {
        all();
        spyOn(Date.prototype, "toTemporalInstant").mockReturnValue("spied" as never);
        spyOn(Iterator.prototype, "includes").mockImplementation(() => "spied" as never);
        spyOn(Iterator.prototype, "join").mockReturnValue("spied");
        const rawJSON = spyOn(JSON, "rawJSON").mockImplementation((text: string) => "spied " + text as never);
        spyOn(JSON, "isRawJSON").mockReturnValue("spied" as never);
        all();
        expect(rawJSON).toHaveBeenCalledTimes(1);
      });
      test("restored", () => all());`,
  });
});

test.concurrent("an assignment and a definition replace each member, and a delete takes it away", async () => {
  await expectCompiledToRunAsPlain({
    ...app,
    "one.test.ts": `${imports}
      const told = (call: () => unknown) => { try { return String(call()); } catch (error) { return (error as Error).constructor.name; } };
      test("replaced", () => {
        const kept = [Date.prototype.toTemporalInstant, Iterator.prototype.includes, Iterator.prototype.join, JSON.rawJSON, JSON.isRawJSON] as const;
        Date.prototype.toTemporalInstant = function () { return "assigned " + this.getTime(); } as never;
        Object.defineProperty(Iterator.prototype, "includes", { value: () => "defined", writable: true, configurable: true });
        Reflect.set(Iterator.prototype, "join", () => "set");
        Object.assign(JSON, { rawJSON: (text: string) => "assigned " + text, isRawJSON: () => "assigned" });
        all();
        delete (Date.prototype as { toTemporalInstant?: unknown }).toTemporalInstant;
        delete (JSON as { rawJSON?: unknown }).rawJSON;
        console.log(told(() => instant(new Date(5))), told(() => raw("7")));
        [Date.prototype.toTemporalInstant, Iterator.prototype.includes, Iterator.prototype.join, JSON.rawJSON, JSON.isRawJSON] = kept;
        all();
      });`,
  });
});

test.concurrent.each([
  [
    "BUN_JSC_useTemporal",
    "instant(new Date(5))",
    `Date.prototype.toTemporalInstant ??= function () { return "laid " + this.getTime(); } as never;`,
  ],
  ["BUN_JSC_useIteratorIncludes", "has([1, 2], 2)", `Iterator.prototype.includes ??= (() => "laid") as never;`],
  ["BUN_JSC_useIteratorJoin", `joined(["a", "b"])`, `Iterator.prototype.join ??= () => "laid";`],
  [
    "BUN_JSC_useJSONSourceTextAccess",
    `raw("7") + isRaw(1)`,
    `JSON.rawJSON ??= ((text: string) => "laid " + text) as never; JSON.isRawJSON ??= (() => "laid") as never;`,
  ],
])("under %s=0 the member is absent, and a test lays its own", async (variable, call, lays) => {
  await expectCompiledToRunAsPlain(
    {
      ...app,
      "one.test.ts": `${imports}
        const told = (call: () => unknown) => { try { return String(call()); } catch (error) { return (error as Error).constructor.name; } };
        test("absent", () => console.log(told(() => ${call})));
        test("laid", () => {
          ${lays}
          console.log(told(() => ${call}));
        });`,
    },
    { [variable]: "0" },
  );
});
