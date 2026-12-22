// The paths in the metafile of a build with `--aot`: what they are called, and which file they name. This asks the system, so
// `aotTestsThatAskTheSystem` in scripts/runner.node.ts has this file. Everything else about the metafile is in metafile.test.ts.
import { expect } from "bun:test";
import { readFileSync, realpathSync, symlinkSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { join } from "path";
import { withoutBunTypes } from "../harness/bun-types";
import { built, slot, spawned } from "../harness/commands";
import { test } from "../supported";

const env = { ...bunEnv, NO_COLOR: "1" };
const bun = (cwd: string, ...args: string[]) => spawned([bunExe(), ...args], cwd, env);
const executable = (folder: string, name: string) => join(folder, isWindows ? name + ".exe" : name);
const buildLimit = 300_000;

type Inputs = Record<string, { bytes: number }>;
const inputsOf = (folder: string): Inputs =>
  withoutBunTypes(JSON.parse(readFileSync(join(folder, "meta.json"), "utf8")).inputs);
const sizesOf = (inputs: Inputs) =>
  Object.fromEntries(Object.entries(inputs).map(([path, { bytes }]) => [path, bytes]));

const kit = {
  "package.json": `{ "name": "kit", "version": "1.0.0", "main": "./index.js" }\n`,
  "index.js": `const { readFileSync } = require("fs");
exports.data = readFileSync(require("path").join(__dirname, "data.txt"), "utf8");
`,
  "data.txt": "data",
};

test(
  "a file of each kind is named by its path from the working directory, with its size",
  () =>
    slot(async () => {
      const listed = {
        "main.mjs": `import { known } from "./lib/known.mjs";
import { data } from "kit";
import note from "./texts/note.txt" with { type: "text" };
import file from "./files/a.bin" with { type: "file" };
if (!known) import("./lib/unused.mjs");
console.log(data, note, file.length > 0, process.env.PUBLIC_NAME, NAME);
`,
        "lib/known.mjs": "export const known = true;\n",
        "lib/unused.mjs": `import file from "../files/b.bin" with { type: "file" };\nconsole.log(file);\n`,
        "texts/note.txt": "note",
        "files/a.bin": "a",
        "files/b.bin": "bb",
        "assets/in/c.txt": "ccc",
        "node_modules/kit/index.js": kit["index.js"],
        "node_modules/kit/data.txt": kit["data.txt"],
        ".env": "PUBLIC_NAME=name\n",
        "bunfig.toml": `[define]\nNAME = "'defined'"\n`,
      };
      using dir = tempDir("aot-metafile-paths", {
        ...listed,
        "node_modules/kit/package.json": kit["package.json"],
      });
      const folder = String(dir);
      const flags = ["--metafile=meta.json", "--env=PUBLIC_*", "--asset", "./assets"];
      built(await bun(folder, "build", "--compile", "--aot", ...flags, "main.mjs", "--outfile", "app"));
      expect(sizesOf(inputsOf(folder))).toEqual(
        Object.fromEntries(Object.entries(listed).map(([path, contents]) => [path, contents.length])),
      );
      const ran = await spawned([executable(folder, "app")], folder, env);
      expect(ran).toMatchObject({ stdout: "data note true name defined\n", exitCode: 0 });
    }),
  buildLimit,
);

test.skipIf(isWindows).each([
  ["their real paths", "node_modules/.pnpm/kit@1.0.0/node_modules/kit", "settings/.env", []],
  ["the paths of the links with --preserve-symlinks", "node_modules/kit", ".env", ["--preserve-symlinks"]],
] as const)(
  "files behind links have one row each: %s",
  (_, folderOfPackage, settings, flags) =>
    slot(async () => {
      using dir = tempDir("aot-metafile-link", {
        "main.mjs": `import { data } from "kit";
import file from "kit/embed.mjs";
console.log(data, file.length > 0, process.env.PUBLIC_NAME);
`,
        "settings/.env": "PUBLIC_NAME=name\n",
        "node_modules/.pnpm/kit@1.0.0/node_modules/kit": {
          "package.json": kit["package.json"],
          "index.js": `const { readFileSync } = require("fs");
exports.data = new Function(readFileSync(require("path").join(__dirname, "data.txt"), "utf8"))();
`,
          "embed.mjs": `import file from "./data.txt" with { type: "file" };\nexport default file;\n`,
          "data.txt": `return "data";\n`,
        },
      });
      const folder = realpathSync(String(dir));
      symlinkSync(".pnpm/kit@1.0.0/node_modules/kit", join(folder, "node_modules", "kit"));
      symlinkSync("settings/.env", join(folder, ".env"));
      const build = ["build", "--compile", "--aot", "--metafile=meta.json", "--env=PUBLIC_*", ...flags];
      built(await bun(folder, ...build, "main.mjs", "--outfile", "app"));
      const ofPackage = ["data.txt", "embed.mjs", "index.js"].map(name => `${folderOfPackage}/${name}`);
      const rows = Object.keys(inputsOf(folder)).sort();
      expect(rows).toEqual([...ofPackage, "main.mjs", settings].sort());
      const ran = await spawned([executable(folder, "app")], folder, env);
      expect(ran).toMatchObject({ stdout: "data true name\n", exitCode: 0 });
    }),
  buildLimit,
);

// The process has loaded the one, and with `--env-file` the build takes the .env of its own folder too.
test.each([
  ["an .env file", [], { "../.env": ".env" }, "name undefined\n"],
  [
    "a file of --env-file",
    ["--env-file=settings/variables"],
    { "../settings/variables": "settings/variables", ".env": "app/.env" },
    "another name other\n",
  ],
] as const)(
  "%s is listed by its own path after process.chdir()",
  (_, flags, settings, stdout) =>
    slot(async () => {
      const files: Record<string, string> = {
        ".env": "PUBLIC_NAME=name\n",
        "settings/variables": "PUBLIC_NAME=another name\n",
        "app/.env": "PUBLIC_OTHER=other\n",
        "app/main.mjs": "console.log(process.env.PUBLIC_NAME, process.env.PUBLIC_OTHER);\n",
        "build.mjs": `process.chdir("app");
const { metafile } = await Bun.build({
  entrypoints: ["./main.mjs"], compile: { outfile: "./app", aot: true }, env: "PUBLIC_*", metafile: true,
});
await Bun.write("./meta.json", JSON.stringify(metafile));
`,
      };
      using dir = tempDir("aot-metafile-chdir", files);
      const folder = join(String(dir), "app");
      built(await bun(String(dir), ...flags, "build.mjs"));
      const listed = Object.entries({ "main.mjs": "app/main.mjs", ...settings });
      expect(sizesOf(inputsOf(folder))).toEqual(
        Object.fromEntries(listed.map(([path, file]) => [path, files[file].length])),
      );
      expect(await spawned([executable(folder, "app")], folder, env)).toMatchObject({ stdout, exitCode: 0 });
    }),
  buildLimit,
);

test(
  "the icon of an executable is listed on Windows, where it is put in",
  () =>
    slot(async () => {
      const files = {
        "main.mjs": "console.log(1);\n",
        "icon.ico": Buffer.from([0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, 0x68, 1, 0, 0, 0x16, 0, 0, 0]),
      };
      using dir = tempDir("aot-metafile-icon", {
        ...files,
        "build.mjs": `const { metafile } = await Bun.build({
  entrypoints: ["./main.mjs"], metafile: true,
  compile: { outfile: "./app", aot: true, windows: { icon: "./icon.ico" } },
});
await Bun.write("./meta.json", JSON.stringify(metafile));
`,
      });
      const folder = String(dir);
      built(await bun(folder, "build.mjs"));
      expect(sizesOf(inputsOf(folder))).toEqual({
        "main.mjs": files["main.mjs"].length,
        ...(isWindows && { "icon.ico": files["icon.ico"].length }),
      });
    }),
  buildLimit,
);
