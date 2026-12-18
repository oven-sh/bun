import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, parse } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SourceMapConsumer } from "source-map";

async function bun(cwd: unknown, ...args: string[]) {
  await using proc = Bun.spawn({ cmd: [bunExe(), ...args], cwd: String(cwd), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

async function build(cwd: unknown, ...args: string[]) {
  const { stdout, stderr, exitCode } = await bun(cwd, "build", ...args);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return stdout;
}

/** Follows the `sourceMappingURL` comment of an output file the way a browser does. */
async function load(dir: unknown, file: string) {
  const path = join(String(dir), file);
  const code = readFileSync(path, "utf8");
  const url = code.match(/# sourceMappingURL=(\S+)(?: \*\/)?\n$/)![1];
  const map = await (await fetch(new URL(url, pathToFileURL(path)))).json();

  /** The `source:line:column` and name of the first occurrence of each text in the output. */
  const origins = (...texts: (string | RegExp)[]) =>
    SourceMapConsumer.with(map, null, consumer =>
      texts.map(text => {
        const index = typeof text === "string" ? code.indexOf(text) : code.search(text);
        if (index < 0) throw new Error(`${text} is not in:\n${code}`);
        const lines = code.slice(0, index).split("\n");
        const at = consumer.originalPositionFor({ line: lines.length, column: lines.at(-1)!.length });
        return at.source === null ? null : `${at.source}:${at.line}:${at.column} ${at.name ?? ""}`.trim();
      }),
    );
  return { code, url, map, origins };
}

describe.concurrent("URLs", () => {
  test.each([
    ["a b", "a%20b", "a b"],
    ["a#b", "a%23b", "a%23b"],
    ["a%20b", "a%2520b", "a%2520b"],
    ["[日]", "[%E6%97%A5]", "[日]"],
    ...(isWindows ? [] : [["a:b'", "a%3Ab%27", "a:b'"]]),
  ])("a file named %s", async (name, inComment, inSources) => {
    using dir = tempDir("sourcemap", { [`src/${name}.js`]: `\nconsole.log(new Error().stack);` });
    await build(dir, `./src/${name}.js`, "--sourcemap", "--outdir=out", "--target=bun");
    const { url, map } = await load(dir, `out/${name}.js`);
    expect([url, map.sources]).toEqual([`${inComment}.js.map`, [`../src/${inSources}.js`]]);

    const source = join(String(dir), "src", `${name}.js`);
    expect(fileURLToPath(new URL(map.sources[0], pathToFileURL(join(String(dir), "out", "x"))))).toBe(source);
    expect((await bun(dir, `./out/${name}.js`)).stdout).toContain(`${source}:2:`);
  });

  test("the public path is not escaped again", async () => {
    using dir = tempDir("sourcemap", { "a b.js": `f();` });
    const { outputs } = await Bun.build({
      entrypoints: [join(String(dir), "a b.js")],
      sourcemap: "linked",
      publicPath: "https://example.com/x%20y/",
    });
    expect(await outputs[0].text()).toEndWith("//# sourceMappingURL=https://example.com/x%20y/a%20b.js.map\n");
  });

  test.each(["x/[name].js", "[hash]/[name].js"])("sources are relative to the map with %s", async naming => {
    using dir = tempDir("sourcemap", { "a.js": `f();` });
    const { outputs } = await Bun.build({
      entrypoints: [join(String(dir), "a.js")],
      outdir: join(String(dir), "out"),
      sourcemap: "linked",
      naming,
    });
    expect((await outputs[1].json()).sources).toEqual(["../../a.js"]);
  });
});

describe.concurrent.each([[[]], [["--minify"]]])("mappings %j", flags => {
  test("import paths", async () => {
    using dir = tempDir("sourcemap", { "a.js": `import "x";\nuse(import("./b.js"), import("y"));`, "b.js": `use();` });
    await build(
      dir,
      "a.js",
      "--sourcemap",
      "--outdir=out",
      "--splitting",
      "--packages=external",
      "--target=node",
      ...flags,
    );
    const { origins } = await load(dir, "out/a.js");
    expect(await origins(`"x"`, `"./b-`, `"y"`)).toEqual(["../a.js:1:7", "../a.js:2:11", "../a.js:2:29"]);
  });

  test("code without a source has a null mapping", async () => {
    using dir = tempDir("sourcemap", {
      "a.js": `import "./b.js"; import j from "./j.json"; import f from "./f.png";\nimport "./c.js"; import t from "./t.txt";\nuse("a", j, f, t);`,
      "b.js": `use("b");`,
      "c.js": `use("c");`,
      "j.json": `["json"]`,
      "f.png": `png`,
      "t.txt": `text`,
    });
    await build(dir, "a.js", "--sourcemap", "--outdir=out", ...flags);
    const { origins } = await load(dir, "out/a.js");
    expect(await origins(`"b"`, `"json"`, `"./f-`, `"c"`, `"text"`, `"a"`)).toEqual([
      "../b.js:1:4",
      null,
      null,
      "../c.js:1:4",
      null,
      "../a.js:3:4",
    ]);
  });
});

describe.concurrent("names", () => {
  test("every renamed identifier has its original name", async () => {
    // "/**/" marks an identifier.
    const files = {
      "a.js": `
        import { imported } from "./b.js";
        import "./no-names.js";
        import asset from "./f.png";
        export function /**/declared(/**/param, .../**/rest) {
          /**/outer: for (var /**/item of /**/rest) for (;;) if (/**/item) continue /**/outer; else break /**/outer;
          var { /**/shorthand, key: /**/value } = /**/param;
          /**/value(asset);
          try { /**/imported({ /**/shorthand }); } catch (/**/error) { use(/**/error); }
          return [function /**/expression() { use(/**/expression); }, class /**/Inner { m() { use(/**/Inner); } }];
        }`,
      "b.js": `
        export class /**/Klass { /**/#field; m(/**/param) { return /**/#field in /**/param && this./**/#field; } }
        export function /**/imported(/**/größe) { return new /**/Klass(/**/größe); }`,
      "no-names.js": `use(1);`,
      "f.png": "png",
    };
    using dir = tempDir("sourcemap", files);
    await build(dir, "a.js", "--sourcemap", "--outdir=out", "--minify-identifiers", "--minify-whitespace");
    const { code, map } = await load(dir, "out/a.js");

    const expected = Object.entries(files).flatMap(([file, text]) =>
      text
        .split("\n")
        .flatMap((line, i) =>
          [...line.matchAll(/\/\*\*\/([#\p{L}]+)/gu)].map(m => `../${file}:${i + 1}:${m.index + 4} ${m[1]}`),
        ),
    );
    const actual: string[] = [];
    await SourceMapConsumer.with(map, null, consumer =>
      consumer.eachMapping(m => {
        if (m.name === null || m.name === "f_default") return;
        actual.push(`${m.source}:${m.originalLine}:${m.originalColumn} ${m.name}`);
        expect(code.split("\n")[m.generatedLine - 1].slice(m.generatedColumn - 1)).toMatch(/^(\W|.#)[\w$]\W/);
      }),
    );
    expect(actual.sort()).toEqual(expected.sort());
  });

  test("a method does not start in the name before it for bun", async () => {
    using dir = tempDir("sourcemap", { "a.js": `export default other => ({\nother, async method() {} });` });
    await build(dir, "a.js", "--sourcemap", "--minify", "--target=bun", "--outdir=out");
    expect(await (await load(dir, "out/a.js")).origins("async")).toEqual([expect.stringMatching(/:2:\d+$/)]);
  });

  test("a method does not start in the name before it", async () => {
    const methods = ["async a() {}", "get b() {}", "set c(x) {}", "*d() {}", "[Symbol.iterator]() {}"];
    using dir = tempDir("sourcemap", {
      "a.js": `export default other => ({\n${methods.map(it => `other, ${it},\n`).join("")}});`,
    });
    await build(dir, "a.js", "--sourcemap", "--minify", "--outdir=out");
    const { origins } = await load(dir, "out/a.js");
    expect(await origins("async a", "get b", "set c", "*d", "[Symbol")).toEqual(
      [2, 3, 4, 5, 6].map(line => expect.stringMatching(new RegExp(`:${line}:\\d+$`))),
    );
  });

  test.each(["node", "bun"])("the call in a[b]() is not in the name b for %s", async target => {
    using dir = tempDir("sourcemap", { "a.js": `export default action =>\nhandlers[action](123);` });
    await build(dir, "a.js", "--sourcemap", "--minify", `--target=${target}`, "--outdir=out");
    const { origins } = await load(dir, "out/a.js");
    expect(await origins(/\w+\]/, "(123")).toEqual(["../a.js:2:9 action", expect.stringMatching(/:2:\d+$/)]);
  });

  test.each([
    ["a static field", `a = other; static b = use();`, "static", []],
    ["a static block", `#secret; static { use(); }`, "static", []],
    ["a computed field", `static a = other; [key] = use();`, "[key", []],
    ["a computed field after a moved method", `static a = other; m() {} [key] = use();`, "[key", ["--keep-names"]],
  ])("%s does not start in the name before it", async (_, members, start, flags) => {
    using dir = tempDir("sourcemap", { "a.js": `const other = use();\nexport class Long { ${members} }` });
    await build(dir, "a.js", "--sourcemap", "--minify", "--outdir=out", ...flags);
    expect(await (await load(dir, "out/a.js")).origins(start)).toEqual([expect.stringMatching(/:2:\d+$/)]);
  });

  test("a computed field that loses its brackets has one mapping", async () => {
    using dir = tempDir("sourcemap", {
      "kind.ts": `export enum Kind { Save = "save" }`,
      "a.ts": `import { Kind } from "./kind"; const other = use();\nexport class Long { a = other;\n[Kind.Save] = use(); }`,
    });
    await build(dir, "a.ts", "--sourcemap", "--minify", "--outdir=out");
    const { code, map } = await load(dir, "out/a.js");
    const atKey: string[] = [];
    await SourceMapConsumer.with(map, null, consumer =>
      consumer.eachMapping(m => {
        if (m.generatedColumn === code.indexOf("save=")) atKey.push(`${m.originalLine}:${m.originalColumn}`);
      }),
    );
    expect(atKey).toEqual(["3:1"]);
  });

  test("the block of --keep-names does not start in the name before it", async () => {
    using dir = tempDir("sourcemap", {
      "a.js": `const other = use();\nexport class Long { a = other; static b = use(); }`,
    });
    await build(dir, "a.js", "--sourcemap", "--minify", "--outdir=out", "--keep-names");
    expect(await (await load(dir, "out/a.js")).origins("static")).toEqual([expect.stringMatching(/:\d+:\d+$/)]);
  });

  test.each([
    ["an initializer", `#first = use(1);\n#second;`],
    ["an initializer after it", `#first;\n#second = use(1);`],
    ["the accessor keyword", `accessor #first = use(1);\n#second;`],
  ])("the first instance field has no name if it is private and has %s", async (_, fields) => {
    using dir = tempDir("sourcemap", {
      "a.js": `export class Long { static #shared; #method() {\nthis.#first++ }\n${fields} }`,
    });
    await build(dir, "a.js", "--sourcemap", "--minify", "--outdir=out");
    const { origins } = await load(dir, "out/a.js");
    expect(await origins(/(?<=static)#/, /#\w+\(/, /(?<=this\.)#/, /(?<=\})#/, /#\w+(=use\(1\))?\}/)).toEqual([
      "../a.js:1:27 #shared",
      "../a.js:1:36 #method",
      "../a.js:2:5 #first",
      `../a.js:3:${fields.indexOf("#first")}`,
      "../a.js:4:0 #second",
    ]);
  });

  test("without minification, only a name that collides is there", async () => {
    using dir = tempDir("sourcemap", {
      "a.js": `import "./b.js";\nvar same = use(), other = use(same);`,
      "b.js": `var same = use();`,
    });
    await build(dir, "a.js", "--sourcemap", "--outdir=out");
    const { map, origins } = await load(dir, "out/a.js");
    expect(map.names).toEqual(["same"]);
    expect(await origins("same2", "other")).toEqual(["../a.js:2:4 same", "../a.js:2:18"]);
  });

  test("a name of more than 256 bytes is left out", async () => {
    const [kept, long] = [256, 257].map(length => Buffer.alloc(length, "a").toString());
    using dir = tempDir("sourcemap", { "a.js": `use((${kept}, ${long}) => ${kept} + ${long});` });
    await build(dir, "a.js", "--sourcemap", "--outdir=out", "--minify");
    expect((await load(dir, "out/a.js")).map.names).toEqual([kept]);
  });
});

test.concurrent("a comment that ends in an invalid byte does not move the next file", async () => {
  using dir = tempDir("sourcemap", {
    "a.js": `import "./b.js";\nfirst();\nsecond();`,
    "b.js": Buffer.from("import(// caf\xe9\n name);", "latin1"),
  });
  await build(dir, "a.js", "--sourcemap", "--outdir=out");
  const { origins } = await load(dir, "out/a.js");
  expect(await origins("first", "second")).toEqual(["../a.js:2:0", "../a.js:3:0"]);
});

test.concurrent("each artifact has its own map", async () => {
  using dir = tempDir("sourcemap", { "a.js": `import "./a.css"; use();`, "a.css": `a { top: 0 }`, "b.js": `use();` });
  const entrypoints = ["a.js", "b.js"].map(file => join(String(dir), file));
  const { outputs } = await Bun.build({ entrypoints, sourcemap: "linked" });
  expect(outputs.filter(it => it.kind !== "sourcemap").map(it => [it.path, it.sourcemap?.path])).toEqual(
    ["./a.js", "./b.js", "./a.css"].map(path => [path, `${path}.map`]),
  );
});

test.concurrent.each([undefined, "out"])("the map of a stylesheet is the last output with outdir %p", async outdir => {
  using dir = tempDir("sourcemap", {
    "a.js": `import "./a.css"; use(require("./b.png"));`,
    "a.css": `a { top: 0 }`,
    "b.png": "b",
  });
  const { outputs } = await Bun.build({
    entrypoints: [join(String(dir), "a.js")],
    outdir: outdir && join(String(dir), outdir),
    naming: { asset: "[name].[ext]" },
    sourcemap: "linked",
  });
  expect(outputs.map(it => basename(it.path))).toEqual(["a.js", "a.css", "a.js.map", "b.png", "a.css.map"]);
  expect(outputs[1].sourcemap).toBe(outputs[4]);
});

test.concurrent.each(["linked", "inline"] as const)("the hash of a stylesheet covers its %s map", async sourcemap => {
  const names = [];
  for (const comment of ["one", "two", "one"]) {
    using dir = tempDir("sourcemap", { "a.css": `a { top: 0 } /* ${comment} */` });
    const { outputs } = await Bun.build({
      entrypoints: [join(String(dir), "a.css")],
      outdir: join(String(dir), "out"),
      naming: "[hash].[ext]",
      minify: true,
      sourcemap,
    });
    names.push(basename(outputs[0].path));
  }
  expect(names[1]).not.toBe(names[0]);
  expect(names[2]).toBe(names[0]);
});

test.concurrent("the hash of a stylesheet covers the sourcesContent of its input map", async () => {
  const names = [];
  for (const comment of ["one", "two", "one"]) {
    const sourcesContent = [`a { top: 0 } // ${comment}`];
    using dir = tempDir("sourcemap", {
      "a.css": `a { top: 0 }\n/*# sourceMappingURL=a.css.map */`,
      "a.css.map": JSON.stringify({ version: 3, sources: ["a.scss"], sourcesContent, mappings: "AAAA" }),
    });
    const { outputs } = await Bun.build({
      entrypoints: [join(String(dir), "a.css")],
      outdir: join(String(dir), "out"),
      naming: "[hash].[ext]",
      minify: true,
      sourcemap: "linked",
      inputSourcemaps: true,
    });
    names.push(basename(outputs[0].path));
  }
  expect(names[1]).not.toBe(names[0]);
  expect(names[2]).toBe(names[0]);
});

test.concurrent("a minified wrapper maps to the start of its file", async () => {
  using dir = tempDir("sourcemap", {
    "in.js": `use(require("./a.js"), require("./b.js"), require("./c.js"));`,
    "a.js": `function named() {} module.exports = named;`,
    "b.js": `second(module);`,
    "c.js": `third(); export {};`,
  });
  await build(dir, "in.js", "--outdir=out", "--minify", "--sourcemap");
  const { origins } = await load(dir, "out/in.js");
  expect(await origins(/function\([^)]*\)\{second/, "()=>{third")).toEqual(["../b.js:1:0", "../c.js:1:0"]);
});

test.concurrent("sourcesContent has every character, at any offset", async () => {
  const characters = [...Array.from({ length: 128 }, (_, i) => String.fromCharCode(i)), "é", " ", "😀"];
  const lines = characters.flatMap(it => Array.from({ length: 10 }, (_, i) => `${it.padStart(i)} "${it}\\`));
  const source = `/*${lines.join("\n")}*/ use("a")`;
  using dir = tempDir("sourcemap", { "a.js": source });
  await build(dir, "a.js", "--sourcemap", "--outdir=out");
  expect((await load(dir, "out/a.js")).map.sourcesContent).toEqual([source]);
});

test.concurrent("a large map file is the same as the inline map", async () => {
  using dir = tempDir("sourcemap", {
    "a.js": `import "./b.js"; import url from "./c.png"; use(url); /* ${Buffer.alloc(600_000, "abcdefg")} */`,
    "b.js": `use("b"); /* ${Buffer.alloc(1_100_000, "hijklmn")} */`,
    "c.png": "c",
  });
  const options = { entrypoints: [join(String(dir), "a.js")], outdir: join(String(dir), "out") };
  await Bun.build({ ...options, sourcemap: "inline" });
  const inline = await load(dir, "out/a.js");
  await Bun.build({ ...options, sourcemap: "linked" });
  expect((await load(dir, "out/a.js")).map).toEqual(inline.map);
});

test.concurrent("closing braces have mappings", async () => {
  const source = `function f() {
  switch (x) {
    case 1:
      use();
  }
  try {
    use();
  } catch {
    use();
  } finally {
    use();
  }
  if (x) {
    use();
  } else {
    use();
  }
}
use(f, () => {
  use();
}, class {
  static {
    use();
  }
  m() {
    use();
  }
});`;
  using dir = tempDir("sourcemap", { "a.js": source });
  await build(dir, "a.js", "--sourcemap", "--outdir=out", "--minify-whitespace");
  const { origins } = await load(dir, "out/a.js");
  const expected = source.split("\n").flatMap((l, i) => (l.includes("}") ? `../a.js:${i + 1}:${l.indexOf("}")}` : []));
  const nthBrace = (_: unknown, n: number) => new RegExp(`(?<=^[^}]*(?:}[^}]*){${n}})}`);
  expect(await origins(...expected.map(nthBrace))).toEqual(expected);
});

describe.concurrent.each([[[]], [["--minify"]]])("CSS %j", flags => {
  const files = {
    "entry.js": `import "./a.css";`,
    "a.css": `@import "https://example.com/x.css";\n@import "./b.css" print;\n.a { content: "😀" } .b { top: 0 }\n.c {\n  .d { left: 0 }\n}`,
    "b.css": `/*! one\r\ntwo */\r\n.e { background: url(./big.png) }\r\n@supports (top: 0) {\r\n  .f { top: 1px }\r\n}`,
    "big.png": Buffer.alloc(200_000),
  };
  const texts = [/\.a\b/, /\.b\b/, ".d", /\.e\b/, "@supports", ".f"];
  const expected = ["a.css:3:0", "a.css:3:21", "a.css:5:2", "b.css:3:0", "b.css:4:0", "b.css:5:2"].map(
    it => `../${it}`,
  );

  test.each(["linked", "inline"])("%s", async kind => {
    using dir = tempDir("sourcemap", files);
    await build(dir, "entry.js", `--sourcemap=${kind}`, "--outdir=out", ...flags);
    const { code, map, origins } = await load(dir, "out/entry.css");
    expect(code).not.toContain("//#");
    expect(map.sourcesContent).toEqual([files["b.css"], files["a.css"]]);
    expect(await origins(...texts)).toEqual(expected);

    await build(dir, "out/entry.css", "--sourcemap", "--input-sourcemaps", "--outdir=again");
    expect(await (await load(dir, "again/entry.css")).origins(...texts)).toEqual(expected);
  });

  test("stdout has no link to a file", async () => {
    using dir = tempDir("sourcemap", { "a.css": `a { top: 0 }` });
    expect(await build(dir, "a.css", "--sourcemap", ...flags)).toEndWith("}\n");
  });
});

test.concurrent.each([
  [[], ".b{top:1px}.d{top:3px}.a{top:0}@media print{.c{top:2px}}\n"],
  [["--line-limit=22"], ".b{top:1px}.d{top:3px}\n.a{top:0}@media print{\n.c{top:2px}}\n"],
])("CSS rules after a duplicate that is removed %j", async (flags, expected) => {
  using dir = tempDir("sourcemap", {
    "a.css": `@import "./b.css";\n.a { top: 0 }\n@media print { .c { top: 2px } }`,
    "b.css": `.a { top: 0 }\n.b { top: 1px }\n@media print { .c { top: 2px } }\n.d { top: 3px }`,
  });
  await build(dir, "a.css", "--sourcemap", "--outdir=out", "--minify", ...flags);
  const { code, origins } = await load(dir, "out/a.css");
  expect(code).toStartWith(expected);
  expect(await origins(".b", ".d", ".a", ".c")).toEqual(
    ["b.css:2:0", "b.css:4:0", "a.css:2:0", "a.css:3:15"].map(it => `../${it}`),
  );
});

test.concurrent.each([
  ["linked", "browser"],
  ["inline", "bun"],
])("--no-bundle --sourcemap=%s --target=%s", async (kind, target) => {
  using dir = tempDir("sourcemap", {
    "src/a.ts": `#!/bin/a\ntype T = 1;\nexport const f = (value: T) => use("a", value);`,
    "src/x/b.css": `\n.a { top: 0 }\n.b { left: 0 }`,
  });
  const flags = ["--no-bundle", `--sourcemap=${kind}`, `--target=${target}`, "--banner=// banner"];
  await build(dir, "src/a.ts", "src/x/b.css", "--outdir=out", "--minify", ...flags);
  await build(dir, "out/a.js", "out/x/b.css", "--input-sourcemaps", "--outdir=again", ...flags);
  for (const out of ["out", "again"]) {
    const [js, css] = [await load(dir, `${out}/a.js`), await load(dir, `${out}/x/b.css`)];
    expect(await js.origins(`"a"`, /\w\);/)).toEqual(["../src/a.ts:3:35", "../src/a.ts:3:40 value"]);
    expect(await css.origins(".b")).toEqual(["../../src/x/b.css:3:0"]);
  }
});

describe.concurrent("input source maps", () => {
  // Maps all of line 1 to line 3, column 2.
  const json = (fields = {}) =>
    JSON.stringify({ version: 3, sources: ["orig.ts"], sourcesContent: ["original"], mappings: "AAEE", ...fields });
  const lib = (url: string) => `use("lib");\n//# sourceMappingURL=${url}\n`;

  async function bundle(dir: unknown, entry: string, options: Partial<Bun.BuildConfig> = {}) {
    const { logs } = await Bun.build({
      entrypoints: [join(String(dir), entry)],
      outdir: String(dir),
      naming: "out.js",
      sourcemap: "linked",
      inputSourcemaps: true,
      ...options,
    });
    return { logs: logs.map(log => log.message), ...(await load(dir, "out.js")) };
  }

  test("are not followed by default", async () => {
    using dir = tempDir("sourcemap", { "lib.js": lib("m"), "m": json() });
    expect((await bundle(dir, "lib.js", { inputSourcemaps: undefined })).map.sourcesContent).toEqual([lib("m")]);
    for (const flags of [[], ["--no-bundle"]]) {
      await build(dir, "lib.js", "--sourcemap", "--outdir=out", ...flags);
      expect((await load(dir, "out/lib.js")).map.sourcesContent).toEqual([lib("m")]);
    }
  });

  test.each(["linked", "inline"])("a bundle of a minified bundle with a map that is %s", async kind => {
    using dir = tempDir("sourcemap", {
      "src/a.ts": `import { twice } from "./b";\r\ntype T = 1;\r\nuse("😀" as T, "a", twice);`,
      "src/b.ts": `export function twice(value: number) {\n  return use("b", value * 2);\n}`,
      "before.js": `use("before");`,
      "entry.js": `import "./before.js"; import "./dist/a.js";\nuse("after");`,
    });
    await build(dir, "src/a.ts", `--sourcemap=${kind}`, "--outdir=dist", "--minify");
    const { map, origins } = await bundle(dir, "entry.js");
    expect(map.sources).toEqual(["before.js", "src/b.ts", "src/a.ts", "entry.js"]);
    expect(map.sourcesContent).toEqual(
      map.sources.map((file: string) => readFileSync(join(String(dir), file), "utf8")),
    );
    expect(await origins(`"before"`, /(?<=function )/, `"b"`, /\w+ \* 2/, `"a"`, `"after"`)).toEqual([
      "before.js:1:4",
      "src/b.ts:1:16 twice",
      "src/b.ts:2:13",
      "src/b.ts:2:18 value",
      "src/a.ts:3:15",
      "entry.js:2:4",
    ]);
  });

  test.each([
    ["//# sourceMappingURL=maps/%C3%A9%20.map", "maps/orig.ts"],
    ["//@ sourceMappingURL=./maps/é%20.map?v=1#x", "maps/orig.ts"],
    ["/*# sourceMappingURL=maps/é%20.map*/", "maps/orig.ts"],
    ["//# sourceMappingURL=<dir>/maps/é%20.map", "maps/orig.ts"],
    ["//# sourceMappingURL=first.map\n//# sourceMappingURL=maps/é%20.map\r\n", "maps/orig.ts"],
    [`//# sourceMappingURL=data:application/json;charset=utf-8;base64,${btoa(json())}`, "orig.ts"],
    [`//# sourceMappingURL=data:application/json,${encodeURIComponent(json())}`, "orig.ts"],
    ["// see //# sourceMappingURL=maps/é%20.map", "lib.js"],
    ["use(`\n//# sourceMappingURL=maps/é%20.map\n`)", "lib.js"],
    ["//# sourceMappingURL=missing.map", "lib.js"],
    ["//# sourceMappingURL=maps", "lib.js"],
    ["//# sourceMappingURL=maps/é%20.map%00", "lib.js"],
    ["//# sourceMappingURL=https://localhost/maps/é%20.map", "lib.js"],
    ["//# sourceMappingURL=file://host/maps/é%20.map", "lib.js"],
  ])("comment %j", async (comment, source) => {
    using dir = tempDir("sourcemap", { "maps/é .map": json() });
    writeFileSync(join(String(dir), "lib.js"), `use();\n${comment.replace("<dir>", pathToFileURL(String(dir)).href)}`);
    const { logs, map } = await bundle(dir, "lib.js");
    expect([logs, map.sources]).toEqual([[], [source]]);
  });

  test.each([
    [{ sourceRoot: "a/b" }, "a/b/orig.ts"],
    [{ sourceRoot: "https://example.com/" }, "https://example.com/orig.ts"],
    [{ sources: ["webpack://name/./a.ts"] }, "webpack://name/./a.ts"],
    [{ sources: ["//host/a.ts"] }, "//host/a.ts"],
    [{ sources: ["a%20b\\c%XY.ts"] }, "a b/c%25XY.ts"],
    [{ sources: ["%FF.ts"] }, "%FF.ts"],
    [{ sources: [""] }, "lib.js"],
    [{ sources: [null] }, "lib.js"],
    [{ version: 2 }, "lib.js"],
    [{ mappings: "A;" }, "lib.js"],
  ])("fields %j", async (fields, source) => {
    using dir = tempDir("sourcemap", { "lib.js": lib("m"), "m": json(fields) });
    const { logs, map } = await bundle(dir, "lib.js");
    expect([logs, map.sources]).toEqual([[], [source]]);
  });

  test("a stack trace shows a source that is a URL as it is", async () => {
    using dir = tempDir("sourcemap", {
      "lib.js": `console.log(new Error().stack);\n//# sourceMappingURL=m`,
      "m": json({ sources: ["webpack://name/./a.ts"] }),
    });
    await bundle(dir, "lib.js", { target: "bun" });
    expect((await bun(dir, "out.js")).stdout).toBe("Error\n    at webpack://name/./a.ts:3:3\n");
  });

  test("the statement after a legal comment", async () => {
    using dir = tempDir("sourcemap", { "lib.js": `/*! legal */` + lib("m"), "m": json() });
    expect(await (await bundle(dir, "lib.js")).origins("use")).toEqual(["orig.ts:3:2"]);
  });

  test("an index map whose sections are out of order", async () => {
    const section = (line: number, column: number, name: string) => ({
      offset: { line, column },
      map: JSON.parse(json({ sources: [`${name}.ts`], names: [name], mappings: "AAEEA" })),
    });
    using dir = tempDir("sourcemap", {
      "lib.js": `one();two();\nthree();\nfour();\n//# sourceMappingURL=m`,
      "m": JSON.stringify({ version: 3, sections: [section(1, 0, "c"), section(0, 0, "a"), section(0, 6, "b")] }),
    });
    const { origins } = await bundle(dir, "lib.js");
    expect(await origins("one", "two", "three", "four")).toEqual(["a.ts:3:2 a", "b.ts:3:2 b", "c.ts:3:2 c", null]);
  });

  test.each([
    ["InvalidJSON", "<html>"],
    ["InvalidJSON", Buffer.alloc(100_000, "[").toString()],
    ["InvalidSourceMap", "[]"],
    ["InvalidSourceMap", json({ sections: 1 })],
    ["InvalidSourceMap", `{"sections":[{"offset":{"line":-1},"map":${json()}}]}`],
    ["InvalidGeneratedColumnValue", json({ mappings: "DAAA" })],
    ["InvalidGeneratedColumnValue", json({ mappings: "8/////D,8/////D" })],
    ["InvalidGeneratedColumnValue", json({ mappings: "éAAA" })],
    ["InvalidGeneratedColumnValue", json({ mappings: "ggggggEAAA" })],
    ["InvalidGeneratedColumnValue", json({ mappings: "gggggggBAAA" })],
    ["InvalidSourceIndexValue", json({ mappings: "ACAA" })],
    ["InvalidOriginalLineValue", json({ mappings: "AA+/////DA" })],
    ["InvalidOriginalColumnValue", json({ mappings: "AAAg" })],
    ["InvalidNameIndexDelta", json({ mappings: "AAAAA" })],
  ])("%s is a warning outside of node_modules (%#)", async (reason, text) => {
    using dir = tempDir("sourcemap", {
      "lib.js": `import "pkg";` + lib("m"),
      "m": text,
      "node_modules/pkg/index.js": lib("m"),
      "node_modules/pkg/m": text,
    });
    const { logs, map } = await bundle(dir, "lib.js");
    expect(logs).toEqual([`Ignoring the invalid source map of this file (${reason})`]);
    expect(map.sources).toEqual(["node_modules/pkg/index.js", "lib.js"]);
    expect((await Bun.build({ entrypoints: [join(String(dir), "lib.js")], inputSourcemaps: true })).logs).toEqual([]);
  });

  describe.each(["node_modules/@scope/pkg", "cache/@scope/pkg@1.0.0@@@1"])("a package in %s", pkg => {
    test.each([
      ["../src/b.ts", ["a", "b"]],
      ["../.env", [lib("m")]],
      ["../../other/b.ts", [lib("m")]],
      ["../../../../secret.ts", [lib("m")]],
      ["link.ts", [lib("m")]],
      ["fifo.ts", [lib("m")]],
      ["lib.js", [lib("m")]],
    ])("leaves out the contents of %s", async (source, sourcesContent) => {
      using dir = tempDir("sourcemap", {
        "secret.ts": "secret",
        [`${dirname(pkg)}/other/b.ts`]: "secret",
        [`${pkg}/.env`]: "secret",
        [`${pkg}/src/a.ts`]: "a",
        [`${pkg}/src/b.ts`]: "b",
        [`${pkg}/dist/lib.js`]: lib("m"),
        [`${pkg}/dist/m`]: json({ sources: ["../src/a.ts", source], sourcesContent: [null] }),
      });
      if (!isWindows) {
        symlinkSync(join(String(dir), "secret.ts"), join(String(dir), pkg, "dist/link.ts"));
        mkfifo(join(String(dir), pkg, "dist/fifo.ts"));
      }
      expect((await bundle(dir, `${pkg}/dist/lib.js`)).map.sourcesContent).toEqual(sourcesContent);
    });

    test("cannot name a file of the project", async () => {
      using dir = tempDir("sourcemap", {
        "src/index.ts": `import "../${pkg}/lib.js"; use();`,
        [`${pkg}/lib.js`]: lib("m"),
        [`${pkg}/m`]: json({ sources: ["../../../src/index.ts"] }),
      });
      expect((await bundle(dir, "src/index.ts")).map.sources).toEqual([`${pkg}/src/index.ts`, "src/index.ts"]);
    });
  });

  const filler = (length: number, fill = "x") => Buffer.alloc(length, fill).toString();
  test.each([
    ["its size", { sourcesContent: [filler(100_000)] }],
    [
      "its root",
      { sourceRoot: `x://${filler(1000)}`, sources: Array(100).fill("a"), sourcesContent: Array(100).fill("") },
    ],
    ["its paths", { sources: Array(1200).fill("a"), sourcesContent: Array(1200).fill("") }],
    ["a repeated file", { sources: Array(5).fill("a.ts"), sourcesContent: [] }],
    ["escapes", { sources: ["b.ts"], sourcesContent: [] }],
  ])("the map of a package is too large because of %s", async (_, fields) => {
    using dir = tempDir("sourcemap", {
      "node_modules/pkg/lib.js": lib("m"),
      "node_modules/pkg/m": json(fields),
      "node_modules/pkg/a.ts": filler(20_000),
      "node_modules/pkg/b.ts": filler(20_000, "\x01"),
    });
    const { logs, map } = await bundle(dir, "node_modules/pkg/lib.js");
    expect([logs, map.sources]).toEqual([[], ["node_modules/pkg/lib.js"]]);
  });

  test("a[b]() stays unmapped on the line after a name", async () => {
    using dir = tempDir("sourcemap", {
      "lib.js": `named();\na[b](123);\n//# sourceMappingURL=m`,
      "m": json({ names: ["name"], mappings: "AAAAA" }),
    });
    expect(await (await bundle(dir, "lib.js")).origins("named", "(123")).toEqual(["orig.ts:1:0 name", null]);
  });

  test.each(["static a = use(123);", "[a] = use(123);", "async a(b = use(123)) {}"])(
    "%s stays unmapped on a line after a name",
    async member => {
      using dir = tempDir("sourcemap", {
        "lib.js": `named();\nexport class A {\n${member}\n}\n//# sourceMappingURL=m`,
        "m": json({ names: ["name"], mappings: "AAAAA" }),
      });
      expect(await (await bundle(dir, "lib.js")).origins("named", "(123")).toEqual(["orig.ts:1:0 name", null]);
    },
  );

  test("a file whose map is missing keeps its own contents", async () => {
    using dir = tempDir("sourcemap", { "lib.js": lib("missing.map") });
    expect((await bundle(dir, "lib.js")).map.sourcesContent).toEqual([lib("missing.map")]);
  });

  test.each([
    [256, 1],
    [257, 0],
  ])("a name of %d bytes", async (length, count) => {
    using dir = tempDir("sourcemap", { "lib.js": lib("m"), "m": json({ names: [filler(length)], mappings: "AAAAA" }) });
    expect((await bundle(dir, "lib.js")).map.names).toHaveLength(count);
  });

  test("missing contents do not come from outside of the project", async () => {
    using dir = tempDir("sourcemap", {
      "secret.ts": "secret",
      "app/a.ts": "from disk",
      "app/vendor/lib.js": lib("m"),
      "app/vendor/m": json({ sources: ["../a.ts", "../../secret.ts"], sourcesContent: undefined }),
    });
    await build(join(String(dir), "app"), "vendor/lib.js", "--sourcemap", "--input-sourcemaps", "--outdir=out");
    expect((await load(dir, "app/out/lib.js")).map.sourcesContent).toEqual(["from disk", null]);
  });

  test.each([
    ["linked/dist", "a.ts", "beside"],
    ["linked/dist", "../src/a.ts", "in package"],
    ["linked/dist", "../../loose/a.ts", lib("m")],
    ["linked/dist", "../../app/a.ts", lib("m")],
    ["loose", "a.ts", "loose"],
    ["loose", "../linked/src/a.ts", lib("m")],
    [".", "loose/a.ts", lib("m")],
  ])("a map in %j, outside of the project, names %j", async (folder, source, contents) => {
    using dir = tempDir("sourcemap", {
      "package.json": "{}",
      "app/a.ts": "project",
      "loose/a.ts": "loose",
      "linked/package.json": "{}",
      "linked/src/a.ts": "in package",
      "linked/dist/a.ts": "beside",
      [`${folder}/lib.js`]: lib("m"),
      [`${folder}/m`]: json({ sources: [source], sourcesContent: undefined }),
    });
    await build(
      join(String(dir), "app"),
      join("..", folder, "lib.js"),
      "--sourcemap",
      "--input-sourcemaps",
      "--outdir=out",
    );
    expect((await load(dir, "app/out/lib.js")).map.sourcesContent).toEqual([contents]);
  });

  test("the root of the disk is not a project", async () => {
    using dir = tempDir("sourcemap", {
      "other/a.ts": "other",
      "app/package.json": "{}",
      "app/lib.js": lib("m"),
      "app/m": json({ sources: ["../other/a.ts"], sourcesContent: undefined }),
    });
    await build(
      parse(String(dir)).root,
      join(String(dir), "app/lib.js"),
      "--sourcemap",
      "--input-sourcemaps",
      `--outdir=${dir}/out`,
    );
    expect((await load(dir, "out/lib.js")).map.sourcesContent).toEqual([lib("m")]);
  });

  test("the contents in the map of a package are never empty", async () => {
    using dir = tempDir("sourcemap", {
      "node_modules/pkg/lib.js": lib("m"),
      "node_modules/pkg/m": json({ sources: ["a.ts", "x://b.ts"], sourcesContent: ["", ""] }),
    });
    expect((await bundle(dir, "node_modules/pkg/lib.js")).map.sourcesContent).toEqual(["\n", "\n"]);
  });

  test("the map of a data URL is not used without contents", async () => {
    const code = lib(`data:;base64,${btoa(json({ sourcesContent: undefined }))}`);
    using dir = tempDir("sourcemap", { "entry.js": `import "data:text/javascript;base64,${btoa(code)}";` });
    expect((await bundle(dir, "entry.js")).map.sourcesContent).toEqual([code]);
  });

  test.each(["without-contents", "../../outside"])("the map of a package is not used: %s", async url => {
    using dir = tempDir("sourcemap", {
      "node_modules/pkg/lib.js": lib(url),
      "node_modules/pkg/without-contents": json({ sourcesContent: undefined }),
      "outside": json(),
    });
    expect((await bundle(dir, "node_modules/pkg/lib.js")).map.sources).toEqual(["node_modules/pkg/lib.js"]);
  });

  test("the map file of what a plugin rewrote is not used", async () => {
    using dir = tempDir("sourcemap", { "lib.js": lib("m"), "m": json() });
    const setup = (build: Bun.PluginBuilder) => {
      build.onLoad({ filter: /./ }, () => ({ loader: "js", contents: "console.log(1);\n" + lib("m") }));
    };
    expect((await bundle(dir, "lib.js", { plugins: [{ name: "prepend", setup }] })).map.sources).toEqual(["lib.js"]);
  });

  test("a plugin returns an inline map", async () => {
    using dir = tempDir("sourcemap", { "entry.js": `import "virtual";` });
    const setup = (build: Bun.PluginBuilder) => {
      build.onResolve({ filter: /^virtual$/ }, () => ({ path: "virtual", namespace: "ns" }));
      build.onLoad({ filter: /./, namespace: "ns" }, () => ({
        loader: "js",
        contents: lib(`data:;base64,${btoa(json())}`),
      }));
    };
    const { origins } = await bundle(dir, "entry.js", { plugins: [{ name: "virtual", setup }] });
    expect(await origins(`"lib"`)).toEqual(["orig.ts:3:2"]);
  });
});
