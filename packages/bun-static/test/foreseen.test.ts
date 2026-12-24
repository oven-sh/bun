import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { casesOf } from "./fuzzers/evaluator/texts";
import { hasTier } from "./tier";

async function run(cmd: string[], variables = {}) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, ...variables } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(exitCode, stderr).toBe(0);
  return stdout;
}
const local = (path: string) => join(import.meta.dir, path);
/** Returns the number of texts that it has compiled. */
async function build(entry: string, exe: string, ...flags: string[]) {
  const output = await run([bunExe(), local("../cli.ts"), entry, "-o", exe, ...flags]);
  return Number(/(\d+) functions from strings/.exec(output)?.[1] ?? 0);
}
const linesOf = (path: string) => readFileSync(path, "utf8").split("\n").slice(0, -1);

describe.concurrent.skipIf(!hasTier)("functions from strings that a profile has", () => {
  test.each(["--check", "--sealed"])("are compiled, and do the same (%s)", async flag => {
    using directory = tempDir("bun-static-foreseen", {});
    const [exe, first, second, saved] = ["main", "first", "second", "saved"].map(name => `${directory}/${name}`);
    const [entry, variables] = [local("evaluator/foreseen.js"), { IS_SEALED: flag === "--sealed" ? "1" : "" }];
    const compare = async (mark: string) =>
      expect(await run([exe, mark], variables)).toBe(await run([bunExe(), entry, mark], variables));
    expect(await build(entry, exe, flag, "--record", first)).toBe(0);
    await compare("a");
    const count = linesOf(`${first}.texts`).length - 14;
    expect(count).toBeGreaterThan(20);
    expect(await build(entry, exe, flag, "--profile", first, "--save-profile", saved)).toBe(count);
    await Promise.all(["a", "b"].map(compare));
    expect(await build(entry, exe, flag, "--profile", saved)).toBe(count);
    await compare("a");

    expect(await build(entry, exe, flag, "--record", second, "--foresee", saved)).toBe(count);
    await compare("a");
    expect(linesOf(`${second}.texts`)).toHaveLength(14);
    await compare("b");
    expect(await build(entry, exe, flag, "--profile", second)).toBe(count);
    await Promise.all(["a", "b"].map(compare));
    const env = { ...bunEnv, BUN_OPTIONS: "--disallow-code-generation-from-strings" };
    const refused = Bun.spawnSync([...(isASAN ? ["setarch", "-R"] : []), exe, "a"], { env });
    expect([`${refused.stdout}`, `${refused.stderr}`]).toEqual(["", expect.stringContaining("EvalError")]);
    expect(await build(entry, exe, flag, "--profile", first, "--without", "foresight")).toBe(0);
  });

  test("do not fail a build", async () => {
    const names = Array.from({ length: 1500 }, (_, n) => "t" + n);
    const text = `for (let ${names.join(" = 0, ")}, f = () => [${names.join("++, ")}];;) return f().length`;
    using directory = tempDir("bun-static-foreseen", { "main.js": "console.log(Function(process.argv[2])())" });
    const [entry, exe, profile] = ["main.js", "main", "profile"].map(name => `${directory}/${name}`);
    await build(entry, exe, "--record", profile);
    await run([exe, text]);
    expect(await build(entry, exe, "--profile", profile)).toBe(0);
    expect(await run([exe, text])).toBe("1500\n");
  });

  test("keep their names with --no-function-names, as in the evaluator", async () => {
    using directory = tempDir("bun-static-foreseen", {
      "main.js": "const f = Function(process.argv[2]); console.log(f.name, f().name)",
    });
    const [entry, exe, profile] = ["main.js", "main", "profile"].map(name => `${directory}/${name}`);
    for (const [count, flag] of ["--record", "--profile"].entries()) {
      expect(await build(entry, exe, "--no-function-names", flag, profile)).toBe(count);
      expect(await run([exe, "return class Inner {}"])).toBe("anonymous Inner\n");
    }
  });

  test("have all of the language", async () => {
    const valid = linesOf(local("evaluator/valid.txt")).map(text => ["call", text]);
    using directory = tempDir("bun-static-foreseen", { cases: JSON.stringify([...valid, ...casesOf(2, 300)]) });
    const [exe, profile, cases] = ["main", "profile", "cases"].map(name => `${directory}/${name}`);
    const entry = local("fuzzers/evaluator/host.js");
    await build(entry, exe, "--record", profile);
    await run([exe, cases]);
    expect(await build(entry, exe, "--check", "--foresee", profile)).toBeGreaterThan(50);
    expect((await run([exe, cases])).split("\n")).toEqual((await run([bunExe(), entry, cases])).split("\n"));
  });
});
