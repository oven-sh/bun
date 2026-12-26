globalThis.runs = (globalThis.runs ?? 0) + 1;
console.log("run " + globalThis.runs);
globalThis.loadModule();
if (globalThis.runs === 1) throw new Error("first");
