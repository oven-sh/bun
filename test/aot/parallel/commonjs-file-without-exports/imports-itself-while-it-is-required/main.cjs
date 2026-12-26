globalThis.importPlain = () => import("./plain.cjs");
require("./plain.cjs");
console.log("required", globalThis.runs);
setTimeout(async () => {
  const first = await globalThis.first;
  const later = await import("./plain.cjs");
  console.log("runs", globalThis.runs, first === later, Object.keys(later).length);
}, 20);
