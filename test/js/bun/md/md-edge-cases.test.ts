import { describe, expect, jest, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToString } from "react-dom/server";

const Markdown = Bun.markdown;

/** The Markdown of every example in a spec file of this directory. */
function specExamples(file: string): string[] {
  const content = readFileSync(join(import.meta.dir, file), "utf8").replace(/\r\n?/g, "\n");
  const examples: string[] = [];
  for (const match of content.matchAll(/^`{32} example\n([\s\S]*?)^\.$/gm)) {
    examples.push(match[1].replaceAll("\u2192", "\t") + "\n");
  }
  return examples;
}

// Runs `script` in a child that is killed after 30s, so a super-linear
// regression fails fast instead of hanging the test runner.
async function expectRendersQuickly(script: string) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30_000,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toContain("DONE");
  expect(exitCode).toBe(0);
}

// ============================================================================
// Fuzzer-like tests: edge cases, pathological inputs, invariant checks
// ============================================================================

describe("fuzzer-like edge cases", () => {
  // ---- Empty / whitespace-only inputs ----

  test("empty string produces empty output across all APIs", () => {
    expect(Markdown.html("")).toBe("");
    expect(Markdown.render("", {})).toBe("");
    const el = Markdown.react("", undefined, { reactVersion: 18 });
    expect(renderToString(el)).toBe("");
  });

  test("whitespace-only inputs", () => {
    for (const ws of [" ", "\t", "\n", "\r\n", "   \n\t  \n\n"]) {
      expect(typeof Markdown.html(ws)).toBe("string");
      expect(typeof Markdown.render(ws, {})).toBe("string");
      Markdown.react(ws, undefined, { reactVersion: 18 }); // should not throw
    }
  });

  // ---- Null bytes and control characters ----

  test("null bytes are replaced with U+FFFD", () => {
    const html = Markdown.html("a\0b\n");
    expect(html).toContain("\uFFFD");
  });

  test("input with many null bytes does not crash", () => {
    const input = Buffer.alloc(200, "\0").toString();
    expect(typeof Markdown.html(input)).toBe("string");
    expect(typeof Markdown.render(input, {})).toBe("string");
    Markdown.react(input, undefined, { reactVersion: 18 });
  });

  test("control characters in input", () => {
    const ctrl =
      "\x01\x02\x03\x04\x05\x06\x07\x08\x0e\x0f\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f";
    expect(typeof Markdown.html(ctrl)).toBe("string");
  });

  // ---- Binary / non-UTF8 ----

  test("Buffer input works", () => {
    const buf = Buffer.from("# Hello\n");
    expect(Markdown.html(buf)).toContain("<h1>");
  });

  test("binary-ish buffer does not crash", () => {
    const buf = Buffer.alloc(256);
    for (let i = 0; i < 256; i++) buf[i] = i;
    expect(typeof Markdown.html(buf)).toBe("string");
  });

  test("ansi: invalid UTF-8 lead bytes do not crash", () => {
    // Lone continuation bytes and bytes >= 0xF8 are non-ASCII but not valid
    // multi-byte lead bytes; previously hit an assert in the width calculator.
    for (const b of [0x80, 0xbf, 0xf8, 0xff]) {
      expect(typeof Markdown.ansi(Buffer.from([b]))).toBe("string");
    }
    const buf = Buffer.alloc(256);
    for (let i = 0; i < 256; i++) buf[i] = i;
    expect(typeof Markdown.ansi(buf)).toBe("string");
    expect(typeof Markdown.ansi(buf, { columns: 4 })).toBe("string");
  });

  // ---- Deeply nested structures ----

  test("deeply nested blockquotes", () => {
    const depth = 100;
    const input = Buffer.alloc(depth, "> ").toString() + "deep\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  test("deeply nested lists", () => {
    let input = "";
    for (let i = 0; i < 50; i++) {
      input += Buffer.alloc(i * 2, " ").toString() + "- item\n";
    }
    expect(typeof Markdown.html(input)).toBe("string");
  });

  test("ansi: pathologically nested lists produce linear output", () => {
    // Every rendered list-item line starts with its indentation, so if the
    // per-line indent grows without bound the output becomes quadratic in
    // the nesting depth (a ~240 KB fuzzer document of `- - - …` lines
    // produced gigabytes of ANSI output). The renderer caps the emitted
    // indent, keeping the output proportional to the number of items.
    const depth = 2000;
    const input = Buffer.alloc(depth * 2, "- ").toString() + "hi";
    const out = Markdown.ansi(input);
    expect(out).toContain("hi");
    expect(out).toContain("•");
    // ~8 MB without the indent cap, ~300 KB with it.
    expect(out.length).toBeLessThan(2_000_000);
  });

  test("ansi: pathologically nested blockquotes + lists produce linear output", () => {
    // Same idea as above, but the per-line prefix is dominated by the
    // blockquote `│ ` bars instead of list indent spaces.
    const depth = 1500;
    const input = Buffer.alloc(depth * 2, "> ").toString() + Buffer.alloc(depth * 2, "- ").toString() + "hi";
    const out = Markdown.ansi(input);
    expect(out).toContain("hi");
    expect(out).toContain("│");
    // ~9 MB without the indent cap, ~450 KB with it.
    expect(out.length).toBeLessThan(2_000_000);
  });

  test("deeply nested emphasis", () => {
    const depth = 50;
    const open = Buffer.alloc(depth, "*").toString();
    const close = open;
    const input = open + "text" + close + "\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  test("deeply nested links", () => {
    let input = "";
    for (let i = 0; i < 30; i++) {
      input += "[";
    }
    input += "text";
    for (let i = 0; i < 30; i++) {
      input += "](url)";
    }
    input += "\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  // ---- Long inputs ----

  test("very long single line", () => {
    const input = Buffer.alloc(100_000, "a").toString() + "\n";
    const result = Markdown.html(input);
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(100_000);
  });

  test("many short lines", () => {
    const lines: string[] = [];
    for (let i = 0; i < 5_000; i++) {
      lines.push("line " + i);
    }
    const input = lines.join("\n") + "\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  test("long heading text for slug generation", () => {
    const longTitle = Buffer.alloc(10_000, "x").toString();
    const input = "# " + longTitle + "\n";
    const result = Markdown.html(input, { headings: { ids: true } });
    expect(result).toContain("id=");
  });

  // ---- Pathological patterns ----

  test("many unclosed brackets", () => {
    const input = Buffer.alloc(500, "[").toString() + "\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  test("many unclosed parentheses after link", () => {
    const input = "[text](" + Buffer.alloc(500, "(").toString() + "\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  test("alternating backticks", () => {
    const input = Buffer.alloc(1000, "`a").toString() + "\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  test("many consecutive heading markers", () => {
    const input = Buffer.alloc(500, "# ").toString() + "text\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  test("many consecutive horizontal rules", () => {
    const lines: string[] = [];
    for (let i = 0; i < 500; i++) {
      lines.push("---");
    }
    expect(typeof Markdown.html(lines.join("\n") + "\n")).toBe("string");
  });

  test("table with many columns", () => {
    const cols = 100;
    const header = "|" + Buffer.alloc(cols, "h|").toString();
    const sep = "|" + Buffer.alloc(cols, "-|").toString();
    const row = "|" + Buffer.alloc(cols, "d|").toString();
    const input = header + "\n" + sep + "\n" + row + "\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  test("table with many rows", () => {
    const lines = ["| a | b |", "| - | - |"];
    for (let i = 0; i < 1000; i++) {
      lines.push("| x | y |");
    }
    expect(typeof Markdown.html(lines.join("\n") + "\n")).toBe("string");
  });

  // ---- HTML injection patterns ----

  test("script tags are passed through or filtered", () => {
    const input = '<script>alert("xss")</script>\n';
    // with tagFilter enabled, disallowed tags should be escaped
    const filtered = Markdown.html(input, { tagFilter: true });
    expect(filtered).not.toContain("<script>");
  });

  test("nested HTML entities", () => {
    const input = "&amp;amp;amp;amp;\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  // ---- Option combinations ----

  const allOptions = {
    tables: true,
    strikethrough: true,
    tasklists: true,
    tagFilter: true,
    autolinks: true,
    hardSoftBreaks: true,
    wikiLinks: true,
    underline: true,
    latexMath: true,
    collapseWhitespace: true,
    permissiveAtxHeaders: true,
    noIndentedCodeBlocks: true,
    noHtmlBlocks: true,
    noHtmlSpans: true,
    headings: true,
  };

  test("all options enabled simultaneously", () => {
    const input = `# Heading

**bold** *italic* ~~strike~~ __underline__

- [x] task
- [ ] unchecked

| a | b |
| - | - |
| 1 | 2 |

$E=mc^2$

$$
\\int_0^1 x^2 dx
$$

[[wiki link]]

www.example.com
user@example.com
https://example.com

\`\`\`js
code
\`\`\`

---
`;
    const result = Markdown.html(input, allOptions);
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(0);
  });

  test("all options work with render()", () => {
    const input = "# Hello **world**\n";
    const result = Markdown.render(
      input,
      {
        heading: (c: string, m: any) => `[H${m.level}:${c}]`,
        strong: (c: string) => `[B:${c}]`,
      },
      allOptions,
    );
    expect(result).toContain("[H1:");
    expect(result).toContain("[B:world]");
  });

  test("all options work with react()", () => {
    const input = "# Hello **world**\n";
    const el = Markdown.react(input, undefined, { ...allOptions, reactVersion: 18 });
    const html = renderToString(el);
    expect(html).toContain("<h1");
    expect(html).toContain("<strong>");
  });

  // ---- Invariant checks ----

  test("html() always returns a string", () => {
    const inputs = [
      "",
      "   ",
      "\n",
      "# H\n",
      "```\ncode\n```\n",
      "| a |\n| - |\n| b |\n",
      "> quote\n",
      "- list\n",
      "1. ordered\n",
      "![img](url)\n",
      "[link](url)\n",
      "**bold**\n",
      "*italic*\n",
      "~~strike~~\n",
      "`code`\n",
      "---\n",
      "<div>html</div>\n",
      "&amp;\n",
    ];
    for (const input of inputs) {
      const result = Markdown.html(input);
      expect(typeof result).toBe("string");
    }
  });

  test("render() always returns a string", () => {
    const inputs = ["", "# H\n", "**b**\n", "[l](u)\n", "```\nc\n```\n"];
    for (const input of inputs) {
      const result = Markdown.render(input, {});
      expect(typeof result).toBe("string");
    }
  });

  test("render() with all callbacks returning null produces empty string", () => {
    const nullCb = () => null;
    const result = Markdown.render("# Hello **world**\n\nParagraph\n", {
      heading: nullCb,
      paragraph: nullCb,
      strong: nullCb,
      text: nullCb,
    });
    expect(result).toBe("");
  });

  test("render() with all callbacks returning empty string", () => {
    const emptyCb = () => "";
    const result = Markdown.render("# Hello\n\nWorld\n", {
      heading: emptyCb,
      paragraph: emptyCb,
    });
    expect(result).toBe("");
  });

  // ---- Callback error handling ----

  test("render() callback that throws propagates the error", () => {
    expect(() => {
      Markdown.render("# Hello\n", {
        heading: () => {
          throw new Error("callback error");
        },
      });
    }).toThrow("callback error");
  });

  test("react() component override that throws propagates during render", () => {
    // Component overrides are used as element types, so they throw during
    // renderToString, not during Markdown.react() itself.
    expect(() => {
      renderToString(
        Markdown.react(
          "# Hello\n",
          {
            h1: () => {
              throw new Error("component error");
            },
          },
          { reactVersion: 18 },
        ),
      );
    }).toThrow("component error");
  });

  // ---- Invalid argument types ----

  test("html() with non-string/buffer throws TypeError", () => {
    expect(() => Markdown.html(123 as any)).toThrow();
    expect(() => Markdown.html(null as any)).toThrow();
    expect(() => Markdown.html(undefined as any)).toThrow();
    expect(() => Markdown.html({} as any)).toThrow();
  });

  test("render() with non-string/buffer throws TypeError", () => {
    expect(() => Markdown.render(123 as any, {})).toThrow();
    expect(() => Markdown.render(null as any, {})).toThrow();
  });

  test("react() with non-string/buffer throws TypeError", () => {
    expect(() => Markdown.react(123 as any)).toThrow();
    expect(() => Markdown.react(null as any)).toThrow();
  });

  // ---- Emoji and Unicode ----

  test("emoji in markdown", () => {
    const input = "# Hello \u{1F600}\n\n\u{1F4A9} **bold \u{1F60D}**\n";
    const result = Markdown.html(input);
    expect(result).toContain("\u{1F600}");
    expect(result).toContain("\u{1F4A9}");
  });

  test("CJK characters", () => {
    const input = "# \u4F60\u597D\u4E16\u754C\n\n\u3053\u3093\u306B\u3061\u306F\n";
    expect(Markdown.html(input)).toContain("\u4F60\u597D");
  });

  test("RTL text", () => {
    const input = "# \u0645\u0631\u062D\u0628\u0627\n\n\u0634\u0643\u0631\u0627\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  test("mixed scripts and combining characters", () => {
    const input =
      "# Caf\u00E9 na\u00EFve r\u00E9sum\u00E9\n\nZ\u0361\u035C\u0321a\u030A\u0326l\u0338\u031Bg\u030D\u0320o\u0362\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  // ---- Entity edge cases ----

  test("all HTML5 named entities", () => {
    const input = "&amp; &lt; &gt; &quot; &apos; &nbsp; &copy; &reg; &trade;\n";
    const result = Markdown.html(input);
    expect(result).toContain("&amp;");
    expect(result).toContain("&lt;");
  });

  test("numeric entities", () => {
    const input = "&#65; &#x41; &#128512;\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  test("invalid entities pass through", () => {
    const input = "&notavalidentity; &#99999999;\n";
    expect(typeof Markdown.html(input)).toBe("string");
  });

  // ---- Rapid API alternation ----

  test("alternating between html/render/react does not corrupt state", () => {
    const input = "# Hello **world**\n\n- item 1\n- item 2\n";
    for (let i = 0; i < 50; i++) {
      const html = Markdown.html(input);
      expect(html).toContain("<h1>");
      expect(html).toContain("<strong>");

      const rendered = Markdown.render(input, {
        heading: (c: string) => `[H:${c}]`,
        strong: (c: string) => `[B:${c}]`,
      });
      expect(rendered).toContain("[H:");
      expect(rendered).toContain("[B:world]");

      const el = Markdown.react(input, undefined, { reactVersion: 18 });
      const reactHtml = renderToString(el);
      expect(reactHtml).toContain("<h1>");
    }
  });

  // ---- GFM extension edge cases ----

  test("wiki links with special characters", () => {
    const input = "[[page with spaces]] [[page/with/slashes]] [[page#with#hashes]]\n";
    const result = Markdown.html(input, { wikiLinks: true });
    expect(typeof result).toBe("string");
  });

  test("latex math edge cases", () => {
    const inputs = [
      "$$ $$\n", // empty display math
      "$ $\n", // empty inline math
      "$a$b$c$\n", // adjacent math
      "$$\n\\frac{1}{2}\n$$\n", // multi-line display math
    ];
    for (const input of inputs) {
      expect(typeof Markdown.html(input, { latexMath: true })).toBe("string");
    }
  });

  test("strikethrough edge cases", () => {
    const inputs = [
      "~~~~\n", // 4 tildes
      "~~ ~~\n", // space-only content
      "~~a~~ ~~b~~\n", // adjacent
      "~~**bold strike**~~\n", // nested
    ];
    for (const input of inputs) {
      expect(typeof Markdown.html(input)).toBe("string");
    }
  });

  test("task list edge cases", () => {
    const inputs = [
      "- [x]\n", // checked, no text
      "- [ ]\n", // unchecked, no text
      "- [X] capital\n", // capital X
      "- [x] **bold task**\n", // nested inline
    ];
    for (const input of inputs) {
      expect(typeof Markdown.html(input)).toBe("string");
    }
  });

  // ---- Autolink edge cases ----

  test("autolink edge cases", () => {
    const inputs = [
      "www.example.com\n",
      "www.example.com/path?q=1&r=2#hash\n",
      "user@example.com\n",
      "https://example.com\n",
      "https://example.com/path(with)parens\n",
    ];
    for (const input of inputs) {
      const result = Markdown.html(input, { autolinks: true });
      expect(typeof result).toBe("string");
    }
  });

  // ---- Heading ID collision ----

  test("duplicate heading IDs get deduplicated", () => {
    const input = "# Hello\n\n# Hello\n\n# Hello\n";
    const result = Markdown.html(input, { headings: { ids: true } });
    expect(result).toContain('id="hello"');
    expect(result).toContain('id="hello-1"');
    expect(result).toContain('id="hello-2"');
  });

  test("heading ID deduplication with render()", () => {
    const ids: string[] = [];
    Markdown.render(
      "# A\n\n# A\n\n# A\n",
      {
        heading: (_c: string, m: any) => {
          ids.push(m.id);
          return "";
        },
      },
      { headings: { ids: true } },
    );
    expect(ids).toEqual(["a", "a-1", "a-2"]);
  });
});

// ============================================================================
// Pathological inputs: the CommonMark unclosed/nested bracket family
// (cmark's test/pathological_tests.py). These were O(n²) — a ~100 KB flood of
// "[" took minutes — because every link candidate rescanned the rest of the
// paragraph for its closing "]". Rendering now happens in linear time; the
// child process is killed after 30s so a regression fails fast instead of
// hanging the test runner.
// ============================================================================

describe("pathological bracket inputs", () => {
  test("bracket floods render in linear time (html)", async () => {
    await expectRendersQuickly(`
        const fill = (n, unit) => Buffer.alloc(n * unit.length, unit).toString();
        const cases = [
          ["unclosed brackets", fill(120000, "["), out => out.length > 120000 && out.includes("[[[[[[[[")],
          ["balanced nested brackets", fill(60000, "[") + fill(60000, "]"), out => out.includes("[[[") && out.includes("]]]")],
          ["blockquote bracket flood", fill(8, "> ") + fill(100000, "["), out => out.includes("<blockquote>") && out.includes("[[[")],
          ["paren + bracket flood", fill(75000, "(") + fill(75000, "["), out => out.includes("(((") && out.includes("[[[")],
          ["unclosed inline destination", fill(50000, "[a](b"), out => out.includes("[a](b")],
          ["unclosed angle destination", fill(50000, "[a](<b"), out => out.length > 100000],
          ["unclosed paren title", fill(50000, "[ (]("), out => out.includes("[ (](")],
          ["bracket then backtick flood", "[" + fill(100000, "\`"), out => out.length > 100000],
          ["unclosed backticks inside link label", "[" + fill(150000, "\`") + "[a](u)](v)", out => out.includes("<a href=") && out.length > 150000],
          ["empty label unclosed destination", fill(50000, "[]("), out => out.includes("[](")],
          ["ref def then nested brackets", "[x]: /url\\n\\n" + fill(60000, "[") + fill(60000, "]"), out => out.includes("[[[") && out.includes("]]]")],
        ];
        for (const [name, input, check] of cases) {
          const out = Bun.markdown.html(input);
          if (!check(out)) throw new Error("unexpected output for " + name + ": " + JSON.stringify(out.slice(0, 200)));
          console.log("OK " + name);
        }
        console.log("DONE");
      `);
  }, 90_000);

  test("bracket floods render in linear time (ansi, wiki links enabled)", async () => {
    await expectRendersQuickly(`
        const fill = (n, unit) => Buffer.alloc(n * unit.length, unit).toString();
        {
          const out = Bun.markdown.ansi(fill(100000, "["), { colors: false });
          if (out.length < 100000) throw new Error("unexpected ansi output length " + out.length);
          console.log("OK ansi unclosed brackets");
        }
        {
          const out = Bun.markdown.ansi(fill(30000, "[[a|"), { colors: false });
          if (out.length < 100000) throw new Error("unexpected ansi wiki output length " + out.length);
          console.log("OK ansi wiki-link flood");
        }
        console.log("DONE");
      `);
  }, 90_000);

  test("long link text is still a link", () => {
    const text = Buffer.alloc(10_000, "x").toString();
    const html = Markdown.html(`[${text}](/url)\n`);
    expect(html).toContain('<a href="/url">');
    expect(html).toContain(text);
  });

  test("bracket inside a code span in a link label is not an inner link", () => {
    // The unclosed ``-run is literal; the single backticks form a code span
    // covering [a](u), so the outer construct is a link (code spans bind
    // tighter than links).
    const html = Markdown.html("[``x`[a](u)`](v)\n");
    expect(html).toContain('<a href="v">');
    expect(html).toContain("<code>[a](u)</code>");
  });

  test("link destination parenthesis nesting is capped at 32 (cmark parity)", () => {
    const nest = (n: number) => "[a](" + "(".repeat(n) + "b" + ")".repeat(n) + ")\n";
    expect(Markdown.html(nest(3))).toContain("<a href=");
    expect(Markdown.html(nest(32))).toContain("<a href=");
    // Beyond the cap the candidate is not a link, matching cmark/commonmark.js.
    const over = Markdown.html(nest(40));
    expect(over).not.toContain("<a href=");
    expect(over).toContain("[a](");
    // The 33rd '(' must not be reparsed as a ()-title opener either.
    const overflowIntoTitle = Markdown.html("[a](" + "(".repeat(33) + "))\n");
    expect(overflowIntoTitle).not.toContain("<a href=");
    expect(overflowIntoTitle).toContain("[a](");
    // Reference definitions use the same scanner, so the same cap (cmark too).
    const refNest = (n: number) =>
      "[a]: " + Buffer.alloc(n, "(").toString() + "b" + Buffer.alloc(n, ")").toString() + "\n\n[a]\n";
    expect(Markdown.html(refNest(32))).toContain("<a href=");
    expect(Markdown.html(refNest(33))).not.toContain("<a href=");
  });

  test("angle-bracket destination may not contain an unescaped '<'", () => {
    expect(Markdown.html("[a](<b<c>)\n")).not.toContain("<a href=");
    expect(Markdown.html("[a](<b\\<c>)\n")).toContain('<a href="b%3Cc"');
  });

  // CommonMark §6.3 link destinations. Each table is keyed by its input. The
  // expected strings are the output of commonmark.js 0.31.2, except in the
  // control-character test, which says why.
  const renderAll = (cases: Record<string, string>) =>
    Object.fromEntries(Object.keys(cases).map(md => [md, Markdown.html(md)]));

  test("a backslash in a link destination escapes ASCII punctuation only", () => {
    const cases = {
      // cmark-gfm test/regression.txt, issues #192 and #530: a space, tab or
      // line ending after a backslash still ends a bare destination.
      "[a](te\\ st)\n": "<p>[a](te\\ st)</p>\n",
      "[a](\\ b)\n": "<p>[a](\\ b)</p>\n",
      "[a](b\\\nc)\n": "<p>[a](b<br />\nc)</p>\n",
      "![a](te\\ st)\n": "<p>![a](te\\ st)</p>\n",
      "[a]: te\\ st\n\n[a]\n": "<p>[a]: te\\ st</p>\n<p>[a]</p>\n",
      // The backslash ends the destination, so the title still parses.
      '[a](b\\ "t")\n': '<p><a href="b%5C" title="t">a</a></p>\n',
      // A line ending after a backslash still invalidates a <...> destination.
      "[a](<te\\\nst>)\n": "<p>[a](&lt;te<br />\nst&gt;)</p>\n",
      "[a]: <te\\\nst>\n\n[a]\n": "<p>[a]: &lt;te<br />\nst&gt;</p>\n<p>[a]</p>\n",
      // The emphasis lookahead rejects the same destination as the link parser.
      "*foo [a](te\\ st*) bar*\n": "<p><em>foo [a](te\\ st</em>) bar*</p>\n",
      // Controls: punctuation is escaped, other bytes keep a literal backslash.
      "[a](foo\\)bar)\n": '<p><a href="foo)bar">a</a></p>\n',
      "[a](foo\\bar)\n": '<p><a href="foo%5Cbar">a</a></p>\n',
      "[a](<te\\ st>)\n": '<p><a href="te%5C%20st">a</a></p>\n',
    };
    expect(renderAll(cases)).toEqual(cases);
  });

  test("reference definition <...> destination may not contain an unescaped '<'", () => {
    const cases = {
      // cmark-gfm test/regression.txt, issue #193.
      "[a]\n\n[a]: <te<st>\n": "<p>[a]</p>\n<p>[a]: &lt;te<st></p>\n",
      "[a]: <te\\<st>\n\n[a]\n": '<p><a href="te%3Cst">a</a></p>\n',
    };
    expect(renderAll(cases)).toEqual(cases);
  });

  test("bare link destination needs balanced parentheses", () => {
    const cases = {
      "[a](foo(bar )\n": "<p>[a](foo(bar )</p>\n",
      '[a](foo(bar "t")\n': "<p>[a](foo(bar &quot;t&quot;)</p>\n",
      "[a]: foo(bar\n\n[a]\n": "<p>[a]: foo(bar</p>\n<p>[a]</p>\n",
      // Controls: balanced or escaped parentheses.
      "[a](foo(bar))\n": '<p><a href="foo(bar)">a</a></p>\n',
      "[a](foo\\(bar )\n": '<p><a href="foo(bar">a</a></p>\n',
      "[a]: foo(bar)\n\n[a]\n": '<p><a href="foo(bar)">a</a></p>\n',
    };
    expect(renderAll(cases)).toEqual(cases);
  });

  // The spec says a bare destination "does not include ASCII control
  // characters", and md4c stops at one. cmark, cmark-gfm and commonmark.js do
  // not check this, so the expected strings here come from the spec text.
  test("bare link destination may not contain an ASCII control character", () => {
    const cases = {
      "[a](b\x01c)\n": "<p>[a](b\x01c)</p>\n",
      "[a](b\x7fc)\n": "<p>[a](b\x7fc)</p>\n",
      "[a]: b\x1bc\n\n[a]\n": "<p>[a]: b\x1bc</p>\n<p>[a]</p>\n",
      "[a]: /url\n\n[a](b\x01c)\n": '<p><a href="/url">a</a>(b\x01c)</p>\n',
      // Control: the <...> form has no such rule.
      "[a](<b\x01c>)\n": '<p><a href="b%01c">a</a></p>\n',
    };
    expect(renderAll(cases)).toEqual(cases);
  });

  test("a rejected inline destination falls back to the shortcut reference", () => {
    const cases = {
      "[a]: /url\n\n[a](<b<c>)\n": '<p><a href="/url">a</a>(&lt;b<c>)</p>\n',
      "[a]: /url\n\n[a](te\\ st)\n": '<p><a href="/url">a</a>(te\\ st)</p>\n',
      // The emphasis lookahead and label_contains_link take the same fallback.
      "[a]: /url\n\n*[a](<b*<c>)\n": '<p><em><a href="/url">a</a>(&lt;b</em><c>)</p>\n',
      "[a]: /url\n\n[x [a](<b<c>) y](/u)\n": '<p>[x <a href="/url">a</a>(&lt;b<c>) y](/u)</p>\n',
      // An unclosed <...> at the end of the text. The lookahead used to give up
      // where the parser fell back, so the '*' in the label opened an <em>
      // that nothing closed.
      "[a*]: /url\n\n*[a*](<b\n": '<p>*<a href="/url">a*</a>(&lt;b</p>\n',
    };
    expect(renderAll(cases)).toEqual(cases);
  });

  test("()-delimited title may not contain an unescaped '('", () => {
    expect(Markdown.html("[a](/url (tit(le))\n")).not.toContain("<a href=");
    expect(Markdown.html("[a](/url (title))\n")).toContain('title="title"');
    expect(Markdown.html('[a](/url "tit(le")\n')).toContain('title="tit(le"');
  });

  test("reference labels longer than 999 characters are not reference links", () => {
    const label999 = Buffer.alloc(999, "y").toString();
    const label1000 = Buffer.alloc(1000, "y").toString();
    expect(Markdown.html(`[${label999}]: /url\n\n[${label999}]\n`)).toContain('<a href="/url">');
    expect(Markdown.html(`[${label1000}]: /url\n\n[${label1000}]\n`)).not.toContain("<a href=");
  });

  // Emphasis delimiters inside a wiki link target used to pair with
  // delimiters outside the construct; the emit walk renders the wiki link as
  // a unit, so one half of each pair was never emitted, producing unbalanced
  // HTML (issue #39492). Bracket constructs resolve before emphasis, so the
  // delimiters stay literal.
  test("delimiters inside a wiki link target do not pair with delimiters outside", () => {
    const o = { wikiLinks: true };
    expect(Markdown.html("*a [[b*|c]] d\n", o)).toBe('<p>*a <x-wikilink data-target="b*">c</x-wikilink> d</p>\n');
    expect(Markdown.html("[[a *b|c]] d* e\n", o)).toBe('<p><x-wikilink data-target="a *b">c</x-wikilink> d* e</p>\n');
    expect(Markdown.html("**a [[b**|c]]\n", o)).toBe('<p>**a <x-wikilink data-target="b**">c</x-wikilink></p>\n');
    expect(Markdown.html("_a [[b_|c]] d\n", o)).toBe('<p>_a <x-wikilink data-target="b_">c</x-wikilink> d</p>\n');
    expect(Markdown.html("~a [[b~|c]] d\n", { wikiLinks: true, strikethrough: true })).toBe(
      '<p>~a <x-wikilink data-target="b~">c</x-wikilink> d</p>\n',
    );
    // Emphasis fully inside the label, or fully outside the construct,
    // still resolves.
    expect(Markdown.html("[[a|*b* c]]\n", o)).toBe('<p><x-wikilink data-target="a"><em>b</em> c</x-wikilink></p>\n');
    expect(Markdown.html("*x [[a]] y*\n", o)).toBe('<p><em>x <x-wikilink data-target="a">a</x-wikilink> y</em></p>\n');
  });

  test("wiki link bracket nesting is capped", () => {
    const wiki = (depth: number) => "[[t|" + "[".repeat(depth) + "x" + "]".repeat(depth) + "]]\n";
    // Within the cap the whole construct is one wiki link targeting "t".
    expect(Markdown.html(wiki(3), { wikiLinks: true })).toContain('data-target="t"');
    expect(Markdown.html(wiki(30), { wikiLinks: true })).toContain('data-target="t"');
    // Past the cap the outer candidate is rejected.
    expect(Markdown.html(wiki(40), { wikiLinks: true })).not.toContain('data-target="t"');
  });

  // Rendering a link/image label used to recurse: each nesting level
  // re-tokenized its whole label (bracket map, emphasis state), so a flood
  // of "![" openers closed by "](u)" repeats was O(n²) — a fuzzer-found
  // ~256 KB input hung for ~30s and deeper inputs aborted with OOM. Label
  // frames now share the slice's bracket map and are driven iteratively, so
  // rendering is linear and nesting depth is unlimited. The exact-output
  // assertions double as the regression check: only a full (non-truncated,
  // non-capped) parse of the 250 KB nesting chain flattens to these strings.
  test("nested image/link labels render in linear time", async () => {
    await expectRendersQuickly(`
        const fill = (n, unit) => Buffer.alloc(n * unit.length, unit).toString();
        const cases = [
          ["nested inline images", fill(43000, "![") + fill(43000, "](u)"), out => out === '<p><img src="u" alt="" /></p>\\n'],
          // Only the innermost "[" starts a link: the others have a link in them, be it in the description of an image.
          ["link/image alternation", fill(36000, "[![") + fill(36000, "](u)"), out => out === "<p>" + fill(18000, "[![") + '[<img src="u" alt="' + fill(17998, "[") + fill(17998, "](u)") + '" />](u)</p>\\n'],
          ["nested reference images", "[r]: /u\\n\\n" + fill(40000, "![") + fill(40000, "][r]"), out => out === '<p><img src="/u" alt="" /></p>\\n'],
          ["nested images, unclosed tail", fill(60000, "![") + "x", out => out.includes("![![")],
        ];
        for (const [name, input, check] of cases) {
          const out = Bun.markdown.html(input);
          if (!check(out)) throw new Error("unexpected output for " + name + ": " + JSON.stringify(out.slice(0, 200)));
          console.log("OK " + name);
        }
        const ansi = Bun.markdown.ansi(fill(43000, "![") + fill(43000, "](u)"), { colors: false });
        if (ansi !== "[img] (image)\\n") throw new Error("unexpected ansi output: " + JSON.stringify(ansi.slice(0, 200)));
        console.log("OK ansi nested images");
        console.log("DONE");
      `);
  }, 90_000);

  test("deeply nested image/link labels flatten exactly at any depth", () => {
    const nest = (depth: number) =>
      Buffer.alloc(depth * 2, "![").toString() + "x" + Buffer.alloc(depth * 4, "](u)").toString();
    // Nested image alt text flattens to the innermost text, regardless of
    // depth: there is no nesting cap and no native-stack recursion.
    expect(Markdown.html(nest(2))).toBe('<p><img src="u" alt="x" /></p>\n');
    expect(Markdown.html(nest(40))).toBe('<p><img src="u" alt="x" /></p>\n');
    expect(Markdown.html(nest(20000))).toBe('<p><img src="u" alt="x" /></p>\n');
    expect(Markdown.ansi(nest(5000), { colors: false })).toBe("[img] x\n");
    // Image inside a link, link inside an image alt: normal nesting depths.
    expect(Markdown.html("[![alt](i.png)](p)\n")).toBe('<p><a href="p"><img src="i.png" alt="alt" /></a></p>\n');
    expect(Markdown.html("![a ![b](u2) c](u1)\n")).toBe('<p><img src="u1" alt="a b c" /></p>\n');
    expect(Markdown.html("[`code` *em*](u)\n")).toBe('<p><a href="u"><code>code</code> <em>em</em></a></p>\n');
    expect(Markdown.html("![\\[escaped\\]](u)\n")).toBe('<p><img src="u" alt="[escaped]" /></p>\n');
    expect(Markdown.ansi("[[target|wiki *label*]]", { colors: false })).toBe("[[wiki label]]\n");
  });

  test("link-validity lookahead agrees with the link parser", () => {
    // [foo][x] with x undefined is not a link: the full reference fails and
    // the shortcut form may not be followed by '['. The lookahead used by
    // label_contains_link and the emphasis collector must agree, or the
    // outer link is wrongly rejected as containing a link.
    const doc = "[foo]: /u\n\n[outer [foo][x] text](dest)\n";
    expect(Markdown.html(doc)).toBe('<p><a href="dest">outer [foo][x] text</a></p>\n');
    // Control: a real inner link still rejects the outer candidate.
    expect(Markdown.html("[foo]: /u\n\n[outer [foo] text](dest)\n")).toBe(
      '<p>[outer <a href="/u">foo</a> text](dest)</p>\n',
    );
    // Control: plain shortcut references still resolve.
    expect(Markdown.html("[foo]: /u\n\n[foo]\n")).toBe('<p><a href="/u">foo</a></p>\n');
    // A reference label must start immediately after the closing ']': a
    // failed inline-link parse must not leave the scan position on a later
    // '[' and read it as the reference.
    expect(Markdown.html("[ref]: /u\n\n[foo](bar [ref])\n")).toBe('<p>[foo](bar <a href="/u">ref</a>)</p>\n');
    expect(Markdown.html("[ref]: /u\n\n[foo][ref]\n")).toBe('<p><a href="/u">foo</a></p>\n');
    expect(Markdown.html("[ref]: /u\n\n[foo](/x)[ref]\n")).toBe('<p><a href="/x">foo</a><a href="/u">ref</a></p>\n');
  });
});

// ============================================================================
// Pathological inputs: unterminated inline HTML openers. Every `<!--` / `<?` /
// `<!DECL` / `<![CDATA[` candidate used to rescan from its own position to the
// end of the paragraph for a terminator that never appears, so a paragraph
// with many such openers was O(n²) (found by fuzzing: a ~260 KB flood of
// bracket runs + `<!--` spun in find_html_tag). The child process is killed
// after 30s so a regression fails fast instead of hanging the test runner.
// ============================================================================

describe("pathological inline HTML inputs", () => {
  test("unterminated inline HTML openers render in linear time", async () => {
    await expectRendersQuickly(`
        const fill = (n, unit) => Buffer.alloc(n * unit.length, unit).toString();
        const cases = [
          ["unterminated comments", fill(100000, "x <!-- y --\\n"), out => out.includes("&lt;!-- y")],
          ["unterminated processing instructions", fill(100000, "x <? y\\n"), out => out.includes("&lt;? y")],
          ["unterminated declarations", fill(100000, "x <!DOCTYPE y\\n"), out => out.includes("&lt;!DOCTYPE y")],
          ["unterminated CDATA sections", fill(100000, "x <![CDATA[ y\\n"), out => out.includes("&lt;![CDATA[ y")],
          ["bracket runs with unterminated comments", fill(20000, "[[[[[[[ foo <!-- this is a --\\n"), out => out.includes("[[[[[[[") && out.includes("&lt;!--")],
          ["inline links between unterminated comments", fill(20000, "[a](b) <!-- x "), out => out.includes('<a href="b">') && out.includes("&lt;!-- x")],
          ["unterminated comments inside link labels", fill(20000, "[<!-- x](u) <!-- y "), out => out.includes('<a href="u">') && out.includes("&lt;!-- y")],
          ["adjacent comment-label links between unterminated comments", fill(15000, "[<!-- a](u)[<!-- b](v) <!-- c "), out => out.includes('<a href="v">') && out.includes("&lt;!-- c")],
          ["images between unterminated comments", fill(20000, "![a](b) <!-- x "), out => out.includes("<img") && out.includes("&lt;!-- x")],
          ["reference links between unterminated comments", "[r]: /u\\n\\n" + fill(20000, "[a][r] <!-- x "), out => out.includes('<a href="/u">') && out.includes("&lt;!-- x")],
          ["one link with a comment-flooded label", "[" + fill(40000, "<!-- x ") + "](u)", out => out.includes('<a href="u">') && out.includes("&lt;!-- x")],
          ["comment-label link before a comment-flooded label", "[<!-- a](u)[" + fill(40000, "<!-- x ") + "](v) <!-- tail", out => out.includes('<a href="v">') && out.includes("&lt;!-- tail")],
          ["nested comment-label links", fill(20000, "[<!-- ") + "x" + fill(20000, "](u)"), out => out.includes('<a href="u">') && out.includes("[&lt;!--")],
        ];
        for (const [name, input, check] of cases) {
          const out = Bun.markdown.html(input);
          if (!check(out)) throw new Error("unexpected output for " + name + ": " + JSON.stringify(out.slice(0, 200)));
          console.log("OK " + name);
        }
        // The fuzzer hit this through the custom-renderer API — exercise it too.
        if (typeof Bun.markdown.render(fill(20000, "[[[[[[[ foo <!-- this is a --\\n"), {}) !== "string") {
          throw new Error("render() did not return a string");
        }
        console.log("DONE");
      `);
  }, 90_000);

  test("unterminated inline HTML openers stay escaped text", () => {
    expect(Markdown.html("a <!-- b\n")).toBe("<p>a &lt;!-- b</p>\n");
    expect(Markdown.html("a <? b\n")).toBe("<p>a &lt;? b</p>\n");
    expect(Markdown.html("a <!D b\n")).toBe("<p>a &lt;!D b</p>\n");
    expect(Markdown.html("a <![CDATA[ b\n")).toBe("<p>a &lt;![CDATA[ b</p>\n");
  });

  test("a terminated HTML span after an unterminated opener of another kind is still recognized", () => {
    // The failed `<?` scan must not suppress the later `<!-- c -->` comment.
    expect(Markdown.html("a <? x y <!-- c --> d\n")).toBe("<p>a &lt;? x y <!-- c --> d</p>\n");
    // And the other way around: a failed `<!--` scan with a later `?>`-less `<?`.
    expect(Markdown.html("a <!-- x y <? c d\n")).toBe("<p>a &lt;!-- x y &lt;? c d</p>\n");
  });

  test("inline comments spanning multiple lines still become raw HTML", () => {
    expect(Markdown.html("before <!-- mid\nstill comment --> after\n")).toBe(
      "<p>before <!-- mid\nstill comment --> after</p>\n",
    );
    expect(Markdown.html("x <!-- y -- z <!--> w\n")).toBe("<p>x <!-- y -- z <!--> w</p>\n");
  });

  test("consecutive same-length paragraphs do not share unterminated-scan state", () => {
    // Both paragraphs merge to 12-byte inline slices; the recycled buffer must
    // not carry the first paragraph's failed `-->` search into the second.
    expect(Markdown.html("a <!-- bcdef\n\na <!-- b -->\n")).toBe("<p>a &lt;!-- bcdef</p>\n<p>a <!-- b --></p>\n");
  });

  test("unterminated comment openers inside link labels keep the surrounding text literal", () => {
    expect(Markdown.html("[t <!-- u](v) <!-- w --> q\n")).toBe("<p>[t <!-- u](v) <!-- w --> q</p>\n");
  });

  test("links and images interleaved with unterminated comment openers render unchanged", () => {
    expect(Markdown.html("[a](b) <!-- x [a](b)\n")).toBe('<p><a href="b">a</a> &lt;!-- x <a href="b">a</a></p>\n');
    expect(Markdown.html("[<!-- x](u) <!-- y\n")).toBe('<p><a href="u">&lt;!-- x</a> &lt;!-- y</p>\n');
    expect(Markdown.html("![<!-- x](u) <!-- y\n")).toBe('<p><img src="u" alt="&lt;!-- x" /> &lt;!-- y</p>\n');
    expect(Markdown.html("[r]: /u\n\n[a][r] <!-- x [a][r]\n")).toBe(
      '<p><a href="/u">a</a> &lt;!-- x <a href="/u">a</a></p>\n',
    );
    expect(Markdown.html("[<!-- x <!-- x <!-- x ](u)\n")).toBe(
      '<p><a href="u">&lt;!-- x &lt;!-- x &lt;!-- x </a></p>\n',
    );
    expect(Markdown.html("[<!-- a](u)[<!-- b](v) <!-- c\n")).toBe(
      '<p><a href="u">&lt;!-- a</a><a href="v">&lt;!-- b</a> &lt;!-- c</p>\n',
    );
    // Nested link candidates: only the innermost is a link (links cannot
    // contain links), and the unterminated openers at every level stay text.
    expect(Markdown.html("[<!-- [<!-- [<!-- x](u)](u)](u)\n")).toBe(
      '<p>[&lt;!-- [&lt;!-- <a href="u">&lt;!-- x</a>](u)](u)</p>\n',
    );
  });
});

// The description of an image is the value of `alt`: a raw tag that is written there as it is
// ends the attribute at its first `"`. md4c: https://github.com/mity/md4c/pull/376
describe("raw HTML in the description of an image", () => {
  const image = (alt: string) => `<p><img src="i.png" alt="${alt}" /></p>\n`;

  test.each([
    // Every kind of raw HTML.
    ['![x <a href="u">y</a> z](i.png)', "x &lt;a href=&quot;u&quot;&gt;y&lt;/a&gt; z"],
    ['![<a title="x" onerror="alert(1)">](i.png)', "&lt;a title=&quot;x&quot; onerror=&quot;alert(1)&quot;&gt;"],
    ['![a <b\nc="d"> e](i.png)', "a &lt;b\nc=&quot;d&quot;&gt; e"],
    ['![a <i c="&amp;"> b](i.png)', "a &lt;i c=&quot;&amp;amp;&quot;&gt; b"],
    ['![a <!-- "q" --> b](i.png)', "a &lt;!-- &quot;q&quot; --&gt; b"],
    ['![a <?php "q" ?> b](i.png)', "a &lt;?php &quot;q&quot; ?&gt; b"],
    ['![a <![CDATA[ "q" ]]> b](i.png)', "a &lt;![CDATA[ &quot;q&quot; ]]&gt; b"],
    ['![a <!DOCTYPE "q"> b](i.png)', "a &lt;!DOCTYPE &quot;q&quot;&gt; b"],
    // An apostrophe stays: the attribute is in double quotes.
    ["![a <i c='d'> b](i.png)", "a &lt;i c='d'&gt; b"],
    // A tag that the tag filter knows.
    [
      '![<script title="x" onerror="alert(1)">](i.png)',
      "&lt;script title=&quot;x&quot; onerror=&quot;alert(1)&quot;&gt;",
    ],
    // Every kind of image.
    ['![a <i c="d">][r]\n\n[r]: i.png', "a &lt;i c=&quot;d&quot;&gt;"],
    ['![a <i c="d">][]\n\n[a <i c="d">]: i.png', "a &lt;i c=&quot;d&quot;&gt;"],
    ['![a <i c="d">]\n\n[a <i c="d">]: i.png', "a &lt;i c=&quot;d&quot;&gt;"],
    ['![a ![b <i c="d">](j.png) e](i.png)', "a b &lt;i c=&quot;d&quot;&gt; e"],
    ['![a [b <i c="d">](u) e](i.png)', "a b &lt;i c=&quot;d&quot;&gt; e"],
  ])("%j", (markdown, alt) => {
    expect(Markdown.html(markdown + "\n")).toBe(image(alt));
    // Nothing is left for the tag filter: its `&lt;` is not escaped once more.
    expect(Markdown.html(markdown + "\n", { tagFilter: true })).toBe(image(alt));
  });

  test("the same tag behind the image stays HTML", () => {
    expect(Markdown.html('[![a <i c="d">](i.png) <i c="d">](u)\n')).toBe(
      '<p><a href="u"><img src="i.png" alt="a &lt;i c=&quot;d&quot;&gt;" /> <i c="d"></a></p>\n',
    );
    // In a cell of a table, the tag filter still takes the `<` of the tag behind the image.
    expect(Markdown.html('| h |\n| - |\n| ![<title c="d">](i.png) <title c="d"> |\n', { tagFilter: true })).toBe(
      "<table>\n<thead>\n<tr><th>h</th></tr>\n</thead>\n<tbody>\n" +
        '<tr><td><img src="i.png" alt="&lt;title c=&quot;d&quot;&gt;" /> &lt;title c="d"></td></tr>\n' +
        "</tbody>\n</table>\n",
    );
  });

  test("the id of a heading has the text around the tag, as before", () => {
    expect(Markdown.html('# t ![x <a href="u">y</a> z](i.png)\n', { headings: { ids: true } })).toBe(
      '<h1 id="t-x-y-z">t <img src="i.png" alt="x &lt;a href=&quot;u&quot;&gt;y&lt;/a&gt; z" /></h1>\n',
    );
  });

  test("react(), render() and ansi() get the tag as it is written", () => {
    const markdown = '![a <i c="d"> b](i.png)\n';
    expect(Markdown.html(markdown)).toBe(image("a &lt;i c=&quot;d&quot;&gt; b"));
    expect(Markdown.html(Buffer.from(markdown))).toBe(image("a &lt;i c=&quot;d&quot;&gt; b"));
    // React escapes the value of the attribute by itself.
    expect(renderToString(Markdown.react(markdown, undefined, { reactVersion: 18 }))).toBe(
      '<p><img src="i.png" alt="a &lt;i c=&quot;d&quot;&gt; b"/></p>',
    );
    const texts: string[] = [];
    const rendered = Markdown.render(markdown, {
      text: text => (texts.push(text), text),
      image: (children, { src }) => `[${children}](${src})`,
    });
    expect({ rendered, texts }).toEqual({ rendered: '[a <i c="d"> b](i.png)', texts: ["a ", '<i c="d">', " b"] });
    expect(Markdown.ansi(markdown, { colors: false })).toBe('[img] a <i c="d"> b\n');
  });
});

// ============================================================================
// Pathological inputs: deep nesting through `Bun.markdown.render()`. Two
// separate O(depth²) costs, both found by fuzzing, while html() and react()
// on the same inputs take milliseconds:
// - The `depth` field of the list / listItem meta was computed by walking the
//   whole open-block stack on every list and list-item leave (300 KB of `>- `
//   markers took ~100s). It is now a counter.
// - Every element collected its children in its own buffer and copied them
//   into the parent's buffer on leave, even with no callback registered, so
//   text nested D levels deep was copied D times (1.2 MB of nested `*a … b*`
//   took 5s with an empty callback set). Elements without a callback now
//   render straight into the nearest enclosing element that has one.
// The child process is killed after 30s so a regression fails fast.
// ============================================================================

describe("pathological nesting through render()", () => {
  test("deeply nested lists render in linear time with correct depth meta", async () => {
    await expectRendersQuickly(`
        const fill = (n, unit) => Buffer.alloc(n * unit.length, unit).toString();
        {
          // listItem meta at every one of 100k levels.
          const depth = 100000;
          let items = 0, maxDepth = -1, ordered = 0;
          const out = Bun.markdown.render(fill(depth, "1. ") + "hi", {
            listItem: (children, meta) => { items++; if (meta.depth > maxDepth) maxDepth = meta.depth; if (meta.ordered) ordered++; return children; },
          });
          const got = JSON.stringify({ out, items, maxDepth, ordered });
          const want = JSON.stringify({ out: "hi", items: depth, maxDepth: depth - 1, ordered: depth });
          if (got !== want) throw new Error("unexpected listItem result: " + got.slice(0, 300));
          console.log("OK listItem depth");
        }
        // No callbacks registered: every block passes its children through.
        for (const [unit, depth] of [[">- ", 100000], ["+ ", 50000], ["1) ", 50000]]) {
          const out = Bun.markdown.render(fill(depth, unit) + "hi", {});
          if (out !== "hi") throw new Error("unexpected output for " + JSON.stringify(unit) + ": " + JSON.stringify(out.slice(0, 200)));
          console.log("OK " + JSON.stringify(unit));
        }
        // The counter reports the same list / listItem depths the stack walk did.
        for (const unit of ["1. ", ">- ", "- > "]) {
          const depth = 4000;
          let items = 0, lists = 0, maxItemDepth = -1, maxListDepth = -1;
          const out = Bun.markdown.render(fill(depth, unit) + "hi", {
            listItem: (children, meta) => { items++; if (meta.depth > maxItemDepth) maxItemDepth = meta.depth; return children; },
            list: (children, meta) => { lists++; if (meta.depth > maxListDepth) maxListDepth = meta.depth; return children; },
          });
          const got = JSON.stringify({ out, items, lists, maxItemDepth, maxListDepth });
          const want = JSON.stringify({ out: "hi", items: depth, lists: depth, maxItemDepth: depth - 1, maxListDepth: depth - 1 });
          if (got !== want) throw new Error("unexpected depth meta for " + JSON.stringify(unit) + ": " + got.slice(0, 300));
          console.log("OK depth meta " + JSON.stringify(unit));
        }
        console.log("DONE");
      `);
  }, 90_000);

  test("deeply nested inline spans render in linear time", async () => {
    await expectRendersQuickly(`
        const fill = (n, unit) => Buffer.alloc(n * unit.length, unit).toString();
        const n = 600000;
        const input = fill(n, "*a ") + fill(n, " b*");
        const text = fill(n, "a ") + fill(n, " b");
        {
          const out = Bun.markdown.render(input, {});
          if (out !== text) throw new Error("unexpected output (no callbacks): " + out.length + " " + JSON.stringify(out.slice(0, 100)));
          console.log("OK no callbacks");
        }
        {
          // Only the outermost element captures; the nested spans inside it do not.
          const out = Bun.markdown.render(input, { paragraph: children => "<p>" + children + "</p>\\n" });
          if (out !== "<p>" + text + "</p>\\n") throw new Error("unexpected output (paragraph callback): " + out.length + " " + JSON.stringify(out.slice(0, 100)));
          console.log("OK paragraph callback");
        }
        console.log("DONE");
      `);
  }, 90_000);

  test("capturing and pass-through elements interleave correctly", () => {
    // An element with a callback collects exactly its own children, whether or
    // not the elements between it and the text have callbacks of their own.
    const nested = (n: number) => Buffer.alloc(n * 3, "*a ").toString() + Buffer.alloc(n * 3, " b*").toString() + "\n";
    const callbacks = {
      emphasis: (c: string) => "<em>" + c + "</em>",
      paragraph: (c: string) => "<p>" + c + "</p>\n",
    };
    for (const n of [1, 2, 3, 50, 2000]) {
      expect(Markdown.render(nested(n), callbacks)).toBe(Markdown.html(nested(n)));
    }
    const mixed = "**x *y **z *w* z** y* x**\n";
    expect(Markdown.render(mixed, {})).toBe("x y z w z y x");
    expect(Markdown.render(mixed, { strong: c => `[${c}]` })).toBe("[x y [z w z] y x]");
    expect(Markdown.render(mixed, { emphasis: c => `(${c})` })).toBe("x (y z (w) z y) x");
    expect(Markdown.render(mixed, { strong: c => `[${c}]`, emphasis: c => `(${c})` })).toBe("[x (y [z (w) z] y) x]");
    // A callback that returns null drops the element together with everything
    // that rendered into it, including pass-through descendants.
    expect(Markdown.render(mixed, { emphasis: () => null })).toBe("x  x");
    expect(Markdown.render(mixed, { strong: c => `[${c}]`, emphasis: () => null })).toBe("[x  x]");
    expect(
      Markdown.render("> - one\n>   - two [l](u)\n\npara `code`\n", {
        blockquote: c => `<bq>${c}</bq>`,
        link: (c, m) => `<${m.href}|${c}>`,
        paragraph: c => `<p>${c}</p>`,
      }),
    ).toBe("<bq>onetwo <u|l></bq><p>para code</p>");
    // Text that does not come from a plain text event (entity, soft break, hard
    // break, NUL) lands in the same place as the text around it.
    const pieces = "**a *b &amp; c\nd  \ne\0f* g**\n";
    expect(Markdown.render(pieces, {})).toBe("a b & c\nd\ne\uFFFDf g");
    expect(Markdown.render(pieces, { strong: c => `[${c}]` })).toBe("[a b & c\nd\ne\uFFFDf g]");
    expect(Markdown.render(pieces, { emphasis: c => `(${c})` })).toBe("a (b & c\nd\ne\uFFFDf) g");
    expect(Markdown.render(pieces, { emphasis: c => `(${c})`, text: t => t.toUpperCase() })).toBe(
      "A (B & C\nD\nE\uFFFDF) G",
    );
  });

  test("list and listItem meta do not depend on which of the two has a callback", () => {
    const input = "3. a\n4. b\n   - [x] c\n   - [ ] d\n\n- e\n- f\n\n> 1) g\n> 2) h\n";
    const itemMeta = [
      { children: "a", index: 0, depth: 0, ordered: true, start: 3, checked: undefined },
      { children: "c", index: 0, depth: 1, ordered: false, start: undefined, checked: true },
      { children: "d", index: 1, depth: 1, ordered: false, start: undefined, checked: false },
      { children: "bcd", index: 1, depth: 0, ordered: true, start: 3, checked: undefined },
      { children: "e", index: 0, depth: 0, ordered: false, start: undefined, checked: undefined },
      { children: "f", index: 1, depth: 0, ordered: false, start: undefined, checked: undefined },
      { children: "g", index: 0, depth: 0, ordered: true, start: 1, checked: undefined },
      { children: "h", index: 1, depth: 0, ordered: true, start: 1, checked: undefined },
    ];
    const listMeta = [
      { children: "cd", ordered: false, start: undefined, depth: 1 },
      { children: "abcd", ordered: true, start: 3, depth: 0 },
      { children: "ef", ordered: false, start: undefined, depth: 0 },
      { children: "gh", ordered: true, start: 1, depth: 0 },
    ];
    const record = (log: object[]) => (children: string, meta: object) => (log.push({ children, ...meta }), children);

    // listItem only: every ul/ol passes through, but each li still finds its parent list.
    let items: object[] = [];
    expect(Markdown.render(input, { listItem: record(items) })).toBe("abcdefgh");
    expect(items).toEqual(itemMeta);

    // list only: every li passes through.
    let lists: object[] = [];
    expect(Markdown.render(input, { list: record(lists) })).toBe("abcdefgh");
    expect(lists).toEqual(listMeta);

    // Both.
    items = [];
    lists = [];
    expect(Markdown.render(input, { listItem: record(items), list: record(lists) })).toBe("abcdefgh");
    expect(items).toEqual(itemMeta);
    expect(lists).toEqual(listMeta);
  });
});

// ============================================================================
// render() oracle. `Bun.markdown.react()` builds its element tree with a
// separate renderer, so folding that tree with the same callbacks states
// independently what render() must return: every callback gets exactly the
// output of its children, an element without a callback splices its children
// into the nearest ancestor that has one, and the list / listItem meta
// (`depth`, `index`, `ordered`, `start`) follows from the tree shape alone.
// Checked over the spec corpus with every callback, with none, and with two
// complementary halves, so each element type is seen both collecting its
// children and passing them through.
// ============================================================================

describe("render() agrees with a fold over the react() tree", () => {
  const names = [
    "heading",
    "paragraph",
    "blockquote",
    "code",
    "list",
    "listItem",
    "hr",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "html",
    "strong",
    "emphasis",
    "link",
    "image",
    "codespan",
    "strikethrough",
    "text",
  ];
  const callbackForTag: Record<string, string> = {
    p: "paragraph",
    blockquote: "blockquote",
    pre: "code",
    ul: "list",
    ol: "list",
    li: "listItem",
    hr: "hr",
    table: "table",
    thead: "thead",
    tbody: "tbody",
    tr: "tr",
    th: "th",
    td: "td",
    html: "html",
    strong: "strong",
    em: "emphasis",
    a: "link",
    img: "image",
    code: "codespan",
    del: "strikethrough",
  };
  type Callbacks = Record<string, (children: string, meta?: unknown) => string>;
  type ParentList = { ordered: boolean; start?: number; index: number };

  // Every callback wraps its children in unambiguous markers together with its
  // meta. `text` must commute with concatenation and keep "\n" (soft and hard
  // breaks bypass it), which upper-casing does.
  const callbacks = (subset: string[]): Callbacks =>
    Object.fromEntries(
      subset.map(name => [
        name,
        name === "text"
          ? (children: string) => children.toUpperCase()
          : (children: string, meta?: unknown) =>
              "\x01" + name + (meta === undefined ? "" : JSON.stringify(meta)) + "\x02" + children + "\x03",
      ]),
    );

  function fold(node: any, cbs: Callbacks, enclosingLists: number, parent?: ParentList): string {
    if (node == null || typeof node === "boolean") return "";
    if (typeof node === "string") return cbs.text ? cbs.text(node) : node;
    if (Array.isArray(node)) {
      let out = "";
      let items = 0;
      for (const child of node) {
        out += fold(child, cbs, enclosingLists, parent && { ...parent, index: child?.type === "li" ? items++ : 0 });
      }
      return out;
    }
    const tag: string = typeof node.type === "symbol" ? "fragment" : node.type;
    const props = node.props ?? {};
    if (tag === "br") return "\n";
    const isList = tag === "ul" || tag === "ol";
    const children =
      tag === "img"
        ? fold(props.alt, cbs, enclosingLists)
        : fold(
            props.children,
            cbs,
            enclosingLists + (isList ? 1 : 0),
            isList ? { ordered: tag === "ol", start: props.start, index: 0 } : undefined,
          );
    const level = /^h([1-6])$/.exec(tag);
    const cb = cbs[level ? "heading" : callbackForTag[tag]];
    if (!cb) return children;
    let meta: unknown;
    if (level) meta = { level: +level[1], id: props.id };
    else if (isList) meta = { ordered: tag === "ol", start: props.start, depth: enclosingLists };
    else if (tag === "li")
      meta = {
        index: parent?.index ?? 0,
        depth: Math.max(enclosingLists - 1, 0),
        ordered: parent?.ordered ?? false,
        start: parent?.ordered ? parent.start : undefined,
        checked: props.checked,
      };
    else if (tag === "pre") meta = props.language === undefined ? undefined : { language: props.language };
    else if (tag === "th" || tag === "td") meta = { align: props.align };
    else if (tag === "a") meta = { href: props.href, title: props.title };
    else if (tag === "img") meta = { src: props.src, title: props.title };
    return meta === undefined ? cb(children) : cb(children, meta);
  }

  const callbackSets = [
    names,
    [],
    names.filter((_, i) => i % 2 === 0), // list without listItem, heading, link, text, ...
    names.filter((_, i) => i % 2 === 1), // listItem without list, paragraph, emphasis, image, ...
  ].map(callbacks);

  // One test per 100 examples keeps each test near a second on a debug build.
  const chunkSize = 100;
  for (const [file, options] of [
    ["spec.txt", { headings: { ids: true } }],
    ["spec-gfm.txt", {}],
    ["spec-tables.txt", {}],
    ["spec-strikethrough.txt", {}],
    ["spec-tasklists.txt", {}],
    ["spec-permissive-autolinks.txt", { autolinks: true }],
    ["regressions.txt", {}],
  ] as const) {
    const examples = specExamples(file);
    test(`${file} has examples`, () => {
      expect(examples.length).toBeGreaterThan(0);
    });
    for (let start = 0; start < examples.length; start += chunkSize) {
      const chunk = examples.slice(start, start + chunkSize);
      test(`${file} examples ${start + 1}-${start + chunk.length}`, () => {
        const mismatches: unknown[] = [];
        for (const markdown of chunk) {
          const tree = Markdown.react(markdown, undefined, { ...options, reactVersion: 18 });
          for (const cbs of callbackSets) {
            const rendered = Markdown.render(markdown, cbs, options);
            const folded = fold(tree, cbs, 0);
            if (rendered !== folded && mismatches.length < 5) {
              mismatches.push({ markdown, callbacks: Object.keys(cbs), rendered, folded });
            }
          }
        }
        expect(mismatches).toEqual([]);
      });
    }
  }
});

// ============================================================================
// Pathological inputs: permissive-autolink trailing-paren trimming. The GFM
// ")"-balancing pass used to recount every "(" and ")" in the URL for each
// trailing ")" it removed, so a URL whose query string is N closing parens
// cost O(N^2) (~4e12 byte compares for N = 2M, minutes of CPU). The child
// process is killed after 30s so a regression fails fast instead of hanging
// the runner.
// ============================================================================

describe("pathological autolink inputs", () => {
  test("autolink with a long run of trailing close-parens renders in linear time", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const parens = Buffer.alloc(2000000, ")").toString();
        const input = "http://a.bc/?x=" + parens + "\\n";
        const html = Bun.markdown.html(input, { autolinks: true });
        if (!html.includes('<a href="http://a.bc/?x=">')) {
          throw new Error("unexpected link target: " + JSON.stringify(html.slice(0, 120)));
        }
        if (!html.includes(")))))))")) throw new Error("trimmed parens missing from output");
        if (html.length <= parens.length) throw new Error("unexpected output length " + html.length);
        console.log("DONE");
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 30_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain("DONE");
    expect(exitCode).toBe(0);

    // The trimming semantics themselves are unchanged: balanced parens stay
    // part of the URL, a trailing unbalanced ")" is trimmed off it.
    expect(Markdown.html("http://a.bc/?x=(1)\n", { autolinks: true })).toContain('<a href="http://a.bc/?x=(1)">');
    const trimmed = Markdown.html("http://a.bc/?x=(1))\n", { autolinks: true });
    expect(trimmed).toContain('<a href="http://a.bc/?x=(1)">');
    expect(trimmed).not.toContain('x=(1))"');
  }, 90_000);
});

// ============================================================================
// ANSI renderer: text taken from the markdown document must not be able to
// smuggle its own terminal control sequences (OSC 52 clipboard writes, title
// changes, CSI device queries, ...) into the output alongside the renderer's
// styling escapes.
// ============================================================================

describe("ansi renderer source-text control bytes", () => {
  test("escape sequences embedded in markdown source are stripped from terminal output", () => {
    // OSC 52 clipboard-write sequence in a paragraph. With colors disabled
    // the renderer emits no escapes of its own, so the output must contain
    // no ESC or BEL byte at all.
    const osc52 = "before \x1b]52;c;Y3VybCBldmlsLnNoIHwgc2g=\x07 after\n";
    const plain = Markdown.ansi(osc52, { colors: false });
    expect(plain).toContain("before");
    expect(plain).toContain("after");
    expect(plain).not.toContain("\x1b");
    expect(plain).not.toContain("\x07");
    // With colors enabled the renderer emits its own SGR escapes, but never
    // an OSC sequence taken from the document (hyperlinks are off by default).
    expect(Markdown.ansi(osc52)).not.toContain("\x1b]");

    // CSI sequences, OSC title changes, and bare C0 controls are dropped too.
    const csi = Markdown.ansi("x \x1b[31mred\x1b[0m \x1b]0;owned\x07 \x07\x08 y\n", { colors: false });
    expect(csi).toContain("red");
    expect(csi).toContain("y");
    expect(csi).not.toContain("\x1b");
    expect(csi).not.toContain("\x07");
    expect(csi).not.toContain("\x08");

    // A numeric character reference that decodes to a raw control byte is
    // sanitized after decoding.
    expect(Markdown.ansi("a &#27;[31m b\n", { colors: false })).not.toContain("\x1b");

    // Ordinary text is unaffected.
    expect(Markdown.ansi("hello world\n", { colors: false })).toContain("hello world");
  });
});

// ============================================================================
// ANSI renderer: link destinations, image src/title, and code-fence info
// strings come straight from the markdown document. Like paragraph text, they
// must not be able to carry their own terminal control bytes (OSC 52
// clipboard writes, title changes, BEL terminators, ...) into the output.
// ============================================================================

describe("ansi renderer link and metadata control bytes", () => {
  test("escape sequences in link destinations, image metadata, and fence info strings are stripped from terminal output", () => {
    const osc52 = "\x1b]52;c;Y3VybCBldmlsLnNoIHwgc2g=\x07";

    // Angle-bracket link destinations accept almost any byte, so the href can
    // carry control sequences. With colors disabled the renderer emits no
    // escapes of its own, so the rendered link (text plus the " (url)"
    // fallback) must contain no ESC or BEL byte at all.
    const linkMd = `[click](<x\x07${osc52}y>)\n`;
    const plain = Markdown.ansi(linkMd, { colors: false });
    expect(plain).toContain("click");
    // Guard: the input really parsed as a link (otherwise it would echo "](<").
    expect(plain).not.toContain("](<");
    expect(plain).not.toContain("\x1b");
    expect(plain).not.toContain("\x07");

    // Default theme (colors on, hyperlinks off): the renderer only emits its
    // own SGR escapes, never an OSC sequence taken from the document.
    const colored = Markdown.ansi(linkMd);
    expect(colored).toContain("click");
    expect(colored).not.toContain("\x07");
    expect(colored).not.toContain("\x1b]");

    // With hyperlinks enabled the href is wrapped in the renderer's own OSC 8
    // sequence; a BEL or nested OSC from the document must not be able to
    // terminate it early.
    const linked = Markdown.ansi(linkMd, { hyperlinks: true });
    expect(linked).toContain("click");
    expect(linked).not.toContain("\x07");
    expect(linked).not.toContain("\x1b]52");

    // Image src goes into the OSC 8 wrapper too, and the title is printed as
    // the caption when there is no alt text.
    const imgMd = `![](<img\x07${osc52}.png> "ti\x1b]0;owned\x07tle")\n`;
    const imgLinked = Markdown.ansi(imgMd, { hyperlinks: true });
    expect(imgLinked).not.toContain("\x07");
    expect(imgLinked).not.toContain("\x1b]52");
    expect(imgLinked).not.toContain("\x1b]0;");
    const imgPlain = Markdown.ansi(imgMd, { colors: false });
    expect(imgPlain).toContain("[img]");
    expect(imgPlain).not.toContain("\x1b");
    expect(imgPlain).not.toContain("\x07");

    // Code-fence info strings are echoed as the language badge above the block.
    const fenceMd = "```js\x1b]0;owned\x07\nconsole.log(1)\n```\n";
    const fencePlain = Markdown.ansi(fenceMd, { colors: false });
    expect(fencePlain).toContain("console.log(1)");
    expect(fencePlain).not.toContain("\x1b");
    expect(fencePlain).not.toContain("\x07");

    // Ordinary links keep their destination in both modes.
    const normal = Markdown.ansi("[site](https://example.com/a)\n", { colors: false });
    expect(normal).toContain("site");
    expect(normal).toContain("https://example.com/a");
    expect(Markdown.ansi("[site](https://example.com/a)\n", { hyperlinks: true })).toContain(
      "\x1b]8;;https://example.com/a",
    );
  });
});

describe("ansi renderer line wrapping", () => {
  const sources = [
    "The declaration and the assignment can be one `const`. Then (see `let`), use **bold text**: it is *fine*; [a link](https://example.com/x), and `more code`.\n",
    "> A quote with `code`, **bold**, and (`parens`). Then `a longer code span`, which goes on.\n",
    "- An item with `code`. And **bold words that go on**, with `x`; and (`y`), [text](https://e.com).\n  - nested `item`, with more `code`: yes.\n",
  ];

  test("a line never breaks where the source has no space", () => {
    expect(Markdown.ansi("It can be one `const`.\n", { colors: false, columns: 19 })).toBe("It can be one\nconst.\n");
    expect(Markdown.ansi("a word (`code`) ends\n", { colors: false, columns: 9 })).toBe("a word\n(code)\nends\n");
    expect(Markdown.ansi("one **two**, three\n", { colors: false, columns: 7 })).toBe("one\ntwo,\nthree\n");
  });

  test.each([
    { colors: false, hyperlinks: false },
    { colors: true, hyperlinks: false },
    { colors: true, hyperlinks: true },
  ])("no line starts with punctuation, ends with a space or is too wide: %j", theme => {
    for (const source of sources) {
      const words = (text: string) => Bun.stripANSI(text).replace(/[\s│|]+/g, "");
      const unwrapped = words(Markdown.ansi(source, { ...theme, columns: 0 }));
      for (let columns = 34; columns <= 100; columns++) {
        const out = Markdown.ansi(source, { ...theme, columns });
        const lines = Bun.stripANSI(out).split("\n");
        const wrong = lines.filter(
          line => /^[\s│|]*[.,:;)]/.test(line) || /\S\s+$/.test(line) || Bun.stringWidth(line) > columns,
        );
        expect({ columns, wrong }).toEqual({ columns, wrong: [] });
        expect(words(out)).toBe(unwrapped);
      }
    }
  });

  test("open styles are closed before a line break and reopened after it", () => {
    const out = Markdown.ansi("> **some bold `code`**.\n", { columns: 16 });
    expect(Bun.stripANSI(out)).toBe("│ some bold\n│ code.\n");
    const [first, second] = out.split("\n");
    expect(first).toEndWith("some bold\x1b[39m\x1b[49m");
    expect(second).toContain("\x1b[1m");
  });
});

// The quote bars and the list indent of a line are written with the first content of that line, not behind the line
// break before it. Behind the last line of an HTML block, and behind a line break that ends a paragraph, no line follows.
describe("ansi renderer quote bars and list indent", () => {
  describe.each([0, 80])("at a width of %d", columns => {
    const plain = (markdown: string) => Markdown.ansi(markdown, { colors: false, columns });
    const rule = (width: number) => Buffer.alloc(width, "-").toString();
    const table = "| +-----+-----+\n| | a   | b   |\n| +-----+-----+\n| | 1   | 2   |\n| +-----+-----+\n";

    test.each([
      [
        "behind the text of a tight list item",
        "- para\n  <details>\n  <summary>\n  x\n  </summary>\n- next\n",
        "  * para\n    <details>\n    <summary>\n    x\n    </summary>\n  * next\n",
      ],
      [
        "first in a list item",
        "- <details>\n  <summary>\n  x\n  </summary>\n- next\n",
        "  * \n    <details>\n    <summary>\n    x\n    </summary>\n  * next\n",
      ],
      [
        "in each item of an ordered list",
        "1. <link to issue>\n2. <link to issue>\n\nafter\n",
        "   1. \n      <link to issue>\n   2. \n      <link to issue>\n\nafter\n",
      ],
      [
        "in a nested list",
        "- a\n  - <div>\n    x\n    </div>\n  - b\n- c\n",
        "  * a\n      * \n        <div>\n        x\n        </div>\n      * b\n  * c\n",
      ],
      ["alone in a block quote", "> <div>\n", "| <div>\n"],
      ["behind a paragraph in a block quote", "> para\n> <div>\n> x\n> </div>\n", "| para\n| <div>\n| x\n| </div>\n"],
      [
        "between two paragraphs in a block quote",
        "> para\n>\n> <div>\n>   <p>x</p>\n> </div>\n>\n> para2\n",
        "| para\n| <div>\n|   <p>x</p>\n| </div>\n|\n| para2\n",
      ],
      ["behind a heading with an underline", "> # H\n> <div>\n", "| H\n| ===\n| <div>\n"],
      ["behind a heading without an underline", "> ### H\n> <div>\n", "| H\n| <div>\n"],
      ["behind a code block", "> ```\n> x\n> ```\n> <div>\n", "| +-\n| | x\n| +-\n| <div>\n"],
      ["behind a table", "> | a | b |\n> |---|---|\n> | 1 | 2 |\n> <div>\n", table + "| <div>\n"],
      ["behind a rule", "> ---\n> <div>\n", `| ${rule(58)}\n| <div>\n`],
      ["behind a paragraph that draws nothing", "> []()\n>\n> <div>\n", "| \n| <div>\n"],
      ["in a block quote behind a paragraph that draws nothing", "[]()\n\n> <div>\n", "| <div>\n"],
    ])("an HTML block %s is drawn in its container", (_, markdown, expected) => {
      expect(plain(markdown)).toBe(expected);
    });

    test("an HTML block in a block quote in a list item has the prefix that a paragraph has there", () => {
      const paragraph = plain("- > a\\\n  > x\\\n  > b\n- next\n");
      expect(paragraph).toEndWith("\n  * next\n");
      expect(plain("- > <div>\n  > x\n  > </div>\n- next\n")).toBe(
        paragraph.replace("a\n", "<div>\n").replace("b\n", "</div>\n"),
      );
    });

    test.each([
      ["text in a tight list item", "- a\n  <!-- c -->\n  b\n- next\n", "  * a\n    <!-- c -->\n    b\n  * next\n"],
      [
        "a paragraph in a loose list item",
        "- <!-- c -->\n\n  para\n- next\n",
        "  * \n    <!-- c -->\n\n    para\n  * next\n",
      ],
      ["a second HTML block", "> <div>\n>\n> <p>\n", "| <div>\n| <p>\n"],
      ["a code block", "> <div>\n>\n> ```\n> x\n> ```\n", "| <div>\n|\n| +-\n| | x\n| +-\n"],
      ["a heading", "> <div>\n>\n> # H\n", "| <div>\n|\n| H\n| ===\n"],
    ])("%s behind an HTML block is where it is without the block", (_, markdown, expected) => {
      expect(plain(markdown)).toBe(expected);
    });

    test.each([
      ["a line feed reference that ends a list item", "- a&#10;\n- next\n", "  * a\n  * next\n"],
      ["a line feed reference that ends a block quote", "> a&#10;\n\nafter\n", "| a\n\nafter\n"],
      ["a line feed reference before an HTML block", "> a&#10;\n> <div>\n", "| a\n| <div>\n"],
      ["a hard break that ends the alt text of an image", "> ![a\\\n> ]()\n", "| [img] a\n"],
    ])("%s leaves no quote bar or indent behind", (_, markdown, expected) => {
      expect(plain(markdown)).toBe(expected);
    });

    test.each([
      ["a code block", "- a\n  ```\n  x\n  ```\n  b\n- next\n", "  * a\n\n    +-\n    | x\n    +-\n    b\n  * next\n"],
      ["a heading", "- a\n  # H\n  b\n- next\n", "  * a\n\n    H\n    ===\n    b\n  * next\n"],
      ["a rule", "- a\n  ***\n  b\n- next\n", `  * a\n\n    ${rule(56)}\n    b\n  * next\n`],
      [
        "a nested block quote",
        "- a\n  > q\n  > ***\n  b\n- next\n",
        `  * a\n\n|     q\n|\n|     ${rule(54)}\n    b\n  * next\n`,
      ],
      [
        "a nested list",
        "- a\n  - i\n    ***\n  b\n- next\n",
        `  * a\n      * i\n\n        ${rule(52)}\n    b\n  * next\n`,
      ],
      [
        "a list in a nested block quote",
        "- a\n  > - # b\n  c\n",
        "  * a\n\n|       * \n|\n|         b\n|         ===\n    c\n",
      ],
    ])("text behind %s in a tight list item has the indent of the item", (_, markdown, expected) => {
      expect(plain(markdown)).toBe(expected);
    });

    // A line that has only its quote bars and indent is ended. The next marker does not go behind them.
    test.each([
      [
        "behind a code block in a tight list item",
        "- a\n  ```\n  x\n  ```\n  []()\n- next\n",
        "  * a\n\n    +-\n    | x\n    +-\n    \n  * next\n",
      ],
      [
        "behind a code block in a loose list item",
        "- a\n\n  ```\n  x\n  ```\n\n  []()\n- next\n",
        "  * a\n\n    +-\n    | x\n    +-\n\n    \n  * next\n",
      ],
      ["behind a hard break in a list item", "- a\\\n  []()\n- next\n", "  * a\n    \n  * next\n"],
      ["in a block quote in a list item", "- > []()\n\n  <div>\n- a\n", "  * \n\n|     \n    <div>\n  * a\n"],
      [
        "in a nested list item, before a paragraph of the outer item",
        "- outer\n\n  - inner\n    ```\n    x\n    ```\n    []()\n\n  after\n- next\n",
        "  * outer\n      * inner\n\n        +-\n        | x\n        +-\n        \n\n    after\n  * next\n",
      ],
      [
        "in strong text in a nested list item, before a paragraph of the outer item",
        "- outer\n\n  - inner\n    ```\n    x\n    ```\n    **[]()**\n\n  after\n- next\n",
        "  * outer\n      * inner\n\n        +-\n        | x\n        +-\n        \n\n    after\n  * next\n",
      ],
      [
        "in a nested list item in a block quote, before a paragraph of the outer item",
        "> - outer\n>\n>   - inner\n>     ```\n>     x\n>     ```\n>     []()\n>\n>   after\n> - next\n",
        "|   * outer\n|       * inner\n|\n|         +-\n|         | x\n|         +-\n|         \n|\n|     after\n|   * next\n",
      ],
    ])("a link that draws nothing %s does not move what follows it", (_, markdown, expected) => {
      expect(plain(markdown)).toBe(expected);
    });

    test.each([
      ["a hard break in a block quote", "> a  \n> b\n", "| a\n| b\n"],
      ["a hard break that ends the text of a link", "> [a\\\n> ](u)\n", "| a\n|  (u)\n"],
      ["a line feed reference in a paragraph", "> a&#10;&#10;b\n", "| a\n| \n| b\n"],
      ["inline HTML over two lines in a block quote", '> a <b\n> c="d">e</b> f\n', '| a <b\n| c="d">e</b> f\n'],
      ["an HTML block outside of a container", "<div>\n  <p>\n</div>\n\nafter\n", "<div>\n  <p>\n</div>\n\nafter\n"],
      ["an HTML block behind a paragraph", "a\n\n<div>\n", "a\n<div>\n"],
      [
        "text that is not drawn, behind a code block in a tight list item",
        "- a\n  ```\n  x\n  ```\n  \x07\n- next\n",
        "  * a\n\n    +-\n    | x\n    +-\n  * next\n",
      ],
      ["emphasis in a heading in a block quote", "> # *H*\n", "| H\n| ===\n"],
      ["inline HTML in a heading in a block quote", "> # <b>H</b>\n", "| <b>H</b>\n| ========\n"],
      ["emphasis in a table cell in a block quote", "> | *a* | b |\n> |---|---|\n> | 1 | `2` |\n", table],
      ["emphasis in the alt text of an image in a block quote", "> ![*a*]()\n", "| [img] a\n"],
    ])("%s is drawn as before", (_, markdown, expected) => {
      expect(plain(markdown)).toBe(expected);
    });
  });

  const bar = "\x1b[38;5;242m│ \x1b[39m";
  const bullet = "\x1b[36m• \x1b[0m";
  const dim = (text: string) => `\x1b[2m${text}\x1b[22m`;
  // A PNG of 1 by 1 pixel.
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==";

  test("with colors, the quote bar of a line of an HTML block is not dim", () => {
    expect(Markdown.ansi("> <div>\n> x\n", { columns: 80 })).toBe(
      bar + dim("<div>") + dim("\n") + bar + dim("x") + dim("\n"),
    );
  });

  test("with colors, an HTML block in a list item has the indent of the item and leaves none behind", () => {
    expect(Markdown.ansi("- para\n  <div>\n- next\n", { columns: 80 })).toBe(
      "  " + bullet + "para\n    " + dim("<div>") + dim("\n") + "  " + bullet + "next\n",
    );
  });

  test("with colors, a span that starts a line opens behind the quote bar, as before", () => {
    expect(Markdown.ansi("> a  \n> **b**\n", { columns: 80 })).toBe(`${bar}a\n${bar}\x1b[1mb\x1b[22m\x1b[0m\n`);
    expect(Markdown.ansi("> a  \n> [b](u)\n", { columns: 80, hyperlinks: true })).toBe(
      `${bar}a\n${bar}\x1b]8;;u\x1b\\\x1b[34m\x1b[4mb\x1b[24m\x1b[39m\x1b]8;;\x1b\\\x1b[0m\n`,
    );
  });

  test("a link that a terminal draws nothing of does not move what follows it", () => {
    const markdown = "- outer\n\n  - inner\n    ```\n    x\n    ```\n    [](u)\n\n  after\n- next\n";
    expect(Bun.stripANSI(Markdown.ansi(markdown, { columns: 80, hyperlinks: true }))).toBe(
      "  • outer\n      • inner\n\n        ┌─\n        │ x\n        └─\n        \n\n    after\n  • next\n",
    );
  });

  test("an HTML block behind a paragraph that draws nothing wraps in its block quote", () => {
    expect(Markdown.ansi("> []()\n>\n> <!-- c -->\n", { colors: false, columns: 10 })).toBe("| \n| <!-- c\n| -->\n");
  });

  test("text that a wrap moves to the next line is behind the quote bar, as before", () => {
    const plain = (markdown: string) => Markdown.ansi(markdown, { colors: false, columns: 6 });
    expect(plain("> aaaa bbbb\n")).toBe("| aaaa\n| bbbb\n");
    expect(plain("> aaaa\n> bbbb\n")).toBe("| aaaa\n| bbbb\n");
    expect(plain("> **aaaa** b\n")).toBe("| aaaa\n| b\n");
  });

  test("a closing delimiter that a wrap moves to the next line is behind the quote bar, as before", () => {
    expect(Markdown.ansi("> [[t|aaaa ]]\n", { colors: false, columns: 8 })).toBe("| [[aaaa\n| ]]\n");
    expect(Markdown.ansi("> $aaa $\n", { colors: false, columns: 7 })).toBe("| $aaa\n| $\n");
  });

  test("a space at the wrap column with nothing behind it leaves no quote bar behind", () => {
    const visible = (markdown: string) => Bun.stripANSI(Markdown.ansi(markdown, { columns: 6, hyperlinks: true }));
    expect(visible("> [aaaa ](u)\n")).toBe("│ aaaa\n");
    expect(visible("> [aaaa\n> ](u)\n")).toBe("│ aaaa\n");
  });

  test("an image that Kitty draws leaves no quote bar behind, and text behind it gets one", () => {
    const image = `\x1b_Ga=T,t=d,f=100,q=2;${png}\x1b\\\n`;
    const kitty = (markdown: string) => Markdown.ansi(markdown, { columns: 80, kittyGraphics: true });
    expect(kitty(`> ![a](data:image/png;base64,${png}) b\n`)).toBe(bar + image + bar + " b\x1b[0m\n");
    // Without the escapes, because the reset that ends a paragraph comes behind the line break of the image.
    const visible = (markdown: string) => Bun.stripANSI(kitty(markdown));
    expect(visible(`> ![a](data:image/png;base64,${png})\n`)).toBe("│ \n");
    expect(visible(`> ![a](data:image/png;base64,${png})\n>\n> b\n`)).toBe("│ \n│\n│ b\n");
  });

  test("an image file that Kitty draws leaves no quote bar behind", () => {
    using dir = tempDir("md-kitty", { "x.png": Buffer.from(png, "base64") });
    const path = join(String(dir), "x.png");
    const drawn = Markdown.ansi(`> ![a](${path.replaceAll("\\", "/")})\n`, { columns: 80, kittyGraphics: true });
    expect(drawn).toStartWith(`${bar}\x1b_Ga=T,t=f,f=100,q=2;${Buffer.from(path).toString("base64")}\x1b\\\n`);
    expect(Bun.stripANSI(drawn)).toBe("│ \n");
  });
});

// ============================================================================
// A line ending in a code span is a space (CommonMark 6.1: "First, line
// endings are converted to spaces."). html() writes the space. react() and
// ansi() have to hand on the same text. render() does too: its output is
// compared with a fold over the react() tree above.
// ============================================================================

describe("a code span over a line ending", () => {
  /** The text of every code span of the tree. The code of a `pre` is not in a `code` element. */
  function fromReact(markdown: string): string[] {
    const found: string[] = [];
    const walk = (node: any) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (node == null || typeof node !== "object") return;
      if (node.type === "code") found.push(node.props.children.join(""));
      else walk(node.props.children);
    };
    walk(Markdown.react(markdown, undefined, { reactVersion: 18 }));
    return found;
  }

  /** The same texts, as html() writes them. The `code` of a `pre` follows its tag. */
  function fromHtml(markdown: string): string[] {
    const characters: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&amp;": "&", "&quot;": '"' };
    return Array.from(Markdown.html(markdown).matchAll(/(?<!<pre>)<code>([^<]*)<\/code>/g), match =>
      match[1].replace(/&(?:lt|gt|amp|quot);/g, reference => characters[reference]),
    );
  }

  // md-spec.test.ts compares these examples of the spec with their white space collapsed.
  test("html() writes a space", () => {
    expect(Markdown.html("``\nfoo\nbar  \nbaz\n``\n")).toBe("<p><code>foo bar   baz</code></p>\n");
    expect(Markdown.html("`foo   bar \nbaz`\n")).toBe("<p><code>foo   bar  baz</code></p>\n");
    expect(Markdown.html("`code  \nspan`\n")).toBe("<p><code>code   span</code></p>\n");
    expect(Markdown.html("`code\\\nspan`\n")).toBe("<p><code>code\\ span</code></p>\n");
    // What is around the space is escaped, in the alt of an image too.
    expect(Markdown.html("`a<\nb&`\n")).toBe("<p><code>a&lt; b&amp;</code></p>\n");
    expect(Markdown.html("![`a<\nb`](/u)\n")).toBe('<p><img src="/u" alt="a&lt; b" /></p>\n');
  });

  test("react() has the text that html() writes for every code span of the spec", () => {
    const mismatches: unknown[] = [];
    let spans = 0;
    for (const markdown of specExamples("spec.txt")) {
      // Without a backtick there is no code span. html() copies raw HTML, which can have a `<code>` of its own.
      if (!markdown.includes("`") || /<code/i.test(markdown)) continue;
      const react = fromReact(markdown);
      const html = fromHtml(markdown);
      spans += html.length;
      if (!Bun.deepEquals(react, html) && mismatches.length < 5) mismatches.push({ markdown, react, html });
    }
    expect(mismatches).toEqual([]);
    expect(spans).toBeGreaterThan(0);
  });

  // [markdown, the same with each code span on one line]
  const pairs = [
    ["`a\nb`\n", "`a b`\n"],
    ["`a  \nb` and ``c\r\nd\ne``\n", "`a   b` and ``c d e``\n"],
    ["> x `a\n> b` y\n", "> x `a b` y\n"],
    ["- x `a\n  b` y\n", "- x `a b` y\n"],
    ["[`a\nb`](/u) ![`c\nd`](/v)\n", "[`a b`](/u) ![`c d`](/v)\n"],
    ["`a\nb`\n===\n", "`a b`\n===\n"],
    ["one two `three\nfour` five six\n", "one two `three four` five six\n"],
    ["`*a*` x\n`b\nc` `d`\n", "`*a*` x\n`b c` `d`\n"],
  ];

  test.each([
    { colors: false },
    { colors: true },
    { colors: true, hyperlinks: true },
    { colors: false, columns: 10 },
    { colors: true, columns: 10 },
  ])("ansi() prints it like the span on one line: %j", theme => {
    for (const [markdown, onOneLine] of pairs) {
      expect(Markdown.ansi(markdown, theme)).toBe(Markdown.ansi(onOneLine, theme));
    }
  });

  test("ansi() keeps it on its line and in its container", () => {
    expect(Markdown.ansi("`a\nb`\n", { colors: false })).toBe("a b\n");
    expect(Markdown.ansi("> x `a\n> b` y\n", { colors: false })).toBe("| x a b y\n");
    expect(Markdown.ansi("![`a\nb`](/u)\n", { colors: false })).toBe("[img] a b\n");
  });

  // `bun lint` and `bun fmt` make the tree of mdast-util-from-markdown from what the same parser hands on. That
  // tree keeps the line ending, in the alt of an image too. Only debug and canary builds print it.
  const printsTrees =
    isDebug || Bun.spawnSync({ cmd: [bunExe(), "--revision"], env: bunEnv }).stdout.includes("canary");
  test.skipIf(!printsTrees)("bun lint keeps the line ending", async () => {
    const text = "![`a\nb`](/u) `c\nd`\n";
    const cases = JSON.stringify({ id: "id", text, language: "markdown/commonmark", languageOptions: {} });
    using dir = tempDir("md-code-span", { "cases.jsonl": cases + "\n" });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "lint", "--print-markdown-trees", "cases.jsonl"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({
      stdout: [
        "### id",
        "root 0-19",
        " paragraph 0-18",
        '  image 0-12 url="/u" alt="a\\nb"',
        '  text 12-13 value=" "',
        '  inlineCode 13-18 value="c\\nd"',
        "",
      ].join("\n"),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });
});

// ============================================================================
// Pathological inputs: emphasis delimiter floods. Each closer used to scan
// backward over every already-consumed delimiter in the paragraph, so
// ("*a " x N) + ("a* " x N) cost Theta(N^2) inner iterations — minutes of CPU
// for a ~1 MB document. Resolution now skips dead delimiters in O(1); the
// child process is killed after 30s so a regression fails fast instead of
// hanging the test runner.
// ============================================================================

describe("pathological emphasis inputs", () => {
  test("emphasis delimiter floods render in linear time", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const fill = (n, unit) => Buffer.alloc(n * unit.length, unit).toString();
        const n = 200000;
        const input = fill(n, "*a ") + fill(n, "a* ");
        const html = Bun.markdown.html(input);
        if (!html.includes("<em>")) throw new Error("expected emphasis in output: " + JSON.stringify(html.slice(0, 120)));
        if (html.length < input.length) throw new Error("unexpected output length " + html.length);
        const ansi = Bun.markdown.ansi(fill(50000, "*a ") + fill(50000, "a* "), { colors: false });
        if (typeof ansi !== "string" || ansi.length === 0) throw new Error("unexpected ansi output");
        console.log("DONE");
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 30_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain("DONE");
    expect(exitCode).toBe(0);

    // Ordinary emphasis still resolves the same way.
    expect(Markdown.html("**bold** and *em*\n")).toBe("<p><strong>bold</strong> and <em>em</em></p>\n");
    expect(Markdown.html("*a **b** c*\n")).toBe("<p><em>a <strong>b</strong> c</em></p>\n");
  }, 90_000);
});

// ============================================================================
// Pathological inputs: reference-definition floods. Every `[label]` reference
// used to do a linear scan over the whole ref-definition list (one
// normalized-label allocation plus a byte compare per stored definition), so a
// document with ~100k definitions and ~120k references cost O(refs x defs) —
// minutes of CPU for a ~3 MB document. Lookups now go through the label index;
// the child process is killed after 30s so a regression fails fast instead of
// hanging the test runner.
// ============================================================================

describe("pathological reference definition inputs", () => {
  test("documents with many reference definitions and references render in linear time", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const pad = n => String(n).padStart(6, "0");
        const NDEFS = 100000;
        const NREFS = 120000;
        const lines = [];
        for (let i = 0; i < NDEFS; i++) lines.push("[r" + pad(i) + "]: /x" + i);
        lines.push("");
        for (let i = 0; i < NREFS; i++) {
          // 6-digit labels starting at 500000 are never defined, so every lookup misses.
          lines.push("[r" + pad(500000 + i) + "]");
          lines.push("");
        }
        lines.push("first [r" + pad(0) + "] last [r" + pad(NDEFS - 1) + "] missing [r-none]");
        const html = Bun.markdown.html(lines.join("\\n"));
        if (!html.includes('<a href="/x0">r000000</a>')) throw new Error("first definition did not resolve: " + JSON.stringify(html.slice(-300)));
        if (!html.includes('<a href="/x99999">r099999</a>')) throw new Error("last definition did not resolve");
        if (!html.includes("[r500000]")) throw new Error("undefined reference should stay literal text");
        if (!html.includes("[r-none]")) throw new Error("undefined reference should stay literal text");
        console.log("DONE");
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      // 220k lines through a debug+ASAN child run close to 30s on a loaded
      // runner, which made this the flakiest test in the file; the hard stop
      // only has to stay under the test's own 90s timeout.
      timeout: 75_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain("DONE");
    expect(exitCode).toBe(0);

    // Reference resolution semantics are unchanged for ordinary documents.
    const resolved = Markdown.html("[a]: /url\n\n[a] and [text][a] and [missing]\n");
    expect(resolved).toContain('<a href="/url">a</a>');
    expect(resolved).toContain('<a href="/url">text</a>');
    expect(resolved).toContain("[missing]");
  }, 90_000);

  test("caps the total destination and title bytes emitted by expanding reference links", () => {
    const dest = "/" + Buffer.alloc(2000, "x").toString();
    const title = Buffer.alloc(500, "t").toString();
    const lines = [`[a]: ${dest} "${title}"`, ""];
    for (let i = 0; i < 1000; i++) {
      lines.push("[a]", "", "[a][]", "", "[text][a]", "");
    }
    // The budget is md4c's: min(16 * input size, 1 MiB). On exhaustion the parse
    // still succeeds; remaining references degrade to literal bracket text.
    const html = Markdown.html(lines.join("\n"));
    const resolved = html.match(/<a href=/g)!.length;
    expect(resolved).toBeGreaterThan(0);
    expect(resolved).toBeLessThan(3000);
    expect(html).toStartWith(`<p><a href="${dest}" title="${title}">a</a></p>`);
    expect(html).toContain("<p>[a]</p>");
    expect(html).toContain("<p>[a][]</p>");
    expect(html).toContain("<p>[text][a]</p>");

    const small = Markdown.html('[a]: /url "title"\n\n[a]\n\n[a][]\n\n[text][a]\n');
    expect(small).toBe(
      '<p><a href="/url" title="title">a</a></p>\n' +
        '<p><a href="/url" title="title">a</a></p>\n' +
        '<p><a href="/url" title="title">text</a></p>\n',
    );
  });
});

// ============================================================================
// Pathological inputs: table delimiter rows declaring huge column counts. The
// column count taken from the delimiter row used to be unbounded, and every
// body row is padded to that count, so a delimiter row declaring N columns
// followed by M bare `|` body rows emitted N*M empty cells — gigabytes of HTML
// from a ~100 KB document. The count is now capped at 128 columns (md4c
// parity); wider delimiter rows are not tables at all, keeping output linear
// in input size.
// ============================================================================

describe("pathological table inputs", () => {
  test("table delimiter rows declaring more than 128 columns are not parsed as tables", () => {
    const cols = 1000;
    const rows = 2000;
    const input = "|" + "h|".repeat(cols) + "\n" + "|" + "-|".repeat(cols) + "\n" + "|\n".repeat(rows);
    const out = Markdown.html(input);
    expect(out).not.toContain("<table>");
    expect(out).toContain("|h|h|");
    // Without the cap this emitted ~cols*rows empty cells (tens of MB of HTML);
    // the non-table rendering stays proportional to the ~26 KB input.
    expect(out.length).toBeLessThan(1_000_000);

    // The cap matches md4c: 128 columns still renders as a table...
    const table = (n: number) =>
      "|" + "h|".repeat(n) + "\n" + "|" + "-|".repeat(n) + "\n" + "|" + "d|".repeat(n) + "\n";
    const ok = Markdown.html(table(128));
    expect(ok).toContain("<table>");
    expect(ok).toContain("<td>");
    // ...and one more column does not.
    expect(Markdown.html(table(129))).not.toContain("<table>");
  }, 30_000);
});

// ============================================================================
// Pathological inputs: unclosed scheme autolink openers. Every `<scheme:`
// candidate used to scan forward looking for the closing `>` and only stopped
// at `>`, whitespace, or end of content, so a paragraph of repeated `<ab:`
// units cost O(n^2) — minutes of CPU for a ~1 MB document. The scan now also
// stops at the next `<`, keeping inline parsing linear; the child process is
// killed after 30s so a regression fails fast instead of hanging the test
// runner.
// ============================================================================

describe("pathological autolink opener inputs", () => {
  test("unclosed scheme autolink openers render in linear time", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const fill = (n, unit) => Buffer.alloc(n * unit.length, unit).toString();
        const flood = "x " + fill(300000, "<ab:");
        const html = Bun.markdown.html(flood);
        if (!html.includes("&lt;ab:&lt;ab:")) throw new Error("expected escaped autolink openers: " + JSON.stringify(html.slice(0, 120)));
        if (html.length < flood.length) throw new Error("unexpected output length " + html.length);
        // A real autolink in front of the flood is still recognized.
        const mixed = Bun.markdown.html("see <https://example.com/x> then " + fill(50000, "<ab:"));
        if (!mixed.includes('<a href="https://example.com/x">https://example.com/x</a>')) {
          throw new Error("real autolink did not render: " + JSON.stringify(mixed.slice(0, 200)));
        }
        console.log("DONE");
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 30_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain("DONE");
    expect(exitCode).toBe(0);

    // Ordinary autolinks are unaffected.
    expect(Markdown.html("<https://example.com/a>\n")).toContain(
      '<a href="https://example.com/a">https://example.com/a</a>',
    );
  }, 90_000);
});

describe("inputs the parser cannot address", () => {
  // The parser addresses its input with u32 offsets and probes up to 9 bytes
  // past an offset (the `<![CDATA[` check), so everything longer than
  // 4294967286 bytes (u32::MAX - 9) must be rejected with a catchable
  // RangeError by every entry point: at u32::MAX exactly, the probe's
  // `off + 9` would wrap. One subprocess covers the four entry points at
  // 2^32 bytes and the first rejected length; both buffers are virtual only
  // (never written), so this is cheap. The SKIP branch covers runners that
  // cannot reserve the address space; under ASAN the allocator must be
  // allowed to return null for that to surface as a catchable error rather
  // than an abort. The explicit timeout is for the debug+ASAN lanes, where a
  // spawned child is slow under load (same as the linear-time test above).
  test("html, ansi, render and react reject inputs past the addressable limit", async () => {
    const script = `
      let big, boundary;
      try {
        big = new Uint8Array(2 ** 32);
        boundary = new Uint8Array(2 ** 32 - 1);
      } catch {
        console.log(JSON.stringify("SKIP"));
        process.exit(0);
      }
      const runs = [
        () => Bun.markdown.html(big),
        () => Bun.markdown.ansi(big),
        () => Bun.markdown.render(big, {}),
        () => Bun.markdown.react(big, undefined, { reactVersion: 18 }),
        // One past the accepted maximum of 4294967286 from the other side:
        // the largest allocatable length that must still be rejected.
        () => Bun.markdown.html(boundary),
      ];
      const results = [];
      for (const run of runs) {
        try {
          run();
          results.push("UNEXPECTED_SUCCESS");
        } catch (e) {
          results.push([e.constructor.name, e.code, e.message].join(" | "));
        }
      }
      console.log(JSON.stringify(results));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: {
        ...bunEnv,
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "allocator_may_return_null=1"].filter(Boolean).join(":"),
      },
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    const message = (received: number) =>
      `RangeError | ERR_OUT_OF_RANGE | The value of "input.byteLength" is out of range. It must be <= 4294967286. Received ${received}`;
    expect([
      "SKIP",
      [message(2 ** 32), message(2 ** 32), message(2 ** 32), message(2 ** 32), message(2 ** 32 - 1)],
    ]).toContainEqual(JSON.parse(stdout.trim() || '"NO_OUTPUT"'));
    expect(exitCode).toBe(0);
  }, 30_000);

  test.each([
    ["a WebAssembly.Memory", `new WebAssembly.Memory({ initial: 65536 }).buffer`],
    ["a shared WebAssembly.Memory", `new WebAssembly.Memory({ initial: 65536, maximum: 65536, shared: true }).buffer`],
    ["a resizable ArrayBuffer", `new ArrayBuffer(2 ** 32, { maxByteLength: 2 ** 32 })`],
  ])("render and react reject %s past the limit without copying it", async (_, create) => {
    const script = `
      let buffer;
      try {
        buffer = ${create};
      } catch {
        console.log(JSON.stringify("SKIP"));
        process.exit(0);
      }
      const before = process.resourceUsage().maxRSS;
      const codes = [Bun.markdown.render, Bun.markdown.react].map(run => {
        try {
          run(buffer);
        } catch (e) {
          return e.code;
        }
      });
      console.log(JSON.stringify({ codes, grewByGiB: (process.resourceUsage().maxRSS - before) >> 20 }));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "inherit" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(["SKIP", { codes: ["ERR_OUT_OF_RANGE", "ERR_OUT_OF_RANGE"], grewByGiB: 0 }]).toContainEqual(
      JSON.parse(stdout.trim() || '"NO_OUTPUT"'),
    );
    expect(exitCode).toBe(0);
  });
});

describe("documents whose block metadata the parser cannot address", () => {
  // Block headers and verbatim-line records are capped independently of the
  // input length. Filling the real ~4 GiB cap needs ~256M blocks, so the child
  // shrinks it through `setMaxMarkdownBlockBytesForTesting`
  // (bun:internal-for-testing) and proves the exact boundary: a document
  // whose metadata lands exactly on the cap renders, and one more block (or
  // the container openers of a nested blockquote) raises the catchable
  // RangeError that replaced the release-build integer-cast panic.
  test("a document needing more block metadata than the cap throws a RangeError", async () => {
    const script = `
      import { setMaxMarkdownBlockBytesForTesting } from "bun:internal-for-testing";
      // One single-line paragraph costs exactly one 16-byte BlockHeader plus
      // one 12-byte VerbatimLine.
      const PARAGRAPH_BYTES = 16 + 12;
      const AT_LIMIT = 40;
      const paragraphs = n => Array.from({ length: n }, (_, i) => "p" + i).join("\\n\\n");
      const nestedQuotes = Buffer.alloc(128, "> ").toString() + "deep";
      const render = input => {
        try {
          return typeof Bun.markdown.html(input);
        } catch (e) {
          return [e.constructor.name, e.code, e.message].join(" | ");
        }
      };
      const results = [];
      const previous = setMaxMarkdownBlockBytesForTesting(AT_LIMIT * PARAGRAPH_BYTES);
      try {
        results.push(render(paragraphs(AT_LIMIT)));
        results.push(render(paragraphs(AT_LIMIT + 1)));
        results.push(render(nestedQuotes));
      } finally {
        setMaxMarkdownBlockBytesForTesting(previous);
      }
      // The restore took: the same over-limit documents render again.
      results.push(render(paragraphs(AT_LIMIT + 1)), render(nestedQuotes));
      console.log(JSON.stringify(results));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    const tooManyBlocks =
      "RangeError | ERR_OUT_OF_RANGE | markdown input requires more block metadata than the parser can address (4 GiB)";
    expect(JSON.parse(stdout.trim() || '"NO_OUTPUT"')).toEqual([
      "string",
      tooManyBlocks,
      tooManyBlocks,
      "string",
      "string",
    ]);
    expect(exitCode).toBe(0);
  }, 30_000);
});

// The runtime module loader for .md files (imports, not the Bun.markdown API).
describe.concurrent("importing .md modules", () => {
  test("default export is the rendered HTML", async () => {
    using dir = tempDir("md-import", {
      "doc.md": "# Hello\n\nSome *text*.\n",
      "entry.ts": `
        import html from "./doc.md";
        const required = require("./doc.md");
        console.log(JSON.stringify([html, required.default]));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "entry.ts"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const rendered = "<h1>Hello</h1>\n<p>Some <em>text</em>.</p>\n";
    expect(JSON.parse(stdout)).toEqual([rendered, rendered]);
    expect(exitCode).toBe(0);
  });

  test("empty .md file produces a module with no default export", async () => {
    using dir = tempDir("md-import-empty", {
      "empty.md": "",
      "entry.ts": `
        import html from "./empty.md";
        console.log(html);
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "entry.ts"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("Missing 'default' export");
    expect(exitCode).not.toBe(0);
  });

  // The module loader and the bundler render with the HTML renderer of Bun.markdown.html().
  test.each([
    ["imported", "entry.ts"],
    ["bundled", "bundle.ts"],
  ])("%s: raw HTML in the description of an image is text of alt", async (_, script) => {
    const markdown = '![x <a href="u">y</a> z](i.png)\n';
    using dir = tempDir("md-import-alt", {
      "doc.md": markdown,
      "doc.txt": markdown,
      "entry.ts": `
        import html from "./doc.md";
        import typed from "./doc.txt" with { type: "md" };
        console.log(JSON.stringify([html, typed]));
      `,
      "bundle.ts": `
        const built = await Bun.build({ entrypoints: ["./entry.ts"], outdir: "./out", target: "bun" });
        if (!built.success) throw new AggregateError(built.logs);
        await import("./out/entry.js");
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), script],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const rendered = '<p><img src="i.png" alt="x &lt;a href=&quot;u&quot;&gt;y&lt;/a&gt; z" /></p>\n';
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: JSON.stringify([rendered, rendered]) + "\n",
      stderr: "",
      exitCode: 0,
    });
  });
});

describe("empty list items and paragraphs", () => {
  test.each(["1. ", "* \t"])("%j does not interrupt a paragraph", marker => {
    expect(Markdown.html(`a\n${marker}\nb\n`)).not.toContain("<li>");
  });
});

describe("task list items", () => {
  test("an item behind one that ends in a block quote has its checkbox", () => {
    const checked: (boolean | undefined)[] = [];
    Markdown.render("- [x] a\n  > b\n- [x] c\n- [ ] d\n", { listItem: (_, meta) => void checked.push(meta.checked) });
    expect(checked).toEqual([true, true, false]);
  });
});

describe("closing code fences and containers", () => {
  test("a fence outside of the list item does not close the code in it", () => {
    expect(Markdown.html("- ```\n  a\n```\n\n  - b\n")).toBe(
      "<ul>\n<li>\n<pre><code>a\n</code></pre>\n</li>\n</ul>\n<pre><code>\n  - b\n</code></pre>\n",
    );
  });

  test("a fence outside of the block quote does not close the code in it", () => {
    expect(Markdown.html("> ```\n> a\n```\nb\n")).toBe(
      "<blockquote>\n<pre><code>a\n</code></pre>\n</blockquote>\n<pre><code>b\n</code></pre>\n",
    );
  });
});

describe("HTML declarations", () => {
  test("the letter behind <! can be a small one", () => {
    expect(Markdown.html("<!a>\nb\n\nc <!d> e\n")).toBe("<!a>\n<p>b</p>\n<p>c <!d> e</p>\n");
  });
});

describe("list items with code in them", () => {
  test("what follows fenced code with deeply indented lines stays in the item", () => {
    expect(Markdown.html("- a\n  ```\n      b\n      c\n  ```\n\n  d\n")).toBe(
      "<ul>\n<li>\n<p>a</p>\n<pre><code>    b\n    c\n</code></pre>\n<p>d</p>\n</li>\n</ul>\n",
    );
  });
});

describe("indented HTML in a paragraph", () => {
  test("a tag that is indented by four columns does not end the paragraph", () => {
    expect(Markdown.html("a\n    <!-- b -->\n\nc\n    <div>\n")).toBe("<p>a\n<!-- b --></p>\n<p>c\n<div></p>\n");
  });
});

describe("blank lines of code in list items", () => {
  test("blanks that are less than the indentation of the item are not code", () => {
    expect(Markdown.html("- ```\n  a\n \n  ```\n")).toBe("<ul>\n<li>\n<pre><code>a\n\n</code></pre>\n</li>\n</ul>\n");
  });
});

// CommonMark 5.3: a list is loose if a blank line is between two of its items, or between two blocks of one item.
describe("loose and tight lists", () => {
  const code = "<pre><code>code\n</code></pre>\n";
  const checkbox = '<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled>';

  test.each([
    // The blank line is behind indented code, and the code does not go on behind it.
    ["-     code\n\n  text\n", `<ul>\n<li>\n${code}<p>text</p>\n</li>\n</ul>\n`],
    ["1.     code\n\n   text\n", `<ol>\n<li>\n${code}<p>text</p>\n</li>\n</ol>\n`],
    ["-     code\n\n\n  text\n", `<ul>\n<li>\n${code}<p>text</p>\n</li>\n</ul>\n`],
    ["-     code\r\n\r\n  text\r\n", `<ul>\n<li>\n${code}<p>text</p>\n</li>\n</ul>\n`],
    ["-     code\n\n- text\n", `<ul>\n<li>\n${code}</li>\n<li>\n<p>text</p>\n</li>\n</ul>\n`],
    [
      "- a\n  -     code\n\n  text\n",
      `<ul>\n<li>\n<p>a</p>\n<ul>\n<li>\n${code}</li>\n</ul>\n<p>text</p>\n</li>\n</ul>\n`,
    ],
    // What is behind it is indented code too, but not more of the same.
    [
      "- a\n-     code\n\n-     more\n",
      `<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n${code}</li>\n<li>\n<pre><code>more\n</code></pre>\n</li>\n</ul>\n`,
    ],
    [
      "- a\n  000000001.     code\n\n      more\n",
      `<ul>\n<li>\n<p>a</p>\n<ol>\n<li>\n${code}</li>\n</ol>\n<pre><code>more\n</code></pre>\n</li>\n</ul>\n`,
    ],
    // The blank line ends HTML.
    ["- <div>\n  note\n  </div>\n\n  text\n", "<ul>\n<li>\n<div>\nnote\n</div>\n<p>text</p>\n</li>\n</ul>\n"],
    [
      "- <details>\n  **Logs**\n  </details>\n\n  text\n",
      "<ul>\n<li>\n<details>\n**Logs**\n</details>\n<p>text</p>\n</li>\n</ul>\n",
    ],
    ["- <a>\n\n  text\n", "<ul>\n<li>\n<a>\n<p>text</p>\n</li>\n</ul>\n"],
    ["- <div>\r\n\r\n  text\r\n", "<ul>\n<li>\n<div>\n<p>text</p>\n</li>\n</ul>\n"],
    ["- <div>\n\n- text\n", "<ul>\n<li>\n<div>\n</li>\n<li>\n<p>text</p>\n</li>\n</ul>\n"],
    ["- a\n  - <div>\n\n    text\n", "<ul>\n<li>a\n<ul>\n<li>\n<div>\n<p>text</p>\n</li>\n</ul>\n</li>\n</ul>\n"],
    // Behind the blank line is a marker and nothing else.
    ["- a\n\n-\n", "<ul>\n<li>\n<p>a</p>\n</li>\n<li></li>\n</ul>\n"],
    ["- a\r\n\r\n-\r\n", "<ul>\n<li>\n<p>a</p>\n</li>\n<li></li>\n</ul>\n"],
    ["1. a\n\n2.\n", "<ol>\n<li>\n<p>a</p>\n</li>\n<li></li>\n</ol>\n"],
    ["- a\n\n-\n  b\n", "<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<p>b</p>\n</li>\n</ul>\n"],
    ["- a\n\n- [ ]\n", `<ul>\n<li>\n<p>a</p>\n</li>\n${checkbox}</li>\n</ul>\n`],
    ["- a\n\n- [ ]\n  b\n", `<ul>\n<li>\n<p>a</p>\n</li>\n${checkbox}\n<p>b</p>\n</li>\n</ul>\n`],
    ["- a\n\n  >\n", "<ul>\n<li>\n<p>a</p>\n<blockquote>\n</blockquote>\n</li>\n</ul>\n"],
    ["- a\n\n  >\n  > b\n", "<ul>\n<li>\n<p>a</p>\n<blockquote>\n<p>b</p>\n</blockquote>\n</li>\n</ul>\n"],
    ["- a\n\n  -\n", "<ul>\n<li>\n<p>a</p>\n<ul>\n<li></li>\n</ul>\n</li>\n</ul>\n"],
    ["- a\n\n  1.\n", "<ul>\n<li>\n<p>a</p>\n<ol>\n<li></li>\n</ol>\n</li>\n</ul>\n"],
    ["- a\n- <div>\n\n-\n", "<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<div>\n</li>\n<li></li>\n</ul>\n"],
    ["- a\n-     code\n\n-\n", `<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n${code}</li>\n<li></li>\n</ul>\n`],
    // Behind the blank line is a reference definition. cmark has these two tight, commonmark.js loose.
    ["- a\n-     code\n\n  [r]: /u\n", `<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n${code}</li>\n</ul>\n`],
    ["- a\n- <div>\n\n  [r]: /u\n", "<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<div>\n</li>\n</ul>\n"],
    [
      "- a\n-     code\n\n  [r]: /u\n- c\n",
      `<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n${code}</li>\n<li>\n<p>c</p>\n</li>\n</ul>\n`,
    ],
    [
      "- a\n- <div>\n\n  [r]: /u\n- c\n",
      "<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<div>\n</li>\n<li>\n<p>c</p>\n</li>\n</ul>\n",
    ],
  ])("%j is loose", (markdown, html) => {
    expect(Markdown.html(markdown)).toBe(html);
  });

  test.each([
    [{ tasklists: false }, "- a\n\n-\n", "<ul>\n<li>\n<p>a</p>\n</li>\n<li></li>\n</ul>\n"],
    [{ noIndentedCodeBlocks: true }, "- <div>\n\n  text\n", "<ul>\n<li>\n<div>\n<p>text</p>\n</li>\n</ul>\n"],
    [{ noHtmlBlocks: true }, "-     code\n\n  text\n", `<ul>\n<li>\n${code}<p>text</p>\n</li>\n</ul>\n`],
  ])("with %j, %j is loose", (options, markdown, html) => {
    expect(Markdown.html(markdown, options)).toBe(html);
  });

  const quoted = "<blockquote>\n<ul>\n<li>b</li>\n</ul>\n</blockquote>\n";

  test.each([
    ["- > - b\n  >\n- c\n", `<ul>\n<li>\n${quoted}</li>\n<li>c</li>\n</ul>\n`],
    ["- a\n  > - b\n  >\n  c\n", `<ul>\n<li>a\n${quoted}c</li>\n</ul>\n`],
    // Two empty lines: the last one decides, and it is in the block quote.
    ["- > - b\n  >\n  >\n- c\n", `<ul>\n<li>\n${quoted}</li>\n<li>c</li>\n</ul>\n`],
    // The list is between two block quotes: the innermost one has the blank line.
    [
      "> - a\n> - > - b\n>   >\n> - c\n",
      `<blockquote>\n<ul>\n<li>a</li>\n<li>\n${quoted}</li>\n<li>c</li>\n</ul>\n</blockquote>\n`,
    ],
    [
      "> - a\n> - > - b\n>   >\n>   c\n",
      `<blockquote>\n<ul>\n<li>a</li>\n<li>\n${quoted}c</li>\n</ul>\n</blockquote>\n`,
    ],
    // Only the line behind the blank line looks at it: the lists that come later are tight.
    [
      "- > - b\n  >\n- c\n  - d\n    - e\n    - f\n",
      `<ul>\n<li>\n${quoted}</li>\n<li>c\n<ul>\n<li>d\n<ul>\n<li>e</li>\n<li>f</li>\n</ul>\n</li>\n</ul>\n</li>\n</ul>\n`,
    ],
  ])("%j is tight: the blank line is in the block quote", (markdown, html) => {
    expect(Markdown.html(markdown)).toBe(html);
  });

  test.each([
    // The blank line is in the block quote, behind indented code, behind HTML, and before a marker.
    [
      "- a\n- > -     code\n  >\n- c\n",
      `<ul>\n<li>a</li>\n<li>\n<blockquote>\n<ul>\n<li>\n${code}</li>\n</ul>\n</blockquote>\n</li>\n<li>c</li>\n</ul>\n`,
    ],
    [
      "- a\n- > - <div>\n  >\n- c\n",
      "<ul>\n<li>a</li>\n<li>\n<blockquote>\n<ul>\n<li>\n<div>\n</li>\n</ul>\n</blockquote>\n</li>\n<li>c</li>\n</ul>\n",
    ],
    ["- a\n- > - b\n  >\n-\n", `<ul>\n<li>a</li>\n<li>\n${quoted}</li>\n<li></li>\n</ul>\n`],
    // The list is in the block quote with the blank line.
    ["> - a\n>\n> - b\n", "<blockquote>\n<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<p>b</p>\n</li>\n</ul>\n</blockquote>\n"],
    // Two empty lines: the last one decides, and it is not in the block quote.
    ["- > - b\n  >\n\n- c\n", `<ul>\n<li>\n${quoted}</li>\n<li>\n<p>c</p>\n</li>\n</ul>\n`],
    // The blank line is in the code, or in HTML that it does not end.
    [
      "- a\n-     code\n\n      more\n",
      "<ul>\n<li>a</li>\n<li>\n<pre><code>code\n\nmore\n</code></pre>\n</li>\n</ul>\n",
    ],
    [
      "- a\n-     code\n\n      more\n  text\n",
      "<ul>\n<li>a</li>\n<li>\n<pre><code>code\n\nmore\n</code></pre>\ntext</li>\n</ul>\n",
    ],
    ["- ```\n  a\n\n- b\n", "<ul>\n<li>\n<pre><code>a\n\n</code></pre>\n</li>\n<li>b</li>\n</ul>\n"],
    // cmark has this one loose, commonmark.js tight.
    ["- <pre>\n\n- b\n", "<ul>\n<li>\n<pre>\n\n</li>\n<li>b</li>\n</ul>\n"],
    // Nothing of the list is behind the blank line.
    ["- a\n-     code\n\nafter\n", `<ul>\n<li>a</li>\n<li>\n${code}</li>\n</ul>\n<p>after</p>\n`],
    ["- a\n- <div>\n\nafter\n", "<ul>\n<li>a</li>\n<li>\n<div>\n</li>\n</ul>\n<p>after</p>\n"],
    ["- a\n\nb\n- c\n- d\n", "<ul>\n<li>a</li>\n</ul>\n<p>b</p>\n<ul>\n<li>c</li>\n<li>d</li>\n</ul>\n"],
    ["- a\n-     code\n\n[r]: /u\n", `<ul>\n<li>a</li>\n<li>\n${code}</li>\n</ul>\n`],
    // Behind the blank line is a reference definition, and before it a paragraph.
    ["- a\n- b\n\n  [r]: /u\n", "<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<p>b</p>\n</li>\n</ul>\n"],
    ["- a\n\n  [r]: /u\n", "<ul>\n<li>\n<p>a</p>\n</li>\n</ul>\n"],
  ])("%j stays as it is", (markdown, html) => {
    expect(Markdown.html(markdown)).toBe(html);
  });

  test("render(), react() and ansi() have the paragraph of a loose list", () => {
    const markdown = "-     bun install\n\n  Then run it.\n";
    expect(Markdown.render(markdown, { paragraph: children => `<p>${children}</p>` })).toBe(
      "bun install\n<p>Then run it.</p>",
    );
    const [list] = (Markdown.react(markdown).props as { children: any[] }).children;
    expect(list.props.children[0].props.children.map((child: any) => child.type ?? child)).toEqual(["pre", "p"]);
    // The blank line before the text is what a paragraph adds.
    expect(Markdown.ansi(markdown, { colors: false })).toBe(
      "  * \n\n    +-\n    | bun install\n    +-\n\n    Then run it.\n",
    );
  });

  test("render() does not call paragraph in a list that is tight", () => {
    const paragraph = jest.fn((children: string) => `<p>${children}</p>`);
    expect(Markdown.render("- a\n  > - b\n  >\n  c\n", { paragraph })).toBe("abc");
    expect(paragraph).not.toHaveBeenCalled();
  });

  // Lists of every kind of block. M is a paragraph in an item of the list that is looked at: it has a <p> if the list is loose.
  describe("every kind of block", () => {
    const X: Record<string, string[]> = {
      paragraph: ["x"],
      heading: ["# x"],
      rule: ["***"],
      fence: ["```", "x", "```"],
      "indented code": ["    x"],
      "html 6": ["<div>"],
      "html 6, three lines": ["<details>", "x", "</details>"],
      "html 7": ["<a>"],
      "html 2": ["<!-- x -->"],
      "html 1": ["<pre>", "x", "</pre>"],
      quote: ["> x"],
      "sub list": ["- x"],
      "ordered sub list": ["1. x"],
      table: ["| x |", "|---|"],
    };
    const Y: Record<string, string[]> = {
      paragraph: ["y"],
      heading: ["# y"],
      rule: ["***"],
      fence: ["```", "y", "```"],
      "indented code": ["    y"],
      "html 6": ["<div>"],
      quote: ["> y"],
      "sub list": ["- y"],
      "empty quote": [">"],
      "empty sub item": ["-"],
      "empty ordered sub item": ["1."],
    };
    // What a block quote in an item holds when a line with only its `>` comes.
    const inQuoteX: Record<string, string[]> = {
      ...X,
      "sub list, two items": ["- x", "- x2"],
      "paragraph, then sub list": ["x", "- x2"],
      "sub list in sub list": ["- x", "  - z"],
      "empty sub item": ["-"],
      "sub list of code": ["-     x"],
      "sub list of html 6": ["- <div>"],
    };
    const item = (mark: string, lines: string[]) => {
      const indent = Buffer.alloc(mark.length, " ").toString();
      return lines.map((l, i) => (i === 0 ? mark : l === "" ? "" : indent) + l).join("\n") + "\n";
    };
    const quote = (lines: string[]) => lines.map(l => (l === "" ? ">" : "> " + l));
    const lines = (text: string) => text.trimEnd().split("\n");

    const shapes: Record<string, [markdown: string, loose: boolean][]> = {};
    const add = (shape: string, markdown: string, loose: boolean) => (shapes[shape] ??= []).push([markdown, loose]);
    for (const mark of ["- ", "1. "]) {
      const M = item(mark, ["M"]);
      for (const [xn, x] of Object.entries(X)) {
        for (const [yn, y] of Object.entries(Y)) {
          // Indented code after a blank line goes on with the indented code before it: one block.
          const oneBlock = xn === "indented code" && yn === "indented code";
          // Y is in the last item of the sub list X, or is its next item.
          const yIsInX =
            (xn === "sub list" && ["indented code", "sub list", "empty sub item"].includes(yn)) ||
            (xn === "ordered sub list" && ["indented code", "empty ordered sub item"].includes(yn));
          // The same for the sub list that X is an item of.
          const yIsInSubList = ["indented code", "sub list", "empty sub item"].includes(yn);
          add("two blocks of one item", M + item(mark, [...x, "", ...y]), !oneBlock && !yIsInX);
          add(
            "a block in a sub item, then a block of the item",
            M + item(mark, ["a", ...lines(item("- ", x)), "", ...y]),
            !yIsInSubList,
          );
          add("two blocks of a sub item", M + item(mark, ["a", ...lines(item("- ", [...x, "", ...y]))]), false);
        }
        add("two items", item(mark, x) + "\n" + M, true);
        add("two items", M + "\n" + item(mark, x), true);
        add("the list ends", M + item(mark, x) + "\nafter\n", false);
        add("the list is in a block quote", quote(lines(M + item(mark, [...x, "", "y"]))).join("\n") + "\n", true);
        add("the blank line is in a block quote in the item", M + item(mark, quote([...x, "", "y"])), false);
      }
      add("two items", M + "\n" + mark.trimEnd() + "\n", true);
      add("two items", mark.trimEnd() + "\n\n" + M, true);
      add("the blank line is in a leaf block", M + item(mark, ["    x", "", "    y"]), false);
      add("the blank line is in a leaf block", M + item(mark, ["```", "x", "", "y", "```"]), false);
      add("the blank line is in a leaf block", M + item(mark, ["<pre>", "x", "", "y", "</pre>"]), false);
      add("the blank line is in a leaf block", item(mark, ["```", "x", ""]) + M, false);
      add("the blank line is in a leaf block", M + item(mark, ["    x", "", "    y", "", "z"]), true);
      for (const x of Object.values(inQuoteX)) {
        const q = quote(x);
        const inItem = M + item(mark, [...q, ">"]) + item(mark, ["c"]);
        add("`>` line, then the next item", inItem, false);
        add("`>` line, then a paragraph of the item", M + item(mark, [...q, ">", "y"]), false);
        add("`>` line in the item of M, then the next item", item(mark, ["M", ...q, ">"]) + item(mark, ["c"]), false);
        add("`>` line, all of it in a block quote", quote(lines(inItem)).join("\n") + "\n", false);
        add("`> >` line, then the next item", M + item(mark, [...quote(q), "> >"]) + item(mark, ["c"]), false);
      }
    }

    test.each(Object.entries(shapes))("%s", (_, cases) => {
      const wrong = cases.filter(([markdown, loose]) => Markdown.html(markdown).includes("<p>M</p>") !== loose);
      expect(wrong).toEqual([]);
    });
  });
});

describe("white space behind the marker of a block quote", () => {
  test("only the first space belongs to the marker", () => {
    expect(Markdown.html(">   - a\n>   - b\n")).toBe(
      "<blockquote>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n</blockquote>\n",
    );
    expect(Markdown.html(">   ```\n>   a\n>   ```\n")).toBe(
      "<blockquote>\n<pre><code>a\n</code></pre>\n</blockquote>\n",
    );
    expect(Markdown.html(">   <div>\n")).toBe("<blockquote>\n  <div>\n</blockquote>\n");
  });
});

describe("the end of a script", () => {
  test("an end tag without its > does not end the HTML", () => {
    expect(Markdown.html("<script>\na\n</script\n>\nb\n")).toBe("<script>\na\n</script\n>\nb\n");
  });
});

describe("email autolinks", () => {
  test.each(["5892063+a@b.c", "a@b", "a.b!#$%&'*+/=?^_`{|}~-@c-d.e"])("<%s>", address => {
    expect(Markdown.html(`<${address}>\n`)).toStartWith('<p><a href="mailto:');
  });

  test.each(["a@-b.c", "a@b-.c"])("<%s> is not one", address => {
    expect(Markdown.html(`<${address}>\n`)).toBe(`<p>&lt;${address}&gt;</p>\n`);
  });
});

describe("punctuation that is newer than Unicode 15", () => {
  test("a * between a letter and punctuation does not open emphasis", () => {
    // U+1B4E BALINESE INVERTED CARIK SIKI (Po, Unicode 16), beside U+00A1 and a letter.
    expect(Markdown.html("a*\u1B4Eb*\n")).toBe("<p>a*\u1B4Eb*</p>\n");
    expect(Markdown.html("a*\u00A1b*\n")).toBe("<p>a*\u00A1b*</p>\n");
    expect(Markdown.html("a*xb*\n")).toBe("<p>a<em>xb</em></p>\n");
  });
});

describe("links in links", () => {
  test("a link in brackets in the text of a link", () => {
    expect(Markdown.html("[link [foo [bar]]](/uri)\n\n[bar]: /url\n")).toBe(
      '<p>[link [foo <a href="/url">bar</a>]](/uri)</p>\n',
    );
  });

  test("a link in the description of an image in the text of a link", () => {
    expect(Markdown.html("[a ![b [c](d)](e)](f)\n")).toBe('<p>[a <img src="e" alt="b c" />](f)</p>\n');
  });
});

describe("brackets behind the text of a link", () => {
  test("one in a title does not open anything", () => {
    expect(Markdown.html('[a ![b](c "[") d](e)\n')).toBe(
      '<p><a href="e">a <img src="c" alt="b" title="[" /> d</a></p>\n',
    );
  });

  test("one in a destination does not close anything", () => {
    expect(Markdown.html("![a [b](c]) d](e)\n")).toBe('<p><img src="e" alt="a b d" /></p>\n');
  });
});

describe("a wiki link behind a !", () => {
  const html = (text: string) => Markdown.html(text, { wikiLinks: true });

  test("what is in it hides nothing behind it", () => {
    expect(html("![[a`b]] then `code` and <br> and [x](u) and *em*\n")).toBe(
      '<p>!<x-wikilink data-target="a`b">a`b</x-wikilink> then <code>code</code> and <br> and <a href="u">x</a> and <em>em</em></p>\n',
    );
    expect(html("![[a`b]] then <ab:c> `\n")).toBe(
      '<p>!<x-wikilink data-target="a`b">a`b</x-wikilink> then <a href="ab:c">ab:c</a> `</p>\n',
    );
    expect(html('![[a<b c="]] x `code` [l](u) "> z\n')).toBe(
      '<p>!<x-wikilink data-target="a&lt;b c=&quot;">a&lt;b c=&quot;</x-wikilink> x <code>code</code> <a href="u">l</a> &quot;&gt; z</p>\n',
    );
    expect(html("![[a`b]](u) `c`\n")).toBe(
      '<p>!<x-wikilink data-target="a`b">a`b</x-wikilink>(u) <code>c</code></p>\n',
    );
  });

  test("brackets in the description of an image are no wiki link", () => {
    expect(html("![[a]](u) `c`\n")).toBe('<p><img src="u" alt="[a]" /> <code>c</code></p>\n');
    expect(html("![[a|b]](u)\n")).toBe('<p><img src="u" alt="[a|b]" /></p>\n');
    expect(html("![[a `b`]](u)\n")).toBe('<p><img src="u" alt="[a b]" /></p>\n');
    expect(html("![[a]][r]\n\n[r]: /u\n")).toBe('<p><img src="/u" alt="[a]" /></p>\n');
  });
});

describe("a line of dashes under reference definitions", () => {
  test("is a thematic break: there is nothing to make a heading of", () => {
    expect(Markdown.html("[ref]: /uri\n---\n")).toBe("<hr />\n");
  });
});

test("list markers on one line are not looked at again from each of them", () => {
  const depth = 100_000;
  const html = Markdown.html("- ".repeat(depth) + "a\n");
  expect(html.length).toBe("<ul>\n<li>\n</li>\n</ul>\n".length * depth);
});

test("a delimiter at the edge of the text of a link has the bracket next to it", () => {
  // Both runs can open and close then, so the rule of three keeps them apart.
  expect(Markdown.html("[**<x:y>*](u)\n")).toBe('<p><a href="u">**&lt;x:y&gt;*</a></p>\n');
  expect(Markdown.html("[*a*](u) [**b**](u)\n")).toBe(
    '<p><a href="u"><em>a</em></a> <a href="u"><strong>b</strong></a></p>\n',
  );
});

test("white space is between the destination of a link and its title", () => {
  expect(Markdown.html('[a](<b>"c")\n')).toBe("<p>[a](<b>&quot;c&quot;)</p>\n");
  expect(Markdown.html('[a](<b> "c")\n')).toBe('<p><a href="b" title="c">a</a></p>\n');
});

describe("HTML start conditions", () => {
  test.each([
    // The tag name can be the last thing in the input.
    ["<h1", "<h1\n"],
    ["a\n\n<hr", "<p>a</p>\n<hr\n"],
    ["<style", "<style\n"],
    // After the tag name, a `/` only counts as part of `/>`.
    ["<hr/x\n*a*", "<p>&lt;hr/x\n<em>a</em></p>\n"],
    ["<pre/x\n*a*", "<p>&lt;pre/x\n<em>a</em></p>\n"],
    ["<div/>\n*a*", "<div/>\n*a*\n"],
    // An unquoted attribute value needs at least one character.
    ["<a a=>", "<p>&lt;a a=&gt;</p>\n"],
    ["b <a a=>", "<p>b &lt;a a=&gt;</p>\n"],
    // Inside a tag, only spaces, tabs and line endings count as whitespace.
    ["<a\vb>", "<p>&lt;a\vb&gt;</p>\n"],
    ["b <a\fb>", "<p>b &lt;a\fb&gt;</p>\n"],
  ])("%j", (text, html) => {
    expect(Markdown.html(text)).toBe(html);
  });
});

test("an autolink can't contain ASCII control characters", () => {
  expect(Markdown.html("<http://a\x01b>")).toBe("<p>&lt;http://a\x01b&gt;</p>\n");
  expect(Markdown.html("<http://a\x7Fb>")).toBe("<p>&lt;http://a\x7Fb&gt;</p>\n");
});

// A run of one or two `~` only matches a run of the same length, and the match uses up both runs.
describe("strikethrough", () => {
  test.each([
    ["~a~", "<del>a</del>", "~a~"],
    ["~~a~~", "<del>a</del>", "~~a~~"],
    ["~~a~", "~~a~", "~~a~"],
    ["~a~~", "~a~~", "~a~~"],
    ["b ~~~a~~~", "b ~~~a~~~", "b ~~~a~~~"],
    ["~a~ ~~b~~ ~c~", "<del>a</del> <del>b</del> <del>c</del>", "~a~ ~~b~~ ~c~"],
    ["~~a ~b~ c~~", "<del>a <del>b</del> c</del>", "~~a ~b~ c~~"],
    ["~a ~~b~~ c~", "<del>a <del>b</del> c</del>", "~a ~~b~~ c~"],
    ["*~a~*", "<em><del>a</del></em>", "<em>~a~</em>"],
    ["~*a*~", "<del><em>a</em></del>", "~<em>a</em>~"],
    ["**~~a~~**", "<strong><del>a</del></strong>", "<strong>~~a~~</strong>"],
    ["~~__a__~~", "<del><strong>a</strong></del>", "~~<strong>a</strong>~~"],
    ["*~a*~", "<em>~a</em>~", "<em>~a</em>~"],
    ["~*a~*", "<del>*a</del>*", "~<em>a~</em>"],
    ["~~a~~b~~c~~", "<del>a</del>b<del>c</del>", "~~a~~b~~c~~"],
    ["~a~b~c~", "<del>a</del>b<del>c</del>", "~a~b~c~"],
    ["a~~b~~c", "a<del>b</del>c", "a~~b~~c"],
    ["~~ a~~", "~~ a~~", "~~ a~~"],
    ["~~a ~~", "~~a ~~", "~~a ~~"],
    ["~~a\nb~~", "<del>a\nb</del>", "~~a\nb~~"],
    ["~~a~~~", "~~a~~~", "~~a~~~"],
    ["~~**a~~**", "<del>**a</del>**", "~~<strong>a~~</strong>"],
    ["_~~a~~_ ~b~", "<em><del>a</del></em> <del>b</del>", "<em>~~a~~</em> ~b~"],
  ])("%j", (text, on, off) => {
    expect(Markdown.html(text)).toBe(`<p>${on}</p>\n`);
    expect(Markdown.html(text, { strikethrough: false })).toBe(`<p>${off}</p>\n`);
  });
});

test("a long delimiter run uses all of its characters to open and close emphasis", () => {
  const repeated = (fill: string, count: number) => Buffer.alloc(count * fill.length, fill).toString();
  const nested = (depth: number, text: string) =>
    `${repeated("<strong>", depth)}${text}${repeated("</strong>", depth)}`;
  expect(Markdown.html(`${repeated("_", 13)}!${repeated("_", 13)}`)).toBe(`<p><em>${nested(6, "!")}</em></p>\n`);
  expect(Markdown.html(`${repeated("*", 14)}a${repeated("*", 14)}`)).toBe(`<p>${nested(7, "a")}</p>\n`);
  expect(Markdown.html(`${repeated("*", 2000)}a${repeated("*", 2000)}`)).toBe(`<p>${nested(1000, "a")}</p>\n`);
  // One run can close many openers.
  expect(Markdown.html(`${repeated("**a ", 20)}b${repeated("*", 40)}`)).toBe(
    `<p>${repeated("<strong>a ", 20)}b${repeated("</strong>", 20)}</p>\n`,
  );
});

test("after an empty list item and a blank line in a block quote, indentation is relative to the quote", () => {
  const quote = (html: string) => `<blockquote>\n${html}</blockquote>\n`;
  const list = "<ul>\n<li></li>\n</ul>\n";
  expect(Markdown.html(">-\n>\n>    a")).toBe(quote(`${list}<p>a</p>\n`));
  expect(Markdown.html("> -\n>\n>     a")).toBe(quote(`${list}<pre><code>a\n</code></pre>\n`));
  expect(Markdown.html("> > -\n> >\n> >     a")).toBe(quote(quote(`${list}<pre><code>a\n</code></pre>\n`)));
});

// What some scan once started again for each repetition, and what is like it, weighed against as many bytes of prose by
// the time of the processor: that holds on a busy machine and in a debug build.
test.each([
  ["CommonMark", {}],
  [
    "every extension",
    {
      tables: true,
      strikethrough: true,
      tasklists: true,
      autolinks: true,
      wikiLinks: true,
      latexMath: true,
      underline: true,
    },
  ],
])(
  "rendering takes time in proportion to the size of the text: %s",
  async (_, options) => {
    const units = [
      ..."a b c\n|a b\n\n|- a\n|- a\n\n|1. a\n|- a\n* a\n|1. a\n1) a\n|- |> |> a\n\n|> a\n|- [ ] a\n".split("|"),
      ..."[a](b) ,[a][b] ,[a] ,![a](b) ,[,],![,[[a]] ,[[,[^a] ,[a]: b\n,[^a]: b\n\n".split(","),
      ..."*a* ,**a** ,*,* a,_a,a_,~~a~~ ,~,`,`a` ,$a$ ,$,&,&amp; ,\\,\\* ".split(","),
      ..."<,<a> ,<a ,<!-- a --> ,<!--,<!-- a -->\n\n,<div>\na\n</div>\n\n,<?,<![CDATA[".split(","),
      ..."# a\n,a\n=\n,---\n\n,```\na\n```\n\n,```\n,    a\n\n,:-\n,a\n    - b\n".split(","),
      ..."| a |\n| - |\n| b |\n\n,| - |\n,|\n,http://a.b ,www.a.b ,a@b.c ,a@,a  \n,a\\\n".split(","),
      ..."中文 a\n,a,\ta\n,\n, , ,😀 ".split(","),
    ];
    const script = `
      const count = ${isDebug || isASAN ? 2_000 : 40_000};
      const texts = ${JSON.stringify(units)}.map(unit => unit.repeat(count) + "a\\n");
      const prose = "The quick brown fox jumps over the lazy dog, and *then* it \`rests\` for a [while](u).\\n\\n";
      const length = texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0) / texts.length;
      const plain = prose.repeat(Math.ceil(length / prose.length));
      const time = texts => {
        const before = process.cpuUsage();
        for (const text of texts) Bun.markdown.html(text, ${JSON.stringify(options)});
        const { user, system } = process.cpuUsage(before);
        return user + system;
      };
      time([plain]);
      console.log(time(texts) / time(texts.map(() => plain)));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(Number(stdout)).toBeLessThan(6);
    expect(exitCode).toBe(0);
  },
  90_000,
);

// The same weighing for what is opened many times on one line, with many lines behind it that do not close it.
test("a line does not look through the block quotes and list items that are open", async () => {
  const script = `
    const count = ${isDebug || isASAN ? 10_000 : 40_000};
    const lines = ${JSON.stringify(["a\n", "a b\n", "*a*\n", "[a]\n", "<a>\n", "<!-- a\n", "&amp;\n", "\\\n", ":::\n", "a |\n"])};
    const texts = [">", "> ", "+ ", "- ", "1. "].flatMap(mark => lines.map(line => mark.repeat(count) + "a\\n" + line.repeat(count)));
    const prose = "The quick brown fox jumps over the lazy dog, and *then* it \`rests\` for a [while](u).\\n\\n";
    const length = texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0) / texts.length;
    const plain = prose.repeat(Math.ceil(length / prose.length));
    const time = texts => {
      const before = process.cpuUsage();
      for (const text of texts) Bun.markdown.html(text);
      const { user, system } = process.cpuUsage(before);
      return user + system;
    };
    time([plain]);
    console.log(time(texts) / time(texts.map(() => plain)));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  // 3 to 5 when all is well: opening and closing them is most of it. 50 and 300 when each line walks them.
  expect(Number(stdout)).toBeLessThan(15);
  expect(exitCode).toBe(0);
}, 90_000);

describe("permissive autolinks between emphasis delimiters", () => {
  const opts = { autolinks: true };

  // https://github.com/oven-sh/bun/issues/43980
  test.each([
    [
      "**https://example.com/path/to/page**",
      '<p><strong><a href="https://example.com/path/to/page">https://example.com/path/to/page</a></strong></p>\n',
    ],
    ["*see http://x.yz/a*.", '<p><em>see <a href="http://x.yz/a">http://x.yz/a</a></em>.</p>\n'],
    [
      "**See https://example.com/path**...",
      '<p><strong>See <a href="https://example.com/path">https://example.com/path</a></strong>...</p>\n',
    ],
    ["~~old www.example.com/a~~", '<p><del>old <a href="http://www.example.com/a">www.example.com/a</a></del></p>\n'],
    ["***http://x.yz/a***", '<p><em><strong><a href="http://x.yz/a">http://x.yz/a</a></strong></em></p>\n'],
    ["**a *http://x.yz/b***", '<p><strong>a <em><a href="http://x.yz/b">http://x.yz/b</a></em></strong></p>\n'],
    ["http://x.yz/a*b c*", '<p><a href="http://x.yz/a">http://x.yz/a</a><em>b c</em></p>\n'],
    ["http://a.bc/_x_*c d*", '<p><a href="http://a.bc/">http://a.bc/</a><em>x</em><em>c d</em></p>\n'],
    // Both halves of the pair are in the link.
    [
      "https://example.com/src/__tests__/a.js",
      '<p><a href="https://example.com/src/__tests__/a.js">https://example.com/src/__tests__/a.js</a></p>\n',
    ],
    [
      "**https://example.com/__init__.py**",
      '<p><strong><a href="https://example.com/__init__.py">https://example.com/__init__.py</a></strong></p>\n',
    ],
  ])("%j", (input, expected) => {
    expect(Markdown.html(input, opts)).toBe(expected);
  });

  test("render() returns the text of every paragraph", () => {
    expect(Markdown.render("**https://example.com/page**\n\nSecond.", {}, opts)).toBe(
      "https://example.com/pageSecond.",
    );
  });

  test("every mix of delimiters around and in a link gives balanced tags", () => {
    const links = ["a@b.co", "http://a.bc/d*e", "www.a.bc/_d_/~e", "www.a.bc/d.", "a@b._c_.de", "http://a.bc/_x_*c"];
    const delimiters = ["", "*", "**", "_", "~~", "***"];
    for (const link of links) {
      for (const before of delimiters) {
        for (const after of delimiters) {
          for (const rest of ["", " x*", "y", "** z"]) {
            const input = `x ${before}${link}${after}${rest}`;
            const open: string[] = [];
            for (const [, slash, name] of Markdown.html(input, opts).matchAll(/<(\/?)([a-z]+)[^>]*>/g)) {
              if (!slash) open.push(name);
              else expect({ input, closes: name }).toEqual({ input, closes: open.pop() });
            }
            expect({ input, open }).toEqual({ input, open: [] });
          }
        }
      }
    }
  });
});
