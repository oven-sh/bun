// RUN: lower
// OPTIONS: builtin-modules
// DIAGNOSTIC: TS100309 import-source-with-unread-options.js:8
// CHECK: CompilerHelpersImportSourceByName

// The build embeds a `.wasm` file whatever the options say. Any other file needs a type that it can read.
const options = JSON.parse(`{ "with": { "type": "wasm" } }`);
await import.source("./imports/empty-module.bin", options);
await import.source("./imports/empty-module.wasm", options);
