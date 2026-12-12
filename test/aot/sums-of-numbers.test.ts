import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const exits = {
  throws: ['throw new TypeError("a");', 'throw new TypeError("c");'],
  returns: ['return "A";', 'return "C";'],
  breaks: ["{ log += 2; break; }", "{ log += 200; break; }"],
  "one exit": ['throw new TypeError("z");', 'throw new TypeError("z");'],
};
const uses = ["cb(u + 1, w)", "cb(u - 1, w)", "cb(1 + u, w)", "cb(u + w, w)", "cb(w - u, u)", "cb(w + 1, u)"];
const betweens = ["", "log += 10;", "cb(0);"];
const programs: Record<string, string> = {};
for (const [name, [first, second]] of Object.entries(exits)) {
  let program = "const functions: any[] = [];\nlet log = 0;\n";
  for (const use of uses) {
    for (const between of betweens) {
      program += `functions.push(function (a: any, c: any, cb: any) { const l = cb({ length: 1, 0: a, 1: c }); for (let i = 0; i < l.length; i++) { const u = l[i], w = l[i + 1]; if (typeof u !== "number") ${first} ${between} if (typeof w !== "number") ${second} ${use}; } return "end"; });\n`;
    }
  }
  program += `(globalThis as any).functions = functions;
const values = JSON.parse('["x",null,1,2.5,{},2147483647,-0.5]');
const answer = (act: () => unknown) => { try { return String(act()); } catch (error) { return (error as Error).message; } };
for (const f of (globalThis as any).functions) for (const x of values) for (const y of values) {
  log = 0;
  const own = answer(() => f(x, y, (z: any) => z));
  console.log(String(x), String(y), own, answer(() => Reflect.apply(f, null, [x, y, Object])), log);
}`;
  programs[name] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.ts", text]);

test.concurrent.each(files)("sums of numbers: %s", async (_, file, text) => {
  using dir = tempDir("aot-sums-of-numbers", { [file]: text });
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
