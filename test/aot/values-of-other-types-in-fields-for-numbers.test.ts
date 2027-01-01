import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const stores = {
  parsed: "state.total = JSON.parse(text).total;",
  cast: "state.total = JSON.parse(text).total as number;",
  variable: "const parsed: any = JSON.parse(text);\n  state.total = parsed.total;",
  argument: "set(JSON.parse(text).total);",
  caught: "try {\n    throw JSON.parse(text).total;\n  } catch (error: any) {\n    state.total = error;\n  }",
};

const readers = {
  product: "let s = 0;\n  for (const x of list) s += x * state.total!;\n  return s;",
  indexed: "let s = 0;\n  for (let i = 0; i < list.length; i++) s += list[i]! * state.total!;\n  return s;",
  quotient: "let s = 0;\n  for (const x of list) s += x / state.total!;\n  return s;",
  power: "let s = 0;\n  for (const x of list) s += x ** state.total!;\n  return s;",
  square: "let s = 0;\n  for (const x of list) s += x + state.total! * state.total!;\n  return s;",
  pushed:
    "const products: number[] = [];\n  for (const x of list) products.push(state.total! * state.total!);\n  return products.join();",
};

// Nothing else names `state`, so it is made when one of the functions first reads it.
const fileOf = (
  name: string,
  type: string,
  store: string,
  reader: string,
) => `const state: { total: ${type} } = { total: 1 };
function set(value: ${type}): void {
  state.total = value;
}
function load(text: string): void {
  ${store}
}
function calculate(list: number[]): number | string {
  ${reader}
}
export function ${name}(text: string): void {
  load(text);
  console.log("${name}", text, calculate([1, 2]));
}
`;

const files: Record<string, string> = {};
const add = (name: string, type: string, store: string, reader: string) => {
  files[name] = fileOf(name, type, store, reader);
};
for (const [name, store] of Object.entries(stores)) add(name, "number", store, readers.product);
for (const [name, reader] of Object.entries(readers)) add(name, "number", stores.parsed, reader);
add("optional", "number | undefined", stores.parsed, readers.product);

const names = Object.keys(files);
const main = `${names.map(name => `import { ${name} } from "./${name}";`).join("\n")}
for (const value of ['"3"', "true", "[3]", "null", "2.5", '"x"']) {
  const text = '{"total":' + value + "}";
${names.map(name => `  ${name}(text);`).join("\n")}
}
`;

test("a value that isn't a number in a field for numbers is calculated with as in plain Bun", async () => {
  using dir = tempDir("aot-stores-of-any", {
    "main.ts": main,
    ...Object.fromEntries(names.map(name => [`${name}.ts`, files[name]])),
  });
  const cwd = String(dir);
  const plain = await run([bunExe(), "main.ts"], cwd, bunEnv);
  expect(plain.stdout).toContain('parsed {"total":"3"} 9\n');
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", "compiled"], cwd, bunEnv);
  expect({ exitCode: built.exitCode, said: built.exitCode ? built.stdout + built.stderr : "" }).toEqual({
    exitCode: 0,
    said: "",
  });
  expect((await run([join(cwd, "compiled")], cwd, bunEnv)).stdout).toBe(plain.stdout);
});
