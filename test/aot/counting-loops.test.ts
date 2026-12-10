import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const stores = {
  integers: ["Int32Array", "v[i & 3] += 1;", "new Int32Array(4)"],
  numbers: ["Float64Array", "v[i & 3] += 0.5;", "new Float64Array(4)"],
  bytes: ["Uint8Array", "v[i & 3] ^= 1;", "new Uint8Array(4)"],
  list: ["number[]", "v[i & 3] = (v[i & 3] + 1) | 0;", "[1, 2, 3, 4]"],
  nothing: ["number[]", "", "[1, 2]"],
};
const bodies = {
  "two": "i++; if (i < least) continue; s = (s + 1) | 0; if (!(i < n)) break;",
  "two and no sum": "i++; if (i < least) continue; if (!(i < n)) break;",
  "three":
    "i++; if (i < least) continue; s = (s + 1) | 0; if (i < least + 5) continue; s = (s + 2) | 0; if (!(i < n)) break;",
  "a return": "i++; if (i < least) continue; if (i > 97) return s; s = (s + 1) | 0; if (!(i < n)) break;",
  "a store in each half": "i++; if (i < least) continue; STORE if (!(i < n)) break;",
  "steps of two": "i += 2; if (i < least) continue; s = (s + 1) | 0; if (!(i < n)) break;",
  "one": "i++; s = (s + 1) | 0; if (!(i < n)) break;",
};
const programs: Record<string, string> = {};
for (const [store, [type, text, made]] of Object.entries(stores)) {
  let program =
    "const pairs: [number, number][] = JSON.parse('[[100,50],[100,0],[100,200],[9,4],[64,32],[65,63],[300,17],[1,1]]');\n";
  Object.entries(bodies).forEach(([name, body], index) => {
    program += `function f${index}(v: ${type}, n: number, least: number): number { let i = 0, s = 0; while (true) { ${text} ${body.replace("STORE", text)} } return s; }\n`;
    program += `for (const [n, least] of pairs) { const v: ${type} = ${made}; const s = f${index}(v, n | 0, least | 0); console.log(${JSON.stringify(name)}, n, least, s, v.join()); }\n`;
  });
  programs[store] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.ts", text]);

test.concurrent.each(files)("counting loops: %s", async (_, file, text) => {
  using dir = tempDir("aot-counting-loops", { [file]: text });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run([bunExe(), "build", "--compile", "--aot", file, "--outfile", "program"], directory, env);
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), file], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
