import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const functions = [
  "function put(s, k, v) { s[k] = v; }",
  "const put = function (s, k, v) { s[k] = v; };",
  "function put(s, k, v) { s[k] = v; return k; }",
  "function put(s, k, v) { if (v) s[k] = v; }",
];
const aliases = [
  "const alias = put;",
  "let alias = put;",
  "const [alias] = [put];",
  "const { alias } = { alias: put };",
];
const written = [
  'alias(o, "a", 1); alias(o, "a", 2);',
  'alias(o, "a", 1); alias(o, "b", 2);',
  'for (let i = 0; i < 2; i++) alias(o, "a", i); alias(o, "a", 7);',
];
const direct = [
  "put(LIST, x, 9); put(LIST, x + 2, 4);",
  "put(LIST, x, 9);",
  "for (let i = 0; i < 3; i++) put(LIST, x + i, 9);",
  "if (x) put(LIST, x, 9);",
  "const inner = () => put(LIST, x, 9); inner();",
];
const lists = ["[1, 2, 3]", "[1.5, 2.5, 3.5]"];
const programs: Record<string, string> = {};
for (const alias of aliases)
  for (const list of lists) {
    let program = "";
    let index = 0;
    for (const text of functions)
      for (const first of written)
        for (const call of direct)
          for (const directFirst of [false, true]) {
            const calls = call.replaceAll("LIST", `list${index}`);
            program += `const list${index} = ${list};\nconst show${index} = n => n > 5 ? show${index}(n - 1) : list${index}.length + " " + list${index}[1];\nfunction f${index}(x) { const o = { a: 0 }; ${text} ${alias} ${directFirst ? calls : first} ${directFirst ? first : calls} return show${index}(o.a); }\nconsole.log(${index}, f${index}(JSON.parse("1")));\n`;
            index++;
          }
    programs[`${alias} ${list}`] = program;
  }

const files = Object.entries(programs).map(([name, text]) => [name, "program.js", text]);

test.concurrent.each(files)(
  "a nested function called through an alias under written keys and by its name under others: %s",
  async (_, file, program) => {
    using dir = tempDir("aot-functions-called-through-an-alias-and-by-name", { [file]: program });
    const directory = String(dir);
    const env = { ...bunEnv, NO_COLOR: "1" };
    const built = await run(
      [bunExe(), "build", "--compile", "--aot", "--format=esm", file, "--outfile", "program"],
      directory,
      env,
    );
    expect(built).toMatchObject({ exitCode: 0 });
    const [plain, compiled] = await Promise.all([
      run([bunExe(), file], directory, env),
      run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
    ]);
    expect(plain).toMatchObject({ exitCode: 0 });
    expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
  },
);
