import { expect } from "bun:test";
import { bunEnv, bunExe, isDebug, isWindows, tempDir } from "harness";
import { readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { slot, spawned } from "./harness/commands";
import { afterAll } from "./harness/default-timeout";
import { withoutDebugInformation } from "./harness/without-debug-information";
import * as supported from "./supported";

const programOf = (load: string) => `
const load = async name => {
  const loaded = await ${load};
  const value = loaded.default ?? loaded;
  return typeof value === "string" ? value.trim() : value.said;
};
(async () => {
  const [name, catches] = process.argv.slice(2);
  if (!catches) return console.log(await load(name));
  try {
    console.log(await load(name));
  } catch (error) {
    console.log("threw " + error.code);
  }
})();
`;
// Each is a project of its own: beside another one, a start that names nothing finds that one's code, and with it what that one asks for.
const programs = {
  "a-folder": programOf(`require("./locales/" + name)`),
  "a-pattern-of-exports": programOf(`require("tables/langs/" + name)`),
  "the-start-of-the-name-of-a-file": programOf(`require("./lang-" + name)`),
  "nothing": programOf(`require("./" + name)`),
  "nothing-imported": programOf(`import("./" + name)`),
  "the-folder-above": programOf(`require("./src/above.cjs")(name)`),
  "an-alias-of-the-own-folder": programOf(`require("./src/by-alias.cjs")(name)`),
  "nothing-but-an-end": programOf(`require("./" + name + ".json")`),
  "nothing-but-a-type": programOf(`import("./" + name, { with: { type: "json" } })`),
  "nothing-but-the-type-of-text": programOf(`import("./" + name, { with: { type: "text" } })`),
  "nothing-but-the-type-of-a-file": programOf(`import("./" + name, { with: { type: "file" } })`),
  "nothing-beside-a-path-with-a-type": programOf(`require("./typed.cjs").load(name)`),
  "a-folder-given-to-create-require": programOf(
    `require("node:module").createRequire(__dirname + "/locales/")("./" + name)`,
  ),
  "its-own-folder-through-two-dots": programOf(`require("./locales/index.cjs")(name)`),
  "nothing-in-an-installed-package": programOf(`require("installed")(name)`),
  "nothing-in-a-package-of-the-workspace": programOf(`require("linked")(name)`),
  "nothing-beside-a-file-whose-type-alone-is-imported": programOf(`require("./typed.ts").load(name)`),
  "a-scope-of-packages": programOf(`require("@acme/app")(name)`),
  "nothing-beside-many": programOf(`require("./" + name)`),
  "nothing-beside-a-file-imported-by-name": programOf(`(require("./table.json"), require("./" + name))`),
  "the-start-of-a-name-with-a-dot": programOf(`require("./.hidden." + name)`),
  "the-start-of-a-name-with-a-dot-and-an-end": programOf(`require("./.hidden." + name + ".cjs")`),
};
type Program = keyof typeof programs;

const data = [
  ".env.local",
  "deploy.sh",
  "guide.md",
  "id.pem",
  "lang-en.json",
  "locales/.env.local",
  "locales/deploy.sh",
  "locales/en.json",
  "locales/guide.md",
  "locales/notes.txt",
  "locales/page.html",
  "node_modules/@acme/tables/data.json",
  "node_modules/installed/node_modules/inner/table.json",
  "node_modules/installed/rows/table.json",
  "node_modules/installed/table.json",
  "node_modules/sibling/table.json",
  "node_modules/tables/data/en.json",
  "notes.txt",
  "packages/linked/table.json",
  "page.html",
  "run.log",
  "src/notes.txt",
  "table.json",
];
const dataOfSomePrograms = ["conf.jsonc", "query.sql"];
const contentsOf = (owner: string, files: string[]) =>
  Object.fromEntries(
    files.map(file => {
      const said = `made-up mark of ${owner}: ${file}`;
      return [`${owner}/${file}`, /\.jsonc?$/.test(file) ? JSON.stringify({ said }) : said + "\n"];
    }),
  );
const filesOf = (owner: string) => ({
  ...contentsOf(owner, data),
  [`${owner}/part.cjs`]: `exports.said = "made-up mark of ${owner}: part.cjs";\n`,
  [`${owner}/src/part.cjs`]: `exports.said = "made-up mark of ${owner}: src/part.cjs";\n`,
  [`${owner}/node_modules/tables/package.json`]: JSON.stringify({
    name: "tables",
    exports: { "./langs/*": "./data/*.json" },
  }),
  [`${owner}/node_modules/@acme/tables/package.json`]: JSON.stringify({ name: "@acme/tables", main: "data.json" }),
  [`${owner}/node_modules/@acme/app/package.json`]: JSON.stringify({ name: "@acme/app", main: "index.js" }),
  [`${owner}/node_modules/@acme/app/index.js`]: `module.exports = name => require("@acme/" + name);\n`,
  ...Object.fromEntries(
    [
      "node_modules/installed",
      "node_modules/installed/node_modules/inner",
      "node_modules/sibling",
      "packages/linked",
    ].flatMap(folder => [
      [`${owner}/${folder}/package.json`, JSON.stringify({ name: folder.split("/").at(-1), main: "index.cjs" })],
      [`${owner}/${folder}/index.cjs`, `module.exports = name => require("./" + name);\n`],
    ]),
  ),
  [`${owner}/.hidden.cjs`]: `exports.said = "made-up mark of ${owner}: .hidden.cjs";\n`,
});

const projectOf = (program: string, text: string) => ({
  ...filesOf("tool"),
  ...filesOf("stranger"),
  "tool/main.cjs": text,
  "tool/src/above.cjs": `module.exports = name => require("../" + name);\n`,
  ...(program === "an-alias-of-the-own-folder" && {
    "tool/src/by-alias.cjs": `module.exports = name => require("@/" + name);\n`,
    "tool/tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
  }),
  ...(program === "its-own-folder-through-two-dots" && {
    "tool/locales/index.cjs": `module.exports = name => require("../locales/" + name);\n`,
  }),
  ...(program === "the-start-of-a-name-with-a-dot-and-an-end" && {
    "tool/.hidden.first.cjs": "",
    "tool/.hidden.first.json": "{}",
  }),
  ...(program === "nothing-beside-a-file-whose-type-alone-is-imported" && {
    "tool/typed.ts": `import type table from "./table.json";\nexport const load = (name: string): typeof table => require("./" + name);\n`,
  }),
  ...(program.startsWith("nothing-but-") && program.includes("-type") && contentsOf("tool", dataOfSomePrograms)),
  ...(program === "nothing-beside-a-path-with-a-type" && {
    "tool/typed.cjs": `exports.load = name => import("./" + name, { with: { type: "json" } });\nexports.other = name => import("./" + name);\n`,
  }),
  ...(program === "nothing-beside-many" &&
    Object.fromEntries(["a", "b", "c", "d", "e", "f"].map(name => [`tool/many/${name}.json`, "{}"]))),
  "empty/nothing.txt": "",
});
const dir = tempDir(
  "aot-a-computed-import-embeds-what-its-written-name-asks-for",
  Object.fromEntries(
    Object.entries(programs).flatMap(([program, text]) =>
      Object.entries(projectOf(program, text)).map(([file, contents]) => [`${program}/${file}`, contents]),
    ),
  ),
);
afterAll(() => dir[Symbol.dispose]());
const directory = String(dir);
for (const owner of ["tool", "stranger"]) {
  const project = join(directory, "nothing-in-a-package-of-the-workspace", owner);
  symlinkSync(join(project, "packages/linked"), join(project, "node_modules/linked"), "junction");
}

// The cases run beside one another. A build or a start of a program takes a slot, so that no more of them run at once than the machine has processors.
// On a debug build of Bun an executable is more than 1 GB, and the cases that run at once would hold dozens of them: there they run one by one.
const test = isDebug ? supported.testOneByOne : supported.test.concurrent;
// A command that hangs is killed at its limit, and so gives its slot back.
const inSlot = (command: string[], folder: string) => slot(() => spawned(command, folder, bunEnv));

const forms = {
  closed: ["--explain"],
  withCodeFromDisk: ["--explain", "--aot-allow-code-from-disk"],
  unexplained: [],
};
type Form = keyof typeof forms;
const bothForms = ["closed", "withCodeFromDisk"] as const;
// Several cases ask for these, so they stay. Every other executable goes with the case that asked for it: each is as large as Bun.
const inSeveralCases = new Set<`${Program}/${Form}`>([
  "a-folder/closed",
  "nothing/closed",
  "nothing/withCodeFromDisk",
  "nothing-but-an-end/closed",
  "nothing-but-a-type/closed",
  "nothing-but-the-type-of-text/closed",
  "nothing-imported/closed",
  "the-folder-above/closed",
  "the-start-of-a-name-with-a-dot/closed",
]);
type Built = { executable: string; said: string; held: () => string[] };
const builds = new Map<string, { built: Promise<Built>; holders: number }>();
/** The executable of a program, built once for the cases that hold it at a time. `using` gives it back at the end of the block, and the last holder removes it. */
async function build(program: Program, form: Form = "closed"): Promise<Built & Disposable> {
  const executable = join(directory, program, "bin", form + (isWindows ? ".exe" : ""));
  const start = async () => {
    const flags = ["--compile", "--aot", ...forms[form], ...withoutDebugInformation];
    const command = [bunExe(), "build", ...flags, "./main.cjs", "--outfile", executable];
    const { stderr, exitCode } = await inSlot(command, join(directory, program, "tool"));
    expect({ stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    let held: string[] | undefined;
    return { executable, said: stderr.replaceAll("\\", "/"), held: () => (held ??= dataHeldBy(executable)) };
  };
  if (!builds.has(executable)) builds.set(executable, { built: start(), holders: 0 });
  const shared = builds.get(executable)!;
  shared.holders++;
  return {
    ...(await shared.built),
    [Symbol.dispose]() {
      if (--shared.holders > 0 || inSeveralCases.has(`${program}/${form}`)) return;
      builds.delete(executable);
      rmSync(executable, { force: true });
    },
  };
}

const mark = "made-up mark of tool: ";
const dataFiles = [...data, ...dataOfSomePrograms].sort();
/** The data files of the tool that an executable holds. It is searched once: behind each mark stands the name of the file that has it. */
function dataHeldBy(executable: string) {
  const bytes = readFileSync(executable);
  const longest = Math.max(...dataFiles.map(file => file.length));
  const held = new Set<string>();
  for (let at = bytes.indexOf(mark); at !== -1; at = bytes.indexOf(mark, at + 1)) {
    const behind = bytes.toString("latin1", at + mark.length, at + mark.length + longest);
    for (const file of dataFiles) if (behind.startsWith(file)) held.add(file);
  }
  return dataFiles.filter(file => held.has(file));
}

/** What a build said under one code: where, as a file of the project and a line in it, and the text behind the code. In the order of the places. */
function saidUnder(said: string, code: string) {
  const lines = said.split("\n");
  return lines
    .flatMap((line, index) => {
      if (!line.includes(code)) return [];
      const at = /.*\/tool\/(.+:\d+):\d+$/.exec(lines[index + 1] ?? "")?.[1] ?? "";
      return [{ at, text: line.split(`${code}: `)[1] ?? line }];
    })
    .sort((one, other) => (one.at < other.at ? -1 : one.at > other.at ? 1 : 0));
}
/** The files that each note of a build lists as data that the executable embeds. */
const notesOf = (said: string) =>
  saidUnder(said, "TS100088").map(({ text }) => text.split("These files aren't code: ")[1] ?? text);
/** For each warning of a build of files that the executable leaves out: where the path is, the files that it lists, and what it says to do. */
const warningsOf = (said: string) =>
  saidUnder(said, "TS100089").map(({ at, text }) => {
    const [, names = text, cure] =
      /^The executable doesn't embed (.*), which this path may name\. (.*)$/.exec(text) ?? [];
    return { at, names, cure };
  });
const cures = {
  extension: 'Write the extension (`./${lang}.json`) or `with: { type: "json" }` to embed them',
  dot: "A path that isn't a constant never finds a file whose name begins with a dot. Import it by a constant path",
};

const folders = ["tool", "stranger", "empty"] as const;
/** What a start that ends well gives: one line on stdout, nothing on stderr, exit code 0 and no signal. */
const prints = (line: string) => ({ stdout: line + "\n", stderr: "", exitCode: 0, signal: null });
const finds = (file: string) => prints(mark + file);
const throws = (code: string) => prints("threw " + code);
const inEachFolder = <Answer>(answer: Answer) => Object.fromEntries(folders.map(folder => [folder, answer]));
const mapValues = <Value, Mapped>(values: Record<string, Value>, map: (value: Value) => Mapped) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, map(value)]));
/** What `ask` answers for each key. All are asked at once. */
const atOnce = async <Key extends string, Answer>(keys: readonly Key[], ask: (key: Key) => Promise<Answer>) =>
  Object.fromEntries(await Promise.all(keys.map(async key => [key, await ask(key)] as const)));

/** One start of a program for a name: it prints what the load gave it, or the code of what the load threw. */
const started = (program: Program, folder: string, command: string[]) =>
  inSlot([...command, "and catches"], join(directory, program, folder));
/** What plain Bun prints for each name, started in the project. */
const plainAnswers = (program: Program, names: readonly string[]) =>
  atOnce(names, name => started(program, "tool", [bunExe(), join(directory, program, "tool/main.cjs"), name]));
/** What an executable prints for each name, started in each folder: in its project, in another one and in an empty one. */
const answersOf = (program: Program, executable: string, names: readonly string[]) =>
  atOnce(names, name => atOnce(folders, folder => started(program, folder, [executable, name])));
type Reads = Record<string, (said: string) => unknown>;
/** Of one build: the data files that the executable holds, what the case reads from what the build said, and what the executable prints for each name. */
async function askedOf(program: Program, form: Form, names: readonly string[], reads: Reads) {
  using built = await build(program, form);
  const answers = await answersOf(program, built.executable, names);
  return { form, held: built.held(), ...mapValues(reads, read => read(built.said)), answers };
}
/** The names under plain Bun and in both forms of the executable, all at once. */
const inEveryWay = (program: Program, names: readonly string[], reads: Reads = { notes: notesOf }) =>
  Promise.all([plainAnswers(program, names), ...bothForms.map(form => askedOf(program, form, names, reads))]);

// A name that begins with a dot is left out: locales/.env.local.
const inLocales = [
  "locales/deploy.sh",
  "locales/en.json",
  "locales/guide.md",
  "locales/notes.txt",
  "locales/page.html",
] as const;

test.each([
  ["a-folder", { en: "locales/en.json", "en.json": "locales/en.json", "notes.txt": "locales/notes.txt" }, inLocales],
  ["a-pattern-of-exports", { en: "node_modules/tables/data/en.json" }, ["node_modules/tables/data/en.json"]],
  ["the-start-of-the-name-of-a-file", { en: "lang-en.json", "en.json": "lang-en.json" }, ["lang-en.json"]],
  [
    "nothing-but-an-end",
    { table: "table.json", "locales/en": "locales/en.json" },
    ["lang-en.json", "locales/en.json", "table.json"],
  ],
  [
    "nothing-but-a-type",
    { "table.json": "table.json", "locales/en.json": "locales/en.json", "conf.jsonc": "conf.jsonc" },
    ["conf.jsonc", "lang-en.json", "locales/en.json", "table.json"],
  ],
  [
    "nothing-but-the-type-of-text",
    { "query.sql": "query.sql", "locales/notes.txt": "locales/notes.txt" },
    ["id.pem", "locales/notes.txt", "notes.txt", "query.sql", "run.log", "src/notes.txt"],
  ],
  ["its-own-folder-through-two-dots", { en: "locales/en.json", "en.json": "locales/en.json" }, inLocales],
  ["a-folder-given-to-create-require", { en: "locales/en.json", "en.json": "locales/en.json" }, inLocales],
] as const)(
  "a start that names %s: what the path may name is in the executable, and the build says so",
  async (program, found, held) => {
    const [plain, ...compiled] = await inEveryWay(program, Object.keys(found));
    expect(plain).toEqual(mapValues(found, finds));
    expect(compiled).toEqual(
      bothForms.map(form => ({
        form,
        held: [...held],
        notes: [held.join(", ")],
        answers: mapValues(found, file => inEachFolder(finds(file))),
      })),
    );
  },
);

test.each([
  [
    "nothing-but-the-type-of-text",
    "text",
    ["id.pem", "locales/notes.txt", "notes.txt", "query.sql", "run.log", "src/notes.txt"],
    "id.pem, locales/notes.txt, main.cjs, notes.txt, part.cjs and 5 more",
  ],
  [
    "nothing-but-the-type-of-a-file",
    "file",
    ["id.pem", "query.sql", "run.log"],
    "id.pem, main.cjs, part.cjs, query.sql, run.log and 2 more",
  ],
] as const)(
  "a start that names %s: the build warns of the files that the type brings, by number, size and name",
  async (program, type, held, names) => {
    using built = await build(program);
    expect(built.held()).toEqual([...held]);
    // The code of the folder is brought as text too, with the file that has the load.
    const brought = [...held, "main.cjs", "part.cjs", "src/above.cjs", "src/part.cjs"];
    const sizes = brought.map(file => statSync(join(directory, program, "tool", file)).size);
    const warnings = saidUnder(built.said, "TS100179");
    const size = /\(([\d.]+) (bytes|KB)\)/;
    expect(warnings.map(({ at, text }) => ({ at, text: text.replace(size, "(size)") }))).toEqual([
      {
        at: "main.cjs:3",
        text: `The executable embeds ${brought.length} files (size) for this path. The path names no folder, and \`type: "${type}"\` accepts files of any kind: ${names}. Include the folder or the extension in the path to embed fewer files`,
      },
    ]);
    // The warning rounds the size at its last digit, so the sum of the files is within one of that digit.
    const [, digits, unit] = size.exec(warnings[0].text)!;
    const ofUnit = unit === "KB" ? 1000 : 1;
    const ofLastDigit = ofUnit / 10 ** (digits.split(".")[1]?.length ?? 0);
    expect(Math.abs(Number(digits) * ofUnit - sizes.reduce((sum, it) => sum + it, 0))).toBeLessThan(ofLastDigit);
  },
);

test.each(["a-folder", "nothing", "nothing-but-an-end", "nothing-but-a-type"] as const)(
  "a start that names %s: no such warning",
  async program => {
    using built = await build(program);
    expect(saidUnder(built.said, "TS100179")).toEqual([]);
  },
);

test("without --explain the build doesn't list the data files", async () => {
  using built = await build("a-folder", "unexplained");
  expect({ notes: notesOf(built.said), held: built.held() }).toEqual({ notes: [], held: [...inLocales] });
});

test.each([
  ["nothing", "part.cjs"],
  ["nothing-imported", "part.cjs"],
  ["the-folder-above", "part.cjs"],
  ["an-alias-of-the-own-folder", "src/part.cjs"],
] as const)("a start that names %s: the code is in the executable and no data file", async (program, file) => {
  const [plain, ...compiled] = await inEveryWay(program, ["part.cjs"]);
  expect(plain).toEqual({ "part.cjs": finds(file) });
  expect(compiled).toEqual(
    bothForms.map(form => ({ form, held: [], notes: [], answers: { "part.cjs": inEachFolder(finds(file)) } })),
  );
});

test.each([
  ["nothing", "MODULE_NOT_FOUND"],
  ["nothing-imported", "ERR_MODULE_NOT_FOUND"],
  ["the-folder-above", "MODULE_NOT_FOUND"],
] as const)(
  "a start that names %s: a closed executable looks for a relative name in no folder on disk",
  async (program, code) => {
    using built = await build(program);
    expect(await answersOf(program, built.executable, ["table.json"])).toEqual({
      "table.json": inEachFolder(throws(code)),
    });
  },
);

test("a start that names a scope of packages, written in one of them: the data file that is the main file of another", async () => {
  const file = "node_modules/@acme/tables/data.json";
  const notes = [
    "node_modules/@acme/app/package.json, node_modules/@acme/tables/data.json, node_modules/@acme/tables/package.json",
  ];
  const [plain, ...compiled] = await inEveryWay("a-scope-of-packages", ["tables"]);
  expect(plain).toEqual({ tables: finds(file) });
  expect(compiled).toEqual(
    bothForms.map(form => ({ form, held: [file], notes, answers: { tables: inEachFolder(finds(file)) } })),
  );
});

test("a start that names nothing, written in an installed package: the code and the data of that package and of no other", async () => {
  const program = "nothing-in-an-installed-package";
  const found = {
    table: "node_modules/installed/table.json",
    "rows/table.json": "node_modules/installed/rows/table.json",
  };
  const held = ["node_modules/installed/rows/table.json", "node_modules/installed/table.json"];
  const reads = { notes: notesOf, warnings: warningsOf };
  const [plain, ...compiled] = await inEveryWay(program, Object.keys(found), reads);
  expect(plain).toEqual(mapValues(found, finds));
  expect(compiled).toEqual(
    bothForms.map(form => ({
      form,
      held,
      notes: [`node_modules/installed/package.json, ${held.join(", ")}`],
      warnings: [],
      answers: mapValues(found, file => inEachFolder(finds(file))),
    })),
  );
});

test("a start that names nothing, written in a package of the workspace that is linked into node_modules: no data file", async () => {
  const program = "nothing-in-a-package-of-the-workspace";
  const [plain, closed] = await Promise.all([plainAnswers(program, ["table"]), build(program)]);
  using built = closed;
  expect(plain).toEqual({ table: finds("packages/linked/table.json") });
  expect({ held: built.held(), warnings: warningsOf(built.said) }).toEqual({
    held: [],
    warnings: [
      {
        at: "packages/linked/index.cjs:1",
        names: "packages/linked/package.json, packages/linked/table.json",
        cure: cures.extension,
      },
    ],
  });
  expect(await answersOf(program, built.executable, ["table"])).toEqual({
    table: inEachFolder(throws("MODULE_NOT_FOUND")),
  });
});

// Each place that may name what is left out has a warning of its own: a path that names nothing brings the code of its folder, src/above.cjs too, which has such a path itself.
test.each([
  [
    "nothing-beside-a-file-whose-type-alone-is-imported",
    ["src/above.cjs:1", "typed.ts:2"],
    "lang-en.json, locales/en.json, table.json, deploy.sh, guide.md and 9 more",
    cures.extension,
  ],
  [
    "nothing",
    ["main.cjs:3", "src/above.cjs:1"],
    "lang-en.json, locales/en.json, table.json, deploy.sh, guide.md and 9 more",
    cures.extension,
  ],
  [
    "nothing-beside-many",
    ["main.cjs:3", "src/above.cjs:1"],
    "lang-en.json, locales/en.json, many/a.json, many/b.json, many/c.json and 15 more",
    cures.extension,
  ],
  [
    "nothing-beside-a-file-imported-by-name",
    ["main.cjs:3", "src/above.cjs:1"],
    "lang-en.json, locales/en.json, deploy.sh, guide.md, id.pem and 8 more",
    cures.extension,
  ],
  [
    "nothing-beside-a-path-with-a-type",
    ["src/above.cjs:1", "typed.cjs:1", "typed.cjs:2"],
    "deploy.sh, guide.md, id.pem, locales/deploy.sh, locales/guide.md and 6 more",
    cures.extension,
  ],
  ["the-start-of-a-name-with-a-dot", ["main.cjs:3"], ".hidden.cjs", cures.dot],
  ["the-start-of-a-name-with-a-dot-and-an-end", ["main.cjs:3"], ".hidden.first.cjs", cures.dot],
] as const)("a start that names %s: the build warns of what it leaves out", async (program, places, names, cure) => {
  using built = await build(program);
  expect(warningsOf(built.said)).toEqual(places.map(at => ({ at, names, cure })));
});

test("a file whose name begins with a dot is not found, though the written start spells the dot", async () => {
  const program = "the-start-of-a-name-with-a-dot";
  const [plain, closed] = await Promise.all([plainAnswers(program, ["cjs"]), build(program)]);
  using built = closed;
  expect(plain).toEqual({ cjs: finds(".hidden.cjs") });
  expect(await answersOf(program, built.executable, ["cjs"])).toEqual({
    cjs: inEachFolder(throws("MODULE_NOT_FOUND")),
  });
});

test("the refusal says what to write instead", async () => {
  using built = await build("nothing");
  const startedIn = join(directory, "nothing", "stranger");
  const refused = await inSlot([built.executable, "table.json"], startedIn);
  // The root of what is embedded is B:\~BUN\root on Windows.
  const stderr = refused.stderr.replace(/B:[\\/]~BUN[\\/]root[\\/]/, "/$bunfs/root/");
  expect({ ...refused, stderr: stderr.split("\n").filter(Boolean) }).toEqual({
    stderr: [
      "error: Cannot find module './table.json' from '/$bunfs/root/main.cjs'",
      `note: it isn't in this executable, and a relative path is only looked up there. To embed a file, import it by a constant path or pass it to bun compile as another entry point. For a data file you can also write its folder or its extension in the path, as in "./data/" + name or name + ".json". An absolute path loads a data file from disk.`,
      expect.stringMatching(/^Bun v/),
    ],
    stdout: "",
    exitCode: 1,
    signal: null,
  });
});

test("where code may come from disk, a data file that the executable lacks is still looked for on disk", async () => {
  using built = await build("nothing", "withCodeFromDisk");
  expect(await started("nothing", "tool", [built.executable, "table.json"])).toEqual(finds("table.json"));
});
