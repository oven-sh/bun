import { buildBothWays } from "./build-both-ways";

const folder = "[client] {a,b} @(c)";
const listing = (name: string, entry: string) => ({
  [`${folder}/node_modules/${name}/package.json`]: JSON.stringify({ name, type: "module", sideEffects: [entry] }),
  [`${folder}/node_modules/${name}/index.js`]: `export const ${name} = 1; export { unused } from "./lib/setup.js";`,
  [`${folder}/node_modules/${name}/lib/setup.js`]: `console.log("${name}"); export const unused = 1;`,
});

buildBothWays("sideEffects", {
  "the folder of a package is not part of its patterns": {
    files: {
      "main.ts": `import "./${folder}/app.js";`,
      [`${folder}/app.js`]: `import { a } from "a"; import { b } from "b"; import { c } from "c"; import { d } from "d"; console.log(a + b + c + d);`,
      ...listing("a", "set*.js"),
      ...listing("b", "./lib/*.js"),
      ...listing("c", "setup.js"),
      ...listing("d", "."),
    },
    // The resolver matches the list for the files that it finds. For those of a plugin, `aot` does.
    plugins: [
      `build.onResolve({ filter: /^\\.\\/lib\\/setup\\.js$/ }, (args: any) => ({ path: join(dirname(args.importer), args.path) }));`,
    ],
    prints: "a\nb\nc\nd\n4\n",
    alone: true,
  },
});
