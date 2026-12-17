// Hot tests ensure that the `import.meta.hot` interface is functional
import { expect } from "bun:test";
import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import { devTest, emptyHtmlFile, minimalFramework } from "../bake-harness";

devTest("import.meta.hot.accept basic", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      console.log("Hello, world!");
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("Hello, world!");
    await c.expectReload(async () => {
      await dev.write(
        "index.ts",
        `
          console.log("Hello, Bun!");
          import.meta.hot.accept(newModule => {
            console.log(Object.keys(newModule));
            console.log(newModule.method());
          });
        `,
      );
    });
    await c.expectMessage("Hello, Bun!");
    await dev.write(
      "index.ts",
      `
        export function method() {
          return "Bun";
        }
        import.meta.hot.accept(newModule => {
          console.log(Object.keys(newModule));
        });
      `,
    );
    await c.expectMessage(["method"], "Bun");
    await dev.write(
      "index.ts",
      `
        console.log("Without anything.");
      `,
    );
    await c.expectMessage("Without anything.", []);
    await c.expectReload(async () => {
      await dev.writeNoChanges("index.ts");
    });
    await c.expectMessage("Without anything.");
  },
});
devTest("import.meta.hot.accept patches imports", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["a.ts"],
    }),
    "a.ts": `
      import { doSomething } from './b';
      console.log("A");
      globalThis.callFunction = () => doSomething();
    `,
    "b.ts": `
      import { reasonableState, inc } from './c';
      console.log("B");
      let b = 0;
      export function doSomething() {
        using _ = { [Symbol.dispose]: inc };
        return "A!" + (b++) + "!" + (reasonableState);
      }
      import.meta.hot.accept();
    `,
    "c.ts": `
      export let reasonableState = 0;
      export function inc() {
        reasonableState++;
      }
      console.log("C");
      // import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("C", "B", "A");
    expect(await c.js<string>`callFunction()`).toBe("A!0!0");
    expect(await c.js<string>`callFunction()`).toBe("A!1!1");
    await dev.patch("c.ts", { find: "0", replace: "5" });
    await c.expectMessage("C", "B"); // C does not self-accept
    expect(await c.js<string>`callFunction()`).toBe("A!0!5");
    expect(await c.js<string>`callFunction()`).toBe("A!1!6");
    await dev.patch("b.ts", { find: "A!", replace: "B!" });
    await c.expectMessage("B"); // B does not cause C to re-evaluate
    expect(await c.js<string>`callFunction()`).toBe("B!0!7");
    expect(await c.js<string>`callFunction()`).toBe("B!1!8");
    await dev.patch("c.ts", { find: "// ", replace: "" });
    await c.expectMessage("C", "B"); // C does not self-accept YET
    expect(await c.js<string>`callFunction()`).toBe("B!0!5");
    expect(await c.js<string>`callFunction()`).toBe("B!1!6");
    await dev.patch("c.ts", { find: "import.meta.hot.accept();", replace: "" });
    await c.expectMessage("C"); // C self accepted even if the new one doesnt
    expect(await c.js<string>`callFunction()`).toBe("B!2!5");
    expect(await c.js<string>`callFunction()`).toBe("B!3!6");
  },
});
devTest("import.meta.hot.accept specifier", {
  timeoutMultiplier: 3,
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["a.ts"],
    }),
    //    a
    //  b   c
    //    d
    "a.ts": `
      import './b';
      import './c';
      console.log("A");
    `,
    "b.ts": `
      import './d';
      console.log("B");
      import.meta.hot.accept("oh no", (newModule) => {
        console.log('B:' + newModule.default);
      })
    `,
    "c.ts": `
      import './d';
      console.log("C");
    `,
    "d.ts": `
      console.log("D");
      export default "hey!";

      queueMicrotask(() => {
        console.log("end");
      });
    `,
    "unrelated.ts": `
      export default "unrelated";
    `,
  },
  async test(dev) {
    {
      await using c = await dev.client("/", {
        errors: [
          "b.ts:3:24: error: Dependencies to `import.meta.hot.accept` must be statically analyzable module specifiers matching direct imports.",
        ],
      });
      await dev.patch("b.ts", {
        find: "oh no",
        replace: "./d.ts",
        errors: [
          "b.ts:3:24: error: Dependencies to `import.meta.hot.accept` must be statically analyzable module specifiers matching direct imports.",
        ],
      });
      await c.expectReload(async () => {
        await dev.patch("b.ts", { find: "./d.ts", replace: "./d" });
      });
      // Module evaluation order is guaranteed since there are no top-level
      // await. `hmr-module.ts` does not use promises for synchronous ESM.
      await c.expectMessage("D", "B", "C", "A", "end");
      await c.expectReload(async () => {
        // D -> C -> A causes a page reload.
        await dev.write(
          "d.ts",
          `
            console.log("D2");
            export default "hey2!";
          `,
        );
      });
      await c.expectMessage("D2", "B", "C", "A");
    }
    await dev.write(
      "c.ts",
      `
        import './d';
        import './unrelated';
        console.log("C");
        import.meta.hot.accept();
      `,
    );
    {
      await using c = await dev.client("/");
      await c.expectMessage("D2", "B", "C", "A");
      await dev.write(
        "d.ts",
        `
          console.log("D3");
          export default "hey3!";
        `,
      );
      await c.expectMessage("D3", "C", "B:hey3!");

      await dev.write(
        "c.ts",
        `
          import './d';
          import './unrelated';
          console.log("C");
          import.meta.hot.accept("oh no", (newModule) => {
            console.log('C:' + newModule.default);
          });
        `,
        {
          errors: [
            "c.ts:4:24: error: Dependencies to `import.meta.hot.accept` must be statically analyzable module specifiers matching direct imports.",
          ],
        },
      );
      await dev.patch("c.ts", {
        find: "oh no",
        replace: "./d",
      });
      await c.expectMessage("C"); // no-reload because prev self-accepted
      await dev.write(
        "d.ts",
        `
          console.log("D4");
          export default "hey4!";
          import.meta.hot.accept();
        `,
      );
      // This order is guaranteed regardless of top-level await if it had existed.
      await c.expectMessage("D4", "B:hey4!", "C:hey4!");
      await dev.write(
        "d.ts",
        `
          console.log("D5");
          export default "hey5!";
          import.meta.hot.accept();
        `,
      );
      await c.expectMessage("D5", "B:hey5!", "C:hey5!");
      await c.hardReload();
      await c.expectMessage("D5", "B", "C", "A");
      await dev.write(
        "d.ts",
        `
          console.log("D6");
          export default "hey6!";
          import.meta.hot.accept();
        `,
      );
      await c.expectMessage("D6", "B:hey6!", "C:hey6!");
    }
  },
});
devTest("import.meta.hot.accept multiple modules", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { count } from "./counter.ts";
      import { name } from "./name.ts";
      console.log("Initial: " + name + " " + count);
      
      import.meta.hot.accept(["./counter.ts", "./name.ts"], (newModules) => {
        if (newModules[0]) console.log("Counter updated: " + newModules[0].count);
        if (newModules[1]) console.log("Name updated: " + newModules[1].name);
      });
    `,
    "counter.ts": `
      export const count = 1;
    `,
    "name.ts": `
      export const name = "Alice";
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("Initial: Alice 1");

    await dev.write(
      "counter.ts",
      `
        export const count = 2;
      `,
    );

    await c.expectMessage("Counter updated: 2");

    await dev.write(
      "name.ts",
      `
        export const name = "Bob";
      `,
    );

    await c.expectMessage("Name updated: Bob");

    // Test updating both files
    {
      await using batch = await dev.batchChanges();
      await dev.write(
        "counter.ts",
        `
          export const count = 3;
        `,
      );
      await dev.write(
        "name.ts",
        `
          export const name = "Charlie";
        `,
      );
    }

    await c.expectMessageInAnyOrder("Counter updated: 3", "Name updated: Charlie");
  },
});
devTest("import.meta.hot.accept of files that are not code", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import image from "./image.png";
      import data from "./data.json";
      import text from "./note.txt";
      console.log("ran");
      import.meta.hot.accept("./image.png", next => console.log(next.default === image && image));
      import.meta.hot.accept(["./data.json", "./note.txt"], ([a, b]) => {
        console.log([a?.default.n, b?.default, data.n, text].join());
      });
    `,
    "image.png": "FIRST",
    "data.json": `{ "n": 1 }`,
    "note.txt": "one",
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("ran");
    for (const contents of ["SECOND", "THIRD"]) {
      await dev.write("image.png", contents);
      await dev.fetch(await c.getStringMessage()).expect.toBe(contents);
    }
    await dev.write("data.json", `{ "n": 2 }`);
    await c.expectMessage("2,,2,one");
    await dev.write("note.txt", "two");
    await c.expectMessage(",two,2,two");
  },
});
devTest("import.meta.hot.accept of an import with a type", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import shader from "./shader.glsl" with { type: "text" };
      import first from "./data.json";
      import second from "./data.json" with { type: "json" };
      console.log("ran");
      import.meta.hot.accept("./shader.glsl", next => console.log([next.default, shader].join()));
      import.meta.hot.accept("./data.json", () => console.log([first.n, second.n].join()));
    `,
    "shader.glsl": "one",
    "data.json": `{ "n": 1 }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("ran");
    await dev.write("shader.glsl", "two");
    await c.expectMessage("two,two");
    await dev.write("data.json", `{ "n": 2 }`);
    await c.expectMessage("2,2");
  },
});
for (const imports of [
  [`import "./a.css";`, `import text from "./a.css" with { type: "text" };`],
  [`import text from "./a.css" with { type: "text" };`, `import "./a.css";`],
]) {
  devTest(`import.meta.hot.accept of a file that is imported with and without a type (${imports[0]})`, {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
      "index.ts": `
        ${imports.join("\n")}
        console.log("ran " + text);
        import.meta.hot.accept("./a.css", next => console.log("one " + next.default));
      `,
      "a.css": `.a {}`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("ran .a {}");
      await dev.write("a.css", `.b {}`);
      await c.expectMessage("one .b {}");
    },
  });
}
devTest("an update runs the modules of a file before a module that imports them and does not accept", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `import { both } from "./both"; console.log(both); import.meta.hot.accept();`,
    "both.ts": `
      import n from "./dep.ts";
      import text from "./dep.ts" with { type: "text" };
      export const both = n + ": " + text;
    `,
    "dep.ts": `export default 1;`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("1: export default 1;");
    await dev.write("dep.ts", `export default 2;`);
    await c.expectMessage("2: export default 2;");
  },
});
for (const order of [
  ["index.ts", "mid.ts", "dep.ts"],
  ["mid.ts", "index.ts", "dep.ts"],
  ["dep.ts", "index.ts", "mid.ts"],
] as const) {
  const files = (n: number) => ({
    "index.ts": `import { name${n} } from "./mid"; console.log(name${n}()); import.meta.hot.accept();`,
    "mid.ts": `
      import dep from "./dep";
      const copy = dep;
      export const name${n} = () => copy;
      import.meta.hot.accept();
    `,
    "dep.ts": `export default ${n};`,
  });
  devTest(`an update runs its modules in the order of their imports (${order})`, {
    files: { "index.html": emptyHtmlFile({ scripts: ["index.ts"] }), ...files(1) },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage(1);
      {
        await using _batch = await dev.batchChanges();
        for (const file of order) await dev.write(file, files(2)[file]);
      }
      await c.expectMessage(2);
    },
  });
}
for (const specifier of ["./utils", "./new"]) {
  devTest(`an update runs a module before the one that starts to import it (${specifier})`, {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
      "index.ts": `import "./utils"; import "./app"; import.meta.hot.accept();`,
      "app.ts": `import "./deep";`,
      "deep.ts": `export {};`,
      "utils.ts": `export {};`,
      "new.ts": `import { helper as it } from "./utils"; const value = it(); export const helper = () => value;`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      {
        await using _batch = await dev.batchChanges();
        await dev.write("deep.ts", `import { helper } from "${specifier}"; console.log(helper());`);
        await dev.write("utils.ts", `export const helper = () => 1;`);
      }
      await c.expectMessage(1);
    },
  });
}
devTest("server: a module that threw in its first load runs again once its import is fixed", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `import { value } from "../a"; export default () => new Response(value);`,
    "a.ts": `import * as d from "./d"; export const value = d.two();`,
    "d.ts": `export const one = () => "one";`,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.write("d.ts", `export const two = () => "two";`);
    await dev.fetch("/").equals("two");
  },
});
devTest("a module that threw in its first load waits for the next import()", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import "./dep";
      (async () => import("./lazy"))().catch(() => console.log("threw"));
      import.meta.hot.accept("./dep", next => console.log(next.default));
    `,
    "lazy.ts": `import "./dep"; throw new Error("thrown");`,
    "dep.ts": `export default 1; import.meta.hot.accept();`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("threw");
    await dev.patch("dep.ts", { find: "1", replace: "2" });
    await c.expectMessage(2);
  },
});
devTest("an update runs the edited module of a cycle before the one that accepts it", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `import { n } from "./dep"; console.log(n); export const back = 0; import.meta.hot.accept();`,
    "dep.ts": `import { back } from "./index"; export const n = 1; export const read = () => back;`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(1);
    await dev.patch("dep.ts", { find: "1", replace: "2" });
    await c.expectMessage(2);
  },
});
for (const [name, file, throws] of [
  ["edited import", "d.ts", `throw new Error("thrown"); export default "";`],
  ["edited import that accepts", "d.ts", `import.meta.hot.accept(); throw new Error("thrown"); export default "";`],
  ["new import with a top-level await", "new.ts", `await 0; throw new Error("thrown"); export default "";`],
]) {
  devTest(`server: a module gets its edit once the import that threw is fixed (${name})`, {
    framework: minimalFramework,
    files: {
      "routes/index.ts": `import "../d.ts"; import { value } from "../a"; export default () => new Response(value);`,
      "a.ts": `import d from "./d.ts"; export const value = "a1" + d;`,
      "d.ts": `export default "d1";`,
    },
    async test(dev) {
      await dev.fetch("/").equals("a1d1");
      {
        await using _batch = await dev.batchChanges();
        await dev.write("a.ts", `import d from "./${file}"; export const value = "a2" + d;`);
        await dev.write(file, throws);
      }
      await dev.write(file, `export default "d2";`);
      await dev.fetch("/").equals("a2d2");
    },
  });
}
devTest("server: a module gets its edit once the import has the export that it calls", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `import { value } from "../a"; export default () => new Response(value);`,
    "a.ts": `import * as d from "./d"; export const value = d.one();`,
    "d.ts": `export const one = () => "one";`,
  },
  async test(dev) {
    await dev.fetch("/").equals("one");
    await dev.patch("a.ts", { find: "one", replace: "two" });
    await dev.write("d.ts", `export const two = () => "two";`);
    await dev.fetch("/").equals("two");

    // It loaded, so it's like any other importer again.
    await dev.write("d.ts", `export const two = () => "three";`);
    await dev.fetch("/").equals("two");
  },
});
for (const [name, imports] of [
  ["the same module", `import text from "./dep.ts" with { type: "text" }; import n from "./dep.ts";`],
  ["another module", `import { text } from "./text.ts"; import n from "./dep.ts";`],
]) {
  devTest(`import.meta.hot.accept is called with the code of a file that ${name} imports as text`, {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
      "index.ts": `
        ${imports}
        import.meta.hot.accept("./dep.ts", next => console.log([next.default, n, text].join()));
      `,
      "text.ts": `export { default as text } from "./dep.ts" with { type: "text" }; import.meta.hot.accept();`,
      "dep.ts": `export default 1`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await dev.write("dep.ts", `export default 2`);
      await c.expectMessage("2,2,export default 2");
    },
  });
}
for (const [file, imports] of [
  ["a.css", `import "./a.css"; import "./a.css" with { type: "text" }; import "./a.css" with { type: "file" };`],
  ["a.ts", `import text from "./a.ts" with { type: "text" }; import { Type } from "./a.ts"; text as Type;`],
]) {
  devTest(`import.meta.hot.accept is called once when the plain import of ${file} has no module`, {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
      "index.ts": `${imports} import.meta.hot.accept("./${file}", () => console.log("accepted"));`,
      [file]: `/* 1 */`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await dev.write(file, `/* 2 */`);
      await c.expectMessage("accepted");
    },
  });
}
devTest("import.meta.hot.accept of a file that is imported with a type after the call", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import "./a.css";
      import.meta.hot.accept(["./a.css"], ([next]) => console.log(next.default));
      import("./other/../a.css", { with: { type: "text" } }).then(() => console.log("ran"));
    `,
    "a.css": `.a {}`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("ran");
    await dev.write("a.css", `.b {}`);
    await c.expectMessage(".b {}");
  },
});
devTest("accepting a file doesn't accept the module of it that only an import has", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import "./a.txt";
      import "./mid.ts";
      import.meta.hot.accept("./a.txt", () => {});
    `,
    "mid.ts": `import n from "./a.txt" with { type: "js" }; console.log(n);`,
    "a.txt": `export default 1`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(1);
    await c.expectReload(() => dev.write("a.txt", `export default 2`));
    await c.expectMessage(2);
  },
});
devTest("each import of a CommonJS module is bound in an import cycle", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import "./partner";
      import first from "./data.cjs";
      import second from "./data.cjs" with { type: "js" };
      import "./late";
      export function both() { return [first.n, second.n].join(); }
    `,
    "partner.ts": `import { both } from "./index"; globalThis.both = both;`,
    "late.ts": `console.log(globalThis.both());`,
    "data.cjs": `module.exports = { n: 1 };`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("1,1");
  },
});
devTest("a module with a type has the name of its file", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `import "./a.txt" with { type: "js" }; import "./b.txt" with { type: "js" };`,
    "a.txt": `const meta = import.meta; console.log(new URL(meta.url).pathname);`,
    "b.txt": `const it = module; console.log([module.id, module.path, it.id].join());`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("/a.txt", "b.txt,b.txt,b.txt");
  },
});
for (const [file, contents] of [
  ["dep.txt", (n: number) => `${n}`],
  ["dep.ts", (n: number) => `export default ${n};`],
] as const) {
  devTest(`an update runs ${file} before the module that imports it`, {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
      "index.ts": `
        import n from "./${file}";
        console.log("index " + n);
        import.meta.hot.accept();
      `,
      [file]: contents(1),
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("index 1");
      {
        await using _batch = await dev.batchChanges();
        await dev.writeNoChanges("index.ts");
        await dev.write(file, contents(2));
      }
      await c.expectMessage("index 2");
    },
  });
}
devTest("only an importer that does not accept an asset runs again", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import "./a.ts";
      import "./b.ts";
      import.meta.hot.accept(["./a.ts", "./b.ts"], () => {});
      import.meta.hot.accept();
    `,
    "a.ts": `import "./image.png"; console.log("a ran");`,
    "b.ts": `import "./image.png"; console.log("b ran");`,
    "image.png": "FIRST",
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a ran", "b ran");

    // The accepted specifier is not the first one that names the file.
    const accept = `import "././image.png"; import.meta.hot.accept("././image.png", () => console.log("a accepted"));`;
    await dev.write("a.ts", `import "./image.png"; console.log("a ran"); ${accept}`);
    await c.expectMessage("a ran");
    await dev.write("image.png", "SECOND");
    await c.expectMessage("b ran", "a accepted");

    await dev.write("a.ts", `import "./image.png"; console.log("a ran");`);
    await c.expectMessage("a ran");
    await dev.write("image.png", "THIRD");
    await c.expectMessageInAnyOrder("a ran", "b ran");
  },
});
devTest("an accepted asset that the page refers to reloads the page", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"], body: `<img src="image.png">` }),
    "index.ts": `import "./image.png"; import.meta.hot.accept("./image.png", () => {});`,
    "image.png": "FIRST",
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectReload(() => dev.write("image.png", "SECOND"));
    await dev.fetch(await c.js<string>`document.querySelector("img").src`).expect.toBe("SECOND");
  },
});
// The parser rewrites the `import.meta.hot.accept` dependency list's items in place.
devTest("import.meta.hot.accept with a dependency list from a define", {
  files: {
    "bunfig.toml": `
      [serve.static]
      define = { DEPS = '["./counter.ts"]' }
    `,
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { count } from "./counter.ts";
      console.log("Initial: " + count + " " + JSON.stringify(DEPS));

      import.meta.hot.accept(DEPS, (newModules) => {
        console.log("Counter updated: " + newModules[0].count);
      });
    `,
    "counter.ts": `
      export const count = 1;
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`Initial: 1 ["./counter.ts"]`);

    await dev.write(
      "counter.ts",
      `
        export const count = 2;
      `,
    );
    await c.expectMessage("Counter updated: 2");

    // index.ts doesn't accept itself, so the page reloads and the dev server parses the list again.
    await c.expectReload(async () => {
      await dev.patch("index.ts", { find: "Initial", replace: "Again" });
    });
    await c.expectMessage(`Again: 2 ["./counter.ts"]`);

    await dev.write(
      "counter.ts",
      `
        export const count = 3;
      `,
    );
    await c.expectMessage("Counter updated: 3");
  },
});
devTest("import.meta.hot.data persistence", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      // Initialize or retrieve stored value
      import.meta.hot.data.count ??= 0;
      console.log("Initial count: " + import.meta.hot.data.count);
      
      // Increment the count on each evaluation
      import.meta.hot.data.count++;

      // By using hot.data, you opt into implicit self-acceptance
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("Initial count: 0");
    await dev.writeNoChanges("index.ts");
    await c.expectMessage("Initial count: 1");
    await dev.writeNoChanges("index.ts");
    await c.expectMessage("Initial count: 2");
    await dev.writeNoChanges("index.ts");
    await c.expectMessage("Initial count: 3");
  },
});
devTest("import.meta.hot.dispose cleanup", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      console.log("Setting up");
      const id = setInterval(() => {}, 1000);
      
      import.meta.hot.dispose(() => {
        console.log("Cleaning up");
        clearInterval(id);
      });
      
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("Setting up");

    await dev.write(
      "index.ts",
      `
        console.log("Setting up again");
        const id = setInterval(() => {}, 1000);
        
        import.meta.hot.dispose(() => {
          console.log("Cleaning up");
          clearInterval(id);
        });
        
        import.meta.hot.accept();
      `,
    );

    await c.expectMessage("Cleaning up", "Setting up again");

    await dev.write(
      "index.ts",
      `
        console.log("Third setup");
      `,
    );

    await c.expectMessage("Cleaning up", "Third setup");
  },
});
devTest("import.meta.hot invalid usage", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      const hot = import.meta.hot;
      try {
        hot.accept;
        throw 'did not throw';
      } catch (e) {
        console.log(e?.message ?? e);
      }
      const accept = import.meta.hot.accept;
      try {
        accept("./something.ts", () => {});
        throw 'did not throw';
      } catch (e) {
        console.log(e?.message ?? e);
      }
      const meta = import.meta;
      try {
        meta.hot.accept();
        throw 'did not throw';
      } catch (e) {
        console.log(e?.message ?? e);
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(
      "import.meta.hot.accept cannot be used indirectly.",
      '"import.meta.hot.accept" must be directly called with string literals for the specifiers. This way, the bundler can pre-process the arguments.',
      "import.meta.hot cannot be used indirectly.",
    );
  },
});
devTest("import.meta.hot on/off events", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      console.log("Initial setup");
      // Add event listener
      import.meta.hot.on("vite:beforeUpdate", () => {
        console.log("Before update event");
      });
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("Initial setup");
    await dev.write(
      "index.ts",
      `
        console.log("Updated setup");
        // Events implementation is partial according to docs
        import.meta.hot.on("vite:beforeUpdate", () => {
          console.log("Before update event 2");
        });
        const handler = () => {
          console.log("Another handler");
        };
        import.meta.hot.on("vite:beforeUpdate", handler);
        // Remove the handler
        import.meta.hot.off("vite:beforeUpdate", handler);
        import.meta.hot.accept();
      `,
    );
    await c.expectMessage("Updated setup");
    await dev.write(
      "index.ts",
      `
        console.log("Third update");
        import.meta.hot.accept();
      `,
    );
    await c.expectMessage("Third update");
  },
});
devTest("hmr forwards every merged inotify sub-path from a directory batch", {
  // Windows can't rename over an open file (EPERM) and the merged-names
  // code path under test is `Environment.isLinux`-gated anyway.
  skip: ["win32", "darwin"],
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import value from "./dep";
      console.log(value);
      import.meta.hot.accept();
    `,
    "dep.ts": `
      export default "initial";
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("initial");

    // Editors that save atomically (vim, emacs, IntelliJ) write to a temp
    // file in the same directory and rename over the target. inotify
    // reports CREATE tmp + MODIFY tmp + MOVED_FROM tmp + MOVED_TO target on
    // the directory watch, and INotifyWatcher merges same-index events
    // into one WatchEvent carrying N names. `DevServer.onFileUpdate` must
    // forward every name to appendDir — indexing only the first drops the
    // rename target.
    //
    // The per-file watch on the target's old inode is dead after rename-
    // over, so to keep it from independently masking the directory-watch
    // bug we first unlink the target (removing the file watch) and then
    // flood the directory with decoy CREATE events so the rename target
    // is never alone in its inotify batch.
    for (let round = 1; round <= 5; round++) {
      const target = dev.join("dep.ts");
      const content = `export default "atomic ${round}";\n`;
      {
        await using _wait = await dev.batchChanges();
        // Remove the direct file watch so only the directory watch can
        // pick up the new dep.ts.
        unlinkSync(target);
        // Decoys: many rapid CREATEs in the same directory force inotify
        // to coalesce into a single read() batch so the merge path runs.
        for (let i = 0; i < 32; i++) {
          writeFileSync(`${target}.${i}.swp`, content);
        }
        renameSync(`${target}.0.swp`, target);
        for (let i = 1; i < 32; i++) {
          unlinkSync(`${target}.${i}.swp`);
        }
      }
      await c.expectMessage(`atomic ${round}`);
    }
  },
});
devTest("hot update frames are not delivered to application websocket topics", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      console.log("initial");
      import.meta.hot.accept();
    `,
    "bun.app.ts": `
      import html from "./index.html";
      export default {
        static: {
          "/": html,
        },
        fetch(req, server) {
          if (new URL(req.url).pathname === "/app-ws") {
            if (server.upgrade(req)) return;
            return new Response("upgrade failed", { status: 400 });
          }
          return new Response("Not Found", { status: 404 });
        },
        websocket: {
          open(ws) {
            ws.subscribe("h");
            ws.subscribe("e");
            ws.subscribe("E");
            ws.send("subscribed");
          },
          message(ws, message) {
            ws.send("echo:" + message);
          },
        },
      };
    `,
  },
  htmlFiles: [],
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("initial");

    const received: string[] = [];
    const ws = new WebSocket(dev.baseUrl.replace("http", "ws") + "/app-ws");
    try {
      const opened = Promise.withResolvers<void>();
      const echoed = Promise.withResolvers<void>();
      ws.onerror = () => {
        opened.reject(new Error("application websocket errored"));
        echoed.reject(new Error("application websocket errored"));
      };
      ws.onclose = () => {
        opened.reject(new Error("application websocket closed"));
        echoed.reject(new Error("application websocket closed"));
      };
      ws.onmessage = event => {
        if (event.data === "subscribed") {
          opened.resolve();
          return;
        }
        received.push(typeof event.data === "string" ? event.data : "<binary frame>");
        if (event.data === "echo:after-update") {
          echoed.resolve();
        }
      };
      await opened.promise;

      await dev.write(
        "index.ts",
        `
          console.log("updated");
          import.meta.hot.accept();
        `,
      );
      await c.expectMessage("updated");

      ws.send("after-update");
      await echoed.promise;
      expect(received).toEqual(["echo:after-update"]);
    } finally {
      ws.onclose = null;
      ws.close();
    }
  },
});

devTest("dev.write resolves only after the new module body has run", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      globalThis.marker = "initial";
      console.log("ready");
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("ready");
    expect(await c.js`globalThis.marker`).toBe("initial");

    await dev.write(
      "index.ts",
      `
        await new Promise(r => setTimeout(r, 500));
        globalThis.marker = "updated";
        import.meta.hot.accept();
      `,
      // errors: null skips the post-write expectErrorOverlay poll (5 * 200ms),
      // which would otherwise mask a premature ack.
      { errors: null },
    );
    // dev.write resolves on bun:afterUpdate, i.e. after replaceModules has
    // awaited the 500ms TLA. Acking on WS receipt would see "initial" here.
    expect(await c.js`globalThis.marker`).toBe("updated");
  },
});

devTest("a save of a CommonJS module reaches the ES modules that import it", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import dep from "./dep.cjs";
      console.log("cjs: " + dep.value);
      globalThis.readCjs = () => dep.value;
      import.meta.hot.accept();
    `,
    "dep.cjs": `module.exports = { value: 1 };`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("cjs: 1");
    for (const n of [2, 3]) {
      await dev.write("dep.cjs", `module.exports = { value: ${n} };`);
      await c.expectMessage(`cjs: ${n}`);
      expect(await c.js<number>`readCjs()`).toBe(n);
    }
  },
});

// The server cannot reload a page to get a value that an update missed.
for (const [file, text] of [
  ["data.json", (n: number) => `{ "value": ${n} }`],
  ["data.cjs", (n: number) => `module.exports = { value: ${n} };`],
] as const) {
  devTest(`server: a save of ${file} reaches a route that imports it`, {
    framework: minimalFramework,
    files: {
      "routes/index.ts": `
        import data from '../${file}';
        export default () => new Response('value: ' + data.value);
      `,
      [file]: text(1),
    },
    async test(dev) {
      await dev.fetch("/").equals("value: 1");
      for (const n of [2, 3]) {
        await dev.write(file, text(n));
        await dev.fetch("/").equals("value: " + n);
      }
    },
  });
}

devTest("server: a module that an update reaches from two saved files is disposed of once", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import { pool } from '../pool';
      export default () => new Response(pool());
    `,
    "pool.ts": `
      import { a } from './a';
      import { b } from './b';
      globalThis.open = (globalThis.open ?? 0) + 1;
      export const pool = () => a + ' ' + b + ' open: ' + globalThis.open;
      import.meta.hot.accept();
      import.meta.hot.dispose(() => { globalThis.open--; });
    `,
    "a.ts": `export const a = 'a1';`,
    "b.ts": `export const b = 'b1';`,
  },
  async test(dev) {
    await dev.fetch("/").equals("a1 b1 open: 1");
    for (const n of [2, 3]) {
      {
        await using batch = await dev.batchChanges();
        await dev.write("a.ts", `export const a = 'a${n}';`);
        await dev.write("b.ts", `export const b = 'b${n}';`);
      }
      await dev.fetch("/").equals(`a${n} b${n} open: 1`);
    }
  },
});

for (const [how, callback] of [
  ["throws", `() => { throw new Error('from dispose'); }`],
  ["rejects", `async () => { throw new Error('from dispose'); }`],
] as const) {
  devTest(`server: an update goes on after a dispose callback that ${how}`, {
    framework: minimalFramework,
    files: {
      "routes/index.ts": `
        import { value } from '../module';
        export default () => new Response('value: ' + value);
      `,
      "module.ts": `
        export const value = 1;
        import.meta.hot.accept();
        import.meta.hot.dispose(${callback});
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals("value: 1");
      for (const n of [2, 3]) {
        await dev.patch("module.ts", { find: "value = " + (n - 1), replace: "value = " + n });
        await dev.output.waitForLine(/from dispose/);
        await dev.fetch("/").equals("value: " + n);
      }
    },
  });
}
