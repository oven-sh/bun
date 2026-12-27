import source add from "./add.wasm";
postMessage([new WebAssembly.Instance(add).exports.add(3, 4), add]);
