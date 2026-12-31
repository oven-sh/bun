// CSS tests concern bundling bugs with CSS files
import { expect } from "bun:test";
import assert from "node:assert";
import { casesAtOnce, devTest, emptyHtmlFile, imageFixtures, minimalFramework, type Dev } from "../bake-harness";

casesAtOnce(3);

devTest("css file with syntax error does not kill old styles", {
  files: {
    "styles.css": `
      body {
        color: red;
      }
    `,
    "index.html": emptyHtmlFile({
      styles: ["styles.css"],
      body: `hello world`,
    }),
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.style("body").color.expect.toBe("red");
    await dev.write(
      "styles.css",
      `
        body {
          color: red;
          background-color
        }
      `,
      {
        errors: ["styles.css:4:1: error: Unexpected end of input"],
      },
    );
    await c.style("body").color.expect.toBe("red");
    await dev.write(
      "styles.css",
      `
        body {
          color: red;
          background-color: blue;
        }
      `,
    );
    await c.style("body").backgroundColor.expect.toBe("#00f");
    await dev.write("styles.css", ` `, { dedent: false });
    await c.style("body").notFound();
  },
});
devTest("css file with initial syntax error gets recovered", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["styles.css"],
      body: `hello world`,
    }),
    "styles.css": `
      body {
        color: red;
      }}
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", {
      errors: ["styles.css:3:3: error: Unexpected end of input"],
    });
    // hard reload to dismiss the error overlay
    await c.expectReload(async () => {
      await dev.write(
        "styles.css",
        `
          body {
            color: red;
          }
        `,
      );
    });
    await c.style("body").color.expect.toBe("red");
    await dev.write(
      "styles.css",
      `
        body {
          color: blue;
        }
      `,
    );
    await c.style("body").color.expect.toBe("#00f");
    await dev.write(
      "styles.css",
      `
        body {
          color: blue;
        }}
      `,
      {
        errors: ["styles.css:3:3: error: Unexpected end of input"],
      },
    );
  },
});
devTest("add new css import later", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `hello world`,
    }),
    "index.ts": `
      // import "./styles.css";
      export default function () {
        return "hello world";
      }
      import.meta.hot.accept();
    `,
    "styles.css": `
      body {
        color: red;
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.style("body").notFound();
    await dev.patch("index.ts", { find: "// import", replace: "import" });
    await c.style("body").color.expect.toBe("red");
    await dev.patch("index.ts", { find: "import", replace: "// import" });
    await c.style("body").notFound();
  },
});
devTest("css import another css file", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["styles.css"],
    }),
    "styles.css": `
      @import "./second.css";
      body {
        color: red;
      }
    `,
    "second.css": `
      h1 {
        color: blue;
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    // Verify initial build
    await c.style("h1").color.expect.toBe("#00f");
    await c.style("body").color.expect.toBe("red");

    // Hot reload
    await dev.write(
      "second.css",
      `
        h1 {
          color: green;
        }
      `,
    );
    await c.style("h1").color.expect.toBe("green");
    await c.style("body").color.expect.toBe("red");

    // Check that the styles still work after a reload
    await c.hardReload();
    await c.style("h1").color.expect.toBe("green");
    await c.style("body").color.expect.toBe("red");
  },
});
devTest("css imported on the server is compiled for the browser", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import "../styles.css";
      export default (req, meta) => Response.json(meta.styles);
    `,
    "styles.css": `.a { width: stretch; .b { color: red } }`,
  },
  async test(dev) {
    const served = async () => {
      const styles = await (await dev.fetch("/")).json();
      expect(styles).toHaveLength(1);
      return (await (await dev.fetch(styles[0])).text()).replace(/\s+/g, " ");
    };
    const compiled = (color: string) =>
      `/* styles.css */ .a { width: -webkit-fill-available; width: -moz-available; width: stretch; } .a .b { color: ${color}; } `;
    expect(await served()).toBe(compiled("red"));
    await dev.write("styles.css", `.a { width: stretch; .b { color: tan } }`);
    expect(await served()).toBe(compiled("tan"));
    await dev.patch("routes/index.ts", { find: "export default", replace: "/* edited */ export default" });
    expect(await served()).toBe(compiled("tan"));
  },
});
devTest("asset referenced in css", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["styles.css"],
    }),
    "styles.css": `
      body {
        background-image: url(./bun.png);
      }
    `,
    "bun.png": imageFixtures.bun,
  },
  async test(dev) {
    await using c = await dev.client("/");
    let backgroundImage = await c.style("body").backgroundImage;
    assert(backgroundImage);
    await dev.fetch(extractCssUrl(backgroundImage)).expectFile(imageFixtures.bun);
    // The served stylesheet is the chunk with the asset reference resolved and
    // nothing else: CSS never gets a source map, so no debugId trailer either.
    const stylesheetHref = (await (await dev.fetch("/")).text()).match(/<link rel="stylesheet"[^>]*href="([^"]+)"/)![1];
    const stylesheet = await (await dev.fetch(stylesheetHref)).text();
    expect(stylesheet).toContain("background-image:");
    expect(stylesheet).not.toContain("debugId");
    await dev.write("bun.png", imageFixtures.bun2);
    backgroundImage = await c.style("body").backgroundImage;
    assert(backgroundImage);
    await dev.fetch(extractCssUrl(backgroundImage)).expectFile(imageFixtures.bun2);
  },
});
devTest("syntax error crash", {
  files: {
    "styles.css": `
      body {
        background-image: url
      }
    `,
    "index.html": emptyHtmlFile({
      styles: ["styles.css"],
      body: `hello world`,
    }),
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(200);
    // previously: panic(main thread): Asset double unref: 0000000000000000
    await dev.patch("styles.css", { find: "url\n", replace: "url(\n" });
    expect((await dev.fetch("/")).status).toBe(500);
  },
});
devTest("css url resolve error on hot reload is recoverable", {
  files: {
    "styles.css": `
      body {
        color: red;
      }
    `,
    "index.html": emptyHtmlFile({
      styles: ["styles.css"],
      body: `hello world`,
    }),
  },
  async test(dev) {
    {
      await using c = await dev.client("/");
      await c.style("body").color.expect.toBe("red");
      // A CSS file that parses but fails import resolution must fail the
      // rebuild with an error instead of being treated as a valid CSS chunk.
      // previously: panic: assertion failed: !chunk.content.is_css()
      await dev.write(
        "styles.css",
        `
          body {
            background-image: url(./missing.png);
          }
        `,
        {
          errors: ['styles.css:2:21: error: Could not resolve: "./missing.png"'],
        },
      );
    }
    // The failing route is fetched and recovered without a connected client: a
    // fetch re-bundles the route, and both that and the recovery ship the HTML
    // route as a JS module without the route-reload flag, which trips a
    // client-side debug assert (tracked in https://github.com/oven-sh/bun/issues/31908).
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.write(
      "styles.css",
      `
        body {
          color: blue;
        }
      `,
    );
    expect((await dev.fetch("/")).status).toBe(200);
  },
});
/** The status of a page that fails, or the rules of its stylesheets. */
async function rulesOf(dev: Dev, url: string) {
  const page = await dev.fetch(url);
  const html = await page.text();
  if (page.status !== 200) return page.status;
  const rules: string[] = [];
  for (const [, href] of html.matchAll(/<link[^>]*href="([^"]+)"/g))
    for (const [, name, width] of (await dev.fetch(href).text()).matchAll(/\.(\w) \{[^}]*width: (\w+)/g))
      rules.push(name + width);
  return rules.sort();
}
const aliasPlugin = {
  "bunfig.toml": `
    [serve.static]
    plugins = ["./plugin.ts"]
  `,
  "plugin.ts": `
    import { join } from "node:path";
    export default {
      name: "alias",
      setup(build) {
        build.onResolve({ filter: /alias\\.css$/ }, () => ({ path: join(import.meta.dir, "a.css") }));
      },
    };
  `,
};
for (const [name, href, broken, files] of [
  ["an @import is missing", "./a.css", `@import "./missing.css";`],
  ["a url() is missing", "./a.css", `.a { background-image: url(./missing.png); }`],
  ["a syntax error", "./a.css", `.a { width: 2px; }}}`],
  ["a plugin resolves it", "./alias.css", `.a { width: 2px; }}}`, aliasPlugin],
] as const) {
  devTest(`a page keeps a stylesheet that is rebuilt with it and fails: ${name}`, {
    files: { ...files, "a.css": `.a { width: 1px; }`, "index.html": emptyHtmlFile({ styles: [href] }) },
    async test(dev) {
      expect(await rulesOf(dev, "/")).toEqual(["a1px"]);
      // A request for the page that fails bundles it once more.
      for (const isRequested of [false, true]) {
        {
          await using batch = await dev.batchChanges({ errors: null });
          await dev.write("index.html", emptyHtmlFile({ styles: [href], body: `${isRequested}` }));
          await dev.write("a.css", broken);
        }
        if (isRequested) expect(await rulesOf(dev, "/")).toBe(500);
        await dev.write("a.css", `.a { width: 3px; }`);
        expect(await rulesOf(dev, "/")).toEqual(["a3px"]);
      }
    },
  });
}
devTest("a page links the stylesheet of another page as it fails", {
  files: {
    "index.html": emptyHtmlFile({ styles: ["./a.css", "./b.css"] }),
    "about.html": emptyHtmlFile({}),
    "a.css": `@import "./b.css";\n.a { width: 1px; }`,
    "b.css": `.b { width: 1px; }`,
  },
  async test(dev) {
    const load = async () => [await rulesOf(dev, "/about"), await rulesOf(dev, "/index")];
    expect(await load()).toEqual([[], ["a1px", "b1px", "b1px"]]);
    {
      await using batch = await dev.batchChanges({ errors: null });
      await dev.write("about.html", emptyHtmlFile({ styles: ["./b.css"] }));
      await dev.write("b.css", `.b { width: 2px; }}}`);
    }
    expect(await load()).toEqual([500, 500]);
    await dev.write("b.css", `.b { width: 3px; }`);
    expect(await load()).toEqual([["b3px"], ["a1px", "b3px", "b3px"]]);
  },
});
devTest("a page keeps what it imports after another page links that as it fails", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    // The link is resolved once the @import is.
    "plugin.ts": `
      import { join } from "node:path";
      const failing = Promise.withResolvers();
      export default {
        name: "alias",
        setup(build) {
          build.onLoad({ filter: /b\\.css$/ }, async ({ path }) => {
            const contents = await Bun.file(path).text();
            if (contents.includes("}}}")) failing.resolve();
            return { contents, loader: "css" };
          });
          build.onResolve({ filter: /alias\\.css$/ }, async () => {
            await failing.promise;
            return { path: join(import.meta.dir, "b.css") };
          });
        },
      };
    `,
    "index.html": emptyHtmlFile({ styles: ["./a.css"] }),
    "about.html": emptyHtmlFile({}),
    "a.css": `@import "./b.css";\n.a { width: 1px; }`,
    "b.css": `.b { width: 1px; }`,
  },
  async test(dev) {
    expect([await rulesOf(dev, "/index"), await rulesOf(dev, "/about")]).toEqual([["a1px", "b1px"], []]);
    {
      await using batch = await dev.batchChanges({ errors: null });
      await dev.write("about.html", emptyHtmlFile({ styles: ["./alias.css"] }));
      await dev.write("b.css", `.b { width: 2px; }}}`);
    }
    await dev.fetch("/about").text();
    await dev.write("b.css", `.b { width: 3px; }`);
    expect(await rulesOf(dev, "/index")).toEqual(["a1px", "b3px"]);
  },
});
devTest("circular css imports handle hot reload", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["a.css"],
      body: `
        <div class="a">hello</div>
        <div class="b">hello</div>
      `,
    }),
    "a.css": `
      @import "./b.css";
      .a { color: red; }
    `,
    "b.css": `
      @import "./a.css";
      .b { color: blue; }
    `,
  },
  async test(dev) {
    await using client = await dev.client("/");
    await client.style(".a").color.expect.toBe("red");
    await client.style(".b").color.expect.toBe("#00f");

    // Modify one of the circular dependencies
    await dev.write(
      "a.css",
      `
        @import "./b.css";
        .a { color: green; }
      `,
    );
    await client.style(".a").color.expect.toBe("green");
    await client.style(".b").color.expect.toBe("#00f");
  },
});
devTest("asset index stays valid after another css root is freed", {
  // Two independent CSS roots each get an entry in `DevServer.Assets`.
  // When the first one is freed (via a syntax error), its slot is removed
  // with `swapRemoveAt`, which moves the second entry into the first slot.
  // The second CSS file's `path_map` entry must be patched to the new slot
  // so the next edit does not read past the end of the asset array.
  files: {
    "first.html": emptyHtmlFile({
      styles: ["first.css"],
      body: `<div class="first">hello</div>`,
    }),
    "second.html": emptyHtmlFile({
      styles: ["second.css"],
      body: `<div class="second">hello</div>`,
    }),
    "first.css": `
      .first { color: red; }
    `,
    "second.css": `
      .second { color: blue; }
    `,
  },
  async test(dev) {
    // Bundle /first before /second so that `first.css` is registered at
    // a lower asset index than `second.css`.
    {
      await using c1 = await dev.client("/first");
      await c1.style(".first").color.expect.toBe("red");
    }
    await using c2 = await dev.client("/second");
    await c2.style(".second").color.expect.toBe("#00f");

    // Failing `first.css` frees its asset slot via `unrefByPath`, which
    // swap-removes it and moves the data for `second.css` into its slot.
    await dev.write(
      "first.css",
      `
        .first { color: red; }}
      `,
      { errors: null },
    );

    // Editing `second.css` now goes through `replacePath`, which looks up
    // its `path_map` entry. Previously this index was stale (pointed at
    // `files.len`), causing an out-of-bounds read into `refs`/`files`.
    await dev.write(
      "second.css",
      `
        .second { color: green; }
      `,
      { errors: null },
    );
    await c2.style(".second").color.expect.toBe("green");

    // Fix the first file and ensure both pages still work afterwards.
    await dev.write(
      "first.css",
      `
        .first { color: yellow; }
      `,
    );
    await c2.style(".second").color.expect.toBe("green");
    {
      await using c1 = await dev.client("/first");
      await c1.style(".first").color.expect.toBe("#ff0");
    }
  },
});
devTest("css hot update carries the edited stylesheet when another root fails in the same rebuild", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./css-plugin.ts"]
    `,
    "css-plugin.ts": `
      export default {
        name: "css-plugin",
        setup(build) {
          build.onResolve({ filter: /missing\\.png$/ }, () => undefined);
        },
      };
    `,
    "first.html": emptyHtmlFile({
      styles: ["first.css"],
      body: `<div class="first">hello</div>`,
    }),
    "second.html": emptyHtmlFile({
      styles: ["second.css"],
      body: `<div class="second">hello</div>`,
    }),
    "first.css": `
      .first { color: red; }
    `,
    "second.css": `
      .second { color: blue; }
    `,
  },
  async test(dev) {
    {
      await using c1 = await dev.client("/first");
      await c1.style(".first").color.expect.toBe("red");
      await c1.style(".second").notFound();

      await using c2 = await dev.client("/second");
      await c2.style(".second").color.expect.toBe("#00f");

      {
        await using batch = await dev.batchChanges({ errors: null });
        await dev.write(
          "first.css",
          `
            .first {
              background-image: url(./missing.png);
            }
          `,
        );
        await dev.write(
          "second.css",
          `
            .second { color: green; }
          `,
        );
      }
      await c2.style(".second").color.expect.toBe("green");
      await c1.style(".second").notFound();
    }

    await dev.write(
      "first.css",
      `
        .first { color: yellow; }
      `,
    );
    {
      await using c2 = await dev.client("/second");
      await c2.style(".second").color.expect.toBe("green");
    }
    {
      await using c1 = await dev.client("/first");
      await c1.style(".first").color.expect.toBe("#ff0");
    }
  },
});
const manyModules = Array.from({ length: 520 }, (_, i) => `m${i}`);
devTest("css file imported from css first, then from a second page's script", {
  files: {
    "first.html": emptyHtmlFile({
      styles: ["first.css"],
      scripts: ["first.ts"],
    }),
    "second.html": emptyHtmlFile({
      scripts: ["second.ts"],
    }),
    "first.css": `
      .first { color: red; }
    `,
    "child.css": `
      .child { color: blue; }
    `,
    "first.ts": `
      console.log("first");
      import.meta.hot.accept();
    `,
    "second.ts": `
      import "./child.css";
      console.log("second");
    `,
    ...Object.fromEntries(manyModules.map(name => [`modules/${name}.ts`, `export default "${name}";`])),
  },
  async test(dev) {
    await using c1 = await dev.client("/first");
    await c1.expectMessage("first");

    // A bundle without css pushes the client graph past 512 files.
    await dev.write(
      "first.ts",
      [
        ...manyModules.map(name => `import "./modules/${name}";`),
        `console.log("first with modules");`,
        `import.meta.hot.accept();`,
      ].join("\n"),
    );
    await c1.expectMessage("first with modules");

    // "child.css" enters the client graph as a css import, so it doesn't have its own stylesheet.
    await dev.write(
      "first.css",
      `
        @import "./child.css";
        .first { color: red; }
      `,
    );
    await c1.style(".child").color.expect.toBe("#00f");

    // The script import must bundle "child.css" as a stylesheet of this page.
    await using c2 = await dev.client("/second");
    await c2.expectMessage("second");
    await c2.style(".child").color.expect.toBe("#00f");
  },
});
devTest("multiple stylesheets importing same dependency", {
  files: {
    "first.html": emptyHtmlFile({
      styles: ["first.css"],
      body: `
        <div class="first">hello</div>
        <div class="shared">hello</div>
      `,
    }),
    "second.html": emptyHtmlFile({
      styles: ["second.css"],
      body: `
        <div class="second">hello</div>
        <div class="shared">hello</div>
      `,
    }),
    "first.css": `
      @import "./shared.css";
      .first { color: red; }
    `,
    "second.css": `
      @import "./shared.css";
      .second { color: blue; }
    `,
    "shared.css": `
      .shared { color: green; }
    `,
  },
  async test(dev) {
    await using c1 = await dev.client("/first");
    await using c2 = await dev.client("/second");
    await c1.style(".first").color.expect.toBe("red");
    await c2.style(".second").color.expect.toBe("#00f");
    await c1.style(".shared").color.expect.toBe("green");
    await c2.style(".shared").color.expect.toBe("green");

    await dev.write(
      "shared.css",
      `
        .shared { color: yellow; }
      `,
    );

    await c1.style(".shared").color.expect.toBe("#ff0");
    await c2.style(".shared").color.expect.toBe("#ff0");
  },
});
devTest("removing and re-adding css import", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["main.css"],
    }),
    "main.css": `
      @import "./colors.css";
      .main { background: white; }
    `,
    "colors.css": `
      .colored { color: blue; }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.style(".colored").color.expect.toBe("#00f");

    // Remove the import
    await dev.write(
      "main.css",
      `
        /* @import "./colors.css"; */
        .main { background: white; }
      `,
    );
    await c.style(".colored").notFound();

    // A change to 'colors.css' should not trigger a rebuild of 'main.css', nor notify any clients.
    await c.expectNoWebSocketActivity(async () => {
      await dev.write(
        "colors.css",
        `
          .colored { color: yellow; }
        `,
      );
      await dev.write(
        "colors.css",
        `
          .colored { color: blue; }
        `,
      );
    });
    await c.style(".colored").notFound();

    // Re-add the import
    await dev.write(
      "main.css",
      `
        @import "./colors.css";
        .main { background: white; }
      `,
    );
    await c.style(".colored").color.expect.toBe("#00f");
    await c.style(".main").backgroundColor.expect.toBe("#fff");
  },
});
devTest("changing html file with link tag works", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["styles.css"],
    }),
    "styles.css": `
      .test {
        color: blue;
        font-size: 24px;
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.style(".test").color.expect.toBe("#00f");
    await c.style(".test").fontSize.expect.toBe("24px");

    await c.expectReload(async () => {
      await dev.writeNoChanges("index.html");
    });
    await c.style(".test").color.expect.toBe("#00f");
    await c.style(".test").fontSize.expect.toBe("24px");

    await c.hardReload();
    await c.style(".test").color.expect.toBe("#00f");
    await c.style(".test").fontSize.expect.toBe("24px");

    await dev.write(
      "index.html",
      emptyHtmlFile({
        styles: ["other.css"],
      }),
      {
        errors: ['index.html: error: Could not resolve: "other.css". Maybe you need to "bun install"?'],
      },
    );
    await c.expectReload(async () => {
      await dev.write(
        "other.css",
        `
          .other {
            color: red;
          }
        `,
      );
    });
    await c.style(".other").color.expect.toBe("red");
    await c.style(".test").notFound();
    await c.expectReload(async () => {
      await dev.write(
        "index.html",
        emptyHtmlFile({
          styles: ["styles.css"],
        }),
      );
    });
    await c.style(".test").color.expect.toBe("#00f");
    await c.style(".test").fontSize.expect.toBe("24px");
    await c.style(".other").notFound();
    await c.expectReload(async () => {
      await dev.write(
        "index.html",
        emptyHtmlFile({
          styles: ["other.css", "styles.css"],
        }),
      );
    });
    await c.style(".other").color.expect.toBe("red");
    await c.style(".test").color.expect.toBe("#00f");
    await c.style(".test").fontSize.expect.toBe("24px");
  },
});
devTest("a page recovers after the missing @import of a shared stylesheet is created", {
  files: {
    "index.html": emptyHtmlFile({ styles: ["main.css"], scripts: ["main.ts"] }),
    "about.html": emptyHtmlFile({ styles: ["main.css"], scripts: ["about.ts"] }),
    "main.ts": `console.log("main");`,
    "about.ts": `import "./main.css"; console.log("about");`,
    "main.css": `.main { width: 1px; }`,
  },
  async test(dev) {
    const load = async () => {
      await dev.fetch("/index").text();
      const about = await dev.fetch("/about");
      const links = Array.from((await about.text()).matchAll(/<link[^>]*href="([^"]+)"/g), match => match[1]);
      return { status: about.status, links };
    };
    const loaded = { status: 200, links: [expect.stringMatching(/^\/_bun\/asset\/.*\.css$/)] };
    expect(await load()).toEqual(loaded);
    // The other page has a build error of its own the whole time.
    await dev.write("main.ts", `const = ;`, { errors: null });
    expect(await load()).toEqual(loaded);
    await dev.write("main.css", `@import "./n.css";\n.main { width: 1px; }`, { errors: null });
    expect((await load()).status).toBe(500);
    await dev.write("n.css", `.n { width: 2px; }`, { errors: null });
    expect(await load()).toEqual(loaded);
    await using c = await dev.client("/about");
    await c.expectMessage("about");
    await c.style(".n").width.expect.toBe("2px");
  },
});
devTest("an error in a stylesheet reaches a page through an @import that another page links", {
  files: {
    "index.html": emptyHtmlFile({ styles: ["main.css"] }),
    "about.html": emptyHtmlFile({ styles: ["b.css"] }),
    "main.css": `@import "./b.css";\n.m { width: 1px; }`,
    "b.css": `@import "./c.css";\n.b { width: 1px; }`,
    "c.css": `.c { width: 1px; }`,
  },
  async test(dev) {
    // The status of the page, or the width of ".c" in its stylesheet.
    const loadPage = async (url: string) => {
      const page = await dev.fetch(url);
      const html = await page.text();
      if (page.status !== 200) return page.status;
      const css = await dev.fetch(html.match(/\/_bun\/asset\/\w+\.css/)![0]).text();
      return css.match(/\.c \{[^}]*width: (\w+)/)?.[1];
    };
    const load = async () => [await loadPage("/index"), await loadPage("/about")];
    expect(await load()).toEqual(["1px", "1px"]);
    await dev.write("c.css", `.c { width: 2px; }}}`, { errors: null });
    expect(await load()).toEqual([500, 500]);
    await dev.write("c.css", `.c { width: 3px; }`, { errors: null });
    expect(await load()).toEqual(["3px", "3px"]);
  },
});
devTest("css import before create", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["styles.css"],
      body: `
        <div>HELLO</div>
      `,
    }),
  },
  async test(dev) {
    await using c = await dev.client("/", {
      errors: ['index.html: error: Could not resolve: "styles.css". Maybe you need to "bun install"?'],
    });
    await dev.fetch("/").expect.not.toContain("HELLO");
    await dev.write(
      "styles.css",
      `
        body {
          background-image: url(bun.png);
        }
      `,
      {
        errors: ['styles.css:2:21: error: Could not resolve: "bun.png". Maybe you need to "bun install"?'],
      },
    );
    await c.expectReload(async () => {
      await dev.write("bun.png", imageFixtures.bun);
    });
    const backgroundImage = await c.style("body").backgroundImage;
    assert(backgroundImage);
    await dev.fetch(extractCssUrl(backgroundImage)).expectFile(imageFixtures.bun);
    await dev.fetch("/").expect.toContain("HELLO");
  },
});
devTest("css import before create project relative", {
  files: {
    "html/index.html": emptyHtmlFile({
      styles: ["/style/styles.css"],
      body: `
        <div>HELLO</div>
      `,
    }),
  },
  async test(dev) {
    dev.mkdir("style"); // (See DevServer.zig "BUN-10968")
    await using c = await dev.client("/", {
      errors: ['html/index.html: error: Could not resolve: "/style/styles.css"'],
    });
    await dev.fetch("/").expect.not.toContain("HELLO");
    await dev.write(
      "style/styles.css",
      `
        body {
          background-image: url(/assets/bun.png);
        }
      `,
      {
        errors: ['style/styles.css:2:21: error: Could not resolve: "/assets/bun.png"'],
      },
    );
    await c.expectNoWebSocketActivity(async () => {
      await dev.write("assets/bun.png", imageFixtures.bun, { errors: null });
      await dev.delete("assets/bun.png", { errors: null });
    });
    await dev.fetch("/").expect.not.toContain("HELLO");
    await dev.write(
      "style/styles.css",
      `
        body {
          background-image: url(../assets/bun.png);
        }
      `,
      {
        errors: ['style/styles.css:2:21: error: Could not resolve: "../assets/bun.png"'],
      },
    );
    await c.expectReload(async () => {
      await dev.write("assets/bun.png", imageFixtures.bun);
    });
    const backgroundImage = await c.style("body").backgroundImage;
    assert(backgroundImage);
    await dev.fetch(extractCssUrl(backgroundImage)).expectFile(imageFixtures.bun);
    await dev.fetch("/").expect.toContain("HELLO");
  },
});
devTest("a stylesheet that imports a script keeps its error until the import is gone", {
  files: {
    "index.html": emptyHtmlFile({ styles: ["styles.css"] }),
    "styles.css": `@import "./script.ts";`,
    "script.ts": `export {};`,
  },
  async test(dev) {
    const errors = [`styles.css:1:1: error: Cannot import a ".ts" file into a CSS file`];
    await using c = await dev.client("/", { errors });
    await dev.write("styles.css", `@import "./script.ts"; body { color: red }`, { errors });
    expect((await dev.fetch("/")).status).toBe(500);
    await c.expectReload(async () => {
      await dev.write("styles.css", `body { color: red }`);
    });
    await c.style("body").color.expect.toBe("red");
  },
});

// CSS modules. `dev-and-prod.test.ts` compares the names with a production build.
const logsNames = (label = "", accepts = true) => `
  import styles from "./a.module.css";
  console.log("${label}" + Object.values(styles).join());
  ${accepts ? "import.meta.hot.accept();" : ""}
`;
const neverAppears = (name: string, file: string) =>
  `error: The name "${name}" never appears in "${file}" as a CSS modules locally scoped class name. Note that "composes" only works with single class selectors.`;
const composedModules = {
  "a.module.css": `.a { composes: base from "./base.module.css" }`,
  "base.module.css": `.base { color: red }`,
};
const pageWithScript = emptyHtmlFile({ scripts: ["index.ts"] });
devTest("css module updates the script that accepts it", {
  files: {
    "index.html": pageWithScript,
    "index.ts": logsNames(),
    "a.module.css": `.a { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a_BLNoTg");

    await dev.write("a.module.css", `.a { color: green }`);
    await c.style(".a_BLNoTg").color.expect.toBe("green");
    await c.expectMessage();

    await dev.write("a.module.css", `.a { color: green } .b { color: red }`);
    await c.style(".b_BLNoTg").color.expect.toBe("red");
    await c.expectMessage("a_BLNoTg,b_BLNoTg");

    await dev.write("index.ts", logsNames("script: "));
    await c.expectMessage("script: a_BLNoTg,b_BLNoTg");

    {
      await using batch = await dev.batchChanges();
      await dev.write("index.ts", logsNames("both: "));
      await dev.write("a.module.css", `.c { color: red }`);
    }
    await c.style(".a_BLNoTg").notFound();
    await c.expectMessage("both: c_BLNoTg");

    await c.hardReload();
    await c.expectMessage("both: c_BLNoTg");
  },
});
devTest("css module reloads the page for new names if nothing accepts them", {
  files: {
    "index.html": pageWithScript,
    "index.ts": logsNames("", false),
    "a.module.css": `.a { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a_BLNoTg");
    await dev.write("a.module.css", `.a { color: green }`);
    await c.style(".a_BLNoTg").color.expect.toBe("green");
    await c.expectReload(async () => {
      await dev.write("a.module.css", `.b { color: green }`);
    });
    await c.expectMessage("b_BLNoTg");
  },
});
{
  // The harness mutes `console` once the page has asked for a reload.
  const runs = `(globalThis.log ??= console.log)("run " + (globalThis.runs = (globalThis.runs ?? 0) + 1));`;
  const forever = `await new Promise(() => {});`;
  for (const [name, files] of [
    ["is in a top-level await", { "index.ts": `${logsNames("", false)} ${runs} ${forever}` }],
    [
      "has an importer that waits",
      {
        "index.ts": `import "./mount"; import "./forever";`,
        "mount.ts": `${logsNames("", false)} ${runs}`,
        "forever.ts": `export {}; ${forever}`,
      },
    ],
  ] as const) {
    devTest(`css module reloads the page, and does not run a script again, that ${name}`, {
      files: {
        ...files,
        "index.html": emptyHtmlFile({ scripts: ["why.ts", "index.ts"] }),
        "why.ts": `
          import.meta.hot.on("bun:beforeFullReload", () => {
            console.log(JSON.parse(sessionStorage.getItem("bun:hmr:message")).message.split("\\n")[2]);
          });
        `,
        "a.module.css": `.a { color: red }`,
      },
      async test(dev) {
        await using c = await dev.client("/");
        await c.expectMessage("a_BLNoTg", "run 1");
        await c.expectReload(async () => {
          await dev.write("a.module.css", `.b { color: red }`);
        });
        const reader = "mount.ts" in files ? "mount.ts" : "index.ts";
        await c.expectMessage(`Module "a.module.css" is not accepted by ${reader},`, "b_BLNoTg", "run 1");
      },
    });
  }
  for (const accepts of [
    `import.meta.hot.accept();`,
    `import.meta.hot.accept("./mount", () => {});`,
    `import.meta.hot.data.a = 1;`,
  ]) {
    devTest(`css module runs a script in a top-level await again below ${accepts}`, {
      files: {
        "index.html": pageWithScript,
        "index.ts": `import("./mount"); ${accepts}`,
        "mount.ts": `
          ${logsNames("", false)}
          await (globalThis.gate ??= new Promise(resolve => (globalThis.openGate = resolve)));
        `,
        "a.module.css": `.a { color: red }`,
      },
      async test(dev) {
        await using c = await dev.client("/");
        await c.expectMessage("a_BLNoTg");
        const updated = dev.write("a.module.css", `.b { color: red }`);
        await c.expectMessage("b_BLNoTg");
        await c.js`globalThis.openGate()`;
        await updated;
      },
    });
  }
}
devTest("css module does not reload the page for a script that has yet to run", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `import "./gate"; ${logsNames("", false)}`,
    "gate.ts": `
      console.log("gate");
      await new Promise(resolve => (globalThis.openGate = resolve));
      export {};
    `,
    "a.module.css": `.a { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("gate");
    await dev.write("a.module.css", `.b { color: red }`);
    await c.js`globalThis.openGate()`;
    await c.expectMessage("b_BLNoTg");
  },
});
devTest("css module does not update a script that only imports its styles", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `
      import "./a.module.css";
      import "./reads";
      import "./requires";
      import "./later";
      console.log("index");
      import.meta.hot.accept();
    `,
    "reads.ts": `
      import "./a.module.css";
      ${logsNames()}
    `,
    "requires.ts": `
      import "./b.module.css";
      console.log(Object.values(require("./b.module.css")).join());
      import.meta.hot.accept();
    `,
    "later.ts": `globalThis.later = () => import("./a.module.css");`,
    "b.module.css": `.b { color: red }`,
    "a.module.css": `.a { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a_BLNoTg", "b_Kd7Gww", "index");
    await dev.writeNoChanges("index.ts");
    await c.expectMessage("index");
    await dev.write("a.module.css", `.b { color: red }`);
    await c.expectMessage("b_BLNoTg");
    await dev.write("b.module.css", `.c { color: red }`);
    await c.expectMessage("c_Kd7Gww");
  },
});
devTest("css module updates what the modules that do not accept it computed", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `
      import { a } from "./a.module.css";
      import { theme } from "./theme";
      import * as star from "./star";
      console.log([a, theme.primary, Object.keys(star).sort()].join());
      import.meta.hot.accept();
    `,
    "theme.ts": `
      import { styles } from "./styles";
      export const theme = { primary: styles.a };
      console.log("theme");
      import.meta.hot.dispose(() => console.log("dispose"));
    `,
    "styles.ts": `export { default as styles } from "./a.module.css";`,
    "star.ts": `export * from "./star2";`,
    "star2.ts": `export * from "./a.module.css";`,
    "a.module.css": `.a { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("theme", "a_BLNoTg,a_BLNoTg,a,default");
    await dev.write("a.module.css", `.a { composes: b } .b { color: red }`);
    await c.expectMessage("dispose", "theme", "b_BLNoTg a_BLNoTg,b_BLNoTg a_BLNoTg,a,b,default");
    {
      await using batch = await dev.batchChanges();
      await dev.writeNoChanges("index.ts");
      await dev.writeNoChanges("theme.ts");
      await dev.write("a.module.css", `.a { color: red }`);
    }
    await c.expectMessage("dispose", "theme", "a_BLNoTg,a_BLNoTg,a,default");
  },
});
devTest("css module does not run a module that is no longer imported", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `import "./old"; ${logsNames()}`,
    "old.ts": logsNames("old: ", false),
    "a.module.css": `.a { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("old: a_BLNoTg", "a_BLNoTg");
    await dev.write("index.ts", logsNames());
    await c.expectMessage("a_BLNoTg");
    await dev.write("a.module.css", `.b { color: red }`);
    await c.expectMessage("b_BLNoTg");
  },
});
for (const load of ["import", "require"]) {
  devTest(`css module updates a module that ${load}() loaded once`, {
    files: {
      "index.html": pageWithScript,
      "index.ts": `
        globalThis.widget ??= ${load}("./widget");
        import.meta.hot.accept();
      `,
      "widget.ts": logsNames("", false),
      "a.module.css": `.a { color: red }`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("a_BLNoTg");
      await dev.write("a.module.css", `.b { color: red }`);
      await c.expectMessage("b_BLNoTg");
    },
  });
}
devTest("css module updates a script that awaits the import() of a module with top-level await", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `
      await 0;
      console.log((await import("./widget")).names);
      import.meta.hot.accept();
    `,
    "widget.ts": `
      import styles from "./a.module.css";
      await new Promise(resolve => setTimeout(resolve));
      export const names = Object.values(styles).join();
    `,
    "a.module.css": `.a { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a_BLNoTg");
    await dev.write("a.module.css", `.b { color: red }`);
    await c.expectMessage("b_BLNoTg");
  },
});
for (const [name, imports] of [
  ["import", `import styles from "./a.module.css";`],
  ["require()", `const styles = require("./a.module.css");`],
  ["import()", `const styles = await import("./a.module.css");`],
]) {
  devTest(`a script starts to ${name} the css module of another script`, {
    files: {
      "first.html": pageWithScript,
      "second.html": emptyHtmlFile({ scripts: ["second.ts"] }),
      "both.html": emptyHtmlFile({ scripts: ["index.ts", "second.ts"] }),
      "index.ts": logsNames("first: ", false),
      "second.ts": `import.meta.hot.accept();`,
      "a.module.css": `.a { color: red }`,
    },
    async test(dev) {
      await using first = await dev.client("/first");
      await using second = await dev.client("/second");
      await using both = await dev.client("/both");
      await first.expectMessage("first: a_BLNoTg");
      await both.expectMessage("first: a_BLNoTg");
      await dev.write("second.ts", `${imports} console.log("second: " + styles.a); import.meta.hot.accept();`);
      await first.expectMessage();
      await second.expectMessage("second: a_BLNoTg");
      await both.expectMessage("second: a_BLNoTg");
    },
  });
}
devTest("css module is imported again by a page that loaded without it", {
  files: {
    "index.html": pageWithScript,
    "index.ts": logsNames(),
    "a.module.css": `.a { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a_BLNoTg");
    await dev.write("index.ts", `import.meta.hot.accept();`);
    await c.hardReload();
    await dev.write("index.ts", logsNames());
    await c.expectMessage("a_BLNoTg");
    await c.js`
      for (let i = 0; i < 1000 && document.adoptedStyleSheets.length === 0; i++)
        await new Promise(resolve => setTimeout(resolve, 10));
    `;
    await c.style(".a_BLNoTg").color.expect.toBe("red");
  },
});
for (const then of ["", ".a { composes: missing }"])
  devTest(`a page links a stylesheet that was broken when a script started to import it (then: "${then}")`, {
    files: {
      "index.html": pageWithScript,
      "index.ts": `import.meta.hot.accept();`,
      "a.module.css": `}}`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await dev.write("index.ts", `import "./a.module.css"; import.meta.hot.accept();`, {
        errors: ["a.module.css:1:3: error: Unexpected end of input"],
      });
      if (then) await dev.write("a.module.css", then, { errors: null });
      await dev.write("a.module.css", `.a { color: red }`);
      await c.style(".a_BLNoTg").color.expect.toBe("red");
    },
  });
devTest("a file keeps the loader of its import attribute after an edit", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `
      import "./a.txt" with { type: "css" };
      import styles from "./b.css" with { type: "local-css" };
      import text from "./c.css" with { type: "text" };
      import url from "data:text/css,.d { color: red }";
      console.log(JSON.stringify([styles, text, url]));
      import.meta.hot.accept();
    `,
    "a.txt": `.a { color: red }`,
    "b.css": `.b { color: red }`,
    "c.css": `.c { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`[{"b":"b_SvS1Lg"},".c { color: red }",{}]`);
    await c.style(".d").color.expect.toBe("red");
    await dev.write("a.txt", `.a { color: green }`);
    await c.style(".a").color.expect.toBe("green");
    await dev.write("b.css", `.e { color: green }`);
    await c.expectMessage(`[{"e":"e_SvS1Lg"},".c { color: red }",{}]`);
    await dev.write("c.css", `.c { color: green }`);
    await c.expectMessage(`[{"e":"e_SvS1Lg"},".c { color: green }",{}]`);
  },
});
devTest("a file keeps the loader of its import attribute after what it references is deleted", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `
      import styles from "./a.txt" with { type: "local-css" };
      try { require("./optional"); } catch {}
      console.log(Object.keys(styles).join());
      import.meta.hot.accept();
    `,
    "a.txt": `.a { background: url(./x.png) }`,
    "x.png": imageFixtures.bun,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a");
    await dev.delete("x.png", { errors: null });
    await c.expectMessage();
    await dev.write("a.txt", `.b { color: red }`);
    await c.expectMessage("b");
  },
});
devTest("a stylesheet stays one while or after another script imports it as text", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `
      import "./a.css";
      import "./text";
      import.meta.hot.accept();
    `,
    "text.ts": `import.meta.hot.accept();`,
    "a.css": `@import "./b.css"; .a { color: red }`,
    "b.css": `.b { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    for (const [name, imports] of [
      ["a", ``],
      ["b", `@import "./b.css";`],
    ]) {
      await dev.write("a.css", `${imports} .a { color: red }`);
      await dev.write(
        "text.ts",
        `import text from "./${name}.css" with { type: "text" }; globalThis.text = text; import.meta.hot.accept();`,
      );
      await c.style(`.${name}`).color.expect.toBe("red");
      await dev.write(`${name}.css`, `.${name} { color: green }`);
      await c.style(`.${name}`).color.expect.toBe("green");
      await dev.write("text.ts", `import.meta.hot.accept();`);
      await dev.write(`${name}.css`, `.${name} { color: red }`);
      await c.style(`.${name}`).color.expect.toBe("red");
    }
  },
});
devTest("the only import of a stylesheet gets another attribute", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `import "./a.css"; import.meta.hot.accept();`,
    "a.css": `.a { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    for (const [attribute, expected] of [
      [`with { type: "local-css" }`, `{"a":"a_axtAzQ"}`],
      [`with { type: "text" }`, `".a { color: red }"`],
      [``, `{}`],
    ]) {
      await dev.write(
        "index.ts",
        `import a from "./a.css" ${attribute}; console.log(JSON.stringify(a)); import.meta.hot.accept();`,
      );
      await c.expectMessage(expected);
    }
    await c.style(".a").color.expect.toBe("red");
  },
});
devTest("a stylesheet that a page no longer imports stays off after an edit", {
  files: {
    "index.html": pageWithScript,
    "other.html": emptyHtmlFile({ styles: ["a.module.css"] }),
    "index.ts": logsNames(),
    "a.module.css": `.a { color: red }`,
  },
  async test(dev) {
    await dev.fetch("/other").expect.toInclude(".css");
    await using c = await dev.client("/index");
    await c.expectMessage("a_BLNoTg");
    await dev.write("index.ts", `import.meta.hot.accept();`);
    await dev.write("a.module.css", `.a { color: green }`);
    await c.style(".a_BLNoTg").notFound();
  },
});
devTest("a stylesheet updates after the page has added its link again", {
  files: {
    "index.html": emptyHtmlFile({ styles: ["a.css"] }),
    "a.css": `.a { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    const addLinkAgain = () => c.js`
      const link = document.querySelector("link");
      const again = Object.assign(document.createElement("link"), { rel: "stylesheet", href: link.href });
      link.remove();
      await new Promise(resolve => {
        again.onload = () => setTimeout(resolve);
        document.head.prepend(again);
      });
      // A browser makes the sheet after the mutation is observed.
      again.sheet.disabled = false;
      again.dispatchEvent(new Event("load"));
      return again.sheet.disabled;
    `;
    expect(await addLinkAgain()).toBe(false);
    await dev.write("a.css", `.a { color: green }`);
    await c.style(".a").color.expect.toBe("green");
    expect(await addLinkAgain()).toBe(true);
  },
});
devTest("a stylesheet of the server stays one when the browser imports it as text", {
  framework: {
    ...minimalFramework,
    fileSystemRouterTypes: [{ ...minimalFramework.fileSystemRouterTypes![0], clientEntryPoint: "./client.ts" }],
  },
  files: {
    "client.ts": ``,
    "routes/index.ts": `
      import "../a.css";
      export default (req, meta) => new Response(meta.styles[0]);
    `,
    "a.css": `.a { color: red }`,
  },
  async test(dev) {
    const href = await dev.fetch("/").text();
    await dev.write("client.ts", `import text from "./a.css" with { type: "text" }; console.log(text);`);
    await dev.write("a.css", `.a { color: green }`);
    await dev.fetch(href).expect.toInclude("green");
  },
});
devTest("a file of the server keeps the loader of its import attribute after an edit", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import styles from "../a.css" with { type: "local-css" };
      import text from "../b.css" with { type: "text" };
      export default () => Response.json([styles, text]);
    `,
    "a.css": `.a { color: red }`,
    "b.css": `.b { color: red }`,
  },
  async test(dev) {
    await dev.fetch("/").equals([{ a: "a_axtAzQ" }, ".b { color: red }"]);
    for (const name of ["c", "d"]) {
      await dev.write("a.css", `.${name} { color: red }`);
      await dev.write("b.css", `.${name} { color: red }`);
      await dev.fetch("/").equals([{ [name]: name + "_axtAzQ" }, `.${name} { color: red }`]);
    }
  },
});
devTest("css module is accepted by its specifier", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `
      import "./a.module.css";
      import { star } from "./star";
      console.log(star);
      import.meta.hot.accept("./a.module.css", next => console.log(next.a + " " + next.default.b));
      import.meta.hot.accept("./star", next => console.log(next.moon));
    `,
    "star.ts": `export * from "./b.module.css";`,
    "a.module.css": `.a { color: red }`,
    "b.module.css": `.star { color: red }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("star_Kd7Gww");
    await dev.write("a.module.css", `.a, .b { color: red }`);
    await c.expectMessage("a_BLNoTg b_BLNoTg");
    await dev.write("b.module.css", `.moon { color: red }`);
    await c.expectMessage("moon_Kd7Gww");
    {
      await using batch = await dev.batchChanges();
      await dev.writeNoChanges("star.ts");
      await dev.write("b.module.css", `.moon { composes: sun } .sun { color: red }`);
    }
    await c.expectMessage("sun_Kd7Gww moon_Kd7Gww");
  },
});
for (const [name, files] of [
  [
    "the page links",
    { "index.html": emptyHtmlFile({ styles: ["a.module.css"], scripts: ["index.ts"] }), "index.ts": `` },
  ],
  ["the script imports for its styles", { "index.html": pageWithScript, "index.ts": `import "./a.module.css";` }],
  [
    "another one composes from",
    {
      "index.html": pageWithScript,
      "index.ts": `import "./other.module.css";`,
      "other.module.css": `.other { composes: a from "./a.module.css" }`,
    },
  ],
  ["nothing imports", { "index.html": pageWithScript, "index.ts": `` }],
] as const) {
  devTest(`a script starts to read a css module that ${name}`, {
    files: {
      ...files,
      "index.ts": files["index.ts"] + `import.meta.hot.accept();`,
      "a.module.css": `.a { color: red }`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await dev.write("index.ts", files["index.ts"] + logsNames());
      await c.expectMessage("a_BLNoTg");
      await c.style(".a_BLNoTg").color.expect.toBe("red");
    },
  });
}
devTest("css module is shared by two pages", {
  files: {
    "first.html": pageWithScript,
    "second.html": emptyHtmlFile({ scripts: ["second.ts"] }),
    "index.ts": logsNames("first: "),
    "second.ts": logsNames("second: "),
    "a.module.css": `.a { color: red }`,
  },
  async test(dev) {
    await using first = await dev.client("/first");
    await first.expectMessage("first: a_BLNoTg");
    await using second = await dev.client("/second");
    await second.expectMessage("second: a_BLNoTg");
    await dev.write("a.module.css", `.b { color: red }`);
    await first.expectMessage("first: b_BLNoTg");
    await second.expectMessage("second: b_BLNoTg");
  },
});
devTest("css module keeps its names through a syntax error", {
  files: {
    "index.html": pageWithScript,
    "index.ts": logsNames(),
    "a.module.css": `.a { color: red } }}`,
  },
  async test(dev) {
    const errors = ["a.module.css:1:21: error: Unexpected end of input"];
    await using c = await dev.client("/", { errors });
    await c.expectReload(async () => {
      await dev.write("a.module.css", `.a { color: red }`);
    });
    await c.expectMessage("a_BLNoTg");

    await dev.write("a.module.css", `.b { color: red } }}`, { errors });
    await c.style(".a_BLNoTg").color.expect.toBe("red");
    await dev.write("a.module.css", `.a { color: green }`);
    await c.style(".a_BLNoTg").color.expect.toBe("green");
    await c.expectMessage();
    await c.hardReload();
    await c.expectMessage("a_BLNoTg");
  },
});
devTest("css module follows the file that it composes from", {
  files: {
    "index.html": pageWithScript,
    "index.ts": logsNames(),
    ...composedModules,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("base_1Cz41w a_BLNoTg");

    await dev.write("base.module.css", `.base { color: green }`);
    await c.style(".base_1Cz41w").color.expect.toBe("green");
    await c.expectMessage();

    await dev.write("base.module.css", `.base { composes: more; color: green } .more { top: 0 }`);
    await c.expectMessage("more_1Cz41w base_1Cz41w a_BLNoTg");

    for (const [broken, error] of [
      [`.renamed { color: red }`, `a.module.css:1:15: ${neverAppears("base", "base.module.css")}`],
      [`.base { color: red } }}`, `base.module.css:1:24: error: Unexpected end of input`],
      [`.base { composes: missing }`, `base.module.css:1:18: ${neverAppears("missing", "base.module.css")}`],
    ]) {
      await dev.write("base.module.css", broken, { errors: [error] });
      await c.expectMessage();
    }

    await dev.write("base.module.css", `.base { color: red }`);
    await c.expectMessage("base_1Cz41w a_BLNoTg");
    await c.style(".base_1Cz41w").color.expect.toBe("red");
  },
});
devTest("a script reads a css module and the file that it composes from", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `
      import { a } from "./a.module.css";
      import { base } from "./base.module.css";
      console.log(a + ", " + base);
      import.meta.hot.accept();
    `,
    ...composedModules,
    "base.module.css": `}}`,
  },
  async test(dev) {
    await using c = await dev.client("/", { errors: ["base.module.css:1:3: error: Unexpected end of input"] });
    await c.expectReload(async () => {
      await dev.write("base.module.css", composedModules["base.module.css"]);
    });
    await c.expectMessage("base_1Cz41w a_BLNoTg, base_1Cz41w");
    await dev.write("base.module.css", `.base { composes: more } .more { top: 0 }`);
    await c.expectMessage("more_1Cz41w base_1Cz41w a_BLNoTg, more_1Cz41w base_1Cz41w");
  },
});
devTest("the error of a file goes away when no css module composes from it", {
  files: {
    "index.html": pageWithScript,
    "index.ts": logsNames(),
    ...composedModules,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("base_1Cz41w a_BLNoTg");
    await dev.write("base.module.css", `.base { composes: missing }`, {
      errors: [`base.module.css:1:18: ${neverAppears("missing", "base.module.css")}`],
    });
    await dev.write("a.module.css", `.a { color: red }`);
    await c.expectMessage("a_BLNoTg");
  },
});
devTest("a css module that nothing imports has no errors", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `import "./a.module.css"; import.meta.hot.accept();`,
    ...composedModules,
  },
  async test(dev) {
    const imports = (file: string) => dev.write("index.ts", `import "./${file}"; import.meta.hot.accept();`);
    await using c = await dev.client("/");
    await imports("base.module.css");
    await dev.write("base.module.css", `.renamed { color: red }`);
    await dev.write("base.module.css", composedModules["base.module.css"]);

    await imports("a.module.css");
    await c.style(".base_1Cz41w").color.expect.toBe("red");
    await dev.write("a.module.css", `.a { composes: missing }`, { errors: null });
    await imports("base.module.css");

    await dev.write("a.module.css", composedModules["a.module.css"]);
    await imports("a.module.css");
    {
      await using batch = await dev.batchChanges();
      await imports("base.module.css");
      await dev.write("a.module.css", `.a { composes: missing }`);
    }
  },
});
for (const [name, broken, error] of [
  ["never was valid", { "a.module.css": `}}` }, `1:3: error: Unexpected end of input`],
  [
    "imports itself",
    { "a.module.css": `.a { composes: b from "./a.module.css" }` },
    `1:15: ${neverAppears("b", "a.module.css")}`,
  ],
  [
    "is in a circle",
    { "a.module.css": `@import "./b.css"; .a { composes: b }`, "b.css": `@import "./a.module.css";` },
    `1:34: ${neverAppears("b", "a.module.css")}`,
  ],
] as const) {
  devTest(`the error of a stylesheet that ${name} goes away with its import`, {
    files: { "index.html": pageWithScript, "index.ts": `import.meta.hot.accept();`, ...broken },
    async test(dev) {
      await using c = await dev.client("/");
      const imports = Object.keys(broken).map(file => `import "./${file}";`);
      await dev.write("index.ts", `${imports.join("")} import.meta.hot.accept();`, {
        errors: [`a.module.css:${error}`],
      });
      await dev.write("index.ts", `import.meta.hot.accept();`);
    },
  });
}
devTest("the error of a stylesheet goes away with the last one that imports it", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `import.meta.hot.accept();`,
    "a.css": `@import "./b.css";`,
    "b.css": `}}`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    const errors = ["b.css:1:3: error: Unexpected end of input"];
    await dev.write("index.ts", `import "./a.css"; import "./b.css"; import.meta.hot.accept();`, { errors });
    await dev.write("index.ts", `import "./a.css"; import.meta.hot.accept();`, { errors });
    await dev.write("index.ts", `import.meta.hot.accept();`);
  },
});
devTest("a data: stylesheet keeps its error", {
  files: {
    "index.html": pageWithScript,
    "index.ts": `import styles from "data:text/css,}}"; console.log(styles);`,
  },
  async test(dev) {
    for (let i = 0; i < 2; i++) expect((await dev.fetch("/")).status).toBe(500);
  },
});
devTest("the error of a file goes away when the css module that composes from it is deleted", {
  files: {
    "index.html": pageWithScript,
    "other.html": emptyHtmlFile({ styles: ["a.module.css"] }),
    "index.ts": ``,
    ...composedModules,
  },
  async test(dev) {
    await dev.fetch("/other").expect.toInclude(".css");
    await using c = await dev.client("/index");
    await dev.write("base.module.css", `.base { composes: missing }`, {
      errors: [`base.module.css:1:18: ${neverAppears("missing", "base.module.css")}`],
    });
    await dev.delete("a.module.css", {
      errors: [`other.html: error: Could not resolve: "a.module.css". Maybe you need to "bun install"?`],
    });
  },
});
for (const [name, file, broken, error] of [
  ["a missing name", "a.module.css", `.a { composes: b }`, `1:15: ${neverAppears("b", "a.module.css")}`],
  [
    "an id",
    "a.module.css",
    `.a { composes: b } #b { top: 0 }`,
    `1:15: error: The composes property cannot be used with "b", because it is not a single class name.`,
  ],
  [
    "from a script",
    "a.module.css",
    `.a { composes: b from "./index.ts" }`,
    `1:23: error: Cannot import a ".ts" file into a CSS file`,
  ],
  ["from a file with a syntax error", "base.module.css", `}}`, `1:3: error: Unexpected end of input`],
] as const) {
  devTest(`css module that composes ${name} on the first load`, {
    files: {
      "index.html": pageWithScript,
      "index.ts": logsNames(),
      ...composedModules,
      [file]: broken,
    },
    async test(dev) {
      await using c = await dev.client("/", { errors: [`${file}:${error}`] });
      await c.expectReload(async () => {
        await dev.write(file, composedModules[file]);
      });
      await c.expectMessage("base_1Cz41w a_BLNoTg");
    },
  });
}
for (const separateSSRGraph of [false, true]) {
  const framework = {
    ...minimalFramework,
    serverComponents: { ...minimalFramework.serverComponents!, separateSSRGraph },
  };
  const files = {
    "routes/index.ts": `
      import { styles } from "../ssr"${separateSSRGraph ? ` with { bunBakeGraph: "ssr" }` : ``};
      export default (req, meta) => Response.json({ styles, evaluations, href: meta.styles[0] });
    `,
    "ssr.ts": `
      export { default as styles } from "./a.module.css";
      globalThis.evaluations = (globalThis.evaluations ?? 0) + 1;
      import.meta.hot.accept();
    `,
    ...composedModules,
  };
  devTest(`css module on the server (separateSSRGraph: ${separateSSRGraph})`, {
    framework,
    files: {
      ...files,
      "routes/other.ts": `
        import styles from "../a.module.css";
        export default () => Response.json(styles);
      `,
    },
    async test(dev) {
      const { href, ...first } = await dev.fetch("/").json();
      expect(first).toEqual({ styles: { a: "base_1Cz41w a_BLNoTg" }, evaluations: 1 });
      await dev.fetch(href).expect.toInclude(".base_1Cz41w {");
      await dev.fetch("/other").equals({ a: "base_1Cz41w a_BLNoTg" });

      await dev.write("base.module.css", `.base { color: green }`);
      await dev.fetch("/").equals({ ...first, href });
      await dev.fetch(href).expect.toInclude("green");

      await dev.write("base.module.css", `}}`);
      await dev.write("base.module.css", files["base.module.css"]);
      await dev.fetch("/").equals({ ...first, href });

      await dev.write("a.module.css", `.b { color: red }`);
      await dev.fetch("/").equals({ styles: { b: "b_BLNoTg" }, evaluations: 2, href });
      await dev.fetch(href).expect.toInclude(".b_BLNoTg {");
      await dev.fetch("/other").equals({ b: "b_BLNoTg" });

      await dev.write("a.module.css", `.c { composes: missing }`);
      expect((await dev.fetch("/other")).status).toBe(500);
      await dev.write("a.module.css", `.c { color: red }`);
      await dev.fetch("/other").equals({ c: "c_BLNoTg" });
      expect((await dev.fetch("/").json()).styles).toEqual({ c: "c_BLNoTg" });

      // The importer bundles the broken file for its own graph.
      await dev.write("a.module.css", `}}`);
      await dev.writeNoChanges("ssr.ts");
      expect((await dev.fetch("/")).status).toBe(500);
      await dev.write("a.module.css", `.d { color: red }`);
      await dev.fetch("/other").equals({ d: "d_BLNoTg" });
      expect((await dev.fetch("/").json()).styles).toEqual({ d: "d_BLNoTg" });
    },
  });
  for (const name of ["a.module.css", "base.module.css"] as const) {
    devTest(`server starts to read a css module while ${name} is broken (separateSSRGraph: ${separateSSRGraph})`, {
      framework,
      files: { ...files, "ssr.ts": `export let styles; globalThis.evaluations = 0;`, [name]: `}}` },
      async test(dev) {
        await dev.fetch("/").equals({ evaluations: 0 });
        await dev.write("ssr.ts", files["ssr.ts"]);
        await dev.write(name, files[name]);
        expect((await dev.fetch("/").json()).styles).toEqual({ a: "base_1Cz41w a_BLNoTg" });
      },
    });
  }
  for (const load of ["require", "await import"]) {
    devTest(`server starts to ${load}() a broken css module (separateSSRGraph: ${separateSSRGraph})`, {
      framework,
      files: { ...files, "ssr.ts": `export let styles; globalThis.evaluations = 0;`, "a.module.css": `}}` },
      async test(dev) {
        await dev.fetch("/").equals({ evaluations: 0 });
        await dev.write("ssr.ts", `export const styles = (${load}("./a.module.css")).a;`);
        await dev.write("a.module.css", `.a { color: red }`);
        expect((await dev.fetch("/").json()).styles).toBe("a_BLNoTg");
      },
    });
  }
  devTest(`css module updates what the server computed (separateSSRGraph: ${separateSSRGraph})`, {
    framework,
    files: {
      ...files,
      "routes/other.ts": files["routes/index.ts"].replace("{ styles, ", "{ styles: copy, ") + `const copy = styles;`,
      "ssr.ts": `
        import { a } from "./a.module.css";
        export const styles = { a };
        globalThis.evaluations = 0;
      `,
    },
    async test(dev) {
      for (const route of ["/", "/other"]) {
        expect((await dev.fetch(route).json()).styles).toEqual({ a: "base_1Cz41w a_BLNoTg" });
      }
      await dev.write("a.module.css", `.a { color: red }`);
      for (const route of ["/", "/other"]) {
        expect((await dev.fetch(route).json()).styles).toEqual({ a: "a_BLNoTg" });
      }
    },
  });
  for (const first of separateSSRGraph ? ["/", "/text"] : ["/"]) {
    devTest(`server keeps the text of a linked stylesheet (separateSSRGraph: ${separateSSRGraph}, first: ${first})`, {
      framework,
      files: {
        "routes/index.ts": files["routes/index.ts"],
        "routes/text.ts": `
          import text from "../a.css" with { type: "text" };
          export default () => new Response(text);
        `,
        "ssr.ts": `import "./a.css"; export let styles; globalThis.evaluations = 0;`,
        "a.css": `.a { color: red }`,
      },
      async test(dev) {
        await dev.fetch(first).expect.toBeString();
        await dev.fetch("/").expect.toInclude(".css");
        await dev.fetch("/text").equals(".a { color: red }");
        await dev.writeNoChanges("a.css");
        await dev.fetch("/text").equals(".a { color: red }");
      },
    });
  }
  for (const [name, broken] of [
    ["a.module.css", `}}`],
    ["a.module.css", `.a { composes: missing }`],
    ["base.module.css", `}}`],
  ] as const) {
    devTest(`server recovers from "${broken}" in ${name} (separateSSRGraph: ${separateSSRGraph})`, {
      framework,
      files: { ...files, [name]: broken },
      async test(dev) {
        expect((await dev.fetch("/")).status).toBe(500);
        await dev.write(name, files[name]);
        expect((await dev.fetch("/").json()).styles).toEqual({ a: "base_1Cz41w a_BLNoTg" });
      },
    });
  }
}
for (const directive of ["", `"use client";`]) {
  devTest(`SSR graph keeps the text of a css module that the server reads (${directive})`, {
    framework: {
      ...minimalFramework,
      serverComponents: { ...minimalFramework.serverComponents!, separateSSRGraph: true },
    },
    files: {
      "routes/index.ts": `
        import "../ssr"${directive ? `` : ` with { bunBakeGraph: "ssr" }`};
        import styles from "../a.module.css";
        export default () => Response.json(styles);
      `,
      "routes/text.ts": `
        import { text } from "../ssr" with { bunBakeGraph: "ssr" };
        export default () => new Response(text);
      `,
      "ssr.ts": `
        ${directive}
        import contents from "./a.module.css" with { type: "text" };
        export const text = contents;
      `,
      "a.module.css": `.a { color: red }`,
    },
    async test(dev) {
      await dev.fetch("/").equals({ a: "a_BLNoTg" });
      await dev.fetch("/text").equals(".a { color: red }");
    },
  });
}
{
  const gate = `await (globalThis.gate ??= Promise.withResolvers()).promise;`;
  const responds = `export default () => new Response(text);`;
  for (const [name, files] of [
    [
      "is in a top-level await",
      { "routes/index.ts": `import { a } from "../a.module.css"; const text = a; ${gate} ${responds}` },
    ],
    [
      "waits for the top-level await of an import",
      {
        "routes/index.ts": `
          import { name } from "../name";
          import { nothing } from "../gate";
          const text = name + nothing.trim();
          ${responds}
        `,
        "name.ts": `import { a } from "./a.module.css"; export const name = a;`,
        "gate.ts": `${gate} export const nothing = "";`,
      },
    ],
    [
      "awaits the import() of one in a top-level await",
      {
        "routes/index.ts": `import.meta.hot.accept(); const { text } = await import("../slow"); ${responds}`,
        "slow.ts": `import { a } from "./a.module.css"; export const text = a; ${gate}`,
      },
    ],
    [
      "awaits the import() of one that waits",
      {
        "routes/index.ts": `const { text } = await import("../slow"); ${responds}`,
        "slow.ts": `import { a } from "./a.module.css"; import "./gate"; export const text = a;`,
        "gate.ts": gate,
      },
    ],
  ] as const) {
    devTest(`css module updates a server module that ${name}`, {
      framework: minimalFramework,
      files: {
        ...files,
        "routes/started.ts": `export default () => Response.json(!!globalThis.gate);`,
        "routes/open.ts": `export default () => Response.json(globalThis.gate.resolve() ?? null);`,
        "a.module.css": `.a { color: red }`,
      },
      async test(dev) {
        const first = dev.fetch("/").text();
        while (!(await dev.fetch("/started").json()));
        await dev.write("a.module.css", `.a { composes: b } .b { color: red }`);
        // As from a page that reloads. It finds the route without exports, and must not run it.
        expect((await dev.fetch("/")).status).toBe(500);
        await dev.fetch("/open").equals(null);
        expect(await first).toBe("b_BLNoTg a_BLNoTg");
        await dev.fetch("/").equals("b_BLNoTg a_BLNoTg");
      },
    });
  }
}
devTest("server keeps nothing for the import() of a URL", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import { heapStats } from "bun:jsc";
      export default async () => {
        for (let i = 0; i < 500; i++) await import(new URL("data:text/javascript,"));
        Bun.gc(true);
        return Response.json(heapStats().objectTypeCounts.Set);
      };
    `,
  },
  async test(dev) {
    const before = await dev.fetch("/").json();
    expect((await dev.fetch("/").json()) - before).toBeLessThan(250);
  },
});
devTest("css module of a client component has the same names on the server and in the browser", {
  framework: {
    fileSystemRouterTypes: [{ ...minimalFramework.fileSystemRouterTypes![0], clientEntryPoint: "./client.ts" }],
    serverComponents: { ...minimalFramework.serverComponents!, separateSSRGraph: true },
  },
  files: {
    "client.ts": `import "bun:bake/client";`,
    "Component.ts": `
      "use client";
      export { default as styles } from "./a.module.css";
    `,
    "routes/index.ts": `
      import "../Component";
      export default (req, meta) => new Response(meta.modules[0]);
    `,
    "routes/ssr.ts": `
      import { styles } from "../Component" with { bunBakeGraph: "ssr" };
      export default () => Response.json(styles);
    `,
    "a.module.css": `.a { color: red }`,
  },
  async test(dev) {
    await dev.fetch(await dev.fetch("/").text()).expect.toInclude(`"a_BLNoTg"`);
    await dev.fetch("/ssr").equals({ a: "a_BLNoTg" });
    await dev.write("a.module.css", `.b { color: red }`);
    await dev.fetch(await dev.fetch("/").text()).expect.toInclude(`"b_BLNoTg"`);
    await dev.fetch("/ssr").equals({ b: "b_BLNoTg" });
  },
});
{
  const app = (options = "") => `
    export default {
      app: {
        framework: {
          fileSystemRouterTypes: [
            { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts", clientEntryPoint: "./index.ts", ${options} },
          ],
        },
      },
    };
  `;
  const files = {
    "bun.app.ts": app(),
    "server.ts": `
      import { a } from "./a.module.css";
      export function render(req, meta) {
        const html = \`<h1>\${a} \${meta.pageModule.default()}</h1><script type="module" src="\${meta.modules[0]}"></script>\`;
        return new Response(html, { headers: { "Content-Type": "text/html" } });
      }
    `,
    "index.ts": logsNames(),
    "routes/index.ts": `
      import styles from "../b.module.css";
      import "../c.module.css";
      export default () => Object.values(styles).join();
    `,
    "a.module.css": `.a { color: red }`,
    "b.module.css": `.b { color: red }`,
    "c.module.css": `.c { color: red }`,
  };
  devTest("css modules of a page that the server renders", {
    files,
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("a_BLNoTg");
      await c.expectElemText("h1", "a_BLNoTg b_Kd7Gww");
      await dev.write("b.module.css", `.b { color: green }`);
      await dev.write("c.module.css", `.d { color: green }`);
      await c.expectReload(async () => {
        await dev.write("b.module.css", `.c { color: green }`);
      });
      await c.expectMessage("a_BLNoTg");
      await c.expectElemText("h1", "a_BLNoTg c_Kd7Gww");
    },
  });
  devTest("error page goes away when the css module of a server route is fixed", {
    files: { ...files, "b.module.css": `}}` },
    async test(dev) {
      await using c = await dev.client("/", { errors: ["b.module.css:1:3: error: Unexpected end of input"] });
      await c.expectReload(async () => {
        await dev.write("b.module.css", files["b.module.css"]);
      });
      await c.expectMessage("a_BLNoTg");
      await c.expectElemText("h1", "a_BLNoTg b_Kd7Gww");
    },
  });
  devTest("the errors of stylesheets go away when the server no longer imports them", {
    files: { ...files, "c.module.css": `@import "./d.css";`, "d.css": `.d { color: red }` },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("a_BLNoTg");
      const errors = ["d.css:1:3: error: Unexpected end of input"];
      await dev.write("d.css", `}}`, { errors });
      await dev.write("routes/index.ts", files["routes/index.ts"], { errors: null });
      await dev.write("c.module.css", files["c.module.css"]);

      await dev.write("b.module.css", `.b { composes: missing }`, { errors: null });
      await c.expectReload(async () => {
        await dev.write("routes/index.ts", `export default () => "none";`);
      });
      await c.expectMessage("a_BLNoTg");
      await c.expectElemText("h1", "a_BLNoTg none");

      await dev.write("broken.css", `}}`);
      await dev.write("routes/index.ts", `import "../broken.css"; export default () => "";`, { errors: null });
      await c.expectReload(async () => {
        await dev.write("routes/index.ts", `export default () => "again";`);
      });
      await c.expectMessage("a_BLNoTg");
      await c.expectElemText("h1", "a_BLNoTg again");
    },
  });
  devTest("css module of the server entry point keeps its error until it is fixed", {
    files: { ...files, "index.ts": ``, "a.module.css": `.a { composes: missing }` },
    async test(dev) {
      for (let i = 0; i < 2; i++) await dev.fetch("/").expect.toInclude("<title>Bun - Build Failed</title>");
      await dev.write("a.module.css", files["a.module.css"]);
      await dev.fetch("/").expect.toInclude("a_BLNoTg b_Kd7Gww");
    },
  });
  devTest("a script that a stylesheet of the server imports is not bundled for the browser", {
    files: {
      ...files,
      "c.module.css": `@import "./database.ts";`,
      "database.ts": `import "./driver";`,
      "driver.ts": `import "bun:sqlite";`,
    },
    async test(dev) {
      expect((await dev.fetch("/")).status).toBe(500);
      await dev.write("c.module.css", files["c.module.css"]);
      await using c = await dev.client("/");
      await c.expectMessage("a_BLNoTg");
      await dev.write("database.ts", `import "bun:sqlite";`);
      await dev.writeNoChanges("driver.ts");
    },
  });
  devTest("onServerSideReload tells if the browser reads the css module", {
    files: {
      ...files,
      "bun.app.ts": app(`clientPages: { serverExports: ["loader"] }`),
      "index.ts": `
        import { onServerSideReload, route } from "bun:bake/client";
        onServerSideReload(({ clientCodeChanged }) => console.log("clientCodeChanged: " + clientCodeChanged));
        await route.page();
        console.log("ready");
      `,
      "routes/index.ts": `
        import both from "../b.module.css";
        import server from "../c.module.css";
        export const loader = () => server;
        export default () => both;
        import.meta.hot.accept();
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("ready");
      await dev.write("c.module.css", `.d { color: red }`);
      await c.expectMessage("clientCodeChanged: false");
      await dev.write("b.module.css", `.d { color: red }`);
      await c.expectMessage("clientCodeChanged: true");
    },
  });
  devTest("a page that stays after onServerSideReload gets the css module that both sides read", {
    files: {
      ...files,
      "index.ts": `
        import { onServerSideReload } from "bun:bake/client";
        import styles from "./b.module.css";
        onServerSideReload(() => {});
        console.log(Object.values(styles).join());
        import.meta.hot.accept();
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("b_Kd7Gww");
      await dev.write("b.module.css", `.d { color: red }`);
      await c.expectMessage("d_Kd7Gww");
      {
        await using batch = await dev.batchChanges();
        await dev.write("b.module.css", `.e { color: red }`);
        await dev.writeNoChanges("routes/index.ts");
      }
      await c.expectMessage("e_Kd7Gww");
    },
  });
}

function extractCssUrl(backgroundImage: string): string {
  const url = backgroundImage.match(/url\((['"])(.*?)\1\)/);
  if (!url) {
    throw new Error("No url found in background-image: " + backgroundImage);
  }
  return url[2];
}
