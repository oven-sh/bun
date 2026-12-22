import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const getters = {
  itself: ["return this;", "", "r"],
  variable: ["kept = this; return 1;", "let kept: any;", "kept"],
  list: ["list.push(this); return 1;", "const list: any[] = [];", "list[list.length - 1]"],
  map: ["map.set(1, this); return 1;", "const map = new Map<number, any>();", "map.get(1)"],
  closure: ["return () => this;", "", "r()"],
  wrapped: ["return { held: this };", "", "r.held"],
};
const objects = {
  getter: "{ a: n, get me(): any { BODY } }",
  "a field behind": "{ b: 1, get me(): any { BODY }, a: n }",
  "getter and setter": "{ a: n, get me(): any { BODY }, set me(v: any) {} }",
  "no getter": null,
};
const uses = {
  read: "let s = o.a; const r = read(o); const p = ALIAS; s += o.a; p.a = n + 5; return s * 1000 + o.a;",
  loop: "const r = read(o); const p = ALIAS; let t = 0; for (let i = 0; i < 4; i++) { p.a = i + 50; t += o.a; } return t;",
  back: "const r = read(o); const p = ALIAS; let t = p.a; o.a = n + 9; t += p.a; return t * 100 + o.a;",
};
const programs: Record<string, string> = {};
for (const [getter, [body, head, alias]] of Object.entries(getters)) {
  let program = `${head}\nconst n = process.argv.length;\n`;
  let index = 0;
  for (const [object, made] of Object.entries(objects)) {
    for (const [use, text] of Object.entries(uses)) {
      index++;
      const literal = made?.replace("BODY", body) ?? "{ a: n, me: 1 as any }";
      program += `function read${index}(o: any): any { const seen: number[] = []; for (let i = 0; i < 4; i++) seen.push(i * o.a); const y = o.me; return seen.length > 9 ? seen : y; }\n`;
      const held = made ? alias : "o";
      program += `function use${index}(n: number): number { const o: any = ${literal}; ${text.replace("read(", `read${index}(`).replace("ALIAS", held)} }\n`;
      program += `console.log(${JSON.stringify(`${object} ${use}`)}, use${index}(n), use${index}(n + 10));\n`;
    }
  }
  programs[getter] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.ts", text]);

test.concurrent.each(files)("objects whose getters hand out the object: %s", async (_, file, text) => {
  using dir = tempDir("aot-objects-read-by-functions", { [file]: text });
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
