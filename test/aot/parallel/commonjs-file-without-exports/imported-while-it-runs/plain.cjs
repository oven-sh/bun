globalThis.runs = (globalThis.runs ?? 0) + 1;
console.log("run " + globalThis.runs);
globalThis.loadModule();
console.log("ends");
