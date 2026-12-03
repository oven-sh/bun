// CSS tests concern bundling bugs with CSS files
import { expect } from "bun:test";
import { isLinux } from "harness";
import assert from "node:assert";
import { devTest, emptyHtmlFile, imageFixtures } from "../bake-harness";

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
devTest("editing a stylesheet imported with the css loader from a file with another extension", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `<h1>hello world</h1>`,
    }),
    "index.ts": `
      import "./theme.txt" with { type: "css" };
    `,
    "theme.txt": `
      @import "./heading.css";
      body {
        color: red;
      }
    `,
    "heading.css": `
      h1 {
        color: green;
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.style("body").color.expect.toBe("red");
    await c.style("h1").color.expect.toBe("green");
    // A save used to bundle theme.txt with the text loader of its extension.
    await dev.write(
      "theme.txt",
      `
        @import "./heading.css";
        body {
          color: blue;
        }
      `,
    );
    await c.style("body").color.expect.toBe("#00f");
    // A save of a stylesheet that theme.txt imports bundles theme.txt again.
    await dev.write(
      "heading.css",
      `
        h1 {
          color: red;
        }
      `,
    );
    await c.style("h1").color.expect.toBe("red");
    await c.style("body").color.expect.toBe("#00f");
  },
});
devTest("a hot update bundles a Tailwind stylesheet with another extension again, with the css loader", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./tailwind-plugin.ts"]
    `,
    // The name turns on the list of Tailwind stylesheets, which the dev server bundles again with each hot update.
    "tailwind-plugin.ts": `
      let bundles = 0;
      export default {
        name: "tailwind-plugin",
        setup(build) {
          build.onLoad({ filter: /theme\\.txt$/ }, () => {
            console.log("theme.txt bundle " + ++bundles);
          });
        },
      };
    `,
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `hello world`,
    }),
    "index.ts": `
      import "./theme.txt" with { type: "css" };
      console.log("first");
    `,
    "theme.txt": `
      .tailwind {
        color: red;
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("first");
    await c.style(".tailwind").color.expect.toBe("red");
    await dev.output.waitForLine(/theme\.txt bundle 1/);
    // The hot update used to bundle theme.txt with the text loader of its extension.
    await c.expectReload(async () => {
      await dev.patch("index.ts", { find: "first", replace: "second" });
    });
    await c.expectMessage("second");
    await dev.output.waitForLine(/theme\.txt bundle 2/);
    await c.style(".tailwind").color.expect.toBe("red");
  },
});
devTest("a stylesheet that a page links and a script imports as text stays a stylesheet on a save", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["styles.css"],
      scripts: ["index.ts"],
    }),
    // The dev server keeps one module for the file, which the page links as a stylesheet. The import of its text
    // has no value (#18258).
    "index.ts": `
      import text from "./styles.css" with { type: "text" };
      try {
        console.log("loaded:" + typeof text);
      } catch (error) {
        console.log("loaded:" + error.name);
      }
    `,
    "styles.css": `
      body {
        color: red;
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("loaded:ReferenceError");
    await c.style("body").color.expect.toBe("red");
    for (const color of ["blue", "green"]) {
      await dev.write(
        "styles.css",
        `
          body {
            color: ${color};
          }
        `,
      );
      await c.style("body").color.expect.toBe(color === "blue" ? "#00f" : "green");
    }
  },
});
devTest("a stylesheet that a route imports stays a stylesheet when browser code imports it as text", {
  framework: {
    fileSystemRouterTypes: [
      { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts", clientEntryPoint: "./client.ts" },
    ],
  },
  files: {
    "server.ts": `
      export function render(request, meta) {
        return Response.json({ page: meta.pageModule.default(), styles: meta.styles });
      }
    `,
    "client.ts": `import "bun:bake/client";`,
    "routes/index.ts": `
      import "../styles.css";
      export default () => "page";
    `,
    "styles.css": `
      body {
        color: red;
      }
    `,
  },
  async test(dev) {
    // The stylesheet that the route gives to the browser.
    const stylesheet = async () => {
      const { styles } = await dev.fetch("/").json();
      expect(styles).toHaveLength(1);
      return await dev.fetch(styles[0]).text();
    };
    expect(await stylesheet()).toContain("color: red");

    // The only import of styles.css in the browser graph asks for its text.
    await dev.write(
      "client.ts",
      `
        import "bun:bake/client";
        import text from "./styles.css" with { type: "text" };
        console.log(typeof text);
      `,
    );
    expect(await stylesheet()).toContain("color: red");
    await dev.write(
      "styles.css",
      `
        body {
          color: blue;
        }
      `,
    );
    expect(await stylesheet()).toContain("color: #00f");
  },
});
devTest("editing a stylesheet that a route imports with the css loader from a file with another extension", {
  framework: {
    fileSystemRouterTypes: [
      { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts", clientEntryPoint: "./client.ts" },
    ],
  },
  files: {
    "server.ts": `
      export function render(request, meta) {
        return Response.json({ page: meta.pageModule.default(), styles: meta.styles });
      }
    `,
    "client.ts": `import "bun:bake/client";`,
    "routes/index.ts": `
      import "../theme.txt" with { type: "css" };
      export default () => "first";
    `,
    "theme.txt": `h1 { color: red; }`,
  },
  async test(dev) {
    // The page of the route, and the stylesheets that the route gives to the browser.
    const route = async () => {
      const { page, styles } = await dev.fetch("/").json();
      return { page, styles: await Promise.all(styles.map((href: string) => dev.fetch(href).text())) };
    };
    expect(await route()).toEqual({ page: "first", styles: [expect.stringContaining("color: red")] });

    // The import that asks for the css loader is in the server graph, and the stylesheet is in the browser graph.
    // A save used to bundle theme.txt with the text loader of its extension.
    await dev.write("theme.txt", `h1 { color: blue; }`);
    expect(await route()).toEqual({ page: "first", styles: [expect.stringContaining("color: #00f")] });
    await dev.write(
      "routes/index.ts",
      `
        import "../theme.txt" with { type: "css" };
        export default () => "second";
      `,
    );
    await dev.write("theme.txt", `h1 { color: green; }`);
    expect(await route()).toEqual({ page: "second", styles: [expect.stringContaining("color: green")] });

    // The stylesheet comes back as a stylesheet. Only the Linux watcher names a file that is created.
    if (isLinux) {
      await dev.delete("theme.txt", { errors: null });
      await dev.write("theme.txt", `h2 { color: green; }`, { errors: null });
      expect(await route()).toEqual({ page: "second", styles: [expect.stringContaining("h2")] });
    }
  },
});
// The code of a file that imports a stylesheet is not the code for an import of a module. An import that asks for a
// stylesheet where the file is a text module keeps that module, because its save gives new code to that file only.
// A save of the text file bundles every file that imports it, and makes the stylesheet.
for (const [file, asText, asStylesheet] of [
  ["styles.css", ` with { type: "text" }`, ""],
  ["theme.txt", "", ` with { type: "css" }`],
] as const) {
  const text = (name: string) => `
    import text from "./${file}"${asText};
    console.log("${name}:" + typeof text);
  `;
  const stylesheet = (name: string) => `
    import "./${file}"${asStylesheet};
    console.log("${name}:stylesheet");
  `;
  devTest(`the imports of the text of ${file} ask for a stylesheet, and the file is saved`, {
    files: {
      "index.html": emptyHtmlFile({
        scripts: ["index.ts"],
        body: `<h1>hello world</h1>`,
      }),
      "index.ts": `
        import "./a.ts";
        import "./b.ts";
      `,
      "a.ts": text("a"),
      "b.ts": text("b"),
      [file]: `h1 { color: red; }`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("a:string", "b:string");

      await c.expectReload(async () => {
        await dev.write("a.ts", stylesheet("a"));
      });
      await c.expectMessage("a:stylesheet", "b:string");
      await c.expectReload(async () => {
        await dev.write("b.ts", stylesheet("b"));
      });
      await c.expectMessage("a:stylesheet", "b:stylesheet");
      await c.style("h1").notFound();

      await c.expectReload(async () => {
        await dev.write(file, `h1 { color: blue; }`);
      });
      await c.expectMessage("a:stylesheet", "b:stylesheet");
      await c.style("h1").color.expect.toBe("#00f");
    },
  });
  // The save of the file bundles every module that imports it, so the batch has what all of them ask for now.
  devTest(`the last import of the text of ${file} asks for a stylesheet in the batch that saves the file`, {
    files: {
      "index.html": emptyHtmlFile({
        scripts: ["index.ts"],
        body: `<h1>hello world</h1>`,
      }),
      "index.ts": `
        import "./a.ts";
        import "./b.ts";
      `,
      "a.ts": text("a"),
      "b.ts": text("b"),
      [file]: `h1 { color: red; }`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("a:string", "b:string");
      await c.expectReload(async () => {
        await dev.write("a.ts", stylesheet("a"));
      });
      await c.expectMessage("a:stylesheet", "b:string");
      await c.style("h1").notFound();

      await c.expectReload(async () => {
        await using batch = await dev.batchChanges();
        await dev.write("b.ts", stylesheet("b"));
        await dev.write(file, `h1 { color: blue; }`);
      });
      await c.expectMessage("a:stylesheet", "b:stylesheet");
      await c.style("h1").color.expect.toBe("#00f");
    },
  });
}
// The file has the path of a stylesheet, and stays the text module that its import asks for.
devTest("a stylesheet file that a script imports as text is saved in a batch with the script", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `<h1>hello world</h1>`,
    }),
    "index.ts": `
      import text from "./styles.css" with { type: "text" };
      console.log("first:" + text);
    `,
    "styles.css": `h1 { color: red; }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("first:h1 { color: red; }");
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("styles.css", `h1 { color: blue; }`);
      await dev.patch("index.ts", { find: "first:", replace: "second:" });
    });
    await c.expectMessage("second:h1 { color: blue; }");
    await c.style("h1").notFound();
  },
});
// The import of theme.txt asked for a stylesheet, so that is what the file would be bundled as by its path. While
// the file waits, an import must not take it for a stylesheet: the code for an import() of a stylesheet is not the
// code for an import() of a module.
for (const file of ["theme.txt", "data.json"]) {
  devTest(`an import() of ${file} replaces the import that asked for a stylesheet, in the batch that saves the file`, {
    files: {
      "index.html": emptyHtmlFile({
        scripts: ["index.ts"],
        body: `<h1>hello world</h1>`,
      }),
      "index.ts": `
        import value from "./${file}";
        console.log("first:" + typeof value);
      `,
      [file]: `{"color":"red"}`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage(file === "data.json" ? "first:object" : "first:string");
      await c.expectReload(async () => {
        await dev.write("index.ts", `import "./${file}" with { type: "css" };\nconsole.log("asks for a stylesheet");`);
      });
      await c.expectMessage("asks for a stylesheet");
      await c.expectReload(async () => {
        await using batch = await dev.batchChanges();
        await dev.write(
          "index.ts",
          `
            const module = await import("./${file}");
            console.log("second:" + typeof module + ":" + typeof module.default);
          `,
        );
        await dev.write(file, `{"color":"blue"}`);
      });
      await c.expectMessage(file === "data.json" ? "second:object:object" : "second:object:string");
    },
  });
}
// The import that asked for a stylesheet goes away in the batch that saves the file. No import asks for the file
// then, so its module stays the text that it was.
devTest("a text module whose only import asked for a stylesheet stays a text module when that import goes away", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `<h1>hello world</h1>`,
    }),
    "index.ts": `
      import text from "./theme.txt";
      console.log("first:" + text);
    `,
    "theme.txt": `h1 { color: red; }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("first:h1 { color: red; }");
    await c.expectReload(async () => {
      await dev.write("index.ts", `import "./theme.txt" with { type: "css" };\nconsole.log("asks css");`);
    });
    await c.expectMessage("asks css");

    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("index.ts", `console.log("no import");`);
      await dev.write("theme.txt", `h1 { color: blue; }`);
    });
    await c.expectMessage("no import");
    await c.expectReload(async () => {
      await dev.write("index.ts", `import text from "./theme.txt";\nconsole.log("second:" + text);`);
    });
    await c.expectMessage("second:h1 { color: blue; }");
    await c.style("h1").notFound();
  },
});
// A stylesheet that references the file asks for the loader of its path, and the script for its text.
devTest("a stylesheet gets a url() of a file in the batch that saves the file and the script that imports its text", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["styles.css"],
      scripts: ["index.ts"],
      body: `<h1>hello world</h1>`,
    }),
    "index.ts": `
      import text from "./logo.svg" with { type: "text" };
      console.log(typeof text);
    `,
    "styles.css": `h1 { color: red; }`,
    "logo.svg": `<svg><!-- first --></svg>`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("string");
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("logo.svg", `<svg><!-- second --></svg>`);
      await dev.patch("index.ts", { find: "console.log(typeof text)", replace: "console.log(typeof text + ' saved')" });
      await dev.write("styles.css", `h1 { color: red; background-image: url(./logo.svg); }`);
    });
    await c.expectMessage("string saved");
    // The url has the file as an image, not as text.
    await c
      .style("h1")
      .backgroundImage.expect.toBe(
        `url("data:image/svg+xml;base64,${Buffer.from("<svg><!-- second --></svg>").toString("base64")}")`,
      );
  },
});
// The imports of the batch ask for two loaders, so the file takes the loader of its path, as on main: the modules
// that import the text lose their binding.
devTest("a stylesheet that one module imports and two import as text is saved in a batch with one of them", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `<h1>hello world</h1>`,
    }),
    "index.ts": `
      import "./a.ts";
      import "./b.ts";
      import "./c.ts";
    `,
    "a.ts": `import text from "./styles.css" with { type: "text" }; globalThis.a = () => text; console.log("a 1");`,
    "b.ts": `import text from "./styles.css" with { type: "text" }; globalThis.b = () => text; console.log("b 1");`,
    "c.ts": `import text from "./styles.css" with { type: "text" }; globalThis.c = () => text; console.log("c 1");`,
    "styles.css": `h1 { color: red; }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a 1", "b 1", "c 1");
    await c.expectReload(async () => {
      await dev.write("a.ts", `import "./styles.css"; console.log("a 2");`);
    });
    await c.expectMessage("a 2", "b 1", "c 1");

    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("styles.css", `h1 { color: blue; }`);
      await dev.patch("b.ts", { find: "b 1", replace: "b 2" });
    });
    await c.expectMessage("a 2", "b 2", "c 1");
    await c.style("h1").color.expect.toBe("#00f");
  },
});
// The batch has every module that imports the file, so its import records say what the file is.
devTest("a stylesheet that was a text module is a stylesheet in the batch that drops the type and saves the file", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `<h1>hello world</h1>`,
    }),
    "index.ts": `
      import text from "./styles.css" with { type: "text" };
      console.log(typeof text);
    `,
    "styles.css": `h1 { color: red; }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("string");
    await c.style("h1").notFound();

    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("styles.css", `h1 { color: blue; }`);
      await dev.write(
        "index.ts",
        `
          import "./styles.css";
          console.log("stylesheet");
        `,
      );
    });
    await c.expectMessage("stylesheet");
    await c.style("h1").color.expect.toBe("#00f");
  },
});
devTest("a text module that becomes a stylesheet in a hot update is a stylesheet of the page", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `<h1>hello world</h1>`,
    }),
    "index.ts": `
      import text from "./theme.txt";
      globalThis.read = () => typeof text;
      import.meta.hot.accept();
    `,
    "theme.txt": `h1 { color: red; }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    expect(await c.js<string>`read()`).toBe("string");
    await dev.write(
      "index.ts",
      `
        import "./theme.txt" with { type: "css" };
        globalThis.read = () => "stylesheet";
        import.meta.hot.accept();
      `,
    );
    expect(await c.js<string>`read()`).toBe("stylesheet");
    await c.style("h1").notFound();

    // The save bundles index.ts too, which accepts the update: the page is not loaded again.
    await dev.write("theme.txt", `h1 { color: blue; }`);
    await c.style("h1").color.expect.toBe("#00f");
  },
});
// The save of a script bundles no file that imports it, and index.ts has the code for an import of a module. So the
// first save makes the module of the extension, which is text. The save of a text module bundles index.ts too.
devTest("a script whose import asks for a stylesheet is a stylesheet after its second save", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `<h1>hello world</h1>`,
    }),
    "index.ts": `
      import "./theme.txt" with { type: "js" };
      console.log("first");
    `,
    "theme.txt": `/* first */`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("first");
    await c.expectReload(async () => {
      await dev.write(
        "index.ts",
        `
          import "./theme.txt" with { type: "css" };
          console.log("second");
        `,
      );
    });
    await c.expectMessage("second");

    await c.expectReload(async () => {
      await dev.write("theme.txt", `h1 { color: red; }`);
    });
    await c.expectMessage("second");
    await c.style("h1").notFound();

    await c.expectReload(async () => {
      await dev.write("theme.txt", `h1 { color: blue; }`);
    });
    await c.expectMessage("second");
    await c.style("h1").color.expect.toBe("#00f");

    await c.hardReload();
    await c.expectMessage("second");
    await c.style("h1").color.expect.toBe("#00f");
  },
});
devTest("a text module that becomes a stylesheet recovers from a failed CSS print", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `<h1>hello world</h1>`,
    }),
    "index.ts": `
      import text from "./theme.txt";
      console.log(typeof text);
    `,
    "theme.txt": `h1 { color: red; }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("string");
    await c.expectReload(async () => {
      await dev.write(
        "index.ts",
        `
          import "./theme.txt" with { type: "css" };
          console.log("stylesheet");
        `,
      );
    });
    await c.expectMessage("stylesheet");

    // This save makes the stylesheet, and the stylesheet fails to print. The save bundles index.ts too.
    await c.expectReload(async () => {
      await dev.write(
        "theme.txt",
        Array.from({ length: 30 }, (_, i) => `.x${i}:fullscreen {`).join("\n") +
          "\ncolor: red;\n" +
          Buffer.alloc(30, "}").toString() +
          "\n",
        { dedent: false, errors: null },
      );
    });
    await c.expectErrorOverlay(["theme.txt: error: Failed to generate CSS for this file (PrintError)"]);
    await c.expectReload(async () => {
      await dev.write("theme.txt", `h1 { color: blue; }`, { errors: null });
    });
    await c.expectMessage("stylesheet");
    await c.style("h1").color.expect.toBe("#00f");
  },
});
// The page stays open: the chunk that fails to print is what makes the file a stylesheet of the page.
devTest("a text module that becomes a stylesheet with a failed CSS print reaches an open page", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `<h1>hello world</h1>`,
    }),
    "index.ts": `
      import text from "./theme.txt";
      console.log(typeof text);
      import.meta.hot.accept();
    `,
    "theme.txt": `h1 { color: red; }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("string");
    await dev.write(
      "index.ts",
      `
        import "./theme.txt" with { type: "css" };
        console.log("stylesheet");
        import.meta.hot.accept();
      `,
    );
    await c.expectMessage("stylesheet");

    // This save makes the stylesheet, and the stylesheet fails to print. The save bundles index.ts too.
    await dev.write(
      "theme.txt",
      Array.from({ length: 30 }, (_, i) => `.x${i}:fullscreen {`).join("\n") +
        "\ncolor: red;\n" +
        Buffer.alloc(30, "}").toString() +
        "\n",
      { dedent: false, errors: null },
    );
    await c.expectErrorOverlay(["theme.txt: error: Failed to generate CSS for this file (PrintError)"]);
    await c.expectMessage("stylesheet");
    await dev.write("theme.txt", `h1 { color: blue; }`);
    await c.style("h1").color.expect.toBe("#00f");
  },
});
devTest("a stylesheet with another extension stays one when a stylesheet that it imports is deleted", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `<h1>hello world</h1>`,
    }),
    "index.ts": `
      import "./theme.txt" with { type: "css" };
      import "./heading.css";
      import "./util.ts";
    `,
    "theme.txt": `
      @import "./heading.css";
      body {
        color: red;
      }
    `,
    "heading.css": `
      h1 {
        color: green;
      }
    `,
    "util.ts": `console.log("util");`,
  },
  async test(dev) {
    {
      await using c = await dev.client("/");
      await c.expectMessage("util");
      await c.style("body").color.expect.toBe("red");
    }

    // An import that does not resolve makes the dev server watch the directory. The delete of heading.css is then
    // found before the bundle reads a file, and theme.txt, which imports it, is bundled again by its path.
    await dev.delete("util.ts", { errors: null });
    await dev.delete("heading.css", { errors: null });
    await dev.write(
      "heading.css",
      `
        h1 {
          color: blue;
        }
      `,
      { errors: null },
    );
    await dev.write("util.ts", `console.log("util again");`);

    await using c = await dev.client("/");
    await c.expectMessage("util again");
    await c.style("body").color.expect.toBe("red");
    await c.style("h1").color.expect.toBe("#00f");
  },
});
devTest("a stylesheet with another extension that is deleted comes back as a stylesheet", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: `<h1>hello world</h1>`,
    }),
    "index.ts": `
      import "./theme.txt" with { type: "css" };
      console.log("loaded");
    `,
    "theme.txt": `h1 { color: red; }`,
  },
  async test(dev) {
    {
      await using c = await dev.client("/");
      await c.expectMessage("loaded");
      await c.style("h1").color.expect.toBe("red");
    }
    await dev.delete("theme.txt", { errors: null });
    await dev.write("theme.txt", `h1 { color: blue; }`, { errors: null });

    await using c = await dev.client("/");
    await c.expectMessage("loaded");
    await c.style("h1").color.expect.toBe("#00f");
  },
});
devTest("an image that a stylesheet of a route references and browser code imports as text stays an asset", {
  framework: {
    fileSystemRouterTypes: [
      { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts", clientEntryPoint: "./client.ts" },
    ],
  },
  files: {
    "server.ts": `
      export function render(request, meta) {
        return Response.json({ page: meta.pageModule.default(), styles: meta.styles });
      }
    `,
    "client.ts": `
      import "bun:bake/client";
      import text from "./bun.png" with { type: "text" };
      console.log(typeof text);
    `,
    "routes/index.ts": `
      import "../styles.css";
      export default () => "page";
    `,
    "styles.css": `
      body {
        background-image: url(./bun.png);
      }
    `,
    "bun.png": imageFixtures.bun,
  },
  async test(dev) {
    // The url that the stylesheet of the route has for the image.
    const imageUrl = async () => {
      const { styles } = await dev.fetch("/").json();
      const stylesheet = await (await dev.fetch(styles[0])).text();
      return stylesheet.match(/url\(["']?([^"')]+)["']?\)/)![1];
    };
    // The stylesheet is in the browser graph, and the file that imports it is in the server graph.
    expect((await dev.fetch("/").json()).page).toBe("page");
    for (const image of [imageFixtures.bun2, imageFixtures.bun]) {
      await dev.write("bun.png", image);
      const url = await imageUrl();
      expect(url.slice(0, 16)).not.toBe("data:text/plain;");
      await dev.fetch(url).expectFile(image);
    }
  },
});
// The server graphs have no stylesheet, so a file with the css extension does not wait there for what the imports
// of a batch ask for. Two imports that ask for two loaders would give it the loader of its path.
devTest("a css file that two routes import as text keeps its text module when a batch gives one import another type", {
  framework: {
    fileSystemRouterTypes: [{ root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" }],
  },
  files: {
    "server.ts": `
      export function render(request, meta) {
        return new Response(meta.pageModule.default());
      }
    `,
    "routes/index.ts": `
      import text from "../styles.css" with { type: "text" };
      export default () => "index first " + text;
    `,
    "routes/other.ts": `
      import text from "../styles.css" with { type: "text" };
      export default () => "other " + text;
    `,
    "styles.css": `h1 { color: red; }`,
  },
  async test(dev) {
    await dev.fetch("/").equals("index first h1 { color: red; }");
    await dev.fetch("/other").equals("other h1 { color: red; }");
    {
      await using batch = await dev.batchChanges();
      await dev.write("styles.css", `h1 { color: blue; }`);
      await dev.write(
        "routes/index.ts",
        `
          import text from "../styles.css" with { type: "file" };
          export default () => "index second " + text;
        `,
      );
    }
    await dev.fetch("/").equals("index second h1 { color: blue; }");
    await dev.fetch("/other").equals("other h1 { color: blue; }");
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
// The incremental graph's stale bitset grows in steps of 512 files.
const modulesPastFirstBitsetStep = Array.from({ length: 520 }, (_, i) => `m${i}`);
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
    ...Object.fromEntries(modulesPastFirstBitsetStep.map(name => [`modules/${name}.ts`, `export default "${name}";`])),
  },
  async test(dev) {
    await using c1 = await dev.client("/first");
    await c1.expectMessage("first");

    // A bundle without css pushes the client graph past 512 files, so the bitset
    // grows at the end of the bundle and the new bits mean "cached".
    await dev.write(
      "first.ts",
      [
        ...modulesPastFirstBitsetStep.map(name => `import "./modules/${name}";`),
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

function extractCssUrl(backgroundImage: string): string {
  const url = backgroundImage.match(/url\((['"])(.*?)\1\)/);
  if (!url) {
    throw new Error("No url found in background-image: " + backgroundImage);
  }
  return url[2];
}
