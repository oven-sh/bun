// Collects Prettier's fixtures, and the checks that its test runner makes on them, into `bundle.zst`.
//
//   bun test/cli/format/prettier/sync.ts <path to a checkout of prettier/prettier at a release tag, with its node_modules>
//   bun test/cli/format/prettier/sync.ts --extract <part of a path, or ""> <directory>
import { $ } from "bun";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import { collect, extract, writeBundle } from "../bundle.ts";

/** What `getTestCase` in Prettier's `run-test.js` returns. */
type TestCase = {
  context: { options: Record<string, unknown> };
  parser?: string;
  filepath?: string;
  originalText: string;
  formatOptions: Record<string, unknown>;
  expectFail: boolean;
  expectedOutput?: string;
};
type Check = { kind: string; name: string; testCase: TestCase; argument?: unknown };

/** The output in a snapshot that `createSnapshot` has made. With a range, each line is behind `    : `. */
function outputIn(snapshot: string) {
  const [, offset, output] = /\n( +: )?={37}output={37}\n(.*)\n(?: +: )?={80}\n$/s.exec(snapshot)!;
  return offset ? output.replace(/^.*$/gm, line => line.slice(offset.length)) : output;
}

/** The opposite of `visualizeEndOfLine`. */
const withEndsOfLine = (text: string) => text.replace(/<(LF|CRLF|CR)>\n/g, (_, it) => ({ LF: "\n", CRLF: "\r\n", CR: "\r" })[it as "LF"]);

/**
 * Runs each `format.test.js` with Prettier's own runner, in which a check takes a note instead of running. See the
 * README for what is written.
 */
async function addCases(source: string, files: Map<string, Uint8Array>) {
  const root = join(source, "tests/format");
  process.env.FULL_TEST = "1";
  process.env.PRETTIER_DIR ??= join(source, "src");
  const prettier = await (await import(join(source, "tests/config/get-prettier.js?real"))).default();
  const { languages } = await prettier.getSupportInfo();
  let checks: Check[] = [];
  let handWritten: [name: string, run: () => Promise<void>][] = [];
  let addFixture: (title: string) => void;
  Object.assign(globalThis, {
    note: (kind: string, testCase: TestCase, name: string, argument: unknown) => checks.push({ kind, name, testCase, argument }),
    describe: (title: string, body: () => void) => (body(), addFixture(title)),
    // The hand-written tests are all `expect(await prettier.formatWithCursor(..)).toMatchObject(..)`.
    prettierThatTakesNotes: { ...prettier, formatWithCursor: async (...call: unknown[]) => call },
    beforeAll: (run: () => Promise<void>) => handWritten.push(["", run]),
    test: (name: string, run: () => Promise<void>) => handWritten.push([name, run]),
    expect: ([originalText, { parser, ...options }]: [string, Record<string, any>]) => ({
      toMatchObject({ formatted, cursorOffset: at }: { formatted: string; cursorOffset: number }) {
        const expectedOutput = `${formatted.slice(0, at)}<|>${formatted.slice(at)}`;
        const testCase = { context: { options }, parser, originalText, formatOptions: options, expectFail: false, expectedOutput };
        checks.push({ kind: "custom", name: "", testCase });
      },
    }),
  });
  Bun.plugin({
    name: "take notes",
    setup(build) {
      build.onLoad({ filter: /\/format-test\/test-[-a-z]+\.js$/ }, ({ path }) => ({
        loader: "js",
        contents: readFileSync(path, "utf8").replace(/export \{ \w+ as run\b/, `const run = (...it) => note("${basename(path)}", ...it);\nexport { run`),
      }));
      build.onLoad({ filter: /\/get-prettier\.js$/ }, () => ({ loader: "js", contents: "export default async () => prettierThatTakesNotes;" }));
    },
  });
  Object.assign(globalThis, await import(join(source, "tests/config/format-test/index.js")));
  const { isUnstable } = await import(join(source, "tests/config/format-test/failed-format-tests.js"));

  for (const test of [...new Bun.Glob("**/format.test.js").scanSync(root)].sort()) {
    const directory = dirname(test);
    const snapshotFile = join(root, directory, "__snapshots__/format.test.js.snap");
    const snapshots: Record<string, string> = {};
    if (existsSync(snapshotFile)) new Function("exports", readFileSync(snapshotFile, "utf8"))(snapshots);
    const counts = new Map<string, number>();
    const takeSnapshot = (name: string) => {
      counts.set(name, (counts.get(name) ?? 0) + 1);
      const key = `${name} ${counts.get(name)}`;
      if (!(key in snapshots)) throw new Error(`${test} has no snapshot ${key}`);
      const snapshot = snapshots[key];
      delete snapshots[key];
      return snapshot;
    };
    const fixtures: [title: string, checks: Check[], output: string][] = [];
    addFixture = title => {
      let output = withEndsOfLine(checks[0]?.testCase.expectedOutput ?? "");
      // It reads the input and the output with Prettier's parsers, so it passes if the output is Prettier's.
      checks = checks.filter(it => it.kind !== "test-ast-compare.js");
      for (const check of checks) {
        const { kind, name, testCase, argument } = check;
        if (kind === "test-second-format.js" && isUnstable(testCase.filepath, testCase.formatOptions)) check.kind = "second format (unstable)";
        else if (kind.endsWith(".js") && kind !== "test-format.js") check.kind = name.replace(/ \[.*/, "");
        else if (kind !== "test-format.js") continue;
        else if (testCase.expectFail) (check.kind = "must reject"), takeSnapshot(`${title} ${name}`);
        else if (testCase.expectedOutput !== undefined) check.kind = "inline output";
        else if (testCase !== argument) check.kind = "same output, other parser";
        else {
          check.kind = "snapshot";
          output = outputIn(takeSnapshot(`${title} ${name}`));
          if ("endOfLine" in testCase.formatOptions) output = withEndsOfLine(output);
        }
      }
      // The other checks compare with what the parser of the snapshot prints.
      checks.sort((a, b) => Number(b.kind === "snapshot") - Number(a.kind === "snapshot"));
      if (checks.length > 0) fixtures.push([title, checks, output]);
      checks = [];
    };
    await import(join(root, test));
    for (const [name, run] of handWritten.splice(0)) await run(), addFixture(name);
    if (Object.keys(snapshots).length > 0) throw new Error(`${test} doesn't use the snapshot ${Object.keys(snapshots)[0]}`);

    // They are in the order of the file system.
    fixtures.sort(([a], [b]) => Number(a > b) - Number(a < b));
    for (const [index, [title, checks, output]] of fixtures.entries()) {
      const [{ kind, testCase }] = checks;
      const { errors, plugins, ...options } = testCase.context.options;
      const filepath = testCase.filepath && relative(root, testCase.filepath);
      const text = Buffer.from(testCase.originalText);
      let input = filepath;
      if (!input || !files.has(input) || !text.equals(files.get(input)!)) {
        // The fuzzers go by the extension.
        const language = languages.find((it: any) => it.parsers[0] === testCase.parser && it.extensions?.length);
        files.set((input = `${directory}/snippets/${index}${filepath ? extname(filepath) : (language?.extensions[0] ?? "")}`), text);
      }
      const lines = [`title\t${title}${plugins ? " (without its plugins)" : ""}`, `input\t${input}`];
      if (filepath && !filepath.endsWith(".unset-filepath")) lines.push(`filepath\t${filepath}`);
      lines.push(...Object.entries(options).map(([name, value]) => `option\t${name}\t${value}`));
      lines.push(...((plugins ?? []) as any[]).map(it => `plugin\t${it.languages[0].name}`));
      lines.push(...checks.map(it => `check\t${it.kind}\t${it.testCase.parser ?? ""}`));
      if (kind === "snapshot" && filepath && testCase.parser) {
        // In a directory that doesn't exist, so that only the name counts.
        const { inferredParser } = await prettier.getFileInfo(join(root, "-", filepath), { resolveConfig: false });
        if (inferredParser === testCase.parser) lines.push("check\tinferred parser\t");
      }
      files.set(`${directory}/__snapshots__/${String(index).padStart(4, "0")}.case`, Buffer.from(`${lines.join("\n")}\n\n${output}`));
    }
  }
}

const here = import.meta.dir;
const bundle = join(here, "bundle.zst");
const [source, ...rest] = process.argv.slice(2);
if (source === "--extract" && rest.length === 2) {
  console.log(`${extract(bundle, rest[0], rest[1])} files in ${rest[1]}`);
} else if (source && source !== "--extract") {
  const files = new Map<string, Uint8Array>();
  collect(join(source, "tests"), "format", files, name => name === "format.test.js" || name === "format.test.js.snap");
  const inputs = new Map([...files].map(([name, bytes]) => [name.slice("format/".length), bytes]));
  await addCases(source, inputs);
  writeBundle(bundle, inputs);
  writeFileSync(join(here, "LICENSE"), readFileSync(join(source, "LICENSE")));
  const version = {
    "prettier/prettier": (await $`git rev-parse HEAD`.cwd(source).text()).trim(),
    version: JSON.parse(readFileSync(join(source, "package.json"), "utf8")).version,
  };
  writeFileSync(join(here, "version.json"), JSON.stringify(version, null, 2) + "\n");
  console.log(`${inputs.size} files`);
} else {
  console.error("usage: bun sync.ts <path to a checkout of Prettier> | --extract <part of a path> <directory>");
  process.exit(1);
}
