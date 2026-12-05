// Generates a suite in which a third of the test files import a module that compiles a 2 MB
// WebAssembly module when it is loaded (as a package like PGlite does), with two files that do
// not between each pair. Under `--isolate` each of those files loads that module again.
// JavaScriptCore gives the same bytes the WebAssembly module that is already compiled, with its
// JIT code, so the suite compiles it once per process. With BUN_JSC_useWasmModuleSharing=0 each
// file compiles it, starts in the interpreter and tiers up again.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";

const FILES = 120;
const FUNCTIONS = 3000;
const root = import.meta.dir + "/suite";

rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });

const leb = (n: number) => {
  const bytes: number[] = [];
  do {
    bytes.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0));
    n >>>= 7;
  } while (n);
  return bytes;
};
const vec = (items: number[][]) => [...leb(items.length), ...items.flat()];
const section = (id: number, body: number[]) => [id, ...leb(body.length), ...body];
const func = (code: number[]) => {
  const body = [1, 2, 0x7f, ...code, 0x0b];
  return [...leb(body.length), ...body];
};
// a = (a * 31 + 7) ^ (a >>> 3)
const step = [0x20, 1, 0x41, 31, 0x6c, 0x41, 7, 0x6a, 0x20, 1, 0x41, 3, 0x76, 0x73, 0x21, 1];
const loop = (body: number[], bound: number[]) => [
  ...[0x03, 0x40, ...body, 0x20, 2, 0x41, 1, 0x6a, 0x22, 2, ...bound, 0x49, 0x0d, 0, 0x0b],
];
// 3000 functions of 40 steps in a loop of 16 turns, and `run(calls)`, which calls each of them `calls` times.
const f = func([0x20, 0, 0x21, 1, ...loop(Array(40).fill(step).flat(), [0x41, 16]), 0x20, 1]);
const calls = Array.from({ length: FUNCTIONS }, (_, i) => [
  ...[0x20, 1, 0x20, 2, 0x6a, 0x10, ...leb(i), 0x20, 1, 0x73, 0x21, 1],
]).flat();
const run = func([...loop(calls, [0x20, 0]), 0x20, 1]);
const wasm = Uint8Array.from([
  ...[0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
  ...section(1, vec([[0x60, 1, 0x7f, 1, 0x7f]])),
  ...section(3, vec(Array(FUNCTIONS + 1).fill([0]))),
  ...section(7, vec([[3, ...Buffer.from("run"), 0, ...leb(FUNCTIONS)]])),
  ...section(10, vec([...Array(FUNCTIONS).fill(f), run])),
]);
writeFileSync(`${root}/big.wasm`, wasm);
writeFileSync(
  `${root}/module.ts`,
  `import { readFileSync } from "node:fs";
const module = new WebAssembly.Module(readFileSync(new URL("./big.wasm", import.meta.url)));
export const run = (calls: number): number => (new WebAssembly.Instance(module).exports.run as (calls: number) => number)(calls);
`,
);

for (let i = 0; i < FILES; i++) {
  const name = `${root}/t${String(i).padStart(3, "0")}.test.ts`;
  if (i % 3 === 0) {
    writeFileSync(
      name,
      `import { run } from "./module";
test("t${i} runs the module", () => {
  expect(typeof run(5)).toBe("number");
});
`,
    );
  } else {
    writeFileSync(name, `test("t${i}", () => {\n  expect(${i} + 1).toBe(${i + 1});\n});\n`);
  }
}

console.log(
  `wrote ${root}/big.wasm (${(wasm.length / 1024 / 1024).toFixed(2)} MB, ${FUNCTIONS + 1} functions) + ${FILES} test files, ${Math.ceil(FILES / 3)} of which load it`,
);
