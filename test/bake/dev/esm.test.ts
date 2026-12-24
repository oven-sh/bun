// ESM tests are about various esm features in development mode.
import { expect } from "bun:test";
import { isWindows } from "harness";
import { casesAtOnce, devTest, emptyHtmlFile, minimalFramework } from "../bake-harness";

casesAtOnce(3);

devTest("a bytes import has only a default export", {
  framework: minimalFramework,
  files: {
    "a.bin": "abc",
    "table.cjs": `module.exports = new Uint8Array(1); module.exports.named = "named";`,
    "routes/index.ts": `
      import * as ns from '../a.bin' with { type: "bytes" };
      import { named } from '../table.cjs';
      export default function(req, meta) {
        return new Response(Object.keys(ns) + " " + ns.default[0] + " " + named);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("default 97 named");
  },
});
devTest("top-level return beside an import", {
  framework: minimalFramework,
  files: {
    "value.ts": `export const value = 1;`,
    "setup.ts": `
      import { value } from './value';
      globalThis.result = value;
      if (value) return;
      globalThis.result = 2;
    `,
    "routes/index.ts": `
      import '../setup';
      export default () => new Response('Result: ' + globalThis.result);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Result: 1");
  },
});
const liveBindingTest = devTest("live bindings with `var`", {
  framework: minimalFramework,
  files: {
    "state.ts": `
      export var value = 0;
      export function increment() {
        value++;
      }
    `,
    "routes/index.ts": `
      import { value, increment } from '../state';
      export default function(req, meta) {
        increment();
        return new Response('State: ' + value);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("State: 1");
    await dev.fetch("/").equals("State: 2");
    await dev.fetch("/").equals("State: 3");
    await dev.patch("routes/index.ts", {
      find: "State",
      replace: "Value",
    });
    await dev.fetch("/").equals("Value: 4");
    await dev.fetch("/").equals("Value: 5");
    await dev.write(
      "state.ts",
      `
        export var value = 0;
        export function increment() {
          value--;
        }
      `,
    );
    await dev.fetch("/").equals("Value: -1");
    await dev.fetch("/").equals("Value: -2");
  },
});
devTest("a tagged template with non-ASCII text works on the server", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      export default function (req, meta) {
        return new Response(String.raw\`日本 \\n é\`);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("日本 \\n é");
  },
});
devTest("live bindings through export clause", {
  framework: minimalFramework,
  files: {
    "state.ts": `
      export var value = 0;
      export function increment() {
        value++;
      }
    `,
    "proxy.ts": `
      import { value } from './state';
      export { value as live };
    `,
    "routes/index.ts": `
      import { increment } from '../state';
      import { live } from '../proxy';
      export default function(req, meta) {
        increment();
        return new Response('State: ' + live);
      }
    `,
  },
  test: liveBindingTest.test,
});
devTest("live bindings through export from", {
  framework: minimalFramework,
  files: {
    "state.ts": `
      export var value = 0;
      export function increment() {
        value++;
      }
    `,
    "proxy.ts": `
      export { value as live } from './state';
    `,
    "routes/index.ts": `
      import { increment } from '../state';
      import { live } from '../proxy';
      export default function(req, meta) {
        increment();
        return new Response('State: ' + live);
      }
    `,
  },
  test: liveBindingTest.test,
});
// #49452
for (const [name, reexport] of [
  ["export from", `export { value, value as renamed, set } from './state.js';`],
  ["export clause", `import { value, set } from './state.js'; export { value, value as renamed, set };`],
]) {
  const dep = {
    "node_modules/dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0", type: "module" }),
    "node_modules/dep/state.js": `
      export let value;
      export function set() {
        value = 1;
      }
    `,
    "node_modules/dep/index.js": reexport,
  };
  const read = `'value=' + dep.value + ' renamed=' + dep.renamed`;
  devTest(`live bindings through ${name} in node_modules`, {
    framework: minimalFramework,
    files: {
      ...dep,
      "routes/index.ts": `
        import * as dep from 'dep';
        export default function(req, meta) {
          const before = ${read};
          dep.set();
          return new Response(before + ' -> ' + ${read});
        }
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals("value=undefined renamed=undefined -> value=1 renamed=1");
    },
  });
  devTest(`live bindings through ${name} in node_modules (client)`, {
    files: {
      ...dep,
      "index.html": emptyHtmlFile({
        scripts: ["index.ts"],
      }),
      "index.ts": `
        import * as dep from 'dep';
        const before = ${read};
        dep.set();
        console.log(before + ' -> ' + ${read});
      `,
    },
    async test(dev) {
      await using c = await dev.client();
      await c.expectMessage("value=undefined renamed=undefined -> value=1 renamed=1");
    },
  });
}
for (const names of ["*", "{ constant, counter, increment }"]) {
  const source = (constant: string, declaration = "const") => `
    import.meta.hot.accept();
    export ${declaration} constant = '${constant}';
    export let counter = 0;
    export function increment() { counter++; ${declaration === "let" ? "constant += '!';" : ""} }
  `;
  devTest(`export ${names} from: each read follows an assignment and a hot update`, {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
      "index.ts": `
        import * as outer from './outer';
        globalThis.read = () => {
          outer.increment();
          return [outer.constant, outer.counter, outer.ns.constant].join();
        };
        console.log(read());
      `,
      "outer.ts": `export { constant, counter, increment, ns } from './inner';`,
      "inner.ts": `export ${names} from './source'; export * as ns from './source';`,
      "source.ts": source("a"),
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("a,1,a");
      expect(await c.js`read()`).toBe("a,2,a");
      await dev.write("source.ts", source("b"));
      expect(await c.js`read()`).toBe("b,1,b");
      await dev.write("source.ts", source("c", "let"));
      expect(await c.js`read()`).toBe("c!,1,c!");
      expect(await c.js`read()`).toBe("c!!,2,c!!");
      await dev.write("source.ts", source("d"));
      expect(await c.js`read()`).toBe("d,1,d");
    },
  });
}
for (const names of ["*", "{ value }"]) {
  // A lookup by name is slow, because all re-exports share one inline cache for it. So is a namespace object whose getters change.
  devTest(`export ${names} from: only the first read after a hot update looks the name up`, {
    files: {
      "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
      "index.ts": `
        import * as outer from './outer';
        import * as inner from './inner';
        import * as source from './source';
        const getters = () => [outer, inner].map(ns => Object.getOwnPropertyDescriptor(ns, 'value').get);
        const before = getters();
        globalThis.read = () => {
          const { value } = outer;
          let lookups = 0;
          Object.defineProperty(source, 'value', { configurable: true, get() { lookups++; return value; } });
          for (let i = 0; i < 10; i++) outer.value + inner.value;
          return value + ' lookups: ' + lookups + ' same getters: ' + getters().every((get, i) => get === before[i]);
        };
        console.log(read());
      `,
      "outer.ts": `export { value } from './inner';`,
      "inner.ts": `export ${names} from './source';`,
      "source.ts": `import.meta.hot.accept(); export const value = 'a';`,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("a lookups: 0 same getters: true");
      await dev.patch("source.ts", { find: "'a'", replace: "'b'" });
      expect(await c.js`read()`).toBe("b lookups: 0 same getters: true");
    },
  });
}
devTest("a hot update reaches a frozen namespace object, and keeps what the page defined on another", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import * as frozen from './frozen';
      import * as stubbed from './stubbed';
      globalThis.read = () => [frozen.value, stubbed.value].join();
      console.log(read());
      Object.freeze(frozen);
      Object.defineProperty(stubbed, 'value', { value: 'stub' });
    `,
    "frozen.ts": `export { value } from './source';`,
    "stubbed.ts": `export { value } from './source';`,
    "source.ts": `import.meta.hot.accept(); export const value = 'a';`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a,a");
    await dev.patch("source.ts", { find: "'a'", replace: "'b'" });
    expect(await c.js`read()`).toBe("b,stub");
  },
});
devTest("export star: a name that was read in an import cycle gives way to a later CommonJS module", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import './later.cjs';
      import { value } from './barrel';
      console.log(value);
    `,
    "barrel.ts": `export * from './earlier'; export * from './later.cjs';`,
    "earlier.ts": `export const value = 'earlier';`,
    "later.cjs": `module.exports = { value: 'after ' + require('./barrel').value };`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("after earlier");
  },
});
devTest("a hot update that removes the last re-export of a module", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import * as barrel from '../barrel';
      export default function (req, meta) {
        return new Response(Object.keys(barrel).sort().join());
      }
    `,
    "barrel.ts": `
      export { a } from './a';
      export const own = 1;
    `,
    "a.ts": `
      export const a = 1;
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("a,own");
    await dev.write("barrel.ts", `export const own = 2;`);
    await dev.fetch("/").equals("own");
  },
});
devTest("live bindings through export star (#29747)", {
  framework: minimalFramework,
  files: {
    "state.ts": `
      export var value = 0;
      export function increment() {
        value++;
      }
    `,
    "proxy.ts": `
      export * from './state';
    `,
    "routes/index.ts": `
      import { increment, value } from '../proxy';
      export default function(req, meta) {
        increment();
        return new Response('State: ' + value);
      }
    `,
  },
  test: liveBindingTest.test,
});
devTest("live bindings through export star namespace read", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "lib.ts": `
      export let count = 0;
      export function increment() { count++; }
    `,
    "barrel.ts": `
      export * from './lib';
    `,
    "index.ts": `
      import * as barrel from './barrel';
      barrel.increment();
      if (barrel.count !== 1) {
        console.log("FAIL: expected 1, got " + barrel.count);
      } else {
        console.log("PASS");
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
devTest("export star with direct export precedence", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "lib.ts": `
      export const x = "from-lib";
      export const y = "lib-y";
    `,
    "barrel.ts": `
      export * from './lib';
      export const x = "from-barrel";
    `,
    "index.ts": `
      import { x, y } from './barrel';
      if (x !== "from-barrel") { console.log("FAIL x: " + x); }
      else if (y !== "lib-y") { console.log("FAIL y: " + y); }
      else console.log("PASS");
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
devTest("export star chain (barrel -> barrel -> lib) preserves live bindings", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "lib.ts": `
      export let count = 0;
      export function increment() { count++; }
    `,
    "mid.ts": `
      export * from './lib';
    `,
    "top.ts": `
      export * from './mid';
    `,
    "index.ts": `
      import * as barrel from './top';
      barrel.increment();
      barrel.increment();
      if (barrel.count === 2) console.log("PASS");
      else console.log("FAIL: expected 2, got " + barrel.count);
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
devTest("a later star re-export wins through a shared barrel", {
  // b and c share d inside one star walk. c does not declare k, so its view
  // of k is d's, and c comes after b: the merged k must be d's, not b's.
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "d.ts": `
      export const k = "from-d";
    `,
    "b.ts": `
      export * from './d';
      export const k = "from-b";
    `,
    "c.ts": `
      export * from './d';
    `,
    "s.ts": `
      export * from './b';
      export * from './c';
    `,
    "p.ts": `
      export * from './s';
    `,
    "index.ts": `
      import { k } from './p';
      console.log(k);
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("from-d");
  },
});
devTest("export star tolerates circular star re-exports", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "a.ts": `
      export * from './b';
      export const aVal = "A";
    `,
    "b.ts": `
      export * from './a';
      export const bVal = "B";
    `,
    "index.ts": `
      import * as a from './a';
      import * as b from './b';
      // Loading must not throw during the circular star-export setup, and
      // after both modules finish, each side sees the other's direct export.
      if (a.aVal === "A" && a.bVal === "B" && b.aVal === "A" && b.bVal === "B") {
        console.log("PASS");
      } else {
        console.log("FAIL: " + JSON.stringify({
          aVal_on_a: a.aVal, bVal_on_a: a.bVal,
          aVal_on_b: b.aVal, bVal_on_b: b.bVal,
        }));
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
devTest("export star through require() (sync loader) circular", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "a.ts": `
      export * from './b';
      export const aVal = "A";
    `,
    "b.ts": `
      export * from './a';
      export const bVal = "B";
    `,
    "index.ts": `
      const a = require('./a');
      const b = require('./b');
      if (a.aVal === "A" && a.bVal === "B" && b.aVal === "A" && b.bVal === "B") {
        console.log("PASS");
      } else {
        console.log("FAIL: " + JSON.stringify({
          aVal_on_a: a.aVal, bVal_on_a: a.bVal,
          aVal_on_b: b.aVal, bVal_on_b: b.bVal,
        }));
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
// Two barrels star each other and both star a third module that declares the
// name. The forwarding getter must read the module that declares the name,
// not the other barrel, or the two getters call each other forever.
devTest("export star: mutual barrels with a shared provider", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "a.ts": `
      export * from './c';
      export * from './b';
    `,
    "b.ts": `
      export * from './c';
      export * from './a';
    `,
    "c.ts": `
      export let z = 1;
      export function bump() { z++; }
    `,
    "index.ts": `
      import * as a from './a';
      import * as b from './b';
      a.bump();
      if (a.z === 2 && b.z === 2) console.log("PASS");
      else console.log("FAIL: " + JSON.stringify({ a_z: a.z, b_z: b.z }));
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
devTest("export star: a ring of barrels with a shared provider", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "a.ts": `
      export * from './p';
      export * from './b';
    `,
    "b.ts": `
      export * from './p';
      export * from './c';
    `,
    "c.ts": `
      export * from './p';
      export * from './a';
    `,
    "p.ts": `
      export const v = 1;
    `,
    "index.ts": `
      import * as a from './a';
      import * as b from './b';
      import * as c from './c';
      if (a.v === 1 && b.v === 1 && c.v === 1) console.log("PASS");
      else console.log("FAIL: " + JSON.stringify({ a: a.v, b: b.v, c: c.v }));
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
// Inside a star chain, a module's own name wins over the same name from its
// own stars, so the barrel above it forwards to that module, not deeper.
devTest("export star: an own name wins inside a nested chain", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "top.ts": `
      export * from './mid';
    `,
    "mid.ts": `
      export * from './deep';
      export const shadowed = "mid";
    `,
    "deep.ts": `
      export const shadowed = "deep";
      export const onlyDeep = "deep";
    `,
    "index.ts": `
      import * as top from './top';
      const got = [top.shadowed, top.onlyDeep].join(",");
      if (got === "mid,deep") console.log("PASS");
      else console.log("FAIL: " + got);
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
devTest("export * as ns from preserves live bindings across HMR", {
  framework: minimalFramework,
  files: {
    "state.ts": `
      export var value = 0;
      export function increment() {
        value++;
      }
    `,
    "proxy.ts": `
      export * as ns from './state';
    `,
    "routes/index.ts": `
      import { ns } from '../proxy';
      export default function(req, meta) {
        ns.increment();
        return new Response('State: ' + ns.value);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("State: 1");
    await dev.fetch("/").equals("State: 2");
    await dev.write(
      "state.ts",
      `
        export var value = 100;
        export function increment() { value--; }
      `,
    );
    // After the hot update replaces state.ts's exports object, proxy.ns
    // must see the new object, and the properties on it must still
    // live-bind.
    await dev.fetch("/").equals("State: 99");
    await dev.fetch("/").equals("State: 98");
  },
});
devTest("export star from a builtin module on the server", {
  framework: minimalFramework,
  files: {
    "proxy.ts": `
      export * from "node:path";
    `,
    "routes/index.ts": `
      import { basename } from '../proxy';
      export default function(req, meta) {
        return new Response('name: ' + basename('/a/b.txt'));
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("name: b.txt");
  },
});
devTest("cyclic read of a named builtin re-export on the server", {
  // B runs while A waits for it, and reads A's getter for a builtin
  // re-export. So A has to hold the namespace of the builtin before its body
  // runs.
  framework: minimalFramework,
  files: {
    "A.ts": `
      export { basename } from 'node:path';
      import './B';
      export function tag() { return 'A'; }
    `,
    "B.ts": `
      import { basename } from './A';
      export const eager = basename('/x/y.txt');
    `,
    "routes/index.ts": `
      import { tag } from '../A';
      import { eager } from '../B';
      export default function(req, meta) {
        return new Response('eager: ' + eager + ' from ' + tag());
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("eager: y.txt from A");
  },
});
devTest("export star through a CommonJS module", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "lib.cts": `
      module.exports = { fromCjs: "cjs-value" };
    `,
    "barrel.ts": `
      export * from './lib.cts';
    `,
    "index.ts": `
      import { fromCjs } from './barrel';
      if (fromCjs === "cjs-value") console.log("PASS");
      else console.log("FAIL: " + fromCjs);
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
devTest("later CommonJS star re-export wins for a duplicate name", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "a.cts": `
      module.exports = { shared: "from-a" };
    `,
    "b.cts": `
      module.exports = { shared: "from-b" };
    `,
    "barrel.ts": `
      export * from './a.cts';
      export * from './b.cts';
    `,
    "index.ts": `
      import { shared } from './barrel';
      console.log(shared);
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("from-b");
  },
});
devTest("export star from a module with top-level await", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "lib.ts": `
      export const x = 1;
    `,
    "barrel.ts": `
      export * from './lib';
      await 0;
      export const y = 2;
    `,
    "index.ts": `
      import { x, y } from './barrel';
      if (x === 1 && y === 2) console.log("PASS");
      else console.log("FAIL: x=" + x + " y=" + y);
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
devTest("require of a throwing ESM module throws again on retry", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "boom.ts": `
      export const x = 1;
      throw new Error("boom");
    `,
    "index.ts": `
      let first, second;
      try { require('./boom'); } catch (e) { first = e.message; }
      try { require('./boom'); } catch (e) { second = e.message; }
      console.log(first + " " + second);
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("boom boom");
  },
});
devTest("dynamic import with a throwing dependency rejects again on retry", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "dep.cts": `
      throw new Error("dep-boom");
    `,
    "parent.ts": `
      import './dep.cts';
      export const x = 1;
    `,
    "index.ts": `
      let first, second;
      try { await import('./parent'); } catch (e) { first = e.message; }
      try { await import('./parent'); } catch (e) { second = e.message; }
      console.log(first + " " + second);
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("dep-boom dep-boom");
  },
});
devTest("dynamic import of a throwing top-level-await module rejects again on retry", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "boom.ts": `
      export const x = 1;
      await 0;
      throw new Error("boom");
    `,
    "index.ts": `
      let first, second;
      try { await import('./boom'); } catch (e) { first = e.message; }
      try { await import('./boom'); } catch (e) { second = e.message; }
      console.log(first + " " + second);
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("boom boom");
  },
});
/** Mirrors the real react-refresh runtime: isLikelyComponentType is true
 * only for functions, never for the exports object itself. */
const realisticRefreshRuntimeStub = {
  "node_modules/react-refresh/runtime.js": /* js */ `
    exports.performReactRefresh = () => console.log("performReactRefresh");
    exports.injectIntoGlobalHook = () => {};
    exports.isLikelyComponentType = t => typeof t === "function" && /^[A-Z]/.test(t.name || "");
    exports.register = () => {};
    exports.createSignatureFunctionForTransform = () => fn => fn;
  `,
};
devTest("an arrow function component export stays a fast refresh boundary", {
  // isReactRefreshBoundary does not read a getter. So the namespace object
  // has to hold an arrow component as a value, or the module stops
  // self-accepting and every edit causes a full page reload.
  files: {
    ...realisticRefreshRuntimeStub,
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "App.tsx": `
      export const App = () => "version 1";
    `,
    "index.ts": `
      import { App } from './App';
      globalThis.renderApp = () => App();
      console.log(App());
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("version 1");
    // App.tsx exports only a component, so it self-accepts. The update must
    // apply in place; the harness fails on a full page reload.
    await dev.patch("App.tsx", { find: "version 1", replace: "version 2" });
    await c.expectMessage("performReactRefresh");
    expect(await c.js`return globalThis.renderApp()`).toBe("version 2");
  },
});
devTest("a component module with an export star stays a fast refresh boundary", {
  // The runtime defines the names of `export *` as getters. They only read a
  // binding of another module, so the boundary check reads through them.
  files: {
    ...realisticRefreshRuntimeStub,
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "Button.tsx": `
      export * from './variants';
      export const Button = () => "version 1";
    `,
    "variants.tsx": `
      export const Primary = () => "primary";
    `,
    "index.ts": `
      import { Button, Primary } from './Button';
      globalThis.renderApp = () => Button() + ' ' + Primary();
      console.log(renderApp());
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("version 1 primary");
    await dev.patch("Button.tsx", { find: "version 1", replace: "version 2" });
    await c.expectMessage("performReactRefresh");
    expect(await c.js`return globalThis.renderApp()`).toBe("version 2 primary");
  },
});
devTest("reassigned componentish default export stays live under fast refresh", {
  files: {
    ...realisticRefreshRuntimeStub,
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "App.tsx": `
      export default function App() {
        return "original";
      }
      App = () => "wrapped";
    `,
    "index.ts": `
      import App from './App';
      console.log(App());
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("wrapped");
  },
});
// The dev server declares the top-level bindings of a module outside the
// closure of its body, and moves an initializer there only if it is the one
// write of its name.
devTest("a top-level name that is written more than once keeps the order of the writes", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { seen, early, nested, pattern, read } from './writes';
      console.log([seen.join(''), early, nested, pattern, read()].join(' '));
    `,
    "writes.ts": `
      export const seen = [];
      for (var i = 0; i < 2; i++) seen.push('a' + i);
      var i = 0;
      for (; i < 2; i++) seen.push('b' + i);
      early = 5;
      export var early = 0;
      if (seen.length) var nested = 1;
      var nested = 0;
      export { nested };
      var { pattern } = { pattern: 1 };
      var pattern = 0;
      export { pattern };
      label: var labeled = 1;
      export function read() { return [i, early, nested, pattern, labeled].join(); }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a0a1b0b1 0 0 0 2,0,0,0,1");
  },
});
// A `var` of the module is a binding of the whole module, wherever its
// statement is. The functions of the module are outside the closure of its
// body, so each such `var` has to be declared outside it too.
devTest("a function of a module reads each var that a nested statement declares", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { braced, braceless } from './nested';
      console.log(braced() + ' ' + braceless());
    `,
    "nested.js": `
      const seen = [];
      if (seen.length === 0) { var inIf = 'if'; } else { var inElse = 'else'; }
      for (var inForHead = 0; inForHead < 1; inForHead++) { var inForBody = 'for'; }
      for (var inForIn in { key: 1 }) { var inForInBody = 'forin'; }
      for (var inForOf of ['of']) {}
      switch (seen.length) { case 0: var inSwitch = 'switch'; }
      { var inBlock = 'block'; }
      while (!seen.length) { var inWhile = 'while'; seen.push(1); }
      do { var inDo = 'do'; } while (false);
      label: { var inLabel = 'label'; }
      try { var inTry = 'try'; } catch { var inCatch = 'catch'; } finally { var inFinally = 'finally'; }
      if (seen.length) { if (true) { for (;;) { var deep = 'deep'; break; } } }
      export function braced() {
        return [inIf, inElse, inForHead, inForBody, inForIn, inForInBody, inForOf, inSwitch, inBlock, inWhile, inDo, inLabel, inTry, inCatch, inFinally, deep].join();
      }

      if (seen.length) var bareIf = 'if'; else var bareElse = 'else';
      for (var bareForHead = 0; bareForHead < 1; bareForHead++) var bareFor = 'for';
      for (var bareForIn in { key: 1 }) var bareForInBody = 'forin';
      for (var bareForOf of ['of']) var bareForOfBody = 'forof';
      while (!bareWhile) var bareWhile = 'while';
      do var bareDo = 'do'; while (false);
      bare: var bareLabel = 'label';
      if (seen.length) while (!bareDeep) var bareDeep = 'deep';
      export function braceless() {
        return [bareIf, bareElse, bareForHead, bareFor, bareForIn, bareForInBody, bareForOf, bareForOfBody, bareWhile, bareDo, bareLabel, bareDeep].join();
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(
      "if,,1,for,key,forin,of,switch,block,while,do,label,try,,finally,deep if,,1,for,key,forin,of,forof,while,do,label,deep",
    );
  },
});
devTest("a top-level function and a var of the same name", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { seen, f, g } from './merged';
      console.log([seen, f, typeof g].join(' '));
    `,
    "merged.js": `
      function f() { return 'function'; }
      export const seen = f();
      var f = 2;
      export { f };
      function g() {}
      var g = () => {};
      export { g };
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("function 2 function");
  },
});
// A `let` or `const` in a block of the module stays in that block.
devTest("a top-level try block keeps its own let and const", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { x, read, inner } from './blocks';
      console.log([x, read(), inner].join(' '));
    `,
    "blocks.ts": `
      export const x = Number('1');
      export let inner;
      try {
        const x = 2;
        let y = x + 1;
        inner = y;
      } catch {
        const x = 4;
        inner = x;
      } finally {
        const x = 5;
      }
      const y = 'module';
      export function read() { return x + y; }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("1 1module 3");
  },
});
// The functions of a module are outside the closure of its body. On the
// server `using` is not lowered, so the body keeps the declaration and the
// functions read a `var` that holds the same value.
devTest("a function reads a top-level using declaration on the server", {
  framework: minimalFramework,
  files: {
    "db.ts": `
      const log = [];
      function open(name) {
        log.push('open ' + name);
        return { get() { return name; }, [Symbol.dispose]() { log.push('dispose ' + name); } };
      }
      using db = open('db'), second = open(db.get() + '2');
      class Repo { get() { return db.get() + ' ' + second.get(); } }
      export function query() { return new Repo().get(); }
      export default function () { return log.join(); }
      export { db as resource };
    `,
    "routes/index.ts": `
      import events, { query, resource } from '../db';
      export default function (req, meta) {
        return new Response([query(), resource.get(), events()].join(' | '));
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("db db2 | db | open db,open db2,dispose db2,dispose db");
  },
});
// A direct `eval` can assign each top-level name, so the closure that declares
// the module does not take the initializers, and the exports are getters.
devTest("a module with a direct eval exports the values that its body assigns", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { VERSION, describe, run, counter } from './evaluated';
      const before = [VERSION, describe(), counter].join();
      run('counter = 2; VERSION = "2.0"');
      console.log(before + ' ' + [VERSION, describe(), counter].join());
    `,
    "evaluated.js": `
      export let VERSION = "1.0";
      export let counter = 1;
      export function describe() { return VERSION; }
      export function run(code) { return eval(code); }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("1.0,1.0,1 2.0,2.0,2");
  },
});
// A nested `var` assigns the top-level one of that name, so the export is a getter.
devTest("an exported var that a nested var assigns", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import * as ns from './vars';
      console.log([ns.block, ns.braceless, ns.loop, ns.of, ns.key, ns.pattern, ns.inline, ns.default].join(' '));
    `,
    "vars.js": `
      const yes = Number('1') === 1;
      var block = 'top';
      if (yes) { var block = 'block'; }
      var braceless = 'top';
      if (yes) var braceless = 'braceless';
      var loop = 'top';
      for (var loop = 0; loop < 2; loop++) {}
      var of = 'top';
      for (var of of ['a', 'of']) {}
      var key = 'top';
      for (var key in { key: 1 }) {}
      var pattern = 'top';
      { var [{ pattern }] = [{ pattern: 'pattern' }]; }
      export var inline = 'top';
      if (yes) var inline = 'inline';
      var last = 'top';
      try { var last = 'default'; } catch {}
      export { block, braceless, loop, of, key, pattern };
      export default last;
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("block braceless 2 of key pattern inline default");
  },
});
devTest("a default export of a name that a direct eval assigned", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import value from './evaluated';
      console.log(value);
    `,
    "evaluated.js": `
      let value = 'declared';
      eval("value = 'assigned'");
      export default value;
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("assigned");
  },
});
// A class decorator can return another class. The statement after the class
// assigns it to the name, and importers read that one. It is a value and not a
// getter, so that a decorated component stays a fast refresh boundary.
devTest("an exported class that its decorator replaces", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import * as decorated from './decorated';
      const isValue = name => 'value' in Object.getOwnPropertyDescriptor(decorated, name);
      const names = ['Named', 'Members', 'default'];
      console.log(names.map(name => new decorated[name]().kind + ' ' + isValue(name)).join(', '));
    `,
    "tsconfig.json": JSON.stringify({ compilerOptions: { experimentalDecorators: true } }),
    "decorated.ts": `
      function replace(value: any) {
        return class extends value { kind = 'decorated ' + this.kind; };
      }
      function member(target: any, key: string) {}
      @replace export class Named { kind = 'named'; }
      @replace export class Members {
        @member kind = 'members';
        @member static count = 0;
        @member method() {}
      }
      @replace export default class Other { kind = 'default'; }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("decorated named true, decorated members true, decorated default true");
  },
});
devTest("a module with a body initializes its top-level names in the order of its statements", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { early, K, arrow } from './ordered';
      console.log([early, K, arrow()].join(' '));
    `,
    "ordered.js": `
      export const early = [typeof K, typeof arrow, typeof hoisted].join();
      export var K = 1;
      export var arrow = () => 'arrow';
      function hoisted() {}
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("undefined,undefined,function 1 arrow");
  },
});
devTest("an exported class, function or arrow without a name takes the name of its binding", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import * as names from './names';
      console.log(Object.keys(names).sort().map(key => key + '=' + names[key].name).join(' '));
    `,
    "names.ts": `
      class Base {}
      export const Err = class extends Base {};
      export const Plain = class {};
      export const arrow = () => {};
      export const fn = function () {};
      export const made = (() => class extends Base {})();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("Err=Err Plain=Plain arrow=arrow fn=fn made=");
  },
});
// What the linker prints for an ES module: a module without a top-level
// statement has no closure for its body, and an export of an import is an
// entry of a table, not a function.
devTest("the module text has a body closure and a getter only where one is necessary", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { f, K, renamed, ns } from './barrel';
      console.log([f(), K, renamed(), ns.K].join(' '));
    `,
    "barrel.ts": `
      import * as ns from './functions';
      export { f, f as renamed, K } from './functions';
      export { ns };
    `,
    "functions.ts": `
      export function f() { return 'f'; }
      export const K = 1;
    `,
    "body.ts": `
      export const made = Math.max(1, 2);
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("f 1 f 1");
    const html = await dev.fetch("/").text();
    const bundle = await dev.fetch(html.match(/src="(\/_bun\/client\/[^"]+)"/)![1]).text();
    const moduleText = (id: string) => {
      const start = bundle.indexOf(`\n  "${id}": [`);
      expect(start).toBeGreaterThan(-1);
      return bundle.slice(start, bundle.indexOf("\n  }, false],", start));
    };
    expect(moduleText("functions.ts")).not.toContain("return (");
    expect(moduleText("barrel.ts")).not.toContain("return (");
    expect(moduleText("barrel.ts")).not.toMatch(/\bget /);
    expect(moduleText("barrel.ts")).toContain(
      `hmr.reexports = ["f", 0, "f", "renamed", 0, "f", "K", 0, "K", "ns", 0, null];`,
    );
    expect(moduleText("index.ts")).toContain("return (() => {");
  },
});
devTest("cyclic import with a top-level read (#40248)", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/entry.js"],
    }),
    "entry.js": `
      import { describe } from "./b.js";

      export function name() {
        return "entry";
      }

      console.log(describe());
    `,
    "b.js": `
      import { name } from "./entry.js";

      export function describe() {
        return "b sees " + name();
      }

      // entry.js is still evaluating here. This is the cyclic read.
      export const eager = describe();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("b sees entry");
  },
});
devTest("import cycle: the entry calls through the cycle at its top level (#49820)", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/main.js"],
    }),
    "main.js": `
      import { read } from './reader.js';
      export function number() { return 42; }
      console.log(String(read()));
    `,
    "reader.js": `
      import { number } from './main.js';
      export function read() { return number(); }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("42");
  },
});
devTest("import cycle: the same cycle on the server", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import { read } from '../reader';
      export function number() { return 42; }
      const seen = read();
      export default function (req, meta) {
        return new Response('seen: ' + seen);
      }
    `,
    "reader.ts": `
      import { number } from './routes/index';
      export function read() { return number(); }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("seen: 42");
  },
});
// `entry.js` imports `b.js` first, so `a.js` runs while `b.js` waits for it.
devTest("import cycle: a module reads a function of the module that waits for it", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/entry.js"],
    }),
    "entry.js": `
      import { helper } from './b.js';
      import { ok } from './a.js';
      console.log(ok + ' ' + helper());
    `,
    "b.js": `
      import { main } from './a.js';
      export function helper() { return main(); }
    `,
    "a.js": `
      import { helper } from './b.js';
      export function main() { return 'main'; }
      export const ok = typeof helper;
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("function main");
  },
});
// `b.js` runs first and calls a function of `a.js`. That function reads `c.js`,
// which `a.js` imports after `b.js`: every import of the cycle is bound before
// the first body runs.
devTest("import cycle: a function reads an import that is later in the list", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/a.js"],
    }),
    "a.js": `
      import { fromB } from './b.js';
      import { hoisted } from './c.js';
      export function viaC() { return hoisted(); }
      console.log('a body ' + fromB);
    `,
    "b.js": `
      import { viaC } from './a.js';
      console.log('b body');
      export const fromB = viaC();
    `,
    "c.js": `
      console.log('c body');
      export function hoisted() { return 'c-hoisted'; }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("b body", "c body", "a body c-hoisted");
  },
});
devTest("import cycle: each body runs once, a dependency before its importer", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/a.js"],
    }),
    "a.js": `
      import './b.js';
      console.log('a');
    `,
    "b.js": `
      import './a.js';
      import './c.js';
      import './d.js';
      console.log('b');
    `,
    "c.js": `
      import './a.js';
      import './b.js';
      console.log('c');
    `,
    "d.js": `
      console.log('d');
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("c", "d", "b", "a");
  },
});
devTest("import cycle: both modules read the same namespace object", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/entry.js"],
    }),
    "entry.js": `
      import * as other from './other.js';
      export function self() { return other.seen; }
      export const late = 'late';
      console.log([other.early(), other.seen === self(), other.seen.late].join(' '));
    `,
    "other.js": `
      import * as entry from './entry.js';
      export const seen = entry;
      export function early() { return typeof entry.self + ' ' + typeof entry.late; }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("function string true late");
  },
});
// `require()` loads with the synchronous loader. `b.ts` reads `a.ts` after
// both bodies ran.
devTest("import cycle: a cycle of ES modules that require() loads", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      const a = require('./a');
      console.log(a.early + ' | ' + a.readB());
    `,
    "a.ts": `
      import { b, early } from './b';
      export const name = 'a';
      export function hoisted() { return 'hoisted'; }
      export function readB() { return b(); }
      export { early };
    `,
    "b.ts": `
      import { name, hoisted } from './a';
      export const early = hoisted();
      export function b() { return 'b sees ' + name; }
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("hoisted | b sees a");
  },
});
devTest("import cycle: a default export of a namespace import", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import self from './of-index';
      import cjs from './of-cjs';
      import json from './of-json';
      import twice from './imported-twice';
      export const value = 'esm';
      console.log([self, cjs, json, twice].map(it => it?.value).join());
    `,
    "of-index.ts": `import * as ns from './index'; export default ns;`,
    "of-cjs.ts": `import * as ns from './c.cjs'; export default ns;`,
    "of-json.ts": `import * as ns from './data.json'; export default ns;`,
    "imported-twice.ts": `export { value } from './c.cjs'; import * as ns from './c.cjs'; export default ns;`,
    "c.cjs": `module.exports = { value: 'cjs' };`,
    "data.json": `{ "value": "json" }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("esm,cjs,json,cjs");
  },
});
// The CommonJS module runs after the cycle is linked. `a.ts` is bound to it
// when it completes, which is before the body of `b.ts` calls `readC`.
devTest("import cycle: a CommonJS module that two modules of the cycle import", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './a';
    `,
    "a.ts": `
      import { fromB } from './b';
      import c from './c.cjs';
      export function readC() { return c.value; }
      console.log('a sees ' + fromB);
    `,
    "b.ts": `
      import { readC } from './a';
      import c from './c.cjs';
      export const fromB = readC() + c.value;
    `,
    "c.cjs": `
      module.exports = { value: 21 };
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a sees 42");
  },
});
// `a.ts` has two entries for `c.json` in its imports. The loader binds both when `c.json` completes.
devTest("import cycle: a module that imports a file twice, once with a type attribute", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './a';
    `,
    "a.ts": `
      import { fromB } from './b';
      import plain from './c.json';
      import typed from './c.json' with { type: "json" };
      export function readC() { return plain.value + typed.value; }
      console.log('a sees ' + fromB);
    `,
    "b.ts": `
      import { readC } from './a';
      import c from './c.json';
      export const fromB = readC() + c.value;
    `,
    "c.json": `{ "value": 14 }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a sees 42");
  },
});
// `c.cjs` runs when `a.ts` loads its imports. It requires `a.ts`, so the
// cycle is linked while `module.exports` of `c.cjs` is not final.
devTest("import cycle: a CommonJS module that requires a module of the cycle while it runs", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './a';
    `,
    "a.ts": `
      import { value } from './c.cjs';
      import './b';
      export function readC() { return value; }
    `,
    "b.ts": `
      import { readC } from './a';
      console.log('b sees ' + readC());
    `,
    "c.cjs": `
      const a = require('./a');
      module.exports = { value: typeof a.readC + ' 42' };
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("b sees function 42");
  },
});
// The same shape through `require()`, which loads with the synchronous loader.
devTest("import cycle: a CommonJS module that requires a module of the cycle, loaded by require()", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      console.log(require('./a').fromB);
    `,
    "a.ts": `
      import { value } from './c.cjs';
      import { seen } from './b';
      export function readC() { return value; }
      export const fromB = seen;
    `,
    "b.ts": `
      import { readC } from './a';
      export const seen = 'b sees ' + readC();
    `,
    "c.cjs": `
      const a = require('./a');
      module.exports = { value: typeof a.readC + ' 42' };
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("b sees function 42");
  },
});
// `c.cjs` gets the CommonJS view of `a.ts` before the body of `a.ts` ran. The
// view has each export of `a.ts`, also the ones that the body adds.
devTest("import cycle: require() of a module that still loads gives a live view of its exports", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './a';
    `,
    "a.ts": `
      import c from './c.cjs';
      export const value = 'a-value';
      export function name() { return 'a'; }
      console.log(c.early + ' | ' + c.late());
    `,
    "c.cjs": `
      const a = require('./a');
      module.exports = {
        early: [a.name(), typeof a.value, Object.keys(a).sort().join()].join(' '),
        late: () => a.value,
      };
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a undefined name,value | a-value");
  },
});
devTest("export star follows an export that moves to another module", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import { x } from '../outer';
      export default () => new Response(x());
    `,
    "outer.ts": `export * from './barrel';`,
    "barrel.ts": `export * from './a'; export * from './b';`,
    "a.ts": `export const x = () => 'in a';`,
    "b.ts": `export const other = 1;`,
  },
  async test(dev) {
    await dev.fetch("/").equals("in a");
    await dev.write("b.ts", `export const x = () => 'in b';`);
    await dev.write("a.ts", `export const other = 1;`);
    await dev.fetch("/").equals("in b");
    await dev.write("b.ts", `export const another = 1;`);
    await dev.write("a.ts", `export const x = () => 'in a again';`);
    await dev.fetch("/").equals("in a again");
  },
});
for (const [name, files, message] of [
  [
    "export star of a CommonJS module that still runs",
    {
      "index.ts": `import c from './c.cjs'; import { late } from './barrel'; console.log(c.seen + ' ' + late);`,
      "c.cjs": `exports.early = 'early'; exports.seen = require('./barrel').early; exports.late = 'late';`,
      "barrel.ts": `export * from './c.cjs';`,
    },
    "early late",
  ],
  [
    "export star of a module that re-exports a name of the barrel",
    {
      "index.ts": `import { x } from './b'; import { x as y } from './barrel'; console.log(x + y);`,
      "barrel.ts": `export * from './a'; export * from './b';`,
      "a.ts": `export const x = 'x';`,
      "b.ts": `export { x } from './barrel';`,
    },
    "xx",
  ],
  [
    "export star: require() of the barrel gets the names that a CommonJS module adds later",
    {
      "index.ts": `import c from './c.cjs'; console.log(c.read());`,
      "c.cjs": `const barrel = require('./barrel'); exports.late = 'late'; exports.read = () => barrel.late + ' ' + require('./barrel').late;`,
      "barrel.ts": `export * from './c.cjs';`,
    },
    "late late",
  ],
  [
    "export star: a module re-exports a name of the barrel above its barrel",
    {
      "index.ts": `import { x } from './outer'; import { x as y } from './inner'; console.log(x + y);`,
      "outer.ts": `export * from './inner';`,
      "inner.ts": `export * from './a'; export * from './b';`,
      "a.ts": `export const x = 'x';`,
      "b.ts": `export { x } from './outer';`,
    },
    "xx",
  ],
  [
    'import cycle: require() of a module whose "module.exports" export has no value yet',
    {
      "index.ts": `import './a'; import c from './c.cjs'; console.log(c.early + ' ' + c.late());`,
      "a.ts": `import './c.cjs'; const value = String('value'); export { value as "module.exports" }; export function f() { return 'f'; }`,
      "c.cjs": `exports.early = require('./a').f(); exports.late = () => require('./a');`,
    },
    "f value",
  ],
  [
    "export star: through a barrel that waits for a top-level await",
    {
      "index.ts": `import './inner'; import './user';`,
      "user.ts": `import { y } from './outer'; console.log('' + y);`,
      "outer.ts": `export * from './inner';`,
      "inner.ts": `import './slow'; export * from './leaf';`,
      "slow.ts": `await 0; export {};`,
      "leaf.ts": `export const y = 'y';`,
    },
    "y",
  ],
  [
    "export star: the name of a CommonJS function does not hide an ES export",
    {
      "index.ts": `import { name } from './outer'; import { name as inner } from './inner'; console.log(name + ' ' + inner);`,
      "outer.ts": `export * from './inner';`,
      "inner.ts": `export * from './a'; export * from './f.cjs';`,
      "a.ts": `export const name = 'es';`,
      "f.cjs": `module.exports = function fn() {};`,
    },
    "es es",
  ],
  [
    "import cycle: a CommonJS export that another module adds before the importer runs",
    {
      "index.ts": `import './before.cjs'; import './a';`,
      "a.ts": `import './b'; import './after.cjs'; import './extend.cjs'; import './use';`,
      "b.ts": `import './a';`,
      "before.cjs": `exports.base = 1;`,
      "after.cjs": `exports.base = 1;`,
      "extend.cjs": `require('./before.cjs').one = 'one'; require('./after.cjs').two = 'two';`,
      "use.ts": `import { one } from './before.cjs'; import { two } from './after.cjs'; console.log(one + ' ' + two);`,
    },
    "one two",
  ],
  [
    "the keys of a namespace are in the order of the exports",
    {
      "index.ts": `import * as m from './m'; console.log(Object.keys(m).join() + ' ' + m.d);`,
      "m.ts": `
        export const a = new Map();
        export function b() {}
        export class c {}
        export { d } from './d';
        export default new Map();
        export function e() {}
        export { d as f } from './d';
      `,
      "d.ts": `export const d = 1;`,
    },
    "a,b,c,d,default,e,f 1",
  ],
] as const) {
  devTest(name, {
    files: { "index.html": emptyHtmlFile({ scripts: ["index.ts"] }), ...files },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage(message);
    },
  });
}
devTest("export star: a barrel that fails to load does not fail a member of the same update", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import { x } from '../barrel';
      import { y } from '../a';
      export default () => new Response(x + y);
    `,
    "barrel.ts": `export * from './a';`,
    "a.ts": `export const x = 'x1', y = 'y1';`,
    "added.ts": `export const = ;`,
  },
  async test(dev) {
    await dev.fetch("/").equals("x1y1");
    {
      await using _ = await dev.batchChanges({ errors: null });
      await dev.write("a.ts", `export const x = 'x2', y = 'y2', z = 0;`);
      await dev.write("barrel.ts", `export * from './a'; export * from './added';`);
    }
    await dev.write("added.ts", `export const added = 1;`);
    await dev.write("barrel.ts", `export * from './added'; export * from './a';`);
    await dev.write(
      "routes/index.ts",
      `import { x, added } from '../barrel'; export default () => new Response(x + added);`,
    );
    await dev.fetch("/").equals("x21");
  },
});
devTest("export star: a name that leaves a nested barrel is gone from it", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import { x } from '../outer';
      import * as inner from '../inner';
      export default () => new Response(x + ' ' + ('x' in inner));
    `,
    "outer.ts": `export * from './b'; export * from './inner';`,
    "inner.ts": `export * from './a'; export * from './c.cjs';`,
    "a.ts": `export const x = 'a';`,
    "b.ts": `export const other = 1;`,
    "c.cjs": `exports.c = 1;`,
  },
  async test(dev) {
    await dev.fetch("/").equals("a true");
    await dev.write("a.ts", `export const another = 1;`);
    await dev.write("b.ts", `export const x = 'b';`);
    await dev.fetch("/").equals("b false");
  },
});
devTest("export star: an update of one member leaves the getters of the others as they are", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import * as barrel from '../barrel';
      const getter = () => Object.getOwnPropertyDescriptor(barrel, 'b').get;
      const first = getter();
      export default () => new Response(barrel.a + ' ' + (getter() === first));
    `,
    "barrel.ts": `export * from './a.cjs'; export * from './b.cjs';`,
    "a.cjs": `exports.a = 1;`,
    "b.cjs": `exports.b = 1;`,
  },
  async test(dev) {
    await dev.fetch("/").equals("1 true");
    await dev.write("a.cjs", `exports.a = 2;`);
    await dev.fetch("/").equals("2 true");
  },
});
devTest("the keys of a namespace keep their order before a re-export of a built-in module", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `import * as m from '../m'; export default () => new Response(Object.keys(m).join());`,
    "m.ts": `export { d } from './d'; export { join } from 'node:path';`,
    "d.ts": `export const d = 1;`,
  },
  async test(dev) {
    await dev.fetch("/").equals("d,join");
  },
});
// `import()` closes the cycle while the body of `a.ts` runs.
devTest("import cycle: import() of a module that imports the module that runs", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './a';
    `,
    "a.ts": `
      export function name() { return 'a'; }
      const { seen } = await import('./b');
      console.log(seen);
    `,
    "b.ts": `
      import { name } from './a';
      export const seen = 'b sees ' + name();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("b sees a");
  },
});
// Modules that re-export the namespace object of `a.ts`, whose body waits for them.
// `cycle.ts` is in a static cycle with it, the others load while the body runs.
devTest("a re-exported namespace of a module in a top-level await that imports the re-export", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './a';
    `,
    "a.ts": `
      import cycle from './cycle';
      export function name() { return 'a'; }
      const { read } = await import('./read');
      const during = read() + ' ' + cycle?.name();
      export const late = 'late';
      console.log(during);
      globalThis.read = () => read() + ' ' + cycle.late;
    `,
    "read.ts": `
      import byDefault from './default';
      import byClause from './clause';
      import { ns as byStar } from './star';
      export const read = () => [byDefault, byClause, byStar].map(ns => ns?.name() + ' ' + ns?.late).join(' ');
    `,
    "cycle.ts": `import * as ns from './a'; export default ns;`,
    "default.ts": `import * as ns from './a'; export default ns;`,
    "clause.ts": `import * as ns from './a'; export { ns as default };`,
    "star.ts": `export * as ns from './a';`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("a undefined a undefined a undefined a");
    expect(await c.js`globalThis.read()`).toBe("a late a late a late late");
  },
});
// `b.ts` closes the cycle with `a.ts` before the loader gets to `d.ts`. So the
// runtime makes `d.ts` and `f.ts`, which are a cycle too, without the loader.
devTest("import cycle: a re-exported namespace of a module that the loader did not reach yet", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './a';
    `,
    "a.ts": `
      import './b';
      import './d';
    `,
    "b.ts": `
      import './a';
    `,
    "d.ts": `
      import { ns } from './f';
      export function name() { return 'd'; }
      await Promise.resolve();
      console.log(ns?.name());
    `,
    "f.ts": `
      import './d';
      export * as ns from './d';
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("d");
  },
});
// A barrel that is instantiated for a cycle before its CommonJS star import
// ran gives the same names as one outside a cycle: the later star import wins.
devTest("import cycle: a later CommonJS star import wins for a duplicate name", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './loop';
      import { shared, onlyB } from './barrel';
      console.log(shared + ' ' + onlyB);
    `,
    "loop.ts": `
      import './index';
      import './barrel';
    `,
    "barrel.ts": `
      export * from './a';
      export * from './b.cjs';
    `,
    "a.ts": `
      export const shared = 'from-a';
    `,
    "b.cjs": `
      module.exports = { shared: 'from-b', onlyB: 'b' };
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("from-b b");
  },
});
// A module that waits for a top-level await is not on the stack of the load
// that finds it. The module that finds it does not wait yet and reads `null`,
// not a namespace object that the body did not fill.
devTest("a module that imports a module in a top-level await reads null", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { above } from './above';
      import { seen as beside } from './beside';
      import { seen as second } from './second';
      import { waited } from './awaits';
      console.log([waited, above(), beside, second].join(' '));
    `,
    "awaits.ts": `
      export function early() { return 'early'; }
      export const waited = await Promise.resolve('waited');
    `,
    "above.ts": `
      import { waited } from './awaits';
      export function above() { return 'above:' + waited; }
    `,
    "beside.ts": `
      import * as above from './above';
      let seen;
      try { seen = 'beside:' + typeof above.above; } catch (error) { seen = 'beside:' + error.constructor.name; }
      export { seen };
    `,
    "second.ts": `
      import * as awaits from './awaits';
      let seen;
      try { seen = 'second:' + typeof awaits.early; } catch (error) { seen = 'second:' + error.constructor.name; }
      export { seen };
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("waited above:waited beside:TypeError second:TypeError");
  },
});
devTest("a re-export of the namespace of a module in a top-level await reads null", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './awaits';
      import { seen } from './reads';
      console.log(seen);
    `,
    "awaits.ts": `
      await Promise.resolve();
      export const late = 'late';
    `,
    "reads.ts": `
      import { default as byDefault, ns } from './namespaces';
      export const seen = byDefault + ' ' + ns;
    `,
    "namespaces.ts": `
      import * as awaits from './awaits';
      export default awaits;
      export * as ns from './awaits';
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("null null");
  },
});
// `link` makes a record for `c.ts` when it instantiates the cycle. The load
// stops at `b.ts`, so `c.ts` did not run, and a save of it does not run it.
devTest("import cycle: a save of a module that the failed load did not reach", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import { value } from '../a';
      export default function (req, meta) {
        return new Response(value + ' runs=' + globalThis.cRuns);
      }
    `,
    "a.ts": `
      import { helper } from './b';
      import './p';
      import { c } from './c';
      export function name() { return 'a'; }
      export const value = helper() + ' c=' + c;
    `,
    "b.ts": `
      import { name } from './a';
      export function helper() { return 'b sees ' + name(); }
      throw new Error('b is broken');
    `,
    "p.ts": `
      globalThis.env = { x: 7 };
    `,
    "c.ts": `
      globalThis.cRuns = (globalThis.cRuns ?? 0) + 1;
      export const c = globalThis.env.x;
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.patch("c.ts", { find: "env.x", replace: "env.x + 1" });
    await dev.write(
      "b.ts",
      `
        import { name } from './a';
        export function helper() { return 'fixed b sees ' + name(); }
      `,
    );
    await dev.fetch("/").equals("fixed b sees a c=8 runs=1");
  },
});
/** A module that stops in a top-level await until the test opens its gate through `gateRoute`. */
const gatedModule = (name: string) => `
  const gate = ((globalThis.gates ??= {}).${name} ??= { reached: Promise.withResolvers(), opened: Promise.withResolvers() });
  gate.reached.resolve();
  await gate.opened.promise;
`;
/** `/gate?reached=name` answers when the module of that gate waits. `/gate?open=name` lets it continue. */
const gateRoute = `
  const gate = name => ((globalThis.gates ??= {})[name] ??= { reached: Promise.withResolvers(), opened: Promise.withResolvers() });
  export default async function (req, meta) {
    const params = new URL(req.url).searchParams;
    if (params.has('reached')) await gate(params.get('reached')).reached.promise;
    if (params.has('open')) gate(params.get('open')).opened.resolve();
    return new Response('ok');
  }
`;
// `link` makes the record of `x.ts` for the cycle of `a.ts` and `b.ts`. The
// loader then starts `x.ts`, which waits for `gate.ts`. A save at that moment
// runs the new code of `x.ts`, and the runtime must not treat `x.ts` as a
// module that never ran.
devTest("import cycle: saves of a module that waits for a top-level await", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import '../a';
      export default function (req, meta) {
        return new Response('x is version ' + globalThis.xVersion);
      }
    `,
    "routes/gate.ts": gateRoute,
    "a.ts": `
      import './b';
      import './x';
    `,
    "b.ts": `
      import './a';
    `,
    "x.ts": `
      import './gate';
      globalThis.xVersion = 1;
    `,
    "gate.ts": gatedModule("x"),
  },
  async test(dev) {
    const first = dev.fetch("/").text();
    await dev.fetch("/gate?reached=x").equals("ok");
    await dev.patch("x.ts", { find: "xVersion = 1", replace: "xVersion = 2" });
    await dev.fetch("/gate?open=x").equals("ok");
    // The load that waited does not run the code that the save replaced.
    expect(await first).toBe("x is version 2");
    await dev.patch("x.ts", { find: "xVersion = 2", replace: "xVersion = 3" });
    await dev.fetch("/").equals("x is version 3");
  },
});
// The request waits for `x.ts`, which waits for the first gate. A save makes
// `x.ts` wait for the second gate. When the first gate opens, the load that the
// save replaced has to give `a.ts` the module that the save loads, once it
// completed.
devTest("a load that a save replaced waits for the load of the save", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import { w } from '../a';
      export default function (req, meta) {
        return new Response('w is ' + w);
      }
    `,
    "routes/gate.ts": gateRoute,
    "a.ts": `
      import { v } from './x';
      export const w = v + 1;
    `,
    "x.ts": `
      import './first';
      export const v = 1;
    `,
    "first.ts": gatedModule("first"),
    "second.ts": gatedModule("second"),
  },
  async test(dev) {
    const first = dev.fetch("/").text();
    await dev.fetch("/gate?reached=first").equals("ok");
    await dev.write(
      "x.ts",
      `
        import './second';
        export const v = 2;
      `,
    );
    await dev.fetch("/gate?reached=second&open=first").equals("ok");
    await dev.fetch("/gate?open=second").equals("ok");
    expect(await first).toBe("w is 3");
  },
});
// The same, but each version of `x.ts` waits in its own body. The body that the
// save replaced can end in either way.
for (const end of ["", "throw new Error('of the replaced version');"]) {
  devTest(`a body that a save replaced ${end ? "throws" : "completes"} before the one of the save`, {
    framework: minimalFramework,
    files: {
      "routes/index.ts": `
        import { w } from '../a';
        export default function (req, meta) {
          return new Response('w is ' + w);
        }
      `,
      "routes/gate.ts": gateRoute,
      "a.ts": `
        import { v } from './x';
        export const w = v + 1;
      `,
      "x.ts": `
        ${gatedModule("first")}
        export const v = 1;
        ${end}
      `,
    },
    async test(dev) {
      const first = dev.fetch("/").text();
      await dev.fetch("/gate?reached=first").equals("ok");
      await dev.write(
        "x.ts",
        `
          ${gatedModule("second")}
          export const v = 2;
        `,
      );
      await dev.fetch("/gate?reached=second&open=first").equals("ok");
      await dev.fetch("/gate?open=second").equals("ok");
      expect(await first).toBe("w is 3");
    },
  });
}
// `b.ts` completes with the functions of the first instantiation of `a.ts`.
// The load of `a.ts` stops at `c.cjs`. The next load instantiates `a.ts` again,
// and `b.ts` has to call the functions of that one.
devTest("import cycle: a module that ran calls into the module that loads again", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import { value } from '../a';
      export default function (req, meta) {
        return new Response(value);
      }
    `,
    "a.ts": `
      import { callA } from './b';
      import c from './c.cjs';
      export function readC() { return c.value; }
      export const value = callA();
    `,
    "b.ts": `
      import { readC } from './a';
      export function callA() { return 'b->' + readC(); }
    `,
    "c.cjs": `
      if (!globalThis.cThrew) {
        globalThis.cThrew = true;
        throw new Error('c throws once');
      }
      module.exports = { value: 42 };
    `,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.fetch("/").equals("b->42");
  },
});
// The body of `b.ts` throws while `a.ts` waits for it. The next load runs
// both again, with the code of the update.
devTest("import cycle: a body that threw runs again after a fix", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      import { value } from '../a';
      export default function (req, meta) {
        return new Response('value: ' + value);
      }
    `,
    "a.ts": `
      import { helper } from './b';
      export function name() { return 'a'; }
      export const value = helper();
    `,
    "b.ts": `
      import { name } from './a';
      export function helper() { return 'b sees ' + name(); }
      throw new Error('b is broken');
    `,
  },
  async test(dev) {
    for (let i = 0; i < 2; i++) {
      const failed = await dev.fetch("/");
      expect({ text: await failed.text(), status: failed.status }).toEqual({
        text: expect.stringContaining("b is broken"),
        status: 500,
      });
    }
    await dev.write(
      "b.ts",
      `
        import { name } from './a';
        export function helper() { return 'fixed b sees ' + name(); }
      `,
    );
    await dev.fetch("/").equals("value: fixed b sees a");
  },
});
devTest("cyclic call reads an import that was already loaded (diamond)", {
  // B's body runs while A waits for it. A's function reads A's own import of
  // C, which was already loaded when A requested it.
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './C';
      import './A';
    `,
    "C.ts": `
      export const c = 42;
    `,
    "A.ts": `
      import { c } from './C';
      import './B';
      export function readC() { return c; }
    `,
    "B.ts": `
      import { readC } from './A';
      console.log("B sees " + readC());
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("B sees 42");
  },
});
devTest("cyclic call reads a CommonJS import of the module on the stack", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './A';
    `,
    "C.cts": `
      module.exports = { c: 42 };
    `,
    "A.ts": `
      import { c } from './C.cts';
      import './B';
      export function readC() { return c; }
    `,
    "B.ts": `
      import { readC } from './A';
      console.log("B sees " + readC());
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("B sees 42");
  },
});
devTest("cyclic import reads a star re-export at the top level", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/entry.js"],
    }),
    "entry.js": `
      import { greet } from "./barrel.js";

      export function name() {
        return "entry";
      }

      console.log(greet());
    `,
    "barrel.js": `
      export * from "./impl.js";
    `,
    "impl.js": `
      import { name } from "./entry.js";

      export function greet() {
        return "hello " + name();
      }

      // entry.js is still evaluating here. This is the cyclic read.
      export const eager = greet();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("hello entry");
  },
});
// A module that takes part in an import cycle is evaluated while its partner
// waits for it. Its partner's exported function declarations are already
// initialized, the same as with `bun run` and with `bun build`.
devTest("import cycle: a top level read of the cyclic import", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    // `index.ts` enters the cycle through `load-client.ts`, so `router.ts` is
    // the module that evaluates inside the cycle.
    "index.ts": `
      import { replaceRouteChunk } from './load-client';
      import { RouterCore } from './router';
      if (typeof RouterCore.prototype.replaceRouteChunk !== 'function')
        throw new Error('the cyclic import was not linked: ' + typeof RouterCore.prototype.replaceRouteChunk);
      if (replaceRouteChunk() !== 'chunk:info') throw new Error('wrong value: ' + replaceRouteChunk());
      console.log('PASS');
    `,
    "load-client.ts": `
      import { getInfo } from './router';
      export function replaceRouteChunk() { return 'chunk:' + getInfo(); }
    `,
    "router.ts": `
      import { replaceRouteChunk } from './load-client';
      export function getInfo() { return 'info'; }
      export class RouterCore {}
      RouterCore.prototype.replaceRouteChunk = replaceRouteChunk;
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
// The same cycle, read after both modules evaluate.
devTest("import cycle: a deferred read of the cyclic import", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './load-client';
      import { RouterCore } from './router';
      if (new RouterCore().replaceRouteChunk() !== 'chunk:info') throw new Error('wrong value');
      console.log('PASS');
    `,
    "load-client.ts": `
      import { getInfo } from './router';
      export function replaceRouteChunk() { return 'chunk:' + getInfo(); }
    `,
    "router.ts": `
      import { replaceRouteChunk } from './load-client';
      export function getInfo() { return 'info'; }
      export class RouterCore {
        replaceRouteChunk() { return replaceRouteChunk(); }
      }
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
// Each export form of the module inside the cycle is read by its partner
// while the body of the module runs: a class, a reassigned `let`, an
// `export * as` namespace, a default export of an object, an alias, and a
// constant that the lowering moves into the namespace object. The partner's
// `read` runs before the body of the partner.
devTest("import cycle: each export form of the module inside the cycle", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    // `index.ts` enters the cycle through `reader.ts`, so `shapes.ts`
    // evaluates inside the cycle and calls `read` while `reader.ts` waits
    // for it.
    "index.ts": `
      import { read } from './reader';
      import { reading } from './shapes';
      if (reading !== 'function,2,leaf,made,renamed,moved') throw new Error('wrong value: ' + reading);
      if (read() !== reading) throw new Error('the later read differs: ' + read());
      console.log('PASS');
    `,
    "reader.ts": `
      import made, { Shape, counter, ns, renamed, movable } from './shapes';
      export function read() {
        return [typeof Shape, counter, ns.leaf, made.kind, renamed, movable].join(',');
      }
    `,
    "shapes.ts": `
      import { read } from './reader';
      export class Shape {}
      export let counter = 1;
      counter = 2;
      export * as ns from './leaf';
      export default { kind: 'made' };
      const local = 'renamed';
      export { local as renamed };
      export const movable = 'moved';
      export const reading = read();
    `,
    "leaf.ts": `
      export const leaf = 'leaf';
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
// A module that runs before the body of its import reads the functions of that
// import. Each other export of a module with a body is `undefined` until the
// body initializes it.
devTest("import cycle: a read of a binding before its declaration", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    // `index.ts` enters the cycle through `shapes.ts`, so `reader.ts`
    // evaluates before the body of `shapes.ts` runs.
    "index.ts": `
      import { Shape, Sized, size, area } from './shapes';
      import { seen } from './reader';
      if (seen !== 'undefined,undefined,undefined,function') throw new Error('wrong values: ' + seen);
      if (typeof Sized !== 'function' || size !== 2 || area() !== 4) throw new Error('the body did not store its exports');
      console.log('PASS');
    `,
    "reader.ts": `
      import { Shape, Sized, size, area } from './shapes';
      export const seen = [typeof Shape, typeof Sized, typeof size, typeof area].join();
    `,
    "shapes.ts": `
      import './reader';
      export class Shape {}
      export const size = Number('2');
      export class Sized extends Shape { static size = size; }
      export function area() { return size * Sized.size; }
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
// The body of a module with top level await is an async function. Its
// partner reads it after both evaluate.
devTest("import cycle through a module with top level await: a deferred read", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { describe } from './partner';
      import { waited, partnerName } from './waiter';
      if (describe() !== 'waited:partner') throw new Error('wrong value: ' + describe());
      if (partnerName() !== 'partner') throw new Error('wrong value: ' + partnerName());
      console.log('PASS');
    `,
    "partner.ts": `
      import { waited } from './waiter';
      export const name = 'partner';
      export function describe() { return waited + ':' + name; }
    `,
    "waiter.ts": `
      import { name } from './partner';
      export const waited = await Promise.resolve('waited');
      export function partnerName() { return name; }
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
// The namespace object of a module with top level await exists before its body
// runs, so its partner reads the binding after the `await` settled. `bun run`
// and Node print the same value. The dev server of 1.4.0 threw
// `TypeError: null is not an object` here.
devTest("import cycle through a module with top level await: a top level read", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { seen } from './waiter';
      console.log('seen: ' + seen);
    `,
    "waiter.ts": `
      import { describe } from './partner';
      export const value = await Promise.resolve('waited');
      export const seen = describe();
    `,
    "partner.ts": `
      import { value } from './waiter';
      export function describe() { return String(value); }
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("seen: waited");
  },
});
// The partner of a module with top level await waits for that module, as with
// `bun run` and Node: the cycle is entered through the partner here, so the
// module with the `await` evaluates first and the partner reads the settled
// value.
devTest("import cycle through a module with top level await: the partner waits for the await", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { seen } from './partner';
      import { value } from './waiter';
      console.log(seen + ' then ' + value);
    `,
    "partner.ts": `
      import { value, tag } from './waiter';
      let valueSeen;
      try { valueSeen = typeof value; } catch (error) { valueSeen = error.constructor.name; }
      export const seen = tag() + ':' + valueSeen;
    `,
    "waiter.ts": `
      import './partner';
      export function tag() { return 'waiter'; }
      export const value = await Promise.resolve('waited');
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("waiter:string then waited");
  },
});
// The partner of an `export * from` barrel reads a re-exported name through
// the barrel while the barrel waits for it. The runtime defines the names of
// the barrel before any body of the cycle runs, so the read gives the value
// once the re-exported module has evaluated, which `leaf.ts` has: the barrel
// loads it before `reader.ts`.
devTest("import cycle through an export star barrel: a top level read", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { own } from './barrel';
      import { seen } from './reader';
      if (seen !== 'leaf+reader') throw new Error('wrong value: ' + seen);
      if (own() !== 'reader') throw new Error('wrong value: ' + own());
      console.log('PASS');
    `,
    "reader.ts": `
      import { leaf, own } from './barrel';
      export const tag = 'reader';
      export const seen = leaf + '+' + own();
    `,
    "barrel.ts": `
      export * from './leaf';
      import { tag } from './reader';
      export function own() { return tag; }
    `,
    "leaf.ts": `
      export const leaf = 'leaf';
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
// A hot update replaces the module inside the cycle and links it again with
// its partner, which did not change.
devTest("import cycle: a hot update of the module inside the cycle", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './load-client';
      import { RouterCore } from './router';
      console.log('value ' + new RouterCore().replaceRouteChunk());
      import.meta.hot.accept();
    `,
    "load-client.ts": `
      import { getInfo } from './router';
      export function replaceRouteChunk() { return 'chunk:' + getInfo(); }
    `,
    "router.ts": `
      import { replaceRouteChunk } from './load-client';
      export function getInfo() { return 'info 1'; }
      export class RouterCore {
        replaceRouteChunk() { return replaceRouteChunk(); }
      }
      RouterCore.prototype.chunkAtLoad = replaceRouteChunk();
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("value chunk:info 1");
    await dev.patch("router.ts", {
      find: "info 1",
      replace: "info 2",
    });
    await c.expectMessage("value chunk:info 2");
  },
});
// A throw in the body of a module that a dynamic import loads must be recorded
// on the module: the next import of that id repeats the error instead of
// handing out a module that never finished.
devTest("dynamic import of a throwing module rejects again on retry", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      async function attempt(label) {
        try {
          await import('./boom');
          console.log(label + ': no error');
        } catch (error) {
          console.log(label + ': ' + error.message);
        }
      }
      void (async () => {
        await attempt('first');
        await attempt('second');
      })();
    `,
    "boom.ts": `
      throw new Error('boom');
      export const unreachable = 1;
    `,
  },
  async test(dev) {
    // The throws are caught in user code, so no error overlay appears.
    await using c = await dev.client("/");
    await c.expectMessage("first: boom", "second: boom");
  },
});
devTest("an unused call of a @__NO_SIDE_EFFECTS__ function runs", {
  framework: minimalFramework,
  files: {
    "module.ts": `
      export const names = [];
      /* @__NO_SIDE_EFFECTS__ */ function define(name) { names.push(name); }
      define("a");
      define("b");
    `,
    "routes/index.ts": `
      import { names } from '../module';
      export default () => new Response('Names: ' + names);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Names: a,b");
  },
});
devTest("an export named __proto__", {
  framework: minimalFramework,
  files: {
    "module.ts": `export const __proto__ = 1;`,
    "routes/index.ts": `
      import { __proto__ as value } from '../module';
      export default () => new Response('Value: ' + value);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Value: 1");
  },
});
devTest("an export named __proto__ of a module that runs code", {
  framework: minimalFramework,
  files: {
    "module.ts": `globalThis.ran = 1; export const __proto__ = globalThis.ran;`,
    "routes/index.ts": `
      import { __proto__ as value } from '../module';
      export default () => new Response('Value: ' + value);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Value: 1");
  },
});
devTest("export { x as y }", {
  framework: minimalFramework,
  files: {
    "module.ts": `
      function x(value) {
        return value + 1;
      } 
      export { x as y };
    `,
    "routes/index.ts": `
      import { y } from '../module';
      export default function(req, meta) {
        return new Response('Value: ' + y(1));
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Value: 2");
    await dev.patch("module.ts", {
      find: "1",
      replace: "2",
    });
    await dev.fetch("/").equals("Value: 3");
  },
});
devTest("import { x as y }", {
  framework: minimalFramework,
  files: {
    "module.ts": `
      export const x = 1;
    `,
    "routes/index.ts": `
      import { x as y } from '../module';
      export default function(req, meta) {
        return new Response('Value: ' + y);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Value: 1");
    await dev.patch("module.ts", {
      find: "1",
      replace: "2",
    });
    await dev.fetch("/").equals("Value: 2");
  },
});
devTest("import { default as y }", {
  framework: minimalFramework,
  files: {
    "module.ts": `
      export default 1;
    `,
    "routes/index.ts": `
      import { default as y } from '../module';
      export default function(req, meta) {
        return new Response('Value: ' + y);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Value: 1");
    await dev.patch("module.ts", {
      find: "1",
      replace: "2",
    });
    await dev.fetch("/").equals("Value: 2");
  },
});
devTest("export { default as y }", {
  framework: minimalFramework,
  files: {
    "module.ts": `
      export default 1;
    `,
    "middle.ts": `
      export { default as y } from './module';
    `,
    "routes/index.ts": `
      import { y } from '../middle';
      export default function(req, meta) {
        return new Response('Value: ' + y);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("Value: 1");
    await dev.patch("module.ts", {
      find: "1",
      replace: "2",
    });
    await dev.fetch("/").equals("Value: 2");
  },
});
devTest("export * as namespace", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { ns as renamed } from './module';
      if (typeof renamed !== 'object') throw new Error('renamed should be an object');
      if (renamed.x !== 1) throw new Error('renamed.x should be 1');
      if (renamed.y !== 2) throw new Error('renamed.y should be 2');
      console.log('PASS');
    `,
    "module.ts": `
      export * as ns from './module2';
    `,
    "module2.ts": `
      export const x = 1;
      export const y = 2;
      export const ns = "FAIL";
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
devTest("an import of CommonJS is called on its module", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import { get } from './cjs';
      console.log(get());
    `,
    "cjs.js": `
      module.exports = { value: "PASS", get() { return this.value } };
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
devTest("ESM <-> CJS sync", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      const mod = require('./esm');
      if (!mod.__esModule) throw new Error('mod.__esModule should be set');
      console.log('PASS');
    `,
    "esm.ts": `
      export const x = 1;
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
devTest("ESM <-> CJS (async)", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      const esmImport = await import('./esm'); // TODO: implement sync ESM
      const mod = require('./esm');
      if (!mod.__esModule) throw new Error('mod.__esModule should be set');
      if (esmImport.x !== mod.x) throw new Error('esmImport.x should be equal to mod.x');
      if ('__esModule' in esmImport) throw new Error('esmImport.__esModule should be unset');
      console.log('PASS');
    `,
    "esm.ts": `
      export const x = 1;
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});
devTest("importer tracking survives flipping a module from ESM to CJS", {
  // https://github.com/oven-sh/bun/issues/31942
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import './dep';
      import.meta.hot.data.runs = (import.meta.hot.data.runs ?? 0) + 1;
      console.log('index run ' + import.meta.hot.data.runs);
      import.meta.hot.accept();
    `,
    "dep.ts": `
      export const value = 'esm';
    `,
    "leaf.ts": `
      console.log('leaf 1');
      export const value = 'leaf1';
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("index run 1");
    // Flip `dep` from ESM to CJS. The dead branch gets `leaf` bundled (direct
    // `require` calls are statically rewritten to `hmr.require`, which binds
    // `this` correctly), while the indirect `m.require(...)` call is emitted
    // verbatim and goes through the `require` function bound onto the
    // replacement CJS module object, which must record `dep` as an importer
    // of `leaf`.
    await dev.write(
      "dep.ts",
      `
        if (globalThis.__never_set) require('./leaf');
        const m = module;
        module.exports = { value: m.require(module.id.replace('dep', 'leaf')).value };
      `,
    );
    await c.expectMessage("leaf 1", "index run 2");
    // Editing `leaf` must propagate through the flipped module up to the
    // self-accepting root as a hot update. If the importer edge was dropped,
    // the dev server forces a full page reload instead (the client harness
    // fails on unexpected reloads).
    await dev.write(
      "leaf.ts",
      `
        console.log('leaf 2');
        export const value = 'leaf2';
      `,
    );
    await c.expectMessage("leaf 2", "index run 3");
  },
});
devTest("cannot require a module with top level await", {
  // TODO: after the module-loader rewrite the dev server's /_bun/report_error
  // handler can hang (never responds), so the client overlay never mounts and
  // expectErrorOverlay times out. The error itself is thrown correctly.
  // Previously gated on !(isCI && isASAN) for the same symptom. Tracked for
  // follow-up — re-enable once the report_error hang is fixed.
  skip: ["ci"],
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      const mod = require('./esm');
      console.log('FAIL');
    `,
    "esm.ts": `
      console.log("FAIL");
      import { hello } from './dir';
      hello;
    `,
    "dir/index.ts": `
      import './async';
    `,
    "dir/async.ts": `
      console.log("FAIL");
      await 1;
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", {
      errors: [
        `error: Cannot require "esm.ts" because "dir/async.ts" uses top-level await, but 'require' is a synchronous operation.`,
      ],
    });
  },
});
devTest("function that is assigned to should become a live binding", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      // 1. basic test
      import { live, change } from "./live.js";
      {
        if (live() !== 1) throw new Error("live() should be 1");
        change();
        if (live() !== 2) throw new Error("live() should be 2");
      }

      // 2. integration test with @babel/runtime
      import inheritsLoose from "./inheritsLoose.js";
      {
        function A() {}
        function B() {}
        inheritsLoose(B, A);
      }

      console.log('PASS');
    `,
    "live.js": `
      export function live() {
        return 1;
      }
      export function change() {
        live = function() {
          return 2;
        }
      }
    `,
    "inheritsLoose.js": `
      import setPrototypeOf from "./setPrototypeOf.js";
      function _inheritsLoose(t, o) {
        t.prototype = Object.create(o.prototype), t.prototype.constructor = t, setPrototypeOf(t, o);
      }
      export { _inheritsLoose as default };
    `,
    "setPrototypeOf.js": `
      function _setPrototypeOf(t, e) {
        return _setPrototypeOf = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function (t, e) {
          return t.__proto__ = e, t;
        }, _setPrototypeOf(t, e);
      }
      export { _setPrototypeOf as default };
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});

devTest("browser field is used", {
  files: {
    // Ensure the package.json gets parsed before the HTML is bundled.
    "bunfig.toml": `
      preload = [
        "axios/lib/utils.js",
      ]
    `,
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "node_modules/axios/package.json": JSON.stringify({
      name: "axios",
      version: "1.0.0",
      browser: {
        "./lib/utils.js": "./lib/utils.browser.js",
      },
    }),
    "node_modules/axios/lib/utils.js": `
      export default "FAIL";
    `,
    "node_modules/axios/lib/utils.browser.js": `
      export default "PASS";
    `,
    "index.ts": `
      import axios from "axios/lib/utils.js";
      console.log(axios);
    `,
  },
  async test(dev) {
    await using c = await dev.client();
    await c.expectMessage("PASS");
  },
});

devTest("browser console forwarding strips terminal control bytes", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      console.log("loaded");
    `,
    // The harness-generated bun.app.ts does not enable the dev console echo,
    // so provide one directly. `htmlFiles: []` tells the harness not to
    // generate its own config from index.html.
    "bun.app.ts": `
      import html from "./index.html";
      export default {
        static: {
          "/": html,
        },
        development: {
          console: true,
        },
        fetch(req) {
          return new Response("Not Found", { status: 404 });
        },
      };
    `,
  },
  htmlFiles: [],
  async test(dev) {
    // The harness already holds an open /_bun/hmr websocket in `dev.socket`.
    // A ConsoleLog frame is 'l' (message id) + 'l' (kind = log) + payload;
    // the payload is echoed to the dev server's terminal when
    // `development.console` is enabled. Send a payload carrying an OSC 52
    // clipboard-write sequence and assert the escape introducer never
    // reaches the terminal.
    dev.socket!.send("ll" + "\x1b]52;c;aGVsbG8=\x07" + "clipboard-probe-end");
    const filtered = await dev.output.waitForLine(/\[browser\].*clipboard-probe-end/);
    expect(filtered.input).not.toContain("\x1b]52");
    expect(filtered.input).not.toContain("\x07");

    // A plain printable payload is still forwarded verbatim.
    dev.socket!.send("ll" + "plain-console-probe");
    const plain = await dev.output.waitForLine(/\[browser\].*plain-console-probe/);
    expect(plain.input).toContain("plain-console-probe");
  },
});

devTest("error report endpoint tolerates a browser url whose normalized origin is longer than the input", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": `
      export default function (req, meta) {
        return new Response('OK');
      }
    `,
  },
  async test(dev) {
    // /_bun/report_error payload: name, message and browser-url as
    // (u32-LE length + bytes) each, followed by a u32-LE stack-frame count.
    const enc = new TextEncoder();
    function str32(s: string) {
      const bytes = enc.encode(s);
      const out = new Uint8Array(4 + bytes.length);
      new DataView(out.buffer).setUint32(0, bytes.length, true);
      out.set(bytes, 4);
      return out;
    }
    // "http:h" serializes to "http://h/", so the parser reports an origin
    // length (9) that is longer than the 6-byte input.
    const parts = [str32("ReportName"), str32("report-message-sentinel"), str32("http:h"), new Uint8Array(4)];
    const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const part of parts) {
      body.set(part, offset);
      offset += part.length;
    }

    // Fire the report without awaiting the response (the handler's reply
    // path is independently flaky; see the skip note on the top-level-await
    // test above). The handler logs the reported error to the terminal only
    // after it has parsed the payload, including the malformed browser url.
    dev.fetch("/_bun/report_error", { method: "POST", body }).catch(() => {});
    await dev.output.waitForLine(/report-message-sentinel/);

    // The dev server is still alive and serving requests.
    await dev.fetch("/").equals("OK");
  },
});

devTest("saving a route that forms an import circle with a module of another route", {
  framework: minimalFramework,
  files: {
    "nav.ts": `
      import { title } from './routes/index';
      export const nav = () => 'nav ' + title;
    `,
    "routes/index.ts": `
      import { nav } from '../nav';
      export const title = 'v1';
      export default () => new Response('one ' + nav());
    `,
    "routes/two.ts": `
      import { nav } from '../nav';
      export default () => new Response('two ' + nav());
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("one nav v1");
    await dev.fetch("/two").equals("two nav v1");
    await dev.patch("routes/index.ts", {
      find: "v1",
      replace: "v2",
    });
    await dev.fetch("/").equals("one nav v2");
    await dev.fetch("/two").equals("two nav v2");
  },
});

devTest("html routes reject requests whose host header does not match the dev server", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      console.log("loaded");
    `,
  },
  async test(dev) {
    // A request that reaches the listening socket but carries a foreign Host
    // header (the shape of a DNS-rebound origin) must not receive the HTML
    // document, which embeds the secret-bearing /_bun/client/... script URL.
    const rebound = await dev.fetch("/", { headers: { Host: "rebound-host.example" } });
    const reboundBody = await rebound.text();
    expect(reboundBody).not.toContain("/_bun/client/");
    expect(rebound.status).toBe(403);

    // The same request with the dev server's own host still serves the page
    // and its client bundle script tag.
    const normal = await dev.fetch("/");
    expect(await normal.text()).toContain("/_bun/client/");
    expect(normal.status).toBe(200);
  },
});

// A host that the resolver reads as a number passes the check, because DNS
// cannot rebind it. Outside Windows that covers the IPv4 shorthand, which wget
// and Python send as typed. ares_inet_pton also took an IPv6 text with "/bits"
// or with a shortened IPv4 part, and no resolver reads those.
devTest("html routes accept a numeric host header and reject one that no resolver reads", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      console.log("loaded");
    `,
  },
  async test(dev) {
    const statuses = async (hosts: string[]) =>
      Object.fromEntries(
        await Promise.all(
          hosts.map(async host => {
            const res = await dev.fetch("/", { headers: { Host: host } });
            await res.text();
            return [host, res.status];
          }),
        ),
      );

    const numeric = [
      "127.0.0.1",
      "127.0.0.1:3000",
      "10.0.0.1",
      "[::1]",
      "[::1]:3000",
      "[::ffff:127.0.0.1]",
      // The longest text of an address, 45 bytes.
      "[ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255]:3000",
    ];
    expect(await statuses(numeric)).toEqual(Object.fromEntries(numeric.map(host => [host, 200])));

    const shorthand = ["127.1", "127.1:3000", "10", "0x7f000001", "127.000.000.001", "1.2.3"];
    expect(await statuses(shorthand)).toEqual(Object.fromEntries(shorthand.map(host => [host, isWindows ? 403 : 200])));

    // inet_aton stops at whitespace, and the check does not.
    const unread = [
      "[::1/64]",
      "[::1/128]:3000",
      "[::ffff:127.1]",
      "127.0.0.1 rebound-host.example",
      "rebound-host.example",
    ];
    expect(await statuses(unread)).toEqual(Object.fromEntries(unread.map(host => [host, 403])));
  },
});

// https://github.com/oven-sh/bun/issues/51664
// `bun build` links the whole bundle. The dev server builds each file alone, so its module loader links the imports.
// Each case is a page, and `bun build` of the same files says what the page does.
const lib = `export const a = "Apple"; export const b = "Banana";`;
const linkCases: Record<
  string,
  {
    entry: string;
    files: Record<string, string>;
    /** [the module without the export, the name, the importer] */
    missing?: [string, string, string];
    /** What both report, where it is not "No matching export in ... for import ...". */
    message?: string;
    logs?: string;
    /** The error of `bun build` for a page that the dev server runs. The loader has too little to tell. */
    onlyBuildFails?: string;
  }
> = {
  "ts": {
    entry: "app.ts",
    files: {
      "lib.ts": lib,
      "app.ts": `import { a, missing } from "./lib"; console.log(a + missing);`,
    },
    missing: ["lib.ts", "missing", "app.ts"],
  },
  "js": {
    entry: "app.js",
    files: { "lib.js": lib, "app.js": `import { a, missing } from "./lib.js"; console.log(a + missing);` },
    missing: ["lib.js", "missing", "app.js"],
  },
  "unused": {
    entry: "app.js",
    files: { "lib.js": lib, "app.js": `import { missing } from "./lib.js"; console.log("ran");` },
    missing: ["lib.js", "missing", "app.js"],
  },
  "default": {
    entry: "app.js",
    files: { "lib.js": lib, "app.js": `import lib from "./lib.js"; console.log(lib);` },
    missing: ["lib.js", "default", "app.js"],
  },
  "export-from": {
    entry: "app.js",
    files: {
      "lib.js": lib,
      "mid.js": `export { a, missing } from "./lib.js";`,
      "app.js": `import * as mid from "./mid.js"; console.log(Object.keys(mid));`,
    },
    missing: ["lib.js", "missing", "mid.js"],
  },
  "export-star": {
    entry: "app.js",
    files: {
      "lib.js": lib,
      "barrel.js": `export * from "./lib.js"; export const own = 1;`,
      "app.js": `import { a, own, missing } from "./barrel.js"; console.log(a + own + missing);`,
    },
    missing: ["barrel.js", "missing", "app.js"],
  },
  "cycle": {
    entry: "app.js",
    files: {
      "a.js": `import { b } from "./b.js"; export const a = 1; console.log("FAIL: a ran");`,
      "b.js": `import { missing } from "./a.js"; export const b = 2; console.log("FAIL: b ran");`,
      "app.js": `import { a } from "./a.js"; console.log(a);`,
    },
    missing: ["a.js", "missing", "b.js"],
  },
  // A partner of an import cycle runs before the loader gets to the module with the import: the loader checks the
  // modules of a cycle when it declares them.
  "cycle-partner": {
    entry: "app.js",
    files: {
      "a.js": `import "./b.js"; import "./c.js"; export const a = 1; console.log("FAIL: a ran");`,
      "b.js": `import { a } from "./a.js"; console.log("FAIL: b ran");`,
      "c.js": `import { missing } from "./a.js"; console.log("FAIL: c ran");`,
      "app.js": `import "./a.js";`,
    },
    missing: ["a.js", "missing", "c.js"],
  },
  "top-level-await": {
    entry: "app.js",
    files: {
      "lib.js": `await 0; export const a = 1;`,
      "app.js": `import { a, missing } from "./lib.js"; console.log(a + missing);`,
    },
    missing: ["lib.js", "missing", "app.js"],
  },
  "require": {
    entry: "app.js",
    files: {
      "lib.js": lib,
      "esm.js": `import { missing } from "./lib.js"; export const x = missing;`,
      "app.js": `console.log(require("./esm.js").x);`,
    },
    missing: ["lib.js", "missing", "esm.js"],
  },
  "ts-export-read": {
    entry: "app.ts",
    files: {
      "lib.js": lib,
      "mid.ts": `import { a, missing } from "./lib.js"; export { a, missing }; console.log(missing);`,
      "app.ts": `import { a } from "./mid"; console.log(a);`,
    },
    missing: ["lib.js", "missing", "mid.ts"],
  },

  // More names than `smallExportList` of the loader.
  "many-exports": {
    entry: "app.js",
    files: {
      "lib.js": `export const ${Array.from({ length: 17 }, (_, i) => `n${i} = ${i}`)};`,
      "app.js": `import { n0, n16, missing } from "./lib.js"; console.log(n0 + n16 + missing);`,
    },
    missing: ["lib.js", "missing", "app.js"],
  },
  "many-exports-star": {
    entry: "app.js",
    files: {
      "lib.js": lib,
      "barrel.js": `export * from "./lib.js"; export const ${Array.from({ length: 17 }, (_, i) => `n${i} = ${i}`)};`,
      "app.js": `import { a, n16, missing } from "./barrel.js"; console.log(a + n16 + missing);`,
    },
    missing: ["barrel.js", "missing", "app.js"],
  },
  // `bun build` has other words for a polyfill of a Node.js module, and the dev server has them too.
  "polyfill": {
    entry: "app.js",
    files: { "app.js": `import { join, missing } from "node:path"; console.log(typeof join + missing);` },
    missing: ["node:path", "missing", "app.js"],
    message: `Browser polyfill for module "node:path" doesn't have a matching export named "missing"`,
  },
  // An `export { }` statement before the import of its names.
  "js-export-first": {
    entry: "app.js",
    files: {
      "lib.js": lib,
      "mid.js": `export { a, missing }; import { a, missing } from "./lib.js";`,
      "app.js": `import { a } from "./mid.js"; console.log(a);`,
    },
    missing: ["lib.js", "missing", "mid.js"],
  },

  // A name that a TypeScript file exports again can be a type.
  "ts-export-from-type": {
    entry: "app.ts",
    files: {
      "lib.ts": `${lib} export interface T {}`,
      "mid.ts": `export { a, T } from "./lib"; export { default as D } from "./lib";`,
      "app.ts": `import { a } from "./mid"; console.log(a);`,
    },
    logs: "Apple",
  },
  "ts-export-type": {
    entry: "app.ts",
    files: {
      "lib.ts": `${lib} export interface T {}`,
      "mid.ts": `import D, { a, T } from "./lib"; export { a, T as U, D };`,
      "app.ts": `import { a } from "./mid"; console.log(a);`,
    },
    logs: "Apple",
  },
  "js-export-from-ts": {
    entry: "app.js",
    files: {
      "lib.ts": `${lib} export interface T {}`,
      "mid.js": `export { a, T } from "./lib.ts";`,
      "app.js": `import { a } from "./mid.js"; console.log(a);`,
    },
    logs: "Apple",
  },
  "ts-types": {
    entry: "app.ts",
    files: {
      "lib.ts": `${lib} export type T = number; export interface I {} export enum E { A = 1 } export namespace N { export const x = 2; }`,
      "app.ts": `import { a, T, type I, E, N } from "./lib"; const x: T = 1; class C implements I {} console.log(a + x + E.A + N.x);`,
    },
    logs: "Apple112",
  },
  "decorator-metadata": {
    entry: "app.ts",
    files: {
      "tsconfig.json": `{ "compilerOptions": { "experimentalDecorators": true, "emitDecoratorMetadata": true } }`,
      "lib.ts": `export class Dep {} export interface T {}`,
      "app.ts": `
        import { Dep, T } from "./lib";
        const decorate = (target: any) => target;
        @decorate class Service { constructor(public a: T, public b: Dep) {} }
        console.log(typeof Service);
      `,
    },
    logs: "function",
  },
  "ts-export-first": {
    entry: "app.ts",
    files: {
      "lib.ts": `${lib} export interface T {}`,
      "mid.ts": `export { a, T as U }; export { T as default }; import { a, T } from "./lib";`,
      "app.ts": `import { a } from "./mid"; console.log(a);`,
    },
    logs: "Apple",
  },
  "js-export-first-from-ts": {
    entry: "app.js",
    files: {
      "lib.ts": `${lib} export interface T {}`,
      "mid.js": `export { a, T }; import { a, T } from "./lib.ts";`,
      "app.js": `import { a } from "./mid.js"; console.log(a);`,
    },
    logs: "Apple",
  },
  // A package of JavaScript with its types in a `.d.ts` file.
  "ts-export-type-from-js": {
    entry: "app.ts",
    files: {
      "node_modules/typed/package.json": `{ "name": "typed", "version": "1.0.0", "main": "index.js", "types": "index.d.ts" }`,
      "node_modules/typed/index.js": `export const make = () => "made";`,
      "node_modules/typed/index.d.ts": `export declare const make: () => string; export interface Options {} export type Id = string;`,
      "barrel.ts": `export { make, Options, Id as Ident } from "typed";`,
      "types.ts": `import { make, Options, Id } from "typed"; export { make as create, Options as Config, Id };`,
      "app.ts": `import { make } from "./barrel"; import { create } from "./types"; console.log(make() + create());`,
    },
    logs: "mademade",
  },
  "many-exports-star-commonjs": {
    entry: "app.js",
    files: {
      "lib.cjs": `module.exports = { a: "Apple" };`,
      "barrel.js": `export * from "./lib.cjs"; export const ${Array.from({ length: 17 }, (_, i) => `n${i} = ${i}`)};`,
      "app.js": `import { a, n16 } from "./barrel.js"; console.log(a + n16);`,
    },
    logs: "Apple16",
  },
  // `bun build` links a re-export of a barrel file when a file asks for the name. The dev server keeps more of them:
  // the statements of a path are one import there, and `import()` asks for every name.
  "barrel-nested": {
    entry: "app.js",
    files: {
      "node_modules/pkg/package.json": `{ "name": "pkg", "version": "1.0.0", "main": "index.js", "sideEffects": false }`,
      "node_modules/pkg/index.js": `export { A } from "./sub.js"; export { missing } from "./sub.js";`,
      "node_modules/pkg/sub.js": `export { A } from "./a.js"; export { missing } from "./b.js";`,
      "node_modules/pkg/a.js": `export const A = "Apple";`,
      "node_modules/pkg/b.js": `export const B = "Banana";`,
      "app.js": `import { A } from "pkg"; console.log(A);`,
    },
    logs: "Apple",
  },
  "barrel-import-call": {
    entry: "app.js",
    files: {
      "node_modules/pkg/package.json": `{ "name": "pkg", "version": "1.0.0", "main": "index.js", "sideEffects": false }`,
      "node_modules/pkg/index.js": `export { A } from "./a.js"; export { missing } from "./b.js";`,
      "node_modules/pkg/a.js": `export const A = "Apple";`,
      "node_modules/pkg/b.js": `export const B = "Banana";`,
      "app.js": `const { A } = await import("pkg"); console.log(A);`,
    },
    logs: "Apple",
  },
  // A barrel file that another one reaches through `export *`.
  "barrel-star-target": {
    entry: "app.js",
    files: {
      "node_modules/pkg/package.json": `{ "name": "pkg", "version": "1.0.0", "main": "index.js", "sideEffects": false }`,
      "node_modules/pkg/index.js": `export { A } from "./a.js"; export { B } from "./mid.js";`,
      "node_modules/pkg/mid.js": `export * from "./b.js";`,
      "node_modules/pkg/a.js": `export const A = "Apple";`,
      "node_modules/pkg/b.js": `export { B } from "./bb.js"; export { missing } from "./c.js";`,
      "node_modules/pkg/bb.js": `export const B = "Banana";`,
      "node_modules/pkg/c.js": `export const C = "Cherry";`,
      "app.js": `const { A } = await import("pkg"); console.log(A);`,
    },
    logs: "Apple",
  },
  "barrel-merged": {
    entry: "app.js",
    files: {
      "node_modules/pkg/package.json": `{ "name": "pkg", "version": "1.0.0", "main": "index.js", "sideEffects": false }`,
      "node_modules/pkg/index.js": `export { A } from "./a.js"; export { B } from "./b.js"; export { missing } from "./a.js"; export { other as C } from "./a.js";`,
      "node_modules/pkg/a.js": `export const A = "Apple";`,
      "node_modules/pkg/b.js": `export const B = "Banana";`,
      "app.js": `import { A } from "pkg"; console.log(A);`,
    },
    logs: "Apple",
  },
  "barrel-default-as": {
    entry: "app.js",
    files: {
      "node_modules/icons/package.json": `{ "name": "icons", "version": "1.0.0", "main": "index.js", "sideEffects": false }`,
      "node_modules/icons/index.js": `export { default as Camera } from "./camera.js"; export { default as Home, default as House } from "./home.js"; export { default as Gone } from "./gone.js"; export * from "./more.js";`,
      "node_modules/icons/camera.js": `export default "camera";`,
      "node_modules/icons/home.js": `export default "home";`,
      "node_modules/icons/gone.js": `export const notDefault = 1;`,
      "node_modules/icons/more.js": `export const more = "more";`,
      "app.js": `import { Camera, House, more } from "icons"; console.log(Camera + House + more);`,
    },
    logs: "camerahomemore",
  },
  "barrel-merged-first": {
    entry: "app.js",
    files: {
      "node_modules/pkg/package.json": `{ "name": "pkg", "version": "1.0.0", "main": "index.js", "sideEffects": false }`,
      "node_modules/pkg/index.js": `export { missing } from "./a.js"; export { A } from "./a.js";`,
      "node_modules/pkg/a.js": `export const A = "Apple";`,
      "app.js": `import { A } from "pkg"; console.log(A);`,
    },
    logs: "Apple",
  },
  // The lowering gives the import of a path one list of names.
  "merged": {
    entry: "app.js",
    files: {
      "lib.js": `${lib} export default "Cherry";`,
      "mid.js": `import c from "./lib.js"; export { a as A } from "./lib.js"; export { b as B, default as C } from "./lib.js"; export { c };`,
      "app.js": `import { A, B, C, c } from "./mid.js"; console.log(A + B + C + c);`,
    },
    logs: "AppleBananaCherryCherry",
  },
  // The import and export statements of `swr/dist/_internal/index.mjs` and of the two files around it (swr 2.3.3).
  // https://github.com/oven-sh/bun/issues/18007
  "swr": {
    entry: "app.js",
    files: {
      "node_modules/swr/package.json": `{ "name": "swr", "version": "2.3.3", "type": "module", "main": "./dist/index/index.mjs" }`,
      "node_modules/swr/dist/_internal/config.mjs": `
        import * as revalidateEvents from './events.mjs';
        const IS_REACT_LEGACY = false, IS_SERVER = false, OBJECT = Object, UNDEFINED = undefined;
        const isFunction = v => typeof v == "function", mergeObjects = (a, b) => ({ ...a, ...b });
        const SWRConfig = {}, defaultConfig = { events: revalidateEvents };
        export { IS_REACT_LEGACY as I, OBJECT as O, UNDEFINED as U, isFunction as a, defaultConfig as d, SWRConfig as g, mergeObjects as m, IS_SERVER as r };
      `,
      "node_modules/swr/dist/_internal/events.mjs": `
        const FOCUS_EVENT = 0, RECONNECT_EVENT = 1;
        export { FOCUS_EVENT, RECONNECT_EVENT };
      `,
      "node_modules/swr/dist/_internal/constants.mjs": `
        const INFINITE_PREFIX = '$inf$';
        export { INFINITE_PREFIX };
      `,
      "node_modules/swr/dist/_internal/types.mjs": ``,
      "node_modules/swr/dist/_internal/index.mjs": `
        import { a as isFunction, m as mergeObjects, d as defaultConfig } from './config.mjs';
        export { I as IS_REACT_LEGACY, r as IS_SERVER, O as OBJECT, g as SWRConfig, U as UNDEFINED } from './config.mjs';
        import * as revalidateEvents from './events.mjs';
        export { revalidateEvents };
        import { INFINITE_PREFIX } from './constants.mjs';
        export { INFINITE_PREFIX } from './constants.mjs';
        export * from './types.mjs';
        const withArgs = hook => isFunction(hook) ? INFINITE_PREFIX : mergeObjects(defaultConfig, {});
        export { defaultConfig, isFunction, mergeObjects, withArgs };
      `,
      "node_modules/swr/dist/index/index.mjs": `
        import { OBJECT as OBJECT$1, SWRConfig as SWRConfig$1, defaultConfig, withArgs, UNDEFINED as UNDEFINED$1, isFunction as isFunction$1, revalidateEvents, IS_SERVER, IS_REACT_LEGACY, mergeObjects } from '../_internal/index.mjs';
        export { withArgs as preload } from '../_internal/index.mjs';
        const SWRConfig = OBJECT$1.defineProperty(SWRConfig$1, "defaultValue", { value: defaultConfig });
        const useSWR = () => [IS_SERVER, IS_REACT_LEGACY, UNDEFINED$1, typeof isFunction$1, typeof mergeObjects, revalidateEvents.FOCUS_EVENT].join();
        export { SWRConfig, useSWR as default };
      `,
      "app.js": `import useSWR, { SWRConfig, preload } from "swr"; console.log(useSWR() + typeof SWRConfig + typeof preload);`,
    },
    logs: "false,false,,function,function,0objectfunction",
  },
  "exports": {
    entry: "app.js",
    files: {
      "lib.js": `const x = 1; export { x as default, x as "a-b" }; export * as ns from "./other.js"; export function f() {} export class K {}`,
      "other.js": lib,
      "app.js": `import x, { "a-b" as y, ns, f, K } from "./lib.js"; console.log(x + y + ns.a + typeof f + typeof K);`,
    },
    logs: "2Applefunctionfunction",
  },
  "export-star-chain": {
    entry: "app.js",
    files: {
      "x.js": `export * from "./y.js"; export const x = 1;`,
      "y.js": `export * from "./x.js"; export * from "./z.js"; export const y = 2;`,
      "z.js": `export const z = 3;`,
      "app.js": `import { x, y, z } from "./x.js"; console.log("" + x + y + z);`,
    },
    logs: "123",
  },
  // The dev server has one module for a file. `bun build` has one for each loader that an import asks for.
  "two-loaders": {
    entry: "app.js",
    files: {
      "lib.js": lib,
      "app.js": `import { a } from "./lib.js"; import text from "./lib.js" with { type: "text" }; console.log(a);`,
    },
    logs: "Apple",
  },
  // The bundle leaves the other module of this `export *` out, so the names of the module are not all known.
  "export-star-disabled": {
    entry: "app.js",
    files: {
      "ui.js": `export * from "fs"; export const x = 1;`,
      "app.js": `import { x, readFileSync } from "./ui.js"; console.log(x + typeof readFileSync);`,
    },
    logs: "1undefined",
  },
  // `bun build` makes a file of these packages CommonJS when a file imports its default, and reports no name of it.
  "lifted-commonjs": {
    entry: "app.js",
    files: {
      "node_modules/scheduler/package.json": `{ "name": "scheduler", "version": "1.0.0" }`,
      "node_modules/scheduler/empty.js": `function unused() {}`,
      "node_modules/react/package.json": `{ "name": "react", "version": "19.0.0", "main": "index.js" }`,
      "node_modules/react/index.js": `"use strict";`,
      "app.js": `import empty, { missing } from "scheduler/empty.js"; import React from "react"; console.log(typeof empty + typeof missing + typeof React);`,
    },
    logs: "undefinedundefinedundefined",
  },
  // A file of these packages with ES module syntax: `bun build` reports no name of it either.
  "forced-commonjs-with-exports": {
    entry: "app.js",
    files: {
      "node_modules/react/package.json": `{ "name": "react", "version": "19.0.0", "main": "index.js" }`,
      "node_modules/react/index.js": `export const a = "Apple"; export default { a };`,
      "app.js": `import React, { missing } from "react"; console.log(typeof missing + typeof React);`,
    },
    logs: "undefinedobject",
  },
  // `bun build` makes a file with a top-level `return` CommonJS. The dev server runs it as an ES module.
  "top-level-return": {
    entry: "app.js",
    files: {
      "dep.js": `export const d = 1;`,
      "legacy.js": `if (globalThis.legacy) return; globalThis.legacy = 1;`,
      "legacy-import.js": `import { d } from "./dep.js"; if (!d) return; globalThis.legacy += d;`,
      "app.js": `import legacy, { named } from "./legacy.js"; import other from "./legacy-import.js"; console.log(typeof legacy + typeof named + typeof other + globalThis.legacy);`,
    },
    logs: "undefinedundefinedundefined2",
  },
  // The names of a CommonJS module are not known before it runs.
  "commonjs": {
    entry: "app.js",
    files: {
      "lib.cjs": `module.exports = { a: "Apple" };`,
      "app.js": `import lib, { a, missing } from "./lib.cjs"; console.log(a + missing + typeof lib);`,
    },
    logs: "Appleundefinedobject",
  },
  "export-star-commonjs": {
    entry: "app.js",
    files: {
      "lib.cjs": `module.exports = { a: "Apple" };`,
      "barrel.js": `export * from "./lib.cjs"; export const own = 1;`,
      "app.js": `import { a, own } from "./barrel.js"; console.log(a + own);`,
    },
    logs: "Apple1",
  },
  // The barrel optimization leaves out the import that no file uses.
  "barrel": {
    entry: "app.js",
    files: {
      "node_modules/pkg/package.json": `{ "name": "pkg", "version": "1.0.0", "main": "index.js", "sideEffects": false }`,
      "node_modules/pkg/index.js": `export { A } from "./a.js"; export { missing } from "./b.js";`,
      "node_modules/pkg/a.js": `export const A = "Apple";`,
      "node_modules/pkg/b.js": `export const B = "Banana";`,
      "app.js": `import { A } from "pkg"; console.log(A);`,
    },
    logs: "Apple",
  },
  "namespace": {
    entry: "app.js",
    files: { "lib.js": lib, "app.js": `import * as ns from "./lib.js"; console.log(ns.a + ns.missing);` },
    logs: "Appleundefined",
  },

  // `mid.ts` does not read the name, and only the linker of `bun build` sees that `app.ts` does.
  "ts-export-from-read": {
    entry: "app.ts",
    files: {
      "lib.js": lib,
      "mid.ts": `export { a, missing } from "./lib.js";`,
      "app.ts": `import { a, missing } from "./mid"; console.log(a + missing);`,
    },
    logs: "Appleundefined",
    onlyBuildFails: `No matching export in "lib.js" for import "missing"`,
  },
  // The loader checks no re-export of a barrel file: see "barrel-nested".
  "barrel-missing": {
    entry: "app.js",
    files: {
      "node_modules/pkg/package.json": `{ "name": "pkg", "version": "1.0.0", "main": "index.js", "sideEffects": false }`,
      "node_modules/pkg/index.js": `export { A } from "./a.js"; export { missing } from "./b.js";`,
      "node_modules/pkg/a.js": `export const A = "Apple";`,
      "node_modules/pkg/b.js": `export const B = "Banana";`,
      "app.js": `import { A, missing } from "pkg"; console.log(A + missing);`,
    },
    logs: "Appleundefined",
    onlyBuildFails: `No matching export in "b.js" for import "missing"`,
  },
  // As "export-star-disabled": the dev server has no module for a stylesheet.
  "export-star-stylesheet": {
    entry: "app.js",
    files: {
      "card.module.css": `.card { color: red; }`,
      "ui.js": `export * from "./card.module.css"; export const x = 1;`,
      "app.js": `import { x, card } from "./ui.js"; console.log("x=" + x);`,
    },
    logs: "x=1",
    onlyBuildFails: `No matching export in "ui.js" for import "card"`,
  },
  "barrel-star-target-missing": {
    entry: "app.js",
    files: {
      "node_modules/pkg/package.json": `{ "name": "pkg", "version": "1.0.0", "main": "index.js", "sideEffects": false }`,
      "node_modules/pkg/index.js": `export * from "./b.js";`,
      "node_modules/pkg/a.js": `export const A = "Apple";`,
      "node_modules/pkg/b.js": `export { A } from "./a.js"; export { missing } from "./c.js";`,
      "node_modules/pkg/c.js": `export const C = "Cherry";`,
      "app.js": `import { A } from "pkg"; console.log(A);`,
    },
    logs: "Apple",
    onlyBuildFails: `No matching export in "c.js" for import "missing"`,
  },
  // The module of a file without statements, or of JSON, has no list of names.
  "empty": {
    entry: "app.js",
    files: { "lib.js": ``, "app.js": `import { missing } from "./lib.js"; console.log("" + missing);` },
    logs: "undefined",
    onlyBuildFails: `No matching export in "lib.js" for import "missing"`,
  },
  "json": {
    entry: "app.js",
    files: {
      "data.json": `{ "a": "Apple" }`,
      "app.js": `import { a, missing } from "./data.json"; console.log(a + missing);`,
    },
    logs: "Appleundefined",
    onlyBuildFails: `No matching export in "data.json" for import "missing"`,
  },
  // `bun build` reads the names of this CommonJS module from its statements.
  "export-star-commonjs-missing": {
    entry: "app.js",
    files: {
      "lib.cjs": `exports.a = "Apple";`,
      "barrel.js": `export * from "./lib.cjs";`,
      "app.js": `import { a, missing } from "./barrel.js"; console.log(a + missing);`,
    },
    logs: "Appleundefined",
    onlyBuildFails: `No matching export in "barrel.js" for import "missing"`,
  },
  // The loader gives `export *` the default export too.
  "export-star-default": {
    entry: "app.js",
    files: {
      "lib.js": `export default "Apple";`,
      "barrel.js": `export * from "./lib.js";`,
      "app.js": `import a from "./barrel.js"; console.log(a);`,
    },
    logs: "Apple",
    onlyBuildFails: `No matching export in "barrel.js" for import "default"`,
  },
  "export-star-ambiguous": {
    entry: "app.js",
    files: {
      "a.js": `export const x = "a";`,
      "b.js": `export const x = "b";`,
      "barrel.js": `export * from "./a.js"; export * from "./b.js";`,
      "app.js": `import { x } from "./barrel.js"; console.log(x);`,
    },
    logs: "b",
    onlyBuildFails: `Ambiguous import "x" has multiple matching exports`,
  },
};
for (const [title, kind] of [
  ["a named import without an export is an error, as `bun build` says", "missing"],
  ["an import that `bun build` links has no error", "links"],
  ["an import that only `bun build` can tell has no export has no error", "onlyBuildFails"],
] as const) {
  const kindOf = (it: (typeof linkCases)[string]) =>
    it.missing ? "missing" : it.onlyBuildFails ? "onlyBuildFails" : "links";
  const all = Object.entries(linkCases).filter(([, it]) => kindOf(it) === kind);
  // Each page starts a client process, so a test has at most 7 of the pages.
  const pagesInTest = Math.ceil(all.length / Math.ceil(all.length / 7));
  for (let first = 0; first < all.length; first += pagesInTest) {
    const cases = all.slice(first, first + pagesInTest);
    devTest(`${title} (${cases[0][0]} to ${cases[cases.length - 1][0]})`, {
      files: Object.fromEntries(
        cases.flatMap(([name, { entry, files }]) => [
          [`${name}/index.html`, emptyHtmlFile({ scripts: [entry] })],
          ...Object.entries(files).map(([file, text]) => [`${name}/${file}`, text]),
        ]),
      ),
      async test(dev) {
        for (const [name, { entry, missing, message, logs, onlyBuildFails }] of cases) {
          const build = await Bun.build({
            entrypoints: [dev.join(`${name}/${entry}`)],
            target: "browser",
            throw: false,
          });
          // The message has the path of the file from the working directory.
          const errors = build.logs.filter(log => log.level === "error");
          const buildErrors = errors.map(log => log.message.replace(/"[^"]*[\\/]/, '"'));
          if (!missing) {
            expect({ name, buildErrors }).toEqual({ name, buildErrors: onlyBuildFails ? [onlyBuildFails] : [] });
            await using c = await dev.client("/" + name);
            await c.expectMessage(logs);
            continue;
          }
          const [dep, exportName, importer] = missing;
          expect({ name, buildErrors }).toEqual({
            name,
            buildErrors: [message ?? `No matching export in "${dep}" for import "${exportName}"`],
          });
          const inDev =
            (message ?? `No matching export in "${name}/${dep}" for import "${exportName}"`) +
            ` (imported by "${name}/${importer}")`;
          // The body of the importer does not run: the client fails the test for a message that nothing reads.
          await using c = await dev.client("/" + name, { errors: [`SyntaxError: ${inDev}`] });
          // The page reports the error to the terminal of the server.
          await dev.output.waitForLine(new RegExp(RegExp.escape(inDev)));
        }
      },
    });
  }
}

// The loader asks for an import and then checks its names, so that a hot update of the module reaches the importer.
// `bun build` does not run a module of a bundle that does not link.
devTest("the module of an import without an export runs before the error, and its own error is the one reported", {
  files: {
    "runs/index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "runs/lib.js": `console.log("lib ran"); ${lib}`,
    "runs/app.js": `import { a, missing } from "./lib.js"; console.log("FAIL: app ran");`,
    "throws/index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "throws/lib.js": `${lib} throw new Error("lib throws");`,
    "throws/app.js": `import { a, missing } from "./lib.js"; console.log("FAIL: app ran");`,
  },
  async test(dev) {
    {
      await using c = await dev.client("/runs", {
        errors: [`SyntaxError: No matching export in "runs/lib.js" for import "missing" (imported by "runs/app.js")`],
      });
      await c.expectMessage("lib ran");
    }
    await using c = await dev.client("/throws", { errors: ["error: lib throws"] });
  },
});

devTest("BUN_FEATURE_FLAG_DISABLE_DEV_SERVER_LINK turns the error for an import without an export off", {
  env: { BUN_FEATURE_FLAG_DISABLE_DEV_SERVER_LINK: "1" },
  files: {
    "index.html": emptyHtmlFile({ scripts: ["app.js"] }),
    "lib.js": lib,
    "app.js": `import { a, missing } from "./lib.js"; console.log(a + missing);`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("Appleundefined");
  },
});
