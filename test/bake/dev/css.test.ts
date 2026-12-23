// CSS tests concern bundling bugs with CSS files
import { expect } from "bun:test";
import assert from "node:assert";
import {
  casesAtOnce,
  devTest,
  emptyHtmlFile,
  imageFixtures,
  minimalFramework,
  type Client,
  type Dev,
} from "../bake-harness";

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

for (const [name, html] of [
  ["no <head>", `<!DOCTYPE html><body><script type="module" src="index.ts"></script></body>`],
  ["no </head>", `<!DOCTYPE html><head><body><script type="module" src="index.ts"></script></body>`],
  ["no <head> or <body>", `<!DOCTYPE html><p>hello</p><script type="module" src="index.ts"></script>`],
]) {
  devTest(`css hot update of a page with ${name}`, {
    files: {
      "index.html": html,
      "index.ts": `import "./styles.css";`,
      "styles.css": `.a { color: red; }`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      expect(await c.js`document.head.contains(document.querySelector("link"))`).toBe(false);
      await c.style(".a").color.expect.toBe("red");
      await dev.write("styles.css", `.a { color: green; }`);
      await c.style(".a").color.expect.toBe("green");
      await c.js`new Promise(done => {
        const link = document.querySelector("link");
        new MutationObserver(done).observe(link.parentNode, { childList: true });
        link.remove();
      }).then(() => {})`;
      await c.style(".a").notFound();
    },
  });
}
{
  const files = {
    "first.html": emptyHtmlFile({ scripts: ["first.ts"] }),
    "first.ts": `import.meta.hot.accept();`,
    "second.html": emptyHtmlFile({ styles: ["styles.css"] }),
    "styles.css": `.a { color: red; }`,
  };
  const importing = `import "./styles.css"; ${files["first.ts"]}`;
  devTest("a script adds the stylesheet of another page", {
    files: {
      ...files,
      "first.html": emptyHtmlFile({ styles: ["own.css"], scripts: ["first.ts"] }),
      "own.css": `.b { color: red; }`,
    },
    async test(dev) {
      await using second = await dev.client("/second");
      await using first = await dev.client("/first");
      await dev.write("first.ts", importing);
      await first.style(".a").color.expect.toBe("red");
      // An adopted sheet goes after every link.
      expect(await first.js`document.adoptedStyleSheets.length`).toBe(1);
      expect(await second.js`document.adoptedStyleSheets.length`).toBe(0);
    },
  });
  for (const order of [
    ["styles.css", "new.css"],
    ["new.css", "styles.css"],
  ]) {
    devTest(`a script adds a new stylesheet and one of another page in the order of a reload (${order})`, {
      files: { ...files, "new.css": `.a { color: green; }` },
      async test(dev) {
        expect((await dev.fetch("/second")).status).toBe(200);
        await using c = await dev.client("/first");
        await dev.write("first.ts", order.map(file => `import "./${file}";`).join("") + files["first.ts"]);
        const links = (await dev.fetch("/first").text()).matchAll(/href="(.+?)"/g);
        const sheets = await Promise.all(Array.from(links, match => dev.fetch(match[1]).text()));
        expect(await c.js`document.adoptedStyleSheets.map(sheet => sheet.cssRules[0].style.color)`).toEqual(
          sheets.map(css => css.match(/red|green/)![0]),
        );
      },
    });
  }
  devTest("an update to the stylesheets of a page leaves a sheet that a script turned off", {
    files: {
      ...files,
      "first.html": emptyHtmlFile({ styles: ["own.css"], scripts: ["first.ts"] }),
      "own.css": `.b { color: red; }`,
    },
    async test(dev) {
      await using c = await dev.client("/first");
      await c.style(".b").color.expect.toBe("red");
      await c.js`{ document.querySelector("link").sheet.disabled = true; }`;
      await dev.write("first.ts", importing);
      await c.style(".a").color.expect.toBe("red");
      await c.style(".b").notFound();
    },
  });
  devTest("a script adds the broken stylesheet of another page, which keeps its old styles", {
    files,
    async test(dev) {
      await using first = await dev.client("/first");
      await using second = await dev.client("/second");
      const errors = ["styles.css:3:1: error: Unexpected end of input"];
      await dev.write("styles.css", `.a {\n color\n}`, { errors });
      await dev.write("first.ts", importing, { errors });
      await second.style(".a").color.expect.toBe("red");
    },
  });
  devTest("a script adds a broken stylesheet, which is then fixed", {
    files: { ...files, "styles.css": `.a {\n color\n}` },
    async test(dev) {
      await using c = await dev.client("/first");
      await dev.write("first.ts", importing, { errors: ["styles.css:3:1: error: Unexpected end of input"] });
      await dev.write("styles.css", files["styles.css"]);
      await c.style(".a").color.expect.toBe("red");
    },
  });
  devTest("the error of a stylesheet that imports a script goes away with the import", {
    files,
    async test(dev) {
      await using c = await dev.client("/second");
      await dev.write("styles.css", `@import "./first.ts";`, {
        errors: [`styles.css:1:1: error: Cannot import a ".ts" file into a CSS file`],
      });
      await c.style(".a").color.expect.toBe("red");
      await dev.write("styles.css", `.a { color: green; }`);
      await c.style(".a").color.expect.toBe("green");
    },
  });
  devTest("an edit to a stylesheet that is no longer imported doesn't bring it back", {
    files: { ...files, "first.ts": importing },
    async test(dev) {
      await using c = await dev.client("/first");
      await dev.write("first.ts", files["first.ts"]);
      await c.style(".a").notFound();
      await dev.write("styles.css", `.a { color: green; }`);
      await c.style(".a").notFound();
      await dev.write("first.ts", importing);
      await c.style(".a").color.expect.toBe("green");
    },
  });
  for (const [name, broken] of [
    ["syntax error", `.a {\n color\n}`],
    ["import of a script", `@import "./first.ts";`],
  ]) {
    devTest(`a script adds a broken stylesheet that another one @imports (${name})`, {
      files: {
        ...files,
        "first.html": emptyHtmlFile({ styles: ["root.css"], scripts: ["first.ts"] }),
        "root.css": `@import "./styles.css";`,
      },
      async test(dev) {
        await using c = await dev.client("/first");
        {
          await using _batch = await dev.batchChanges({ errors: null });
          await dev.write("styles.css", broken);
          await dev.write("first.ts", importing);
        }
        await dev.write("styles.css", `.a { color: green; }`);
        await dev.write("root.css", `.root { color: red; }`);
        await c.style(".a").color.expect.toBe("green");
      },
    });
  }

  // As a framework does when it navigates.
  const mutate = (c: Client, code: string) => c.js`new Promise(done => {
    new MutationObserver(done).observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    new Function(${code})();
  }).then(() => {})`;
  const removeLink = (c: Client) => mutate(c, `(globalThis.link = document.querySelector("link")).remove()`);
  const addLink = (c: Client) => c.js`{
    globalThis.link = Object.assign(document.createElement("link"), { rel: "stylesheet", href: link.href });
    await Promise.all([
      new Promise(done => new MutationObserver(done).observe(document.head, { childList: true })),
      new Promise((done, fail) => (link.addEventListener("load", done), link.addEventListener("error", fail))),
      document.head.append(link),
    ]);
  }`;
  devTest("css hot update of a link that was removed and added again", {
    files,
    async test(dev) {
      await using c = await dev.client("/second");
      await removeLink(c);
      await addLink(c);
      await dev.write("styles.css", `.a { color: green; }`);
      await c.style(".a").color.expect.toBe("green");

      await removeLink(c);
      await c.style(".a").notFound();
      await addLink(c);
      await c.style(".a").color.expect.toBe("green");
      await dev.write("styles.css", `.b { color: green; }`);
      await c.style(".a").notFound();
      await c.style(".b").color.expect.toBe("green");
    },
  });
  devTest("css hot update of a link that was added before the old one was removed", {
    files,
    async test(dev) {
      await using c = await dev.client("/second");
      await c.js`{ globalThis.link = document.querySelector("link"); }`;
      await addLink(c);
      await removeLink(c);
      await dev.write("styles.css", `.a { color: green; }`);
      await c.style(".a").color.expect.toBe("green");
    },
  });
  devTest("a link that loads after an edit gives way to the edit", {
    files,
    async test(dev) {
      await using c = await dev.client("/second");
      await dev.write("styles.css", `.a { color: green; }`);
      await c.style(".a").color.expect.toBe("green");
      await c.js`{
        const link = document.querySelector("link");
        link.sheet.disabled = false;
        link.dispatchEvent(new window.Event("load"));
      }`;
      expect(await c.js`document.querySelector("link").sheet.disabled`).toBe(true);
    },
  });
  devTest("css hot update of a link that becomes a stylesheet", {
    files,
    async test(dev) {
      const href = (await dev.fetch("/second").text()).match(/href="(.+?)"/)![1];
      await using c = await dev.client("/first");
      await mutate(c, `document.head.append(Object.assign(document.createElement("link"), { href: "${href}" }))`);
      await mutate(c, `document.querySelector("link").rel = "preload stylesheet"`);
      await dev.write("styles.css", `.a { color: green; }`);
      await c.style(".a").color.expect.toBe("green");
    },
  });
  devTest("css hot update of a link that is added to the body", {
    files,
    async test(dev) {
      const href = (await dev.fetch("/second").text()).match(/href="(.+?)"/)![1];
      await using c = await dev.client("/first");
      await mutate(
        c,
        `document.body.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "${href}" }))`,
      );
      await dev.write("styles.css", `.a { color: green; }`);
      await c.style(".a").color.expect.toBe("green");
      await removeLink(c);
      await c.style(".a").notFound();
    },
  });
  devTest("an edit doesn't turn on an alternate stylesheet", {
    files,
    async test(dev) {
      const href = (await dev.fetch("/second").text()).match(/href="(.+?)"/)![1];
      await using c = await dev.client("/first");
      await mutate(
        c,
        `document.head.append(Object.assign(document.createElement("link"), { rel: "alternate stylesheet", href: "${href}" }))`,
      );
      await dev.write("styles.css", `.a { color: green; }`);
      expect(await c.js<number>`document.adoptedStyleSheets.length`).toBe(0);
    },
  });
  devTest("a link that the page turns off once it has loaded stays off", {
    files,
    async test(dev) {
      await using c = await dev.client("/second");
      await c.style(".a").color.expect.toBe("red");
      await c.js`{
        const link = document.querySelector("link");
        link.sheet.disabled = true;
        link.dispatchEvent(new window.Event("load"));
      }`;
      await c.style(".a").notFound();
    },
  });
  devTest("a page keeps the styles of a module that is deleted until its import is fixed", {
    files: { ...files, "first.ts": `import "./styled"; ${files["first.ts"]}`, "styled.ts": `import "./styles.css";` },
    async test(dev) {
      await using c = await dev.client("/first");
      await dev.delete("styled.ts", { errors: [`first.ts:1:8: error: Could not resolve: "./styled"`] });
      await c.style(".a").color.expect.toBe("red");
      await dev.write("first.ts", files["first.ts"]);
      await c.style(".a").notFound();
    },
  });
  devTest("a link that is moved keeps its styles", {
    files,
    async test(dev) {
      await using c = await dev.client("/second");
      await mutate(c, `document.head.append(document.querySelector("link"))`);
      await dev.write("styles.css", `.a { color: green; }`);
      await mutate(c, `document.head.prepend(document.querySelector("link"))`);
      await c.style(".a").color.expect.toBe("green");
    },
  });
  for (const [name, takeAway] of [
    ["is disabled", `document.querySelector("link").setAttribute("disabled", "")`],
    ["only prefetches", `document.querySelector("link").replaceWith(Object.assign(copy, { rel: "prefetch" }))`],
    ["leaves with its parent", `document.querySelector("link").parentNode.remove()`],
  ]) {
    devTest(`the edited styles go away with a link that ${name}`, {
      files: { ...files, "second.html": `<!DOCTYPE html><div><link rel="stylesheet" href="styles.css"></div>` },
      async test(dev) {
        await using c = await dev.client("/second");
        await mutate(c, `document.querySelector("div").append(document.querySelector("link"))`);
        await dev.write("styles.css", `.a { color: green; }`);
        await c.style(".a").color.expect.toBe("green");
        await mutate(c, `const copy = document.querySelector("link").cloneNode(); ${takeAway}`);
        await c.style(".a").notFound();
      },
    });
  }
  devTest("a script adds the stylesheet of a link that the page has removed", {
    files,
    async test(dev) {
      const href = (await dev.fetch("/second").text()).match(/href="(.+?)"/)![1];
      await using c = await dev.client("/first");
      await c.js`{ globalThis.link = { href: ${href} }; }`;
      await addLink(c);
      await removeLink(c);
      await dev.write("first.ts", importing);
      await c.style(".a").color.expect.toBe("red");
      await mutate(c, `document.head.append(document.createElement("meta"))`);
      await c.style(".a").color.expect.toBe("red");
    },
  });
  devTest("a link without a URL is left alone", {
    files: {
      ...files,
      "second.html": emptyHtmlFile({ styles: ["styles.css"], body: `<link id="theme" rel="stylesheet">` }),
    },
    async test(dev) {
      await using c = await dev.client("/second");
      await dev.write("styles.css", `.a { color: green; }`);
      await c.style(".a").color.expect.toBe("green");
    },
  });
  devTest("an update to the stylesheets of a page keeps a link that a script added", {
    files: {
      ...files,
      "first.ts": `
        import href from "./styles.css" with { type: "file" };
        const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href });
        link.addEventListener("load", () => console.log("loaded"));
        document.head.append(link);
        import "./accepts";
      `,
      "accepts.ts": `import.meta.hot.accept();`,
      "other.css": `.b { color: red; }`,
    },
    async test(dev) {
      await using c = await dev.client("/first");
      await c.expectMessage("loaded");
      await dev.write("accepts.ts", `import "./other.css"; import.meta.hot.accept();`);
      await c.style(".b").color.expect.toBe("red");
      await c.style(".a").color.expect.toBe("red");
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
