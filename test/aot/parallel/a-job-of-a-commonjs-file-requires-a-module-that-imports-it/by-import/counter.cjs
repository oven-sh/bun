globalThis.runs = (globalThis.runs ?? 0) + 1;
console.log("body", globalThis.runs);
exports.number = globalThis.runs;
globalThis.imported = new Promise(resolve => {
  queueMicrotask(() => {
    resolve(import("./user.mjs"));
  });
});
