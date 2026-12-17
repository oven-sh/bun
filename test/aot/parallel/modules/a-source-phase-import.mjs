// `import source x from ".."`, `import.source(..)` and `import.defer(..)` in one file.
import source module from "../webassembly/module-facts/m.wasm";
const again = await import.source("../webassembly/module-facts/m.wasm");
const later = await import.defer("node:path");
console.log(module instanceof WebAssembly.Module, module === again, typeof later.join);
