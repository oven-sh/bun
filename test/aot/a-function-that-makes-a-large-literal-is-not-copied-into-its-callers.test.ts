import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { built, spawned } from "./harness/commands";
import { test } from "./supported";

const callers = ["first", "second", "third", "fourth"];

const literal = (rows: number) =>
  `{ version: "1", rows: [${Array.from({ length: rows }, (_, row) => `{ ["__proto__"]: "p", name: "n${row}" }`).join(", ")}] }`;
const makers = {
  "in the function": (rows: number) => `let table;
function fill() {
  if (table) return;
  table = ${literal(rows)};
}`,
  "in a constant that the function reads": (rows: number) => `const made = ${literal(rows)};
let table;
function fill() {
  if (table) return;
  table = made;
}`,
};
const program = (maker: string) => `${maker}
${callers.map(name => `export function ${name}(list) { let sum = 0; for (const item of list) { fill(); sum += item.length + table.rows.length; } return sum; }`).join("\n")}
console.log(${callers.map(name => `${name}(["a", "bc"])`).join(", ")}, Object.keys(table.rows[1]).join());
`;

for (const [where, maker] of Object.entries(makers)) {
  test(`a large literal ${where} is not copied into the callers of the function`, async () => {
    using dir = tempDir("a-large-literal-is-made-in-one-place", {
      "ten.js": program(maker(10)),
      "thirty.js": program(maker(30)),
    });
    const folder = String(dir);
    const build = async (name: string) => {
      const executable = join(folder, isWindows ? `${name}.exe` : name);
      const map = join(folder, `${name}.map`);
      const command = [bunExe(), "build", "--compile", "--aot", `${name}.js`, "--outfile", executable];
      built(await spawned(command, folder, { ...bunEnv, BUN_JSC_aotMapFilePath: map }));
      const rows = readFileSync(map, "utf8")
        .split("\n")
        .map(line => line.split("\t"));
      const sizeOf = (caller: string) => rows.find(row => row[0] === "F" && row[7] === caller && row[8] === "Body")![3];
      return { printed: (await spawned([executable], folder, bunEnv)).stdout, sizes: callers.map(sizeOf) };
    };
    const [ten, thirty] = await Promise.all([build("ten"), build("thirty")]);
    expect(ten.printed).toBe("23 23 23 23 __proto__,name\n");
    expect(thirty.printed).toBe("63 63 63 63 __proto__,name\n");
    expect(thirty.sizes).toEqual(ten.sizes);
  });
}
