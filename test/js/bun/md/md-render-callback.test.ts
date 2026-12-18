import { heapStats } from "bun:jsc";
import { describe, expect, test } from "bun:test";

const Markdown = Bun.markdown;

// ============================================================================
// Bun.markdown.render() — callback-based string renderer
// ============================================================================

describe("Bun.markdown.render", () => {
  test("returns a string", () => {
    const result = Markdown.render("# Hello\n", {
      heading: (children: string) => `<h1>${children}</h1>`,
    });
    expect(typeof result).toBe("string");
  });

  test("without callbacks, children pass through unchanged", () => {
    const result = Markdown.render("Hello world\n");
    expect(result).toBe("Hello world");
  });

  test("heading callback with level metadata", () => {
    const result = Markdown.render("# Hello\n", {
      heading: (children: string, { level }: any) => `<h${level}>${children}</h${level}>`,
      paragraph: (children: string) => children,
    });
    expect(result).toBe("<h1>Hello</h1>");
  });

  test("heading levels 1-6", () => {
    for (let i = 1; i <= 6; i++) {
      const md = Buffer.alloc(i, "#").toString() + " Level\n";
      const result = Markdown.render(md, {
        heading: (children: string, { level }: any) => `[h${level}:${children}]`,
      });
      expect(result).toBe(`[h${i}:Level]`);
    }
  });

  test("paragraph callback", () => {
    const result = Markdown.render("Hello world\n", {
      paragraph: (children: string) => `<p>${children}</p>`,
    });
    expect(result).toBe("<p>Hello world</p>");
  });

  test("strong callback", () => {
    const result = Markdown.render("**bold**\n", {
      strong: (children: string) => `<b>${children}</b>`,
      paragraph: (children: string) => children,
    });
    expect(result).toBe("<b>bold</b>");
  });

  test("emphasis callback", () => {
    const result = Markdown.render("*italic*\n", {
      emphasis: (children: string) => `<i>${children}</i>`,
      paragraph: (children: string) => children,
    });
    expect(result).toBe("<i>italic</i>");
  });

  test("link callback with href metadata", () => {
    const result = Markdown.render("[click](https://example.com)\n", {
      link: (children: string, { href }: any) => `<a href="${href}">${children}</a>`,
      paragraph: (children: string) => children,
    });
    expect(result).toBe('<a href="https://example.com">click</a>');
  });

  test("link callback with title metadata", () => {
    const result = Markdown.render('[click](https://example.com "My Title")\n', {
      link: (children: string, { href, title }: any) => `<a href="${href}" title="${title}">${children}</a>`,
      paragraph: (children: string) => children,
    });
    expect(result).toBe('<a href="https://example.com" title="My Title">click</a>');
  });

  test("image callback with src metadata", () => {
    const result = Markdown.render("![alt text](image.png)\n", {
      image: (children: string, { src }: any) => `<img src="${src}" alt="${children}" />`,
      paragraph: (children: string) => children,
    });
    expect(result).toBe('<img src="image.png" alt="alt text" />');
  });

  test("link callback with href/title from reference-style link", () => {
    const md = '[click here][ref]\n\n[ref]: https://example.com/path "the title"\n';
    const result = Markdown.render(md, {
      link: (children: string, { href, title }: any) => `<a href="${href}" title="${title}">${children}</a>`,
      paragraph: (children: string) => children,
    });
    expect(result).toBe('<a href="https://example.com/path" title="the title">click here</a>');
  });

  test("link callback with href from shortcut reference link", () => {
    const md = "[ref]\n\n[ref]: https://example.com/path\n";
    const result = Markdown.render(md, {
      link: (children: string, { href }: any) => `<a href="${href}">${children}</a>`,
      paragraph: (children: string) => children,
    });
    expect(result).toBe('<a href="https://example.com/path">ref</a>');
  });

  test("image callback with src/title from reference-style image", () => {
    const md = '![alt text][ref]\n\n[ref]: https://example.com/img.png "the title"\n';
    const result = Markdown.render(md, {
      image: (children: string, { src, title }: any) => `<img src="${src}" title="${title}" alt="${children}" />`,
      paragraph: (children: string) => children,
    });
    expect(result).toBe('<img src="https://example.com/img.png" title="the title" alt="alt text" />');
  });

  test("code block callback with language metadata", () => {
    const result = Markdown.render("```js\nconsole.log('hi');\n```\n", {
      code: (children: string, meta: any) => `<pre lang="${meta?.language}">${children}</pre>`,
    });
    expect(result).toBe("<pre lang=\"js\">console.log('hi');\n</pre>");
  });

  test("code block without language", () => {
    const result = Markdown.render("```\nplain code\n```\n", {
      code: (children: string, meta: any) => `<pre lang="${meta?.language ?? "none"}">${children}</pre>`,
    });
    expect(result).toBe('<pre lang="none">plain code\n</pre>');
  });

  test("codespan callback", () => {
    const result = Markdown.render("`code`\n", {
      codespan: (children: string) => `<code>${children}</code>`,
      paragraph: (children: string) => children,
    });
    expect(result).toBe("<code>code</code>");
  });

  // CommonMark 6.1, code spans: "First, line endings are converted to spaces."
  describe("a line ending in a code span is a space", () => {
    test.each([
      ["`a\nb`", "a b"],
      ["`a\r\nb`", "a b"],
      ["`a\rb`", "a b"],
      ["``a\nb\nc``", "a b c"],
      // The spaces before the line ending stay, and a backslash is no hard break.
      ["`a  \nb`", "a   b"],
      ["`a\\\nb`", "a\\ b"],
      // One space goes from each end, whether it is written as a space or as a line ending.
      ["`\na\n`", "a"],
      ["` a\nb `", "a b"],
      ["`  a\nb  `", " a b "],
      ["`a\n`", "a "],
      ["`\na`", " a"],
      // Around other characters that mean something outside of a code span, and behind a long run of backticks.
      ["``*a* [b]\n&amp; `c` \\\n<d> _e_``", "*a* [b] &amp; `c` \\ <d> _e_"],
      ["`````a`b\nc`````", "a`b c"],
      // Far into a long span.
      [
        "`0123456789abcdef 0123456789abcdef\n0123456789abcdef\n0123456789abcdef 0123456789abcdef`",
        "0123456789abcdef 0123456789abcdef 0123456789abcdef 0123456789abcdef 0123456789abcdef",
      ],
    ])("%j has the text %j", (markdown, text) => {
      for (const input of [markdown, Buffer.from(markdown)]) {
        const texts: string[] = [];
        const result = Markdown.render(input as string, {
          codespan: (children: string) => `<code>${children}</code>`,
          text: (text: string) => (texts.push(text), text),
        });
        expect({ result, texts }).toEqual({ result: `<code>${text}</code>`, texts: [text] });
      }
      expect(Markdown.render(markdown)).toBe(text);
    });

    test.each([
      ["> x `a\n> b` y", "> x `a b` y"],
      ["- x `a\n  b` y", "- x `a b` y"],
      ["[`a\nb`](/u)", "[`a b`](/u)"],
      ["*`a\nb`* **`c\nd`**", "*`a b`* **`c d`**"],
      ["![`a\nb` c](/u)", "![`a b` c](/u)"],
      ["`a\nb`\n===", "`a b`\n==="],
      // Between two code spans that are on one line, and in the text of a link around an image.
      ["`*a*` x\n`b\nc` `d`", "`*a*` x\n`b c` `d`"],
      ["[x ![`a\nb`](/i) `c\nd`](/u) `e\nf`", "[x ![`a b`](/i) `c d`](/u) `e f`"],
    ])("%j renders like %j", (markdown, onOneLine) => {
      const names = ["paragraph", "blockquote", "list", "listItem", "heading", "link", "image", "emphasis", "strong"];
      const callbacks = Object.fromEntries(
        names.map(name => [
          name,
          (children: string, meta?: unknown) => `<${name} ${JSON.stringify(meta)}>${children}</>`,
        ]),
      );
      const options = { headings: { ids: true } };
      expect(Markdown.render(markdown, callbacks, options)).toBe(Markdown.render(onOneLine, callbacks, options));
    });

    test("in the alt of an image and in the id of a heading", () => {
      expect(Markdown.render("![`a\nb`](/u)", { image: (children: string) => `[${children}]` })).toBe("[a b]");
      expect(
        Markdown.render(
          "`a\nb`\n===",
          { heading: (children: string, { id }: any) => `${id}: ${children}` },
          { headings: { ids: true } },
        ),
      ).toBe("a-b: a b");
    });
  });

  test("hr callback", () => {
    const result = Markdown.render("---\n", {
      hr: () => "<hr />",
    });
    expect(result).toBe("<hr />");
  });

  test("blockquote callback", () => {
    const result = Markdown.render("> quoted text\n", {
      blockquote: (children: string) => `<blockquote>${children}</blockquote>`,
      paragraph: (children: string) => `<p>${children}</p>`,
    });
    expect(result).toBe("<blockquote><p>quoted text</p></blockquote>");
  });

  test("list callbacks (ordered)", () => {
    const result = Markdown.render("1. first\n2. second\n", {
      list: (children: string, { ordered, start }: any) =>
        ordered ? `<ol start="${start}">${children}</ol>` : `<ul>${children}</ul>`,
      listItem: (children: string) => `<li>${children}</li>`,
    });
    expect(result).toBe('<ol start="1"><li>first</li><li>second</li></ol>');
  });

  test("list callbacks (unordered)", () => {
    const result = Markdown.render("- a\n- b\n", {
      list: (children: string, { ordered }: any) => (ordered ? `<ol>${children}</ol>` : `<ul>${children}</ul>`),
      listItem: (children: string) => `<li>${children}</li>`,
    });
    expect(result).toBe("<ul><li>a</li><li>b</li></ul>");
  });

  test("ordered list with start number", () => {
    const result = Markdown.render("3. first\n4. second\n", {
      list: (children: string, { start }: any) => `<ol start="${start}">${children}</ol>`,
      listItem: (children: string) => `<li>${children}</li>`,
    });
    expect(result).toBe('<ol start="3"><li>first</li><li>second</li></ol>');
  });

  test("listItem receives {index, depth, ordered, start, checked}", () => {
    const metas: any[] = [];
    Markdown.render("3. first\n4. second\n5. third\n", {
      listItem: (c: string, m: any) => {
        metas.push(m);
        return c;
      },
      list: (c: string) => c,
    });
    // Shape is fixed (5 properties) so JSC inline caches stay monomorphic;
    // `start` is undefined for unordered, `checked` is undefined for non-task items.
    expect(metas).toEqual([
      { index: 0, depth: 0, ordered: true, start: 3, checked: undefined },
      { index: 1, depth: 0, ordered: true, start: 3, checked: undefined },
      { index: 2, depth: 0, ordered: true, start: 3, checked: undefined },
    ]);
    // All items share the same hidden class.
    expect(Object.keys(metas[0])).toEqual(["index", "depth", "ordered", "start", "checked"]);
  });

  test("listItem meta for unordered list (start is undefined)", () => {
    const metas: any[] = [];
    Markdown.render("- a\n- b\n", {
      listItem: (c: string, m: any) => {
        metas.push(m);
        return c;
      },
      list: (c: string) => c,
    });
    expect(metas).toEqual([
      { index: 0, depth: 0, ordered: false, start: undefined, checked: undefined },
      { index: 1, depth: 0, ordered: false, start: undefined, checked: undefined },
    ]);
  });

  test("listItem depth tracks nesting", () => {
    const metas: any[] = [];
    Markdown.render("1. outer\n   1. inner-a\n   2. inner-b\n2. outer2\n", {
      listItem: (_: string, m: any) => {
        metas.push(m);
        return "";
      },
      list: () => "",
    });
    // Callbacks fire bottom-up: inner items first, then outer.
    expect(metas).toEqual([
      { index: 0, depth: 1, ordered: true, start: 1, checked: undefined },
      { index: 1, depth: 1, ordered: true, start: 1, checked: undefined },
      { index: 0, depth: 0, ordered: true, start: 1, checked: undefined },
      { index: 1, depth: 0, ordered: true, start: 1, checked: undefined },
    ]);
  });

  test("list meta includes depth", () => {
    const metas: any[] = [];
    Markdown.render("- outer\n  - inner\n", {
      list: (c: string, m: any) => {
        metas.push(m);
        return c;
      },
      listItem: (c: string) => c,
    });
    // Inner list fires first (bottom-up). Fixed shape: start is always present.
    expect(metas).toEqual([
      { ordered: false, start: undefined, depth: 1 },
      { ordered: false, start: undefined, depth: 0 },
    ]);
  });

  test("listItem meta includes checked alongside index/depth/ordered", () => {
    const metas: any[] = [];
    Markdown.render(
      "- [x] done\n- [ ] todo\n- plain\n",
      {
        listItem: (c: string, m: any) => {
          metas.push(m);
          return c;
        },
        list: (c: string) => c,
      },
      { tasklists: true },
    );
    expect(metas).toEqual([
      { index: 0, depth: 0, ordered: false, start: undefined, checked: true },
      { index: 1, depth: 0, ordered: false, start: undefined, checked: false },
      { index: 2, depth: 0, ordered: false, start: undefined, checked: undefined },
    ]);
  });

  test("listItem index resets across sibling lists", () => {
    const metas: any[] = [];
    Markdown.render("1. a\n2. b\n\npara\n\n1. c\n2. d\n", {
      listItem: (c: string, m: any) => {
        metas.push({ text: c, index: m.index });
        return c;
      },
      list: (c: string) => c,
      paragraph: (c: string) => c,
    });
    expect(metas).toEqual([
      { text: "a", index: 0 },
      { text: "b", index: 1 },
      { text: "c", index: 0 },
      { text: "d", index: 1 },
    ]);
  });

  test("listItem enables direct marker rendering (no post-processing)", () => {
    // The motivating use case: ANSI terminal renderer with depth-aware numbering.
    const toAlpha = (n: number) => String.fromCharCode(96 + n);
    const result = Markdown.render("1. first\n   1. sub-a\n   2. sub-b\n2. second\n", {
      listItem: (c: string, m: any) => {
        const n = (m.start ?? 1) + m.index;
        const marker = !m.ordered ? "-" : m.depth === 0 ? `${n}.` : `${toAlpha(n)}.`;
        const indent = "  ".repeat(m.depth);
        return indent + marker + " " + c.trimEnd() + "\n";
      },
      // Nested lists are concatenated directly after the parent item's text;
      // prefix a newline so the outer listItem's trimEnd() works correctly.
      list: (c: string) => "\n" + c,
    });
    expect(result).toBe("\n1. first\n  a. sub-a\n  b. sub-b\n2. second\n");
  });

  test("strikethrough callback", () => {
    const result = Markdown.render("~~deleted~~\n", {
      strikethrough: (children: string) => `<del>${children}</del>`,
      paragraph: (children: string) => children,
    });
    expect(result).toBe("<del>deleted</del>");
  });

  test("text callback", () => {
    const result = Markdown.render("Hello world\n", {
      text: (text: string) => text.toUpperCase(),
      paragraph: (children: string) => children,
    });
    expect(result).toBe("HELLO WORLD");
  });

  test("returning null omits element", () => {
    const result = Markdown.render("# Title\n\n![logo](img.png)\n\nHello\n", {
      image: () => null,
      heading: (children: string) => children,
      paragraph: (children: string) => children + "\n",
    });
    expect(result).toBe("Title\nHello\n");
  });

  test("returning undefined omits element", () => {
    const result = Markdown.render("# Title\n\nHello\n", {
      heading: () => undefined,
      paragraph: (children: string) => children,
    });
    expect(result).toBe("Hello");
  });

  test("multiple callbacks combined", () => {
    const result = Markdown.render("# Title\n\nHello **world**\n", {
      heading: (children: string, { level }: any) => `<h${level} class="heading">${children}</h${level}>`,
      paragraph: (children: string) => `<p class="body">${children}</p>`,
      strong: (children: string) => `<strong class="bold">${children}</strong>`,
    });
    expect(result).toBe('<h1 class="heading">Title</h1><p class="body">Hello <strong class="bold">world</strong></p>');
  });

  test("stripping all formatting", () => {
    const result = Markdown.render("# Hello **world**\n", {
      heading: (children: string) => children,
      paragraph: (children: string) => children,
      strong: (children: string) => children,
      emphasis: (children: string) => children,
      link: (children: string) => children,
      image: () => "",
      code: (children: string) => children,
      codespan: (children: string) => children,
    });
    expect(result).toBe("Hello world");
  });

  test("ANSI terminal output", () => {
    const result = Markdown.render("# Hello\n\nThis is **bold** and *italic*\n", {
      heading: (children: string) => `\x1b[1;4m${children}\x1b[0m\n`,
      paragraph: (children: string) => children + "\n",
      strong: (children: string) => `\x1b[1m${children}\x1b[22m`,
      emphasis: (children: string) => `\x1b[3m${children}\x1b[23m`,
    });
    expect(result).toBe("\x1b[1;4mHello\x1b[0m\nThis is \x1b[1mbold\x1b[22m and \x1b[3mitalic\x1b[23m\n");
  });

  test("parser options work alongside callbacks", () => {
    const result = Markdown.render(
      "Visit www.example.com\n",
      {
        link: (children: string, { href }: any) => `[${children}](${href})`,
        paragraph: (children: string) => children,
      },
      { autolinks: true },
    );
    expect(result).toContain("[www.example.com]");
  });

  test("email autolink with underscore in the local part reaches the callbacks once", () => {
    const texts: string[] = [];
    const result = Markdown.render(
      "mail first_last@company.com now\n",
      {
        text: (text: string) => {
          texts.push(text);
          return text;
        },
        link: (children: string) => `[${children}]`,
      },
      { autolinks: true },
    );
    expect(result).toBe("mail [first_last@company.com] now");
    expect(texts).toEqual(["mail ", "first_last@company.com", " now"]);
  });

  test("headings option provides id in heading meta", () => {
    const result = Markdown.render(
      "## Hello World\n",
      {
        heading: (children: string, { level, id }: any) => `<h${level} id="${id}">${children}</h${level}>`,
      },
      { headings: { ids: true } },
    );
    expect(result).toBe('<h2 id="hello-world">Hello World</h2>');
  });

  test("table callbacks", () => {
    const result = Markdown.render("| A | B |\n|---|---|\n| 1 | 2 |\n", {
      table: (children: string) => `<table>${children}</table>`,
      thead: (children: string) => `<thead>${children}</thead>`,
      tbody: (children: string) => `<tbody>${children}</tbody>`,
      tr: (children: string) => `<tr>${children}</tr>`,
      th: (children: string) => `<th>${children}</th>`,
      td: (children: string) => `<td>${children}</td>`,
    });
    expect(result).toContain("<table>");
    expect(result).toContain("<th>A</th>");
    expect(result).toContain("<td>1</td>");
  });

  test("entities are decoded", () => {
    const result = Markdown.render("&amp;\n", {
      paragraph: (children: string) => children,
    });
    expect(result).toBe("&");
  });
});

describe("Bun.markdown buffer input", () => {
  test("the input buffer stays attached while a callback runs and is released after", () => {
    const input = new TextEncoder().encode("# Hello\n\nworld\n");
    let detachedDuringRender = null as boolean | null;
    const result = Markdown.render(input, {
      heading: (children: string) => {
        input.buffer.transfer();
        detachedDuringRender = (input.buffer as ArrayBuffer).detached;
        return `<h1>${children}</h1>`;
      },
      paragraph: (children: string) => `<p>${children}</p>`,
    });
    expect(detachedDuringRender).toBe(false);
    expect(result).toBe("<h1>Hello</h1><p>world</p>");

    input.buffer.transfer();
    expect((input.buffer as ArrayBuffer).detached).toBe(true);
  });

  test.each([
    [
      "a large view whose buffer was never read",
      (bytes: Buffer) => {
        const view = new Uint8Array(bytes);
        return { view, release: () => view.buffer.transfer(0) };
      },
    ],
    [
      "a view of a WebAssembly.Memory",
      (bytes: Buffer) => {
        const memory = new WebAssembly.Memory({ initial: 1 });
        const view = new Uint8Array(memory.buffer, 0, bytes.length);
        view.set(bytes);
        return { view, release: () => (memory.grow(1), new Uint8Array(memory.buffer).fill(0x78)) };
      },
    ],
  ])("renders what %s held when the call began", (_, create) => {
    const source = "# a\n\n" + Buffer.alloc(40_000, "paragraph\n\n").toString();
    const { view, release } = create(Buffer.from(source));
    const result = Markdown.render(view, {
      heading: (children: string) => {
        release();
        for (let i = 0; i < 8; i++) new Uint8Array(source.length).fill(0x78);
        return children;
      },
    });
    expect(result).toBe(Markdown.render(source, {}));
  });

  test("the copy of a WebAssembly.Memory does not bring the next collection closer", () => {
    const view = new Uint8Array(new WebAssembly.Memory({ initial: 32 }).buffer).fill(0x0a);
    view.set(Buffer.from("# a"));
    Bun.gc(true);
    const before = heapStats().extraMemorySize;
    let during: number | undefined;
    Markdown.render(view, { heading: () => ((during = heapStats().extraMemorySize), "") });
    expect(during! - before).toBeLessThan(view.length / 2);
  });

  // A pin prevents a detach but not a shrink, and `resize()` unmaps the trimmed pages.
  // The options are read before the bytes, so a getter that shrinks the input leaves nothing to render.
  describe("survives a resizable input that shrinks during the call", () => {
    const source = "# Hello\n\nworld **bold**\n";

    function resizableInput() {
      const bytes = new TextEncoder().encode(source);
      const buffer = new ArrayBuffer(bytes.length, { maxByteLength: bytes.length });
      const view = new Uint8Array(buffer);
      view.set(bytes);
      return { buffer, view };
    }

    test("html", () => {
      const { buffer, view } = resizableInput();
      const options = {
        get autolinks() {
          buffer.resize(0);
          return true;
        },
      };
      expect(Markdown.html(view, options)).toBe(Markdown.html("", { autolinks: true }));
      expect(buffer.byteLength).toBe(0);
    });

    test("ansi", () => {
      const { buffer, view } = resizableInput();
      const theme = {
        get colors() {
          buffer.resize(0);
          return false;
        },
      };
      expect(Markdown.ansi(view, theme)).toBe(Markdown.ansi("", { colors: false }));
      expect(buffer.byteLength).toBe(0);
    });

    test("render", () => {
      const { buffer, view } = resizableInput();
      const result = Markdown.render(view, {
        heading: (children: string) => {
          buffer.resize(0);
          return `<h1>${children}</h1>`;
        },
        paragraph: (children: string) => `<p>${children}</p>`,
        strong: (children: string) => `<b>${children}</b>`,
      });
      expect(result).toBe("<h1>Hello</h1><p>world <b>bold</b></p>");
      expect(buffer.byteLength).toBe(0);
    });

    test("react", () => {
      const { buffer, view } = resizableInput();
      const options = {
        reactVersion: 18,
        get autolinks() {
          buffer.resize(0);
          return true;
        },
      };
      expect(Markdown.react(view, undefined, options)).toEqual(
        Markdown.react("", undefined, { reactVersion: 18, autolinks: true }),
      );
      expect(buffer.byteLength).toBe(0);
    });
  });
});
