// Runs alone: it judges by the processor seconds of runs.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { measureCommand, workRatio } from "../../aot/analysis-scaling/measure-check";
import { longLimit } from "../children";

const literals = { ...bunEnv, BUN_JSC_useDecimal: "1", BUN_JSC_useDecimalLiterals: "1", NO_COLOR: "1" };
const { BUN_JSC_useDecimal: _, BUN_JSC_useDecimalLiterals: __, ...off } = literals;

async function measure(command: string, name: string, source: string, variables: typeof off) {
  using dir = tempDir("decimal-literal", {
    "tsconfig.json": `{ "compilerOptions": { "skipLibCheck": true, "types": [], "lib": ["es5"] } }`,
    "eslint.config.js": `export default [{ rules: { "no-dupe-else-if": "error" } }];`,
    [name]: source,
  });
  return await measureCommand(String(dir), [bunExe(), command, name], longLimit, variables);
}

const list = (length: number, item: (i: number) => string) => Array.from({ length }, (_, i) => item(i)).join("");

// A debug build gives up on the depth.
describe.skipIf(isDebug || isASAN)("Decimal literals don't take quadratic time", () => {
  test.each([
    ["without the option", off, "a", ""],
    ["beside one", literals, "a", "export const b = 1m;"],
    ["in front of one", literals, "1m", ""],
  ])("bun check, many signs %s", async (_, variables, operand, rest) => {
    const signs = (sign: string) => {
      const chain = Buffer.alloc(8_000, sign + " ").toString();
      return `declare const a: number;\n${list(100, i => `export const a${i} = ${chain}${operand};\n`)}${rest}`;
    };
    const plain = await measure("check", "a.ts", signs("~"), variables);
    expect(workRatio(await measure("check", "a.ts", signs("-"), variables), plain)).toBeLessThan(5);
  });

  test("bun lint, many `else if`", async () => {
    const chain = (suffix: string) => list(4_000, i => `if (a.equals(${i}${suffix})) {} else `) + "{}";
    const plain = await measure("lint", "a.js", chain(""), literals);
    expect(workRatio(await measure("lint", "a.js", chain("m"), literals), plain)).toBeLessThan(5);
  });
});
