import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import fs from "node:fs";
import path from "node:path";

const fixtureDir = path.join(import.meta.dir, "fixtures", "mdx");
const repoRoot = path.resolve(import.meta.dir, "../../../..");
const repoNodeModules = path.join(repoRoot, "node_modules");

function linkNodeModules(dir: string) {
  fs.symlinkSync(repoNodeModules, path.join(dir, "node_modules"), "junction");
}

function extractFrontmatterObjectLiteral(compiled: string): string {
  const prefix = "export const frontmatter = ";
  const start = compiled.indexOf(prefix);
  if (start === -1) {
    throw new Error("frontmatter export not found in compiled output");
  }

  const objectStart = start + prefix.length;
  if (compiled[objectStart] !== "{") {
    throw new Error("frontmatter export does not start with an object literal");
  }

  let depth = 0;
  for (let i = objectStart; i < compiled.length; i++) {
    const ch = compiled[i];
    if (ch === "{") depth++;
    if (ch === "}") {
      depth--;
      if (depth === 0) {
        return compiled.slice(objectStart, i + 1);
      }
    }
  }

  throw new Error("frontmatter object literal was not closed");
}

/** Matches the "url: http://..." line printed by the dev server. */
const URL_REGEX = /url:\s*(\S+)/;
/** The last-route marker (└──) used to wait until the full route tree is printed. */
const LAST_ROUTE_ENTRY = "\u2514\u2500\u2500";
/** Matches a single route entry like "  ├── /docs  → docs/index.mdx". */
const ROUTE_ENTRY_REGEX = /[├└]──\s+(\/\S*)\s+→\s+(\S+)/g;

const Mdx = Bun.mdx;

// Renders MDX that needs no module evaluation or components with Bun.markdown.html, and returns null for the rest.
function tryRenderStaticMdx(source: string): string | null {
  if (
    /[{}]/.test(source) ||
    /^[ \t]*(?:import|export)(?=[\s*"'])/m.test(source) ||
    /!\[|javascript|&#|&(?:Tab|NewLine|colon);/i.test(source)
  )
    return null;
  const text = source.replace(/^[\t\n\v\f\r ]+|[\t\n\v\f\r ]+$/g, "");
  if (/^---\r?\n/.test(text)) return null;
  let start = text.indexOf("<");
  while (start !== -1) {
    if (!text.startsWith("<br", start)) return null;
    let end = start + 3;
    while (text[end] === " " || text[end] === "\t") end++;
    if (text[end] !== "/" || text[end + 1] !== ">") return null;
    start = text.indexOf("<", end + 2);
  }
  const options = { tables: true, strikethrough: true, tasklists: true, noIndentedCodeBlocks: true, autolinks: true };
  return Bun.markdown.html(text, options).replace(/<p>((?:[\t\n\v\f\r ]|<br[ \t]*\/>)+)<\/p>/g, "$1");
}

describe("MDX static HTML pipeline", () => {
  test.each([
    ["# Hello 世界", "<h1>Hello 世界</h1>\n"],
    ["Before<br />after", "<p>Before<br />after</p>\n"],
    ["<br />", "<br />\n"],
    ["`<br />`", "<p><code>&lt;br /&gt;</code></p>\n"],
  ])("renders static MDX without evaluating a module: %s", (source, expected) => {
    expect(tryRenderStaticMdx(source)).toBe(expected);
  });

  test.each([
    "{props.value}",
    "<Card />",
    "<br title='value' />",
    "<br>",
    "![Image](image.png)",
    "[Link](javascript:alert(1))",
    "[Link](jav&#97;script:alert(1))",
    "import './module.js';\n\n# Heading",
    "export const value = 1;\n\n# Heading",
    "---\ntitle: Post\n---\n# Heading",
  ])("requires full compilation for executable or unsupported MDX: %s", source => {
    expect(tryRenderStaticMdx(source)).toBeNull();
  });
});

describe("Bun.mdx.compile", () => {
  test.each([
    ["person@example.com", "mailto:person@example.com"],
    ["<person@example.com>", "mailto:person@example.com"],
    ["www.example.com", "http://www.example.com"],
    ["https://example.com", "https://example.com"],
  ])("autolink destinations retain their protocol: %s", (source, href) => {
    expect(Mdx.compile(source, { autolinks: true })).toContain(`href="${href}"`);
  });

  test.each([
    "{props.children}",
    "{/* a comment */}",
    '<Header\n title="Agreement"\n value={props.value}\n/>',
    "<span>hello</span>",
    "<span><strong>hello</strong> world</span>",
  ])("standalone MDX content has no paragraph wrapper: %s", source => {
    const output = Mdx.compile(source);
    expect(output).not.toContain("<_components.p>");
    expect(() => new Bun.Transpiler({ loader: "tsx" }).transformSync(output)).not.toThrow();
  });

  test.each([
    "Before {props.children} after",
    "Before <span>hello</span> after",
    "**{props.children}**",
    "![alt](x.png)",
  ])("Markdown content retains its paragraph: %s", source => {
    expect(Mdx.compile(source)).toContain("<_components.p>");
  });

  test("MDX tables keep distinct alignments", () => {
    const source = "| Left |\n| :--- |\n| A |\n\n| Right |\n| ---: |\n| B |";
    const output = Mdx.compile(source);
    expect([...output.matchAll(/align="([^"]+)"/g)].map(match => match[1])).toEqual(["left", "left", "right", "right"]);
  });

  test("compiles markdown to JSX module", () => {
    const output = Mdx.compile("# Hello\n\nWorld");
    expect(output).toContain("export default function MDXContent");
    expect(output).toContain("_components.h1");
    expect(output).toContain("Hello");
  });

  test("compiles a buffer view and releases its pin", () => {
    const source = "# Héllo";
    const bytes = new TextEncoder().encode(`!!${source}??`);
    const input = bytes.subarray(2, -2);

    expect(Mdx.compile(input)).toBe(Mdx.compile(source));
    const transferred = structuredClone(bytes.buffer, { transfer: [bytes.buffer] });
    expect(input.byteLength).toBe(0);
    expect(new TextDecoder().decode(transferred)).toBe(`!!${source}??`);
  });

  test.each([
    [0xff],
    [0xc0, 0xaf],
    [0xe2, 0x82],
    [0xed, 0xa0, 0x80],
    [0xf4, 0x90, 0x80, 0x80],
    [0xf0, 0x9f, 0x8c, 0x8d],
  ])("replaces invalid UTF-8 consistently in compiled strings: %j", (...bytes) => {
    const input = Buffer.concat([Buffer.from("# Text "), Buffer.from(bytes)]);
    expect(Mdx.compile(input)).toBe(Mdx.compile(new TextDecoder().decode(input)));
  });

  test("compiled strings survive input mutation and garbage collection", () => {
    const input = Buffer.from("# Hello 世界 🌍");
    const output = Mdx.compile(input);
    input.fill(0);
    Bun.gc(true);
    expect(output).toBe(Mdx.compile("# Hello 世界 🌍"));
  });

  test("supports frontmatter and top-level statements", () => {
    const output = Mdx.compile(
      ["---", "title: Demo", "---", 'import { X } from "./x"', "export const year = 2026", "", "# Heading"].join("\n"),
    );
    expect(output).toContain('import { X } from "./x"');
    expect(output).toContain("export const year = 2026");
    expect(output).toContain('export const frontmatter = {"title": "Demo"}');
  });

  test("frontmatter accepts CRLF line endings", () => {
    const source = "---\ntitle: Demo\n---\n# Heading";
    expect(Mdx.compile(source.replaceAll("\n", "\r\n"))).toBe(Mdx.compile(source));
  });

  // The rule of #47980 for `---` blocks (`bun_md::front_matter::detect` with `Rule::MARKDOWN`).
  test.each([
    ["a plain block", "---\ntitle: Demo\n---\n# Body"],
    ["a byte order mark first", "\uFEFF---\ntitle: Demo\n---\n# Body"],
    ["a `...` closing fence", "---\ntitle: Demo\n...\n# Body"],
    ["CR line endings", "---\rtitle: Demo\r---\r# Body"],
    ["blanks after the fences", "--- \t\ntitle: Demo\n---  \n# Body"],
    ["a blank line after the first one", "---\ntitle: Demo\n\n---\n# Body"],
  ])("front matter: %s", (_, source) => {
    const output = Mdx.compile(source);
    expect(output).toContain('export const frontmatter = {"title": "Demo"}');
    expect(output).toContain("<_components.h1>Body</_components.h1>");
    expect(output).not.toContain("title: Demo");
  });

  test.each([
    ["a thematic break, a blank line and a paragraph", "---\n\nHello\n\n---\n\nWorld", "Hello"],
    ["a blank first line", "---\n \t\ntitle: Demo\n---\n# Body", "title: Demo"],
    ["a blank line before the fence", "\n---\ntitle: Demo\n---\n# Body", "title: Demo"],
    ["a space before the fence", " ---\ntitle: Demo\n---\n# Body", "title: Demo"],
    ["four dashes", "----\ntitle: Demo\n----\n# Body", "title: Demo"],
    ["text after the fence", "--- yaml\ntitle: Demo\n---\n# Body", "title: Demo"],
    ["no closing fence", "---\ntitle: Demo\n# Body", "title: Demo"],
    ["a `+++` block, which is TOML", '+++\ntitle = "Demo"\n+++\n# Body', 'title = "Demo"'],
  ])("not front matter: %s", (_, source, kept) => {
    const output = Mdx.compile(source);
    expect(output).not.toContain("export const frontmatter");
    expect(output).toContain(kept);
  });

  test.each(["import", "export"])("keeps %s at the start of a paragraph continuation as prose", keyword => {
    const source = `A paragraph about the\n${keyword} map and its entries.`;
    const output = Mdx.compile(source);
    expect(output).toContain(`<_components.p>${source}</_components.p>`);
  });

  test.each([
    "# Heading",
    "Heading\n=======",
    "---",
    "*",
    "- -",
    "```js\ncode\n```",
    "| A | B |\n| - | - |\n| a | b |",
  ])("extracts a module immediately after a completed block: %s", block => {
    const output = Mdx.compile(`${block}\nexport const answer = 42;\n\n{answer}`);
    expect(output).toContain("export const answer = 42;");
    expect(output).toContain("{answer}");
    expect(new Bun.Transpiler({ loader: "tsx" }).scan(output).exports).toContain("answer");
  });

  test.each(["**", "_", "__", "=", "===", "Text\n- -", "Text\n_"])(
    "keeps module-like text in an unfinished paragraph: %s",
    prefix => {
      const output = Mdx.compile(`${prefix}\nexport const answer = 42;`);
      expect(new Bun.Transpiler({ loader: "tsx" }).scan(output).exports).not.toContain("answer");
      expect(output).toContain("export const answer = 42;");
    },
  );

  test.each([
    ["[Archive](/archive/{{year}})", 'href="/archive/%7B%7Byear%7D%7D"'],
    ["[Archive](/archive/{unfinished)", 'href="/archive/%7Bunfinished"'],
    ['![Image](/image/{id}.png "A {literal} title")', 'src="/image/%7Bid%7D.png"'],
  ])("preserves literal braces in Markdown link destinations: %s", (source, expected) => {
    const output = Mdx.compile(source);
    expect(output).toContain(expected);
    expect(new Bun.Transpiler({ loader: "tsx" }).transformSync(output)).toContain("%7B");
  });

  test("does not match inline code delimiters across a blank line", () => {
    const source = ["`call(\\`${first}:${second}\\`)`", "", "`` `SELECT ${value}` ``"].join("\n");
    const output = Mdx.compile(source);
    expect(output).toContain("SELECT ${value}");
    expect(new Bun.Transpiler({ loader: "tsx" }).transformSync(output)).toContain("SELECT ${value}");
  });

  test("does not match inline code delimiters across table cells", () => {
    const source = [
      "| Path | Notes |",
      "| --- | --- |",
      "| `first.ts` | `call(\\`${kind}:${id}\\`)` |",
      "| `second.ts` | `` `SELECT ${value}` `` |",
    ].join("\n");
    const output = Mdx.compile(source);
    expect(output).toContain("SELECT ${value}");
    expect(new Bun.Transpiler({ loader: "tsx" }).transformSync(output)).toContain("SELECT ${value}");
  });

  test.each([true, false])("keeps multiline code spans in prose with tables=%s", tables => {
    const output = Mdx.compile("`alpha|\nbeta {unfinished`", { tables });
    expect(new Bun.Transpiler({ loader: "tsx" }).transformSync(output)).toContain("{unfinished");
  });

  test("reads buffer bytes after option getters resize the input", () => {
    const buffer = new ArrayBuffer(8, { maxByteLength: 16 });
    const input = new Uint8Array(buffer);
    input.set(new TextEncoder().encode("# Before"));
    const output = Mdx.compile(input, {
      get jsxImportSource() {
        buffer.resize(3);
        return "react";
      },
    });
    expect(output).toBe(Mdx.compile("# B"));
  });

  test.each(["~~~js\n{unfinished\n~~~", "````js\n```\n{unfinished\n````", "``{unfinished``"])(
    "preserves braces in code: %s",
    source => {
      const compiled = Mdx.compile(source);
      expect(compiled).toContain("<_components.code");
      expect(new Bun.Transpiler({ loader: "tsx" }).transformSync(compiled)).toContain("{unfinished");
    },
  );

  test("preserves backtick runs inside expression strings", () => {
    expect(Mdx.compile("Value: {'```'}")).toContain("{'```'}");
  });

  test("accepts escaped literal braces", () => {
    const compiled = Mdx.compile("Literal: \\{unfinished");
    expect(compiled).toContain("{'{'}unfinished");
  });

  test.each(["\x01", "\x01MDXE0\x01 after {props.value}", "\x01MDXE0:0\x01 \x01MDXE1:0\x01 {props.value}"])(
    "preserves literal control characters: %j",
    source => {
      expect(Mdx.compile(source)).toContain(source);
    },
  );

  test("keeps formatted image alt text inside its attribute", () => {
    const compiled = Mdx.compile('![a **bold** and `code`](image.png "title")');
    expect(compiled).toContain('alt="a bold and code" title="title"');
    expect(new Bun.Transpiler({ loader: "tsx" }).transformSync(compiled)).toContain("a bold and code");
  });

  test("preserves inline expressions", () => {
    const output = Mdx.compile("Count: {props.count}");
    expect(output).toContain("{props.count}");
  });

  test.each([
    "{/[}]/.test(props.value)}",
    "{/[{]/.test(props.value)}",
    "{`result: ${/[}]/.test(props.value)}`}",
    "{props.show && <span title=\"}\">{'{'}</span>}",
  ])("parses JavaScript expression syntax: %s", expression => {
    const compiled = Mdx.compile(`Value: ${expression}`);
    expect(compiled).toContain(expression);
    expect(() => new Bun.Transpiler({ loader: "tsx" }).transformSync(compiled)).not.toThrow();
  });

  test("extracts exports after Markdown", () => {
    const compiled = Mdx.compile("# Heading\n\nexport const pattern = /[}]/;\n\nValue: {pattern.source}");
    expect(compiled).toContain("export const pattern = /[}]/;");
    expect(new Bun.Transpiler({ loader: "tsx" }).scan(compiled).exports).toContain("pattern");
  });

  test("unmatched backticks do not hide expressions", () => {
    expect(Mdx.compile("A ` tick and {props.value}")).toContain("{props.value}");
  });

  test("preserves import and export text in tilde fences", () => {
    const compiled = Mdx.compile("~~~js\nexport const value = {a: 1};\n~~~");
    expect(new Bun.Transpiler({ loader: "tsx" }).scan(compiled).exports).toEqual(["default"]);
    expect(compiled).toContain("<_components.code");
  });

  test("rejects multiple default layouts", () => {
    expect(() => Mdx.compile("export default () => null;\n\n# Hello\n\nexport default () => null;")).toThrow(
      "MDX documents can only have one default layout",
    );
  });

  test("handles namespace layout re-exports", () => {
    const source = 'export * as default from "./layout";\n\n# Heading';
    expect(new Bun.Transpiler({ loader: "mdx" }).scan(source).exports).toEqual(["default"]);
  });

  test("preserves named exports alongside a re-exported layout", () => {
    const source = 'export { Layout as default, named } from "./layout";\n\n# Heading';
    expect(new Bun.Transpiler({ loader: "mdx" }).scan(source).exports).toEqual(["default", "named"]);
  });

  test("keeps blank lines inside JavaScript modules", () => {
    const source = "export function value() {\n\n  return /[}]/;\n}\n\n# Heading";
    expect(new Bun.Transpiler({ loader: "mdx" }).scan(source).exports).toEqual(["default", "value"]);
  });

  test("preserves named default function bindings", () => {
    const source =
      "export default async function Layout({ children }) { return children; }\nexport const name = Layout.name;\n\n# Heading";
    const compiled = Mdx.compile(source);
    expect(compiled).toContain("async function Layout");
    expect(new Bun.Transpiler({ loader: "tsx" }).scan(compiled).exports).toEqual(["default", "name"]);
  });

  test("preserves expressions with closing brace in template/string literals", () => {
    const templateExpr = "Value: {`has } brace`}";
    const templateOut = Mdx.compile(templateExpr);
    expect(templateOut).toContain("{`has } brace`}");

    const singleQuotedExpr = "Value: {'has } brace'}";
    const singleQuotedOut = Mdx.compile(singleQuotedExpr);
    expect(singleQuotedOut).toContain("{'has } brace'}");
  });

  test("skips braces inside line comments", () => {
    const src = "Result: {value\n// ignore }\n+ 1}";
    const output = Mdx.compile(src);
    expect(output).toContain("{value\n// ignore }\n+ 1}");
    // Regression guard: if brace counting closes early, trailing text gets rendered as markdown.
    expect(output).not.toContain("<p>+ 1}</p>");
  });

  test("skips braces inside block comments", () => {
    const src = "Result: {value /* } */ + rest}";
    const output = Mdx.compile(src);
    expect(output).toContain("{value /* } */ + rest}");
    expect(output).not.toContain("<p>+ rest}</p>");
  });

  test("skips braces inside double-quoted strings", () => {
    const src = 'Value: {"has } brace"}';
    const output = Mdx.compile(src);
    expect(output).toContain('{"has } brace"}');
  });

  test("handles template literals with ${...} containing braces", () => {
    const src = "Value: {`${obj.a}`}";
    const output = Mdx.compile(src);
    expect(output).toContain("{`${obj.a}`}");

    const nested = "Value: {`${fn({a:1})}`}";
    const nestedOut = Mdx.compile(nested);
    expect(nestedOut).toContain("{`${fn({a:1})}`}");
  });

  test("handles nested template literals", () => {
    const src = "Value: {`outer ${`inner ${x}`}`}";
    const output = Mdx.compile(src);
    expect(output).toContain("{`outer ${`inner ${x}`}`}");
  });

  test("handles escaped quotes inside strings within expressions", () => {
    const src = "Value: {'it\\'s } here'}";
    const output = Mdx.compile(src);
    expect(output).toContain("{'it\\'s } here'}");
    expect(output).not.toContain("<p>here'}</p>");
  });

  test("handles comments inside template expression interpolations", () => {
    const src = "Value: {`${value /* } */}`}";
    const output = Mdx.compile(src);
    expect(output).toContain("{`${value /* } */}`}");
  });

  test("supports multiline top-level import statements", () => {
    const src = ["import {", "  Box,", "  Button,", '} from "./ui";', "", "# Heading"].join("\n");

    const output = Mdx.compile(src);

    expect(output).toContain('import {\n  Box,\n  Button,\n} from "./ui";');
    expect(output).toContain("export default function MDXContent");
    expect(output).not.toContain("<p>Box,</p>");
    expect(output).not.toContain("<p>} from &quot;./ui&quot;;</p>");
  });

  test("supports multiline top-level export statements with trailing comments", () => {
    const src = ["export const label =", '  "hello" + // keep concatenating', '  " world";', "", "# Heading"].join(
      "\n",
    );

    const output = Mdx.compile(src);

    expect(output).toContain('export const label =\n  "hello" + // keep concatenating\n  " world";');
    expect(output).toContain("export default function MDXContent");
    expect(output).not.toContain("<p>&quot; world&quot;;</p>");
  });

  test("typed array input accepted", () => {
    const buf = new TextEncoder().encode("# Hello\n\nTypedArray");
    const output = Mdx.compile(buf);
    expect(output).toContain("export default function MDXContent");
    expect(output).toContain("Hello");
    expect(output).toContain("TypedArray");
  });

  test("jsxImportSource and option aliases hardSoftBreaks and hard_soft_breaks", () => {
    const src = "# Hi\n\nLine2";
    const outReact = Mdx.compile(src, { jsxImportSource: "react" });
    expect(outReact).not.toContain("@jsxImportSource react");

    const outPreact = Mdx.compile(src, { jsxImportSource: "preact" });
    expect(outPreact).toContain("@jsxImportSource preact");

    const baseline = Mdx.compile("a\nb");
    const outHardCamel = Mdx.compile("a\nb", { hardSoftBreaks: true });
    const outHardSnake = Mdx.compile("a\nb", { hard_soft_breaks: true });
    expect(outHardCamel).toBe(outHardSnake);
    expect(outHardCamel).not.toBe(baseline);
  });

  test("invalid arguments throw", () => {
    expect(() => Mdx.compile(undefined as any)).toThrow("Expected a string or buffer to compile");
    expect(() => Mdx.compile(null as any)).toThrow("Expected a string or buffer to compile");
  });

  test("jsxImportSource accepts undefined, null, empty string, and coerces numbers", () => {
    const src = "# Hi";
    const outDefault = Mdx.compile(src);
    expect(outDefault).toContain("export default function MDXContent");

    const outUndefined = Mdx.compile(src, { jsxImportSource: undefined });
    expect(outUndefined).toContain("export default function MDXContent");
    expect(outUndefined).not.toContain("@jsxImportSource");

    const outNull = Mdx.compile(src, { jsxImportSource: null as any });
    expect(outNull).toContain("export default function MDXContent");
    expect(outNull).not.toContain("@jsxImportSource");

    const outEmpty = Mdx.compile(src, { jsxImportSource: "" });
    expect(outEmpty).toContain("export default function MDXContent");
    expect(outEmpty).not.toContain("@jsxImportSource");

    const outNumber = Mdx.compile(src, { jsxImportSource: 42 as any });
    expect(outNumber).toContain("export default function MDXContent");
    expect(outNumber).toContain("@jsxImportSource 42");
  });

  test("jsxImportSource rejects Symbol values", () => {
    expect(() => Mdx.compile("# Hi", { jsxImportSource: Symbol("x") as any })).toThrow(/jsxImportSource|string/i);
  });

  test("frontmatter supports arrays, booleans, numbers, and nested objects", () => {
    const src = [
      "---",
      "tags: [alpha, beta, gamma]",
      "draft: true",
      "version: 3",
      "author:",
      "  name: Alice",
      "  url: https://example.com",
      "---",
      "",
      "# Content",
    ].join("\n");

    const output = Mdx.compile(src);
    const frontmatter = JSON.parse(extractFrontmatterObjectLiteral(output));
    expect(frontmatter).toEqual({
      tags: ["alpha", "beta", "gamma"],
      draft: true,
      version: 3,
      author: {
        name: "Alice",
        url: "https://example.com",
      },
    });
  });

  test("rejects cyclic YAML aliases in frontmatter", () => {
    const source = "---\nvalue: &value [*value]\n---\n# Heading";
    expect(() => Mdx.compile(source)).toThrow(SyntaxError);
    expect(() => Mdx.compile(source)).toThrow("MDX compile error: failed to parse YAML frontmatter");
  });

  test("complex fixture compiles with deep frontmatter and no placeholder leakage", () => {
    const src = fs.readFileSync(path.join(fixtureDir, "complex-frontmatter.mdx"), "utf8");
    const output = Mdx.compile(src);
    const frontmatter = JSON.parse(extractFrontmatterObjectLiteral(output));

    expect(frontmatter.title).toBe("Complex Frontmatter + MDX Parse Torture Test");
    expect(frontmatter.flags).toEqual({
      parserStrict: true,
      allowExperimental: false,
    });
    expect(frontmatter.metadata.owners).toEqual([
      {
        name: "Parser Bot",
        email: "parser.bot@snyder.tech",
        roles: ["maintainer", "reviewer"],
      },
      {
        name: "Fixture Curator",
        email: "fixture.curator@snyder.tech",
        roles: ["author", "qa"],
      },
    ]);
    expect(frontmatter.matrix).toEqual({
      dimensions: { rows: 3, cols: 3 },
      values: [
        [1, 2, 3],
        [4, 5, 6],
        [7, 8, 9],
      ],
    });
    expect(frontmatter.nullableField).toBeNull();
    expect(frontmatter["key:with:colons"]).toBe("still valid");

    expect(output).toContain("export const parserMatrix =");
    expect(output).toContain("export const numericSequence =");
    expect(output).toContain("export default function MDXContent");
    expect(output).toContain("Enabled checks:");
    expect(output).not.toContain("MDXE");
  });

  test("malformed mdx throws syntax-like error", () => {
    expect(() => Mdx.compile("---\n\n{unclosed")).toThrow(/compile error|syntax|unexpected|parse/i);
  });

  test("compiles real fixture documents", () => {
    const expectByFile: Record<string, string[]> = {
      "complex-frontmatter.mdx": ["export const parserMatrix =", "export const numericSequence =", "_components.table"],
      "frontmatter-and-exports.mdx": ["export const frontmatter", 'export const version = "1.0.0"'],
      "components-and-expressions.mdx": ["Box", "Button"],
      "gfm-mixed-content.mdx": ["_components.table", "_components.code"],
      "nested-structure.mdx": ["_components.blockquote", "_components.ol"],
    };
    const files = fs.readdirSync(fixtureDir).filter(f => f.endsWith(".mdx") && !f.startsWith("invalid-"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const fullPath = path.join(fixtureDir, file);
      const src = fs.readFileSync(fullPath, "utf8");
      const output = Mdx.compile(src);
      expect(output).toContain("export default function MDXContent");
      const expectations = expectByFile[file];
      expect(expectations).toBeDefined();
      for (const substr of expectations!) expect(output).toContain(substr);
    }
    const staleKeys = Object.keys(expectByFile).filter(k => !files.includes(k));
    expect(staleKeys).toEqual([]);
  });
});

describe("MDX loader integration", () => {
  test("preserves frontmatter properties and renders GFM and code contents", async () => {
    using dir = tempDir("mdx-rendering", {
      "entry.tsx": `
        import React from "react";
        import { renderToStaticMarkup } from "react-dom/server";
        import Page, { frontmatter } from "./page.txt" with { type: "mdx" };
        console.log(JSON.stringify({
          own: Object.hasOwn(frontmatter, "__proto__"),
          prototype: Object.getPrototypeOf(frontmatter) === Object.prototype,
          value: frontmatter.__proto__.owned,
          html: renderToStaticMarkup(React.createElement(Page)),
        }));
      `,
      "page.txt": [
        "---",
        "__proto__:",
        "  owned: true",
        "---",
        "",
        "- [x] Done",
        "- [ ] Pending",
        "",
        "| Left | Right |",
        "| :--- | ---: |",
        "| one | two |",
        "",
        "```txt",
        "  &copy; {unfinished",
        "    next line",
        "```",
      ].join("\n"),
    });
    linkNodeModules(String(dir));
    await using proc = Bun.spawn({
      cmd: [bunExe(), "entry.tsx"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).not.toBe("");
    const result = JSON.parse(stdout);
    expect(result).toMatchObject({ own: true, prototype: true, value: true });
    expect(result.html).toContain('type="checkbox" disabled="" checked=""');
    expect(result.html).toContain('type="checkbox" disabled=""/>Pending');
    expect(result.html).toContain('<th align="left">Left</th><th align="right">Right</th>');
    expect(result.html).toContain('<code class="language-txt">  &amp;copy; {unfinished\n    next line\n</code>');
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("Bun.build accepts MDX in extension maps and plugin results", async () => {
    using dir = tempDir("mdx-build", {
      "entry.tsx": 'export { default as File } from "./file.post"; export { default as Plugin } from "./plugin.note";',
      "file.post": "# Extension mapping",
      "plugin.note": "# Plugin result",
    });
    linkNodeModules(String(dir));
    const result = await Bun.build({
      entrypoints: [path.join(String(dir), "entry.tsx")],
      target: "bun",
      loader: { ".post": "mdx" },
      plugins: [
        {
          name: "mdx-loader-test",
          setup(build) {
            build.onLoad({ filter: /\.post$/ }, async ({ path, loader }) => {
              expect(loader).toBe("mdx");
              return { contents: await Bun.file(path).text(), loader };
            });
            build.onLoad({ filter: /\.note$/ }, async ({ path }) => ({
              contents: await Bun.file(path).text(),
              loader: "mdx",
            }));
          },
        },
      ],
    });
    expect(result.logs).toEqual([]);
    expect(result.success).toBe(true);
    const output = await result.outputs[0].text();
    expect(output).toContain("Extension mapping");
    expect(output).toContain("Plugin result");
  });

  test("imports mdx from tsx entrypoint", async () => {
    using dir = tempDir("mdx-loader", {
      "entry.tsx": `
        import Post, { frontmatter } from "./post.mdx";
        console.log(typeof Post);
        console.log(frontmatter.title);
      `,
      "post.mdx": `---
title: Integration
---

# Hello from MDX
      `,
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "entry.tsx"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stdout.trim()).toBe("function\nIntegration");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("TypeScript in module blocks runs and bundles", async () => {
    using dir = tempDir("mdx-typescript", {
      "entry.tsx": `
        import { renderToStaticMarkup } from "react-dom/server";
        import Page, { total } from "./page.mdx";
        console.log(total, renderToStaticMarkup(<Page />));
      `,
      "page.mdx": [
        'import type { Missing } from "./missing";',
        'import { unused } from "./side";',
        "export const total: number = 1 + 1;",
        "export function label<T extends string>(value: T): T {",
        "  return value;",
        "}",
        "",
        "# Total {label(String(total))}",
      ].join("\n"),
      // TypeScript drops an import that nothing uses, so this never runs.
      "side.ts": 'console.log("side effect"); export const unused = 1;',
    });
    linkNodeModules(String(dir));
    await using proc = Bun.spawn({
      cmd: [bunExe(), "entry.tsx"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr }).toEqual({ stdout: "2 <h1>Total 2</h1>", stderr: "" });
    expect(exitCode).toBe(0);

    const result = await Bun.build({
      entrypoints: [path.join(String(dir), "entry.tsx")],
      target: "bun",
      external: ["react", "react-dom"],
    });
    expect(result.logs).toEqual([]);
    expect(result.success).toBe(true);
    const bundled = await result.outputs[0].text();
    expect(bundled).not.toContain("./missing");
    expect(bundled).not.toContain("side effect");
  });

  test("import/export heavy mdx entrypoint runtime test", async () => {
    using dir = tempDir("mdx-heavy", {
      "entry.tsx": `
        import Page, { frontmatter, meta } from "./page.mdx";
        console.log(typeof Page);
        console.log(frontmatter.title);
        console.log(meta.version);
      `,
      "page.mdx": `---
title: Heavy
---
import { Box } from "./Box";
export const meta = { version: "2.0" };

# {frontmatter.title}
<Box />
      `,
      "Box.tsx": "export function Box() { return <div>Box</div>; }",
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "entry.tsx"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("function\nHeavy\n2.0");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test.concurrent("generated bindings do not shadow user identifiers", async () => {
    using dir = tempDir("mdx-bindings", {
      "page.mdx": String.raw`export const MDXContent = "page";
export const _components = "components";
export const _content = "content";
export const _MdxLayout = "layout";
export const _components0 = "zero";
export const _\u0063omponents1 = "escaped";

{MDXContent}:{_components}:{_content}:{_MdxLayout}:{_components0}:{_\u0063omponents1}`,
      "entry.tsx": `
        import React from "react";
        import { renderToStaticMarkup } from "react-dom/server";
        import Page from "./page.mdx";
        console.log(renderToStaticMarkup(<Page />));
      `,
    });
    linkNodeModules(String(dir));
    await using proc = Bun.spawn({
      cmd: [bunExe(), "entry.tsx"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("<p>page:components:content:layout:zero:escaped</p>\n");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test.concurrent.each([
    "export default function Layout({ children, title }) { return <main title={title}>{children}</main>; }",
    "export default function ({ children, title }) { return <main title={title}>{children}</main>; }",
    "export default ({ children, title }) => <main title={title}>{children}</main>;",
    "export const Layout = ({ children, title }) => <main title={title}>{children}</main>;\nexport default Layout;",
    "export const Layout = ({ children, title }) => <main title={title}>{children}</main>;\nexport { Layout as default };",
    "export { Layout as default };\nexport const Layout = ({ children, title }) => <main title={title}>{children}</main>;",
    'export { default } from "./layout";',
    'export { Layout as default, named } from "./layout";',
    'export { "named layout" as default, named } from "./layout";',
    "",
  ])("renders MDX with a layout: %s", async layout => {
    using dir = tempDir("mdx-layout", {
      "page.mdx": `${layout}\n\n# Hello`,
      "layout.tsx": `
        export function Layout({ children, title }) { return <main title={title}>{children}</main>; }
        export const named = 42;
        export { Layout as "named layout" };
        export default Layout;
      `,
      "entry.tsx": `
        import React from "react";
        import { renderToStaticMarkup } from "react-dom/server";
        import Page from "./page.mdx";
        const wrapper = ({ children, title }) => <aside title={title}>{children}</aside>;
        console.log(renderToStaticMarkup(<Page title="demo" components={{ wrapper }} />));
        console.log(React.isValidElement(Page()));
      `,
    });
    linkNodeModules(String(dir));
    await using proc = Bun.spawn({
      cmd: [bunExe(), "entry.tsx"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe(
      layout
        ? '<main title="demo"><h1>Hello</h1></main>\ntrue\n'
        : '<aside title="demo"><h1>Hello</h1></aside>\ntrue\n',
    );
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("complex fixture runtime SSR contains evaluated content and no placeholders", async () => {
    const fixture = fs.readFileSync(path.join(fixtureDir, "complex-frontmatter.mdx"), "utf8");
    using dir = tempDir("mdx-complex-runtime", {
      "entry.tsx": `
        import React from "react";
        import { renderToStaticMarkup } from "react-dom/server";
        import Page, { frontmatter } from "./page.mdx";

        const html = renderToStaticMarkup(React.createElement(Page));
        console.log(frontmatter.title);
        console.log("HAS_SUMMARY:" + html.includes("3/3 checks enabled"));
        console.log("HAS_ENABLED:" + html.includes("Enabled checks: fm-title, jsx-inline, code-fence"));
        console.log("HAS_MDXE:" + html.includes("MDXE"));
      `,
      "page.mdx": fixture,
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "entry.tsx"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toContain("Complex Frontmatter + MDX Parse Torture Test");
    expect(stdout).toContain("HAS_SUMMARY:true");
    expect(stdout).toContain("HAS_ENABLED:true");
    expect(stdout).toContain("HAS_MDXE:false");
    expect(stdout).not.toContain("\x01MDXE");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("malformed mdx import reports compile failure", async () => {
    using dir = tempDir("mdx-bad", {
      "entry.tsx": 'import Bad from "./bad.mdx"; console.log(Bad);',
      "bad.mdx": "---\n---\n\n{unclosed expression",
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "entry.tsx"],
      cwd: String(dir),
      env: bunEnv,
      stderr: "pipe",
    });

    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toMatch(/Failed to compile MDX:\s*[A-Za-z_]\w*/);
    expect(stderr).toContain("bad.mdx");
    expect(exitCode).not.toBe(0);
  });
});

describe("MDX transpiler integration", () => {
  test("scans MDX imports and exports", () => {
    const transpiler = new Bun.Transpiler({ loader: "mdx" });
    const source = 'import { Box } from "./box";\n\n# Hello\n\nexport const value = 42;\n\n<Box />';
    expect(transpiler.scan(source).exports).toEqual(["default", "value"]);
    expect(transpiler.scanImports(source)).toContainEqual({ path: "./box", kind: "import-statement" });
  });

  test("transforms MDX asynchronously", async () => {
    const transpiler = new Bun.Transpiler({ loader: "mdx" });
    const source = "# Hello\n\nValue: {/[}]/.test(props.value)}";
    expect(await transpiler.transform(source)).toBe(transpiler.transformSync(source));
  });

  test("Bun.Transpiler with loader mdx transformSync", () => {
    const transpiler = new Bun.Transpiler({ loader: "mdx" });
    const result = transpiler.transformSync("# Hello MDX");
    expect(result).toContain("export default function MDXContent");
    expect(result).toContain("Hello");
  });
});

const READ_UNTIL_TIMEOUT_MS = 30_000;

async function readUntil(
  proc: Bun.Subprocess,
  predicate: (text: string) => boolean,
  timeoutMs = READ_UNTIL_TIMEOUT_MS,
) {
  const stdout = proc.stdout;
  if (!stdout || typeof stdout === "number") {
    throw new Error("Expected subprocess stdout to be piped");
  }
  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let output = "";
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      (async () => {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          output += decoder.decode(chunk.value, { stream: true });
          if (predicate(output)) {
            return output;
          }
        }
        output += decoder.decode();
        return undefined;
      })(),
      new Promise<"timeout">(
        resolve =>
          (timeoutId = setTimeout(() => {
            resolve("timeout");
          }, timeoutMs)),
      ),
    ]);
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
    if (result === "timeout") {
      reader.cancel().catch(() => {});
      throw new Error(`readUntil: timed out after ${timeoutMs}ms.\nAccumulated output:\n${output}`);
    }
    if (result === undefined) {
      throw new Error(`readUntil: stream ended without predicate match.\nAccumulated output:\n${output}`);
    }
    return result;
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
    reader.releaseLock();
  }
}

describe("test helpers", () => {
  test("readUntil throws on timeout", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", "setTimeout(() => {}, 60000)"],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    await expect(readUntil(proc, () => false, 500)).rejects.toThrow(/timed out/i);
  });

  test("readUntil resolves before timeout", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", "console.log('ready')"],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const output = await readUntil(proc, text => text.includes("ready"), 5_000);
    expect(output).toContain("ready");
  });
});

describe("MDX direct serve mode", () => {
  test("rebuilds native MDX dependencies after an edit", async () => {
    using dir = tempDir("mdx-watch", { "index.mdx": "# Before edit" });
    linkNodeModules(String(dir));
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.mdx", "--port=0"],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const output = await readUntil(proc, text => URL_REGEX.test(text));
    const base = output.match(URL_REGEX)![1];
    async function bundle() {
      const response = await fetch(base);
      expect(response.status).toBe(200);
      const html = await response.text();
      const script = html.match(/<script type="module"[^>]*src="([^"]+)"/);
      expect(script).not.toBeNull();
      const scriptResponse = await fetch(new URL(script![1], base));
      expect(scriptResponse.status).toBe(200);
      return scriptResponse.text();
    }
    expect(await bundle()).toContain("Before edit");
    await Bun.write(path.join(String(dir), "index.mdx"), "# After edit");
    const deadline = performance.now() + 3000;
    let source: string;
    do {
      source = await bundle();
    } while (!source.includes("After edit") && performance.now() < deadline);
    expect(source).toContain("After edit");
  });

  test("keeps shared filename prefixes in routes", async () => {
    using dir = tempDir("mdx-route-prefix", {
      "guide-a.mdx": "# First",
      "guide-b.mdx": "# Second",
    });
    linkNodeModules(String(dir));
    await using proc = Bun.spawn({
      cmd: [bunExe(), "./*.mdx", "--port=0"],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const output = await readUntil(proc, text => URL_REGEX.test(text) && text.includes(LAST_ROUTE_ENTRY));
    expect([...output.matchAll(ROUTE_ENTRY_REGEX)].map(m => m[1])).toEqual(["/guide-a", "/guide-b"]);
    const base = output.match(URL_REGEX)![1];
    expect((await fetch(new URL("/guide-a", base))).status).toBe(200);
    expect((await fetch(new URL("/guide-b", base))).status).toBe(200);
  });

  test.skipIf(isWindows)("resolves React from a parent directory and escapes import paths", async () => {
    using dir = tempDir("mdx-path-escape", {
      "docs/a'\nb.mdx": "# Escaped path",
    });
    linkNodeModules(String(dir));
    await using proc = Bun.spawn({
      cmd: [bunExe(), "./a'\nb.mdx", "--port=0"],
      cwd: path.join(String(dir), "docs"),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const output = await readUntil(proc, text => URL_REGEX.test(text));
    const response = await fetch(output.match(URL_REGEX)![1]);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain('<script type="module"');
  });

  test("bun file.mdx serves HTML shell", async () => {
    using dir = tempDir("mdx-serve", {
      "index.mdx": `# Hello`,
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.mdx", "--port=0"],
      cwd: String(dir),
      env: {
        ...bunEnv,
        NO_COLOR: "1",
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    const output = await readUntil(proc, text => URL_REGEX.test(text));
    const urlMatch = output.match(URL_REGEX);
    expect(urlMatch).not.toBeNull();

    const response = await fetch(urlMatch![1]);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(`<div id="root"></div>`);
    expect(html).toContain(`<script type="module"`);
  });

  test("bun ./*.mdx prints mapped routes", async () => {
    using dir = tempDir("mdx-routes", {
      "index.mdx": `# Home`,
      "docs/index.mdx": `# Docs`,
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "./*.mdx", "./docs/*.mdx", "--port=0"],
      cwd: String(dir),
      env: {
        ...bunEnv,
        NO_COLOR: "1",
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    const output = await readUntil(proc, text => text.includes(LAST_ROUTE_ENTRY));
    expect(output).toContain("/docs");
  });

  test("route matrix index/docs/guides", async () => {
    using dir = tempDir("mdx-matrix", {
      "index.mdx": `# Home`,
      "docs/index.mdx": `# Docs`,
      "docs/guides/index.mdx": `# Guides`,
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "./*.mdx", "./docs/*.mdx", "./docs/guides/*.mdx", "--port=0"],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const output = await readUntil(proc, text => URL_REGEX.test(text) && text.includes(LAST_ROUTE_ENTRY));
    const urlMatch = output.match(URL_REGEX);
    expect(urlMatch).not.toBeNull();
    const baseUrl = urlMatch![1];

    const homeRes = await fetch(baseUrl);
    expect(homeRes.status).toBe(200);
    const homeHtml = await homeRes.text();
    expect(homeHtml).toContain(`<div id="root"></div>`);
    expect(homeHtml).toContain(`<script type="module"`);

    const docsRes = await fetch(baseUrl + "/docs");
    expect(docsRes.status).toBe(200);
    const docsHtml = await docsRes.text();
    expect(docsHtml).toContain(`<div id="root"></div>`);
    expect(docsHtml).toContain(`<script type="module"`);

    const guidesRes = await fetch(baseUrl + "/docs/guides");
    expect(guidesRes.status).toBe(200);
    const guidesHtml = await guidesRes.text();
    expect(guidesHtml).toContain(`<div id="root"></div>`);
    expect(guidesHtml).toContain(`<script type="module"`);
  });

  test("overlapping glob dedupe check", async () => {
    using dir = tempDir("mdx-dedupe", {
      "index.mdx": `# Root`,
      "docs/index.mdx": `# Docs`,
      "docs/guide.mdx": `# Guide`,
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "./**/*.mdx", "./docs/*.mdx", "--port=0"],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const output = await readUntil(proc, text => text.includes(LAST_ROUTE_ENTRY));
    const routes = [...output.matchAll(ROUTE_ENTRY_REGEX)].map(m => m[1]);
    const docsIndexCount = routes.filter(r => r === "/docs").length;
    const docsGuideCount = routes.filter(r => r === "/docs/guide").length;
    expect(docsIndexCount).toBe(1);
    expect(docsGuideCount).toBe(1);
  });

  test("title with special characters is HTML-escaped", async () => {
    using dir = tempDir("mdx-escape", {
      "a&b.mdx": `# Ampersand test`,
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "a&b.mdx", "--port=0"],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const output = await readUntil(proc, text => URL_REGEX.test(text));
    const urlMatch = output.match(URL_REGEX);
    expect(urlMatch).not.toBeNull();

    const res = await fetch(urlMatch![1]);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>a&amp;b</title>");
    expect(html).not.toContain("<title>a&b</title>");
  });

  test("--hostname=127.0.0.1 reachable URL", async () => {
    using dir = tempDir("mdx-host", {
      "index.mdx": `# Hello`,
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.mdx", "--port=0", "--hostname=127.0.0.1"],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const output = await readUntil(proc, text => URL_REGEX.test(text));
    const urlMatch = output.match(URL_REGEX);
    expect(urlMatch).not.toBeNull();
    expect(urlMatch![1]).toContain("127.0.0.1");

    const res = await fetch(urlMatch![1]);
    expect(res.status).toBe(200);
  });

  // The flags are parsed by internal/serve_cli, as for `bun index.html`.
  test("--port and --hostname take a separate value", async () => {
    using dir = tempDir("mdx-flag-values", {
      "index.mdx": `# Hello`,
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.mdx", "--port", "0", "--hostname", "127.0.0.1"],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const output = await readUntil(proc, text => URL_REGEX.test(text));
    const url = new URL(output.match(URL_REGEX)![1]);
    expect(url.hostname).toBe("127.0.0.1");
    expect(url.port).not.toBe("3000");
    expect((await fetch(url)).status).toBe(200);
  });

  test("--port rejects a value that is not a port", async () => {
    using dir = tempDir("mdx-bad-port", {
      "index.mdx": `# Hello`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.mdx", "--port=abc"],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toMatchObject({ stdout: "", stderr: expect.stringContaining('"--port" needs a port') });
    expect(exitCode).not.toBe(0);
  });

  test("complex fixture direct serve bundle has no unresolved placeholders", async () => {
    const fixture = fs.readFileSync(path.join(fixtureDir, "complex-frontmatter.mdx"), "utf8");
    using dir = tempDir("mdx-complex-serve", {
      "index.mdx": fixture,
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.mdx", "--port=0"],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const output = await readUntil(proc, text => URL_REGEX.test(text));
    expect(output).not.toContain("MDXE");
    const urlMatch = output.match(URL_REGEX);
    expect(urlMatch).not.toBeNull();
    const baseUrl = urlMatch![1];

    const pageRes = await fetch(baseUrl);
    expect(pageRes.status).toBe(200);
    const html = await pageRes.text();
    expect(html).not.toContain("MDXE");

    const scriptMatch = html.match(/<script type="module"[^>]*src="([^"]+)"/);
    expect(scriptMatch).not.toBeNull();
    const scriptUrl = new URL(scriptMatch![1], baseUrl).toString();

    const scriptRes = await fetch(scriptUrl);
    expect(scriptRes.status).toBe(200);
    const js = await scriptRes.text();
    expect(js).toContain("Enabled checks:");
    expect(js).not.toContain("MDXE");
  });

  test("relative imports resolve from original file location", async () => {
    using dir = tempDir("mdx-relative-import", {
      "src/index.mdx": `
import { Greeting } from '../components/Greeting';

# Hello

<Greeting name="World" />
`,
      "components/Greeting.tsx": `export function Greeting({ name }: { name: string }) { return <span>Hello, {name}!</span>; }`,
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "src/index.mdx", "--port=0"],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const output = await readUntil(proc, text => URL_REGEX.test(text));
    const urlMatch = output.match(URL_REGEX);
    expect(urlMatch).not.toBeNull();

    const response = await fetch(urlMatch![1]);
    expect(response.status).toBe(200);
    const html = await response.text();
    const scriptMatch = html.match(/<script type="module"[^>]*src="([^"]+)"/);
    expect(scriptMatch).not.toBeNull();
    const scriptUrl = new URL(scriptMatch![1], urlMatch![1]).toString();
    const scriptRes = await fetch(scriptUrl);
    expect(scriptRes.status).toBe(200);
    const js = await scriptRes.text();
    expect(js).toContain("Hello,");
  });

  test("sibling file imports resolve from original file location", async () => {
    using dir = tempDir("mdx-sibling-import", {
      "index.mdx": `
import { version } from './config';

# Version: {version}
`,
      "config.ts": `export const version = "1.0.0";`,
    });
    linkNodeModules(String(dir));

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.mdx", "--port=0"],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const output = await readUntil(proc, text => URL_REGEX.test(text));
    const urlMatch = output.match(URL_REGEX);
    expect(urlMatch).not.toBeNull();

    const response = await fetch(urlMatch![1]);
    expect(response.status).toBe(200);
    const html = await response.text();
    const scriptMatch = html.match(/<script type="module"[^>]*src="([^"]+)"/);
    expect(scriptMatch).not.toBeNull();
    const scriptUrl = new URL(scriptMatch![1], urlMatch![1]).toString();
    const scriptRes = await fetch(scriptUrl);
    expect(scriptRes.status).toBe(200);
    const js = await scriptRes.text();
    expect(js).toContain("1.0.0");
  });
});
