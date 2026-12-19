// Bundle tests are tests concerning bundling bugs that only occur in DevServer.
import { expect } from "bun:test";
import { MAX_PATH_BYTES } from "harness";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { Client, Dev, devTest, emptyHtmlFile, minimalFramework } from "../bake-harness";

devTest("import identifier doesnt get renamed", {
  framework: minimalFramework,
  files: {
    "db.ts": `export const abc = "123";`,
    "routes/index.ts": `
      import { abc } from '../db';
      export default function (req, meta) {
        let v1 = "";
        const v2 = v1
          ? abc.toFixed(2)
          : abc.toString();
        return new Response('Hello, ' + v2 + '!');
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Hello, 123!");
    await dev.write("db.ts", `export const abc = "456";`);
    await dev.fetch("/").equals("Hello, 456!");
    await dev.patch("routes/index.ts", {
      find: "Hello",
      replace: "Bun",
    });
    await dev.fetch("/").equals("Bun, 456!");
  },
});
devTest("symbol collision with import identifier", {
  framework: minimalFramework,
  files: {
    "db.ts": `export const abc = "123";`,
    "routes/index.ts": `
      let import_db = 987;
      import { abc } from '../db';
      export default function (req, meta) {
        let v1 = "";
        const v2 = v1
          ? abc.toFixed(2)
          : abc.toString();
        return new Response('Hello, ' + v2 + ', ' + import_db + '!');
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Hello, 123, 987!");
    await dev.write("db.ts", `export const abc = "456";`);
    await dev.fetch("/").equals("Hello, 456, 987!");
  },
});
devTest('uses "development" condition', {
  framework: minimalFramework,
  files: {
    "node_modules/example/package.json": JSON.stringify({
      name: "example",
      version: "1.0.0",
      exports: {
        ".": {
          development: "./development.js",
          default: "./production.js",
        },
      },
    }),
    "node_modules/example/development.js": `export default "development";`,
    "node_modules/example/production.js": `export default "production";`,
    "routes/index.ts": `
      import environment from 'example';
      export default function (req, meta) {
        return new Response('Environment: ' + environment);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Environment: development");
  },
});
devTest('a module that "browser" disables is empty, and a query is ignored', {
  files: {
    "index.html": emptyHtmlFile({ styles: [], scripts: ["index.ts"] }),
    "package.json": `{ "browser": { "./node.ts": false, "ws": false } }`,
    "node.ts": `invalid syntax`,
    "a.ts": `export default 1;`,
    "index.ts": `
      import node, { name } from "./node";
      import a from "./a.ts?v=1";
      console.log(JSON.stringify([node, name, require("ws")(), a]));
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("[{},null,{},1]");
    await dev.write("a.ts", `export default 2;`);
    await c.expectMessage("[{},null,{},2]");
    await dev.patch("index.ts", { find: ", a]", replace: ", -a]" });
    await c.expectMessage("[{},null,{},-2]");
  },
});
devTest('a module that "browser" disables is not part of a hot update', {
  files: {
    "index.html": emptyHtmlFile({ styles: [], scripts: ["index.ts"] }),
    "package.json": `{ "browser": { "ws": false } }`,
    "index.ts": `import { a } from "ws"; import "./accepts"; globalThis.a = a;`,
    "accepts.ts": `import { a } from "ws"; console.log("one " + a); import.meta.hot.accept();`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("one undefined");
    await dev.patch("accepts.ts", { find: "one", replace: "two" });
    await c.expectMessage("two undefined");

    const [, script] = (await dev.fetch("/").text()).match(/src="([^"]+\.js)"/)!;
    await dev.fetch(script).text();
    const { sources } = await dev.fetch(script + ".map").json();
    expect(sources).toContain("bun:///(disabled):ws");
  },
});
devTest("a suffix that would make a second module of a file is an error", {
  files: {
    "index.html": emptyHtmlFile({ styles: [], scripts: ["index.ts"] }),
    "a.svg": `<svg />`,
    "index.ts": `
      import url from "./a.svg?v=1";
      import raw from "./a.svg?raw";
      import icon from "./a.svg#icon";
      console.log(url, raw, icon);
    `,
  },
  async test(dev) {
    await using _ = await dev.client("/", {
      errors: [
        `index.ts:2:17: error: Could not resolve: "./a.svg?raw"`,
        `index.ts:3:18: error: Could not resolve: "./a.svg#icon"`,
      ],
    });
  },
});
devTest("importing a file before it is created", {
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { abc } from './second';
      console.log('value: ' + abc);
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", {
      errors: [`index.ts:1:21: error: Could not resolve: "./second"`],
    });

    await c.expectReload(async () => {
      await dev.write("second.ts", `export const abc = "456";`);
    });

    await c.expectMessage("value: 456");
  },
});
for (const [name, load] of Object.entries({
  "a built-in module": `try { require("worker_threads"); } catch {}`,
  "a package that Bun replaces": `import("ws").catch(() => {});`,
  "a package for the server": `try { require("for-node"); } catch {}`,
  "a package for import": `try { require("for-import"); } catch {}`,
})) {
  devTest(`a file with an optional import of ${name} is not part of the update of another file`, {
    files: {
      "index.html": emptyHtmlFile({ styles: [], scripts: ["index.ts"] }),
      "index.ts": `import "optional"; import "./accepts";`,
      "accepts.ts": `console.log("one"); import.meta.hot.accept();`,
      "node_modules/optional/index.js": `${load} console.log("optional");`,
      "node_modules/for-node/package.json": `{ "name": "for-node", "exports": { "node": "./index.js" } }`,
      "node_modules/for-node/index.js": "",
      "node_modules/for-import/package.json": `{ "name": "for-import", "exports": { "import": "./index.js" } }`,
      "node_modules/for-import/index.js": "",
    },
    async test(dev) {
      await using c = await dev.client("/", { storeHotChunks: true });
      await c.expectMessage("optional", "one");
      await dev.patch("accepts.ts", { find: "one", replace: "two" });
      expect(await c.getMostRecentHmrChunk()).not.toContain("node_modules/optional");
      await c.expectMessage("two");
    },
  });
}
devTest("a package for the browser is found once it is installed", {
  files: {
    "index.html": emptyHtmlFile({ styles: [], scripts: ["index.ts"] }),
    "index.ts": `import "for-browser";`,
    "node_modules/.keep": "",
    "staged/package.json": `{ "name": "for-browser", "exports": { "browser": "./index.js" } }`,
    "staged/index.js": `console.log("installed");`,
  },
  async test(dev) {
    await using c = await dev.client("/", {
      errors: [`index.ts:1:8: error: Could not resolve: "for-browser". Maybe you need to "bun install"?`],
    });
    await c.expectReload(async () => {
      await using _batch = await dev.batchChanges();
      fs.renameSync(dev.join("staged"), dev.join("node_modules/for-browser"));
    });
    await c.expectMessage("installed");
  },
});
devTest("a linked package gets its first dependency", {
  files: {
    "index.html": emptyHtmlFile({ styles: [], scripts: ["index.ts"] }),
    "index.ts": `import "@app/utils";`,
    // In a scope, which the server has not listed yet when the link is made.
    "node_modules/@app/.keep": "",
    "packages/utils/package.json": `{ "name": "@app/utils", "exports": "./src/lib/index.ts" }`,
    "packages/utils/src/lib/index.ts": `export {};`,
  },
  async test(dev) {
    fs.symlinkSync(dev.join("packages/utils"), dev.join("node_modules/@app/utils"), "junction");
    expect((await dev.fetch("/")).status).toBe(200);

    dev.mkdir("packages/utils/node_modules/dep");
    fs.writeFileSync(dev.join("packages/utils/node_modules/dep/index.js"), `console.log("from dep");`);
    await dev.write("packages/utils/src/lib/index.ts", `import "dep";`);

    const page = await dev.fetch("/");
    expect(page.status).toBe(200);
    const script = (await page.text()).match(/src="([^"]+\.js)"/)![1];
    await dev.fetch(script).expect.toInclude("from dep");
  },
});
// After a failed resolution, the dev server evicts the specifier's path and its parent from the
// resolver's directory cache. Here one of those two paths ends in a slash.
devTest("recovers from an unresolved import of a path that ends in a slash", {
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { abc } from './second/';
      console.log('value: ' + abc);
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", {
      errors: [`index.ts:1:21: error: Could not resolve: "./second/"`],
    });

    for (const specifier of [
      dev.join("second") + path.sep,
      // This path's parent is `<root>/`.
      dev.rootDir + path.sep + path.sep + "second",
    ]) {
      await dev.write("index.ts", `import ${JSON.stringify(specifier)};`, {
        errors: [`index.ts:1:8: error: Could not resolve: "${specifier}"`],
      });
    }

    await c.expectReload(async () => {
      await dev.write("index.ts", `console.log('value: ' + 789);`);
    });
    await c.expectMessage("value: 789");
  },
});
devTest("default export same-scope handling", {
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import.meta.hot.accept();
      await import("./fixture1.ts"); 
      console.log((new ((await import("./fixture2.ts")).default)).a); 
      await import("./fixture3.ts"); 
      console.log((new ((await import("./fixture4.ts")).default)).result); 
      console.log((await import("./fixture5.ts")).default);
      console.log((await import("./fixture6.ts")).default);
      console.log((await import("./fixture7.ts")).default());
      console.log((await import("./fixture8.ts")).default());
      console.log((await import("./fixture9.ts")).default(false));
    `,
    "fixture1.ts": `
      const sideEffect = () => "a";
      export default class A {
        [sideEffect()] = "ONE";
      }
      console.log(new A().a);
    `,
    "fixture2.ts": `
      const sideEffect = () => "a";
      export default class A {
        [sideEffect()] = "TWO";
      }
    `,
    "fixture3.ts": `
      export default class A {
        result = "THREE"
      }
      console.log(new A().result);
    `,
    "fixture4.ts": `
      import.meta.hot.accept();
      export default class MOVE {
        result = "FOUR"
      }
    `,
    "fixture5.ts": `
      const default_export = "FIVE";
      export default default_export;
    `,
    "fixture6.ts": `
      const default_export = "S";
      function sideEffect() {
        return default_export + "EVEN";
      }
      export default sideEffect();
      console.log(default_export + "IX");
    `,
    "fixture7.ts": `
      export default function() { return "EIGHT" };
    `,
    "fixture8.ts": `
      import.meta.hot.accept();
      export default function MOVE() { return "NINE" };
    `,
    "fixture9.ts": `
      export default function named(flag = true) { return flag ? "TEN" : "ELEVEN" };
      console.log(named());
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", { storeHotChunks: true });
    c.expectMessage(
      //
      "ONE",
      "TWO",
      "THREE",
      "FOUR",
      "FIVE",
      "SIX",
      "SEVEN",
      "EIGHT",
      "NINE",
      "TEN",
      "ELEVEN",
    );

    const filesExpectingMove = Object.entries(dev.options.files)
      .filter(([, content]) => content.includes("MOVE"))
      .map(([path]) => path);
    for (const file of filesExpectingMove) {
      await dev.writeNoChanges(file);
      const chunk = await c.getMostRecentHmrChunk();
      // A module with a body stores the class where the statement is: `namespace.default = class MOVE`.
      expect(chunk).toMatch(/default\s*[:=]\s*(function|class)\s*MOVE/);
    }

    await dev.writeNoChanges("fixture7.ts");
    const chunk = await c.getMostRecentHmrChunk();
    expect(chunk).toMatch(/default:\s*function/);

    // Since fixture7.ts is not marked as accepting, it will bubble the update
    // to `index.ts`, re-evaluate it and some of the dependencies.
    c.expectMessage("TWO", "FOUR", "FIVE", "SEVEN", "EIGHT", "NINE", "ELEVEN");
  },
});
// An anonymous `export default class` that cannot be moved into the exports
// object (it has an `extends` clause, a static block, or a computed key) has to
// stay a class statement, which needs a name. It used to crash the dev server
// with `called Option::unwrap() on a None value` while visiting the file.
devTest("anonymous export default class that must stay a statement", {
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import.meta.hot.accept();
      import { Base } from "./base";
      import Derived from "./derived";
      import StaticBlock from "./static-block";
      import ComputedKey from "./computed-key";
      console.log("extends: " + (new Derived() instanceof Base) + " " + new Derived().tag);
      console.log("static block: " + StaticBlock.initialized);
      console.log("computed key: " + new ComputedKey().computed);
    `,
    "base.ts": `
      export class Base {
        tag = "base";
      }
    `,
    "derived.ts": `
      import { Base } from "./base";
      export default class extends Base {
        tag = "derived";
      }
    `,
    "static-block.ts": `
      export default class {
        static initialized = false;
        static {
          this.initialized = true;
        }
      }
    `,
    "computed-key.ts": `
      const key = "computed";
      export default class {
        [key] = "value";
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("extends: true derived", "static block: true", "computed key: value");

    await dev.patch("derived.ts", { find: '"derived"', replace: '"updated"' });
    await c.expectMessage("extends: true updated", "static block: true", "computed key: value");
  },
});
devTest("directory cache bust case #17576", {
  files: {
    "web/index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "web/index.ts": `
      console.log(123);
      import.meta.hot.accept();
    `,
  },
  mainDir: "server",
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(123);
    await c.expectNoWebSocketActivity(async () => {
      await dev.write(
        "web/Test.ts",
        `
          export const abc = 456;
        `,
      );
    });
    await dev.write(
      "web/index.ts",
      `
        import { abc } from "./Test.ts";
        console.log(abc);
      `,
    );
    await c.expectMessage(456);
  },
});
devTest("deleting imported file shows error then recovers", {
  skip: [
    "win32", // unlinkSync is having weird behavior
  ],
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { value } from "./other";
      console.log(value);
    `,
    "other.ts": `
      export const value = 123;
    `,
    "unrelated.ts": `
      export const value = 123;
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(123);
    await dev.delete("other.ts", {
      errors: ['index.ts:1:23: error: Could not resolve: "./other"'],
    });
    await c.expectReload(async () => {
      await dev.write(
        "other.ts",
        `
          export const value = 456;
        `,
      );
    });
    await c.expectMessage(456);
    await c.expectNoWebSocketActivity(async () => {
      await dev.delete("unrelated.ts");
    });
  },
});
devTest('a "use client" module exports a decorated class as its default', {
  framework: minimalFramework,
  files: {
    "replace.js": `export const replace = Class => class extends Class { static replaced = true; };`,
    "named.js": `
      "use client";
      import { replace } from "./replace";
      @replace export default class Named {}
    `,
    "anonymous.js": `
      "use client";
      import { replace } from "./replace";
      export default @replace class {}
    `,
    "routes/index.ts": `
      import named from "../named";
      import anonymous from "../anonymous";
      export default () => new Response([named.value.replaced, anonymous.value.replaced].join());
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("true,true");
  },
});
// Without a separate SSR graph, the server bundle keeps a "use client" module
// and the parser wraps its exported values in `registerClientReference(value,
// file, name)`. The parser chose `file` by the JSX development flag. A
// `@jsxRuntime react-jsx` pragma turns that flag off for one file, and the
// parser then aborted the process in a branch that was written for production
// builds.
devTest('a "use client" module with a @jsxRuntime pragma keeps its client references', {
  framework: minimalFramework,
  files: {
    "components/Button.ts": `
      "use client";
      export function Button() {}
      export const label = "label";
      export default class Panel {}
    `,
    "routes/index.ts": `
      import Panel, { Button, label } from '../components/Button';
      export default function (req, meta) {
        return Response.json(
          [Panel, Button, label].map(ref => ({ file: ref.file.replaceAll("\\\\", "/"), uid: ref.uid })),
        );
      }
    `,
  },
  async test(dev) {
    const references = [
      { file: "components/Button.ts", uid: "default" },
      { file: "components/Button.ts", uid: "Button" },
      { file: "components/Button.ts", uid: "label" },
    ];
    await dev.fetch("/").equals(references);

    await dev.write(
      "components/Button.ts",
      `
        "use client";
        /** @jsxRuntime react-jsx */
        export function Button() {}
        export const label = "label";
        export default class Panel {}
      `,
    );
    await dev.fetch("/").equals(references);
  },
});
for (const count of [4, 9]) {
  const ids = Array.from({ length: count }, (_, i) => i);
  devTest(`a page that imports ${count} "use client" modules`, {
    framework: minimalFramework,
    files: {
      ...Object.fromEntries(ids.map(i => [`components/c${i}.ts`, `"use client";\nexport default function C${i}() {}`])),
      "routes/index.ts": `
        ${ids.map(i => `import c${i} from "../components/c${i}";`).join("\n")}
        export default function () {
          return Response.json([${ids.map(i => `c${i}`).join(", ")}].map(ref => ref.file.replaceAll("\\\\", "/")));
        }
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals(ids.map(i => `components/c${i}.ts`));
    },
  });
}
devTest("repairing a missing import in a framework without server components", {
  framework: { fileSystemRouterTypes: minimalFramework.fileSystemRouterTypes },
  files: {
    "routes/index.ts": `
      import "./does-not-exist";
      export default function () {
        return new Response("index");
      }
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.write(
      "routes/index.ts",
      `
        export default function () {
          return new Response("index");
        }
      `,
    );
    await dev.fetch("/").equals("index");
  },
});
// A `"use client"` module is replaced on the server by a client reference
// proxy, which the transform in `AstBuilder` generates. The dev server makes
// the namespace object of a module before the body of the module runs, so the
// body has to store each reference in it.
devTest("the server reads the namespace of a client reference proxy after an update", {
  // separateSSRGraph puts the proxy in the server graph, where an update
  // loads it again.
  framework: {
    ...minimalFramework,
    serverComponents: {
      ...minimalFramework.serverComponents!,
      separateSSRGraph: true,
    },
  },
  files: {
    "routes/index.ts": `
      import * as Comp from '../components/Comp';
      export default function (req, meta) {
        return new Response(
          'keys: ' + Object.keys(Comp).sort().join(',') +
          ' | value: ' + typeof Comp.marker.value +
          ' | uid: ' + Comp.marker.uid,
        );
      }
    `,
    "components/Comp.ts": `
      "use client";
      export const marker = "one";
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("keys: marker | value: function | uid: marker");
    await dev.write(
      "components/Comp.ts",
      `
        "use client";
        export const marker = "two";
      `,
    );
    await dev.fetch("/").equals("keys: marker | value: function | uid: marker");
  },
});
// Demoting a client component boundary deletes the file from the client graph, along with its directory watches.
devTest("removing 'use client' from a component with a pending resolution failure", {
  // separateSSRGraph is required so the "use client" file is parsed with the
  // browser target; otherwise the resolution failure is attributed to the
  // server graph.
  framework: {
    ...minimalFramework,
    serverComponents: {
      ...minimalFramework.serverComponents!,
      separateSSRGraph: true,
    },
  },
  files: {
    "routes/index.ts": `
      import * as Comp from '../components/Comp';
      import '../components/Sibling';
      export default function (req, meta) {
        return new Response('page: ' + (typeof Comp.marker));
      }
    `,
    "components/Comp.ts": `
      "use client";
      export const marker = "initial";
    `,
    // Sibling.ts keeps a second, stable client-graph Dep on the
    // components/ directory watch so the watch survives after the
    // Comp.ts-owned Dep is cleaned up.
    "components/Sibling.ts": `
      "use client";
      import './sibling-missing';
      export const sibling = 1;
    `,
  },
  async test(dev) {
    // Initial bundle: Comp.ts compiles cleanly as a client-component
    // boundary, so the server graph records is_client_component_boundary
    // and the client graph owns the key string for Comp.ts. Sibling.ts
    // fails to resolve './sibling-missing' under the browser target,
    // leaving a client-graph Dep on the components/ directory watch.
    await dev.fetch("/");

    // Re-bundle Comp.ts with a failing import while it is still a CCB.
    // With separateSSRGraph the re-parse runs under the browser target,
    // so trackResolutionFailure inserts a second Dep whose
    // source_file is Comp.ts in the client graph.
    await dev.write(
      "components/Comp.ts",
      `
        "use client";
        import { value } from './missing';
        export const marker = value;
      `,
      { errors: null },
    );

    // Drop the directive and the failing import so the server parse
    // succeeds. The server graph now sees scb=false with
    // was_ccb=true and calls disconnect_and_delete_client_file, which
    // removes the Comp.ts Dep.
    await dev.write(
      "components/Comp.ts",
      `
        export const marker = "no-client";
      `,
      { errors: null },
    );

    // Create the previously-missing file. The components/ directory watch
    // is still alive (Sibling's Dep), so HotReloadEvent.processFileList
    // walks every Dep for components/.
    await dev.write("components/missing.ts", `export const value = "ok";`, { errors: null });

    // The server must still be alive and responding.
    const res = await dev.fetch("/");
    expect(res).toBeInstanceOf(Response);
  },
});
// The bundler has no transform for a module that starts with "use server".
// Bundling one used to abort the process from a bundler thread (the parser
// panics on `registerServerReference`), so saving a server-action file took
// down every route.
const useServerError = (file: string) => `${file}:1:1: error: "use server" is not supported yet`;
devTest('saving a "use server" module is a build error', {
  framework: minimalFramework,
  files: {
    "actions.ts": `
      export async function save() {
        return "saved";
      }
    `,
    "routes/index.ts": `
      import { save } from '../actions';
      export default async function (req, meta) {
        return new Response('Hello, ' + (await save()) + '!');
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Hello, saved!");

    await dev.write(
      "actions.ts",
      `
        "use server";
        export async function save() {
          return "saved";
        }
      `,
    );
    {
      await using c = await dev.client("/", { errors: [useServerError("actions.ts")] });
    }

    await dev.write(
      "actions.ts",
      `
        export async function save() {
          return "saved again";
        }
      `,
    );
    await dev.fetch("/").equals("Hello, saved again!");
  },
});
devTest('a "use server" module that exists at startup is a build error', {
  framework: minimalFramework,
  files: {
    "actions.ts": `
      "use server";
      export async function save() {
        return "saved";
      }
    `,
    "routes/index.ts": `
      import { save } from '../actions';
      export default async function (req, meta) {
        return new Response('Hello, ' + (await save()) + '!');
      }
    `,
    "routes/other.ts": `
      export default function (req, meta) {
        return new Response('other');
      }
    `,
  },
  async test(dev) {
    {
      await using c = await dev.client("/", { errors: [useServerError("actions.ts")] });
    }
    // A route that does not import the module still works.
    await dev.fetch("/other").equals("other");
  },
});
// With a separate SSR graph, a "use server" module with nothing to wrap got
// past the parser and aborted on the bundler's main thread instead.
devTest('a "use server" module with no exports is a build error', {
  framework: {
    ...minimalFramework,
    serverComponents: {
      ...minimalFramework.serverComponents!,
      separateSSRGraph: true,
    },
  },
  files: {
    "setup.ts": `
      "use server";
      globalThis.didSetup = true;
    `,
    "routes/index.ts": `
      import '../setup';
      export default function (req, meta) {
        return new Response('setup: ' + globalThis.didSetup);
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", { errors: [useServerError("setup.ts")] });
  },
});
// The browser graph and the SSR graph bundle what a client component imports.
// Neither has the stubs that would call the server in place of the module.
devTest('a "use server" module imported by a client component is a build error', {
  framework: {
    ...minimalFramework,
    serverComponents: {
      ...minimalFramework.serverComponents!,
      separateSSRGraph: true,
    },
  },
  files: {
    "actions.ts": `
      "use server";
      export async function save() {
        return "saved";
      }
    `,
    "components/Comp.ts": `
      "use client";
      import { save } from '../actions';
      export function Button() {
        return save;
      }
    `,
    "routes/index.ts": `
      import * as Comp from '../components/Comp';
      export default function (req, meta) {
        return new Response('page: ' + (typeof Comp.Button));
      }
    `,
  },
  async test(dev) {
    {
      // One entry for each graph that bundles the module.
      await using c = await dev.client("/", {
        errors: [useServerError("actions.ts"), useServerError("actions.ts")],
      });
    }

    await dev.write(
      "actions.ts",
      `
        export async function save() {
          return "saved";
        }
      `,
    );
    await dev.fetch("/").equals("page: object");
  },
});
// Every loader got the scan for a use directive. A text file that starts with
// the same bytes hit the "use server" abort, or became a client component
// reference for "use client".
devTest("a file that is not JavaScript does not carry a use directive", {
  framework: {
    ...minimalFramework,
    serverComponents: {
      ...minimalFramework.serverComponents!,
      separateSSRGraph: true,
    },
  },
  files: {
    "actions.ts": `"use server"; export async function save() {}`,
    "server-note.txt": `"use server" marks the exports of a module as server actions.`,
    "client-note.txt": `"use client" marks a module as a client component.`,
    "routes/index.ts": `
      import source from '../actions.ts' with { type: 'text' };
      import serverNote from '../server-note.txt';
      import clientNote from '../client-note.txt';
      export default function (req, meta) {
        return new Response(JSON.stringify({ source, serverNote, clientNote }));
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals({
      source: `"use server"; export async function save() {}`,
      serverNote: `"use server" marks the exports of a module as server actions.`,
      clientNote: `"use client" marks a module as a client component.`,
    });
  },
});
// Counts how often each file matching `filter` is loaded. Loads for the client graph are counted separately.
const countLoads = (filter: string) => `
  import { basename } from "node:path";
  export default [
    {
      name: "count-loads",
      setup(build) {
        build.onLoad({ filter: /${filter}/ }, args => {
          const loads = (globalThis.loads ??= {});
          const file = basename(args.path) + (args.side === "client" ? " (client)" : "");
          loads[file] = (loads[file] ?? 0) + 1;
        });
      },
    },
  ];
`;
// `#name` resolves to `name-rsc.ts` in a graph with the "react-server" condition, and to `name-ssr.ts` otherwise.
const conditionalImport = (name: string) => ({
  "package.json": JSON.stringify({
    imports: { [`#${name}`]: { "react-server": `./${name}-rsc.ts`, "default": `./${name}-ssr.ts` } },
  }),
  [`${name}-rsc.ts`]: `export const which = "rsc";`,
  [`${name}-ssr.ts`]: `export const which = "ssr";`,
});
const oneServerGraph = { ...minimalFramework.serverComponents!, separateSSRGraph: false };
const separateSSRGraph = { ...minimalFramework.serverComponents!, separateSSRGraph: true };
// A failed import belongs to the importing file's graph.
// `#cond` shows which graphs bundle the page.
{
  const page = `
    import { which } from "#cond";
    export default function () {
      return Response.json({ which, loads: globalThis.loads });
    }
  `;
  for (const { name, serverComponents, failedImport, which } of [
    { name: "no server components", serverComponents: undefined, failedImport: `import "./missing";`, which: "ssr" },
    {
      name: "separate SSR graph",
      serverComponents: separateSSRGraph,
      failedImport: `import "./missing";`,
      which: "rsc",
    },
    {
      name: "bunBakeGraph attribute without an SSR graph",
      serverComponents: oneServerGraph,
      failedImport: `import "../other.ts" with { bunBakeGraph: "ssr" };`,
      which: "rsc",
    },
  ]) {
    devTest(`bundles a page once per save after a failed import (${name})`, {
      framework: { fileSystemRouterTypes: minimalFramework.fileSystemRouterTypes, serverComponents },
      pluginFile: countLoads("(routes.index|cond-(rsc|ssr))[.]ts$"),
      files: {
        ...conditionalImport("cond"),
        "other.ts": `export default 1;`,
        "routes/index.ts": failedImport + page,
      },
      async test(dev) {
        expect((await dev.fetch("/")).status).toBe(500);
        await dev.write("routes/index.ts", page);
        expect(await dev.fetch("/").json()).toEqual({ which, loads: { "index.ts": 2, [`cond-${which}.ts`]: 1 } });
        await dev.write("routes/index.ts", page + "// saved again");
        expect(await dev.fetch("/").json()).toEqual({ which, loads: { "index.ts": 3, [`cond-${which}.ts`]: 1 } });
        // The page still depends on the file that its graph resolved.
        await dev.write(`cond-${which}.ts`, `export const which = ;`);
        expect((await dev.fetch("/")).status).toBe(500);
      },
    });
  }
}
// A file must not move to a graph that doesn't bundle it. shared.ts is in the server
// and SSR graphs. ssr-only.ts is only in the SSR graph.
{
  const files = {
    ...conditionalImport("only"),
    "routes/index.ts": `
      import "../shared";
      import "../Comp";
      export default function () {
        return Response.json(globalThis.loads);
      }
    `,
    "Comp.ts": `
      "use client";
      import "./shared";
      import "./ssr-only";
      export const marker = 1;
    `,
  };
  const shared = (n: number) => `export const shared = ${n};`;
  const ssrOnly = (n: number) => `import "#only"; export const ssrOnly = ${n};`;
  const oncePerGraph = { "shared.ts": 2, "shared.ts (client)": 1, "ssr-only.ts": 1, "ssr-only.ts (client)": 1 };
  const difference = (before: Record<string, number>, after: Record<string, number>) =>
    Object.fromEntries(
      Object.keys(after)
        .filter(file => after[file] !== before[file])
        .map(file => [file, after[file] - (before[file] ?? 0)]),
    );
  devTest("bundles a file once per graph per save after its import is deleted and restored", {
    skip: [
      "win32", // unlinkSync is having weird behavior
    ],
    framework: { ...minimalFramework, serverComponents: separateSSRGraph },
    pluginFile: countLoads("(shared|ssr-only|only-rsc|only-ssr)[.]ts$"),
    files: {
      ...files,
      "shared.ts": `import "./leaf"; ${shared(1)}`,
      "ssr-only.ts": `import "./leaf"; ${ssrOnly(1)}`,
      "leaf.ts": `export const leaf = 1;`,
    },
    async test(dev) {
      await dev.fetch("/");
      await dev.delete("leaf.ts", { errors: null });
      await dev.write("leaf.ts", `export const leaf = 2;`);
      const restored = await dev.fetch("/").json();
      expect(restored).toEqual({
        "shared.ts": 6,
        "shared.ts (client)": 3,
        "ssr-only.ts": 3,
        "ssr-only.ts (client)": 3,
        "only-ssr.ts": 1,
        "only-ssr.ts (client)": 1,
      });
      await dev.write("shared.ts", `import "./leaf"; ${shared(2)}`);
      await dev.write("ssr-only.ts", `import "./leaf"; ${ssrOnly(2)}`);
      expect(difference(restored, await dev.fetch("/").json())).toEqual(oncePerGraph);
    },
  });
  devTest("bundles a module with a previously failed import for the SSR graph when a second route imports it", {
    framework: { ...minimalFramework, serverComponents: separateSSRGraph },
    files: {
      "shared.ts": `
        import "./missing";
        export const shared = "shared";
      `,
      "routes/index.ts": `
        import { shared } from "../shared";
        export default function () {
          return new Response("index " + shared);
        }
      `,
      "routes/other.ts": `
        import { shared } from "../shared" with { bunBakeGraph: "ssr" };
        export default function () {
          return new Response("other " + shared);
        }
      `,
    },
    async test(dev) {
      expect((await dev.fetch("/")).status).toBe(500);
      await dev.write("shared.ts", `export const shared = "shared";`);
      await dev.fetch("/").equals("index shared");
      await dev.fetch("/other").equals("other shared");
    },
  });
}
// An edit must not bundle the unchanged imports of the edited file again.
// https://github.com/oven-sh/bun/issues/48078
{
  // The files imported after these come after the first 512 files of the graph.
  const fillerNames = Array.from({ length: 520 }, (_, i) => `filler/m${i}.ts`);
  const filler = Object.fromEntries(fillerNames.map(name => [name, `export default 0;`]));
  const importFiller = (root: string) => fillerNames.map(name => `import "${root}/${name}";`).join("\n");

  const page = (n: number) => `
    import "./unchanged";
    console.log("page ${n}");
    import.meta.hot.accept();
  `;
  const clientFiles = {
    ...filler,
    "page.ts": page(1),
    "unchanged.ts": `console.log("unchanged");`,
  };
  async function expectUpdateOfPageOnly(dev: Dev, c: Client) {
    await dev.write("page.ts", page(2));
    const modules = (await c.getMostRecentHmrChunk()).matchAll(/^  "(.+?)": \[/gm);
    expect(Array.from(modules, match => match[1])).toEqual(["page.ts"]);
    await c.expectMessage("page 2");
  }

  for (const { name, styles, firstImport, css } of [
    { name: "imported by a script", styles: [], firstImport: `import "./style.css";`, css: "" },
    { name: "with an @import", styles: [], firstImport: `import "./style.css";`, css: `@import "./base.css";` },
    { name: "linked by the page", styles: ["style.css"], firstImport: "", css: "" },
  ]) {
    devTest(`the first update of a large client graph with a stylesheet has the edited module only (${name})`, {
      files: {
        ...clientFiles,
        "index.html": emptyHtmlFile({ styles, scripts: ["entry.ts"] }),
        "entry.ts": `${firstImport}\n${importFiller(".")}\nimport "./page";`,
        "style.css": `${css} .a { color: red; }`,
        "base.css": `.b { color: red; }`,
      },
      async test(dev) {
        await using c = await dev.client("/", { storeHotChunks: true });
        await c.expectMessage("unchanged", "page 1");
        await expectUpdateOfPageOnly(dev, c);
      },
    });
  }
  devTest("an update has the edited module only after an update made the client graph large and added an @import", {
    files: {
      ...clientFiles,
      "index.html": emptyHtmlFile({ styles: ["style.css"], scripts: ["entry.ts"] }),
      "entry.ts": `import.meta.hot.accept();`,
      "style.css": `.a { color: red; }`,
      "base.css": `.b { color: red; }`,
    },
    async test(dev) {
      await using c = await dev.client("/", { storeHotChunks: true });
      {
        await using _batch = await dev.batchChanges();
        await dev.write("entry.ts", `${importFiller(".")}\nimport "./page";\nimport.meta.hot.accept();`);
        await dev.write("style.css", `@import "./base.css"; .a { color: red; }`);
      }
      await c.expectMessage("unchanged", "page 1");
      await c.style(".b").color.expect.toBe("red");
      await expectUpdateOfPageOnly(dev, c);
    },
  });
  devTest("an update of a large client graph has the edited module only after a failed import", {
    files: {
      ...clientFiles,
      "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
      "entry.ts": `import "./broken";\n${importFiller(".")}\nimport "./page";`,
      "broken.ts": `import "./missing";`,
    },
    async test(dev) {
      expect((await dev.fetch("/")).status).toBe(500);
      await dev.write("broken.ts", `export {};`);
      await using c = await dev.client("/", { storeHotChunks: true });
      await c.expectMessage("unchanged", "page 1");
      await expectUpdateOfPageOnly(dev, c);
    },
  });
  devTest("an update has the edited module only after an edit to the stylesheet of its import", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["page.ts"] }),
      "page.ts": page(1),
      "unchanged.ts": `
        import "./style.css";
        console.log("unchanged");
      `,
      "style.css": `.a { color: red; }`,
    },
    async test(dev) {
      await using c = await dev.client("/", { storeHotChunks: true });
      await c.expectMessage("unchanged", "page 1");
      await dev.write("style.css", `.a { color: blue; }`);
      await c.style(".a").color.expect.toBe("#00f");
      await expectUpdateOfPageOnly(dev, c);
      await c.style(".a").color.expect.toBe("#00f");
    },
  });

  const respondWithLoads = `export default () => Response.json(globalThis.loads);`;
  // Without a client entry point, the client graph has no file before the first bundle.
  devTest("an edit to a client component doesn't bundle its import again in a client graph that started empty", {
    framework: minimalFramework,
    pluginFile: countLoads("(Comp|unchanged)[.]ts$"),
    files: {
      "routes/index.ts": `import "../style.css";\nimport "../Comp";\n${respondWithLoads}`,
      "Comp.ts": `"use client"; import "./unchanged"; export const n = 1;`,
      "unchanged.ts": `export {};`,
      "style.css": `.a { color: red; }`,
    },
    async test(dev) {
      expect((await dev.fetch("/")).status).toBe(200);
      await dev.write("Comp.ts", `"use client"; import "./unchanged"; export const n = 2;`);
      expect(await dev.fetch("/").json()).toEqual({
        "Comp.ts": 2,
        "Comp.ts (client)": 2,
        "unchanged.ts": 1,
        "unchanged.ts (client)": 1,
      });
    },
  });
  devTest("an edit in a large server graph doesn't bundle an import again after a failed import", {
    framework: minimalFramework,
    pluginFile: countLoads("(edited|unchanged)[.]ts$"),
    files: {
      ...filler,
      "routes/index.ts": `import "../broken";\n${importFiller("..")}\nimport "../edited";\n${respondWithLoads}`,
      "broken.ts": `import "./missing";`,
      "edited.ts": `import "./unchanged"; export const n = 1;`,
      "unchanged.ts": `export {};`,
    },
    async test(dev) {
      expect((await dev.fetch("/")).status).toBe(500);
      await dev.write("broken.ts", `export {};`);
      await dev.write("edited.ts", `import "./unchanged"; export const n = 2;`);
      expect(await dev.fetch("/").json()).toEqual({ "edited.ts": 2, "unchanged.ts": 1 });
      await dev.writeNoChanges("routes/index.ts");
      expect(await dev.fetch("/").json()).toEqual({ "edited.ts": 2, "unchanged.ts": 1 });
    },
  });
  devTest("a route of a large server graph imports the stylesheet of another route as text", {
    framework: minimalFramework,
    files: {
      ...filler,
      "routes/index.ts": `
        import "../style.css";
        ${importFiller("..")}
        export default (req, meta) => Response.json(meta.styles.length);
      `,
      "routes/text.ts": `
        import text from "../style.css" with { type: "text" };
        export default () => new Response(text);
      `,
      "style.css": `.a { color: red; }`,
    },
    async test(dev) {
      await dev.fetch("/").equals(1);
      await dev.fetch("/text").equals(".a { color: red; }");
    },
  });
}
// An edit to a server file bundles its stylesheets again, for the server graph.
{
  const framework = {
    ...minimalFramework,
    fileSystemRouterTypes: [{ ...minimalFramework.fileSystemRouterTypes![0], clientEntryPoint: "./client.ts" }],
  };
  const files = {
    "client.ts": `
      import { onServerSideReload } from "bun:bake/client";
      onServerSideReload(async () => console.log("server side reload"));
    `,
    "routes/index.ts": `
      import "../style.css";
      export default (req, meta) =>
        new Response(\`<!DOCTYPE html><script type="module" src="\${meta.modules[0]}"></script>\`, {
          headers: { "Content-Type": "text/html" },
        });
    `,
    "style.css": `@import "./child.css"; .a { color: red; }`,
    "child.css": `.b { color: red; }`,
    "other.css": `@import "./style.css";`,
  };
  const withoutStylesheet = files["routes/index.ts"].replace(`import "../style.css";`, "");
  // Refuses to load `file` for the server while the unwatched file "refuse" exists.
  const refuseOnServer = (file: string) => `
    import { existsSync } from "node:fs";
    export default [
      {
        name: "refuse",
        setup(build) {
          build.onLoad({ filter: /${file}$/ }, args => {
            if (args.side === "server" && existsSync(import.meta.dir + "/refuse")) throw "refused";
          });
        },
      },
    ];
  `;

  for (const file of ["style.css", "child.css"] as const) {
    for (const { name, broken, error, pluginFile } of [
      {
        name: "syntax error",
        broken: `.b {\n color: red;\n color\n}\n`,
        error: ":4:1: error: Unexpected end of input",
      },
      {
        name: "failed import",
        broken: `@import "./missing.css";`,
        error: `:1:1: error: Could not resolve: "./missing.css"`,
      },
      // The stylesheet still has a chunk.
      {
        name: "import that a plugin refuses",
        broken: `@import "./missing.css";`,
        error: ": error: refused",
        pluginFile: `
          const refuse = () => { throw "refused" };
          export default [{ name: "refuse", setup: build => build.onResolve({ filter: /missing/ }, refuse) }];
        `,
      },
    ]) {
      devTest(`fixing a stylesheet that failed for the server graph clears the error (${file}, ${name})`, {
        framework,
        files,
        pluginFile,
        async test(dev) {
          await using c = await dev.client("/");
          await dev.write(file, broken, { dedent: false, errors: [file + error] });
          await dev.write("routes/index.ts", files["routes/index.ts"], { errors: null });
          await dev.write(file, files[file], { errors: [] });
          // The server doesn't ask for a reload while it knows of a failure.
          await dev.writeNoChanges("routes/index.ts");
          await c.expectMessage("server side reload");
        },
      });
    }
    devTest(`the next build of a stylesheet that failed for the server graph clears the error (${file})`, {
      framework,
      files,
      pluginFile: refuseOnServer(file),
      async test(dev) {
        await using c = await dev.client("/");
        fs.writeFileSync(dev.join("refuse"), "");
        await dev.write("routes/index.ts", files["routes/index.ts"], { errors: [`${file}: error: refused`] });
        fs.unlinkSync(dev.join("refuse"));
        await dev.write("routes/index.ts", files["routes/index.ts"], { errors: [] });
        await c.expectMessage("server side reload");
      },
    });
    devTest(`a build for the browser keeps the error of a stylesheet that failed for the server graph (${file})`, {
      framework,
      files: { ...files, "client.ts": `import.meta.hot.accept();` },
      pluginFile: refuseOnServer(file),
      async test(dev) {
        await using c = await dev.client("/");
        fs.writeFileSync(dev.join("refuse"), "");
        const errors = [`${file}: error: refused`];
        await dev.write("routes/index.ts", files["routes/index.ts"], { errors });
        await dev.write("client.ts", `import "./other.css"; import.meta.hot.accept();`, { errors });
      },
    });
  }
  devTest("a script that imports a stylesheet that failed for the server graph keeps its error", {
    framework,
    files: { ...files, "client.ts": `import.meta.hot.accept();`, "routes/index.ts": withoutStylesheet },
    pluginFile: refuseOnServer("style.css"),
    async test(dev) {
      await using c = await dev.client("/");
      fs.writeFileSync(dev.join("refuse"), "");
      const errors = ["style.css: error: refused"];
      await dev.write("routes/index.ts", files["routes/index.ts"], { errors });
      await dev.write("client.ts", `import "./style.css"; import.meta.hot.accept();`, { errors });
      expect((await dev.fetch("/")).status).toBe(500);
    },
  });
  devTest("a stylesheet that fails for the server graph only keeps its error", {
    framework,
    files: { ...files, "client.ts": `import "./style.css";`, "refuse": "" },
    pluginFile: refuseOnServer("style.css"),
    async test(dev) {
      await using c = await dev.client("/", { errors: ["style.css: error: refused"] });
    },
  });
}
// Every copy of a "use client" file is compiled with the file's own tsconfig.json.
{
  const files = {
    "app/tsconfig.json": JSON.stringify({
      compilerOptions: {
        jsx: "react-jsx",
        jsxImportSource: "own-jsx",
        experimentalDecorators: true,
        useDefineForClassFields: false,
      },
    }),
    "app/Comp.tsx": `
      "use client";
      function countArgs(...args) {
        Base.decoratorArgs = args.length;
      }
      class Base {
        static decoratorArgs = 0;
        static setterCalls = 0;
        set field(value) {
          Base.setterCalls++;
        }
      }
      class Derived extends Base {
        field = 1;
        @countArgs method() {}
      }
      new Derived();
      export const compiled = {
        jsx: <div />,
        decoratorArgs: Base.decoratorArgs,
        setterCalls: Base.setterCalls,
      };
    `,
    "node_modules/own-jsx/package.json": JSON.stringify({ name: "own-jsx", version: "1.0.0" }),
    "node_modules/own-jsx/jsx-runtime.js": `export const jsx = () => "own-jsx";`,
    "node_modules/own-jsx/jsx-dev-runtime.js": `export const jsxDEV = () => "own-jsx dev";`,
    "node_modules/react/package.json": JSON.stringify({ name: "react", version: "1.0.0" }),
    "node_modules/react/jsx-runtime.js": `export const jsx = () => "react";`,
    "node_modules/react/jsx-dev-runtime.js": `export const jsxDEV = () => "react dev";`,
    "routes/index.ts": `
      import * as Comp from "../app/Comp";
      export default function (req, meta) {
        return Response.json({ compiled: Comp.compiled, modules: meta.modules });
      }
    `,
  };
  // A legacy decorator of a method gets (target, key, descriptor). With
  // "useDefineForClassFields": false a field assignment calls the setter.
  const compiled = { jsx: "own-jsx dev", decoratorArgs: 3, setterCalls: 1 };

  devTest("the SSR copy of a 'use client' file keeps the file's tsconfig options", {
    framework: { ...minimalFramework, serverComponents: separateSSRGraph },
    files: {
      ...files,
      "routes/ssr.ts": `
        import { compiled } from "../app/Comp" with { bunBakeGraph: "ssr" };
        export default function () {
          return Response.json(compiled);
        }
      `,
    },
    async test(dev) {
      // This page makes the SSR copy. The second one loads it.
      expect((await dev.fetch("/")).status).toBe(200);
      expect(await dev.fetch("/ssr").json()).toEqual(compiled);
    },
  });
  devTest("the browser copy of a 'use client' file keeps the file's tsconfig options", {
    framework: {
      fileSystemRouterTypes: [{ ...minimalFramework.fileSystemRouterTypes![0], clientEntryPoint: "./client.ts" }],
      serverComponents: oneServerGraph,
    },
    files: { ...files, "client.ts": `import "bun:bake/client";` },
    async test(dev) {
      const page = await dev.fetch("/").json();
      const script = await dev.fetch(page.modules[0]).text();
      // The runtime comes first and names every helper, so look at the module only.
      const start = script.indexOf('"app/Comp.tsx":');
      const module = script.slice(start, script.indexOf("\n  },", start));
      expect(module).toContain("own-jsx/jsx-dev-runtime");
      expect(module).not.toContain("react/jsx-dev-runtime");
      expect(module).toContain("__legacyDecorateClassTS");
      expect(module).toContain("this.field = 1");
    },
  });
}
devTest("build error in a file imported by a 'use client' component", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import * as Comp from "../Comp";
      export default function (req, meta) {
        return new Response(typeof Comp.Button);
      }
    `,
    "routes/manifest.ts": `
      import { serverManifest } from "bun:bake/server";
      export default function (req, meta) {
        return Response.json(Object.keys(serverManifest).sort());
      }
    `,
    "Comp.ts": `
      "use client";
      export * from "./inner";
      import { save } from "./actions";
      export function Button() { return save; }
    `,
    "inner.ts": `
      export const Inner = 1;
    `,
    "actions.ts": `
      export function save() { return 1 +; }
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    // Comp.ts is registered even though it can't be evaluated yet.
    expect(await dev.fetch("/manifest").json()).toEqual(["Comp.ts#Button", "Comp.ts#Inner"]);
    await dev.write("actions.ts", `export function save() { return 1; }`);
    await dev.fetch("/").equals("object");
  },
});
devTest("deinit with a free-list slot in DirectoryWatchStore.dependencies", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    // Import-record order is source order, so trackResolutionFailure is
    // called for ./sub/a first (dep index 0) and ./sub/b second (dep index 1).
    "index.ts": `
      import './sub/a';
      import './sub/b';
      export {};
    `,
    // sub/ must exist for the directory watch to be opened.
    "sub/placeholder.ts": `export {};`,
  },
  async test(dev) {
    // Initial bundle: both imports fail and attach deps to the sub/ watch.
    await dev.fetch("/");

    {
      await using _ = await dev.batchChanges({ errors: null });
      // Rewrite index.ts so the rebuild has no failing imports and therefore
      // does not re-track anything (which would consume the free-list slot).
      await dev.write("index.ts", `export {};`);
      // Creating sub/a.ts fires the sub/ directory watch. Walking the dep
      // chain (LIFO: 1 then 0), dep 1 (./sub/b) still fails and is kept;
      // dep 0 (./sub/a) now resolves, so freeDependencyIndex(0) frees its
      // specifier and, because 0 != len-1, pushes index 0 onto
      // dependencies_free_list.
      await dev.write("sub/a.ts", `export {};`);
    }

    // The server should still respond.
    const res = await dev.fetch("/");
    expect(res).toBeInstanceOf(Response);

    // Test teardown sends graceful-exit, which calls DevServer.deinit.
    // Before the fix, deinit iterated every dependencies.items slot and
    // freed .specifier again for the free-list slot at index 0, tripping
    // AllocationScope's invalid-free panic.
  },
});
// The dev server skips a router type whose root doesn't exist.
devTest("reports a build error when an earlier router type has a missing root", {
  framework: {
    ...minimalFramework,
    fileSystemRouterTypes: ["missing", "routes"].map(root => ({ ...minimalFramework.fileSystemRouterTypes![0], root })),
  },
  files: {
    "routes/index.ts": "export default () => {",
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.write("routes/index.ts", `export default () => new Response("index");`);
    await dev.fetch("/").equals("index");
  },
});
// A file in both the server and SSR graphs shares one server-side record.
for (const [first, second] of [
  ["/", "/other"],
  ["/other", "/"],
]) {
  devTest(`bundles a module for the graph of ${second} after ${first} bundled it for its graph`, {
    framework: { ...minimalFramework, serverComponents: separateSSRGraph },
    files: {
      "shared.ts": `export const shared = "shared";`,
      "routes/index.ts": `
        import { shared } from "../shared";
        export default () => new Response("/ " + shared);
      `,
      "routes/other.ts": `
        import { shared } from "../shared" with { bunBakeGraph: "ssr" };
        export default () => new Response("/other " + shared);
      `,
    },
    async test(dev) {
      await dev.fetch(first).equals(first + " shared");
      await dev.fetch(second).equals(second + " shared");
    },
  });
}
devTest("importing html file", {
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import html from "./index.html";
      console.log(html);
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", {
      errors: ["index.ts:1:18: error: Browser builds cannot import HTML files."],
    });
  },
});
devTest("importing html file with text loader (#18154)", {
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import html from "./app.html" with { type: "text" };
      console.log(html);
    `,
    "app.html": "<div>hello world</div>",
  },
  htmlFiles: ["index.html"],
  async test(dev) {
    await using c = await dev.client("/", {});
    await c.expectMessage("<div>hello world</div>");
  },
});
// A module is a file and the loader that its import asks for, as in Bun.build: https://github.com/oven-sh/bun/issues/51234
{
  const moduleIdPattern = /^  "([^"]+)"(?:\(hmr\)|: \[)/gm;
  /** The ids of the modules of each hot update that `c` evaluates after this call. */
  function recordHotUpdates(c: Client) {
    const updates: string[][] = [];
    c.on("hmr-chunk", (code: string) => {
      // The client also reports the scripts of each page load. Only a hot update starts with this call.
      if (!code.startsWith(`self[Symbol.for("bun:hmr")]({`)) return;
      updates.push(Array.from(code.matchAll(moduleIdPattern), match => match[1]).sort());
    });
    return updates;
  }
  /** The ids of the modules of `file` in the script of the page at `url`. */
  async function moduleIdsOf(dev: Dev, url: string, file: string) {
    const [, script] = (await dev.fetch(url).text()).match(/src="([^"]+\.js)"/)!;
    const code = await dev.fetch(script).text();
    return Array.from(code.matchAll(moduleIdPattern), match => match[1])
      .filter(id => id.startsWith(file))
      .sort();
  }
  const textId = "settings.data with { type: 'text' }";
  const tomlId = "settings.data with { type: 'toml' }";
  const textImport = `import raw from "./settings.data" with { type: "text" };`;
  const tomlImport = `import parsed from "./settings.data" with { type: "toml" };`;
  const logBoth = `console.log(JSON.stringify({ raw, parsed }));`;
  const both = (name: string) => JSON.stringify({ raw: `name = "${name}"`, parsed: { name } });
  // The text loader takes this content. The toml loader does not.
  const notToml = `name =`;
  const tomlError = "settings.data:1:6: error: Missing value after '='";

  for (const first of ["text", "toml"] as const) {
    devTest(`a file that one module imports as text and as toml is two modules, with the ${first} import first`, {
      files: {
        "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
        "settings.data": `name = "marked"`,
        "entry.ts": `
          ${first === "text" ? textImport : tomlImport}
          ${first === "text" ? tomlImport : textImport}
          ${logBoth}
        `,
      },
      async test(dev) {
        await using c = await dev.client("/", { storeHotChunks: true });
        const hotUpdates = recordHotUpdates(c);
        await c.expectMessage(both("marked"));
        expect(await moduleIdsOf(dev, "/", "settings.data")).toEqual([textId, tomlId]);

        // A save bundles both modules of the file again, each with its own loader.
        await c.expectReload(async () => {
          await dev.write("settings.data", `name = "saved"`);
        });
        await c.expectMessage(both("saved"));
        expect(hotUpdates).toEqual([["entry.ts", textId, tomlId]]);
      },
    });
  }
  devTest("one module imports a file by two specifiers, as text and as toml", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
      "settings.data": `name = "marked"`,
      "entry.ts": `
        import raw from "./settings.data" with { type: "text" };
        import parsed from "./config/../settings.data" with { type: "toml" };
        ${logBoth}
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage(both("marked"));
    },
  });
  for (const first of ["json", "text"] as const) {
    const importData = `import data from "./d.json";`;
    const importText = `import text from "./d.json" with { type: "text" };`;
    devTest(`one module imports a json file and its text, with the ${first} import first`, {
      files: {
        "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
        "d.json": `{"version":1}`,
        "app.ts": `
          ${first === "json" ? importData : importText}
          ${first === "json" ? importText : importData}
          const load = 1;
          console.log("load " + load + ": " + JSON.stringify([data, text]));
        `,
      },
      async test(dev) {
        await using c = await dev.client("/", { storeHotChunks: true });
        const hotUpdates = recordHotUpdates(c);
        await c.expectMessage("load 1: " + JSON.stringify([{ version: 1 }, `{"version":1}`]));

        // Only the importer is bundled again. It finds both modules of the file in the dev server's cache.
        await c.expectReload(async () => {
          await dev.patch("app.ts", { find: "load = 1", replace: "load = 2" });
        });
        await c.expectMessage("load 2: " + JSON.stringify([{ version: 1 }, `{"version":1}`]));

        await c.expectReload(async () => {
          await dev.write("d.json", `{"version":2}`);
        });
        await c.expectMessage("load 2: " + JSON.stringify([{ version: 2 }, `{"version":2}`]));
        expect(hotUpdates).toEqual([["app.ts"], ["app.ts", "d.json", "d.json with { type: 'text' }"]]);
      },
    });
  }
  devTest("re-exports of one file as text and as toml are re-exports of two modules", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
      "settings.data": `name = "marked"`,
      "reexport.ts": `
        export { default as raw } from "./settings.data" with { type: "text" };
        export { default as parsed } from "./settings.data" with { type: "toml" };
      `,
      "entry.ts": `
        import { raw, parsed } from "./reexport.ts";
        ${logBoth}
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage(both("marked"));
    },
  });
  for (const first of ["toml", "text"] as const) {
    const exportAll = `export * from "./settings.data" with { type: "toml" };`;
    const exportRaw = `export { default as raw } from "./settings.data" with { type: "text" };`;
    devTest(`export * of a file as toml next to a re-export of its text, with the ${first} statement first`, {
      files: {
        "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
        "settings.data": `name = "marked"`,
        "reexport.ts": `
          ${first === "toml" ? exportAll : exportRaw}
          ${first === "toml" ? exportRaw : exportAll}
        `,
        "entry.ts": `
          import * as all from "./reexport.ts";
          console.log(JSON.stringify({ name: all.name, raw: all.raw }));
        `,
      },
      async test(dev) {
        await using c = await dev.client("/");
        await c.expectMessage(JSON.stringify({ name: "marked", raw: `name = "marked"` }));
      },
    });
  }
  for (const first of ["export", "text"] as const) {
    const reexports = `export * from "./m.ts"; export { m as renamed } from "./m.ts";`;
    const importText = `import text from "./m.ts" with { type: "text" };`;
    devTest(`one module re-exports a module and exports its text, with the ${first} statement first`, {
      files: {
        "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
        "m.ts": `export const m = 1;`,
        "reexport.ts": `
          ${first === "export" ? reexports : importText}
          ${first === "export" ? importText : reexports}
          export { text };
        `,
        "app.ts": `
          import * as all from "./reexport.ts";
          console.log(Object.keys(all).sort() + ": " + all.m + " " + all.renamed + " " + all.text);
        `,
      },
      async test(dev) {
        await using c = await dev.client("/");
        await c.expectMessage("m,renamed,text: 1 1 export const m = 1;");
      },
    });
  }
  devTest("two scripts import one file, one as text and one as toml", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["a.ts", "b.ts"] }),
      "settings.data": `name = "marked"`,
      "a.ts": `
        import raw from "./settings.data" with { type: "text" };
        console.log("a: " + JSON.stringify(raw));
      `,
      "b.ts": `
        import parsed from "./settings.data" with { type: "toml" };
        console.log("b: " + JSON.stringify(parsed));
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage(`a: "name = \\"marked\\""`, `b: {"name":"marked"}`);

      await c.expectReload(async () => {
        await dev.write("settings.data", `name = "saved"`);
      });
      await c.expectMessage(`a: "name = \\"saved\\""`, `b: {"name":"saved"}`);
    },
  });
  devTest("a json file that a second script imports as text", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["a.ts", "b.ts"] }),
      "d.json": `{"version":1}`,
      "a.ts": `
        import data from "./d.json";
        console.log("a: " + typeof data + " " + data.version);
      `,
      "b.ts": `
        import text from "./d.json" with { type: "text" };
        console.log("b: " + typeof text + " " + text);
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("a: object 1", `b: string {"version":1}`);

      await c.expectReload(async () => {
        await dev.write("d.json", `{"version":2}`);
      });
      await c.expectMessage("a: object 2", `b: string {"version":2}`);
    },
  });
  for (const first of ["module", "text"] as const) {
    devTest(`a module that a second module imports as text, with the ${first} import bundled first`, {
      files: {
        "index.html": emptyHtmlFile({ scripts: [`${first}.ts`] }),
        "m.ts": `export const m = 1;`,
        // The first importer imports the second one, so the bundler sees its import of "m.ts" first.
        "module.ts": `
          import { m } from "./m.ts";
          ${first === "module" ? `import "./text.ts";` : ""}
          console.log("module: " + m);
        `,
        "text.ts": `
          import text from "./m.ts" with { type: "text" };
          ${first === "text" ? `import "./module.ts";` : ""}
          console.log("text: " + text);
        `,
      },
      async test(dev) {
        await using c = await dev.client("/");
        await c.expectMessageInAnyOrder("module: 1", "text: export const m = 1;");
      },
    });
  }
  devTest("a dynamic import of a file with another type than its static import", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
      "settings.data": `name = "marked"`,
      "d.json": `{"version":1}`,
      "entry.ts": `
        import raw from "./settings.data" with { type: "text" };
        import data from "./d.json";
        const { default: parsed } = await import("./settings.data", { with: { type: "toml" } });
        const { default: text } = await import("./d.json", { with: { type: "text" } });
        console.log(JSON.stringify({ raw, parsed, data, text }));
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage(
        JSON.stringify({
          raw: `name = "marked"`,
          parsed: { name: "marked" },
          data: { version: 1 },
          text: `{"version":1}`,
        }),
      );
    },
  });
  for (const first of ["import", "require"] as const) {
    const importText = `import text from "./d.json" with { type: "text" };`;
    const requireData = `const data = require("./d.json");`;
    devTest(`require() of a file that the same module imports as text, with the ${first} first`, {
      files: {
        "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
        "d.json": `{"version":1}`,
        "entry.ts": `
          ${first === "import" ? importText : requireData}
          ${first === "import" ? requireData : importText}
          console.log(JSON.stringify({ data, text }));
        `,
      },
      async test(dev) {
        await using c = await dev.client("/");
        await c.expectMessage(JSON.stringify({ data: { version: 1 }, text: `{"version":1}` }));
      },
    });
  }
  for (const [first, second] of [
    ["text", "toml"],
    ["toml", "text"],
  ] as const) {
    devTest(`a second page imports as ${second} a file that the first page bundled as ${first}`, {
      files: {
        "text.html": emptyHtmlFile({ scripts: ["text.ts"] }),
        "toml.html": emptyHtmlFile({ scripts: ["toml.ts"] }),
        "settings.data": `name = "marked"`,
        "text.ts": `
          import raw from "./settings.data" with { type: "text" };
          console.log("text: " + JSON.stringify(raw));
        `,
        "toml.ts": `
          import parsed from "./settings.data" with { type: "toml" };
          console.log("toml: " + JSON.stringify(parsed));
        `,
      },
      async test(dev) {
        const expected = { text: `text: "name = \\"marked\\""`, toml: `toml: {"name":"marked"}` };
        await using c1 = await dev.client("/" + first);
        await c1.expectMessage(expected[first]);
        // The bundle of the second page finds the file in the dev server's cache, under the other loader.
        await using c2 = await dev.client("/" + second);
        await c2.expectMessage(expected[second]);
      },
    });
  }
  devTest("a route imports one file as text and as toml", {
    framework: minimalFramework,
    files: {
      "settings.data": `name = "marked"`,
      "routes/index.ts": `
        import raw from "../settings.data" with { type: "text" };
        import parsed from "../settings.data" with { type: "toml" };
        export default function (req, meta) {
          return Response.json({ raw, parsed });
        }
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals({ raw: `name = "marked"`, parsed: { name: "marked" } });
      await dev.write("settings.data", `name = "saved"`);
      await dev.fetch("/").equals({ raw: `name = "saved"`, parsed: { name: "saved" } });
    },
  });
  devTest("a route imports a json file and its text", {
    framework: minimalFramework,
    files: {
      "d.json": `{"version":1}`,
      "routes/index.ts": `
        import data from "../d.json";
        import text from "../d.json" with { type: "text" };
        export default function (req, meta) {
          return Response.json({ data, text });
        }
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals({ data: { version: 1 }, text: `{"version":1}` });
      await dev.write("d.json", `{"version":2}`);
      await dev.fetch("/").equals({ data: { version: 2 }, text: `{"version":2}` });
    },
  });
  devTest("a text file that a route imports as a module follows a save", {
    framework: minimalFramework,
    files: {
      "lib.txt": `export const version = 1;`,
      "routes/index.ts": `
        import { version } from "../lib.txt" with { type: "ts" };
        import source from "../lib.txt";
        export default function (req, meta) {
          return Response.json({ version, source });
        }
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals({ version: 1, source: `export const version = 1;` });
      await dev.write("lib.txt", `export const version = 2;`);
      await dev.fetch("/").equals({ version: 2, source: `export const version = 2;` });
    },
  });
  for (const [first, second] of [
    ["/text", "/toml"],
    ["/toml", "/text"],
  ] as const) {
    devTest(`the route ${second} imports a file with another type than the route ${first}, which bundled it first`, {
      framework: minimalFramework,
      files: {
        "settings.data": `name = "marked"`,
        "routes/text.ts": `
          import raw from "../settings.data" with { type: "text" };
          export default function (req, meta) {
            return Response.json({ raw });
          }
        `,
        "routes/toml.ts": `
          import parsed from "../settings.data" with { type: "toml" };
          export default function (req, meta) {
            return Response.json({ parsed });
          }
        `,
      },
      async test(dev) {
        const expected = { "/text": { raw: `name = "marked"` }, "/toml": { parsed: { name: "marked" } } };
        await dev.fetch(first).equals(expected[first]);
        await dev.fetch(second).equals(expected[second]);
        await dev.fetch(first).equals(expected[first]);
      },
    });
  }
  devTest("an edit adds an import of a bundled file with a second type", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
      "settings.data": `name = "marked"`,
      "entry.ts": `
        ${textImport}
        const parsed = undefined;
        ${logBoth}
      `,
    },
    async test(dev) {
      await using c = await dev.client("/", { storeHotChunks: true });
      const hotUpdates = recordHotUpdates(c);
      await c.expectMessage(JSON.stringify({ raw: `name = "marked"` }));

      await c.expectReload(async () => {
        await dev.patch("entry.ts", { find: `const parsed = undefined;`, replace: tomlImport });
      });
      await c.expectMessage(both("marked"));
      // The text module comes from the dev server's cache.
      expect(hotUpdates).toEqual([["entry.ts", tomlId]]);
    },
  });
  devTest("an edit of a second script adds an import of a bundled file with a second type", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["entry.ts", "second.ts"] }),
      "settings.data": `name = "marked"`,
      "entry.ts": `
        ${textImport}
        console.log("entry: " + JSON.stringify(raw));
      `,
      "second.ts": `console.log("second");`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage(`entry: "name = \\"marked\\""`, "second");

      await c.expectReload(async () => {
        await dev.write("second.ts", `${tomlImport}\nconsole.log("second: " + JSON.stringify(parsed));`);
      });
      await c.expectMessage(`entry: "name = \\"marked\\""`, `second: {"name":"marked"}`);
    },
  });
  devTest("an edit removes one of two imports of a file with two types", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
      "settings.data": `name = "marked"`,
      "entry.ts": `
        ${textImport}
        ${tomlImport}
        ${logBoth}
      `,
    },
    async test(dev) {
      await using c = await dev.client("/", { storeHotChunks: true });
      const hotUpdates = recordHotUpdates(c);
      await c.expectMessage(both("marked"));

      await c.expectReload(async () => {
        await dev.patch("entry.ts", { find: tomlImport, replace: `const parsed = undefined;` });
      });
      await c.expectMessage(JSON.stringify({ raw: `name = "marked"` }));

      // No import names the toml module now, so a save bundles the text module only.
      await c.expectReload(async () => {
        await dev.write("settings.data", notToml);
      });
      await c.expectMessage(JSON.stringify({ raw: notToml }));
      expect(hotUpdates).toEqual([["entry.ts"], ["entry.ts", textId]]);
    },
  });
  for (const [before, after] of [
    ["text", "toml"],
    ["toml", "text"],
  ] as const) {
    devTest(`an edit changes the type of the only import of a file from ${before} to ${after}`, {
      files: {
        "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
        "settings.data": `name = "marked"`,
        "entry.ts": `
          import value from "./settings.data" with { type: "${before}" };
          console.log(JSON.stringify(value));
        `,
      },
      async test(dev) {
        const logged = (name: string) => ({
          text: JSON.stringify(`name = "${name}"`),
          toml: JSON.stringify({ name }),
        });
        const id = { text: textId, toml: tomlId };
        await using c = await dev.client("/", { storeHotChunks: true });
        const hotUpdates = recordHotUpdates(c);
        await c.expectMessage(logged("marked")[before]);

        await c.expectReload(async () => {
          await dev.patch("entry.ts", { find: `type: "${before}"`, replace: `type: "${after}"` });
        });
        await c.expectMessage(logged("marked")[after]);

        // The save bundles the module that the import names now, and not the one it named before.
        await c.expectReload(async () => {
          await dev.write("settings.data", `name = "saved"`);
        });
        await c.expectMessage(logged("saved")[after]);
        expect(hotUpdates).toEqual([
          ["entry.ts", id[after]],
          ["entry.ts", id[after]],
        ]);
      },
    });
  }
  devTest("a file that is text but not toml fails as toml only, and recovers", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
      "settings.data": notToml,
      "entry.ts": `
        ${textImport}
        ${tomlImport}
        ${logBoth}
      `,
    },
    async test(dev) {
      await using c = await dev.client("/", { errors: [tomlError] });

      await c.expectReload(async () => {
        await dev.write("settings.data", `name = "marked"`);
      });
      await c.expectMessage(both("marked"));

      // The page reloads for the text module and its importer, and then shows the error of the toml module.
      await c.expectReload(async () => {
        await dev.write("settings.data", notToml, { errors: [tomlError] });
      });
      await c.expectReload(async () => {
        await dev.write("settings.data", `name = "saved"`);
      });
      await c.expectMessage(both("saved"));
    },
  });
  devTest("the error of a toml module leaves when the import that named it is removed", {
    files: {
      // This page imports nothing of the other page. It never reloads, so a build error stays in its overlay.
      "observer.html": emptyHtmlFile({ scripts: ["observer.ts"] }),
      "observer.ts": `console.log("observer");`,
      "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
      "settings.data": notToml,
      "entry.ts": `
        ${textImport}
        ${tomlImport}
        ${logBoth}
      `,
    },
    async test(dev) {
      await using observer = await dev.client("/observer");
      await observer.expectMessage("observer");
      await using c = await dev.client("/index", { errors: [tomlError] });
      await observer.expectErrorOverlay([tomlError]);

      // The toml module has no importer now. Its error leaves both pages.
      await c.expectReload(async () => {
        await dev.patch("entry.ts", { find: tomlImport, replace: `const parsed = undefined;` });
      });
      await c.expectMessage(JSON.stringify({ raw: notToml }));

      // A save does not bundle the toml module again.
      await c.expectReload(async () => {
        await dev.write("settings.data", `name = = =`);
      });
      await c.expectMessage(JSON.stringify({ raw: `name = = =` }));
    },
  });
  // The module that an import named before its type changed has no importer: its error leaves, and a save does not bundle it.
  for (const { change, file, before, after, contents, error, id } of [
    {
      change: "gets a type",
      file: "broken.ts",
      before: ``,
      after: ` with { type: "text" }`,
      // The loader of the retired module rejects the first two and accepts the third.
      contents: [`export const value = ;`, `export const value = ; // saved`, `export const value = 1;`],
      error: "broken.ts:1:22: error: Unexpected ;",
      id: "broken.ts with { type: 'text' }",
    },
    {
      change: "changes its type",
      file: "value.ts",
      before: ` with { type: "json" }`,
      after: ` with { type: "text" }`,
      contents: [`export const value = 1;`, `export const value = 2;`, `{"json":true}`],
      error: "value.ts:1:1: error: Unexpected export",
      id: "value.ts with { type: 'text' }",
    },
  ]) {
    devTest(`an import that ${change} retires the module it named before`, {
      files: {
        "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
        [file]: contents[0],
        "app.ts": `
          import text from "./${file}"${before};
          console.log(typeof text + " " + text);
        `,
      },
      async test(dev) {
        await using c = await dev.client("/", { errors: [error], storeHotChunks: true });
        const hotUpdates = recordHotUpdates(c);

        // The import names the text module of the file now. The module that failed has no importer.
        await c.expectReload(async () => {
          await dev.patch("app.ts", { find: `"./${file}"${before}`, replace: `"./${file}"${after}` });
        });
        await c.expectMessage("string " + contents[0]);

        // Each save bundles the text module and its importer, and nothing else.
        for (const content of contents.slice(1)) {
          await c.expectReload(async () => {
            await dev.write(file, content);
          });
          await c.expectMessage("string " + content);
        }
        expect(hotUpdates).toEqual([
          ["app.ts", id],
          ["app.ts", id],
        ]);
      },
    });
  }
  // A retired module comes back when an import names it again: the dev server parses it from the file as it is then.
  {
    const files = (data: string) => ({
      "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
      "data.txt": data,
      "app.ts": `
        import data from "./data.txt" with { type: "json" };
        console.log(typeof data === "string" ? "text " + data : "json version " + data.version);
      `,
    });
    const withType = { find: `"./data.txt"`, replace: `"./data.txt" with { type: "json" }` };
    const withoutType = { find: ` with { type: "json" }`, replace: `` };
    const jsonError = "data.txt:1:1: error: Unexpected not";
    devTest("a retired module that had an error has it again when an import names the module again", {
      files: files(`not json`),
      async test(dev) {
        await using c = await dev.client("/", { errors: [jsonError] });

        await c.expectReload(async () => {
          await dev.patch("app.ts", withoutType);
        });
        await c.expectMessage("text not json");

        await c.expectReload(async () => {
          await dev.patch("app.ts", { ...withType, errors: [jsonError] });
        });
        await c.expectReload(async () => {
          await dev.write("data.txt", `{"version":1}`);
        });
        await c.expectMessage("json version 1");
      },
    });
    devTest("a retired module follows a save of its file when an import names the module again", {
      files: files(`{"version":1}`),
      async test(dev) {
        await using c = await dev.client("/");
        await c.expectMessage("json version 1");

        await c.expectReload(async () => {
          await dev.patch("app.ts", withoutType);
        });
        await c.expectMessage(`text {"version":1}`);

        // No import names the json module when the file changes.
        await c.expectReload(async () => {
          await dev.write("data.txt", `{"version":2}`);
        });
        await c.expectMessage(`text {"version":2}`);

        await c.expectReload(async () => {
          await dev.patch("app.ts", withType);
        });
        await c.expectMessage("json version 2");
      },
    });
    devTest("a module that fails in the bundle that retires it leaves no error", {
      files: {
        ...files(`{"version":1}`),
        // This page imports nothing of the other page. It never reloads, so a build error stays in its overlay.
        "observer.html": emptyHtmlFile({ scripts: ["observer.ts"] }),
        "observer.ts": `console.log("observer");`,
      },
      async test(dev) {
        await using observer = await dev.client("/observer");
        await observer.expectMessage("observer");
        await using c = await dev.client("/index");
        await c.expectMessage("json version 1");
        expect(await moduleIdsOf(dev, "/index", "data.txt")).toEqual(["data.txt with { type: 'json' }"]);

        // One bundle parses the json module from the new content, and finds that no import names it.
        await c.expectReload(async () => {
          await using batch = await dev.batchChanges();
          await dev.write("data.txt", `not json`);
          await dev.patch("app.ts", withoutType);
        });
        await c.expectMessage("text not json");
      },
    });
    devTest("a module is retired when the file of its only importer is deleted", {
      skip: [
        "win32", // unlinkSync is having weird behavior
      ],
      files: {
        // This page imports nothing of the other page. It never reloads, so a build error stays in its overlay.
        "observer.html": emptyHtmlFile({ scripts: ["observer.ts"] }),
        "observer.ts": `console.log("observer");`,
        "index.html": emptyHtmlFile({ scripts: ["app.ts"] }),
        "data.txt": `{"version":1}`,
        "app.ts": `
          import "./json.ts";
          import text from "./data.txt";
          console.log(text);
        `,
        "json.ts": `
          import data from "./data.txt" with { type: "json" };
          console.log(data.version);
        `,
      },
      async test(dev) {
        await using observer = await dev.client("/observer");
        await observer.expectMessage("observer");
        expect(await moduleIdsOf(dev, "/index", "data.txt")).toEqual(["data.txt", "data.txt with { type: 'json' }"]);

        const error = `app.ts:1:8: error: Could not resolve: "./json.ts"`;
        await dev.delete("json.ts", { errors: [error] });
        // The save parses the text module only: a json parser rejects this content.
        await dev.write("data.txt", `not json`, { errors: [error] });
      },
    });
    devTest("the error of a module stays while a second importer names it", {
      files: {
        "index.html": emptyHtmlFile({ scripts: ["a.ts", "b.ts"] }),
        "data.txt": `not json`,
        "a.ts": `
          import data from "./data.txt" with { type: "json" };
          console.log("a: " + typeof data);
        `,
        "b.ts": `
          import data from "./data.txt" with { type: "json" };
          console.log("b: " + typeof data);
        `,
      },
      async test(dev) {
        await using c = await dev.client("/", { errors: [jsonError] });

        // "b.ts" names the text module now. "a.ts" still names the json module.
        await dev.patch("b.ts", { find: ` with { type: "json" }`, replace: ``, errors: [jsonError] });
      },
    });
  }
  devTest("a save does not parse the module that a route's import named before it dropped its type", {
    framework: minimalFramework,
    pluginFile: countLoads("data[.]txt$"),
    files: {
      "data.txt": `{"version":1}`,
      "routes/index.ts": `
        import data from "../data.txt" with { type: "json" };
        export default function (req, meta) {
          return Response.json({ data: typeof data, loads: globalThis.loads });
        }
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals({ data: "object", loads: { "data.txt": 1 } });

      // The import names the text module of the file now, which is new.
      await dev.patch("routes/index.ts", { find: ` with { type: "json" }`, replace: `` });
      await dev.fetch("/").equals({ data: "string", loads: { "data.txt": 2 } });

      // The save parses the text module only.
      await dev.write("data.txt", `{"version":2}`);
      await dev.fetch("/").equals({ data: "string", loads: { "data.txt": 3 } });
    },
  });
  // A module without an importer is not retired when the dev server bundles it for another reason.
  devTest("the html file of a route stays in the bundle when its script stops importing it as text", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["app.ts"], body: `<h1>one</h1>` }),
      "app.ts": `
        import html from "./index.html" with { type: "text" };
        console.log(typeof html + " " + html.includes("<h1>one</h1>"));
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("string true");

      // The text module of "index.html" has no importer now. The route still needs the html file.
      await c.expectReload(async () => {
        await dev.write("app.ts", `console.log("no import");`);
      });
      await c.expectMessage("no import");
      expect(await c.elemText("h1")).toBe("one");

      await c.expectReload(async () => {
        await dev.patch("index.html", { find: "<h1>one</h1>", replace: "<h1>two</h1>" });
      });
      await c.expectMessage("no import");
      expect(await c.elemText("h1")).toBe("two");
    },
  });
  devTest("a route stays in the bundle when a second route stops importing it next to its text", {
    framework: minimalFramework,
    files: {
      "routes/other.ts": `
        export const version = 1;
        export default function (req, meta) {
          return new Response("other " + version);
        }
      `,
      "routes/index.ts": `
        import { version } from "./other.ts";
        import source from "./other.ts" with { type: "text" };
        export default function (req, meta) {
          return new Response("index " + version + ", " + String(source).match(/version = \\d/));
        }
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals("index 1, version = 1");
      await dev.fetch("/other").equals("other 1");

      // No module imports "routes/other.ts" as a module now, but it is still a route.
      await dev.patch("routes/index.ts", {
        find: `import { version } from "./other.ts";`,
        replace: `const version = 0;`,
      });
      await dev.fetch("/").equals("index 0, version = 1");

      await dev.patch("routes/other.ts", { find: "version = 1", replace: "version = 2" });
      await dev.fetch("/other").equals("other 2");
      await dev.fetch("/").equals("index 0, version = 2");
    },
  });
  devTest("a page that also runs in the browser stays in the bundle when a second page imports only its text", {
    framework: {
      fileSystemRouterTypes: [
        {
          root: "routes",
          style: "nextjs-pages",
          serverEntryPoint: "./server.ts",
          clientEntryPoint: "./client.ts",
          clientPages: true,
        },
      ],
    },
    files: {
      "server.ts": `
        export function render(req, meta) {
          return meta.pageModule.default(req, meta);
        }
      `,
      "client.ts": `console.log("client entry");`,
      "routes/about.ts": `
        export const version = "about version 1";
        export default function (req, meta) {
          return Response.json(meta.modules);
        }
      `,
      "routes/index.ts": `
        import { version } from "./about.ts";
        import source from "./about.ts" with { type: "text" };
        export default function (req, meta) {
          return new Response(version + " " + typeof source);
        }
      `,
    },
    async test(dev) {
      // The script that the browser loads for "/about" has the page.
      const aboutVersions = async () => {
        const scripts: string[] = await dev.fetch("/about").json();
        expect(scripts).toHaveLength(1);
        return (await dev.fetch(scripts[0]).text()).match(/"about version [^"]*"/g);
      };
      await dev.fetch("/").equals("about version 1 string");
      expect(await aboutVersions()).toEqual([`"about version 1"`]);

      // No module imports "routes/about.ts" as a module now, but it is still the page of a route.
      await dev.patch("routes/index.ts", {
        find: `import { version } from "./about.ts";`,
        replace: `const version = "no import";`,
      });
      await dev.fetch("/").equals("no import string");

      await dev.patch("routes/about.ts", { find: "version 1", replace: "version 2" });
      expect(await aboutVersions()).toEqual([`"about version 2"`]);
    },
  });
  // `with { type: "json" }` on a .json file names the module that an import without a type names.
  devTest("a type that names the loader of the file is not a second module", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
      "d.json": `{"version":1}`,
      "entry.ts": `
        import data from "./d.json";
        import same from "./d.json" with { type: "json" };
        import text from "./d.json" with { type: "text" };
        console.log(JSON.stringify({ data, one: data === same, text }));
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage(JSON.stringify({ data: { version: 1 }, one: true, text: `{"version":1}` }));
      expect(await moduleIdsOf(dev, "/", "d.json")).toEqual(["d.json", "d.json with { type: 'text' }"]);

      await c.expectReload(async () => {
        await dev.write("d.json", `{"version":2}`);
      });
      await c.expectMessage(JSON.stringify({ data: { version: 2 }, one: true, text: `{"version":2}` }));
    },
  });
  {
    const values = (a: number) =>
      `export const a: number = ${a}; const meta = import.meta; export const path = new URL(meta.url).pathname;`;
    devTest("a text file that one module imports as TypeScript and as text", {
      files: {
        "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
        "values.txt": values(1),
        "entry.ts": `
          import source from "./values.txt";
          import { a, path } from "./values.txt" with { type: "ts" };
          console.log(JSON.stringify({ a, path, source }));
        `,
      },
      async test(dev) {
        await using c = await dev.client("/", { storeHotChunks: true });
        const hotUpdates = recordHotUpdates(c);
        // `import.meta.url` is the URL of the file, without the type.
        await c.expectMessage(JSON.stringify({ a: 1, path: "/values.txt", source: values(1) }));

        await c.expectReload(async () => {
          await dev.write("values.txt", values(2));
        });
        await c.expectMessage(JSON.stringify({ a: 2, path: "/values.txt", source: values(2) }));
        expect(hotUpdates).toEqual([["entry.ts", "values.txt", "values.txt with { type: 'ts' }"]]);
      },
    });
  }
  // A client component is a file and a loader too: its client reference, both manifests and its copies name the module.
  for (const { name, serverComponents, loadsPerBundle } of [
    {
      name: "one server graph",
      serverComponents: oneServerGraph,
      loadsPerBundle: { "Button.txt": 2, "Button.txt (client)": 1 },
    },
    { name: "a separate SSR graph", serverComponents: separateSSRGraph, loadsPerBundle: { "Button.txt": 3 } },
  ]) {
    const id = "Button.txt with { type: 'ts' }";
    const component = (result: number) => `"use client"; export function Button() { return ${result}; }`;
    devTest(`a text file with "use client" that a route imports as a module is a client component, with ${name}`, {
      framework: {
        fileSystemRouterTypes: [{ ...minimalFramework.fileSystemRouterTypes![0], clientEntryPoint: "./client.ts" }],
        serverComponents,
      },
      pluginFile: countLoads("Button[.]txt$"),
      files: {
        "client.ts": `import "bun:bake/client";`,
        "Button.txt": component(1),
        "routes/index.ts": `
          import { Button } from "../Button.txt" with { type: "ts" };
          import source from "../Button.txt";
          export default function (req, meta) {
            const { file, uid } = Button;
            return Response.json({ file, uid, source, modules: meta.modules, loads: globalThis.loads });
          }
        `,
        "routes/manifest.ts": `
          import { serverManifest, ssrManifest } from "bun:bake/server";
          export default function (req, meta) {
            return Response.json({ server: Object.keys(serverManifest), ssr: ssrManifest });
          }
        `,
        "routes/ssr.ts": `
          import { ssrManifest } from "bun:bake/server";
          export default async function (req, meta) {
            const { specifier, name } = ssrManifest[${JSON.stringify(id)}].Button;
            return Response.json((await import(specifier))[name]());
          }
        `,
      },
      async test(dev) {
        const manifest = {
          server: [`${id}#Button`],
          ssr: { [id]: { Button: { specifier: `ssr:${id}`, name: "Button" } } },
        };
        const page = await dev.fetch("/").json();
        expect(page).toMatchObject({ file: id, uid: "Button", source: component(1), loads: loadsPerBundle });
        // The browser gets the module under the id that the client reference names.
        const script = await dev.fetch(page.modules[0]).text();
        const ids = Array.from(script.matchAll(moduleIdPattern), match => match[1]);
        expect(ids.filter(it => it.startsWith("Button.txt"))).toEqual([id]);
        expect(await dev.fetch("/manifest").json()).toEqual(manifest);
        if (serverComponents.separateSSRGraph) expect(await dev.fetch("/ssr").json()).toBe(1);

        await dev.write("Button.txt", component(2));
        const saved = await dev.fetch("/").json();
        expect(saved).toMatchObject({ file: id, uid: "Button", source: component(2) });
        expect(saved.loads).toEqual(
          Object.fromEntries(Object.entries(loadsPerBundle).map(([file, n]) => [file, n * 2])),
        );
        expect(await dev.fetch("/manifest").json()).toEqual(manifest);
        if (serverComponents.separateSSRGraph) expect(await dev.fetch("/ssr").json()).toBe(2);
      },
    });
  }
  devTest("a TypeScript file that is imported as text stays text when it is saved", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["frontend.ts"] }),
      "asset.ts": `console.error("Unreachable!");`,
      "frontend.ts": `
        import code from "./asset.ts" with { type: "text" };
        console.log(code);
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage(`console.error("Unreachable!");`);

      // The client exits when the page calls console.error, so this fails if the code of "asset.ts" runs.
      await c.expectReload(async () => {
        await dev.write("asset.ts", `console.error("Still unreachable!");`);
      });
      await c.expectMessage(`console.error("Still unreachable!");`);
    },
  });
  devTest("an html file that is imported as text stays text when it is saved", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
      "index.ts": `
        import html from "./app.html" with { type: "text" };
        console.log(html);
      `,
      "app.html": "<div>hello world</div>",
    },
    htmlFiles: ["index.html"],
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("<div>hello world</div>");

      await c.expectReload(async () => {
        await dev.write("app.html", "<div>saved</div>");
      });
      await c.expectMessage("<div>saved</div>");
    },
  });
  devTest("a node polyfill that the module that uses it also imports as text", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["entry.ts"] }),
      "entry.ts": `
        import { Buffer } from "buffer";
        import text from "buffer" with { type: "text" };
        console.log(typeof Buffer + " " + typeof text);
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("function string");
    },
  });
}
devTest("importing bun on the client", {
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import bun from "bun";
      console.log(bun);
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", {
      errors: ['index.ts:1:17: error: Browser build cannot import Bun builtin: "bun"'],
    });
  },
});
// (module (func (export "run") (param i32 i32) (result i32) local.get 0 local.get 1 <operator>)). Every byte is ASCII.
const wasmOf = (operator: string) =>
  `\0asm\x01\0\0\0\x01\x07\x01\x60\x02\x7f\x7f\x01\x7f\x03\x02\x01\0\x07\x07\x01\x03run\0\0\x0a\x09\x01\x07\0\x20\0\x20\x01${operator}\x0b`;
const [addWasm, mulWasm] = [wasmOf("\x6a"), wasmOf("\x6c")];
devTest("source phase imports share one module", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import url from "./add.wasm";
      import source add from "./add.wasm";
      import { shared } from "./lib.ts";
      const run = module => new WebAssembly.Instance(module).exports.run(3, 4);
      const calls = [await import.source("./add.wasm"), await import.source(url)];
      const same = [shared, ...calls].map(module => module === add);
      console.log([typeof url, run(add), run(await import.source("./mul.wasm")), ...same].join());
    `,
    "lib.ts": `import source shared from "./add.wasm"; export { shared };`,
    "add.wasm": Buffer.from(addWasm),
    "mul.wasm": Buffer.from(mulWasm),
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("string,7,12,true,true,true");
  },
});
devTest("source phase importer cannot be required in the browser, as in a production build", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      try {
        require("./lib.ts");
      } catch (error) {
        console.log(error.message);
      }
    `,
    "lib.ts": `import source add from "./add.wasm"; export { add };`,
    "add.wasm": Buffer.from(addWasm),
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(
      `Cannot require "lib.ts" because "bun:source:add.wasm" uses top-level await, but 'require' is a synchronous operation.`,
    );
  },
});
devTest("source phase import is hot reloaded", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import source op from "./op.wasm";
      console.log(new WebAssembly.Instance(op).exports.run(3, 4));
      import.meta.hot.accept();
    `,
    "op.wasm": Buffer.from(addWasm),
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(7);
    await dev.write("op.wasm", mulWasm, { dedent: false });
    await c.expectMessage(12);
  },
});
devTest("source phase import is accepted by its specifier", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import source op from "./op.wasm";
      const run = module => new WebAssembly.Instance(module).exports.run(3, 4);
      console.log("ran " + run(op) + " " + run(await import.source("./lazy.wasm")));
      import.meta.hot.accept("./op.wasm", next => console.log("op " + run(next.default) + " " + run(op)));
      import.meta.hot.accept(["./lazy.wasm"], ([next]) => console.log("lazy " + run(next.default)));
    `,
    "op.wasm": Buffer.from(addWasm),
    "lazy.wasm": Buffer.from(addWasm),
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("ran 7 7");
    await dev.write("op.wasm", mulWasm, { dedent: false });
    await c.expectMessage("op 12 12");
    await dev.write("lazy.wasm", mulWasm, { dedent: false });
    await c.expectMessage("lazy 12");
    await dev.write("op.wasm", addWasm, { dedent: false });
    await c.expectMessage("op 7 7");
  },
});
devTest("source phase import is accepted by its specifier on the server", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import source op from "../op.wasm";
      const run = module => new WebAssembly.Instance(module).exports.run(3, 4);
      const results = [run(op)];
      import.meta.hot.accept("../op.wasm", next => results.push(run(next.default)));
      export default () => new Response(results.join());
    `,
    "op.wasm": Buffer.from(addWasm),
  },
  async test(dev) {
    await dev.fetch("/").equals("7");
    await dev.write("op.wasm", mulWasm, { dedent: false });
    await dev.fetch("/").equals("7,12");
  },
});
devTest("source phase import with a type attribute is hot reloaded", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import source op from "./op.bin" with { type: "wasm" };
      console.log(new WebAssembly.Instance(op).exports.run(3, 4));
      import.meta.hot.accept();
    `,
    "op.bin": Buffer.from(addWasm),
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(7);
    await dev.write("op.bin", mulWasm, { dedent: false });
    await c.expectMessage(12);
  },
});
devTest("source phase import behind import() does not delay the page", {
  files: {
    // The file compiles only after the entry point has run.
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }).replace(
      "<head>",
      `<head><script>
        const compile = WebAssembly.compile, started = new Promise(resolve => (globalThis.start = resolve));
        WebAssembly.compile = bytes => started.then(() => compile(bytes));
      </script>`,
    ),
    "index.ts": `
      import("./lazy.ts").then(({ result }) => console.log(result));
      start();
    `,
    "lazy.ts": `export { result } from "./lib.ts";`,
    "lib.ts": `
      import source add from "./add.wasm";
      export const result = new WebAssembly.Instance(add).exports.run(3, 4);
    `,
    "add.wasm": Buffer.from(addWasm),
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(7);
  },
});
devTest("source phase import that a hot update adds", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `console.log("before"); import.meta.hot.accept();`,
    "add.wasm": Buffer.from(addWasm),
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("before");
    await dev.write(
      "index.ts",
      `import source add from "./add.wasm"; console.log(new WebAssembly.Instance(add).exports.run(3, 4));`,
    );
    await c.expectMessage(7);
  },
});
devTest("source phase import of the URL of a file gives the module of the file", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import url from "./add.wasm";
      console.log((await import.source(url)) === (await import.source("./add.wasm")));
    `,
    "add.wasm": Buffer.from(addWasm),
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(true);
  },
});
devTest("source phase import that never settles does not hold up a hot update", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      const { fetch } = globalThis;
      globalThis.fetch = url => (console.log(url), new Promise(() => {}));
      import.source(["", "never.wasm"].join("/"));
      globalThis.fetch = fetch;
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("/never.wasm");
    await dev.write("index.ts", `console.log("updated");`);
    await c.expectMessage("updated");
  },
});
devTest("source phase import of a module without a source does not run it", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      const failures = [];
      for (const load of [
        () => import.source("./esm.ts"),
        () => import.source("./cjs.cjs"),
        () => import.source("./style.css"),
        () => import.source(["node", "fs"].join(":")),
        () => import("./statement.ts"),
        () => import.source("./invalid.wasm"),
      ]) {
        try {
          await load();
        } catch (error) {
          failures.push(error.code ?? error.name);
        }
      }
      console.log(failures.join());
    `,
    "statement.ts": `import source none from "./esm.ts"; console.log("ran", none);`,
    "esm.ts": `console.log("ran"); export {};`,
    "cjs.cjs": `console.log("ran"); module.exports = "/";`,
    "style.css": `a { color: red; }`,
    "invalid.wasm": Buffer.from(addWasm.slice(0, 12)),
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage([...Array(5).fill("ERR_SOURCE_PHASE_NOT_DEFINED"), "CompileError"].join());
  },
});
devTest("source phase import of a module without a source leaves its hot reload alone", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `import "./dep.ts"; import.source("./dep.ts").catch(error => console.log(error.code));`,
    "dep.ts": `export {}; import.meta.hot.accept();`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("ERR_SOURCE_PHASE_NOT_DEFINED");
    await dev.write("dep.ts", `export {}; console.log("updated");`);
    await c.expectMessage("updated");
  },
});
devTest("source phase import in the browser compiles with the options of an ES module", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      const { compile } = WebAssembly;
      WebAssembly.compile = (bytes, options) => (console.log(JSON.stringify(options)), compile(bytes));
      await import.source("./add.wasm");
    `,
    "add.wasm": Buffer.from(addWasm),
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`{"builtins":["js-string"],"importedStringConstants":"wasm:js/string-constants"}`);
  },
});
devTest("source phase imports on the server compile what a plugin loads", {
  framework: minimalFramework,
  pluginFile: `
    const modules = ${JSON.stringify({ add: btoa(addWasm), sub: btoa(wasmOf("\x6b")), mul: btoa(mulWasm) })};
    const load = name => ({ contents: Buffer.from(modules[name], "base64"), loader: "wasm" });
    export default [
      {
        name: "wasm",
        setup(build) {
          build.onResolve({ filter: /^generated$/ }, ({ path }) => ({ path, namespace: "virtual" }));
          build.onLoad({ filter: /./, namespace: "virtual" }, () => load("sub"));
          build.onLoad({ filter: /replaced.wasm$/ }, () => load("mul"));
          build.onLoad({ filter: /op.wat$/ }, async ({ path }) => load((await Bun.file(path).text()).trim()));
        },
      },
    ];
  `,
  files: {
    "routes/index.ts": `
      import source replaced from "../replaced.wasm";
      import source op from "../op.wat";
      export default async function () {
        const modules = [replaced, op, await import.source("generated")];
        return new Response(modules.map(module => new WebAssembly.Instance(module).exports.run(3, 4)).join());
      }
    `,
    "replaced.wasm": Buffer.from(addWasm),
    "op.wat": "add",
  },
  async test(dev) {
    await dev.fetch("/").equals("12,7,-1");
    await dev.write("op.wat", "mul");
    await dev.fetch("/").equals("12,12,-1");
  },
});
devTest("source phase imports on the server with a computed specifier", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import source op from "../op.wasm";
      import url from "../op.wasm";
      export default async function () {
        const same = op === (await import.source(url));
        const outside = await import.source(process.cwd() + "/outside.bin", { with: { type: "wasm" } });
        return new Response([same, new WebAssembly.Instance(outside).exports.run(3, 4)].join());
      }
    `,
    "op.wasm": Buffer.from(addWasm),
    "outside.bin": Buffer.from(mulWasm),
  },
  async test(dev) {
    await dev.fetch("/").equals("true,12");
  },
});
devTest("source phase imports on the server", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import source op from "../op.wasm";
      import source strings from "../strings.wasm";
      new WebAssembly.Instance(strings, {});
      export default async function () {
        const same = op === (await import.source("../op.wasm"));
        const builtin = await import.source("node:fs").catch(error => error.code);
        return new Response([new WebAssembly.Instance(op).exports.run(3, 4), same, builtin].join());
      }
    `,
    "op.wasm": Buffer.from(addWasm),
    // (module (import "wasm:js/string-constants" "hi" (global externref)))
    "strings.wasm": Buffer.from("\0asm\x01\0\0\0\x02\x20\x01\x18wasm:js/string-constants\x02hi\x03\x6f\0"),
  },
  async test(dev) {
    await dev.fetch("/").equals("7,true,ERR_SOURCE_PHASE_NOT_DEFINED");
    await dev.write("op.wasm", mulWasm, { dedent: false });
    await dev.fetch("/").equals("12,true,ERR_SOURCE_PHASE_NOT_DEFINED");
  },
});
// The dev server cannot defer a module. A call without an import record would be printed as written, which a browser may not parse.
for (const [name, code, errors] of [
  [
    "import.defer() of a string is a build error",
    `import.defer("./dep.ts").then(console.log);`,
    ["index.ts:1:14: error: Bundling deferred imports is not supported in the development server"],
  ],
  [
    "import.defer() of a specifier that is not a string is a build error",
    `
      const specifier = (name: string) => "./" + name;
      import.defer(specifier("dep.ts")).then(console.log);
    `,
    ["index.ts:2:1: error: Bundling deferred imports is not supported in the development server"],
  ],
] as const) {
  devTest(name, {
    files: {
      "index.html": emptyHtmlFile({
        styles: [],
        scripts: ["index.ts"],
      }),
      "index.ts": code,
      "dep.ts": `export const value = 1;`,
    },
    async test(dev) {
      await using c = await dev.client("/", { errors: [...errors] });
    },
  });
}
devTest("import.meta.main", {
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      console.log(import.meta.main);
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(false); // import.meta.main is always false because there is no single entry point

    await dev.write(
      "index.ts",
      `
        require;
        console.log(import.meta.main);
      `,
    );
    await c.expectMessage(false);
  },
});
devTest("commonjs forms", {
  timeoutMultiplier: 2,
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import cjs from "./cjs.js";
      console.log(cjs);
    `,
    "cjs.js": `
      module.exports.field = {};
    `,
  },
  async test(dev) {
    console.log("Initial");
    await using c = await dev.client("/");
    console.log("  expecting message");
    await c.expectMessage({ field: {} });
    console.log("  expecting reload");
    await c.expectReload(async () => {
      console.log("  writing");
      await dev.write("cjs.js", `exports.field = "1";`);
      console.log("  now reloading");
    });
    console.log("  expecting message");
    await c.expectMessage({ field: "1" });
    console.log("Second");
    console.log("  expecting reload");
    await c.expectReload(async () => {
      console.log("  writing");
      await dev.write("cjs.js", `let theExports = exports; theExports.field = "2";`);
    });
    console.log("  expecting message");
    await c.expectMessage({ field: "2" });
    console.log("Third");
    console.log("  expecting reload");
    await c.expectReload(async () => {
      console.log("  writing");
      await dev.write("cjs.js", `let theModule = module; theModule.exports.field = "3";`);
    });
    console.log("  expecting message");
    await c.expectMessage({ field: "3" });
    console.log("Fourth");
    await c.expectReload(async () => {
      await dev.write("cjs.js", `let { exports } = module; exports.field = "4";`);
    });
    await c.expectMessage({ field: "4" });
    console.log("Fifth");
    await c.expectReload(async () => {
      await dev.write("cjs.js", `var { exports } = module; exports.field = "4.5";`);
    });
    await c.expectMessage({ field: "4.5" });
    console.log("Sixth");
    await c.expectReload(async () => {
      await dev.write("cjs.js", `let theExports = module.exports; theExports.field = "5";`);
    });
    await c.expectMessage({ field: "5" });
    console.log("Seventh");
    await c.expectReload(async () => {
      await dev.write("cjs.js", `require; eval("module.exports.field = '6'");`);
    });
    await c.expectMessage({ field: "6" });
  },
});

// --- Barrel optimization tests ---

devTest("barrel optimization skips unused submodules", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { Alpha } from 'barrel-lib';
      console.log('got: ' + Alpha);
    `,
    "node_modules/barrel-lib/package.json": JSON.stringify({
      name: "barrel-lib",
      version: "1.0.0",
      main: "./index.js",
      sideEffects: false,
    }),
    "node_modules/barrel-lib/index.js": `
      export { Alpha } from './alpha.js';
      export { Beta } from './beta.js';
      export { Gamma } from './gamma.js';
    `,
    "node_modules/barrel-lib/alpha.js": `export const Alpha = "ALPHA";`,
    "node_modules/barrel-lib/beta.js": `export const Beta = <<<SYNTAX_ERROR>>>;`,
    "node_modules/barrel-lib/gamma.js": `export const Gamma = <<<SYNTAX_ERROR>>>;`,
  },
  async test(dev) {
    // Beta.js and Gamma.js have syntax errors.
    // If barrel optimization works, they are never parsed, so no error.
    await using c = await dev.client("/");
    await c.expectMessage("got: ALPHA");
  },
});

// Each module is named in a scope of its own, so a name does not get a number
// because another module of the bundle declares it too.
devTest("top-level function keeps its name when another module declares the same name", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { name as otherName } from "./other.ts";
      export default function App() {}
      console.log(App.name + " " + otherName);
    `,
    "other.ts": `
      function App() {}
      export const name = App.name;
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("App App");
  },
});

// An export of an import, or of a name that is assigned again, reserves no
// second name, so a nested `<export>2` is not printed as `<export>22`.
devTest("nested function keeps its name next to a live export of the same stem", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { nested as local } from "./local/index.js";
      import { nested as dep } from "dep";
      import { nested as assigned } from "./assigned.js";
      console.log([local(), dep(), assigned()].join(" "));
    `,
    "assigned.js": `
      export let count = 0;
      export function inc() { count++; }
      export function nested() { function count2() {} return count2.name; }
    `,
    "local/button.js": `export function Button() {}`,
    "local/index.js": `
      export { Button } from "./button.js";
      export function nested() { function Button2() {} return Button2.name; }
    `,
    "node_modules/dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0", type: "module" }),
    "node_modules/dep/button.js": `export function Button() {}`,
    "node_modules/dep/index.js": `
      export { Button } from "./button.js";
      export function nested() { function Button2() {} return Button2.name; }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("Button2 Button2 count2");
  },
});

devTest("barrel optimization: adding a new import triggers reload", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { Alpha } from 'barrel-lib';
      console.log('result: ' + Alpha);
    `,
    "node_modules/barrel-lib/package.json": JSON.stringify({
      name: "barrel-lib",
      version: "1.0.0",
      main: "./index.js",
      sideEffects: false,
    }),
    "node_modules/barrel-lib/index.js": `
      export { Alpha } from './alpha.js';
      export { Beta } from './beta.js';
      export { Gamma } from './gamma.js';
    `,
    "node_modules/barrel-lib/alpha.js": `export const Alpha = "ALPHA";`,
    "node_modules/barrel-lib/beta.js": `export const Beta = "BETA";`,
    "node_modules/barrel-lib/gamma.js": `export const Gamma = "GAMMA";`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("result: ALPHA");

    // Add a second import from the barrel — Beta was previously deferred,
    // now needs to be loaded. The barrel file should be re-bundled with
    // Beta un-deferred.
    await c.expectReload(async () => {
      await dev.write(
        "index.ts",
        `
        import { Alpha, Beta } from 'barrel-lib';
        console.log('result: ' + Alpha + ' ' + Beta);
      `,
      );
    });
    await c.expectMessage("result: ALPHA BETA");

    // Add a third import
    await c.expectReload(async () => {
      await dev.write(
        "index.ts",
        `
        import { Alpha, Beta, Gamma } from 'barrel-lib';
        console.log('result: ' + Alpha + ' ' + Beta + ' ' + Gamma);
      `,
      );
    });
    await c.expectMessage("result: ALPHA BETA GAMMA");
  },
});

// A `sideEffects: false` package whose entry only re-exports. Nothing imports `Gamma`, so the barrel keeps a deferred
// export, and every build that gets to it has it again.
const barrelLib = {
  "node_modules/barrel-lib/package.json": JSON.stringify({
    name: "barrel-lib",
    version: "1.0.0",
    main: "./index.js",
    sideEffects: false,
  }),
  "node_modules/barrel-lib/index.js": `
    export { Alpha } from './alpha.js';
    export { Beta } from './beta.js';
    export { Gamma } from './gamma.js';
  `,
  "node_modules/barrel-lib/alpha.js": `export const Alpha = "ALPHA";`,
  "node_modules/barrel-lib/beta.js": `export const Beta = "BETA";`,
  "node_modules/barrel-lib/gamma.js": `export const Gamma = "GAMMA";`,
};

for (const separateSSRGraph of [false, true]) {
  // A client component that another one imports stays in the browser graph without its directive.
  devTest(`use client is removed from a file that a client component imports (separateSSRGraph: ${separateSSRGraph})`, {
    framework: {
      ...minimalFramework,
      serverComponents: { ...minimalFramework.serverComponents!, separateSSRGraph },
    },
    files: {
      "A.ts": `"use client"; import { B } from "./B"; export const A = "A" + B;`,
      "B.ts": `"use client"; export const B = "B1";`,
      "routes/index.ts": `
        import * as A from "../A";
        import * as B from "../B";
        export default () => new Response(Object.keys(A).join() + " " + Object.keys(B).join());
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals("A B");
      await dev.write("B.ts", `export const B = "B2";`);
      await dev.fetch("/").equals("A B");
      await dev.write("B.ts", `"use client"; export const B = "B3";`);
      await dev.fetch("/").equals("A B");
      await dev.write("A.ts", `"use client"; export const A = "A alone";`);
      await dev.write("B.ts", `export const B = "B4";`);
      await dev.fetch("/").equals("A B");
    },
  });
}

// Bun's parser takes this regular expression.
devTest("server: text that JavaScriptCore refuses does not abort the dev server", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `export default () => new Response("v1");`,
    "routes/other.ts": `export default () => new Response("other");`,
  },
  async test(dev) {
    await dev.fetch("/").equals("v1");
    await dev.write("routes/index.ts", `const r = /(/; export default () => new Response("v2 " + r);`);
    await dev.fetch("/other").equals("other");
    await dev.write("routes/index.ts", `export default () => new Response("v3");`);
    await dev.fetch("/").equals("v3");
  },
});

devTest("server: the error of every file that JavaScriptCore refuses is printed", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `import "../a"; import "../b"; export default () => new Response("v1");`,
    "a.ts": `export {};`,
    "b.ts": `export {};`,
  },
  async test(dev) {
    await dev.fetch("/").equals("v1");
    {
      await using _batch = await dev.batchChanges();
      await dev.write("a.ts", `export const a = /(/;`);
      await dev.write("b.ts", `export const b = /+/;`);
    }
    // They are printed in either order, and a wait consumes the lines before its match.
    const { cursor } = dev.output;
    await dev.output.waitForLine(/Invalid regular expression: missing \)/);
    dev.output.cursor = cursor;
    await dev.output.waitForLine(/Invalid regular expression: nothing to repeat/);
    await dev.fetch("/").equals("v1");
  },
});

for (const name of ["eval", "arguments"]) {
  // The import is named after the file.
  devTest(`server: a strict file that re-exports a file with the name ${name}`, {
    framework: minimalFramework,
    files: {
      "routes/index.ts": `import * as lib from "../lib.js"; export default () => Response.json(lib);`,
      "lib.js": `"use strict"; export * from "./${name}.js";`,
      [name + ".js"]: `export const value = "${name}";`,
    },
    async test(dev) {
      await dev.fetch("/").equals(JSON.stringify({ value: name }));
    },
  });
}

// The other files of the save are loaded without the one that is refused.
devTest("server: the files that come with text that JavaScriptCore refuses are loaded", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `export default () => new Response("v1");`,
    "routes/other.ts": `import { other } from "../other"; export default () => new Response(other);`,
    "other.ts": `export const other = "other 1";`,
  },
  async test(dev) {
    await dev.fetch("/").equals("v1");
    await dev.fetch("/other").equals("other 1");
    {
      await using _batch = await dev.batchChanges();
      // New, and imported by the refused file alone.
      await dev.write("helper.ts", `export const helper = "helper";`);
      await dev.write("other.ts", `export const other = "other 2";`);
      await dev.write(
        "routes/index.ts",
        `import { helper } from "../helper"; const r = /(/; export default () => new Response(helper + r);`,
      );
    }
    await dev.fetch("/other").equals("other 2");
    await dev.write(
      "routes/index.ts",
      `import { helper } from "../helper"; export default () => new Response("v3 " + helper);`,
    );
    await dev.fetch("/").equals("v3 helper");
  },
});

// The first request for /other makes a build in which the barrel has one more re-export. Nobody saved the barrel, so its
// importers do not run again.
devTest("barrel optimization: server: the first request for a route leaves the importers of its barrel as they are", {
  framework: minimalFramework,
  files: {
    "counter.ts": `
      import { Beta } from 'barrel-lib';
      let requests = 0;
      export const count = () => Beta + " request " + ++requests;
    `,
    "routes/index.ts": `
      import { count } from '../counter';
      export default function () {
        return new Response("index " + count());
      }
    `,
    "routes/other.ts": `
      import { Alpha } from 'barrel-lib';
      import { count } from '../counter';
      export default function () {
        return new Response("other " + Alpha + " " + count());
      }
    `,
    "routes/plain.ts": `
      export default function () {
        return new Response("plain");
      }
    `,
    ...barrelLib,
  },
  async test(dev) {
    await dev.fetch("/").equals("index BETA request 1");
    await dev.fetch("/").equals("index BETA request 2");
    // The first request for a route that does not import the barrel leaves counter.ts as it is.
    await dev.fetch("/plain").equals("plain");
    await dev.fetch("/").equals("index BETA request 3");
    // The first request for /other. Its build has the barrel again.
    await dev.fetch("/other").equals("other ALPHA BETA request 4");
    await dev.fetch("/").equals("index BETA request 5");
    // The second request for /other makes no build.
    await dev.fetch("/other").equals("other ALPHA BETA request 6");
  },
});

devTest("barrel optimization: multi-file imports preserved across rebuilds", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { Alpha } from 'barrel-lib';
      import { value } from './other';
      console.log('result: ' + Alpha + ' ' + value);
    `,
    "other.ts": `
      import { Beta } from 'barrel-lib';
      export const value = Beta;
    `,
    "node_modules/barrel-lib/package.json": JSON.stringify({
      name: "barrel-lib",
      version: "1.0.0",
      main: "./index.js",
      sideEffects: false,
    }),
    "node_modules/barrel-lib/index.js": `
      export { Alpha } from './alpha.js';
      export { Beta } from './beta.js';
      export { Gamma } from './gamma.js';
    `,
    "node_modules/barrel-lib/alpha.js": `export const Alpha = "ALPHA";`,
    "node_modules/barrel-lib/beta.js": `export const Beta = "BETA";`,
    "node_modules/barrel-lib/gamma.js": `export const Gamma = "GAMMA";`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("result: ALPHA BETA");

    // Edit only other.ts to also import Gamma. Alpha (from index.ts) must
    // still be available even though index.ts is not re-parsed.
    await c.expectReload(async () => {
      await dev.write(
        "other.ts",
        `
        import { Beta, Gamma } from 'barrel-lib';
        export const value = Beta + ' ' + Gamma;
      `,
      );
    });
    await c.expectMessage("result: ALPHA BETA GAMMA");
  },
});

devTest("barrel optimization: export star target not deferred (#27521)", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    // The user imports from consumer-lib, which is a non-barrel package
    // that imports QueryClient from outer-lib.
    "index.ts": `
      import { useQuery } from 'consumer-lib';
      console.log('result: ' + useQuery());
    `,
    // consumer-lib is NOT a barrel — it has real code that uses
    // QueryClient from outer-lib. This mirrors @refinedev/core
    // importing QueryClient from @tanstack/react-query.
    "node_modules/consumer-lib/package.json": JSON.stringify({
      name: "consumer-lib",
      version: "1.0.0",
      main: "./index.js",
    }),
    "node_modules/consumer-lib/index.js": `
      import { QueryClient } from 'outer-lib';
      export function useQuery() {
        const client = new QueryClient();
        return client instanceof QueryClient ? 'PASS' : 'FAIL';
      }
    `,
    // outer-lib is a barrel with sideEffects:false that re-exports
    // everything from inner-lib via export *. Mirrors @tanstack/react-query.
    "node_modules/outer-lib/package.json": JSON.stringify({
      name: "outer-lib",
      version: "1.0.0",
      main: "./index.js",
      sideEffects: false,
    }),
    "node_modules/outer-lib/index.js": `
      export * from 'inner-lib';
      export { Unrelated } from './unrelated.js';
    `,
    "node_modules/outer-lib/unrelated.js": `export const Unrelated = "X";`,
    // inner-lib is a barrel with sideEffects:false that re-exports
    // from submodules. Mirrors @tanstack/query-core. Without the fix,
    // the barrel optimizer defers queryClient.js because it doesn't
    // know inner-lib is an export-star target (source_index is not
    // set in dev-server mode), so QueryClient becomes undefined.
    "node_modules/inner-lib/package.json": JSON.stringify({
      name: "inner-lib",
      version: "1.0.0",
      main: "./index.js",
      sideEffects: false,
    }),
    "node_modules/inner-lib/index.js": `
      export { QueryClient } from './queryClient.js';
      export { Other } from './other.js';
    `,
    "node_modules/inner-lib/queryClient.js": `
      export class QueryClient { constructor() { this.ready = true; } }
    `,
    "node_modules/inner-lib/other.js": `export const Other = "OTHER";`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("result: PASS");
  },
});

devTest("barrel optimization: two export-from blocks pointing to the same source", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { invariant } from 'barrel-lib';
      console.log('got: ' + typeof invariant);
    `,
    "node_modules/barrel-lib/package.json": JSON.stringify({
      name: "barrel-lib",
      version: "1.0.0",
      main: "./index.js",
      sideEffects: false,
    }),
    "node_modules/barrel-lib/index.js": `
      export {
        createDataProperty,
        defineProperty,
      } from './utils.js';

      export { unrelated } from './other.js';

      export {
        invariant,
      } from './utils.js';
    `,
    "node_modules/barrel-lib/utils.js": `
      export function createDataProperty() {}
      export function defineProperty() {}
      export function invariant(cond, msg) {
        if (!cond) throw new Error(msg);
      }
    `,
    "node_modules/barrel-lib/other.js": `export const unrelated = "OTHER";`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("got: function");
  },
});

// Regression: #28886
// Consumer has TWO separate `import { X } from 'barrel'` statements for the
// same barrel. HMR deduplicates the second into the first; the second's
// import record is marked is_unused=true and never gets its path resolved.
// Barrel optimization then fails to see the named import from the dedup'd
// record and marks its target submodule as unused → submodule stays `{}` →
// the export is `undefined` at runtime.
devTest("barrel optimization: two import statements from the same barrel (#28886)", {
  // Flakes on darwin in CI (timing); fix is platform-agnostic, coverage via linux/windows/alpine.
  skip: ["darwin"],
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { Alpha } from 'barrel-lib';
      import { Beta } from 'barrel-lib';
      console.log('got: ' + Alpha() + ' ' + Beta());
    `,
    "node_modules/barrel-lib/package.json": JSON.stringify({
      name: "barrel-lib",
      version: "1.0.0",
      main: "./index.js",
      sideEffects: false,
    }),
    "node_modules/barrel-lib/index.js": `
      export { Alpha } from './alpha.js';
      export { Beta } from './beta.js';
      export { Gamma } from './gamma.js';
    `,
    "node_modules/barrel-lib/alpha.js": `export const Alpha = () => "ALPHA";`,
    "node_modules/barrel-lib/beta.js": `export const Beta = () => "BETA";`,
    "node_modules/barrel-lib/gamma.js": `export const Gamma = () => "GAMMA";`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("got: ALPHA BETA");
  },
});

// HMR lowering merges the statements of one import path into the first one. The
// import record of each later statement is never resolved.
const abBarrel = `export { a } from './a.js'; export { b } from './b.js';`;
const abPackage = (name: string, index: string) => ({
  [`node_modules/${name}/package.json`]: JSON.stringify({
    name,
    version: "1.0.0",
    main: "./index.js",
    sideEffects: false,
  }),
  [`node_modules/${name}/index.js`]: index,
  [`node_modules/${name}/inner.js`]: abBarrel,
  [`node_modules/${name}/a.js`]: `export const a = "A";`,
  [`node_modules/${name}/b.js`]: `export function b() {}`,
});

devTest("barrel optimization: export star after another statement of the same path", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { b as b1 } from 'named-first';
      import { b as b2 } from 'star-first';
      import { b as b3 } from 'star-twice';
      import { b as b4 } from './import-first';
      import { a as importLate } from 'parsed-first';
      const { b: b5 } = await importLate();
      console.log('got: ' + [b1, b2, b3, b4, b5].map(b => typeof b).join(' '));
    `,
    ...abPackage("named-first", `export { a } from './inner.js'; export * from './inner.js';`),
    ...abPackage("star-first", `export * from './inner.js'; export { a } from './inner.js';`),
    ...abPackage("star-twice", `import './inner.js'; export * from './inner.js'; export * from './inner.js';`),
    "import-first.ts": `
      import { a } from 'leaf';
      export * from 'leaf';
      export const own = a;
    `,
    ...abPackage("leaf", abBarrel),
    // parsed-first has deferred b.js by the time its a.js leads to late.ts.
    ...abPackage("parsed-first", abBarrel),
    "node_modules/parsed-first/a.js": `export const a = () => import('../../late');`,
    "late.ts": `
      import { a } from 'parsed-first';
      export * from 'parsed-first';
      export const own = a;
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("got: function function function function function");
  },
});
// The export that a merged import statement names has to reach the barrel that the first statement of its path and type names.
devTest("barrel optimization: merged import statements next to another type of the same barrel", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { a as importPlain } from 'plain';
      import { a as importTyped } from 'typed' with { type: "ts" };
      console.log('got: ' + (await importPlain()).got + ', ' + (await importTyped()).got);
    `,
    // Each barrel has deferred b.js by the time its a.js leads to the module that imports b.
    ...abPackage("plain", abBarrel),
    "node_modules/plain/a.js": `export const a = () => import('../../late-plain');`,
    "late-plain.ts": `
      import { a } from 'plain';
      import source from 'plain' with { type: "text" };
      import { b } from 'plain';
      export const got = typeof a + ' ' + typeof b + ' ' + source;
    `,
    ...abPackage("typed", abBarrel),
    "node_modules/typed/a.js": `export const a = () => import('../../late-typed');`,
    "late-typed.ts": `
      import { a } from 'typed' with { type: "ts" };
      import { b } from 'typed' with { type: "ts" };
      export const got = typeof a + ' ' + typeof b;
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("got: function function " + abBarrel + ", function function");
  },
});

devTest("barrel optimization: namespace re-export cycle through a star-exported module", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { x, y, deepValue } from 'loop-lib';
      import { keep } from 'loop-lib/w.js';
      import { other } from 'loop-lib/g.js';
      console.log('result: ' + typeof x + ' ' + y + ' ' + keep + ' ' + deepValue + ' ' + other);
    `,
    "node_modules/loop-lib/package.json": JSON.stringify({
      name: "loop-lib",
      version: "1.0.0",
      main: "./index.js",
      sideEffects: false,
    }),
    "node_modules/loop-lib/index.js": `
      export * from './t.js';
    `,
    "node_modules/loop-lib/t.js": `
      export { x } from './w.js';
      export * from './r.js';
      export * from './g.js';
    `,
    "node_modules/loop-lib/w.js": `
      import * as ns from './t.js';
      export { ns as x };
      export { keep } from './keep.js';
    `,
    "node_modules/loop-lib/keep.js": `
      export const keep = "KEEP";
    `,
    "node_modules/loop-lib/r.js": `
      export const y = "Y";
    `,
    "node_modules/loop-lib/g.js": `
      export { deepValue } from './deep.js';
      export { other } from './other.js';
    `,
    "node_modules/loop-lib/deep.js": `
      export const deepValue = "DEEP";
    `,
    "node_modules/loop-lib/other.js": `
      export const other = "OTHER";
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("result: object Y KEEP DEEP OTHER");
  },
});
// The dev server's runtime threw `$ERR_SSR_RESPONSE_EXPECTED(...)`, a name only src/js resolves: what the
// user saw was "ReferenceError: $ERR_SSR_RESPONSE_EXPECTED is not defined".
devTest("a render() that does not return a Response is reported as that", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      export default function () {
        return "not a response";
      }
    `,
  },
  async test(dev) {
    const response = await dev.fetch("/");
    const text = await response.text();
    expect({
      status: response.status,
      saysWhatIsWrong: text.includes("was expected to return a Response object"),
      referenceError: text.includes("is not defined"),
    }).toEqual({ status: 500, saysWhatIsWrong: true, referenceError: false });
  },
});
devTest("require() of a built-in module in server code returns what require() returns", {
  framework: minimalFramework,
  files: {
    "node_modules/cjsdep/package.json": JSON.stringify({ name: "cjsdep", main: "index.js" }),
    "node_modules/cjsdep/index.js": `
      var Stream = require("stream");
      var EventEmitter = require("events");
      var util = require("util");
      function DataStream() {}
      util.inherits(DataStream, Stream);
      module.exports = {
        stream: typeof Stream + ":" + typeof Stream.prototype,
        events: typeof EventEmitter + ":" + typeof EventEmitter.prototype,
        inherits: new DataStream() instanceof Stream,
      };
    `,
    "routes/index.ts": `
      import info from "cjsdep";
      import * as streamNamespace from "stream";
      export default function () {
        return new Response(JSON.stringify({ ...info, importReadable: typeof streamNamespace.Readable }));
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals({
      stream: "function:object",
      events: "function:object",
      inherits: true,
      importReadable: "function",
    });
  },
});
devTest("a route whose import throws on load throws that error again on the next request", {
  framework: minimalFramework,
  files: {
    "dep.cjs": `throw new Error("dep.cjs failed to load");`,
    "esm-dep.ts": `throw new Error("esm-dep.ts failed to load"); export const value = 1;`,
    // A top-level await that rejects, after the module started.
    "tla-dep.ts": `await Promise.resolve(); throw new Error("tla-dep.ts failed to load"); export const value = 1;`,
    // Reached through require(), so through the synchronous loader: a body that throws, and an import that throws.
    "sync-body.ts": `throw new Error("sync-body.ts failed to load"); export const value = 1;`,
    "sync-body.cjs": `module.exports = require("./sync-body.ts").value;`,
    "sync-import-dep.ts": `throw new Error("sync-import-dep.ts failed to load"); export const value = 1;`,
    "sync-import.ts": `export { value } from "./sync-import-dep.ts";`,
    "sync-import.cjs": `module.exports = require("./sync-import.ts").value;`,
    "routes/index.ts": `
      import dep from "../dep.cjs";
      export default function () {
        return new Response("dep: " + dep);
      }
    `,
    "routes/esm.ts": `
      import { value } from "../esm-dep.ts";
      export default function () {
        return new Response("esm-dep: " + value);
      }
    `,
    "routes/tla.ts": `
      import { value } from "../tla-dep.ts";
      export default function () {
        return new Response("tla-dep: " + value);
      }
    `,
    "routes/sync-body.ts": `
      import value from "../sync-body.cjs";
      export default function () {
        return new Response("sync-body: " + value);
      }
    `,
    "routes/sync-import.ts": `
      import value from "../sync-import.cjs";
      export default function () {
        return new Response("sync-import: " + value);
      }
    `,
  },
  async test(dev) {
    for (const [url, message] of [
      ["/", "dep.cjs failed to load"],
      ["/esm", "esm-dep.ts failed to load"],
      ["/tla", "tla-dep.ts failed to load"],
      ["/sync-body", "sync-body.ts failed to load"],
      ["/sync-import", "sync-import-dep.ts failed to load"],
    ]) {
      for (let i = 0; i < 2; i++) {
        const response = await dev.fetch(url);
        const text = await response.text();
        expect({ url, status: response.status, hasMessage: text.includes(message) }).toEqual({
          url,
          status: 500,
          hasMessage: true,
        });
      }
    }
    await dev.write("dep.cjs", `module.exports = "fixed";`);
    await dev.fetch("/").equals("dep: fixed");
    await dev.write("esm-dep.ts", `export const value = "fixed";`);
    await dev.fetch("/esm").equals("esm-dep: fixed");
    await dev.write("tla-dep.ts", `await Promise.resolve(); export const value = "fixed";`);
    await dev.fetch("/tla").equals("tla-dep: fixed");
    await dev.write("sync-body.ts", `export const value = "fixed";`);
    await dev.fetch("/sync-body").equals("sync-body: fixed");
    await dev.write("sync-import-dep.ts", `export const value = "fixed";`);
    await dev.fetch("/sync-import").equals("sync-import: fixed");
  },
});
devTest("a route module that throws when a save reloads it is reported and recovers", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      export default function () {
        return new Response("index v1");
      }
    `,
    "routes/other.ts": `
      export default function () {
        return new Response("other v1");
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("index v1");
    await dev.fetch("/other").equals("other v1");
    {
      await using batch = await dev.batchChanges();
      await dev.write(
        "routes/index.ts",
        `
          throw new Error("thrown at module scope");
          export default function () {
            return new Response("index v2");
          }
        `,
      );
      await dev.patch("routes/other.ts", { find: "v1", replace: "v2" });
    }
    const failed = await dev.fetch("/");
    expect(await failed.text()).toContain("thrown at module scope");
    expect(failed.status).toBe(500);
    await dev.fetch("/other").equals("other v2");
    await dev.write(
      "routes/index.ts",
      `
        export default function () {
          return new Response("index v3");
        }
      `,
    );
    await dev.fetch("/").equals("index v3");
  },
});
devTest("a route loads after a request for it was answered with 413", {
  files: {
    "routes/about.ts": `
      export default function () {
        return new Response("about");
      }
    `,
    "routes/other.ts": `
      export default function () {
        return new Response("other");
      }
    `,
    "bun.app.ts": `
      export default {
        maxRequestBodySize: 1024,
        app: { framework: ${JSON.stringify(minimalFramework)} },
      };
    `,
  },
  async test(dev) {
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const socket = net.connect(dev.port, "localhost", () => {
      socket.write("POST /about HTTP/1.1\r\nHost: localhost\r\nContent-Length: 999999\r\n\r\n");
    });
    let data = "";
    socket.on("data", chunk => (data += chunk));
    socket.on("error", reject);
    socket.on("close", () => resolve(data.split("\r\n")[0]));
    expect(await promise).toBe("HTTP/1.1 413 Request Entity Too Large");

    await dev.fetch("/other").equals("other");
    await dev.fetch("/about").equals("about");
  },
});
// "loop" is a symlink to itself, so kqueue can't open the directory to watch it.
devTest("recovers from importing a file in a directory that can't be opened", {
  skip: ["win32"],
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { abc } from './loop/second';
      console.log('value: ' + abc);
    `,
  },
  async test(dev) {
    fs.symlinkSync("loop", dev.join("loop"));
    await using c = await dev.client("/", {
      errors: [`index.ts:1:21: error: Could not resolve: "./loop/second"`],
    });

    await c.expectReload(async () => {
      await dev.write("index.ts", `console.log('value: ' + 456);`);
    });

    await c.expectMessage("value: 456");
  },
});

// Compiling nesting away writes the parent selector for each `&`. With two per level the printer
// stops at its expansion limit.
devTest("editing an @imported stylesheet recovers from a failed CSS print", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["main.css"],
      body: "hello",
    }),
    "main.css": `@import "./child.css";\nbody { margin: 0; }\n`,
    "child.css": "&:is(.a, &.b) {\n".repeat(20) + "color: red;\n" + "}\n".repeat(20),
  },
  async test(dev) {
    await using c = await dev.client("/", {
      errors: ["main.css: error: Failed to generate CSS for this file (PrintError)"],
    });

    await c.expectReload(async () => {
      await dev.write("child.css", ".visible { color: blue; }\n", { dedent: false, errors: null });
    });
    await c.style(".visible").color.expect.toBe("#00f");
  },
});

devTest("an @imported stylesheet recovers from a parse error", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["main.css"],
      body: "hello",
    }),
    "main.css": `@import "./child.css";\nbody { margin: 0; }\n`,
    "child.css": `.fine { color: red; }\n`,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(200);
    await dev.write("child.css", `.fine {\n color`, { dedent: false });
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.write("child.css", `.fine { color: blue; }\n`, { dedent: false });
    await using c = await dev.client("/");
    await c.style(".fine").color.expect.toBe("#00f");
    // Every later save must rebuild main.css too, not only the first one.
    for (const color of ["green", "tan", "red"]) {
      await dev.write("child.css", `.fine { color: ${color}; }\n`, { dedent: false });
      await c.style(".fine").color.expect.toBe(color);
    }
  },
});

// Changing index.ts makes the route trace its stylesheets again while main.css is in a failed state.
devTest("dev server survives a css parse error with an edge adjustment", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["main.css"],
      scripts: ["index.ts"],
      body: "hello",
    }),
    "index.ts": `import.meta.hot.accept();\n`,
    "main.css": `@import "./child.css";\nbody { margin: 0; }\n`,
    "child.css": `.fine { color: red; }\n`,
    "b.css": `.b { color: green; }\n`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.style(".fine").color.expect.toBe("red");
    {
      await using _batch = await dev.batchChanges({
        errors: ["main.css:5:1: error: Unexpected end of input"],
      });
      await dev.write("main.css", `@import "./child.css";\nbody {\n color: red;\n background-color\n}\n`, {
        dedent: false,
      });
      await dev.write("index.ts", `import.meta.hot.accept();\nimport "./b.css";\n`, { dedent: false });
    }
    await c.style(".fine").color.expect.toBe("red");
    await c.style(".b").color.expect.toBe("green");
    await dev.write("main.css", `@import "./child.css";\nbody { margin: 0; }\n`, { dedent: false });
    await c.style(".fine").color.expect.toBe("red");
  },
});

devTest("dev server survives a css resolution error with an edge adjustment", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["main.css"],
      scripts: ["index.ts"],
      body: "hello",
    }),
    "index.ts": `import.meta.hot.accept();\n`,
    "main.css": `@import "./child.css";\nbody { margin: 0; }\n`,
    "child.css": `.fine { color: red; }\n`,
    "b.css": `.b { color: green; }\n`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.style(".fine").color.expect.toBe("red");
    {
      await using _batch = await dev.batchChanges({
        errors: ['main.css:1:1: error: Could not resolve: "./missing.css"'],
      });
      await dev.write("main.css", `@import "./missing.css";\nbody { margin: 0; }\n`, { dedent: false });
      await dev.write("index.ts", `import.meta.hot.accept();\nimport "./b.css";\n`, { dedent: false });
    }
    await c.style(".fine").color.expect.toBe("red");
    await c.style(".b").color.expect.toBe("green");
    await dev.write("main.css", `@import "./child.css";\nbody { margin: 0; }\n`, { dedent: false });
    await c.style(".fine").color.expect.toBe("red");
  },
});

devTest("a CommonJS module can use the automatic JSX runtime", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import element from "./commonjs.jsx";
      console.log(element);
    `,
    "commonjs.jsx": `module.exports = <commonjs />;`,
    "node_modules/react/jsx-dev-runtime.js": `exports.jsxDEV = tag => tag;`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("commonjs");
  },
});
// The dev server builds its define table from the env map once. Assigning to a proxy variable frees the map's value.
const startupProxy = "http://proxy-at-startup.example:8080/" + Buffer.alloc(120, "a").toString();
async function clientBundle(dev: Dev) {
  const html = await dev.fetch("/").text();
  const scripts = [...html.matchAll(/src="([^"]+\.js)"/g)];
  expect(scripts).toHaveLength(1);
  return dev.fetch(scripts[0][1]).text();
}
devTest("inlined env var survives a runtime process.env write to a proxy variable", {
  files: {
    "bunfig.toml": `
      [serve.static]
      env = "inline"
    `,
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `console.log("v1", process.env.HTTPS_PROXY);`,
    "bun.app.ts": `
      import html from "./index.html";
      export default {
        static: { "/": html },
        fetch(req) {
          if (new URL(req.url).pathname === "/set-proxy") {
            process.env.HTTPS_PROXY = "http://changed-at-runtime.example:1/";
            return new Response("ok");
          }
          return new Response("Not Found", { status: 404 });
        },
      };
    `,
  },
  htmlFiles: [],
  env: { HTTPS_PROXY: startupProxy },
  async test(dev) {
    const before = await clientBundle(dev);
    expect(before).toContain('"v1"');
    expect(before).toContain(startupProxy);

    await dev.fetch("/set-proxy").equals("ok");

    await dev.write("index.ts", `console.log("v2", process.env.HTTPS_PROXY);`);
    const after = await clientBundle(dev);
    expect(after).toContain('"v2"');
    expect(after).toContain(startupProxy);
  },
});

// An unresolved CSS url() is passed to the directory watcher. The HTML scanner joins a rooted src to the project root.
devTest("recovers from an unresolved css url() and html script src longer than the path buffer", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["styles.css"],
      scripts: ["/" + Buffer.alloc(MAX_PATH_BYTES + 1024, "a").toString() + ".js"],
    }),
    "styles.css": `
      body {
        background-image: url(${Buffer.alloc(MAX_PATH_BYTES + 1024, "a").toString()});
      }
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    // The stylesheet is bundled and watched only after the page's imports resolve.
    await dev.write("index.html", emptyHtmlFile({ styles: ["styles.css"] }), { errors: null });
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.write("styles.css", `body { color: blue; }`);
    expect((await dev.fetch("/")).status).toBe(200);
  },
});
