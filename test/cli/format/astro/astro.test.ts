// Tests for Astro components. The formatter prints what prettier-plugin-astro 1.1.2 prints with Prettier 3.9.9.
// cases.json has inputs with that output, and test/cli/format/oracle/astro/make-fixtures.ts generates it. A case
// without an output is one that the plugin rejects.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { endChildren, spawn } from "../../children";
import cases from "./cases.json";

afterAll(endChildren);

async function run(cwd: string, flags: string[], stdin?: string) {
  await using proc = spawn({
    cmd: [bunExe(), "fmt", "--log-level=warn", ...flags],
    env: bunEnv,
    cwd,
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

async function format(files: Record<string, string>, names: string[], flags: string[] = ["."]) {
  using dir = tempDir("bun-format-astro", files);
  const result = await run(String(dir), flags);
  return { ...result, files: names.map(name => readFileSync(join(String(dir), name), "utf8")) };
}

const plugins = ["prettier-plugin-astro"];
const prettierrc = { ".prettierrc": JSON.stringify({ plugins }) };
/** Matches the error location printed for a rejected file. */
const errorAt = (name: string) => new RegExp(`^    at ${name.replaceAll(".", "\\.")}(:\\d+:\\d+)?$`, "m");
// A stand-in for Prettier. Its output would show that it ran.
const prettier = {
  "node_modules/prettier/package.json": '{ "name": "prettier", "version": "3.0.0", "main": "index.cjs" }',
  "node_modules/prettier/index.cjs": `exports.resolveConfig = async () => null;
exports.format = async text => "<!-- by Prettier -->\\n" + text;
`,
};
// `bun fmt --debug-check-astro` is compiled into debug and canary builds only.
const hasRunner = isDebug || Bun.spawnSync({ cmd: [bunExe(), "--revision"], env: bunEnv }).stdout.includes("canary");

const [input, output] = [
  "---\nconst  name = 'you'\n---\n<p   class='a'>Hello, {  name }!</p>\n<style>p{color:red}</style>\n",
  '---\nconst name = "you";\n---\n\n<p class="a">Hello, {name}!</p>\n<style>\n  p {\n    color: red;\n  }\n</style>\n',
];

describe.concurrent("Astro", () => {
  // One run for all the cases with the same options.
  for (const [options, group] of Map.groupBy(cases, it => JSON.stringify(it.options))) {
    test(`matches the plugin: ${options}`, async () => {
      const names = group.map((_, index) => `${index}.astro`);
      const files = Object.fromEntries(group.map((it, index) => [names[index], it.input]));
      const config = { ".prettierrc": JSON.stringify({ plugins, ...JSON.parse(options) }) };
      using dir = tempDir("bun-format-astro", { ...config, ...files });
      const result = await run(String(dir), ["."]);
      for (const [index, it] of group.entries()) {
        // A rejected input stays unchanged.
        const output = it.prettier ?? it.input;
        expect({ name: it.name, output: readFileSync(join(String(dir), names[index]), "utf8") }).toEqual({
          name: it.name,
          output,
        });
        expect({ name: it.name, isRejected: errorAt(names[index]).test(result.stderr) }).toEqual({
          name: it.name,
          isRejected: !("prettier" in it),
        });
      }
      const isAccepted = group.every(it => "prettier" in it);
      expect(result.exitCode).toBe(isAccepted ? 0 : 2);
      // Nothing changes in a second run.
      const accepted = names.filter((_, index) => "prettier" in group[index]);
      expect(await run(String(dir), ["--check", ...accepted])).toMatchObject({ stderr: "", exitCode: 0 });
    });
  }

  test("formats components without a config, and without Prettier", async () => {
    expect(await format({ ...prettier, "a.astro": input }, ["a.astro"])).toMatchObject({
      stderr: "",
      files: [output],
      exitCode: 0,
    });
  });

  test("formats components itself when .prettierrc lists the plugin", async () => {
    expect(await format({ ...prettier, ...prettierrc, "a.astro": input }, ["a.astro"])).toMatchObject({
      stderr: "",
      files: [output],
      exitCode: 0,
    });
  });

  test.each([
    ["a .prettierrc without the plugin", { ".prettierrc": "{}" }],
    ["an oxfmt config", { ".oxfmtrc.json": "{}" }],
  ])("leaves components alone with %s", async (_, config) => {
    const files = { ...config, "a.astro": input, "b.ts": "let  b\n" };
    expect(await format(files, ["a.astro", "b.ts"])).toMatchObject({
      stderr: "",
      files: [input, "let b;\n"],
      exitCode: 0,
    });
  });

  test("--astro, --no-astro and astro in bunfig.toml decide", async () => {
    const files = { "a.astro": input, "b.astro": input };
    const bunfig = (text: string) => ({ "bunfig.toml": text });
    const override = '[[fmt.overrides]]\nfiles = ["b.astro"]\noptions = { astro = false }\n';
    const names = ["a.astro", "b.astro"];
    const [off, offInFile, onByFlag, onNextToPrettier, offForOne] = await Promise.all([
      format(files, names, ["--no-astro", "."]),
      format({ ...bunfig("[fmt]\nastro = false\n"), ...files }, names),
      format({ ...bunfig("[fmt]\nastro = false\n"), ...files }, names, ["--astro", "."]),
      format({ ".prettierrc": "{}", ...bunfig("[fmt]\nastro = true\n"), ...files }, names),
      format({ ...bunfig(override), ...files }, names),
    ]);
    expect(off).toMatchObject({ stderr: "", files: [input, input], exitCode: 0 });
    expect(offInFile).toMatchObject({ stderr: "", files: [input, input], exitCode: 0 });
    expect(onByFlag).toMatchObject({ stderr: "", files: [output, output], exitCode: 0 });
    expect(onNextToPrettier).toMatchObject({ stderr: "", files: [output, output], exitCode: 0 });
    expect(offForOne).toMatchObject({ stderr: "", files: [output, input], exitCode: 0 });
  });

  test("astroCompressHTML other than jsx leaves components to Prettier", async () => {
    const config = (mode: string) => ({ ".prettierrc": JSON.stringify({ plugins, astroCompressHTML: mode }) });
    const plugin = {
      "node_modules/prettier-plugin-astro/package.json": '{ "name": "prettier-plugin-astro", "main": "index.cjs" }',
      "node_modules/prettier-plugin-astro/index.cjs": "",
    };
    const files = { ...prettier, ...plugin, "a.astro": input };
    const [jsx, html] = await Promise.all([
      format({ ...config("jsx"), ...files }, ["a.astro"]),
      format({ ...config("html"), ...files }, ["a.astro"]),
    ]);
    expect(jsx).toMatchObject({ stderr: "", files: [output], exitCode: 0 });
    expect(html).toMatchObject({ stderr: "", files: ["<!-- by Prettier -->\n" + input], exitCode: 0 });
    // Turned off, nothing formats them.
    const off = await format({ ...config("html"), ...files }, ["a.astro"], ["--no-astro", "."]);
    expect(off).toMatchObject({ stderr: "", files: [input], exitCode: 0 });
    // --doctor says who formats them.
    const [byBun, byPrettier] = await Promise.all([
      format({ ...config("jsx"), ...files }, [], ["--doctor"]),
      format({ ...config("html"), ...files }, [], ["--doctor"]),
    ]);
    expect(byBun.stdout).toContain("Built-in plugins: prettier-plugin-astro\n");
    expect(byBun.stdout).not.toContain("installed Prettier");
    expect(byPrettier.stdout).toContain("1 file goes to your installed Prettier: 1 *.astro\n");
    expect(byPrettier.stdout).toContain("Plugins that use your installed Prettier: prettier-plugin-astro\n");
  });

  test("reads the options in bunfig.toml", async () => {
    const files = {
      "bunfig.toml": "[fmt]\nsingleQuote = true\nsemi = false\nuseTabs = true\n",
      "a.astro": '---\nconst a = "b";\n---\n<div><p class=\'c\'>{a + "d"}</p><script>let e = "f";</script></div>\n',
    };
    expect(await format(files, ["a.astro"])).toMatchObject({
      stderr: "",
      files: [
        "---\nconst a = 'b'\n---\n\n<div>\n\t<p class=\"c\">{a + 'd'}</p>\n\t<script>\n\t\tlet e = 'f'\n\t</script>\n</div>\n",
      ],
      exitCode: 0,
    });
  });

  test("the plugin's options are read from .prettierrc", async () => {
    const component = "---\nconst  href = '/'\n---\n<a href={href}>home</a>\n";
    const config = (options: object) => ({ ".prettierrc": JSON.stringify({ plugins, ...options }) });
    const [shorthand, skipped] = await Promise.all([
      format({ ...config({ astroAllowShorthand: true }), "a.astro": component }, ["a.astro"]),
      format({ ...config({ astroSkipFrontmatter: true }), "a.astro": component }, ["a.astro"]),
    ]);
    expect(shorthand.files).toEqual(['---\nconst href = "/";\n---\n\n<a {href}>home</a>\n']);
    expect(skipped.files).toEqual(["---\nconst  href = '/'\n---\n\n<a href={href}>home</a>\n"]);
  });

  test("--check, --stdin-filepath and --parser", async () => {
    using dir = tempDir("bun-format-astro", { "a.astro": input, "b.astro": output });
    const cwd = String(dir);
    const check = await run(cwd, ["--check", "."]);
    expect(check).toMatchObject({ stdout: "a.astro\n", exitCode: 1 });
    expect(await run(cwd, ["--stdin-filepath", "c.astro"], input)).toEqual({ stdout: output, stderr: "", exitCode: 0 });
    expect(await run(cwd, ["--parser", "astro"], input)).toEqual({ stdout: output, stderr: "", exitCode: 0 });
    // Nothing was written.
    expect(readFileSync(join(cwd, "a.astro"), "utf8")).toBe(input);
  });

  test("a byte order mark and CRLF line endings", async () => {
    const files = { "a.astro": "\uFEFF" + input.replaceAll("\n", "\r\n"), "b.astro": input.replaceAll("\n", "\r\n") };
    const result = await format({ ".prettierrc": JSON.stringify({ plugins, endOfLine: "auto" }), ...files }, [
      "a.astro",
      "b.astro",
    ]);
    expect(result.files).toEqual(["\uFEFF" + output.replaceAll("\n", "\r\n"), output.replaceAll("\n", "\r\n")]);
  });

  // Each row is the component, the message and where it is.
  test.each([
    ["---\nconst a = 1\n<p>a</p>\n", 'The component script has no closing "---"', "1:4"],
    ["<p>\n  {a + (b}\n</p>\n", 'This expression has no closing "}"', "2:3"],
    ["<div>\n  <p>a</p>\n", "Unclosed element", "1:1"],
    ["<p>a</p>\n<!-- b\n", "Unclosed comment", "2:1"],
    ["<p>a</p>\n</div>\n", "This end tag has no element to close", "2:1"],
    ["---\nconst a = 1;\nconst b = ;\n---\n<p>{a}</p>\n", "Expression expected.", "3:11"],
    ["---\nconst a = 1;\n---\n<p>{a +}</p>\n", "Expression expected.", "4:8"],
    ["<p>a</p>\n<script>\n  let b = ;\n</script>\n", "Expression expected.", "3:11"],
    ["<p>a</p>\n<style>\n  a { color: red;\n  b {\n</style>\n", "Unclosed block", "4:3"],
  ])("a syntax error is reported where it is: %j", async (component, message, at) => {
    const result = await format({ "a.astro": component, "b.astro": input }, ["a.astro", "b.astro"]);
    expect(result.stderr).toContain(`error: ${message}\n    at a.astro:${at}\n`);
    expect(result).toMatchObject({ files: [component, output], exitCode: 2 });
  });

  test("code in other languages is printed as it is", async () => {
    const component = [
      "<p>a</p>",
      '<style lang="sass">',
      "  p",
      "    color:   red",
      "</style>",
      "<div is:raw>",
      "  {a   b}",
      "</div>",
      "<pre>",
      "  c   d",
      "</pre>",
      "",
    ].join("\n");
    expect(await format({ "a.astro": component }, ["a.astro"])).toMatchObject({
      stderr: "",
      files: [component],
      exitCode: 0,
    });
  });

  // Astro removes white space that has a line break in it, and keeps the rest. So where a line is broken at a space
  // that is rendered, the space is written as `{" "}`.
  test.each([
    [
      "<p>A sentence that is long enough to need two lines when it is printed, <b>David</b>, your order.</p>\n",
      '<p>\n  A sentence that is long enough to need two lines when it is printed,{" "}\n  <b>David</b>, your order.\n</p>\n',
    ],
    [
      "<p><a href='/one'>one</a> <a href='/two'>two</a> <a href='/three'>three</a> <a href='/four'>four</a></p>\n",
      '<p>\n  <a href="/one">one</a> <a href="/two">two</a> <a href="/three">three</a>{" "}\n  <a href="/four">four</a>\n</p>\n',
    ],
  ])("white space that Astro renders is kept: %j", async (before, after) => {
    const result = await format({ "a.astro": before }, ["a.astro"]);
    expect(result).toMatchObject({ stderr: "", files: [after], exitCode: 0 });
  });

  test("sortImports sorts the component script and each <script>, and stops at a side effect", async () => {
    const files = {
      "bunfig.toml": "[fmt]\nsortImports = true\n",
      "a.astro": [
        "---",
        'import { b } from "./b";',
        'import { a } from "./a";',
        'import "./side-effect";',
        'import { d } from "./d";',
        'import { c } from "./c";',
        "---",
        "",
        "<p>{a + b + c + d}</p>",
        "<script>",
        '  import { f } from "./f";',
        '  import { e } from "./e";',
        "  e(f);",
        "</script>",
        "",
      ].join("\n"),
    };
    const result = await format(files, ["a.astro"]);
    expect(result).toMatchObject({
      stderr: "",
      files: [
        [
          "---",
          'import { a } from "./a";',
          'import { b } from "./b";',
          'import "./side-effect";',
          'import { c } from "./c";',
          'import { d } from "./d";',
          "---",
          "",
          "<p>{a + b + c + d}</p>",
          "<script>",
          '  import { e } from "./e";',
          '  import { f } from "./f";',
          "  e(f);",
          "</script>",
          "",
        ].join("\n"),
      ],
      exitCode: 0,
    });
  });

  test("a quote that is written as an entity", async () => {
    const before = [
      "---",
      'import Card from "./Card.astro";',
      "const cards = { Card };",
      "---",
      "",
      // A browser reads these values, and the entity is a quote to it.
      '<div title="&quot;a&quot;">b</div>',
      '<div class="a&quot;b" data-c=d&quot;e data-f=g"h></div>',
      '<div style="content: &apos;a&apos;"></div>',
      '<img srcset="a.png?b=&quot;1 1x, c.png 2x" />',
      // Astro reads these, and its compilers don't agree on what the entity is.
      `<Card a="b &quot;c&quot;" d='e &quot;f&quot;' g="it&apos;s" h=i&quot;j k=l"m />`,
      '<cards.Card a="b&quot;" />',
      '<my-card a="b&quot;">c</my-card>',
      '<Fragment slot="a&quot;">b</Fragment>',
      '<div slot="a&quot;" set:text="b&quot;" data-c="d&quot;"></div>',
      '<slot name="a&quot;" />',
      // The rest of a value is the same on a component as on an element.
      '<Card class="  a   b  " style="color:red;;  " srcset="a.png  1x,   b.png 2x" />',
      "",
    ].join("\n");
    const after = [
      "---",
      'import Card from "./Card.astro";',
      "const cards = { Card };",
      "---",
      "",
      `<div title='"a"'>b</div>`,
      `<div class='a"b' data-c='d"e' data-f='g"h'></div>`,
      `<div style="content: 'a'"></div>`,
      `<img srcset='a.png?b="1 1x, c.png 2x' />`,
      "<Card",
      '  a="b &quot;c&quot;"',
      '  d="e &quot;f&quot;"',
      '  g="it&apos;s"',
      '  h="i&quot;j"',
      `  k='l"m'`,
      "/>",
      '<cards.Card a="b&quot;" />',
      '<my-card a="b&quot;">c</my-card>',
      '<Fragment slot="a&quot;">b</Fragment>',
      `<div slot="a&quot;" set:text="b&quot;" data-c='d"' />`,
      '<slot name="a&quot;" />',
      '<Card class="a b" style="color:red;;  " srcset="a.png  1x,   b.png 2x" />',
      "",
    ].join("\n");
    const [result, checked, again] = await Promise.all([
      format({ "a.astro": before }, ["a.astro"]),
      // The output has the same content as the input.
      format({ "a.astro": before }, [], ["--debug-check", "."]),
      format({ "a.astro": after }, [], ["--check", "."]),
    ]);
    expect(result).toMatchObject({ stderr: "", files: [after], exitCode: 0 });
    expect(checked).toMatchObject({ stderr: "", exitCode: 0 });
    expect(again).toMatchObject({ stderr: "", exitCode: 0 });
  });

  test("code that is never closed is an error, however many ways there are to read it", async () => {
    // Each `<` could be an element or an operator, and trying both for each of them would never end.
    const result = await format({ "a.astro": "{" + "<a {".repeat(64) + "\n" }, [], ["--check", "."]);
    expect(result.stderr).toMatch(errorAt("a.astro"));
    expect(result.exitCode).toBe(2);
  });

  test("code that is nested too deeply is an error", async () => {
    const literals = (count: number) => "<p>{" + "`${".repeat(count) + "1" + "}`".repeat(count) + "}</p>\n";
    const files = {
      "literals.astro": literals(200_000),
      "elements.astro": "<a>".repeat(600) + "</a>".repeat(600) + "\n",
      "expressions.astro": "{<a>".repeat(600) + "</a>}".repeat(600) + "\n",
      "fine.astro": literals(100),
    };
    const result = await format(files, [], ["--check", "."]);
    expect(result.stderr).toMatch(errorAt("literals.astro"));
    expect(result.stderr).toMatch(errorAt("elements.astro"));
    expect(result.stderr).toMatch(errorAt("expressions.astro"));
    expect(result.stderr).not.toMatch(errorAt("fine.astro"));
    expect(result.stderr).toContain("nested too deeply");
    expect(result.exitCode).toBe(2);
  });

  describe.skipIf(!hasRunner)("--debug-check", () => {
    // Each row is a component and another one, and whether they have the same content.
    const rows: [string, string, boolean][] = [
      [input, output, true],
      ["<div>\n  <p>a</p>\n</div>\n", "<div><p>a</p></div>\n", true],
      ["<p>a <b>b</b></p>\n", "<p>a<b>b</b></p>\n", false],
      ["<p>a <b>b</b></p>\n", "<p>\n  a\n  <b>b</b>\n</p>\n", false],
      ["<p>a <b>b</b></p>\n", "<p>\n  a <b>b</b>\n</p>\n", true],
      ["<button>   Press   </button>\n", "<button>Press</button>\n", true],
      ["<span> a </span>\n", "<span>a</span>\n", false],
      ['<a class="b  c" href="/">d</a>\n', '<a class="b c" href="/">d</a>\n', true],
      ['<a class="b c" href="/">d</a>\n', '<a class="b" href="/">d</a>\n', false],
      ["---\nconst a = b\n---\n<p>{a}</p>\n", "---\nconst a = c;\n---\n\n<p>{a}</p>\n", false],
      ["<pre>\n  a\n</pre>\n", "<pre>\n a\n</pre>\n", false],
      ["<p>{a ? <b>c</b> : null}</p>\n", "<p>{a ? <b>d</b> : null}</p>\n", false],
    ];

    test("tells if two components have the same content", async () => {
      const files = Object.fromEntries(
        rows.flatMap((it, index) => [
          [`${index}.0`, it[0]],
          [`${index}.1`, it[1]],
        ]),
      );
      using dir = tempDir("bun-format-astro", files);
      const pairs = rows.flatMap((_, index) => [`${index}.0`, `${index}.1`]);
      await using proc = spawn({
        cmd: [bunExe(), "fmt", "--debug-check-astro", ...pairs],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const expected = rows.map(it => `${it[2] ? "same" : "different"}\n`).join("");
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
    });

    test("accepts the output of every case", async () => {
      const files = Object.fromEntries(cases.map((it, index) => [`${index}.astro`, it.input]));
      const result = await format({ ...prettierrc, ...files }, [], ["--check", "--debug-check", "."]);
      expect(result.stderr).not.toContain("would change its contents");
    });
  });
});
