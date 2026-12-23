// Hot tests ensure that the `import.meta.hot` interface is functional
import { expect } from "bun:test";
import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import { casesAtOnce, devTest, emptyHtmlFile, minimalFramework } from "../bake-harness";

casesAtOnce(3);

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

// https://github.com/oven-sh/bun/issues/51664
const noExport = (dep: string, name: string, importer: string) =>
  `SyntaxError: No matching export in "${dep}" for import "${name}" (imported by "${importer}")`;

devTest("a hot update of a module with an import that has no export reloads the page with the error", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
    "lib.ts": `export const a = "Apple";`,
    "app.ts": `
      import { a } from "./lib";
      console.log(a);
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", { errors: [] });
    await c.expectMessage("Apple");
    await c.expectReload(async () => {
      await dev.write(
        "app.ts",
        `
          import { a, b } from "./lib";
          console.log(a + b);
          import.meta.hot.accept();
        `,
        { errors: null },
      );
    });
    await c.expectErrorOverlay([noExport("lib.ts", "b", "app.ts")]);
    await c.expectReload(async () => {
      await dev.write("lib.ts", `export const a = "Apple"; export const b = "Banana";`, { errors: null });
    });
    await c.expectErrorOverlay([]);
    await c.expectMessage("AppleBanana");
  },
});

// The update runs only the module that changed. The modules that import it are bound to its new exports.
for (const [how, accept, barrel] of [
  ["that accepts itself", `import.meta.hot.accept();`, false],
  ["that the importer accepts", ``, false],
  ["behind an `export *`", `import.meta.hot.accept();`, true],
] as const) {
  devTest(`a hot update that removes an export ${how} is an error for the import of it`, {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
      "lib.ts": `
        export const a = "Apple";
        export const b = "Banana";
        ${accept}
      `,
      "barrel.ts": `export * from "./lib";`,
      "app.ts": `
        import { a, b } from "${barrel ? "./barrel" : "./lib"}";
        console.log("app " + a + b);
        globalThis.read = () => console.log("read " + a + b);
        ${accept ? "" : `import.meta.hot.accept("./lib", () => console.log("accepted"));`}
      `,
    },
    async test(dev) {
      await using c = await dev.client("/", { errors: [] });
      await c.expectMessage("app AppleBanana");
      // The importer is not bound to exports without the name, and its callback does not get them.
      await c.expectReload(async () => {
        await dev.patch("lib.ts", { find: "export const b", replace: "export const c", errors: null });
      });
      await c.expectErrorOverlay([noExport(barrel ? "barrel.ts" : "lib.ts", "b", "app.ts")]);

      // An update that adds an export breaks nothing.
      await c.expectReload(async () => {
        await dev.patch("lib.ts", { find: "export const c", replace: "export const b", errors: null });
      });
      await c.expectErrorOverlay([]);
      await c.expectMessage("app AppleBanana");
      await dev.patch("lib.ts", { find: `"Banana";`, replace: `"Banana"; export const d = "Date";` });
      if (!accept) await c.expectMessage("accepted");
      await c.js`read()`;
      await c.expectMessage("read AppleBanana");
    },
  });
}

devTest("server: an import that has no export fails the request, also after an update of the other module", {
  framework: minimalFramework,
  files: {
    "lib.ts": `
      export const a = "Apple";
      export const b = "Banana";
    `,
    "part.ts": `
      import { a, b } from "./lib";
      export const text = () => a + b;
    `,
    "routes/index.ts": `
      import { text } from "../part";
      export default () => new Response(text());
    `,
    "routes/other.ts": `
      import { a, missing } from "../lib";
      export default () => new Response(a + missing);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("AppleBanana");
    // The update runs only `lib.ts`.
    await dev.patch("lib.ts", { find: "export const b", replace: "export const c" });
    await dev.output.waitForLine(/No matching export in "lib\.ts" for import "b" \(imported by "part\.ts"\)/);
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.output.waitForLine(/No matching export in "lib\.ts" for import "b" \(imported by "part\.ts"\)/);

    await dev.patch("lib.ts", { find: "export const c", replace: "export const b" });
    await dev.fetch("/").equals("AppleBanana");

    expect((await dev.fetch("/other")).status).toBe(500);
    await dev.output.waitForLine(
      /No matching export in "lib\.ts" for import "missing" \(imported by "routes\/other\.ts"\)/,
    );
  },
});

// The update runs both modules. Which one runs first is not fixed, so the test reads the binding after the update.
devTest("a hot update that renames an export and its import together has no error", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
    "lib.ts": `
      export const b = "Banana";
      import.meta.hot.accept();
    `,
    "app.ts": `
      import { b } from "./lib";
      globalThis.read = () => console.log("read " + b);
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.js`read()`;
    await c.expectMessage("read Banana");
    {
      await using _ = await dev.batchChanges();
      await dev.write("lib.ts", `export const c = "Cherry"; import.meta.hot.accept();`);
      await dev.write(
        "app.ts",
        `import { c } from "./lib"; globalThis.read = () => console.log("read " + c); import.meta.hot.accept();`,
      );
    }
    await c.js`read()`;
    await c.expectMessage("read Cherry");
  },
});

// The loader keeps the names of a module that has `export *`, or many exports, until an update gives one other names.
for (const [what, lib, barrel] of [
  ["behind an `export *`", `export const a = "Apple";`, `export * from "./lib";`],
  [
    "with many exports",
    `export const a = "Apple"; export const ${Array.from({ length: 17 }, (_, i) => `n${i} = ${i}`)};`,
    `export { a } from "./lib";`,
  ],
] as const) {
  const from = barrel.startsWith("export *") ? "./barrel" : "./lib";
  devTest(`a hot update can add an export to a module ${what}, and the next one can import it`, {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
      "lib.ts": `${lib}\nimport.meta.hot.accept();`,
      "barrel.ts": barrel,
      "app.ts": `
        import { a } from "${from}";
        console.log("app " + a);
        import.meta.hot.accept();
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("app Apple");
      await dev.patch("lib.ts", { find: `"Apple";`, replace: `"Apple"; export const c = "Cherry";` });
      await dev.patch("app.ts", { find: "{ a }", replace: "{ a, c }" });
      await c.expectMessage("app Apple");
      await dev.patch("app.ts", { find: `"app " + a`, replace: `"app " + a + c` });
      await c.expectMessage("app AppleCherry");
    },
  });
}

devTest("server: a hot update can add an export behind an `export *`, and the next one can import it", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "Apple";`,
    "barrel.ts": `export * from "./lib";`,
    "routes/index.ts": `
      import { a } from "../barrel";
      export default () => new Response(a);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Apple");
    await dev.patch("lib.ts", { find: `"Apple";`, replace: `"Apple"; export const c = "Cherry";` });
    await dev.fetch("/").equals("Apple");
    await dev.write(
      "routes/index.ts",
      `
        import { a, c } from "../barrel";
        export default () => new Response(a + c);
      `,
    );
    await dev.fetch("/").equals("AppleCherry");
  },
});

devTest("a hot update that gives a module another `export *` changes the names that its importers can use", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
    "lib.ts": `export const a = "Apple";`,
    "more.ts": `export const m = "Mango";`,
    "barrel.ts": `
      export * from "./lib";
      import.meta.hot.accept();
    `,
    "app.ts": `
      import { a } from "./barrel";
      console.log("app " + a);
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", { errors: [] });
    await c.expectMessage("app Apple");
    await dev.patch("barrel.ts", { find: `"./lib";`, replace: `"./lib"; export * from "./more";` });
    await dev.write(
      "app.ts",
      `import { a, m } from "./barrel"; console.log("app " + a + m); import.meta.hot.accept();`,
    );
    await c.expectMessage("app AppleMango");

    await c.expectReload(async () => {
      await dev.patch("barrel.ts", { find: `export * from "./more";`, replace: ``, errors: null });
    });
    await c.expectErrorOverlay([noExport("barrel.ts", "m", "app.ts")]);
  },
});

devTest("a hot update that makes a CommonJS module an ES module, or the reverse, changes what the loader checks", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": `
      module.exports = { a: "Apple", b: "Banana" };
      import.meta.hot.accept();
    `,
    "barrel.js": `export * from "./lib.js";`,
    "app.js": `
      import { a, b } from "./lib.js";
      console.log("app " + a + b);
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", { errors: [] });
    await c.expectMessage("app AppleBanana");
    // The names of an ES module are known before it runs.
    await c.expectReload(async () => {
      await dev.write("lib.js", `export const a = "Apple"; import.meta.hot.accept();`, { errors: null });
    });
    await c.expectErrorOverlay([noExport("lib.js", "b", "app.js")]);

    await c.expectReload(async () => {
      await dev.write("app.js", `import { a } from "./barrel.js"; console.log("app " + a); import.meta.hot.accept();`, {
        errors: null,
      });
    });
    await c.expectErrorOverlay([]);
    await c.expectMessage("app Apple");
    // The names of a CommonJS module are not, also behind an `export *`.
    await dev.write("lib.js", `module.exports = { a: "Apple", z: "Zucchini" }; import.meta.hot.accept();`);
    await dev.write(
      "app.js",
      `import { a, z } from "./barrel.js"; console.log("app " + a + z); import.meta.hot.accept();`,
    );
    await c.expectMessage("app AppleZucchini");
  },
});

devTest("a hot update that removes an export that no loaded module of the page imports has no error", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
    "util.ts": `
      export const a = "Apple";
      export const helper = "helper";
      export const unused = "unused";
      import.meta.hot.accept();
    `,
    "part.ts": `
      import { helper } from "./util";
      console.log("part " + helper);
    `,
    "app.ts": `
      import { a } from "./util";
      import * as util from "./util";
      import "./part";
      console.log("app " + a + " " + Object.keys(util).length);
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("part helper", "app Apple 3");
    await dev.patch("util.ts", { find: `export const unused = "unused";`, replace: `` });
    // `part.ts` stays in the registry of the page when nothing imports it.
    await dev.patch("app.ts", { find: `import "./part";`, replace: `` });
    await c.expectMessage("app Apple 2");
    await dev.patch("util.ts", { find: `export const helper = "helper";`, replace: `` });
    await dev.patch("app.ts", { find: `"app "`, replace: `"again "` });
    await c.expectMessage("again Apple 1");
  },
});

devTest("an import() that fails for an import without an export runs again after the hot update with the export", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": `export const a = "Apple";`,
    "part.js": `
      import { a, b } from "./lib.js";
      export const text = a + b;
    `,
    "app.js": `
      try {
        console.log("loaded " + (await import("./part.js")).text);
      } catch (error) {
        console.log("caught " + error.message);
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`caught No matching export in "lib.js" for import "b" (imported by "part.js")`);
    await c.expectReload(async () => {
      await dev.write("lib.js", `export const a = "Apple"; export const b = "Banana";`);
    });
    await c.expectMessage("loaded AppleBanana");
  },
});

devTest("server: a module above an import that lost its export is disposed of before it runs again", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import { pool } from '../pool';
      export default () => new Response(pool());
    `,
    "pool.ts": `
      import { text } from './part';
      globalThis.open = (globalThis.open ?? 0) + 1;
      export const pool = () => text() + ' open: ' + globalThis.open;
      import.meta.hot.accept();
      import.meta.hot.dispose(() => { globalThis.open--; });
    `,
    "part.ts": `
      import { a, b } from './lib';
      export const text = () => a + b;
    `,
    "lib.ts": `
      export const a = 'a';
      export const b = 'b';
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("ab open: 1");
    await dev.patch("lib.ts", { find: "export const b", replace: "export const c" });
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.patch("lib.ts", { find: "export const c", replace: "export const b" });
    await dev.fetch("/").equals("ab open: 1");
  },
});

// The hot update does not run these modules: the load that is in progress has to fail.
for (const [state, slowImports, routeImports] of [
  ["waits for an import", `const a = "", b = "";`, `import { a, b } from "../lib"; import "../slow";`],
  ["is in a top-level await", `import { a, b } from "./lib";`, `import "../slow"; const a = "", b = "";`],
] as const) {
  devTest(`server: a module that ${state} when an import of it loses an export fails to load`, {
    framework: minimalFramework,
    files: {
      "lib.ts": `
        export const a = "a";
        export const b = "b";
      `,
      "slow.ts": `
        ${slowImports}
        console.log("slow waits");
        await new Promise(resolve => (globalThis.release = resolve));
        console.log("slow has " + a + b);
      `,
      "routes/index.ts": `
        ${routeImports}
        export default () => new Response("loaded " + a + b);
      `,
      "routes/release.ts": `
        import { a } from "../lib";
        export default () => (globalThis.release?.(), new Response("released " + a));
      `,
    },
    async test(dev) {
      // The server applies an update of a file when a route with it has loaded.
      await dev.fetch("/release").equals("released a");
      const response = fetch(new URL("/", dev.baseUrl));
      await dev.output.waitForLine(/slow waits/);
      await dev.patch("lib.ts", { find: "export const b", replace: "export const c" });
      await dev.fetch("/release").equals("released a");
      expect((await response).status).toBe(500);
      const importer = slowImports.startsWith("import") ? "slow.ts" : "routes/index.ts";
      await dev.output.waitForLine(
        new RegExp(RegExp.escape(`No matching export in "lib.ts" for import "b" (imported by "${importer}")`)),
      );
    },
  });
}

devTest("a hot update still reaches a module through a file that an earlier save stopped importing", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
    "constants.ts": `export const k = 1;`,
    "format.ts": `
      import { k } from "./constants";
      export const f = () => "f" + k;
    `,
    "chart.ts": `
      import { k } from "./constants";
      export const c = () => "c" + k;
    `,
    "app.ts": `
      import { f } from "./format";
      import { c } from "./chart";
      console.log("app " + f() + c());
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    // The client fails the test for a page reload.
    await using c = await dev.client("/");
    await c.expectMessage("app f1c1");
    await dev.write("app.ts", `import { c } from "./chart"; console.log("app " + c()); import.meta.hot.accept();`);
    await c.expectMessage("app c1");
    await dev.write("constants.ts", `export const k = 2;`);
    await c.expectMessage("app c2");
  },
});

devTest("a hot update that removes an export runs a module that accepts it and that no module imports now", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
    "util.ts": `
      export const a = "Apple";
      export const helper = "helper";
    `,
    "widget.ts": `
      import { helper } from "./util";
      console.log("widget " + helper);
      import.meta.hot.accept();
    `,
    "app.ts": `
      import { a } from "./util";
      import "./widget";
      console.log("app " + a);
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("widget helper", "app Apple");
    await dev.write("app.ts", `import { a } from "./util"; console.log("app " + a); import.meta.hot.accept();`);
    await c.expectMessage("app Apple");
    // `widget.ts` accepts the update and names the export that is gone.
    await dev.write("util.ts", `export const a = "Avocado";`);
    await c.expectMessage("app Avocado");
  },
});

devTest("a hot update can remove an export and the import of the only module that names it", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
    "util.ts": `
      export const a = "Apple";
      export const helper = "helper";
    `,
    "part.ts": `
      import { helper } from "./util";
      console.log("part " + helper);
    `,
    "app.ts": `
      import { a } from "./util";
      import "./part";
      console.log("app " + a);
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("part helper", "app Apple");
    {
      await using _ = await dev.batchChanges();
      await dev.write("util.ts", `export const a = "Avocado";`);
      await dev.write(
        "app.ts",
        `import { a } from "./util"; globalThis.read = () => console.log("read " + a); import.meta.hot.accept();`,
      );
    }
    // The update runs both modules, in an order that is not fixed.
    await c.js`read()`;
    await c.expectMessage("read Avocado");
  },
});

devTest("an import() that fails for a name behind an `export *` runs again after the hot update with the export", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": `export const a = "Apple";`,
    "barrel.js": `export * from "./lib.js";`,
    "part.js": `
      import { a, b } from "./barrel.js";
      export const text = a + b;
    `,
    "app.js": `
      try {
        console.log("loaded " + (await import("./part.js")).text);
      } catch (error) {
        console.log("caught " + error.message);
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`caught No matching export in "barrel.js" for import "b" (imported by "part.js")`);
    await c.expectReload(async () => {
      await dev.write("lib.js", `export const a = "Apple"; export const b = "Banana";`);
    });
    await c.expectMessage("loaded AppleBanana");
  },
});

devTest("server: an update that breaks the import of one route still calls the accept callback of another module", {
  framework: minimalFramework,
  files: {
    "lib.ts": `
      export const a = "a1";
      export const b = "b";
    `,
    "store.ts": `
      import { a } from "./lib";
      export let value = a;
      import.meta.hot.accept("./lib", lib => { value = lib.a; });
    `,
    "routes/index.ts": `
      import { value } from "../store";
      export default () => new Response(value);
    `,
    "routes/other.ts": `
      import { b } from "../lib";
      export default () => new Response(b);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("a1");
    await dev.fetch("/other").equals("b");
    await dev.write("lib.ts", `export const a = "a2";`);
    await dev.fetch("/").equals("a2");
    expect((await dev.fetch("/other")).status).toBe(500);
  },
});

devTest("server: an update reaches a module that accepts it, also after another route failed to import the file", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "Apple";`,
    "title.ts": `
      import { a } from "./lib";
      export const title = a + "!";
      import.meta.hot.accept();
    `,
    "routes/index.ts": `
      import { title } from "../title";
      export default () => new Response(title);
    `,
    "routes/other.ts": `
      import { a, missing } from "../lib";
      export default () => new Response(a + missing);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Apple!");
    expect((await dev.fetch("/other")).status).toBe(500);
    await dev.write("lib.ts", `export const a = "Avocado";`);
    await dev.fetch("/").equals("Avocado!");
  },
});

devTest("a hot update of a module that accepts it does not reload the page for an import() that still fails", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": `
      export const a = "Apple";
      console.log("lib " + a);
      import.meta.hot.accept();
    `,
    "part.js": `
      import { a, b } from "./lib.js";
      export const text = a + b;
    `,
    "app.js": `
      import "./lib.js";
      try {
        console.log("loaded " + (await import("./part.js")).text);
      } catch (error) {
        console.log("caught " + error.message);
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("lib Apple", `caught No matching export in "lib.js" for import "b" (imported by "part.js")`);
    // The client fails the test for a page reload.
    await dev.patch("lib.js", { find: `"Apple"`, replace: `"Avocado"` });
    await c.expectMessage("lib Avocado");
    await c.expectReload(async () => {
      await dev.patch("lib.js", { find: `"Avocado";`, replace: `"Avocado"; export const b = "Banana";` });
    });
    await c.expectMessage("lib Avocado", "loaded AvocadoBanana");
  },
});

devTest("a save of a barrel file with a re-export that no file asks for does not break the page", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "components/package.json": `{ "name": "components", "sideEffects": false }`,
    "components/index.js": `export { A } from "./a.js"; export { missing } from "./b.js";`,
    "components/a.js": `export const A = "Apple";`,
    "components/b.js": `export const B = "Banana";`,
    "app.js": `
      import { A } from "./components/index.js";
      console.log("app " + A);
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("app Apple");
    await c.expectReload(async () => {
      await dev.write("components/index.js", `// saved\nexport { A } from "./a.js"; export { missing } from "./b.js";`);
    });
    await c.expectMessage("app Apple");
  },
});

devTest("a hot update can remove an export that a file imported before a save made it CommonJS", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "util.js": `
      export const a = "Apple";
      export const helper = "helper";
    `,
    "part.js": `
      import { helper } from "./util.js";
      console.log("part " + helper);
    `,
    "app.js": `
      import { a } from "./util.js";
      import "./part.js";
      console.log("app " + a);
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    // The client fails the test for a page reload.
    await using c = await dev.client("/");
    await c.expectMessage("part helper", "app Apple");
    await dev.write("part.js", `module.exports = {}; console.log("part is CommonJS");`);
    await c.expectMessage("part is CommonJS", "app Apple");
    await dev.write("util.js", `export const a = "Avocado";`);
    await c.expectMessage("app Avocado");
  },
});

devTest("a hot update links a module that a save made an import() of a module, where it had an import statement", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": `export const a = "Apple";`,
    "chart.js": `
      import { a } from "./lib.js";
      export const chart = "chart " + a;
      import.meta.hot.accept();
    `,
    "app.js": `
      import { chart } from "./chart.js";
      console.log("app " + chart);
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    // The client prints the error of the update.
    await using c = await dev.client("/", { errors: [] });
    await c.expectMessage("app chart Apple");
    await dev.write(
      "app.js",
      `
        import("./chart.js").then(it => console.log("lazy " + it.chart), error => console.log("caught " + error.message));
        import.meta.hot.accept();
      `,
    );
    await c.expectMessage("lazy chart Apple");
    // The update fails, so the page loads again.
    await c.expectReload(async () => {
      await dev.write(
        "chart.js",
        `import { a, b } from "./lib.js"; export const chart = "chart " + a + b; import.meta.hot.accept();`,
        { errors: null },
      );
    });
    await c.expectMessage(`caught No matching export in "lib.js" for import "b" (imported by "chart.js")`);
  },
});

devTest("an import() that fails for two imports runs again after the hot update with the second export", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": `export const a = "Apple";`,
    "other.js": `export const x = "x";`,
    "part.js": `
      import { a, b } from "./lib.js";
      import { x, y } from "./other.js";
      export const text = a + b + x + y;
    `,
    "app.js": `
      try {
        console.log("loaded " + (await import("./part.js")).text);
      } catch (error) {
        console.log("caught " + error.message);
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`caught No matching export in "lib.js" for import "b" (imported by "part.js")`);
    // No module of the page has loaded these files, so the server has the code and the page does nothing.
    await dev.write("lib.js", `export const a = "Apple"; export const b = "Banana";`);
    await c.expectReload(async () => {
      await dev.write("other.js", `export const x = "x"; export const y = "y";`);
    });
    await c.expectMessage("loaded AppleBananaxy");
  },
});

devTest("server: a module in a top-level await loads when a second save gives the export back", {
  framework: minimalFramework,
  files: {
    "lib.ts": `
      export const a = "a";
      export const b = "b";
    `,
    "slow.ts": `
      import { a, b } from "./lib";
      console.log("slow waits");
      await new Promise(resolve => (globalThis.release = resolve));
      globalThis.open = (globalThis.open ?? 0) + 1;
      import.meta.hot.dispose(() => { globalThis.open--; });
      export const text = () => a + b + " open: " + globalThis.open;
    `,
    "routes/index.ts": `
      import { text } from "../slow";
      export default () => new Response("loaded " + text());
    `,
    "routes/release.ts": `
      import { a } from "../lib";
      export default () => (globalThis.release?.(), new Response("released " + a));
    `,
  },
  async test(dev) {
    // The server applies an update of a file when a route with it has loaded.
    await dev.fetch("/release").equals("released a");
    const response = fetch(new URL("/", dev.baseUrl));
    await dev.output.waitForLine(/slow waits/);
    await dev.patch("lib.ts", { find: "export const b", replace: "export const c" });
    await dev.patch("lib.ts", { find: "export const c", replace: "export const b" });
    await dev.fetch("/release").equals("released a");
    // The body ran with the exports from before the saves, so the loader runs it again.
    await dev.output.waitForLine(/slow waits/);
    await dev.fetch("/release").equals("released a");
    expect(await (await response).text()).toBe("loaded ab open: 1");
  },
});

devTest("a hot update reaches both import statements of a file when one has a type attribute", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "data.json": `{ "version": 1 }`,
    "app.js": `
      import data from "./data.json" with { type: "json" };
      import { version } from "./data.json";
      console.log("app " + data.version + version);
      import.meta.hot.accept("./data.json", () => console.log("accepted " + data.version + version));
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("app 11");
    await dev.write("data.json", `{ "version": 2 }`);
    await c.expectMessage("accepted 22");
  },
});

devTest("server: a route fails while a module below it imports an export that a later save adds", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a";`,
    "part.ts": `
      import { a } from "./lib";
      export const text = () => a;
    `,
    "routes/index.ts": `
      import { text } from "../part";
      export default () => new Response(text());
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("a");
    await dev.write("part.ts", `import { a, b } from "./lib"; export const text = () => a + b;`);
    await dev.output.waitForLine(/No matching export in "lib\.ts" for import "b" \(imported by "part\.ts"\)/);
    // Not the text of the code before the save.
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.write("lib.ts", `export const a = "a"; export const b = "b";`);
    await dev.fetch("/").equals("ab");
  },
});

devTest("import() of a module with an import that has no export gives a promise that rejects", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": `export const a = "Apple";`,
    "part.js": `
      import { a, b } from "./lib.js";
      export const text = a + b;
    `,
    "app.js": `
      import("./part.js").catch(error => console.log("caught " + error.message));
      console.log("started");
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("started", `caught No matching export in "lib.js" for import "b" (imported by "part.js")`);
  },
});

devTest("server: a module that waits for an import is not instantiated again when the bundle gets other modules", {
  framework: minimalFramework,
  files: {
    "db.ts": `
      console.log("db waits");
      await new Promise(resolve => (globalThis.release = resolve));
    `,
    "handlers.ts": `
      import { getItems } from "./store";
      export const handlers = [getItems];
    `,
    "store.ts": `
      import { handlers } from "./handlers";
      import "./db";
      const items = ["item"];
      export function getItems() { return items; }
      export { handlers };
    `,
    "routes/index.ts": `
      import { handlers } from "../store";
      export default () => new Response("items: " + handlers[0]());
    `,
    "extra.ts": `export const extra = "extra";`,
    "routes/release.ts": `
      import { extra } from "../extra";
      export default () => (globalThis.release(), new Response("released " + extra));
    `,
  },
  async test(dev) {
    const response = fetch(new URL("/", dev.baseUrl));
    await dev.output.waitForLine(/db waits/);
    // The first request for this route gives the server its modules.
    await dev.fetch("/release").equals("released extra");
    // `handlers.ts` has the function of the instance of `store.ts` that the loader made before the wait.
    expect(await (await response).text()).toBe("items: item");
  },
});

devTest("a module that no module imports now and that does not link still accepts the updates that reach it", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
    "util.ts": `
      export const a = "Apple";
      export const helper = "helper";
    `,
    "chart.ts": `
      import { a } from "./util";
      console.log("chart " + a);
      import.meta.hot.accept();
    `,
    "widget.ts": `
      import { helper } from "./util";
      console.log("widget " + helper);
      import.meta.hot.accept();
    `,
    "app.ts": `
      import "./chart";
      import "./widget";
      console.log("app");
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("chart Apple", "widget helper", "app");
    await dev.write("app.ts", `import "./chart"; console.log("app again"); import.meta.hot.accept();`);
    await c.expectMessage("app again");
    await dev.write("util.ts", `export const a = "Avocado";`);
    await c.expectMessage("chart Avocado");
    // The update does not go on from `widget.ts` to the module that imported it.
    await dev.write("util.ts", `export const a = "Apricot";`);
    await c.expectMessage("chart Apricot");
  },
});

devTest(
  "server: a route that waits for an import fails when a save gives a module below it an import without an export",
  {
    framework: minimalFramework,
    files: {
      "lib.ts": `export const a = "a";`,
      "part.ts": `
      import { a } from "./lib";
      export const text = () => a;
    `,
      "db.ts": `
      console.log("db waits");
      await new Promise(resolve => (globalThis.release = resolve));
    `,
      "routes/index.ts": `
      import { text } from "../part";
      import "../db";
      export default () => new Response(text());
    `,
      "routes/uses.ts": `
      import { text } from "../part";
      export default () => new Response("uses " + text());
    `,
      "routes/release.ts": `
      export default () => (globalThis.release?.(), new Response("released"));
    `,
    },
    async test(dev) {
      // The server applies an update of a file when a route with it has loaded.
      await dev.fetch("/uses").equals("uses a");
      await dev.fetch("/release").equals("released");
      const response = fetch(new URL("/", dev.baseUrl));
      await dev.output.waitForLine(/db waits/);
      await dev.write("part.ts", `import { a, b } from "./lib"; export const text = () => a + b;`);
      await dev.output.waitForLine(/No matching export in "lib\.ts" for import "b" \(imported by "part\.ts"\)/);
      await dev.fetch("/release").equals("released");
      // Not the text of the code before the save.
      expect((await response).status).toBe(500);
      await dev.write("lib.ts", `export const a = "a"; export const b = "b";`);
      await dev.fetch("/release").equals("released");
      await dev.fetch("/").equals("ab");
    },
  },
);

// The link error leaves the body of the route, which is not an error of the route's own code.
for (const [how, load] of [
  ["await import()", `const { text } = await import("../part");`],
  ["require()", `const { text } = require("../part");`],
] as const) {
  devTest(`server: a route that loads a module with ${how} loads again when a save adds the export that was missing`, {
    framework: minimalFramework,
    files: {
      "lib.ts": `export const a = "a";`,
      "part.ts": `
        import { a, b } from "./lib";
        export const text = () => a + b;
      `,
      "routes/index.ts": `
        ${load}
        export default () => new Response(text());
      `,
      "routes/uses.ts": `
        import { a } from "../lib";
        export default () => new Response("uses " + a);
      `,
    },
    async test(dev) {
      // The server applies an update of a file when a route with it has loaded.
      await dev.fetch("/uses").equals("uses a");
      expect((await dev.fetch("/")).status).toBe(500);
      await dev.write("lib.ts", `export const a = "a"; export const b = "b";`);
      await dev.fetch("/").equals("ab");
    },
  });
}

devTest("server: a module in a top-level await does not complete with its old code after a save that does not link", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a";`,
    "slow.ts": `
      import { a } from "./lib";
      if (globalThis.block) {
        console.log("slow waits");
        await new Promise(resolve => (globalThis.release = resolve));
      }
      export const text = () => "one " + a;
    `,
    "routes/index.ts": `
      import { text } from "../slow";
      export default () => new Response(text());
    `,
    "routes/block.ts": `
      export default () => ((globalThis.block = true), new Response("blocks"));
    `,
    "routes/release.ts": `
      export default () => (globalThis.release?.(), new Response("released"));
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("one a");
    await dev.fetch("/release").equals("released");
    await dev.fetch("/block").equals("blocks");
    // The update runs `slow.ts`, and its body waits.
    await dev.patch("slow.ts", { find: `"one "`, replace: `"two "` });
    await dev.output.waitForLine(/slow waits/);
    await dev.write("slow.ts", `import { a, b } from "./lib"; export const text = () => "three " + a + b;`);
    await dev.output.waitForLine(/No matching export in "lib\.ts" for import "b" \(imported by "slow\.ts"\)/);
    await dev.fetch("/release").equals("released");
    // Not the text of the code that waited.
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.write("lib.ts", `export const a = "a"; export const b = "b";`);
    await dev.fetch("/").equals("three ab");
  },
});

// The route is loaded, with what its code did about the error. A hot update on the server runs only the modules
// that accept it, so the loader has to make the route run again.
for (const [what, onError, before] of [
  ["goes on without the module", `text = () => "fallback";`, "fallback"],
  ["throws another error", `throw new Error("wrapped");`, null],
] as const) {
  devTest(`server: a route that catches a failed import() and ${what} runs again when a save adds the export`, {
    framework: minimalFramework,
    files: {
      "lib.ts": `export const a = "a";`,
      "part.ts": `
        import { a, b } from "./lib";
        export const text = () => a + b;
      `,
      "routes/index.ts": `
        let text;
        try {
          ({ text } = await import("../part"));
        } catch {
          ${onError}
        }
        export default () => new Response(text());
      `,
      "routes/uses.ts": `
        import { a } from "../lib";
        export default () => new Response("uses " + a);
      `,
    },
    async test(dev) {
      // The server applies an update of a file when a route with it has loaded.
      await dev.fetch("/uses").equals("uses a");
      if (before === null) expect((await dev.fetch("/")).status).toBe(500);
      else await dev.fetch("/").equals(before);
      await dev.write("lib.ts", `export const a = "a"; export const b = "b";`);
      await dev.fetch("/").equals("ab");
    },
  });
}

devTest("server: a route that fails for the link error of an import() is disposed of before each time it runs again", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a";`,
    "part.ts": `
      import { a, b } from "./lib";
      export const text = () => a + b;
    `,
    "routes/index.ts": `
      globalThis.open = (globalThis.open ?? 0) + 1;
      import.meta.hot.dispose(() => { globalThis.open--; });
      const { text } = await import("../part");
      export default () => new Response(text() + " open: " + globalThis.open);
    `,
    "routes/uses.ts": `
      import { a } from "../lib";
      export default () => new Response("uses " + a);
    `,
  },
  async test(dev) {
    await dev.fetch("/uses").equals("uses a");
    for (let i = 0; i < 3; i++) expect((await dev.fetch("/")).status).toBe(500);
    await dev.write("lib.ts", `export const a = "a"; export const b = "b";`);
    await dev.fetch("/").equals("ab open: 1");
  },
});
