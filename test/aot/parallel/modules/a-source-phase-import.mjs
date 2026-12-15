// `import source x from ".."`, `import.source(..)` and `import.defer(..)`: `bun run` runs each. The build has no form for them yet, so it stops and names each.
import source module from "../webassembly/module-facts/m.wasm";
const again = await import.source("../webassembly/module-facts/m.wasm");
const later = await import.defer("node:path");
console.log(module instanceof WebAssembly.Module, module === again, typeof later.join);
/* Build errors:
error: TS100309: --aot does not support an "import source" statement yet
error: TS100309: --aot does not support import.source() yet
error: TS100309: --aot does not support import.defer() yet
*/
