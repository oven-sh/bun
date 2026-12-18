import { expect, test } from "bun:test";
import { tempDir } from "harness";
import { join } from "path";

// A file gets its number when a file that imports it has been parsed, and which one that is first differs from build to build.
test("the order of awaited import cycles doesn't depend on which file is parsed first", async () => {
  const cycle = (n: number) => ({
    [`enter${n}.mjs`]: `import "./first${n}.mjs"; console.log("enter${n}");`,
    [`first${n}.mjs`]: `import { second } from "./second${n}.mjs"; await 0; console.log("first${n}"); export const first = () => second;`,
    [`second${n}.mjs`]: `import { first } from "./first${n}.mjs"; console.log("second${n}"); export const second = () => first;`,
  });
  using dir = tempDir("order-of-awaited-cycles", {
    "entry.mjs": `import "./enter1.mjs"; import "./enter2.mjs"; import "./late.mjs"; import "./plain.mjs";`,
    "late.mjs": `import { second as one } from "./second1.mjs"; import { second as two } from "./second2.mjs"; console.log("late", typeof one, typeof two);`,
    "plain.mjs": `console.log("plain");`,
    ...cycle(1),
    ...cycle(2),
  });

  async function build(last: string) {
    const others = Promise.withResolvers<void>();
    const built = await Bun.build({
      entrypoints: [join(String(dir), "entry.mjs")],
      target: "bun",
      plugins: [
        {
          name: "order",
          setup(build) {
            build.onLoad({ filter: /\.mjs$/ }, async ({ path }) => {
              if (path.endsWith(last)) await others.promise;
              else if (path.endsWith(last === "enter1.mjs" ? "second2.mjs" : "second1.mjs")) others.resolve();
              return { contents: await Bun.file(path).text(), loader: "js" };
            });
          },
        },
      ],
    });
    return await built.outputs[0].text();
  }

  expect(await build("enter1.mjs")).toBe(await build("enter2.mjs"));
});
