import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

// As `defineComponent` of Vue.
const library = [
  "type Child = string | null | { tag: string };",
  "type Render = () => Child;",
  "export declare function define<P>(setup: (props: P) => Render, options?: { name: string }): { props: P };",
  "export declare function define<P, B>(options: { name?: string; props: P; setup?: (props: P) => B | Render | void }): { props: P; bindings: B };",
  "export declare function define<B>(options: { name?: string; setup?: (props: {}) => B | Render | void }): { bindings: B };",
];
const component = (body: string) => [
  "import { define } from './library';",
  "export const Component = define({",
  "  name: 'Component',",
  "  setup() {",
  `    ${body}`,
  "  },",
  "});",
];
const numbers = Array.from({ length: 40 }, (_, i) => i);

test.each(["return () => null;", "return () => 'a';", "return function () { return undefined; };"])(
  "a function that a method of an argument returns, while other files are checked: %s",
  async body => {
    const all = numbers.map(i => `import { Component as Component${i} } from './component${i}';`);
    using dir = tempDir("check-functions-returned-by-arguments", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { strict: true, noEmit: true, skipLibCheck: true, lib: ["esnext"], types: [] },
        files: ["main.ts"],
      }),
      "library.d.ts": library.join("\n"),
      "main.ts": [...all, `export const components = { ${numbers.map(i => `Component${i}`)} };`].join("\n"),
      ...Object.fromEntries(numbers.map(i => [`component${i}.ts`, component(body).join("\n")])),
    });
    const told: string[] = [];
    for (let turn = 0; turn < 8; turn++) {
      for (const threads of [2, 3]) {
        const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
        const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
        told.push(...stdout.split("\n").filter(line => line.includes("error TS")));
      }
    }
    expect(told).toEqual([]);
  },
);
