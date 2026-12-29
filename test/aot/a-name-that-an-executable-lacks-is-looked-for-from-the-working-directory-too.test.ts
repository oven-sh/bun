import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { afterAll, test } from "./harness/default-timeout";
import { run } from "./harness/run";

const nameOfExecutable = isWindows ? "tool.exe" : "tool";

const part = `
import { rmSync, writeFileSync } from "node:fs";
const made = (name: string) => [".", name].join("/");
const bare = (name: string) => JSON.parse(process.env.NO_SUCH_VARIABLE_HERE ?? JSON.stringify(name));
const kindOf = (loaded: any) => (loaded.default ?? loaded).kind;
async function writtenSince(name: string, load: () => unknown) {
  const before = await Promise.resolve().then(load).then(kindOf, error => error.code);
  writeFileSync(name, 'module.exports = { kind: "written since" };');
  try {
    return { kind: [before, kindOf(await load())] };
  } finally {
    rmSync(name);
  }
}
const roads: Record<string, () => unknown> = {
  "import of code": () => import(made("plain.js")),
  "require of code": () => require(made("plain.js")),
  "import of data": () => import(made("data.json")),
  "require of data": () => require(made("data.json")),
  "what the exports of the nearer copy of a package allow": () => require(bare("hides/open.json")),
  "what they refuse": () => require(bare("hides/hidden.json")),
  "a name that the tsconfig.json of the working directory maps": () => require(bare("made-up-settings")),
  "a name that the package.json of the working directory maps": () => require(bare("#made-up-settings")),
  "import of code that was written since it was not found": () => writtenSince("later.cjs", () => import(made("later.cjs"))),
  "require of code that was written since it was not found": () => writtenSince("later.cjs", () => require(made("later.cjs"))),
};
try {
  console.log(JSON.stringify({ answer: kindOf(await roads[process.argv[2]]()) }));
} catch (error: any) {
  console.log(JSON.stringify({ threw: error.code ?? error.name }));
}
`;

const dir = tempDir("aot-looked-for-from-the-working-directory-too", {
  "program/main.ts": `import "./part/main.ts";\n`,
  "program/part/main.ts": part,
  "started-here/plain.js": `module.exports = { kind: "code in the working directory" };\n`,
  "started-here/data.json": `{ "kind": "data in the working directory" }\n`,
  "started-here/part/other.txt": "a folder of the same name as the importer's\n",
  "program/part/node_modules/hides/package.json": JSON.stringify({
    name: "hides",
    exports: { "./open.json": "./open.json" },
  }),
  "program/part/node_modules/hides/open.json": `{ "kind": "the nearer copy" }\n`,
  "program/part/node_modules/hides/hidden.json": `{ "kind": "the nearer copy, hidden" }\n`,
  "started-here/node_modules/hides/open.json": `{ "kind": "the copy of the working directory" }\n`,
  "started-here/node_modules/hides/hidden.json": `{ "kind": "the copy of the working directory" }\n`,
  "started-here/tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: "./lib" } }),
  "started-here/package.json": JSON.stringify({
    name: "made-up",
    imports: { "#made-up-settings": "./lib/made-up-settings.json" },
  }),
  "started-here/lib/made-up-settings.json": `{ "kind": "by the rules of the working directory" }\n`,
});
afterAll(() => dir[Symbol.dispose]());
const directory = String(dir);

const forms = { bundle: [], closed: ["--aot"], withCodeFromDisk: ["--aot", "--aot-allow-code-from-disk"] };
let built:
  Promise<(form: keyof typeof forms, road: string) => Promise<{ answer?: unknown; threw?: string }>> | undefined;
const setUp = () =>
  (built ??= (async () => {
    for (const [form, flags] of Object.entries(forms)) {
      const outfile = join(directory, form + "-" + nameOfExecutable);
      const { stderr, exitCode } = await run(
        [bunExe(), "build", "--compile", ...flags, "./main.ts", "--outfile", outfile],
        join(directory, "program"),
      );
      expect({ stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    }
    return async (form, road) => {
      const { stdout, stderr, exitCode } = await run(
        [join(directory, form + "-" + nameOfExecutable), road],
        join(directory, "started-here"),
        bunEnv,
      );
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      return JSON.parse(stdout);
    };
  })());

test.each([
  "import of code",
  "require of code",
  "import of data",
  "require of data",
  "import of code that was written since it was not found",
  "require of code that was written since it was not found",
])(
  "where code may come from disk: %s",
  async road => {
    const ask = await setUp();
    expect(await ask("withCodeFromDisk", road)).toEqual(await ask("bundle", road));
  },
  600_000,
);

// The sources lie beside the executable: a package name is walked up for from the folder of the importer's source, as under `bun run`, and from nowhere else.
test.each([
  ["what the exports of the nearer copy of a package allow", { answer: "the nearer copy" }],
  ["what they refuse", { threw: "MODULE_NOT_FOUND" }],
  ["a name that the tsconfig.json of the working directory maps", { threw: "MODULE_NOT_FOUND" }],
  ["a name that the package.json of the working directory maps", { threw: "MODULE_NOT_FOUND" }],
])(
  "where code may come from disk: %s",
  async (road, answer) => {
    const ask = await setUp();
    expect(await ask("withCodeFromDisk", road)).toEqual(answer);
  },
  600_000,
);

// `bun run` looks beside the importer, and a closed executable knows of no folder on disk that stands for that one.
test.each([
  ["import of data", "ERR_MODULE_NOT_FOUND"],
  ["require of data", "MODULE_NOT_FOUND"],
])(
  "a closed executable: %s",
  async (road, code) => {
    const ask = await setUp();
    expect(await ask("closed", road)).toEqual({ threw: code });
  },
  600_000,
);

// https://github.com/oven-sh/bun/issues/51773
test.concurrent(
  "a file above the root finds an external package in the working directory",
  async () => {
    const installed = (folder: string, ...names: string[]) =>
      Object.fromEntries(
        names.map(name => [`${folder}/node_modules/@made-up/${name}/index.js`, `module.exports = "${folder}";\n`]),
      );
    const workingDirectory = (folder: string) => ({
      ...installed(folder, "here", "above-too", "beside-too", "scripts"),
      [`${folder}/node_modules/@made-up/above-too/package.json`]: JSON.stringify({ exports: "./index.js" }),
      [`${folder}/node_modules/@made-up/single.js`]: `module.exports = "single";\n`,
    });
    using project = tempDir("aot-external-above-the-root", {
      "entry/main.js": `import "../scripts/deep/script.js";\n`,
      "scripts/deep/script.js": `
        import { mkdirSync, writeFileSync } from "node:fs";
        import { createRequire } from "node:module";
        import { fileURLToPath } from "node:url";
        import statement from "@made-up/here";
        import dependency from "dependency";
        const attempt = load => {
          try {
            return load();
          } catch (error) {
            return error.code;
          }
        };
        const found = {
          statement,
          dependency,
          "import()": (await import("@made-up/here")).default,
          "require": require("@made-up/here"),
          "a file of it": require("@made-up/here/index.js"),
          "createRequire": createRequire(import.meta.url)("@made-up/here"),
          "import.meta.resolve": fileURLToPath(import.meta.resolve("@made-up/here")),
          "Bun.resolveSync": Bun.resolveSync("@made-up/here", import.meta.dir),
          "paths": require.resolve("@made-up/here", { paths: [import.meta.dir] }),
          "above too": require("@made-up/above-too"),
          "only above": require("@made-up/only-above"),
          "beside the importer too": require("@made-up/beside-too"),
          "the importer's own package": require("@made-up/scripts"),
          "what its exports refuse": attempt(() => require("@made-up/above-too/index.js")),
          "paths on disk": attempt(() => require.resolve("@made-up/here", { paths: [process.argv[2]] })),
          "a single file": require("@made-up/single"),
          "not yet installed": attempt(() => require("@made-up/later")),
        };
        mkdirSync("node_modules/@made-up/later");
        writeFileSync("node_modules/@made-up/later/index.js", 'module.exports = "later";');
        console.log(JSON.stringify({ ...found, "installed since": require("@made-up/later") }));
      `,
      "node_modules/dependency/index.js": `module.exports = String(require("@made-up/here"));\n`,
      ...installed(".", "above-too", "only-above"),
      ...installed("scripts", "beside-too"),
      ...workingDirectory("app"),
      ...workingDirectory("away/app"),
      "scripts/package.json": JSON.stringify({ name: "@made-up/scripts", exports: "./own.cjs" }),
      "scripts/own.cjs": `module.exports = "scripts";\n`,
    });
    const root = String(project);
    const outfile = join(root, nameOfExecutable);
    const flags = ["--aot", "--external", "@made-up/*", "--compile-autoload-package-json"];
    const build = await run([bunExe(), "build", "--compile", ...flags, "./entry/main.js", "--outfile", outfile], root);
    expect(build).toMatchObject({ exitCode: 0 });

    // Seen from "app", the importer's folder "../scripts" is on disk. Seen from "away/app", it is not.
    for (const [folder, nearest] of [
      ["app", "scripts"],
      ["away/app", "away/app"],
    ]) {
      const { stdout, stderr, exitCode } = await run([outfile, root], join(root, folder));
      const path = join(root, folder, "node_modules/@made-up/here/index.js");
      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({
        "statement": folder,
        "dependency": folder,
        "import()": folder,
        "require": folder,
        "a file of it": folder,
        "createRequire": folder,
        "import.meta.resolve": path,
        "Bun.resolveSync": path,
        "paths": path,
        "above too": folder,
        "only above": ".",
        "beside the importer too": nearest,
        "the importer's own package": nearest,
        "what its exports refuse": "MODULE_NOT_FOUND",
        "paths on disk": "MODULE_NOT_FOUND",
        "a single file": "single",
        "not yet installed": "MODULE_NOT_FOUND",
        "installed since": "later",
      });
      expect(exitCode).toBe(0);
    }
  },
  600_000,
);

test.concurrent(
  "where the root of the build is known, a file above it does not look in the working directory",
  async () => {
    using project = tempDir("aot-external-above-a-known-root", {
      "entry/main.js": `import "../script.js";\n`,
      "script.js": `console.log(require("@made-up/both"));\n`,
      "node_modules/@made-up/both/index.js": `module.exports = "beside the source";\n`,
      "app/node_modules/@made-up/both/index.js": `module.exports = "in the working directory";\n`,
    });
    const root = String(project);
    const outfile = join(root, nameOfExecutable);
    const flags = ["--aot", "--aot-allow-code-from-disk", "--external", "@made-up/both"];
    const build = await run([bunExe(), "build", "--compile", ...flags, "./entry/main.js", "--outfile", outfile], root);
    expect(build).toMatchObject({ exitCode: 0 });
    expect(await run([outfile], join(root, "app"))).toEqual({ stdout: "beside the source\n", stderr: "", exitCode: 0 });
  },
  600_000,
);
