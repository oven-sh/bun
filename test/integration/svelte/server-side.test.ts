import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { cpSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";

test(
  "bun test --coverage reports on the files as they are written",
  async () => {
    using dir = tempDir("svelte-coverage", {
      "node_modules": {},
      "bunfig.toml": `[test]\npreload = "./preload.js"\ncoverageInclude = "*.svelte*"\n`,
      "preload.js": `
        globalThis.window = { btoa };
        Bun.plugin((await import("plugin")).default);
        delete globalThis.window;`,
      "Card.svelte": `<script>
        let { n } = $props();
        function unused() {
          n++;
        }
      </script>
      {#if n}
        <button onclick={unused}>{n}</button>
      {:else}
        <p>{n}</p>
      {/if}
      <style>p { color: red }</style>`,
      "state.svelte.js": `export function state(start) {
        let value = $state(start);
        if (value)
          return value;
        throw value;
      }`,
      "typed.svelte.ts": `export const typed: object = $state({});`,
      "a.test.js": `
        import { render } from "svelte/server";
        import Card from "./Card.svelte";
        import { state } from "./state.svelte.js";
        import "./typed.svelte.ts";
        render(Card, { props: { n: state(1) } }).body;`,
    });
    const modules = join(String(dir), "node_modules");
    cpSync(join(import.meta.dir, "../../../packages/bun-plugin-svelte/src"), join(modules, "plugin"), {
      recursive: true,
    });
    symlinkSync(dirname(require.resolve("svelte/package.json")), join(modules, "svelte"), "junction");
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--coverage-reporter=lcov"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr.match(/^(error|warn): .*/gm)).toEqual([
      `warn: The code that ran is not that of the file, and has no inline source map. Coverage is not measured for "typed.svelte.ts"`,
    ]);
    // What else is listed depends on the version of Svelte.
    const lcov = readFileSync(join(String(dir), "coverage", "lcov.info"), "utf8");
    expect(lcov.match(/^(SF:.*|DA:\d+,0|FNDA:0,.*|BRDA:.*)$/gm)).toEqual([
      "SF:Card.svelte",
      "FNDA:0,unused",
      "DA:4,0",
      "DA:10,0",
      "BRDA:7,0,0,1",
      "BRDA:7,0,1,0",
      "SF:state.svelte.js",
      "DA:5,0",
      "BRDA:3,0,0,1",
      "BRDA:3,0,1,0",
    ]);
    expect(exitCode).toBe(0);
  },
  isDebug || isASAN ? 60_000 : undefined,
);

// TODO: full server-side support
// import { SveltePlugin } from "bun-plugin-svelte";
// import { render } from "svelte/server";
// import { bunRun, bunEnv, bunExe } from "harness";
// import path from "path";
// // import { describe, beforeEach, afterEach, it, expect } from "bun:test";

// const fixturePath = (...segs: string[]) => path.join(__dirname, "fixtures", ...segs);

// // await Bun.plugin(SveltePlugin({ development: true }));

// // import TodoApp from "./fixtures/todo-list.svelte";

// // afterAll(() => {
// //   Bun.plugin.clearAll();
// // })

// describe("When bun-plugin-svelte is enabled via Bun.plugin()", () => {
//   // beforeEach(async () => {
//   //   await Bun.plugin(SveltePlugin({ development: true }));
//   // });

//   // afterEach(() => {
//   //   Bun.plugin.clearAll();
//   // });

//   it("can render() production builds", async () => {
//     const result = Bun.spawnSync([bunExe(), "--preload=./server-imports.preload.ts", "server-imports.ts"], {
//       cwd: fixturePath(),
//       env: bunEnv,
//     });
//     if (result.exitCode !== 0) {
//       console.error(result.stderr.toString("utf8"));
//       throw new Error("rendering failed");
//     }
//     expect(result.exitCode).toBe(0);

//     // const { default: TodoApp } = await import("./fixtures/todo-list.svelte");
//     // expect(TodoApp).toBeTypeOf("function");
//     // const result = render(TodoApp);
//     // expect(result).toMatchObject({ head: expect.any(String), body: expect.any(String) });
//     // expect(result).toMatchSnapshot();
//   });

//   it("can render() development builds", async () => {
//     const result = Bun.spawnSync([bunExe(), "--preload=./server-imports.preload.ts", "server-imports.ts"], {
//       cwd: fixturePath(),
//       env: {
//         ...bunEnv,
//         NODE_ENV: "development",
//       }
//     });
//     if (result.exitCode !== 0) {
//       console.error(result.stderr.toString("utf8"));
//       throw new Error("rendering failed");
//     }
//     expect(result.exitCode).toBe(0);

//     // // const { default: TodoApp } = await import("./fixtures/todo-list.svelte");
//     // const result = render(TodoApp);
//     // expect(result).toMatchObject({ head: expect.any(String), body: expect.any(String) });
//     // expect(result).toMatchSnapshot();
//   });

//   // FIXME: onResolve is not called for CSS imports on server-side
//   it.skip("if forced to use client-side generation, could be used with happy-dom in Bun", () => {
//     expect(() => bunRun(fixturePath("client-code-on-server.ts"), { NODE_ENV: "development" })).not.toThrow();
//   })
// });

// // describe("When using Bun.build()", () => {

// // });
