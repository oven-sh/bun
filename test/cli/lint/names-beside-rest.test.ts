import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";

async function lint(cwd: string, ...args: string[]) {
  const cmd = [bunExe(), "lint", ...args];
  await using proc = Bun.spawn({ cmd, cwd, env: { ...bunEnv, NO_COLOR: "1" }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return stdout + stderr;
}

const options = { args: "all", caughtErrors: "all", ignoreRestSiblings: false };
const configs: Record<string, Record<string, string>> = {
  "bunfig.toml": {
    "bunfig.toml": `[lint.rules]\n"no-unused-vars" = ["error", { args = "all", ignoreRestSiblings = false }]\n`,
  },
  "an ESLint config": {
    "eslint.config.js": `export default [{ rules: { "no-unused-vars": ["error", ${JSON.stringify(options)}] } }];\n`,
  },
  "an oxlint config": {
    ".oxlintrc.json": JSON.stringify({ rules: { "no-unused-vars": ["error", options] } }),
  },
};

// The name keeps its value out of `rest`.
describe.concurrent.each(Object.keys(configs))("no fix removes a name beside ...rest, with %s", config => {
  test.each([
    ["a variable", "const { a, ...rest } = make();\nuse(rest);"],
    ["a variable with a default value", "const { a = 1, ...rest } = make();\nuse(rest);"],
    ["a variable with another name", "const { a: b, ...rest } = make();\nuse(rest);"],
    ["the second of two", "const { b, a, ...rest } = make();\nuse(b, rest);"],
    ["a nested name", "const { a: { b }, ...rest } = make();\nuse(rest);"],
    ["a name in a nested array", "const { a: [b], ...rest } = make();\nuse(rest);"],
    ["a nested pattern with its own rest", "const { c: { a, ...rest } } = make();\nuse(rest);"],
    ["a parameter", "use(make, ({ a, ...rest }) => rest);"],
    ["a parameter with a default value", "use(make, ({ a, ...rest } = {}) => rest);"],
    ["the head of a for-of loop", "for (const { a, ...rest } of make()) use(rest);"],
    ["the head of a for loop", "for (let { a, ...rest } = make(); ; ) use(rest);"],
    ["a catch binding", "try {\n  make();\n} catch ({ a, ...rest }) {\n  use(rest);\n}"],
  ])("%s", async (_, code) => {
    const source = `import { make, use } from "./other.js";\n${code}\n`;
    using dir = tempDir("lint-names-beside-rest", { ...configs[config], "a.js": source });
    expect(await lint(String(dir), "a.js")).toContain("no-unused-vars");
    for (const flag of ["--fix", "--fix-suggestions", "--fix-dangerously"]) {
      await lint(String(dir), flag, "a.js");
      expect(await Bun.file(join(String(dir), "a.js")).text()).toBe(source);
    }
  });
});

test("oxc/only-used-in-recursion reports a prop beside ...rest and leaves it", async () => {
  const source = "function List({ a, ...rest }) {\n  return <List a={a} {...{}} />;\n}\nList({});\n";
  const plain = "function List({ a, b }) {\n  return b && <List a={a} b={b} />;\n}\nList({});\n";
  using dir = tempDir("lint-props-beside-rest", {
    "bunfig.toml": `[lint.rules]\n"oxc/only-used-in-recursion" = "error"\n"no-unused-vars" = "off"\n`,
    "a.jsx": source.replace(" {...{}}", ""),
    "b.jsx": plain,
  });
  const read = (name: string) => Bun.file(join(String(dir), name)).text();
  const before = await read("a.jsx");
  expect((await lint(String(dir), ".")).match(/only-used-in-recursion/g)?.length).toBeGreaterThanOrEqual(2);
  await lint(String(dir), "--fix-dangerously", ".");
  expect(await read("a.jsx")).toBe(before);
  expect(await read("b.jsx")).not.toBe(plain);
});
