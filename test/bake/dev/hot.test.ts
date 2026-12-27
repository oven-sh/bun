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
    // The update runs only `lib.ts`. The next request loads `part.ts` and the route again, and that load fails.
    await dev.patch("lib.ts", { find: "export const b", replace: "export const c" });
    expect((await dev.fetch("/")).status).toBe(500);
    // The terminal names the error as the browser does for a module that does not link.
    await dev.output.waitForLine(
      /SyntaxError.*No matching export in "lib\.ts" for import "b" \(imported by "part\.ts"\)/,
    );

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

// A module stays in the registry of the loader when a save removes the last import of it. The loader does not
// know that, so such a module costs one load of the page, or one run of a route, and no error.
devTest("a hot update that removes an export that only a module without importers names loads the page again", {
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
    // The client fails the test for a page reload that the test does not expect, and for an error.
    await using c = await dev.client("/");
    await c.expectMessage("part helper", "app Apple 3");
    // No loaded module names this export.
    await dev.patch("util.ts", { find: `export const unused = "unused";`, replace: `` });
    await dev.patch("app.ts", { find: `import "./part";`, replace: `` });
    await c.expectMessage("app Apple 2");
    await c.expectReload(async () => {
      await dev.patch("util.ts", { find: `export const helper = "helper";`, replace: `` });
    });
    await c.expectMessage("app Apple 1");
  },
});

devTest("server: a hot update that removes an export that only a module without importers names runs the route again", {
  framework: minimalFramework,
  files: {
    "util.ts": `
      export const a = "Apple";
      export const helper = "helper";
    `,
    "part.ts": `
      import { helper } from "./util";
      export const part = "part " + helper;
    `,
    "routes/index.ts": `
      import { a } from "../util";
      import { part } from "../part";
      globalThis.runs = (globalThis.runs ?? 0) + 1;
      export default () => new Response(a + " " + part + " runs: " + globalThis.runs);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Apple part helper runs: 1");
    await dev.write(
      "routes/index.ts",
      `
        import { a } from "../util";
        globalThis.runs = (globalThis.runs ?? 0) + 1;
        export default () => new Response(a + " runs: " + globalThis.runs);
      `,
    );
    await dev.fetch("/").equals("Apple runs: 2");
    await dev.write("util.ts", `export const a = "Avocado";`);
    await dev.fetch("/").equals("Avocado runs: 3");
    await dev.fetch("/").equals("Avocado runs: 3");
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

// The hot update does not run the route, and the route has not run: the load that is in progress has to fail.
devTest("server: a route that waits for an import when another import of it loses an export fails to load", {
  framework: minimalFramework,
  files: {
    "lib.ts": `
      export const a = "a";
      export const b = "b";
    `,
    "slow.ts": `
      console.log("slow waits");
      await new Promise(resolve => (globalThis.release = resolve));
    `,
    "routes/index.ts": `
      import { a, b } from "../lib";
      import "../slow";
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
    await dev.output.waitForLine(
      new RegExp(RegExp.escape(`No matching export in "lib.ts" for import "b" (imported by "routes/index.ts")`)),
    );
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

// The save of `part.ts` does not load, as when its body throws: the route goes on with the code before the save.
devTest("server: a route above a save that does not link runs again when a later save adds the export", {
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
    await dev.fetch("/").equals("a");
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
    // The stack would have only frames of the loader.
    "app.js": `
      import("./part.js").catch(error => console.log("caught " + error.message + " [" + error.stack + "]"));
      console.log("started");
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("started", `caught No matching export in "lib.js" for import "b" (imported by "part.js") []`);
  },
});

// The loader asks for each import before it checks the names of the next one. Nothing waits for an import that
// still loads when the check throws.
devTest("server: an import that rejects after another import failed to link does not end the server", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a";`,
    "late.ts": `
      await null;
      throw new Error("late rejects");
    `,
    "routes/index.ts": `
      import "../late";
      import { a, missing } from "../lib";
      export default () => new Response(a + missing);
    `,
    "routes/other.ts": `
      export default () => new Response("other");
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.output.waitForLine(
      new RegExp(RegExp.escape(`No matching export in "lib.ts" for import "missing" (imported by "routes/index.ts")`)),
    );
    await dev.fetch("/other").equals("other");
    await dev.fetch("/other").equals("other");
  },
});

// Two saves, one for each file. The page loads again for the first one and shows the error, and again for the second.
for (const [first, second] of [
  ["lib.ts", "app.ts"],
  ["app.ts", "lib.ts"],
] as const) {
  devTest(`a rename of an export and its import in two hot updates, ${first} first, ends without an error`, {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
      "lib.ts": `
        export const b = "Banana";
        import.meta.hot.accept();
      `,
      "app.ts": `
        import { b } from "./lib";
        console.log("app " + b);
        import.meta.hot.accept();
      `,
    },
    async test(dev) {
      const renamed = {
        "lib.ts": `export const c = "Cherry"; import.meta.hot.accept();`,
        "app.ts": `import { c } from "./lib"; console.log("app " + c); import.meta.hot.accept();`,
      };
      await using c = await dev.client("/", { errors: [] });
      await c.expectMessage("app Banana");
      await c.expectReload(async () => {
        await dev.write(first, renamed[first], { errors: null });
      });
      await c.expectErrorOverlay([noExport("lib.ts", first === "lib.ts" ? "b" : "c", "app.ts")]);
      await c.expectReload(async () => {
        await dev.write(second, renamed[second], { errors: null });
      });
      await c.expectErrorOverlay([]);
      await c.expectMessage("app Cherry");
    },
  });
}

// `b.ts` runs first and calls a function of `c.ts`, which reads `a.ts`. The loader declares the modules of the cycle
// before one runs, and it has to declare all of them again after the error.
for (const [fixed, text] of [
  ["f.ts", `export const present = 1; export const missing = "m";`],
  ["e.ts", `import { present } from "./f"; export const x = "e " + present;`],
] as const) {
  devTest(`server: a route in an import cycle loads after a save of ${fixed} lets a module of the cycle link`, {
    framework: minimalFramework,
    files: {
      "a.ts": `
        import { fromB } from "./b";
        import { hoisted } from "./c";
        import { x } from "./e";
        export function viaC() { return hoisted(); }
        export function name() { return "a"; }
        export const value = fromB + " | " + x;
      `,
      "b.ts": `
        import { viaC } from "./a";
        export const fromB = viaC();
      `,
      "c.ts": `
        import { name } from "./a";
        export function hoisted() { return "c sees " + name(); }
      `,
      "e.ts": `
        import { missing } from "./f";
        export const x = "e " + missing;
      `,
      "f.ts": `export const present = 1;`,
      "routes/index.ts": `
        import { value } from "../a";
        export default () => new Response(value);
      `,
    },
    async test(dev) {
      expect((await dev.fetch("/")).status).toBe(500);
      await dev.output.waitForLine(/No matching export in "f\.ts" for import "missing" \(imported by "e\.ts"\)/);
      await dev.write(fixed, text);
      await dev.fetch("/").equals(fixed === "f.ts" ? "c sees a | e m" : "c sees a | e 1");
    },
  });
}

// The update disposes of the module that has the callback, in the same update or in one before.
for (const [when, accepted, saves] of [
  ["that removes an export of the accepted module", "./lib", ["lib.ts"]],
  ["after one that removed an export of another import", "./dep", ["lib.ts", "dep.ts"]],
] as const) {
  devTest(`server: the accept callback of a module does not run for an update ${when}`, {
    framework: minimalFramework,
    files: {
      "lib.ts": `
        export const a = "a";
        export const b = "b";
      `,
      "dep.ts": `export const dep = 1;`,
      "holder.ts": `
        import { a, b } from "./lib";
        import { dep } from "./dep";
        globalThis.open = (globalThis.open ?? 0) + 1;
        export const held = () => a + b + dep + " open: " + globalThis.open;
        import.meta.hot.accept("${accepted}", () => { globalThis.accepted = (globalThis.accepted ?? 0) + 1; });
        import.meta.hot.dispose(() => { globalThis.open--; });
      `,
      "routes/index.ts": `
        import { held } from "../holder";
        export default () => new Response(held());
      `,
      "routes/state.ts": `
        export default () => new Response("open: " + globalThis.open + " accepted: " + (globalThis.accepted ?? 0));
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals("ab1 open: 1");
      await dev.fetch("/state").equals("open: 1 accepted: 0");
      const next = { "lib.ts": `export const a = "a"; export const c = "c";`, "dep.ts": `export const dep = 2;` };
      for (const file of saves) await dev.write(file, next[file]);
      await dev.fetch("/state").equals("open: 0 accepted: 0");
      expect((await dev.fetch("/")).status).toBe(500);
    },
  });
}

// The link error leaves the body of the route, or the route goes on with what its code did about the error. A hot
// update on the server runs only the modules that accept it, so the loader has to make the route run again. The
// update runs `part.ts` if it has it, and the request must not run it once more.
const countRuns = `globalThis.runs = (globalThis.runs ?? 0) + 1;`;
const withExport = `export const a = "a"; export const b = "b";`;
const repairs = {
  "adds the export": [{ "lib.ts": withExport }, "ab", 1],
  "removes the import": [{ "part.ts": `import { a } from "./lib"; ${countRuns} export const text = () => a;` }, "a", 1],
  "adds the export and changes the importer": [
    {
      "lib.ts": withExport,
      "part.ts": `import { a, b } from "./lib"; ${countRuns} export const text = () => a + b + "!";`,
    },
    "ab!",
    1,
  ],
  "adds the export and changes a module above the importer": [
    { "lib.ts": withExport, "mid.ts": `export { text } from "./part"; // saved` },
    "ab",
    1,
  ],
} as const;
for (const [how, load, before] of [
  ["gets the error from await import()", `const { text } = await import("../mid");`, null],
  ["gets the error from require()", `const { text } = require("../mid");`, null],
  [
    "catches the error of import()",
    `let text; try { ({ text } = await import("../mid")); } catch { text = () => "fallback"; }`,
    "fallback",
  ],
] as const) {
  for (const [repair, [files, after, runs]] of Object.entries(repairs)) {
    devTest(`server: a route that ${how} of a module that does not link runs again when a save ${repair}`, {
      framework: minimalFramework,
      files: {
        "lib.ts": `export const a = "a";`,
        "part.ts": `
          import { a, b } from "./lib";
          ${countRuns}
          export const text = () => a + b;
        `,
        "mid.ts": `export { text } from "./part";`,
        "routes/index.ts": `
          globalThis.open = (globalThis.open ?? 0) + 1;
          import.meta.hot.dispose(() => { globalThis.open--; });
          ${load}
          export default () => new Response(text() + " open: " + globalThis.open + " runs: " + (globalThis.runs ?? 0));
        `,
      },
      async test(dev) {
        for (let i = 0; i < 2; i++) {
          if (before === null) expect((await dev.fetch("/")).status).toBe(500);
          else await dev.fetch("/").equals(before + " open: 1 runs: 0");
        }
        {
          await using _ = await dev.batchChanges();
          for (const [file, content] of Object.entries(files)) await dev.write(file, content);
        }
        await dev.fetch("/").equals(`${after} open: 1 runs: ${runs}`);
      },
    });
  }
}

// `mid.ts` has the error of its own `import()`, and the update runs it. The route above it has the error too.
devTest("server: a route runs again when one save adds the export and changes a module that got the error", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a";`,
    "part.ts": `
      import { a, b } from "./lib";
      export const text = () => a + b;
    `,
    "mid.ts": `
      const { text } = await import("./part");
      export { text };
    `,
    "routes/index.ts": `
      const { text } = await import("../mid");
      export default () => new Response(text());
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    {
      await using _ = await dev.batchChanges();
      await dev.write("lib.ts", `export const a = "a"; export const b = "b";`);
      await dev.write("mid.ts", `const { text } = await import("./part"); export { text }; // saved`);
    }
    await dev.fetch("/").equals("ab");
  },
});

// The update runs `pool.ts`, which accepts it, and `pool.ts` does not load. The route has the exports of the run
// that the update disposed of.
for (const [where, importer, poolImports] of [
  ["itself does not link", "pool.ts", `import { a, b } from "./lib"; const text = () => a + b;`],
  ["is above a module that does not link", "part.ts", `import { text } from "./part";`],
] as const) {
  devTest(`server: a route above a module that accepts an update and then ${where} fails to load`, {
    framework: minimalFramework,
    files: {
      "lib.ts": `export const a = "a"; export const b = "b";`,
      "part.ts": `
        import { a, b } from "./lib";
        export const text = () => a + b;
      `,
      "pool.ts": `
        ${poolImports}
        let open = true;
        export const query = () => (open ? "open " : "closed ") + text();
        import.meta.hot.accept();
        import.meta.hot.dispose(() => { open = false; });
      `,
      "routes/index.ts": `
        import { query } from "../pool";
        export default () => new Response(query());
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals("open ab");
      await dev.write("lib.ts", `export const a = "a";`);
      await dev.output.waitForLine(
        new RegExp(
          `No matching export in "lib\\.ts" for import "b" \\(imported by "${importer.replace(".", "\\.")}"\\)`,
        ),
      );
      expect((await dev.fetch("/")).status).toBe(500);
      await dev.write("lib.ts", `export const a = "A"; export const b = "B";`);
      await dev.fetch("/").equals("open AB");
    },
  });
}

// `view.ts` loads while `store.cjs` runs again, and reads `store.cjs` through an ES view of `module.exports`.
devTest("server: a module in a cycle with a CommonJS module that runs again for a request reads the new exports", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a"; export const b = "b";`,
    "part.ts": `
      import { a, b } from "./lib";
      export const text = () => a + b;
    `,
    "store.cjs": `
      exports.read = void 0;
      const view = require("./view.ts");
      const part = require("./part.ts");
      globalThis.stores = (globalThis.stores ?? 0) + 1;
      const run = globalThis.stores;
      exports.read = () => "store " + run + " " + part.text();
      exports.render = () => view.render();
    `,
    "view.ts": `
      import { read } from "./store.cjs";
      export const render = () => "view of " + read();
    `,
    "routes/index.ts": `
      import store from "../store.cjs";
      export default () => new Response(store.render());
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("view of store 1 ab");
    await dev.write("lib.ts", `export const a = "a";`);
    await dev.write("lib.ts", `export const a = "A"; export const b = "B";`);
    await dev.fetch("/").equals("view of store 2 AB");
  },
});

// `app.js` accepts the update, so the loader runs `part.js` and `app.js` again and the page keeps its state.
devTest("a save of a module that did not link is accepted by a module that caught the failed import()", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": `export const a = "Apple";`,
    "part.js": `
      import { a, b } from "./lib.js";
      export const text = a + b;
    `,
    "app.js": `
      import.meta.hot.accept();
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
    // The client fails the test for a page reload.
    await dev.write("part.js", `import { a } from "./lib.js"; export const text = a;`);
    await c.expectMessage("loaded Apple");
  },
});

// `app.js` accepts the update, but `mid.js` has the error of its own `import()` and the update does not run it.
devTest("a save of a module that did not link loads the page again if a module between has the error", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": `export const a = "Apple";`,
    "part.js": `
      import { a, b } from "./lib.js";
      export const text = a + b;
    `,
    "mid.js": `
      const { text } = await import("./part.js");
      export { text };
    `,
    "app.js": `
      import.meta.hot.accept();
      try {
        console.log("loaded " + (await import("./mid.js")).text);
      } catch (error) {
        console.log("caught " + error.message);
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`caught No matching export in "lib.js" for import "b" (imported by "part.js")`);
    await c.expectReload(async () => {
      await dev.write("part.js", `import { a } from "./lib.js"; export const text = a;`);
    });
    await c.expectMessage("loaded Apple");
  },
});

// The second route gets the error that `mid.ts` kept, and the loader does not load `mid.ts` again for it.
devTest("server: each route that got the kept error of a module runs again when a save adds the export", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a";`,
    "part.ts": `
      import { a, b } from "./lib";
      export const text = () => a + b;
    `,
    "mid.ts": `
      const { text } = await import("./part");
      export { text };
    `,
    "routes/index.ts": `
      const { text } = await import("../mid");
      export default () => new Response("index " + text());
    `,
    "routes/other.ts": `
      const { text } = await import("../mid");
      export default () => new Response("other " + text());
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    expect((await dev.fetch("/other")).status).toBe(500);
    await dev.write("lib.ts", `export const a = "a"; export const b = "b";`);
    await dev.fetch("/other").equals("other ab");
    await dev.fetch("/").equals("index ab");
  },
});

// The save of `mid.ts` runs it, and it fails again. `routes/other.ts` still has the error that `mid.ts` kept before.
devTest("server: a route that got the kept error of a module runs again after that module failed once more", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a";`,
    "part.ts": `
      import { a, b } from "./lib";
      export const text = () => a + b;
    `,
    "mid.ts": `
      const { text } = await import("./part");
      export { text };
    `,
    "routes/index.ts": `
      const { text } = await import("../mid");
      export default () => new Response("index " + text());
    `,
    "routes/other.ts": `
      const { text } = await import("../mid");
      export default () => new Response("other " + text());
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    expect((await dev.fetch("/other")).status).toBe(500);
    await dev.write(
      "mid.ts",
      `console.log("mid runs again"); const { text } = await import("./part"); export { text };`,
    );
    await dev.output.waitForLine(/mid runs again/);
    await dev.write("lib.ts", `export const a = "a"; export const b = "b";`);
    await dev.fetch("/other").equals("other ab");
    await dev.fetch("/").equals("index ab");
  },
});

// `routes/other.ts` got the error that `x.ts` kept. It is above no module that accepts, and it must not end the
// search for one: `guard.ts` accepts the update.
devTest("server: a second route that got the kept error of a module does not stop a hot update of that module", {
  framework: minimalFramework,
  files: {
    "x.ts": `
      export const text = () => "x";
      throw new Error("x throws");
    `,
    "mid.ts": `export { text } from "./x";`,
    "guard.ts": `
      import.meta.hot.accept();
      let text = () => "fallback";
      try { ({ text } = await import("./mid")); } catch {}
      export const read = () => text();
    `,
    "routes/index.ts": `
      import { read } from "../guard";
      export default () => new Response(read());
    `,
    "routes/other.ts": `
      import { text } from "../x";
      export default () => new Response(text());
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("fallback");
    expect((await dev.fetch("/other")).status).toBe(500);
    await dev.write("x.ts", `export const text = () => "x";`);
    await dev.fetch("/").equals("x");
  },
});

// `barrel.ts` did not load, so the loader does not know it as a module that forwards the names of `lib.ts`.
devTest(
  "server: a route that fails for an import() of a cycle runs again when a save adds the export to an `export *` source",
  {
    framework: minimalFramework,
    files: {
      "lib.ts": `export const present = 1;`,
      "barrel.ts": `export * from "./lib";`,
      "a.ts": `
      import { fromB } from "./b";
      import { c } from "./c";
      export const name = () => "a";
      export const text = () => fromB() + c;
    `,
      "b.ts": `
      import { name } from "./a";
      export const fromB = () => "b sees " + name();
    `,
      "c.ts": `
      import { missing } from "./barrel";
      export const c = " c " + missing;
    `,
      "routes/index.ts": `
      const { text } = await import("../a");
      export default () => new Response(text());
    `,
    },
    async test(dev) {
      expect((await dev.fetch("/")).status).toBe(500);
      await dev.output.waitForLine(/No matching export in "barrel\.ts" for import "missing" \(imported by "c\.ts"\)/);
      await dev.write("lib.ts", `export const present = 1; export const missing = "m";`);
      await dev.fetch("/").equals("b sees a c m");
    },
  },
);

// `app.js` has an accept callback for `lib.js`. The update calls it and does not run `app.js`, which has the
// fallback for `part.js`.
devTest("a hot update that adds a missing export loads the page again for a module with an accept callback", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": `export const a = "Apple";`,
    "part.js": `
      import { a, b } from "./lib.js";
      export const text = a + b;
    `,
    "app.js": `
      import { a } from "./lib.js";
      import.meta.hot.accept("./lib.js", () => console.log("accepted"));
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

// `lib.js` accepts the update, and `app.js` is in its top-level await. Nothing runs `app.js` again.
devTest("a hot update that removes an export loads the page again for an importer in a top-level await", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": `
      export const a = "Apple";
      export const b = "Banana";
      import.meta.hot.accept();
    `,
    "app.js": `
      import { a, b } from "./lib.js";
      console.log("app waits");
      await new Promise(resolve => (globalThis.release = resolve));
      console.log("app " + a + b);
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", { errors: [] });
    await c.expectMessage("app waits");
    await c.expectReload(async () => {
      await dev.write("lib.js", `export const a = "Apple"; import.meta.hot.accept();`, { errors: null });
    });
    await c.expectErrorOverlay([noExport("lib.js", "b", "app.js")]);
  },
});

// The loader stops at the first import that does not link, so it did not ask for `other.ts` yet.
devTest("server: a route above a module with two imports that do not link runs again after a save for each", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a";`,
    "other.ts": `export const x = "x";`,
    "part.ts": `
      import { a, b } from "./lib";
      import { x, y } from "./other";
      export const text = () => a + b + x + y;
    `,
    "routes/index.ts": `
      const { text } = await import("../part");
      export default () => new Response(text());
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.output.waitForLine(/No matching export in "lib\.ts" for import "b" \(imported by "part\.ts"\)/);
    await dev.write("lib.ts", `export const a = "a"; export const b = "b";`);
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.output.waitForLine(/No matching export in "other\.ts" for import "y" \(imported by "part\.ts"\)/);
    await dev.write("other.ts", `export const x = "x"; export const y = "y";`);
    await dev.fetch("/").equals("abxy");
  },
});

// Code that a compiler made for a re-export defines a getter that cannot be defined again on the same object.
devTest("server: a CommonJS module above an import that did not link for a time runs again with new exports", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a"; export const b = "b";`,
    "part.ts": `
      import { a, b } from "./lib";
      export const text = () => a + b;
    `,
    "compiled.cjs": `
      Object.defineProperty(exports, "text", { enumerable: true, get: function () { return part.text; } });
      const part = require("./part.ts");
    `,
    "routes/index.ts": `
      import { text } from "../compiled.cjs";
      export default () => new Response(text());
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("ab");
    await dev.write("lib.ts", `export const a = "a";`);
    await dev.write("lib.ts", `export const a = "A"; export const b = "B";`);
    await dev.fetch("/").equals("AB");
  },
});

// The dispose callback of a CommonJS module reads what the module exported.
devTest("server: the dispose callback of a CommonJS module that runs again for a request reads its exports", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a"; export const b = "b";`,
    "part.ts": `
      import { a, b } from "./lib";
      export const text = () => a + b;
    `,
    "db.cjs": `
      const part = require("./part.ts");
      globalThis.closed ??= [];
      module.exports = { name: "db" + (globalThis.closed.length + 1), text: () => part.text() };
      import.meta.hot.dispose(() => { globalThis.closed.push(module.exports.name); });
    `,
    "routes/index.ts": `
      import db from "../db.cjs";
      export default () => new Response(db.name + " " + db.text() + " closed: " + globalThis.closed);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("db1 ab closed: ");
    await dev.write("lib.ts", `export const a = "a";`);
    await dev.write("lib.ts", `export const a = "A"; export const b = "B";`);
    await dev.fetch("/").equals("db2 AB closed: db1");
  },
});

// The loader finds `c.ts` when it declares the modules of the cycle, before it gets to `c.ts` itself. A save of
// `c.ts` does not run it then.
devTest("server: a route that fails for an import() of a cycle runs again when a save removes the import", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const present = 1;`,
    "a.ts": `
      import { fromB } from "./b";
      import { c } from "./c";
      export const name = () => "a";
      export const text = () => fromB() + c;
    `,
    "b.ts": `
      import { name } from "./a";
      export const fromB = () => "b sees " + name();
    `,
    "c.ts": `
      import { missing } from "./lib";
      export const c = " c " + missing;
    `,
    "routes/index.ts": `
      const { text } = await import("../a");
      export default () => new Response(text());
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.output.waitForLine(/No matching export in "lib\.ts" for import "missing" \(imported by "c\.ts"\)/);
    await dev.write("c.ts", `export const c = " c";`);
    await dev.fetch("/").equals("b sees a c");
  },
});

devTest("a page that catches a failed import() of a cycle loads again when a save removes the import", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": `export const present = 1;`,
    "a.js": `
      import { fromB } from "./b.js";
      import { c } from "./c.js";
      export const name = () => "a";
      export const text = () => fromB() + c;
    `,
    "b.js": `
      import { name } from "./a.js";
      export const fromB = () => "b sees " + name();
    `,
    "c.js": `
      import { missing } from "./lib.js";
      export const c = " c " + missing;
    `,
    "app.js": `
      try {
        console.log("loaded " + (await import("./a.js")).text());
      } catch (error) {
        console.log("caught " + error.message);
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`caught No matching export in "lib.js" for import "missing" (imported by "c.js")`);
    await c.expectReload(async () => {
      await dev.write("c.js", `export const c = " c";`);
    });
    await c.expectMessage("loaded b sees a c");
  },
});

// `store.ts` does not run for the update: it accepts `lib.ts`. The next request runs it, and `view.ts` has to get
// the exports of that run.
devTest("server: a module with accept callbacks that runs again for a request gives its importers the new exports", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a";`,
    "store.ts": `
      import { a } from "./lib";
      import { render } from "./view";
      globalThis.runs = (globalThis.runs ?? 0) + 1;
      const run = globalThis.runs;
      export const read = () => a + run;
      export const page = () => render();
      import.meta.hot.accept(() => {});
      import.meta.hot.accept("./lib", () => {});
    `,
    "view.ts": `
      import { read } from "./store";
      export const render = () => "view " + read();
    `,
    "routes/index.ts": `
      import { page } from "../store";
      export default () => new Response(page());
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("view a1");
    await dev.write("lib.ts", `export const other = 1;`);
    await dev.write("lib.ts", `export const a = "A";`);
    await dev.fetch("/").equals("view A2");
  },
});

// `widget.js` did not load because `heavy.js` throws, and no name of `util.js` was missing.
devTest("a hot update with a new export does not load the page again for an importer that another import failed", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "util.js": `
      export const a = "Apple";
      console.log("util " + a);
      import.meta.hot.accept();
    `,
    "heavy.js": `throw new Error("heavy throws");`,
    "widget.js": `
      import { a } from "./util.js";
      import "./heavy.js";
      export const text = a;
    `,
    "app.js": `
      import "./util.js";
      import("./widget.js").catch(error => console.log("caught " + error.message));
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("util Apple", "caught heavy throws");
    // The client fails the test for a page reload.
    await dev.write(
      "util.js",
      `export const a = "Avocado"; export const b = 1; console.log("util " + a); import.meta.hot.accept();`,
    );
    await c.expectMessage("util Avocado");
  },
});

devTest("a hot update that adds the export that an import() failed for loads the page again", {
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
    // The import() still fails. The client fails the test for a page reload.
    await dev.patch("lib.js", { find: `"Apple"`, replace: `"Avocado"` });
    await c.expectMessage("lib Avocado");
    await c.expectReload(async () => {
      await dev.patch("lib.js", { find: `"Avocado";`, replace: `"Avocado"; export const b = "Banana";` });
    });
    await c.expectMessage("lib Avocado", "loaded AvocadoBanana");
  },
});

// The update disposes of run 1 of `holder.ts`. The request runs it again before the update gets to the callbacks.
devTest("server: an update does not call the accept callback of a run that it disposed of", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a1";`,
    "broken.ts": `
      import { a, b } from "./lib";
      export const text = a + b;
    `,
    "mark.ts": `
      globalThis.marks = (globalThis.marks ?? 0) + 1;
      console.log("mark runs " + globalThis.marks);
      try { require("./broken"); } catch {}
    `,
    "holder.ts": `
      import "./mark";
      import { a } from "./lib";
      const run = globalThis.marks;
      globalThis.log ??= [];
      import.meta.hot.accept("./lib", () => { globalThis.log.push("accept of run " + run); });
      import.meta.hot.dispose(() => { globalThis.log.push("dispose of run " + run); });
      export const read = () => a + " run " + run;
    `,
    "routes/index.ts": `
      import { read } from "../holder";
      export default () => new Response(read());
    `,
    "routes/release.ts": `
      export default () => (globalThis.releaseLib?.(), Response.json(globalThis.log));
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("a1 run 1");
    expect(await dev.fetch("/release").json()).toEqual([]);
    await dev.write(
      "lib.ts",
      `
        export const a = "a2";
        export const b = "b";
        console.log("lib waits");
        await new Promise(resolve => (globalThis.releaseLib = resolve));
      `,
    );
    await dev.output.waitForLine(/lib waits/);
    expect((await dev.fetch("/")).status).toBe(200);
    await dev.output.waitForLine(/mark runs 2/);
    expect(await dev.fetch("/release").json()).toEqual(["dispose of run 1"]);
    await dev.fetch("/").equals("a2 run 2");
    expect(await dev.fetch("/release").json()).toEqual(["dispose of run 1"]);
  },
});

// `guard.ts` is above `broken.ts`, which links again, and the update also runs `guard.ts` because it accepts `lib.ts`.
devTest("server: a module above an importer that links again keeps the accept callback of the update that runs it", {
  framework: minimalFramework,
  files: {
    "lib.ts": `export const a = "a1";`,
    "broken.ts": `
      import { a, b } from "./lib";
      export const text = a + b;
    `,
    "guard.ts": `
      import { a } from "./lib";
      let text = "fallback";
      try { ({ text } = require("./broken")); } catch {}
      export const read = () => a + " " + text + " accepted: " + (globalThis.accepted ?? 0);
      import.meta.hot.accept(() => { globalThis.accepted = (globalThis.accepted ?? 0) + 1; });
    `,
    // `guard.ts` accepts the update for the route, which does not run again.
    "routes/index.ts": `
      import { read } from "../guard";
      globalThis.routeRuns = (globalThis.routeRuns ?? 0) + 1;
      export default () => new Response(read() + " route runs: " + globalThis.routeRuns);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("a1 fallback accepted: 0 route runs: 1");
    await dev.write("lib.ts", `export const a = "a2"; export const b = "b";`);
    await dev.fetch("/").equals("a2 a2b accepted: 1 route runs: 1");
  },
});

// `bad.ts` did not load, for a name of another file. The update gives it no reason to run anything again.
for (const [edit, next] of [
  ["changes a value", `export const a = "a2"; export const extra = 1;`],
  ["adds an export", `export const a = "a2"; export const extra = 1; export const unused = 1;`],
  ["removes an export that no module imports", `export const a = "a2";`],
] as const) {
  devTest(`server: a hot update that ${edit} runs only the modules that accept it`, {
    framework: minimalFramework,
    files: {
      "lib.ts": `export const a = "a1"; export const extra = 1;`,
      "other.ts": `export const present = 1;`,
      "holder.ts": `
        import { a } from "./lib";
        globalThis.count ??= { holder: 0, self: 0, route: 0, accepted: 0, disposed: 0 };
        globalThis.count.holder++;
        export const read = () => a;
        import.meta.hot.accept("./lib", () => { globalThis.count.accepted++; });
        import.meta.hot.dispose(() => { globalThis.count.disposed++; });
      `,
      "self.ts": `
        import { a } from "./lib";
        globalThis.count.self++;
        export const read = () => a;
        import.meta.hot.accept();
        import.meta.hot.dispose(() => { globalThis.count.disposed++; });
      `,
      "routes/index.ts": `
        import { read } from "../holder";
        import { read as readSelf } from "../self";
        globalThis.count.route++;
        export default () => Response.json({ a: read() + readSelf(), ...globalThis.count });
      `,
      "routes/bad.ts": `
        import { a } from "../lib";
        import { missing } from "../other";
        export default () => new Response(a + missing);
      `,
    },
    async test(dev) {
      const count = { holder: 1, self: 1, route: 1, accepted: 0, disposed: 0 };
      expect(await dev.fetch("/").json()).toEqual({ a: "a1a1", ...count });
      expect((await dev.fetch("/bad")).status).toBe(500);
      await dev.write("lib.ts", next);
      expect(await dev.fetch("/").json()).toEqual({ a: "a2a2", ...count, self: 2, accepted: 1, disposed: 1 });
    },
  });
}

// A promise that nothing handles ends the process of the server. The error leaves the `import()` expression there.
for (const [why, warmup] of [
  ["throws", `throw new Error("warmup throws");`],
  ["does not link", `import { a, b } from "./lib"; export const text = a + b;`],
] as const) {
  devTest(`server: an import() that nothing handles, of a module that ${why}, fails the route and not the server`, {
    framework: minimalFramework,
    files: {
      "lib.ts": `export const a = "a";`,
      "warmup.ts": warmup,
      "routes/index.ts": `
        import("../warmup");
        export default () => new Response("index");
      `,
      "routes/other.ts": `export default () => new Response("other");`,
    },
    async test(dev) {
      expect((await dev.fetch("/")).status).toBe(500);
      await dev.fetch("/other").equals("other");
    },
  });
}

devTest("import() of a module that throws gives a promise that rejects", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "throws.js": `throw new Error("throws at load");`,
    "app.js": `
      import("./throws.js").catch(error => console.log("caught " + error.message));
      console.log("started");
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("started", "caught throws at load");
  },
});

devTest("server: an import that rejects after another import threw does not end the server", {
  framework: minimalFramework,
  files: {
    "late.ts": `
      await null;
      throw new Error("late rejects");
    `,
    "throws.ts": `throw new Error("throws at load");`,
    "routes/index.ts": `
      import "../late";
      import "../throws";
      export default () => new Response("loaded");
    `,
    "routes/other.ts": `
      export default () => new Response("other");
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.fetch("/other").equals("other");
    await dev.fetch("/other").equals("other");
  },
});
