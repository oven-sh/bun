import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const objects = {
  "one of two": ["const t = i & 1 ? { u: i, v: 1 } : { u: i, v: 2 };", "{ u: 0, v: 0 }", ".u"],
  "by an if": ["let t; if (i & 1) t = { u: i, v: 1 }; else t = { u: i, v: 2 };", "{ u: 0, v: 0 }", ".u"],
  "lists": ["const t = i & 1 ? [i, 1] : [i, 2];", "[0, 0]", "[0]"],
  "one": ["const t = { u: i, v: 1 };", "{ u: 0, v: 0 }", ".u"],
};
const names = [
  ["let p = NEW, q = NEW;", "p = t; q = t;", "p === q"],
  ["let p = NEW, q = NEW, r = NEW;", "p = t; q = t; r = q;", "p === q && q === r"],
  ["let p = NEW, q = { w: NEW };", "p = t; q = { w: t };", "p === q.w"],
  [
    "let p = NEW, q = NEW; const all = [];",
    "p = t; q = t; all.push(t);",
    "p === q && all.at(-1) === (i ? p : undefined)",
  ],
  ["let p = NEW, q = NEW;", "q = p; p = t;", "p === q"],
];
const sums = ["S += xs[i & 1] | 0;", "S = S + xs[i & 1];"];
const programs: Record<string, string> = {};
for (const [kind, [made, written, field]] of Object.entries(objects)) {
  let program = "const n = process.argv.length;\n";
  let number = 0;
  for (const [first, next, same] of names) {
    for (const sum of sums) {
      for (const parts of [
        [made, sum, next],
        [made, next, sum],
      ]) {
        const f = `f${number}`,
          s = `s${number}`;
        number++;
        const turn = parts.join(" ").replaceAll("S ", `${s} `);
        program += `let ${s} = 0; function start_${f}(v) { ${s} = v; }\n`;
        program += `function ${f}(xs, k) { ${first.replaceAll("NEW", written)} let e = 0; for (let i = 0; i < k; i++) { e = e * 2 + (${same} ? 1 : 0); e += ${s} & 0; ${turn} } p${field} = 77; let i = 1; return [${same}, p${field}, e].join(); }\n`;
        for (const start of ["0", "2147483645 + n - 2", "2147483644", "2147483647"])
          program += `start_${f}(${start}); console.log("${f}", ${f}(new Uint8Array([1, 2, 3]), n + 1), ${s});\n`;
        program += `start_${f}(n / 4);\n`;
      }
    }
  }
  programs[kind] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)("objects that variables of a loop share: %s", async (_, file, text) => {
  using dir = tempDir("aot-objects-of-a-turn", { [file]: text });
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
