import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const TIMEOUT = 600_000;

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, cwd: cwd.toString(), stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
/** Builds a program, compares it with Bun, and returns the predictions of the functions whose names match. */
async function predict(entry: string, pattern: string, { files = {}, without = "inference" } = {}) {
  using cwd = tempDir("bun-static-predictions", files);
  const command = [bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "main", "--without", without];
  const built = await run(cwd, command, { BUN_STATIC_PREDICTIONS: pattern });
  expect(built).toMatchObject({ exitCode: 0 });
  expect(await run(cwd, ["./main"])).toEqual({ ...(await run(cwd, [bunExe(), entry])), exitCode: 0 });
  return built.stdout.match(/^\{.*/gm)?.map(line => JSON.parse(line)) ?? [];
}
const byName = (functions: any[]) => Object.fromEntries(functions.map(fn => [fn.name, fn]));
const [FLOWS, SITES] = ["flows.js", "sites.js"].map(name => join(import.meta.dir, "predictions", name));

describe.concurrent.skipIf(!hasTier)("predictions", () => {
  test(
    "follow an object to its uses",
    async () => {
      const functions = byName(await predict(FLOWS, "^get[A-Z]"));
      const cases = [...(await Bun.file(FLOWS).text()).matchAll(/^const (get\w+) .*\/\/ (.*)/gm)];
      const actual = cases.map(([, name, expected]) => {
        const { reach, instrs } = functions[name];
        const [origin, share] = instrs.find((instr: any) => instr.op === "get").receivers[0] ?? [""];
        return [name, expected.includes("{") ? origin : origin.split("{")[0], reach, share > 0.4];
      });
      expect(cases.length).toBeGreaterThan(30);
      expect(actual).toEqual(cases.map(([, name, expected]) => [name, expected, "entry", true]));
    },
    TIMEOUT,
  );

  test(
    "have kinds, places, targets and heat",
    async () => {
      const pattern = "^(kinds|places|methods|builtins|callback|forwarder|lost|data|withDefault|once|often|unused)$";
      const functions = byName(await predict(SITES, pattern));
      const instrsOf = (name: string, op: string): any[] =>
        functions[name].instrs.filter((instr: any) => instr.op === op);
      const targetsOf = (name: string) =>
        instrsOf(name, "call").map(({ targets }) => targets.map(([target]: string[]) => target).sort());

      expect(instrsOf("kinds", "get").map(({ operands, result }) => [operands[0], result])).toEqual([
        ["string", "number"],
        ["array", "number"],
        ["record", "number"],
        ["record", "string"],
        ["view", "number"],
        ["record", "nullish|record"],
      ]);
      expect(instrsOf("kinds", "get")[4].receivers).toEqual([["Uint8Array", expect.any(Number)]]);
      expect(instrsOf("kinds", "binary").map(({ result }) => result)).toEqual(["number", "string"]);
      expect(instrsOf("places", "get")).toMatchObject([
        { where: "own" },
        { where: "inherited" },
        { where: "getter", targets: [["double", expect.any(Number)]] },
        { where: "absent" },
      ]);
      expect(targetsOf("methods")).toEqual([["circleArea", "squareArea"]]);
      expect(targetsOf("builtins").flat()).toEqual([
        "String.prototype.slice",
        "Array.prototype.slice",
        "Map.prototype.get",
        "Math.floor",
      ]);
      expect(targetsOf("callback")).toEqual([["given"]]);
      expect(targetsOf("forwarder")).toEqual([["forwarded"]]);
      expect(instrsOf("lost", "get")[0].receivers).toEqual([["{rareKey,otherRareKey}", expect.any(Number)]]);
      expect(instrsOf("data", "get")[0].receivers).toEqual([]);
      expect(instrsOf("withDefault", "get").map(({ unknownReceivers }) => unknownReceivers)).toEqual([true, false]);
      expect(instrsOf("withDefault", "set")).toMatchObject([{ where: "inherited" }, { where: "own" }]);
      expect(functions).toMatchObject({
        once: { reach: "entry", callers: 1 },
        unused: { reach: "forcing", callers: 0 },
      });
      expect(functions.often.calls).toBeGreaterThan(4 * functions.once.calls);
    },
    TIMEOUT,
  );

  test(
    "are the same in each build",
    async () => {
      const [one, other] = await Promise.all([predict(FLOWS, "^"), predict(FLOWS, "^")]);
      expect(one.length).toBeGreaterThan(100);
      expect(one).toEqual(other);
    },
    TIMEOUT,
  );

  test(
    "can be turned off",
    async () => {
      expect(await predict(SITES, "^", { without: "inference,predictions" })).toEqual([]);
    },
    TIMEOUT,
  );

  const each = (line: (n: number) => string) => Array.from({ length: 1500 }, (_, n) => line(n)).join("\n");
  // Each of these would take quadratic time or more, or would overflow the stack.
  test.each(
    Object.entries({
      copies: each(n => `v = { ...v, k${n}: {} }; w = Object.assign({}, v, w);`),
      "bound functions": "v = x => x;" + each(() => "v = v.bind(v, v); v(v);"),
      "copies of a large object": `v = { ${each(n => `k${n}: 1,`)} };` + each(n => `w = { ...v, own${n}: 1 };`),
      "bind of bind": "v = Function.prototype.bind; while (w) v = v.bind(v, v);",
      "a stack of built-ins": `const { bind, call, apply } = Function.prototype, stack = [bind, call, apply];
stack.push(stack.pop().apply(stack.pop(), stack));`,
      combinators: `const fix = f => (x => f(v => x(x)(v)))(x => f(v => x(x)(v))), twice = f => x => f(f(x));
${each(n => `fix(twice(twice)(twice))(twice)({ k${n}: 1 });`)}`,
      "a cycle of prototypes": each(n => `v = Object.create(v); v.k${n} = v.k${n >> 1};`) + "w.__proto__ = v;",
      getters: `const o0 = v;
${each(n => `const o${n + 1} = v = { get x() { return o${n}.x; }, [Symbol.iterator]: () => [...o${n}].values() };`)}`,
    }),
  )(
    "come to an end with %s, and leave room for the rest",
    async (_, body) => {
      const source = `const before = o => o.x;
console.log(before({ x: 1 }));
function endless(v, w) { ${body} return [...v, v.x]; }
if (process.argv[5]) endless({}, {});
const after = o => o.y;
console.log(after({ y: 1 }));`;
      const { before, after } = byName(
        await predict("main.mjs", "^(before|endless|after)$", { files: { "main.mjs": source } }),
      );
      expect(before.instrs[0].receivers[0][0]).toBe("{x}");
      expect(after.instrs[0].receivers[0][0]).toBe("{y}");
    },
    TIMEOUT,
  );
});
