import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const types = ["js", "jsx", "ts"];

const files: Record<string, string> = {
  "package.json": `{ "name": "project", "type": "module" }`,
  "main.mjs": types.map(type => `import "./text-first-${type}.mjs";\nimport "./code-first-${type}.mjs";\n`).join(""),
};
for (const type of types) {
  for (const order of ["text-first", "code-first"]) {
    const name = `${order}-${type}`;
    const text = `import text from "./${name}-file.js" with { type: "text" };`;
    const code = `import * as code from "./${name}-exports.mjs";`;
    files[`${name}-file.js`] =
      `console.log("${name}", "runs");\nexport const named = "named";\nexport default "value";\n`;
    files[`${name}-exports.mjs`] = `
export { default as value } from "./${name}-file.js" with { type: "${type}" };
export * from "./${name}-file.js" with { type: "${type}" };
`;
    files[`${name}.mjs`] = `
${order === "text-first" ? `${text}\n${code}` : `${code}\n${text}`}
console.log("${name}", text.slice(0, 12), Object.keys(code).sort().join(), code.value, code.named);
`;
  }
}

const expected = types
  .flatMap(type => [`text-first-${type}`, `code-first-${type}`])
  .map(name => `${name} runs\n${name} console.log( named,value value named\n`)
  .join("");

test("a re-export with a type of code, of a file that is also imported as text", async () => {
  using dir = tempDir("aot-re-export-with-code-type", files);
  const plain = await run([bunExe(), "main.mjs"], String(dir), bunEnv);
  expect(plain.stdout).toBe(expected);
  expect(plain.exitCode).toBe(0);

  const executable = join(String(dir), "program");
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "./main.mjs", "--outfile", executable],
    String(dir),
    bunEnv,
  );
  expect(built.stderr).not.toContain("error");
  expect(built.exitCode).toBe(0);
  const ran = await run([executable], String(dir), bunEnv);
  expect(ran.stdout).toBe(expected);
  expect(ran.exitCode).toBe(0);
}, 180_000);
