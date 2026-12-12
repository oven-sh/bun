import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const late = `
// @ts-nocheck
export const read = import.meta.url;
const meta = import.meta;
export const computed = ["url", "path", "file"].map(name => meta[name]).map(it => it.slice(it.lastIndexOf("/") + 1)).join(" ");
`;

// The type that the import asks for, the file and the loader that the plugin gives it.
const imports = [
  ["text", "late.data", "ts"],
  ["json", "late.data", "ts"],
  ["js", "late.data", "ts"],
  ["ts", "late.mjs", "js"],
  ["text", "late.txt", "js"],
];

for (const [type, file, loader] of imports) {
  test(`import.meta of ${file}, imported as ${type}, that a plugin loads as ${loader}`, async () => {
    const plugin = `// @ts-nocheck
export const plugin = {
  name: "loads late files",
  setup(build) {
    build.onLoad({ filter: /late\\.[a-z]+$/ }, async args => ({ contents: await Bun.file(args.path).text(), loader: "${loader}" }));
  },
};
`;
    using dir = tempDir("aot-import-meta-of-plugin-file", {
      "package.json": `{ "name": "project", "type": "module" }`,
      [file]: late,
      "plugin.ts": plugin,
      "preload.ts": `import { plugin } from "./plugin";\nBun.plugin(plugin);\n`,
      "build.ts": `// @ts-nocheck
import { plugin } from "./plugin";
await Bun.build({ entrypoints: ["./main.ts"], compile: { aot: true, outfile: "./program" }, plugins: [plugin] });
`,
      "main.ts": `// @ts-nocheck
import * as typed from "./${file}" with { type: "${type}" };
import * as plain from "./${file}";
console.log(JSON.stringify({ end: typed.read.slice(typed.read.lastIndexOf("/")), computed: typed.computed, same: typed.read === plain.read, twice: typed !== plain }));
`,
    });
    const directory = String(dir);
    const expected = { end: `/${file}`, computed: `${file} ${file} ${file}`, same: true, twice: true };
    const plain = await run([bunExe(), "--preload", "./preload.ts", "main.ts"], directory, bunEnv);
    expect(JSON.parse(plain.stdout)).toEqual(expected);
    const built = await run([bunExe(), "build.ts"], directory, bunEnv);
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    const compiled = await run([join(directory, "program")], directory, bunEnv);
    expect(JSON.parse(compiled.stdout)).toEqual(expected);
    expect(compiled.exitCode).toBe(0);
  }, 180_000);
}
