// Every function of Bun's own undici is compiled. The bare name is the package in test/node_modules.
import * as library from "next/dist/compiled/undici";

// Under a name that nobody knows, so every function of the module is compiled.
(globalThis as any)[`held ${process.argv.length}`] = library;
console.log(typeof library.fetch, typeof library.Agent);
