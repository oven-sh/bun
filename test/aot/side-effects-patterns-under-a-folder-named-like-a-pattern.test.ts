import { buildBothWays } from "./build-both-ways";

buildBothWays("sideEffects under a folder named like a pattern", {
  "an unused module file that is not listed does not run": {
    files: {
      "main.ts": `import "./[client]/app.js";`,
      "[client]/app.js": `import { used } from "shelf"; console.log(used);`,
      "[client]/node_modules/shelf/index.js": `export * as unused from "dual"; export const used = 1;`,
      "[client]/node_modules/dual/package.json": `{ "name": "dual", "main": "index.cjs", "module": "index.mjs", "sideEffects": ["*.cjs"] }`,
      "[client]/node_modules/dual/index.cjs": `exports.value = 1;`,
      "[client]/node_modules/dual/index.mjs": `console.log("module"); export const value = 1;`,
    },
    prints: "1\n",
    alone: true,
  },
});
