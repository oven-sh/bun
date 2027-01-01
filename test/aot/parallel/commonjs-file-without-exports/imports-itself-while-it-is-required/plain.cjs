globalThis.runs = (globalThis.runs ?? 0) + 1;
console.log("run " + globalThis.runs);
globalThis.first = globalThis.importPlain();
globalThis.first.then(() => console.log("imported", globalThis.runs));
console.log("ends");
