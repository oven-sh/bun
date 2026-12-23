// Hot tests ensure that the `import.meta.hot` interface is functional
import type { ServerWebSocket } from "bun";
import { expect } from "bun:test";
import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import { casesAtOnce, devTest, emptyHtmlFile, minimalFramework, type Client, type Dev } from "../bake-harness";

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

type HmrFate = "relay" | "mute" | "drop" | "refuse" | "mismatch";
type ProxiedHmrSocket = ServerWebSocket<{ index: number; fate: HmrFate; upstream?: WebSocket }>;

/**
 * A proxy between a page and the dev server. `fates` says what happens to each HMR socket that the page opens:
 * - "relay": the frames go to the dev server and back
 * - "mute": the socket opens and gets no frame
 * - "drop": the socket opens and then closes, with no frame
 * - "refuse": the upgrade request gets a 503
 * - "mismatch": the socket opens and gets the version frame of another dev server
 * Every other request goes to the dev server.
 */
function proxyHmrSockets(dev: Dev, fates: HmrFate[]) {
  const sockets = fates.map(() => Promise.withResolvers<ProxiedHmrSocket | undefined>());
  const pageSentFrame = Promise.withResolvers<void>();
  // A case does not wait for every one of these. All of them reject when the page exits, and when the dev server
  // closes a socket that the proxy relays.
  const signals = [...sockets, pageSentFrame];
  for (const { promise } of signals) promise.catch(() => {});
  const fail = (error: Error) => {
    for (const { reject } of signals) reject(error);
  };
  let upgrades = 0;
  const server = Bun.serve<ProxiedHmrSocket["data"]>({
    port: 0,
    fetch(req, server) {
      const { pathname, search } = new URL(req.url);
      if (pathname !== "/_bun/hmr") return fetch(dev.baseUrl + pathname + search);
      const index = upgrades++;
      const fate = fates[index] ?? "refuse";
      if (fate !== "refuse" && server.upgrade(req, { data: { index, fate } })) return;
      sockets[index]?.resolve(undefined);
      return new Response(null, { status: 503 });
    },
    websocket: {
      open(ws) {
        const { fate } = ws.data;
        if (fate === "relay") {
          const upstream = (ws.data.upstream = new WebSocket(dev.baseUrl + "/_bun/hmr"));
          upstream.binaryType = "arraybuffer";
          upstream.onmessage = event => ws.send(event.data);
          upstream.onclose = event => {
            // The `close` handler below takes `upstream` away first, so the page did not start this close.
            if (ws.data.upstream !== upstream) return;
            fail(new Error(`The dev server closed HMR socket ${ws.data.index + 1} of the page (code ${event.code}).`));
            ws.close();
          };
        } else if (fate === "drop") {
          ws.close();
        } else if (fate === "mismatch") {
          // `MessageId.version`, then 16 bytes that are not the key of this dev server.
          ws.send(Buffer.from("Vanother-dev-key!"));
        }
        sockets[ws.data.index].resolve(ws);
      },
      message(ws, message) {
        ws.data.upstream?.send(message);
        pageSentFrame.resolve();
      },
      close(ws) {
        const { upstream } = ws.data;
        ws.data.upstream = undefined;
        upstream?.close();
      },
    },
  });
  return {
    /** Opens the page through the proxy. */
    async client(options?: Parameters<Dev["client"]>[1]) {
      const client = await dev.client(server.url.href, options);
      client.once("exit", () => fail(new Error("The page exited.")));
      return client;
    },
    /** Resolves when the proxy has dealt with HMR socket `n` of the page, counted from 1. */
    socket: (n: number) => sockets[n - 1].promise,
    /** Resolves when the page has sent a frame, which it does once it has its first version frame. */
    pageSentFrame: pageSentFrame.promise,
    [Symbol.asyncDispose]: () => server.stop(true),
  };
}

/** The page waits 1 second before it reconnects. Here it does not wait. */
function reconnectAtOnce(c: Client) {
  return c.js`
    const realSetTimeout = window.setTimeout;
    window.setTimeout = (callback, delay, ...rest) =>
      realSetTimeout.call(window, callback, delay === 1000 ? 0 : delay, ...rest);
  `;
}

/**
 * Firefox closes the sockets of a page when a reload starts, and the page runs until the new one is there.
 * In place of a reload, the page prints "reload", closes its newest socket and prints "closed".
 */
function reloadLikeFirefox(c: Client) {
  return c.js`
    const RealWebSocket = WebSocket;
    let newest;
    window.WebSocket = class extends RealWebSocket {
      constructor(url) {
        super(url);
        newest = this;
      }
    };
    location.reload = () => {
      console.log("reload");
      newest.addEventListener("close", () => console.log("closed"));
      newest.close();
    };
  `;
}

const pageThatReportsItsSocket = {
  "index.html": emptyHtmlFile({
    scripts: ["index.ts"],
  }),
  "index.ts": `
    let lost = false;
    import.meta.hot.on("bun:ws:disconnect", () => {
      lost = true;
      console.log("disconnect");
    });
    // The first socket can open before this module runs. The page reports each later one.
    import.meta.hot.on("bun:ws:connect", () => lost && console.log("connect"));
    console.log("loaded");
  `,
};

devTest("the HMR socket reconnects each time it closes", {
  files: pageThatReportsItsSocket,
  async test(dev) {
    await using proxy = proxyHmrSockets(dev, ["mute", "relay", "refuse", "drop", "relay"]);
    await using c = await proxy.client();
    await c.expectMessage("loaded");
    await reconnectAtOnce(c);
    await reloadLikeFirefox(c);
    // After an attempt that fails, the page tries again when the window gets focus.
    await c.js`
      const addEventListener = window.addEventListener;
      window.addEventListener = function (type, ...rest) {
        addEventListener.call(this, type, ...rest);
        if (type === "focus") console.log("waits for focus");
      };
    `;

    // Socket 1 gave the page no frame. Socket 2 gives it its first version frame, so the page keeps socket 2.
    (await proxy.socket(1))!.close();
    await c.expectMessage("disconnect", "connect");
    await proxy.pageSentFrame;

    // The page has to see socket 2 close. Socket 3 is refused: it never opened, so that is not one more disconnect.
    (await proxy.socket(2))!.close();
    await c.expectMessage("disconnect", "waits for focus");
    await c.js`window.dispatchEvent(new Event("focus"))`;

    // Socket 4 opens and closes before a version frame. Socket 5 has one, so the page reloads.
    // The close that follows the reload starts nothing.
    await c.expectMessage("connect", "disconnect", "connect", "reload", "closed");
  },
});
devTest("a version mismatch on a reconnected HMR socket reloads the page once", {
  files: pageThatReportsItsSocket,
  async test(dev) {
    await using proxy = proxyHmrSockets(dev, ["relay", "mismatch"]);
    await using c = await proxy.client();
    await c.expectMessage("loaded");
    await reconnectAtOnce(c);
    await reloadLikeFirefox(c);
    // The harness ends a page that prints an error.
    await c.js`console.error = message => console.log(message)`;

    await proxy.pageSentFrame;
    (await proxy.socket(1))!.close();
    await c.expectMessage("disconnect", "connect", "Version mismatch, hard-reloading", "reload", "closed");
  },
});
devTest("the HMR socket of a build error page reconnects each time it closes", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import "./missing";
    `,
  },
  async test(dev) {
    await using proxy = proxyHmrSockets(dev, ["mute", "relay", "relay"]);
    await using c = await proxy.client({
      errors: [`index.ts:1:8: error: Could not resolve: "./missing"`],
    });
    await reconnectAtOnce(c);
    await reloadLikeFirefox(c);
    // This page has no `bun:ws:disconnect` event. It warns when it starts to reconnect.
    const reconnecting = "[Bun] Hot-module-reloading socket disconnected, reconnecting...";
    await c.js`console.warn = message => console.log(message)`;

    // Socket 1 gave the page no frame. Socket 2 gives it its first version frame, so the page keeps socket 2.
    (await proxy.socket(1))!.close();
    await c.expectMessage(reconnecting);
    await proxy.pageSentFrame;

    // The page has to see socket 2 close. Socket 3 has a version frame, so the page reloads.
    (await proxy.socket(2))!.close();
    await c.expectMessage(reconnecting, "reload", "closed");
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
