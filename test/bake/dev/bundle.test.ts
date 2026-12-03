// Bundle tests are tests concerning bundling bugs that only occur in DevServer.
import { expect } from "bun:test";
import { isLinux, MAX_PATH_BYTES } from "harness";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { Dev, devTest, emptyHtmlFile, minimalFramework } from "../bake-harness";

// Only the Linux watcher names a file that is created in a directory that it watches. On macOS and Windows the dev
// server learns that a deleted file is back from an import that failed to resolve relative to that directory.
const watcherDoesNotNameNewFiles: ("win32" | "darwin")[] = ["win32", "darwin"];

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
      expect(chunk).toMatch(/default:\s*(function|class)\s*MOVE/);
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
// Regression test: DirectoryWatchStore.Dep.source_file_path borrows the key
// string from IncrementalGraph.bundled_files. When a client-component boundary
// is demoted (its "use client" directive is removed) the server graph calls
// disconnect_and_delete_client_file which frees that key. Previously the
// Dep was left pointing at freed memory, and the next directory-watch event
// that re-resolved that Dep read it (use-after-free, caught by ASAN).
devTest("removing 'use client' from a component with a pending resolution failure", {
  // separateSSRGraph is required so the "use client" file is parsed with the
  // browser target; otherwise the resolution failure is attributed to the
  // server graph and the client-graph key is never borrowed.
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
    // source_file_path is the client graph's key for Comp.ts.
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
    // frees the key string that the Comp.ts Dep still references.
    await dev.write(
      "components/Comp.ts",
      `
        export const marker = "no-client";
      `,
      { errors: null },
    );

    // Create the previously-missing file. The components/ directory watch
    // is still alive (Sibling's Dep), so HotReloadEvent.processFileList
    // walks every Dep for components/ and dereferences each
    // source_file_path. Under ASAN the stale Comp.ts client-graph Dep is
    // a heap-use-after-free here and the dev server aborts.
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
devTest("attribute loader survives a rebuild", {
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import text from "./data.json" with { type: "text" };
      console.log(typeof text + " " + text);
    `,
    "data.json": `{"a":1}`,
  },
  async test(dev) {
    await using c = await dev.client("/", {});
    await c.expectMessage(`string {"a":1}`);
    await c.expectReload(async () => {
      await dev.write("data.json", `{"a":2}`);
    });
    await c.expectMessage(`string {"a":2}`);
  },
});
devTest("editing an html file imported with the text loader (#22533, #24893)", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
      body: "<p>root document</p>",
    }),
    "index.ts": `
      import html from "./app.html" with { type: "text" };
      console.log(html);
    `,
    "app.html": "<div>first</div>",
  },
  htmlFiles: ["index.html"],
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("<div>first</div>");

    // A save used to bundle app.html with the html loader of its extension.
    for (const text of ["<div>second</div>", "<div>third</div>"]) {
      await c.expectReload(async () => {
        await dev.write("app.html", text);
      });
      await c.expectMessage(text);
      await dev.fetch("/").expect.toInclude("<p>root document</p>");
    }
  },
});
devTest("a saved file keeps the text loader that its imports ask for (#23299, #24893)", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import template from "./template.mustache" with { type: "text" };
      import data from "./data.json" with { type: "text" };
      import snippet from "./snippet.ts" with { type: "text" };
      import styles from "./styles.css" with { type: "text" };
      import { snippet as sameSnippet } from "./second-importer.ts";
      console.log(template);
      console.log(typeof data + ":" + data);
      console.log(snippet);
      console.log(styles);
      console.log("second importer:" + (sameSnippet === snippet));
      import("./lazy.ts", { with: { type: "text" } }).then(lazy => console.log("lazy:" + lazy.default));
    `,
    "second-importer.ts": `
      import snippet from "./snippet.ts" with { type: "text" };
      export { snippet };
    `,
    "template.mustache": "{{first}}",
    "data.json": `{"version":1}`,
    "snippet.ts": `console.log("snippet ran");`,
    "styles.css": "body{color:red}",
    "lazy.ts": `console.log("lazy ran");`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    // What index.ts logs for each file, in the order of its imports.
    const logged = {
      "template.mustache": "{{first}}",
      "data.json": 'string:{"version":1}',
      "snippet.ts": 'console.log("snippet ran");',
      "styles.css": "body{color:red}",
      "second-importer.ts": "second importer:true",
      "lazy.ts": 'lazy:console.log("lazy ran");',
    };
    await c.expectMessage(...Object.values(logged));

    // A save used to use the loader of the extension: an asset URL, an object, a module that runs, a stylesheet.
    for (const [file, contents, message] of [
      ["template.mustache", "{{second}}", "{{second}}"],
      ["data.json", `{"version":2}`, 'string:{"version":2}'],
      ["snippet.ts", `console.log("snippet ran again");`, 'console.log("snippet ran again");'],
      ["styles.css", "body{color:blue}", "body{color:blue}"],
      ["lazy.ts", `console.log("lazy ran again");`, 'lazy:console.log("lazy ran again");'],
    ] as const) {
      await c.expectReload(async () => {
        await dev.write(file, contents);
      });
      logged[file] = message;
      await c.expectMessage(...Object.values(logged));
    }
  },
});
devTest("a saved file keeps the json, file, js, ts or jsonc loader that its import asks for", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import config from "./config.txt" with { type: "json" };
      import url from "./note.txt" with { type: "file" };
      import { x } from "./app.txt" with { type: "js" };
      import { n } from "./typed.js" with { type: "ts" };
      import commented from "./commented.json" with { type: "jsonc" };
      console.log("json:" + config.version);
      console.log("file:" + /^\\/_bun\\/asset\\/.+\\.txt$/.test(url));
      console.log("js:" + x);
      console.log("ts:" + n);
      console.log("jsonc:" + commented.version);
    `,
    "config.txt": `{"version":1}`,
    "note.txt": `note 1`,
    "app.txt": `export const x = 1;`,
    "typed.js": `export const n: number = 1;`,
    "commented.json": `// a comment\n{"version":1}`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    const logged = {
      "config.txt": "json:1",
      "note.txt": "file:true",
      "app.txt": "js:1",
      "typed.js": "ts:1",
      "commented.json": "jsonc:1",
    };
    await c.expectMessage(...Object.values(logged));

    // The second save of a file finds what the first save left in the graph.
    for (const version of [2, 3]) {
      for (const [file, contents, message] of [
        ["config.txt", `{"version":${version}}`, "json:" + version],
        ["note.txt", `note ${version}`, "file:true"],
        ["app.txt", `export const x = ${version};`, "js:" + version],
        ["typed.js", `export const n: number = ${version};`, "ts:" + version],
        ["commented.json", `// a comment\n{"version":${version}}`, "jsonc:" + version],
      ] as const) {
        await c.expectReload(async () => {
          await dev.write(file, contents, { dedent: false });
        });
        logged[file] = message;
        await c.expectMessage(...Object.values(logged));
      }
    }
  },
});
devTest("dropping an import attribute rebundles the file with its extension's loader", {
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import t from "./data.ts" with { type: "text" };
      console.log("t:" + typeof t);
    `,
    "data.ts": `
      export const x = 1;
      console.log("data ran");
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("t:string");

    // data.ts is cached as a text module; the importer no longer asks for that loader.
    await c.expectReload(async () => {
      await dev.write(
        "index.ts",
        `
          import { x } from "./data.ts";
          console.log("x:" + x);
        `,
      );
    });
    await c.expectMessage("data ran", "x:1");

    await c.expectReload(async () => {
      await dev.write(
        "data.ts",
        `
          export const x = 2;
          console.log("data ran");
        `,
      );
    });
    await c.expectMessage("data ran", "x:2");
  },
});
// A table of edit sequences. Each row is a small app of its own: a file that two modules, a.ts and b.ts, import with
// a type, with no type, or not at all. The dev server has one module for each file. A step names the loader that the
// importers in use ask for after its edit, or the loader of that one module where they ask for two. The same step of
// all rows is one batch of saves.
type Ask = "no" | "plain" | "typed" | "other";
type Asked = Exclude<Ask, "no">;
interface Shape {
  a: Ask;
  b: Ask;
  /** The importers that the app imports. */
  linked: ("a" | "b")[];
}
interface Edit extends Partial<Shape> {
  /** Saves the file. */
  save?: true;
  /** Saves importers with the imports that they have. */
  touch?: ("a" | "b")[];
}
/** `today` marks a step that is right one save late: until then the module has the loader `late`. */
type Step = [edit: Edit, loaderOfTheModule: Asked | null, today?: { late: Asked }];
const save: Edit = { save: true };
// prettier-ignore
const importAttributeSequences: [name: string, start: Partial<Shape>, ...steps: Step[]][] = [
  ["the file is saved", { b: "typed" },
    [save, "typed"], [save, "typed"]],
  ["the import adds a type", { b: "plain" },
    [{ b: "typed" }, "typed"], [save, "typed"]],
  ["the import drops its type", { b: "typed" },
    [{ b: "plain" }, "plain"], [save, "plain"]],
  ["the import changes its type", { b: "typed" },
    [{ b: "other" }, "other"], [save, "other"]],
  ["the import moves to another module", { b: "typed" },
    [{ a: "typed" }, "typed"], [{ b: "no" }, "typed"], [save, "typed"]],
  ["the import goes away and comes back with no type", { b: "typed" },
    [{ b: "no" }, null], [{ b: "plain" }, "plain"], [save, "plain"]],
  ["the import goes away and comes back with its type", { b: "typed" },
    [{ b: "no" }, null], [save, null], [{ b: "typed" }, "typed"]],
  ["a second importer asks for the same type", { b: "typed" },
    [{ a: "typed" }, "typed"], [{ touch: ["b"] }, "typed"], [save, "typed"], [{ save: true, touch: ["a", "b"] }, "typed"]],

  // A saved file waits for what its imports ask for when the batch also changed a module in use that imports it.
  // The import records of the batch and the edges of the other importers then say what the file is. The importers
  // ask for a loader of the file, or did before: a file that had no such import is bundled at once, and a type
  // that its import gets in that batch is one save late.
  ["a type is dropped in the batch that saves the file", { b: "typed" },
    [{ b: "plain", save: true }, "plain"], [save, "plain"]],
  ["a type is changed in the batch that saves the file", { b: "typed" },
    [{ b: "other", save: true }, "other"], [{ touch: ["b"] }, "other"]],
  ["a type is added in the batch that saves the file", { b: "plain" },
    [{ b: "typed", save: true }, "typed", { late: "plain" }], [{ touch: ["b"] }, "typed"], [save, "typed"]],
  ["two importers drop the type in the batch that saves the file", { a: "typed", b: "typed" },
    [{ a: "plain", b: "plain", save: true }, "plain"], [save, "plain"]],
  ["two importers ask for two loaders in the batch that saves the file", { a: "typed", b: "typed" },
    [{ a: "other", save: true, touch: ["b"] }, "plain"], [save, "plain"], [{ a: "typed" }, "typed"]],
  ["one of two importers changes its type in the batch that saves the file", { a: "typed", b: "typed" },
    [{ b: "other", save: true }, "plain"], [save, "plain"], [{ a: "other" }, "other"]],

  // An import makes the module again when every other importer in use asks for the same. The graph knows what an
  // importer asked for in its bundle before, so two importers that change in one batch get the module at the next
  // save of one of them, or of the file.
  ["two importers drop the type in one batch", { a: "typed", b: "typed" },
    [{ a: "plain", b: "plain" }, "plain", { late: "typed" }], [save, "plain"]],
  ["two importers add the type in one batch", { a: "plain", b: "plain" },
    [{ a: "typed", b: "typed" }, "typed", { late: "plain" }], [{ touch: ["a"] }, "typed"], [save, "typed"]],
  ["two importers change the type in one batch", { a: "typed", b: "typed" },
    [{ a: "other", b: "other" }, "other", { late: "typed" }], [save, "other"]],
  ["the import moves to another module in one batch and drops its type", { b: "typed" },
    [{ a: "plain", b: "no" }, "plain", { late: "typed" }], [{ touch: ["a"] }, "plain"], [save, "plain"]],

  // Two imports that ask for two loaders get one module: the one that is there, and the one of the extension
  // after a save of the file.
  ["a second importer asks for no type", { b: "typed" },
    [{ a: "plain" }, "typed"], [{ touch: ["b"] }, "typed"], [{ touch: ["a", "b"] }, "typed"],
    [save, "plain"], [{ touch: ["b"] }, "plain"], [{ a: "typed" }, "typed"]],
  ["the first importer drops its type, the second asks for none", { b: "typed" },
    [{ a: "plain" }, "typed"], [{ b: "plain" }, "plain"], [save, "plain"]],
  ["the second importer, which asks for no type, removes its import", { b: "typed" },
    [{ a: "plain" }, "typed"], [{ a: "no" }, "typed"], [save, "typed"]],
  ["the importers change places in one batch", { b: "typed" },
    [{ a: "plain" }, "typed"], [{ a: "typed", b: "plain" }, "plain"], [save, "plain"]],
  // Nothing bundles the file when the import that it has its module for goes away. The next save of the importer
  // that is left, or of the file, makes the module that this importer asks for.
  ["the first importer removes its import, the second asks for no type", { b: "typed" },
    [{ a: "plain" }, "typed"], [{ b: "no" }, "plain", { late: "typed" }], [{ touch: ["a"] }, "plain"], [save, "plain"]],
  ["the first importer removes its import, then the file is saved", { b: "typed" },
    [{ a: "plain" }, "typed"], [{ b: "no" }, "plain", { late: "typed" }], [save, "plain"]],

  // A module that the app imports no more does not count.
  ["the app stops importing the importer that asks for no type", { b: "typed" },
    [{ a: "plain" }, "typed"], [{ linked: ["b"] }, "typed"], [save, "typed"], [{ touch: ["b"] }, "typed"],
    [{ save: true, touch: ["a", "b"] }, "typed"]],
  ["the app stops importing the importer that asks for the type", { b: "typed" },
    [{ a: "plain" }, "typed"], [{ linked: ["a"] }, "plain", { late: "typed" }], [save, "plain"]],
  ["a type is added after the app stopped importing the other importer", { a: "plain", b: "plain" },
    [{ linked: ["b"] }, "plain"], [{ b: "typed" }, "typed"], [save, "typed"]],
  ["a module that the app does not import asks for no type", { b: "typed" },
    [{ linked: ["b"] }, "typed"], [{ a: "plain" }, "typed"], [save, "typed"]],
  ["no module that the app imports has the import, and one asks for no type", { b: "typed" },
    [{ linked: [] }, null], [{ a: "plain" }, null], [{ linked: ["b"] }, "typed"], [save, "typed"]],
  ["a module drops its type while the app does not import it", { b: "typed" },
    [{ linked: [] }, null], [{ b: "plain" }, null], [{ linked: ["b"] }, "plain"], [save, "plain"]],
  // A module that comes back gets the module that was made for the other importer. The graph learns at the end of a
  // bundle which modules the app imports.
  ["the app changes from one importer to the other and back", { a: "typed", b: "plain", linked: ["a"] },
    [{ linked: ["b"] }, "plain", { late: "typed" }], [{ touch: ["b"] }, "plain"],
    [{ linked: ["a"] }, "typed", { late: "plain" }], [save, "typed"]],
  ["an importer changes its type in the batch that takes it out of the app", { b: "plain" },
    [{ a: "plain", b: "typed", linked: ["a"] }, "plain", { late: "typed" }], [{ touch: ["a"] }, "plain"]],
  ["a module that the app does not import changes its type in the batch that gives another module the import",
    { a: "typed" },
    [{ linked: ["b"] }, null], [{ a: "plain", b: "typed" }, "typed", { late: "plain" }], [{ touch: ["b"] }, "typed"]],

  // While no module in use imports a file, its module stays as it is when the file alone is saved. When a batch
  // saves the file with a module that imports it, the imports of every such module count.
  ["the import comes back with no type in the batch that saves the file", { b: "typed" },
    [{ b: "no" }, null], [{ b: "plain", save: true }, "plain"], [save, "plain"]],
  ["a module drops its type in the batch that saves the file, while the app does not import it", { b: "typed" },
    [{ linked: [] }, null], [{ b: "plain", save: true }, null], [{ linked: ["b"] }, "plain"]],
  ["the file is saved while the app does not import its importer", { b: "typed" },
    [{ linked: [] }, null], [save, null], [{ linked: ["b"] }, "typed"], [save, "typed"]],
  ["the file is saved, then its importer drops the type, while the app does not import the importer", { b: "typed" },
    [{ linked: [] }, null], [save, null], [{ b: "plain" }, null], [{ linked: ["b"] }, "plain"]],
];
// Where the importers in use agree, a step names what they ask for.
for (const [name, start, ...steps] of importAttributeSequences) {
  const shape = { a: "no", b: "no", linked: ["a", "b"], ...start } as Shape;
  steps.forEach(([{ save, touch, ...edit }, loader], step) => {
    Object.assign(shape, edit);
    const asks = new Set(shape.linked.map(name => shape[name]).filter(ask => ask !== "no"));
    if (asks.size === 1 && !asks.has(loader!)) {
      throw new Error(`${name}, step ${step}: the importers in use ask for ${[...asks]}`);
    }
  });
}

interface Pair {
  name: string;
  file: string;
  content: (version: number) => string;
  typed: string;
  other: string;
  /** The loader that made `value`, and the version of the file that it read. */
  loaderOf: (value: any) => [Asked, number?];
}
const versionIn = (text: string) => Number(/v"?: ?(\d+)/.exec(text)![1]);
const importAttributePairs: Pair[] = [
  {
    name: "a json file as text",
    file: "data.json",
    content: version => `{"v":${version}}`,
    typed: "text",
    other: "file",
    loaderOf: value =>
      typeof value === "object" ? ["plain", value.v] : value.startsWith("{") ? ["typed", versionIn(value)] : ["other"],
  },
  {
    name: "a text file as a module",
    file: "data.txt",
    content: version => `export default { v: ${version} };`,
    typed: "js",
    other: "file",
    loaderOf: value =>
      typeof value === "object"
        ? ["typed", value.v]
        : value.startsWith("export")
          ? ["plain", versionIn(value)]
          : ["other"],
  },
  {
    name: "a script as text",
    file: "data.ts",
    content: version => `export default { v: ${version} };`,
    typed: "text",
    other: "file",
    loaderOf: value =>
      typeof value === "object"
        ? ["plain", value.v]
        : value.startsWith("export")
          ? ["typed", versionIn(value)]
          : ["other"],
  },
];

function importAttributeTable(pair: Pair) {
  const rows = importAttributeSequences.map(([name, start, ...steps], i) => ({
    name,
    dir: `row${i}`,
    shape: { a: "no", b: "no", linked: ["a", "b"], ...start } as Shape,
    steps,
    version: 1,
    touched: { a: 0, b: 0 },
  }));
  type Row = (typeof rows)[number];
  const importer = (row: Row, name: "a" | "b") => {
    const ask = row.shape[name];
    const attribute = ask === "typed" ? pair.typed : ask === "other" ? pair.other : null;
    return ask === "no"
      ? `export default () => null; // ${row.touched[name]}\n`
      : `import value from "./${pair.file}"${attribute ? ` with { type: "${attribute}" }` : ""};\n` +
          `export default () => value; // ${row.touched[name]}\n`;
  };
  const filesOf = (row: Row): Record<string, string> => ({
    [`${row.dir}/root.ts`]:
      row.shape.linked.map(name => `import ${name} from "./${name}.ts";\n`).join("") +
      `export default () => ({ ${row.shape.linked.map(name => `${name}: ${name}()`).join(", ")} });\n`,
    [`${row.dir}/a.ts`]: importer(row, "a"),
    [`${row.dir}/b.ts`]: importer(row, "b"),
    [`${row.dir}/${pair.file}`]: pair.content(row.version),
  });
  const imports = rows.map((row, i) => `import row${i} from "./${row.dir}/root.ts";\n`).join("");
  const all = `[${rows.map((_, i) => `row${i}()`).join(", ")}]`;
  /** What each importer of each row gets, as "a: typed 2, b: typed 2". */
  const describe = (values: Record<string, any>[]) =>
    Object.fromEntries(
      rows.map((row, i) => [
        row.name,
        Object.entries(values[i])
          .map(([name, value]) => `${name}: ${value === null ? "no import" : pair.loaderOf(value).join(" ")}`)
          .join(", "),
      ]),
    );
  /** The same for the module that the table names. A copied file has a url, which names no version. */
  const want = (step: number) =>
    Object.fromEntries(
      rows.map(row => {
        const [, right, today] = row.steps[Math.min(Math.max(step, 0), row.steps.length - 1)];
        const asks = new Set(row.shape.linked.map(name => row.shape[name]).filter(ask => ask !== "no"));
        const module = step < 0 ? [...asks][0] : step < row.steps.length && today ? today.late : right;
        return [
          row.name,
          row.shape.linked
            .map(name => {
              if (row.shape[name] === "no") return `${name}: no import`;
              return `${name}: ${module}${module === "other" ? "" : " " + row.version}`;
            })
            .join(", "),
        ];
      }),
    );
  /** Applies step `step` of each row that has one. Returns the files to write. */
  const edit = (step: number) => {
    const writes: Record<string, string> = {};
    for (const row of rows) {
      if (step >= row.steps.length) continue;
      const before = filesOf(row);
      const { save, touch, ...shape } = row.steps[step][0];
      Object.assign(row.shape, shape);
      if (save) row.version++;
      for (const name of touch ?? []) row.touched[name]++;
      const after = filesOf(row);
      for (const file in after) if (after[file] !== before[file]) writes[file] = after[file];
    }
    return writes;
  };
  const steps = Math.max(...rows.map(row => row.steps.length));
  const files = Object.assign({}, ...rows.map(filesOf)) as Record<string, string>;
  /** The message of a step that fails: the rows that differ and that are marked late at this step. */
  const late = (step: number, got: Record<string, string>, wanted: Record<string, string>) => {
    const marked = rows.filter(row => row.steps[step]?.[2] && got[row.name] !== wanted[row.name]).map(row => row.name);
    return marked.length === 0
      ? undefined
      : "Marked late at this step. Remove the marker of a row that now gets what its importers ask for: " +
          marked.join(", ");
  };
  return { imports, all, describe, want, edit, steps, files, late };
}

for (const [pair, server] of [
  [importAttributePairs[0], false],
  [importAttributePairs[1], false],
  [importAttributePairs[2], true],
] as const) {
  const table = importAttributeTable(pair);
  devTest(`import attributes over a sequence of edits: ${pair.name}${server ? " in a server file" : ""}`, {
    framework: server ? minimalFramework : undefined,
    files: {
      ...(server
        ? {
            "routes/index.ts": `${table.imports.replaceAll(`"./`, `"../`)}export default () => Response.json(${table.all});\n`,
          }
        : {
            "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
            "index.ts": `${table.imports}console.log(JSON.stringify(${table.all}));\n`,
          }),
      ...table.files,
    },
    async test(dev) {
      // Each write of a batch adds a listener.
      dev.setMaxListeners(Object.keys(table.files).length);
      await using c = server ? null : await dev.client("/");
      const read = async () => (c ? JSON.parse(await c.getStringMessage()) : await dev.fetch("/").json());
      expect(table.describe(await read())).toEqual(table.want(-1));
      for (let step = 0; step < table.steps; step++) {
        const writes = async () => {
          await using batch = await dev.batchChanges();
          for (const [file, contents] of Object.entries(table.edit(step))) {
            await dev.write(file, contents, { dedent: false });
          }
        };
        await (c ? c.expectReload(writes) : writes());
        const [got, wanted] = [table.describe(await read()), table.want(step)];
        expect({ step, ...got }, table.late(step, got, wanted)).toEqual({ step, ...wanted });
      }
    },
  });
}
devTest("a file imported with a type is deleted in the batch that saves its importer", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import text from "./data.json" with { type: "text" };
      console.log(typeof text + " " + text);
    `,
    "data.json": `{"a":1}`,
  },
  async test(dev) {
    {
      await using c = await dev.client("/");
      await c.expectMessage(`string {"a":1}`);
    }

    // data.json waits for what index.ts asks for now, so the directory is read again before the bundle: index.ts
    // does not find the file.
    {
      await using batch = await dev.batchChanges({ errors: null });
      await dev.write(
        "index.ts",
        `
          import text from "./data.json" with { type: "text" };
          console.log(typeof text + " " + text); // saved
        `,
      );
      await dev.delete("data.json");
    }
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.write("data.json", `{"a":2}`, { errors: null });

    await using c = await dev.client("/");
    await c.expectMessage(`string {"a":2}`);
  },
});
// A file that waits makes the resolver read its directory again. Another file of that directory that is gone then
// fails as an entry point, before any parse. Each graph that has a module of it hears of that, with and without an
// onResolve plugin that sees the path first.
for (const plugin of [false, true]) {
  devTest(
    `a file is deleted in the batch that saves a file of its directory with its importer${plugin ? " (onResolve plugin)" : ""}`,
    {
      framework: minimalFramework,
      pluginFile: plugin
        ? `
            export default [
              {
                name: "sees every path",
                setup(build) {
                  build.onResolve({ filter: /.*/ }, () => undefined);
                },
              },
            ];
          `
        : undefined,
      files: {
        "routes/index.ts": `
          import a from "../a.ts";
          import b from "../b.ts";
          export default () => Response.json({ a: a(), b: b() });
        `,
        // The dev server has a record of a file that is copied in the browser graph too.
        "a.ts": `
          import logo from "./logo.svg";
          export default () => typeof logo;
        `,
        "b.ts": `
          import data from "./data.json" with { type: "text" };
          export default () => data; // 1
        `,
        "logo.svg": `<svg></svg>`,
        "data.json": `{"version":1}`,
      },
      async test(dev) {
        await dev.fetch("/").equals({ a: "string", b: `{"version":1}` });
        {
          await using batch = await dev.batchChanges({ errors: null });
          await dev.delete("logo.svg", { errors: null });
          await dev.write("data.json", `{"version":2}`, { errors: null });
          await dev.patch("b.ts", { find: "// 1", replace: "// 2", errors: null });
        }
        expect((await dev.fetch("/")).status).toBe(500);
      },
    },
  );
}
devTest("a file with an error is fixed in the batch that removes its import with a type", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { x } from "./app.txt" with { type: "js" };
      console.log("x:" + x);
    `,
    "app.txt": `export const x = 1;`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("x:1");
    await dev.write("app.txt", `export const x = ;`, {
      errors: ["app.txt:1:18: error: Unexpected ;"],
    });

    // The importer is bundled again with the file, and has no import record of it. The bundle of app.txt by its
    // path is what removes the error.
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("app.txt", `export const x = 2;`);
      await dev.write("index.ts", `console.log("no import");`);
    });
    await c.expectMessage("no import");
  },
});
// A saved file that waits for what its importers ask for is parsed when the other files of the batch are. Its
// importer can wait too: the one that an import of the batch asks for is parsed first.
devTest("a batch saves a file, the module that imports it with a type, and the importer of that module", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { describe } from "./app.txt" with { type: "js" };
      console.log("first " + describe());
    `,
    "app.txt": `
      import data from "./data.json" with { type: "text" };
      export const describe = () => typeof data + " " + (typeof data === "string" ? data : data.version);
    `,
    "data.json": `{"version":1}`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`first string {"version":1}`);
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("data.json", `{"version":2}`);
      await dev.write(
        "app.txt",
        `
          import data from "./data.json";
          export const describe = () => typeof data + " " + (typeof data === "string" ? data : data.version);
        `,
      );
      await dev.patch("index.ts", { find: "first", replace: "second" });
    });
    await c.expectMessage("second object 2");
  },
});
// The save of a json module bundles every file that imports it. One of those has an importer that the batch saves
// too, and takes what that importer asks for now.
devTest("a batch changes the type of a file and saves a json file that it imports", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { describe } from "./app.txt" with { type: "js" };
      console.log("first " + describe());
    `,
    "app.txt": `import data from "./data.json";\nexport const describe = () => "version " + data.version;\n`,
    "data.json": `{"version":1}`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("first version 1");
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("data.json", `{"version":2}`);
      await dev.write(
        "index.ts",
        `
          import text from "./app.txt";
          console.log("second " + typeof text + " " + text.includes("data.json"));
        `,
      );
    });
    await c.expectMessage("second string true");
  },
});
// `defer()` of an onLoad plugin waits for every other file of the bundle. A file that waits for its imports is one.
devTest("defer() of an onLoad plugin waits for a file that the batch saves with the module that imports it", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      let seen = "nothing";
      export default {
        name: "stats",
        setup(build) {
          build.onLoad({ filter: /data\\.json$/ }, async args => {
            seen = await Bun.file(args.path).text();
            return undefined;
          });
          build.onLoad({ filter: /stats\\.ts$/ }, async ({ defer }) => {
            await defer();
            return { contents: "export default " + JSON.stringify(seen) + ";", loader: "ts" };
          });
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["./index.ts"] }),
    "index.ts": `
      import data from "./data.json" with { type: "text" };
      import stats from "./stats.ts";
      console.log("first " + data + " " + stats);
    `,
    "stats.ts": `export default "the plugin did not load this";`,
    "data.json": `{"version":1}`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`first {"version":1} {"version":1}`);
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("data.json", `{"version":2}`);
      await dev.write("stats.ts", `export default "the plugin did not load this"; // saved`);
      await dev.patch("index.ts", { find: "first", replace: "second" });
    });
    await c.expectMessage(`second {"version":2} {"version":2}`);
  },
});
// The delete of a file bundles the modules that import it, each with what its importers asked for before. A module
// that waits is not bundled that way: its own entry point has it. The Linux watcher reports gone.ts before app.txt,
// because it has watched gone.ts for longer.
devTest("a batch changes the type of a file, saves it, and deletes a file that it imported", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import gone from "./gone.ts";
      console.log("first " + gone);
    `,
    "app.txt": `
      import gone from "./gone.ts";
      export const describe = () => "module " + gone;
    `,
    "gone.ts": `export default 1;`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("first 1");
    await c.expectReload(async () => {
      await dev.write(
        "index.ts",
        `
          import { describe } from "./app.txt" with { type: "js" };
          console.log("second " + describe());
        `,
      );
    });
    await c.expectMessage("second module 1");
    dev.output.cursor = dev.output.lines.length;
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.delete("gone.ts");
      await dev.write("app.txt", `the text of app.txt`, { dedent: false });
      await dev.write(
        "index.ts",
        `
          import text from "./app.txt";
          console.log("third " + typeof text + " " + text);
        `,
      );
    });
    await c.expectMessage("third string the text of app.txt");
    // A page that loads again bundles a file that failed. So the message alone does not show that the text of
    // app.txt was not parsed as a module.
    if (isLinux) {
      expect(dev.output.lines.slice(dev.output.cursor).filter(line => line.includes("error"))).toEqual([]);
    }
  },
});
// The routes still answer with the last good module of a server file that fails. What the failed code asks for
// does not count: the saved file keeps what the last good module asks for. The plugin takes the import as it is
// written, not the path of the file, so the bundler reads the import when the plugin has answered. By then the save
// has failed.
for (const plugin of [false, true]) {
  devTest(
    `a batch saves a file and gives its importer a new type and an import that does not resolve${plugin ? " (onResolve plugin)" : ""}`,
    {
      framework: {
        fileSystemRouterTypes: [{ root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" }],
      },
      pluginFile: plugin
        ? `
            export default [
              {
                name: "declines",
                setup(build) {
                  build.onResolve({ filter: /^\\.\\/data\\.json$/ }, () => undefined);
                },
              },
            ];
          `
        : undefined,
      files: {
        "server.ts": `
          import data from "./data.json" with { type: "text" };
          export function render(request, meta) {
            return Response.json({ data: typeof data + " " + data, page: meta.pageModule.default() });
          }
        `,
        "data.json": `{"version":1}`,
        "routes/index.ts": `export default () => "index";`,
      },
      async test(dev) {
        await dev.fetch("/").equals({ data: `string {"version":1}`, page: "index" });
        {
          await using batch = await dev.batchChanges({ errors: null });
          await dev.write("data.json", `{"version":2}`, { errors: null });
          await dev.write(
            "server.ts",
            `
              import data from "./data.json";
              import { missing } from "./missing.ts";
              export function render(request, meta) {
                return Response.json({ data: typeof data + " " + missing, page: meta.pageModule.default() });
              }
            `,
            { errors: null },
          );
        }
        await dev.fetch("/").equals({ data: `string {"version":2}`, page: "index" });
      },
    },
  );
}
// The import of data.json comes after an import that an onResolve plugin takes, so the bundler reads it when the
// plugin has answered. By then the save has failed, and the last good module of server.ts still runs.
devTest("a failed save of a server file keeps the module of a file that it imports after a plugin import", {
  framework: {
    fileSystemRouterTypes: [{ root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" }],
  },
  pluginFile: `
    export default [
      {
        name: "declines",
        setup(build) {
          build.onResolve({ filter: /unrelated/ }, () => undefined);
        },
      },
    ];
  `,
  files: {
    "server.ts": `
      import { unrelated } from "./unrelated.ts";
      import data from "./data.json" with { type: "text" };
      export function render(request, meta) {
        return Response.json({ marker: "first", unrelated, data: typeof data + " " + data, page: meta.pageModule.default() });
      }
    `,
    "unrelated.ts": `export const unrelated = "u";`,
    "data.json": `{"version":1}`,
    "routes/index.ts": `export default () => "index";`,
  },
  async test(dev) {
    const first = { marker: "first", unrelated: "u", data: `string {"version":1}`, page: "index" };
    await dev.fetch("/").equals(first);
    await dev.write(
      "server.ts",
      `
        import { unrelated } from "./unrelated.ts";
        import data from "./data.json";
        import { missing } from "./missing.ts";
        export function render(request, meta) {
          return Response.json({ marker: "second", unrelated, data: typeof data + missing, page: meta.pageModule.default() });
        }
      `,
      { errors: null },
    );
    await dev.fetch("/").equals(first);
  },
});
// The first pass over the imports of server.ts asks for data.json with no type, and then fails. The bundler makes no
// module for a pass that fails, so the text module stays cached, and the import of b.ts asks the graph before it
// changes the module: the last good module of server.ts asks for the text.
devTest("a failed save of a server file keeps the module of a file that another file then imports", {
  framework: {
    fileSystemRouterTypes: [{ root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" }],
  },
  files: {
    "server.ts": `
      import data from "./data.json" with { type: "text" };
      import { b } from "./b.ts";
      export function render(request, meta) {
        return Response.json({ marker: "first", data: typeof data, b: b(), page: meta.pageModule.default() });
      }
    `,
    "b.ts": `export const b = () => "no import";`,
    "data.json": `{"version":1}`,
    "routes/index.ts": `export default () => "index";`,
  },
  async test(dev) {
    await dev.fetch("/").equals({ marker: "first", data: "string", b: "no import", page: "index" });
    await dev.write(
      "server.ts",
      `
        import data from "./data.json";
        import { b } from "./b.ts";
        import { missing } from "./missing.ts";
        export function render(request, meta) {
          return Response.json({ marker: "second", data: typeof data + missing, b: b(), page: meta.pageModule.default() });
        }
      `,
      { errors: null },
    );
    await dev.fetch("/").equals({ marker: "first", data: "string", b: "no import", page: "index" });
    await dev.write("b.ts", `import data from "./data.json";\nexport const b = () => typeof data;`, { errors: null });
    await dev.fetch("/").equals({ marker: "first", data: "string", b: "string", page: "index" });
  },
});
// The file comes back in a bundle where the file that imports it fails. The routes still answer with the last good
// module of server.ts, and the edge of that module says what it asks for.
devTest("a file comes back while the server file that imports its text has an error", {
  skip: watcherDoesNotNameNewFiles,
  framework: {
    fileSystemRouterTypes: [{ root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" }],
  },
  files: {
    "server.ts": `
      import data from "./data.json" with { type: "text" };
      export function render(request, meta) {
        return Response.json({ data: typeof data + " " + data, page: meta.pageModule.default() });
      }
    `,
    "data.json": `{"version":1}`,
    "routes/index.ts": `export default () => "index";`,
  },
  async test(dev) {
    await dev.fetch("/").equals({ data: `string {"version":1}`, page: "index" });
    await dev.delete("data.json", { errors: null });
    {
      await using batch = await dev.batchChanges({ errors: null });
      await dev.write("data.json", `{"version":2}`, { errors: null });
      await dev.write("server.ts", `const broken = ;`, { errors: null });
    }
    await dev.fetch("/").equals({ data: `string {"version":2}`, page: "index" });
  },
});
// Each server graph has its own module of a file. An import in the graph where the file does not wait makes that
// module, as for a new file.
devTest("a batch saves a file of one server graph and gives the other server graph an import of it", {
  framework: { ...minimalFramework, serverComponents: separateSSRGraph },
  files: {
    "routes/index.ts": `
      import { server } from "../server.ts";
      import { ssr } from "../ssr.ts" with { bunBakeGraph: "ssr" };
      export default () => Response.json({ server: server(), ssr: ssr() });
    `,
    "server.ts": `
      import data from "./data.json" with { type: "text" };
      export const server = () => data;
    `,
    "ssr.ts": `export const ssr = () => "no import";`,
    "data.json": `{"version":1}`,
  },
  async test(dev) {
    await dev.fetch("/").equals({ server: `{"version":1}`, ssr: "no import" });
    {
      await using batch = await dev.batchChanges();
      await dev.write("data.json", `{"version":2}`);
      await dev.write(
        "server.ts",
        `
          import data from "./data.json" with { type: "text" };
          export const server = () => data; // saved
        `,
      );
      await dev.write(
        "ssr.ts",
        `
          import data from "./data.json" with { type: "text" };
          export const ssr = () => data;
        `,
      );
    }
    await dev.fetch("/").equals({ server: `{"version":2}`, ssr: `{"version":2}` });
  },
});
// The dev server has one record of a file for both server graphs, and one note of what its module was made with.
// So the two modules of a file that waits are made with one loader, for what the imports of both graphs ask for.
devTest("a batch saves a file of both server graphs and drops the type of its import in one of them", {
  framework: { ...minimalFramework, serverComponents: separateSSRGraph },
  files: {
    "routes/index.ts": `
      import { server } from "../server.ts";
      import { ssr } from "../ssr.ts" with { bunBakeGraph: "ssr" };
      export default () => Response.json({ server: server(), ssr: ssr() });
    `,
    "server.ts": `
      import data from "./data.json" with { type: "text" };
      export const server = () => typeof data;
    `,
    "ssr.ts": `
      import data from "./data.json" with { type: "text" };
      export const ssr = () => typeof data;
    `,
    "data.json": `{"version":1}`,
  },
  async test(dev) {
    await dev.fetch("/").equals({ server: "string", ssr: "string" });
    await dev.write("server.ts", `export const server = () => "no import";`);
    {
      await using batch = await dev.batchChanges();
      await dev.write("data.json", `{"version":2}`);
      await dev.write("ssr.ts", `import data from "./data.json";\nexport const ssr = () => typeof data;`);
    }
    await dev.fetch("/").equals({ server: "no import", ssr: "object" });
    await dev.write("server.ts", `import data from "./data.json";\nexport const server = () => typeof data;`);
    await dev.fetch("/").equals({ server: "object", ssr: "object" });
  },
});
// The graph knows what an importer asked for before it failed to resolve the file. So a file that comes back waits
// for the import records of its bundle, which say what its importers ask for now.
for (const server of [false, true]) {
  const importer = (attribute: string) =>
    server
      ? `
          import value from "../code.ts"${attribute};
          export default () => Response.json([typeof value === "string" ? "text" : "module", globalThis.codeRuns ?? 0]);
        `
      : `
          import value from "./code.ts"${attribute};
          console.log(JSON.stringify([typeof value === "string" ? "text" : "module", globalThis.codeRuns ?? 0]));
        `;
  const code = (comment: string) =>
    `globalThis.codeRuns = (globalThis.codeRuns ?? 0) + 1;\nexport default {}; // ${comment}\n`;
  const typed = ` with { type: "text" }`;
  devTest(`a deleted file comes back with what its import asks for (${server ? "server" : "browser"} graph)`, {
    framework: server ? minimalFramework : undefined,
    files: {
      ...(server
        ? { "routes/index.ts": importer(typed) }
        : { "index.html": emptyHtmlFile({ scripts: ["index.ts"] }), "index.ts": importer(typed) }),
      "code.ts": code("first"),
    },
    async test(dev) {
      // A page is open only to read: the bundle of a delete can read the importer before it finds that the file is
      // gone, and then it reports no error.
      const read = async () => {
        if (server) return await dev.fetch("/").json();
        await using c = await dev.client("/");
        return JSON.parse(await c.getStringMessage());
      };
      expect(await read()).toEqual(["text", 0]);

      await dev.delete("code.ts", { errors: null });
      await dev.write("code.ts", code("second"), { dedent: false, errors: null });
      expect(await read()).toEqual(["text", 0]);

      // The importer drops the type while the file is gone, then takes it again.
      const entry = server ? "routes/index.ts" : "index.ts";
      await dev.delete("code.ts", { errors: null });
      await dev.write(entry, importer(""), { errors: null });
      await dev.write("code.ts", code("third"), { dedent: false, errors: null });
      expect(await read()).toEqual(["module", 1]);

      await dev.delete("code.ts", { errors: null });
      await dev.write(entry, importer(typed), { errors: null });
      await dev.write("code.ts", code("fourth"), { dedent: false, errors: null });
      expect(await read()).toEqual(["text", server ? 1 : 0]);
    },
  });
}
// The same with an importer in each server graph: the module of each graph takes what the import of that graph asks for.
devTest("a file with a module in both server graphs comes back with what its imports ask for", {
  framework: { ...minimalFramework, serverComponents: separateSSRGraph },
  files: {
    "routes/index.ts": `
      import { server } from "../server.ts";
      import { ssr } from "../ssr.ts" with { bunBakeGraph: "ssr" };
      export default () => Response.json({ server: server(), ssr: ssr() });
    `,
    "server.ts": `
      import data from "./data.json" with { type: "text" };
      export const server = () => typeof data;
    `,
    "ssr.ts": `
      import data from "./data.json" with { type: "text" };
      export const ssr = () => typeof data;
    `,
    "data.json": `{"version":1}`,
  },
  async test(dev) {
    await dev.fetch("/").equals({ server: "string", ssr: "string" });
    await dev.delete("data.json", { errors: null });
    await dev.write("server.ts", `import data from "./data.json";\nexport const server = () => typeof data;`, {
      errors: null,
    });
    await dev.write("ssr.ts", `import data from "./data.json";\nexport const ssr = () => typeof data;`, {
      errors: null,
    });
    await dev.write("data.json", `{"version":2}`, { errors: null });
    await dev.fetch("/").equals({ server: "object", ssr: "object" });
  },
});
// An import through a tsconfig path has no directory watch. The bundle of the importer reads the directory again.
devTest("a deleted file that is imported through a tsconfig path comes back with what its import asks for", {
  skip: watcherDoesNotNameNewFiles,
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["./src/*"] } } }),
    "index.ts": `
      import shader from "@/shader.glsl" with { type: "text" };
      console.log(shader);
    `,
    "src/shader.glsl": `void main() {} // first`,
  },
  async test(dev) {
    {
      await using c = await dev.client("/");
      await c.expectMessage("void main() {} // first");
    }
    await dev.delete("src/shader.glsl", { errors: null });

    // The bundle of the file that comes back has index.ts too, and index.ts finds the file in that bundle.
    dev.output.cursor = dev.output.lines.length;
    await dev.write("src/shader.glsl", `void main() {} // second`, { errors: null });
    {
      await using c = await dev.client("/");
      await c.expectMessage("void main() {} // second");
    }
    expect(dev.output.lines.slice(dev.output.cursor).filter(line => line.includes("Could not resolve"))).toEqual([]);

    // The import drops its type while the file is gone. The file comes back with what index.ts asks for in that
    // bundle, not with what it asked for before.
    await dev.delete("src/shader.glsl", { errors: null });
    await dev.write(
      "index.ts",
      `
        import shader from "@/shader.glsl";
        console.log("no type: " + (shader.startsWith("void") ? "the text" : "a url"));
      `,
      { errors: null },
    );
    await dev.write("src/shader.glsl", `void main() {} // third`, { errors: null });
    await using c = await dev.client("/");
    await c.expectMessage("no type: a url");
  },
});
// The routes still answer with the last good module of a server file that fails, so a file that it imports is
// bundled when it is saved, with what that import asked for.
devTest("a file that a failed server file imports with a type is bundled when it is saved", {
  framework: {
    fileSystemRouterTypes: [{ root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" }],
  },
  files: {
    "server.ts": `
      import data from "./data.json" with { type: "text" };
      export function render(request, meta) {
        return Response.json({ data, page: meta.pageModule.default() });
      }
    `,
    "data.json": `{"version":1}`,
    "routes/index.ts": `export default () => "index";`,
  },
  async test(dev) {
    await dev.fetch("/").equals({ data: `{"version":1}`, page: "index" });
    await dev.write(
      "server.ts",
      `
        import data from "./data.json" with { type: "text" };
        export function render(request, meta) {
          return Response.json({ data, page: meta.pageModule.default() });
        }
        const broken = ;
      `,
      { errors: null },
    );
    await dev.fetch("/").equals({ data: `{"version":1}`, page: "index" });
    await dev.write("data.json", `{"version":2}`, { errors: null });
    await dev.fetch("/").equals({ data: `{"version":2}`, page: "index" });

    // The same in a batch that saves the server file, which still fails.
    {
      await using batch = await dev.batchChanges({ errors: null });
      await dev.write("server.ts", `const broken = ;`, { errors: null });
      await dev.write("data.json", `{"version":3}`, { errors: null });
    }
    await dev.fetch("/").equals({ data: `{"version":3}`, page: "index" });
  },
});
// A file has a module in each server graph, and an importer in one of them. The file comes back by its path, so an
// importer of the other graph that takes the import later gets the new file too.
devTest("a file that comes back for one server graph is made again for the other graph", {
  skip: watcherDoesNotNameNewFiles,
  framework: { ...minimalFramework, serverComponents: separateSSRGraph },
  files: {
    "routes/index.ts": `
      import { server } from "../server.ts";
      import { ssr } from "../ssr.ts" with { bunBakeGraph: "ssr" };
      export default () => Response.json({ server: server(), ssr: ssr() });
    `,
    "server.ts": `
      import data from "./data.json" with { type: "text" };
      export const server = () => data;
    `,
    "ssr.ts": `
      import data from "./data.json" with { type: "text" };
      export const ssr = () => data;
    `,
    "data.json": `{"version":1}`,
  },
  async test(dev) {
    await dev.fetch("/").equals({ server: `{"version":1}`, ssr: `{"version":1}` });
    await dev.write("ssr.ts", `export const ssr = () => "no import";`);
    await dev.fetch("/").equals({ server: `{"version":1}`, ssr: "no import" });

    await dev.delete("data.json", { errors: null });
    await dev.write("data.json", `{"version":2}`, { errors: null });
    await dev.fetch("/").equals({ server: `{"version":2}`, ssr: "no import" });
    await dev.write(
      "ssr.ts",
      `
        import data from "./data.json" with { type: "text" };
        export const ssr = () => data;
      `,
    );
    await dev.fetch("/").equals({ server: `{"version":2}`, ssr: `{"version":2}` });
  },
});
// A plugin makes "./logo.svg?react" a module in a namespace of its own, with the path of the file. That module is
// not an earlier import of the file.
{
  const index = (attribute: string) => `
    import Icon from "./logo.svg?react";
    import raw from "./logo.svg"${attribute};
    console.log(Icon + " | " + (raw.startsWith("/_bun/asset/") ? "url" : raw));
  `;
  devTest("an import changes its type beside an import of a plugin's module with the same path", {
    files: {
      "bunfig.toml": `
        [serve.static]
        plugins = ["./plugin.ts"]
      `,
      "plugin.ts": `
        import path from "node:path";
        export default {
          name: "component-of-a-file",
          setup(build) {
            build.onResolve({ filter: /.*/ }, args =>
              args.path.endsWith("?react")
                ? { path: path.join(path.dirname(args.importer), args.path.slice(0, -6)), namespace: "component" }
                : undefined,
            );
            build.onLoad({ filter: /.*/, namespace: "component" }, args => ({
              contents: "export default 'component of ' + " + JSON.stringify(path.basename(args.path)) + ";",
              loader: "js",
            }));
          },
        };
      `,
      "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
      "index.ts": index(""),
      "logo.svg": `<svg>one</svg>`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("component of logo.svg | url");
      await c.expectReload(async () => {
        await dev.write("index.ts", index(` with { type: "text" }`));
      });
      await c.expectMessage("component of logo.svg | <svg>one</svg>");
      await c.expectReload(async () => {
        await dev.write("logo.svg", `<svg>two</svg>`);
      });
      await c.expectMessage("component of logo.svg | <svg>two</svg>");
      await c.expectReload(async () => {
        await dev.write("index.ts", index(""));
      });
      await c.expectMessage("component of logo.svg | url");
    },
  });
}
// The same for a file with an error that comes back after a delete: its bundle by path removes the error.
devTest("a file with an error is deleted, and comes back in the batch that removes its import", {
  skip: watcherDoesNotNameNewFiles,
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { x } from "./app.txt" with { type: "js" };
      console.log("x:" + x);
    `,
    "app.txt": `export const x = 1;`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("x:1");
    await dev.write("app.txt", `export const x = ;`, {
      errors: ["app.txt:1:18: error: Unexpected ;"],
    });
    await dev.delete("app.txt", { errors: null });

    // The dev server prints this line only when no file has an error.
    dev.output.cursor = dev.output.lines.length;
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("app.txt", `export const x = 2;`);
      await dev.write("index.ts", `console.log("no import");`);
    });
    await c.expectMessage("no import");
    await dev.output.waitForLine(/Reloaded in \d+ms/);
  },
});
// The bundle of a file that failed is what removes its error, also when no module imports the file any more.
devTest("a file with an error is fixed after the import that asked for its type went away", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { x } from "./app.txt" with { type: "js" };
      console.log("x:" + x);
    `,
    "app.txt": `export const x = 1;`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("x:1");
    await dev.write("app.txt", `export const x = ;`, {
      errors: ["app.txt:1:18: error: Unexpected ;"],
    });
    await c.expectReload(async () => {
      await dev.write("index.ts", `console.log("no import");`);
    });
    await c.expectMessage("no import");
    await dev.write("app.txt", `export const x = 2;`);

    // The dev server prints this line only when no file has an error.
    dev.output.cursor = dev.output.lines.length;
    await c.expectReload(async () => {
      await dev.write("index.ts", `console.log("saved");`);
    });
    await c.expectMessage("saved");
    await dev.output.waitForLine(/Reloaded in \d+ms.*index\.ts/);
  },
});
// The bundle of a file that is gone tells its importers. A file that no module imports has none, and is bundled
// all the same: the directory is read again, so a later import of the file does not resolve.
const logLoadsOfData = `
  export default [
    {
      name: "log-loads",
      setup(build) {
        build.onLoad({ filter: /data[.]json$/ }, () => {
          console.log("load data.json");
        });
      },
    },
  ];
`;
devTest("a file that no module imports is deleted, then imported, then written again", {
  skip: watcherDoesNotNameNewFiles,
  framework: minimalFramework,
  pluginFile: logLoadsOfData,
  files: {
    "data.json": `{"version":1}`,
    "routes/index.ts": `
      import data from "../data.json" with { type: "text" };
      export default () => Response.json({ data });
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals({ data: `{"version":1}` });
    await dev.write("routes/index.ts", `export default () => Response.json({ data: "no import" });`);
    await dev.fetch("/").equals({ data: "no import" });

    // The file comes back with no module that imports it, and goes again. It is bundled by its path.
    await dev.delete("data.json", { errors: null });
    dev.output.cursor = dev.output.lines.length;
    await dev.write("data.json", `{"version":2}`);
    await dev.output.waitForLine(/load data\.json/);
    await dev.fetch("/").equals({ data: "no import" });

    await dev.delete("data.json", { errors: null });
    await dev.write(
      "routes/index.ts",
      `
        import data from "../data.json";
        export default () => Response.json({ data });
      `,
      { errors: null },
    );
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.write("data.json", `{"version":3}`);
    await dev.fetch("/").equals({ data: { version: 3 } });
  },
});
// An import through a tsconfig path has no directory watch, so the file that comes back is bundled by its path.
devTest("a deleted file that a server file imports through a tsconfig path comes back", {
  skip: watcherDoesNotNameNewFiles,
  framework: minimalFramework,
  pluginFile: logLoadsOfData,
  files: {
    "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["./src/*"] } } }),
    "src/data.json": `{"version":1}`,
    "routes/index.ts": `
      import data from "@/data.json" with { type: "text" };
      export default () => Response.json({ data });
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals({ data: `{"version":1}` });
    await dev.delete("src/data.json", { errors: null });
    expect((await dev.fetch("/")).status).toBe(500);
    dev.output.cursor = dev.output.lines.length;
    await dev.write("src/data.json", `{"version":2}`, { errors: null });
    await dev.output.waitForLine(/load data\.json/);
    await dev.fetch("/").equals({ data: `{"version":2}` });
  },
});
// The first import of a file in a module decides the loader of the file. `plugin`: the import that goes to an
// onResolve plugin, which the bundler reads on its own, after the other imports of the module. A first bundle
// still takes the import that it reads first.
for (const plugin of [false, "later", "first"] as const) {
  // The plugin matches this spelling of the path only.
  const [first, later] =
    plugin === "later"
      ? ["./snippet.ts", "../src/snippet.ts"]
      : plugin === "first"
        ? ["../src/snippet.ts", "./snippet.ts"]
        : ["./snippet.ts", "./snippet.ts"];
  const index = (marker: string, both: boolean) => `
    import source from "${first}" with { type: "text" };
    const other = ${both ? `import("${later}").then(module => typeof module.default)` : `"no import"`};
    Promise.resolve(other).then(other =>
      console.log(["${marker}", typeof source, other, globalThis.snippetRan === true].join(" ")),
    );
  `;
  devTest(`a later import of a file in a module gets the module of the first import (onResolve plugin: ${plugin})`, {
    files: {
      ...(plugin && {
        "bunfig.toml": `
          [serve.static]
          plugins = ["./plugin.ts"]
        `,
        "plugin.ts": `
          export default {
            name: "declines",
            setup(build) {
              build.onResolve({ filter: /\\/src\\/snippet\\.ts$/ }, () => undefined);
            },
          };
        `,
      }),
      "index.html": emptyHtmlFile({ scripts: ["src/index.ts"] }),
      "src/index.ts": index("first", false),
      "src/snippet.ts": `globalThis.snippetRan = true;\nexport default 1;`,
    },
    htmlFiles: ["index.html"],
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("first string no import false");
      // The import() asks for the module of the script. The first import of the file in index.ts decides, so the
      // import() gets the text module and the script does not run.
      for (const marker of ["second", "third"]) {
        await c.expectReload(async () => {
          await dev.write("src/index.ts", index(marker, true));
        });
        await c.expectMessage(`${marker} string string false`);
      }
    },
  });
}
devTest("a module whose two imports of a file ask for two loaders keeps one module from save to save", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    // An import that an onResolve plugin answers bundles its file again, with the loader that this import asks for.
    "plugin.ts": `
      import path from "node:path";
      export default {
        name: "alias",
        setup(build) {
          build.onResolve({ filter: /^~\\// }, args => ({ path: path.join(import.meta.dir, args.path.slice(2)) }));
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["src/index.ts"] }),
    "src/index.ts": `
      import text from "./data.json" with { type: "text" };
      import data from "~/src/data.json";
      import { other } from "./other.ts";
      console.log("0 " + typeof text + " " + typeof data + " " + other);
    `,
    "src/other.ts": `export const other = "no import";`,
    "src/data.json": `{"a":1}`,
  },
  htmlFiles: ["index.html"],
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("0 string string no import");
    const seen: string[] = [];
    for (const marker of ["1", "2", "3", "4"]) {
      await c.expectReload(async () => {
        await dev.patch("src/index.ts", { find: /"\d /, replace: `"${marker} ` });
      });
      seen.push((await c.getStringMessage()).slice(2));
      // A save of the file takes the loader of its extension, as for two modules that ask for two loaders.
      if (marker === "2") {
        await c.expectReload(async () => {
          await dev.write("src/data.json", `{"a":2}`);
        });
        seen.push((await c.getStringMessage()).slice(2));
      }
    }
    // The two imports of index.ts do not agree, so neither makes the module again.
    expect(seen).toEqual(Array(5).fill("object object no import"));

    // The two imports do not agree, so an import of another module that asks for the text agrees with neither.
    await c.expectReload(async () => {
      await dev.write(
        "src/other.ts",
        `
          import text from "./data.json" with { type: "text" };
          export const other = typeof text;
        `,
      );
    });
    await c.expectMessage("4 object object object");
  },
});
// The graph knows that the two imports of index.ts asked for two loaders in its last bundle, and not which of them
// changed. So the module follows one save after the two agree.
{
  const index = (attribute: string, marker: string) => `
    import data from "./data.json"${attribute};
    import("./data.json").then(module => console.log("${marker} " + typeof data + " " + typeof module.default));
  `;
  devTest("two imports of a file in one module agree again, and the next save makes the module", {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
      "index.ts": index(` with { type: "text" }`, "first"),
      "data.json": `{"a":1}`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("first string string");
      await c.expectReload(async () => {
        await dev.write("index.ts", index("", "second"));
      });
      await c.expectMessage("second string string");
      await c.expectReload(async () => {
        await dev.write("index.ts", index("", "third"));
      });
      await c.expectMessage("third object object");
    },
  });
}
devTest("an accepted hot update keeps the text loader of a saved file", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import text from "./data.json" with { type: "text" };
      globalThis.read = () => typeof text + " " + text;
      import.meta.hot.accept();
    `,
    "data.json": `{"a":1}`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    expect(await c.js<string>`read()`).toBe(`string {"a":1}`);
    for (const version of [2, 3]) {
      await dev.write("data.json", `{"a":${version}}`);
      expect(await c.js<string>`read()`).toBe(`string {"a":${version}}`);
    }
  },
});
devTest("a second import of a file with the type that its module has sends no module again", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import "./a.ts";
      import "./b.ts";
    `,
    "a.ts": `
      import text from "./shader.wgsl" with { type: "text" };
      console.log("a: " + text);
      import.meta.hot.dispose(() => console.log("a disposed"));
      import.meta.hot.accept();
    `,
    "b.ts": `
      console.log("b v1");
      import.meta.hot.accept();
    `,
    "shader.wgsl": `v1`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a: v1", "b v1");
    // The module of shader.wgsl is what this import asks for. A new module would make a.ts load again.
    await dev.write(
      "b.ts",
      `
        import text from "./shader.wgsl" with { type: "text" };
        console.log("b v2: " + text);
        import.meta.hot.accept();
      `,
    );
    await c.expectMessage("b v2: v1");
  },
});
devTest("deleting a file imported by a module loaded through an import attribute", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import "./app.txt" with { type: "js" };
    `,
    "app.txt": `
      import { value } from "./other";
      console.log(value);
    `,
    "other.ts": `
      export const value = 123;
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(123);

    // app.txt is bundled again as the importer: only with the js loader is its import reported.
    await dev.delete("other.ts", {
      errors: ['app.txt:1:23: error: Could not resolve: "./other"'],
    });
    // The repair bundles the failed app.txt again, with the js loader too.
    await c.expectReload(async () => {
      await dev.write("other.ts", `export const value = 456;`);
    });
    await c.expectMessage(456);
  },
});
// The same for a file of a route: the server graph queues the importer again for each graph that has it.
for (const ssr of [false, true]) {
  const reader = `
    import * as app from "./app.txt" with { type: "js" };
    export const read = () => (typeof app.read === "function" ? app.read() : Object.keys(app));
  `;
  devTest(`deleting a file imported by a server module loaded through an import attribute (SSR graph: ${ssr})`, {
    framework: { ...minimalFramework, serverComponents: ssr ? separateSSRGraph : oneServerGraph },
    files: {
      "routes/index.ts": `
        import { read } from "../reader.ts"${ssr ? ` with { bunBakeGraph: "ssr" }` : ""};
        export default function (req, meta) {
          return Response.json(read());
        }
      `,
      "reader.ts": reader,
      "app.txt": `
        import { value } from "./other";
        export const read = () => value;
      `,
      "other.ts": `export const value = 123;`,
    },
    async test(dev) {
      await dev.fetch("/").equals(123);
      // app.txt is bundled again as the importer. With the text loader of its extension, it has no import to report.
      await dev.delete("other.ts", { errors: null });
      expect((await dev.fetch("/")).status).toBe(500);
      await dev.write("other.ts", `export const value = 456;`);
      await dev.fetch("/").equals(456);
    },
  });
}
devTest("a chain and a cycle of imports with a type", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { text } from "./chain.txt" with { type: "js" };
      import { a } from "./a.txt" with { type: "js" };
      console.log("chain:" + text);
      console.log("cycle:" + a());
    `,
    "chain.txt": `
      import text from "./data.json" with { type: "text" };
      export { text };
    `,
    "data.json": `{"version":1}`,
    "a.txt": `
      import { b } from "./b.txt" with { type: "js" };
      export const a = () => "a1" + b();
      export const tail = () => "!";
    `,
    "b.txt": `
      import { tail } from "./a.txt" with { type: "js" };
      export const b = () => "b1" + tail();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage('chain:{"version":1}', "cycle:a1b1!");

    // The save of data.json bundles its importer chain.txt again by path.
    await c.expectReload(async () => {
      await dev.write("data.json", `{"version":2}`);
    });
    await c.expectMessage('chain:{"version":2}', "cycle:a1b1!");

    // a.txt is the only importer of b.txt, and one batch saves both.
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write(
        "a.txt",
        `
          import { b } from "./b.txt" with { type: "js" };
          export const a = () => "a2" + b();
          export const tail = () => "!";
        `,
      );
      await dev.write(
        "b.txt",
        `
          import { tail } from "./a.txt" with { type: "js" };
          export const b = () => "b2" + tail();
        `,
      );
    });
    await c.expectMessage('chain:{"version":2}', "cycle:a2b2!");
  },
});
devTest("a saved file keeps its type when an onResolve plugin takes entry points", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    // A file that is bundled again by its path is an entry point for the plugin.
    "plugin.ts": `
      export default {
        name: "resolve-entry-points",
        setup(build) {
          build.onResolve({ filter: /\\.(txt|html)$/ }, args => {
            if (args.importer) return undefined;
            console.log("entry point " + args.path);
            return { path: args.path };
          });
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { x } from "./app.txt" with { type: "js" };
      import html from "./app.html" with { type: "text" };
      console.log("x:" + x + " " + html);
    `,
    "app.txt": `export const x = 1;`,
    "app.html": "<div>first</div>",
  },
  htmlFiles: ["index.html"],
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("x:1 <div>first</div>");

    await c.expectReload(async () => {
      await dev.write("app.txt", `export const x = 2;`);
    });
    await c.expectMessage("x:2 <div>first</div>");
    await c.expectReload(async () => {
      await dev.write("app.html", "<div>second</div>");
    });
    await c.expectMessage("x:2 <div>second</div>");
    await dev.output.waitForLine(/entry point .*app\.html/);
  },
});
// The same in the server graphs. `entries` counts the files that the plugin was asked about with no importer.
for (const answer of ["names the file", "declines"] as const) {
  const plugin = `
    export default [
      {
        name: "resolve-entry-points",
        setup(build) {
          build.onResolve({ filter: /(message[.]txt|template[.]json|snippet[.]ts)$/ }, args => {
            globalThis.entries = (globalThis.entries ?? 0) + (args.importer ? 0 : 1);
            return ${answer === "names the file" ? `args.importer ? undefined : { path: args.path }` : `undefined`};
          });
        },
      },
    ];
  `;
  devTest(`a saved server file keeps its type when an onResolve plugin ${answer} for entry points`, {
    framework: minimalFramework,
    pluginFile: plugin,
    files: {
      "message.txt": `export const message = "first";`,
      "template.json": `{"version":1}`,
      "routes/index.ts": `
        import { message } from "../message.txt" with { type: "js" };
        import template from "../template.json" with { type: "text" };
        export default function () {
          return Response.json({ message, template, entries: globalThis.entries ?? 0 });
        }
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals({ message: "first", template: `{"version":1}`, entries: 0 });
      await dev.write("message.txt", `export const message = "second";`);
      await dev.fetch("/").equals({ message: "second", template: `{"version":1}`, entries: 1 });
      await dev.write("template.json", `{"version":2}`);
      await dev.fetch("/").equals({ message: "second", template: `{"version":2}`, entries: 2 });

      // The import drops its type in the batch that saves the file. The file waits for that import, whatever the
      // plugin says about its path.
      {
        await using batch = await dev.batchChanges();
        await dev.write("template.json", `{"version":3}`);
        await dev.write(
          "routes/index.ts",
          `
            import { message } from "../message.txt" with { type: "js" };
            import template from "../template.json";
            export default function () {
              return Response.json({ message, template, entries: globalThis.entries ?? 0 });
            }
          `,
        );
      }
      await dev.fetch("/").equals({ message: "second", template: { version: 3 }, entries: 3 });
    },
  });
  devTest(`a saved file of the SSR graph keeps its type when an onResolve plugin ${answer} for entry points`, {
    framework: { ...minimalFramework, serverComponents: separateSSRGraph },
    pluginFile: plugin,
    files: {
      "snippet.ts": `globalThis.snippetRan = true;`,
      "ssr.ts": `
        import snippet from "./snippet.ts" with { type: "text" };
        export const read = () => ({ snippet, ran: globalThis.snippetRan === true, entries: globalThis.entries ?? 0 });
      `,
      "routes/index.ts": `
        import { read } from "../ssr.ts" with { bunBakeGraph: "ssr" };
        export default function () {
          return Response.json(read());
        }
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals({ snippet: "globalThis.snippetRan = true;", ran: false, entries: 0 });
      await dev.write("snippet.ts", `globalThis.snippetRan = true; // saved`);
      await dev.fetch("/").equals({ snippet: "globalThis.snippetRan = true; // saved", ran: false, entries: 1 });
    },
  });
}
devTest("a saved file keeps the type of an import that an onResolve plugin answers", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      import path from "node:path";
      export default {
        name: "alias",
        setup(build) {
          build.onResolve({ filter: /^~\\// }, args => ({ path: path.join(import.meta.dir, args.path.slice(2)) }));
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import text from "~/data.json" with { type: "text" };
      import { x } from "~/app.txt" with { type: "js" };
      console.log(typeof text + " " + text + " x:" + x);
    `,
    "data.json": `{"a":1}`,
    "app.txt": `export const x = 1;`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`string {"a":1} x:1`);
    for (const version of [2, 3]) {
      await c.expectReload(async () => {
        await dev.write("data.json", `{"a":${version}}`);
      });
      await c.expectMessage(`string {"a":${version}} x:1`);
    }
    await c.expectReload(async () => {
      await dev.write("app.txt", `export const x = 2;`);
    });
    await c.expectMessage(`string {"a":3} x:2`);

    // One import drops its type and keeps the alias, in the batch that saves its file. What the import asks for
    // counts, though the plugin names the file.
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("data.json", `{"a":4}`);
      await dev.write(
        "index.ts",
        `
          import data from "~/data.json";
          import { x } from "~/app.txt" with { type: "js" };
          console.log(typeof data + " " + JSON.stringify(data) + " x:" + x);
        `,
      );
    });
    await c.expectMessage(`object {"a":4} x:2`);
    await c.expectReload(async () => {
      await dev.write("data.json", `{"a":5}`);
    });
    await c.expectMessage(`object {"a":5} x:2`);
  },
});
// The dev server gives the plugins the path of each file that it bundles again, before the bundler takes the file.
// A file that waits for its imports still waits when the plugins have declined its path.
devTest("a batch saves a file and changes the type of its import, with an onResolve plugin that sees every path", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      export default {
        name: "sees every path",
        setup(build) {
          build.onResolve({ filter: /.*/ }, () => undefined);
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import data from "./data.cfg" with { type: "text" };
      console.log("first " + typeof data + " " + data);
    `,
    "data.cfg": `{"version":1}`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`first string {"version":1}`);
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("data.cfg", `{"version":2}`);
      await dev.write(
        "index.ts",
        `
          import data from "./data.cfg" with { type: "json" };
          console.log("second " + typeof data + " " + data.version);
        `,
      );
    });
    await c.expectMessage("second object 2");
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("data.cfg", `{"version":3}`);
      await dev.write(
        "index.ts",
        `
          import data from "./data.cfg" with { type: "text" };
          console.log("third " + typeof data + " " + data);
        `,
      );
    });
    await c.expectMessage(`third string {"version":3}`);
  },
});
devTest("a saved file keeps its type when a module that a plugin makes imports it", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    // The onResolve filter also matches the module that onLoad makes, and the callback declines it.
    "plugin.ts": `
      import { join } from "node:path";
      export default {
        name: "virtual-config",
        setup(build) {
          build.onResolve({ filter: /.*/ }, args => {
            if (args.path === "my-config") return { path: "config", namespace: "virtual" };
          });
          build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({
            contents:
              "import raw from " + JSON.stringify(join(import.meta.dir, "data.json")) + ' with { type: "text" }; export default raw;',
            loader: "js",
          }));
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import raw from "my-config";
      console.log(typeof raw + " " + raw);
    `,
    "data.json": `{"a":1}`,
  },
  htmlFiles: ["index.html"],
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`string {"a":1}`);
    for (const version of [2, 3]) {
      await c.expectReload(async () => {
        await dev.write("data.json", `{"a":${version}}`);
      });
      await c.expectMessage(`string {"a":${version}}`);
    }
  },
});
// Counts the bundles of each file for the server graph, and gives note.txt the js loader.
const countBundles = `
  import { basename } from "node:path";
  export default [
    {
      name: "count-bundles",
      setup(build) {
        build.onLoad({ filter: /((data|package)[.]json|note[.]txt)$/ }, async args => {
          const bundles = (globalThis.bundles ??= {});
          const file = basename(args.path);
          bundles[file] = (bundles[file] ?? 0) + 1;
          if (file === "note.txt") return { contents: "export default " + (await Bun.file(args.path).text()), loader: "js" };
        });
      },
    },
  ];
`;
devTest("an import bundles a cached file again only when it asks for another loader", {
  framework: minimalFramework,
  pluginFile: countBundles,
  files: {
    "data.json": `{"version":1}`,
    "note.txt": `"note"`,
    "routes/index.ts": `
      import data from "../data.json" with { type: "text" };
      import note from "../note.txt";
      export default function () {
        return Response.json({ data: typeof data, note, bundles: globalThis.bundles });
      }
    `,
  },
  async test(dev) {
    const page = (attribute: string, marker: string) => `
      import data from "../data.json"${attribute};
      import note from "../note.txt";
      export default function () {
        return Response.json({ data: typeof data, note, bundles: globalThis.bundles }); // ${marker}
      }
    `;
    const text = ` with { type: "text" }`;
    // What the page answers after `data.json` was bundled `bundles` times.
    const answer = async () => await dev.fetch("/").json();
    const expected = (data: string, bundles: number) => ({
      data,
      note: "note",
      bundles: { "data.json": bundles, "note.txt": 1 },
    });
    expect(await answer()).toEqual(expected("string", 1));

    // The import asks for what it asked for before. The loader that the plugin gave note.txt is not a request.
    await dev.write("routes/index.ts", page(text, "saved"));
    expect(await answer()).toEqual(expected("string", 1));

    await dev.write("routes/index.ts", page("", "no type"));
    expect(await answer()).toEqual(expected("object", 2));
    await dev.write("routes/index.ts", page("", "saved"));
    expect(await answer()).toEqual(expected("object", 2));

    await dev.write("routes/index.ts", page(text, "text"));
    expect(await answer()).toEqual(expected("string", 3));
    await dev.write("data.json", `{"version":2}`);
    expect(await answer()).toEqual(expected("string", 4));
    // The save of data.json made a text module again.
    await dev.write("routes/index.ts", page(text, "saved again"));
    expect(await answer()).toEqual(expected("string", 4));
  },
});
devTest("an import that asks for what the module of a file is bundles nothing again", {
  framework: minimalFramework,
  pluginFile: countBundles,
  files: {
    "data.json": `{"version":1}`,
    "lib/package.json": `{"name":"lib"}`,
    "helper.ts": `export const helper = () => "no import";`,
    "routes/index.ts": `
      import data from "../data.json" with { type: "text" };
      import pkg from "../lib/package.json" with { type: "json" };
      import { helper } from "../helper.ts";
      export default function () {
        return Response.json({ data: typeof data, name: pkg.name, helper: helper(), bundles: globalThis.bundles });
      }
    `,
    "routes/second.ts": `
      import data from "../data.json" with { type: "text" };
      import pkg from "../lib/package.json" with { type: "json" };
      export default function () {
        return Response.json({ data: typeof data, name: pkg.name });
      }
    `,
  },
  async test(dev) {
    const bundles = { "data.json": 1, "package.json": 1 };
    expect(await dev.fetch("/").json()).toEqual({ data: "string", name: "lib", helper: "no import", bundles });

    // The first request of a second route, then a new import in a saved file.
    expect(await dev.fetch("/second").json()).toEqual({ data: "string", name: "lib" });
    await dev.write(
      "helper.ts",
      `
        import data from "./data.json" with { type: "text" };
        import pkg from "./lib/package.json" with { type: "json" };
        export const helper = () => typeof data + ":" + pkg.name;
      `,
    );
    expect(await dev.fetch("/").json()).toEqual({ data: "string", name: "lib", helper: "string:lib", bundles });

    // package.json is jsonc by default. The three imports ask for json, which is what its module was made with.
    await dev.write("lib/package.json", `{"name":"lib2"}`);
    expect(await dev.fetch("/").json()).toEqual({
      data: "string",
      name: "lib2",
      helper: "string:lib2",
      bundles: { "data.json": 1, "package.json": 2 },
    });
  },
});
devTest("editing a server file imported with a loader other than its extension's keeps that loader", {
  framework: minimalFramework,
  files: {
    "message.txt": `export const message = "first";`,
    "template.json": `{"version":1}`,
    "routes/index.ts": `
      import { message } from '../message.txt' with { type: 'js' };
      import template from '../template.json' with { type: 'text' };
      export default function (req, meta) {
        return new Response(message + " " + template);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals('first {"version":1}');
    // A save used to use the text loader, which has no "message" export, and the json loader.
    await dev.write("message.txt", `export const message = "second";`);
    await dev.fetch("/").equals('second {"version":1}');
    await dev.write("template.json", `{"version":2}`);
    await dev.fetch("/").equals('second {"version":2}');
    await dev.write("message.txt", `export const message = "third";`);
    await dev.write("template.json", `{"version":3}`);
    await dev.fetch("/").equals('third {"version":3}');
  },
});
// The html chunk of a server file goes to the browser graph, so the server graphs have no html module to keep.
devTest("an import of a server file that asks for html gets the module that the file has", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import value from "../notes.txt";
      export default () => Response.json({ value });
    `,
    "notes.txt": `one`,
  },
  async test(dev) {
    await dev.fetch("/").equals({ value: "one" });
    await dev.write(
      "routes/index.ts",
      `
        import value from "../notes.txt" with { type: "html" };
        export default () => Response.json({ value });
      `,
    );
    await dev.fetch("/").equals({ value: "one" });
    await dev.write("notes.txt", `two`);
    await dev.fetch("/").equals({ value: "two" });
  },
});
devTest("saving a server file imported with the text loader does not run it", {
  framework: minimalFramework,
  files: {
    "snippet.ts": `globalThis.snippetRan = true;`,
    "routes/index.ts": `
      import snippet from '../snippet.ts' with { type: 'text' };
      export default function (req, meta) {
        return Response.json({ snippet: typeof snippet, ran: globalThis.snippetRan === true });
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals({ snippet: "string", ran: false });
    // A save used to bundle snippet.ts with the ts loader of its extension, and the server ran it.
    await dev.write("snippet.ts", `globalThis.snippetRan = true; // saved`);
    await dev.fetch("/").equals({ snippet: "string", ran: false });
  },
});
devTest("a file whose first bundle fails is still rebundled with the loader its import chose", {
  framework: minimalFramework,
  files: {
    "message.txt": `export const message = ;`,
    "routes/index.ts": `
      import { message } from '../message.txt' with { type: 'js' };
      export default function (req, meta) {
        return new Response(message);
      }
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    // The failed attempt is the only bundle of message.txt so far.
    await dev.write("message.txt", `export const message = "first";`);
    await dev.fetch("/").equals("first");
    await dev.write("message.txt", `export const message = "second";`);
    await dev.fetch("/").equals("second");
  },
});
devTest("saving files that the SSR graph imports with the text loader", {
  framework: { ...minimalFramework, serverComponents: separateSSRGraph },
  files: {
    "snippet.ts": `globalThis.snippetRan = true;`,
    "shared.ts": `export const shared = "one";`,
    "ssr.ts": `
      import snippet from './snippet.ts' with { type: 'text' };
      import sharedText from './shared.ts' with { type: 'text' };
      export const kinds = () => ({
        snippet: typeof snippet,
        shared: typeof sharedText,
        ran: globalThis.snippetRan === true,
      });
    `,
    "routes/index.ts": `
      import { shared } from '../shared';
      export default function (req, meta) {
        return new Response("index " + shared);
      }
    `,
    "routes/other.ts": `
      import { kinds } from '../ssr.ts' with { bunBakeGraph: 'ssr' };
      export default function (req, meta) {
        return Response.json(kinds());
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("index one");
    await dev.fetch("/other").equals({ snippet: "string", shared: "string", ran: false });

    // Only the SSR graph bundles snippet.ts. A save used to bundle it with the ts loader, and the server ran it.
    await dev.write("snippet.ts", `globalThis.snippetRan = true; // saved`);
    await dev.fetch("/other").equals({ snippet: "string", shared: "string", ran: false });

    // The server graph imports shared.ts as a module and the SSR graph imports it as text.
    // The dev server keeps one file for the two graphs, so a save takes the loader of the extension.
    await dev.write("shared.ts", `export const shared = "two";`);
    await dev.fetch("/").equals("index two");
    // The import of the SSR graph gets that module too, which has no default export.
    await dev.fetch("/other").equals({ snippet: "string", shared: "undefined", ran: false });
  },
});
devTest("a file that the browser imports as text and the server as a module keeps both loaders on a save", {
  framework: {
    fileSystemRouterTypes: [
      { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts", clientEntryPoint: "./client.ts" },
    ],
  },
  files: {
    "shared.ts": `export const x = 1;`,
    "client.ts": `
      import text from "./shared.ts" with { type: "text" };
      console.log(text);
    `,
    "server.ts": `
      export function render(req, meta) {
        const scripts = meta.modules.map(src => '<script type="module" src="' + src + '"></script>').join("");
        const body = "<p>" + meta.pageModule.default() + "</p>" + scripts;
        return new Response("<!DOCTYPE html><html><body>" + body + "</body></html>", {
          headers: { "Content-Type": "text/html" },
        });
      }
    `,
    "routes/index.ts": `
      import { x } from "../shared.ts";
      export default () => "x:" + x;
    `,
    "routes/second.ts": `
      import { x } from "../shared.ts";
      export default () => "x:" + x;
    `,
    "routes/third.ts": `
      import { x } from "../shared.ts";
      export default () => "x:" + x;
    `,
  },
  async test(dev) {
    await dev.fetch("/").expect.toInclude("<p>x:1</p>");
    await dev.write("shared.ts", `export const x = 2;`);
    // The browser bundle of a route is built on its first request, so /second shows the browser graph after the save.
    await dev.fetch("/second").expect.toInclude("<p>x:2</p>");
    {
      await using c = await dev.client("/second");
      await c.expectMessage("export const x = 2;");
    }

    // The same for a batch that also saves the file with the import of the text.
    {
      await using batch = await dev.batchChanges();
      await dev.write("shared.ts", `export const x = 3;`);
      await dev.write(
        "client.ts",
        `
          import text from "./shared.ts" with { type: "text" };
          console.log(text); // saved
        `,
      );
    }
    await dev.fetch("/third").expect.toInclude("<p>x:3</p>");
    await using c = await dev.client("/third");
    await c.expectMessage("export const x = 3;");
  },
});
devTest("a framework route that another route imports as text is still bundled as the route", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      export default function (req, meta) {
        return new Response("first");
      }
    `,
    "routes/early.ts": `
      import source from './index.ts' with { type: 'text' };
      export default function (req, meta) {
        return new Response(typeof source);
      }
    `,
    "routes/late.ts": `
      export default function (req, meta) {
        return new Response("no import yet");
      }
    `,
  },
  async test(dev) {
    const page = (text: string) => `
      export default function (req, meta) {
        return new Response("${text}");
      }
    `;
    // /early bundles routes/index.ts as a text module before the route of routes/index.ts is requested.
    await dev.fetch("/early").equals("string");
    await dev.fetch("/").equals("first");
    // The dev server keeps one module for the file: the import of /early gets the module of the route now.
    await dev.fetch("/early").equals("function");
    await dev.write("routes/index.ts", page("second"));
    await dev.fetch("/").equals("second");

    // An import that asks for the text of a bundled route gets the module of the route. The request comes first:
    // the macOS watcher reports a save only for a file that the dev server has bundled.
    await dev.fetch("/late").equals("no import yet");
    await dev.write(
      "routes/late.ts",
      `
        import source from './index.ts' with { type: 'text' };
        export default function (req, meta) {
          return new Response(typeof source);
        }
      `,
    );
    await dev.fetch("/late").equals("function");
    await dev.fetch("/").equals("second");
    await dev.write("routes/index.ts", page("third"));
    await dev.fetch("/").equals("third");

    // A batch that saves the file of the route and the routes that import it. The file has a role, so it does not
    // wait for what those imports ask for.
    {
      await using batch = await dev.batchChanges();
      await dev.write("routes/index.ts", page("fourth"));
      await dev.patch("routes/early.ts", { find: "typeof source", replace: "typeof source + ' early'" });
      await dev.patch("routes/late.ts", { find: "typeof source", replace: "typeof source + ' late'" });
    }
    await dev.fetch("/early").equals("function early");
    await dev.fetch("/late").equals("function late");
    await dev.fetch("/").equals("fourth");

    // The file of the route comes back as the route, and not as what the routes that failed ask for.
    if (isLinux) {
      await dev.delete("routes/index.ts", { errors: null });
      await dev.write("routes/index.ts", page("fifth"), { errors: null });
      await dev.fetch("/early").equals("function early");
      await dev.fetch("/").equals("fifth");
    }
  },
});
devTest("a page and a client entry point that client code imports as text are still bundled as modules after a save", {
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
      export function render(request, meta) {
        return new Response(meta.modules.join(" "));
      }
    `,
    "client.ts": `
      import { route } from "bun:bake/client";
      import other from "./routes/other.ts" with { type: "text" };
      const entry: string = "client entry, first";
      console.log(entry, other, route);
    `,
    "routes/index.ts": `
      import entry from "../client.ts" with { type: "text" };
      const page: string = "index page";
      export default () => page + entry;
    `,
    "routes/other.ts": `
      const page: string = "other page, first";
      export default () => page;
    `,
  },
  async test(dev) {
    // The browser bundle of a route. The server entry point answers with the url of that bundle.
    const bundle = async (route: string) => {
      const [url] = (await (await dev.fetch(route)).text()).split(" ");
      return await (await dev.fetch(url)).text();
    };
    // The route / bundles routes/other.ts as a text module before the route /other is requested.
    expect(await bundle("/")).toContain("page: string");

    await dev.write(
      "routes/other.ts",
      `
        const page: string = "other page, second";
        export default () => page;
      `,
    );
    await dev.patch("client.ts", { find: "client entry, first", replace: "client entry, second" });
    // As modules, the two files lose their type annotations.
    const saved = await bundle("/other");
    expect(saved).toContain("other page, second");
    expect(saved).toContain("client entry, second");
    expect(saved).not.toContain("page: string");
    expect(saved).not.toContain("entry: string");
  },
});
devTest("a client component that browser code imports as text stays a component after a save", {
  framework: {
    fileSystemRouterTypes: [{ ...minimalFramework.fileSystemRouterTypes![0], clientEntryPoint: "./client.ts" }],
    serverComponents: oneServerGraph,
  },
  files: {
    "client.ts": `import "bun:bake/client";`,
    "Comp.ts": `
      "use client";
      import note from "./note.txt";
      export function Button() { return note; }
    `,
    "note.txt": `first note`,
    "routes/index.ts": `
      import * as Comp from "../Comp";
      export default function (req, meta) {
        return Response.json({ button: typeof Comp.Button, modules: meta.modules });
      }
    `,
  },
  async test(dev) {
    // The module of Comp.ts in the browser bundle of the route.
    const component = async () => {
      const page = await dev.fetch("/").json();
      const script = await dev.fetch(page.modules[0]).text();
      const start = script.indexOf('"Comp.ts":');
      return script.slice(start, script.indexOf("\n  },", start));
    };
    // As a module, Comp.ts reads its import of note.txt. As text, it has the source of that import.
    expect(await component()).toContain("hmr.imports");

    // The only import of Comp.ts in the browser graph asks for its text.
    await dev.write(
      "client.ts",
      `
        import "bun:bake/client";
        import source from "./Comp.ts" with { type: "text" };
        console.log(typeof source);
      `,
    );
    expect(await component()).toContain("hmr.imports");
    // The save of a file that Comp.ts imports bundles Comp.ts again by its path.
    await dev.write("note.txt", `second note`);
    expect(await component()).toContain("hmr.imports");
  },
});
// The server graph has the proxy of a client component. An import in a server file that asks for the text of the
// component gets that module, also while no module in use imports the component.
devTest("a client component that a server file imports as text stays a component for its route", {
  framework: {
    fileSystemRouterTypes: [{ ...minimalFramework.fileSystemRouterTypes![0], clientEntryPoint: "./client.ts" }],
    serverComponents: oneServerGraph,
  },
  files: {
    "client.ts": `import "bun:bake/client";`,
    "Comp.ts": `
      "use client";
      export function Button() { return "button"; }
    `,
    "parts.ts": `export * as Comp from "./Comp";`,
    "routes/index.ts": `
      import { Comp } from "../parts";
      export default () => Response.json({ button: typeof Comp.Button });
    `,
    "routes/other.ts": `export default () => Response.json({ source: "no import" });`,
  },
  async test(dev) {
    const page = `
      import { Comp } from "../parts";
      export default () => Response.json({ button: typeof Comp.Button });
    `;
    const button = (await dev.fetch("/").json()).button;
    await dev.fetch("/other").equals({ source: "no import" });

    // No module in use imports parts.ts now, so no module in use imports Comp.ts.
    await dev.write("routes/index.ts", `export default () => Response.json({ button: "no import" });`);
    await dev.fetch("/").equals({ button: "no import" });
    await dev.write(
      "routes/other.ts",
      `
        import source from "../Comp.ts" with { type: "text" };
        export default () => Response.json({ source: typeof source });
      `,
    );
    await dev.fetch("/other").equals({ source: "undefined" });
    await dev.write("routes/index.ts", page);
    await dev.fetch("/").equals({ button });
  },
});
for (const serverComponents of [oneServerGraph, separateSSRGraph]) {
  const mode = `separateSSRGraph: ${serverComponents.separateSSRGraph}`;
  const framework = {
    fileSystemRouterTypes: [{ ...minimalFramework.fileSystemRouterTypes![0], clientEntryPoint: "./client.ts" }],
    serverComponents,
  };
  // The module of `file` in the browser bundle of the route.
  const browserModule = async (dev: Dev, file: string) => {
    const page = await dev.fetch("/").json();
    const script = await dev.fetch(page.modules[0]).text();
    const start = script.indexOf(`\n  ${JSON.stringify(file)}`);
    if (start === -1) throw new Error(`${file} is not in the browser bundle of the route`);
    return script.slice(start, script.indexOf("\n  },", start));
  };

  devTest(`a file that browser code imports as text becomes a client component (${mode})`, {
    framework,
    files: {
      "client.ts": `
        import "bun:bake/client";
        import source from "./Comp.ts" with { type: "text" };
        console.log(typeof source);
      `,
      "Comp.ts": `
        import note from "./note.txt";
        export function Button() { return note; }
      `,
      "note.txt": `first note`,
      "routes/index.ts": `
        import * as Comp from "../Comp";
        export default function (req, meta) {
          return Response.json({ button: typeof Comp.Button, modules: meta.modules });
        }
      `,
    },
    async test(dev) {
      // As a module, Comp.ts reads its import of note.txt. As text, it has the source of that import.
      expect(await browserModule(dev, "Comp.ts")).not.toContain("hmr.imports");

      // Comp.ts is bundled for the browser by its path, with the text loader that its import asks for. The
      // server finds the directive in the same bundle, and the browser has to get the component.
      await dev.write(
        "Comp.ts",
        `
          "use client";
          import note from "./note.txt";
          export function Button() { return note; }
        `,
      );
      expect(await browserModule(dev, "Comp.ts")).toContain("hmr.imports");
    },
  });

  // The browser module of the file waits for what client.ts asks for. The server finds the directive in that
  // bundle, and the copy that it makes for the browser is the module.
  devTest(`a file becomes a client component in the batch that saves the module that imports its text (${mode})`, {
    framework,
    files: {
      "client.ts": `
        import "bun:bake/client";
        import source from "./Comp.ts" with { type: "text" };
        console.log(typeof source);
      `,
      "Comp.ts": `
        import note from "./note.txt";
        export function Button() { return note; }
      `,
      "note.txt": `first note`,
      "routes/index.ts": `
        import * as Comp from "../Comp";
        export default function (req, meta) {
          return Response.json({ button: typeof Comp.Button, modules: meta.modules });
        }
      `,
    },
    async test(dev) {
      expect(await browserModule(dev, "Comp.ts")).not.toContain("hmr.imports");
      {
        await using batch = await dev.batchChanges();
        await dev.write(
          "Comp.ts",
          `
            "use client";
            import note from "./note.txt";
            export function Button() { return note; }
          `,
        );
        await dev.patch("client.ts", { find: "console.log(typeof source)", replace: "console.log(typeof source, 1)" });
      }
      expect(await browserModule(dev, "Comp.ts")).toContain("hmr.imports");
    },
  });

  // The server graph bundles the browser copy of a client component. So the import record of that copy says what
  // the component asks for now, and its edge of before does not.
  devTest(`a client component changes the type of its import in the batch that saves the file (${mode})`, {
    framework,
    files: {
      "client.ts": `import "bun:bake/client";`,
      "Comp.ts": `
        "use client";
        import value from "./data.txt" with { type: "js" };
        export function Button() { return value; }
      `,
      "data.txt": `export default { version: 1 };`,
      "routes/index.ts": `
        import * as Comp from "../Comp";
        export default function (req, meta) {
          return Response.json({ button: typeof Comp.Button, modules: meta.modules });
        }
      `,
    },
    async test(dev) {
      expect(await browserModule(dev, "data.txt")).toContain("version: 1");
      {
        await using batch = await dev.batchChanges();
        await dev.write("data.txt", `export default { version: 2 };`);
        await dev.write(
          "Comp.ts",
          `
            "use client";
            import value from "./data.txt" with { type: "file" };
            export function Button() { return value; }
          `,
        );
      }
      // The url of the copied file, not the text of the file.
      const module = await browserModule(dev, "data.txt");
      expect(module).toContain("/_bun/asset/");
      expect(module).not.toContain("version: 2");
    },
  });

  const component = (attribute: string, marker = "") => `
    "use client";
    import data from "./data.json"${attribute};
    export function Button() { return typeof data + ":" + (typeof data === "string" ? data : data.version) + ${JSON.stringify(marker)}; }
  `;
  devTest(`a client component imports a file with a type (${mode})`, {
    framework,
    files: {
      "client.ts": `import "bun:bake/client";`,
      "Comp.ts": component(` with { type: "text" }`),
      "data.json": `{"version":1}`,
      // With one server graph the route calls the component. With two, the SSR graph has its own copy.
      "routes/index.ts": `
        import * as Comp from "../Comp";
        export default function (req, meta) {
          return Response.json({ server: ${serverComponents.separateSSRGraph ? "typeof Comp.Button" : "Comp.Button.value()"}, modules: meta.modules });
        }
      `,
      ...(serverComponents.separateSSRGraph && {
        "routes/ssr.ts": `
          import { Button } from "../Comp" with { bunBakeGraph: "ssr" };
          export default function (req, meta) {
            return Response.json({ server: Button() });
          }
        `,
      }),
    },
    async test(dev) {
      // What the component gives on the server, and whether the browser has the text of data.json or its object.
      const page = async () => ({
        server: (await dev.fetch(serverComponents.separateSSRGraph ? "/ssr" : "/").json()).server,
        browserHasText: (await browserModule(dev, "data.json")).includes(`'{"version":`),
      });
      expect(await page()).toEqual({ server: `string:{"version":1}`, browserHasText: true });
      for (const version of [2, 3]) {
        await dev.write("data.json", `{"version":${version}}`);
        expect(await page()).toEqual({ server: `string:{"version":${version}}`, browserHasText: true });
      }

      // The component drops the type, and adds it again.
      await dev.write("Comp.ts", component(""));
      expect(await page()).toEqual({ server: "object:3", browserHasText: false });
      await dev.write("data.json", `{"version":4}`);
      expect(await page()).toEqual({ server: "object:4", browserHasText: false });
      await dev.write("Comp.ts", component(` with { type: "text" }`, " saved"));
      expect(await page()).toEqual({ server: `string:{"version":4} saved`, browserHasText: true });
    },
  });
}
devTest("a route file that a script imports as text is bundled as the route when its script is deleted", {
  files: {
    "bun.app.ts": `
      import main from "./main.html";
      import about from "./about.htm" with { type: "html" };
      export default {
        static: { "/main": main, "/about": about },
        fetch() {
          return new Response("Not Found", { status: 404 });
        },
      };
    `,
    "main.html": emptyHtmlFile({ scripts: ["main.ts"] }),
    "main.ts": `
      import about from "./about.htm" with { type: "text" };
      console.log(typeof about);
    `,
    "about.htm": emptyHtmlFile({ scripts: ["about.ts"], body: "<p>about</p>" }),
    "about.ts": `console.log("about");`,
  },
  htmlFiles: [],
  async test(dev) {
    await dev.fetch("/about").expect.toInclude("<p>about</p>");
    // main.ts asks for about.htm as text after the route bundled it as html.
    await dev.fetch("/main").expect.toInclude("<script");

    // about.htm is bundled again to report its missing script: as the html of its route, not as the text that main.ts asks for.
    await dev.delete("about.ts", { errors: null });
    expect((await dev.fetch("/about")).status).toBe(500);
  },
});
// No module imports about.htm, and the dev server gave it the html loader. Its route needs the bundle of a save.
devTest("the html file of a route with another extension is bundled again when it is saved", {
  files: {
    "bun.app.ts": `
      import about from "./about.htm" with { type: "html" };
      export default {
        static: { "/about": about },
        fetch() {
          return new Response("Not Found", { status: 404 });
        },
      };
    `,
    "about.htm": emptyHtmlFile({ scripts: ["about.ts"], body: "<p>first</p>" }),
    "about.ts": `
      import note from "./note.txt" with { type: "json" };
      console.log("about " + note.version);
    `,
    "note.txt": `{"version":1}`,
  },
  htmlFiles: [],
  async test(dev) {
    await using c = await dev.client("/about");
    await c.expectMessage("about 1");
    await c.expectReload(async () => {
      await dev.write("about.htm", emptyHtmlFile({ scripts: ["about.ts"], body: "<p>second</p>" }));
    });
    await c.expectMessage("about 1");
    await dev.fetch("/about").expect.toInclude("<p>second</p>");
  },
});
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

for (const sideEffects of [false, true]) {
  const barrel = (comment = "") => `
    import template from "./template.json" with { type: "text" };
    import snippet from "./snippet.ts" with { type: "text" };
    export { template, snippet }; ${comment}
  `;
  const route = (comment = "") => `
    import { template } from "../lib/index.ts";
    export default function () {
      return Response.json({ template: typeof template, ran: globalThis.snippetRan === true });
    } ${comment}
  `;
  devTest(`barrel optimization: a saved file that a barrel imports as text is not run (sideEffects: ${sideEffects})`, {
    framework: minimalFramework,
    files: {
      "routes/index.ts": route(),
      "lib/package.json": JSON.stringify({ name: "lib", sideEffects }),
      "lib/index.ts": barrel(),
      "lib/template.json": `{"template":1}`,
      "lib/snippet.ts": `globalThis.snippetRan = true;`,
    },
    async test(dev) {
      await dev.fetch("/").equals({ template: "string", ran: false });
      // The barrel is an entry point of this bundle, so each of its imports is bundled.
      await dev.write("lib/index.ts", barrel("// saved"));
      await dev.fetch("/").equals({ template: "string", ran: false });
      // With sideEffects: false, the barrel is parsed again for its importer, which does not use snippet.ts, and the
      // graph loses that import. The module of snippet.ts stays the text. With sideEffects: true, the barrel keeps
      // its import.
      await dev.write("routes/index.ts", route("// saved"));
      await dev.fetch("/").equals({ template: "string", ran: false });
      await dev.write("lib/snippet.ts", `globalThis.snippetRan = true; // saved`);
      await dev.fetch("/").equals({ template: "string", ran: false });
    },
  });
}
// A barrel with an export that no import uses is parsed again for every import. When it waits, its import is asked
// like the import of any other file that waits.
devTest("barrel optimization: a barrel that was imported as text is a module again in the batch that saves it", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `import { Alpha } from "./lib/index.ts"; console.log("first " + Alpha);`,
    "lib/package.json": JSON.stringify({ name: "lib", sideEffects: false }),
    "lib/index.ts": `
      export { Alpha } from "./alpha.ts";
      export { Beta } from "./beta.ts";
    `,
    "lib/alpha.ts": `export const Alpha = "ALPHA";`,
    "lib/beta.ts": `export const Beta = "BETA";`,
  },
  htmlFiles: ["index.html"],
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("first ALPHA");
    await c.expectReload(async () => {
      await dev.write(
        "index.ts",
        `import text from "./lib/index.ts" with { type: "text" }; console.log("second " + typeof text);`,
      );
    });
    await c.expectMessage("second string");
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write(
        "lib/index.ts",
        `
          export { Alpha } from "./alpha.ts";
          export { Beta } from "./beta.ts"; // saved
        `,
      );
      await dev.write(
        "index.ts",
        `import { Alpha, Beta } from "./lib/index.ts"; console.log("third " + Alpha + " " + Beta);`,
      );
    });
    await c.expectMessage("third ALPHA BETA");
  },
});
devTest("barrel optimization: a text import that the barrel defers is saved, then used", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `import { template } from "./lib/index.ts"; console.log("template:" + template);`,
    "lib/package.json": JSON.stringify({ name: "lib", sideEffects: false }),
    "lib/index.ts": `
      import template from "./template.html" with { type: "text" };
      import other from "./other.ts" with { type: "text" };
      export { template, other };
    `,
    "lib/template.html": `<p>one</p>`,
    "lib/other.ts": `console.log("other ran 1");`,
  },
  htmlFiles: ["index.html"],
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("template:<p>one</p>");
    await c.expectReload(async () => {
      await dev.write("lib/template.html", `<p>two</p>`);
    });
    await c.expectMessage("template:<p>two</p>");
    await c.expectReload(async () => {
      await dev.write(
        "index.ts",
        `import { template } from "./lib/index.ts"; console.log("template:" + template); // saved`,
      );
    });
    await c.expectMessage("template:<p>two</p>");

    await dev.write("lib/other.ts", `console.log("other ran 2");`);
    await c.expectReload(async () => {
      await dev.write(
        "index.ts",
        `
          import { template, other } from "./lib/index.ts";
          console.log("template:" + template);
          console.log("other:" + typeof other + ":" + other);
        `,
      );
    });
    await c.expectMessage("template:<p>two</p>", `other:string:console.log("other ran 2");`);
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

// Nested `:fullscreen` rules copy the body once per vendor prefix at each level, which the CSS
// printer rejects. This only fails because the dev server prints and minifies with different targets.
// If that changes, this test needs another stylesheet that fails to print.
devTest("editing an @imported stylesheet recovers from a failed CSS print", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["main.css"],
      body: "hello",
    }),
    "main.css": `@import "./child.css";\nbody { margin: 0; }\n`,
    "child.css":
      Array.from({ length: 30 }, (_, i) => `.x${i}:fullscreen {`).join("\n") +
      "\ncolor: red;\n" +
      Buffer.alloc(30, "}").toString() +
      "\n",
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
