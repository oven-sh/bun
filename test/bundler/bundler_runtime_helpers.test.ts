import { describe } from "bun:test";
import { itBundled } from "./expectBundled";

// The runtime is parsed without the helpers for lowered syntax until a file asks for one.
describe("bundler", () => {
  const files = {
    "/entry.ts": /* ts */ `
      import cjs from "./cjs.cjs";
      import { order } from "./plain.ts";
      import { Service } from "./decorated.ts";
      import { used } from "./using.js";
      console.log(cjs.value, order, new Service().name, used.join());
    `,
    "/cjs.cjs": `module.exports = { value: "cjs" };`,
    "/plain.ts": `export const order = "plain";`,
    "/decorated.ts": /* ts */ `
      function named(target: any) { target.prototype.name = "decorated"; }
      @named
      export class Service { declare name: string; }
    `,
    "/using.js": /* js */ `
      export const used = [];
      {
        using a = { [Symbol.dispose]: () => used.push("a") };
        using b = { [Symbol.dispose]: () => used.push("b") };
      }
    `,
    "/tsconfig.json": `{ "compilerOptions": { "experimentalDecorators": true } }`,
  };
  for (const target of ["bun", "node", "browser"] as const) {
    for (const minified of [false, true]) {
      itBundled(`runtime/HelpersOfLoweredSyntax-${target}${minified ? "-minified" : ""}`, {
        files,
        target,
        minifySyntax: minified,
        minifyIdentifiers: minified,
        minifyWhitespace: minified,
        run: { stdout: "cjs plain decorated b,a" },
      });
    }
  }
});
