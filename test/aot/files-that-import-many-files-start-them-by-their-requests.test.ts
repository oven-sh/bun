import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findImages, imageHeader, programTables } from "./cli/compiled-image";
import { run } from "./harness/run";
import { test } from "./supported";

const suffix = isWindows ? ".exe" : "";

async function build(files: Record<string, string>) {
  const dir = tempDir("files-that-import-many", { "package.json": `{ "type": "module" }`, ...files });
  const { stderr, exitCode } = await run(
    [bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", "main"],
    String(dir),
  );
  expect({ stderr: exitCode ? stderr : "", exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return dir;
}

async function outputs(dir: string) {
  const plain = await run([bunExe(), "main.mjs"], dir, bunEnv);
  const compiled = await run([join(dir, "main" + suffix)], dir, bunEnv);
  return { plain, compiled };
}

function sizeOfTables(dir: string) {
  const executable = readFileSync(join(dir, "main" + suffix));
  const [image] = findImages(executable);
  return executable.readUInt32LE(image + imageHeader.sections + 8 * programTables.section + 4);
}

const leaf = (name: string) => `said.push("${name}");\nexport const value = "${name}";\n`;
const say = `globalThis.said ??= [];\n`;
const numbers = (count: number) => Array.from({ length: count }, (_, index) => index);

test.concurrent("files start the files that they import in order", async () => {
  const files: Record<string, string> = { "say.mjs": say, "data.json": `{ "data": 1 }`, "text.txt": "a text" };
  for (const index of numbers(60)) files[`leaf${index}.mjs`] = `import "./say.mjs";\n` + leaf(`leaf${index}`);
  // Each takes its own part of the files, in an order of its own, and some names stand for files that have nothing to run.
  for (const index of numbers(12)) {
    const imports = numbers(60).filter(other => (other * 7 + index * 5) % 3);
    if (index % 2) imports.reverse();
    if (index % 3 === 1) imports.push(...imports.splice(0, 9));
    files[`middle${index}.mjs`] =
      `import "./say.mjs";\n` +
      imports
        .map((other, place) =>
          place === 5
            ? `import data${place} from "./data.json";\nimport text${place} from "./text.txt" with { type: "text" };\nimport "./leaf${other}.mjs";\n`
            : `import "./leaf${other}.mjs";\n`,
        )
        .join("") +
      (index > 1 ? `import "./middle${index - 1}.mjs";\nimport "./middle${(index + 4) % 12}.mjs";\n` : "") +
      leaf(`middle${index}`);
  }
  files["main.mjs"] =
    [3, 9, 0, 11, 5].map(index => `import "./middle${index}.mjs";\n`).join("") +
    `import "./leaf3.mjs";\nconsole.log(said.join(" "));\nawait import("./middle7.mjs");\nconsole.log(said.join(" "));\n`;
  using dir = await build(files);
  const { plain, compiled } = await outputs(String(dir));
  expect(plain.stdout).toContain("middle11");
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});

test.concurrent("a file that throws among those that another one imports ends its start", async () => {
  const files: Record<string, string> = { "say.mjs": say };
  for (const index of numbers(20)) files[`leaf${index}.mjs`] = `import "./say.mjs";\n` + leaf(`leaf${index}`);
  files["leaf11.mjs"] = `import "./say.mjs";\n${leaf("leaf11")}throw new Error("eleven " + value);\n`;
  files["many.mjs"] =
    `import "./say.mjs";\n` +
    numbers(20)
      .map(index => `import "./leaf${index}.mjs";\n`)
      .join("") +
    leaf("many");
  files["more.mjs"] =
    `import "./say.mjs";\n` +
    numbers(20)
      .map(index => `import "./leaf${19 - index}.mjs";\n`)
      .join("") +
    leaf("more");
  files["main.mjs"] = `import "./say.mjs";
for (const load of [() => import("./many.mjs"), () => import("./more.mjs"), () => import("./many.mjs")]) {
  await load().then(() => said.push("loaded"), error => said.push(error.message));
  console.log(said.join(" "));
}
`;
  using dir = await build(files);
  const { plain, compiled } = await outputs(String(dir));
  expect(plain.stdout).toContain("eleven");
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});

test.concurrent(
  "the starts of files are not listed beside what the files import",
  async () => {
    const program = (imports: number) => {
      const files: Record<string, string> = { "say.mjs": say };
      for (const index of numbers(200)) files[`leaf${index}.mjs`] = `import "./say.mjs";\n` + leaf(`leaf${index}`);
      for (const index of numbers(40))
        files[`middle${index}.mjs`] =
          `import "./say.mjs";\n` +
          numbers(imports)
            .map(other => `import "./leaf${other}.mjs";\n`)
            .join("") +
          leaf(`middle${index}`);
      files["main.mjs"] =
        numbers(200)
          .map(index => `import "./leaf${index}.mjs";\n`)
          .join("") +
        numbers(40)
          .map(index => `import "./middle${index}.mjs";\n`)
          .join("") +
        `console.log(said.length);\n`;
      return files;
    };
    using few = await build(program(1));
    using many = await build(program(200));
    // A request takes three bytes, and up to two more where a link goes by it. A step that starts a file takes four.
    expect((sizeOfTables(String(many)) - sizeOfTables(String(few))) / (40 * 199)).toBeLessThan(6);
    const { plain, compiled } = await outputs(String(many));
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
  },
  60_000,
);
